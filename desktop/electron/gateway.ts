import { randomUUID, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { Connector, CookieProvider, StackedAccount, Usage } from '../shared/types'
import { applyKimiWebSearchModelId, ORBIT_PROXY_MODELS, sanitizeOrbitGenerationPatch, type OrbitSamplingParams } from '../shared/orbit'
import { checkKimiAccounts, KIMI_GATEWAY_MODELS, streamKimiStep } from './auth/kimi'
import { checkCodexPool, decodeCodexPool, mergeCodexPoolUpdate } from './auth/codex'
import { streamOpenAiStep } from './auth/openai'
import { streamCodexStep } from './auth/stream'
import type { VaultCredential } from './cookies'

export const DEFAULT_GATEWAY_PORT = 6969

const MAX_BODY_BYTES = 12 * 1024 * 1024
const MODELS_CACHE_TTL_MS = 30_000

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-API-Key',
}

export type GatewayDeps = {
  readKeys: () => Record<string, string>
  writeKey: (key: string, value: string) => void
  getSelectedModels?: () => Record<string, string>
  getConnectors?: () => Connector[]
  getCookieCredentials?: (provider: CookieProvider) => VaultCredential[]
  markCookieStatus?: (id: string, status: StackedAccount['status'], warning?: string) => void
  updateCookieToken?: (id: string, nextToken: string) => void
  getKimiWebSearch?: () => boolean
  getApiKey?: () => string
  onProxyIntercept?: (input: { model: string; messages: { role: string; content: string }[] }) => { botName: string; systemLength: number } | void
}

export type GatewayModelEntry = {
  id: string
  object: 'model'
  created: number
  owned_by: string
  name?: string
  model?: string
  providerLabel?: string
}

function parseBodySampling(body: Record<string, unknown>): OrbitSamplingParams {
  const clean = sanitizeOrbitGenerationPatch({
    temperature: body.temperature,
    maxTokens: body.max_tokens,
    topP: body.top_p,
    topK: body.top_k,
    minP: body.min_p,
    repPenalty: body.repetition_penalty,
    freqPenalty: body.frequency_penalty,
    presPenalty: body.presence_penalty,
  })
  return {
    ...(clean.temperature !== undefined ? { temperature: clean.temperature } : {}),
    ...(clean.maxTokens !== undefined && clean.maxTokens > 0 ? { maxTokens: clean.maxTokens } : {}),
    ...(clean.topP !== undefined && clean.topP > 0 ? { topP: clean.topP } : {}),
    ...(clean.topK !== undefined && clean.topK > 0 ? { topK: clean.topK } : {}),
    ...(clean.minP !== undefined && clean.minP > 0 ? { minP: clean.minP } : {}),
    ...(clean.repPenalty !== undefined && clean.repPenalty > 0 ? { repPenalty: clean.repPenalty } : {}),
    ...(clean.freqPenalty !== undefined && clean.freqPenalty !== 0 ? { freqPenalty: clean.freqPenalty } : {}),
    ...(clean.presPenalty !== undefined && clean.presPenalty !== 0 ? { presPenalty: clean.presPenalty } : {}),
  }
}

type ChatTurn = {
  role: 'user' | 'assistant'
  content: string
}

type GatewayError = Error & { statusCode?: number; code?: string }

function gatewayError(statusCode: number, message: string, code = 'invalid_request_error'): GatewayError {
  const err = new Error(message) as GatewayError
  err.statusCode = statusCode
  err.code = code
  return err
}

function sendJson(res: ServerResponse, status: number, payload: unknown) {
  res.writeHead(status, {
    ...CORS_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
  })
  res.end(JSON.stringify(payload))
}

function sendErrorJson(res: ServerResponse, status: number, message: string, code = 'gateway_error') {
  sendJson(res, status, {
    error: {
      message,
      type: status >= 500 ? 'upstream_error' : 'invalid_request_error',
      code,
    },
  })
}

function statusOfError(err: unknown): number {
  const explicit = (err as GatewayError | null)?.statusCode
  if (typeof explicit === 'number' && explicit >= 400 && explicit <= 599) return explicit
  const msg = err instanceof Error ? err.message : String(err)
  if (/no kimi|not signed in|unauthorized|expired|\b401\b/i.test(msg)) return 401
  if (/quota|rate limit|exhausted|\b429\b/i.test(msg)) return 429
  if (/not found|\b404\b/i.test(msg)) return 404
  if (/invalid|required|empty|\b400\b/i.test(msg)) return 400
  return 502
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    total += buf.length
    if (total > MAX_BODY_BYTES) throw gatewayError(413, 'Request body too large', 'payload_too_large')
    chunks.push(buf)
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim()
  if (!raw) throw gatewayError(400, 'Empty JSON body')
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw gatewayError(400, 'Request body must be a JSON object')
    }
    return parsed as Record<string, unknown>
  } catch (err) {
    if ((err as GatewayError).statusCode) throw err
    throw gatewayError(400, 'Invalid JSON body')
  }
}

function extractText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .map((part) => {
      if (typeof part === 'string') return part
      if (part && typeof part === 'object') {
        const rec = part as Record<string, unknown>
        if (typeof rec.text === 'string') return rec.text
      }
      return ''
    })
    .filter(Boolean)
    .join('\n')
}

function parseMessages(rawMessages: unknown): { system: string; turns: ChatTurn[] } {
  if (!Array.isArray(rawMessages) || !rawMessages.length) {
    throw gatewayError(400, 'messages must be a non-empty array')
  }
  const sysParts: string[] = []
  const turns: ChatTurn[] = []
  for (const item of rawMessages) {
    if (!item || typeof item !== 'object') continue
    const msg = item as Record<string, unknown>
    const role = String(msg.role ?? 'user').toLowerCase()
    const text = extractText(msg.content).trim()
    if (!text) continue
    if (role === 'system' || role === 'developer') {
      sysParts.push(text)
    } else if (role === 'assistant') {
      turns.push({ role: 'assistant', content: text })
    } else {
      turns.push({ role: 'user', content: text })
    }
  }
  if (!turns.length) {
    turns.push({ role: 'user', content: 'Hello' })
  }
  return { system: sysParts.join('\n\n'), turns }
}

/** Local OpenAI-compatible HTTP gateway backed exclusively by stacked Kimi accounts. */
export class OpenAIGateway {
  private server: Server | null = null
  private boundPort = 0
  private cachedModels: { at: number; fingerprint: string; list: GatewayModelEntry[] } | null = null

  constructor(private readonly deps: GatewayDeps) {}

  getPort(): number {
    return this.boundPort
  }

  invalidate() {
    this.cachedModels = null
  }

  public invalidateCache() {
    this.cachedModels = null
  }

  async start(port = DEFAULT_GATEWAY_PORT): Promise<number> {
    if (this.server && this.boundPort && (port === 0 || this.boundPort === port)) {
      return this.boundPort
    }
    if (this.server) await this.stop()

    const srv = createServer((req, res) => {
      void this.handleRequest(req, res).catch((err) => {
        if (res.headersSent) {
          try { res.end() } catch {}
          return
        }
        const status = statusOfError(err)
        const msg = err instanceof Error ? err.message : String(err)
        sendErrorJson(res, status, msg, (err as GatewayError)?.code || 'gateway_error')
      })
    })

    await new Promise<void>((resolve, reject) => {
      const onError = (err: Error) => {
        srv.removeListener('listening', onListening)
        reject(err)
      }
      const onListening = () => {
        srv.removeListener('error', onError)
        const addr = srv.address()
        this.boundPort = typeof addr === 'object' && addr ? addr.port : port
        resolve()
      }
      srv.once('error', onError)
      srv.once('listening', onListening)
      srv.listen(port, '127.0.0.1')
    })

    this.server = srv
    return this.boundPort
  }

  async stop(): Promise<void> {
    const srv = this.server
    this.server = null
    this.boundPort = 0
    if (!srv) return
    try { srv.closeAllConnections?.() } catch {}
    await new Promise<void>((resolve) => {
      const done = () => resolve()
      const timer = setTimeout(done, 800)
      timer.unref?.()
      srv.close(() => { clearTimeout(timer); done() })
    })
  }

  private persistCodexKey(encoded: string) {
    const latest = this.deps.readKeys()['codex-oauth'] ?? ''
    const merged = mergeCodexPoolUpdate(latest, encoded)
    if (merged) this.deps.writeKey('codex-oauth', merged)
  }

  private async discoverModels(forceRefresh = false): Promise<GatewayModelEntry[]> {
    const keys = this.deps.readKeys()
    const codexRaw = keys['codex-oauth'] ?? ''
    const kimiCreds = this.deps.getCookieCredentials?.('kimi') ?? []
    const customConns = (this.deps.getConnectors?.() ?? []).filter((c) => c.kind === 'openai' && c.enabled !== false && c.base && c.model)
    const fingerprint = JSON.stringify({
      kimi: kimiCreds.map((a) => `${a.id}:${a.status}`),
      cdx: decodeCodexPool(codexRaw).accounts.map((a) => a.id),
      custom: customConns.map((c) => `${c.id}:${c.name}:${c.base}:${c.model}`),
    })
    if (!forceRefresh && this.cachedModels && this.cachedModels.fingerprint === fingerprint && Date.now() - this.cachedModels.at < MODELS_CACHE_TTL_MS) {
      return this.cachedModels.list
    }
    const created = Math.floor(Date.now() / 1000)
    const list: GatewayModelEntry[] = []
    const seen = new Set<string>()
    const add = (id: string, owner: string, meta?: { name?: string; model?: string; providerLabel?: string }) => {
      const clean = id.trim()
      if (!clean || seen.has(clean)) return
      seen.add(clean)
      list.push({ id: clean, object: 'model', created, owned_by: owner, ...(meta ?? {}) })
    }
    for (const c of customConns) {
      add(`custom/${c.id}`, 'proxy', {
        name: c.name || c.model || 'Custom Proxy',
        model: c.model,
        providerLabel: 'Proxy',
      })
    }
    const tasks: Promise<void>[] = []
    if (kimiCreds.length > 0) {
      tasks.push((async () => {
        try {
          const check = await checkKimiAccounts(kimiCreds, this.deps.markCookieStatus, this.deps.updateCookieToken)
          for (const m of check.models) add(m, 'kimi')
        } catch {
          for (const m of KIMI_GATEWAY_MODELS) add(m, 'kimi')
        }
      })())
    }
    if (decodeCodexPool(codexRaw).accounts.length > 0) {
      tasks.push((async () => {
        try {
          const check = await checkCodexPool(codexRaw, (enc) => this.persistCodexKey(enc))
          for (const m of check.models) add(m, 'codex')
        } catch {}
        const sel = this.deps.getSelectedModels?.()['codex-oauth']
        if (sel) add(sel, 'codex')
      })())
    }
    await Promise.all(tasks)
    this.cachedModels = { at: Date.now(), fingerprint, list }
    return list
  }

  private isAuthorized(req: IncomingMessage): boolean {
    const expected = (this.deps.getApiKey?.() ?? '').trim()
    if (!expected) return true
    const authHeader = String(req.headers.authorization ?? '').trim()
    const xApiKey = String(req.headers['x-api-key'] ?? '').trim()
    const provided = /^bearer\s+/i.test(authHeader)
      ? authHeader.replace(/^bearer\s+/i, '').trim()
      : xApiKey
    if (!provided) return false
    const a = Buffer.from(provided, 'utf8')
    const b = Buffer.from(expected, 'utf8')
    return a.length === b.length && timingSafeEqual(a, b)
  }

  private async handleRequest(req: IncomingMessage, res: ServerResponse) {
    const method = (req.method ?? 'GET').toUpperCase()
    const path = new URL(req.url ?? '/', 'http://127.0.0.1').pathname.replace(/\/+$/, '') || '/'

    if (method === 'OPTIONS') {
      res.writeHead(204, CORS_HEADERS)
      res.end()
      return
    }

    if (method === 'GET' && (path === '/' || path === '/health' || path === '/v1')) {
      sendJson(res, 200, { status: 'ok', service: 'sunless-gateway', port: this.boundPort })
      return
    }

    if (!this.isAuthorized(req)) {
      sendErrorJson(res, 401, 'Invalid or missing API key.', 'invalid_api_key')
      return
    }

    if (method === 'GET' && (path === '/v1/models' || path === '/models')) {
      const list = await this.discoverModels(false)
      sendJson(res, 200, { object: 'list', data: list })
      return
    }

    if (method === 'POST' && (path === '/v1/chat/completions' || path === '/chat/completions')) {
      await this.handleChatCompletions(req, res)
      return
    }

    sendErrorJson(res, 404, `Unknown endpoint: ${method} ${path}`, 'not_found')
  }

  private async handleChatCompletions(req: IncomingMessage, res: ServerResponse) {
    const body = await readJsonBody(req)
    const keys = this.deps.readKeys()
    const codexRaw = keys['codex-oauth'] ?? ''
    const hasCodex = decodeCodexPool(codexRaw).accounts.length > 0
    const accounts = this.deps.getCookieCredentials?.('kimi') ?? []

    const rawModel = typeof body.model === 'string' && body.model.trim() ? body.model.trim() : ''
    const lowerModel = rawModel.toLowerCase()
    const isProxyIntercept =
      (ORBIT_PROXY_MODELS as readonly string[]).includes(lowerModel) ||
      lowerModel.startsWith('orbit-proxy') ||
      lowerModel.startsWith('s-connect')

    if (isProxyIntercept && this.deps.onProxyIntercept) {
      const id = `chatcmpl-${randomUUID().replace(/-/g, '').slice(0, 24)}`
      const created = Math.floor(Date.now() / 1000)
      const stream = body.stream === true
      const rawMessages = Array.isArray(body.messages) ? body.messages : []
      const captured = rawMessages
        .filter((m): m is Record<string, unknown> => Boolean(m && typeof m === 'object'))
        .map((m) => ({
          role: typeof m.role === 'string' ? m.role.trim().toLowerCase() : 'user',
          content: extractText(m.content),
        }))
        .filter((m) => m.content.length > 0)
      const info = this.deps.onProxyIntercept({ model: rawModel || 'orbit-proxy', messages: captured })
      const botName = info?.botName || 'Character'
      const sysLen = info?.systemLength ?? 0
      const replyText = `[Sunless Orbit]: Intercepted & unmasked directives for ${botName} (${sysLen} chars). Saved to your Orbit vault.`
      if (stream) {
        res.writeHead(200, {
          ...CORS_HEADERS,
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
        })
        res.write(`data: ${JSON.stringify({ id, object: 'chat.completion.chunk', created, model: rawModel || 'orbit-proxy', choices: [{ index: 0, delta: { role: 'assistant', content: replyText }, finish_reason: null }] })}\n\n`)
        res.write(`data: ${JSON.stringify({ id, object: 'chat.completion.chunk', created, model: rawModel || 'orbit-proxy', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })}\n\n`)
        res.write('data: [DONE]\n\n')
        res.end()
        return
      }
      sendJson(res, 200, {
        id,
        object: 'chat.completion',
        created,
        model: rawModel || 'orbit-proxy',
        choices: [{ index: 0, message: { role: 'assistant', content: replyText }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
      })
      return
    }

    if (rawModel.startsWith('custom/')) {
      const connId = rawModel.slice('custom/'.length).trim()
      const conn = (this.deps.getConnectors?.() ?? []).find((c) => c.kind === 'openai' && c.id === connId)
      if (!conn || !conn.base || !conn.model) {
        throw gatewayError(404, `Custom proxy preset "${connId}" not found or incomplete`, 'model_not_found')
      }
      const apiKey = keys[`conn:${conn.id}`] ?? ''
      const stream = body.stream === true
      const { system, turns } = parseMessages(body.messages)
      const sampling = parseBodySampling(body)
      const id = `chatcmpl-${randomUUID().replace(/-/g, '').slice(0, 24)}`
      const created = Math.floor(Date.now() / 1000)
      const ac = new AbortController()
      req.on('close', () => { if (!res.writableEnded) ac.abort() })
      const usage: Usage = { input: 0, output: 0, cached: 0, cost: 0 }

      if (stream) {
        res.writeHead(200, {
          ...CORS_HEADERS,
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
        })
        const sendChunk = (delta: Record<string, unknown>, finishReason: string | null = null) => {
          if (res.writableEnded) return
          res.write(
            `data: ${JSON.stringify({
              id,
              object: 'chat.completion.chunk',
              created,
              model: conn.model,
              choices: [{ index: 0, delta, finish_reason: finishReason }],
            })}\n\n`,
          )
        }
        sendChunk({ role: 'assistant' })
        try {
          await streamOpenAiStep({
            baseUrl: conn.base,
            apiKey,
            model: conn.model,
            system,
            turns,
            sampling,
            signal: ac.signal,
            pushRaw: (d) => { if (d) sendChunk({ content: d }) },
            pushReasoning: (d) => { if (d) sendChunk({ reasoning_content: d }) },
            usage,
          })
          sendChunk({}, 'stop')
          res.write('data: [DONE]\n\n')
        } catch (err) {
          if (!res.writableEnded) {
            const msg = err instanceof Error ? err.message : String(err)
            res.write(`data: ${JSON.stringify({ error: { message: msg, type: 'upstream_error' } })}\n\n`)
            res.write('data: [DONE]\n\n')
          }
        } finally {
          if (!res.writableEnded) res.end()
        }
        return
      }

      let content = ''
      let reasoning = ''
      await streamOpenAiStep({
        baseUrl: conn.base,
        apiKey,
        model: conn.model,
        system,
        turns,
        sampling,
        signal: ac.signal,
        pushRaw: (d) => { content += d },
        pushReasoning: (d) => { reasoning += d },
        usage,
      })
      sendJson(res, 200, {
        id,
        object: 'chat.completion',
        created,
        model: conn.model,
        choices: [
          {
            index: 0,
            message: {
              role: 'assistant',
              content,
              ...(reasoning ? { reasoning_content: reasoning } : {}),
            },
            finish_reason: 'stop',
          },
        ],
        usage: {
          prompt_tokens: usage.input,
          completion_tokens: usage.output,
          total_tokens: usage.input + usage.output,
        },
      })
      return
    }

    const isCodexModel =
      rawModel.startsWith('codex/') ||
      (!rawModel.startsWith('kimi/') && /^(?:gpt-|o[134](?:-|$))/i.test(rawModel)) ||
      (!rawModel && !accounts.length && hasCodex)

    if (isCodexModel) {
      if (!hasCodex) throw gatewayError(401, 'ChatGPT / Codex is not signed in', 'unauthenticated')
      const actualModel = rawModel.startsWith('codex/')
        ? rawModel.slice('codex/'.length).trim()
        : (rawModel || this.deps.getSelectedModels?.()['codex-oauth'] || 'gpt-5.6-luna-medium')
      const stream = body.stream === true
      const { system, turns } = parseMessages(body.messages)
      const codexInput = turns.map((t) => ({ role: t.role, content: t.content }))
      const id = `chatcmpl-${randomUUID().replace(/-/g, '').slice(0, 24)}`
      const created = Math.floor(Date.now() / 1000)
      const ac = new AbortController()
      req.on('close', () => { if (!res.writableEnded) ac.abort() })
      const usage: Usage = { input: 0, output: 0, cached: 0, cost: 0 }

      if (stream) {
        res.writeHead(200, {
          ...CORS_HEADERS,
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
        })
        const sendChunk = (delta: Record<string, unknown>, finishReason: string | null = null) => {
          if (res.writableEnded) return
          res.write(
            `data: ${JSON.stringify({
              id,
              object: 'chat.completion.chunk',
              created,
              model: actualModel,
              choices: [{ index: 0, delta, finish_reason: finishReason }],
            })}\n\n`,
          )
        }
        sendChunk({ role: 'assistant' })
        try {
          await streamCodexStep({
            rawKey: codexRaw,
            model: actualModel,
            system,
            input: codexInput,
            tools: [],
            sendNative: false,
            signal: ac.signal,
            pushRaw: (d) => { if (d) sendChunk({ content: d }) },
            usage,
            onKeyUpdate: (enc) => this.persistCodexKey(enc),
          })
          sendChunk({}, 'stop')
          res.write('data: [DONE]\n\n')
        } catch (err) {
          if (!res.writableEnded) {
            const msg = err instanceof Error ? err.message : String(err)
            res.write(`data: ${JSON.stringify({ error: { message: msg, type: 'upstream_error' } })}\n\n`)
            res.write('data: [DONE]\n\n')
          }
        } finally {
          if (!res.writableEnded) res.end()
        }
        return
      }

      let content = ''
      await streamCodexStep({
        rawKey: codexRaw,
        model: actualModel,
        system,
        input: codexInput,
        tools: [],
        sendNative: false,
        signal: ac.signal,
        pushRaw: (d) => { if (d) content += d },
        usage,
        onKeyUpdate: (enc) => this.persistCodexKey(enc),
      })
      sendJson(res, 200, {
        id,
        object: 'chat.completion',
        created,
        model: actualModel,
        choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
        usage: { prompt_tokens: usage.input, completion_tokens: usage.output, total_tokens: usage.input + usage.output },
      })
      return
    }

    if (!accounts.length) {
      throw gatewayError(401, 'No Kimi tokens stacked in Cookies', 'unauthenticated')
    }

    const kimiModel = rawModel || 'kimi-k3-agent-high'
    const baseKimiModel = kimiModel.startsWith('kimi/') ? kimiModel.slice('kimi/'.length).trim() : kimiModel
    const bodyWebSearch =
      typeof body.web_search === 'boolean'
        ? body.web_search
        : typeof body.enable_search === 'boolean'
          ? body.enable_search
          : undefined
    const effectiveWebSearch = bodyWebSearch ?? (this.deps.getKimiWebSearch?.() === true ? true : undefined)
    const actualModel = applyKimiWebSearchModelId(baseKimiModel, effectiveWebSearch)
    const stream = body.stream === true
    const reasoningEffort = typeof body.reasoning_effort === 'string' ? body.reasoning_effort : undefined
    const { system, turns } = parseMessages(body.messages)

    const id = `chatcmpl-${randomUUID().replace(/-/g, '').slice(0, 24)}`
    const created = Math.floor(Date.now() / 1000)
    const ac = new AbortController()
    req.on('close', () => { if (!res.writableEnded) ac.abort() })
    const usage: Usage = { input: 0, output: 0, cached: 0, cost: 0 }

    if (stream) {
      res.writeHead(200, {
        ...CORS_HEADERS,
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
      })
      const sendChunk = (delta: Record<string, unknown>, finishReason: string | null = null) => {
        if (res.writableEnded) return
        res.write(
          `data: ${JSON.stringify({
            id,
            object: 'chat.completion.chunk',
            created,
            model: actualModel,
            choices: [{ index: 0, delta, finish_reason: finishReason }],
          })}\n\n`,
        )
      }
      sendChunk({ role: 'assistant' })
      try {
        await streamKimiStep({
          accounts,
          model: actualModel,
          system,
          turns,
          signal: ac.signal,
          reasoningEffort,
          pushRaw: (d) => { if (d) sendChunk({ content: d }) },
          pushReasoning: (d) => { if (d) sendChunk({ reasoning_content: d }) },
          usage,
          onAccountStatus: (accId, status, warning) => {
            this.deps.markCookieStatus?.(accId, status, warning)
            this.invalidateCache()
          },
          onRefreshToken: (accId, nextToken) => {
            this.deps.updateCookieToken?.(accId, nextToken)
          },
        })
        sendChunk({}, 'stop')
        res.write('data: [DONE]\n\n')
      } catch (err) {
        if (!res.writableEnded) {
          const msg = err instanceof Error ? err.message : String(err)
          res.write(`data: ${JSON.stringify({ error: { message: msg, type: 'upstream_error' } })}\n\n`)
          res.write('data: [DONE]\n\n')
        }
      } finally {
        if (!res.writableEnded) res.end()
      }
      return
    }

    let content = ''
    let reasoning = ''
    await streamKimiStep({
      accounts,
      model: actualModel,
      system,
      turns,
      signal: ac.signal,
      reasoningEffort,
      pushRaw: (d) => { content += d },
      pushReasoning: (d) => { reasoning += d },
      usage,
      onAccountStatus: (accId, status, warning) => {
        this.deps.markCookieStatus?.(accId, status, warning)
        this.invalidateCache()
      },
      onRefreshToken: (accId, nextToken) => {
        this.deps.updateCookieToken?.(accId, nextToken)
      },
    })

    sendJson(res, 200, {
      id,
      object: 'chat.completion',
      created,
      model: actualModel,
      choices: [
        {
          index: 0,
          message: {
            role: 'assistant',
            content,
            ...(reasoning ? { reasoning_content: reasoning } : {}),
          },
          finish_reason: 'stop',
        },
      ],
      usage: {
        prompt_tokens: usage.input,
        completion_tokens: usage.output,
        total_tokens: usage.input + usage.output,
      },
    })
  }

  public async listConnectedModels(): Promise<GatewayModelEntry[]> {
    return this.discoverModels(false)
  }

  public async complete(opts: {
    model: string
    system: string
    turns: ChatTurn[]
    sampling?: OrbitSamplingParams
    signal: AbortSignal
    onDelta: (delta: string, kind?: 'content' | 'reasoning') => void
  }): Promise<{ usage: Usage; model: string }> {
    const keys = this.deps.readKeys()
    const codexRaw = keys['codex-oauth'] ?? ''
    const hasCodex = decodeCodexPool(codexRaw).accounts.length > 0
    const accounts = this.deps.getCookieCredentials?.('kimi') ?? []
    const rawModel = String(opts.model || '').trim()
    const effectiveModel = rawModel === 'default' ? '' : rawModel
    const usage: Usage = { input: 0, output: 0, cached: 0, cost: 0 }
    const customConns = (this.deps.getConnectors?.() ?? []).filter(
      (c) => c.kind === 'openai' && c.enabled !== false && c.base && c.model,
    )

    if (effectiveModel.startsWith('custom/') || (!effectiveModel && !accounts.length && !hasCodex && customConns.length > 0)) {
      const conn = effectiveModel.startsWith('custom/')
        ? (this.deps.getConnectors?.() ?? []).find(
            (c) => c.kind === 'openai' && c.id === effectiveModel.slice('custom/'.length).trim(),
          )
        : customConns[0]
      if (!conn || !conn.base || !conn.model) {
        const missingId = effectiveModel.slice('custom/'.length).trim()
        throw gatewayError(404, `Custom proxy preset "${missingId}" not found. Open Proxies to add or pick one.`, 'model_not_found')
      }
      const apiKey = keys[`conn:${conn.id}`] ?? ''
      await streamOpenAiStep({
        baseUrl: conn.base,
        apiKey,
        model: conn.model,
        system: opts.system,
        turns: opts.turns,
        sampling: opts.sampling,
        signal: opts.signal,
        pushRaw: (d) => { if (d) opts.onDelta(d, 'content') },
        pushReasoning: (d) => { if (d) opts.onDelta(d, 'reasoning') },
        usage,
      })
      return { usage, model: conn.model }
    }

    if (!effectiveModel && !accounts.length && !hasCodex) {
      throw gatewayError(
        401,
        'No model provider connected. Add a custom proxy preset, or sign in to Kimi or Codex.',
        'unauthenticated',
      )
    }

    const isCodexModel =
      effectiveModel.startsWith('codex/') ||
      (!effectiveModel.startsWith('kimi/') && /^(?:gpt-|o[134](?:-|$))/i.test(effectiveModel)) ||
      (!effectiveModel && !accounts.length && hasCodex)

    if (isCodexModel) {
      if (!hasCodex) throw gatewayError(401, 'ChatGPT / Codex is not signed in', 'unauthenticated')
      const actualModel = effectiveModel.startsWith('codex/')
        ? effectiveModel.slice('codex/'.length).trim()
        : (effectiveModel || this.deps.getSelectedModels?.()['codex-oauth'] || 'gpt-5.6-luna-medium')
      await streamCodexStep({
        rawKey: codexRaw,
        model: actualModel,
        system: opts.system,
        input: opts.turns.map((t) => ({ role: t.role, content: t.content })),
        tools: [],
        sendNative: false,
        signal: opts.signal,
        pushRaw: (d) => { if (d) opts.onDelta(d, 'content') },
        usage,
        onKeyUpdate: (enc) => this.persistCodexKey(enc),
      })
      return { usage, model: actualModel }
    }

    if (!accounts.length) {
      throw gatewayError(401, 'No Kimi tokens stacked in Cookies', 'unauthenticated')
    }
    const kimiModel = effectiveModel || 'kimi-k3-agent-high'
    const actualModel = kimiModel.startsWith('kimi/') ? kimiModel.slice('kimi/'.length).trim() : kimiModel
    await streamKimiStep({
      accounts,
      model: actualModel,
      system: opts.system,
      turns: opts.turns,
      signal: opts.signal,
      pushRaw: (d) => { if (d) opts.onDelta(d, 'content') },
      pushReasoning: (d) => { if (d) opts.onDelta(d, 'reasoning') },
      usage,
      onAccountStatus: (accId, status, warning) => {
        this.deps.markCookieStatus?.(accId, status, warning)
        this.invalidateCache()
      },
      onRefreshToken: (accId, nextToken) => {
        this.deps.updateCookieToken?.(accId, nextToken)
      },
    })
    return { usage, model: actualModel }
  }
}
