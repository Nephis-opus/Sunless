import type { StackedAccount, Usage } from '../../shared/types'
import { stripWebSearchCitations } from '../../shared/orbit'

const KIMI_AUTH_REFRESH_URL = 'https://auth.kimi.com/api/account.gateway.v1.AuthService/RefreshToken'
const KIMI_LEGACY_REFRESH_URL = 'https://www.kimi.ai/api/auth/token/refresh'
const KIMI_BASES = ['https://www.kimi.ai', 'https://www.kimi.com'] as const
const KIMI_CHAT_PATH = '/apiv2/kimi.gateway.chat.v1.ChatService/Chat'
const KIMI_AVAILABLE_MODELS_PATH = '/apiv2/kimi.gateway.config.v1.ConfigService/GetAvailableModels'
const LIVE_MODELS_CACHE_TTL_MS = 5 * 60_000

const BROWSER_HEADERS = {
  Accept: '*/*',
  'Accept-Language': 'en-US,en;q=0.9',
  'R-Timezone': 'Asia/Shanghai',
  'Sec-Ch-Ua': '"Google Chrome";v="131", "Chromium";v="131", "Not_A Brand";v="24"',
  'Sec-Ch-Ua-Mobile': '?0',
  'Sec-Ch-Ua-Platform': '"Windows"',
  'Sec-Fetch-Dest': 'empty',
  'Sec-Fetch-Mode': 'cors',
  'Sec-Fetch-Site': 'same-origin',
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'X-Msh-Platform': 'web',
}

export type KimiEffortOption = {
  effort: string
  displayName: string
  description?: string
}

export type KimiContextOption = {
  contextLength: string
  displayName: string
  description?: string
  available?: boolean
  minMembershipLevel?: string
}

export type KimiSpeedOption = {
  speed: string
  displayName: string
  description?: string
  available?: boolean
  minMembershipLevel?: string
}

export type KimiLiveModel = {
  id: string
  key?: string
  displayName: string
  description?: string
  scenario: string
  kimiPlusId?: string
  reasoningEffortOptions: KimiEffortOption[]
  defaultReasoningEffort?: string
  contextLengthOptions: KimiContextOption[]
  defaultContextLength?: string
  speedOptions: KimiSpeedOption[]
  defaultSpeed?: string
  minMembershipLevel?: string
}

export type KimiAccount = {
  id: string
  identifier?: string
  name?: string
  token: string
  plan?: string
  active?: boolean
  status?: StackedAccount['status']
  meta?: Record<string, unknown>
}

export type KimiAccountCheckResult = {
  id: string
  name: string
  ok: boolean
  reason?: string
}

export type KimiVaultLike = {
  credentials: (provider: 'kimi') => KimiAccount[]
  markStatus: (id: string, status: StackedAccount['status'], warning?: string) => void
  updateToken: (id: string, nextToken: string) => void
  updateMeta?: (id: string, patch: Record<string, string | number | boolean>) => void
}

let kimiVault: KimiVaultLike | null = null

export function setKimiVault(vault: KimiVaultLike | null) {
  kimiVault = vault
}

export function getKimiVault(): KimiVaultLike | null {
  return kimiVault
}

export const KIMI_GATEWAY_MODELS: string[] = []

export const KIMI_EFFORT_SLUGS: Record<string, string> = {
  REASONING_EFFORT_NONE: 'none',
  REASONING_EFFORT_MINIMAL: 'minimal',
  REASONING_EFFORT_LOW: 'low',
  REASONING_EFFORT_MEDIUM: 'medium',
  REASONING_EFFORT_HIGH: 'high',
  REASONING_EFFORT_XHIGH: 'xhigh',
  REASONING_EFFORT_MAX: 'max',
}

const SLUG_TO_KIMI_EFFORT: Record<string, string> = {
  none: 'REASONING_EFFORT_NONE',
  off: 'REASONING_EFFORT_NONE',
  minimal: 'REASONING_EFFORT_MINIMAL',
  low: 'REASONING_EFFORT_LOW',
  standard: 'REASONING_EFFORT_LOW',
  medium: 'REASONING_EFFORT_MEDIUM',
  high: 'REASONING_EFFORT_HIGH',
  xhigh: 'REASONING_EFFORT_XHIGH',
  'extra-high': 'REASONING_EFFORT_XHIGH',
  max: 'REASONING_EFFORT_MAX',
}

const accessCache = new Map<string, { accessToken: string; refreshToken: string; expMs: number }>()
const rotatedTokens = new Map<string, string>()
const exhaustedAccounts = new Map<string, number>()
const busyAccounts = new Map<string, number>()
let liveModelsCache: { at: number; key: string; models: KimiLiveModel[] } | null = null
let rotationIndex = 0

/** Unwraps a clean Kimi JWT from raw strings, cookies, JSON objects, or Bearer headers. */
export function cleanKimiToken(raw: string): string {
  if (!raw) return ''
  let t = raw.trim().replace(/\r/g, '')
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) {
    t = t.slice(1, -1).trim()
  }
  if ((t.startsWith('{') && t.endsWith('}')) || (t.startsWith('[') && t.endsWith(']'))) {
    try {
      const parsed = JSON.parse(t) as unknown
      const obj = Array.isArray(parsed) ? parsed[0] : parsed
      if (typeof obj === 'string') {
        t = obj.trim()
      } else if (obj && typeof obj === 'object') {
        const rec = obj as Record<string, unknown>
        const cand = rec.refresh_token ?? rec.refreshToken ?? rec['kimi-refresh-token'] ?? rec.access_token ?? rec.accessToken ?? rec.token ?? rec.value
        if (typeof cand === 'string' && cand.trim()) t = cand.trim()
      }
    } catch {
      // Treat as raw string
    }
  }
  if (/^bearer\s+/i.test(t)) t = t.replace(/^bearer\s+/i, '').trim()
  const jwt = t.match(/eyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/)
  return jwt ? jwt[0] : t.replace(/^["']|["']$/g, '').trim()
}

/** Decodes a Kimi JWT payload for metadata (`exp`, `device_id`, `typ`, `app_id`). */
export function parseKimiJwt(token: string): Record<string, unknown> | null {
  try {
    const parts = cleanKimiToken(token).split('.')
    if (parts.length !== 3) return null
    const pad = '='.repeat((4 - (parts[1].length % 4)) % 4)
    const raw = Buffer.from(parts[1].replace(/-/g, '+').replace(/_/g, '/') + pad, 'base64').toString('utf8')
    const parsed = JSON.parse(raw) as unknown
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/** Resolves ordered Moonshot Connect scenarios (from live `kimi/chat/v1/scenario.proto`) for a requested Kimi model ID. */
export function resolveKimiScenarios(model: string, matched?: KimiLiveModel): string[] {
  const m = (matched?.id || model).toLowerCase()
  // Prefer direct chat/K3 scenarios ahead of SCENARIO_OK_COMPUTER (heavy cloud agent sandbox)
  // so normal chat/room turns don't stall waiting for a remote container spin-up.
  if (matched?.scenario === 'SCENARIO_CHAT' || m.includes('k2d6') || m.includes('instant') || (m.includes('chat') && !m.includes('k3'))) {
    return ['SCENARIO_CHAT', 'SCENARIO_K3', 'SCENARIO_OK_COMPUTER']
  }
  if (m.includes('k2d5')) return ['SCENARIO_K2D5', 'SCENARIO_OK_COMPUTER', 'SCENARIO_CHAT']
  if (m.includes('k2')) return ['SCENARIO_K2', 'SCENARIO_OK_COMPUTER', 'SCENARIO_CHAT']
  if (matched?.scenario && matched.scenario !== 'SCENARIO_UNSPECIFIED' && matched.scenario !== 'SCENARIO_OK_COMPUTER') {
    const out = [matched.scenario]
    if (!out.includes('SCENARIO_K3')) out.push('SCENARIO_K3')
    if (!out.includes('SCENARIO_OK_COMPUTER')) out.push('SCENARIO_OK_COMPUTER')
    if (!out.includes('SCENARIO_CHAT')) out.push('SCENARIO_CHAT')
    return out
  }
  return ['SCENARIO_K3', 'SCENARIO_OK_COMPUTER', 'SCENARIO_CHAT']
}

/** Parses `GetAvailableModels` JSON into normalized `KimiLiveModel` records. */
function normalizeLiveModels(data: unknown): KimiLiveModel[] {
  if (!data || typeof data !== 'object') return []
  const rec = data as { availableModels?: unknown; available_models?: unknown }
  const rawList = Array.isArray(rec.availableModels)
    ? rec.availableModels
    : Array.isArray(rec.available_models)
      ? rec.available_models
      : []

  const out: KimiLiveModel[] = []
  const seen = new Set<string>()
  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue
    const m = item as Record<string, unknown>
    const id = typeof m.id === 'string' ? m.id.trim() : ''
    if (!id || seen.has(id)) continue
    seen.add(id)

    const rawEfforts = Array.isArray(m.reasoningEffortOptions)
      ? m.reasoningEffortOptions
      : Array.isArray(m.reasoning_effort_options)
        ? m.reasoning_effort_options
        : []
    const reasoningEffortOptions: KimiEffortOption[] = rawEfforts
      .filter((e): e is Record<string, unknown> => Boolean(e && typeof e === 'object' && typeof (e as Record<string, unknown>).effort === 'string'))
      .map((e) => ({
        effort: String(e.effort),
        displayName: typeof e.displayName === 'string' ? e.displayName : typeof e.display_name === 'string' ? e.display_name : String(e.effort),
        ...(typeof e.description === 'string' && e.description ? { description: e.description } : {}),
      }))

    const rawCtx = Array.isArray(m.contextLengthOptions)
      ? m.contextLengthOptions
      : Array.isArray(m.context_length_options)
        ? m.context_length_options
        : []
    const contextLengthOptions: KimiContextOption[] = rawCtx
      .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
      .map((c) => ({
        contextLength: typeof c.contextLength === 'string' ? c.contextLength : typeof c.context_length === 'string' ? c.context_length : '',
        displayName: typeof c.displayName === 'string' ? c.displayName : typeof c.display_name === 'string' ? c.display_name : '',
        ...(typeof c.description === 'string' && c.description ? { description: c.description } : {}),
        ...(typeof c.available === 'boolean' ? { available: c.available } : {}),
        ...(typeof c.minMembershipLevel === 'string'
          ? { minMembershipLevel: c.minMembershipLevel }
          : typeof c.min_membership_level === 'string'
            ? { minMembershipLevel: c.min_membership_level }
            : {}),
      }))
      .filter((c) => Boolean(c.contextLength))

    const rawSpeed = Array.isArray(m.speedOptions)
      ? m.speedOptions
      : Array.isArray(m.speed_options)
        ? m.speed_options
        : []
    const speedOptions: KimiSpeedOption[] = rawSpeed
      .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object' && typeof (s as Record<string, unknown>).speed === 'string'))
      .map((s) => ({
        speed: String(s.speed),
        displayName: typeof s.displayName === 'string' ? s.displayName : typeof s.display_name === 'string' ? s.display_name : String(s.speed),
        ...(typeof s.description === 'string' && s.description ? { description: s.description } : {}),
        ...(typeof s.available === 'boolean' ? { available: s.available } : {}),
        ...(typeof s.minMembershipLevel === 'string'
          ? { minMembershipLevel: s.minMembershipLevel }
          : typeof s.min_membership_level === 'string'
            ? { minMembershipLevel: s.min_membership_level }
            : {}),
      }))

    const scenario = typeof m.scenario === 'string' && m.scenario ? m.scenario : 'SCENARIO_OK_COMPUTER'
    out.push({
      id,
      ...(typeof m.key === 'string' && m.key ? { key: m.key } : {}),
      displayName: typeof m.displayName === 'string' && m.displayName
        ? m.displayName
        : typeof m.display_name === 'string' && m.display_name
          ? m.display_name
          : id,
      ...(typeof m.description === 'string' && m.description ? { description: m.description } : {}),
      scenario,
      ...(typeof m.kimiPlusId === 'string' && m.kimiPlusId
        ? { kimiPlusId: m.kimiPlusId }
        : typeof m.kimi_plus_id === 'string' && m.kimi_plus_id
          ? { kimiPlusId: m.kimi_plus_id }
          : {}),
      reasoningEffortOptions,
      ...(typeof m.defaultReasoningEffort === 'string' && m.defaultReasoningEffort
        ? { defaultReasoningEffort: m.defaultReasoningEffort }
        : typeof m.default_reasoning_effort === 'string' && m.default_reasoning_effort
          ? { defaultReasoningEffort: m.default_reasoning_effort }
          : {}),
      contextLengthOptions,
      ...(typeof m.defaultContextLength === 'string' && m.defaultContextLength
        ? { defaultContextLength: m.defaultContextLength }
        : typeof m.default_context_length === 'string' && m.default_context_length
          ? { defaultContextLength: m.default_context_length }
          : {}),
      speedOptions,
      ...(typeof m.defaultSpeed === 'string' && m.defaultSpeed
        ? { defaultSpeed: m.defaultSpeed }
        : typeof m.default_speed === 'string' && m.default_speed
          ? { defaultSpeed: m.default_speed }
          : {}),
      ...(typeof m.minMembershipLevel === 'string' && m.minMembershipLevel
        ? { minMembershipLevel: m.minMembershipLevel }
        : typeof m.min_membership_level === 'string' && m.min_membership_level
          ? { minMembershipLevel: m.min_membership_level }
          : {}),
    })
  }
  return out
}

/** Expands live `KimiLiveModel` entries into real gateway model IDs with their supported effort suffixes. */
export function buildKimiModelIds(models: KimiLiveModel[]): string[] {
  const ids: string[] = []
  const seen = new Set<string>()
  const push = (id: string) => {
    const clean = id.trim()
    if (clean && !seen.has(clean)) {
      seen.add(clean)
      ids.push(clean)
    }
  }
  for (const m of models) {
    const base = m.id.startsWith('kimi-') ? m.id : `kimi-${m.id}`
    if (m.reasoningEffortOptions.length > 0) {
      for (const opt of m.reasoningEffortOptions) {
        const slug = KIMI_EFFORT_SLUGS[opt.effort]
        if (slug) push(`${base}-${slug}`)
      }
    } else {
      push(base)
    }
  }
  return ids
}

/** Fetches live available models directly from `ConfigService/GetAvailableModels` on `kimi.ai` / `kimi.com`. */
export async function fetchKimiAvailableModels(opts?: {
  accessToken?: string
  signal?: AbortSignal
  forceRefresh?: boolean
}): Promise<KimiLiveModel[]> {
  const cacheKey = opts?.accessToken ? opts.accessToken.slice(-16) : 'anon'
  if (
    !opts?.forceRefresh &&
    liveModelsCache &&
    liveModelsCache.key === cacheKey &&
    Date.now() - liveModelsCache.at < LIVE_MODELS_CACHE_TTL_MS
  ) {
    return liveModelsCache.models
  }

  const reqSignal = opts?.signal
    ? AbortSignal.any([opts.signal, AbortSignal.timeout(8000)])
    : AbortSignal.timeout(8000)

  for (const base of KIMI_BASES) {
    try {
      const headers: Record<string, string> = {
        ...BROWSER_HEADERS,
        'Content-Type': 'application/json',
        'Connect-Protocol-Version': '1',
        Origin: base,
        Referer: `${base}/`,
      }
      if (opts?.accessToken) headers.Authorization = `Bearer ${opts.accessToken}`
      const res = await fetch(`${base}${KIMI_AVAILABLE_MODELS_PATH}`, {
        method: 'POST',
        headers,
        body: '{}',
        signal: reqSignal,
      })
      if (!res.ok) continue
      const parsed = normalizeLiveModels(await res.json())
      if (parsed.length > 0) {
        liveModelsCache = { at: Date.now(), key: cacheKey, models: parsed }
        return parsed
      }
    } catch {
      // Try next base
    }
  }

  return liveModelsCache?.models ?? []
}

/** Resolves a requested gateway model ID + optional effort override to real `ChatRequestOptions` fields. */
export function resolveKimiChatSpec(
  requestedModel: string,
  liveModels: KimiLiveModel[],
  reasoningEffortOverride?: string,
): {
  matched?: KimiLiveModel
  upstreamModel?: string
  kimiPlusId?: string
  scenarios: string[]
  reasoningEffort?: string
  thinking: boolean
  contextLength?: string
  speed?: string
  enableSearch: boolean
  forceSearch: boolean
} {
  let clean = requestedModel.trim().toLowerCase()
  if (clean.startsWith('kimi/')) clean = clean.slice('kimi/'.length)
  const bare = clean.startsWith('kimi-') ? clean.slice('kimi-'.length) : clean

  let forceSearch = false
  let wantFast = false
  let slugEffort: string | undefined

  let stem = bare
  if (stem.endsWith('-search')) {
    forceSearch = true
    stem = stem.slice(0, -'-search'.length)
  }
  if (stem.endsWith('-fast') || stem.endsWith('-highspeed')) {
    wantFast = true
    stem = stem.replace(/-(?:fast|highspeed)$/, '')
  }
  const effMatch = stem.match(/-(none|minimal|low|medium|high|xhigh|extra-high|max)$/)
  if (effMatch) {
    slugEffort = effMatch[1]
    stem = stem.slice(0, -effMatch[0].length)
  }
  if (stem.endsWith('-thinking')) {
    stem = stem.slice(0, -'-thinking'.length)
  }

  const matched =
    liveModels.find((m) => m.id.toLowerCase() === bare || m.id.toLowerCase() === stem) ??
    liveModels.find((m) => m.key && (m.key.toLowerCase() === stem || stem.startsWith(m.key.toLowerCase()))) ??
    liveModels.find((m) => stem && m.id.toLowerCase().startsWith(stem))

  const overrideEffort = reasoningEffortOverride ? SLUG_TO_KIMI_EFFORT[reasoningEffortOverride.trim().toLowerCase()] : undefined
  let reasoningEffort = overrideEffort ?? (slugEffort ? SLUG_TO_KIMI_EFFORT[slugEffort] : undefined) ?? matched?.defaultReasoningEffort

  if (matched && reasoningEffort && matched.reasoningEffortOptions.length > 0) {
    const allowed = new Set(matched.reasoningEffortOptions.map((o) => o.effort))
    if (!allowed.has(reasoningEffort)) {
      reasoningEffort = matched.defaultReasoningEffort && allowed.has(matched.defaultReasoningEffort)
        ? matched.defaultReasoningEffort
        : matched.reasoningEffortOptions[0].effort
    }
  }

  const thinking = reasoningEffort
    ? reasoningEffort !== 'REASONING_EFFORT_NONE'
    : !wantFast

  const defaultCtx = matched?.contextLengthOptions.find((c) => c.contextLength === matched.defaultContextLength && c.available !== false)
    ?? matched?.contextLengthOptions.find((c) => c.available !== false)
  const contextLength = defaultCtx?.contextLength

  const canFast = matched?.speedOptions.some((s) => s.speed === 'SPEED_FAST' && s.available !== false) ?? false
  const speed = wantFast && canFast ? 'SPEED_FAST' : matched?.defaultSpeed

  return {
    matched,
    upstreamModel: matched?.id,
    kimiPlusId: matched?.kimiPlusId,
    scenarios: resolveKimiScenarios(stem || bare, matched),
    reasoningEffort,
    thinking,
    contextLength,
    speed,
    enableSearch: forceSearch,
    forceSearch,
  }
}

/** Encodes a Connect-RPC unary/stream request frame (`0x00` + uint32BE length + UTF-8 JSON). */
export function encodeConnectRequest(payload: unknown): Uint8Array {
  const json = Buffer.from(JSON.stringify(payload), 'utf8')
  const frame = Buffer.allocUnsafe(5 + json.length)
  frame[0] = 0x00
  frame.writeUInt32BE(json.length, 1)
  json.copy(frame, 5)
  return frame
}

function randomDigits(len: number, leadMin = 7): string {
  let out = String(leadMin + Math.floor(Math.random() * Math.max(1, 9 - leadMin)))
  while (out.length < len) out += String(Math.floor(Math.random() * 10))
  return out
}

const STRAY_TURN_TAG_RE = /(?:^|\n)[ \t]*(?:<\/turn>|<turn\b[^>]*>|<system>[\s\S]*?<\/system>)[ \t]*(?:\n+|$)/gi

const STOPPED_EARLY_NOTE_RE = /\n*\*\(Stopped early\b[^\n]*\)\*/gi

export function formatTurnsPrompt(system: string, turns: { role: 'user' | 'assistant'; content: string }[]): string {
  const sys = system.trim()
  const cleaned = turns
    .map((t) => ({
      role: t.role,
      text: t.content
        .replace(STRAY_TURN_TAG_RE, (m) => (m.startsWith('\n') && m.endsWith('\n') ? '\n' : ''))
        .replace(STOPPED_EARLY_NOTE_RE, '')
        .trim(),
    }))
    .filter((t) => t.text.length > 0)
  const body = !cleaned.length
    ? 'Hello'
    : cleaned.length === 1 && cleaned[0].role === 'user'
      ? cleaned[0].text
      : cleaned.map((t) => `<turn role="${t.role}">\n${t.text}\n</turn>`).join('\n\n')
  return sys ? `${sys}\n\n${body}` : body
}

const FAKE_TURN_RE = /(?:^|\n)(?:(?:user|human):\s*\[Tool output\b|\[Tool output\s*·\s*[\w.-]+\]|<turn\s+role=["']user["']>)/i
const STOP_PREFIXES = ['user:', 'human:', '[tool output', '<turn role=', '</turn>']
const REPEAT_LINE_LIMIT = 4
const SHORT_REPEAT_LINE_LIMIT = 5

/**
 * Guards a Kimi text stream against fake next-turn / hallucinated tool-output blocks
 * and autoregressive line-repetition loops on kimi.ai's flat-prompt web RPC.
 */
export function createKimiStreamGuard(emit: (chunk: string) => void) {
  let pending = ''
  let lastLine = ''
  let repeatCount = 0
  let stopped = false
  let reason = ''
  let lineSoFar = ''
  let inFence = false

  const trackLine = (line: string) => {
    const trimmed = line.trim()
    if (/^```/.test(trimmed)) inFence = !inFence
    if (trimmed.length < 4) return false
    if (trimmed === lastLine) {
      repeatCount++
      const limit = trimmed.length >= 12 ? REPEAT_LINE_LIMIT : SHORT_REPEAT_LINE_LIMIT
      if (repeatCount >= limit) {
        stopped = true
        reason = 'repetition_loop'
        return true
      }
    } else {
      lastLine = trimmed
      repeatCount = 1
    }
    return false
  }

  const mightStartStopMarker = (line: string) => {
    const lower = line.toLowerCase()
    if (!lower) return false
    return STOP_PREFIXES.some((p) => p.startsWith(lower) || lower.startsWith(p))
  }

  const releaseSafe = (chunk: string) => {
    if (!chunk) return
    const stripped = inFence ? chunk : chunk.replace(STRAY_TURN_TAG_RE, (m) => (m.startsWith('\n') && m.endsWith('\n') ? '\n' : ''))
    if (!stripped) return
    const parts = stripped.split('\n')
    let out = ''
    for (let i = 0; i < parts.length; i++) {
      const seg = parts[i]
      if (i < parts.length - 1) {
        const fullLine = lineSoFar + seg
        lineSoFar = ''
        if (trackLine(fullLine)) break
        out += seg + '\n'
      } else {
        lineSoFar += seg
        out += seg
      }
    }
    if (out) emit(out)
  }

  const stripCitations = (s: string) => stripWebSearchCitations(s)

  const hasOpenCitation = (s: string) => {
    const openIdx = s.search(/\uE3A0|\uE200|[\uE000-\uF8FF]cite/i)
    if (openIdx < 0) return -1
    const tail = s.slice(openIdx)
    if (tail.length > 2_000) return -1
    if (tail.startsWith('\uE3A0')) return tail.includes('\uE3A8') ? -1 : openIdx
    if (tail.startsWith('\uE200')) return tail.includes('\uE201') ? -1 : openIdx
    const m = /^[\uE000-\uF8FF]cite(?:[\uE000-\uF8FF]|\u{1F6E0})[\s\S]*?[\uE000-\uF8FF]/iu.exec(tail)
    return m ? -1 : openIdx
  }

  return {
    get stopped() { return stopped },
    get reason() { return reason },
    push(delta: string) {
      if (stopped || !delta) return
      pending = stripCitations(pending + delta)

      // Hold back an incomplete PUA citation block so raw web_search tokens never flicker live.
      const openCiteAt = hasOpenCitation(pending)
      if (openCiteAt >= 0) {
        const safePrefix = pending.slice(0, openCiteAt)
        if (safePrefix) {
          pending = pending.slice(openCiteAt)
          releaseSafe(safePrefix)
        }
        return
      }

      // Process complete lines in order so code-fence state stays accurate even when
      // an opening ``` and quoted markers arrive in the same chunk.
      while (!stopped) {
        const nl = pending.indexOf('\n')
        if (nl === -1) break
        const line = pending.slice(0, nl)
        pending = pending.slice(nl + 1)
        if (!inFence) {
          const fakeMatch = FAKE_TURN_RE.exec(line)
          if (fakeMatch) {
            const safe = line.slice(0, fakeMatch.index)
            pending = ''
            if (safe) releaseSafe(safe)
            stopped = true
            reason = 'fake_turn'
            return
          }
        }
        releaseSafe(line + '\n')
      }

      if (stopped || !pending) return
      if (!inFence) {
        const fakeMatch = FAKE_TURN_RE.exec(pending)
        if (fakeMatch) {
          const safe = pending.slice(0, fakeMatch.index)
          pending = ''
          if (safe) releaseSafe(safe)
          stopped = true
          reason = 'fake_turn'
          return
        }
      }
      if (!mightStartStopMarker(pending)) {
        const all = pending
        pending = ''
        releaseSafe(all)
      }
    },
    flush() {
      if (!stopped && pending) {
        const rest = stripCitations(pending)
          .replace(/[ \t]*(?:\uE3A0|\uE200|[\uE000-\uF8FF]cite)[\s\S]*$/i, '')
        pending = ''
        if (rest) releaseSafe(rest)
      }
    },
  }
}

function estimateTokens(text: string): number {
  if (!text) return 0
  return Math.max(1, Math.ceil(text.length / 3.8))
}

function summarizeConnectHttpError(status: number, body: string): string {
  try {
    const obj = JSON.parse(body) as {
      message?: unknown
      detail?: unknown
      details?: { value?: unknown }[]
    }
    if (typeof obj.message === 'string' && obj.message) return obj.message
    const b64 = obj.details?.[0]?.value
    if (typeof b64 === 'string' && b64) {
      const ascii = Buffer.from(b64, 'base64').toString('utf8').replace(/[^\x20-\x7e]+/g, ' ').trim()
      const en = ascii.match(/(Session expired\.[^"]*)/i) ?? ascii.match(/([A-Z][a-zA-Z0-9 .,!'-]{10,})/)
      if (en?.[1]) return en[1].trim()
    }
    if (typeof obj.detail === 'string' && obj.detail) return obj.detail
  } catch {
    // Plain text body
  }
  return `Kimi HTTP ${status}${body ? `: ${body.slice(0, 120).trim()}` : ''}`
}

class KimiAuthError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'KimiAuthError'
  }
}

async function refreshKimiAccessToken(
  rawToken: string,
  opts?: { signal?: AbortSignal; onRotate?: (newRefreshToken: string) => void },
): Promise<{ accessToken: string; deviceId: string }> {
  const cleaned = cleanKimiToken(rawToken)
  if (!cleaned) throw new KimiAuthError('Empty Kimi token')

  const token = rotatedTokens.get(cleaned) ?? cleaned
  const jwt = parseKimiJwt(token)
  const deviceId = typeof jwt?.device_id === 'string' && jwt.device_id ? jwt.device_id : randomDigits(19, 7)
  const now = Date.now()

  if (jwt?.app_id === 'kimi' && jwt?.typ === 'access') {
    const expMs = typeof jwt.exp === 'number' ? jwt.exp * 1000 : now + 3600_000
    if (now < expMs - 60_000) return { accessToken: token, deviceId }
  }

  const cached = accessCache.get(token)
  if (cached && now < cached.expMs - 60_000) {
    return { accessToken: cached.accessToken, deviceId }
  }

  const reqSignal = opts?.signal
    ? AbortSignal.any([opts.signal, AbortSignal.timeout(10000)])
    : AbortSignal.timeout(10000)

  const recordSuccess = (accessToken: string, nextRefresh: string) => {
    const accJwt = parseKimiJwt(accessToken)
    const expMs = typeof accJwt?.exp === 'number' ? accJwt.exp * 1000 : now + 3600_000
    const activeRefresh = nextRefresh || token
    if (nextRefresh && nextRefresh !== token) {
      rotatedTokens.set(cleaned, nextRefresh)
      rotatedTokens.set(token, nextRefresh)
      opts?.onRotate?.(nextRefresh)
    }
    accessCache.set(activeRefresh, { accessToken, refreshToken: activeRefresh, expMs })
    accessCache.set(token, { accessToken, refreshToken: activeRefresh, expMs })
    return { accessToken, deviceId }
  }

  // Primary: ConnectRPC AuthService on auth.kimi.com (returns { access_token, refresh_token })
  let lastErr: Error | null = null
  try {
    const res = await fetch(KIMI_AUTH_REFRESH_URL, {
      method: 'POST',
      headers: {
        ...BROWSER_HEADERS,
        'Content-Type': 'application/json',
        'Connect-Protocol-Version': '1',
        Origin: 'https://www.kimi.com',
        Referer: 'https://www.kimi.com/',
        'X-Msh-Device-Id': deviceId,
      },
      body: JSON.stringify({ refresh_token: token }),
      signal: reqSignal,
    })
    const bodyText = await res.text().catch(() => '')
    if (res.ok) {
      const data = JSON.parse(bodyText) as { access_token?: string; accessToken?: string; refresh_token?: string; refreshToken?: string }
      const accessToken = (data.access_token ?? data.accessToken ?? '').trim()
      const nextRefresh = (data.refresh_token ?? data.refreshToken ?? '').trim()
      if (accessToken) return recordSuccess(accessToken, nextRefresh)
      lastErr = new Error('Kimi RefreshToken did not return access_token')
    } else if (res.status === 401 || res.status === 403) {
      lastErr = new KimiAuthError(summarizeConnectHttpError(res.status, bodyText))
    } else {
      lastErr = new Error(summarizeConnectHttpError(res.status, bodyText))
    }
  } catch (e) {
    lastErr = e instanceof Error ? e : new Error(String(e))
  }

  // Fallback for kimi.ai GET refresh endpoint (also covers tokens rejected by auth.kimi.com)
  try {
    const res = await fetch(KIMI_LEGACY_REFRESH_URL, {
      method: 'GET',
      headers: {
        ...BROWSER_HEADERS,
        Authorization: `Bearer ${token}`,
        Origin: 'https://www.kimi.ai',
        Referer: 'https://www.kimi.ai/',
        'X-Msh-Device-Id': deviceId,
      },
      signal: reqSignal,
    })
    const bodyText = await res.text().catch(() => '')
    if (res.ok) {
      const data = JSON.parse(bodyText) as { access_token?: string; refresh_token?: string }
      const accessToken = (data.access_token ?? '').trim()
      const nextRefresh = (data.refresh_token ?? '').trim()
      if (accessToken) return recordSuccess(accessToken, nextRefresh)
    } else if (res.status === 401 || res.status === 403) {
      throw new KimiAuthError(summarizeConnectHttpError(res.status, bodyText))
    } else {
      lastErr = new Error(summarizeConnectHttpError(res.status, bodyText))
    }
  } catch (e) {
    if (e instanceof KimiAuthError) throw e
    if (!(lastErr instanceof KimiAuthError)) {
      lastErr = e instanceof Error ? e : new Error(String(e))
    }
  }

  throw lastErr ?? new Error('Kimi token refresh failed')
}

/** Verifies stacked Kimi tokens live, fetches live models from `ConfigService/GetAvailableModels`, and persists rotations. */
export async function checkKimiAccounts(
  accounts: KimiAccount[],
  onStatus?: (id: string, status: StackedAccount['status'], warning?: string) => void,
  onRefreshToken?: (id: string, nextToken: string) => void,
  onMeta?: (id: string, patch: Record<string, string | number | boolean>) => void,
): Promise<{
  ok: boolean
  working: number
  total: number
  results: KimiAccountCheckResult[]
  models: string[]
  liveModels: KimiLiveModel[]
}> {
  let firstAccessToken: string | undefined
  const results = await Promise.all(accounts.map(async (acc): Promise<KimiAccountCheckResult> => {
    const label = acc.name || acc.identifier || acc.id
    try {
      const auth = await refreshKimiAccessToken(acc.token, {
        onRotate: (next) => onRefreshToken?.(acc.id, next),
      })
      if (!firstAccessToken) firstAccessToken = auth.accessToken
      onStatus?.(acc.id, 'active', undefined)
      return { id: acc.id, name: label, ok: true }
    } catch (e) {
      const reason = e instanceof Error ? e.message : String(e)
      if (e instanceof KimiAuthError) {
        onStatus?.(acc.id, 'warning', reason)
      }
      return { id: acc.id, name: label, ok: false, reason }
    }
  }))

  const working = results.filter((r) => r.ok).length
  const liveModels = working > 0
    ? await fetchKimiAvailableModels({ accessToken: firstAccessToken, forceRefresh: true }).catch(() => [])
    : []
  const models = working > 0
    ? (liveModels.length > 0 ? buildKimiModelIds(liveModels) : KIMI_GATEWAY_MODELS)
    : []

  if (onMeta && liveModels.length > 0) {
    for (const r of results) {
      if (r.ok) onMeta(r.id, { model_count: liveModels.length })
    }
  }

  return {
    ok: working > 0,
    working,
    total: accounts.length,
    results,
    models,
    liveModels,
  }
}

function extractConnectErrorMessage(evt: Record<string, unknown>): { msg: string; reason: string; overload: boolean; quota: boolean } | null {
  const err = evt.error as Record<string, unknown> | undefined
  if (!err || typeof err !== 'object') return null
  const details = Array.isArray(err.details) ? err.details : []
  const first = details[0] && typeof details[0] === 'object' ? (details[0] as Record<string, unknown>) : null
  const debug = first?.debug && typeof first.debug === 'object' ? (first.debug as Record<string, unknown>) : null
  const reason = typeof debug?.reason === 'string' ? debug.reason : ''
  const loc = debug?.localizedMessage && typeof debug.localizedMessage === 'object' ? (debug.localizedMessage as Record<string, unknown>) : null
  const errLoc = err.localizedMessage && typeof err.localizedMessage === 'object' ? (err.localizedMessage as Record<string, unknown>) : null
  const msg =
    (typeof loc?.message === 'string' && loc.message) ||
    (typeof errLoc?.message === 'string' && errLoc.message) ||
    (typeof err.message === 'string' && err.message) ||
    reason ||
    'Kimi stream error'
  const lowerMsg = msg.toLowerCase()
  const lowerReason = reason.toLowerCase()
  const code = String(err.code ?? '').toLowerCase()
  return {
    msg,
    reason,
    overload: lowerReason.includes('overload') || lowerMsg.includes('too many people') || lowerMsg.includes('priority access'),
    quota: lowerReason.includes('quota') || lowerMsg.includes('credits') || code.includes('exhausted'),
  }
}

/** Streams a Kimi completion across stacked Kimi accounts using real `GetAvailableModels` specs and `ChatRequestOptions`. */
const KIMI_CONCURRENCY_RE = /several chats open|too many.*chats|wait for them to finish|concurrent/i
const MAX_THINK_ONLY_MS = 90_000
const MAX_THINK_ONLY_CHARS = 36_000
const KIMI_EFFORT_LADDER = [
  'REASONING_EFFORT_MAX',
  'REASONING_EFFORT_XHIGH',
  'REASONING_EFFORT_HIGH',
  'REASONING_EFFORT_MEDIUM',
  'REASONING_EFFORT_LOW',
] as const

export function stepDownKimiEffort(effort?: string): string | undefined {
  if (!effort) return 'REASONING_EFFORT_MEDIUM'
  const idx = KIMI_EFFORT_LADDER.indexOf(effort as (typeof KIMI_EFFORT_LADDER)[number])
  if (idx === -1) return 'REASONING_EFFORT_MEDIUM'
  if (idx >= KIMI_EFFORT_LADDER.length - 1) return undefined
  return KIMI_EFFORT_LADDER[idx + 1]
}

export function detectThinkingLoop(text: string): boolean {
  if (text.length < 600) return false
  const lines = text.split('\n').map((l) => l.trim()).filter((l) => l.length >= 24)
  if (lines.length < 8) return false
  const counts = new Map<string, number>()
  for (const line of lines.slice(-60)) {
    const n = (counts.get(line) ?? 0) + 1
    if (n >= 4) return true
    counts.set(line, n)
  }
  return false
}

function waitCancelable(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(new Error('Request aborted')); return }
    const timer = setTimeout(() => { signal.removeEventListener('abort', onAbort); resolve() }, ms)
    const onAbort = () => { clearTimeout(timer); reject(new Error('Request aborted')) }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

export async function streamKimiStep(params: {
  accounts: KimiAccount[]
  model: string
  system: string
  turns: { role: 'user' | 'assistant'; content: string }[]
  signal: AbortSignal
  pushRaw: (delta: string) => void
  pushReasoning?: (delta: string) => void
  onThinkingReset?: () => void
  onStatus?: (label: string) => void
  preferChatScenario?: boolean
  sessionId?: string
  usage: Usage
  reasoningEffort?: string
  onAccountStatus?: (id: string, status: StackedAccount['status'], warning?: string) => void
  onRefreshToken?: (id: string, nextToken: string) => void
}) {
  const { accounts, model, system, turns, signal, pushRaw, pushReasoning, onThinkingReset, onStatus, preferChatScenario, sessionId: suppliedSessionId, usage, reasoningEffort, onAccountStatus, onRefreshToken } = params
  const usable = accounts.filter((a) => cleanKimiToken(a.token))
  if (!usable.length) throw new Error('No active Kimi accounts stacked. Add one in Cookie stacker.')

  const now = Date.now()
  const fresh = usable.filter(
    (a) => (exhaustedAccounts.get(a.token) ?? 0) < now && (busyAccounts.get(a.token) ?? 0) < now && a.status !== 'warning',
  )
  const preferred = fresh.length
    ? fresh
    : usable.filter((a) => (exhaustedAccounts.get(a.token) ?? 0) < now && a.status !== 'warning')
  const nonExhausted = preferred.length ? preferred : usable.filter((a) => (exhaustedAccounts.get(a.token) ?? 0) < now)
  const pool = nonExhausted.length ? nonExhausted : usable
  const startIdx = pool.length > 1 ? rotationIndex++ % pool.length : 0
  const ordered = [...pool.slice(startIdx), ...pool.slice(0, startIdx)]
  const hasAlternatives = ordered.length > 1
  const maxConcRetries = hasAlternatives ? 0 : 2

  const promptText = formatTurnsPrompt(system, turns)
  const sessionId = suppliedSessionId || randomDigits(19, 1)

  usage.input = Math.max(usage.input, estimateTokens(promptText))
  let emittedAny = false
  let lastError = 'Kimi inference failed across all stacked accounts'

  for (const acc of ordered) {
    if (signal.aborted) throw new Error('Request aborted')
    let quotaHit = false

    let auth: { accessToken: string; deviceId: string }
    try {
      auth = await refreshKimiAccessToken(acc.token, {
        signal,
        onRotate: (next) => onRefreshToken?.(acc.id, next),
      })
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err)
      if (err instanceof KimiAuthError) {
        onAccountStatus?.(acc.id, 'warning', lastError)
      }
      continue
    }

    const liveModels = await fetchKimiAvailableModels({ accessToken: auth.accessToken, signal }).catch(() => [])
    let activeEffortOverride = reasoningEffort
    let thinkStepDowns = 0
    let spec = resolveKimiChatSpec(model, liveModels, activeEffortOverride)

    const scenarios = preferChatScenario
      ? ['SCENARIO_CHAT', ...spec.scenarios.filter((s) => s !== 'SCENARIO_CHAT')]
      : spec.scenarios

    for (const scenario of scenarios) {
      let breakScenario = false
      baseLoop: for (const base of KIMI_BASES) {
        if (signal.aborted) throw new Error('Request aborted')
        let concAttempt = 0
        while (true) {
          let retryConcurrency = false
          let thinkRunaway = false
          let thinkBlockStart = 0
          let thinkBlockText = ''
          spec = resolveKimiChatSpec(model, liveModels, activeEffortOverride)

        const matchesLive = Boolean(spec.matched && scenario === spec.matched.scenario)
        const allowEffort = matchesLive || scenario === 'SCENARIO_K3'
        // Match kimi.ai's exact ChatRequestOptions shape (camelCase protojson, no system_prompt).
        // Only send kimiplusId / model / contextLength / effort on scenarios that support them.
        const options: Record<string, unknown> = {
          thinking: spec.thinking,
          ...(matchesLive && spec.upstreamModel ? { model: spec.upstreamModel } : {}),
          ...(allowEffort && spec.reasoningEffort ? { reasoningEffort: spec.reasoningEffort } : {}),
          ...(matchesLive && spec.contextLength ? { contextLength: spec.contextLength } : {}),
          ...(matchesLive && spec.speed ? { speed: spec.speed } : {}),
        }

        const payload = {
          scenario,
          ...(matchesLive && spec.kimiPlusId ? { kimiplusId: spec.kimiPlusId } : {}),
          tools: spec.enableSearch ? [{ type: 'TOOL_TYPE_SEARCH', search: { force: spec.forceSearch } }] : [],
          message: {
            role: 'user',
            blocks: [{ message_id: '', text: { content: promptText } }],
            scenario,
          },
          options,
        }

        const idleCtl = new AbortController()
        let gotFirstChunk = false
        let idleTimer: ReturnType<typeof setTimeout> | undefined
        const resetIdleTimer = (ms: number) => {
          if (idleTimer) clearTimeout(idleTimer)
          idleTimer = setTimeout(() => {
            idleCtl.abort(new Error(gotFirstChunk ? 'Kimi mid-stream idle timeout' : 'Kimi first-byte timeout'))
          }, ms)
        }
        let accOut = ''
        resetIdleTimer(25_000)

        try {
          const res = await fetch(`${base}${KIMI_CHAT_PATH}`, {
            method: 'POST',
            signal: AbortSignal.any([signal, idleCtl.signal, AbortSignal.timeout(240_000)]),
            headers: {
              ...BROWSER_HEADERS,
              Authorization: `Bearer ${auth.accessToken}`,
              Origin: base,
              Referer: `${base}/`,
              'X-Msh-Device-Id': auth.deviceId,
              'X-Msh-Session-Id': sessionId,
              'Connect-Protocol-Version': '1',
              'Content-Type': 'application/connect+json',
            },
            body: Buffer.from(encodeConnectRequest(payload)),
          })

          if (!res.ok) {
            if (idleTimer) clearTimeout(idleTimer)
            const errText = await res.text().catch(() => '')
            lastError = summarizeConnectHttpError(res.status, errText)
            if (res.status === 401 || res.status === 403) {
              onAccountStatus?.(acc.id, 'warning', lastError)
              breakScenario = true
              break baseLoop
            }
            if (res.status === 429) {
              if (KIMI_CONCURRENCY_RE.test(lastError)) {
                busyAccounts.set(acc.token, Date.now() + 20_000)
                if (concAttempt < maxConcRetries) {
                  concAttempt++
                  onStatus?.(`Waiting for Kimi chat slot (${concAttempt}/${maxConcRetries})…`)
                  await waitCancelable(4000 * concAttempt, signal)
                  continue
                }
                breakScenario = true
                break baseLoop
              }
              quotaHit = true
              breakScenario = true
              break baseLoop
            }
            if (KIMI_CONCURRENCY_RE.test(lastError)) {
              busyAccounts.set(acc.token, Date.now() + 20_000)
              if (concAttempt < maxConcRetries) {
                concAttempt++
                onStatus?.(`Waiting for Kimi chat slot (${concAttempt}/${maxConcRetries})…`)
                await waitCancelable(4000 * concAttempt, signal)
                continue
              }
              breakScenario = true
              break baseLoop
            }
            continue baseLoop
          }

          const reader = res.body?.getReader()
          if (!reader) {
            if (idleTimer) clearTimeout(idleTimer)
            continue baseLoop
          }
          let buf = Buffer.alloc(0)
          let accThink = ''
          let scenarioFailed = false
          const guard = createKimiStreamGuard((chunk) => {
            emittedAny = true
            accOut += chunk
            pushRaw(chunk)
          })

          while (true) {
            const { done, value } = await reader.read()
            if (!gotFirstChunk) gotFirstChunk = true
            if (done) {
              if (idleTimer) clearTimeout(idleTimer)
              break
            }
            resetIdleTimer(35_000)
            buf = Buffer.concat([buf, Buffer.from(value)])

            while (buf.length >= 5) {
              const flag = buf[0]
              const len = buf.readUInt32BE(1)
              if (buf.length < 5 + len) break
              const frame = buf.subarray(5, 5 + len)
              buf = buf.subarray(5 + len)
              if (flag & 0x80) continue

              let evt: Record<string, unknown>
              try {
                const s = frame.toString('utf8').trim()
                if (!s) continue
                evt = JSON.parse(s) as Record<string, unknown>
              } catch {
                continue
              }

              const connectErr = extractConnectErrorMessage(evt)
              if (connectErr) {
                lastError = connectErr.msg
                const isConcurrency = KIMI_CONCURRENCY_RE.test(connectErr.msg)
                if (isConcurrency) {
                  busyAccounts.set(acc.token, Date.now() + 20_000)
                  if (!emittedAny && concAttempt < maxConcRetries) {
                    retryConcurrency = true
                    scenarioFailed = true
                    break
                  }
                  breakScenario = true
                  scenarioFailed = true
                  break
                }
                if (connectErr.quota) quotaHit = true
                if (!emittedAny) {
                  scenarioFailed = true
                  break
                }
                throw new Error(connectErr.msg)
              }
              if (flag & 0x02) break

              const mask = typeof evt.mask === 'string' ? evt.mask : ''
              const block = evt.block && typeof evt.block === 'object' ? (evt.block as Record<string, unknown>) : {}
              const thinkObj = block.think && typeof block.think === 'object' ? (block.think as Record<string, unknown>) : null
              const textObj = block.text && typeof block.text === 'object' ? (block.text as Record<string, unknown>) : null

              const thinkDelta =
                (mask.includes('block.think') || typeof thinkObj?.content === 'string') && typeof thinkObj?.content === 'string'
                  ? thinkObj.content
                  : ''
              const textDelta =
                (mask.includes('block.text') || typeof textObj?.content === 'string') && typeof textObj?.content === 'string'
                  ? textObj.content
                  : ''

              if (thinkDelta && spec.thinking) {
                emittedAny = true
                accThink += thinkDelta
                if (!thinkBlockStart) thinkBlockStart = Date.now()
                thinkBlockText += thinkDelta
                pushReasoning?.(thinkDelta)
                if (
                  Date.now() - thinkBlockStart > MAX_THINK_ONLY_MS ||
                  thinkBlockText.length > MAX_THINK_ONLY_CHARS ||
                  detectThinkingLoop(thinkBlockText)
                ) {
                  thinkRunaway = true
                  break
                }
              }
              if (textDelta) {
                if (textDelta.trim()) {
                  thinkBlockStart = 0
                  thinkBlockText = ''
                }
                guard.push(textDelta)
                if (guard.stopped) break
              }
            }
            if (scenarioFailed || guard.stopped || thinkRunaway) break
          }
          if (guard.stopped || thinkRunaway) {
            await reader.cancel().catch(() => {})
          } else {
            guard.flush()
          }
          if (thinkRunaway) {
            if (idleTimer) clearTimeout(idleTimer)
            const nextEffort = stepDownKimiEffort(spec.reasoningEffort)
            if (!accOut.trim() && nextEffort && thinkStepDowns < 2) {
              thinkStepDowns++
              activeEffortOverride = KIMI_EFFORT_SLUGS[nextEffort] ?? 'medium'
              emittedAny = false
              accOut = ''
              accThink = ''
              onThinkingReset?.()
              continue
            }
            throw new Error(`Kimi spent too long thinking without acting (${scenario})`)
          }

          if (emittedAny || guard.stopped) {
            busyAccounts.delete(acc.token)
            onAccountStatus?.(acc.id, 'active', undefined)
            usage.output = Math.max(usage.output, estimateTokens(accOut + accThink))
            return
          }
          if (retryConcurrency) {
            concAttempt++
            onStatus?.(`Waiting for Kimi chat slot (${concAttempt}/${maxConcRetries})…`)
            await waitCancelable(4000 * concAttempt, signal)
            continue
          }
          if (scenarioFailed) break baseLoop
        } catch (err) {
          if (signal.aborted) throw err
          const stalled = idleCtl.signal.aborted
          const hardTimeout = !stalled && err instanceof Error && (err.name === 'TimeoutError' || /timeout|timed out/i.test(err.message))
          const msg = stalled
            ? (gotFirstChunk ? `Kimi stalled mid-response (${scenario})` : `Timed out waiting for Kimi (${scenario})`)
            : hardTimeout
              ? `Kimi hit the 4m request limit (${scenario})`
              : err instanceof Error ? err.message : String(err)
          // If only thinking arrived before a stall, allow fallback to the next scenario (e.g. SCENARIO_CHAT).
          if (accOut || hardTimeout) throw new Error(msg)
          if (emittedAny && !stalled) throw err
          lastError = msg
          emittedAny = false
          if (stalled && scenario !== 'SCENARIO_CHAT') break baseLoop
        } finally {
          if (idleTimer) clearTimeout(idleTimer)
        }
        break
        }
      }
      if (breakScenario) break
    }

    if (quotaHit) exhaustedAccounts.set(acc.token, Date.now() + 10 * 60_000)
  }

  if (KIMI_CONCURRENCY_RE.test(lastError)) {
    throw new Error(`Kimi hit Moonshot's open-chat limit across all ${usable.length} account(s). Wait ~30s for old streams to clear or close open kimi.ai tabs.`)
  }
  throw new Error(lastError)
}
