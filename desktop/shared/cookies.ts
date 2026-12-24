import type { CookieProvider } from './types'

export const COOKIE_PROVIDERS: readonly CookieProvider[] = ['kimi', 'codex']

export type CookieGuideStep = {
  num: string
  title: string
  note?: string
  detail: string
  link?: { label: string; url: string }
  hasScript?: boolean
}

export type CookieGuide = {
  id: CookieProvider
  label: string
  subtitle: string
  stackTitle?: string
  stackDesc?: string
  placeholder?: string
  guideTitle?: string
  script?: string
  steps?: CookieGuideStep[]
}

export const COOKIE_GUIDES: Record<CookieProvider, CookieGuide> = {
  kimi: {
    id: 'kimi',
    label: 'Kimi',
    subtitle: 'Moonshot Kimi web sessions via built-in browser or JWT',
    stackTitle: 'Paste token manually',
    stackDesc: 'Fallback if you prefer manual paste: Kimi refresh JWT tokens, one per line, JSON objects, or formatted as refresh_token=...',
    placeholder: 'eyJhbGciOiJIUzUxMiIsInR5cCI6IkpXVCJ9...',
    guideTitle: 'How to extract Kimi JWT tokens manually',
    script: "(() => { let t = localStorage.getItem('refresh_token') || localStorage.getItem('refreshToken') || localStorage.getItem('access_token'); if (!t) { for (let i = 0; i < localStorage.length; i++) { const v = localStorage.getItem(localStorage.key(i)); if (v && v.includes('eyJ') && v.length > 50) { try { const j = JSON.parse(v); t = j.refresh_token || j.refreshToken || j.access_token || j.token || v; } catch(_) { t = v; } break; } } } const tok = (t || '').replace(/^[\"']|[\"']$/g, '').trim(); if (tok) { if (typeof copy === 'function') copy(tok); else if (navigator.clipboard) navigator.clipboard.writeText(tok); console.log('%c[Sunless] Kimi refresh_token copied!', 'color:#10b981;font-weight:bold;font-size:13px;'); alert('Kimi token copied! Paste it into Sunless.'); } else { alert('Kimi token not found. Log in at kimi.ai first.'); } })()",
    steps: [
      {
        num: '1',
        title: 'Sign in with built-in browser above (Recommended)',
        note: 'Captures your refresh JWT automatically and verifies it live',
        detail: 'Click Sign in with Kimi above to open an isolated in-app Kimi sign-in window. No DevTools needed.',
      },
      {
        num: '2',
        title: 'Or extract from DevTools Console',
        note: 'Needed only for manual paste',
        detail: 'Open www.kimi.ai, sign in, press F12 -> Console, then click Copy script below and paste it in.',
        link: { label: 'www.kimi.ai', url: 'https://www.kimi.ai' },
        hasScript: true,
      },
    ],
  },
  codex: {
    id: 'codex',
    label: 'Codex',
    subtitle: 'ChatGPT / Codex OAuth accounts and live limits',
  },
}

export type ParsedCredential = {
  provider: CookieProvider
  identifier: string
  name: string
  token: string
  plan: string
  status: 'active' | 'warning'
  warning?: string
  meta: Record<string, string | number | boolean>
}

export function maskSecret(secret: string): string {
  const s = secret.trim()
  if (s.length <= 16) return '••••'
  return `${s.slice(0, 6)}…${s.slice(-4)}`
}

// Deterministic 64-bit hex fingerprint for deduplication without storing raw secrets in identifiers.
function fingerprint(text: string): string {
  let h1 = 0x811c9dc5
  let h2 = 0xdeadbeef
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    h1 ^= c
    h1 = Math.imul(h1, 0x01000193)
    h2 = Math.imul(h2 ^ c, 0x85ebca6b)
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`
}

function decodeJwtPayload(token: string): Record<string, unknown> | null {
  const parts = token.split('.')
  if (parts.length !== 3) return null
  try {
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/')
    const pad = b64 + '='.repeat((4 - (b64.length % 4)) % 4)
    const bin = atob(pad)
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0))
    const parsed = JSON.parse(new TextDecoder().decode(bytes))
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null
  } catch {
    return null
  }
}

function cleanJwtString(raw: string): string {
  return raw.trim().replace(/^["']|["']$/g, '').replace(/^Bearer\s+/i, '').trim()
}

function parseKimi(raw: string): ParsedCredential | null {
  let tok = cleanJwtString(raw)
  if ((tok.startsWith('{') && tok.endsWith('}')) || (tok.startsWith('[') && tok.endsWith(']'))) {
    try {
      const parsed = JSON.parse(tok) as unknown
      const obj = Array.isArray(parsed) ? parsed[0] : parsed
      if (typeof obj === 'string') {
        tok = cleanJwtString(obj)
      } else if (obj && typeof obj === 'object') {
        const rec = obj as Record<string, unknown>
        const cand = rec.refresh_token ?? rec.refreshToken ?? rec['kimi-refresh-token'] ?? rec.access_token ?? rec.accessToken ?? rec.token ?? rec.value
        if (typeof cand === 'string' && cand.trim()) tok = cleanJwtString(cand)
      }
    } catch {
      // Treat as raw string
    }
  }
  const wrapped = tok.match(/(?:kimi[-_]?refresh[-_]?token|refresh[-_]?token|kimi[-_]?token)=([^\s;]+)/i)
  if (wrapped) tok = cleanJwtString(wrapped[1])
  else if (tok.includes('KIMI_TOKEN=')) {
    const m = tok.match(/KIMI_TOKEN=([^\s]+)/)
    if (m) tok = cleanJwtString(m[1])
  }
  const jwtMatch = tok.match(/eyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/)
  if (jwtMatch) tok = jwtMatch[0]
  if (tok.length < 20) return null

  const jwt = decodeJwtPayload(tok)
  const sub = typeof jwt?.sub === 'string'
    ? jwt.sub
    : typeof jwt?.abstract_user_id === 'string'
      ? jwt.abstract_user_id
      : typeof jwt?.jti === 'string'
        ? jwt.jti
        : ''
  const deviceId = typeof jwt?.device_id === 'string' ? jwt.device_id : ''
  const exp = typeof jwt?.exp === 'number' ? jwt.exp : 0
  const region = typeof jwt?.region === 'string' ? jwt.region : 'global'

  const expired = exp > 0 && exp * 1000 < Date.now()
  const name = sub ? `Kimi (${sub.slice(0, 8)})` : jwt ? `Kimi (${region})` : `Kimi (${tok.slice(0, 6)}…)`
  const identifier = sub || `kimi_${fingerprint(tok)}`

  return {
    provider: 'kimi',
    identifier,
    name,
    token: tok,
    plan: 'free',
    status: expired ? 'warning' : 'active',
    ...(expired ? { warning: 'JWT expiration timestamp is in the past' } : {}),
    meta: {
      ...(sub ? { sub } : {}),
      ...(deviceId ? { device_id: deviceId } : {}),
      ...(exp ? { exp } : {}),
      region,
    },
  }
}

export function parseCredential(provider: CookieProvider, raw: string): ParsedCredential | null {
  const clean = raw.trim()
  if (!clean || clean.startsWith('#')) return null
  if (provider === 'kimi') return parseKimi(clean)
  return null
}

/** Splits pasted text into individual credential items, preserving JSON payloads. */
export function splitCredentialBatch(raw: string): string[] {
  const text = raw.trim()
  if (!text) return []

  if (text.startsWith('[')) {
    try {
      const arr = JSON.parse(text)
      if (Array.isArray(arr)) {
        return arr
          .map((item) => (typeof item === 'string' ? item : JSON.stringify(item)))
          .filter((s) => s.trim().length > 0)
      }
    } catch {}
  }

  if (text.startsWith('{')) {
    try {
      const obj = JSON.parse(text)
      if (obj && typeof obj === 'object') return [JSON.stringify(obj)]
    } catch {}
  }

  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('#'))
}

/** Formats a future epoch-ms reset timestamp as a compact countdown (e.g. `21d 7h`). */
export function formatResetCountdown(resetAtMs?: number, now = Date.now()): string | undefined {
  if (typeof resetAtMs !== 'number' || !Number.isFinite(resetAtMs)) return undefined
  const ms = resetAtMs - now
  if (ms <= 0) return undefined
  const totalMin = Math.floor(ms / 60_000)
  const days = Math.floor(totalMin / 1440)
  const hours = Math.floor((totalMin % 1440) / 60)
  const mins = totalMin % 60
  if (days > 0) return hours > 0 ? `${days}d ${hours}h` : `${days}d`
  if (hours > 0) return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`
  return `${Math.max(1, mins)}m`
}
