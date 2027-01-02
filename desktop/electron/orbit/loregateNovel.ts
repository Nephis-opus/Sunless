import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { app, net } from 'electron'
import type {
  NovelBlock,
  NovelChapter,
  NovelChapterContent,
  NovelDetail,
  NovelDiscoverItem,
  NovelDiscoverPayload,
  NovelLibraryState,
  NovelProgressEntry,
  NovelSourceId,
  NovelSourceMatch,
} from '../../shared/novel'
import { ensureLoregateMediaServer } from './loregate'

const netFetch: typeof fetch = (input, init) =>
  net.fetch(input as Parameters<typeof net.fetch>[0], init as Parameters<typeof net.fetch>[1]) as unknown as Promise<Response>

const ANILIST_ENDPOINT = 'https://graphql.anilist.co'
const NOVELBUDDY_API = 'https://api.novelbuddy.me'
const NOVELBUDDY_SITE = 'https://novelbuddy.com'
const NOVELFULL_NET_BASE = 'https://novelfull.net'
const NOVGO_BASE = 'https://novgo.net'
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

const DISCOVER_TTL_MS = 10 * 60 * 1000
const discoverCache = new Map<string, { data: NovelDiscoverPayload; at: number }>()
const detailCache = new Map<string, { data: NovelDetail; at: number }>()
const chaptersCache = new Map<string, { data: NovelChapter[]; at: number }>()

function decodeEntities(s: string): string {
  return s
    .replace(/&#(\d+);/g, (_m, n) => {
      const code = Number(n)
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : ''
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, h) => {
      const code = parseInt(h, 16)
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : ''
    })
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&mdash;/gi, '—')
    .replace(/&ndash;/gi, '–')
    .replace(/&hellip;/gi, '…')
    .replace(/&rsquo;/gi, '’')
    .replace(/&lsquo;/gi, '‘')
    .replace(/&rdquo;/gi, '”')
    .replace(/&ldquo;/gi, '“')
}

function stripTags(raw: string): string {
  return decodeEntities(raw.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim())
}

function normTitle(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

function scoreTitleMatch(candidate: string, targets: string[]): number {
  const c = normTitle(candidate)
  if (!c) return 0
  const cTokens = new Set(c.split(' ').filter(Boolean))
  let best = 0
  for (const rawTarget of targets) {
    const t = normTitle(rawTarget)
    if (!t) continue
    if (c === t) return 100
    if (c.includes(t) || t.includes(c)) {
      const ratio = Math.min(c.length, t.length) / Math.max(c.length, t.length)
      best = Math.max(best, Math.round(70 + ratio * 22))
      continue
    }
    const tTokens = new Set(t.split(' ').filter(Boolean))
    let overlap = 0
    for (const tok of tTokens) {
      if (cTokens.has(tok)) overlap++
    }
    if (overlap > 0) {
      const union = cTokens.size + tTokens.size - overlap
      best = Math.max(best, Math.round((overlap / union) * 75))
    }
  }
  return best
}

function extractChapterNum(label: string): string {
  const m = label.match(/(?:ch(?:apter)?\.?|ep(?:isode)?\.?|#)\s*(\d+(?:\.\d+)?)/i)
  if (m) return m[1]
  const n = label.match(/\b(\d+(?:\.\d+)?)\b/)
  return n ? n[1] : label.trim()
}

function proxyImgUrl(port: number, url: string, referer?: string): string {
  const p = new URLSearchParams({ url })
  if (referer) p.set('ref', referer)
  return `http://127.0.0.1:${port}/loregate/img?${p.toString()}`
}

/** Convert untrusted chapter HTML into safe structured text blocks (zero raw HTML in renderer). */
function htmlToBlocks(rawHtml: string): NovelBlock[] {
  const cleaned = rawHtml
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, '')
    .replace(/<iframe[\s\S]*?<\/iframe>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<div[^>]*class="[^"]*(?:ads?|banner|notice|promo|social|comment)[^"]*"[^>]*>[\s\S]*?<\/div>/gi, '')
    .replace(/<hr\s*\/?>/gi, '\n<<<HR>>>\n')
    .replace(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi, (_m, _l, inner) => `\n<<<H>>>${stripTags(inner)}\n`)
    .replace(/<\/?(?:p|div|li|blockquote)[^>]*>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')

  const lines = cleaned.split(/\n+/)
  const blocks: NovelBlock[] = []
  for (const raw of lines) {
    const t = raw.trim()
    if (!t) continue
    if (t === '<<<HR>>>') {
      if (blocks.length && blocks[blocks.length - 1].type !== 'hr') blocks.push({ type: 'hr' })
      continue
    }
    if (t.startsWith('<<<H>>>')) {
      const text = stripTags(t.slice(7))
      if (text) blocks.push({ type: 'h', text })
      continue
    }
    const text = stripTags(t)
    if (!text) continue
    // Drop common scraper watermark / UI boilerplate lines
    if (/^(?:read\s+(?:at|on|latest)|please\s+bookmark|visit\s+our|join\s+our\s+discord|translate\s+to\s*original)/i.test(text)) continue
    if (/^[-_*]{3,}$/.test(text)) {
      if (blocks.length && blocks[blocks.length - 1].type !== 'hr') blocks.push({ type: 'hr' })
      continue
    }
    blocks.push({ type: 'p', text })
  }
  return blocks
}

// ---------------------------------------------------------------------------
// AniList GraphQL (format: NOVEL)
// ---------------------------------------------------------------------------

const NOVEL_CARD_FIELDS = `
  id
  title { romaji english native }
  synonyms
  coverImage { extraLarge large medium }
  bannerImage
  averageScore
  meanScore
  status
  countryOfOrigin
  chapters
  volumes
  startDate { year }
  genres
  description(asHtml: false)
  isAdult
`

async function anilistQuery<T = any>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
  const res = await netFetch(ANILIST_ENDPOINT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'User-Agent': 'Sunless/0.1',
    },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(14_000),
  })
  if (!res.ok) throw new Error(`AniList HTTP ${res.status}`)
  const json = (await res.json()) as { data?: T; errors?: Array<{ message?: string }> }
  if (json.errors?.length && !json.data) throw new Error(json.errors[0]?.message || 'AniList query failed')
  return json.data as T
}

function mapAniListNovel(m: any): NovelDiscoverItem {
  const english = typeof m?.title?.english === 'string' ? m.title.english.trim() : ''
  const romaji = typeof m?.title?.romaji === 'string' ? m.title.romaji.trim() : ''
  const native = typeof m?.title?.native === 'string' ? m.title.native.trim() : ''
  const title = english || romaji || native || 'Untitled'
  const synonyms = Array.isArray(m?.synonyms)
    ? m.synonyms.filter((s: unknown): s is string => typeof s === 'string' && s.trim().length > 0)
    : []
  const altSet = new Set<string>([english, romaji, native, ...synonyms].filter(Boolean))
  altSet.delete(title)
  const rawScore =
    typeof m?.averageScore === 'number'
      ? m.averageScore
      : typeof m?.meanScore === 'number'
        ? m.meanScore
        : null
  const score = rawScore && rawScore > 0 ? Math.round((rawScore / 10) * 10) / 10 : undefined
  const idNum = Number(m?.id) || 0
  return {
    id: `al:${idNum}`,
    anilistId: idNum,
    title,
    romaji: romaji || undefined,
    altTitles: [...altSet].slice(0, 10),
    cover: m?.coverImage?.extraLarge || m?.coverImage?.large || m?.coverImage?.medium || undefined,
    banner: m?.bannerImage || undefined,
    score,
    status: typeof m?.status === 'string' ? m.status : undefined,
    country: typeof m?.countryOfOrigin === 'string' ? m.countryOfOrigin : undefined,
    chapters: typeof m?.chapters === 'number' && m.chapters > 0 ? m.chapters : undefined,
    volumes: typeof m?.volumes === 'number' && m.volumes > 0 ? m.volumes : undefined,
    year: typeof m?.startDate?.year === 'number' ? m.startDate.year : undefined,
    genres: Array.isArray(m?.genres) ? m.genres.slice(0, 6).map(String) : [],
    description: typeof m?.description === 'string' ? stripTags(m.description.replace(/<br\s*\/?>/gi, '\n')) : undefined,
    isAdult: Boolean(m?.isAdult),
  }
}

export async function fetchNovelDiscover(force = false, includeAdult = false): Promise<NovelDiscoverPayload> {
  const key = includeAdult ? '18' : 'sfw'
  const hit = discoverCache.get(key)
  if (!force && hit && Date.now() - hit.at < DISCOVER_TTL_MS) return hit.data
  const adultFilter = includeAdult ? '' : ', isAdult: false'
  const gql = `
    query {
      trending: Page(page: 1, perPage: 18) {
        media(type: MANGA, format: NOVEL${adultFilter}, sort: [TRENDING_DESC, POPULARITY_DESC]) {
          ${NOVEL_CARD_FIELDS}
        }
      }
      popular: Page(page: 1, perPage: 18) {
        media(type: MANGA, format: NOVEL${adultFilter}, sort: [POPULARITY_DESC]) {
          ${NOVEL_CARD_FIELDS}
        }
      }
      topRated: Page(page: 1, perPage: 18) {
        media(type: MANGA, format: NOVEL${adultFilter}, sort: [SCORE_DESC]) {
          ${NOVEL_CARD_FIELDS}
        }
      }
    }
  `
  try {
    const data = await anilistQuery<any>(gql)
    const payload: NovelDiscoverPayload = {
      ok: true,
      trending: (data?.trending?.media || []).map(mapAniListNovel),
      popular: (data?.popular?.media || []).map(mapAniListNovel),
      topRated: (data?.topRated?.media || []).map(mapAniListNovel),
      updatedAt: Date.now(),
    }
    discoverCache.set(key, { data: payload, at: Date.now() })
    return payload
  } catch (err) {
    return {
      ok: false,
      trending: [],
      popular: [],
      topRated: [],
      updatedAt: Date.now(),
      error: err instanceof Error ? err.message : String(err),
    }
  }
}

export async function searchNovels(query: string, includeAdult = false): Promise<{
  anilist: NovelDiscoverItem[]
  webnovels: NovelDiscoverItem[]
}> {
  const q = query.trim()
  if (!q) return { anilist: [], webnovels: [] }
  const adultFilter = includeAdult ? '' : ', isAdult: false'
  const gql = `
    query ($search: String!) {
      Page(page: 1, perPage: 18) {
        media(type: MANGA, format: NOVEL${adultFilter}, search: $search, sort: [SEARCH_MATCH, POPULARITY_DESC]) {
          ${NOVEL_CARD_FIELDS}
        }
      }
    }
  `
  const [alRes, nbRes] = await Promise.allSettled([
    anilistQuery<any>(gql, { search: q }),
    nbSearchRaw(q),
  ])
  const anilist: NovelDiscoverItem[] =
    alRes.status === 'fulfilled' ? (alRes.value?.Page?.media || []).map(mapAniListNovel) : []
  const port = await ensureLoregateMediaServer()
  const webnovels: NovelDiscoverItem[] =
    nbRes.status === 'fulfilled'
      ? nbRes.value
          .filter((item) => includeAdult || !item.is_adult)
          .slice(0, 12)
          .map((item) => ({
            id: `nb:${item.id}`,
            sourceHint: 'novelbuddy' as const,
            sourceSeriesId: String(item.id),
            title: String(item.name || 'Untitled'),
            altTitles: Array.isArray(item.alt_names)
              ? item.alt_names.map((x: any) => String(x?.name || '')).filter(Boolean).slice(0, 8)
              : [],
            cover: item.cover ? proxyImgUrl(port, String(item.cover), `${NOVELBUDDY_SITE}/`) : undefined,
            score: typeof item.rating === 'number' && item.rating > 0 ? Math.round(item.rating * 20) / 10 : undefined,
            status: typeof item.status === 'string' ? item.status : undefined,
            chapters: parseInt(String(item.displayChapters || '').replace(/[^\d]/g, ''), 10) || undefined,
            genres: [],
            isAdult: Boolean(item.is_adult),
          }))
      : []
  return { anilist, webnovels }
}

export async function fetchNovelDetail(id: string): Promise<NovelDetail | null> {
  const hit = detailCache.get(id)
  if (hit && Date.now() - hit.at < DISCOVER_TTL_MS) return hit.data

  if (id.startsWith('al:')) {
    const anilistId = Number(id.slice(3))
    if (!Number.isFinite(anilistId) || anilistId <= 0) return null
    const gql = `
      query ($id: Int!) {
        Media(id: $id, type: MANGA) {
          ${NOVEL_CARD_FIELDS}
          staff(perPage: 6, sort: [RELEVANCE]) {
            edges { role node { name { full } } }
          }
          characters(perPage: 12, sort: [ROLE, FAVOURITES_DESC]) {
            edges {
              role
              node { id name { full } image { large medium } }
            }
          }
        }
      }
    `
    const data = await anilistQuery<any>(gql, { id: anilistId })
    const m = data?.Media
    if (!m) return null
    const base = mapAniListNovel(m)
    const detail: NovelDetail = {
      ...base,
      authors: Array.isArray(m?.staff?.edges)
        ? m.staff.edges.filter((e: any) => e?.node?.name?.full).map((e: any) => String(e.node.name.full))
        : [],
      characters: Array.isArray(m?.characters?.edges)
        ? m.characters.edges
            .filter((e: any) => e?.node?.name?.full)
            .map((e: any) => ({
              id: Number(e.node.id) || 0,
              name: String(e.node.name.full),
              role: String(e.role || 'SUPPORTING'),
              image: e.node.image?.large || e.node.image?.medium || undefined,
            }))
        : [],
    }
    detailCache.set(id, { data: detail, at: Date.now() })
    return detail
  }

  return null
}

// ---------------------------------------------------------------------------
// NovelBuddy source (api.novelbuddy.me — pure REST JSON, JP LNs + Web Novels)
// ---------------------------------------------------------------------------

async function nbFetchJson<T = any>(path: string): Promise<T> {
  const res = await netFetch(`${NOVELBUDDY_API}${path}`, {
    headers: {
      'User-Agent': USER_AGENT,
      Accept: 'application/json',
      Origin: NOVELBUDDY_SITE,
      Referer: `${NOVELBUDDY_SITE}/`,
    },
    signal: AbortSignal.timeout(14_000),
  })
  if (!res.ok) throw new Error(`NovelBuddy HTTP ${res.status}`)
  return (await res.json()) as T
}

async function nbSearchRaw(query: string): Promise<any[]> {
  const json = await nbFetchJson<any>(`/titles/search?q=${encodeURIComponent(query)}`)
  return Array.isArray(json?.data?.items) ? json.data.items : []
}

export async function searchNovelBuddy(query: string, targets?: string[]): Promise<NovelSourceMatch[]> {
  const q = query.trim()
  if (!q) return []
  const items = await nbSearchRaw(q)
  const port = await ensureLoregateMediaServer()
  const matchTargets = targets?.length ? targets : [q]

  const out: NovelSourceMatch[] = items.map((item: any) => {
    const title = String(item?.name || 'Untitled').trim()
    const alts = Array.isArray(item?.alt_names)
      ? item.alt_names.map((x: any) => String(x?.name || '')).filter(Boolean)
      : []
    const bestScore = Math.max(
      scoreTitleMatch(title, matchTargets),
      ...alts.map((a: string) => scoreTitleMatch(a, matchTargets)),
    )
    return {
      source: 'novelbuddy' as const,
      sourceSeriesId: String(item.id),
      title,
      cover: item?.cover ? proxyImgUrl(port, String(item.cover), `${NOVELBUDDY_SITE}/`) : undefined,
      chaptersLabel: typeof item?.displayChapters === 'string' ? item.displayChapters : undefined,
      url: item?.url ? `${NOVELBUDDY_SITE}${item.url}` : undefined,
      score: bestScore,
    }
  })
  return out.sort((a, b) => b.score - a.score).slice(0, 12)
}

async function fetchNovelBuddyChapters(seriesId: string): Promise<NovelChapter[]> {
  const json = await nbFetchJson<any>(`/titles/${encodeURIComponent(seriesId)}/chapters`)
  const rows: any[] = Array.isArray(json?.data?.chapters) ? json.data.chapters : []
  // NovelBuddy returns chapters newest -> oldest with sequential `number` (1..N across all arcs/volumes).
  // Sort ascending by `number` (falling back to reversing API order) so reading order is always exact.
  const hasNums = rows.length > 0 && rows.every((r) => typeof r?.number === 'number' && Number.isFinite(r.number))
  const ordered = hasNums
    ? [...rows].sort((a, b) => Number(a.number) - Number(b.number))
    : [...rows].reverse()
  return ordered.map((row: any, idx: number) => {
    const name = String(row?.name || `Chapter ${row?.number ?? idx + 1}`).trim()
    const seq = typeof row?.number === 'number' && Number.isFinite(row.number) ? String(row.number) : String(idx + 1)
    return {
      id: `${seriesId}/${row.id}`,
      source: 'novelbuddy' as const,
      chapter: seq,
      title: name,
      publishedAt: typeof row?.updatedAt === 'string' ? row.updatedAt : typeof row?.updated_at === 'string' ? row.updated_at : undefined,
    }
  })
}

async function fetchNovelBuddyContent(chapterId: string): Promise<NovelChapterContent> {
  const [seriesId, chId] = chapterId.split('/')
  if (!seriesId || !chId) {
    return { ok: false, source: 'novelbuddy', chapterId, blocks: [], error: 'Invalid chapter id.' }
  }
  try {
    const json = await nbFetchJson<any>(`/titles/${encodeURIComponent(seriesId)}/chapters/${encodeURIComponent(chId)}`)
    const ch = json?.data?.chapter
    const rawContent = typeof ch?.content === 'string' ? ch.content : ''
    const blocks = htmlToBlocks(rawContent)
    if (!blocks.length) {
      return { ok: false, source: 'novelbuddy', chapterId, blocks: [], error: 'Chapter text was empty.' }
    }
    return {
      ok: true,
      source: 'novelbuddy',
      chapterId,
      title: typeof ch?.name === 'string' ? ch.name : undefined,
      wordCount: typeof ch?.word_count === 'number' ? ch.word_count : undefined,
      readingMinutes: typeof ch?.reading_time_minutes === 'number' ? ch.reading_time_minutes : undefined,
      blocks,
    }
  } catch (err) {
    return {
      ok: false,
      source: 'novelbuddy',
      chapterId,
      blocks: [],
      error: err instanceof Error ? err.message : String(err),
    }
  }
}

// ---------------------------------------------------------------------------
// NovelFull family sources: novelfull.net + novgo.net
// ---------------------------------------------------------------------------

function baseForNfSource(source: 'novelfull' | 'novgo'): string {
  return source === 'novelfull' ? NOVELFULL_NET_BASE : NOVGO_BASE
}

async function nfFetchHtml(url: string, referer: string): Promise<string> {
  const res = await netFetch(url, {
    headers: {
      'User-Agent': USER_AGENT,
      Accept: 'text/html,*/*',
      Referer: referer,
    },
    signal: AbortSignal.timeout(14_000),
  })
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${new URL(url).hostname}`)
  return await res.text()
}

async function searchNfSource(
  source: 'novelfull' | 'novgo',
  query: string,
  targets?: string[],
): Promise<NovelSourceMatch[]> {
  const q = query.trim()
  if (!q) return []
  const base = baseForNfSource(source)
  const html = await nfFetchHtml(`${base}/search?keyword=${encodeURIComponent(q)}`, `${base}/`)
  const port = await ensureLoregateMediaServer()
  const matchTargets = targets?.length ? targets : [q]
  const out: NovelSourceMatch[] = []
  const seen = new Set<string>()

  // Parse <div class="li"> / <div class="row"> entries containing title + optional cover
  const re =
    /<div class="pic">\s*<a[^>]+href="(\/[^"]+\.html)"[^>]*title="([^"]+)"[^>]*>[\s\S]{0,360}?(?:src="([^"]+)")?[\s\S]{0,160}?<\/div>/gi
  let m: RegExpExecArray | null
  while ((m = re.exec(html)) !== null) {
    const path = m[1].trim()
    if (seen.has(path)) continue
    seen.add(path)
    const title = decodeEntities(m[2].trim())
    const rawCover = m[3] ? (m[3].startsWith('http') ? m[3] : `${base}${m[3].startsWith('/') ? '' : '/'}${m[3]}`) : undefined
    out.push({
      source,
      sourceSeriesId: path,
      title,
      cover: rawCover ? proxyImgUrl(port, rawCover, `${base}/`) : undefined,
      url: `${base}${path}`,
      score: scoreTitleMatch(title, matchTargets),
    })
  }
  if (!out.length) {
    const fallbackRe = /<h3 class="(?:truyen|novel)-title">\s*<a[^>]+href="(\/[^"]+\.html)"[^>]*title="([^"]+)"/gi
    while ((m = fallbackRe.exec(html)) !== null) {
      const path = m[1].trim()
      if (seen.has(path)) continue
      seen.add(path)
      const title = decodeEntities(m[2].trim())
      out.push({
        source,
        sourceSeriesId: path,
        title,
        url: `${base}${path}`,
        score: scoreTitleMatch(title, matchTargets),
      })
    }
  }
  return out.sort((a, b) => b.score - a.score).slice(0, 12)
}

async function fetchNfChapters(source: 'novelfull' | 'novgo', seriesPath: string): Promise<NovelChapter[]> {
  const base = baseForNfSource(source)
  const path = seriesPath.startsWith('/') ? seriesPath : `/${seriesPath}`
  const surl = `${base}${path}`
  const html = await nfFetchHtml(surl, `${base}/`)
  const nidMatch = html.match(/data-novel-id="(\d+)"/i)
  if (!nidMatch) return []
  const ax = await nfFetchHtml(`${base}/ajax/chapter-option?novelId=${nidMatch[1]}`, surl)
  const out: NovelChapter[] = []
  const seen = new Set<string>()
  const re = /<option[^>]+value="([^"]+\.html)"[^>]*>([^<]+)<\/option>/gi
  let m: RegExpExecArray | null
  let idx = 0
  while ((m = re.exec(ax)) !== null) {
    const chPath = m[1].trim()
    if (seen.has(chPath)) continue
    seen.add(chPath)
    idx++
    const title = decodeEntities(m[2].trim())
    out.push({
      id: chPath,
      source,
      chapter: extractChapterNum(title) || String(idx),
      title,
    })
  }
  return out
}

async function fetchNfContent(source: 'novelfull' | 'novgo', chapterPath: string): Promise<NovelChapterContent> {
  const base = baseForNfSource(source)
  try {
    const path = chapterPath.startsWith('/') ? chapterPath : `/${chapterPath}`
    const html = await nfFetchHtml(`${base}${path}`, `${base}/`)
    const start = html.indexOf('id="chapter-content"')
    const fallbackStart = start >= 0 ? start : html.indexOf('id="chr-content"')
    if (fallbackStart < 0) {
      return { ok: false, source, chapterId: chapterPath, blocks: [], error: 'Could not locate chapter text.' }
    }
    const end = html.indexOf('<div class="chapter-nav"', fallbackStart)
    const endFallback = end > fallbackStart ? end : html.indexOf('</div>', fallbackStart + 400)
    const section = html.slice(fallbackStart, endFallback > fallbackStart ? endFallback : fallbackStart + 80_000)
    const openGt = section.indexOf('>')
    const bodyHtml = openGt >= 0 ? section.slice(openGt + 1) : section
    const blocks = htmlToBlocks(bodyHtml)
    if (!blocks.length) {
      return { ok: false, source, chapterId: chapterPath, blocks: [], error: 'Chapter text was empty.' }
    }
    const words = blocks.reduce((acc, b) => acc + (b.type === 'p' || b.type === 'h' ? b.text.split(/\s+/).length : 0), 0)
    return {
      ok: true,
      source,
      chapterId: chapterPath,
      wordCount: words,
      readingMinutes: Math.max(1, Math.round(words / 230)),
      blocks,
    }
  } catch (err) {
    return {
      ok: false,
      source,
      chapterId: chapterPath,
      blocks: [],
      error: err instanceof Error ? err.message : String(err),
    }
  }
}

// ---------------------------------------------------------------------------
// Unified source API
// ---------------------------------------------------------------------------

export async function searchNovelSource(
  source: NovelSourceId,
  query: string,
  targets?: string[],
): Promise<NovelSourceMatch[]> {
  if (source === 'novelbuddy') return searchNovelBuddy(query, targets)
  return searchNfSource(source, query, targets)
}

async function bestMatchWithFallback(
  fn: (q: string, targets: string[]) => Promise<NovelSourceMatch[]>,
  title: string,
  altTitles: string[],
): Promise<NovelSourceMatch | null> {
  const MIN_SCORE = 55
  const targets = [title, ...altTitles].filter((s) => s && s.trim().length > 0)
  const primary = await fn(title, targets)
  if (primary[0] && primary[0].score >= 70) return primary[0]
  const alt = altTitles.find((t) => t.trim() && normTitle(t) !== normTitle(title) && /[a-z]/i.test(t))
  if (alt) {
    const secondary = await fn(alt, targets)
    const combined = [...primary, ...secondary].sort((a, b) => b.score - a.score)
    return combined[0] && combined[0].score >= MIN_SCORE ? combined[0] : null
  }
  return primary[0] && primary[0].score >= MIN_SCORE ? primary[0] : null
}

export async function autoMatchNovelSources(
  title: string,
  altTitles: string[] = [],
): Promise<{
  novelbuddy: NovelSourceMatch | null
  novelfull: NovelSourceMatch | null
  novgo: NovelSourceMatch | null
  errors: Partial<Record<NovelSourceId, string>>
}> {
  const errors: Partial<Record<NovelSourceId, string>> = {}
  const [nbRes, nfRes, ngRes] = await Promise.allSettled([
    bestMatchWithFallback(searchNovelBuddy, title, altTitles),
    bestMatchWithFallback((q, t) => searchNfSource('novelfull', q, t), title, altTitles),
    bestMatchWithFallback((q, t) => searchNfSource('novgo', q, t), title, altTitles),
  ])
  const novelbuddy = nbRes.status === 'fulfilled' ? nbRes.value : null
  if (nbRes.status === 'rejected') errors.novelbuddy = nbRes.reason instanceof Error ? nbRes.reason.message : String(nbRes.reason)
  const novelfull = nfRes.status === 'fulfilled' ? nfRes.value : null
  if (nfRes.status === 'rejected') errors.novelfull = nfRes.reason instanceof Error ? nfRes.reason.message : String(nfRes.reason)
  const novgo = ngRes.status === 'fulfilled' ? ngRes.value : null
  if (ngRes.status === 'rejected') errors.novgo = ngRes.reason instanceof Error ? ngRes.reason.message : String(ngRes.reason)
  return { novelbuddy, novelfull, novgo, errors }
}

export async function fetchNovelChapters(
  source: NovelSourceId,
  sourceSeriesId: string,
  force = false,
): Promise<NovelChapter[]> {
  const cacheKey = `${source}:${sourceSeriesId}`
  const hit = chaptersCache.get(cacheKey)
  if (!force && hit && Date.now() - hit.at < 5 * 60 * 1000) return hit.data
  const data =
    source === 'novelbuddy'
      ? await fetchNovelBuddyChapters(sourceSeriesId)
      : await fetchNfChapters(source, sourceSeriesId)
  chaptersCache.set(cacheKey, { data, at: Date.now() })
  return data
}

export async function fetchNovelChapterContent(
  source: NovelSourceId,
  chapterId: string,
): Promise<NovelChapterContent> {
  return source === 'novelbuddy'
    ? fetchNovelBuddyContent(chapterId)
    : fetchNfContent(source, chapterId)
}

// ---------------------------------------------------------------------------
// Local persistence: data/orbit/novels.json
// ---------------------------------------------------------------------------

function libraryPath(): string {
  return join(app.getPath('userData'), 'data', 'orbit', 'novels.json')
}

function emptyLibrary(): NovelLibraryState {
  return { progress: {}, bookmarks: {} }
}

export function loadNovelLibrary(): NovelLibraryState {
  const p = libraryPath()
  if (!existsSync(p)) return emptyLibrary()
  try {
    const raw = JSON.parse(readFileSync(p, 'utf8')) as Partial<NovelLibraryState>
    return {
      progress: raw?.progress && typeof raw.progress === 'object' ? raw.progress : {},
      bookmarks: raw?.bookmarks && typeof raw.bookmarks === 'object' ? raw.bookmarks : {},
    }
  } catch {
    return emptyLibrary()
  }
}

function writeNovelLibrary(state: NovelLibraryState): void {
  const p = libraryPath()
  mkdirSync(dirname(p), { recursive: true })
  const tmp = `${p}.tmp`
  writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8')
  renameSync(tmp, p)
}

export function saveNovelProgress(
  entry: Omit<NovelProgressEntry, 'updatedAt' | 'readChapterIds'> & { markRead?: boolean },
): NovelLibraryState {
  const state = loadNovelLibrary()
  const prev = state.progress[entry.id]
  const readSet = new Set<string>(prev?.readChapterIds || [])
  if (entry.markRead !== false && entry.chapterId) readSet.add(entry.chapterId)
  const { markRead: _m, ...rest } = entry
  state.progress[entry.id] = {
    ...prev,
    ...rest,
    readChapterIds: [...readSet].slice(-1200),
    updatedAt: Date.now(),
  }
  writeNovelLibrary(state)
  return state
}

export function removeNovelProgress(id: string): NovelLibraryState {
  const state = loadNovelLibrary()
  delete state.progress[id]
  writeNovelLibrary(state)
  return state
}

export function toggleNovelBookmark(item: {
  id: string
  anilistId?: number
  sourceHint?: NovelSourceId
  sourceSeriesId?: string
  title: string
  cover?: string
  score?: number
}): { bookmarked: boolean; state: NovelLibraryState } {
  const state = loadNovelLibrary()
  if (state.bookmarks[item.id]) {
    delete state.bookmarks[item.id]
    writeNovelLibrary(state)
    return { bookmarked: false, state }
  }
  state.bookmarks[item.id] = {
    id: item.id,
    anilistId: item.anilistId,
    sourceHint: item.sourceHint,
    sourceSeriesId: item.sourceSeriesId,
    title: item.title,
    cover: item.cover,
    score: item.score,
    addedAt: Date.now(),
  }
  writeNovelLibrary(state)
  return { bookmarked: true, state }
}
