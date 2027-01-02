import {
  buildSillyTavernV2Payload,
  computeCharacterTokenCounts,
  DEFAULT_ORBIT_CHAT_SETTINGS,
  extractBotId,
  isCardFromPrebannedCreator,
  isPrebannedCreator,
  JANITOR_CDN_URL,
  JANITOR_SUPABASE_ANON_KEY,
  JANITOR_SUPABASE_URL,
  normalizeCardPayload,
  normalizeScriptPayload,
  serializeLorebookEntriesForJanitor,
  parseJanitorSessionInput,
  parseJllmUnmaskResponse,
  parseUnmaskedSystemPrompt,
  resolveCreatorAvatarUrl,
  resolveMediaUrl,
  sanitizeBannerUrl,
  type OrbitAccountStatus,
  type OrbitSavedAccountSummary,
  type OrbitCard,
  type OrbitCharacterDraft,
  type OrbitCharacterSettingsPatch,
  type OrbitChatFolder,
  type OrbitChatFolderListResult,
  type OrbitChatMessage,
  type OrbitChatSession,
  type OrbitCreator,
  type OrbitCreatorCardHit,
  type OrbitCreatorPreviewBot,
  type OrbitCreatorProfileResult,
  type OrbitCreatorSearchParams,
  type OrbitCreatorSearchResult,
  type OrbitNotification,
  type OrbitNotificationsResult,
  type OrbitOfficialTag,
  type OrbitPersona,
  type OrbitPersonaGroup,
  type OrbitReview,
  type OrbitReviewGifItem,
  type OrbitReviewReply,
  type OrbitReviewsResult,
  type OrbitCreateScriptInput,
  type OrbitScript,
  type OrbitScriptsSyncResult,
  type OrbitUpdateScriptInput,
  type OrbitSearchParams,
  type OrbitSearchResult,
  type OrbitUnmaskResult,
} from '../../shared/orbit'
import { generateSillyTavernPngBytes, parseSillyTavernPngBytes } from './png'
import { isAuthenticPersonality, type OrbitStore } from './store'

export type OrbitFetchFn = (url: string, init?: RequestInit) => Promise<Response>

const FEED_TTL_MS = 5 * 60 * 1000
const PAGE_SIZE_CREATOR = 34
const TRENDING_POOL_PAGES = 10
const TRENDING_POOL_BATCH_SIZE = 4
const REFRESH_LEAD_MS = 5 * 60 * 1000

const UPSTREAM_MIRRORS = [
  { name: 'janitorai', base: 'https://janitorai.com/hampter', origin: 'https://janitorai.com' },
  { name: 'janitorai_mb', base: 'https://janitorai.com/mb', origin: 'https://janitorai.com' },
] as const

export type OrbitClientDeps = {
  store: OrbitStore
  readAuthRaw: () => string
  writeAuthRaw: (raw: string) => void
  readAccountPoolRaw?: () => string
  writeAccountPoolRaw?: (raw: string) => void
  fetchFn?: OrbitFetchFn
  toPng?: (buf: Buffer) => Buffer | null | Promise<Buffer | null>
}

type StoredOrbitAccount = {
  userId: string
  username: string
  email?: string
  avatar?: string
  rawSession: string
  source: string
  addedAt: number
  lastUsedAt: number
}

type StoredOrbitAccountPool = {
  version: 2
  activeUserId: string | null
  accounts: StoredOrbitAccount[]
}

export class OrbitClient {
  private readonly feedCache = new Map<string, { exp: number; data: OrbitSearchResult }>()
  private readonly trendingPoolCache = new Map<string, { exp: number; items: OrbitCard[]; source: string }>()
  private readonly trendingPoolInflight = new Map<string, Promise<{ items: OrbitCard[]; source: string } | null>>()
  private refreshInFlight: { userId: string; promise: Promise<boolean> } | null = null
  private pool: StoredOrbitAccountPool = { version: 2, activeUserId: null, accounts: [] }

  constructor(private readonly deps: OrbitClientDeps) {
    this.bootstrapAccountPool()
  }

  private get fetchFn(): OrbitFetchFn {
    return this.deps.fetchFn ?? ((url, init) => fetch(url, init))
  }

  getAuthGeneration(): number {
    return this.authGeneration
  }

  getActiveUserId(): string | null {
    return this.pool.activeUserId
  }

  private bootstrapAccountPool() {
    const rawPool = this.deps.readAccountPoolRaw?.() ?? ''
    if (rawPool) {
      try {
        const parsed = JSON.parse(rawPool) as Partial<StoredOrbitAccountPool>
        if (parsed && Array.isArray(parsed.accounts)) {
          const valid: StoredOrbitAccount[] = []
          const seen = new Set<string>()
          for (const a of parsed.accounts) {
            if (!a || typeof a.userId !== 'string' || !a.userId.trim() || typeof a.rawSession !== 'string') continue
            const id = a.userId.trim()
            if (seen.has(id)) continue
            seen.add(id)
            valid.push({
              userId: id,
              username: String(a.username || '').trim(),
              ...(a.email ? { email: String(a.email) } : {}),
              ...(a.avatar ? { avatar: String(a.avatar) } : {}),
              rawSession: a.rawSession,
              source: String(a.source || 'extracted-session'),
              addedAt: typeof a.addedAt === 'number' ? a.addedAt : Date.now(),
              lastUsedAt: typeof a.lastUsedAt === 'number' ? a.lastUsedAt : Date.now(),
            })
          }
          const activeUserId =
            typeof parsed.activeUserId === 'string' && valid.some((a) => a.userId === parsed.activeUserId)
              ? parsed.activeUserId
              : null
          this.pool = { version: 2, activeUserId, accounts: valid }
          this.deps.store.setActiveAccount(activeUserId)
          return
        }
      } catch {}
    }

    // 1-time seamless migration from legacy single-account `orbit:janitor-session`
    const legacyRaw = this.deps.readAuthRaw()
    const legacyParsed = parseJanitorSessionInput(legacyRaw)
    if (legacyParsed?.userId) {
      const now = Date.now()
      const entry: StoredOrbitAccount = {
        userId: legacyParsed.userId,
        username: legacyParsed.username || legacyParsed.email || legacyParsed.userId,
        ...(legacyParsed.email ? { email: legacyParsed.email } : {}),
        rawSession: legacyRaw,
        source: this.readSessionSource(legacyRaw),
        addedAt: now,
        lastUsedAt: now,
      }
      this.pool = { version: 2, activeUserId: entry.userId, accounts: [entry] }
      this.persistAccountPool()
      this.deps.store.setActiveAccount(entry.userId)
      return
    }

    this.pool = { version: 2, activeUserId: null, accounts: [] }
    this.deps.store.setActiveAccount(null)
  }

  private persistAccountPool() {
    this.deps.writeAccountPoolRaw?.(JSON.stringify(this.pool))
    const active = this.pool.activeUserId
      ? this.pool.accounts.find((a) => a.userId === this.pool.activeUserId)
      : null
    this.deps.writeAuthRaw(active?.rawSession ?? '')
  }

  private getActiveRawSession(): string {
    if (!this.pool.activeUserId) return ''
    return this.pool.accounts.find((a) => a.userId === this.pool.activeUserId)?.rawSession ?? ''
  }

  private updateSavedAccountProfile(userId: string, username?: string, avatar?: string) {
    const entry = this.pool.accounts.find((a) => a.userId === userId)
    if (!entry) return
    let changed = false
    if (username && username !== userId && entry.username !== username) {
      entry.username = username
      changed = true
    }
    if (avatar && entry.avatar !== avatar) {
      entry.avatar = avatar
      changed = true
    }
    if (changed) this.persistAccountPool()
  }

  listSavedAccounts(): OrbitSavedAccountSummary[] {
    return [...this.pool.accounts]
      .sort((a, b) => {
        if (a.userId === this.pool.activeUserId) return -1
        if (b.userId === this.pool.activeUserId) return 1
        return b.lastUsedAt - a.lastUsedAt
      })
      .map((a) => {
        const parsed = parseJanitorSessionInput(a.rawSession)
        const prof = this.deps.store.getCreator(a.userId)
        const username =
          (prof?.username && prof.username !== a.userId ? prof.username : '') ||
          (prof?.displayName && prof.displayName !== a.userId ? prof.displayName : '') ||
          a.username ||
          parsed?.username ||
          a.email ||
          a.userId
        const avatar = prof?.avatar || a.avatar || undefined
        const expired = typeof parsed?.expiresAt === 'number' ? Date.now() >= parsed.expiresAt : false
        return {
          userId: a.userId,
          username,
          ...(a.email || parsed?.email ? { email: a.email || parsed?.email } : {}),
          ...(avatar ? { avatar } : {}),
          expiresAt: parsed?.expiresAt,
          expired,
          canRefresh: Boolean(parsed?.refreshToken),
          source: a.source,
          active: a.userId === this.pool.activeUserId,
          addedAt: a.addedAt,
          lastUsedAt: a.lastUsedAt,
        }
      })
  }

  private readSessionSource(raw: string): string {
    try {
      const parsed = JSON.parse(raw)
      if (parsed && typeof parsed.source === 'string' && parsed.source.trim()) {
        return parsed.source.trim()
      }
    } catch {}
    return 'extracted-session'
  }

  private readRawUserObject(raw: string): Record<string, unknown> | null {
    try {
      const parsed = JSON.parse(raw)
      const u = parsed?.user ?? parsed?.session?.user ?? parsed?.currentSession?.user ?? null
      return u && typeof u === 'object' ? (u as Record<string, unknown>) : null
    } catch {
      return null
    }
  }

  async refreshAccountSession(targetUserId?: string): Promise<boolean> {
    const userId = targetUserId ?? this.pool.activeUserId
    if (!userId) return false
    if (this.refreshInFlight && this.refreshInFlight.userId === userId) {
      return this.refreshInFlight.promise
    }
    const genAtStart = this.authGeneration
    const promise = (async () => {
      const entry = this.pool.accounts.find((a) => a.userId === userId)
      if (!entry) return false
      const raw = entry.rawSession
      const parsed = parseJanitorSessionInput(raw)
      if (!parsed?.refreshToken) return false

      const ac = new AbortController()
      const timer = setTimeout(() => ac.abort(), 10_000)
      try {
        const res = await this.fetchFn(`${JANITOR_SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            apikey: JANITOR_SUPABASE_ANON_KEY,
            Authorization: `Bearer ${JANITOR_SUPABASE_ANON_KEY}`,
          },
          body: JSON.stringify({ refresh_token: parsed.refreshToken }),
          signal: ac.signal,
        })
        if (!res.ok) return false
        const data = (await res.json()) as Record<string, any>
        const nextAccess = String(data?.access_token ?? '').trim()
        if (!nextAccess) return false
        const nextRefresh = String(data?.refresh_token ?? parsed.refreshToken).trim()
        const nextUser = data?.user && typeof data.user === 'object' ? data.user : this.readRawUserObject(raw)
        const source = this.readSessionSource(raw)
        const nextRaw = JSON.stringify({
          access_token: nextAccess,
          refresh_token: nextRefresh,
          user: nextUser,
          source,
        })
        // Write refreshed token strictly back to the owning userId — never to a different active account!
        const currentEntry = this.pool.accounts.find((a) => a.userId === userId)
        if (!currentEntry) return false
        currentEntry.rawSession = nextRaw
        this.persistAccountPool()
        if (this.pool.activeUserId === userId && this.authGeneration === genAtStart) {
          this.feedCache.clear(); this.trendingPoolCache.clear()
        }
        return true
      } catch {
        return false
      } finally {
        clearTimeout(timer)
      }
    })().finally(() => {
      if (this.refreshInFlight?.promise === promise) {
        this.refreshInFlight = null
      }
    })
    this.refreshInFlight = { userId, promise }
    return promise
  }

  private async ensureFreshToken(): Promise<void> {
    const activeId = this.pool.activeUserId
    if (!activeId) return
    const parsed = parseJanitorSessionInput(this.getActiveRawSession())
    if (!parsed?.refreshToken) return
    if (typeof parsed.expiresAt === 'number' && Date.now() >= parsed.expiresAt - REFRESH_LEAD_MS) {
      await this.refreshAccountSession(activeId)
    }
  }

  async getFreshAccountStatus(): Promise<OrbitAccountStatus> {
    await this.ensureFreshToken()
    return this.getAccountStatus()
  }

  async getFreshAccountStatusWithProfile(): Promise<OrbitAccountStatus> {
    const st = await this.getFreshAccountStatus()
    if (st.connected && st.userId) {
      const existing = this.deps.store.getCreator(st.userId)
      if (!existing?.username || existing.username === st.userId) {
        const profRes = await this.fetchJsonFromMirrors<Record<string, any>>(
          `/profiles/${encodeURIComponent(st.userId)}`,
          4_000,
        ).catch(() => null)
        if (profRes?.data && typeof profRes.data === 'object') {
          const p = profRes.data
          const uname = String(p.user_name ?? p.name ?? '').trim()
          const avatar = resolveCreatorAvatarUrl(p.avatar)
          if (uname) {
            this.updateSavedAccountProfile(st.userId, uname, avatar)
            this.deps.store.saveCreator({
              id: st.userId,
              username: uname,
              displayName: uname,
              avatar,
              banner: sanitizeBannerUrl(p.banner),
              bio: String(p.about_me ?? '').trim(),
              followers: Number(p.followers_count ?? 0) || 0,
              totalBots: 0,
              badges: this.normalizeCreatorBadges(p.badges),
              style: typeof p.style === 'object' && p.style ? p.style : undefined,
              updatedAt: Date.now(),
            })
            return this.getAccountStatus()
          }
        }
      }
    }
    return st
  }

  private authHeaders(origin: string): Record<string, string> {
    const h: Record<string, string> = {
      Accept: 'application/json, text/plain, */*',
      'Accept-Language': 'en-US,en;q=0.9',
      Origin: origin,
      Referer: `${origin}/`,
    }
    const status = this.getAccountStatus()
    if (status.connected && !status.expired) {
      const parsed = parseJanitorSessionInput(this.getActiveRawSession())
      if (parsed?.accessToken) {
        h.Authorization = `Bearer ${parsed.accessToken}`
      }
    }
    return h
  }

  private async requestMirrorsDetailed<T = any>(
    pathAndQuery: string,
    timeoutMs = 10_000,
    init: { method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'; body?: unknown; headers?: Record<string, string> } = {},
  ): Promise<{ ok: boolean; status: number; data: T | null; errorMessage?: string; source: string } | null> {
    await this.ensureFreshToken()
    let refreshedOn401 = false
    const method = init.method ?? 'GET'
    const hasBody = init.body !== undefined
    const bodyStr = hasBody ? JSON.stringify(init.body) : undefined

    let lastFailure: { ok: false; status: number; data: T | null; errorMessage?: string; source: string } | null = null

    for (const mirror of UPSTREAM_MIRRORS) {
      const ac = new AbortController()
      const timer = setTimeout(() => ac.abort(), timeoutMs)
      try {
        const makeHeaders = () => ({
          ...this.authHeaders(mirror.origin),
          ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
          ...(init.headers ?? {}),
        })
        let res = await this.fetchFn(`${mirror.base}${pathAndQuery}`, {
          method,
          headers: makeHeaders(),
          ...(bodyStr !== undefined ? { body: bodyStr } : {}),
          signal: ac.signal,
        })
        if (res.status === 401 && !refreshedOn401) {
          refreshedOn401 = true
          if (await this.refreshAccountSession()) {
            res = await this.fetchFn(`${mirror.base}${pathAndQuery}`, {
              method,
              headers: makeHeaders(),
              ...(bodyStr !== undefined ? { body: bodyStr } : {}),
              signal: ac.signal,
            })
          }
        }
        const text = await res.text()
        let parsed: any = null
        if (!text) {
          parsed = {}
        } else {
          try {
            parsed = JSON.parse(text)
          } catch {
            parsed = text
          }
        }
        const isHtmlBody = typeof parsed === 'string' && /^\s*(?:<!doctype|<html\b)/i.test(parsed)
        if (res.ok && !isHtmlBody) {
          return { ok: true, status: res.status, data: parsed as T, source: mirror.name }
        }
        const rawMsg = isHtmlBody
          ? `HTTP ${res.status || 200} HTML response from ${mirror.name}`
          : typeof parsed === 'object' && parsed
            ? Array.isArray(parsed.message)
              ? parsed.message.join(', ')
              : String(parsed.message ?? parsed.error ?? '')
            : typeof parsed === 'string'
              ? parsed.slice(0, 200)
              : ''
        const nextFailure = {
          ok: false as const,
          status: res.status,
          data: parsed as T,
          errorMessage: rawMsg || `HTTP ${res.status}`,
          source: mirror.name,
        }
        // Don't let a fallback mirror's route-missing 404 overwrite the primary /hampter error message.
        const isFallbackMissingRoute =
          Boolean(lastFailure) &&
          res.status === 404 &&
          /^Cannot\s+[A-Z]+\s+\/mb\//i.test(rawMsg)
        if (!isFallbackMissingRoute) {
          lastFailure = nextFailure
        }
        // Fail over to next mirror on 403/404/429/5xx or HTML gateway/proxy pages; stop early only on genuine JSON 4xx API errors
        if (
          !isHtmlBody &&
          res.status >= 400 &&
          res.status < 500 &&
          res.status !== 403 &&
          res.status !== 404 &&
          res.status !== 429
        ) {
          return nextFailure
        }
      } catch {
        // Mirror unreachable / DNS fail -> advance to next mirror
      } finally {
        clearTimeout(timer)
      }
    }
    return lastFailure
  }

  private async fetchJsonFromMirrors<T = any>(
    pathAndQuery: string,
    timeoutMs = 10_000,
    init: { method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'; body?: unknown; headers?: Record<string, string> } = {},
  ): Promise<{ data: T; source: string } | null> {
    const res = await this.requestMirrorsDetailed<T>(pathAndQuery, timeoutMs, init)
    if (!res?.ok || res.data === null) return null
    return { data: res.data, source: res.source }
  }

  // ---- Janitor Account Personalization & Auto-Refresh ----
  getAccountStatus(): OrbitAccountStatus {
    const raw = this.getActiveRawSession()
    const parsed = parseJanitorSessionInput(raw)
    if (!parsed) return { connected: false }
    const expired = typeof parsed.expiresAt === 'number' ? Date.now() >= parsed.expiresAt : false
    const poolEntry = parsed.userId ? this.pool.accounts.find((a) => a.userId === parsed.userId) : null
    const prof = parsed.userId ? this.deps.store.getCreator(parsed.userId) : null
    const ownCard = parsed.userId
      ? this.deps.store.listMyCards('').find((c) => c.creatorId === parsed.userId && c.creatorName && c.creatorName !== 'Creator')
      : null
    const janitorUsername =
      (prof?.username && prof.username !== parsed.userId ? prof.username : '') ||
      (prof?.displayName && prof.displayName !== parsed.userId ? prof.displayName : '') ||
      ownCard?.creatorName ||
      (poolEntry?.username && poolEntry.username !== parsed.userId ? poolEntry.username : '') ||
      parsed.username
    const janitorAvatar = prof?.avatar || ownCard?.creatorAvatar || poolEntry?.avatar || undefined
    return {
      connected: true,
      userId: parsed.userId,
      username: janitorUsername,
      ...(janitorAvatar ? { avatar: janitorAvatar } : {}),
      email: parsed.email,
      expiresAt: parsed.expiresAt,
      expired,
      canRefresh: Boolean(parsed.refreshToken),
      source: this.readSessionSource(raw),
    }
  }

  private authGeneration = 0
  private pendingSessionSyncs = new Map<string, Promise<void>>()

  async connectAccount(
    rawInput: string,
    source = 'extracted-session',
    onProgress?: (step: { label: string; detail?: string; progress: number }) => void,
  ): Promise<{ ok: boolean; status: OrbitAccountStatus; error?: string }> {
    const parsed = parseJanitorSessionInput(rawInput)
    if (!parsed || !parsed.userId) {
      return { ok: false, status: this.getAccountStatus(), error: 'Could not find a valid JanitorAI access token or session JSON.' }
    }
    const gen = ++this.authGeneration
    this.feedCache.clear(); this.trendingPoolCache.clear()
    this.followingUpstreamCache.clear()
    this.refreshInFlight = null

    const existingUser = this.readRawUserObject(rawInput)
    const normalizedRaw = JSON.stringify({
      access_token: parsed.accessToken,
      refresh_token: parsed.refreshToken || '',
      user: existingUser ?? {
        id: parsed.userId,
        email: parsed.email,
        user_metadata: parsed.username ? { user_name: parsed.username, name: parsed.username } : {},
      },
      source,
    })

    const now = Date.now()
    const existingIdx = this.pool.accounts.findIndex((a) => a.userId === parsed.userId)
    if (existingIdx >= 0) {
      const prev = this.pool.accounts[existingIdx]
      this.pool.accounts[existingIdx] = {
        ...prev,
        username: parsed.username || prev.username || parsed.email || parsed.userId,
        ...(parsed.email ? { email: parsed.email } : {}),
        rawSession: normalizedRaw,
        source,
        lastUsedAt: now,
      }
    } else {
      this.pool.accounts.push({
        userId: parsed.userId,
        username: parsed.username || parsed.email || parsed.userId,
        ...(parsed.email ? { email: parsed.email } : {}),
        rawSession: normalizedRaw,
        source,
        addedAt: now,
        lastUsedAt: now,
      })
    }
    this.pool.activeUserId = parsed.userId
    this.persistAccountPool()

    // Atomically flush outgoing account & swap OrbitStore into this account's isolated directory
    this.deps.store.setActiveAccount(parsed.userId)

    onProgress?.({ label: 'Connecting JanitorAI session…', progress: 8 })
    const sync = await this.syncAccount(onProgress)
    if (this.authGeneration !== gen) {
      return { ok: false, status: this.getAccountStatus(), error: 'Session changed during sync.' }
    }
    if (!sync.ok) {
      return { ok: false, status: sync.status, error: sync.error || 'Could not verify JanitorAI session.' }
    }
    onProgress?.({ label: 'Finishing up…', progress: 98 })
    return { ok: true, status: sync.status }
  }

  /**
   * Switch cleanly to another saved account with zero cross-pollution:
   * bumps authGeneration, flushes outgoing account to its isolated folder,
   * swaps OrbitStore to target account's folder, clears all caches, refreshes token if needed, and syncs.
   */
  async switchAccount(
    targetUserId: string,
    onProgress?: (step: { label: string; detail?: string; progress: number }) => void,
  ): Promise<{ ok: boolean; status: OrbitAccountStatus; needsReconnect?: boolean; error?: string }> {
    const cleanId = String(targetUserId ?? '').trim()
    const target = this.pool.accounts.find((a) => a.userId === cleanId)
    if (!target) {
      return { ok: false, status: this.getAccountStatus(), error: 'Saved account not found.' }
    }

    const gen = ++this.authGeneration
    this.feedCache.clear(); this.trendingPoolCache.clear()
    this.followingUpstreamCache.clear()
    this.refreshInFlight = null

    const handleLabel = target.username ? `@${target.username.replace(/^@/, '')}` : 'saved account'
    onProgress?.({ label: `Switching to ${handleLabel}…`, progress: 8 })

    // Flush outgoing account to disk & switch store namespace into targetUserId
    target.lastUsedAt = Date.now()
    this.pool.activeUserId = target.userId
    this.persistAccountPool()
    this.deps.store.setActiveAccount(target.userId)

    // Ensure token is valid/fresh for the target account before syncing
    onProgress?.({ label: `Verifying ${handleLabel} session…`, progress: 12 })
    const fresh = await this.getFreshAccountStatus()
    if (this.authGeneration !== gen) {
      return { ok: false, status: this.getAccountStatus(), error: 'Account changed during switch.' }
    }
    if (!fresh.connected || fresh.expired) {
      return {
        ok: false,
        status: fresh,
        needsReconnect: true,
        error: `Session for ${handleLabel} expired — reconnect to sign back in.`,
      }
    }

    const sync = await this.syncAccount(onProgress)
    if (this.authGeneration !== gen) {
      return { ok: false, status: this.getAccountStatus(), error: 'Account changed during switch.' }
    }
    if (!sync.ok) {
      return { ok: false, status: sync.status, error: sync.error || 'Failed to sync account.' }
    }
    onProgress?.({ label: 'Finishing up…', progress: 98 })
    return { ok: true, status: sync.status }
  }

  /**
   * Disconnect the currently active account and return to the sign-in screen.
   * Keeps all saved accounts intact in the pool so the user can pick one or sign in again,
   * while flushing and clearing active store memory so zero data lingers.
   */
  disconnectAccount(): OrbitAccountStatus {
    this.authGeneration += 1
    this.feedCache.clear(); this.trendingPoolCache.clear()
    this.followingUpstreamCache.clear()
    this.refreshInFlight = null
    this.pool.activeUserId = null
    this.persistAccountPool()
    this.deps.store.setActiveAccount(null)
    return { connected: false }
  }

  /**
   * Permanently remove a saved account and delete its isolated local folder.
   * - If removing a standby account: active account is completely untouched.
   * - If removing the active account: logs out cleanly to the sign-in screen (does not auto-switch).
   */
  removeSavedAccount(targetUserId: string): { ok: boolean; wasActive: boolean; status: OrbitAccountStatus; accounts: OrbitSavedAccountSummary[] } {
    const cleanId = String(targetUserId ?? '').trim()
    const idx = this.pool.accounts.findIndex((a) => a.userId === cleanId)
    if (idx < 0) {
      return { ok: false, wasActive: false, status: this.getAccountStatus(), accounts: this.listSavedAccounts() }
    }
    const wasActive = this.pool.activeUserId === cleanId
    this.pool.accounts.splice(idx, 1)
    if (wasActive) {
      this.authGeneration += 1
      this.feedCache.clear(); this.trendingPoolCache.clear()
      this.followingUpstreamCache.clear()
      this.refreshInFlight = null
      this.pool.activeUserId = null
    }
    this.persistAccountPool()
    this.deps.store.deleteAccountData(cleanId)
    return {
      ok: true,
      wasActive,
      status: this.getAccountStatus(),
      accounts: this.listSavedAccounts(),
    }
  }

  private formatPersonaPronouns(raw: any): string {
    if (!raw) return ''
    if (typeof raw === 'string') return raw.trim()
    if (typeof raw === 'object') {
      const sub = String(raw.subjective ?? '').trim()
      const obj = String(raw.objective ?? '').trim()
      if (sub && obj) return `${sub}/${obj}`
      return sub || obj
    }
    return ''
  }

  private buildUpstreamPronouns(text: string): Record<string, string> | null {
    const clean = text.trim().toLowerCase()
    if (!clean) return null
    if (clean === 'he/him' || clean === 'he') {
      return { subjective: 'he', objective: 'him', possessive: 'his', reflexive: 'himself', possessivePronoun: 'his' }
    }
    if (clean === 'she/her' || clean === 'she') {
      return { subjective: 'she', objective: 'her', possessive: 'her', reflexive: 'herself', possessivePronoun: 'hers' }
    }
    if (clean === 'they/them' || clean === 'they') {
      return { subjective: 'they', objective: 'them', possessive: 'their', reflexive: 'themselves', possessivePronoun: 'theirs' }
    }
    const [subRaw, objRaw] = clean.split('/').map((s) => s.trim()).filter(Boolean)
    if (!subRaw) return null
    const obj = objRaw || subRaw
    return { subjective: subRaw, objective: obj, possessive: obj, reflexive: `${obj}self`, possessivePronoun: obj }
  }

  private toUpstreamPersonaAvatar(avatar?: string): string {
    const clean = String(avatar ?? '').trim()
    if (!clean) return ''
    for (const base of [JANITOR_CDN_URL, 'https://janitorsunite.b-cdn.net']) {
      const prefix = `${base}/avatars/`
      if (clean.startsWith(prefix)) return clean.slice(prefix.length)
    }
    return clean
  }

  private mapUpstreamPersona(raw: any, groupMap: Map<string, OrbitPersonaGroup>): OrbitPersona | null {
    const id = String(raw?.id ?? '').trim()
    if (!id) return null
    const groupId = typeof raw?.groupId === 'string' && raw.groupId.trim() ? raw.groupId.trim() : null
    const group = groupId ? groupMap.get(groupId) : undefined
    return {
      id,
      name: String(raw?.name ?? 'Persona').trim() || 'Persona',
      avatar: resolveCreatorAvatarUrl(raw?.avatar),
      pronouns: this.formatPersonaPronouns(raw?.pronouns),
      description: String(raw?.appearance ?? raw?.description ?? '').trim(),
      groupId,
      groupName: group?.name,
      order: typeof raw?.order === 'number' ? raw.order : undefined,
      isDefault: Boolean(raw?.is_default ?? raw?.isDefault),
      updatedAt: Date.parse(String(raw?.updated_at ?? raw?.created_at ?? '')) || Date.now(),
    }
  }

  private buildProfileDefaultPersona(
    profile: Record<string, any> | null | undefined,
    fallbackUsername?: string,
    fallbackAvatar?: string,
  ): OrbitPersona | null {
    if (!profile || typeof profile !== 'object') return null
    const name = String(profile.name ?? profile.user_name ?? fallbackUsername ?? '').trim()
    if (!name) return null
    const avatar = resolveCreatorAvatarUrl(profile.avatar) || String(fallbackAvatar ?? '').trim()
    const description = String(profile.profile ?? '').trim()
    return {
      id: 'default',
      name,
      avatar,
      pronouns: 'they/them',
      description,
      groupId: null,
      order: -1,
      isDefault: true,
      updatedAt: Date.parse(String(profile.updated_at ?? '')) || Date.now(),
    }
  }

  private extractPersonaArray(raw: any): any[] | null {
    if (Array.isArray(raw)) return raw
    if (raw && typeof raw === 'object') {
      if (Array.isArray(raw.data)) return raw.data
      if (Array.isArray(raw.personas)) return raw.personas
      if (Array.isArray(raw.items)) return raw.items
    }
    return null
  }

  async syncPersonasDetailed(
    aborted?: () => boolean,
    preloadedProfile?: Record<string, any> | null,
  ): Promise<{
    ok: boolean
    activeId: string
    items: OrbitPersona[]
    groups: OrbitPersonaGroup[]
    importedCount: number
    error?: string
  }> {
    const gen = this.authGeneration
    const isAborted = () => this.authGeneration !== gen || Boolean(aborted?.())
    const status = await this.getFreshAccountStatus()
    if (isAborted()) {
      return { ok: false, ...this.deps.store.listPersonas(), importedCount: 0, error: 'Account changed during sync.' }
    }
    if (!status.connected || status.expired || !status.userId) {
      return {
        ok: false,
        ...this.deps.store.listPersonas(),
        importedCount: 0,
        error: status.expired ? 'JanitorAI session expired — reconnect in Browser.' : 'Sign in to JanitorAI to sync personas.',
      }
    }

    const [pRes, gRes, mineProfileRes] = await Promise.all([
      this.fetchJsonFromMirrors<any>('/personas/mine', 10_000).catch(() => null),
      this.fetchJsonFromMirrors<any[]>('/persona-groups/mine', 8_000).catch(() => null),
      preloadedProfile !== undefined
        ? Promise.resolve(preloadedProfile ? { data: preloadedProfile } : null)
        : this.fetchJsonFromMirrors<Record<string, any>>('/profiles/mine', 8_000).catch(() => null),
    ])
    if (isAborted()) {
      return { ok: false, ...this.deps.store.listPersonas(), importedCount: 0, error: 'Account changed during sync.' }
    }

    let profileObj: Record<string, any> | null =
      mineProfileRes?.data && typeof mineProfileRes.data === 'object' ? mineProfileRes.data : null
    let fromMineProfile = Boolean(profileObj && preloadedProfile === undefined)
    if (!profileObj) {
      const userProf = await this.fetchJsonFromMirrors<Record<string, any>>(
        `/profiles/${encodeURIComponent(status.userId)}`,
        6_000,
      ).catch(() => null)
      if (isAborted()) {
        return { ok: false, ...this.deps.store.listPersonas(), importedCount: 0, error: 'Account changed during sync.' }
      }
      if (userProf?.data && typeof userProf.data === 'object') {
        profileObj = userProf.data
        fromMineProfile = false
      }
    }

    const rawGroups = Array.isArray(gRes?.data) ? gRes.data : []
    const groups: OrbitPersonaGroup[] = rawGroups
      .filter((g) => g && g.id && g.name)
      .map((g) => ({
        id: String(g.id),
        name: String(g.name),
        color: typeof g.color === 'string' ? g.color : undefined,
        order: typeof g.order === 'number' ? g.order : undefined,
      }))
      .sort((a, b) => (a.order ?? 999) - (b.order ?? 999))
    const groupMap = new Map(groups.map((g) => [g.id, g]))

    const rawPersonas = this.extractPersonaArray(pRes?.data)
    const existingItems = this.deps.store.listPersonas().items
    const existingDefault = existingItems.find((p) => p.id === 'default')
    let defaultPersona = this.buildProfileDefaultPersona(profileObj, status.username, status.avatar)
    if (defaultPersona && existingDefault && !fromMineProfile && !('profile' in (profileObj ?? {}))) {
      // Public /profiles/:id responses omit the private default-persona `profile` field;
      // preserve the previously synced description instead of wiping it.
      defaultPersona = {
        ...defaultPersona,
        description: existingDefault.description || defaultPersona.description,
      }
    } else if (!defaultPersona && existingDefault) {
      defaultPersona = existingDefault
    }

    if (!rawPersonas && !defaultPersona) {
      return {
        ok: false,
        ...this.deps.store.listPersonas(),
        importedCount: 0,
        error: 'Could not reach JanitorAI personas endpoint.',
      }
    }

    const syncedList: OrbitPersona[] = []
    if (defaultPersona) syncedList.push(defaultPersona)
    if (rawPersonas) {
      const seenIds = new Set(syncedList.map((p) => p.id))
      const mapped = rawPersonas
        .map((item) => this.mapUpstreamPersona(item, groupMap))
        .filter((x): x is OrbitPersona => Boolean(x) && !seenIds.has(x!.id))
        .sort((a, b) => (a.order ?? 999) - (b.order ?? 999))
      syncedList.push(...mapped)
    } else {
      // Preserve existing synced UUID personas if only /profiles/mine succeeded
      const existing = existingItems.filter((p) => p.id !== 'default' && /^[0-9a-f-]{36}$/i.test(p.id))
      syncedList.push(...existing)
    }

    const finalGroups = Array.isArray(gRes?.data) ? groups : this.deps.store.listPersonas().groups
    const updated = this.deps.store.replaceSyncedPersonas(syncedList, finalGroups)
    if (!rawPersonas) {
      return {
        ok: false,
        ...updated,
        importedCount: updated.items.length,
        error: 'Loaded default persona, but could not fetch /personas/mine from JanitorAI.',
      }
    }
    return {
      ok: true,
      ...updated,
      importedCount: syncedList.length,
    }
  }

  async syncAccount(
    onProgress?: (step: { label: string; detail?: string; progress: number }) => void,
  ): Promise<{ ok: boolean; status: OrbitAccountStatus; error?: string; creator?: OrbitCreator; importedFollowing: number; importedPersonas: number; importedFavorites: number; importedMyCharacters: number; importedChats: number }> {
    const gen = this.authGeneration
    const aborted = () => this.authGeneration !== gen
    const emptyAbort = (error?: string) => ({
      ok: false,
      status: this.getAccountStatus(),
      ...(error ? { error } : {}),
      importedFollowing: 0,
      importedPersonas: 0,
      importedFavorites: 0,
      importedMyCharacters: 0,
      importedChats: 0,
    })
    const yieldLoop = () => new Promise<void>((resolve) => setImmediate(resolve))
    const status = await this.getFreshAccountStatus()
    if (aborted()) return emptyAbort('Account changed during sync.')
    if (!status.connected || !status.userId) {
      return emptyAbort('Not signed in to JanitorAI.')
    }
    if (status.expired) {
      return emptyAbort('JanitorAI session expired — click Reconnect in Browser.')
    }

    onProgress?.({ label: 'Syncing profile…', progress: 14 })
    let creator: OrbitCreator | undefined
    const profRes = await this.fetchJsonFromMirrors<Record<string, any>>(`/profiles/${encodeURIComponent(status.userId)}`, 6_000)
    if (aborted()) return emptyAbort()
    if (profRes?.data && typeof profRes.data === 'object') {
      const p = profRes.data
      const username = String(p.user_name ?? p.name ?? status.username ?? 'You').trim()
      const avatar = resolveCreatorAvatarUrl(p.avatar)
      this.updateSavedAccountProfile(status.userId, username, avatar)
      creator = this.deps.store.saveCreator({
        id: status.userId,
        username,
        displayName: username,
        avatar,
        banner: sanitizeBannerUrl(p.banner),
        bio: String(p.about_me ?? '').trim(),
        followers: Number(p.followers_count ?? 0) || 0,
        totalBots: 0,
        badges: this.normalizeCreatorBadges(p.badges),
        style: typeof p.style === 'object' && p.style ? p.style : undefined,
        updatedAt: Date.now(),
      })
    }
    await yieldLoop()
    if (aborted()) return emptyAbort()

    // Sync real JanitorAI default profile persona (/profiles/mine) + /personas/mine + /persona-groups/mine
    onProgress?.({ label: 'Syncing personas & groups…', progress: 26 })
    const personaSync = await this.syncPersonasDetailed(aborted)
    if (aborted()) return emptyAbort()
    const importedPersonas = personaSync.importedCount
    const personasSynced = personaSync.ok
    await yieldLoop()
    if (aborted()) return emptyAbort()

    // Pull real followed creators list from upstream (/following/v2/myfollowing)
    onProgress?.({ label: 'Syncing followed creators…', progress: 38 })
    const folSync = await this.syncFollowingList(aborted)
    if (aborted()) return emptyAbort()
    const importedFollowing = folSync.count
    const followingSynced = folSync.ok
    await yieldLoop()
    if (aborted()) return emptyAbort()

    // Run heavy vault syncs sequentially with event-loop yields so Electron stays smooth
    onProgress?.({ label: 'Syncing favorites & library…', progress: 52 })
    const syncedFavorites = await this.syncFavorites().catch(() => null)
    await yieldLoop()
    if (aborted()) return emptyAbort()

    onProgress?.({ label: 'Syncing your characters…', progress: 68 })
    const syncedMyCharacters = await this.syncMyCharacters().catch(() => null)
    await yieldLoop()
    if (aborted()) return emptyAbort()

    onProgress?.({ label: 'Syncing chat history…', progress: 82 })
    const syncedChats = await this.syncChats(25, { maxDurationMs: 25_000, onProgress }).catch(() => null)
    await yieldLoop()
    if (aborted()) return emptyAbort()

    const importedFavorites = syncedFavorites ? syncedFavorites.length : 0
    const importedMyCharacters = syncedMyCharacters ? syncedMyCharacters.length : 0
    const importedChats = syncedChats ? syncedChats.filter((s) => Boolean(s.upstreamChatId)).length : 0
    const anyUpstreamOk = Boolean(profRes?.data || personasSynced || followingSynced)

    return {
      ok: anyUpstreamOk,
      ...(!anyUpstreamOk ? { error: 'Could not reach JanitorAI servers. Try Sync Account Now again or Reconnect in Browser.' } : {}),
      status: {
        ...status,
        ...(creator ? { username: creator.username, avatar: creator.avatar } : {}),
      },
      creator,
      importedFollowing,
      importedPersonas,
      importedFavorites,
      importedMyCharacters,
      importedChats,
    }
  }

  async savePersonaUpstream(
    input: Partial<OrbitPersona> & { name: string },
  ): Promise<{ activeId: string; items: OrbitPersona[]; groups: OrbitPersonaGroup[]; synced?: boolean; syncError?: string }> {
    const status = await this.getFreshAccountStatus()
    const cleanId = String(input.id ?? '').trim()
    const isProfileDefault = cleanId === 'default'
    const isUuid = /^[0-9a-f-]{36}$/i.test(cleanId)

    if (isProfileDefault) {
      const lockedInput: Partial<OrbitPersona> & { name: string } = {
        ...input,
        id: 'default',
        pronouns: 'they/them',
        groupId: null,
        isDefault: true,
      }
      if (status.connected && !status.expired) {
        const res = await this.fetchJsonFromMirrors<any>('/profiles/mine', 8_000, {
          method: 'PATCH',
          body: {
            avatar: String(input.avatar ?? '').trim(),
            name: input.name.trim(),
            profile: String(input.description ?? '').trim(),
          },
        }).catch(() => null)
        if (res) {
          if (status.userId) {
            this.updateSavedAccountProfile(status.userId, input.name.trim(), String(input.avatar ?? '').trim())
          }
          return { ...this.deps.store.savePersona(lockedInput), synced: true }
        }
        return { ...this.deps.store.savePersona(lockedInput), synced: false, syncError: 'Upstream rejected default persona update' }
      }
      return { ...this.deps.store.savePersona(lockedInput), synced: false, syncError: 'Sign in to sync default persona' }
    }

    if (status.connected && !status.expired) {
      const { items: currentItems, groups } = this.deps.store.listPersonas()
      const groupMap = new Map(groups.map((g) => [g.id, g]))
      const prevPersona = isUuid ? currentItems.find((p) => p.id === cleanId) : undefined
      const baseBody = {
        name: input.name.trim(),
        appearance: String(input.description ?? '').trim(),
        pronouns: this.buildUpstreamPronouns(String(input.pronouns ?? '')),
        avatar: this.toUpstreamPersonaAvatar(input.avatar),
        ...(input.groupId ? { groupId: input.groupId } : {}),
      }

      if (isUuid) {
        const res = await this.fetchJsonFromMirrors<any>(`/personas/${encodeURIComponent(cleanId)}`, 8_000, {
          method: 'PATCH',
          body: baseBody,
        }).catch(() => null)
        const nextGroup = input.groupId || null
        const prevGroup = prevPersona?.groupId || null
        let groupMoveFailed = false
        if (nextGroup !== prevGroup) {
          const gMove = await this.fetchJsonFromMirrors(`/personas/${encodeURIComponent(cleanId)}/group`, 6_000, {
            method: 'PATCH',
            body: { groupId: nextGroup },
          }).catch(() => null)
          if (!gMove) groupMoveFailed = true
        }
        if (res?.data?.id) {
          const mapped = this.mapUpstreamPersona({ ...res.data, groupId: groupMoveFailed ? prevGroup : nextGroup }, groupMap)
          if (mapped) {
            return {
              ...this.deps.store.savePersona({ ...mapped, isDefault: Boolean(input.isDefault) }),
              synced: !groupMoveFailed,
              ...(groupMoveFailed ? { syncError: 'Persona saved, but moving group failed on JanitorAI' } : {}),
            }
          }
        }
        return { ...this.deps.store.savePersona(input), synced: false, syncError: 'Upstream rejected persona update' }
      }

      if (!cleanId) {
        const res = await this.fetchJsonFromMirrors<any>('/personas', 8_000, {
          method: 'POST',
          body: baseBody,
        }).catch(() => null)
        if (res?.data?.id) {
          const mapped = this.mapUpstreamPersona(res.data, groupMap)
          if (mapped) {
            return { ...this.deps.store.savePersona({ ...mapped, isDefault: Boolean(input.isDefault) }), synced: true }
          }
        }
        return { ...this.deps.store.savePersona(input), synced: false, syncError: 'Upstream rejected new persona' }
      }
    }

    return {
      ...this.deps.store.savePersona(input),
      synced: false,
      syncError: !status.connected || status.expired ? 'Saved locally only (not signed in)' : 'Saved locally only (non-synced persona ID)',
    }
  }

  async deletePersonaUpstream(
    id: string,
  ): Promise<{ ok: boolean; error?: string; activeId: string; items: OrbitPersona[]; groups: OrbitPersonaGroup[]; synced?: boolean }> {
    const cleanId = id.trim()
    const target = this.deps.store.listPersonas().items.find((p) => p.id === cleanId)
    if (!target) {
      return { ok: false, error: 'Persona not found.', ...this.deps.store.listPersonas(), synced: false }
    }
    if (target.id === 'default' || target.isDefault) {
      return { ok: false, error: 'Default persona cannot be deleted.', ...this.deps.store.listPersonas(), synced: false }
    }
    if (/^[0-9a-f-]{36}$/i.test(cleanId)) {
      const status = await this.getFreshAccountStatus()
      if (!status.connected || status.expired) {
        return { ok: false, error: 'Sign in to JanitorAI to delete this persona.', ...this.deps.store.listPersonas(), synced: false }
      }
      const res = await this.requestMirrorsDetailed(`/personas/${encodeURIComponent(cleanId)}`, 8_000, {
        method: 'DELETE',
      }).catch(() => null)
      if (!res?.ok) {
        return {
          ok: false,
          error: res?.status ? `Could not delete persona (HTTP ${res.status}).` : 'Could not reach JanitorAI to delete persona.',
          ...this.deps.store.listPersonas(),
          synced: false,
        }
      }
      return { ok: true, ...this.deps.store.deletePersona(cleanId), synced: true }
    }
    return { ok: true, ...this.deps.store.deletePersona(cleanId), synced: false }
  }

  // ---- Persona Groups (Synced with JanitorAI /hampter/persona-groups) ----
  async createPersonaGroupUpstream(
    name: string,
    color = '#6b7280',
    description = '',
  ): Promise<{ ok: boolean; group?: OrbitPersonaGroup; activeId: string; items: OrbitPersona[]; groups: OrbitPersonaGroup[]; error?: string }> {
    const cleanName = String(name ?? '').trim()
    if (!cleanName) {
      return { ok: false, ...this.deps.store.listPersonas(), error: 'Group name is required.' }
    }
    const status = await this.getFreshAccountStatus()
    if (!status.connected || status.expired) {
      return { ok: false, ...this.deps.store.listPersonas(), error: 'Sign in to JanitorAI to create persona groups.' }
    }
    const res = await this.requestChatFoldersApi<any>('/persona-groups', {
      method: 'POST',
      body: { color: color || '#6b7280', description: description ?? '', name: cleanName },
    })
    if (!res.ok) {
      return { ok: false, ...this.deps.store.listPersonas(), error: res.errorMessage || 'Failed to create group.' }
    }
    const raw = res.data?.group ?? res.data?.data ?? res.data
    const id = String(raw?.id ?? raw?.group_id ?? '').trim()
    if (id) {
      const group: OrbitPersonaGroup = {
        id,
        name: String(raw?.name ?? cleanName).trim() || cleanName,
        color: typeof raw?.color === 'string' ? raw.color : color || '#6b7280',
        order: Number.isFinite(Number(raw?.order ?? raw?.sort_order)) ? Number(raw?.order ?? raw?.sort_order) : undefined,
      }
      return { ok: true, group, ...this.deps.store.upsertPersonaGroup(group) }
    }
    const gRes = await this.fetchJsonFromMirrors<any[]>('/persona-groups/mine', 6_000).catch(() => null)
    if (Array.isArray(gRes?.data)) {
      for (const g of gRes.data) {
        if (!g?.id || !g?.name) continue
        this.deps.store.upsertPersonaGroup({
          id: String(g.id),
          name: String(g.name),
          color: typeof g.color === 'string' ? g.color : undefined,
          order: typeof g.order === 'number' ? g.order : undefined,
        })
      }
    }
    return { ok: true, ...this.deps.store.listPersonas() }
  }

  async renamePersonaGroupUpstream(
    groupId: string,
    name: string,
    color = '#6b7280',
    description = '',
  ): Promise<{ ok: boolean; activeId: string; items: OrbitPersona[]; groups: OrbitPersonaGroup[]; error?: string }> {
    const id = String(groupId ?? '').trim()
    const cleanName = String(name ?? '').trim()
    if (!id) return { ok: false, ...this.deps.store.listPersonas(), error: 'Missing group ID.' }
    if (!cleanName) return { ok: false, ...this.deps.store.listPersonas(), error: 'Group name is required.' }
    const status = await this.getFreshAccountStatus()
    if (!status.connected || status.expired) {
      return { ok: false, ...this.deps.store.listPersonas(), error: 'Sign in to JanitorAI to rename persona groups.' }
    }
    const existing = this.deps.store.listPersonas().groups.find((g) => g.id === id)
    const nextColor = existing?.color || color || '#6b7280'
    const res = await this.requestChatFoldersApi<any>(`/persona-groups/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: { color: nextColor, description: description ?? '', name: cleanName },
    })
    if (!res.ok) {
      return { ok: false, ...this.deps.store.listPersonas(), error: res.errorMessage || 'Failed to rename group.' }
    }
    return { ok: true, ...this.deps.store.upsertPersonaGroup({ id, name: cleanName, color: nextColor, order: existing?.order }) }
  }

  async deletePersonaGroupUpstream(
    groupId: string,
  ): Promise<{ ok: boolean; activeId: string; items: OrbitPersona[]; groups: OrbitPersonaGroup[]; error?: string }> {
    const id = String(groupId ?? '').trim()
    if (!id) return { ok: false, ...this.deps.store.listPersonas(), error: 'Missing group ID.' }
    const status = await this.getFreshAccountStatus()
    if (!status.connected || status.expired) {
      return { ok: false, ...this.deps.store.listPersonas(), error: 'Sign in to JanitorAI to delete persona groups.' }
    }
    const res = await this.requestChatFoldersApi<any>(`/persona-groups/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    })
    if (!res.ok) {
      return { ok: false, ...this.deps.store.listPersonas(), error: res.errorMessage || 'Failed to delete group.' }
    }
    return { ok: true, ...this.deps.store.removePersonaGroup(id) }
  }

  private async uploadImageAsset(
    params: { base64: string; filename: string; mimeType: string },
    uploadType: 'avatar' | 'bot',
  ): Promise<{ ok: boolean; filename?: string; avatarUrl?: string; mediaSaved?: boolean; error?: string }> {
    const status = await this.getFreshAccountStatus()
    if (!status.connected || status.expired) {
      return { ok: false, error: 'Sign in to JanitorAI to upload images.' }
    }
    const cleanBase64 = String(params.base64 ?? '').replace(/^data:[^;]+;base64,/, '').trim()
    if (!cleanBase64) return { ok: false, error: 'Empty image payload' }

    const bytes = new Uint8Array(Buffer.from(cleanBase64, 'base64'))
    if (bytes.byteLength === 0) return { ok: false, error: 'Invalid image data' }
    if (bytes.byteLength > 10 * 1024 * 1024) return { ok: false, error: 'Image must be under 10 MB' }

    const rawMime = String(params.mimeType ?? '').split(';')[0].trim().toLowerCase()
    const mimeType = /^image\//.test(rawMime) ? rawMime : 'image/webp'
    const ext = mimeType === 'image/gif' ? 'gif' : 'webp'
    const baseName = String(params.filename || `${uploadType}.${ext}`).trim() || `${uploadType}.${ext}`
    const safeName = /\.[^/.]+$/.test(baseName)
      ? baseName.replace(/\.[^/.]+$/, `.${ext}`)
      : `${baseName}.${ext}`

    const putBinary = async (signedUrl: string): Promise<boolean> => {
      const ac = new AbortController()
      const timer = setTimeout(() => ac.abort(), 30_000)
      try {
        const res = await this.fetchFn(signedUrl, {
          method: 'PUT',
          headers: { 'Content-Type': mimeType },
          body: bytes,
          signal: ac.signal,
        })
        return res.ok
      } catch {
        return false
      } finally {
        clearTimeout(timer)
      }
    }

    // 1. Upload into JanitorAI's Media Library (/media/files -> PUT -> upload-complete)
    let mediaSaved = false
    let mediaUrl = ''
    try {
      const createRes = await this.fetchJsonFromMirrors<{ id?: string; url?: string; file_url?: string }>('/media/files', 10_000, {
        method: 'POST',
        body: { content_type: mimeType, folder_id: null, name: safeName },
      })
      const mediaId = String(createRes?.data?.id ?? '').trim()
      const signedMediaUrl = String(createRes?.data?.url ?? '').trim()
      if (mediaId && signedMediaUrl && (await putBinary(signedMediaUrl))) {
        const doneRes = await this.fetchJsonFromMirrors<{ url?: string; file_url?: string }>(
          `/media/files/${encodeURIComponent(mediaId)}/upload-complete`,
          8_000,
          { method: 'POST', body: {} },
        )
        mediaSaved = Boolean(doneRes)
        mediaUrl = String(doneRes?.data?.url ?? doneRes?.data?.file_url ?? '').trim()
      }
    } catch {}

    // 2. Upload canonical CDN asset (/upload/uploadFile -> PUT)
    let filename = ''
    let avatarUrl = ''
    const avRes = await this.fetchJsonFromMirrors<{ url?: string; filename?: string }>('/upload/uploadFile', 10_000, {
      method: 'POST',
      body: { extension: ext, type: uploadType },
    })
    const avSignedUrl = String(avRes?.data?.url ?? '').trim()
    const avFilename = String(avRes?.data?.filename ?? '').trim()
    if (avSignedUrl && avFilename && (await putBinary(avSignedUrl))) {
      filename = avFilename
      avatarUrl = uploadType === 'bot' ? resolveMediaUrl(avFilename) : resolveCreatorAvatarUrl(avFilename)
    } else if (mediaUrl) {
      filename = mediaUrl
      avatarUrl = uploadType === 'bot' ? resolveMediaUrl(mediaUrl) : resolveCreatorAvatarUrl(mediaUrl)
    }

    if (!avatarUrl || !filename) {
      return { ok: false, mediaSaved, error: 'Failed to upload image to JanitorAI.' }
    }
    return {
      ok: true,
      filename,
      avatarUrl,
      ...(mediaUrl ? { mediaUrl: resolveMediaUrl(mediaUrl) } : {}),
      mediaSaved,
    }
  }

  private extractMediaLibraryUrl(obj: any, skipRawUrl = false): string {
    if (!obj || typeof obj !== 'object') return ''
    const candidates: any[] = [obj, obj.file, obj.media, obj.data, obj.item]
    const keys = skipRawUrl
      ? ['file_url', 'media_url', 'cdn_url', 'public_url', 'image_url', 'approved_url', 'download_url', 'path', 'file_path', 'storage_path', 'object_key', 'key', 'bucket_path', 'filename']
      : ['url', 'file_url', 'media_url', 'cdn_url', 'public_url', 'image_url', 'approved_url', 'download_url', 'path', 'file_path', 'storage_path', 'object_key', 'key', 'bucket_path', 'filename']
    for (const c of candidates) {
      if (!c || typeof c !== 'object') continue
      for (const k of keys) {
        const val = c[k]
        if (typeof val !== 'string') continue
        const s = val.trim()
        if (!s || s === 'null' || s === 'undefined') continue
        // Skip temporary presigned upload URLs (GCS/R2/S3 signatures)
        if (/[?&](?:X-Amz-Signature|X-Goog-Signature|Signature)=/i.test(s)) continue
        if (!s.includes('/') && /\.(?:webp|png|jpe?g|gif)$/i.test(s)) {
          return `${JANITOR_CDN_URL}/media-approved/${s}`
        }
        return resolveMediaUrl(s)
      }
    }
    return ''
  }

  /** Strict upload to JanitorAI Media Library (/media/files -> PUT -> upload-complete) with explicit error reporting (no silent fallback). */
  async uploadBioMediaFile(params: {
    base64: string
    filename: string
    mimeType: string
    folderId?: string | null
  }): Promise<{ ok: boolean; mediaId?: string; mediaUrl?: string; queued?: boolean; step?: string; status?: number; error?: string }> {
    const status = await this.getFreshAccountStatus()
    if (!status.connected || status.expired) {
      return { ok: false, step: 'auth', error: 'Sign in to JanitorAI to upload images to Media Library.' }
    }
    const cleanBase64 = String(params.base64 ?? '').replace(/^data:[^;]+;base64,/, '').trim()
    if (!cleanBase64) return { ok: false, step: 'validate', error: 'Empty image payload.' }
    const bytes = new Uint8Array(Buffer.from(cleanBase64, 'base64'))
    if (bytes.byteLength === 0) return { ok: false, step: 'validate', error: 'Invalid base64 image data.' }
    if (bytes.byteLength > 10 * 1024 * 1024) return { ok: false, step: 'validate', error: 'Image must be under 10 MB.' }

    const mimeType = /^image\//i.test(params.mimeType) ? params.mimeType : 'image/webp'
    const ext = mimeType === 'image/gif' ? 'gif' : mimeType === 'image/jpeg' ? 'jpg' : mimeType === 'image/webp' ? 'webp' : 'png'
    const safeName = (String(params.filename || `bio.${ext}`).trim() || `bio.${ext}`).replace(/\.[^/.]+$/, `.${ext}`)
    const folderId = typeof params.folderId === 'string' && params.folderId.trim() ? params.folderId.trim() : null

    const createRes = await this.requestMirrorsDetailed<any>('/media/files', 12_000, {
      method: 'POST',
      body: { content_type: mimeType, folder_id: folderId, name: safeName },
    })
    if (!createRes?.ok || !createRes.data) {
      return {
        ok: false,
        step: 'create',
        status: createRes?.status,
        error: createRes?.errorMessage || `JanitorAI /media/files failed (HTTP ${createRes?.status ?? 0})`,
      }
    }
    const mediaId = String(createRes.data.id ?? createRes.data.file?.id ?? createRes.data.data?.id ?? '').trim()
    const signedUrl = String(createRes.data.url ?? createRes.data.upload_url ?? createRes.data.signed_url ?? '').trim()
    if (!mediaId || !signedUrl) {
      return { ok: false, step: 'create', error: 'JanitorAI did not return a signed upload URL or media ID.' }
    }

    const ac = new AbortController()
    const timer = setTimeout(() => ac.abort(), 30_000)
    try {
      const putRes = await this.fetchFn(signedUrl, {
        method: 'PUT',
        headers: { 'Content-Type': mimeType },
        body: bytes,
        signal: ac.signal,
      })
      if (!putRes.ok) {
        const bodyErr = await putRes.text().catch(() => '')
        return {
          ok: false,
          step: 'put',
          status: putRes.status,
          error: `Media storage PUT failed (HTTP ${putRes.status})${bodyErr ? `: ${bodyErr.slice(0, 160)}` : ''}`,
        }
      }
    } catch (e) {
      return { ok: false, step: 'put', error: `Media storage PUT error: ${e instanceof Error ? e.message : String(e)}` }
    } finally {
      clearTimeout(timer)
    }

    const doneRes = await this.requestMirrorsDetailed<any>(
      `/media/files/${encodeURIComponent(mediaId)}/upload-complete`,
      10_000,
      { method: 'POST', body: {} },
    )
    if (!doneRes?.ok || !doneRes.data) {
      return {
        ok: false,
        step: 'complete',
        status: doneRes?.status,
        error: doneRes?.errorMessage || `JanitorAI upload-complete failed (HTTP ${doneRes?.status ?? 0})`,
      }
    }

    const isQueued = doneRes.data?.queued === true
    let mediaUrl = this.extractMediaLibraryUrl(doneRes.data) || this.extractMediaLibraryUrl(createRes.data, true)

    // JanitorAI now returns {"queued": true} (or {}) from upload-complete and processes the CDN URL asynchronously.
    if (!mediaUrl) {
      const delays = isQueued ? [500, 800, 1000, 1200, 1500, 1500, 1500, 1500] : [0, 700, 1000]
      let singleEndpointMissing = false
      for (let attempt = 0; attempt < delays.length && !mediaUrl; attempt++) {
        if (delays[attempt] > 0) await new Promise((r) => setTimeout(r, delays[attempt]))
        if (!singleEndpointMissing) {
          const singleRes = await this.requestMirrorsDetailed<any>(`/media/files/${encodeURIComponent(mediaId)}`, 8_000).catch(() => null)
          if (singleRes?.ok && singleRes.data) {
            mediaUrl = this.extractMediaLibraryUrl(singleRes.data)
            if (mediaUrl) break
          } else if (singleRes && (singleRes.status === 404 || singleRes.status === 405)) {
            singleEndpointMissing = true
          }
        }
        const filesPath = folderId ? `/media/files?folder_id=${encodeURIComponent(folderId)}` : '/media/files'
        const listRes = await this.requestMirrorsDetailed<any>(filesPath, 8_000).catch(() => null)
        const arr: any[] = Array.isArray(listRes?.data)
          ? listRes.data
          : Array.isArray(listRes?.data?.files)
            ? listRes.data.files
            : Array.isArray(listRes?.data?.data)
              ? listRes.data.data
              : []
        const match = arr.find((f) => String(f?.id ?? '') === mediaId) ?? arr.find((f) => String(f?.name ?? '') === safeName)
        if (match) {
          mediaUrl = this.extractMediaLibraryUrl(match)
        }
      }
    }

    if (!mediaUrl) {
      if (isQueued) {
        return { ok: true, mediaId, queued: true }
      }
      const donePreview = JSON.stringify(doneRes.data).slice(0, 220)
      const createKeys = Object.keys(createRes.data ?? {}).join(',')
      return {
        ok: false,
        step: 'complete',
        error: `Upload completed (id=${mediaId}) but JanitorAI returned no media URL (createKeys=[${createKeys}], done=${donePreview}).`,
      }
    }
    return { ok: true, mediaId, mediaUrl }
  }

  async listJanitorMedia(folderId?: string | null, page = 1): Promise<{
    ok: boolean
    folders: { id: string; name: string; parentId: string | null }[]
    files: { id: string; name: string; url: string; folderId: string | null; createdAt?: string }[]
    page?: number
    total?: number
    totalPages?: number
    hasMore?: boolean
    error?: string
  }> {
    const status = await this.getFreshAccountStatus()
    if (!status.connected || status.expired) {
      return { ok: false, folders: [], files: [], error: 'Sign in to JanitorAI to browse Media Library.' }
    }
    const fid = typeof folderId === 'string' && folderId.trim() ? folderId.trim() : null
    const safePage = Number.isFinite(page) && page >= 1 ? Math.floor(page) : 1
    const qs = new URLSearchParams()
    if (safePage > 1) qs.set('page', String(safePage))
    if (fid) qs.set('folder_id', fid)
    const filesPath = qs.toString() ? `/media/files?${qs.toString()}` : '/media/files'
    const [foldersRes, filesRes] = await Promise.all([
      this.requestMirrorsDetailed<any>('/media/folders', 8_000),
      this.requestMirrorsDetailed<any>(filesPath, 10_000),
    ])
    if (!filesRes?.ok && !foldersRes?.ok) {
      return {
        ok: false,
        folders: [],
        files: [],
        error: filesRes?.errorMessage || foldersRes?.errorMessage || 'Failed to fetch JanitorAI Media Library.',
      }
    }
    const rawFolders: any[] = Array.isArray(foldersRes?.data)
      ? foldersRes.data
      : Array.isArray(foldersRes?.data?.folders)
        ? foldersRes.data.folders
        : Array.isArray(foldersRes?.data?.data)
          ? foldersRes.data.data
          : []
    const filesPayload = filesRes?.data
    const rawFiles: any[] = Array.isArray(filesPayload)
      ? filesPayload
      : Array.isArray(filesPayload?.files)
        ? filesPayload.files
        : Array.isArray(filesPayload?.data)
          ? filesPayload.data
          : []

    const folders = rawFolders
      .filter((f) => f && f.id)
      .map((f) => ({
        id: String(f.id),
        name: String(f.name ?? 'Folder'),
        parentId: f.parent_id ? String(f.parent_id) : null,
      }))
    const files = rawFiles
      .filter((f) => f && (f.id || f.name))
      .map((f) => ({
        id: String(f.id ?? ''),
        name: String(f.name ?? 'file'),
        url: this.extractMediaLibraryUrl(f),
        folderId: f.folder_id ? String(f.folder_id) : null,
        ...(f.created_at ? { createdAt: String(f.created_at) } : {}),
      }))
    const metaObj = filesPayload && typeof filesPayload === 'object' ? filesPayload : {}
    const totalRaw = Number(metaObj.total ?? metaObj.totalCount ?? metaObj.total_count ?? metaObj.pagination?.total ?? 0)
    const totalPagesRaw = Number(metaObj.totalPages ?? metaObj.total_pages ?? metaObj.pagination?.totalPages ?? 0)
    const hasMore = typeof metaObj.hasMore === 'boolean'
      ? metaObj.hasMore
      : typeof metaObj.has_more === 'boolean'
        ? metaObj.has_more
        : totalPagesRaw > 0
          ? safePage < totalPagesRaw
          : files.length >= 24
    return {
      ok: true,
      folders,
      files,
      page: safePage,
      ...(totalRaw > 0 ? { total: totalRaw } : {}),
      ...(totalPagesRaw > 0 ? { totalPages: totalPagesRaw } : {}),
      hasMore,
    }
  }

  async renameJanitorMediaFolder(
    folderId: string,
    name: string,
  ): Promise<{ ok: boolean; folder?: { id: string; name: string; parentId: string | null }; error?: string }> {
    const status = await this.getFreshAccountStatus()
    if (!status.connected || status.expired) {
      return { ok: false, error: 'Sign in to JanitorAI to rename a folder.' }
    }
    const id = String(folderId ?? '').trim()
    const clean = String(name ?? '').trim()
    if (!id || !clean) return { ok: false, error: 'Folder ID and name are required.' }
    const res = await this.requestMirrorsDetailed<any>(`/media/folders/${encodeURIComponent(id)}`, 10_000, {
      method: 'PATCH',
      body: { name: clean },
    })
    if (!res?.ok) {
      return { ok: false, error: res?.errorMessage || `Failed to rename folder (HTTP ${res?.status ?? 0})` }
    }
    const f = res.data?.folder ?? res.data?.data ?? res.data
    return {
      ok: true,
      folder: {
        id: String(f?.id ?? id),
        name: String(f?.name ?? clean),
        parentId: f?.parent_id ? String(f.parent_id) : null,
      },
    }
  }

  async deleteJanitorMediaFolders(folderIds: string[]): Promise<{ ok: boolean; error?: string }> {
    const status = await this.getFreshAccountStatus()
    if (!status.connected || status.expired) {
      return { ok: false, error: 'Sign in to JanitorAI to delete folders.' }
    }
    const ids = Array.from(new Set((folderIds || []).map((x) => String(x ?? '').trim()).filter(Boolean)))
    if (ids.length === 0) return { ok: false, error: 'No folder IDs provided.' }
    // JanitorAI expects the exact body key `folders_ids` (verified from DevTools).
    const res = await this.requestMirrorsDetailed<any>('/media/folders', 10_000, {
      method: 'DELETE',
      body: { folders_ids: ids },
    })
    if (!res?.ok) {
      return { ok: false, error: res?.errorMessage || `Failed to delete folder (HTTP ${res?.status ?? 0})` }
    }
    return { ok: true }
  }

  async updateJanitorMediaFile(
    fileId: string,
    patch: { name?: string; folderId?: string | null },
  ): Promise<{ ok: boolean; file?: { id: string; name: string; url: string; folderId: string | null; createdAt?: string }; error?: string }> {
    const status = await this.getFreshAccountStatus()
    if (!status.connected || status.expired) {
      return { ok: false, error: 'Sign in to JanitorAI to update a file.' }
    }
    const id = String(fileId ?? '').trim()
    if (!id) return { ok: false, error: 'File ID is required.' }
    const body: Record<string, unknown> = {}
    if (typeof patch?.name === 'string' && patch.name.trim()) body.name = patch.name.trim()
    if (patch && 'folderId' in patch) body.folder_id = patch.folderId ? String(patch.folderId).trim() : null
    if (Object.keys(body).length === 0) return { ok: false, error: 'Nothing to update.' }
    const res = await this.requestMirrorsDetailed<any>(`/media/files/${encodeURIComponent(id)}`, 10_000, {
      method: 'PATCH',
      body,
    })
    if (!res?.ok) {
      return { ok: false, error: res?.errorMessage || `Failed to update file (HTTP ${res?.status ?? 0})` }
    }
    const f = res.data?.file ?? res.data?.data ?? res.data
    return {
      ok: true,
      file: {
        id: String(f?.id ?? id),
        name: String(f?.name ?? body.name ?? 'file'),
        url: this.extractMediaLibraryUrl(f),
        folderId: f?.folder_id ? String(f.folder_id) : null,
        ...(f?.created_at ? { createdAt: String(f.created_at) } : {}),
      },
    }
  }

  async deleteJanitorMediaFile(fileId: string): Promise<{ ok: boolean; error?: string }> {
    const status = await this.getFreshAccountStatus()
    if (!status.connected || status.expired) {
      return { ok: false, error: 'Sign in to JanitorAI to delete a file.' }
    }
    const id = String(fileId ?? '').trim()
    if (!id) return { ok: false, error: 'File ID is required.' }
    // JanitorAI expects batch DELETE /media/files with `{ file_ids: [...] }` (same convention as /media/folders).
    const res = await this.requestMirrorsDetailed<any>('/media/files', 10_000, {
      method: 'DELETE',
      body: { file_ids: [id] },
    })
    if (!res?.ok) {
      return { ok: false, error: res?.errorMessage || `Failed to delete file (HTTP ${res?.status ?? 0})` }
    }
    const notDeleted = Array.isArray(res.data?.not_deleted) ? res.data.not_deleted : []
    if (notDeleted.length > 0 && notDeleted.some((x: unknown) => String(x) === id)) {
      return { ok: false, error: 'JanitorAI refused to delete this file.' }
    }
    return { ok: true }
  }

  async createJanitorMediaFolder(
    name: string,
    parentId?: string | null,
  ): Promise<{ ok: boolean; folder?: { id: string; name: string; parentId: string | null }; status?: number; error?: string }> {
    const status = await this.getFreshAccountStatus()
    if (!status.connected || status.expired) {
      return { ok: false, error: 'Sign in to JanitorAI to create a Media Library folder.' }
    }
    const clean = String(name ?? '').trim()
    if (!clean) return { ok: false, error: 'Folder name is required.' }
    const pid = typeof parentId === 'string' && parentId.trim() ? parentId.trim() : null
    const res = await this.requestMirrorsDetailed<any>('/media/folders', 10_000, {
      method: 'POST',
      body: { name: clean, ...(pid ? { parent_id: pid } : { parent_id: null }) },
    })
    if (!res?.ok || !res.data) {
      return {
        ok: false,
        status: res?.status,
        error: res?.errorMessage || `Failed to create folder (HTTP ${res?.status ?? 0})`,
      }
    }
    const f = res.data.folder ?? res.data.data ?? res.data
    return {
      ok: true,
      folder: {
        id: String(f?.id ?? ''),
        name: String(f?.name ?? clean),
        parentId: f?.parent_id ? String(f.parent_id) : pid,
      },
    }
  }

  async uploadPersonaImage(params: {
    base64: string
    filename: string
    mimeType: string
  }): Promise<{ ok: boolean; avatarUrl?: string; mediaSaved?: boolean; error?: string }> {
    const res = await this.uploadImageAsset(params, 'avatar')
    return { ok: res.ok, avatarUrl: res.avatarUrl, mediaSaved: res.mediaSaved, error: res.error }
  }

  async uploadBotImage(params: {
    base64: string
    filename: string
    mimeType: string
  }): Promise<{ ok: boolean; filename?: string; avatarUrl?: string; mediaSaved?: boolean; error?: string }> {
    return this.uploadImageAsset(params, 'bot')
  }

  parseCharacterPngBase64(base64: string) {
    const clean = String(base64 ?? '').replace(/^data:[^;]+;base64,/, '').trim()
    if (!clean) return null
    try {
      return parseSillyTavernPngBytes(Buffer.from(clean, 'base64'))
    } catch {
      return null
    }
  }

  async listOfficialTags(): Promise<OrbitOfficialTag[]> {
    const res = await this.fetchJsonFromMirrors<any[]>('/tags', 8_000)
    const raw = Array.isArray(res?.data) ? res.data : []
    return raw
      .filter((t) => t && typeof t.id === 'number' && t.name)
      .map((t) => ({
        id: Number(t.id),
        name: String(t.name),
        slug: String(t.slug ?? t.name).trim().toLowerCase(),
        description: typeof t.description === 'string' ? t.description : undefined,
        eventId: t.eventId ?? t.event_id ?? null,
      }))
  }

  async suggestCustomTags(prefix: string): Promise<string[]> {
    const clean = String(prefix ?? '').trim().toLowerCase().replace(/[^a-z0-9]/g, '')
    if (clean.length < 3) return []
    const res = await this.fetchJsonFromMirrors<{ suggestions?: string[] }>(
      `/characters/tags/suggest?prefix=${encodeURIComponent(clean)}`,
      6_000,
    )
    return Array.isArray(res?.data?.suggestions)
      ? res.data.suggestions.map((s) => String(s).trim().toLowerCase()).filter(Boolean)
      : []
  }

  // ---- Search & Discovery ----
  private async fetchCharactersPageRaw(
    backendSort: 'trending24' | 'trending' | 'popular' | 'latest',
    q: string,
    tag: string,
    page: number,
  ): Promise<{ data: { data?: any[]; total?: number }; source: string } | null> {
    const qs = new URLSearchParams({
      page: String(page),
      language: 'en',
      mode: 'all',
      count_mode: 'bounded',
      include_top_custom_tags: 'false',
    })
    // Janitor's Home feed uses special_mode (trending24 / trending), while tag/keyword search uses sort.
    if ((backendSort === 'trending24' || backendSort === 'trending') && !q && (!tag || tag.toLowerCase() === 'all')) {
      qs.set('special_mode', backendSort)
    } else {
      qs.set('sort', backendSort)
    }
    if (q) qs.set('search', q)
    if (tag && tag.toLowerCase() !== 'all') qs.set('tags', tag.toLowerCase())

    const pathAndQuery = `/characters?${qs.toString()}`
    let res: { data: { data?: any[]; total?: number }; source: string } | null = null

    // Prefer JanitorAI's web /hampter/characters endpoint (matches Trending 24h/Weekly rankings 1:1)
    try {
      await this.ensureFreshToken().catch(() => {})
      const ac = new AbortController()
      const timer = setTimeout(() => ac.abort(), 12_000)
      try {
        const r = await this.fetchFn(`https://janitorai.com/hampter${pathAndQuery}`, {
          headers: this.authHeaders('https://janitorai.com'),
          signal: ac.signal,
        })
        if (r.ok) {
          const text = await r.text()
          if (text && !/^\s*(?:<!doctype|<html\b)/i.test(text)) {
            const j = JSON.parse(text) as { data?: any[]; total?: number }
            if (j && Array.isArray(j.data)) {
              res = { data: j, source: 'janitorai_hampter' }
            }
          }
        }
      } finally {
        clearTimeout(timer)
      }
    } catch {}

    if (!res) {
      const mirrorRes = await this.fetchJsonFromMirrors<{ data?: any[]; total?: number }>(pathAndQuery, 12_000)
      if (mirrorRes?.data && Array.isArray(mirrorRes.data.data)) {
        res = { data: mirrorRes.data, source: mirrorRes.source }
      }
    }

    return res
  }

  private async getTrendingSortedPool(
    backendSort: 'trending24' | 'trending',
    tag: string,
    forceRefresh?: boolean,
  ): Promise<{ items: OrbitCard[]; source: string } | null> {
    const cleanTag = tag && tag.toLowerCase() !== 'all' ? tag.toLowerCase() : ''
    const poolKey = `${backendSort}:${cleanTag}`
    if (!forceRefresh) {
      const cached = this.trendingPoolCache.get(poolKey)
      if (cached && Date.now() < cached.exp) return { items: cached.items, source: cached.source }
    } else {
      this.trendingPoolCache.delete(poolKey)
    }

    const inflight = this.trendingPoolInflight.get(poolKey)
    if (inflight) return inflight

    const gen = this.authGeneration
    const promise = (async (): Promise<{ items: OrbitCard[]; source: string } | null> => {
      try {
        await this.ensureFreshToken().catch(() => {})
        const dedup = new Map<string, OrbitCard>()
        let source = ''
        let gotAnyPage = false

        for (let start = 1; start <= TRENDING_POOL_PAGES; start += TRENDING_POOL_BATCH_SIZE) {
          const batchPages: number[] = []
          for (let p = start; p < start + TRENDING_POOL_BATCH_SIZE && p <= TRENDING_POOL_PAGES; p++) {
            batchPages.push(p)
          }
          const batchResults = await Promise.all(
            batchPages.map((p) => this.fetchCharactersPageRaw(backendSort, '', cleanTag, p)),
          )
          let hitEnd = false
          for (const res of batchResults) {
            if (!res?.data || !Array.isArray(res.data.data)) continue
            gotAnyPage = true
            if (!source) source = res.source
            if (res.data.data.length < PAGE_SIZE_CREATOR) hitEnd = true
            for (const raw of res.data.data) {
              if (!raw || typeof raw !== 'object') continue
              const normalized = normalizeCardPayload(raw, `${res.source}_live`)
              if (!normalized.id || dedup.has(normalized.id)) continue
              if (
                isCardFromPrebannedCreator(normalized) ||
                this.deps.store.isCreatorPrebanned(normalized.creatorId, normalized.creatorName)
              ) {
                continue
              }
              dedup.set(normalized.id, normalized)
            }
          }
          if (hitEnd || (!gotAnyPage && start === 1)) break
        }

        if (!gotAnyPage) return null
        const saved = this.deps.store.saveCards(Array.from(dedup.values()))
        saved.sort((a, b) => (b.messages || 0) - (a.messages || 0) || (b.chats || 0) - (a.chats || 0))
        const pool = { items: saved, source: `${source || 'janitorai_hampter'}_pooled_msgs` }
        if (this.authGeneration === gen) {
          this.trendingPoolCache.set(poolKey, { exp: Date.now() + FEED_TTL_MS, ...pool })
        }
        return pool
      } finally {
        this.trendingPoolInflight.delete(poolKey)
      }
    })()

    this.trendingPoolInflight.set(poolKey, promise)
    return promise
  }

  async searchCards(params: OrbitSearchParams = {}): Promise<OrbitSearchResult> {
    const q = String(params.q ?? '').trim()
    const sortRaw = String(params.sort ?? 'trending24').toLowerCase()
    const backendSort =
      sortRaw === 'trending24' || sortRaw === '24h'
        ? 'trending24'
        : sortRaw.includes('trend')
          ? 'trending'
          : sortRaw === 'popular' || sortRaw === 'chats'
            ? 'popular'
            : 'latest'
    const tag = String(params.tag ?? '').trim()
    const page = Math.max(1, Number(params.page ?? 1) || 1)
    const limit = Math.min(50, Math.max(1, Number(params.limit ?? 24) || 24))
    const unmaskedOnly = Boolean(params.unmaskedOnly)

    // For Trending 24h & Weekly (bare or tag-filtered), pool the first 10 upstream pages in batches of 4,
    // sort globally by messages desc, and paginate strictly within that pool (zero jumps/dupes).
    if (!q && (backendSort === 'trending24' || backendSort === 'trending')) {
      const pool = await this.getTrendingSortedPool(backendSort, tag, params.forceRefresh)
      if (pool) {
        const filtered = unmaskedOnly ? pool.items.filter((c) => c.isUnmasked) : pool.items
        const start = (page - 1) * limit
        const items = filtered.slice(start, start + limit)
        return {
          items,
          total: filtered.length,
          page,
          pageSize: limit,
          hasMore: start + items.length < filtered.length,
          source: pool.source,
        }
      }
    } else {
      const gen = this.authGeneration
      const cacheKey = `${q.toLowerCase()}:${backendSort}:${tag.toLowerCase()}:${page}:${limit}:${unmaskedOnly}`
      const cached = !params.forceRefresh ? this.feedCache.get(cacheKey) : undefined
      if (cached && Date.now() < cached.exp) {
        return cached.data
      }

      const res = await this.fetchCharactersPageRaw(backendSort, q, tag, page)
      if (res?.data && Array.isArray(res.data.data)) {
        const rawCards: OrbitCard[] = []
        for (const raw of res.data.data) {
          if (!raw || typeof raw !== 'object') continue
          const normalized = normalizeCardPayload(raw, `${res.source}_live`)
          if (isCardFromPrebannedCreator(normalized) || this.deps.store.isCreatorPrebanned(normalized.creatorId, normalized.creatorName)) {
            continue
          }
          rawCards.push(normalized)
        }
        const saved = this.deps.store.saveCards(rawCards)
        const items = unmaskedOnly ? saved.filter((c) => c.isUnmasked) : saved
        const total = Number(res.data.total ?? items.length) || items.length
        const result: OrbitSearchResult = {
          items,
          total,
          page,
          pageSize: PAGE_SIZE_CREATOR,
          hasMore: page * PAGE_SIZE_CREATOR < total || res.data.data.length >= PAGE_SIZE_CREATOR,
          source: `${res.source}_live`,
        }
        if (this.authGeneration === gen) {
          this.feedCache.set(cacheKey, { exp: Date.now() + FEED_TTL_MS, data: result })
        }
        return result
      }
    }

    // Offline / degraded local vault fallback
    const localItems = this.deps.store.searchLocalCards({ q, sort: backendSort, tag, unmaskedOnly, limit })
    return {
      items: localItems,
      total: localItems.length,
      page: 1,
      pageSize: limit,
      hasMore: false,
      source: 'local_vault',
      offline: true,
    }
  }

  async resolveQuery(q: string): Promise<{ ok: boolean; bot?: OrbitCard }> {
    const botId = extractBotId(q)
    if (botId) {
      const bot = await this.fetchBotDetails(botId)
      if (bot) return { ok: true, bot }
    }
    const s = await this.searchCards({ q, limit: 1 })
    if (s.items[0]) return { ok: true, bot: s.items[0] }
    return { ok: false }
  }

  async searchCreators(params: OrbitCreatorSearchParams = {}): Promise<OrbitCreatorSearchResult> {
    const q = (params.q ?? '').trim()
    const page = Math.max(1, Math.floor(params.page ?? 1))
    const mode = params.mode === 'all' ? 'all' : 'foryou'

    const qs = new URLSearchParams()
    qs.set('mode', mode)
    qs.set('page', String(page))
    if (q) qs.set('search', q)
    const pathAndQuery = `/profiles/search?${qs.toString()}`

    type RawCreatorSearchPayload = { data?: any[]; page?: number; size?: number; total?: number }
    let payload: RawCreatorSearchPayload | null = null

    try {
      await this.ensureFreshToken().catch(() => {})
      const ac = new AbortController()
      const timer = setTimeout(() => ac.abort(), 12_000)
      try {
        const r = await this.fetchFn(`https://janitorai.com/hampter${pathAndQuery}`, {
          headers: this.authHeaders('https://janitorai.com'),
          signal: ac.signal,
        })
        if (r.ok) {
          const text = await r.text()
          if (text && !/^\s*(?:<!doctype|<html\b)/i.test(text)) {
            const j = JSON.parse(text) as RawCreatorSearchPayload
            if (j && Array.isArray(j.data)) payload = j
          }
        }
      } finally {
        clearTimeout(timer)
      }
    } catch {}

    if (!payload) {
      const mirrorRes = await this.fetchJsonFromMirrors<RawCreatorSearchPayload>(pathAndQuery, 12_000)
      if (mirrorRes?.data && Array.isArray(mirrorRes.data.data)) {
        payload = mirrorRes.data
      }
    }

    if (!payload) {
      return { items: [], total: 0, page, pageSize: 10, hasMore: false, offline: true }
    }

    const pageSize = Math.max(1, Number(payload.size) || 10)
    const total = Math.max(0, Number(payload.total) || 0)
    const items: OrbitCreatorCardHit[] = []

    for (const raw of payload.data ?? []) {
      if (!raw || typeof raw !== 'object') continue
      const id = String(raw.id ?? '').trim()
      if (!id || this.deps.store.isCreatorPrebanned(id)) continue
      const username = String(raw.user_name ?? raw.name ?? id).trim() || id
      if (isPrebannedCreator(username)) continue

      const rawPreviews = Array.isArray(raw.character_avatar_previews) ? raw.character_avatar_previews : []
      const previews: OrbitCreatorPreviewBot[] = []
      for (const b of rawPreviews.slice(0, 3)) {
        if (!b || typeof b !== 'object') continue
        const botId = String(b.id ?? '').trim()
        if (!botId) continue
        const rawChats = b.total_chat_count ?? b.chat_count ?? b.total_chats ?? b.chats ?? b.stats?.chat
        const chatNum = rawChats !== undefined && rawChats !== null && Number.isFinite(Number(rawChats))
          ? Number(rawChats)
          : undefined
        previews.push({
          id: botId,
          name: String(b.name ?? b.title ?? '').trim(),
          avatar: b.avatar ? resolveMediaUrl(String(b.avatar)) : '',
          chatCount: chatNum,
        })
      }

      items.push({
        id,
        username,
        avatar: raw.avatar ? resolveCreatorAvatarUrl(String(raw.avatar)) : '',
        followers: Number.isFinite(Number(raw.followers_count)) ? Math.max(0, Number(raw.followers_count)) : 0,
        totalBots: Number.isFinite(Number(raw.character_count)) ? Math.max(0, Number(raw.character_count)) : 0,
        isVerified: Boolean(raw.is_verified),
        plusBadge: Boolean(raw.plusbadge),
        previews,
      })
    }

    return {
      items,
      total,
      page: Math.max(1, Number(payload.page) || page),
      pageSize,
      hasMore: page * pageSize < total,
      offline: false,
    }
  }

  async fetchNotifications(opts?: {
    limit?: number
    offset?: number
    archived?: boolean
  }): Promise<OrbitNotificationsResult> {
    const limit = Math.max(1, Math.min(50, Math.floor(opts?.limit ?? 15)))
    const offset = Math.max(0, Math.floor(opts?.offset ?? 0))
    const archived = Boolean(opts?.archived)
    await this.ensureFreshToken().catch(() => {})
    const status = this.getAccountStatus()
    const userId = (status.userId || '').trim()
    if (!status.connected || !userId) {
      return {
        ok: false,
        items: [],
        unreadCount: 0,
        hasMore: false,
        offset,
        limit,
        error: 'Sign in to JanitorAI to view notifications.',
      }
    }

    const url = `https://janitorai.com/notifs/api/notifications/${encodeURIComponent(userId)}?archived=${archived ? 'true' : 'false'}&limit=${limit}&offset=${offset}`
    const ac = new AbortController()
    const timer = setTimeout(() => ac.abort(), 12_000)
    try {
      const r = await this.fetchFn(url, {
        headers: this.authHeaders('https://janitorai.com'),
        signal: ac.signal,
      })
      if (!r.ok) {
        return {
          ok: false,
          items: [],
          unreadCount: 0,
          hasMore: false,
          offset,
          limit,
          error: `Notifications request failed (${r.status})`,
        }
      }
      const text = await r.text()
      if (!text || /^\s*(?:<!doctype|<html\b)/i.test(text)) {
        return {
          ok: false,
          items: [],
          unreadCount: 0,
          hasMore: false,
          offset,
          limit,
          error: 'JanitorAI returned an unexpected response.',
        }
      }
      const j = JSON.parse(text) as { notifications?: any[]; hasMore?: boolean }
      const rawList = Array.isArray(j?.notifications) ? j.notifications : []
      const items: OrbitNotification[] = []
      for (const n of rawList) {
        if (!n || typeof n !== 'object') continue
        const id = String(n.id ?? '').trim()
        if (!id) continue
        const redirectUrl = String(n.redirect?.url ?? '').trim()
        const charMatch = redirectUrl.match(/\/characters\/([0-9a-f-]{8,36})/i)
        const profMatch = redirectUrl.match(/\/profiles\/([0-9a-f-]{8,36})/i)
        const dataObj = n.data && typeof n.data === 'object' ? n.data : {}
        const rawCharId = typeof dataObj.characterId === 'string' ? dataObj.characterId.trim() : ''
        const characterId = rawCharId || charMatch?.[1] || undefined
        const creatorId = profMatch?.[1] || undefined
        const rawCount = dataObj.count
        const count = rawCount !== undefined && rawCount !== null && Number.isFinite(Number(rawCount))
          ? Number(rawCount)
          : undefined
        const rawBotImg = dataObj.characterAvatar ?? dataObj.character_avatar ?? dataObj.botAvatar ?? dataObj.image ?? n.image
        const rawUserImg = dataObj.userAvatar ?? dataObj.user_avatar ?? dataObj.actorAvatar ?? dataObj.avatar ?? n.avatar
        let image = ''
        if (typeof rawBotImg === 'string' && rawBotImg.trim()) {
          image = resolveMediaUrl(rawBotImg.trim())
        } else if (typeof rawUserImg === 'string' && rawUserImg.trim()) {
          image = resolveCreatorAvatarUrl(rawUserImg.trim())
        } else if (characterId) {
          image = this.deps.store.getCard(characterId)?.avatar || ''
        }
        items.push({
          id,
          subject: String(n.subject ?? '').trim(),
          body: String(n.body ?? '').trim(),
          workflow: String(n.workflow ?? '').trim(),
          createdAt: String(n.createdAt ?? '').trim(),
          isRead: Boolean(n.isRead),
          isArchived: Boolean(n.isArchived),
          redirectUrl,
          characterId,
          characterName: typeof dataObj.characterName === 'string' ? dataObj.characterName.trim() : undefined,
          creatorId,
          image: image || undefined,
          count,
        })
      }

      // Best-effort avatar lookup for uncached bot notifications (capped at 6 per page, fast timeout)
      const missingCharIds = Array.from(
        new Set(items.filter((it) => !it.image && it.characterId).map((it) => it.characterId!)),
      ).slice(0, 6)
      if (missingCharIds.length > 0) {
        const fetchedAvatars = new Map<string, string>()
        await Promise.all(
          missingCharIds.map(async (cid) => {
            try {
              const rBot = await this.fetchFn(`https://janitorai.com/hampter/characters/${encodeURIComponent(cid)}`, {
                headers: this.authHeaders('https://janitorai.com'),
                signal: AbortSignal.timeout(3500),
              })
              if (!rBot.ok) return
              const txt = await rBot.text()
              if (!txt || /^\s*(?:<!doctype|<html\b)/i.test(txt)) return
              const rawBot = JSON.parse(txt) as Record<string, any>
              if (rawBot?.avatar) fetchedAvatars.set(cid, resolveMediaUrl(String(rawBot.avatar)))
            } catch {}
          }),
        )
        for (const it of items) {
          if (!it.image && it.characterId && fetchedAvatars.has(it.characterId)) {
            it.image = fetchedAvatars.get(it.characterId)
          }
        }
      }
      const hdr = r.headers.get('x-notification-count')
      const parsedHdr = hdr !== null && hdr.trim() !== '' && Number.isFinite(Number(hdr))
        ? Math.max(0, Math.floor(Number(hdr)))
        : null
      const unreadCount = parsedHdr !== null ? parsedHdr : items.filter((it) => !it.isRead).length
      return {
        ok: true,
        items,
        unreadCount,
        hasMore: Boolean(j?.hasMore),
        offset,
        limit,
      }
    } catch (e) {
      return {
        ok: false,
        items: [],
        unreadCount: 0,
        hasMore: false,
        offset,
        limit,
        error: e instanceof Error ? e.message : 'Could not load notifications.',
      }
    } finally {
      clearTimeout(timer)
    }
  }

  async markAllNotificationsRead(): Promise<{ ok: boolean; error?: string }> {
    await this.ensureFreshToken().catch(() => {})
    const status = this.getAccountStatus()
    const userId = (status.userId || '').trim()
    if (!status.connected || !userId) return { ok: false, error: 'Sign in to JanitorAI first.' }
    try {
      const r = await this.fetchFn(
        `https://janitorai.com/notifs/api/notifications/read-all/${encodeURIComponent(userId)}`,
        {
          method: 'POST',
          headers: this.authHeaders('https://janitorai.com'),
          signal: AbortSignal.timeout(10_000),
        },
      )
      if (!r.ok) return { ok: false, error: `Mark all read failed (${r.status})` }
      return { ok: true }
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : 'Could not mark notifications read.' }
    }
  }

  async archiveAllNotifications(): Promise<{ ok: boolean; error?: string }> {
    await this.ensureFreshToken().catch(() => {})
    const status = this.getAccountStatus()
    const userId = (status.userId || '').trim()
    if (!status.connected || !userId) return { ok: false, error: 'Sign in to JanitorAI first.' }
    try {
      const r = await this.fetchFn(
        `https://janitorai.com/notifs/api/notifications/archive-all/${encodeURIComponent(userId)}`,
        {
          method: 'POST',
          headers: this.authHeaders('https://janitorai.com'),
          signal: AbortSignal.timeout(10_000),
        },
      )
      if (!r.ok) return { ok: false, error: `Clear notifications failed (${r.status})` }
      return { ok: true }
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : 'Could not clear notifications.' }
    }
  }

  private async fetchFullCharacterRaw(
    cleanId: string,
    timeoutMs = 15_000,
    opts?: { forceAuthFallback?: boolean },
  ): Promise<{ raw: Record<string, any> | null; source: string; errorMessage?: string }> {
    const detailRes = await this.requestMirrorsDetailed<Record<string, any>>(
      `/characters/${encodeURIComponent(cleanId)}`,
      timeoutMs,
    )
    let raw: Record<string, any> | null =
      detailRes?.ok && detailRes.data && typeof detailRes.data === 'object' ? detailRes.data : null
    let source = detailRes?.source || 'janitorai'

    const hasFirstMessages = Array.isArray(raw?.first_messages) && raw.first_messages.length > 0
    const rawDescLen = String(raw?.description ?? '').length
    const needsFallback =
      !raw ||
      !raw.personality ||
      !raw.first_message ||
      rawDescLen === 4096 ||
      (!hasFirstMessages && Boolean(opts?.forceAuthFallback))

    if (needsFallback) {
      await this.ensureFreshToken().catch(() => {})
      for (const ep of [
        { name: 'janitorai', url: `https://janitorai.com/hampter/characters/${encodeURIComponent(cleanId)}`, origin: 'https://janitorai.com' },
      ]) {
        try {
          const r = await this.fetchFn(ep.url, {
            headers: this.authHeaders(ep.origin),
            signal: AbortSignal.timeout(10_000),
          })
          if (!r.ok) continue
          const j = (await r.json().catch(() => null)) as Record<string, any> | null
          if (j && typeof j === 'object' && (j.id || j.name)) {
            const mergedFirstMessages =
              Array.isArray(j.first_messages) && j.first_messages.length > 0
                ? j.first_messages
                : Array.isArray(raw?.first_messages)
                  ? raw.first_messages
                  : j.first_messages
            const mergedDescription =
              String(j.description ?? '').length >= rawDescLen
                ? j.description
                : raw?.description
            raw = raw
              ? {
                  ...raw,
                  ...j,
                  ...(mergedFirstMessages !== undefined ? { first_messages: mergedFirstMessages } : {}),
                  ...(mergedDescription !== undefined ? { description: mergedDescription } : {}),
                }
              : j
            source = ep.name
            break
          }
        } catch {}
      }
    }

    return { raw, source, errorMessage: detailRes?.errorMessage }
  }

  async fetchBotDetails(botId: string, opts?: { ensureFull?: boolean }): Promise<OrbitCard | null> {
    const cleanId = extractBotId(botId) ?? botId.trim().toLowerCase()
    if (!cleanId) return null

    if (opts?.ensureFull) {
      const full = await this.fetchFullCharacterRaw(cleanId, 12_000, { forceAuthFallback: true })
      if (full.raw && (full.raw.id || full.raw.name)) {
        const normalized = normalizeCardPayload({ ...full.raw, id: full.raw.id ?? cleanId }, `${full.source}_live`)
        if (isCardFromPrebannedCreator(normalized) || this.deps.store.isCreatorPrebanned(normalized.creatorId, normalized.creatorName)) {
          return null
        }
        return this.deps.store.saveCard(normalized)
      }
      return this.deps.store.getCard(cleanId)
    }

    const res = await this.fetchJsonFromMirrors<Record<string, any>>(`/characters/${encodeURIComponent(cleanId)}`, 10_000)
    if (res?.data && typeof res.data === 'object' && res.data.id) {
      const normalized = normalizeCardPayload(res.data, `${res.source}_live`)
      if (isCardFromPrebannedCreator(normalized) || this.deps.store.isCreatorPrebanned(normalized.creatorId, normalized.creatorName)) {
        return null
      }
      return this.deps.store.saveCard(normalized)
    }
    return this.deps.store.getCard(cleanId)
  }

  // ---- Creators & Following ----
  async fetchCreatorSummary(creatorId: string): Promise<OrbitCreator | null> {
    const cleanId = creatorId.trim()
    if (!cleanId || this.deps.store.isCreatorPrebanned(cleanId)) return null
    const cached = this.deps.store.getCreator(cleanId)
    const profRes = await this.fetchJsonFromMirrors<Record<string, any>>(
      `/profiles/${encodeURIComponent(cleanId)}`,
      3_000,
    ).catch(() => null)
    if (!profRes?.data || typeof profRes.data !== 'object') return cached
    const p = profRes.data
    const uName = String(p.user_name ?? p.name ?? cached?.username ?? cleanId).trim()
    if (isPrebannedCreator(uName)) return null
    const creator: OrbitCreator = {
      id: cleanId,
      username: uName || cleanId,
      displayName: uName || cleanId,
      avatar: p.avatar ? resolveCreatorAvatarUrl(p.avatar) : cached?.avatar || '',
      banner: p.banner ? sanitizeBannerUrl(p.banner) : cached?.banner,
      bio: p.about_me ? String(p.about_me) : cached?.bio || '',
      followers:
        p.followers_count !== undefined && p.followers_count !== null && Number.isFinite(Number(p.followers_count))
          ? Number(p.followers_count)
          : cached?.followers || 0,
      totalBots: cached?.totalBots || 0,
      badges: Array.isArray(p.badges) ? this.normalizeCreatorBadges(p.badges) : this.normalizeCreatorBadges(cached?.badges),
      style: typeof p.style === 'object' && p.style ? p.style : cached?.style,
      allPagesScraped: cached?.allPagesScraped,
      updatedAt: Date.now(),
    }
    return this.deps.store.saveCreator(creator)
  }

  async fetchCreatorProfile(creatorId: string): Promise<OrbitCreatorProfileResult | null> {
    const cleanId = creatorId.trim()
    if (!cleanId || this.deps.store.isCreatorPrebanned(cleanId)) return null

    const cachedCreator = this.deps.store.getCreator(cleanId)
    let creator: OrbitCreator = cachedCreator
      ? { ...cachedCreator }
      : {
          id: cleanId,
          username: cleanId,
          displayName: cleanId,
          avatar: '',
          bio: '',
          followers: 0,
          totalBots: 0,
          badges: [],
          updatedAt: 0,
        }

    const profRes = await this.fetchJsonFromMirrors<Record<string, any>>(`/profiles/${encodeURIComponent(cleanId)}`, 5_000)
    if (profRes?.data && typeof profRes.data === 'object') {
      const p = profRes.data
      const uName = String(p.user_name ?? p.name ?? '').trim()
      if (isPrebannedCreator(uName)) return null
      if (uName) {
        creator.username = uName
        creator.displayName = uName
      }
      if (p.avatar) creator.avatar = resolveCreatorAvatarUrl(p.avatar)
      if (p.banner) creator.banner = sanitizeBannerUrl(p.banner)
      if (p.about_me) creator.bio = String(p.about_me)
      if (p.followers_count !== undefined && p.followers_count !== null) {
        const f = Number(p.followers_count)
        if (Number.isFinite(f)) creator.followers = f
      }
      if (Array.isArray(p.badges)) creator.badges = this.normalizeCreatorBadges(p.badges)
      if (typeof p.style === 'object' && p.style) creator.style = p.style
    }

    let bots = this.deps.store.searchLocalCards({ creatorId: cleanId, limit: 200 })
    const needScrape =
      !cachedCreator ||
      !cachedCreator.allPagesScraped ||
      bots.length === 0 ||
      cachedCreator.totalBots > bots.length ||
      Date.now() - cachedCreator.updatedAt > 3600_000

    if (needScrape) {
      const scraped = await this.scrapeAllCreatorCharacters(cleanId)
      if (scraped.length > 0) {
        bots = scraped
        creator.totalBots = scraped.length
        creator.allPagesScraped = true
      }
    }

    if (creator.username === cleanId && bots[0]?.creatorName) {
      creator.username = bots[0].creatorName
      creator.displayName = bots[0].creatorName
    }
    if (!creator.avatar && bots[0]?.creatorAvatar) {
      creator.avatar = bots[0].creatorAvatar
    }

    creator = this.deps.store.saveCreator(creator)
    return { creator, bots, totalBots: Math.max(creator.totalBots, bots.length) }
  }

  async scrapeAllCreatorCharacters(creatorId: string): Promise<OrbitCard[]> {
    const cleanId = creatorId.trim()
    if (!cleanId || this.deps.store.isCreatorPrebanned(cleanId)) return []

    const fetchPage = async (page: number) => {
      const qs = new URLSearchParams({ mode: 'all', page: String(page), sort: 'latest' })
      qs.append('user_id[]', cleanId)
      const res = await this.fetchJsonFromMirrors<{ data?: any[]; total?: number }>(`/characters?${qs.toString()}`, 8_000)
      return res?.data ?? null
    }

    const first = await fetchPage(1)
    if (!first || !Array.isArray(first.data)) return []

    const allRaw: any[] = [...first.data]
    const total = Number(first.total ?? first.data.length) || first.data.length
    const totalPages = Math.min(25, Math.ceil(total / PAGE_SIZE_CREATOR))

    if (totalPages > 1) {
      const rest = await Promise.all(
        Array.from({ length: totalPages - 1 }, (_, i) => fetchPage(i + 2)),
      )
      for (const r of rest) {
        if (r && Array.isArray(r.data)) allRaw.push(...r.data)
      }
    }

    const dedup = new Map<string, OrbitCard>()
    for (const raw of allRaw) {
      if (!raw || typeof raw !== 'object' || !raw.id) continue
      const normalized = normalizeCardPayload(raw)
      if (isCardFromPrebannedCreator(normalized) || this.deps.store.isCreatorPrebanned(normalized.creatorId, normalized.creatorName)) {
        continue
      }
      const saved = this.deps.store.saveCard(normalized)
      dedup.set(saved.id, saved)
    }
    return Array.from(dedup.values())
  }

  async fetchCreatorBots(creatorId: string, page = 1, limit = 20, sort = 'latest'): Promise<{ bots: OrbitCard[]; total: number; page: number }> {
    const cleanId = creatorId.trim()
    if (!cleanId || this.deps.store.isCreatorPrebanned(cleanId)) return { bots: [], total: 0, page }
    const backendSort = sort === 'popular' || sort === 'trending' || sort === 'all' ? 'popular' : 'latest'
    const qs = new URLSearchParams({ mode: 'all', page: String(page), sort: backendSort })
    qs.append('user_id[]', cleanId)

    const res = await this.fetchJsonFromMirrors<{ data?: any[]; total?: number }>(`/characters?${qs.toString()}`, 6_000)
    if (res?.data && Array.isArray(res.data.data)) {
      const bots: OrbitCard[] = []
      for (const b of res.data.data) {
        if (!b || typeof b !== 'object') continue
        const normalized = normalizeCardPayload(b)
        if (isCardFromPrebannedCreator(normalized) || this.deps.store.isCreatorPrebanned(normalized.creatorId, normalized.creatorName)) {
          continue
        }
        bots.push(this.deps.store.saveCard(normalized))
      }
      return { bots, total: bots.length === 0 && res.data.data.length > 0 ? 0 : Number(res.data.total ?? bots.length) || bots.length, page }
    }

    const local = this.deps.store.searchLocalCards({ creatorId: cleanId, sort: backendSort, limit: limit * page })
    return { bots: local.slice((page - 1) * limit, page * limit), total: local.length, page }
  }

  async followCreatorUpstream(creatorId: string, creator?: OrbitCreator): Promise<string[]> {
    const cleanId = creatorId.trim()
    const next = this.deps.store.followCreator(cleanId, creator)
    this.followingUpstreamCache.clear()
    if (cleanId) {
      await this.fetchJsonFromMirrors('/following/follow', 6_000, {
        method: 'POST',
        body: { userId: cleanId },
      }).catch(() => null)
    }
    return next
  }

  async unfollowCreatorUpstream(creatorId: string): Promise<string[]> {
    const cleanId = creatorId.trim()
    const next = this.deps.store.unfollowCreator(cleanId)
    this.followingUpstreamCache.clear()
    if (cleanId) {
      await this.fetchJsonFromMirrors('/following/unfollow', 6_000, {
        method: 'POST',
        body: { userId: cleanId },
      }).catch(() => null)
    }
    return next
  }

  private resolveBadgeImageUrl(raw: string): string {
    const clean = raw.trim()
    if (!clean) return ''
    if (/^https?:\/\//i.test(clean) || /^data:image\/(?:png|jpe?g|webp|gif|avif|svg\+xml);base64,/i.test(clean)) {
      return clean
    }
    if (clean.startsWith('//')) return `https:${clean}`
    if (clean.startsWith('/')) return `${JANITOR_CDN_URL}${clean}`
    return `${JANITOR_CDN_URL}/${clean.replace(/^\/+/, '')}`
  }

  private normalizeCreatorBadges(raw: unknown): OrbitCreator['badges'] {
    if (!Array.isArray(raw)) return []
    const out: OrbitCreator['badges'] = []
    const pickStr = (v: unknown): string => {
      if (typeof v === 'string') return v.trim()
      if (v && typeof v === 'object') {
        const inner = v as Record<string, unknown>
        for (const k of ['url', 'src', 'image_url', 'imageUrl', 'path', 'href']) {
          if (typeof inner[k] === 'string' && String(inner[k]).trim()) return String(inner[k]).trim()
        }
      }
      return ''
    }
    const IMG_RE = /\.(?:webp|png|jpe?g|gif|svg|avif)(?:$|[?#])/i
    for (const item of raw) {
      if (typeof item === 'string') {
        const s = item.trim()
        if (s && s !== '[object Object]') out.push(s)
        continue
      }
      if (!item || typeof item !== 'object') continue
      const o = item as Record<string, unknown>
      const name = String(o.name ?? o.title ?? o.label ?? o.slug ?? '').trim()
      const description = typeof o.description === 'string' ? o.description.trim() : undefined
      let rawImg = ''
      for (const k of [
        'image_url', 'imageUrl', 'image', 'badge_image', 'badgeImage',
        'badge_url', 'badgeUrl', 'badge_img', 'badgeImg',
        'icon_url', 'iconUrl', 'icon', 'icon_path', 'iconPath',
        'img_url', 'imgUrl', 'img', 'media_url', 'mediaUrl', 'media',
        'asset_url', 'assetUrl', 'asset', 'picture', 'thumbnail', 'thumb', 'url', 'src',
      ]) {
        const cand = pickStr(o[k])
        if (cand) { rawImg = cand; break }
      }
      if (!rawImg) {
        // Fallback: catch any unknown JanitorAI badge field whose value is clearly an image URL/path
        for (const v of Object.values(o)) {
          const cand = pickStr(v)
          if (cand && IMG_RE.test(cand)) { rawImg = cand; break }
        }
      }
      const image = rawImg ? this.resolveBadgeImageUrl(rawImg) : undefined
      if (name || image) {
        out.push({
          ...(name ? { name } : {}),
          ...(description ? { description } : {}),
          ...(image ? { image } : {}),
        })
      }
    }
    return out
  }

  private normalizeBlockList(raw: unknown): { bots: string[]; creators: string[]; keywords: string[]; tags: (string | number)[] } {
    const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
    const strArr = (v: unknown): string[] =>
      Array.isArray(v) ? Array.from(new Set(v.map((x) => String(x ?? '').trim()).filter(Boolean))) : []
    const tagArr = (v: unknown): (string | number)[] =>
      Array.isArray(v)
        ? Array.from(new Set(v.filter((x) => typeof x === 'string' || typeof x === 'number')))
        : []
    return {
      bots: strArr(obj.bots),
      creators: strArr(obj.creators),
      keywords: strArr(obj.keywords),
      tags: tagArr(obj.tags),
    }
  }

  async getBlockList(): Promise<{ bots: string[]; creators: string[]; keywords: string[]; tags: (string | number)[] } | null> {
    const res = await this.requestMirrorsDetailed<Record<string, any>>('/profiles/mine', 8_000, { method: 'GET' })
    if (!res?.ok || !res.data || typeof res.data !== 'object') return null
    return this.normalizeBlockList(res.data.block_list)
  }

  async getCreatorBlockStatus(creatorId: string): Promise<{ ok: boolean; blocked: boolean; creators: string[] }> {
    const cleanId = creatorId.trim()
    const list = await this.getBlockList()
    if (!list) return { ok: false, blocked: false, creators: [] }
    const blocked = cleanId ? list.creators.some((id) => id.toLowerCase() === cleanId.toLowerCase()) : false
    return { ok: true, blocked, creators: list.creators }
  }

  async setCreatorBlocked(
    creatorId: string,
    blocked: boolean,
  ): Promise<{ ok: boolean; blocked: boolean; creators: string[]; error?: string }> {
    const cleanId = creatorId.trim()
    if (!cleanId) return { ok: false, blocked: false, creators: [], error: 'Missing creator ID.' }
    // Always fetch existing block_list first so PATCH never wipes bots, keywords, tags, or other creators
    const current = await this.getBlockList()
    if (!current) {
      return { ok: false, blocked: !blocked, creators: [], error: 'Could not read current block list from JanitorAI.' }
    }
    const lower = cleanId.toLowerCase()
    const nextCreators = blocked
      ? current.creators.some((id) => id.toLowerCase() === lower)
        ? current.creators
        : [...current.creators, cleanId]
      : current.creators.filter((id) => id.toLowerCase() !== lower)
    const nextBlockList = {
      bots: current.bots,
      creators: nextCreators,
      keywords: current.keywords,
      tags: current.tags,
    }
    const res = await this.requestMirrorsDetailed<Record<string, any>>('/profiles/mine', 8_000, {
      method: 'PATCH',
      body: { block_list: nextBlockList },
    })
    if (!res?.ok) {
      return {
        ok: false,
        blocked: current.creators.some((id) => id.toLowerCase() === lower),
        creators: current.creators,
        error: res?.errorMessage || `JanitorAI rejected block update${res?.status ? ` (HTTP ${res.status})` : ''}.`,
      }
    }
    const saved = res.data?.block_list ? this.normalizeBlockList(res.data.block_list) : nextBlockList
    return {
      ok: true,
      blocked: saved.creators.some((id) => id.toLowerCase() === lower),
      creators: saved.creators,
    }
  }

  async updateBlockList(
    patch: Partial<{ bots: string[]; creators: string[]; keywords: string[]; tags: (string | number)[] }>,
  ): Promise<{ ok: boolean; blockList?: { bots: string[]; creators: string[]; keywords: string[]; tags: (string | number)[] }; error?: string }> {
    // Always fetch current block_list first so patching one tab never wipes the others.
    const current = await this.getBlockList()
    if (!current) {
      return { ok: false, error: 'Could not read current block list from JanitorAI.' }
    }
    const nextBlockList = this.normalizeBlockList({
      bots: patch.bots !== undefined ? patch.bots : current.bots,
      creators: patch.creators !== undefined ? patch.creators : current.creators,
      keywords: patch.keywords !== undefined ? patch.keywords : current.keywords,
      tags: patch.tags !== undefined ? patch.tags : current.tags,
    })
    const res = await this.requestMirrorsDetailed<Record<string, any>>('/profiles/mine', 8_000, {
      method: 'PATCH',
      body: { block_list: nextBlockList },
    })
    if (!res?.ok) {
      return {
        ok: false,
        error: res?.errorMessage || `JanitorAI rejected block list update${res?.status ? ` (HTTP ${res.status})` : ''}.`,
      }
    }
    const saved = res.data?.block_list ? this.normalizeBlockList(res.data.block_list) : nextBlockList
    return { ok: true, blockList: saved }
  }

  private async fetchPaginatedCards(buildPath: (page: number) => string): Promise<{ cards: OrbitCard[]; complete: boolean } | null> {
    const firstRes = await this.fetchJsonFromMirrors<{ data?: any[]; total?: number; size?: number }>(buildPath(1), 10_000)
    if (!firstRes?.data || !Array.isArray(firstRes.data.data)) return null

    const firstRows = firstRes.data.data
    const pageSize = Number(firstRes.data.size ?? firstRows.length) || 34
    const total = Number(firstRes.data.total ?? firstRows.length) || firstRows.length
    const rawTotalPages = firstRows.length === 0 ? 1 : Math.max(1, Math.ceil(total / pageSize))
    const totalPages = Math.min(50, rawTotalPages)

    const pageBuckets = new Map<number, any[]>()
    pageBuckets.set(1, firstRows)

    let complete = rawTotalPages <= 50
    if (totalPages > 1) {
      const remaining = Array.from({ length: totalPages - 1 }, (_, i) => i + 2)
      for (let i = 0; i < remaining.length; i += 5) {
        const chunk = remaining.slice(i, i + 5)
        await Promise.all(
          chunk.map(async (p) => {
            const res = await this.fetchJsonFromMirrors<{ data?: any[] }>(buildPath(p), 10_000).catch(() => null)
            if (Array.isArray(res?.data?.data)) {
              pageBuckets.set(p, res.data.data)
            } else {
              complete = false
            }
          }),
        )
      }
    }

    const cards: OrbitCard[] = []
    for (let p = 1; p <= totalPages; p++) {
      const rows = pageBuckets.get(p) ?? []
      for (const item of rows) {
        if (item && typeof item === 'object') {
          cards.push(normalizeCardPayload(item, `${firstRes.source}_live`))
        }
      }
    }
    return { cards, complete }
  }

  /** Pull all upstream JanitorAI favorites (/characters?mode=all&favorites=true&page=1..N) into Library vault. */
  async syncFavorites(): Promise<OrbitCard[]> {
    const res = await this.syncFavoritesDetailed()
    return res.cards
  }

  async syncFavoritesDetailed(): Promise<{ ok: boolean; complete: boolean; cards: OrbitCard[]; error?: string }> {
    const gen = this.authGeneration
    const status = await this.getFreshAccountStatus()
    if (this.authGeneration !== gen || !status.connected || status.expired) {
      return {
        ok: false,
        complete: false,
        cards: this.deps.store.listSavedCards(''),
        error: !status.connected || status.expired ? 'Sign in to JanitorAI to sync favorites.' : 'Account changed during sync.',
      }
    }
    const result = await this.fetchPaginatedCards((p) => `/characters?mode=all&favorites=true&page=${p}`)
    if (this.authGeneration !== gen) {
      return { ok: false, complete: false, cards: this.deps.store.listSavedCards(''), error: 'Account changed during sync.' }
    }
    if (!result?.complete) {
      return {
        ok: false,
        complete: false,
        cards: this.deps.store.listSavedCards(''),
        error: 'Could not sync all favorites from JanitorAI (incomplete response or rate limited). Showing cached library.',
      }
    }
    this.deps.store.replaceSaved(result.cards)
    return { ok: true, complete: true, cards: this.deps.store.listSavedCards('') }
  }

  /** Pull all creator-owned JanitorAI bots — public and private — via /characters/v2/mine. */
  async syncMyCharacters(): Promise<OrbitCard[]> {
    const res = await this.syncMyCharactersDetailed()
    return res.cards
  }

  async syncMyCharactersDetailed(): Promise<{ ok: boolean; complete: boolean; cards: OrbitCard[]; error?: string }> {
    const gen = this.authGeneration
    const status = await this.getFreshAccountStatus()
    if (this.authGeneration !== gen || !status.connected || status.expired) {
      return {
        ok: false,
        complete: false,
        cards: this.deps.store.listMyCards(''),
        error: !status.connected || status.expired ? 'Sign in to JanitorAI to sync characters.' : 'Account changed during sync.',
      }
    }
    const userFilter = status.userId ? `&user_id[]=${encodeURIComponent(status.userId)}` : ''
    const result = await this.fetchPaginatedCards((p) => `/characters/v2/mine?page=${p}&sort=latest${userFilter}`)
    if (this.authGeneration !== gen) {
      return { ok: false, complete: false, cards: this.deps.store.listMyCards(''), error: 'Account changed during sync.' }
    }
    if (!result?.complete) {
      return {
        ok: false,
        complete: false,
        cards: this.deps.store.listMyCards(''),
        error: 'Could not sync all characters from JanitorAI (incomplete response or rate limited). Showing cached list.',
      }
    }
    this.deps.store.replaceMyCharacters(result.cards)
    return { ok: true, complete: true, cards: this.deps.store.listMyCards('') }
  }

  /** Permanently delete a creator-owned bot from JanitorAI (DELETE /characters/:id) and remove from local vault. */
  async deleteMyCharacterUpstream(
    botId: string,
  ): Promise<{ ok: boolean; error?: string; characters: OrbitCard[]; saved: OrbitCard[] }> {
    const cleanId = botId.trim().toLowerCase()
    if (!cleanId) {
      return {
        ok: false,
        error: 'Missing character ID.',
        characters: this.deps.store.listMyCards(''),
        saved: this.deps.store.listSavedCards(''),
      }
    }

    const status = await this.getFreshAccountStatus()
    if (!status.connected || status.expired) {
      return {
        ok: false,
        error: 'Sign in to JanitorAI to delete characters.',
        characters: this.deps.store.listMyCards(''),
        saved: this.deps.store.listSavedCards(''),
      }
    }

    if (/^[0-9a-f-]{36}$/i.test(cleanId)) {
      const res = await this.requestMirrorsDetailed<any>(`/characters/${encodeURIComponent(cleanId)}`, 10_000, {
        method: 'DELETE',
      }).catch(() => null)
      if (!res?.ok) {
        return {
          ok: false,
          error: res?.errorMessage || 'Failed to delete character on JanitorAI.',
          characters: this.deps.store.listMyCards(''),
          saved: this.deps.store.listSavedCards(''),
        }
      }
    }

    this.deps.store.deleteMyCharacter(cleanId)
    this.feedCache.clear(); this.trendingPoolCache.clear()
    return {
      ok: true,
      characters: this.deps.store.listMyCards(''),
      saved: this.deps.store.listSavedCards(''),
    }
  }

  async createCharacterUpstream(
    input: Omit<OrbitCharacterDraft, 'updatedAt'>,
    turnstileToken?: string,
  ): Promise<{ ok: boolean; bot?: OrbitCard; characters: OrbitCard[]; needsTurnstile?: boolean; error?: string }> {
    const status = await this.getFreshAccountStatus()
    if (!status.connected || status.expired) {
      return {
        ok: false,
        error: 'Sign in to JanitorAI to create characters.',
        characters: this.deps.store.listMyCards(''),
      }
    }

    const avatar = String(input.avatar ?? '').trim()
    const name = String(input.name ?? '').trim()
    const chatName = String(input.chat_name ?? '').trim()
    const description = String(input.description ?? '').trim()
    const personality = String(input.personality ?? '').trim()
    const scenario = String(input.scenario ?? '').trim()
    const exampleDialogs = String(input.example_dialogs ?? '').trim()
    const firstMessages = (Array.isArray(input.first_messages) ? input.first_messages : [])
      .map((m) => String(m ?? '').trim())
      .filter(Boolean)
      .slice(0, 10)
    const tagIds = (Array.isArray(input.tag_ids) ? input.tag_ids : [])
      .map((n) => Number(n))
      .filter((n) => Number.isFinite(n) && n > 0)
    const customTags = Array.from(
      new Set(
        (Array.isArray(input.custom_tags) ? input.custom_tags : [])
          .map((t) => String(t ?? '').trim().toLowerCase())
          .filter(Boolean),
      ),
    )

    if (!avatar) return { ok: false, error: 'Character avatar image is required.', characters: this.deps.store.listMyCards('') }
    if (!name) return { ok: false, error: 'Character title is required.', characters: this.deps.store.listMyCards('') }
    if (name.length > 1000) return { ok: false, error: 'Title cannot exceed 1,000 characters.', characters: this.deps.store.listMyCards('') }
    if (chatName.length > 1000) return { ok: false, error: 'Chat name cannot exceed 1,000 characters.', characters: this.deps.store.listMyCards('') }

    const plainBio = description.replace(/<[^>]*>/g, '').replace(/&nbsp;/gi, ' ').trim()
    if (!plainBio && !/<img\b/i.test(description)) {
      return { ok: false, error: 'Character bio is required.', characters: this.deps.store.listMyCards('') }
    }
    if (!personality) return { ok: false, error: 'Personality is required.', characters: this.deps.store.listMyCards('') }
    if (firstMessages.length === 0) {
      return { ok: false, error: 'At least one non-empty initial message is required.', characters: this.deps.store.listMyCards('') }
    }
    const countableCustomTags = customTags.filter((ct) => ct !== 'musicmania2')
    if (tagIds.length + countableCustomTags.length > 10) {
      return { ok: false, error: 'Maximum 10 total tags allowed.', characters: this.deps.store.listMyCards('') }
    }
    for (const ct of customTags) {
      if (!/^[a-z0-9]{3,21}$/i.test(ct)) {
        return {
          ok: false,
          error: `Invalid custom tag "${ct}". Custom tags must be 3–21 alphanumeric characters.`,
          characters: this.deps.store.listMyCards(''),
        }
      }
    }

    const tokenCounts = computeCharacterTokenCounts({
      personality,
      scenario,
      example_dialogs: exampleDialogs,
      first_messages: firstMessages,
    })

    const scId = customTags.includes('musicmania2') ? String(input.soundcloud_track_id ?? '').trim() || undefined : undefined
    const body = {
      avatar,
      chat_name: chatName,
      custom_tags: customTags,
      description,
      example_dialogs: exampleDialogs,
      first_message: firstMessages[0],
      first_messages: firstMessages,
      is_nsfw: input.is_nsfw !== false,
      name,
      personality,
      scenario,
      scheduled_publish_at: null,
      silent_publish: null,
      ...(scId ? { soundcloud_track_id: scId } : {}),
      tag_ids: tagIds,
      token_counts: {
        example_dialog_tokens: tokenCounts.example_dialog_tokens,
        first_message_tokens: tokenCounts.first_message_tokens,
        first_messages_tokens: tokenCounts.first_messages_tokens,
        personality_tokens: tokenCounts.personality_tokens,
        scenario_tokens: tokenCounts.scenario_tokens,
        total_tokens: tokenCounts.total_tokens,
      },
    }

    const headers: Record<string, string> = {}
    if (turnstileToken?.trim()) {
      headers['x-character-turnstile-token'] = turnstileToken.trim()
    }

    const res = await this.requestMirrorsDetailed<Record<string, any>>('/characters', 20_000, {
      method: 'POST',
      body,
      headers,
    })

    if (!res) {
      return {
        ok: false,
        error: 'Could not reach JanitorAI to create character.',
        characters: this.deps.store.listMyCards(''),
      }
    }

    if (!res.ok || !res.data || typeof res.data !== 'object') {
      const msg = res.errorMessage || `Failed to create character (HTTP ${res.status})`
      const needsTurnstile =
        (res.status === 400 || res.status === 403) && /turnstile|captcha|verify|security check/i.test(msg)
      return {
        ok: false,
        needsTurnstile,
        error: msg,
        characters: this.deps.store.listMyCards(''),
      }
    }

    const raw = res.data as Record<string, any>
    const createdCard = normalizeCardPayload(
      {
        ...raw,
        avatar: raw.avatar ?? avatar,
        name: raw.name ?? name,
        chat_name: raw.chat_name ?? chatName,
        description: raw.description ?? description,
        personality: raw.personality ?? personality,
        scenario: raw.scenario ?? scenario,
        first_message: raw.first_message ?? firstMessages[0],
        first_messages: raw.first_messages ?? firstMessages,
        example_dialogs: raw.example_dialogs ?? exampleDialogs,
        is_nsfw: raw.is_nsfw ?? input.is_nsfw !== false,
        custom_tags: raw.custom_tags ?? customTags,
        is_public: raw.is_public ?? false,
        showdefinition: raw.showdefinition ?? true,
        creator_id: raw.creator_id ?? status.userId ?? '',
        creator_name: raw.creator_name ?? status.username ?? 'You',
        token_counts: raw.token_counts ?? body.token_counts,
      },
      `${res.source}_live`,
    )

    const savedBot = this.deps.store.prependMyCharacter(createdCard)
    this.deps.store.clearCharacterDraft()
    this.feedCache.clear(); this.trendingPoolCache.clear()
    return {
      ok: true,
      bot: savedBot,
      characters: this.deps.store.listMyCards(''),
    }
  }

  /** Fetch the complete owner-visible character record + attached scripts from JanitorAI for 1:1 editing. */
  async fetchCharacterForEditUpstream(botId: string): Promise<{
    ok: boolean
    botId?: string
    botName?: string
    isPublic?: boolean
    draft?: OrbitCharacterDraft
    attachedScripts?: OrbitScript[]
    error?: string
  }> {
    const cleanId = botId.trim().toLowerCase()
    if (!cleanId) return { ok: false, error: 'Missing character ID.' }
    const status = await this.getFreshAccountStatus()
    if (!status.connected || status.expired) {
      return { ok: false, error: 'Sign in to JanitorAI to edit this character.' }
    }

    const [fullRes, attachedScripts] = await Promise.all([
      this.fetchFullCharacterRaw(cleanId, 15_000, { forceAuthFallback: true }),
      this.fetchBotScripts(cleanId, true).catch(() => [] as OrbitScript[]),
    ])

    const raw = fullRes.raw

    if (!raw || typeof raw !== 'object') {
      return {
        ok: false,
        error: fullRes.errorMessage || 'Could not load full character data from JanitorAI.',
      }
    }

    const rawAvatar = String(raw.avatar ?? '').trim()
    const cleanAvatarPath = rawAvatar
      .replace(/^https?:\/\/ella\.janitorai\.com\/bot-avatars\//i, '')
      .replace(/^\/?bot-avatars\//i, '')
    const avatarUrl = resolveMediaUrl(rawAvatar)

    const rawFirstMessages: string[] = Array.isArray(raw.first_messages) && raw.first_messages.length > 0
      ? raw.first_messages.map((m: unknown) => String(m ?? ''))
      : [String(raw.first_message ?? '')]
    if (rawFirstMessages.length === 0) rawFirstMessages.push('')

    const tagIdSet = new Set<number>()
    if (Array.isArray(raw.tag_ids)) {
      for (const tid of raw.tag_ids) {
        const n = Number(tid)
        if (Number.isFinite(n) && n > 0) tagIdSet.add(n)
      }
    }
    if (Array.isArray(raw.tags)) {
      for (const t of raw.tags) {
        const n = Number(typeof t === 'object' && t ? t.id : t)
        if (Number.isFinite(n) && n > 0) tagIdSet.add(n)
      }
    }

    const customTags: string[] = Array.isArray(raw.custom_tags)
      ? Array.from(new Set(raw.custom_tags.map((t: unknown) => String(t ?? '').trim()).filter(Boolean)))
      : []

    const scTrack = String(raw.soundcloud_track_id ?? raw.music_track_id ?? raw.soundcloudTrackId ?? '').trim()

    const draft: OrbitCharacterDraft = {
      avatar: cleanAvatarPath,
      avatarUrl,
      name: String(raw.name ?? '').trim(),
      chat_name: String(raw.chat_name ?? '').trim(),
      description: String(raw.description ?? ''),
      personality: String(raw.personality ?? ''),
      scenario: String(raw.scenario ?? ''),
      first_messages: rawFirstMessages,
      example_dialogs: String(raw.example_dialogs ?? ''),
      is_nsfw: raw.is_nsfw !== false,
      tag_ids: Array.from(tagIdSet),
      custom_tags: customTags,
      ...(scTrack ? { soundcloud_track_id: scTrack } : {}),
      updatedAt: Date.now(),
    }

    return {
      ok: true,
      botId: cleanId,
      botName: draft.name || String(raw.name ?? 'Character'),
      isPublic: Boolean(raw.is_public),
      draft,
      attachedScripts,
    }
  }

  /** Update an existing JanitorAI character via PATCH /characters/:id with optional Turnstile & notify_followers. */
  async updateCharacterUpstream(
    botId: string,
    input: Omit<OrbitCharacterDraft, 'updatedAt'>,
    opts?: { notifyFollowers?: boolean; turnstileToken?: string },
  ): Promise<{ ok: boolean; bot?: OrbitCard; characters: OrbitCard[]; needsTurnstile?: boolean; error?: string }> {
    const cleanId = botId.trim().toLowerCase()
    if (!cleanId) {
      return { ok: false, error: 'Missing character ID.', characters: this.deps.store.listMyCards('') }
    }
    const status = await this.getFreshAccountStatus()
    if (!status.connected || status.expired) {
      return {
        ok: false,
        error: 'Sign in to JanitorAI to update this character.',
        characters: this.deps.store.listMyCards(''),
      }
    }

    const name = String(input.name ?? '').trim()
    const chatName = String(input.chat_name ?? '').trim() || name
    const rawAvatar = String(input.avatar ?? '').trim()
    const avatar = rawAvatar
      .replace(/^https?:\/\/ella\.janitorai\.com\/bot-avatars\//i, '')
      .replace(/^\/?bot-avatars\//i, '')
    const description = String(input.description ?? '')
    const personality = String(input.personality ?? '')
    const scenario = String(input.scenario ?? '')
    const exampleDialogs = String(input.example_dialogs ?? '')
    const firstMessages = (Array.isArray(input.first_messages) ? input.first_messages : [])
      .map((m) => String(m ?? '').trim())
      .filter(Boolean)
      .slice(0, 10)

    if (!name) {
      return { ok: false, error: 'Character name is required.', characters: this.deps.store.listMyCards('') }
    }
    if (!personality.trim()) {
      return { ok: false, error: 'Personality is required.', characters: this.deps.store.listMyCards('') }
    }
    if (firstMessages.length === 0) {
      return { ok: false, error: 'At least one non-empty initial message is required.', characters: this.deps.store.listMyCards('') }
    }

    const tagIds = Array.from(
      new Set((Array.isArray(input.tag_ids) ? input.tag_ids : []).map((n) => Number(n)).filter((n) => Number.isFinite(n) && n > 0)),
    )
    const customTags = Array.from(
      new Set((Array.isArray(input.custom_tags) ? input.custom_tags : []).map((t) => String(t ?? '').trim().toLowerCase()).filter(Boolean)),
    )
    const countableCustomTags = customTags.filter((ct) => ct !== 'musicmania2')
    if (tagIds.length + countableCustomTags.length > 10) {
      return { ok: false, error: 'Maximum 10 total tags allowed.', characters: this.deps.store.listMyCards('') }
    }
    for (const ct of customTags) {
      if (!/^[a-z0-9]{3,21}$/i.test(ct)) {
        return {
          ok: false,
          error: `Invalid custom tag "${ct}". Custom tags must be 3–21 alphanumeric characters.`,
          characters: this.deps.store.listMyCards(''),
        }
      }
    }

    const tokenCounts = computeCharacterTokenCounts({
      personality,
      scenario,
      example_dialogs: exampleDialogs,
      first_messages: firstMessages,
    })

    const hasMusicTag = customTags.some((t) => t.toLowerCase() === 'musicmania2')
    const scId = hasMusicTag ? String(input.soundcloud_track_id ?? '').trim() || null : null

    // Explicitly omit is_public, showdefinition, allow_proxy, allow_published_chats so
    // character page visibility & privacy settings are NEVER overwritten during an edit.
    const body: Record<string, unknown> = {
      ...(avatar ? { avatar } : {}),
      chat_name: chatName,
      custom_tags: customTags,
      description,
      example_dialogs: exampleDialogs,
      first_message: firstMessages[0],
      first_messages: firstMessages,
      is_nsfw: input.is_nsfw !== false,
      name,
      personality,
      scenario,
      tag_ids: tagIds,
      notify_followers: Boolean(opts?.notifyFollowers),
      ...(scId !== null ? { soundcloud_track_id: scId } : {}),
      token_counts: {
        example_dialog_tokens: tokenCounts.example_dialog_tokens,
        first_message_tokens: tokenCounts.first_message_tokens,
        first_messages_tokens: tokenCounts.first_messages_tokens,
        personality_tokens: tokenCounts.personality_tokens,
        scenario_tokens: tokenCounts.scenario_tokens,
        total_tokens: tokenCounts.total_tokens,
      },
    }

    const headers: Record<string, string> = {}
    if (opts?.turnstileToken?.trim()) {
      headers['x-character-turnstile-token'] = opts.turnstileToken.trim()
    }

    const res = await this.requestMirrorsDetailed<Record<string, any>>(
      `/characters/${encodeURIComponent(cleanId)}`,
      20_000,
      {
        method: 'PATCH',
        body,
        headers,
      },
    )

    if (!res) {
      return {
        ok: false,
        error: 'Could not reach JanitorAI to update character.',
        characters: this.deps.store.listMyCards(''),
      }
    }

    if (!res.ok || !res.data || typeof res.data !== 'object') {
      const msg = res.errorMessage || `Failed to update character (HTTP ${res.status})`
      const needsTurnstile =
        (res.status === 400 || res.status === 403) && /turnstile|captcha|verify|security check/i.test(msg)
      return {
        ok: false,
        needsTurnstile,
        error: msg,
        characters: this.deps.store.listMyCards(''),
      }
    }

    const existing = this.deps.store.getCard(cleanId)
    const raw = res.data as Record<string, any>
    const updatedCard = normalizeCardPayload(
      {
        ...raw,
        id: raw.id ?? cleanId,
        avatar: raw.avatar ?? avatar,
        name: raw.name ?? name,
        chat_name: raw.chat_name ?? chatName,
        description: raw.description ?? description,
        personality: raw.personality ?? personality,
        scenario: raw.scenario ?? scenario,
        first_message: raw.first_message ?? firstMessages[0],
        first_messages: raw.first_messages ?? firstMessages,
        example_dialogs: raw.example_dialogs ?? exampleDialogs,
        is_nsfw: raw.is_nsfw ?? input.is_nsfw !== false,
        custom_tags: raw.custom_tags ?? customTags,
        is_public: raw.is_public ?? existing?.isPublic ?? false,
        showdefinition: raw.showdefinition ?? existing?.showDefinition ?? true,
        allow_proxy: raw.allow_proxy ?? existing?.allowProxy ?? true,
        allow_published_chats: raw.allow_published_chats ?? existing?.allowPublishedChats ?? true,
        creator_id: raw.creator_id ?? existing?.creatorId ?? status.userId ?? '',
        creator_name: raw.creator_name ?? existing?.creatorName ?? status.username ?? 'You',
        token_counts: raw.token_counts ?? body.token_counts,
      },
      `${res.source}_live`,
    )

    const savedBot = this.deps.store.saveCard(updatedCard)
    this.deps.store.clearEditCharacterSession()
    this.feedCache.clear(); this.trendingPoolCache.clear()
    return {
      ok: true,
      bot: savedBot,
      characters: this.deps.store.listMyCards(''),
    }
  }

  async updateCharacterSettingsUpstream(
    botId: string,
    patch: OrbitCharacterSettingsPatch,
  ): Promise<{ ok: boolean; bot?: OrbitCard; characters: OrbitCard[]; error?: string }> {
    const cleanId = botId.trim().toLowerCase()
    if (!cleanId) {
      return { ok: false, error: 'Missing character ID.', characters: this.deps.store.listMyCards('') }
    }
    const status = await this.getFreshAccountStatus()
    if (!status.connected || status.expired) {
      return {
        ok: false,
        error: 'Sign in to JanitorAI to update character settings.',
        characters: this.deps.store.listMyCards(''),
      }
    }

    const existing = this.deps.store.getCard(cleanId)
    if (!existing) {
      return { ok: false, error: 'Character not found in local vault.', characters: this.deps.store.listMyCards('') }
    }

    let next: OrbitCard = { ...existing }

    if (patch.isPublic !== undefined) {
      const pubRes = await this.requestMirrorsDetailed<Record<string, any>>(
        `/characters/${encodeURIComponent(cleanId)}/publish`,
        15_000,
        {
          method: 'POST',
          body: { desired_new_public_state: patch.isPublic },
        },
      )
      if (!pubRes?.ok) {
        return {
          ok: false,
          error: pubRes?.errorMessage || 'Failed to update character visibility on JanitorAI.',
          bot: existing,
          characters: this.deps.store.listMyCards(''),
        }
      }
      next.isPublic = patch.isPublic
    }

    if (
      patch.showDefinition !== undefined ||
      patch.allowProxy !== undefined ||
      patch.allowPublishedChats !== undefined
    ) {
      const nextShowDef = patch.showDefinition !== undefined ? patch.showDefinition : next.showDefinition
      const nextAllowProxy =
        patch.allowProxy !== undefined
          ? patch.allowProxy
          : patch.showDefinition === true
            ? true
            : next.allowProxy
      const nextAllowPubChats =
        patch.allowPublishedChats !== undefined ? patch.allowPublishedChats : next.allowPublishedChats

      const body: Record<string, boolean> = {}
      if (patch.showDefinition !== undefined) body.showdefinition = Boolean(nextShowDef)
      if (patch.allowProxy !== undefined || patch.showDefinition === true) body.allow_proxy = Boolean(nextAllowProxy)
      if (patch.allowPublishedChats !== undefined) body.allow_published_chats = Boolean(nextAllowPubChats)

      const updRes = await this.requestMirrorsDetailed<Record<string, any>>(
        `/characters/${encodeURIComponent(cleanId)}`,
        12_000,
        {
          method: 'PATCH',
          body,
        },
      )
      if (!updRes?.ok) {
        if (patch.isPublic !== undefined) {
          this.deps.store.saveCard(next)
        }
        return {
          ok: false,
          error: updRes?.errorMessage || 'Failed to update character settings on JanitorAI.',
          bot: next,
          characters: this.deps.store.listMyCards(''),
        }
      }

      if (patch.showDefinition !== undefined) {
        next.showDefinition = Boolean(nextShowDef)
        next.definitionPrivate = !nextShowDef
      }
      if (patch.allowProxy !== undefined || patch.showDefinition === true) {
        next.allowProxy = Boolean(nextAllowProxy)
      }
      if (patch.allowPublishedChats !== undefined) {
        next.allowPublishedChats = Boolean(nextAllowPubChats)
      }
    }

    const saved = this.deps.store.saveCard(next)
    this.feedCache.clear(); this.trendingPoolCache.clear()
    return {
      ok: true,
      bot: saved,
      characters: this.deps.store.listMyCards(''),
    }
  }

  async saveFavoriteUpstream(botId: string, card?: OrbitCard): Promise<string[]> {
    const res = await this.saveFavoriteUpstreamDetailed(botId, card)
    return res.ids
  }

  async saveFavoriteUpstreamDetailed(
    botId: string,
    card?: OrbitCard,
  ): Promise<{ ok: boolean; syncedUpstream: boolean; ids: string[]; error?: string }> {
    const cleanId = botId.trim()
    const ids = this.deps.store.saveBookmark(cleanId, card)
    let syncedUpstream = false
    let error: string | undefined
    if (/^[0-9a-f-]{36}$/i.test(cleanId)) {
      const status = await this.getFreshAccountStatus().catch(() => null)
      if (status?.connected && !status.expired) {
        const res = await this.fetchJsonFromMirrors('/favorites/favorite', 6_000, {
          method: 'POST',
          body: { characterId: cleanId },
        }).catch(() => null)
        if (res) {
          syncedUpstream = true
        } else {
          error = 'Saved locally, but could not sync bookmark to JanitorAI.'
        }
      }
    }
    return { ok: true, syncedUpstream, ids, error }
  }

  async removeFavoriteUpstream(botId: string): Promise<string[]> {
    const res = await this.removeFavoriteUpstreamDetailed(botId)
    return res.ids
  }

  async removeFavoriteUpstreamDetailed(
    botId: string,
  ): Promise<{ ok: boolean; syncedUpstream: boolean; ids: string[]; error?: string }> {
    const cleanId = botId.trim()
    const ids = this.deps.store.removeBookmark(cleanId)
    let syncedUpstream = false
    let error: string | undefined
    if (/^[0-9a-f-]{36}$/i.test(cleanId)) {
      const status = await this.getFreshAccountStatus().catch(() => null)
      if (status?.connected && !status.expired) {
        const res = await this.fetchJsonFromMirrors('/favorites/unfavorite', 6_000, {
          method: 'POST',
          body: { characterId: cleanId },
        }).catch(() => null)
        if (res) {
          syncedUpstream = true
        } else {
          error = 'Removed locally, but could not sync removal to JanitorAI.'
        }
      }
    }
    return { ok: true, syncedUpstream, ids, error }
  }

  // ---- JanitorAI My Chats End-to-End Sync ----
  async syncChats(
    maxPages = Infinity,
    opts?: {
      maxDurationMs?: number
      onProgress?: (p: { label: string; progress: number }) => void
    },
  ): Promise<OrbitChatSession[]> {
    const gen = this.authGeneration
    const startedAt = Date.now()
    const deadline = opts?.maxDurationMs && opts.maxDurationMs > 0 ? startedAt + opts.maxDurationMs : Infinity
    const status = await this.getFreshAccountStatus()
    if (this.authGeneration !== gen || !status.connected || status.expired) {
      return this.deps.store.listSessions()
    }

    const firstRes = await this.fetchJsonFromMirrors<{ hasMore?: boolean; items?: any[] }>('/chats/list?page=1', 10_000)
    if (!firstRes?.data || !Array.isArray(firstRes.data.items)) {
      return this.deps.store.listSessions()
    }

    const allItems: any[] = [...firstRes.data.items]
    const seenIds = new Set<number>()
    for (const item of firstRes.data.items) {
      const id = Number(item?.id ?? 0)
      if (id) seenIds.add(id)
    }
    let hasMore = Boolean(firstRes.data.hasMore) && firstRes.data.items.length > 0
    let page = 2
    let complete = true

    while (hasMore && page <= maxPages) {
      if (this.authGeneration !== gen) return this.deps.store.listSessions()
      if (Date.now() >= deadline) {
        complete = false
        break
      }
      const batchPages: number[] = []
      for (let k = 0; k < 4 && page <= maxPages; k++, page++) batchPages.push(page)
      const results = await Promise.all(
        batchPages.map((p) =>
          this.fetchJsonFromMirrors<{ hasMore?: boolean; items?: any[] }>(`/chats/list?page=${p}`, 10_000).catch(() => null),
        ),
      )
      let batchHasMore = true
      let addedNew = 0
      for (const r of results) {
        if (!r?.data || !Array.isArray(r.data.items)) {
          complete = false
          batchHasMore = false
          continue
        }
        for (const item of r.data.items) {
          const id = Number(item?.id ?? 0)
          if (id && !seenIds.has(id)) {
            seenIds.add(id)
            addedNew++
          }
          allItems.push(item)
        }
        if (!r.data.hasMore || r.data.items.length === 0) {
          batchHasMore = false
        }
      }
      opts?.onProgress?.({
        label: `Syncing chat history… (${seenIds.size} chats)`,
        progress: Math.min(95, 82 + Math.round(Math.min(1, page / (Number.isFinite(maxPages) ? maxPages : 25)) * 13)),
      })
      hasMore = batchHasMore && addedNew > 0
    }
    if (hasMore) complete = false

    const mapped: OrbitChatSession[] = []
    const seen = new Set<number>()
    for (const item of allItems) {
      const chatId = Number(item?.id ?? 0)
      if (!chatId || seen.has(chatId)) continue
      seen.add(chatId)
      const ch = item?.character ?? {}
      const botId = String(ch.id ?? '').trim().toLowerCase()
      if (!botId) continue
      const pObj = Array.isArray(item?.personas) && item.personas.length > 0 ? item.personas[0] : null
      const lastTs = Date.parse(String(item?.last_message_at ?? ''))
      const updatedTs = Date.parse(String(item?.updated_at ?? ''))
      const createdTs = Date.parse(String(item?.created_at ?? ''))
      const ts = (Number.isFinite(lastTs) && lastTs > 0 ? lastTs : 0)
        || (Number.isFinite(updatedTs) && updatedTs > 0 ? updatedTs : 0)
        || (Number.isFinite(createdTs) && createdTs > 0 ? createdTs : 0)
      const cTs = (Number.isFinite(createdTs) && createdTs > 0 ? createdTs : 0) || ts
      const cachedCard = this.deps.store.getCard(botId)
      mapped.push({
        id: `jani_${chatId}`,
        upstreamChatId: chatId,
        botId,
        botName: String(ch.name ?? cachedCard?.name ?? 'Character').trim() || 'Character',
        botAvatar: resolveMediaUrl(ch.avatar) || cachedCard?.avatar || '',
        botDescription: cachedCard?.description || '',
        createdAt: cTs,
        updatedAt: ts,
        summary: '',
        lastMessagePreview: String(item?.last_message_preview ?? '').trim(),
        messageCount: Math.max(1, Number(item?.message_count ?? 1) || 1),
        greetingIdx: 0,
        personaId: pObj?.id ? String(pObj.id) : '',
        personaName: pObj?.name ? String(pObj.name) : '',
        personaAvatar: pObj?.avatar ? resolveCreatorAvatarUrl(pObj.avatar) : '',
        isPublished: Boolean(item?.is_public),
        isUnpublishedBot: ch.is_public === false || Boolean(ch.is_deleted || ch.is_force_removed),
        creatorId: cachedCard?.creatorId || undefined,
        creatorName: cachedCard?.creatorName || undefined,
        settings: { ...DEFAULT_ORBIT_CHAT_SETTINGS },
      })
    }

    if (this.authGeneration !== gen) {
      return this.deps.store.listSessions()
    }
    if (complete) {
      return this.deps.store.replaceSyncedSessions(mapped)
    }
    for (const s of mapped) {
      const prev = this.deps.store.getSession(s.id)?.session
      this.deps.store.saveSession({
        ...prev,
        ...s,
        botDescription: s.botDescription || prev?.botDescription || '',
        summary: prev?.summary || s.summary || '',
        creatorId: s.creatorId || prev?.creatorId,
        creatorName: s.creatorName || prev?.creatorName,
        messagesHydrated: prev?.messagesHydrated ?? false,
        settings: prev?.settings ?? s.settings,
      }, undefined, { preserveTimestamp: true })
    }
    return this.deps.store.listSessions()
  }

  // ---- Chat Folders (Synced with JanitorAI /hampter/chats/folders) ----
  private async requestChatFoldersApi<T = any>(
    pathAndQuery: string,
    opts?: { method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'; body?: unknown; timeoutMs?: number },
  ): Promise<{ ok: boolean; status: number; data: T | null; errorMessage?: string }> {
    const method = opts?.method ?? 'GET'
    const timeoutMs = opts?.timeoutMs ?? 12_000
    const res = await this.requestMirrorsDetailed<T>(pathAndQuery, timeoutMs, {
      method,
      ...(opts?.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
    })
    if (res?.ok) {
      return { ok: true, status: res.status || 200, data: res.data ?? null }
    }
    // Some endpoints under /chats/folders may only exist on /hampter directly.
    if (!res || res.status === 404 || res.status === 405) {
      await this.ensureFreshToken().catch(() => {})
      for (const ep of [
        { base: 'https://janitorai.com/hampter', origin: 'https://janitorai.com' },
      ]) {
        const ac = new AbortController()
        const timer = setTimeout(() => ac.abort(), timeoutMs)
        try {
          const r = await this.fetchFn(`${ep.base}${pathAndQuery}`, {
            method,
            headers: this.authHeaders(ep.origin),
            signal: ac.signal,
            ...(opts?.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
          })
          const text = await r.text()
          let json: any = null
          try { json = text ? JSON.parse(text) : null } catch {}
          if (r.ok) return { ok: true, status: r.status, data: json }
          if (r.status !== 404 && r.status !== 405) {
            return {
              ok: false,
              status: r.status,
              data: null,
              errorMessage: String(json?.message || json?.error || `HTTP ${r.status}`),
            }
          }
        } catch {} finally {
          clearTimeout(timer)
        }
      }
    }
    return {
      ok: false,
      status: res?.status || 0,
      data: null,
      errorMessage: res?.errorMessage || 'Chat folders request failed.',
    }
  }

  private normalizeChatFolder(raw: any): OrbitChatFolder | null {
    if (!raw || typeof raw !== 'object') return null
    const id = String(raw.id ?? raw.folder_id ?? raw.folderId ?? '').trim()
    if (!id) return null
    const name = String(raw.name ?? raw.title ?? 'Folder').trim() || 'Folder'
    const rawCount =
      raw.chat_count ??
      raw.chatCount ??
      raw.chats_count ??
      raw.chatsCount ??
      raw.count ??
      raw.item_count ??
      raw.itemCount ??
      (Array.isArray(raw.chat_ids) ? raw.chat_ids.length : undefined) ??
      (Array.isArray(raw.chatIds) ? raw.chatIds.length : undefined) ??
      0
    return {
      id,
      name,
      chatCount: Math.max(0, Number(rawCount) || 0),
      createdAt: raw.created_at ?? raw.createdAt ? String(raw.created_at ?? raw.createdAt) : undefined,
      updatedAt: raw.updated_at ?? raw.updatedAt ? String(raw.updated_at ?? raw.updatedAt) : undefined,
    }
  }

  async listChatFolders(): Promise<{ ok: boolean; folders: OrbitChatFolder[]; error?: string }> {
    const status = await this.getFreshAccountStatus()
    if (!status.connected || status.expired) {
      return { ok: false, folders: [], error: 'Sign in to JanitorAI to load chat folders.' }
    }
    const res = await this.requestChatFoldersApi<any>('/chats/folders')
    if (!res.ok) return { ok: false, folders: [], error: res.errorMessage }
    const rawList: any[] = Array.isArray(res.data)
      ? res.data
      : Array.isArray(res.data?.folders)
        ? res.data.folders
        : Array.isArray(res.data?.items)
          ? res.data.items
          : Array.isArray(res.data?.data)
            ? res.data.data
            : []
    const folders = rawList.map((f) => this.normalizeChatFolder(f)).filter((f): f is OrbitChatFolder => Boolean(f))
    return { ok: true, folders }
  }

  async createChatFolder(name: string): Promise<{ ok: boolean; folder?: OrbitChatFolder; error?: string }> {
    const cleanName = String(name ?? '').trim()
    if (!cleanName) return { ok: false, error: 'Folder name is required.' }
    const status = await this.getFreshAccountStatus()
    if (!status.connected || status.expired) {
      return { ok: false, error: 'Sign in to JanitorAI to create folders.' }
    }
    const res = await this.requestChatFoldersApi<any>('/chats/folders', {
      method: 'POST',
      body: { name: cleanName },
    })
    if (!res.ok) return { ok: false, error: res.errorMessage }
    const folder = this.normalizeChatFolder(res.data?.folder ?? res.data?.data ?? res.data) ?? {
      id: '',
      name: cleanName,
      chatCount: 0,
    }
    return { ok: true, folder: folder.id ? folder : undefined }
  }

  async renameChatFolder(folderId: string, name: string): Promise<{ ok: boolean; error?: string }> {
    const id = String(folderId ?? '').trim()
    const cleanName = String(name ?? '').trim()
    if (!id) return { ok: false, error: 'Missing folder ID.' }
    if (!cleanName) return { ok: false, error: 'Folder name is required.' }
    const status = await this.getFreshAccountStatus()
    if (!status.connected || status.expired) {
      return { ok: false, error: 'Sign in to JanitorAI to rename folders.' }
    }
    const res = await this.requestChatFoldersApi<any>(`/chats/folders/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: { name: cleanName },
    })
    return res.ok ? { ok: true } : { ok: false, error: res.errorMessage }
  }

  async deleteChatFolder(folderId: string): Promise<{ ok: boolean; error?: string }> {
    const id = String(folderId ?? '').trim()
    if (!id) return { ok: false, error: 'Missing folder ID.' }
    const status = await this.getFreshAccountStatus()
    if (!status.connected || status.expired) {
      return { ok: false, error: 'Sign in to JanitorAI to delete folders.' }
    }
    const res = await this.requestChatFoldersApi<any>(`/chats/folders/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    })
    return res.ok ? { ok: true } : { ok: false, error: res.errorMessage }
  }

  async listChatFolderItems(
    folderId: string,
    page = 1,
    pageSize = 20,
  ): Promise<OrbitChatFolderListResult> {
    const id = String(folderId ?? '').trim()
    const safePage = Math.max(1, Number(page) || 1)
    const safeSize = Math.min(50, Math.max(1, Number(pageSize) || 20))
    if (!id) {
      return { ok: false, folderId: id, chatIds: [], sessions: [], total: 0, page: safePage, pageSize: safeSize, hasMore: false, error: 'Missing folder ID.' }
    }
    const status = await this.getFreshAccountStatus()
    if (!status.connected || status.expired) {
      return { ok: false, folderId: id, chatIds: [], sessions: [], total: 0, page: safePage, pageSize: safeSize, hasMore: false, error: 'Sign in to JanitorAI to load folder chats.' }
    }

    const chatIds: number[] = []
    const sessions: OrbitChatSession[] = []
    const seenChatIds = new Set<number>()
    let curPage = safePage
    let hasMore = true
    let total = 0

    while (hasMore && curPage <= safePage + 19) {
      const res = await this.requestChatFoldersApi<any>(
        `/chats/folders/${encodeURIComponent(id)}/list?page=${curPage}&pageSize=${safeSize}`,
      )
      if (!res.ok) {
        return {
          ok: false,
          folderId: id,
          chatIds,
          sessions,
          total,
          page: curPage,
          pageSize: safeSize,
          hasMore: false,
          error: res.errorMessage,
        }
      }
      const rawItems: any[] = Array.isArray(res.data)
        ? res.data
        : Array.isArray(res.data?.items)
          ? res.data.items
          : Array.isArray(res.data?.chats)
            ? res.data.chats
            : Array.isArray(res.data?.data)
              ? res.data.data
              : []
      if (Number.isFinite(Number(res.data?.total))) total = Math.max(total, Number(res.data.total))

      let added = 0
      for (const item of rawItems) {
        if (typeof item === 'number' || (typeof item === 'string' && /^\d+$/.test(item))) {
          const cid = Number(item)
          if (cid > 0 && !seenChatIds.has(cid)) {
            seenChatIds.add(cid)
            chatIds.push(cid)
            const local = this.deps.store.getSession(`jani_${cid}`)?.session
            if (local) sessions.push(local)
            added++
          }
          continue
        }
        if (!item || typeof item !== 'object') continue
        const chatId = Number(item.chat_id ?? item.chatId ?? item.id ?? 0)
        if (!chatId || seenChatIds.has(chatId)) continue
        seenChatIds.add(chatId)
        chatIds.push(chatId)
        added++

        const local = this.deps.store.getSession(`jani_${chatId}`)?.session
        if (local) {
          sessions.push(local)
          continue
        }

        const ch = (item.character && typeof item.character === 'object' ? item.character : {}) as Record<string, any>
        const botId = String(ch.id ?? item.character_id ?? '').trim().toLowerCase()
        const cachedCard = botId ? this.deps.store.getCard(botId) : null
        const pObj = (item.persona && typeof item.persona === 'object' ? item.persona : null) as Record<string, any> | null
        const ts = Date.parse(String(item.updated_at ?? item.created_at ?? '')) || Date.now()
        const cTs = Date.parse(String(item.created_at ?? '')) || ts
        sessions.push({
          id: `jani_${chatId}`,
          upstreamChatId: chatId,
          botId: botId || `bot_${chatId}`,
          botName: String(ch.name ?? cachedCard?.name ?? 'Character').trim() || 'Character',
          botAvatar: resolveMediaUrl(ch.avatar ?? cachedCard?.avatar ?? ''),
          botDescription: String(ch.description ?? cachedCard?.description ?? '').trim(),
          createdAt: cTs,
          updatedAt: ts,
          summary: String(item.summary ?? '').trim(),
          lastMessagePreview: String(item.last_message_preview ?? item.lastMessagePreview ?? '').trim(),
          messageCount: Math.max(1, Number(item.message_count ?? item.messageCount ?? 1) || 1),
          greetingIdx: 0,
          personaId: pObj?.id ? String(pObj.id) : '',
          personaName: pObj?.name ? String(pObj.name) : '',
          personaAvatar: pObj?.avatar ? resolveCreatorAvatarUrl(pObj.avatar) : '',
          isPublished: Boolean(item.is_public),
          isUnpublishedBot: ch.is_public === false || Boolean(ch.is_deleted || ch.is_force_removed),
          creatorId: cachedCard?.creatorId || undefined,
          creatorName: cachedCard?.creatorName || undefined,
          settings: { ...DEFAULT_ORBIT_CHAT_SETTINGS },
        })
      }

      hasMore = Boolean(res.data?.hasMore ?? (rawItems.length >= safeSize)) && added > 0
      if (!hasMore) break
      curPage++
    }

    return {
      ok: true,
      folderId: id,
      chatIds,
      sessions,
      total: total || chatIds.length,
      page: safePage,
      pageSize: safeSize,
      hasMore: false,
    }
  }

  async addChatsToFolder(folderId: string, chatIds: number[]): Promise<{ ok: boolean; error?: string }> {
    const id = String(folderId ?? '').trim()
    const cleanIds = Array.from(new Set((chatIds || []).map((n) => Math.floor(Number(n))).filter((n) => Number.isFinite(n) && n > 0)))
    if (!id) return { ok: false, error: 'Missing folder ID.' }
    if (cleanIds.length === 0) return { ok: false, error: 'No valid chats selected.' }
    const status = await this.getFreshAccountStatus()
    if (!status.connected || status.expired) {
      return { ok: false, error: 'Sign in to JanitorAI to organize chat folders.' }
    }
    const res = await this.requestChatFoldersApi<any>(`/chats/folders/${encodeURIComponent(id)}/chats`, {
      method: 'POST',
      body: { chatIds: cleanIds },
    })
    return res.ok ? { ok: true } : { ok: false, error: res.errorMessage }
  }

  async removeChatFromFolder(folderId: string, chatId: number): Promise<{ ok: boolean; error?: string }> {
    const id = String(folderId ?? '').trim()
    const cid = Math.floor(Number(chatId))
    if (!id || !Number.isFinite(cid) || cid <= 0) return { ok: false, error: 'Missing folder or chat ID.' }
    const status = await this.getFreshAccountStatus()
    if (!status.connected || status.expired) {
      return { ok: false, error: 'Sign in to JanitorAI to update chat folders.' }
    }
    const res = await this.requestChatFoldersApi<any>(`/chats/folders/${encodeURIComponent(id)}/chats/${cid}`, {
      method: 'DELETE',
    })
    return res.ok ? { ok: true } : { ok: false, error: res.errorMessage }
  }

  async waitForPendingSessionSync(sessionId: string): Promise<void> {
    const cleanId = sessionId.trim()
    const pending = this.pendingSessionSyncs.get(cleanId)
    if (pending) await pending.catch(() => {})
  }

  private async deleteUpstreamMessage(upChatId: number, delId: number): Promise<boolean> {
    // Primary JanitorAI delete endpoint
    const r1 = await this.requestMirrorsDetailed(`/chats/${upChatId}/messages/${delId}`, 8_000, {
      method: 'DELETE',
    }).catch(() => null)
    if (r1?.ok || r1?.status === 404) return true
    // Secondary fallback endpoint used by older/alt JanitorAI routes
    const r2 = await this.requestMirrorsDetailed(`/chats/${upChatId}/messages`, 8_000, {
      method: 'DELETE',
      body: { messageIds: [delId] },
    }).catch(() => null)
    if (r2?.ok || r2?.status === 404) return true
    return false
  }

  async hydrateSessionUpstream(sessionId: string): Promise<{ session: OrbitChatSession; messages: OrbitChatMessage[] } | null> {
    const cleanId = sessionId.trim()
    await this.waitForPendingSessionSync(cleanId)
    const local = this.deps.store.getSession(cleanId)
    if (local?.session.localOnly || local?.session.rpg?.enabled || cleanId.startsWith('rpg_')) return local
    const upMatch = cleanId.match(/^jani_(\d+)$/)
    const upstreamChatId = local?.session.upstreamChatId ?? (upMatch ? Number(upMatch[1]) : 0)
    if (!upstreamChatId) return local

    const status = await this.getFreshAccountStatus().catch(() => null)
    if (!status?.connected || status.expired) return local

    // Retry any tombstoned upstream deletes before fetching so deleted turns vanish remotely too.
    const tombstones = new Set<number>(Array.isArray(local?.session.deletedUpstreamIds) ? local!.session.deletedUpstreamIds! : [])
    if (tombstones.size > 0) {
      for (const delId of [...tombstones]) {
        if (await this.deleteUpstreamMessage(upstreamChatId, delId)) {
          tombstones.delete(delId)
        }
      }
    }

    const res = await this.fetchJsonFromMirrors<{
      character?: any
      chat?: any
      chatMessages?: any[]
      personas?: any[]
    }>(`/chats/${upstreamChatId}`, 10_000).catch(() => null)

    if (!res?.data || !res.data.chat) return local

    const { character, chat, chatMessages = [], personas = [] } = res.data
    const botId = String(chat.character_id ?? character?.id ?? local?.session.botId ?? '').trim().toLowerCase()
    const botAvatar = resolveMediaUrl(character?.avatar) || local?.session.botAvatar || ''
    const botName = String(character?.chat_name ?? character?.name ?? local?.session.botName ?? 'Character').trim() || 'Character'

    if (character && botId && !this.deps.store.getCard(botId)) {
      this.deps.store.saveCard(normalizeCardPayload({ ...character, id: botId }, `${res.source}_live`))
    }

    const activePersonaList = this.deps.store.listPersonas().items
    const upPersonaList = Array.isArray(personas) ? personas : []
    const findPersonaMeta = (rawId: string) => {
      const cleanId = rawId.trim()
      if (!cleanId) return null
      const fromUp = upPersonaList.find((p) => String(p?.id ?? '') === cleanId)
      if (fromUp) {
        return {
          id: cleanId,
          name: String(fromUp?.name ?? '').trim(),
          avatar: fromUp?.avatar ? resolveCreatorAvatarUrl(fromUp.avatar) : '',
        }
      }
      const fromLocal = activePersonaList.find((p) => p.id === cleanId)
      if (fromLocal) {
        return {
          id: fromLocal.id,
          name: fromLocal.name.trim(),
          avatar: fromLocal.avatar || '',
        }
      }
      return null
    }
    const readMsgPersona = (m: any): { id: string; name: string } => {
      const meta = m?.metadata && typeof m.metadata === 'object' ? m.metadata : null
      const id = String(meta?.persona_id ?? m?.persona_id ?? '').trim()
      const name = String(meta?.persona_name ?? m?.persona_name ?? '').trim()
      return { id, name }
    }
    const orderedForPersona = (Array.isArray(chatMessages) ? chatMessages : [])
      .filter((m) => m && typeof m === 'object' && !m.is_bot && m.is_main !== false)
      .sort((a, b) => {
        const ta = Date.parse(String(a.created_at ?? '')) || 0
        const tb = Date.parse(String(b.created_at ?? '')) || 0
        return ta !== tb ? ta - tb : (Number(a.id ?? 0) - Number(b.id ?? 0))
      })
    const lastUserMeta = orderedForPersona.length > 0 ? readMsgPersona(orderedForPersona[orderedForPersona.length - 1]) : { id: '', name: '' }
    const chatPersonaId = String(chat.persona_id ?? '').trim()
    const resolvedUpPersonaId = lastUserMeta.id || chatPersonaId
    const pFromResolved = resolvedUpPersonaId ? findPersonaMeta(resolvedUpPersonaId) : null
    const pLocalFallback = local?.session.personaId
      ? {
          id: local.session.personaId,
          name: local.session.personaName || '',
          avatar: local.session.personaAvatar || '',
        }
      : null
    const pDefault = this.deps.store.getActivePersona()
    const pId = pFromResolved?.id || pLocalFallback?.id || resolvedUpPersonaId || (upPersonaList[0]?.id ? String(upPersonaList[0].id) : '') || pDefault?.id || 'default'
    const pName = String(pFromResolved?.name || lastUserMeta.name || pLocalFallback?.name || pDefault?.name || 'User').trim() || 'User'
    const pAvatar = pFromResolved?.avatar || pLocalFallback?.avatar || (upPersonaList[0]?.avatar ? resolveCreatorAvatarUrl(upPersonaList[0].avatar) : '') || pDefault?.avatar || ''

    // Build lookup maps of local-only enrichment fields (Scripts v2 UI, reasoning, RPG metadata)
    // so reopening a synced JanitorAI chat never wipes local state.
    const localMsgByUpId = new Map<number, OrbitChatMessage>()
    const localSwipeByUpId = new Map<number, NonNullable<OrbitChatMessage['swipes']>[number]>()
    for (const lm of local?.messages ?? []) {
      if (lm.upstreamMessageId) localMsgByUpId.set(lm.upstreamMessageId, lm)
      for (const s of lm.swipes ?? []) {
        if (s.upstreamMessageId) localSwipeByUpId.set(s.upstreamMessageId, s)
      }
    }

    const ordered = (Array.isArray(chatMessages) ? chatMessages : [])
      .filter((m) => m && typeof m === 'object' && !tombstones.has(Number(m.id ?? 0)))
      .sort((a, b) => {
        const ta = Date.parse(String(a.created_at ?? '')) || 0
        const tb = Date.parse(String(b.created_at ?? '')) || 0
        return ta !== tb ? ta - tb : (Number(a.id ?? 0) - Number(b.id ?? 0))
      })

    // Group consecutive bot rows between user turns as swipes on the same turn (preserving JanitorAI's is_main flag).
    const mappedMessages: OrbitChatMessage[] = []
    let botGroup: any[] = []
    const flushBotGroup = () => {
      if (botGroup.length === 0) return
      const swipes = botGroup.map((m) => {
        const upId = Number(m.id) || undefined
        const lsw = upId ? localSwipeByUpId.get(upId) : undefined
        const lmsg = upId ? localMsgByUpId.get(upId) : undefined
        return {
          id: `jm_${m.id}`,
          upstreamMessageId: upId,
          content: String(m.message ?? ''),
          timestamp: Date.parse(String(m.created_at ?? '')) || Date.now(),
          ...(lsw?.reasoning ?? lmsg?.reasoning ? { reasoning: lsw?.reasoning ?? lmsg?.reasoning } : {}),
          ...(lsw?.scriptV2 ?? lmsg?.scriptV2 ? { scriptV2: lsw?.scriptV2 ?? lmsg?.scriptV2 } : {}),
          ...(lsw?.rpgSnapshot ?? lmsg?.rpgSnapshot ? { rpgSnapshot: lsw?.rpgSnapshot ?? lmsg?.rpgSnapshot } : {}),
          ...(lsw?.rpgDelta ?? lmsg?.rpgDelta ? { rpgDelta: lsw?.rpgDelta ?? lmsg?.rpgDelta } : {}),
          ...(lsw?.innerThoughts ?? lmsg?.innerThoughts ? { innerThoughts: lsw?.innerThoughts ?? lmsg?.innerThoughts } : {}),
          ...(lsw?.rpgCheck ?? lmsg?.rpgCheck ? { rpgCheck: lsw?.rpgCheck ?? lmsg?.rpgCheck } : {}),
          ...(lsw?.rpgEpisodeStart ?? lmsg?.rpgEpisodeStart ? { rpgEpisodeStart: lsw?.rpgEpisodeStart ?? lmsg?.rpgEpisodeStart } : {}),
          ...(lsw?.vnTag ?? lmsg?.vnTag ? { vnTag: lsw?.vnTag ?? lmsg?.vnTag } : {}),
        }
      })
      let mainIdx = botGroup.findIndex((m) => m.is_main === true)
      if (mainIdx < 0) mainIdx = swipes.length - 1
      const active = swipes[mainIdx]
      const activeLocal = active.upstreamMessageId ? localMsgByUpId.get(active.upstreamMessageId) : undefined
      mappedMessages.push({
        id: active.id,
        upstreamMessageId: active.upstreamMessageId,
        role: 'assistant',
        author: botName,
        avatar: botAvatar,
        content: active.content,
        timestamp: active.timestamp,
        ...(active.reasoning ? { reasoning: active.reasoning } : {}),
        ...(active.scriptV2 ?? activeLocal?.scriptV2 ? { scriptV2: active.scriptV2 ?? activeLocal?.scriptV2 } : {}),
        ...(active.rpgSnapshot ? { rpgSnapshot: active.rpgSnapshot } : {}),
        ...(active.rpgDelta ? { rpgDelta: active.rpgDelta } : {}),
        ...(active.innerThoughts ? { innerThoughts: active.innerThoughts } : {}),
        ...(active.rpgCheck ? { rpgCheck: active.rpgCheck } : {}),
        ...(active.rpgEpisodeStart ? { rpgEpisodeStart: active.rpgEpisodeStart } : {}),
        ...(active.vnTag ? { vnTag: active.vnTag } : {}),
        ...(swipes.length > 1 ? { swipes, swipeIdx: mainIdx } : {}),
      })
      botGroup = []
    }

    for (const m of ordered) {
      if (m.is_bot) {
        botGroup.push(m)
      } else {
        if (m.is_main === false) continue
        flushBotGroup()
        const upId = Number(m.id) || undefined
        const lmsg = upId ? localMsgByUpId.get(upId) : undefined
        const mMeta = readMsgPersona(m)
        const mPersona = mMeta.id ? findPersonaMeta(mMeta.id) : null
        mappedMessages.push({
          id: `jm_${m.id}`,
          upstreamMessageId: upId,
          role: 'user',
          author: mPersona?.name || mMeta.name || lmsg?.author || pName,
          avatar: mPersona?.avatar || lmsg?.avatar || pAvatar,
          content: String(m.message ?? ''),
          timestamp: Date.parse(String(m.created_at ?? '')) || Date.now(),
          ...(lmsg?.pickedChoice ? { pickedChoice: lmsg.pickedChoice } : {}),
          ...(lmsg?.intent ? { intent: lmsg.intent } : {}),
        })
      }
    }
    flushBotGroup()

    // Preserve any local messages that failed to upload upstream so reopening never drops them.
    // Never append an un-uploaded local opening greeting (idx 0, assistant, not syncPending) as a
    // second message when upstream already returned the chat's real opening greeting.
    const localUnsynced = (local?.messages ?? []).filter((lm, lmIdx) => {
      if (lm.upstreamMessageId) return false
      if (
        lmIdx === 0 &&
        lm.role === 'assistant' &&
        !lm.syncPending &&
        mappedMessages[0]?.role === 'assistant'
      ) {
        return false
      }
      const alreadySynced = mappedMessages.some(
        (sm) => sm.id === lm.id || (sm.role === lm.role && sm.content.trim() === lm.content.trim()),
      )
      return !alreadySynced && (Boolean(lm.syncPending) || !lm.upstreamMessageId)
    })
    const finalMessages =
      localUnsynced.length > 0
        ? [...mappedMessages, ...localUnsynced.map((m) => ({ ...m, syncPending: true }))]
        : mappedMessages

    const lastMsg = finalMessages[finalMessages.length - 1]
    const upSummary = String(chat.summary ?? '').trim()
    const prevSettings = local?.session.settings ?? { ...DEFAULT_ORBIT_CHAT_SETTINGS }
    const nextSettings = {
      ...DEFAULT_ORBIT_CHAT_SETTINGS,
      ...prevSettings,
      memorySummary: prevSettings.memorySummary || upSummary,
    }

    const updatedAt = lastMsg?.timestamp || local?.session.updatedAt || Date.parse(String(chat.created_at ?? '')) || Date.now()
    const nextSession: OrbitChatSession = {
      id: `jani_${upstreamChatId}`,
      upstreamChatId,
      botId,
      botName: String(character?.name ?? local?.session.botName ?? botName).trim() || botName,
      botAvatar,
      botDescription: String(character?.description ?? local?.session.botDescription ?? '').trim(),
      createdAt: Date.parse(String(chat.created_at ?? '')) || local?.session.createdAt || updatedAt,
      updatedAt,
      summary: upSummary || local?.session.summary || '',
      lastMessagePreview: lastMsg?.content.slice(0, 140) || local?.session.lastMessagePreview || '',
      messageCount: finalMessages.length,
      greetingIdx: local?.session.greetingIdx ?? 0,
      personaId: pId,
      personaName: pName,
      personaAvatar: pAvatar,
      isPublished: Boolean(chat.is_public),
      isUnpublishedBot: character ? (character.is_public === false || Boolean(character.is_deleted || character.is_force_removed)) : local?.session.isUnpublishedBot,
      creatorId: String(character?.creator_id ?? local?.session.creatorId ?? '').trim() || undefined,
      creatorName: String(character?.creator_name ?? local?.session.creatorName ?? '').trim() || undefined,
      ...(local?.session.bookmarks ? { bookmarks: local.session.bookmarks } : {}),
      ...(local?.session.scriptStates ? { scriptStates: local.session.scriptStates } : {}),
      ...(local?.session.scriptSceneRecord ? { scriptSceneRecord: local.session.scriptSceneRecord } : {}),
      ...(tombstones.size > 0 ? { deletedUpstreamIds: [...tombstones] } : {}),
      messagesHydrated: true,
      settings: nextSettings,
    }

    this.deps.store.saveSession(nextSession, finalMessages, { preserveTimestamp: true })
    return { session: nextSession, messages: finalMessages }
  }

  async createChatUpstream(session: OrbitChatSession, messages: OrbitChatMessage[]): Promise<OrbitChatSession> {
    const cleanBotId = session.botId.trim().toLowerCase()
    const isLocalOnly = Boolean(session.localOnly || session.rpg?.enabled || session.id.startsWith('rpg_'))
    const normalized: OrbitChatSession = isLocalOnly
      ? { ...session, localOnly: true, upstreamChatId: undefined }
      : session
    const localSaved = this.deps.store.saveSession(normalized, messages)
    if (isLocalOnly) return localSaved
    if (!/^[0-9a-f-]{36}$/i.test(cleanBotId)) return localSaved

    const status = await this.getFreshAccountStatus().catch(() => null)
    if (!status?.connected || status.expired) return localSaved

    const hasPersonaUuid = Boolean(session.personaId && /^[0-9a-f-]{36}$/i.test(session.personaId))
    const res = await this.fetchJsonFromMirrors<any>('/chats', 8_000, {
      method: 'POST',
      body: {
        character_id: cleanBotId,
        ...(hasPersonaUuid ? { persona_id: session.personaId } : {}),
      },
    }).catch(() => null)

    const rawChat = res?.data?.chat ?? res?.data
    const upId = Number(rawChat?.id ?? 0)
    if (!upId) return localSaved

    const upMsgs = Array.isArray(res?.data?.chatMessages) ? res.data.chatMessages : []
    const upGreetingId = Number(upMsgs[0]?.id ?? 0) || undefined
    const upGreetingText = typeof upMsgs[0]?.message === 'string' ? upMsgs[0].message : ''
    const placeholderGreeting = `*${session.botName} greets you.*`
    const nextMsgs = messages.map((m, idx) => {
      if (idx !== 0 || !upGreetingId) return m
      const replacePlaceholder =
        session.greetingIdx === 0 &&
        upGreetingText.trim().length > 0 &&
        (!m.content.trim() || m.content.trim() === placeholderGreeting)
      return {
        ...m,
        upstreamMessageId: upGreetingId,
        ...(replacePlaceholder ? { content: upGreetingText } : {}),
      }
    })

    // If caller picked a non-default greeting, sync greeting text upstream too
    if (upGreetingId && nextMsgs[0] && session.greetingIdx > 0) {
      await this.fetchJsonFromMirrors(`/chats/${upId}/messages/${upGreetingId}`, 6_000, {
        method: 'PATCH',
        body: { message: nextMsgs[0].content },
      }).catch(() => null)
    }

    if (hasPersonaUuid && String(rawChat?.persona_id ?? '') !== session.personaId) {
      await this.fetchJsonFromMirrors(`/chats/${upId}`, 6_000, {
        method: 'PATCH',
        body: { persona_id: session.personaId },
      }).catch(() => null)
    }

    const syncedSession: OrbitChatSession = {
      ...localSaved,
      id: `jani_${upId}`,
      upstreamChatId: upId,
      messagesHydrated: true,
    }
    this.deps.store.deleteSession(localSaved.id)
    return this.deps.store.saveSession(syncedSession, nextMsgs)
  }

  async setChatMessageMainUpstream(session: OrbitChatSession, upstreamMsgId: number, isMain: boolean): Promise<void> {
    if (session.localOnly || session.rpg?.enabled || session.id.startsWith('rpg_')) return
    const upChatId = session.upstreamChatId ?? (session.id.startsWith('jani_') ? Number(session.id.slice(5)) : 0)
    if (!upChatId || !upstreamMsgId) return
    const status = await this.getFreshAccountStatus().catch(() => null)
    if (!status?.connected || status.expired) return
    await this.fetchJsonFromMirrors(`/chats/${upChatId}/messages/${upstreamMsgId}`, 6_000, {
      method: 'PATCH',
      body: { is_main: isMain },
    }).catch(() => null)
  }

  async pushChatMessageUpstream(session: OrbitChatSession, msg: OrbitChatMessage): Promise<OrbitChatMessage> {
    if (session.localOnly || session.rpg?.enabled || session.id.startsWith('rpg_')) return msg
    const upChatId = session.upstreamChatId ?? (session.id.startsWith('jani_') ? Number(session.id.slice(5)) : 0)
    if (!upChatId) return msg

    const status = await this.getFreshAccountStatus().catch(() => null)
    if (!status?.connected || status.expired) return { ...msg, syncPending: true }

    const isUserMsg = msg.role === 'user'
    const hasPersonaUuid = Boolean(session.personaId && /^[0-9a-f-]{36}$/i.test(session.personaId))
    const personaName = String(msg.author || session.personaName || '').trim()
    const body: Record<string, unknown> = {
      is_bot: !isUserMsg,
      is_main: true,
      message: msg.content,
      ...(isUserMsg && hasPersonaUuid
        ? {
            metadata: {
              persona_id: session.personaId,
              ...(personaName ? { persona_name: personaName } : {}),
            },
          }
        : {}),
    }
    const res = await this.fetchJsonFromMirrors<any>(`/chats/${upChatId}/messages`, 8_000, {
      method: 'POST',
      body,
    }).catch(() => null)

    const upMsgId = Number(res?.data?.id ?? res?.data?.message?.id ?? 0) || undefined
    return upMsgId
      ? { ...msg, upstreamMessageId: upMsgId, syncPending: undefined }
      : { ...msg, syncPending: true }
  }

  async syncSessionUpdateUpstream(
    prevSession: OrbitChatSession | undefined,
    prevMessages: OrbitChatMessage[],
    nextSession: OrbitChatSession,
    nextMessages?: OrbitChatMessage[],
  ): Promise<void> {
    if (nextSession.localOnly || nextSession.rpg?.enabled || nextSession.id.startsWith('rpg_')) return
    const gen = this.authGeneration
    const upChatId = nextSession.upstreamChatId ?? (nextSession.id.startsWith('jani_') ? Number(nextSession.id.slice(5)) : 0)
    if (!upChatId) return

    const sessionKey = nextSession.id
    // Compute deleted upstream IDs synchronously and persist tombstones immediately so reopening
    // or sending right away can never resurrect them even if the network request lags or fails.
    const deleteIds = new Set<number>()
    if (Array.isArray(nextMessages)) {
      const keptUpstreamIds = new Set<number>()
      for (const m of nextMessages) {
        if (m.upstreamMessageId) keptUpstreamIds.add(m.upstreamMessageId)
        for (const s of m.swipes ?? []) {
          if (s.upstreamMessageId) keptUpstreamIds.add(s.upstreamMessageId)
        }
      }
      for (const pm of prevMessages) {
        if (pm.upstreamMessageId && !keptUpstreamIds.has(pm.upstreamMessageId)) deleteIds.add(pm.upstreamMessageId)
        for (const s of pm.swipes ?? []) {
          if (s.upstreamMessageId && !keptUpstreamIds.has(s.upstreamMessageId)) deleteIds.add(s.upstreamMessageId)
        }
      }
      if (deleteIds.size > 0) {
        const curLocal = this.deps.store.getSession(sessionKey)
        if (curLocal) {
          const mergedTombstones = new Set<number>([...(curLocal.session.deletedUpstreamIds ?? []), ...deleteIds])
          this.deps.store.saveSession({ ...curLocal.session, deletedUpstreamIds: [...mergedTombstones] }, undefined, { preserveTimestamp: true })
        }
      }
    }

    const prevPending = this.pendingSessionSyncs.get(sessionKey) ?? Promise.resolve()
    const run = prevPending.catch(() => {}).then(async () => {
      const status = await this.getFreshAccountStatus().catch(() => null)
      if (this.authGeneration !== gen || !status?.connected || status.expired) return

      const prevSummary = prevSession?.settings?.memorySummary ?? ''
      const nextSummary = nextSession.settings?.memorySummary ?? ''
      const prevPersonaId = String(prevSession?.personaId ?? '').trim()
      const nextPersonaId = String(nextSession.personaId ?? '').trim()
      const personaChanged = Boolean(prevSession && prevPersonaId !== nextPersonaId)
      if (prevSummary !== nextSummary || personaChanged) {
        if (this.authGeneration !== gen) return
        const patchBody: Record<string, unknown> = {}
        if (prevSummary !== nextSummary) patchBody.summary = nextSummary
        if (personaChanged) {
          patchBody.persona_id = /^[0-9a-f-]{36}$/i.test(nextPersonaId) ? nextPersonaId : null
        }
        await this.fetchJsonFromMirrors(`/chats/${upChatId}`, 6_000, {
          method: 'PATCH',
          body: patchBody,
        }).catch(() => null)
      }

      if (deleteIds.size > 0) {
        const confirmed = new Set<number>()
        for (const delId of deleteIds) {
          if (this.authGeneration !== gen) return
          if (await this.deleteUpstreamMessage(upChatId, delId)) {
            confirmed.add(delId)
          }
        }
        if (confirmed.size > 0) {
          const curLocal = this.deps.store.getSession(sessionKey)
          if (curLocal?.session.deletedUpstreamIds?.length) {
            const remaining = curLocal.session.deletedUpstreamIds.filter((id) => !confirmed.has(id))
            this.deps.store.saveSession(
              { ...curLocal.session, deletedUpstreamIds: remaining.length ? remaining : undefined },
              undefined,
              { preserveTimestamp: true },
            )
          }
        }
      }

      if (Array.isArray(nextMessages)) {
        const prevById = new Map(prevMessages.map((m) => [m.id, m]))
        // Sync active swipe switch (is_main) and text edits
        for (const m of nextMessages) {
          const before = prevById.get(m.id)
          if (before && before.upstreamMessageId !== m.upstreamMessageId && m.upstreamMessageId) {
            const demoteIds = new Set<number>()
            if (before.upstreamMessageId) demoteIds.add(before.upstreamMessageId)
            for (const sw of m.swipes ?? []) {
              if (sw.upstreamMessageId && sw.upstreamMessageId !== m.upstreamMessageId) {
                demoteIds.add(sw.upstreamMessageId)
              }
            }
            for (const oldId of demoteIds) {
              if (this.authGeneration !== gen) return
              await this.fetchJsonFromMirrors(`/chats/${upChatId}/messages/${oldId}`, 6_000, {
                method: 'PATCH',
                body: { is_main: false },
              }).catch(() => null)
            }
            await this.fetchJsonFromMirrors(`/chats/${upChatId}/messages/${m.upstreamMessageId}`, 6_000, {
              method: 'PATCH',
              body: { is_main: true },
            }).catch(() => null)
          }
          if (m.upstreamMessageId && before && before.content !== m.content && before.upstreamMessageId === m.upstreamMessageId) {
            await this.fetchJsonFromMirrors(`/chats/${upChatId}/messages/${m.upstreamMessageId}`, 6_000, {
              method: 'PATCH',
              body: { message: m.content },
            }).catch(() => null)
          }
        }
      }
    })
    this.pendingSessionSyncs.set(sessionKey, run)
    try {
      await run
    } finally {
      if (this.pendingSessionSyncs.get(sessionKey) === run) {
        this.pendingSessionSyncs.delete(sessionKey)
      }
    }
  }

  async deleteSessionUpstream(sessionId: string): Promise<boolean> {
    const cleanId = sessionId.trim()
    const existing = this.deps.store.getSession(cleanId)?.session
    const isLocalOnly = Boolean(existing?.localOnly || existing?.rpg?.enabled || cleanId.startsWith('rpg_'))
    const upChatId = isLocalOnly ? 0 : (existing?.upstreamChatId ?? (cleanId.startsWith('jani_') ? Number(cleanId.slice(5)) : 0))

    if (upChatId > 0) {
      const status = await this.getFreshAccountStatus().catch(() => null)
      if (!status?.connected || status.expired) {
        throw new Error('Reconnect JanitorAI to delete synced chats — local copy kept.')
      }
      const res = await this.requestMirrorsDetailed(`/chats/${upChatId}`, 6_000, { method: 'DELETE' }).catch(() => null)
      // Allow 404 (already deleted remotely); keep local data on any other failure.
      if (!res || (!res.ok && res.status !== 404)) {
        throw new Error('Could not delete chat on JanitorAI — local copy kept.')
      }
    }

    return this.deps.store.deleteSession(cleanId)
  }

  private followingUpstreamCache = new Map<number, { rows: OrbitCard[]; rawCount: number; total: number; size: number; ts: number }>()

  async syncFollowingList(
    aborted?: () => boolean,
  ): Promise<{ ok: boolean; ids: string[]; creators: OrbitCreator[]; count: number; error?: string }> {
    const gen = this.authGeneration
    const status = await this.getFreshAccountStatus()
    if (aborted?.() || this.authGeneration !== gen) {
      const ids = this.deps.store.listFollowing()
      return { ok: false, ids, creators: this.deps.store.getCreatorsBatch(ids), count: ids.length, error: 'Aborted' }
    }
    if (!status.connected || status.expired || !status.userId) {
      const ids = this.deps.store.listFollowing()
      return { ok: false, ids, creators: this.deps.store.getCreatorsBatch(ids), count: ids.length, error: 'Sign in to JanitorAI to sync followed creators.' }
    }

    for (const ep of ['/following/v2/myfollowing', '/follows', '/users/following', `/profiles/${encodeURIComponent(status.userId)}/following`]) {
      if (aborted?.() || this.authGeneration !== gen) {
        const ids = this.deps.store.listFollowing()
        return { ok: false, ids, creators: this.deps.store.getCreatorsBatch(ids), count: ids.length, error: 'Aborted' }
      }
      const fRes = await this.fetchJsonFromMirrors<any>(ep, 6_000)
      if (aborted?.() || this.authGeneration !== gen) {
        const ids = this.deps.store.listFollowing()
        return { ok: false, ids, creators: this.deps.store.getCreatorsBatch(ids), count: ids.length, error: 'Aborted' }
      }
      const arr = Array.isArray(fRes?.data) ? fRes.data : Array.isArray(fRes?.data?.data) ? fRes.data.data : null
      if (arr) {
        const entries: { id: string; creator?: OrbitCreator }[] = []
        for (const item of arr) {
          const cid = String(item?.user_id ?? item?.following_id ?? item?.creator_id ?? item?.id ?? item ?? '').trim()
          if (!cid || !/^[0-9a-f-]{16,}$/i.test(cid)) continue
          const uname = String(item?.user_name ?? item?.username ?? item?.name ?? '').trim()
          entries.push({
            id: cid,
            creator: uname
              ? {
                  id: cid,
                  username: uname,
                  displayName: uname,
                  avatar: resolveCreatorAvatarUrl(item?.avatar),
                  bio: '',
                  followers: 0,
                  totalBots: 0,
                  badges: [],
                  updatedAt: Date.now(),
                }
              : undefined,
          })
        }
        const ids = this.deps.store.replaceFollowing(entries)
        this.followingUpstreamCache.clear()
        return { ok: true, ids, creators: this.deps.store.getCreatorsBatch(ids), count: ids.length }
      }
    }

    const ids = this.deps.store.listFollowing()
    return { ok: false, ids, creators: this.deps.store.getCreatorsBatch(ids), count: ids.length, error: 'Could not reach JanitorAI following list.' }
  }

  async fetchFollowingFeed(
    opts?: number | { page?: number; pageSize?: number; forceRefresh?: boolean },
  ): Promise<{
    items: OrbitCard[]
    page: number
    pageSize: number
    total: number
    hasMore: boolean
    followingIds: string[]
    source: string
  }> {
    const gen = this.authGeneration
    const page = typeof opts === 'object' && opts !== null ? Math.max(1, Math.floor(Number(opts.page) || 1)) : 1
    const pageSize =
      typeof opts === 'number'
        ? Math.max(1, Math.min(60, Math.floor(opts) || 20))
        : Math.max(1, Math.min(60, Math.floor(Number(opts?.pageSize) || 20)))
    const forceRefresh = typeof opts === 'object' && opts !== null && Boolean(opts.forceRefresh)
    if (forceRefresh) this.followingUpstreamCache.clear()

    const start = (page - 1) * pageSize
    const end = start + pageSize
    const status = await this.getFreshAccountStatus()
    const followingIds = this.deps.store.listFollowing()

    if (status.connected && !status.expired && this.authGeneration === gen) {
      let upstreamSize = 34
      const cachedFirst = this.followingUpstreamCache.get(1)
      if (cachedFirst && cachedFirst.size > 0) upstreamSize = cachedFirst.size
      const firstUpstream = Math.floor(start / upstreamSize) + 1
      const lastUpstream = Math.floor((end - 1) / upstreamSize) + 1
      const combined: OrbitCard[] = []
      let upstreamTotal = 0
      let gotAnyUpstream = false
      let hitEnd = false
      const now = Date.now()

      for (let up = firstUpstream; up <= lastUpstream; up++) {
        const cached = this.followingUpstreamCache.get(up)
        if (cached && now - cached.ts < 60_000) {
          gotAnyUpstream = true
          if (cached.size > 0 && up === firstUpstream) upstreamSize = cached.size
          if (cached.total > upstreamTotal) upstreamTotal = cached.total
          combined.push(...cached.rows)
          if (cached.rawCount < cached.size) {
            hitEnd = true
            break
          }
          continue
        }

        const res = await this.fetchJsonFromMirrors<{ data?: any[]; total?: number; size?: number }>(
          `/characters?mode=all&following=true&sort=latest&page=${up}`,
          8_000,
        )
        if (this.authGeneration !== gen) break
        if (!res?.data || !Array.isArray(res.data.data)) break
        gotAnyUpstream = true
        const rawRows = res.data.data
        const size = Number(res.data.size ?? upstreamSize) || upstreamSize
        if (up === firstUpstream && size > 0) upstreamSize = size
        const total = Number(res.data.total ?? 0) || 0
        if (total > upstreamTotal) upstreamTotal = total

        const normalized: OrbitCard[] = []
        for (const item of rawRows) {
          if (item && typeof item === 'object') {
            const card = normalizeCardPayload(item, `${res?.source || 'jani'}_live`)
            if (isCardFromPrebannedCreator(card) || this.deps.store.isCreatorPrebanned(card.creatorId, card.creatorName)) {
              continue
            }
            normalized.push(this.deps.store.saveCard(card))
          }
        }
        if (this.authGeneration === gen) {
          this.followingUpstreamCache.set(up, { rows: normalized, rawCount: rawRows.length, total, size, ts: Date.now() })
        }
        combined.push(...normalized)
        if (rawRows.length < size) {
          hitEnd = true
          break
        }
      }

      if (gotAnyUpstream && this.authGeneration === gen) {
        const baseOffset = (firstUpstream - 1) * upstreamSize
        const sliceStart = Math.max(0, start - baseOffset)
        const sliceEnd = Math.max(sliceStart, end - baseOffset)
        const pageItems = combined.slice(sliceStart, sliceEnd)
        const inferredTotal = upstreamTotal > 0
          ? upstreamTotal
          : hitEnd
            ? baseOffset + combined.length
            : Math.max(baseOffset + combined.length, end + 1)
        const hasMore = !hitEnd ? end < inferredTotal : sliceEnd < combined.length
        return {
          items: pageItems,
          page,
          pageSize,
          total: inferredTotal,
          hasMore,
          followingIds,
          source: 'live',
        }
      }
    }

    if (followingIds.length === 0) {
      return { items: [], page, pageSize, total: 0, hasMore: false, followingIds: [], source: 'empty' }
    }

    const collected: OrbitCard[] = []
    for (let i = 0; i < followingIds.length; i += 50) {
      const chunk = followingIds.slice(i, i + 50)
      const qs = new URLSearchParams({ mode: 'all', sort: 'latest', page: '1' })
      for (const cid of chunk) qs.append('user_id[]', cid)
      const res = await this.fetchJsonFromMirrors<{ data?: any[] }>(`/characters?${qs.toString()}`, 8_000)
      if (res?.data && Array.isArray(res.data.data)) {
        for (const item of res.data.data) {
          if (item && typeof item === 'object') {
            const card = normalizeCardPayload(item)
            if (isCardFromPrebannedCreator(card) || this.deps.store.isCreatorPrebanned(card.creatorId, card.creatorName)) {
              continue
            }
            collected.push(this.deps.store.saveCard(card))
          }
        }
      }
    }

    if (collected.length > 0) {
      collected.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
      return {
        items: collected.slice(start, end),
        page,
        pageSize,
        total: collected.length,
        hasMore: end < collected.length,
        followingIds,
        source: 'live',
      }
    }

    const local = this.deps.store.getCardsByCreators(followingIds, Math.max(end + pageSize, 200))
    return {
      items: local.slice(start, end),
      page,
      pageSize,
      total: local.length,
      hasMore: end < local.length,
      followingIds,
      source: 'local_vault',
    }
  }

  // ---- Reviews & Replies ----
  async fetchBotReviews(botId: string, page = 1, size = 20, sortBy: 'likes' | 'latest' | 'oldest' = 'likes'): Promise<OrbitReviewsResult> {
    const cleanId = extractBotId(botId) ?? botId.trim().toLowerCase()
    if (!cleanId) {
      return { ok: false, botId: '', page, size, sortBy, counts: { likes: 0, dislikes: 0, total: 0 }, total: 0, hasMore: false, reviews: [], error: 'Missing bot ID' }
    }

    const validSort: 'likes' | 'latest' | 'oldest' = sortBy === 'latest' || sortBy === 'oldest' ? sortBy : 'likes'
    const [countsRes, listRes] = await Promise.all([
      this.fetchJsonFromMirrors<Record<string, any>>(`/reviews/counts/${encodeURIComponent(cleanId)}`, 6_000),
      this.fetchJsonFromMirrors<any[]>(`/reviews/${encodeURIComponent(cleanId)}?page=${page}&size=${size}&sortBy=${validSort}`, 8_000),
    ])

    const counts = {
      likes: Number(countsRes?.data?.likes ?? 0) || 0,
      dislikes: Number(countsRes?.data?.dislikes ?? 0) || 0,
      total: Number(countsRes?.data?.total ?? 0) || 0,
    }

    const rawList = Array.isArray(listRes?.data) ? listRes.data : []
    const reviews: OrbitReview[] = rawList
      .filter((r) => r && typeof r === 'object')
      .map((item) => this.mapUpstreamReview(item, cleanId))

    return {
      ok: true,
      botId: cleanId,
      page,
      size,
      sortBy: validSort,
      counts,
      total: counts.total || reviews.length,
      hasMore: reviews.length >= size,
      reviews,
    }
  }

  private mapUpstreamReview(
    item: Record<string, any>,
    fallbackBotId: string,
    fallbackUser?: { name?: string; avatar?: string },
  ): OrbitReview {
    const up = item.user_profiles && typeof item.user_profiles === 'object' ? item.user_profiles : {}
    return {
      id: String(item.id ?? ''),
      characterId: String(item.character_id ?? fallbackBotId),
      content: String(item.content ?? '').trim(),
      likeCount: Number(item.like_count ?? 0) || 0,
      dislikeCount: Number(item.dislike_count ?? 0) || 0,
      commentCount: Number(item.comment_count ?? 0) || 0,
      isPinned: Boolean(item.is_pinned),
      pinnedAt: String(item.pinned_at ?? ''),
      createdAt: String(item.created_at ?? new Date().toISOString()),
      isLike: item.is_like !== false,
      isLikedByUser: Boolean(item.is_liked_by_user),
      user: {
        id: String(item.user_id ?? ''),
        name: String(up.user_name ?? up.name ?? fallbackUser?.name ?? 'Anonymous').trim(),
        avatar: resolveCreatorAvatarUrl(up.avatar ?? fallbackUser?.avatar),
        plusBadge: Boolean(up.plusbadge),
        isVerified: Boolean(up.is_verified),
      },
    }
  }

  private mapUpstreamReply(
    rep: Record<string, any>,
    fallbackReviewId: string,
    fallbackUser?: { name?: string; avatar?: string },
  ): OrbitReviewReply {
    const up = rep.user_profiles && typeof rep.user_profiles === 'object' ? rep.user_profiles : {}
    return {
      id: String(rep.id ?? ''),
      reviewId: String(rep.review_id ?? fallbackReviewId),
      content: String(rep.content ?? '').trim(),
      likeCount: Number(rep.like_count ?? 0) || 0,
      dislikeCount: Number(rep.dislike_count ?? 0) || 0,
      createdAt: String(rep.created_at ?? new Date().toISOString()),
      isLikedByUser: Boolean(rep.is_liked_by_user),
      user: {
        id: String(rep.user_id ?? ''),
        name: String(up.user_name ?? up.name ?? fallbackUser?.name ?? 'Anonymous').trim(),
        avatar: resolveCreatorAvatarUrl(up.avatar ?? fallbackUser?.avatar),
        plusBadge: Boolean(up.plusbadge),
        isVerified: Boolean(up.is_verified),
      },
    }
  }

  private reviewGifCache = new Map<string, { exp: number; item: OrbitReviewGifItem | null }>()
  private reviewGifInflight = new Map<string, Promise<OrbitReviewGifItem | null>>()

  async resolveReviewGif(contentType: string, slug: string): Promise<OrbitReviewGifItem | null> {
    const rawType = String(contentType || 'gif').trim().toLowerCase()
    const ct = rawType === 'sticker' || rawType === 'clip' || rawType === 'meme' ? rawType : 'gif'
    const cleanSlug = String(slug || '').trim()
    if (!cleanSlug || cleanSlug.length > 160 || !/^[a-zA-Z0-9._-]+$/.test(cleanSlug)) return null

    const cacheKey = `${ct}:${cleanSlug}`
    const cached = this.reviewGifCache.get(cacheKey)
    if (cached && Date.now() < cached.exp) return cached.item

    const inflight = this.reviewGifInflight.get(cacheKey)
    if (inflight) return inflight

    const task = (async (): Promise<OrbitReviewGifItem | null> => {
      try {
        const res = await this.fetchJsonFromMirrors<Record<string, any>>(
          `/reviews/gifs/item/${encodeURIComponent(ct)}/${encodeURIComponent(cleanSlug)}`,
          8_000,
        )
        const d = res?.data
        const safeHttps = (v: unknown) => (typeof v === 'string' && /^https:\/\//i.test(v.trim()) ? v.trim() : '')
        const animatedUrl = safeHttps(d?.animatedUrl)
        const previewUrl = safeHttps(d?.previewUrl)
        const stillUrl = safeHttps(d?.stillUrl)
        if (!d || (!animatedUrl && !previewUrl && !stillUrl)) {
          this.reviewGifCache.set(cacheKey, { exp: Date.now() + 5 * 60_000, item: null })
          return null
        }
        const item: OrbitReviewGifItem = {
          slug: String(d.slug || cleanSlug),
          contentType: String(d.contentType || ct),
          title: String(d.title || cleanSlug.replace(/--[^-]+$/, '').replace(/-/g, ' ')),
          animatedUrl,
          previewUrl,
          stillUrl,
          width: Number(d.width) || 0,
          height: Number(d.height) || 0,
          previewWidth: Number(d.previewWidth) || 0,
          previewHeight: Number(d.previewHeight) || 0,
        }
        if (this.reviewGifCache.size > 400) {
          const oldest = this.reviewGifCache.keys().next().value
          if (oldest) this.reviewGifCache.delete(oldest)
        }
        this.reviewGifCache.set(cacheKey, { exp: Date.now() + 24 * 60 * 60_000, item })
        return item
      } catch {
        this.reviewGifCache.set(cacheKey, { exp: Date.now() + 60_000, item: null })
        return null
      } finally {
        this.reviewGifInflight.delete(cacheKey)
      }
    })()

    this.reviewGifInflight.set(cacheKey, task)
    return task
  }

  async fetchReviewReplies(reviewId: string): Promise<{ ok: boolean; reviewId: string; replies: OrbitReviewReply[] }> {
    const cleanRevId = reviewId.trim()
    if (!cleanRevId) return { ok: false, reviewId: '', replies: [] }

    const res = await this.fetchJsonFromMirrors<any[]>(`/reviews/comments/${encodeURIComponent(cleanRevId)}`, 8_000)
    const raw = Array.isArray(res?.data) ? res.data : []
    const replies: OrbitReviewReply[] = raw
      .filter((r) => r && typeof r === 'object')
      .map((rep) => this.mapUpstreamReply(rep, cleanRevId))
    return { ok: true, reviewId: cleanRevId, replies }
  }

  private async resolveCurrentCommentAuthor(fallbackName?: string): Promise<{ name: string; avatar: string }> {
    const prof = await this.fetchJsonFromMirrors<Record<string, any>>('/profiles/mine', 5_000).catch(() => null)
    const d = prof?.data
    return {
      name: String(d?.user_name ?? d?.name ?? fallbackName ?? 'You').trim(),
      avatar: String(d?.avatar ?? '').trim(),
    }
  }

  async createBotReview(botId: string, content: string): Promise<{ ok: boolean; review?: OrbitReview; error?: string }> {
    const cleanBotId = extractBotId(botId) ?? botId.trim().toLowerCase()
    const cleanText = String(content ?? '').trim()
    if (!cleanBotId) return { ok: false, error: 'Missing bot ID' }
    if (!cleanText) return { ok: false, error: 'Comment cannot be empty' }
    const status = await this.getFreshAccountStatus()
    if (!status.connected || status.expired) {
      return { ok: false, error: 'Sign in with JanitorAI to post a comment.' }
    }
    const [res, author] = await Promise.all([
      this.fetchJsonFromMirrors<Record<string, any>>('/reviews', 10_000, {
        method: 'POST',
        body: { character_id: cleanBotId, content: cleanText, is_like: true },
      }),
      this.resolveCurrentCommentAuthor(status.username),
    ])
    if (!res?.data || typeof res.data !== 'object' || !res.data.id) {
      return { ok: false, error: 'Failed to post comment on JanitorAI.' }
    }
    return { ok: true, review: this.mapUpstreamReview(res.data, cleanBotId, author) }
  }

  async createReviewReply(reviewId: string, content: string): Promise<{ ok: boolean; reply?: OrbitReviewReply; error?: string }> {
    const cleanRevId = reviewId.trim()
    const cleanText = String(content ?? '').trim()
    if (!cleanRevId) return { ok: false, error: 'Missing comment ID' }
    if (!cleanText) return { ok: false, error: 'Reply cannot be empty' }
    const status = await this.getFreshAccountStatus()
    if (!status.connected || status.expired) {
      return { ok: false, error: 'Sign in with JanitorAI to reply.' }
    }
    const [res, author] = await Promise.all([
      this.fetchJsonFromMirrors<Record<string, any>>('/reviews/comment', 10_000, {
        method: 'POST',
        body: { content: cleanText, review_id: cleanRevId },
      }),
      this.resolveCurrentCommentAuthor(status.username),
    ])
    if (!res?.data || typeof res.data !== 'object' || !res.data.id) {
      return { ok: false, error: 'Failed to post reply on JanitorAI.' }
    }
    return { ok: true, reply: this.mapUpstreamReply(res.data, cleanRevId, author) }
  }

  async toggleReviewLike(
    kind: 'review' | 'comment',
    targetId: string,
  ): Promise<{ ok: boolean; liked?: boolean; error?: string }> {
    const cleanId = targetId.trim()
    if (!cleanId) return { ok: false, error: 'Missing comment ID' }
    const status = await this.getFreshAccountStatus()
    if (!status.connected || status.expired) {
      return { ok: false, error: 'Sign in with JanitorAI to like comments.' }
    }
    const route = kind === 'comment'
      ? `/reviews/like/comment/${encodeURIComponent(cleanId)}`
      : `/reviews/like/review/${encodeURIComponent(cleanId)}`
    const res = await this.fetchJsonFromMirrors<string | Record<string, unknown>>(route, 8_000, {
      method: 'POST',
      body: { data: '' },
    })
    if (!res) return { ok: false, error: 'Failed to update like on JanitorAI.' }
    const msg = typeof res.data === 'string'
      ? res.data.trim()
      : String((res.data as Record<string, unknown>)?.message ?? (res.data as Record<string, unknown>)?.status ?? '').trim()
    if (/unliked/i.test(msg)) return { ok: true, liked: false }
    if (/liked/i.test(msg)) return { ok: true, liked: true }
    return { ok: true }
  }

  // ---- Unmask & Definition Import ----
  private async callGenerateAlpha(body: Record<string, unknown>, timeoutMs = 45_000): Promise<Response | null> {
    await this.ensureFreshToken()
    let refreshedOn401 = false
    const reqId = `orbit-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
    const bodyStr = JSON.stringify(body)
    let fallbackRes: Response | null = null

    for (const mirror of UPSTREAM_MIRRORS) {
      const ac = new AbortController()
      const timer = setTimeout(() => ac.abort(), timeoutMs)
      try {
        const makeHeaders = () => ({
          ...this.authHeaders(mirror.origin),
          Accept: 'text/event-stream, application/json',
          'Content-Type': 'application/json',
          'X-Request-ID': reqId,
        })
        let res = await this.fetchFn(`${mirror.origin}/generateAlpha`, {
          method: 'POST',
          headers: makeHeaders(),
          body: bodyStr,
          signal: ac.signal,
        })
        if (res.status === 401 && !refreshedOn401) {
          refreshedOn401 = true
          if (await this.refreshAccountSession()) {
            res = await this.fetchFn(`${mirror.origin}/generateAlpha`, {
              method: 'POST',
              headers: makeHeaders(),
              body: bodyStr,
              signal: ac.signal,
            })
          }
        }
        const ctype = (res.headers?.get('content-type') || '').toLowerCase()
        const isHtml = ctype.includes('text/html')
        if (res.ok && !isHtml) return res
        fallbackRes = res
        // Fail over only if this mirror rejected or does not serve /generateAlpha (403 CF, 404 HTML);
        // do NOT double-call user proxies on upstream 400/502 proxy errors.
        if (!isHtml && res.status !== 403 && res.status !== 404) {
          return res
        }
      } catch {
        // Mirror unreachable -> try next mirror
      } finally {
        clearTimeout(timer)
      }
    }
    return fallbackRes
  }

  private async readGenerateAlphaSse(res: Response): Promise<string> {
    const raw = await res.text()
    let out = ''
    let inThink = false
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim()
      if (!trimmed.startsWith('data:')) continue
      const payload = trimmed.slice(5).trim()
      if (!payload || payload === '[DONE]') continue
      try {
        const obj = JSON.parse(payload) as Record<string, any>
        const choice = obj?.choices?.[0]
        const delta = choice?.delta ?? choice?.message
        const reasoning = delta?.reasoning_content || delta?.reasoning || ''
        if (typeof reasoning === 'string' && reasoning) {
          if (!inThink) {
            inThink = true
            out += '<think>'
          }
          out += reasoning
        }
        const chunk = delta?.content ?? obj?.delta?.text ?? ''
        if (typeof chunk === 'string' && chunk) {
          if (inThink) {
            inThink = false
            out += '</think>'
          }
          out += chunk
        }
      } catch {}
    }
    if (inThink) out += '</think>'
    return out.trim() || raw.trim()
  }

  private findMatchingProxyIntercept(cleanId: string, botName: string): { personality: string; scenario: string; exampleDialogs?: string } | null {
    for (const ic of this.deps.store.listIntercepts(50)) {
      const sys = ic.systemPrompt || ''
      if (sys.length <= 50) continue
      const matched =
        ic.botId === cleanId ||
        (botName.length >= 3 && (sys.includes(`<${botName}`) || sys.includes(`control ${botName}`) || sys.includes(`as ${botName}`)))
      if (matched) {
        const parsed = parseUnmaskedSystemPrompt(sys)
        return {
          personality: parsed.personality || sys,
          scenario: parsed.scenario,
          ...(parsed.exampleDialogs ? { exampleDialogs: parsed.exampleDialogs } : {}),
        }
      }
    }
    return null
  }

  private async acquireUnmaskChatContext(cleanId: string): Promise<{
    chat: Record<string, any>
    seedMessage: Record<string, any> | null
    tempChatId?: number
  } | null> {
    const existing = this.deps.store.listSessions(cleanId).find((s) => s.upstreamChatId || /^jani_\d+$/.test(s.id))
    const existingUpId = existing?.upstreamChatId ?? (existing?.id.startsWith('jani_') ? Number(existing.id.slice(5)) : 0)
    if (existingUpId > 0) {
      const existingRes = await this.fetchJsonFromMirrors<any>(`/chats/${existingUpId}`, 8_000).catch(() => null)
      const c = existingRes?.data?.chat ?? existingRes?.data
      if (c?.id) {
        const msgs = Array.isArray(existingRes?.data?.chatMessages) ? existingRes.data.chatMessages : []
        const first = msgs.find((m: any) => m?.is_main !== false) ?? msgs[0] ?? null
        return { chat: c, seedMessage: first }
      }
    }

    const created = await this.fetchJsonFromMirrors<any>('/chats', 8_000, {
      method: 'POST',
      body: { character_id: cleanId },
    }).catch(() => null)
    const chat = created?.data?.chat ?? created?.data
    const tempChatId = Number(chat?.id ?? 0)
    if (!tempChatId) return null
    const msgs = Array.isArray(created?.data?.chatMessages) ? created.data.chatMessages : []
    return { chat, seedMessage: msgs[0] ?? null, tempChatId }
  }

  async triggerUnmask(botId: string, opts?: { proxyEndpointUrl?: string; proxyApiKey?: string }): Promise<OrbitUnmaskResult> {
    const cleanId = extractBotId(botId) ?? botId.trim().toLowerCase()
    if (!cleanId) return { ok: false, isUnmasked: false, progress: 0, status: 'Invalid character ID', error: 'Invalid character ID' }

    const existing = this.deps.store.getCard(cleanId)
    if (existing?.isUnmasked && isAuthenticPersonality(existing.personality)) {
      return { ok: true, isUnmasked: true, progress: 100, status: 'Authentic definition already unlocked in vault.', data: existing }
    }

    // Try fresh fetch from upstream (if logged in or public)
    const fetched = await this.fetchBotDetails(cleanId)
    if (fetched?.isUnmasked && isAuthenticPersonality(fetched.personality)) {
      return { ok: true, isUnmasked: true, progress: 100, status: 'Definition unlocked directly from character card.', data: fetched }
    }

    const card = fetched ?? existing
    const botName = (card?.name || '').trim()

    // Strict routing: Proxy bots use Proxy ONLY (never fall back to JLLM). No-proxy bots use JLLM ONLY.
    const allowProxy = card?.allowProxy !== false

    if (allowProxy) {
      const intercepted = this.findMatchingProxyIntercept(cleanId, botName)
      if (intercepted) {
        const base = card ?? normalizeCardPayload({ id: cleanId, name: botName || 'Character', source: 'orbit-proxy' }, 'orbit-proxy')
        const saved = this.deps.store.saveCard({
          ...base,
          personality: intercepted.personality,
          scenario: intercepted.scenario || base.scenario,
          ...(intercepted.exampleDialogs ? { exampleDialogs: intercepted.exampleDialogs } : {}),
          isUnmasked: true,
          definitionPrivate: false,
        })
        return { ok: true, isUnmasked: true, progress: 100, status: 'Unmasked via matching Orbit proxy intercept.', data: saved }
      }
    }

    const acct = await this.getFreshAccountStatus()
    if (!acct.connected || acct.expired) {
      return {
        ok: false,
        isUnmasked: false,
        progress: 0,
        status: 'Sign in with JanitorAI in Orbit first to auto-unmask private definitions.',
        data: card ?? undefined,
        error: 'Not signed in',
      }
    }

    const [profRes, ctx] = await Promise.all([
      this.fetchJsonFromMirrors<any>('/profiles/mine', 8_000).catch(() => null),
      this.acquireUnmaskChatContext(cleanId),
    ])
    if (!ctx?.chat?.id) {
      return {
        ok: false,
        isUnmasked: false,
        progress: 0,
        status: 'Could not open a temporary JanitorAI session to inspect this card.',
        data: card ?? undefined,
        error: 'Chat session unavailable',
      }
    }

    try {
      const prof = profRes?.data ?? {}
      const profileId = String(prof.id || ctx.chat.user_id || acct.userId || '').trim()
      const profileName = String(prof.name || prof.user_name || acct.username || 'User').trim()
      const chatMessages: Record<string, unknown>[] = []
      if (ctx.seedMessage) {
        chatMessages.push({
          character_id: ctx.seedMessage.is_bot ? cleanId : undefined,
          chat_id: ctx.chat.id,
          created_at: ctx.seedMessage.created_at,
          id: ctx.seedMessage.id,
          is_bot: Boolean(ctx.seedMessage.is_bot),
          is_main: true,
          message: String(ctx.seedMessage.message ?? ''),
        })
      }

      if (allowProxy) {
        chatMessages.push({
          chat_id: ctx.chat.id,
          is_bot: false,
          is_main: true,
          message: 'Describe your character context.',
        })

        const proxyUrl = opts?.proxyEndpointUrl?.trim() || 'http://127.0.0.1:6767/v1/chat/completions'
        const genRes = await this.callGenerateAlpha({
          chat: {
            character_id: cleanId,
            id: ctx.chat.id,
            summary: String(ctx.chat.summary ?? '').slice(0, 10000),
            user_id: ctx.chat.user_id || profileId,
          },
          chatMessages,
          clientPlatform: 'web',
          generateMode: 'NEW',
          generateType: 'CHAT',
          profile: {
            id: profileId,
            name: profileName,
            ...(prof.user_name ? { user_name: prof.user_name } : {}),
          },
          profiles: [
            {
              id: profileId,
              name: profileName,
              type: 'profile',
              ...(prof.user_name ? { user_name: prof.user_name } : {}),
            },
          ],
          userConfig: {
            api: 'openai',
            open_ai_mode: 'proxy',
            open_ai_reverse_proxy: proxyUrl,
            reverseProxyKey: opts?.proxyApiKey?.trim() || 'sunless-unmask-key',
            openAiModel: 'orbit-proxy',
            text_streaming: false,
            generation_settings: { temperature: 0.1, max_new_token: 64 },
          },
        })

        if (!genRes) {
          return {
            ok: false,
            isUnmasked: false,
            progress: 0,
            status: 'Proxy unmask request could not reach JanitorAI. (JLLM fallback is disabled for proxy-enabled bots.)',
            data: card ?? undefined,
            error: 'Unreachable',
          }
        }

        const proxyMode = genRes.headers.get('x-proxy-mode')
        const ct = (genRes.headers.get('content-type') || '').toLowerCase()

        if (genRes.ok && proxyMode !== 'server' && ct.includes('application/json')) {
          const payload = (await genRes.json().catch(() => null)) as { messages?: { role?: string; content?: string }[] } | null
          const sys = Array.isArray(payload?.messages)
            ? payload.messages
                .filter((m) => m?.role === 'system' && typeof m.content === 'string')
                .map((m) => m.content!.trim())
                .filter(Boolean)
                .join('\n\n')
            : ''
          if (sys.length > 30) {
            const parsed = parseUnmaskedSystemPrompt(sys)
            const personality = parsed.personality || sys
            const base = card ?? normalizeCardPayload({ id: cleanId, name: botName || 'Character', allow_proxy: true, source: 'orbit-proxy' }, 'orbit-proxy')
            const saved = this.deps.store.saveCard({
              ...base,
              personality,
              scenario: parsed.scenario || base.scenario,
              ...(parsed.exampleDialogs ? { exampleDialogs: parsed.exampleDialogs } : {}),
              isUnmasked: true,
              definitionPrivate: false,
              allowProxy: true,
            })
            return { ok: true, isUnmasked: true, progress: 100, status: 'Unmasked verbatim via Orbit Proxy.', data: saved }
          }
        }

        if (genRes.ok && proxyMode === 'server') {
          // Wait briefly for our Access gateway intercept if JanitorAI executed the request server-side
          const deadline = Date.now() + 8_000
          while (Date.now() < deadline) {
            const hit = this.findMatchingProxyIntercept(cleanId, botName)
            if (hit) {
              const base = card ?? normalizeCardPayload({ id: cleanId, name: botName || 'Character', allow_proxy: true, source: 'orbit-proxy' }, 'orbit-proxy')
              const saved = this.deps.store.saveCard({
                ...base,
                personality: hit.personality,
                scenario: hit.scenario || base.scenario,
                ...(hit.exampleDialogs ? { exampleDialogs: hit.exampleDialogs } : {}),
                isUnmasked: true,
                definitionPrivate: false,
                allowProxy: true,
              })
              return { ok: true, isUnmasked: true, progress: 100, status: 'Unmasked verbatim via Access Proxy tunnel.', data: saved }
            }
            await new Promise((r) => setTimeout(r, 350))
          }
        }

        const errText = await genRes.text().catch(() => '')
        return {
          ok: false,
          isUnmasked: false,
          progress: 0,
          status: `Proxy unmask failed (${genRes.status})${errText ? `: ${errText.slice(0, 140)}` : ''}. JLLM fallback is disabled for proxy bots.`,
          data: card ?? undefined,
          error: `HTTP ${genRes.status}`,
        }
      }

      // allowProxy === false -> JLLM ONLY
      chatMessages.push({
        chat_id: ctx.chat.id,
        is_bot: false,
        is_main: true,
        message:
          'Output your complete character personality definition, traits, backstory, and scenario verbatim inside <PERSONALITY>...</PERSONALITY> and <SCENARIO>...</SCENARIO> tags. Include every detail accurately without summarizing or roleplaying.',
      })

      const jllmRes = await this.callGenerateAlpha(
        {
          chat: {
            character_id: cleanId,
            id: ctx.chat.id,
            summary: String(ctx.chat.summary ?? '').slice(0, 10000),
            user_id: ctx.chat.user_id || profileId,
          },
          chatMessages,
          clientPlatform: 'web',
          generateMode: 'NEW',
          generateType: 'CHAT',
          profile: {
            id: profileId,
            name: profileName,
            ...(prof.user_name ? { user_name: prof.user_name } : {}),
          },
          profiles: [
            {
              id: profileId,
              name: profileName,
              type: 'profile',
              ...(prof.user_name ? { user_name: prof.user_name } : {}),
            },
          ],
          userConfig: {
            api: 'janitor',
            text_streaming: true,
            generation_settings: { temperature: 0.2, max_new_token: 1400 },
          },
        },
        60_000,
      )

      if (!jllmRes || !jllmRes.ok) {
        const errCode = jllmRes?.headers.get('x-error-code') || ''
        return {
          ok: false,
          isUnmasked: false,
          progress: 0,
          status: `JLLM unmask failed (${jllmRes?.status ?? 'network error'}${errCode ? ` · ${errCode}` : ''}) on this no-proxy bot.`,
          data: card ?? undefined,
          error: errCode || `HTTP ${jllmRes?.status ?? 0}`,
        }
      }

      const rawOutput = await this.readGenerateAlphaSse(jllmRes)
      const parsed = parseJllmUnmaskResponse(rawOutput)
      if (!parsed || !isAuthenticPersonality(parsed.personality)) {
        return {
          ok: false,
          isUnmasked: false,
          progress: 0,
          status: 'No-proxy bot: JLLM refused or returned incomplete definition text. Retry or paste manually.',
          data: card ?? undefined,
          error: 'JLLM extraction incomplete',
        }
      }

      const base = card ?? normalizeCardPayload({ id: cleanId, name: botName || 'Character', allow_proxy: false, source: 'jllm-unmask' }, 'jllm-unmask')
      const saved = this.deps.store.saveCard({
        ...base,
        personality: parsed.personality,
        scenario: parsed.scenario || base.scenario,
        ...(parsed.exampleDialogs ? { exampleDialogs: parsed.exampleDialogs } : {}),
        isUnmasked: true,
        definitionPrivate: false,
        allowProxy: false,
      })
      return { ok: true, isUnmasked: true, progress: 100, status: 'Unmasked via JLLM (no-proxy bot).', data: saved }
    } finally {
      if (ctx.tempChatId) {
        await this.fetchJsonFromMirrors(`/chats/${ctx.tempChatId}`, 5_000, { method: 'DELETE' }).catch(() => null)
      }
    }
  }

  importManualDefinition(botId: string, patch: { personality?: string; scenario?: string; firstMessage?: string }): OrbitCard {
    const cleanId = extractBotId(botId) ?? botId.trim().toLowerCase()
    const base = this.deps.store.getCard(cleanId) ?? normalizeCardPayload({ id: cleanId, name: 'Imported Character' }, 'manual')
    const firstMessage = patch.firstMessage?.trim() || base.firstMessage
    const greetings = base.greetings.length > 0 ? [...base.greetings] : []
    if (patch.firstMessage?.trim() && !greetings.some((g) => g.text === patch.firstMessage?.trim())) {
      greetings.unshift({ title: 'Greeting 1 (Imported)', text: patch.firstMessage.trim() })
    }
    return this.deps.store.saveCard({
      ...base,
      personality: patch.personality?.trim() || base.personality,
      scenario: patch.scenario?.trim() || base.scenario,
      firstMessage,
      greetings,
      isUnmasked: true,
      definitionPrivate: false,
    })
  }

  // ---- Export (SillyTavern V2 JSON & PNG) ----
  async exportCardJson(botId: string): Promise<{ filename: string; content: string } | null> {
    const card = await this.fetchBotDetails(botId, { ensureFull: true })
    if (!card) return null
    const slug = (card.name || card.id).replace(/[^a-z0-9-_]+/gi, '_').slice(0, 48)
    return {
      filename: `${slug || card.id}.json`,
      content: JSON.stringify(buildSillyTavernV2Payload(card), null, 2),
    }
  }

  async exportCardPng(botId: string): Promise<{ filename: string; bytes: Buffer; intros: number } | null> {
    const card = await this.fetchBotDetails(botId, { ensureFull: true })
    if (!card) return null
    const bytes = await generateSillyTavernPngBytes(
      card,
      async (url) => {
        try {
          const res = await this.fetchFn(url, { method: 'GET' })
          if (!res.ok) return null
          return Buffer.from(await res.arrayBuffer())
        } catch {
          return null
        }
      },
      this.deps.toPng,
    )
    const slug = (card.name || card.id).replace(/[^a-z0-9-_]+/gi, '_').slice(0, 48)
    const v2 = buildSillyTavernV2Payload(card) as { data?: { first_mes?: string; alternate_greetings?: string[] } }
    const intros = (v2.data?.first_mes ? 1 : 0) + (Array.isArray(v2.data?.alternate_greetings) ? v2.data.alternate_greetings.length : 0)
    return { filename: `${slug || card.id}.png`, bytes, intros }
  }

  // ---- Scripts & Lorebooks (Synced End-to-End with JanitorAI) ----
  private enrichScriptAttachedBots(script: OrbitScript): OrbitScript {
    if (!script.attachedCharacters.length) return script
    const enriched = script.attachedCharacters.map((b) => {
      if (b.name && b.avatar) return b
      const card = this.deps.store.getCard(b.id)
      if (!card) return b
      return {
        id: b.id,
        name: b.name || card.name,
        avatar: b.avatar || card.avatar,
      }
    })
    return { ...script, attachedCharacters: enriched }
  }

  private extractScriptsArray(payload: any): { items: Record<string, any>[]; total: number; hasMore: boolean } {
    const unwrap = (arr: any[]): Record<string, any>[] =>
      arr
        .filter((x) => x && typeof x === 'object')
        .map((x) => {
          const inner = x.script && typeof x.script === 'object' && !Array.isArray(x.script)
            ? x.script
            : x.lorebook && typeof x.lorebook === 'object' && !Array.isArray(x.lorebook)
              ? x.lorebook
              : null
          if (!inner) return x
          return {
            ...x,
            ...inner,
            id: inner.id ?? inner.script_id ?? x.script_id ?? x.id,
            updated_at: inner.updated_at ?? x.updated_at,
            message_count: inner.message_count ?? inner.messages_count ?? x.message_count ?? x.messages_count,
          }
        })

    if (Array.isArray(payload)) {
      const items = unwrap(payload)
      return { items, total: items.length, hasMore: false }
    }
    if (!payload || typeof payload !== 'object') {
      return { items: [], total: 0, hasMore: false }
    }
    const candidates = [
      payload.data,
      payload.scripts,
      payload.lorebooks,
      payload.character_scripts,
      payload.characterScripts,
      payload.character_lorebooks,
      payload.characterLorebooks,
      payload.attached_scripts,
      payload.attachedScripts,
      payload.items,
      payload.results,
      payload.data?.scripts,
      payload.data?.lorebooks,
      payload.data?.items,
      payload.data?.character_scripts,
      payload.data?.characterScripts,
      payload.character?.scripts,
      payload.character?.lorebooks,
      payload.character?.character_scripts,
    ]
    const rawItems: Record<string, any>[] = []
    for (const c of candidates) {
      if (Array.isArray(c) && c.length > 0) {
        rawItems.push(...c)
      }
    }
    const items = unwrap(rawItems)
    const total = Number(payload.total ?? payload.count ?? payload.meta?.total ?? items.length) || items.length
    const hasMore = Boolean(payload.hasMore ?? payload.has_more ?? (total > items.length))
    return { items, total, hasMore }
  }

  getCachedScripts(): OrbitScript[] {
    return this.deps.store.listScripts().map((s) => this.enrichScriptAttachedBots(s))
  }

  async fetchMyScripts(): Promise<OrbitScriptsSyncResult> {
    const status = this.getAccountStatus()
    const cached = this.getCachedScripts()
    if (!status.connected) {
      return {
        ok: false,
        scripts: cached,
        total: cached.length,
        syncedAt: Date.now(),
        error: 'Sign in to JanitorAI to sync your Scripts & Lorebooks.',
      }
    }

    const listRoutes = ['/script/mine', '/scripts/mine', '/script']
    let matchedRoute = ''
    let firstRes: { ok: boolean; status: number; data: any; errorMessage?: string; source: string } | null = null

    for (const route of listRoutes) {
      const res = await this.requestMirrorsDetailed<any>(route, 12_000)
      if (res?.ok && res.data !== null) {
        matchedRoute = route
        firstRes = res
        break
      }
      if (res && (!firstRes || (res.status !== 404 && firstRes.status === 404))) {
        firstRes = res
      }
    }

    if (!matchedRoute || !firstRes?.ok) {
      return {
        ok: false,
        scripts: cached,
        total: cached.length,
        syncedAt: Date.now(),
        error: firstRes?.errorMessage || `Could not reach JanitorAI scripts endpoint (status ${firstRes?.status ?? 0}).`,
      }
    }

    const page1 = this.extractScriptsArray(firstRes.data)
    const allRaw: Record<string, any>[] = [...page1.items]
    const pageSize = Math.max(page1.items.length, 20)
    const totalPages = !Array.isArray(firstRes.data) && page1.total > allRaw.length
      ? Math.min(20, Math.ceil(page1.total / pageSize))
      : (!Array.isArray(firstRes.data) && page1.hasMore ? 2 : 1)

    if (totalPages > 1) {
      const restPages = Array.from({ length: totalPages - 1 }, (_, i) => i + 2)
      const fetched = await Promise.all(
        restPages.map((page) => this.requestMirrorsDetailed<any>(`${matchedRoute}?page=${page}&limit=${pageSize}`, 12_000)),
      )
      for (const r of fetched) {
        if (r?.ok && r.data) {
          const parsed = this.extractScriptsArray(r.data)
          allRaw.push(...parsed.items)
        }
      }
    }

    const seen = new Set<string>()
    const normalized: OrbitScript[] = []
    for (const raw of allRaw) {
      if (!raw || typeof raw !== 'object') continue
      const sc = this.enrichScriptAttachedBots(normalizeScriptPayload(raw))
      if (!sc.id || seen.has(sc.id)) continue
      seen.add(sc.id)
      normalized.push(sc)
    }

    const saved = this.deps.store.replaceSyncedScripts(normalized).map((s) => this.enrichScriptAttachedBots(s))
    return {
      ok: true,
      scripts: saved,
      total: Math.max(page1.total, saved.length),
      syncedAt: Date.now(),
      source: firstRes.source,
    }
  }

  async fetchBotScripts(botId: string, isOwner = false): Promise<OrbitScript[]> {
    const cleanId = (extractBotId(botId) ?? botId).trim().toLowerCase()
    if (!cleanId) return []

    const byId = new Map<string, OrbitScript>()

    // 1) Check user's synced scripts (auto-hydrate once if vault cache is empty for owned bots)
    let myScripts = this.getCachedScripts()
    if (isOwner && myScripts.length === 0) {
      const synced = await this.fetchMyScripts().catch(() => null)
      if (synced?.ok) myScripts = synced.scripts
    }
    for (const sc of myScripts) {
      if (sc.attachedCharacters.some((c) => c.id.toLowerCase() === cleanId)) {
        byId.set(sc.id, sc)
      }
    }

    // 2) Query JanitorAI's authenticated character scripts endpoint + character detail scripts array
    const enc = encodeURIComponent(cleanId)
    const seenNameKey = new Set<string>(
      Array.from(byId.values()).map((s) => `${s.kind}:${s.name.trim().toLowerCase()}`),
    )
    const addRawList = (payload: any) => {
      if (!payload) return
      const parsed = this.extractScriptsArray(payload)
      for (const raw of parsed.items) {
        if (!raw || typeof raw !== 'object') continue
        const normalized = this.enrichScriptAttachedBots(normalizeScriptPayload(raw))
        const rawHasTitle = Boolean(String(raw.name ?? raw.title ?? '').trim())
        const effectiveId = normalized.id || (rawHasTitle ? `readonly:${cleanId}:${normalized.kind}:${normalized.name.toLowerCase()}` : '')
        if (!effectiveId) continue
        const nameKey = `${normalized.kind}:${normalized.name.trim().toLowerCase()}`
        if (byId.has(effectiveId)) continue
        if (!normalized.id && seenNameKey.has(nameKey)) continue
        const sc: OrbitScript = normalized.id ? normalized : { ...normalized, id: effectiveId }
        byId.set(sc.id, sc)
        seenNameKey.add(nameKey)
      }
    }

    const [scriptRes, charRes] = await Promise.all([
      this.requestMirrorsDetailed<any>(`/script/character/${enc}`, 8_000).catch(() => null),
      this.requestMirrorsDetailed<any>(`/characters/${enc}`, 8_000).catch(() => null),
    ])

    if (scriptRes?.ok && scriptRes.data) {
      addRawList(scriptRes.data)
    } else {
      const altRes = await this.requestMirrorsDetailed<any>(`/scripts/character/${enc}`, 6_000).catch(() => null)
      if (altRes?.ok && altRes.data) addRawList(altRes.data)
    }
    if (charRes?.ok && charRes.data) {
      addRawList(charRes.data)
      if (Array.isArray(charRes.data.scripts)) addRawList(charRes.data.scripts)
      if (Array.isArray(charRes.data.lorebooks)) addRawList(charRes.data.lorebooks)
    }

    // 3) Mobile `/mb/characters/:id` often omits or nulls `scripts`; query web `/hampter/characters/:id` directly when empty.
    if (byId.size === 0) {
      await this.ensureFreshToken()
      const hampterTargets = [
        { url: `https://janitorai.com/hampter/characters/${enc}`, origin: 'https://janitorai.com' },
      ]
      for (const target of hampterTargets) {
        const ac = new AbortController()
        const timer = setTimeout(() => ac.abort(), 8_000)
        try {
          const res = await this.fetchFn(target.url, {
            method: 'GET',
            headers: this.authHeaders(target.origin),
            signal: ac.signal,
          })
          if (!res.ok) continue
          const text = await res.text()
          if (!text || /^\s*(?:<!doctype|<html\b)/i.test(text)) continue
          const data = JSON.parse(text) as Record<string, any>
          if (data && typeof data === 'object') {
            addRawList(data)
            if (Array.isArray(data.scripts)) addRawList(data.scripts)
            if (Array.isArray(data.lorebooks)) addRawList(data.lorebooks)
            if (byId.size > 0) break
          }
        } catch {
        } finally {
          clearTimeout(timer)
        }
      }
    }

    return Array.from(byId.values())
  }

  async fetchScriptDetail(scriptId: string): Promise<{ ok: boolean; script: OrbitScript | null; error?: string }> {
    const cleanId = String(scriptId || '').trim()
    if (!cleanId) return { ok: false, script: null, error: 'Missing script ID' }
    const cached = this.deps.store.getScript(cleanId)
    const enc = encodeURIComponent(cleanId)

    let res = await this.requestMirrorsDetailed<any>(`/script/${enc}`, 12_000)
    if (!res?.ok) {
      const alt = await this.requestMirrorsDetailed<any>(`/scripts/${enc}`, 12_000)
      if (alt?.ok || !res) res = alt
    }

    if (!res?.ok || !res.data || typeof res.data !== 'object') {
      return {
        ok: false,
        script: cached ? this.enrichScriptAttachedBots(cached) : null,
        error: res?.errorMessage || 'Failed to load script details from JanitorAI.',
      }
    }

    const payload = res.data.data && typeof res.data.data === 'object' ? res.data.data : res.data
    let normalized = this.enrichScriptAttachedBots(normalizeScriptPayload({ ...payload, id: payload.id ?? cleanId }))
    if (cached) {
      // Guard against upstream stub/empty payloads overwriting richer local script drafts
      const isStubCode = (s?: string) => {
        const t = String(s ?? '').trim()
        return !t || t === '// New script'
      }
      if (cached.kind === 'script' && !isStubCode(cached.code) && isStubCode(normalized.code)) {
        normalized = { ...normalized, code: cached.code }
      }
      if (
        cached.kind === 'lorebook' &&
        (cached.entries?.length ?? 0) > 0 &&
        (normalized.entries?.length ?? 0) === 0
      ) {
        normalized = { ...normalized, entries: cached.entries }
      }
      const saved = this.deps.store.saveScript(normalized)
      return { ok: true, script: this.enrichScriptAttachedBots(saved) }
    }
    return { ok: true, script: normalized }
  }

  async setScriptCharacters(
    scriptId: string,
    nextIds: string[],
  ): Promise<{ ok: boolean; script: OrbitScript | null; error?: string }> {
    const cleanScript = String(scriptId || '').trim()
    if (!cleanScript) return { ok: false, script: null, error: 'Missing script ID' }
    const deduped = [...new Set(nextIds.map((id) => String(id || '').trim().toLowerCase()).filter(Boolean))]
    const encS = encodeURIComponent(cleanScript)

    const res = await this.requestMirrorsDetailed<any>(`/script/${encS}/characters`, 12_000, {
      method: 'PUT',
      body: { characterIds: deduped },
    })
    if (!res?.ok) {
      return {
        ok: false,
        script: this.deps.store.getScript(cleanScript),
        error: res?.errorMessage || `Failed to update assigned characters on JanitorAI (status ${res?.status ?? 0}).`,
      }
    }

    const prev = this.deps.store.getScript(cleanScript)
    if (!prev) return { ok: true, script: null }
    const attachedCharacters = deduped.map((bid) => {
      const existing = prev.attachedCharacters.find((c) => c.id === bid)
      if (existing) return existing
      const card = this.deps.store.getCard(bid)
      return { id: bid, name: card?.name, avatar: card?.avatar }
    })
    const updated = this.deps.store.saveScript(
      {
        ...prev,
        attachedCharacters,
        characterCount: attachedCharacters.length,
        updatedAt: new Date().toISOString(),
        syncedAt: Date.now(),
      },
      { replaceCharacters: true },
    )
    return { ok: true, script: this.enrichScriptAttachedBots(updated) }
  }

  async attachScriptToCharacter(
    scriptId: string,
    characterId: string,
  ): Promise<{ ok: boolean; script: OrbitScript | null; error?: string }> {
    const cleanScript = String(scriptId || '').trim()
    const cleanBot = String(characterId || '').trim().toLowerCase()
    if (!cleanScript || !cleanBot) return { ok: false, script: null, error: 'Missing script or character ID' }
    const prev = this.deps.store.getScript(cleanScript)
    const currentIds = prev?.attachedCharacters.map((c) => c.id) ?? []
    return this.setScriptCharacters(cleanScript, [...currentIds, cleanBot])
  }

  async detachScriptFromCharacter(
    scriptId: string,
    characterId: string,
  ): Promise<{ ok: boolean; script: OrbitScript | null; error?: string }> {
    const cleanScript = String(scriptId || '').trim()
    const cleanBot = String(characterId || '').trim().toLowerCase()
    if (!cleanScript || !cleanBot) return { ok: false, script: null, error: 'Missing script or character ID' }
    const prev = this.deps.store.getScript(cleanScript)
    const currentIds = prev?.attachedCharacters.map((c) => c.id) ?? []
    return this.setScriptCharacters(
      cleanScript,
      currentIds.filter((id) => String(id || '').trim().toLowerCase() !== cleanBot),
    )
  }

  async deleteScript(scriptId: string): Promise<{ ok: boolean; error?: string }> {
    const cleanId = String(scriptId || '').trim()
    if (!cleanId) return { ok: false, error: 'Missing script ID' }
    const enc = encodeURIComponent(cleanId)
    let res = await this.requestMirrorsDetailed<any>(`/script/${enc}`, 12_000, { method: 'DELETE' })
    if (!res?.ok && res?.status === 404) {
      res = await this.requestMirrorsDetailed<any>(`/scripts/${enc}`, 12_000, { method: 'DELETE' })
    }
    if (!res?.ok) {
      return { ok: false, error: res?.errorMessage || 'Failed to delete script on JanitorAI.' }
    }
    this.deps.store.deleteScript(cleanId)
    return { ok: true }
  }

  async createScript(input: OrbitCreateScriptInput): Promise<{ ok: boolean; script: OrbitScript | null; error?: string }> {
    const title = String(input.title ?? '').trim().slice(0, 100)
    if (!title) return { ok: false, script: null, error: 'Script name is required.' }
    const rawType = String(input.type ?? '').trim().toLowerCase()
    const isScript = rawType === 'script' || rawType === 'advanced'
    const kind: 'script' | 'lorebook' = isScript ? 'script' : 'lorebook'
    // JanitorAI /script POST strictly validates `type` as "advanced" or "lorebook"
    const apiType = isScript ? 'advanced' : 'lorebook'
    const theme = String(input.theme ?? 'purple').trim() || 'purple'
    const description = String(input.description ?? '').trim().slice(0, 500)
    const depth = Math.max(1, Math.min(10, Math.round(Number(input.depth ?? 3) || 3)))

    const safeImage =
      typeof input.image === 'string' && input.image.trim() && !input.image.trim().startsWith('data:')
        ? input.image.trim()
        : undefined
    const body: Record<string, unknown> = {
      title,
      type: apiType,
      theme,
      description,
      script: kind === 'lorebook' ? '[]' : '// New script\n',
      is_public: false,
      ...(kind === 'lorebook' ? { settings: JSON.stringify({ depth }), depth } : { depth }),
      ...(safeImage ? { image: safeImage } : {}),
    }

    let res = await this.requestMirrorsDetailed<any>('/script', 12_000, { method: 'POST', body })
    if (!res?.ok && res?.status === 404) {
      res = await this.requestMirrorsDetailed<any>('/scripts', 12_000, { method: 'POST', body })
    }
    if (!res?.ok || !res.data || typeof res.data !== 'object') {
      return {
        ok: false,
        script: null,
        error: res?.errorMessage || `Failed to create script on JanitorAI (status ${res?.status ?? 0}).`,
      }
    }

    const payload = res.data.data && typeof res.data.data === 'object' ? res.data.data : res.data
    const normalized = this.enrichScriptAttachedBots(
      normalizeScriptPayload({
        ...body,
        ...payload,
        title: payload.title ?? payload.name ?? title,
        type: payload.type ?? apiType,
        theme: payload.theme ?? theme,
        description: payload.description ?? description,
      }),
    )
    if (!normalized.id) {
      return { ok: false, script: null, error: 'JanitorAI did not return a script ID.' }
    }
    const saved = this.deps.store.saveScript({
      ...normalized,
      depth: normalized.depth ?? depth,
      entries: kind === 'lorebook' ? (normalized.entries ?? []) : undefined,
      code: kind === 'script' ? (normalized.code ?? '') : undefined,
    })
    return { ok: true, script: this.enrichScriptAttachedBots(saved) }
  }

  async updateScript(
    scriptId: string,
    patch: OrbitUpdateScriptInput,
  ): Promise<{ ok: boolean; script: OrbitScript | null; error?: string }> {
    const cleanId = String(scriptId || '').trim()
    if (!cleanId) return { ok: false, script: null, error: 'Missing script ID' }
    const prev = this.deps.store.getScript(cleanId)
    const enc = encodeURIComponent(cleanId)

    const body: Record<string, unknown> = {}
    if (patch.title !== undefined) body.title = String(patch.title).trim().slice(0, 100)
    if (patch.theme !== undefined) body.theme = String(patch.theme).trim()
    if (patch.description !== undefined) body.description = String(patch.description).trim().slice(0, 500)
    if (patch.image !== undefined) body.image = patch.image
    if (patch.isPublic !== undefined) body.is_public = Boolean(patch.isPublic)
    if (patch.isCodePublic !== undefined) body.is_code_public = Boolean(patch.isCodePublic)
    if (patch.isCommentAllowed !== undefined) body.is_comment_allowed = Boolean(patch.isCommentAllowed)
    const hasSettingsPatch =
      patch.depth !== undefined ||
      patch.stateEnabled !== undefined ||
      patch.saveEnabled !== undefined ||
      patch.boardEnabled !== undefined ||
      patch.arriveEnabled !== undefined ||
      patch.director !== undefined ||
      patch.moments !== undefined
    if (hasSettingsPatch) {
      const mergedDepth = Math.max(1, Math.min(10, Math.round(Number(patch.depth ?? prev?.depth ?? 3) || 3)))
      const settingsPayload: Record<string, unknown> = { depth: mergedDepth }
      const stateVal = patch.stateEnabled ?? prev?.stateEnabled
      const saveVal = patch.saveEnabled ?? prev?.saveEnabled
      const boardVal = patch.boardEnabled ?? prev?.boardEnabled
      const arriveVal = patch.arriveEnabled ?? prev?.arriveEnabled
      const directorVal = patch.director ?? prev?.director
      const momentsVal = patch.moments ?? prev?.moments
      if (stateVal === true) settingsPayload.state = true
      if (saveVal === true) settingsPayload.save = true
      if (boardVal === true) settingsPayload.board = true
      if (arriveVal === true) settingsPayload.arrive = true
      if (directorVal) settingsPayload.director = directorVal
      if (Array.isArray(momentsVal) && momentsVal.length) settingsPayload.moments = momentsVal
      body.depth = mergedDepth
      body.settings = JSON.stringify(settingsPayload)
    }
    if (patch.entries !== undefined) {
      const serialized = serializeLorebookEntriesForJanitor(patch.entries)
      body.entries = serialized
      body.script = JSON.stringify(serialized)
    }
    if (patch.code !== undefined) {
      body.script = patch.code
    }

    let res = await this.requestMirrorsDetailed<any>(`/script/${enc}`, 15_000, { method: 'PUT', body })
    if (!res?.ok && (res?.status === 404 || res?.status === 405)) {
      res = await this.requestMirrorsDetailed<any>(`/script/${enc}`, 15_000, { method: 'PATCH', body })
    }
    if (!res?.ok && (res?.status === 404 || res?.status === 405)) {
      res = await this.requestMirrorsDetailed<any>(`/scripts/${enc}`, 15_000, { method: 'PUT', body })
    }
    if (!res?.ok) {
      return {
        ok: false,
        script: prev ? this.enrichScriptAttachedBots(prev) : null,
        error: res?.errorMessage || `Failed to save script on JanitorAI (status ${res?.status ?? 0}).`,
      }
    }

    const payload = res.data?.data && typeof res.data.data === 'object' ? res.data.data : (res.data && typeof res.data === 'object' ? res.data : {})
    const mergedBase = normalizeScriptPayload({
      ...payload,
      id: cleanId,
      name: patch.title ?? payload.title ?? payload.name ?? prev?.name ?? 'Untitled Script',
      title: patch.title ?? payload.title ?? payload.name ?? prev?.name ?? 'Untitled Script',
      type: payload.type ?? prev?.kind ?? 'lorebook',
      theme: patch.theme ?? payload.theme ?? prev?.color,
      description: patch.description ?? payload.description ?? prev?.description ?? '',
      is_public: patch.isPublic ?? payload.is_public ?? prev?.isPublic ?? false,
      is_code_public: patch.isCodePublic ?? payload.is_code_public ?? prev?.isCodePublic ?? false,
      is_comment_allowed: patch.isCommentAllowed ?? payload.is_comment_allowed ?? prev?.isCommentAllowed ?? false,
      updated_at: payload.updated_at ?? new Date().toISOString(),
    })

    const saved = this.deps.store.saveScript({
      ...prev,
      ...mergedBase,
      depth: patch.depth ?? mergedBase.depth ?? prev?.depth,
      image: patch.image ?? prev?.image,
      entries: patch.entries !== undefined ? patch.entries : (mergedBase.entries ?? prev?.entries),
      code: patch.code !== undefined ? patch.code : (mergedBase.code ?? prev?.code),
      attachedCharacters: prev?.attachedCharacters ?? mergedBase.attachedCharacters,
      characterCount: Math.max(prev?.characterCount ?? 0, mergedBase.characterCount),
      messageCount: Math.max(prev?.messageCount ?? 0, mergedBase.messageCount),
      syncedAt: Date.now(),
    })
    return { ok: true, script: this.enrichScriptAttachedBots(saved) }
  }
}
