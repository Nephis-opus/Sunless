import { resolveCodexModel } from '../../shared/models'
import type { Usage } from '../../shared/types'
import type { Tool } from '../hands'
import {
  CODEX_BASE_URL,
  CODEX_USER_AGENT,
  decodeCodexPool,
  encodeCodexPool,
  ensureValidCodexBundleForAccount,
  markCodexAccountDrained,
  pickCodexAccount,
  type CodexPool,
  type CodexPoolAccount,
} from './codex'

export type OAuthPendingCall = {
  id: string
  name: string
  args: Record<string, unknown>
  rawArgs?: string
}

export async function* sseLines(res: Response) {
  const reader = res.body!.getReader()
  const decoder = new TextDecoder()
  let buf = ''
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    buf += decoder.decode(value, { stream: true })
    let nl: number
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim()
      buf = buf.slice(nl + 1)
      if (line) yield line
    }
  }
  if (buf.trim()) yield buf.trim()
}

export function parseSseData(line: string): Record<string, unknown> | null {
  const raw = line.startsWith('data:') ? line.slice(5).trim() : line
  if (!raw || raw === '[DONE]' || line.startsWith('event:')) return null
  try {
    return JSON.parse(raw) as Record<string, unknown>
  } catch {
    return null
  }
}

function parseJsonObj(raw: string): Record<string, unknown> {
  try {
    const p = JSON.parse(raw)
    if (p && typeof p === 'object' && !Array.isArray(p)) return p as Record<string, unknown>
  } catch {}
  return {}
}

function sanitizeSchema(node: unknown): unknown {
  if (!node || typeof node !== 'object' || Array.isArray(node)) return node
  const obj = { ...(node as Record<string, unknown>) }
  if (obj.type === 'array' && !obj.items) obj.items = { type: 'string' }
  if (obj.items) obj.items = sanitizeSchema(obj.items)
  if (obj.properties && typeof obj.properties === 'object' && !Array.isArray(obj.properties)) {
    const nextProps: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(obj.properties as Record<string, unknown>)) {
      nextProps[k] = sanitizeSchema(v)
    }
    obj.properties = nextProps
  }
  return obj
}

function toolSchema(t: Tool): Record<string, unknown> {
  const base = t.schema ?? { type: 'object', properties: t.input, ...(t.required?.length ? { required: t.required } : {}) }
  return sanitizeSchema(base) as Record<string, unknown>
}

async function failResponse(res: Response): Promise<Error> {
  return errorFromBody(res.status, await res.text().catch(() => ''))
}

export function errorFromBody(status: number, body: string): Error {
  let message = body.slice(0, 300)
  try {
    const j = JSON.parse(body) as { error?: { message?: string } | string; message?: string }
    const e = typeof j.error === 'object' ? j.error?.message : j.error
    message = e ?? j.message ?? message
  } catch {}
  return new Error(`${status} ${message}`.trim())
}

export function isQuotaExhaustedResponse(status: number, msg: string): boolean {
  if (status === 429) return true
  return (status === 403 || status === 503) && /RESOURCE_EXHAUSTED|quota|rate.?limit|usage.?limit|exhausted|capacity/i.test(msg)
}

export async function streamCodexStep(params: {
  rawKey: string
  model: string
  system: string
  input: Record<string, unknown>[]
  tools: Tool[]
  sendNative: boolean
  signal: AbortSignal
  pushRaw: (d?: string) => void
  usage: Usage
  onKeyUpdate?: (encoded: string) => void
}): Promise<OAuthPendingCall[]> {
  const { rawKey, model, system, input, tools, sendNative, signal, pushRaw, usage, onKeyUpdate } = params

  let pool: CodexPool = decodeCodexPool(rawKey)
  if (!pool.accounts.length) throw new Error('Not signed in with ChatGPT')

  const resolvedCodex = resolveCodexModel(model)

  const persistPool = (next: CodexPool) => {
    pool = next
    const encoded = encodeCodexPool(next)
    if (encoded) onKeyUpdate?.(encoded)
  }

  const sendWithAccount = async (account: CodexPoolAccount, forceRefresh: boolean) => {
    const ensured = await ensureValidCodexBundleForAccount(pool, account.id, forceRefresh, onKeyUpdate)
    pool = ensured.pool
    const bundle = ensured.bundle
    const hdrs: Record<string, string> = {
      Authorization: `Bearer ${bundle.accessToken}`,
      originator: 'codex_cli_rs',
      'User-Agent': CODEX_USER_AGENT,
      Accept: 'text/event-stream',
      'Content-Type': 'application/json',
    }
    if (bundle.accountId) hdrs['ChatGPT-Account-ID'] = bundle.accountId

    const body: Record<string, unknown> = {
      model: resolvedCodex.upstreamModel,
      instructions: system,
      input,
      ...(resolvedCodex.effort ? { reasoning: { effort: resolvedCodex.effort, summary: 'auto' } } : {}),
      store: false,
      stream: true,
    }
    if (sendNative && tools.length) {
      body.tools = tools.map((t) => ({
        type: 'function',
        name: t.name,
        description: t.description,
        parameters: toolSchema(t),
      }))
      body.tool_choice = 'auto'
      body.parallel_tool_calls = true
    }

    return fetch(`${CODEX_BASE_URL}/responses`, {
      method: 'POST',
      headers: hdrs,
      body: JSON.stringify(body),
      signal,
    })
  }

  const attempted = new Set<string>()
  let res: Response | null = null
  let lastError: Error | null = null

  while (attempted.size < pool.accounts.length) {
    const picked = pickCodexAccount(pool)
    let account = picked?.account
    if (picked?.switched) persistPool(picked.pool)
    if (!account || attempted.has(account.id)) {
      account = pool.accounts.find((a) => !attempted.has(a.id))
    }
    if (!account) break
    attempted.add(account.id)

    let candidateRes = await sendWithAccount(account, false)
    if (candidateRes.status === 401) {
      candidateRes = await sendWithAccount(account, true)
    }
    if (candidateRes.ok) {
      res = candidateRes
      break
    }

    const err = await failResponse(candidateRes)
    lastError = err
    if (!isQuotaExhaustedResponse(candidateRes.status, err.message)) {
      throw err
    }

    const drained = markCodexAccountDrained(pool, account.id, err.message)
    const fallback = pickCodexAccount(drained)
    persistPool(fallback ? fallback.pool : drained)
    if (!fallback || attempted.has(fallback.account.id)) {
      throw err
    }
  }

  if (!res || !res.ok) throw lastError ?? new Error('No ChatGPT / Codex account available')

  const pending = new Map<string, { id: string; name: string; args: string }>()
  const calls: OAuthPendingCall[] = []

  for await (const line of sseLines(res)) {
    const o = parseSseData(line)
    if (!o) continue
    const type = typeof o.type === 'string' ? o.type : ''
    if (type === 'response.output_text.delta' && typeof o.delta === 'string') {
      pushRaw(o.delta)
    } else if (type === 'response.output_item.added') {
      const item = o.item as Record<string, unknown> | undefined
      if (item?.type === 'function_call') {
        const itemId = String(item.id ?? `item_${pending.size}`)
        pending.set(itemId, {
          id: String(item.call_id ?? itemId),
          name: String(item.name ?? ''),
          args: typeof item.arguments === 'string' ? item.arguments : '',
        })
      }
    } else if (type === 'response.function_call_arguments.delta') {
      const itemId = String(o.item_id ?? '')
      const prev = pending.get(itemId)
      if (prev && typeof o.delta === 'string') prev.args += o.delta
    } else if (type === 'response.output_item.done') {
      const item = o.item as Record<string, unknown> | undefined
      if (item?.type === 'function_call') {
        const itemId = String(item.id ?? '')
        const prev = pending.get(itemId)
        const name = String(item.name ?? prev?.name ?? '')
        const callId = String(item.call_id ?? prev?.id ?? itemId)
        const rawArgs = typeof item.arguments === 'string' && item.arguments ? item.arguments : (prev?.args ?? '{}')
        if (name) calls.push({ id: callId, name, args: parseJsonObj(rawArgs), rawArgs })
        pending.delete(itemId)
      }
    } else if (type === 'response.completed') {
      const resp = o.response as { usage?: { input_tokens?: number; output_tokens?: number; input_tokens_details?: { cached_tokens?: number } } } | undefined
      const u = resp?.usage
      if (u) {
        const cached = u.input_tokens_details?.cached_tokens ?? 0
        usage.input += Math.max(0, (u.input_tokens ?? 0) - cached)
        usage.cached += cached
        usage.output += u.output_tokens ?? 0
      }
    } else if (type === 'error' || type === 'response.failed') {
      const errObj = (o.error ?? (o.response as Record<string, unknown> | undefined)?.error) as { message?: string } | undefined
      throw new Error(errObj?.message ?? 'Codex stream error')
    }
  }

  for (const [, p] of pending) {
    if (p.name && !calls.some((c) => c.id === p.id)) {
      calls.push({ id: p.id, name: p.name, args: parseJsonObj(p.args || '{}'), rawArgs: p.args })
    }
  }
  return calls
}
