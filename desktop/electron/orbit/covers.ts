// Zero-dependency client for the Sunless Orbit Exclusive Covers Worker (Cloudflare Worker + KV).
// Verified creators upload static or animated WebP/PNG/JPEG/GIF covers up to 6 MiB.

import {
  DEFAULT_COVERS_API_URL,
  MAX_EXCLUSIVE_COVER_BYTES,
  type OrbitCoverCreatorInfo,
  type OrbitExclusiveCover,
} from '../../shared/orbit'

const CACHE_TTL_MS = 2 * 60 * 1000
const BATCH_CHUNK = 64
const REQUEST_TIMEOUT_MS = 12_000
const ALLOWED_MIME = new Set(['image/webp', 'image/png', 'image/jpeg', 'image/gif'])

type CacheEntry = { cover: OrbitExclusiveCover | null; expiresAt: number }

const coverCache = new Map<string, CacheEntry>()
const inflightBatches = new Map<string, Promise<Record<string, OrbitExclusiveCover>>>()

function baseUrl(): string {
  return (process.env.SUNLESS_COVERS_URL || DEFAULT_COVERS_API_URL).replace(/\/+$/, '')
}

function normId(id: string): string {
  return String(id || '').trim().toLowerCase()
}

function isEligibleId(id: string): boolean {
  if (!id || id.startsWith('datacat:')) return false
  return /^[a-z0-9:_-]{8,96}$/i.test(id)
}

function fetchWithTimeout(url: string, init: RequestInit, timeoutMs = REQUEST_TIMEOUT_MS): Promise<Response> {
  const ac = new AbortController()
  const timer = setTimeout(() => ac.abort(), timeoutMs)
  return fetch(url, { ...init, signal: ac.signal }).finally(() => clearTimeout(timer))
}

export function invalidateCoverCache(botId?: string): void {
  if (!botId) {
    coverCache.clear()
    return
  }
  coverCache.delete(normId(botId))
}

export async function fetchCoversBatch(
  rawIds: string[],
  opts?: { forceRefresh?: boolean },
): Promise<Record<string, OrbitExclusiveCover>> {
  const now = Date.now()
  const uniqueIds = Array.from(new Set(rawIds.map(normId).filter(isEligibleId)))
  const out: Record<string, OrbitExclusiveCover> = {}
  const missing: string[] = []

  for (const id of uniqueIds) {
    const hit = !opts?.forceRefresh ? coverCache.get(id) : undefined
    if (hit && hit.expiresAt > now) {
      if (hit.cover) out[id] = hit.cover
    } else {
      missing.push(id)
    }
  }

  if (missing.length === 0) return out

  const chunks: string[][] = []
  for (let i = 0; i < missing.length; i += BATCH_CHUNK) {
    chunks.push(missing.slice(i, i + BATCH_CHUNK))
  }

  await Promise.all(
    chunks.map(async (chunk) => {
      const key = chunk.slice().sort().join(',')
      let p = inflightBatches.get(key)
      if (!p) {
        p = fetchWithTimeout(`${baseUrl()}/covers/batch`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ ids: chunk }),
        })
          .then(async (res) => {
            if (!res.ok) return {}
            const data = (await res.json()) as { ok?: boolean; covers?: Record<string, OrbitExclusiveCover> }
            return data?.ok && data.covers ? data.covers : {}
          })
          .catch(() => ({}))
          .finally(() => {
            inflightBatches.delete(key)
          })
        inflightBatches.set(key, p)
      }
      const fetched = await p
      const expiresAt = Date.now() + CACHE_TTL_MS
      for (const id of chunk) {
        const cover = fetched[id] ?? null
        coverCache.set(id, { cover, expiresAt })
        if (cover) out[id] = cover
      }
    }),
  )

  return out
}

export async function verifyCoverCreatorToken(token: string): Promise<OrbitCoverCreatorInfo> {
  const clean = String(token || '').trim()
  if (!clean) return { ok: false, configured: false }
  try {
    const res = await fetchWithTimeout(`${baseUrl()}/me`, {
      method: 'GET',
      headers: { authorization: `Bearer ${clean}` },
    })
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean
      creatorId?: string
      handle?: string
      error?: string
    }
    if (!res.ok || !data.ok) {
      return {
        ok: false,
        configured: true,
        error: data.error || 'Invalid or unverified creator key',
      }
    }
    return {
      ok: true,
      configured: true,
      creatorId: data.creatorId,
      handle: data.handle,
    }
  } catch (e) {
    return {
      ok: false,
      configured: true,
      error: e instanceof Error ? e.message : 'Could not reach covers service',
    }
  }
}

export async function uploadExclusiveCover(
  botId: string,
  bytes: Uint8Array,
  mimeType: string,
  token: string,
): Promise<{ ok: boolean; cover?: OrbitExclusiveCover; error?: string }> {
  const id = normId(botId)
  if (!isEligibleId(id)) return { ok: false, error: 'Invalid bot ID' }
  const cleanToken = String(token || '').trim()
  if (!cleanToken) return { ok: false, error: 'Verified creator key required' }
  const mime = String(mimeType || '').split(';')[0].trim().toLowerCase()
  if (!ALLOWED_MIME.has(mime)) {
    return { ok: false, error: 'Only WebP, PNG, JPEG, or GIF images are allowed' }
  }
  if (!bytes || bytes.byteLength === 0) return { ok: false, error: 'Empty image' }
  if (bytes.byteLength > MAX_EXCLUSIVE_COVER_BYTES) {
    return { ok: false, error: 'Image must be 6 MB or smaller' }
  }

  try {
    const res = await fetchWithTimeout(
      `${baseUrl()}/covers/${encodeURIComponent(id)}`,
      {
        method: 'PUT',
        headers: {
          authorization: `Bearer ${cleanToken}`,
          'content-type': mime,
        },
        body: bytes as unknown as BodyInit,
      },
      30_000,
    )
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean
      cover?: OrbitExclusiveCover
      error?: string
    }
    if (!res.ok || !data.ok || !data.cover) {
      return { ok: false, error: data.error || `Upload failed (${res.status})` }
    }
    coverCache.set(id, { cover: data.cover, expiresAt: Date.now() + CACHE_TTL_MS })
    return { ok: true, cover: data.cover }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Upload failed' }
  }
}

export async function deleteExclusiveCover(
  botId: string,
  token: string,
): Promise<{ ok: boolean; removed?: boolean; error?: string }> {
  const id = normId(botId)
  if (!isEligibleId(id)) return { ok: false, error: 'Invalid bot ID' }
  const cleanToken = String(token || '').trim()
  if (!cleanToken) return { ok: false, error: 'Verified creator key required' }
  try {
    const res = await fetchWithTimeout(`${baseUrl()}/covers/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: { authorization: `Bearer ${cleanToken}` },
    })
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean
      removed?: boolean
      error?: string
    }
    if (!res.ok || !data.ok) {
      return { ok: false, error: data.error || `Delete failed (${res.status})` }
    }
    coverCache.set(id, { cover: null, expiresAt: Date.now() + CACHE_TTL_MS })
    return { ok: true, removed: Boolean(data.removed) }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Delete failed' }
  }
}
