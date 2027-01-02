import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { app, net } from 'electron'
import type {
  MangaCategory,
  MangaChapter,
  MangaChapterPages,
  MangaDetail,
  MangaDiscoverItem,
  MangaDiscoverPayload,
  MangaEditionPair,
  MangaLibraryState,
  MangaProgressEntry,
  MangaSourceId,
  MangaSourceMatch,
} from '../../shared/manga'
import { ensureLoregateMediaServer } from './loregate'

const netFetch: typeof fetch = (input, init) =>
  net.fetch(input as Parameters<typeof net.fetch>[0], init as Parameters<typeof net.fetch>[1]) as unknown as Promise<Response>

const ANILIST_ENDPOINT = 'https://graphql.anilist.co'
const WEEBCENTRAL_BASE = 'https://weebcentral.com'
const MANGAKATANA_BASE = 'https://mangakatana.com'
const MANHWA18_BASE = 'https://manhwa18.cc'
const TOONILY_BASE = 'https://toonily.com'
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

const DISCOVER_TTL_MS = 10 * 60 * 1000
const discoverCache = new Map<string, { data: MangaDiscoverPayload; at: number }>()
const detailCache = new Map<number, { data: MangaDetail; at: number }>()
const chaptersCache = new Map<string, { data: MangaChapter[]; at: number }>()

function decodeEntities(s: string): string {
  return s
    .replace(/&#0*39;|&#x27;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&nbsp;/gi, ' ')
}

function stripHtml(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  return decodeEntities(
    raw
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/?[^>]+>/g, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim(),
  )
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

function mapAniListManga(m: any): MangaDiscoverItem {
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
  return {
    anilistId: Number(m?.id) || 0,
    title,
    romaji: romaji || undefined,
    nativeTitle: native || undefined,
    altTitles: [...altSet].slice(0, 10),
    cover: m?.coverImage?.extraLarge || m?.coverImage?.large || m?.coverImage?.medium || undefined,
    banner: m?.bannerImage || undefined,
    color: typeof m?.coverImage?.color === 'string' ? m.coverImage.color : undefined,
    score,
    status: typeof m?.status === 'string' ? m.status : undefined,
    format: typeof m?.format === 'string' ? m.format : undefined,
    country: typeof m?.countryOfOrigin === 'string' ? m.countryOfOrigin : undefined,
    chapters: typeof m?.chapters === 'number' && m.chapters > 0 ? m.chapters : undefined,
    volumes: typeof m?.volumes === 'number' && m.volumes > 0 ? m.volumes : undefined,
    year: typeof m?.startDate?.year === 'number' ? m.startDate.year : undefined,
    genres: Array.isArray(m?.genres) ? m.genres.slice(0, 6).map(String) : [],
    description: stripHtml(m?.description) || undefined,
    isAdult: Boolean(m?.isAdult),
  }
}

const MANGA_CARD_FIELDS = `
  id
  title { romaji english native }
  synonyms
  coverImage { extraLarge large medium color }
  bannerImage
  averageScore
  meanScore
  status
  format
  countryOfOrigin
  chapters
  volumes
  startDate { year }
  genres
  description(asHtml: false)
  isAdult
`

function countryVarForCategory(category: MangaCategory): string | undefined {
  if (category === 'manga') return 'JP'
  if (category === 'manhwa') return 'KR'
  if (category === 'manhua') return 'CN'
  return undefined
}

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
  if (json.errors?.length && !json.data) {
    throw new Error(json.errors[0]?.message || 'AniList query failed')
  }
  return json.data as T
}

export async function fetchMangaDiscover(
  force = false,
  category: MangaCategory = 'all',
  includeAdult = false,
): Promise<MangaDiscoverPayload> {
  const key = `${category || 'all'}:${includeAdult ? '18' : 'sfw'}`
  const hit = discoverCache.get(key)
  if (!force && hit && Date.now() - hit.at < DISCOVER_TTL_MS) {
    return hit.data
  }
  const country = countryVarForCategory(category || 'all')
  const adultFilter = includeAdult ? '' : ', isAdult: false'
  const filterExtra = country ? `, countryOfOrigin: $country` : ''
  const varDecl = country ? `query ($country: CountryCode)` : `query`
  const query = `
    ${varDecl} {
      trending: Page(page: 1, perPage: 18) {
        media(type: MANGA, format_in: [MANGA, ONE_SHOT]${adultFilter}, sort: [TRENDING_DESC, POPULARITY_DESC]${filterExtra}) {
          ${MANGA_CARD_FIELDS}
        }
      }
      popular: Page(page: 1, perPage: 18) {
        media(type: MANGA, format_in: [MANGA, ONE_SHOT]${adultFilter}, sort: [POPULARITY_DESC]${filterExtra}) {
          ${MANGA_CARD_FIELDS}
        }
      }
      topRated: Page(page: 1, perPage: 18) {
        media(type: MANGA, format_in: [MANGA, ONE_SHOT]${adultFilter}, sort: [SCORE_DESC]${filterExtra}) {
          ${MANGA_CARD_FIELDS}
        }
      }
    }
  `
  try {
    const data = await anilistQuery<any>(query, country ? { country } : {})
    const payload: MangaDiscoverPayload = {
      ok: true,
      category: category || 'all',
      trending: (data?.trending?.media || []).map(mapAniListManga),
      popular: (data?.popular?.media || []).map(mapAniListManga),
      topRated: (data?.topRated?.media || []).map(mapAniListManga),
      updatedAt: Date.now(),
    }
    discoverCache.set(key, { data: payload, at: Date.now() })
    return payload
  } catch (err) {
    return {
      ok: false,
      category: category || 'all',
      trending: [],
      popular: [],
      topRated: [],
      updatedAt: Date.now(),
      error: err instanceof Error ? err.message : String(err),
    }
  }
}

export async function searchMangaAniList(
  query: string,
  category: MangaCategory = 'all',
  includeAdult = false,
): Promise<MangaDiscoverItem[]> {
  const q = query.trim()
  if (!q) return []
  const country = countryVarForCategory(category)
  const adultFilter = includeAdult ? '' : ', isAdult: false'
  const filterExtra = country ? `, countryOfOrigin: $country` : ''
  const varDecl = country ? `query ($search: String!, $country: CountryCode)` : `query ($search: String!)`
  const gql = `
    ${varDecl} {
      Page(page: 1, perPage: 24) {
        media(type: MANGA, format_in: [MANGA, ONE_SHOT]${adultFilter}, search: $search, sort: [SEARCH_MATCH, POPULARITY_DESC]${filterExtra}) {
          ${MANGA_CARD_FIELDS}
        }
      }
    }
  `
  const data = await anilistQuery<any>(gql, country ? { search: q, country } : { search: q })
  return (data?.Page?.media || []).map(mapAniListManga)
}

export async function fetchMangaDetail(anilistId: number): Promise<MangaDetail | null> {
  const id = Number(anilistId)
  if (!id || !Number.isFinite(id)) return null
  const hit = detailCache.get(id)
  if (hit && Date.now() - hit.at < DISCOVER_TTL_MS) return hit.data
  const gql = `
    query ($id: Int!) {
      Media(id: $id, type: MANGA) {
        ${MANGA_CARD_FIELDS}
        tags { name rank isMediaSpoiler }
        staff(perPage: 6, sort: [RELEVANCE]) {
          edges {
            role
            node { name { full } }
          }
        }
        characters(perPage: 12, sort: [ROLE, FAVOURITES_DESC]) {
          edges {
            role
            node {
              id
              name { full native }
              image { large medium }
            }
          }
        }
      }
    }
  `
  const data = await anilistQuery<any>(gql, { id })
  const m = data?.Media
  if (!m) return null
  const base = mapAniListManga(m)
  const detail: MangaDetail = {
    ...base,
    staff: Array.isArray(m?.staff?.edges)
      ? m.staff.edges
          .filter((e: any) => e?.node?.name?.full)
          .map((e: any) => ({ name: String(e.node.name.full), role: typeof e.role === 'string' ? e.role : undefined }))
      : [],
    characters: Array.isArray(m?.characters?.edges)
      ? m.characters.edges
          .filter((e: any) => e?.node?.name?.full)
          .map((e: any) => ({
            id: Number(e.node.id) || 0,
            name: String(e.node.name.full),
            nativeName: typeof e.node.name.native === 'string' ? e.node.name.native : undefined,
            role: String(e.role || 'SUPPORTING'),
            image: e.node.image?.large || e.node.image?.medium || undefined,
          }))
      : [],
    tags: Array.isArray(m?.tags)
      ? m.tags
          .filter((t: any) => t?.name && !t.isMediaSpoiler && (t.rank ?? 0) >= 55)
          .slice(0, 10)
          .map((t: any) => String(t.name))
      : [],
  }
  detailCache.set(id, { data: detail, at: Date.now() })
  return detail
}

// ---------------------------------------------------------------------------
// WeebCentral source (HTMX endpoints — manga, manhwa, manhua, official rips)
// ---------------------------------------------------------------------------

async function wcFetchHtml(url: string): Promise<string> {
  const res = await netFetch(url, {
    headers: {
      'User-Agent': USER_AGENT,
      'HX-Request': 'true',
      Referer: `${WEEBCENTRAL_BASE}/`,
      Accept: 'text/html,*/*',
    },
    signal: AbortSignal.timeout(14_000),
  })
  if (!res.ok) throw new Error(`WeebCentral HTTP ${res.status}`)
  return await res.text()
}

export async function searchWeebCentral(query: string, targets?: string[]): Promise<MangaSourceMatch[]> {
  const q = query.trim()
  if (!q) return []
  const html = await wcFetchHtml(
    `${WEEBCENTRAL_BASE}/search/data?text=${encodeURIComponent(q)}&display_mode=Full+Display`,
  )
  const port = await ensureLoregateMediaServer()
  const articles = html.split('<article class="bg-base-300').slice(1)
  const matchTargets = targets?.length ? targets : [q]
  const seen = new Set<string>()
  const out: MangaSourceMatch[] = []

  for (const block of articles) {
    const linkMatch = block.match(/href="(?:https:\/\/weebcentral\.com)?(\/series\/([A-Za-z0-9]+)(?:\/([^"#?]*))?)"/)
    if (!linkMatch) continue
    const relPath = linkMatch[1]
    const id = linkMatch[2]
    if (seen.has(id)) continue
    seen.add(id)

    const imgMatch =
      block.match(/<source[^>]+srcset="(https:\/\/[^"]+\/cover\/(?:normal|small)\/[^"]+)"/) ||
      block.match(/<img[^>]+src="(https:\/\/[^"]+)"[^>]*alt="([^"]*)"/)
    const rawCover = imgMatch?.[1]
    const altMatch = block.match(/alt="([^"]+?) cover"/i)
    const slugTitle = linkMatch[3] ? decodeURIComponent(linkMatch[3]).replace(/-/g, ' ') : ''
    const title = decodeEntities((altMatch?.[1] || slugTitle || id).trim())
    const yearMatch = block.match(/<strong>\s*Year(?:\(s\))?:?\s*<\/strong>\s*<span[^>]*>\s*(\d{4})/i)

    out.push({
      source: 'weebcentral',
      sourceSeriesId: id,
      title,
      cover: rawCover ? proxyImgUrl(port, rawCover, `${WEEBCENTRAL_BASE}/`) : undefined,
      url: `${WEEBCENTRAL_BASE}${relPath}`,
      year: yearMatch ? Number(yearMatch[1]) : undefined,
      score: scoreTitleMatch(title, matchTargets),
    })
  }
  return out.sort((a, b) => b.score - a.score).slice(0, 10)
}

async function fetchWeebCentralChapters(seriesId: string): Promise<MangaChapter[]> {
  const html = await wcFetchHtml(`${WEEBCENTRAL_BASE}/series/${encodeURIComponent(seriesId)}/full-chapter-list`)
  const out: MangaChapter[] = []
  const seen = new Set<string>()
  const re = /<a[^>]+href="(?:https:\/\/weebcentral\.com)?\/chapters\/([A-Za-z0-9]+)"[^>]*>([\s\S]*?)<\/a>/g
  let m: RegExpExecArray | null
  while ((m = re.exec(html)) !== null) {
    const chId = m[1]
    if (seen.has(chId)) continue
    seen.add(chId)
    const inner = m[2]
    // Chapter title lives in the first <span> directly inside <span class="grow ...">
    const labelMatch =
      inner.match(/<span class="grow[^>]*>\s*<span[^>]*>([^<]+)<\/span>/i) ||
      inner.match(/<span class="">([^<]+)<\/span>/i)
    const rawLabel = decodeEntities((labelMatch?.[1] || 'Chapter').trim())
    const timeMatch = inner.match(/datetime="([^"]+)"/)
    out.push({
      id: chId,
      source: 'weebcentral',
      chapter: extractChapterNum(rawLabel),
      title: rawLabel,
      lang: 'en',
      group: 'WeebCentral',
      publishedAt: timeMatch?.[1],
    })
  }
  return out
}

async function fetchWeebCentralPages(chapterId: string): Promise<MangaChapterPages> {
  try {
    const html = await wcFetchHtml(
      `${WEEBCENTRAL_BASE}/chapters/${encodeURIComponent(chapterId)}/images?is_prev=False&current_page=1&reading_style=long_strip`,
    )
    const port = await ensureLoregateMediaServer()
    const imgs: string[] = []
    const re = /<img[^>]+src="(https?:\/\/[^"]+)"/g
    let m: RegExpExecArray | null
    while ((m = re.exec(html)) !== null) {
      const url = m[1]
      if (/\/static\/images\//i.test(url)) continue
      imgs.push(proxyImgUrl(port, url, `${WEEBCENTRAL_BASE}/`))
    }
    if (!imgs.length) {
      return { ok: false, source: 'weebcentral', chapterId, pages: [], dataSaver: false, error: 'No pages found for this chapter.' }
    }
    return { ok: true, source: 'weebcentral', chapterId, pages: imgs, dataSaver: false }
  } catch (err) {
    return {
      ok: false,
      source: 'weebcentral',
      chapterId,
      pages: [],
      dataSaver: false,
      error: err instanceof Error ? err.message : String(err),
    }
  }
}

// ---------------------------------------------------------------------------
// MangaKatana source (manga, manhwa, manhua — full chapter titles, zero CF)
// ---------------------------------------------------------------------------

async function mkFetchHtml(url: string, referer = `${MANGAKATANA_BASE}/`): Promise<string> {
  const res = await netFetch(url, {
    headers: {
      'User-Agent': USER_AGENT,
      Accept: 'text/html,*/*',
      Referer: referer,
    },
    signal: AbortSignal.timeout(14_000),
  })
  if (!res.ok) throw new Error(`MangaKatana HTTP ${res.status}`)
  return await res.text()
}

export async function searchMangaKatana(query: string, targets?: string[]): Promise<MangaSourceMatch[]> {
  const q = query.trim()
  if (!q) return []
  const html = await mkFetchHtml(
    `${MANGAKATANA_BASE}/?search=${encodeURIComponent(q)}&search_by=book_name`,
  )
  const port = await ensureLoregateMediaServer()
  const matchTargets = targets?.length ? targets : [q]
  const out: MangaSourceMatch[] = []
  const seen = new Set<string>()

  const listIdx = html.indexOf('id="book_list"')
  if (listIdx >= 0) {
    const listHtml = html.slice(listIdx)
    const items = listHtml.split('<div class="item"').slice(1)
    for (const block of items) {
      const linkMatch = block.match(/<h3 class="title">\s*<a[^>]+href="https:\/\/mangakatana\.com\/manga\/([^"#?]+)"[^>]*>([^<]+)<\/a>/i)
      if (!linkMatch) continue
      const seriesId = linkMatch[1].trim()
      if (seen.has(seriesId)) continue
      seen.add(seriesId)
      const title = decodeEntities(linkMatch[2].trim())
      const coverMatch =
        block.match(/<source[^>]+srcset="(https:\/\/mangakatana\.com\/imgs\/cover\/[^"]+)"/i) ||
        block.match(/<img[^>]+src="(https:\/\/mangakatana\.com\/imgs\/cover\/[^"]+)"/i)
      out.push({
        source: 'mangakatana',
        sourceSeriesId: seriesId,
        title,
        cover: coverMatch?.[1] ? proxyImgUrl(port, coverMatch[1], `${MANGAKATANA_BASE}/`) : undefined,
        url: `${MANGAKATANA_BASE}/manga/${seriesId}`,
        score: scoreTitleMatch(title, matchTargets),
      })
    }
  } else {
    // MangaKatana 302-redirects straight to /manga/<slug>.<id> on a single exact hit
    const ogUrl = html.match(/<meta[^>]+property="og:url"[^>]+content="https:\/\/mangakatana\.com\/manga\/([^"#?]+)"/i)
    if (ogUrl) {
      const seriesId = ogUrl[1].trim()
      const h1 = html.match(/<h1 class="heading"[^>]*>([^<]+)<\/h1>/i)
      const title = decodeEntities((h1?.[1] || q).trim())
      const coverMatch = html.match(/<meta[^>]+property="og:image"[^>]+content="(https:\/\/[^"]+)"/i)
      out.push({
        source: 'mangakatana',
        sourceSeriesId: seriesId,
        title,
        cover: coverMatch?.[1] ? proxyImgUrl(port, coverMatch[1], `${MANGAKATANA_BASE}/`) : undefined,
        url: `${MANGAKATANA_BASE}/manga/${seriesId}`,
        score: scoreTitleMatch(title, matchTargets),
      })
    }
  }
  return out.sort((a, b) => b.score - a.score).slice(0, 12)
}

async function fetchMangaKatanaChapters(seriesId: string): Promise<MangaChapter[]> {
  const safeId = seriesId.replace(/^\/+|\/+$/g, '')
  const html = await mkFetchHtml(`${MANGAKATANA_BASE}/manga/${safeId}`)
  const start = html.indexOf('class="chapters"')
  if (start < 0) return []
  const end = html.indexOf('</table>', start)
  const tableHtml = html.slice(start, end > start ? end + 8 : start + 400_000)

  const out: MangaChapter[] = []
  const seen = new Set<string>()
  const re =
    /<div class="chapter"><a[^>]+href="https:\/\/mangakatana\.com\/manga\/([^"#?]+)"[^>]*>([^<]+)<\/a><\/div>[\s\S]{0,180}?(?:<div class="update_time">([^<]*)<\/div>)?/gi
  let m: RegExpExecArray | null
  while ((m = re.exec(tableHtml)) !== null) {
    const chId = m[1].trim()
    if (seen.has(chId)) continue
    seen.add(chId)
    const rawLabel = decodeEntities(m[2].trim())
    const dateStr = (m[3] || '').trim()
    const parsedDate = dateStr ? new Date(dateStr.replace(/-/g, ' ')) : null
    out.push({
      id: chId,
      source: 'mangakatana',
      chapter: extractChapterNum(rawLabel),
      title: rawLabel,
      lang: 'en',
      group: 'MangaKatana',
      publishedAt: parsedDate && !Number.isNaN(parsedDate.getTime()) ? parsedDate.toISOString() : undefined,
    })
  }
  return out
}

async function fetchMangaKatanaPages(chapterId: string): Promise<MangaChapterPages> {
  try {
    const safeId = chapterId.replace(/^\/+|\/+$/g, '')
    const seriesSlug = safeId.split('/')[0] || ''
    const html = await mkFetchHtml(
      `${MANGAKATANA_BASE}/manga/${safeId}`,
      `${MANGAKATANA_BASE}/manga/${seriesSlug}`,
    )
    const arrMatch =
      html.match(/var\s+thzq\s*=\s*\[([\s\S]*?)\]/i) ||
      html.match(/var\s+ytaw\s*=\s*\[([\s\S]*?)\]/i)
    const rawUrls = arrMatch
      ? [...arrMatch[1].matchAll(/['"](https?:\/\/[^'"]+)['"]/g)].map((x) => x[1])
      : []
    if (!rawUrls.length) {
      return {
        ok: false,
        source: 'mangakatana',
        chapterId,
        pages: [],
        dataSaver: false,
        error: 'No pages found for this chapter on MangaKatana.',
      }
    }
    const port = await ensureLoregateMediaServer()
    const pages = rawUrls.map((u) => proxyImgUrl(port, u, `${MANGAKATANA_BASE}/`))
    return { ok: true, source: 'mangakatana', chapterId, pages, dataSaver: false }
  } catch (err) {
    return {
      ok: false,
      source: 'mangakatana',
      chapterId,
      pages: [],
      dataSaver: false,
      error: err instanceof Error ? err.message : String(err),
    }
  }
}

// ---------------------------------------------------------------------------
// Manhwa18.cc source (opt-in 18+ Korean manhwa host)
// ---------------------------------------------------------------------------

async function m18FetchHtml(url: string, referer = `${MANHWA18_BASE}/`): Promise<string> {
  const res = await netFetch(url, {
    headers: {
      'User-Agent': USER_AGENT,
      Accept: 'text/html,*/*',
      Referer: referer,
    },
    signal: AbortSignal.timeout(14_000),
  })
  if (!res.ok) throw new Error(`Manhwa18 HTTP ${res.status}`)
  return await res.text()
}

function isUncensoredLabel(title: string, slug: string): boolean {
  return /\buncen(?:sored)?\b/i.test(title) || /\buncen(?:sored)?\b/i.test(slug)
}

function isRawLabel(title: string, slug: string): boolean {
  return /-raw$/i.test(slug) || /\braw\b/i.test(title)
}

export async function searchManhwa18(query: string, targets?: string[]): Promise<MangaSourceMatch[]> {
  const q = query.trim()
  if (!q) return []
  const html = await m18FetchHtml(`${MANHWA18_BASE}/search?q=${encodeURIComponent(q)}`)
  const port = await ensureLoregateMediaServer()
  const matchTargets = targets?.length ? targets : [q]
  const blocks = html.split('<div class="bsx').slice(1)
  const seen = new Set<string>()
  const out: MangaSourceMatch[] = []

  for (let idx = 0; idx < blocks.length; idx++) {
    const block = blocks[idx]
    const linkMatch = block.match(/href="(?:https:\/\/manhwa18\.cc)?\/webtoon\/([^"#?/]+)"[^>]*title="([^"]+)"/i)
    if (!linkMatch) continue
    const slug = linkMatch[1].trim()
    if (seen.has(slug)) continue
    seen.add(slug)
    const title = decodeEntities(linkMatch[2].trim())
    const coverMatch = block.match(/(?:data-src|src)="(https:\/\/[^"]+)"/i)
    const uncensored = isUncensoredLabel(title, slug)
    const raw = isRawLabel(title, slug)
    let score = scoreTitleMatch(title, matchTargets)
    // Prefer English translations over `-raw` entries when both match
    if (raw) score = Math.max(0, score - 35)
    out.push({
      source: 'manhwa18',
      sourceSeriesId: slug,
      title,
      cover: coverMatch?.[1] ? proxyImgUrl(port, coverMatch[1], `${MANHWA18_BASE}/`) : undefined,
      url: `${MANHWA18_BASE}/webtoon/${slug}`,
      score,
      isUncensored: uncensored || undefined,
    })
  }
  // Keep original source ordering as metadata by sorting stably:
  // only sort by score descending (callers use raw list order for alias pairing when needed).
  return out.slice(0, 14)
}

async function fetchManhwa18Chapters(slug: string): Promise<MangaChapter[]> {
  const safeSlug = slug.replace(/^\/+|\/+$/g, '')
  const html = await m18FetchHtml(`${MANHWA18_BASE}/webtoon/${encodeURIComponent(safeSlug)}`)
  const out: MangaChapter[] = []
  const seen = new Set<string>()
  const re = new RegExp(
    `<a[^>]+href="(?:https:\\/\\/manhwa18\\.cc)?\\/webtoon\\/${safeSlug.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\/(chapter-[^"#?]+)"[^>]*>([\\s\\S]*?)<\\/a>`,
    'gi',
  )
  let m: RegExpExecArray | null
  while ((m = re.exec(html)) !== null) {
    const chSlug = m[1].trim()
    const rawText = decodeEntities(m[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim())
    if (!rawText || /^(?:read\s+first|read\s+last)$/i.test(rawText)) continue
    if (seen.has(chSlug)) continue
    seen.add(chSlug)
    out.push({
      id: `${safeSlug}/${chSlug}`,
      source: 'manhwa18',
      chapter: extractChapterNum(rawText || chSlug),
      title: rawText || chSlug.replace(/-/g, ' '),
      lang: 'en',
      group: 'Manhwa18',
    })
  }
  return out
}

async function fetchManhwa18Pages(chapterId: string): Promise<MangaChapterPages> {
  try {
    const safeId = chapterId.replace(/^\/+|\/+$/g, '')
    const slug = safeId.split('/')[0] || ''
    const html = await m18FetchHtml(
      `${MANHWA18_BASE}/webtoon/${safeId}`,
      `${MANHWA18_BASE}/webtoon/${slug}`,
    )
    const port = await ensureLoregateMediaServer()
    const seen = new Set<string>()
    const pages: string[] = []
    const re = /(?:data-src|src)="\s*(https?:\/\/[^"\s]+\.(?:jpg|jpeg|png|webp)[^"\s]*)"/gi
    let m: RegExpExecArray | null
    while ((m = re.exec(html)) !== null) {
      const url = m[1]
      if (/\/(?:logo|avatar|banner|icon|thumb|ads?|manga)\//i.test(url)) continue
      if (!/\/chapters\//i.test(url) && !/img\d*\./i.test(url)) continue
      if (seen.has(url)) continue
      seen.add(url)
      pages.push(proxyImgUrl(port, url, `${MANHWA18_BASE}/`))
    }
    if (!pages.length) {
      return { ok: false, source: 'manhwa18', chapterId, pages: [], dataSaver: false, error: 'No pages found on Manhwa18.' }
    }
    return { ok: true, source: 'manhwa18', chapterId, pages, dataSaver: false }
  } catch (err) {
    return {
      ok: false,
      source: 'manhwa18',
      chapterId,
      pages: [],
      dataSaver: false,
      error: err instanceof Error ? err.message : String(err),
    }
  }
}

// ---------------------------------------------------------------------------
// Toonily source (opt-in 18+ Madara manhwa host)
// ---------------------------------------------------------------------------

export async function searchToonily(query: string, targets?: string[]): Promise<MangaSourceMatch[]> {
  const q = query.trim()
  if (!q) return []
  const body = new URLSearchParams({ action: 'wp-manga-search-manga', title: q }).toString()
  const res = await netFetch(`${TOONILY_BASE}/wp-admin/admin-ajax.php`, {
    method: 'POST',
    headers: {
      'User-Agent': USER_AGENT,
      Referer: `${TOONILY_BASE}/`,
      'X-Requested-With': 'XMLHttpRequest',
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body,
    signal: AbortSignal.timeout(14_000),
  })
  if (!res.ok) throw new Error(`Toonily HTTP ${res.status}`)
  const json = (await res.json()) as {
    success?: boolean
    data?: Array<{ label?: string; url?: string; thumbnail?: string; type?: string }>
  }
  const rows = Array.isArray(json?.data) ? json.data : []
  const port = await ensureLoregateMediaServer()
  const matchTargets = targets?.length ? targets : [q]
  const out: MangaSourceMatch[] = []
  const seen = new Set<string>()
  for (const row of rows) {
    const rawUrl = typeof row?.url === 'string' ? row.url : ''
    const m = rawUrl.match(/toonily\.com\/serie\/([^"#?/]+)/i)
    if (!m) continue
    const slug = m[1].trim()
    if (seen.has(slug)) continue
    seen.add(slug)
    const title = decodeEntities(String(row?.label || slug).trim())
    const thumb = typeof row?.thumbnail === 'string' && row.thumbnail ? row.thumbnail : undefined
    out.push({
      source: 'toonily',
      sourceSeriesId: slug,
      title,
      cover: thumb ? proxyImgUrl(port, thumb, `${TOONILY_BASE}/`) : undefined,
      url: `${TOONILY_BASE}/serie/${slug}/`,
      score: scoreTitleMatch(title, matchTargets),
      isUncensored: isUncensoredLabel(title, slug) || undefined,
    })
  }
  return out.sort((a, b) => b.score - a.score).slice(0, 12)
}

async function fetchToonilyChapters(slug: string): Promise<MangaChapter[]> {
  const safeSlug = slug.replace(/^\/+|\/+$/g, '')
  const surl = `${TOONILY_BASE}/serie/${safeSlug}/`
  const fetchPage = async (url: string, method: 'GET' | 'POST' = 'GET') => {
    const res = await netFetch(url, {
      method,
      headers: {
        'User-Agent': USER_AGENT,
        Referer: method === 'POST' ? surl : `${TOONILY_BASE}/`,
        ...(method === 'POST' ? { 'X-Requested-With': 'XMLHttpRequest' } : {}),
      },
      signal: AbortSignal.timeout(14_000),
    })
    if (!res.ok) throw new Error(`Toonily HTTP ${res.status}`)
    return await res.text()
  }
  let html = await fetchPage(surl)
  const parseList = (src: string) =>
    [...src.matchAll(/<li[^>]*class="[^"]*wp-manga-chapter[^"]*"[\s\S]*?<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]{0,240}?(?:<i>([^<]*)<\/i>)?/gi)]
  let rows = parseList(html)
  if (!rows.length) {
    try {
      html = await fetchPage(`${surl}ajax/chapters/`, 'POST')
      rows = parseList(html)
    } catch {}
  }
  const out: MangaChapter[] = []
  const seen = new Set<string>()
  for (const m of rows) {
    const chUrl = m[1].trim()
    const slugMatch = chUrl.match(/toonily\.com\/serie\/([^"#?]+?)\/?$/i)
    if (!slugMatch) continue
    const chId = slugMatch[1]
    if (seen.has(chId)) continue
    seen.add(chId)
    const rawLabel = decodeEntities(m[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim())
    const dateStr = (m[3] || '').trim()
    const parsedDate = dateStr ? new Date(dateStr) : null
    out.push({
      id: chId,
      source: 'toonily',
      chapter: extractChapterNum(rawLabel || chId),
      title: rawLabel || chId,
      lang: 'en',
      group: 'Toonily',
      publishedAt: parsedDate && !Number.isNaN(parsedDate.getTime()) ? parsedDate.toISOString() : undefined,
    })
  }
  return out
}

async function fetchToonilyPages(chapterId: string): Promise<MangaChapterPages> {
  try {
    const safeId = chapterId.replace(/^\/+|\/+$/g, '')
    const slug = safeId.split('/')[0] || ''
    const res = await netFetch(`${TOONILY_BASE}/serie/${safeId}/`, {
      headers: {
        'User-Agent': USER_AGENT,
        Referer: `${TOONILY_BASE}/serie/${slug}/`,
        Accept: 'text/html,*/*',
      },
      signal: AbortSignal.timeout(14_000),
    })
    if (!res.ok) throw new Error(`Toonily HTTP ${res.status}`)
    const html = await res.text()
    const port = await ensureLoregateMediaServer()
    const seen = new Set<string>()
    const pages: string[] = []
    const re = /(?:data-src|src)="\s*(https?:\/\/[^"\s]*tnlycdn\.com\/chapters\/[^"\s]+)"/gi
    let m: RegExpExecArray | null
    while ((m = re.exec(html)) !== null) {
      const url = m[1]
      if (seen.has(url)) continue
      seen.add(url)
      pages.push(proxyImgUrl(port, url, `${TOONILY_BASE}/`))
    }
    if (!pages.length) {
      return { ok: false, source: 'toonily', chapterId, pages: [], dataSaver: false, error: 'No pages found on Toonily.' }
    }
    return { ok: true, source: 'toonily', chapterId, pages, dataSaver: false }
  } catch (err) {
    return {
      ok: false,
      source: 'toonily',
      chapterId,
      pages: [],
      dataSaver: false,
      error: err instanceof Error ? err.message : String(err),
    }
  }
}

// ---------------------------------------------------------------------------
// Public unified source API
// ---------------------------------------------------------------------------

export async function searchMangaSource(
  source: MangaSourceId,
  query: string,
  targets?: string[],
): Promise<MangaSourceMatch[]> {
  if (source === 'weebcentral') return searchWeebCentral(query, targets)
  if (source === 'mangakatana') return searchMangaKatana(query, targets)
  if (source === 'manhwa18') return searchManhwa18(query, targets)
  return searchToonily(query, targets)
}

function pickEditionPair(rawList: MangaSourceMatch[], minScore = 55): MangaEditionPair {
  if (!rawList.length) return { normal: null, uncensored: null }
  const scored = [...rawList].sort((a, b) => b.score - a.score)
  const bestNormal = scored.find((m) => !m.isUncensored && !isRawLabel(m.title, m.sourceSeriesId) && m.score >= minScore) || null
  const bestUncen = scored.find((m) => m.isUncensored && !isRawLabel(m.title, m.sourceSeriesId) && m.score >= minScore) || null

  // If the source confirmed a matching Uncensored title (e.g. "Someone Stop Her! (Uncensored)")
  // AND placed a different-alias non-raw title at rank #0 (e.g. "Stop Smoking" on Manhwa18),
  // treat that #0 result as the canonical Normal edition so both versions are paired automatically.
  let normal = bestNormal
  if (!normal && bestUncen) {
    const firstNormal = rawList.find((m) => !m.isUncensored && !isRawLabel(m.title, m.sourceSeriesId))
    if (firstNormal && firstNormal.sourceSeriesId !== bestUncen.sourceSeriesId) {
      normal = firstNormal
    }
  }
  return { normal, uncensored: bestUncen }
}

async function bestEditionPairWithFallback(
  fn: (q: string, targets: string[]) => Promise<MangaSourceMatch[]>,
  title: string,
  altTitles: string[],
): Promise<MangaEditionPair> {
  const targets = [title, ...altTitles].filter((s) => s && s.trim().length > 0)
  const primaryRaw = await fn(title, targets)
  const primaryPair = pickEditionPair(primaryRaw)
  if (primaryPair.normal && primaryPair.normal.score >= 70) return primaryPair
  // Retry with the best distinct English/romaji alt title when scan sites use a different name
  const alt = altTitles.find((t) => t.trim() && normTitle(t) !== normTitle(title) && /[a-z]/i.test(t))
  if (alt) {
    const secondaryRaw = await fn(alt, targets)
    const secondaryPair = pickEditionPair([...primaryRaw, ...secondaryRaw])
    return {
      normal: primaryPair.normal || secondaryPair.normal,
      uncensored: primaryPair.uncensored || secondaryPair.uncensored,
    }
  }
  return primaryPair
}

export async function autoMatchMangaSources(
  title: string,
  altTitles: string[] = [],
  includeAdult = false,
): Promise<{
  weebcentral: MangaSourceMatch | null
  mangakatana: MangaSourceMatch | null
  manhwa18: MangaSourceMatch | null
  toonily: MangaSourceMatch | null
  editions: Partial<Record<MangaSourceId, MangaEditionPair>>
  errors: Partial<Record<MangaSourceId, string>>
}> {
  const errors: Partial<Record<MangaSourceId, string>> = {}
  const empty: MangaEditionPair = { normal: null, uncensored: null }
  const [wcRes, mkRes, m18Res, tnRes] = await Promise.allSettled([
    bestEditionPairWithFallback(searchWeebCentral, title, altTitles),
    bestEditionPairWithFallback(searchMangaKatana, title, altTitles),
    includeAdult ? bestEditionPairWithFallback(searchManhwa18, title, altTitles) : Promise.resolve(empty),
    includeAdult ? bestEditionPairWithFallback(searchToonily, title, altTitles) : Promise.resolve(empty),
  ])
  const unwrap = (id: MangaSourceId, r: PromiseSettledResult<MangaEditionPair>): MangaEditionPair => {
    if (r.status === 'fulfilled') return r.value
    errors[id] = r.reason instanceof Error ? r.reason.message : String(r.reason)
    return empty
  }
  const wcPair = unwrap('weebcentral', wcRes)
  const mkPair = unwrap('mangakatana', mkRes)
  const m18Pair = unwrap('manhwa18', m18Res)
  const tnPair = unwrap('toonily', tnRes)

  // Always prefer the Normal edition by default (usually further ahead in chapters);
  // fall back to Uncensored only when no Normal edition exists.
  return {
    weebcentral: wcPair.normal || wcPair.uncensored,
    mangakatana: mkPair.normal || mkPair.uncensored,
    manhwa18: m18Pair.normal || m18Pair.uncensored,
    toonily: tnPair.normal || tnPair.uncensored,
    editions: {
      weebcentral: wcPair,
      mangakatana: mkPair,
      manhwa18: m18Pair,
      toonily: tnPair,
    },
    errors,
  }
}

export async function fetchMangaChapters(
  source: MangaSourceId,
  sourceSeriesId: string,
  _lang = 'en',
  force = false,
): Promise<MangaChapter[]> {
  const cacheKey = `${source}:${sourceSeriesId}`
  const hit = chaptersCache.get(cacheKey)
  if (!force && hit && Date.now() - hit.at < 5 * 60 * 1000) return hit.data
  let data: MangaChapter[]
  if (source === 'weebcentral') data = await fetchWeebCentralChapters(sourceSeriesId)
  else if (source === 'mangakatana') data = await fetchMangaKatanaChapters(sourceSeriesId)
  else if (source === 'manhwa18') data = await fetchManhwa18Chapters(sourceSeriesId)
  else data = await fetchToonilyChapters(sourceSeriesId)
  chaptersCache.set(cacheKey, { data, at: Date.now() })
  return data
}

export async function fetchMangaPages(
  source: MangaSourceId,
  chapterId: string,
  _dataSaver = false,
): Promise<MangaChapterPages> {
  if (source === 'weebcentral') return fetchWeebCentralPages(chapterId)
  if (source === 'mangakatana') return fetchMangaKatanaPages(chapterId)
  if (source === 'manhwa18') return fetchManhwa18Pages(chapterId)
  return fetchToonilyPages(chapterId)
}

// ---------------------------------------------------------------------------
// Local persistence: Continue Reading progress & Bookmarks
// ---------------------------------------------------------------------------

function libraryPath(): string {
  return join(app.getPath('userData'), 'data', 'orbit', 'manga.json')
}

function emptyLibrary(): MangaLibraryState {
  return { progress: {}, bookmarks: {} }
}

export function loadMangaLibrary(): MangaLibraryState {
  const p = libraryPath()
  if (!existsSync(p)) return emptyLibrary()
  try {
    const raw = JSON.parse(readFileSync(p, 'utf8')) as Partial<MangaLibraryState>
    return {
      progress: raw?.progress && typeof raw.progress === 'object' ? raw.progress : {},
      bookmarks: raw?.bookmarks && typeof raw.bookmarks === 'object' ? raw.bookmarks : {},
    }
  } catch {
    return emptyLibrary()
  }
}

function writeMangaLibrary(state: MangaLibraryState): void {
  const p = libraryPath()
  mkdirSync(dirname(p), { recursive: true })
  const tmp = `${p}.tmp`
  writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8')
  renameSync(tmp, p)
}

export function saveMangaProgress(entry: Omit<MangaProgressEntry, 'updatedAt' | 'readChapterIds'> & { markRead?: boolean }): MangaLibraryState {
  const state = loadMangaLibrary()
  const key = String(entry.anilistId)
  const prev = state.progress[key]
  const readSet = new Set<string>(prev?.readChapterIds || [])
  if (entry.markRead !== false && entry.chapterId) readSet.add(entry.chapterId)
  const { markRead: _m, ...rest } = entry
  state.progress[key] = {
    ...prev,
    ...rest,
    readChapterIds: [...readSet].slice(-600),
    updatedAt: Date.now(),
  }
  writeMangaLibrary(state)
  return state
}

export function removeMangaProgress(anilistId: number): MangaLibraryState {
  const state = loadMangaLibrary()
  delete state.progress[String(anilistId)]
  writeMangaLibrary(state)
  return state
}

export function toggleMangaBookmark(item: {
  anilistId: number
  title: string
  cover?: string
  country?: string
  format?: string
  score?: number
}): { bookmarked: boolean; state: MangaLibraryState } {
  const state = loadMangaLibrary()
  const key = String(item.anilistId)
  if (state.bookmarks[key]) {
    delete state.bookmarks[key]
    writeMangaLibrary(state)
    return { bookmarked: false, state }
  }
  state.bookmarks[key] = {
    anilistId: item.anilistId,
    title: item.title,
    cover: item.cover,
    country: item.country,
    format: item.format,
    score: item.score,
    addedAt: Date.now(),
  }
  writeMangaLibrary(state)
  return { bookmarked: true, state }
}
