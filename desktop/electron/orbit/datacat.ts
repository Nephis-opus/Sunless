import { BrowserWindow, type DownloadItem, type WebContents } from 'electron'
import { readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  isPrebannedCreator,
  type DatacatArchiveItem,
  type DatacatArchiveParams,
  type DatacatArchiveResult,
  type DatacatArchiveSort,
  type DatacatCreatorInfoResult,
  type DatacatCreatorRankResult,
  type DatacatCreatorRow,
  type DatacatRankingParams,
  type DatacatRankingResult,
  type DatacatSortBy,
  type DatacatTagOption,
} from '../../shared/orbit'

const DATACAT_ORIGIN = 'https://datacat.run'
const DATACAT_CREATORS_URL = `${DATACAT_ORIGIN}/creators`
const DATACAT_PARTITION = 'persist:datacat-guest'
const CACHE_TTL_MS = 60_000
const LOAD_TIMEOUT_MS = 20_000
const TOKEN_WAIT_MS = 8_000

const ALLOWED_SORTS = new Set<DatacatSortBy>([
  'total_chats',
  'total_messages',
  'followers',
  'char_count',
  'avg_messages_per_chat',
])

const GENDER_TAGS = new Set(['male', 'female'])
const GENDER_BATCH_SIZE = 50
const GENDER_MAX_BATCHES_PER_CALL = 6
const RANK_CHUNK_TTL_MS = 10 * 60_000

interface RankChunk {
  exp: number
  offset: number
  total: number
  firstVal: number
  lastVal: number
  list: DatacatCreatorRow[]
}

interface GenderBucket {
  exp: number
  items: DatacatCreatorRow[]
  nextOffset: number
  total: number
  lastUpdatedAt: string
  tags: DatacatTagOption[]
  sourceTotals?: { janitor?: number; saucepan?: number }
  done: boolean
}

let hostWin: BrowserWindow | null = null
let downloadPopupWin: BrowserWindow | null = null
let bootPromise: Promise<BrowserWindow> | null = null
let sessionToken = ''
let hookInstalled = false
const rankingCache = new Map<string, { exp: number; data: DatacatRankingResult }>()
const genderBuckets = new Map<string, GenderBucket>()
const rankCache = new Map<string, { exp: number; data: DatacatCreatorRankResult }>()
const rankChunkCache = new Map<string, RankChunk[]>()

function recordRankChunk(
  bucketKey: string,
  offset: number,
  total: number,
  list: DatacatCreatorRow[],
  sortBy: DatacatSortBy,
): void {
  if (list.length === 0) return
  const now = Date.now()
  const existing = (rankChunkCache.get(bucketKey) || []).filter((c) => now < c.exp && c.offset !== offset)
  existing.push({
    exp: now + RANK_CHUNK_TTL_MS,
    offset,
    total,
    firstVal: getSortMetric(list[0], sortBy),
    lastVal: getSortMetric(list[list.length - 1], sortBy),
    list,
  })
  existing.sort((a, b) => a.offset - b.offset)
  if (existing.length > 60) existing.splice(0, existing.length - 60)
  rankChunkCache.set(bucketKey, existing)
}

function getSortMetric(row: DatacatCreatorRow, sortBy: DatacatSortBy): number {
  switch (sortBy) {
    case 'total_messages':
      return row.totalMessages
    case 'followers':
      return row.followersCount
    case 'char_count':
      return row.charCount
    case 'avg_messages_per_chat':
      return row.avgMessagesPerChat
    case 'total_chats':
    default:
      return row.totalChats
  }
}

function matchesGenderMajority(row: DatacatCreatorRow, tag: 'male' | 'female'): boolean {
  let maleCount = 0
  let femaleCount = 0
  for (const t of row.topTags) {
    if (t.slug === 'male') maleCount = t.count
    else if (t.slug === 'female') femaleCount = t.count
  }
  if (maleCount === 0 && femaleCount === 0) return true
  return tag === 'female' ? femaleCount >= maleCount : maleCount >= femaleCount
}

function readHeaderCaseInsensitive(headers: Record<string, string | string[]> | undefined, name: string): string {
  if (!headers) return ''
  const target = name.toLowerCase()
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() !== target) continue
    const val = Array.isArray(v) ? v[0] : v
    if (typeof val === 'string' && val.trim()) return val.trim()
  }
  return ''
}

function normalizeRow(raw: any): DatacatCreatorRow | null {
  if (!raw || typeof raw !== 'object') return null
  const creatorId = String(raw.creatorId ?? raw.creator_id ?? raw.id ?? '').trim()
  if (!creatorId) return null
  const userName = String(raw.userName ?? raw.user_name ?? raw.username ?? 'Creator').trim() || 'Creator'
  const avatar = String(
    raw.avatarDisplayUrl ??
      raw.avatar_display_url ??
      raw.avatarSourceUrl ??
      raw.avatar_source_url ??
      raw.avatarSelfArchiveUrl ??
      raw.avatar_self_archive_url ??
      '',
  ).trim()
  const rawTags = Array.isArray(raw.topTags ?? raw.top_tags) ? (raw.topTags ?? raw.top_tags) : []
  const topTags = rawTags
    .map((t: any) => {
      if (!t || typeof t !== 'object') return null
      const name = String(t.name ?? t.slug ?? '').trim()
      const slug = String(t.slug ?? name).trim().toLowerCase()
      if (!name) return null
      return { name, slug, count: Number(t.count ?? 0) || 0 }
    })
    .filter((t: any): t is { name: string; slug: string; count: number } => Boolean(t))

  return {
    creatorId,
    userName,
    avatar,
    charCount: Number(raw.charCount ?? raw.char_count ?? 0) || 0,
    followersCount: Number(raw.followersCount ?? raw.followers_count ?? 0) || 0,
    totalChats: Number(raw.totalChats ?? raw.total_chats ?? 0) || 0,
    totalMessages: Number(raw.totalMessages ?? raw.total_messages ?? 0) || 0,
    avgMessagesPerChat: Number(raw.avgMessagesPerChat ?? raw.avg_messages_per_chat ?? 0) || 0,
    profileUrl: String(raw.profileUrl ?? raw.profile_url ?? `https://janitorai.com/profiles/${creatorId}`).trim(),
    profileCreatedAt: String(raw.profileCreatedAt ?? raw.profile_created_at ?? '').trim(),
    extractedUpdateAt: String(raw.extractedUpdateAt ?? raw.extracted_update_at ?? '').trim(),
    topTags,
  }
}

function normalizeTag(raw: any): DatacatTagOption | null {
  if (!raw || typeof raw !== 'object') return null
  const slug = String(raw.slug ?? '').trim().toLowerCase()
  const name = String(raw.name ?? slug).trim()
  if (!slug || !name) return null
  return {
    slug,
    name,
    creatorCount: Number(raw.creatorCount ?? raw.creator_count ?? 0) || 0,
    characterCount: Number(raw.characterCount ?? raw.character_count ?? 0) || 0,
  }
}

async function waitForSessionToken(timeoutMs = TOKEN_WAIT_MS): Promise<string> {
  if (sessionToken) return sessionToken
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (sessionToken) return sessionToken
    await new Promise((r) => setTimeout(r, 150))
  }
  return sessionToken
}

async function ensureDatacatWindow(forceReload = false): Promise<BrowserWindow> {
  if (hostWin && !hostWin.isDestroyed()) {
    if (forceReload) {
      sessionToken = ''
      await hostWin.loadURL(DATACAT_CREATORS_URL)
      await waitForSessionToken()
    } else if (!sessionToken) {
      await waitForSessionToken(2_500)
    }
    return hostWin
  }
  if (bootPromise) return bootPromise

  bootPromise = (async () => {
    const bw = new BrowserWindow({
      show: false,
      width: 1280,
      height: 800,
      webPreferences: {
        partition: DATACAT_PARTITION,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    })
    bw.webContents.setAudioMuted(true)
    bw.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    bw.on('closed', () => {
      if (hostWin === bw) {
        hostWin = null
        sessionToken = ''
      }
    })

    if (!hookInstalled) {
      hookInstalled = true
      bw.webContents.session.webRequest.onBeforeSendHeaders(
        { urls: [`${DATACAT_ORIGIN}/api/*`] },
        (details, cb) => {
          const tok = readHeaderCaseInsensitive(details.requestHeaders, 'x-session-token')
          if (tok) sessionToken = tok
          cb({ requestHeaders: details.requestHeaders })
        },
      )
    }

    const loadDone = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error('Timed out loading Datacat'))
      }, LOAD_TIMEOUT_MS)
      const finish = () => {
        clearTimeout(timer)
        resolve()
      }
      bw.webContents.once('did-finish-load', finish)
      bw.webContents.once('did-fail-load', (_ev, code, desc, _url, isMainFrame) => {
        if (!isMainFrame) return
        clearTimeout(timer)
        reject(new Error(`Failed to load Datacat (${code}: ${desc})`))
      })
    })

    try {
      await bw.loadURL(DATACAT_CREATORS_URL)
      await loadDone
      hostWin = bw
      await waitForSessionToken()
      return bw
    } catch (err) {
      if (!bw.isDestroyed()) bw.destroy()
      throw err
    } finally {
      bootPromise = null
    }
  })()

  return bootPromise
}

async function runPageFetch(
  bw: BrowserWindow,
  pathAndQuery: string,
): Promise<{ ok: boolean; status: number; json: any; text: string }> {
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (sessionToken) headers['X-Session-Token'] = sessionToken

  return (await bw.webContents.executeJavaScript(
    `(async () => {
      try {
        const r = await fetch(${JSON.stringify(pathAndQuery)}, {
          credentials: 'include',
          headers: ${JSON.stringify(headers)},
        });
        const text = await r.text();
        let json = null;
        try { json = JSON.parse(text); } catch {}
        return { ok: r.ok, status: r.status, json, text: r.ok ? '' : text.slice(0, 300) };
      } catch (e) {
        return { ok: false, status: 0, json: null, text: String(e && e.message || e) };
      }
    })()`,
    true,
  )) as { ok: boolean; status: number; json: any; text: string }
}

async function fetchRawRankingPage(
  limit: number,
  offset: number,
  sortBy: DatacatSortBy,
  sortDir: 'asc' | 'desc',
  tag: string,
  search: string,
  tagsLimitOverride?: number,
): Promise<{ ok: true; data: any } | { ok: false; status?: number; error: string }> {
  const tagsLimit = tagsLimitOverride !== undefined ? tagsLimitOverride : search ? 0 : 120
  const qs = new URLSearchParams({
    limit: String(limit),
    offset: String(offset),
    sortBy,
    sortDir,
    tagsLimit: String(tagsLimit),
  })
  if (tag && tag !== 'all') {
    qs.set('tags', tag)
  }
  if (search) {
    qs.set('search', search)
  }
  const pathAndQuery = `/api/creators/ranking?${qs.toString()}`

  let bw = await ensureDatacatWindow(false)
  if (bw.isDestroyed()) {
    return { ok: false, error: 'Datacat session window closed' }
  }

  let res = await runPageFetch(bw, pathAndQuery)
  if (res?.status === 401) {
    // Guest session expired or hadn't finished initializing — reload Datacat once and retry.
    bw = await ensureDatacatWindow(true)
    if (!bw.isDestroyed()) {
      res = await runPageFetch(bw, pathAndQuery)
    }
  }

  if (!res || !res.ok || !res.json || res.json.success === false) {
    const msg =
      res?.json?.message ||
      res?.json?.error ||
      (res?.status ? `Datacat returned HTTP ${res.status}` : res?.text || 'Datacat request failed')
    return { ok: false, status: res?.status, error: String(msg) }
  }

  return { ok: true, data: res.json }
}

function toNormalizedTags(data: any): DatacatTagOption[] {
  return (Array.isArray(data?.tags) ? data.tags : [])
    .map(normalizeTag)
    .filter((t: DatacatTagOption | null): t is DatacatTagOption => Boolean(t))
}

function toSourceTotals(data: any): { janitor?: number; saucepan?: number } | undefined {
  if (!data?.sourceTotals) return undefined
  return {
    janitor: Number(data.sourceTotals?.janitor?.total ?? 0) || 0,
    saucepan: Number(data.sourceTotals?.saucepan?.total ?? 0) || 0,
  }
}

export async function fetchDatacatRanking(params: DatacatRankingParams = {}): Promise<DatacatRankingResult> {
  const limit = Math.max(1, Math.min(50, Math.round(Number(params.limit ?? 20) || 20)))
  const offset = Math.max(0, Math.round(Number(params.offset ?? 0) || 0))
  const sortBy: DatacatSortBy = params.sortBy && ALLOWED_SORTS.has(params.sortBy) ? params.sortBy : 'total_chats'
  const sortDir: 'asc' | 'desc' = params.sortDir === 'asc' ? 'asc' : 'desc'
  const tag = String(params.tag ?? '').trim().toLowerCase()
  const search = String(params.search ?? '').trim()
  const searchKey = search.toLowerCase()

  const empty: DatacatRankingResult = {
    ok: false,
    list: [],
    total: 0,
    limit,
    offset,
    sortBy,
    sortDir,
    lastUpdatedAt: '',
    tags: [],
  }

  try {
    // Typecast male/female strictly so creators with more bots in the opposite tag don't bleed in.
    if (GENDER_TAGS.has(tag)) {
      const gender = tag as 'male' | 'female'
      const bucketKey = `${sortBy}:${sortDir}:${gender}:${searchKey}`
      let bucket = genderBuckets.get(bucketKey)
      if (!bucket || params.forceRefresh || Date.now() >= bucket.exp) {
        bucket = {
          exp: Date.now() + CACHE_TTL_MS,
          items: [],
          nextOffset: 0,
          total: 0,
          lastUpdatedAt: '',
          tags: [],
          done: false,
        }
        genderBuckets.set(bucketKey, bucket)
      }

      const need = offset + limit
      let batches = 0
      while (bucket.items.length < need && !bucket.done && batches < GENDER_MAX_BATCHES_PER_CALL) {
        const rawRes = await fetchRawRankingPage(GENDER_BATCH_SIZE, bucket.nextOffset, sortBy, sortDir, gender, search)
        if (!rawRes.ok) {
          if (bucket.items.length === 0) {
            genderBuckets.delete(bucketKey)
            return { ...empty, status: rawRes.status, error: rawRes.error }
          }
          break
        }
        batches += 1
        const data = rawRes.data
        const rawList = Array.isArray(data.list) ? data.list : []
        const normalized = rawList
          .map(normalizeRow)
          .filter((r: DatacatCreatorRow | null): r is DatacatCreatorRow => Boolean(r))

        bucket.nextOffset += rawList.length
        bucket.total = Number(data.total ?? data.sourceTotals?.janitor?.total ?? bucket.total) || bucket.total
        bucket.lastUpdatedAt = String(data.lastUpdatedAt ?? bucket.lastUpdatedAt).trim()
        const tags = toNormalizedTags(data)
        if (tags.length > 0) bucket.tags = tags
        const st = toSourceTotals(data)
        if (st) bucket.sourceTotals = st

        for (const row of normalized) {
          if (isPrebannedCreator(row.userName) || isPrebannedCreator(row.creatorId)) continue
          if (matchesGenderMajority(row, gender)) {
            bucket.items.push(row)
          }
        }
        if (rawList.length < GENDER_BATCH_SIZE || (bucket.total > 0 && bucket.nextOffset >= bucket.total)) {
          bucket.done = true
        }
      }

      const slice = bucket.items.slice(offset, offset + limit)
      return {
        ok: true,
        list: slice,
        total: bucket.done ? bucket.items.length : bucket.total,
        limit,
        offset,
        sortBy,
        sortDir,
        lastUpdatedAt: bucket.lastUpdatedAt,
        tags: bucket.tags,
        sourceTotals: bucket.sourceTotals,
      }
    }

    const cacheKey = `${limit}:${offset}:${sortBy}:${sortDir}:${tag}:${searchKey}`
    if (!params.forceRefresh) {
      const cached = rankingCache.get(cacheKey)
      if (cached && Date.now() < cached.exp) {
        return cached.data
      }
    }

    const rawRes = await fetchRawRankingPage(limit, offset, sortBy, sortDir, tag, search)
    if (!rawRes.ok) {
      return { ...empty, status: rawRes.status, error: rawRes.error }
    }

    const data = rawRes.data
    const rawNormalized: DatacatCreatorRow[] = (Array.isArray(data.list) ? data.list : [])
      .map(normalizeRow)
      .filter((r: DatacatCreatorRow | null): r is DatacatCreatorRow => Boolean(r))
    const list = rawNormalized.filter((r) => !isPrebannedCreator(r.userName) && !isPrebannedCreator(r.creatorId))
    const tags = toNormalizedTags(data)

    const result: DatacatRankingResult = {
      ok: true,
      list,
      total: Number(data.total ?? data.sourceTotals?.janitor?.total ?? rawNormalized.length) || 0,
      limit: Number(data.limit ?? limit) || limit,
      offset: Number(data.offset ?? offset) || offset,
      sortBy: (ALLOWED_SORTS.has(data.sortBy) ? data.sortBy : sortBy) as DatacatSortBy,
      sortDir: data.sortDir === 'asc' ? 'asc' : 'desc',
      lastUpdatedAt: String(data.lastUpdatedAt ?? '').trim(),
      tags,
      sourceTotals: toSourceTotals(data),
    }

    if (!search && rawNormalized.length > 0) {
      recordRankChunk(`${sortBy}:${sortDir}:${tag === 'all' ? '' : tag}`, result.offset, result.total, rawNormalized, sortBy)
    }
    rankingCache.set(cacheKey, { exp: Date.now() + CACHE_TTL_MS, data: result })
    return result
  } catch (err) {
    return {
      ...empty,
      error: err instanceof Error ? err.message : 'Failed to load Datacat leaderboard',
    }
  }
}

export async function findDatacatCreatorRank(params: {
  creatorId: string
  targetValue: number
  sortBy?: DatacatSortBy
  sortDir?: 'asc' | 'desc'
  tag?: string
}): Promise<DatacatCreatorRankResult> {
  const creatorId = String(params.creatorId ?? '').trim()
  const targetValue = Number(params.targetValue ?? 0)
  const sortBy: DatacatSortBy = params.sortBy && ALLOWED_SORTS.has(params.sortBy) ? params.sortBy : 'total_chats'
  const sortDir: 'asc' | 'desc' = params.sortDir === 'asc' ? 'asc' : 'desc'
  const tag = String(params.tag ?? '').trim().toLowerCase()
  const cleanTag = tag === 'all' ? '' : tag

  if (!creatorId || !Number.isFinite(targetValue)) {
    return { ok: false, rank: null, total: 0, error: 'Missing creator rank input' }
  }
  if (isPrebannedCreator(creatorId)) {
    return { ok: false, rank: null, total: 0, error: 'Creator is blocked.' }
  }

  // If the user already scanned past this creator in the typecasted gender bucket, use that exact rank.
  if (GENDER_TAGS.has(cleanTag)) {
    const bucket = genderBuckets.get(`${sortBy}:${sortDir}:${cleanTag}:`)
    if (bucket && Date.now() < bucket.exp) {
      const idx = bucket.items.findIndex((r) => r.creatorId === creatorId)
      if (idx >= 0) {
        return {
          ok: true,
          rank: idx + 1,
          total: bucket.done ? bucket.items.length : bucket.total,
          typecasted: true,
        }
      }
    }
  }

  const chunkBucketKey = `${sortBy}:${sortDir}:${cleanTag}`
  const cacheKey = `${chunkBucketKey}:${creatorId}`
  const cached = rankCache.get(cacheKey)
  if (cached && Date.now() < cached.exp) {
    return cached.data
  }

  // Check if we already have this creator inside any cached rank chunk (zero network requests).
  const now = Date.now()
  const existingChunks = (rankChunkCache.get(chunkBucketKey) || []).filter((c) => now < c.exp)
  for (const ch of existingChunks) {
    const idx = ch.list.findIndex((r) => r.creatorId === creatorId)
    if (idx >= 0) {
      if (isPrebannedCreator(ch.list[idx].userName)) {
        return { ok: false, rank: null, total: 0, error: 'Creator is blocked.' }
      }
      const hit: DatacatCreatorRankResult = {
        ok: true,
        rank: ch.offset + idx + 1,
        total: ch.total,
        typecasted: false,
      }
      rankCache.set(cacheKey, { exp: now + RANK_CHUNK_TTL_MS, data: hit })
      return hit
    }
  }

  // Cache-only lookup: avoid Datacat binary-search / exponential probing bursts that trigger HTTP 429s.
  // Ranks are populated as users browse leaderboard pages (genderBuckets + rankChunkCache).
  return {
    ok: false,
    rank: null,
    total: existingChunks[0]?.total || 0,
    typecasted: false,
    error: 'Browse leaderboard pages to index this creator\'s rank.',
  }
}

export interface DatacatCharacterMeta {
  ok: true
  characterId: string
  creatorId: string
  creatorName: string
  name: string
  chatName?: string
  description: string
}

export async function fetchDatacatCharacterMeta(
  characterId: string,
): Promise<DatacatCharacterMeta | { ok: false; status?: number; error: string }> {
  const cleanId = String(characterId ?? '').trim().toLowerCase()
  if (!cleanId) return { ok: false, error: 'Missing character ID' }

  const pathAndQuery = `/api/characters/${encodeURIComponent(cleanId)}?sourceKind=janitor`

  let bw = await ensureDatacatWindow(false)
  if (bw.isDestroyed()) {
    return { ok: false, error: 'Datacat session window closed' }
  }

  let res = await runPageFetch(bw, pathAndQuery)
  if (res?.status === 401) {
    bw = await ensureDatacatWindow(true)
    if (!bw.isDestroyed()) {
      res = await runPageFetch(bw, pathAndQuery)
    }
  }

  if (!res || !res.ok || !res.json || res.json.success === false) {
    if (res?.status === 404) {
      return { ok: false, status: 404, error: "This bot isn't indexed on Datacat." }
    }
    const msg =
      res?.json?.message ||
      res?.json?.error ||
      (res?.status ? `Datacat returned HTTP ${res.status}` : res?.text || 'Datacat lookup failed')
    return { ok: false, status: res?.status, error: String(msg) }
  }

  const ch = res.json.character && typeof res.json.character === 'object' ? res.json.character : res.json
  const creatorId = String(ch.creator_id ?? ch.creatorId ?? '').trim().toLowerCase()
  if (!creatorId) {
    return { ok: false, error: 'Datacat did not return a creator ID for this bot.' }
  }
  const creatorName = String(ch.creator_name ?? ch.creatorName ?? 'Creator').trim() || 'Creator'
  if (isPrebannedCreator(creatorName) || isPrebannedCreator(creatorId)) {
    return { ok: false, error: 'Creator is blocked.' }
  }
  return {
    ok: true,
    characterId: String(ch.character_id ?? cleanId).trim().toLowerCase(),
    creatorId,
    creatorName,
    name: String(ch.name ?? '').trim(),
    chatName: String(ch.chat_name ?? ch.chatName ?? '').trim() || undefined,
    description: String(ch.description ?? '').trim(),
  }
}

export async function openDatacatDownloadPopup(
  parentWin: BrowserWindow | null,
  opts: { botId: string; botName?: string; creatorId: string },
): Promise<{ ok: true; filename: string; bytes: Buffer } | { ok: false; canceled?: boolean; error?: string }> {
  const botId = String(opts.botId ?? '').trim().toLowerCase()
  const creatorId = String(opts.creatorId ?? '').trim().toLowerCase()
  if (!botId || !creatorId) return { ok: false, error: 'Missing character or creator ID' }
  if (isPrebannedCreator(creatorId)) return { ok: false, error: 'Creator is blocked.' }

  if (downloadPopupWin && !downloadPopupWin.isDestroyed()) {
    downloadPopupWin.destroy()
    downloadPopupWin = null
  }

  const targetUrl = `${DATACAT_ORIGIN}/creators/janitor/${encodeURIComponent(creatorId)}/character/${encodeURIComponent(botId)}`
  const popup = new BrowserWindow({
    width: 980,
    height: 760,
    minWidth: 720,
    minHeight: 540,
    parent: parentWin && !parentWin.isDestroyed() ? parentWin : undefined,
    title: `Download from Datacat${opts.botName ? ` — ${opts.botName}` : ''}`,
    autoHideMenuBar: true,
    backgroundColor: '#0e0e11',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      partition: DATACAT_PARTITION,
    },
  })
  downloadPopupWin = popup

  return await new Promise((resolve) => {
    let settled = false
    const sess = popup.webContents.session

    const finish = (result: { ok: true; filename: string; bytes: Buffer } | { ok: false; canceled?: boolean; error?: string }) => {
      if (settled) return
      settled = true
      sess.removeListener('will-download', onWillDownload)
      if (downloadPopupWin === popup) downloadPopupWin = null
      if (!popup.isDestroyed()) popup.destroy()
      resolve(result)
    }

    const onWillDownload = (_event: Electron.Event, item: DownloadItem, wc: WebContents) => {
      if (wc !== popup.webContents) return
      const filename = item.getFilename() || `${botId}.png`
      const safeName = filename.replace(/[^a-zA-Z0-9._-]+/g, '_')
      const tempPath = join(tmpdir(), `sunless-datacat-${Date.now()}-${safeName}`)
      item.setSavePath(tempPath)

      item.once('done', (_e, state) => {
        if (state !== 'completed') {
          try { rmSync(tempPath, { force: true }) } catch {}
          finish({ ok: false, error: state === 'cancelled' ? 'Download canceled.' : `Download failed (${state}).` })
          return
        }
        try {
          const bytes = readFileSync(tempPath)
          try { rmSync(tempPath, { force: true }) } catch {}
          finish({ ok: true, filename, bytes })
        } catch (err) {
          try { rmSync(tempPath, { force: true }) } catch {}
          finish({ ok: false, error: err instanceof Error ? err.message : 'Failed to read downloaded card.' })
        }
      })
    }

    sess.on('will-download', onWillDownload)
    popup.on('closed', () => {
      finish({ ok: false, canceled: true })
    })

    void popup.loadURL(targetUrl).catch((err) => {
      finish({ ok: false, error: err instanceof Error ? err.message : 'Could not load Datacat page.' })
    })
  })
}

const ARCHIVE_CACHE_TTL_MS = 60_000
const archiveCache = new Map<string, { exp: number; data: DatacatArchiveResult }>()
const ALLOWED_ARCHIVE_SORTS = new Set<DatacatArchiveSort>(['fresh', 'popular', 'rating', 'chats'])

function normalizeArchiveItem(raw: any): DatacatArchiveItem | null {
  if (!raw || typeof raw !== 'object') return null
  const rawId = String(raw.characterId ?? raw.character_id ?? raw.id ?? '').trim().toLowerCase()
  if (!rawId) return null
  const avatar = String(
    raw.avatarDisplayUrl ??
      raw.avatar_display_url ??
      raw.avatar ??
      raw.avatarSelfArchiveUrl ??
      raw.avatar_self_archive_url ??
      '',
  ).trim()
  const name = String(raw.name ?? raw.chatName ?? 'Archived Character').trim() || 'Archived Character'
  const chatName = String(raw.chatName ?? raw.chat_name ?? '').trim() || undefined
  const creatorId = String(raw.creatorId ?? raw.creator_id ?? '').trim().toLowerCase()
  const creatorName = String(raw.creatorName ?? raw.creator_name ?? 'Unknown').trim() || 'Unknown'
  const description = String(raw.description ?? raw.summary ?? '').trim()
  const tc = raw.tokenCounts ?? raw.token_counts ?? {}
  const totalTokens = Number(raw.totalTokens ?? raw.total_tokens ?? tc.total_tokens ?? tc.totalTokens ?? 0) || 0
  const permanentTokens = Number(tc.permanent_tokens ?? tc.permanentTokens ?? 0) || 0
  const stats = raw.stats && typeof raw.stats === 'object' ? raw.stats : {}
  const chats = Number(stats.chat ?? stats.chats ?? raw.chatCount ?? 0) || 0
  const messages = Number(stats.message ?? stats.messages ?? raw.messageCount ?? 0) || 0
  const baseScore = Number(raw.scorerBaseTotal)
  const nicheBonus = Number(raw.scorerNicheBonus)
  const score = Number.isFinite(baseScore)
    ? Math.max(0, Math.min(100, Math.round(baseScore + (Number.isFinite(nicheBonus) ? nicheBonus : 0))))
    : undefined
  return {
    id: `datacat:${rawId}`,
    rawId,
    name,
    ...(chatName && chatName !== name ? { chatName } : {}),
    avatar: avatar.startsWith('http://') || avatar.startsWith('https://') ? avatar : '',
    creatorId,
    creatorName,
    description,
    isNsfw: raw.isNsfw === true || raw.is_nsfw === true,
    totalTokens,
    permanentTokens,
    chats,
    messages,
    ...(score !== undefined ? { score } : {}),
    hasJannyRecovery: Boolean(raw.has_janny_recovery ?? raw.hasJannyRecovery),
    ultraRecovered: Boolean(raw.ultraRecovered ?? raw.ultra_recovered),
    createdAt: String(raw.createdAt ?? raw.created_at ?? '').trim() || undefined,
    extractedAt: String(raw.extractedAt ?? raw.extracted_at ?? '').trim() || undefined,
  }
}

const creatorInfoCache = new Map<string, { exp: number; data: DatacatCreatorInfoResult }>()

export async function fetchDatacatCreatorInfo(creatorIdRaw: string): Promise<DatacatCreatorInfoResult> {
  const creatorId = String(creatorIdRaw ?? '').trim().toLowerCase()
  const empty: DatacatCreatorInfoResult = {
    ok: false,
    creatorId,
    followersCount: 0,
    charCount: 0,
    totalChats: 0,
    totalMessages: 0,
  }
  if (!creatorId) return { ...empty, error: 'Missing creator ID' }
  if (isPrebannedCreator(creatorId)) return { ...empty, error: 'Creator is blocked.' }

  const cached = creatorInfoCache.get(creatorId)
  if (cached && Date.now() < cached.exp) return cached.data

  try {
    const pathAndQuery = `/api/creators/${encodeURIComponent(creatorId)}?sourceKind=janitor`
    let bw = await ensureDatacatWindow(false)
    if (bw.isDestroyed()) return { ...empty, error: 'Datacat session window closed' }
    let res = await runPageFetch(bw, pathAndQuery)
    if (res?.status === 401) {
      bw = await ensureDatacatWindow(true)
      if (!bw.isDestroyed()) res = await runPageFetch(bw, pathAndQuery)
    }
    if (!res || !res.ok || !res.json?.creator) {
      return { ...empty, status: res?.status, error: res?.status === 404 ? 'Not indexed on Datacat' : 'Failed to load creator info' }
    }
    const c = res.json.creator as Record<string, any>
    const userName = String(c.userName ?? c.user_name ?? '').trim()
    if (userName && isPrebannedCreator(userName)) return { ...empty, error: 'Creator is blocked.' }
    const avatar = String(c.avatarDisplayUrl ?? c.avatar_display_url ?? c.avatar ?? c.avatarSelfArchiveUrl ?? '').trim()
    const data: DatacatCreatorInfoResult = {
      ok: true,
      creatorId,
      userName: userName || undefined,
      avatar: avatar.startsWith('http://') || avatar.startsWith('https://') ? avatar : undefined,
      followersCount: Number(c.followersCount ?? c.followers_count ?? 0) || 0,
      charCount: Number(c.charCount ?? c.char_count ?? 0) || 0,
      totalChats: Number(c.totalChats ?? c.total_chats ?? 0) || 0,
      totalMessages: Number(c.totalMessages ?? c.total_messages ?? 0) || 0,
    }
    creatorInfoCache.set(creatorId, { exp: Date.now() + ARCHIVE_CACHE_TTL_MS, data })
    return data
  } catch (err) {
    return { ...empty, error: err instanceof Error ? err.message : 'Failed to load creator info' }
  }
}

export async function fetchDatacatCreatorArchive(params: {
  creatorId: string
  limit?: number
  offset?: number
  sortBy?: 'chat_count' | 'creation_date'
  availability?: 'all' | 'unavailable'
  forceRefresh?: boolean
}): Promise<DatacatArchiveResult> {
  const creatorId = String(params.creatorId ?? '').trim().toLowerCase()
  const limit = Math.max(1, Math.min(48, Math.round(Number(params.limit ?? 24) || 24)))
  const offset = Math.max(0, Math.round(Number(params.offset ?? 0) || 0))
  const availability: 'all' | 'unavailable' = params.availability === 'unavailable' ? 'unavailable' : 'all'
  const sortBy: 'chat_count' | 'creation_date' = params.sortBy === 'creation_date' ? 'creation_date' : 'chat_count'

  const empty: DatacatArchiveResult = {
    ok: false,
    items: [],
    count: 0,
    hasMore: false,
    offset,
    limit,
  }
  if (!creatorId) return { ...empty, error: 'Missing creator ID' }
  if (isPrebannedCreator(creatorId)) return { ...empty, error: 'Creator is blocked.' }

  const cacheKey = `creator:${creatorId}:${limit}:${offset}:${availability}:${sortBy}`
  if (!params.forceRefresh) {
    const cached = archiveCache.get(cacheKey)
    if (cached && Date.now() < cached.exp) return cached.data
  }

  try {
    const qs = new URLSearchParams({
      limit: String(limit),
      offset: String(offset),
      availability,
      sortBy,
      sortDir: 'desc',
    })
    const pathAndQuery = `/api/creators/${encodeURIComponent(creatorId)}/characters?${qs.toString()}`
    let bw = await ensureDatacatWindow(false)
    if (bw.isDestroyed()) return { ...empty, error: 'Datacat session window closed' }

    let res = await runPageFetch(bw, pathAndQuery)
    if (res?.status === 401) {
      bw = await ensureDatacatWindow(true)
      if (!bw.isDestroyed()) res = await runPageFetch(bw, pathAndQuery)
    }

    if (!res || !res.ok || !res.json || res.json.success === false) {
      if (res?.status === 404) {
        return { ok: true, items: [], count: 0, hasMore: false, offset, limit, unavailableTotal: 0 }
      }
      const msg =
        res?.json?.message ||
        res?.json?.error ||
        (res?.status ? `Datacat returned HTTP ${res.status}` : res?.text || 'Datacat creator archive failed')
      return { ...empty, status: res?.status, error: String(msg) }
    }

    const rawList = Array.isArray(res.json.list)
      ? res.json.list
      : Array.isArray(res.json.characters)
        ? res.json.characters
        : []
    const items = rawList
      .map(normalizeArchiveItem)
      .filter((x: DatacatArchiveItem | null): x is DatacatArchiveItem => Boolean(x))
      .filter((x: DatacatArchiveItem) => !isPrebannedCreator(x.creatorName) && !isPrebannedCreator(x.creatorId))
    const total = Number(res.json.total ?? items.length) || 0
    const unavailableTotal = Number(res.json.unavailableTotal ?? 0) || 0
    const hasMore = offset + rawList.length < total && rawList.length > 0

    const result: DatacatArchiveResult = {
      ok: true,
      items,
      count: total,
      unavailableTotal,
      hasMore,
      offset,
      limit,
    }
    archiveCache.set(cacheKey, { exp: Date.now() + ARCHIVE_CACHE_TTL_MS, data: result })
    return result
  } catch (err) {
    return {
      ...empty,
      error: err instanceof Error ? err.message : 'Failed to load creator archive',
    }
  }
}

export async function fetchDatacatArchive(params: DatacatArchiveParams = {}): Promise<DatacatArchiveResult> {
  const limit = Math.max(1, Math.min(48, Math.round(Number(params.limit ?? 24) || 24)))
  const offset = Math.max(0, Math.round(Number(params.offset ?? 0) || 0))
  const sort: DatacatArchiveSort = params.sort && ALLOWED_ARCHIVE_SORTS.has(params.sort) ? params.sort : 'fresh'
  const search = String(params.search ?? '').trim()
  const tag = String(params.tag ?? '').trim().toLowerCase()
  const hideDegraded = params.hideDegraded !== false

  if (params.creatorId) {
    return fetchDatacatCreatorArchive({
      creatorId: params.creatorId,
      limit,
      offset,
      sortBy: params.sortBy,
      availability: params.availability,
      forceRefresh: params.forceRefresh,
    })
  }

  if (params.byCreator && search) {
    const rank = await fetchDatacatRanking({ search, limit: 8, forceRefresh: params.forceRefresh })
    if (!rank.ok) {
      return { ok: false, items: [], count: 0, hasMore: false, offset, limit, status: rank.status, error: rank.error }
    }
    const lower = search.toLowerCase()
    const match =
      rank.list.find((c) => c.userName.toLowerCase() === lower) ??
      rank.list.find((c) => c.userName.toLowerCase().startsWith(lower)) ??
      rank.list[0]
    if (!match) {
      return { ok: true, items: [], count: 0, hasMore: false, offset, limit }
    }
    const creatorRes = await fetchDatacatCreatorArchive({
      creatorId: match.creatorId,
      limit,
      offset,
      availability: params.availability ?? 'all',
      forceRefresh: params.forceRefresh,
    })
    return {
      ...creatorRes,
      resolvedCreator: { creatorId: match.creatorId, userName: match.userName },
    }
  }

  const cacheKey = `${limit}:${offset}:${sort}:${hideDegraded ? 1 : 0}:${tag}:${search.toLowerCase()}`
  if (!params.forceRefresh) {
    const cached = archiveCache.get(cacheKey)
    if (cached && Date.now() < cached.exp) return cached.data
  }

  const empty: DatacatArchiveResult = {
    ok: false,
    items: [],
    count: 0,
    hasMore: false,
    offset,
    limit,
  }

  try {
    const qs = new URLSearchParams({
      limit: String(limit),
      offset: String(offset),
      summary: '1',
      skipCount: '1',
      sort: sort === 'fresh' ? 'fresh' : 'chat_count',
    })
    if (sort !== 'fresh') {
      qs.set('sortBy', 'chat_count')
      qs.set('sortDir', 'desc')
    }
    if (hideDegraded) qs.set('hideDegraded', '1')
    if (tag && tag !== 'all') qs.set('tags', tag)
    if (search) qs.set('search', search)

    let pathAndQuery = `/api/characters/recent-public?${qs.toString()}`
    let bw = await ensureDatacatWindow(false)
    if (bw.isDestroyed()) return { ...empty, error: 'Datacat session window closed' }

    let res = await runPageFetch(bw, pathAndQuery)
    if (res?.status === 401) {
      bw = await ensureDatacatWindow(true)
      if (!bw.isDestroyed()) {
        res = await runPageFetch(bw, pathAndQuery)
      }
    }

    if (search && res && !res.ok && res.status === 400) {
      qs.delete('search')
      qs.set('q', search)
      pathAndQuery = `/api/characters/recent-public?${qs.toString()}`
      if (!bw.isDestroyed()) res = await runPageFetch(bw, pathAndQuery)
    }

    if (!res || !res.ok || !res.json || res.json.success === false) {
      const msg =
        res?.json?.message ||
        res?.json?.error ||
        (res?.status ? `Datacat returned HTTP ${res.status}` : res?.text || 'Datacat archive request failed')
      return { ...empty, status: res?.status, error: String(msg) }
    }

    const rawChars = Array.isArray(res.json.characters)
      ? res.json.characters
      : Array.isArray(res.json.items)
        ? res.json.items
        : []
    const items = rawChars
      .map(normalizeArchiveItem)
      .filter((x: DatacatArchiveItem | null): x is DatacatArchiveItem => Boolean(x))
      .filter((x: DatacatArchiveItem) => !isPrebannedCreator(x.creatorName) && !isPrebannedCreator(x.creatorId))

    const result: DatacatArchiveResult = {
      ok: true,
      items,
      count: Number(res.json.count ?? items.length) || items.length,
      hasMore: Boolean(res.json.hasMore ?? rawChars.length >= limit),
      offset,
      limit,
    }
    archiveCache.set(cacheKey, { exp: Date.now() + ARCHIVE_CACHE_TTL_MS, data: result })
    return result
  } catch (err) {
    return {
      ...empty,
      error: err instanceof Error ? err.message : 'Failed to load Datacat archive',
    }
  }
}

/** Searches Datacat creators by BOTH current handle and former snapshot names stored on archived bots. */
export async function searchDatacatArchivedCreators(params: {
  search?: string
  limit?: number
  offset?: number
  forceRefresh?: boolean
}): Promise<DatacatRankingResult> {
  const limit = Math.max(1, Math.min(50, Math.round(Number(params.limit ?? 12) || 12)))
  const offset = Math.max(0, Math.round(Number(params.offset ?? 0) || 0))
  const search = String(params.search ?? '').trim()
  if (!search) {
    return fetchDatacatRanking({
      limit,
      offset,
      sortBy: 'total_chats',
      sortDir: 'desc',
      forceRefresh: params.forceRefresh,
    })
  }

  const needle = search.toLowerCase()
  const [rankRes, archRes] = await Promise.all([
    fetchDatacatRanking({
      search,
      limit: 20,
      offset: 0,
      sortBy: 'total_chats',
      sortDir: 'desc',
      forceRefresh: params.forceRefresh,
    }),
    fetchDatacatArchive({
      search,
      limit: 48,
      offset: 0,
      sort: 'chats',
      hideDegraded: true,
      forceRefresh: params.forceRefresh,
    }),
  ])

  if (!rankRes.ok && !archRes.ok) return rankRes

  const byId = new Map<string, DatacatCreatorRow>()
  if (rankRes.ok) {
    for (const row of rankRes.list) {
      byId.set(row.creatorId.toLowerCase(), { ...row })
    }
  }

  const formerByCreatorId = new Map<string, string>()
  const missingIds: string[] = []
  if (archRes.ok) {
    for (const item of archRes.items) {
      const cid = item.creatorId.trim().toLowerCase()
      const cName = item.creatorName.trim()
      if (!cid || !cName || !cName.toLowerCase().includes(needle)) continue
      if (isPrebannedCreator(cid) || isPrebannedCreator(cName)) continue
      if (!formerByCreatorId.has(cid)) formerByCreatorId.set(cid, cName)
      if (!byId.has(cid) && !missingIds.includes(cid) && missingIds.length < 6) {
        missingIds.push(cid)
      }
    }
  }

  if (missingIds.length > 0) {
    const hydrated = await Promise.all(missingIds.map((cid) => fetchDatacatCreatorInfo(cid)))
    for (const info of hydrated) {
      if (!info.ok) continue
      const cid = info.creatorId.toLowerCase()
      const snapshotName = formerByCreatorId.get(cid)
      const currentName = info.userName || snapshotName || 'Creator'
      const formerName =
        snapshotName && snapshotName.toLowerCase() !== currentName.toLowerCase() ? snapshotName : undefined
      byId.set(cid, {
        creatorId: info.creatorId,
        userName: currentName,
        avatar: info.avatar || '',
        charCount: info.charCount,
        followersCount: info.followersCount,
        totalChats: info.totalChats,
        totalMessages: info.totalMessages,
        avgMessagesPerChat: info.totalChats > 0 ? info.totalMessages / info.totalChats : 0,
        profileUrl: `https://janitorai.com/profiles/${info.creatorId}`,
        profileCreatedAt: '',
        extractedUpdateAt: '',
        topTags: [],
        ...(formerName ? { formerName } : {}),
      })
    }
  }

  for (const [cid, snapshotName] of formerByCreatorId.entries()) {
    const existing = byId.get(cid)
    if (existing && !existing.formerName && snapshotName.toLowerCase() !== existing.userName.toLowerCase()) {
      existing.formerName = snapshotName
    }
  }

  const merged = [...byId.values()].sort((a, b) => (b.totalChats || 0) - (a.totalChats || 0))
  const total = Math.max(merged.length, rankRes.ok ? rankRes.total : 0)
  return {
    ok: true,
    list: merged.slice(offset, offset + limit),
    total,
    limit,
    offset,
    sortBy: 'total_chats',
    sortDir: 'desc',
    lastUpdatedAt: rankRes.ok ? rankRes.lastUpdatedAt : '',
    tags: rankRes.ok ? rankRes.tags : [],
    sourceTotals: rankRes.ok ? rankRes.sourceTotals : undefined,
  }
}

export function disposeDatacatClient(): void {
  rankingCache.clear()
  archiveCache.clear()
  creatorInfoCache.clear()
  genderBuckets.clear()
  rankCache.clear()
  rankChunkCache.clear()
  sessionToken = ''
  if (downloadPopupWin && !downloadPopupWin.isDestroyed()) {
    downloadPopupWin.destroy()
  }
  downloadPopupWin = null
  if (hostWin && !hostWin.isDestroyed()) {
    hostWin.destroy()
  }
  hostWin = null
  bootPromise = null
}
