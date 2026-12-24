import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { formatResetCountdown } from '../../shared/cookies'
import { expandCodexModels } from '../../shared/models'
import type { QuotaWindow, SubscriptionAccount, SubscriptionInfo } from '../../shared/types'

export type CodexWindowSnapshot = {
  pct: number
  windowSeconds?: number
  resetAt?: number
}

export type CodexOAuthBundle = {
  accessToken: string
  refreshToken: string
  accountId: string
  planType: string
  email: string
  expiresAtMs: number
}

export type CodexPoolAccount = CodexOAuthBundle & {
  id: string
  quotaPct?: number
  primaryPct?: number
  secondaryPct?: number
  primaryWindowSeconds?: number
  secondaryWindowSeconds?: number
  primaryResetAt?: number
  secondaryResetAt?: number
  quotaDetail?: string
  resetAt?: number
  cooldownUntil?: number
  drainedUntil?: number
}

export type CodexPool = {
  version: 2
  activeId: string
  accounts: CodexPoolAccount[]
}

export type CodexDeviceSession = {
  deviceAuthId: string
  userCode: string
  intervalSec: number
  verifyUrl: string
  expiresAt?: string
}

export type CodexAccountCheck = {
  models: string[]
  planType: string
  note?: string
  primaryPct?: number
  secondaryPct?: number
  primaryWindowSeconds?: number
  secondaryWindowSeconds?: number
  primaryResetAt?: number
  secondaryResetAt?: number
  quotaPct?: number
  quotaDetail?: string
  resetAt?: number
  subscription: SubscriptionInfo
}

export const CODEX_CLIENT_ID = 'app_EMoamEEZ73f0CkXaXp7hrann'
export const CODEX_VERIFY_URL = 'https://auth.openai.com/codex/device'
export const CODEX_DEVICE_USERCODE_URL = 'https://auth.openai.com/api/accounts/deviceauth/usercode'
export const CODEX_DEVICE_POLL_URL = 'https://auth.openai.com/api/accounts/deviceauth/token'
export const CODEX_OAUTH_TOKEN_URL = 'https://auth.openai.com/oauth/token'
export const CODEX_DEVICE_CALLBACK_URI = 'https://auth.openai.com/deviceauth/callback'
export const CODEX_CLIENT_VERSION = '0.167.0'
export const CODEX_BASE_URL = 'https://chatgpt.com/backend-api/codex'
export const CODEX_MODELS_URL = `https://chatgpt.com/backend-api/codex/models?client_version=${CODEX_CLIENT_VERSION}`
export const CODEX_USAGE_URL = 'https://chatgpt.com/backend-api/wham/usage'
export const CODEX_USER_AGENT = `codex_cli_rs/${CODEX_CLIENT_VERSION} (Linux)`
export const DEFAULT_CODEX_MODELS: string[] = []

export function encodeCodexBundle(b: CodexOAuthBundle): string {
  return JSON.stringify(b)
}

function normalizeCodexEntry(src: Record<string, unknown>): CodexOAuthBundle | null {
  if (typeof src.accessToken === 'string' && (src.accessToken || src.refreshToken)) {
    return {
      accessToken: src.accessToken,
      refreshToken: typeof src.refreshToken === 'string' ? src.refreshToken : '',
      accountId: typeof src.accountId === 'string' ? src.accountId : '',
      planType: typeof src.planType === 'string' ? src.planType : '',
      email: typeof src.email === 'string' ? src.email : '',
      expiresAtMs: typeof src.expiresAtMs === 'number' ? src.expiresAtMs : 0,
    }
  }
  // Support importing ~/.codex/auth.json format
  const tokens = (src.tokens && typeof src.tokens === 'object' ? src.tokens : src) as Record<string, unknown>
  const access = typeof tokens.access_token === 'string' ? tokens.access_token.trim() : ''
  const refresh = typeof tokens.refresh_token === 'string' ? tokens.refresh_token.trim() : ''
  if (access || refresh) {
    const claims = access ? parseCodexJwt(access) : { accountId: '', planType: '', email: '', expiresAtMs: 0 }
    const accountId = typeof tokens.account_id === 'string' && tokens.account_id.trim() ? tokens.account_id.trim() : claims.accountId
    return {
      accessToken: access,
      refreshToken: refresh,
      accountId,
      planType: claims.planType,
      email: claims.email,
      expiresAtMs: claims.expiresAtMs,
    }
  }
  return null
}

export function codexAccountKeyOf(b: Pick<CodexOAuthBundle, 'email' | 'accountId' | 'refreshToken' | 'accessToken'>): string {
  const email = b.email.trim().toLowerCase()
  const acct = b.accountId.trim()
  if (email && acct) return `${email}::${acct}`
  if (email) return email
  if (acct) return `acct:${acct}`
  const seed = b.refreshToken || b.accessToken || 'unknown'
  const prefix = b.refreshToken ? 'rt:' : 'at:'
  return `${prefix}${createHash('sha256').update(seed).digest('hex').slice(0, 12)}`
}

function normalizeCodexPoolAccount(src: Record<string, unknown>): CodexPoolAccount | null {
  const base = normalizeCodexEntry(src)
  if (!base) return null
  const id = typeof src.id === 'string' && src.id.trim() ? src.id.trim() : codexAccountKeyOf(base)
  return {
    ...base,
    id,
    ...(typeof src.quotaPct === 'number' ? { quotaPct: src.quotaPct } : {}),
    ...(typeof src.primaryPct === 'number' ? { primaryPct: src.primaryPct } : {}),
    ...(typeof src.secondaryPct === 'number' ? { secondaryPct: src.secondaryPct } : {}),
    ...(typeof src.primaryWindowSeconds === 'number' && src.primaryWindowSeconds > 0 ? { primaryWindowSeconds: src.primaryWindowSeconds } : {}),
    ...(typeof src.secondaryWindowSeconds === 'number' && src.secondaryWindowSeconds > 0 ? { secondaryWindowSeconds: src.secondaryWindowSeconds } : {}),
    ...(typeof src.primaryResetAt === 'number' && src.primaryResetAt > 0 ? { primaryResetAt: src.primaryResetAt } : {}),
    ...(typeof src.secondaryResetAt === 'number' && src.secondaryResetAt > 0 ? { secondaryResetAt: src.secondaryResetAt } : {}),
    ...(typeof src.quotaDetail === 'string' && src.quotaDetail ? { quotaDetail: src.quotaDetail } : {}),
    ...(typeof src.resetAt === 'number' && src.resetAt > 0 ? { resetAt: src.resetAt } : {}),
    ...(typeof src.cooldownUntil === 'number' && src.cooldownUntil > 0 ? { cooldownUntil: src.cooldownUntil } : {}),
    ...(typeof src.drainedUntil === 'number' && src.drainedUntil > 0 ? { drainedUntil: src.drainedUntil } : {}),
  }
}

export function decodeCodexPool(raw: string): CodexPool {
  const trimmed = raw.trim()
  if (!trimmed) return { version: 2, activeId: '', accounts: [] }
  if (trimmed.startsWith('{')) {
    try {
      const root = JSON.parse(trimmed) as Record<string, unknown>
      if (Array.isArray(root.accounts)) {
        const accounts: CodexPoolAccount[] = []
        const seen = new Set<string>()
        for (const item of root.accounts) {
          if (!item || typeof item !== 'object') continue
          const acc = normalizeCodexPoolAccount(item as Record<string, unknown>)
          if (!acc || seen.has(acc.id)) continue
          seen.add(acc.id)
          accounts.push(acc)
        }
        const rawActive = typeof root.activeId === 'string' ? root.activeId.trim() : ''
        const activeId = accounts.some((a) => a.id === rawActive) ? rawActive : (accounts[0]?.id ?? '')
        return { version: 2, activeId, accounts }
      }
      const single = normalizeCodexPoolAccount(root)
      if (single) return { version: 2, activeId: single.id, accounts: [single] }
    } catch {
      return { version: 2, activeId: '', accounts: [] }
    }
  }
  const single = decodeCodexBundle(trimmed)
  if (single) {
    const id = codexAccountKeyOf(single)
    return { version: 2, activeId: id, accounts: [{ ...single, id }] }
  }
  return { version: 2, activeId: '', accounts: [] }
}

export function encodeCodexPool(pool: CodexPool): string {
  const deduped: CodexPoolAccount[] = []
  const byId = new Set<string>()
  for (const a of pool.accounts) {
    const id = a.id || codexAccountKeyOf(a)
    if (byId.has(id)) continue
    byId.add(id)
    deduped.push({ ...a, id })
  }
  if (!deduped.length) return ''
  const activeId = deduped.some((a) => a.id === pool.activeId) ? pool.activeId : deduped[0].id
  return JSON.stringify({ version: 2, activeId, accounts: deduped })
}

export function upsertCodexAccount(raw: string, incoming: CodexOAuthBundle, makeActive = false): string {
  const pool = decodeCodexPool(raw)
  const id = codexAccountKeyOf(incoming)
  const inEmail = incoming.email.trim().toLowerCase()
  const existingIdx = pool.accounts.findIndex((a) => {
    if (a.id === id) return true
    if (inEmail && a.email.trim().toLowerCase() === inEmail && (!a.accountId || !incoming.accountId)) return true
    return false
  })
  const prev = existingIdx >= 0 ? pool.accounts[existingIdx] : undefined
  const entry: CodexPoolAccount = {
    ...(prev ?? {}),
    ...incoming,
    id,
    accountId: incoming.accountId || prev?.accountId || '',
    planType: incoming.planType || prev?.planType || '',
    email: incoming.email || prev?.email || '',
    cooldownUntil: undefined,
    drainedUntil: undefined,
  }
  const accounts = [...pool.accounts]
  const prevId = prev?.id
  if (existingIdx >= 0) accounts[existingIdx] = entry
  else accounts.push(entry)
  const activeMatched = prevId && pool.activeId === prevId ? id : pool.activeId
  const nextActive = makeActive || !activeMatched || !accounts.some((a) => a.id === activeMatched) ? id : activeMatched
  return encodeCodexPool({ version: 2, activeId: nextActive, accounts })
}

export function setActiveCodexAccount(raw: string, id: string): string {
  const pool = decodeCodexPool(raw)
  if (!pool.accounts.some((a) => a.id === id)) return encodeCodexPool(pool)
  const accounts = pool.accounts.map((a) =>
    a.id === id ? { ...a, cooldownUntil: undefined, drainedUntil: undefined } : a,
  )
  return encodeCodexPool({ ...pool, activeId: id, accounts })
}

export function removeCodexAccount(raw: string, id: string): string {
  const pool = decodeCodexPool(raw)
  const accounts = pool.accounts.filter((a) => a.id !== id)
  const activeId = pool.activeId === id ? (accounts[0]?.id ?? '') : pool.activeId
  return encodeCodexPool({ version: 2, activeId, accounts })
}

export function mergeCodexPoolUpdate(latestRaw: string, updatedRaw: string): string {
  const latest = decodeCodexPool(latestRaw)
  if (!latest.accounts.length) return ''
  const updated = decodeCodexPool(updatedRaw)
  if (!updated.accounts.length) return encodeCodexPool(latest)
  const now = Date.now()
  const activeTs = (ts: number | undefined): number | undefined => (ts && ts > now ? ts : undefined)
  const byId = new Map(updated.accounts.map((a) => [a.id, a]))
  const accounts = latest.accounts.map((acc) => {
    const next = byId.get(acc.id)
    if (!next) return acc
    // Explicitly take cooldown/drain timestamps from `next` because JSON serialization strips
    // `undefined` fields, which `{ ...acc, ...next }` would otherwise resurrect from `acc`.
    return {
      ...acc,
      ...next,
      id: acc.id,
      accountId: next.accountId || acc.accountId,
      planType: next.planType || acc.planType,
      email: next.email || acc.email,
      cooldownUntil: activeTs(next.cooldownUntil),
      drainedUntil: activeTs(next.drainedUntil),
    }
  })
  const latestActiveUpdated = byId.get(latest.activeId)
  const shouldAdoptSwitch =
    Boolean(updated.activeId) &&
    updated.activeId !== latest.activeId &&
    accounts.some((a) => a.id === updated.activeId) &&
    Boolean(latestActiveUpdated) &&
    ((latestActiveUpdated!.cooldownUntil ?? 0) > now ||
      (latestActiveUpdated!.drainedUntil ?? 0) > now ||
      latestActiveUpdated!.quotaPct === 0 ||
      latestActiveUpdated!.primaryPct === 0 ||
      latestActiveUpdated!.secondaryPct === 0)
  const activeId = shouldAdoptSwitch ? updated.activeId : latest.activeId
  return encodeCodexPool({ version: 2, activeId, accounts })
}

export function isCodexAccountAvailable(acc: CodexPoolAccount, now = Date.now()): boolean {
  if (acc.cooldownUntil && acc.cooldownUntil > now) return false
  if (acc.drainedUntil && acc.drainedUntil > now) return false
  if (acc.quotaPct !== undefined && acc.quotaPct <= 0) return false
  if (acc.primaryPct !== undefined && acc.primaryPct <= 0) return false
  if (acc.secondaryPct !== undefined && acc.secondaryPct <= 0) return false
  return true
}

export function pickCodexAccount(
  pool: CodexPool,
  now = Date.now(),
): { account: CodexPoolAccount; switched: boolean; pool: CodexPool } | null {
  if (!pool.accounts.length) return null
  const active = pool.accounts.find((a) => a.id === pool.activeId) ?? pool.accounts[0]
  if (isCodexAccountAvailable(active, now)) {
    const updatedPool = active.id === pool.activeId ? pool : { ...pool, activeId: active.id }
    return { account: active, switched: active.id !== pool.activeId, pool: updatedPool }
  }
  for (const candidate of pool.accounts) {
    if (candidate.id === active.id) continue
    if (isCodexAccountAvailable(candidate, now)) {
      return {
        account: candidate,
        switched: true,
        pool: { ...pool, activeId: candidate.id },
      }
    }
  }
  return null
}

export function parseCodexRetryDelayMs(errText: string): number {
  const hm = /(?:resets?|try again)\s+in\s+(?:(\d+)\s*d(?:ays?)?\s*)?(?:(\d+)\s*h(?:ours?|rs?)?\s*)?(?:(\d+)\s*m(?:in(?:ute)?s?)?\s*)?(?:(\d+)\s*s(?:ec(?:ond)?s?)?)?/i.exec(errText)
  if (hm && (hm[1] || hm[2] || hm[3] || hm[4])) {
    const ms =
      (Number(hm[1] || 0) * 86_400 +
        Number(hm[2] || 0) * 3600 +
        Number(hm[3] || 0) * 60 +
        Number(hm[4] || 0)) *
      1000
    if (ms > 0) return Math.max(5_000, Math.min(7 * 86_400_000, ms))
  }
  const simple = /(\d+(?:\.\d+)?)\s*(hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)\b/i.exec(errText)
  if (simple) {
    const n = Number(simple[1])
    const unit = simple[2].toLowerCase()
    const mul = unit.startsWith('h') ? 3600_000 : unit.startsWith('m') ? 60_000 : 1000
    const ms = Math.round(n * mul)
    if (ms > 0) return Math.max(5_000, Math.min(24 * 3600_000, ms))
  }
  return 15 * 60_000
}

type RawCodexUsageWindow = {
  used_percent?: number
  limit_window_seconds?: number
  reset_after_seconds?: number
  reset_at?: number
}

export function formatCodexWindowLabel(windowSeconds?: number): string {
  if (typeof windowSeconds !== 'number' || !Number.isFinite(windowSeconds) || windowSeconds <= 0) {
    return 'Limit'
  }
  const days = windowSeconds / 86_400
  if (days >= 28 && days <= 31) return 'Monthly'
  if (windowSeconds >= 86_400) return `${Math.round(days)}d`
  if (windowSeconds >= 3600) return `${Math.round(windowSeconds / 3600)}h`
  if (windowSeconds >= 60) return `${Math.round(windowSeconds / 60)}m`
  return `${Math.round(windowSeconds)}s`
}

export function parseCodexUsageWindow(
  w: RawCodexUsageWindow | null | undefined,
  now = Date.now(),
): CodexWindowSnapshot | undefined {
  if (!w || typeof w.used_percent !== 'number' || !Number.isFinite(w.used_percent)) return undefined
  const pct = Math.max(0, Math.min(100, Math.round(100 - w.used_percent)))
  const windowSeconds =
    typeof w.limit_window_seconds === 'number' && Number.isFinite(w.limit_window_seconds) && w.limit_window_seconds > 0
      ? w.limit_window_seconds
      : undefined
  let resetAt: number | undefined
  if (typeof w.reset_at === 'number' && Number.isFinite(w.reset_at) && w.reset_at > 0) {
    resetAt = w.reset_at > 1e12 ? w.reset_at : Math.round(w.reset_at * 1000)
  } else if (typeof w.reset_after_seconds === 'number' && Number.isFinite(w.reset_after_seconds) && w.reset_after_seconds > 0) {
    resetAt = now + Math.round(w.reset_after_seconds * 1000)
  }
  return { pct, windowSeconds, resetAt }
}

function toWindowSnapshot(input?: CodexWindowSnapshot | number): CodexWindowSnapshot | undefined {
  if (input === undefined) return undefined
  return typeof input === 'number' ? { pct: input } : input
}

export function formatCodexQuotaDetail(
  primary?: CodexWindowSnapshot | number,
  secondary?: CodexWindowSnapshot | number,
  now = Date.now(),
): { quotaPct?: number; quotaDetail?: string; windows: QuotaWindow[] } {
  const windows: QuotaWindow[] = []
  const parts: string[] = []
  const pcts: number[] = []

  for (const raw of [primary, secondary]) {
    const w = toWindowSnapshot(raw)
    if (!w) continue
    const label = formatCodexWindowLabel(w.windowSeconds)
    const resetIn = formatResetCountdown(w.resetAt, now)
    windows.push({ label, pct: w.pct, ...(w.resetAt ? { resetAt: w.resetAt } : {}) })
    parts.push(resetIn ? `${label} ${w.pct}% left (${resetIn})` : `${label} ${w.pct}% left`)
    pcts.push(w.pct)
  }

  const quotaPct = pcts.length ? Math.min(...pcts) : undefined
  return { quotaPct, quotaDetail: parts.join(' · ') || undefined, windows }
}

export function markCodexAccountDrained(
  pool: CodexPool,
  accountId: string,
  errText: string,
  now = Date.now(),
): CodexPool {
  const delayMs = parseCodexRetryDelayMs(errText)
  const until = now + delayMs
  const accounts = pool.accounts.map((acc) => {
    if (acc.id !== accountId) return acc
    return {
      ...acc,
      quotaPct: 0,
      quotaDetail: acc.quotaDetail || '0% left',
      drainedUntil: until,
      cooldownUntil: until,
    }
  })
  return { ...pool, accounts }
}

export function decodeCodexBundle(raw: string): CodexOAuthBundle | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>
      if (Array.isArray(parsed.accounts)) {
        const rawActive = typeof parsed.activeId === 'string' ? parsed.activeId.trim() : ''
        const entries = parsed.accounts
          .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
          .map(normalizeCodexPoolAccount)
          .filter((x): x is CodexPoolAccount => x !== null)
        return entries.find((a) => a.id === rawActive) ?? entries[0] ?? null
      }
      return normalizeCodexEntry(parsed)
    } catch {
      return null
    }
  }
  const claims = parseCodexJwt(trimmed)
  return {
    accessToken: trimmed,
    refreshToken: '',
    accountId: claims.accountId,
    planType: claims.planType,
    email: claims.email,
    expiresAtMs: claims.expiresAtMs,
  }
}

export function importLocalCodexAuth(): CodexOAuthBundle | null {
  try {
    const file = join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'auth.json')
    if (!existsSync(file)) return null
    return decodeCodexBundle(readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

export function parseCodexJwt(jwt: string): { accountId: string; planType: string; email: string; expiresAtMs: number } {
  try {
    const parts = jwt.split('.')
    if (parts.length < 2) return { accountId: '', planType: '', email: '', expiresAtMs: 0 }
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as Record<string, unknown>
    const auth = (payload['https://api.openai.com/auth'] ?? {}) as Record<string, unknown>
    const profile = (payload['https://api.openai.com/profile'] ?? {}) as Record<string, unknown>
    const exp = typeof payload.exp === 'number' ? payload.exp * 1000 : 0
    return {
      accountId: typeof auth.chatgpt_account_id === 'string' ? auth.chatgpt_account_id : '',
      planType: typeof auth.chatgpt_plan_type === 'string' ? auth.chatgpt_plan_type : '',
      email: (typeof profile.email === 'string' ? profile.email : typeof payload.email === 'string' ? payload.email : ''),
      expiresAtMs: exp,
    }
  } catch {
    return { accountId: '', planType: '', email: '', expiresAtMs: 0 }
  }
}

function buildBundleFromTokenResponse(
  body: Record<string, unknown>,
  prev?: Partial<CodexOAuthBundle>,
): CodexOAuthBundle {
  const accessToken = typeof body.access_token === 'string' ? body.access_token.trim() : ''
  if (!accessToken) throw new Error('Missing access_token from OpenAI')
  const refreshToken = (typeof body.refresh_token === 'string' ? body.refresh_token.trim() : '') || prev?.refreshToken || ''
  const expiresIn = typeof body.expires_in === 'number' ? body.expires_in : 3600
  const claims = parseCodexJwt(accessToken)
  const idClaims = typeof body.id_token === 'string' ? parseCodexJwt(body.id_token) : { accountId: '', planType: '', email: '', expiresAtMs: 0 }
  return {
    accessToken,
    refreshToken,
    accountId: claims.accountId || idClaims.accountId || prev?.accountId || '',
    planType: claims.planType || idClaims.planType || prev?.planType || '',
    email: claims.email || idClaims.email || prev?.email || '',
    expiresAtMs: claims.expiresAtMs || (Date.now() + expiresIn * 1000),
  }
}

export async function requestCodexDeviceCode(): Promise<CodexDeviceSession> {
  const res = await fetch(CODEX_DEVICE_USERCODE_URL, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'User-Agent': CODEX_USER_AGENT },
    body: JSON.stringify({ client_id: CODEX_CLIENT_ID }),
    signal: AbortSignal.timeout(15000),
  })
  const raw = await res.text()
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${raw.slice(0, 200)}`)
  const obj = JSON.parse(raw) as Record<string, unknown>
  const deviceAuthId = typeof obj.device_auth_id === 'string' ? obj.device_auth_id : ''
  const userCode = typeof obj.user_code === 'string' ? obj.user_code : ''
  if (!deviceAuthId || !userCode) throw new Error('OpenAI did not return a device login code')
  return {
    deviceAuthId,
    userCode,
    intervalSec: Math.max(3, Number(obj.interval ?? 5) || 5),
    verifyUrl: CODEX_VERIFY_URL,
    expiresAt: typeof obj.expires_at === 'string' ? obj.expires_at : undefined,
  }
}

export async function pollCodexDeviceTokenOnce(session: CodexDeviceSession): Promise<
  | { status: 'pending' }
  | { status: 'slow_down'; extraSec: number }
  | { status: 'authorized'; authorizationCode: string; codeVerifier: string }
  | { status: 'error'; message: string }
> {
  const res = await fetch(CODEX_DEVICE_POLL_URL, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'User-Agent': CODEX_USER_AGENT },
    body: JSON.stringify({ device_auth_id: session.deviceAuthId, user_code: session.userCode }),
    signal: AbortSignal.timeout(12000),
  })
  const raw = await res.text()
  if (res.ok) {
    const obj = JSON.parse(raw) as Record<string, unknown>
    const code = typeof obj.authorization_code === 'string' ? obj.authorization_code : ''
    const verifier = typeof obj.code_verifier === 'string' ? obj.code_verifier : ''
    if (!code || !verifier) return { status: 'error', message: 'Missing authorization_code from OpenAI' }
    return { status: 'authorized', authorizationCode: code, codeVerifier: verifier }
  }
  if (res.status === 403 || res.status === 404) return { status: 'pending' }
  if (res.status === 429) return { status: 'slow_down', extraSec: 5 }
  if (res.status >= 500) return { status: 'pending' }
  try {
    const obj = JSON.parse(raw) as { error?: { code?: string } | string }
    const errCode = typeof obj.error === 'object' ? obj.error?.code : obj.error
    if (errCode === 'authorization_pending' || errCode === 'deviceauth_authorization_pending') return { status: 'pending' }
    if (errCode === 'slow_down') return { status: 'slow_down', extraSec: 5 }
  } catch {}
  return { status: 'error', message: `HTTP ${res.status}: ${raw.slice(0, 200)}` }
}

export async function exchangeCodexCode(authorizationCode: String, codeVerifier: string): Promise<CodexOAuthBundle> {
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code: String(authorizationCode),
    redirect_uri: CODEX_DEVICE_CALLBACK_URI,
    client_id: CODEX_CLIENT_ID,
    code_verifier: codeVerifier,
  })
  const res = await fetch(CODEX_OAUTH_TOKEN_URL, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': CODEX_USER_AGENT },
    body,
    signal: AbortSignal.timeout(15000),
  })
  const raw = await res.text()
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${raw.slice(0, 200)}`)
  return buildBundleFromTokenResponse(JSON.parse(raw) as Record<string, unknown>)
}

export async function refreshCodexBundle(bundle: CodexOAuthBundle): Promise<CodexOAuthBundle> {
  if (!bundle.refreshToken) throw new Error('ChatGPT session expired; please sign in again')
  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: bundle.refreshToken,
    client_id: CODEX_CLIENT_ID,
  })
  const res = await fetch(CODEX_OAUTH_TOKEN_URL, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': CODEX_USER_AGENT },
    body,
    signal: AbortSignal.timeout(15000),
  })
  const raw = await res.text()
  if (!res.ok) throw new Error(`Token refresh HTTP ${res.status}: ${raw.slice(0, 200)}`)
  return buildBundleFromTokenResponse(JSON.parse(raw) as Record<string, unknown>, bundle)
}

export async function ensureValidCodexBundleForAccount(
  pool: CodexPool,
  accountId: string,
  forceRefresh = false,
  onPoolPersist?: (encoded: string) => void,
): Promise<{ bundle: CodexPoolAccount; pool: CodexPool }> {
  const current = pool.accounts.find((a) => a.id === accountId) ?? pool.accounts[0]
  if (!current) throw new Error('Not signed in with ChatGPT')
  const needsRefresh = !current.accessToken || (current.expiresAtMs > 0 && Date.now() >= current.expiresAtMs - 120_000)
  if (!forceRefresh && !needsRefresh) return { bundle: current, pool }
  if (!current.refreshToken) {
    if (forceRefresh) throw new Error('ChatGPT session expired; please sign in again')
    return { bundle: current, pool }
  }
  const refreshed = await refreshCodexBundle(current)
  const updatedAccount: CodexPoolAccount = { ...current, ...refreshed, id: current.id }
  const nextPool: CodexPool = {
    ...pool,
    accounts: pool.accounts.map((a) => (a.id === updatedAccount.id ? updatedAccount : a)),
  }
  onPoolPersist?.(encodeCodexPool(nextPool))
  return { bundle: updatedAccount, pool: nextPool }
}

export async function ensureValidCodexBundle(
  rawKey: string,
  forceRefresh = false,
  onUpdated?: (encoded: string) => void,
): Promise<CodexOAuthBundle> {
  const pool = decodeCodexPool(rawKey)
  if (!pool.accounts.length) throw new Error('Not signed in with ChatGPT')
  const targetId = pool.activeId || pool.accounts[0].id
  const { bundle } = await ensureValidCodexBundleForAccount(pool, targetId, forceRefresh, onUpdated)
  return bundle
}

export async function fetchCodexModelsAndUsage(
  bundle: CodexOAuthBundle,
  fallbackModels: string[] = [],
): Promise<CodexAccountCheck> {
  const hdrs: Record<string, string> = {
    Authorization: `Bearer ${bundle.accessToken}`,
    originator: 'codex_cli_rs',
    'User-Agent': CODEX_USER_AGENT,
    Accept: 'application/json',
  }
  if (bundle.accountId) hdrs['ChatGPT-Account-ID'] = bundle.accountId

  const res = await fetch(CODEX_MODELS_URL, { headers: hdrs, signal: AbortSignal.timeout(12000) })
  const rawModels = await res.text()
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${rawModels.slice(0, 200)}`)

  let models: string[] = []
  try {
    const data = JSON.parse(rawModels) as {
      models?: {
        slug?: string
        id?: string
        visibility?: string
        supported_in_api?: boolean
        supported_reasoning_levels?: { effort?: string }[]
      }[]
    }
    const rawEntries = (data.models ?? [])
      .filter((m) => m.supported_in_api !== false && (!m.visibility || m.visibility === 'list'))
      .map((m) => ({
        slug: (m.slug ?? m.id ?? '').trim(),
        levels: (m.supported_reasoning_levels ?? [])
          .map((x) => (typeof x.effort === 'string' ? x.effort.trim().toLowerCase() : ''))
          .filter(Boolean),
      }))
      .filter((m) => Boolean(m.slug))
    models = expandCodexModels(rawEntries)
  } catch {}
  if (!models.length) models = expandCodexModels(fallbackModels.map((slug) => ({ slug })))

  let planType = bundle.planType
  let primarySnap: CodexWindowSnapshot | undefined
  let secondarySnap: CodexWindowSnapshot | undefined
  const now = Date.now()

  try {
    const uRes = await fetch(CODEX_USAGE_URL, { headers: hdrs, signal: AbortSignal.timeout(10000) })
    if (uRes.ok) {
      const u = (await uRes.json()) as Record<string, unknown>
      if (typeof u.plan_type === 'string' && u.plan_type) planType = u.plan_type
      const rl = u.rate_limit as { primary_window?: RawCodexUsageWindow | null; secondary_window?: RawCodexUsageWindow | null } | undefined
      primarySnap = parseCodexUsageWindow(rl?.primary_window, now)
      secondarySnap = parseCodexUsageWindow(rl?.secondary_window, now)
    }
  } catch {}

  const resetCandidates = [primarySnap?.resetAt, secondarySnap?.resetAt].filter((x): x is number => typeof x === 'number' && x > 0)
  const resetAt = resetCandidates.length ? Math.min(...resetCandidates) : undefined
  const { quotaPct, quotaDetail, windows } = formatCodexQuotaDetail(primarySnap, secondarySnap, now)
  const tier = planType ? planType.charAt(0).toUpperCase() + planType.slice(1) : 'Connected'
  const noteParts = [`ChatGPT ${tier}`]
  if (bundle.email) noteParts.push(bundle.email)
  if (quotaDetail) noteParts.push(quotaDetail)

  return {
    models,
    planType,
    note: noteParts.join(' · '),
    primaryPct: primarySnap?.pct,
    secondaryPct: secondarySnap?.pct,
    primaryWindowSeconds: primarySnap?.windowSeconds,
    secondaryWindowSeconds: secondarySnap?.windowSeconds,
    primaryResetAt: primarySnap?.resetAt,
    secondaryResetAt: secondarySnap?.resetAt,
    quotaPct,
    quotaDetail,
    resetAt,
    subscription: {
      account: bundle.email || undefined,
      tier,
      quotaPct,
      quotaDetail,
      resetAt,
      accounts: [{
        id: codexAccountKeyOf(bundle),
        account: bundle.email || bundle.accountId || 'ChatGPT account',
        tier,
        quotaPct,
        windows: windows.length ? windows : undefined,
        quotaDetail,
        active: true,
        ready: models.length > 0,
      }],
    },
  }
}

export async function checkCodexPool(
  rawKey: string,
  onPersist?: (encoded: string) => void,
): Promise<CodexAccountCheck> {
  const pool = decodeCodexPool(rawKey)
  if (!pool.accounts.length) throw new Error('Not signed in with ChatGPT')

  const now = Date.now()
  type PerAccountResult = {
    entry: CodexPoolAccount
    models: string[]
    ready: boolean
    planType: string
    note?: string
    resetAt?: number
    windows: QuotaWindow[]
  }

  const results: PerAccountResult[] = await Promise.all(
    pool.accounts.map(async (acc): Promise<PerAccountResult> => {
      const inspectOnce = async (forceRefresh: boolean) => {
        const { bundle } = await ensureValidCodexBundleForAccount(pool, acc.id, forceRefresh)
        return { bundle, check: await fetchCodexModelsAndUsage(bundle) }
      }
      try {
        let res: { bundle: CodexPoolAccount; check: CodexAccountCheck }
        try {
          res = await inspectOnce(false)
        } catch (e) {
          if (e instanceof Error && /401|expired/i.test(e.message)) {
            res = await inspectOnce(true)
          } else {
            throw e
          }
        }
        const { bundle, check } = res
        const primarySnap = check.primaryPct !== undefined
          ? { pct: check.primaryPct, windowSeconds: check.primaryWindowSeconds, resetAt: check.primaryResetAt }
          : undefined
        const secondarySnap = check.secondaryPct !== undefined
          ? { pct: check.secondaryPct, windowSeconds: check.secondaryWindowSeconds, resetAt: check.secondaryResetAt }
          : undefined
        const { quotaPct, quotaDetail, windows } = formatCodexQuotaDetail(primarySnap, secondarySnap, now)
        const recovered = quotaPct !== undefined && quotaPct > 0
        const drainedUntil = recovered
          ? undefined
          : quotaPct === 0
            ? (acc.drainedUntil && acc.drainedUntil > now ? acc.drainedUntil : (check.resetAt ?? now + 15 * 60_000))
            : acc.drainedUntil
        const updated: CodexPoolAccount = {
          ...acc,
          ...bundle,
          id: acc.id,
          planType: check.planType || bundle.planType || acc.planType,
          primaryPct: check.primaryPct,
          secondaryPct: check.secondaryPct,
          primaryWindowSeconds: check.primaryWindowSeconds,
          secondaryWindowSeconds: check.secondaryWindowSeconds,
          primaryResetAt: check.primaryResetAt,
          secondaryResetAt: check.secondaryResetAt,
          quotaPct,
          quotaDetail,
          resetAt: check.resetAt,
          cooldownUntil: undefined,
          drainedUntil,
        }
        return {
          entry: updated,
          models: check.models,
          ready: check.models.length > 0,
          planType: updated.planType,
          note: check.models.length ? check.note : [check.note, 'No models returned from Codex endpoint'].filter(Boolean).join(' · '),
          resetAt: check.resetAt,
          windows,
        }
      } catch (e) {
        const cachedPrimary = acc.primaryPct !== undefined
          ? { pct: acc.primaryPct, windowSeconds: acc.primaryWindowSeconds, resetAt: acc.primaryResetAt }
          : undefined
        const cachedSecondary = acc.secondaryPct !== undefined
          ? { pct: acc.secondaryPct, windowSeconds: acc.secondaryWindowSeconds, resetAt: acc.secondaryResetAt }
          : undefined
        return {
          entry: acc,
          models: [],
          ready: false,
          planType: acc.planType,
          note: e instanceof Error ? e.message : String(e),
          resetAt: acc.resetAt,
          windows: formatCodexQuotaDetail(cachedPrimary, cachedSecondary, now).windows,
        }
      }
    }),
  )

  const updatedAccounts = results.map((r) => r.entry)
  let nextActiveId = pool.activeId
  const byId = new Map(results.map((r) => [r.entry.id, r]))
  const currentActiveRes = byId.get(nextActiveId) ?? results[0]

  const hasCapacity = (r: PerAccountResult): boolean => r.ready && isCodexAccountAvailable(r.entry, now)

  // Stay sticky on the pinned account unless it fails health or hits 0% limit while another account has quota.
  if (!currentActiveRes || !hasCapacity(currentActiveRes)) {
    const replacement = results.find((r) => r.entry.id !== currentActiveRes?.entry.id && hasCapacity(r))
      ?? results.find((r) => r.ready)
    if (replacement) nextActiveId = replacement.entry.id
  }

  const encoded = encodeCodexPool({ version: 2, activeId: nextActiveId, accounts: updatedAccounts })
  if (encoded) onPersist?.(encoded)

  const activeRes = byId.get(nextActiveId) ?? results[0]
  const allModels = [...new Set([...(activeRes?.models ?? []), ...results.flatMap((r) => r.models)])]
  const activeAcc = activeRes.entry
  const tier = activeAcc.planType ? activeAcc.planType.charAt(0).toUpperCase() + activeAcc.planType.slice(1) : 'Connected'

  const subAccounts: SubscriptionAccount[] = results.map((r) => {
    const accTier = r.planType ? r.planType.charAt(0).toUpperCase() + r.planType.slice(1) : 'Connected'
    return {
      id: r.entry.id,
      account: r.entry.email || r.entry.accountId || r.entry.id,
      tier: accTier,
      quotaPct: r.entry.quotaPct,
      windows: r.windows.length ? r.windows : undefined,
      quotaDetail: r.entry.quotaDetail,
      cooldownUntil: r.entry.cooldownUntil,
      active: r.entry.id === nextActiveId,
      ready: r.ready,
      note: r.ready ? undefined : r.note,
    }
  })

  const multiNote = results.length > 1 ? ` · ${results.length} accounts stacked` : ''
  const topNote = activeRes.ready
    ? `${activeRes.note ?? `ChatGPT ${tier}`}${multiNote}`
    : (activeRes.note || 'ChatGPT / Codex connection failed')

  return {
    models: allModels,
    planType: activeAcc.planType,
    note: topNote,
    primaryPct: activeAcc.primaryPct,
    secondaryPct: activeAcc.secondaryPct,
    quotaPct: activeAcc.quotaPct,
    quotaDetail: activeAcc.quotaDetail,
    resetAt: activeRes.resetAt,
    subscription: {
      account: activeAcc.email || activeAcc.accountId || undefined,
      tier,
      quotaPct: activeAcc.quotaPct,
      quotaDetail: activeAcc.quotaDetail,
      resetAt: activeRes.resetAt,
      accounts: subAccounts,
    },
  }
}
