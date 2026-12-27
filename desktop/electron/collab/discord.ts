// Zero-dependency Discord Rich Presence over local Discord IPC pipe.
// Handles stale sockets, auto-reconnect, deduplication, rate-limit coalescing, and ERROR logging.

import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { connect, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const OP_HANDSHAKE = 0
const OP_FRAME = 1
const OP_CLOSE = 2

// Discord enforces ~5 SET_ACTIVITY calls per 20s and silently drops/throttles bursts.
const RATE_WINDOW_MS = 20_000
const MAX_SENDS_PER_WINDOW = 4
const MIN_SEND_GAP_MS = 1_500
const ERROR_RETRY_MS = 5_500
const MAX_ERROR_RETRIES = 2
const HANDSHAKE_TIMEOUT_MS = 1_500
const RECONNECT_INTERVAL_MS = 15_000

export type DiscordActivityInput = {
  details: string
  state?: string
  joinUrl?: string
  joinCode?: string
  partyId?: string
  partySize?: number
  partyMax?: number
}

type NormalizedActivity = {
  details: string
  state?: string
  joinCode?: string
  partyId?: string
  partySize?: number
  partyMax?: number
}

function clampText(raw: string | undefined, minLen = 2, maxLen = 128): string | undefined {
  if (!raw) return undefined
  const trimmed = raw.trim().slice(0, maxLen)
  if (!trimmed) return undefined
  if (trimmed.length < minLen) return trimmed.padEnd(minLen, ' ')
  return trimmed
}

function normalizeActivity(input: DiscordActivityInput | null): NormalizedActivity | null {
  if (!input) return null
  const details = clampText(input.details, 2, 128)
  if (!details) return null
  const state = clampText(input.state, 2, 128)
  const joinCode = typeof input.joinCode === 'string' ? input.joinCode.trim() : ''
  const partyId = typeof input.partyId === 'string' ? input.partyId.trim().slice(0, 64) : ''
  const hasParty = Boolean(joinCode && partyId)
  return {
    details,
    ...(state ? { state } : {}),
    ...(hasParty
      ? {
          joinCode,
          partyId,
          partySize: Math.max(1, Math.floor(input.partySize || 1)),
          partyMax: Math.max(2, Math.floor(input.partyMax || 8)),
        }
      : {}),
  }
}

function activityKey(a: NormalizedActivity | null): string {
  if (!a) return 'null'
  return JSON.stringify([a.details, a.state ?? '', a.partyId ?? '', a.partySize ?? 0, a.partyMax ?? 0, a.joinCode ?? ''])
}

function encodePacket(opcode: number, payload: unknown): Buffer {
  const json = Buffer.from(JSON.stringify(payload), 'utf8')
  const buf = Buffer.alloc(8 + json.length)
  buf.writeInt32LE(opcode, 0)
  buf.writeInt32LE(json.length, 4)
  json.copy(buf, 8)
  return buf
}

function candidatePipePaths(): string[] {
  if (process.platform === 'win32') {
    return Array.from({ length: 10 }, (_, i) => `\\\\.\\pipe\\discord-ipc-${i}`)
  }
  const bases = new Set<string>()
  for (const key of ['XDG_RUNTIME_DIR', 'TMPDIR', 'TMP', 'TEMP']) {
    const val = process.env[key]
    if (val) bases.add(val)
  }
  bases.add(tmpdir())
  bases.add('/tmp')
  const out: string[] = []
  for (const base of bases) {
    for (let i = 0; i < 10; i++) {
      out.push(join(base, `discord-ipc-${i}`))
      out.push(join(base, 'app', 'com.discordapp.Discord', `discord-ipc-${i}`))
      out.push(join(base, 'snap.discord', `discord-ipc-${i}`))
    }
  }
  return out
}

export class DiscordPresence {
  private socket: Socket | null = null
  private ready = false
  private connecting = false
  private disposed = false
  private enabled = false
  private clientId = ''
  private recvBuf = Buffer.alloc(0)
  private lastActivity: NormalizedActivity | null = null
  private lastSentKey = ''
  private lastSentAt = 0
  private sentTimestamps: number[] = []
  private pendingNonces = new Map<string, string>()
  private errorRetries = 0
  private flushTimer: NodeJS.Timeout | null = null
  private reconnectTimer: NodeJS.Timeout | null = null
  private readyResolver: ((ok: boolean) => void) | null = null
  private startTimestamp = Math.floor(Date.now() / 1000)
  private onJoinInvite?: (code: string) => void
  private onStatus?: (connected: boolean) => void

  constructor(opts: { onJoinInvite?: (code: string) => void; onStatus?: (connected: boolean) => void }) {
    this.onJoinInvite = opts.onJoinInvite
    this.onStatus = opts.onStatus
  }

  isConnected(): boolean {
    return this.ready && this.socket !== null && !this.socket.destroyed
  }

  configure(opts: { enabled: boolean; clientId: string }) {
    const cleanId = String(opts.clientId || '').trim()
    const changedId = cleanId !== this.clientId
    this.enabled = opts.enabled && Boolean(cleanId)
    this.clientId = cleanId

    if (!this.enabled) {
      this.clearAndClose()
      return
    }
    if (changedId) {
      this.clearAndClose()
    }
    if (!this.isConnected()) {
      this.startReconnectLoop()
      void this.connect()
    } else if (this.lastActivity) {
      this.scheduleFlush()
    }
  }

  setActivity(activity: DiscordActivityInput | null) {
    const norm = normalizeActivity(activity)
    const nextKey = activityKey(norm)
    const changed = nextKey !== activityKey(this.lastActivity)
    this.lastActivity = norm
    if (changed) this.errorRetries = 0
    if (!this.enabled) return
    if (!this.isConnected()) {
      this.startReconnectLoop()
      void this.connect()
      return
    }
    this.scheduleFlush()
  }

  private nextSendDelayMs(now: number): number {
    const cutoff = now - RATE_WINDOW_MS
    this.sentTimestamps = this.sentTimestamps.filter((t) => t > cutoff)
    const gapWait = this.lastSentAt > 0 ? Math.max(0, MIN_SEND_GAP_MS - (now - this.lastSentAt)) : 0
    const windowWait = this.sentTimestamps.length >= MAX_SENDS_PER_WINDOW
      ? Math.max(0, (this.sentTimestamps[0] + RATE_WINDOW_MS) - now + 100)
      : 0
    return Math.max(gapWait, windowWait)
  }

  private scheduleFlush(minDelayMs = 0) {
    if (!this.enabled || !this.isConnected()) return
    const key = activityKey(this.lastActivity)
    if (key === this.lastSentKey) {
      this.clearFlushTimer()
      return
    }
    const now = Date.now()
    const delay = Math.max(minDelayMs, this.nextSendDelayMs(now))
    if (delay <= 0 && !this.flushTimer) {
      this.sendActivityNow(this.lastActivity, key)
      return
    }
    if (this.flushTimer && minDelayMs <= 0) return
    this.clearFlushTimer()
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null
      if (!this.enabled || !this.isConnected()) return
      const curKey = activityKey(this.lastActivity)
      if (curKey === this.lastSentKey) return
      const wait = this.nextSendDelayMs(Date.now())
      if (wait > 0) {
        this.scheduleFlush(wait)
        return
      }
      this.sendActivityNow(this.lastActivity, curKey)
    }, Math.max(50, delay))
    this.flushTimer.unref?.()
  }

  private sendActivityNow(activity: NormalizedActivity | null, key: string) {
    if (!this.socket || !this.ready) return
    const nonce = randomUUID()
    const payload: Record<string, unknown> = {
      cmd: 'SET_ACTIVITY',
      nonce,
      args: {
        pid: process.pid,
        activity: activity
          ? {
              details: activity.details,
              ...(activity.state ? { state: activity.state } : {}),
              timestamps: { start: this.startTimestamp },
              // Use party + secrets.join (flags: INSTANCE | JOIN) so Discord's DM "+" menu
              // shows "Invite to Play" and profile cards show live (1 of 8) party slots.
              // Discord rejects combining secrets with buttons (code 5005).
              ...(activity.joinCode && activity.partyId
                ? {
                    party: {
                      id: activity.partyId,
                      size: [activity.partySize || 1, activity.partyMax || 8],
                    },
                    secrets: {
                      join: activity.joinCode,
                    },
                    instance: true,
                  }
                : {}),
            }
          : null,
      },
    }
    try {
      this.socket.write(encodePacket(OP_FRAME, payload))
      const now = Date.now()
      this.lastSentAt = now
      this.lastSentKey = key
      this.sentTimestamps.push(now)
      this.pendingNonces.set(nonce, key)
      if (this.pendingNonces.size > 20) {
        const oldest = this.pendingNonces.keys().next().value
        if (oldest) this.pendingNonces.delete(oldest)
      }
    } catch {
      this.handleDisconnect()
    }
  }

  private startReconnectLoop() {
    if (this.disposed || !this.enabled || this.reconnectTimer) return
    this.reconnectTimer = setInterval(() => {
      if (this.disposed || !this.enabled) {
        this.stopReconnectLoop()
        return
      }
      if (!this.isConnected() && !this.connecting) {
        void this.connect()
      }
    }, RECONNECT_INTERVAL_MS)
    this.reconnectTimer.unref?.()
  }

  private stopReconnectLoop() {
    if (this.reconnectTimer) {
      clearInterval(this.reconnectTimer)
      this.reconnectTimer = null
    }
  }

  private clearFlushTimer() {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer)
      this.flushTimer = null
    }
  }

  private async connect() {
    if (this.disposed || this.connecting || !this.enabled || !this.clientId || this.isConnected()) return
    this.connecting = true
    try {
      const paths = candidatePipePaths()
      for (const p of paths) {
        if (this.disposed || !this.enabled) break
        if (process.platform !== 'win32' && !existsSync(p)) continue
        const ok = await this.tryConnectPath(p)
        if (ok) break
      }
    } finally {
      this.connecting = false
    }
  }

  private tryConnectPath(pipePath: string): Promise<boolean> {
    return new Promise((resolve) => {
      let settled = false
      let handshakeTimer: NodeJS.Timeout | null = null
      const done = (ok: boolean) => {
        if (settled) return
        settled = true
        if (handshakeTimer) {
          clearTimeout(handshakeTimer)
          handshakeTimer = null
        }
        if (this.readyResolver === done) this.readyResolver = null
        resolve(ok)
      }
      const sock = connect(pipePath)
      const connectTimer = setTimeout(() => {
        sock.destroy()
        done(false)
      }, 1_200)
      connectTimer.unref?.()

      sock.once('connect', () => {
        clearTimeout(connectTimer)
        this.socket = sock
        this.recvBuf = Buffer.alloc(0)
        this.readyResolver = done
        handshakeTimer = setTimeout(() => {
          if (this.socket === sock && !this.ready) {
            sock.destroy()
            this.handleDisconnect()
          }
          done(false)
        }, HANDSHAKE_TIMEOUT_MS)
        handshakeTimer.unref?.()
        try {
          sock.write(encodePacket(OP_HANDSHAKE, { v: 1, client_id: this.clientId }))
        } catch {
          sock.destroy()
          if (this.socket === sock) this.handleDisconnect()
          done(false)
        }
      })

      sock.on('data', (chunk: Buffer | string) => {
        if (this.socket !== sock) return
        this.handleChunk(typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk)
      })

      sock.once('error', () => {
        clearTimeout(connectTimer)
        if (this.socket === sock) this.handleDisconnect()
        done(false)
      })

      sock.once('close', () => {
        clearTimeout(connectTimer)
        if (this.socket === sock) this.handleDisconnect()
        done(false)
      })
    })
  }

  private handleChunk(chunk: Buffer) {
    this.recvBuf = Buffer.concat([this.recvBuf, chunk])
    while (this.recvBuf.length >= 8) {
      const op = this.recvBuf.readInt32LE(0)
      const len = this.recvBuf.readInt32LE(4)
      if (len < 0 || len > 1024 * 1024) {
        this.recvBuf = Buffer.alloc(0)
        return
      }
      if (this.recvBuf.length < 8 + len) return
      const body = this.recvBuf.subarray(8, 8 + len).toString('utf8')
      this.recvBuf = this.recvBuf.subarray(8 + len)

      if (op === OP_CLOSE) {
        this.clearAndClose()
        return
      }
      if (op !== OP_FRAME) continue
      let msg: {
        cmd?: string
        evt?: string | null
        nonce?: string | null
        data?: { secret?: string; code?: number; message?: string } | null
      }
      try {
        msg = JSON.parse(body)
      } catch {
        continue
      }

      if (msg.nonce) {
        const keyForNonce = this.pendingNonces.get(msg.nonce)
        this.pendingNonces.delete(msg.nonce)
        if (msg.evt === 'ERROR') {
          const code = msg.data?.code ?? 0
          const message = msg.data?.message || 'Unknown Discord IPC error'
          console.warn(`[discord-rpc] ${msg.cmd || 'CMD'} error (${code}): ${message}`)
          if (msg.cmd === 'SET_ACTIVITY' && keyForNonce === activityKey(this.lastActivity) && this.errorRetries < MAX_ERROR_RETRIES) {
            this.errorRetries += 1
            this.lastSentKey = ''
            this.scheduleFlush(ERROR_RETRY_MS)
          }
          continue
        }
      } else if (msg.evt === 'ERROR') {
        const code = msg.data?.code ?? 0
        const message = msg.data?.message || 'Unknown Discord IPC error'
        console.warn(`[discord-rpc] error (${code}): ${message}`)
        continue
      }

      if (msg.cmd === 'DISPATCH' && msg.evt === 'READY') {
        this.ready = true
        this.lastSentKey = ''
        this.errorRetries = 0
        this.readyResolver?.(true)
        this.onStatus?.(true)
        this.subscribe('ACTIVITY_JOIN')
        if (this.lastActivity) this.scheduleFlush()
      } else if (msg.cmd === 'DISPATCH' && msg.evt === 'ACTIVITY_JOIN' && msg.data?.secret) {
        this.onJoinInvite?.(msg.data.secret)
      }
    }
  }

  private subscribe(evt: string) {
    if (!this.socket || !this.ready) return
    try {
      this.socket.write(encodePacket(OP_FRAME, { cmd: 'SUBSCRIBE', evt, nonce: randomUUID() }))
    } catch {}
  }

  private handleDisconnect() {
    const wasReady = this.ready
    this.ready = false
    this.socket = null
    this.recvBuf = Buffer.alloc(0)
    this.lastSentKey = ''
    this.pendingNonces.clear()
    this.clearFlushTimer()
    this.readyResolver?.(false)
    if (wasReady) this.onStatus?.(false)
    if (this.enabled && !this.disposed) this.startReconnectLoop()
  }

  clearAndClose() {
    this.clearFlushTimer()
    if (this.socket && this.ready) {
      this.sendActivityNow(null, 'null')
    }
    try {
      this.socket?.destroy()
    } catch {}
    this.handleDisconnect()
    if (!this.enabled || this.disposed) this.stopReconnectLoop()
  }

  dispose() {
    this.disposed = true
    this.enabled = false
    this.stopReconnectLoop()
    this.clearAndClose()
  }
}
