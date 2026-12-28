// Zero-dependency OpenAI-compatible Chat Completions runtime for custom proxy presets
// (OpenRouter, DeepSeek, Ollama, LM Studio, vLLM, KoboldCpp, etc.).
// Forwards real sampling parameters (temperature, top_p, top_k, min_p, penalties, max_tokens)
// and safely retries once without extension fields if a strict host rejects them with 400.

import type { OrbitSamplingParams } from '../../shared/orbit'
import type { Usage } from '../../shared/types'
import { errorFromBody, parseSseData, sseLines } from './stream'

export type OpenAiChatTurn = {
  role: 'user' | 'assistant'
  content: string
}

export function normalizeOpenAiBaseUrl(raw: string): string {
  const s = String(raw ?? '').trim()
  if (!s) return ''
  let clean = s
    .replace(/\/chat\/completions\/?$/i, '')
    .replace(/\/models\/?$/i, '')
    .replace(/\/+$/, '')
  if (!/^https?:\/\//i.test(clean)) return ''
  try {
    const u = new URL(clean)
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return ''
    return u.origin + (u.pathname === '/' ? '' : u.pathname.replace(/\/+$/, ''))
  } catch {
    return ''
  }
}

function buildHeaders(apiKey?: string): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
  }
  const cleanKey = String(apiKey ?? '').trim()
  if (cleanKey) headers.Authorization = `Bearer ${cleanKey}`
  return headers
}

export async function fetchOpenAiModels(params: {
  baseUrl: string
  apiKey?: string
  signal?: AbortSignal
}): Promise<{ ok: boolean; models: string[]; latencyMs: number; error?: string }> {
  const base = normalizeOpenAiBaseUrl(params.baseUrl)
  if (!base) {
    return { ok: false, models: [], latencyMs: 0, error: 'Enter a valid http:// or https:// base URL.' }
  }
  const t0 = Date.now()
  try {
    const res = await fetch(`${base}/models`, {
      method: 'GET',
      headers: buildHeaders(params.apiKey),
      signal: params.signal ? AbortSignal.any([params.signal, AbortSignal.timeout(15_000)]) : AbortSignal.timeout(15_000),
    })
    const latencyMs = Date.now() - t0
    if (!res.ok) {
      const err = await res.text().catch(() => '')
      const parsed = errorFromBody(res.status, err)
      return { ok: false, models: [], latencyMs, error: parsed.message.slice(0, 220) }
    }
    const json = (await res.json().catch(() => null)) as { data?: Array<{ id?: unknown }> } | Array<{ id?: unknown }> | null
    const rawList = Array.isArray(json) ? json : (Array.isArray(json?.data) ? json.data : [])
    const seen = new Set<string>()
    const models: string[] = []
    for (const item of rawList) {
      const id = typeof item?.id === 'string' ? item.id.trim() : ''
      if (!id || seen.has(id)) continue
      seen.add(id)
      models.push(id)
    }
    models.sort((a, b) => a.localeCompare(b))
    return { ok: true, models, latencyMs }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    return { ok: false, models: [], latencyMs: Date.now() - t0, error: msg.slice(0, 220) }
  }
}

function applySamplingToBody(
  body: Record<string, unknown>,
  sampling: OrbitSamplingParams | undefined,
  includeExtensions: boolean,
) {
  if (!sampling) return
  if (typeof sampling.temperature === 'number' && Number.isFinite(sampling.temperature)) {
    body.temperature = sampling.temperature
  }
  if (typeof sampling.maxTokens === 'number' && sampling.maxTokens > 0) {
    body.max_tokens = Math.round(sampling.maxTokens)
  }
  if (typeof sampling.topP === 'number' && sampling.topP > 0) {
    body.top_p = sampling.topP
  }
  if (typeof sampling.freqPenalty === 'number' && sampling.freqPenalty !== 0) {
    body.frequency_penalty = sampling.freqPenalty
  }
  if (typeof sampling.presPenalty === 'number' && sampling.presPenalty !== 0) {
    body.presence_penalty = sampling.presPenalty
  }
  if (includeExtensions) {
    if (typeof sampling.topK === 'number' && sampling.topK > 0) {
      body.top_k = Math.round(sampling.topK)
    }
    if (typeof sampling.minP === 'number' && sampling.minP > 0) {
      body.min_p = sampling.minP
    }
    if (typeof sampling.repPenalty === 'number' && sampling.repPenalty > 0) {
      body.repetition_penalty = sampling.repPenalty
    }
  }
}

function hasExtensionSampling(sampling: OrbitSamplingParams | undefined): boolean {
  if (!sampling) return false
  return Boolean(
    (typeof sampling.topK === 'number' && sampling.topK > 0) ||
    (typeof sampling.minP === 'number' && sampling.minP > 0) ||
    (typeof sampling.repPenalty === 'number' && sampling.repPenalty > 0),
  )
}

export async function streamOpenAiStep(params: {
  baseUrl: string
  apiKey?: string
  model: string
  system: string
  turns: OpenAiChatTurn[]
  sampling?: OrbitSamplingParams
  signal: AbortSignal
  pushRaw: (delta: string) => void
  pushReasoning?: (delta: string) => void
  usage: Usage
}): Promise<void> {
  const base = normalizeOpenAiBaseUrl(params.baseUrl)
  if (!base) throw new Error('Custom proxy has an invalid base URL.')
  const model = String(params.model ?? '').trim()
  if (!model) throw new Error('Custom proxy has no model selected.')

  const messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = []
  if (params.system && params.system.trim()) {
    messages.push({ role: 'system', content: params.system })
  }
  for (const t of params.turns) {
    messages.push({ role: t.role, content: t.content })
  }

  const doPost = async (includeExtensions: boolean) => {
    const body: Record<string, unknown> = {
      model,
      messages,
      stream: true,
    }
    applySamplingToBody(body, params.sampling, includeExtensions)
    return fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: buildHeaders(params.apiKey),
      body: JSON.stringify(body),
      signal: AbortSignal.any([params.signal, AbortSignal.timeout(240_000)]),
    })
  }

  let res = await doPost(true)
  if (!res.ok && res.status === 400 && hasExtensionSampling(params.sampling)) {
    const errBody = await res.text().catch(() => '')
    if (/top_k|min_p|repetition_penalty|unknown parameter|extra inputs|unrecognized/i.test(errBody)) {
      res = await doPost(false)
    } else {
      throw errorFromBody(res.status, errBody)
    }
  }

  if (!res.ok) {
    const errBody = await res.text().catch(() => '')
    throw errorFromBody(res.status, errBody)
  }

  const ct = (res.headers.get('content-type') ?? '').toLowerCase()
  if (!ct.includes('text/event-stream')) {
    const data = (await res.json().catch(() => null)) as {
      choices?: Array<{ message?: { content?: unknown; reasoning_content?: unknown; reasoning?: unknown } }>
      usage?: { prompt_tokens?: number; completion_tokens?: number }
      error?: { message?: string } | string
    } | null
    if (!data) throw new Error('Custom proxy returned an empty response.')
    if (data.error) {
      const msg = typeof data.error === 'string' ? data.error : data.error.message || 'Upstream error'
      throw new Error(msg)
    }
    const msg = data.choices?.[0]?.message
    const r = typeof msg?.reasoning_content === 'string'
      ? msg.reasoning_content
      : typeof msg?.reasoning === 'string'
        ? msg.reasoning
        : ''
    if (r) params.pushReasoning?.(r)
    if (typeof msg?.content === 'string' && msg.content) params.pushRaw(msg.content)
    if (data.usage) {
      params.usage.input += Number(data.usage.prompt_tokens) || 0
      params.usage.output += Number(data.usage.completion_tokens) || 0
    }
    return
  }

  if (!res.body) throw new Error('Custom proxy returned an empty stream.')
  for await (const line of sseLines(res)) {
    if (params.signal.aborted) break
    const evt = parseSseData(line)
    if (!evt) continue
    if (evt.error) {
      const errObj = evt.error as { message?: string } | string
      throw new Error(typeof errObj === 'string' ? errObj : errObj.message || 'Upstream stream error')
    }
    const choices = Array.isArray(evt.choices) ? evt.choices : []
    const first = choices[0] as {
      delta?: { content?: unknown; reasoning_content?: unknown; reasoning?: unknown }
      message?: { content?: unknown }
    } | undefined
    const delta = first?.delta
    if (delta) {
      const r = typeof delta.reasoning_content === 'string'
        ? delta.reasoning_content
        : typeof delta.reasoning === 'string'
          ? delta.reasoning
          : ''
      if (r) params.pushReasoning?.(r)
      if (typeof delta.content === 'string' && delta.content) {
        params.pushRaw(delta.content)
      }
    }
    const u = evt.usage as { prompt_tokens?: number; completion_tokens?: number } | undefined
    if (u) {
      if (typeof u.prompt_tokens === 'number') params.usage.input = u.prompt_tokens
      if (typeof u.completion_tokens === 'number') params.usage.output = u.completion_tokens
    }
  }
}
