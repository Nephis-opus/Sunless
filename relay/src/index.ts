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
const MAX_CLIENTS_PER_ROOM = 12
const ROOM_TTL_MS = 30 * 24 * 60 * 60 * 1000 // 30 days
const ROOM_ID_RE = /^[a-f0-9]{24,64}$/

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url)

    if (url.pathname === '/health' || url.pathname === '/') {
      return new Response(JSON.stringify({ ok: true, service: 'sunless-relay' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }

    if (url.pathname === '/ws') {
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
  private closedByOwner = false
  private loaded = false

  constructor(state: DurableObjectState) {
    this.state = state
  }

  private async ensureLoaded(): Promise<void> {
    if (this.loaded) return
    const [seq, snapshot, patches, closed] = await Promise.all([
      this.state.storage.get<number>('seq'),
      this.state.storage.get<StoredEnvelope>('snapshot'),
      this.state.storage.get<StoredEnvelope[]>('patches'),
      this.state.storage.get<boolean>('closed'),
    ])
    this.seq = typeof seq === 'number' ? seq : 0
    this.latestSnapshot = snapshot ?? null
    this.patches = Array.isArray(patches) ? patches : []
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

    const shouldPersist = envelope.kind === 'snapshot' || envelope.kind === 'patch'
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
