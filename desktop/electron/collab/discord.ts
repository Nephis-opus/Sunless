// Zero-dependency Discord Rich Presence + 1-click Join over local Discord IPC pipe.
// Gracefully no-ops when Discord isn't running, disabled in Settings, or no App ID is configured.

import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { connect, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const OP_HANDSHAKE = 0
const OP_FRAME = 1
const OP_CLOSE = 2

export type DiscordActivityInput = {
  details: string
  state?: string
  joinCode?: string
  partyId?: string
  partySize?: number
  partyMax?: number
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
  private enabled = false
  private clientId = ''
  private recvBuf = Buffer.alloc(0)
  private lastActivity: DiscordActivityInput | null = null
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
      void this.connect()
    } else if (this.lastActivity) {
      this.pushActivity(this.lastActivity)
    }
  }

  setActivity(activity: DiscordActivityInput | null) {
    this.lastActivity = activity
    if (!this.enabled) return
    if (!this.isConnected()) {
      void this.connect()
      return
    }
    this.pushActivity(activity)
  }

  private pushActivity(activity: DiscordActivityInput | null) {
    if (!this.socket || !this.ready) return
    const payload: Record<string, unknown> = {
      cmd: 'SET_ACTIVITY',
      nonce: randomUUID(),
      args: {
        pid: process.pid,
        activity: activity
          ? {
              details: activity.details.slice(0, 128),
              state: activity.state ? activity.state.slice(0, 128) : undefined,
              timestamps: { start: this.startTimestamp },
              ...(activity.joinCode && activity.partyId
                ? {
                    party: {
                      id: activity.partyId.slice(0, 64),
                      size: [Math.max(1, activity.partySize || 1), Math.max(2, activity.partyMax || 8)],
                    },
                    secrets: {
                      join: activity.joinCode,
                    },
                  }
                : {}),
            }
          : null,
      },
    }
    try {
      this.socket.write(encodePacket(OP_FRAME, payload))
    } catch {}
  }

  private async connect() {
    if (this.connecting || !this.enabled || !this.clientId) return
    this.connecting = true
    try {
      const paths = candidatePipePaths()
      for (const p of paths) {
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
      const done = (ok: boolean) => {
        if (settled) return
        settled = true
        resolve(ok)
      }
      const sock = connect(pipePath)
      const timeout = setTimeout(() => {
        sock.destroy()
        done(false)
      }, 1200)

      sock.once('connect', () => {
        clearTimeout(timeout)
        this.socket = sock
        this.recvBuf = Buffer.alloc(0)
        try {
          sock.write(encodePacket(OP_HANDSHAKE, { v: 1, client_id: this.clientId }))
        } catch {
          sock.destroy()
          done(false)
          return
        }
        done(true)
      })

      sock.on('data', (chunk: Buffer | string) => {
        this.handleChunk(typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk)
      })

      sock.once('error', () => {
        clearTimeout(timeout)
        if (this.socket === sock) this.handleDisconnect()
        done(false)
      })

      sock.once('close', () => {
        clearTimeout(timeout)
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
      let msg: { cmd?: string; evt?: string; data?: { secret?: string } }
      try {
        msg = JSON.parse(body)
      } catch {
        continue
      }
      if (msg.cmd === 'DISPATCH' && msg.evt === 'READY') {
        this.ready = true
        this.onStatus?.(true)
        this.subscribe('ACTIVITY_JOIN')
        if (this.lastActivity) this.pushActivity(this.lastActivity)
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
    if (wasReady) this.onStatus?.(false)
  }

  clearAndClose() {
    if (this.socket && this.ready) {
      this.pushActivity(null)
    }
    try {
      this.socket?.destroy()
    } catch {}
    this.handleDisconnect()
  }

  dispose() {
    this.enabled = false
    this.clearAndClose()
  }
}
