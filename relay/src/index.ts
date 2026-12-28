// Stateless encrypted relay for Sunless Multiplayer (Cloudflare Worker + Durable Object).
// Never sees plaintext drafts, keys, or invite codes — routes opaque encrypted envelopes by roomId.

interface Env {
  ROOMS: DurableObjectNamespace
}

interface StoredEnvelope {
  seq: number
  at: number
  sender: string
  kind: string
  data: string
}

const MAX_MESSAGE_BYTES = 512 * 1024 // 512 KiB per encrypted message
const MAX_PATCH_HISTORY = 200
const MAX_CHAT_HISTORY = 200
const MAX_CLIENTS_PER_ROOM = 12
const ROOM_TTL_MS = 30 * 24 * 60 * 60 * 1000 // 30 days
const ROOM_ID_RE = /^[a-f0-9]{24,64}$/
const JOIN_CODE_RE = /^[A-Z0-9]{4}(?:-?[A-Z0-9]{4}){3}$/

// Lightweight per-isolate sliding-window rate limiter to curb room/socket spam.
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

function formatJoinCode(raw: string): string | null {
  const clean = decodeURIComponent(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '')
  if (clean.length !== 16 || !JOIN_CODE_RE.test(clean)) return null
  return `${clean.slice(0, 4)}-${clean.slice(4, 8)}-${clean.slice(8, 12)}-${clean.slice(12, 16)}`
}

function renderJoinHtml(code: string): string {
  const deepLink = `sunless://join/${encodeURIComponent(code)}`
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Join Sunless Room</title>
<meta http-equiv="refresh" content="0;url=${deepLink}" />
<style>
  *{box-sizing:border-box}
  html,body{margin:0;height:100%;background:#0a0a0b;color:#f4f4f5;font-family:system-ui,-apple-system,'Segoe UI',sans-serif;display:grid;place-items:center}
  .card{width:min(420px,calc(100vw - 32px));padding:26px 24px;border-radius:12px;background:#111113;border:1px solid rgba(255,255,255,.12);text-align:center}
  h1{margin:0 0 8px;font-size:20px;font-weight:600;letter-spacing:-.02em}
  p{margin:0 0 18px;font-size:13px;line-height:1.5;color:#a1a1aa}
  .btn{display:inline-flex;align-items:center;justify-content:center;width:100%;height:38px;border-radius:8px;background:#f4f4f5;color:#0a0a0b;font-size:13.5px;font-weight:600;text-decoration:none}
  .btn:hover{opacity:.9}
  .code{margin-top:14px;padding:10px 12px;border-radius:8px;background:#0a0a0b;border:1px solid rgba(255,255,255,.08);font:500 13px/1 ui-monospace,SFMono-Regular,Consolas,monospace;letter-spacing:.08em;color:#e4e4e7;user-select:all}
  .hint{margin:10px 0 0;font-size:11.5px;color:#71717a}
</style>
</head>
<body>
  <div class="card">
    <h1>Opening Sunless…</h1>
    <p>Accept the prompt in your browser to jump straight into the shared room.</p>
    <a class="btn" href="${deepLink}">Open in Sunless</a>
    <div class="code">${code}</div>
    <p class="hint">Or paste this code into Sharing inside Sunless.</p>
  </div>
  <script>try{window.location.replace(${JSON.stringify(deepLink)})}catch(e){}</script>
</body>
</html>`
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url)

    if (url.pathname === '/health' || url.pathname === '/') {
      return new Response(JSON.stringify({ ok: true, service: 'sunless-relay' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }

    if (url.pathname.startsWith('/join/')) {
      const rl = checkRateLimit('join', clientIp(request), 60)
      if (!rl.ok) {
        return new Response('Too many requests', { status: 429, headers: { 'retry-after': String(rl.retryAfter) } })
      }
      const code = formatJoinCode(url.pathname.slice('/join/'.length))
      if (!code) {
        return new Response('Invalid invite code', { status: 400 })
      }
      return new Response(renderJoinHtml(code), {
        status: 200,
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'no-store',
        },
      })
    }

    if (url.pathname === '/ws') {
      const rl = checkRateLimit('ws', clientIp(request), 30)
      if (!rl.ok) {
        return new Response('Too many requests', { status: 429, headers: { 'retry-after': String(rl.retryAfter) } })
      }
      const upgrade = request.headers.get('Upgrade') || ''
      if (upgrade.toLowerCase() !== 'websocket') {
        return new Response('Expected WebSocket upgrade', { status: 426 })
      }
      const roomId = (url.searchParams.get('room') || '').toLowerCase()
      if (!ROOM_ID_RE.test(roomId)) {
        return new Response('Invalid room id', { status: 400 })
      }
      const id = env.ROOMS.idFromName(roomId)
      const stub = env.ROOMS.get(id)
      return stub.fetch(request)
    }

    return new Response('Not found', { status: 404 })
  },
}

export class CollabRoom implements DurableObject {
  private state: DurableObjectState
  private seq = 0
  private latestSnapshot: StoredEnvelope | null = null
  private patches: StoredEnvelope[] = []
  private chats: StoredEnvelope[] = []
  private closedByOwner = false
  private loaded = false

  constructor(state: DurableObjectState) {
    this.state = state
  }

  private async ensureLoaded(): Promise<void> {
    if (this.loaded) return
    const [seq, snapshot, patches, chats, closed] = await Promise.all([
      this.state.storage.get<number>('seq'),
      this.state.storage.get<StoredEnvelope>('snapshot'),
      this.state.storage.get<StoredEnvelope[]>('patches'),
      this.state.storage.get<StoredEnvelope[]>('chats'),
      this.state.storage.get<boolean>('closed'),
    ])
    this.seq = typeof seq === 'number' ? seq : 0
    this.latestSnapshot = snapshot ?? null
    this.patches = Array.isArray(patches) ? patches : []
    this.chats = Array.isArray(chats) ? chats : []
    this.closedByOwner = closed === true
    this.loaded = true
  }

  private async bumpTtl(): Promise<void> {
    await this.state.storage.setAlarm(Date.now() + ROOM_TTL_MS)
  }

  async alarm(): Promise<void> {
    await this.state.storage.deleteAll()
    this.seq = 0
    this.latestSnapshot = null
    this.patches = []
    this.chats = []
    this.closedByOwner = false
  }

  async fetch(request: Request): Promise<Response> {
    await this.ensureLoaded()

    if (this.closedByOwner) {
      return new Response('Room closed', { status: 410 })
    }

    const active = this.state.getWebSockets()
    if (active.length >= MAX_CLIENTS_PER_ROOM) {
      return new Response('Room full', { status: 429 })
    }

    const pair = new WebSocketPair()
    const client = pair[0]
    const server = pair[1]
    this.state.acceptWebSocket(server)

    // Send queued encrypted state so offline/late-joining friends catch up immediately.
    if (this.latestSnapshot) {
      try {
        server.send(JSON.stringify({ t: 'env', env: this.latestSnapshot }))
      } catch {}
    }
    for (const p of this.patches) {
      try {
        server.send(JSON.stringify({ t: 'env', env: p }))
      } catch {}
    }
    for (const c of this.chats) {
      try {
        server.send(JSON.stringify({ t: 'env', env: c }))
      } catch {}
    }

    return new Response(null, { status: 101, webSocket: client })
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    await this.ensureLoaded()
    const text = typeof raw === 'string' ? raw : new TextDecoder().decode(raw)
    if (text.length > MAX_MESSAGE_BYTES) {
      try {
        ws.send(JSON.stringify({ t: 'err', code: 'too_large' }))
      } catch {}
      return
    }

    let msg: { t?: string; sender?: string; kind?: string; data?: string; close?: boolean }
    try {
      msg = JSON.parse(text)
    } catch {
      return
    }

    if (msg.t === 'ping') {
      try {
        ws.send(JSON.stringify({ t: 'pong', at: Date.now() }))
      } catch {}
      return
    }

    if (msg.t !== 'env' || typeof msg.data !== 'string' || typeof msg.kind !== 'string') {
      return
    }

    const envelope: StoredEnvelope = {
      seq: ++this.seq,
      at: Date.now(),
      sender: typeof msg.sender === 'string' ? msg.sender.slice(0, 64) : '',
      kind: msg.kind.slice(0, 32),
      data: msg.data,
    }

    const shouldPersist = envelope.kind === 'snapshot' || envelope.kind === 'patch' || envelope.kind === 'chat'
    if (envelope.kind === 'snapshot') {
      this.latestSnapshot = envelope
      this.patches = []
      await Promise.all([
        this.state.storage.put('seq', this.seq),
        this.state.storage.put('snapshot', this.latestSnapshot),
        this.state.storage.put('patches', this.patches),
        this.bumpTtl(),
      ])
    } else if (envelope.kind === 'patch') {
      this.patches.push(envelope)
      if (this.patches.length > MAX_PATCH_HISTORY) {
        this.patches = this.patches.slice(this.patches.length - MAX_PATCH_HISTORY)
      }
      await Promise.all([
        this.state.storage.put('seq', this.seq),
        this.state.storage.put('patches', this.patches),
        this.bumpTtl(),
      ])
    } else if (envelope.kind === 'chat') {
      this.chats.push(envelope)
      if (this.chats.length > MAX_CHAT_HISTORY) {
        this.chats = this.chats.slice(this.chats.length - MAX_CHAT_HISTORY)
      }
      await Promise.all([
        this.state.storage.put('seq', this.seq),
        this.state.storage.put('chats', this.chats),
        this.bumpTtl(),
      ])
    } else if (envelope.kind === 'close' && msg.close === true) {
      this.closedByOwner = true
      await this.state.storage.put('closed', true)
      await this.state.storage.setAlarm(Date.now() + 60_000)
    } else if (!shouldPersist) {
      // Ephemeral presence/hello/leave messages are relayed without storage churn.
    }

    const payload = JSON.stringify({ t: 'env', env: envelope })
    for (const peer of this.state.getWebSockets()) {
      if (peer === ws) continue
      try {
        peer.send(payload)
      } catch {}
    }

    if (this.closedByOwner) {
      for (const peer of this.state.getWebSockets()) {
        try {
          peer.close(1000, 'Room closed by owner')
        } catch {}
      }
    }
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    try {
      ws.close(1000, 'bye')
    } catch {}
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    try {
      ws.close(1011, 'error')
    } catch {}
  }
}
