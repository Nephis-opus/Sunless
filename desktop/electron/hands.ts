import { randomBytes } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

export type ToolImage = { data: string; mime: string }
export type ToolOutput = string | { text: string; images?: ToolImage[] }

export type Tool = {
  name: string
  description: string
  input: Record<string, unknown>
  required?: string[]
  // A complete JSON schema, for tools passed through from another MCP server.
  schema?: Record<string, unknown>
  run(args: Record<string, unknown>): Promise<ToolOutput>
}

type Rpc = { jsonrpc: '2.0'; id?: string | number | null; method?: string; params?: any }

type Grant = { tools: Tool[]; instructions?: string }

const VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05']
const DEFAULT_INSTRUCTIONS = 'Tools from the Sunless room you are working in: the room\'s shared memory, the Sunless browser the person can watch, and any tools they connected.'
const MAX_BODY_BYTES = 10_000_000

const isLoopbackOrigin = (origin: string) => {
  try {
    const u = new URL(origin)
    return u.hostname === '127.0.0.1' || u.hostname === 'localhost' || u.hostname === '::1'
  } catch {
    return false
  }
}

// One MCP server for room turns plus an optional persistent grant for external MCP clients
// (e.g. Antigravity) on loopback. Each turn gets its own URL, and the URL is the credential:
// it names the tools that turn may use and stops working when the turn ends.
export class Hands {
  private server: Server | null = null
  private grants = new Map<string, Grant>()
  private port = 0

  async start(preferredPort = 0) {
    if (this.server) return
    const listenOnce = (port: number) => new Promise<void>((ok, fail) => {
      const server = createServer((req, res) => { this.handle(req, res).catch(() => this.send(res, 500, { error: 'internal' })) })
      server.requestTimeout = 0
      server.headersTimeout = 0
      server.once('error', fail)
      server.listen(port, '127.0.0.1', () => {
        server.removeListener('error', fail)
        this.server = server
        this.port = (server.address() as AddressInfo).port
        ok()
      })
    })
    try {
      await listenOnce(preferredPort)
    } catch (e) {
      if (preferredPort > 0 && (e as NodeJS.ErrnoException)?.code === 'EADDRINUSE') {
        await listenOnce(0)
        return
      }
      this.server = null
      throw e
    }
  }

  portOf() {
    return this.port
  }

  stop() {
    try { this.server?.closeAllConnections?.() } catch {}
    try { this.server?.close() } catch {}
    this.server = null
    this.port = 0
  }

  grant(tools: Tool[], instructions?: string) {
    // Without a server the agents run without the room's tools rather than call a dead address.
    if (!this.port) return { url: '', revoke: () => {} }
    const token = randomBytes(18).toString('base64url')
    this.grants.set(token, { tools, instructions })
    return { url: `http://127.0.0.1:${this.port}/mcp/${token}`, revoke: () => this.grants.delete(token) }
  }

  grantPersistent(token: string, tools: Tool[], instructions?: string) {
    if (!this.port || !/^[\w-]{16,}$/.test(token)) return { url: '', revoke: () => {} }
    this.grants.set(token, { tools, instructions })
    return { url: `http://127.0.0.1:${this.port}/mcp/${token}`, revoke: () => this.grants.delete(token) }
  }

  private send(res: ServerResponse, status: number, body?: unknown) {
    if (res.headersSent) return
    if (body === undefined) {
      res.writeHead(status).end()
      return
    }
    res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
  }

  private async handle(req: IncomingMessage, res: ServerResponse) {
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : ''
    if (origin && !isLoopbackOrigin(origin)) return this.send(res, 403, { error: 'Forbidden origin' })

    // The token is the last part of the URL, or a bearer header for a CLI that takes it that way.
    const token = req.url?.match(/^\/mcp\/([\w-]+)/)?.[1] ?? req.headers.authorization?.match(/^Bearer\s+([\w-]+)$/i)?.[1]
    const grant = token ? this.grants.get(token) : undefined
    if (!grant) return this.send(res, 404, { error: 'This turn has ended' })
    if (req.method === 'DELETE') return this.send(res, 200)
    if (req.method !== 'POST') return this.send(res, 405)

    const chunks: Buffer[] = []
    let bytes = 0
    for await (const chunk of req) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      bytes += buf.length
      if (bytes > MAX_BODY_BYTES) return this.send(res, 413)
      chunks.push(buf)
    }
    const raw = Buffer.concat(chunks).toString('utf8')
    let body: Rpc | Rpc[]
    try { body = JSON.parse(raw) } catch { return this.send(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }) }

    const batch = Array.isArray(body) ? body : [body]
    const replies = (await Promise.all(batch.map((m) => this.reply(m, grant)))).filter((r) => r !== null)
    if (!replies.length) return this.send(res, 202)
    this.send(res, 200, Array.isArray(body) ? replies : replies[0])
  }

  private async reply(m: Rpc, grant: Grant) {
    if (m.id === undefined || m.id === null) return null
    const ok = (result: unknown) => ({ jsonrpc: '2.0', id: m.id, result })
    const fail = (code: number, message: string) => ({ jsonrpc: '2.0', id: m.id, error: { code, message } })
    switch (m.method) {
      case 'initialize': {
        const asked = m.params?.protocolVersion
        return ok({
          protocolVersion: VERSIONS.includes(asked) ? asked : VERSIONS[0],
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'sunless', version: '1' },
          instructions: grant.instructions ?? DEFAULT_INSTRUCTIONS,
        })
      }
      case 'ping':
        return ok({})
      case 'tools/list':
        return ok({
          tools: grant.tools.map((t) => ({
            name: t.name,
            description: t.description,
            inputSchema: t.schema ?? { type: 'object', properties: t.input, required: t.required ?? Object.keys(t.input) },
          })),
        })
      case 'tools/call': {
        const tool = grant.tools.find((t) => t.name === m.params?.name)
        if (!tool) return fail(-32602, `Unknown tool ${m.params?.name}`)
        try {
          const raw = await tool.run(m.params?.arguments ?? {})
          const text = typeof raw === 'string' ? raw : raw.text
          const images = typeof raw === 'string' ? [] : (raw.images ?? [])
          return ok({
            content: [
              { type: 'text', text },
              ...images.map((img) => ({ type: 'image', data: img.data, mimeType: img.mime })),
            ],
          })
        } catch (e) {
          return ok({ content: [{ type: 'text', text: e instanceof Error ? e.message : String(e) }], isError: true })
        }
      }
      default:
        return fail(-32601, `Method not found: ${m.method}`)
    }
  }
}
