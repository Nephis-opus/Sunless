import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { COOKIE_PROVIDERS, maskSecret, parseCredential, splitCredentialBatch } from '../shared/cookies'
import type { CookieProvider, CookieStackResult, StackedAccount } from '../shared/types'
import { readJson, writeJson, type Cipher } from './store'

export type VaultCredential = {
  id: string
  provider: CookieProvider
  identifier: string
  name: string
  token: string
  plan: string
  active: boolean
  status: StackedAccount['status']
  meta: Record<string, unknown>
}

type SealedCookieRecord = StackedAccount & {
  sealedToken: string
}

const isProvider = (v: unknown): v is CookieProvider =>
  typeof v === 'string' && (COOKIE_PROVIDERS as readonly string[]).includes(v)

/** Encrypted standalone vault for stacked provider cookies and OAuth/JWT tokens. */
export class CookieVault {
  private readonly file: string
  private tokenCache = new Map<string, string>()
  private recordsCache: SealedCookieRecord[] = []
  private writeChain: Promise<void> = Promise.resolve()

  constructor(dir: string, private readonly cipher: Cipher) {
    this.file = join(dir, 'cookies.json')
    this.recordsCache = this.readDisk()
  }

  private readDisk(): SealedCookieRecord[] {
    const raw = readJson<SealedCookieRecord[]>(this.file, [])
    return Array.isArray(raw) ? raw.filter((r) => r && isProvider(r.provider) && typeof r.id === 'string') : []
  }

  async init() {
    this.recordsCache = this.readDisk()
    this.tokenCache.clear()
    let needsReseal = false
    for (const r of this.recordsCache) {
      try {
        const opened = await this.cipher.open(r.sealedToken)
        if (opened.value) this.tokenCache.set(r.id, opened.value)
        if (opened.shouldReEncrypt) {
          r.sealedToken = ''
          needsReseal = true
        }
      } catch {}
    }
    if (needsReseal) this.writeAll(this.recordsCache)
  }

  private readAll(): SealedCookieRecord[] {
    return this.recordsCache.map((r) => ({ ...r }))
  }

  private writeAll(records: SealedCookieRecord[]) {
    this.recordsCache = records.map((r) => ({ ...r }))
    const snapshot = this.recordsCache.map((r) => ({
      rec: { ...r },
      token: this.tokenCache.get(r.id),
    }))
    const next = this.writeChain.then(async () => {
      const out: SealedCookieRecord[] = []
      for (const { rec, token } of snapshot) {
        if (token && !rec.sealedToken) {
          rec.sealedToken = await this.cipher.seal(token)
        }
        out.push(rec)
      }
      writeJson(this.file, out)
    }).catch(() => {})
    this.writeChain = next
  }

  flush(): Promise<void> {
    return this.writeChain
  }

  private activeIds(records: SealedCookieRecord[]): Map<CookieProvider, string> {
    const out = new Map<CookieProvider, string>()
    const byUpdated = [...records].sort((a, b) => b.updatedAt - a.updatedAt)
    for (const r of byUpdated) {
      if (r.active && !out.has(r.provider)) out.set(r.provider, r.id)
    }
    for (const r of byUpdated) {
      if (!out.has(r.provider)) out.set(r.provider, r.id)
    }
    return out
  }

  private sortRecords(records: SealedCookieRecord[]): { sorted: SealedCookieRecord[]; activeByProvider: Map<CookieProvider, string> } {
    const activeByProvider = this.activeIds(records)
    const sorted = [...records].sort((a, b) => {
      if (a.provider === b.provider) {
        const activeId = activeByProvider.get(a.provider)
        const aAct = a.id === activeId ? 1 : 0
        const bAct = b.id === activeId ? 1 : 0
        if (aAct !== bAct) return bAct - aAct
      }
      return b.updatedAt - a.updatedAt
    })
    return { sorted, activeByProvider }
  }

  private toPublic(r: SealedCookieRecord, isActive: boolean): StackedAccount {
    return {
      id: r.id,
      provider: r.provider,
      identifier: r.identifier,
      name: r.name,
      masked: r.masked,
      plan: r.plan,
      active: isActive,
      status: r.status,
      ...(r.warning ? { warning: r.warning } : {}),
      meta: r.meta ?? {},
      addedAt: r.addedAt,
      updatedAt: r.updatedAt,
    }
  }

  list(provider?: CookieProvider): StackedAccount[] {
    const all = this.readAll()
    const { sorted, activeByProvider } = this.sortRecords(all)
    const filtered = provider ? sorted.filter((r) => r.provider === provider) : sorted
    return filtered.map((r) => this.toPublic(r, activeByProvider.get(r.provider) === r.id))
  }

  /** Returns decrypted stacked credentials for an upstream engine (pinned active first, then newest). */
  credentials(provider: CookieProvider): VaultCredential[] {
    const { sorted, activeByProvider } = this.sortRecords(this.readAll())
    const activeId = activeByProvider.get(provider)
    return sorted
      .filter((r) => r.provider === provider)
      .flatMap((r) => {
        const token = this.tokenCache.get(r.id) ?? ''
        if (!token) return []
        return [{
          id: r.id,
          provider: r.provider,
          identifier: r.identifier,
          name: r.name,
          token,
          plan: r.plan,
          active: r.id === activeId,
          status: r.status,
          meta: r.meta ?? {},
        }]
      })
  }

  /** Pins one stacked account as the active primary session for its provider. */
  setActive(id: string): { changed: boolean; accounts: StackedAccount[] } {
    const records = this.readAll()
    const target = records.find((r) => r.id === id)
    if (!target) return { changed: false, accounts: this.list() }
    const activeId = this.activeIds(records).get(target.provider)
    if (activeId === target.id && target.active) {
      return { changed: false, accounts: this.list() }
    }
    const next = records.map((r) =>
      r.provider === target.provider ? { ...r, active: r.id === target.id } : r,
    )
    this.writeAll(next)
    return { changed: true, accounts: this.list() }
  }

  /** Updates live validation status/warning for a stacked account when upstream checks fail or recover. */
  markStatus(id: string, status: StackedAccount['status'], warning?: string) {
    const records = this.readAll()
    const idx = records.findIndex((r) => r.id === id)
    if (idx < 0) return
    const cur = records[idx]
    const cleanWarn = warning?.trim() || undefined
    if (cur.status === status && cur.warning === cleanWarn) return
    records[idx] = {
      ...cur,
      status,
      ...(cleanWarn ? { warning: cleanWarn } : { warning: undefined }),
      updatedAt: status === 'warning' ? cur.updatedAt : Date.now(),
    }
    this.writeAll(records)
  }

  /** Merges non-secret metadata fields (such as live model count) onto a stacked account. */
  updateMeta(id: string, patch: Record<string, string | number | boolean>) {
    const records = this.readAll()
    const idx = records.findIndex((r) => r.id === id)
    if (idx < 0) return
    const cur = records[idx]
    const nextMeta = { ...(cur.meta ?? {}), ...patch }
    const same = Object.keys(patch).every((k) => cur.meta?.[k] === nextMeta[k])
    if (same) return
    records[idx] = { ...cur, meta: nextMeta }
    this.writeAll(records)
  }

  /** Persists a rotated refresh token returned by upstream auth refresh without losing the stacked entry. */
  updateToken(id: string, rawToken: string) {
    const records = this.readAll()
    const idx = records.findIndex((r) => r.id === id)
    if (idx < 0) return
    const cur = records[idx]
    const parsed = parseCredential(cur.provider, rawToken)
    const token = parsed?.token ?? rawToken.trim()
    if (!token) return
    const mergedMeta =
      cur.meta || parsed?.meta ? { ...(cur.meta ?? {}), ...(parsed?.meta ?? {}) } : undefined
    this.tokenCache.set(cur.id, token)
    records[idx] = {
      ...cur,
      masked: maskSecret(token),
      status: 'active',
      warning: undefined,
      ...(mergedMeta ? { meta: mergedMeta } : {}),
      updatedAt: Date.now(),
      sealedToken: '',
    }
    this.writeAll(records)
  }

  stack(provider: CookieProvider, rawInput: string | string[]): CookieStackResult {
    const items = Array.isArray(rawInput) ? rawInput : splitCredentialBatch(rawInput)
    return this.stackItems(items.map((raw) => ({ provider, raw })))
  }

  private stackItems(entries: { provider: CookieProvider; raw: string; name?: string; plan?: string }[]): CookieStackResult {
    const records = this.readAll()
    let added = 0
    let updated = 0
    let failed = 0
    const warnings = new Set<string>()
    const now = Date.now()

    for (const entry of entries) {
      const parsed = parseCredential(entry.provider, entry.raw)
      if (!parsed) {
        failed++
        continue
      }
      if (parsed.warning) warnings.add(parsed.warning)

      const existingIdx = records.findIndex(
        (r) => r.provider === parsed.provider && r.identifier === parsed.identifier,
      )

      if (existingIdx >= 0) {
        const prev = records[existingIdx]
        this.tokenCache.set(prev.id, parsed.token)
        const mergedMeta =
          prev.meta || parsed.meta ? { ...(prev.meta ?? {}), ...(parsed.meta ?? {}) } : undefined
        records[existingIdx] = {
          ...prev,
          name: entry.name?.trim() || parsed.name,
          plan: entry.plan?.trim() || parsed.plan,
          masked: maskSecret(parsed.token),
          active: prev.active ?? false,
          status: parsed.status,
          ...(parsed.warning ? { warning: parsed.warning } : { warning: undefined }),
          ...(mergedMeta ? { meta: mergedMeta } : {}),
          updatedAt: now,
          sealedToken: '',
        }
        updated++
      } else {
        const existingForProvider = records.filter((r) => r.provider === parsed.provider)
        if (existingForProvider.length > 0 && !existingForProvider.some((r) => r.active)) {
          const newest = [...existingForProvider].sort((a, b) => b.updatedAt - a.updatedAt)[0]
          const newestIdx = records.findIndex((r) => r.id === newest.id)
          if (newestIdx >= 0) records[newestIdx] = { ...records[newestIdx], active: true }
        }
        const hasActive = records.some((r) => r.provider === parsed.provider && r.active)
        const id = randomUUID().slice(0, 12)
        this.tokenCache.set(id, parsed.token)
        records.unshift({
          id,
          provider: parsed.provider,
          identifier: parsed.identifier,
          name: entry.name?.trim() || parsed.name,
          masked: maskSecret(parsed.token),
          plan: entry.plan?.trim() || parsed.plan,
          active: !hasActive,
          status: parsed.status,
          ...(parsed.warning ? { warning: parsed.warning } : {}),
          meta: parsed.meta,
          addedAt: now,
          updatedAt: now,
          sealedToken: '',
        })
        added++
      }
    }

    if (added > 0 || updated > 0) this.writeAll(records)

    return {
      added,
      updated,
      failed,
      total: records.length,
      warnings: [...warnings],
      accounts: this.list(),
    }
  }

  remove(id: string): { removed: boolean; accounts: StackedAccount[] } {
    const records = this.readAll()
    const target = records.find((r) => r.id === id)
    const next = records.filter((r) => r.id !== id)
    const removed = next.length !== records.length
    if (removed) {
      this.tokenCache.delete(id)
      if (target) {
        const remaining = next.filter((r) => r.provider === target.provider)
        if (remaining.length > 0 && !remaining.some((r) => r.active)) {
          const newest = [...remaining].sort((a, b) => b.updatedAt - a.updatedAt)[0]
          const promoteIdx = next.findIndex((r) => r.id === newest.id)
          if (promoteIdx >= 0) next[promoteIdx] = { ...next[promoteIdx], active: true }
        }
      }
      this.writeAll(next)
    }
    return { removed, accounts: this.list() }
  }

  exportBackup() {
    const records = this.readAll()
    const providers: Record<CookieProvider, Record<string, unknown>[]> = {
      kimi: [],
      codex: [],
    }

    for (const r of records) {
      const token = this.tokenCache.get(r.id) ?? ''
      if (!token) continue
      providers[r.provider].push({
        identifier: r.identifier,
        name: r.name,
        token,
        plan: r.plan,
        status: r.status,
        meta: r.meta,
      })
    }

    const total = COOKIE_PROVIDERS.reduce((sum, p) => sum + providers[p].length, 0)
    return {
      version: 1,
      format: 'sunless_credentials',
      exported_at: Math.floor(Date.now() / 1000),
      total_accounts: total,
      providers,
    }
  }

  importBackup(payload: unknown): CookieStackResult {
    const data = typeof payload === 'string' ? JSON.parse(payload) : payload
    if (!data || typeof data !== 'object') throw new Error('Invalid backup JSON')

    const entries: { provider: CookieProvider; raw: string; name?: string; plan?: string }[] = []
    const toRaw = (item: unknown): { raw: string; name?: string; plan?: string } | null => {
      if (typeof item === 'string') return { raw: item }
      if (!item || typeof item !== 'object') return null
      const o = item as Record<string, unknown>
      const raw =
        typeof o.token === 'string' && o.token
          ? o.token
          : 'refresh_token' in o || 'access_token' in o
            ? JSON.stringify(o)
            : typeof o.raw === 'string'
              ? o.raw
              : ''
      if (!raw) return null
      return {
        raw,
        name: typeof o.name === 'string' ? o.name : typeof o.email === 'string' ? o.email : undefined,
        plan: typeof o.plan === 'string' ? o.plan : undefined,
      }
    }

    if (Array.isArray(data)) {
      for (const item of data) {
        if (!item || typeof item !== 'object') continue
        const p = (item as Record<string, unknown>).provider
        if (!isProvider(p)) continue
        const parsed = toRaw(item)
        if (parsed) entries.push({ provider: p, ...parsed })
      }
    } else {
      const obj = data as Record<string, unknown>
      if (isProvider(obj.provider)) {
        const parsed = toRaw(obj)
        if (parsed) entries.push({ provider: obj.provider, ...parsed })
      }
      if (obj.providers && typeof obj.providers === 'object') {
        for (const [p, list] of Object.entries(obj.providers as Record<string, unknown>)) {
          if (!isProvider(p) || !Array.isArray(list)) continue
          for (const item of list) {
            const parsed = toRaw(item)
            if (parsed) entries.push({ provider: p, ...parsed })
          }
        }
      }
    }

    if (!entries.length) throw new Error('No supported Kimi accounts found in backup')
    return this.stackItems(entries)
  }
}
