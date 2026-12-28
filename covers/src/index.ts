// Sunless Orbit Exclusive Covers Worker (Cloudflare Worker + KV).
// Verified creators upload custom static or animated bot covers that only Orbit/Sunless viewers see,
// while JanitorAI stays completely untouched. Swap KV for R2 later if volume outgrows free tier.

interface Env {
  COVERS_KV: KVNamespace
  COVERS_ADMIN_KEY?: string
  REQUIRE_OWNERSHIP_CHECK?: string
}

interface CreatorRecord {
  creatorId: string
  handle: string
  tokenHash: string
  addedAt: number
}

interface CoverMeta {
  botId: string
  creatorId: string
  handle: string
  hash: string
  mimeType: string
  size: number
  updatedAt: number
  url: string
  ownershipVerified?: boolean
}

const MAX_IMAGE_BYTES = 6 * 1024 * 1024 // 6 MiB (supports animated WebP / GIF)
const ALLOWED_MIME = new Set(['image/webp', 'image/png', 'image/jpeg', 'image/gif'])
const BOT_ID_RE = /^[a-z0-9:_-]{8,96}$/i
const MAX_BATCH = 64

// Lightweight per-isolate sliding-window rate limiter (zero extra KV cost).
const RATE_WINDOW_MS = 60_000
const rateBuckets = new Map<string, number[]>()
let lastRatePrune = 0

function clientIp(req: Request): string {
  return req.headers.get('cf-connecting-ip') || req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'anon'
}

function checkRateLimit(bucket: string, ip: string, max: number): { ok: boolean; retryAfter: number } {
  const now = Date.now()
  if (now - lastRatePrune > RATE_WINDOW_MS) {
    lastRatePrune = now
    const cutoff = now - RATE_WINDOW_MS
    for (const [k, list] of rateBuckets) {
      const kept = list.filter((t) => t > cutoff)
      if (kept.length === 0) rateBuckets.delete(k)
      else rateBuckets.set(k, kept)
    }
  }
  const key = `${bucket}:${ip}`
  const cutoff = now - RATE_WINDOW_MS
  const hits = (rateBuckets.get(key) || []).filter((t) => t > cutoff)
  if (hits.length >= max) {
    const retryAfter = Math.max(1, Math.ceil((hits[0] + RATE_WINDOW_MS - now) / 1000))
    rateBuckets.set(key, hits)
    return { ok: false, retryAfter }
  }
  hits.push(now)
  rateBuckets.set(key, hits)
  return { ok: true, retryAfter: 0 }
}

async function checkJanitorOwnership(
  botId: string,
  creatorId: string,
): Promise<'match' | 'mismatch' | 'unknown'> {
  if (botId.startsWith('datacat:')) return 'mismatch'
  const ac = new AbortController()
  const timer = setTimeout(() => ac.abort(), 4_000)
  try {
    const res = await fetch(`https://janitorai.com/hampter/characters/${encodeURIComponent(botId)}`, {
      method: 'GET',
      headers: {
        accept: 'application/json',
        'user-agent': 'Sunless-Covers/1.0',
      },
      signal: ac.signal,
    })
    if (!res.ok) return 'unknown'
    const data = (await res.json().catch(() => null)) as Record<string, unknown> | null
    if (!data || typeof data !== 'object') return 'unknown'
    const nested = data.data && typeof data.data === 'object' ? (data.data as Record<string, unknown>) : null
    const rawOwner =
      data.creator_id ??
      data.creatorId ??
      nested?.creator_id ??
      nested?.creatorId ??
      ''
    const owner = String(rawOwner || '').trim().toLowerCase()
    if (!owner) return 'unknown'
    return owner === creatorId.trim().toLowerCase() ? 'match' : 'mismatch'
  } catch {
    return 'unknown'
  } finally {
    clearTimeout(timer)
  }
}

function json(data: unknown, status = 200, extraHeaders?: Record<string, string>): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'access-control-allow-origin': '*',
      'access-control-allow-headers': 'content-type, authorization',
      'access-control-allow-methods': 'GET, POST, PUT, DELETE, OPTIONS',
      ...extraHeaders,
    },
  })
}

async function sha256Hex(input: string | Uint8Array): Promise<string> {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

function readBearer(req: Request): string {
  const h = req.headers.get('authorization') || ''
  const m = h.match(/^Bearer\s+(.+)$/i)
  return m ? m[1].trim() : ''
}

function timingSafeEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

async function resolveCreator(req: Request, env: Env): Promise<CreatorRecord | null> {
  const tok = readBearer(req)
  if (!tok || tok.length < 16) return null
  const tokenHash = await sha256Hex(tok)
  const rec = await env.COVERS_KV.get<CreatorRecord>(`tok:${tokenHash}`, 'json')
  if (!rec || !rec.creatorId) return null
  return rec
}

function isAdmin(req: Request, env: Env): boolean {
  if (!env.COVERS_ADMIN_KEY || env.COVERS_ADMIN_KEY.length < 16) return false
  const tok = readBearer(req)
  return timingSafeEqual(tok, env.COVERS_ADMIN_KEY)
}

function normalizeBotId(raw: string): string | null {
  const clean = decodeURIComponent(raw || '').trim().toLowerCase()
  if (!BOT_ID_RE.test(clean)) return null
  return clean
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: {
          'access-control-allow-origin': '*',
          'access-control-allow-headers': 'content-type, authorization',
          'access-control-allow-methods': 'GET, POST, PUT, DELETE, OPTIONS',
          'access-control-max-age': '86400',
        },
      })
    }

    const url = new URL(request.url)
    const path = url.pathname

    if (path === '/' || path === '/health') {
      return json({ ok: true, service: 'sunless-covers' })
    }

    // ---- Public batch lookup for Orbit Discover / Library / Chats ----
    if (path === '/covers/batch' && request.method === 'POST') {
      const rl = checkRateLimit('batch', clientIp(request), 60)
      if (!rl.ok) return json({ ok: false, error: 'Rate limit exceeded' }, 429, { 'retry-after': String(rl.retryAfter) })
      let body: { ids?: unknown }
      try {
        body = (await request.json()) as { ids?: unknown }
      } catch {
        return json({ ok: false, error: 'Invalid JSON' }, 400)
      }
      const rawIds = Array.isArray(body.ids) ? body.ids : []
      const ids = Array.from(
        new Set(
          rawIds
            .slice(0, MAX_BATCH)
            .map((v) => normalizeBotId(String(v ?? '')))
            .filter((v): v is string => Boolean(v)),
        ),
      )
      const covers: Record<string, CoverMeta> = {}
      await Promise.all(
        ids.map(async (id) => {
          const meta = await env.COVERS_KV.get<CoverMeta>(`meta:${id}`, 'json')
          if (meta && meta.url) covers[id] = meta
        }),
      )
      return json({ ok: true, covers }, 200, {
        'cache-control': 'public, max-age=30',
      })
    }

    // ---- Public immutable image serving (cached aggressively at Cloudflare edge) ----
    if (path.startsWith('/img/') && request.method === 'GET') {
      const rl = checkRateLimit('img', clientIp(request), 240)
      if (!rl.ok) return new Response('Too many requests', { status: 429, headers: { 'retry-after': String(rl.retryAfter) } })
      const rest = path.slice('/img/'.length).split('/')
      const botId = normalizeBotId(rest[0] || '')
      const hash = (rest[1] || '').replace(/[^a-f0-9]/gi, '').toLowerCase()
      if (!botId || hash.length < 12) return new Response('Not found', { status: 404 })
      const val = await env.COVERS_KV.getWithMetadata<{ mimeType?: string }>(`img:${botId}:${hash}`, 'arrayBuffer')
      if (!val.value) return new Response('Not found', { status: 404 })
      return new Response(val.value, {
        status: 200,
        headers: {
          'content-type': val.metadata?.mimeType || 'image/webp',
          'cache-control': 'public, max-age=31536000, immutable',
          'access-control-allow-origin': '*',
        },
      })
    }

    // ---- Verify a creator's upload token ----
    if (path === '/me' && request.method === 'GET') {
      const creator = await resolveCreator(request, env)
      if (!creator) return json({ ok: false, error: 'Invalid or unverified creator key' }, 401)
      return json({ ok: true, creatorId: creator.creatorId, handle: creator.handle })
    }

    // ---- Upload / replace an Orbit Exclusive Cover (verified creators only) ----
    if (path.startsWith('/covers/') && request.method === 'PUT') {
      const rl = checkRateLimit('upload', clientIp(request), 15)
      if (!rl.ok) return json({ ok: false, error: 'Too many uploads, slow down' }, 429, { 'retry-after': String(rl.retryAfter) })
      const admin = isAdmin(request, env)
      const creator = await resolveCreator(request, env)
      if (!creator) return json({ ok: false, error: 'Verified creator key required' }, 401)
      const botId = normalizeBotId(path.slice('/covers/'.length))
      if (!botId) return json({ ok: false, error: 'Invalid bot ID' }, 400)

      const contentType = (request.headers.get('content-type') || '').split(';')[0].trim().toLowerCase()
      if (!ALLOWED_MIME.has(contentType)) {
        return json({ ok: false, error: 'Only WebP, PNG, JPEG, or GIF images are allowed' }, 415)
      }

      const buf = await request.arrayBuffer()
      if (buf.byteLength === 0) return json({ ok: false, error: 'Empty image' }, 400)
      if (buf.byteLength > MAX_IMAGE_BYTES) {
        return json({ ok: false, error: 'Image must be 6 MB or smaller' }, 413)
      }

      const existing = await env.COVERS_KV.get<CoverMeta>(`meta:${botId}`, 'json')
      if (existing && existing.creatorId !== creator.creatorId && !admin) {
        return json({ ok: false, error: 'This bot already has a cover set by another verified creator' }, 403)
      }

      let ownershipVerified = false
      if (!admin) {
        const ownership = await checkJanitorOwnership(botId, creator.creatorId)
        if (ownership === 'mismatch') {
          return json({ ok: false, error: 'This bot does not belong to your verified JanitorAI account' }, 403)
        }
        if (ownership === 'unknown' && env.REQUIRE_OWNERSHIP_CHECK === 'true') {
          return json({ ok: false, error: 'Could not verify bot ownership with JanitorAI right now' }, 503)
        }
        ownershipVerified = ownership === 'match'
      } else {
        ownershipVerified = true
      }

      const hash = (await sha256Hex(new Uint8Array(buf))).slice(0, 16)
      const imgUrl = `${url.origin}/img/${encodeURIComponent(botId)}/${hash}`
      const meta: CoverMeta = {
        botId,
        creatorId: creator.creatorId,
        handle: creator.handle,
        hash,
        mimeType: contentType,
        size: buf.byteLength,
        updatedAt: Date.now(),
        url: imgUrl,
        ownershipVerified,
      }

      await Promise.all([
        env.COVERS_KV.put(`img:${botId}:${hash}`, buf, { metadata: { mimeType: contentType } }),
        env.COVERS_KV.put(`meta:${botId}`, JSON.stringify(meta)),
      ])
      if (existing && existing.hash !== hash) {
        await env.COVERS_KV.delete(`img:${botId}:${existing.hash}`).catch(() => {})
      }
      return json({ ok: true, cover: meta })
    }

    // ---- Delete an Orbit Exclusive Cover (owner creator or admin) ----
    if (path.startsWith('/covers/') && request.method === 'DELETE') {
      const rl = checkRateLimit('delete', clientIp(request), 20)
      if (!rl.ok) return json({ ok: false, error: 'Rate limit exceeded' }, 429, { 'retry-after': String(rl.retryAfter) })
      const botId = normalizeBotId(path.slice('/covers/'.length))
      if (!botId) return json({ ok: false, error: 'Invalid bot ID' }, 400)
      const admin = isAdmin(request, env)
      const creator = admin ? null : await resolveCreator(request, env)
      if (!admin && !creator) return json({ ok: false, error: 'Unauthorized' }, 401)
      const existing = await env.COVERS_KV.get<CoverMeta>(`meta:${botId}`, 'json')
      if (!existing) return json({ ok: true, removed: false })
      if (!admin && creator && existing.creatorId !== creator.creatorId) {
        return json({ ok: false, error: 'Forbidden' }, 403)
      }
      await Promise.all([
        env.COVERS_KV.delete(`meta:${botId}`),
        env.COVERS_KV.delete(`img:${botId}:${existing.hash}`),
      ])
      return json({ ok: true, removed: true })
    }

    // ---- Admin: add/list/revoke verified creators ----
    if (path === '/admin/creators' && request.method === 'POST') {
      const rl = checkRateLimit('admin', clientIp(request), 20)
      if (!rl.ok) return json({ ok: false, error: 'Rate limit exceeded' }, 429, { 'retry-after': String(rl.retryAfter) })
      if (!isAdmin(request, env)) return json({ ok: false, error: 'Forbidden' }, 403)
      let body: { creatorId?: string; handle?: string }
      try {
        body = (await request.json()) as { creatorId?: string; handle?: string }
      } catch {
        return json({ ok: false, error: 'Invalid JSON' }, 400)
      }
      const creatorId = String(body.creatorId || '').trim().toLowerCase()
      const handle = String(body.handle || creatorId).trim().slice(0, 48)
      if (!creatorId || creatorId.length < 3) return json({ ok: false, error: 'Missing creatorId' }, 400)
      // Revoke the creator's previous token hash before issuing a replacement.
      const prevRec = await env.COVERS_KV.get<CreatorRecord>(`creator:${creatorId}`, 'json')
      if (prevRec?.tokenHash) {
        await env.COVERS_KV.delete(`tok:${prevRec.tokenHash}`).catch(() => {})
      }
      const rawBytes = new Uint8Array(24)
      crypto.getRandomValues(rawBytes)
      const rawToken = 'slc_' + Array.from(rawBytes).map((b) => b.toString(16).padStart(2, '0')).join('')
      const tokenHash = await sha256Hex(rawToken)
      const rec: CreatorRecord = { creatorId, handle, tokenHash, addedAt: Date.now() }
      await Promise.all([
        env.COVERS_KV.put(`tok:${tokenHash}`, JSON.stringify(rec)),
        env.COVERS_KV.put(`creator:${creatorId}`, JSON.stringify(rec)),
      ])
      return json({ ok: true, creatorId, handle, token: rawToken, rotatedPrevious: Boolean(prevRec?.tokenHash) })
    }

    if (path.startsWith('/admin/creators/') && request.method === 'DELETE') {
      if (!isAdmin(request, env)) return json({ ok: false, error: 'Forbidden' }, 403)
      const creatorId = decodeURIComponent(path.slice('/admin/creators/'.length)).trim().toLowerCase()
      const rec = await env.COVERS_KV.get<CreatorRecord>(`creator:${creatorId}`, 'json')
      if (rec) {
        await Promise.all([
          env.COVERS_KV.delete(`tok:${rec.tokenHash}`),
          env.COVERS_KV.delete(`creator:${creatorId}`),
        ])
      }
      return json({ ok: true, revoked: Boolean(rec) })
    }

    return json({ ok: false, error: 'Not found' }, 404)
  },
}
