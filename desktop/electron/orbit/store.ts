import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  DEFAULT_ORBIT_CHAT_SETTINGS,
  extractBotId,
  isCardFromPrebannedCreator,
  isPrebannedCreator,
  normalizeCardPayload,
  parseUnmaskedSystemPrompt,
  type OrbitBioProject,
  type OrbitCard,
  type OrbitCharacterDraft,
  type OrbitEditCharacterSession,
  type OrbitChatMessage,
  type OrbitChatSession,
  type OrbitChatSettings,
  type OrbitCreator,
  type OrbitIntercept,
  type OrbitLibraryFolder,
  type OrbitPersona,
  type OrbitPersonaGroup,
  type OrbitScript,
} from '../../shared/orbit'

function readJson<T>(file: string, fallback: T): T {
  try {
    if (!existsSync(file)) return fallback
    return JSON.parse(readFileSync(file, 'utf8')) as T
  } catch {
    return fallback
  }
}

function writeJson(file: string, value: unknown) {
  const tmp = `${file}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify(value))
  for (let i = 1; ; i++) {
    try {
      renameSync(tmp, file)
      return
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code
      if (i >= 5 || (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES')) {
        rmSync(tmp, { force: true })
        throw e
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 40 * i)
    }
  }
}

async function writeJsonAsync(file: string, value: unknown) {
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
  await writeFile(tmp, JSON.stringify(value))
  for (let i = 1; ; i++) {
    try {
      await rename(tmp, file)
      return
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code
      if (i >= 5 || (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES')) {
        await rm(tmp, { force: true }).catch(() => {})
        throw e
      }
      await new Promise((r) => setTimeout(r, 40 * i))
    }
  }
}

const EMPTY_PERSONA: OrbitPersona = {
  id: '',
  name: '',
  avatar: '',
  pronouns: 'they/them',
  description: '',
  updatedAt: 0,
}

function isLegacyTravelerStub(p: OrbitPersona | undefined | null): boolean {
  return Boolean(
    p &&
    p.id === 'default' &&
    p.name === 'Traveler' &&
    !String(p.avatar ?? '').trim() &&
    !String(p.description ?? '').trim(),
  )
}

const SLOP_MARKERS = ['You are the GameMaster', 'HARD BOUNDARIES:', 'SETTING INTEGRITY:', 'Zhao']

export function isAuthenticPersonality(text?: string): boolean {
  const s = String(text ?? '').trim()
  if (s.length <= 50) return false
  return !SLOP_MARKERS.some((bad) => s.includes(bad))
}

function sanitizeAccountId(userId: string): string {
  const clean = String(userId ?? '').trim().replace(/[^a-zA-Z0-9._-]/g, '_')
  return clean || 'default'
}

/** Strips Windows-illegal filename chars (like `:` in `datacat:<uuid>`) for on-disk session JSON files. */
export function sanitizeSessionFileId(sessionId: string): string {
  const clean = String(sessionId ?? '').trim().replace(/[^a-zA-Z0-9._-]/g, '_')
  return clean || 'session'
}

export class OrbitStore {
  readonly rootDir: string
  private readonly accountsRootDir: string
  private activeAccountId: string | null = null
  private accountDir: string | null = null
  private sessionsDir: string | null = null
  private cards = new Map<string, OrbitCard>()
  private privateCards = new Map<string, OrbitCard>()
  private creators = new Map<string, OrbitCreator>()
  private savedIds: string[] = []
  private libraryFolders: OrbitLibraryFolder[] = []
  private myCharIds: string[] = []
  private followingIds: string[] = []
  private personas: OrbitPersona[] = []
  private personaGroups: OrbitPersonaGroup[] = []
  private activePersonaId = ''
  private intercepts: OrbitIntercept[] = []
  private sessions = new Map<string, OrbitChatSession>()
  private scripts = new Map<string, OrbitScript>()
  private bioProjects = new Map<string, OrbitBioProject>()
  private scriptSaves = new Map<string, Record<string, Record<string, unknown>>>()
  private pendingFlushes = new Map<string, { timer: ReturnType<typeof setTimeout>; file: string; build: () => unknown }>()
  private writingFiles = new Set<string>()
  private dirtyAfterWrite = new Map<string, { file: string; build: () => unknown }>()

  constructor(dataDir: string) {
    this.rootDir = join(dataDir, 'orbit')
    this.accountsRootDir = join(this.rootDir, 'accounts')
    mkdirSync(this.accountsRootDir, { recursive: true })

    // Shared / global stores (public cards, public creators, intercepts)
    const cardsObj = readJson<Record<string, OrbitCard>>(join(this.rootDir, 'cards.json'), {})
    for (const [id, c] of Object.entries(cardsObj)) {
      if (c && id) this.cards.set(id, c)
    }

    const creatorsObj = readJson<Record<string, OrbitCreator>>(join(this.rootDir, 'creators.json'), {})
    for (const [id, c] of Object.entries(creatorsObj)) {
      if (c && id) this.creators.set(id, c)
    }

    const intercepts = readJson<OrbitIntercept[]>(join(this.rootDir, 'intercepts.json'), [])
    this.intercepts = Array.isArray(intercepts) ? intercepts.slice(0, 100) : []

    const bioList = readJson<OrbitBioProject[]>(join(this.rootDir, 'bio_projects.json'), [])
    if (Array.isArray(bioList)) {
      for (const proj of bioList) {
        if (proj?.id) this.bioProjects.set(proj.id, proj)
      }
    }

    const savesObj = readJson<Record<string, Record<string, Record<string, unknown>>>>(
      join(this.rootDir, 'script_saves.json'),
      {},
    )
    if (savesObj && typeof savesObj === 'object') {
      for (const [botId, perScript] of Object.entries(savesObj)) {
        if (botId && perScript && typeof perScript === 'object') {
          this.scriptSaves.set(botId, perScript)
        }
      }
    }
  }

  getActiveAccountId(): string | null {
    return this.activeAccountId
  }

  private resetAccountMemory() {
    this.privateCards.clear()
    this.savedIds = []
    this.libraryFolders = []
    this.myCharIds = []
    this.followingIds = []
    this.personas = []
    this.personaGroups = []
    this.activePersonaId = ''
    this.sessions.clear()
    this.scripts.clear()
  }

  private migrateLegacyAccountFiles(targetDir: string) {
    const legacyFiles = [
      'saved.json',
      'my_characters.json',
      'following.json',
      'personas.json',
      'sessions.json',
      'scripts.json',
      'character_draft.json',
    ]
    const hasLegacy =
      legacyFiles.some((f) => existsSync(join(this.rootDir, f))) ||
      existsSync(join(this.rootDir, 'sessions'))
    if (!hasLegacy) return

    mkdirSync(targetDir, { recursive: true })
    for (const f of legacyFiles) {
      const src = join(this.rootDir, f)
      const dst = join(targetDir, f)
      if (existsSync(src) && !existsSync(dst)) {
        try {
          renameSync(src, dst)
        } catch {}
      }
    }
    const legacySessionsDir = join(this.rootDir, 'sessions')
    const targetSessionsDir = join(targetDir, 'sessions')
    if (existsSync(legacySessionsDir)) {
      mkdirSync(targetSessionsDir, { recursive: true })
      try {
        for (const entry of readdirSync(legacySessionsDir)) {
          const src = join(legacySessionsDir, entry)
          const dst = join(targetSessionsDir, entry)
          if (!existsSync(dst)) {
            try {
              renameSync(src, dst)
            } catch {}
          }
        }
        rmSync(legacySessionsDir, { recursive: true, force: true })
      } catch {}
    }

    // Move any previously cached private cards out of shared cards.json into this account's private_cards.json
    const migratedPrivate: Record<string, OrbitCard> = {}
    let movedPrivate = false
    for (const [id, c] of this.cards) {
      if (c.isPublic === false) {
        migratedPrivate[id] = c
        this.cards.delete(id)
        movedPrivate = true
      }
    }
    if (movedPrivate) {
      const privPath = join(targetDir, 'private_cards.json')
      const existingPriv = readJson<Record<string, OrbitCard>>(privPath, {})
      writeJson(privPath, { ...existingPriv, ...migratedPrivate })
      this.flushCards()
    }
  }

  /**
   * Atomically switch the active account namespace on disk and in memory.
   * Flushes all pending writes for the outgoing account BEFORE clearing memory or changing paths.
   */
  setActiveAccount(userId: string | null, opts?: { skipFlush?: boolean }) {
    const nextId = userId ? sanitizeAccountId(userId) : null
    if (nextId === this.activeAccountId && (nextId === null || this.accountDir !== null)) {
      return
    }

    if (opts?.skipFlush) {
      for (const [key, entry] of this.pendingFlushes) {
        if (key !== 'cards' && key !== 'creators' && key !== 'intercepts' && key !== 'bioProjects' && key !== 'scriptSaves') {
          clearTimeout(entry.timer)
          this.pendingFlushes.delete(key)
        }
      }
      for (const key of Array.from(this.dirtyAfterWrite.keys())) {
        if (key !== 'cards' && key !== 'creators' && key !== 'intercepts' && key !== 'bioProjects' && key !== 'scriptSaves') {
          this.dirtyAfterWrite.delete(key)
        }
      }
    } else {
      this.flushAllSync()
    }

    this.resetAccountMemory()
    this.activeAccountId = nextId

    if (!nextId) {
      this.accountDir = null
      this.sessionsDir = null
      return
    }

    const dir = join(this.accountsRootDir, nextId)
    const dirExisted = existsSync(dir)
    mkdirSync(join(dir, 'sessions'), { recursive: true })
    if (!dirExisted) {
      this.migrateLegacyAccountFiles(dir)
    }

    this.accountDir = dir
    this.sessionsDir = join(dir, 'sessions')

    const privCardsObj = readJson<Record<string, OrbitCard>>(join(dir, 'private_cards.json'), {})
    for (const [id, c] of Object.entries(privCardsObj)) {
      if (c && id) this.privateCards.set(id, c)
    }

    const saved = readJson<string[]>(join(dir, 'saved.json'), [])
    this.savedIds = Array.isArray(saved) ? saved.filter((x) => typeof x === 'string') : []

    const libFolders = readJson<OrbitLibraryFolder[]>(join(dir, 'library_folders.json'), [])
    this.libraryFolders = Array.isArray(libFolders)
      ? libFolders
          .filter((f) => f && typeof f.id === 'string' && typeof f.name === 'string')
          .map((f) => ({
            id: f.id,
            name: f.name,
            botIds: Array.isArray(f.botIds) ? Array.from(new Set(f.botIds.map((x) => String(x).toLowerCase()).filter(Boolean))) : [],
            createdAt: Number(f.createdAt) || Date.now(),
            updatedAt: Number(f.updatedAt) || Date.now(),
          }))
      : []

    const myChars = readJson<string[]>(join(dir, 'my_characters.json'), [])
    this.myCharIds = Array.isArray(myChars) ? myChars.filter((x) => typeof x === 'string') : []

    const following = readJson<string[]>(join(dir, 'following.json'), [])
    this.followingIds = Array.isArray(following) ? following.filter((x) => typeof x === 'string') : []

    const personaData = readJson<{ activeId?: string; items?: OrbitPersona[]; groups?: OrbitPersonaGroup[] }>(join(dir, 'personas.json'), {})
    this.personas = Array.isArray(personaData.items)
      ? personaData.items.filter((p) => p && typeof p.id === 'string' && !isLegacyTravelerStub(p))
      : []
    this.personaGroups = Array.isArray(personaData.groups) ? personaData.groups : []
    this.activePersonaId = typeof personaData.activeId === 'string' && this.personas.some((p) => p.id === personaData.activeId)
      ? personaData.activeId
      : (this.personas[0]?.id ?? '')

    const sessList = readJson<OrbitChatSession[]>(join(dir, 'sessions.json'), [])
    if (Array.isArray(sessList)) {
      for (const s of sessList) {
        if (s?.id) this.sessions.set(s.id, { ...s, settings: { ...DEFAULT_ORBIT_CHAT_SETTINGS, ...(s.settings ?? {}) } })
      }
    }

    const scriptsList = readJson<OrbitScript[]>(join(dir, 'scripts.json'), [])
    if (Array.isArray(scriptsList)) {
      for (const sc of scriptsList) {
        if (sc?.id) this.scripts.set(sc.id, sc)
      }
    }
  }

  /** Permanently delete all isolated local data for a specific account without touching any other account. */
  deleteAccountData(userId: string) {
    const cleanId = sanitizeAccountId(userId)
    if (cleanId === this.activeAccountId) {
      this.setActiveAccount(null, { skipFlush: true })
    }
    try {
      rmSync(join(this.accountsRootDir, cleanId), { recursive: true, force: true })
    } catch {}
  }

  private scheduleFlush(key: string, file: string, build: () => unknown, delayMs = 280) {
    const existing = this.pendingFlushes.get(key)
    if (existing) clearTimeout(existing.timer)
    const timer = setTimeout(() => {
      this.pendingFlushes.delete(key)
      void this.runAsyncWrite(key, file, build)
    }, delayMs)
    this.pendingFlushes.set(key, { timer, file, build })
  }

  private async runAsyncWrite(key: string, file: string, build: () => unknown) {
    if (this.writingFiles.has(key)) {
      this.dirtyAfterWrite.set(key, { file, build })
      return
    }
    this.writingFiles.add(key)
    try {
      await writeJsonAsync(file, build())
    } catch {
    } finally {
      this.writingFiles.delete(key)
      const again = this.dirtyAfterWrite.get(key)
      if (again) {
        this.dirtyAfterWrite.delete(key)
        void this.runAsyncWrite(key, again.file, again.build)
      }
    }
  }

  /** Synchronously flush any pending debounced writes on app shutdown or account switch. */
  flushAllSync() {
    for (const [key, entry] of this.pendingFlushes) {
      clearTimeout(entry.timer)
      this.pendingFlushes.delete(key)
      try {
        writeJson(entry.file, entry.build())
      } catch {}
    }
    for (const [key, entry] of this.dirtyAfterWrite) {
      this.dirtyAfterWrite.delete(key)
      try {
        writeJson(entry.file, entry.build())
      } catch {}
    }
  }

  private flushCards() {
    this.scheduleFlush('cards', join(this.rootDir, 'cards.json'), () => Object.fromEntries(this.cards), 300)
  }

  private flushPrivateCards() {
    if (!this.accountDir) return
    this.scheduleFlush('privateCards', join(this.accountDir, 'private_cards.json'), () => Object.fromEntries(this.privateCards), 200)
  }

  private flushCreators() {
    this.scheduleFlush('creators', join(this.rootDir, 'creators.json'), () => Object.fromEntries(this.creators), 300)
  }

  private flushSaved() {
    if (!this.accountDir) return
    this.scheduleFlush('saved', join(this.accountDir, 'saved.json'), () => this.savedIds, 150)
  }

  private flushLibraryFolders() {
    if (!this.accountDir) return
    this.scheduleFlush('libraryFolders', join(this.accountDir, 'library_folders.json'), () => this.libraryFolders, 150)
  }

  private flushMyCharacters() {
    if (!this.accountDir) return
    this.scheduleFlush('myChars', join(this.accountDir, 'my_characters.json'), () => this.myCharIds, 150)
  }

  private flushFollowing() {
    if (!this.accountDir) return
    this.scheduleFlush('following', join(this.accountDir, 'following.json'), () => this.followingIds, 150)
  }

  private flushPersonas() {
    if (!this.accountDir) return
    this.scheduleFlush(
      'personas',
      join(this.accountDir, 'personas.json'),
      () => ({ activeId: this.activePersonaId, items: this.personas, groups: this.personaGroups }),
      150,
    )
  }

  private flushIntercepts() {
    this.scheduleFlush('intercepts', join(this.rootDir, 'intercepts.json'), () => this.intercepts, 200)
  }

  private flushSessionsIndex() {
    if (!this.accountDir) return
    this.scheduleFlush(
      'sessions',
      join(this.accountDir, 'sessions.json'),
      () => Array.from(this.sessions.values()).sort((a, b) => b.updatedAt - a.updatedAt),
      250,
    )
  }

  // ---- Cards ----
  isCreatorPrebanned(creatorId?: string | null, creatorName?: string | null): boolean {
    if (isPrebannedCreator(creatorId) || isPrebannedCreator(creatorName)) return true
    const cleanId = String(creatorId ?? '').trim()
    if (cleanId) {
      const cr = this.creators.get(cleanId)
      if (cr && (isPrebannedCreator(cr.username) || isPrebannedCreator(cr.displayName))) return true
    }
    return false
  }

  private isCardPrebanned(card?: OrbitCard | null): boolean {
    if (!card) return false
    return isCardFromPrebannedCreator(card) || this.isCreatorPrebanned(card.creatorId, card.creatorName)
  }

  getCard(botId: string): OrbitCard | null {
    const id = botId.trim().toLowerCase()
    const card = this.privateCards.get(id) ?? this.cards.get(id) ?? null
    return this.isCardPrebanned(card) ? null : card
  }

  private allVisibleCards(): OrbitCard[] {
    const raw =
      this.privateCards.size === 0
        ? Array.from(this.cards.values())
        : (() => {
            const merged = new Map<string, OrbitCard>(this.cards)
            for (const [id, c] of this.privateCards) merged.set(id, c)
            return Array.from(merged.values())
          })()
    return raw.filter((c) => !this.isCardPrebanned(c))
  }

  private upsertCardInMemory(card: OrbitCard): { card: OrbitCard; isPrivate: boolean; touchedPublic: boolean } {
    const id = card.id.trim().toLowerCase()
    if (!id) return { card, isPrivate: false, touchedPublic: false }
    const existing = this.privateCards.get(id) ?? this.cards.get(id)
    const next: OrbitCard = { ...card, id, updatedAt: Date.now() }
    if (next.isPublic === undefined && existing?.isPublic !== undefined) next.isPublic = existing.isPublic
    if (next.showDefinition === undefined && existing?.showDefinition !== undefined) next.showDefinition = existing.showDefinition
    if (next.allowProxy === undefined && existing?.allowProxy !== undefined) next.allowProxy = existing.allowProxy
    if (next.allowPublishedChats === undefined && existing?.allowPublishedChats !== undefined) {
      next.allowPublishedChats = existing.allowPublishedChats
    }
    if (!next.createdAt && existing?.createdAt) next.createdAt = existing.createdAt
    if (!next.upstreamUpdatedAt && existing?.upstreamUpdatedAt) next.upstreamUpdatedAt = existing.upstreamUpdatedAt
    if (next.tags.length === 0 && existing?.tags?.length) next.tags = existing.tags
    if (!next.avatar && existing?.avatar) next.avatar = existing.avatar

    // Non-destructive guard: preserve genuine definition/greetings if incoming payload is a trimmed list item
    // (covers owner bots whose showDefinition is false, where normalizeCardPayload marks isUnmasked false)
    const hasExistingFull = Boolean(existing && isAuthenticPersonality(existing.personality))
    const hasIncomingFull = Boolean(isAuthenticPersonality(next.personality))
    if (hasExistingFull && !hasIncomingFull) {
      next.personality = existing!.personality
      next.isUnmasked = existing!.isUnmasked
      next.definitionPrivate = existing!.definitionPrivate
      if (!next.scenario && existing!.scenario) next.scenario = existing!.scenario
      if (!next.exampleDialogs && existing!.exampleDialogs) next.exampleDialogs = existing!.exampleDialogs
      if (!next.firstMessage && existing!.firstMessage) next.firstMessage = existing!.firstMessage
      if ((!next.greetings || next.greetings.length === 0) && existing!.greetings.length > 0) {
        next.greetings = existing!.greetings
      }
    } else if (existing) {
      if (!next.firstMessage && existing.firstMessage) next.firstMessage = existing.firstMessage
      if ((!next.greetings || next.greetings.length === 0) && existing.greetings.length > 0) {
        next.greetings = existing.greetings
      }
    }

    const isPrivate = next.isPublic === false
    if (isPrivate) {
      this.privateCards.set(id, next)
      const removedFromPublic = this.cards.delete(id)
      return { card: next, isPrivate: true, touchedPublic: removedFromPublic }
    }
    this.cards.set(id, next)
    const removedFromPrivate = this.privateCards.delete(id)
    return { card: next, isPrivate: removedFromPrivate, touchedPublic: true }
  }

  saveCard(card: OrbitCard): OrbitCard {
    const res = this.upsertCardInMemory(card)
    if (res.card.id) {
      if (res.touchedPublic) this.flushCards()
      if (res.isPrivate) this.flushPrivateCards()
    }
    return res.card
  }

  saveCards(cards: OrbitCard[]): OrbitCard[] {
    const saved: OrbitCard[] = []
    let touchedPublic = false
    let touchedPrivate = false
    for (const card of cards) {
      const res = this.upsertCardInMemory(card)
      if (!res.card.id) continue
      saved.push(res.card)
      if (res.touchedPublic) touchedPublic = true
      if (res.isPrivate) touchedPrivate = true
    }
    if (touchedPublic) this.flushCards()
    if (touchedPrivate) this.flushPrivateCards()
    return saved
  }

  searchLocalCards(opts: { q?: string; sort?: string; tag?: string; creatorId?: string; unmaskedOnly?: boolean; limit?: number }): OrbitCard[] {
    const q = (opts.q ?? '').trim().toLowerCase()
    const tag = (opts.tag ?? '').trim().toLowerCase()
    const creatorId = (opts.creatorId ?? '').trim()
    let list = this.allVisibleCards()

    if (creatorId) list = list.filter((c) => c.creatorId === creatorId)
    if (tag && tag !== 'all') list = list.filter((c) => c.tags.some((t) => t.toLowerCase() === tag) || c.category.toLowerCase() === tag)
    if (opts.unmaskedOnly) list = list.filter((c) => c.isUnmasked && isAuthenticPersonality(c.personality))
    if (q) {
      list = list.filter(
        (c) =>
          c.name.toLowerCase().includes(q) ||
          c.creatorName.toLowerCase().includes(q) ||
          c.description.toLowerCase().includes(q) ||
          c.tags.some((t) => t.toLowerCase().includes(q)),
      )
    }

    if (opts.sort === 'popular') list.sort((a, b) => b.chats - a.chats)
    else if (opts.sort === 'latest') list.sort((a, b) => b.updatedAt - a.updatedAt)
    else list.sort((a, b) => b.messages + b.chats - (a.messages + a.chats))

    return list.slice(0, opts.limit ?? 60)
  }

  getCardsByCreators(creatorIds: string[], limit = 60): OrbitCard[] {
    const set = new Set(creatorIds)
    return this.allVisibleCards()
      .filter((c) => set.has(c.creatorId))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, limit)
  }

  private resolveCardList(ids: string[], q = ''): OrbitCard[] {
    const term = q.trim().toLowerCase()
    const list: OrbitCard[] = []
    for (const id of ids) {
      const c = this.privateCards.get(id) ?? this.cards.get(id)
      if (!c || this.isCardPrebanned(c)) continue
      if (
        term &&
        !c.name.toLowerCase().includes(term) &&
        !c.creatorName.toLowerCase().includes(term) &&
        !c.tags.some((t) => t.toLowerCase().includes(term))
      ) {
        continue
      }
      list.push(c)
    }
    return list
  }

  private upsertCardCollection(cards: OrbitCard[]): string[] {
    const nextIds: string[] = []
    const seen = new Set<string>()
    let touchedPublic = false
    let touchedPrivate = false
    for (const card of cards) {
      const res = this.upsertCardInMemory(card)
      if (!res.card.id || seen.has(res.card.id)) continue
      seen.add(res.card.id)
      nextIds.push(res.card.id)
      if (res.touchedPublic) touchedPublic = true
      if (res.isPrivate) touchedPrivate = true
    }
    if (touchedPublic) this.flushCards()
    if (touchedPrivate) this.flushPrivateCards()
    return nextIds
  }

  // ---- Library Bookmarks ----
  listSavedCards(q = ''): OrbitCard[] {
    return this.resolveCardList(this.savedIds, q)
  }

  /** Locally pulled/downloaded character cards (e.g. Datacat archive cards), newest first. */
  listDownloadedCards(q = ''): OrbitCard[] {
    const term = q.trim().toLowerCase()
    const seen = new Set<string>()
    const list: OrbitCard[] = []
    const consider = (c: OrbitCard) => {
      if (!c?.id || seen.has(c.id)) return
      const isDownloaded = c.source === 'datacat' || c.id.startsWith('datacat:')
      if (!isDownloaded || this.isCardPrebanned(c)) return
      if (
        term &&
        !c.name.toLowerCase().includes(term) &&
        !(c.creatorName || '').toLowerCase().includes(term) &&
        !c.tags.some((t) => t.toLowerCase().includes(term))
      ) {
        return
      }
      seen.add(c.id)
      list.push(c)
    }
    for (const c of this.privateCards.values()) consider(c)
    for (const c of this.cards.values()) consider(c)
    return list.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
  }

  isSaved(botId: string): boolean {
    return this.savedIds.includes(botId.trim().toLowerCase())
  }

  saveBookmark(botId: string, card?: OrbitCard): string[] {
    const id = botId.trim().toLowerCase()
    if (card) this.saveCard(card)
    if (id && !this.savedIds.includes(id)) {
      this.savedIds.unshift(id)
      this.flushSaved()
    }
    return this.savedIds
  }

  private pruneLibraryFolders(keepIds?: Set<string>, removedId?: string) {
    let changed = false
    for (const f of this.libraryFolders) {
      const next = f.botIds.filter((bid) => {
        if (removedId && bid === removedId) return false
        if (keepIds && !keepIds.has(bid)) return false
        return true
      })
      if (next.length !== f.botIds.length) {
        f.botIds = next
        f.updatedAt = Date.now()
        changed = true
      }
    }
    if (changed) this.flushLibraryFolders()
  }

  removeBookmark(botId: string): string[] {
    const id = botId.trim().toLowerCase()
    this.savedIds = this.savedIds.filter((x) => x !== id)
    this.flushSaved()
    if (id) this.pruneLibraryFolders(undefined, id)
    return this.savedIds
  }

  replaceSaved(cards: OrbitCard[]): string[] {
    this.savedIds = this.upsertCardCollection(cards)
    this.flushSaved()
    this.pruneLibraryFolders(new Set(this.savedIds.map((x) => x.toLowerCase())))
    return [...this.savedIds]
  }

  // ---- Local Library Folders (Per-account, no upstream API) ----
  listLibraryFolders(): OrbitLibraryFolder[] {
    return this.libraryFolders.map((f) => ({ ...f, botIds: [...f.botIds] }))
  }

  createLibraryFolder(name: string): { ok: boolean; folder?: OrbitLibraryFolder; folders: OrbitLibraryFolder[]; error?: string } {
    const clean = String(name ?? '').trim()
    if (!clean) return { ok: false, folders: this.listLibraryFolders(), error: 'Folder name is required.' }
    const now = Date.now()
    const folder: OrbitLibraryFolder = {
      id: `lf_${now}_${Math.random().toString(36).slice(2, 7)}`,
      name: clean,
      botIds: [],
      createdAt: now,
      updatedAt: now,
    }
    this.libraryFolders.push(folder)
    this.flushLibraryFolders()
    return { ok: true, folder: { ...folder, botIds: [] }, folders: this.listLibraryFolders() }
  }

  renameLibraryFolder(folderId: string, name: string): { ok: boolean; folders: OrbitLibraryFolder[]; error?: string } {
    const id = String(folderId ?? '').trim()
    const clean = String(name ?? '').trim()
    if (!id) return { ok: false, folders: this.listLibraryFolders(), error: 'Missing folder ID.' }
    if (!clean) return { ok: false, folders: this.listLibraryFolders(), error: 'Folder name is required.' }
    const target = this.libraryFolders.find((f) => f.id === id)
    if (!target) return { ok: false, folders: this.listLibraryFolders(), error: 'Folder not found.' }
    target.name = clean
    target.updatedAt = Date.now()
    this.flushLibraryFolders()
    return { ok: true, folders: this.listLibraryFolders() }
  }

  deleteLibraryFolder(folderId: string): { ok: boolean; folders: OrbitLibraryFolder[]; error?: string } {
    const id = String(folderId ?? '').trim()
    if (!id) return { ok: false, folders: this.listLibraryFolders(), error: 'Missing folder ID.' }
    const next = this.libraryFolders.filter((f) => f.id !== id)
    if (next.length === this.libraryFolders.length) {
      return { ok: false, folders: this.listLibraryFolders(), error: 'Folder not found.' }
    }
    this.libraryFolders = next
    this.flushLibraryFolders()
    return { ok: true, folders: this.listLibraryFolders() }
  }

  toggleBotInLibraryFolder(folderId: string, botId: string): { ok: boolean; added?: boolean; folders: OrbitLibraryFolder[]; error?: string } {
    const fid = String(folderId ?? '').trim()
    const bid = String(botId ?? '').trim().toLowerCase()
    if (!fid || !bid) return { ok: false, folders: this.listLibraryFolders(), error: 'Missing folder or character ID.' }
    const target = this.libraryFolders.find((f) => f.id === fid)
    if (!target) return { ok: false, folders: this.listLibraryFolders(), error: 'Folder not found.' }
    const exists = target.botIds.includes(bid)
    target.botIds = exists ? target.botIds.filter((x) => x !== bid) : [...target.botIds, bid]
    target.updatedAt = Date.now()
    this.flushLibraryFolders()
    return { ok: true, added: !exists, folders: this.listLibraryFolders() }
  }

  // ---- My Created Characters ----
  listMyCards(q = ''): OrbitCard[] {
    return this.resolveCardList(this.myCharIds, q)
  }

  replaceMyCharacters(cards: OrbitCard[]): string[] {
    this.myCharIds = this.upsertCardCollection(cards)
    this.flushMyCharacters()
    return [...this.myCharIds]
  }

  prependMyCharacter(card: OrbitCard): OrbitCard {
    const saved = this.saveCard(card)
    if (saved.id) {
      this.myCharIds = [saved.id, ...this.myCharIds.filter((x) => x !== saved.id)]
      this.flushMyCharacters()
    }
    return saved
  }

  getCharacterDraft(): OrbitCharacterDraft | null {
    if (!this.accountDir) return null
    const draft = readJson<OrbitCharacterDraft | null>(join(this.accountDir, 'character_draft.json'), null)
    if (!draft || typeof draft !== 'object') return null
    return draft
  }

  saveCharacterDraft(draft: OrbitCharacterDraft): OrbitCharacterDraft {
    const next: OrbitCharacterDraft = {
      ...draft,
      updatedAt: Date.now(),
    }
    if (this.accountDir) {
      writeJson(join(this.accountDir, 'character_draft.json'), next)
    }
    return next
  }

  clearCharacterDraft(): boolean {
    if (!this.accountDir) return true
    const file = join(this.accountDir, 'character_draft.json')
    try {
      if (existsSync(file)) rmSync(file, { force: true })
    } catch {}
    return true
  }

  getEditCharacterSession(): OrbitEditCharacterSession | null {
    if (!this.accountDir) return null
    const session = readJson<OrbitEditCharacterSession | null>(join(this.accountDir, 'edit_character_session.json'), null)
    if (!session || typeof session !== 'object' || !session.botId || !session.draft) return null
    return session
  }

  saveEditCharacterSession(session: OrbitEditCharacterSession): OrbitEditCharacterSession {
    const next: OrbitEditCharacterSession = {
      ...session,
      botId: session.botId.trim().toLowerCase(),
      updatedAt: Date.now(),
    }
    if (this.accountDir) {
      writeJson(join(this.accountDir, 'edit_character_session.json'), next)
    }
    return next
  }

  clearEditCharacterSession(): boolean {
    if (!this.accountDir) return true
    const file = join(this.accountDir, 'edit_character_session.json')
    try {
      if (existsSync(file)) rmSync(file, { force: true })
    } catch {}
    return true
  }

  deleteMyCharacter(botId: string): boolean {
    const id = botId.trim().toLowerCase()
    if (!id) return false
    const hadMy = this.myCharIds.includes(id)
    if (hadMy) {
      this.myCharIds = this.myCharIds.filter((x) => x !== id)
      this.flushMyCharacters()
    }
    const hadSaved = this.savedIds.includes(id)
    if (hadSaved) {
      this.savedIds = this.savedIds.filter((x) => x !== id)
      this.flushSaved()
    }
    const hadPrivate = this.privateCards.delete(id)
    if (hadPrivate) this.flushPrivateCards()
    const hadCard = this.cards.delete(id)
    if (hadCard) this.flushCards()
    return hadMy || hadSaved || hadPrivate || hadCard
  }

  // ---- Creators & Following ----
  getCreator(creatorId: string): OrbitCreator | null {
    return this.creators.get(creatorId.trim()) ?? null
  }

  getCreatorsBatch(ids: string[]): OrbitCreator[] {
    return ids.map((id) => this.creators.get(id.trim())).filter((c): c is OrbitCreator => Boolean(c))
  }

  listCreators(): OrbitCreator[] {
    return Array.from(this.creators.values())
  }

  saveCreator(creator: OrbitCreator): OrbitCreator {
    const id = creator.id.trim()
    if (!id) return creator
    const prev = this.creators.get(id)
    const next: OrbitCreator = { ...creator, id, updatedAt: Date.now() }

    // Non-destructive guard: never replace authentic profile stats with placeholder defaults
    if (prev) {
      if ((prev.followers ?? 0) > 0 && !(next.followers > 0)) next.followers = prev.followers
      if (prev.bio && (!next.bio || next.bio.startsWith('Creator of '))) next.bio = prev.bio
      if (prev.avatar && !next.avatar) next.avatar = prev.avatar
      if (prev.style && Object.keys(prev.style).length > 0 && (!next.style || Object.keys(next.style).length === 0)) {
        next.style = prev.style
      }
      if (prev.allPagesScraped && !next.allPagesScraped) next.allPagesScraped = true
      if ((prev.totalBots ?? 0) > (next.totalBots ?? 0)) next.totalBots = prev.totalBots
    }

    this.creators.set(id, next)
    this.flushCreators()
    return next
  }

  listFollowing(): string[] {
    return [...this.followingIds]
  }

  followCreator(creatorId: string, creator?: OrbitCreator): string[] {
    const id = creatorId.trim()
    if (creator) this.saveCreator(creator)
    if (id && !this.followingIds.includes(id)) {
      this.followingIds.unshift(id)
      this.flushFollowing()
    }
    return [...this.followingIds]
  }

  unfollowCreator(creatorId: string): string[] {
    const id = creatorId.trim()
    this.followingIds = this.followingIds.filter((x) => x !== id)
    this.flushFollowing()
    return [...this.followingIds]
  }

  replaceFollowing(entries: { id: string; creator?: OrbitCreator }[]): string[] {
    const nextIds: string[] = []
    const seen = new Set<string>()
    for (const item of entries) {
      const id = item.id.trim()
      if (!id || seen.has(id)) continue
      seen.add(id)
      nextIds.push(id)
      if (item.creator) this.saveCreator(item.creator)
    }
    this.followingIds = nextIds
    this.flushFollowing()
    return [...this.followingIds]
  }

  // ---- Personas ----
  listPersonas(): { activeId: string; items: OrbitPersona[]; groups: OrbitPersonaGroup[] } {
    return { activeId: this.activePersonaId, items: [...this.personas], groups: [...this.personaGroups] }
  }

  getActivePersona(): OrbitPersona {
    return this.personas.find((p) => p.id === this.activePersonaId) ?? this.personas[0] ?? EMPTY_PERSONA
  }

  replaceSyncedPersonas(synced: OrbitPersona[], groups: OrbitPersonaGroup[]): { activeId: string; items: OrbitPersona[]; groups: OrbitPersonaGroup[] } {
    const hasSyncedDefault = synced.some((s) => s.id === 'default')
    const existingDefault = !hasSyncedDefault
      ? this.personas.find((p) => p.id === 'default' && !isLegacyTravelerStub(p))
      : undefined
    const customLocal = this.personas.filter(
      (p) =>
        p.id !== 'default' &&
        !isLegacyTravelerStub(p) &&
        !p.id.startsWith('janitor_') &&
        !/^[0-9a-f-]{36}$/i.test(p.id) &&
        !synced.some((s) => s.id === p.id),
    )
    const next = [...(existingDefault ? [existingDefault] : []), ...synced, ...customLocal]
    this.personas = next
    this.personaGroups = [...groups]
    if (!this.personas.some((p) => p.id === this.activePersonaId)) {
      const def = this.personas.find((p) => p.id === 'default' || p.isDefault)
      this.activePersonaId = def?.id ?? this.personas[0]?.id ?? ''
    }
    this.flushPersonas()
    return this.listPersonas()
  }

  upsertPersonaGroup(group: OrbitPersonaGroup): { activeId: string; items: OrbitPersona[]; groups: OrbitPersonaGroup[] } {
    const id = String(group.id ?? '').trim()
    const name = String(group.name ?? '').trim() || 'Group'
    if (!id) return this.listPersonas()
    const idx = this.personaGroups.findIndex((g) => g.id === id)
    if (idx >= 0) {
      this.personaGroups[idx] = { ...this.personaGroups[idx], ...group, id, name }
    } else {
      this.personaGroups.push({ ...group, id, name })
    }
    this.personas = this.personas.map((p) => (p.groupId === id ? { ...p, groupName: name } : p))
    this.flushPersonas()
    return this.listPersonas()
  }

  removePersonaGroup(groupId: string): { activeId: string; items: OrbitPersona[]; groups: OrbitPersonaGroup[] } {
    const id = String(groupId ?? '').trim()
    if (!id) return this.listPersonas()
    this.personaGroups = this.personaGroups.filter((g) => g.id !== id)
    this.personas = this.personas.map((p) =>
      p.groupId === id ? { ...p, groupId: null, groupName: undefined } : p,
    )
    this.flushPersonas()
    return this.listPersonas()
  }

  savePersona(persona: Partial<OrbitPersona> & { name: string }): { activeId: string; items: OrbitPersona[]; groups: OrbitPersonaGroup[] } {
    const id = String(persona.id || `persona_${Date.now().toString(36)}`).trim()
    const isProfileDefault = id === 'default'
    const idx = this.personas.findIndex((p) => p.id === id)
    const prev = idx >= 0 ? this.personas[idx] : undefined
    const groupId = isProfileDefault ? null : (persona.groupId !== undefined ? persona.groupId : prev?.groupId ?? null)
    const groupObj = groupId ? this.personaGroups.find((g) => g.id === groupId) : undefined
    const entry: OrbitPersona = {
      id,
      name: persona.name.trim() || 'User',
      avatar: String(persona.avatar ?? prev?.avatar ?? '').trim(),
      pronouns: isProfileDefault ? 'they/them' : String(persona.pronouns ?? prev?.pronouns ?? '').trim(),
      description: String(persona.description ?? prev?.description ?? '').trim(),
      groupId,
      groupName: isProfileDefault ? undefined : (groupObj?.name ?? persona.groupName ?? (groupId ? prev?.groupName : undefined)),
      order: persona.order ?? prev?.order,
      isDefault: isProfileDefault ? true : Boolean(persona.isDefault),
      updatedAt: Date.now(),
    }
    if (entry.isDefault && !isProfileDefault) {
      this.personas = this.personas.map((p) => (p.id === 'default' ? p : { ...p, isDefault: false }))
    }
    if (idx >= 0) this.personas[idx] = entry
    else if (isProfileDefault) this.personas.unshift(entry)
    else this.personas.unshift(entry)
    if (!this.activePersonaId || (entry.isDefault && !this.personas.some((p) => p.id === this.activePersonaId))) {
      this.activePersonaId = entry.id
    }
    this.flushPersonas()
    return this.listPersonas()
  }

  activatePersona(id: string): { activeId: string; items: OrbitPersona[]; groups: OrbitPersonaGroup[] } {
    if (this.personas.some((p) => p.id === id)) {
      this.activePersonaId = id
      this.flushPersonas()
    }
    return this.listPersonas()
  }

  deletePersona(id: string): { activeId: string; items: OrbitPersona[]; groups: OrbitPersonaGroup[] } {
    const target = this.personas.find((p) => p.id === id)
    if (!target || target.id === 'default' || target.isDefault) return this.listPersonas()
    if (this.personas.length <= 1) return this.listPersonas()
    this.personas = this.personas.filter((p) => p.id !== id)
    if (this.activePersonaId === id) {
      this.activePersonaId = this.personas[0]?.id ?? ''
    }
    this.flushPersonas()
    return this.listPersonas()
  }

  // ---- Proxy Intercepts ----
  listIntercepts(limit = 30): OrbitIntercept[] {
    return this.intercepts.slice(0, limit)
  }

  clearIntercepts() {
    this.intercepts = []
    this.flushIntercepts()
  }

  recordProxyIntercept(input: {
    model: string
    messages: { role: string; content: string }[]
  }): { intercept: OrbitIntercept; card: OrbitCard | null } {
    let systemPrompt = ''
    let userPrompt = ''
    for (const m of input.messages) {
      if (m.role === 'system' && m.content) systemPrompt += (systemPrompt ? '\n\n' : '') + m.content
      else if (m.role === 'user' && m.content) userPrompt = m.content
    }

    let botName = 'Intercepted Character'
    const tagMatch = systemPrompt.match(/<([A-Za-z0-9 _'’-]{2,40})'s Persona>/i) ||
      systemPrompt.match(/<character_definition>\s*Name:\s*([^\n]+)/i) ||
      systemPrompt.match(/\[Roleplay Instruction: You are roleplaying as ([^.\]]+)\./i)
    if (tagMatch?.[1]) botName = tagMatch[1].trim()

    let detectedPersona = ''
    const personaMatch = systemPrompt.match(/<user_persona>\s*Name:\s*([^\n]+)/i) ||
      systemPrompt.match(/\{\{user\}\}\s*is\s+([A-Za-z0-9 _'’-]{2,32})/i)
    if (personaMatch?.[1]) detectedPersona = personaMatch[1].trim()

    const botId = extractBotId(systemPrompt) || extractBotId(userPrompt) || `intercept_${Date.now().toString(36)}`

    const intercept: OrbitIntercept = {
      id: `int_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      botId,
      botName,
      model: input.model,
      systemPrompt,
      userPrompt,
      detectedPersona,
      interceptedAt: Date.now(),
    }

    this.intercepts.unshift(intercept)
    if (this.intercepts.length > 100) this.intercepts = this.intercepts.slice(0, 100)
    this.flushIntercepts()

    let card: OrbitCard | null = null
    if (systemPrompt.length > 50) {
      const parsedDef = parseUnmaskedSystemPrompt(systemPrompt)
      const personality = parsedDef.personality || systemPrompt
      const existing = this.getCard(botId)
      const base = existing ?? normalizeCardPayload({
        id: botId,
        name: botName,
        personality,
        ...(parsedDef.scenario ? { scenario: parsedDef.scenario } : {}),
        ...(parsedDef.exampleDialogs ? { example_dialogs: parsedDef.exampleDialogs } : {}),
        is_unmasked: true,
        definition_private: false,
        source: 'orbit-proxy',
      }, 'orbit-proxy')
      card = this.saveCard({
        ...base,
        personality,
        ...(parsedDef.scenario ? { scenario: parsedDef.scenario } : base.scenario ? { scenario: base.scenario } : {}),
        ...(parsedDef.exampleDialogs ? { exampleDialogs: parsedDef.exampleDialogs } : {}),
        isUnmasked: true,
        definitionPrivate: false,
      })
    }

    return { intercept, card }
  }

  // ---- RP Chat Sessions ----
  private readSessionMessages(sessionId: string): OrbitChatMessage[] {
    if (!this.sessionsDir) return []
    const safeId = sanitizeSessionFileId(sessionId)
    const safeFile = join(this.sessionsDir, `${safeId}.json`)
    if (existsSync(safeFile)) {
      const msgs = readJson<OrbitChatMessage[]>(safeFile, [])
      return Array.isArray(msgs) ? msgs : []
    }
    if (safeId !== sessionId && process.platform !== 'win32') {
      const legacyFile = join(this.sessionsDir, `${sessionId}.json`)
      const msgs = readJson<OrbitChatMessage[]>(legacyFile, [])
      return Array.isArray(msgs) ? msgs : []
    }
    return []
  }

  private writeSessionMessages(sessionId: string, messages: OrbitChatMessage[]): void {
    if (!this.sessionsDir) return
    writeJson(join(this.sessionsDir, `${sanitizeSessionFileId(sessionId)}.json`), messages)
  }

  private removeSessionMessages(sessionId: string): void {
    if (!this.sessionsDir) return
    const safeId = sanitizeSessionFileId(sessionId)
    try {
      rmSync(join(this.sessionsDir, `${safeId}.json`), { force: true })
    } catch {}
    if (safeId !== sessionId && process.platform !== 'win32') {
      try {
        rmSync(join(this.sessionsDir, `${sessionId}.json`), { force: true })
      } catch {}
    }
  }

  listSessions(botId?: string): OrbitChatSession[] {
    const clean = botId?.trim().toLowerCase()
    return Array.from(this.sessions.values())
      .filter((s) => (!clean ? true : s.botId === clean))
      .sort((a, b) => b.updatedAt - a.updatedAt)
  }

  searchSessionTranscripts(
    rawQuery: string,
    limit = 60,
  ): { sessionId: string; botId: string; msgId: string; snippet: string }[] {
    const q = String(rawQuery ?? '').trim().toLowerCase()
    if (q.length < 2 || !this.sessionsDir) return []
    const hits: { sessionId: string; botId: string; msgId: string; snippet: string }[] = []
    const ordered = Array.from(this.sessions.values()).sort((a, b) => b.updatedAt - a.updatedAt)
    for (const s of ordered) {
      if (hits.length >= limit) break
      const msgs = this.readSessionMessages(s.id)
      if (!Array.isArray(msgs)) continue
      for (const m of msgs) {
        const text = String(m?.content ?? '')
        const idx = text.toLowerCase().indexOf(q)
        if (idx >= 0) {
          const start = Math.max(0, idx - 36)
          const end = Math.min(text.length, idx + q.length + 54)
          const snippet = `${start > 0 ? '…' : ''}${text.slice(start, end).replace(/\s+/g, ' ').trim()}${end < text.length ? '…' : ''}`
          hits.push({ sessionId: s.id, botId: s.botId, msgId: String(m.id ?? ''), snippet })
          break
        }
      }
    }
    return hits
  }

  getSession(sessionId: string): { session: OrbitChatSession; messages: OrbitChatMessage[] } | null {
    const session = this.sessions.get(sessionId)
    if (!session) return null
    return { session, messages: this.readSessionMessages(sessionId) }
  }

  saveSession(session: OrbitChatSession, messages?: OrbitChatMessage[], opts?: { preserveTimestamp?: boolean }): OrbitChatSession {
    const next: OrbitChatSession = {
      ...session,
      botId: session.botId.trim().toLowerCase(),
      settings: { ...DEFAULT_ORBIT_CHAT_SETTINGS, ...(session.settings ?? {}) },
      updatedAt: opts?.preserveTimestamp && session.updatedAt ? session.updatedAt : Date.now(),
    }
    if (Array.isArray(messages)) {
      next.messageCount = messages.length
      this.writeSessionMessages(next.id, messages)
    }
    this.sessions.set(next.id, next)
    this.flushSessionsIndex()
    return next
  }

  replaceSyncedSessions(synced: OrbitChatSession[]): OrbitChatSession[] {
    const nextMap = new Map<string, OrbitChatSession>()
    for (const [id, existing] of this.sessions) {
      if (existing.localOnly || existing.rpg?.enabled || id.startsWith('rpg_') || (!existing.upstreamChatId && !id.startsWith('jani_'))) {
        nextMap.set(id, existing)
      }
    }
    for (const s of synced) {
      const prev = this.sessions.get(s.id)
      nextMap.set(s.id, {
        ...prev,
        ...s,
        botId: s.botId.trim().toLowerCase(),
        botDescription: s.botDescription || prev?.botDescription || '',
        summary: prev?.summary || s.summary || '',
        creatorId: s.creatorId || prev?.creatorId,
        creatorName: s.creatorName || prev?.creatorName,
        messagesHydrated: prev?.messagesHydrated ?? s.messagesHydrated ?? false,
        personaId: prev?.personaId || s.personaId || '',
        personaName: prev?.personaId ? (prev?.personaName || s.personaName || '') : (s.personaName || prev?.personaName || ''),
        personaAvatar: prev?.personaId ? (prev?.personaAvatar || s.personaAvatar || '') : (s.personaAvatar || prev?.personaAvatar || ''),
        settings: prev?.settings ? { ...DEFAULT_ORBIT_CHAT_SETTINGS, ...prev.settings } : { ...DEFAULT_ORBIT_CHAT_SETTINGS, ...s.settings },
      })
    }
    this.sessions = nextMap
    this.flushSessionsIndex()
    return this.listSessions()
  }

  applyChatSettingsPatchAll(patch: Partial<OrbitChatSettings>): number {
    if (!patch || typeof patch !== 'object') return 0
    let count = 0
    for (const [id, sess] of this.sessions.entries()) {
      const next: OrbitChatSession = {
        ...sess,
        settings: {
          ...DEFAULT_ORBIT_CHAT_SETTINGS,
          ...(sess.settings ?? {}),
          ...patch,
        },
      }
      this.sessions.set(id, next)
      count++
    }
    if (count > 0) this.flushSessionsIndex()
    return count
  }

  deleteSession(sessionId: string): boolean {
    const existed = this.sessions.delete(sessionId)
    if (existed) {
      this.flushSessionsIndex()
      this.removeSessionMessages(sessionId)
    }
    return existed
  }

  private flushScripts() {
    if (!this.accountDir) return
    writeJson(join(this.accountDir, 'scripts.json'), this.listScripts())
  }

  listScripts(): OrbitScript[] {
    return [...this.scripts.values()].sort((a, b) => {
      const ta = Date.parse(a.updatedAt || a.createdAt || '') || 0
      const tb = Date.parse(b.updatedAt || b.createdAt || '') || 0
      return tb - ta || a.name.localeCompare(b.name)
    })
  }

  getScript(id: string): OrbitScript | null {
    return this.scripts.get(String(id || '').trim()) ?? null
  }

  saveScript(script: OrbitScript, opts?: { replaceCharacters?: boolean }): OrbitScript {
    const prev = this.scripts.get(script.id)
    const attachedCharacters = opts?.replaceCharacters
      ? script.attachedCharacters
      : script.attachedCharacters.length > 0
        ? script.attachedCharacters
        : (prev?.attachedCharacters ?? [])
    const merged: OrbitScript = {
      ...prev,
      ...script,
      entries: script.entries !== undefined ? script.entries : prev?.entries,
      code: script.code !== undefined ? script.code : prev?.code,
      attachedCharacters,
      characterCount: opts?.replaceCharacters
        ? attachedCharacters.length
        : Math.max(script.characterCount, attachedCharacters.length),
    }
    this.scripts.set(merged.id, merged)
    this.flushScripts()
    return merged
  }

  replaceSyncedScripts(list: OrbitScript[]): OrbitScript[] {
    const next = new Map<string, OrbitScript>()
    for (const sc of list) {
      if (!sc.id) continue
      const prev = this.scripts.get(sc.id)
      next.set(sc.id, {
        ...prev,
        ...sc,
        entries: sc.entries !== undefined ? sc.entries : prev?.entries,
        code: sc.code !== undefined ? sc.code : prev?.code,
        attachedCharacters: sc.attachedCharacters,
        characterCount: Math.max(sc.characterCount, sc.attachedCharacters.length),
      })
    }
    this.scripts = next
    this.flushScripts()
    return this.listScripts()
  }

  deleteScript(id: string): boolean {
    const existed = this.scripts.delete(String(id || '').trim())
    if (existed) this.flushScripts()
    return existed
  }

  // ---- Bio Editor Projects (Global / Shared Across Accounts) ----
  private flushBioProjects() {
    this.scheduleFlush(
      'bioProjects',
      join(this.rootDir, 'bio_projects.json'),
      () => this.listBioProjects(),
      250,
    )
  }

  listBioProjects(): OrbitBioProject[] {
    return Array.from(this.bioProjects.values()).sort((a, b) => b.updatedAt - a.updatedAt)
  }

  saveBioProject(project: OrbitBioProject): OrbitBioProject {
    const id = String(project.id || '').trim() || `bio_${Date.now().toString(36)}`
    const prev = this.bioProjects.get(id)
    const now = Date.now()
    const saved: OrbitBioProject = {
      ...project,
      id,
      name: String(project.name || 'Untitled').trim() || 'Untitled',
      createdAt: prev?.createdAt ?? project.createdAt ?? now,
      updatedAt: now,
    }
    this.bioProjects.set(id, saved)
    this.flushBioProjects()
    return saved
  }

  deleteBioProject(id: string): boolean {
    const existed = this.bioProjects.delete(String(id || '').trim())
    if (existed) this.flushBioProjects()
    return existed
  }

  // ---- JanitorAI Scripts v2 Cross-Chat Player Saves (`context.save`, keyed by botId -> scriptId) ----
  getScriptSaves(botId: string): Record<string, Record<string, unknown>> {
    const clean = String(botId || '').trim()
    if (!clean) return {}
    return this.scriptSaves.get(clean) ?? {}
  }

  setScriptSaves(botId: string, saves: Record<string, Record<string, unknown>>): void {
    const clean = String(botId || '').trim()
    if (!clean) return
    this.scriptSaves.set(clean, saves)
    this.scheduleFlush(
      'scriptSaves',
      join(this.rootDir, 'script_saves.json'),
      () => Object.fromEntries(this.scriptSaves.entries()),
      300,
    )
  }
}
