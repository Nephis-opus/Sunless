import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { basename, extname, join, relative, resolve, sep } from 'node:path'
import { inflateRawSync } from 'node:zlib'
import {
  fetchHiAnimeEpisodes,
  fetchLoregateSubtitles,
  resolveHiAnimeStream,
  searchHiAnime,
} from './loregate'

const WIKI_UA = 'SunlessLoregate/1.0'
const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'

export type WikiPreset = 'anime' | 'manga' | 'novel' | 'game'
export type MangaProvider = 'auto' | 'weebcentral' | 'mangapill' | 'mangadex'

export type DiscoveredWiki = {
  apiUrl: string
  baseUrl: string
  host: string
  sitename: string
  articles: number
  pages: number
}

export type ScannedWikiPage = {
  pageid: number
  title: string
  revid: number
  categories: string[]
  section: string
}

export type WikiScanSection = {
  name: string
  count: number
  defaultChecked: boolean
}

export type CompanionAnimeEntry = {
  id: string
  title: string
  type: string
  episodes: number
}

export type CompanionMediaProbe = {
  novel: { found: boolean; title?: string; slug?: string; chapters: number }
  manga: {
    found: boolean
    provider?: Exclude<MangaProvider, 'auto'>
    title?: string
    mangaId?: string
    chapters: number
    minChapter: number
    maxChapter: number
  }
  anime: {
    found: boolean
    totalEpisodes: number
    entries: CompanionAnimeEntry[]
  }
}

type ResolvedMangaChapter = {
  id: string
  url: string
  num: string
  numFloat: number
  title: string
}

type ResolvedMangaSeries = {
  provider: Exclude<MangaProvider, 'auto'>
  id: string
  title: string
  status?: string
  year?: string | number
  chapters: ResolvedMangaChapter[]
  minChapter: number
  maxChapter: number
}

const mediaProbeCache = new Map<string, { res: CompanionMediaProbe; at: number }>()

function scoreMangaTitle(candidate: string, target: string): number {
  const normTarget = target.toLowerCase().replace(/[^a-z0-9]+/g, '')
  const normCand = candidate.toLowerCase().replace(/[^a-z0-9]+/g, '')
  const exactBonus = normCand === normTarget ? 10000 : normCand.startsWith(normTarget) ? 1000 : normCand.includes(normTarget) ? 300 : 0
  const spinoffPenalty = /ibun|trinity|nikki|diaries|spin-?off|anthology|4-?koma|colored|doujin/i.test(candidate) ? -500 : 0
  return exactBonus + spinoffPenalty
}

async function findWeebCentralManga(seriesName: string, signal?: AbortSignal): Promise<ResolvedMangaSeries | null> {
  try {
    const sRes = await fetch(
      `https://weebcentral.com/search/data?text=${encodeURIComponent(seriesName)}&display_mode=Minimal+Display`,
      { headers: { 'User-Agent': BROWSER_UA, 'HX-Request': 'true' }, signal: signal ?? AbortSignal.timeout(9000) },
    )
    if (!sRes.ok) return null
    const sHtml = await sRes.text()
    const matches = [...sHtml.matchAll(/href="(https:\/\/weebcentral\.com\/series\/([A-Z0-9]+)\/([^"]+))"/gi)]
    if (!matches.length) return null

    const seen = new Set<string>()
    const candidates: { id: string; title: string; score: number }[] = []
    for (const m of matches) {
      const id = m[2]
      if (seen.has(id)) continue
      seen.add(id)
      const slugTitle = decodeURIComponent(m[3]).replace(/[-_]+/g, ' ').trim()
      candidates.push({ id, title: slugTitle, score: scoreMangaTitle(slugTitle, seriesName) })
    }
    candidates.sort((a, b) => b.score - a.score)
    const picked = candidates[0]
    if (!picked) return null

    const chRes = await fetch(`https://weebcentral.com/series/${picked.id}/full-chapter-list`, {
      headers: { 'User-Agent': BROWSER_UA, 'HX-Request': 'true' },
      signal: signal ?? AbortSignal.timeout(10_000),
    })
    if (!chRes.ok) return null
    const chHtml = await chRes.text()
    const anchors = [...chHtml.matchAll(/<a[^>]+href="([^"]*\/chapters\/([A-Z0-9]+))"[^>]*>([\s\S]*?)<\/a>/gi)]
    const seenCh = new Set<string>()
    const rawList: ResolvedMangaChapter[] = []
    for (const a of anchors) {
      const chId = a[2]
      if (seenCh.has(chId)) continue
      seenCh.add(chId)
      const label = decodeHtmlEntities(a[3].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim())
      const numMatch = label.match(/(?:chapter|ch\.?|episode|ep\.?|#)\s*(\d+(?:\.\d+)?)/i) || label.match(/\b(\d+(?:\.\d+)?)\b/)
      const numStr = numMatch ? numMatch[1] : String(rawList.length + 1)
      const numFloat = parseFloat(numStr)
      rawList.push({
        id: chId,
        url: `https://weebcentral.com/chapters/${chId}`,
        num: numStr,
        numFloat: Number.isFinite(numFloat) ? numFloat : rawList.length + 1,
        title: label.replace(/\b\d{4}-\d{2}-\d{2}T[\d:.]+Z\b/g, '').trim(),
      })
    }
    if (!rawList.length) return null
    rawList.sort((a, b) => a.numFloat - b.numFloat)
    const nums = rawList.map((c) => c.numFloat).filter(Number.isFinite)
    return {
      provider: 'weebcentral',
      id: picked.id,
      title: picked.title,
      chapters: rawList,
      minChapter: nums.length ? Math.max(1, Math.floor(Math.min(...nums))) : 1,
      maxChapter: nums.length ? Math.ceil(Math.max(...nums)) : rawList.length,
    }
  } catch {
    return null
  }
}

async function findMangaPillManga(seriesName: string, signal?: AbortSignal): Promise<ResolvedMangaSeries | null> {
  try {
    const sRes = await fetch(
      `https://mangapill.com/search?q=${encodeURIComponent(seriesName)}`,
      { headers: { 'User-Agent': BROWSER_UA }, signal: signal ?? AbortSignal.timeout(9000) },
    )
    if (!sRes.ok) return null
    const sHtml = await sRes.text()
    const matches = [...sHtml.matchAll(/href="(\/manga\/(\d+)\/([^"]+))"/gi)]
    if (!matches.length) return null

    const seen = new Set<string>()
    const candidates: { path: string; id: string; title: string; score: number }[] = []
    for (const m of matches) {
      const id = m[2]
      if (seen.has(id)) continue
      seen.add(id)
      const slugTitle = decodeURIComponent(m[3]).replace(/[-_]+/g, ' ').trim()
      candidates.push({ path: m[1], id, title: slugTitle, score: scoreMangaTitle(slugTitle, seriesName) })
    }
    candidates.sort((a, b) => b.score - a.score)
    const picked = candidates[0]
    if (!picked) return null

    const mRes = await fetch(`https://mangapill.com${picked.path}`, {
      headers: { 'User-Agent': BROWSER_UA },
      signal: signal ?? AbortSignal.timeout(10_000),
    })
    if (!mRes.ok) return null
    const mHtml = await mRes.text()
    const anchors = [...mHtml.matchAll(/<a[^>]+href="(\/chapters\/([^"]+))"[^>]*>([\s\S]*?)<\/a>/gi)]
    const seenCh = new Set<string>()
    const rawList: ResolvedMangaChapter[] = []
    for (const a of anchors) {
      const chPath = a[1]
      if (seenCh.has(chPath)) continue
      seenCh.add(chPath)
      const label = decodeHtmlEntities(a[3].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim())
      const numMatch =
        label.match(/(?:chapter|ch\.?)\s*(\d+(?:\.\d+)?)/i) ||
        chPath.match(/chapter-(\d+(?:\.\d+)?)/i)
      const numStr = numMatch ? numMatch[1] : String(rawList.length + 1)
      const numFloat = parseFloat(numStr)
      rawList.push({
        id: a[2],
        url: `https://mangapill.com${chPath}`,
        num: numStr,
        numFloat: Number.isFinite(numFloat) ? numFloat : rawList.length + 1,
        title: label,
      })
    }
    if (!rawList.length) return null
    rawList.sort((a, b) => a.numFloat - b.numFloat)
    const nums = rawList.map((c) => c.numFloat).filter(Number.isFinite)
    return {
      provider: 'mangapill',
      id: picked.id,
      title: picked.title,
      chapters: rawList,
      minChapter: nums.length ? Math.max(1, Math.floor(Math.min(...nums))) : 1,
      maxChapter: nums.length ? Math.ceil(Math.max(...nums)) : rawList.length,
    }
  } catch {
    return null
  }
}

async function findBestMangaDexMatch(
  seriesName: string,
  signal?: AbortSignal,
): Promise<{ id: string; title: string; status?: string; year?: string | number; chapters: number; minChapter: number; maxChapter: number } | null> {
  try {
    const mdRes = await fetch(
      `https://api.mangadex.org/manga?title=${encodeURIComponent(seriesName)}&limit=5&order[relevance]=desc`,
      { headers: { 'User-Agent': WIKI_UA }, signal: signal ?? AbortSignal.timeout(8000) },
    )
    if (!mdRes.ok) return null
    const mdJson = (await mdRes.json().catch(() => null)) as any
    const list: any[] = Array.isArray(mdJson?.data) ? mdJson.data : []
    if (!list.length) return null

    let best: { id: string; title: string; status?: string; year?: string | number; chapters: number; minChapter: number; maxChapter: number; score: number } | null = null

    for (const m of list.slice(0, 4)) {
      if (!m?.id) continue
      const titlesObj = m.attributes?.title || {}
      const primaryTitle = String(titlesObj.en || Object.values(titlesObj)[0] || seriesName)
      const aggRes = await fetch(
        `https://api.mangadex.org/manga/${m.id}/aggregate?translatedLanguage[]=en`,
        { headers: { 'User-Agent': WIKI_UA }, signal: signal ?? AbortSignal.timeout(8000) },
      ).catch(() => null)
      if (!aggRes || !aggRes.ok) continue
      const agg = (await aggRes.json().catch(() => null)) as any
      const nums: number[] = []
      for (const vol of Object.values(agg?.volumes || {}) as any[]) {
        for (const ch of Object.values(vol?.chapters || {}) as any[]) {
          const n = parseFloat(String(ch?.chapter || ''))
          if (Number.isFinite(n)) nums.push(n)
        }
      }
      if (nums.length === 0) continue
      const minCh = Math.max(1, Math.floor(Math.min(...nums)))
      const maxCh = Math.ceil(Math.max(...nums))
      const score = scoreMangaTitle(primaryTitle, seriesName) + nums.length
      if (!best || score > best.score) {
        best = {
          id: String(m.id),
          title: primaryTitle,
          status: m.attributes?.status,
          year: m.attributes?.year,
          chapters: nums.length,
          minChapter: minCh,
          maxChapter: maxCh,
          score,
        }
      }
    }
    return best ? { id: best.id, title: best.title, status: best.status, year: best.year, chapters: best.chapters, minChapter: best.minChapter, maxChapter: best.maxChapter } : null
  } catch {
    return null
  }
}

function titleTokens(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !/^(the|and|for|with|from|into|that|this|are|was|not|you|your|light|web|novel|manga|anime|wiki)$/.test(w))
}

function scoreStrictTitleMatch(candidate: string, aliases: string[]): number {
  const candNorm = candidate.toLowerCase().replace(/[^a-z0-9]+/g, '')
  const candTokens = new Set(titleTokens(candidate))
  if (!candNorm || candTokens.size === 0) return 0

  let best = 0
  for (const rawAlias of aliases) {
    const aliasNorm = rawAlias.toLowerCase().replace(/[^a-z0-9]+/g, '')
    if (!aliasNorm) continue
    if (candNorm === aliasNorm) return 10000
    if (aliasNorm.length >= 6 && (candNorm.includes(aliasNorm) || aliasNorm.includes(candNorm))) {
      best = Math.max(best, 5000)
      continue
    }
    const aTokens = titleTokens(rawAlias)
    if (!aTokens.length) continue
    const overlap = aTokens.filter((t) => candTokens.has(t)).length
    const needed = aTokens.length <= 2 ? aTokens.length : Math.max(2, Math.ceil(aTokens.length * 0.5))
    if (overlap >= needed) {
      best = Math.max(best, overlap * 200)
    }
  }
  return best
}

async function findBestNovelFireBook(
  seriesName: string,
  signal?: AbortSignal,
): Promise<{ found: boolean; title?: string; slug?: string; chapters: number }> {
  const clean = seriesName.trim()
  if (!clean) return { found: false, chapters: 0 }

  // Gather Romaji + English aliases via AniList so Japanese/English titles both resolve cleanly
  const aniAliases = await resolveAniListAliases(clean).catch(() => [])
  const allAliases = [...new Set([clean, ...aniAliases.slice(0, 4)])]
  const queries = allAliases.slice(0, 3)

  let bestSlug = ''
  let bestScore = 0

  for (const q of queries) {
    if (signal?.aborted) break
    try {
      const sRes = await fetch(
        `https://novelfire.net/search?keyword=${encodeURIComponent(q)}`,
        { headers: { 'User-Agent': BROWSER_UA }, signal: signal ?? AbortSignal.timeout(8000) },
      )
      if (!sRes.ok) continue
      const sHtml = await sRes.text()
      const slugs = [...new Set([...sHtml.matchAll(/href="(\/book\/[^"?#/]+)"/gi)].map((m) => m[1]))]
      for (const slug of slugs) {
        const slugWords = slug.replace(/^\/book\//i, '').replace(/[-_]+/g, ' ')
        const sc = scoreStrictTitleMatch(slugWords, allAliases)
        if (sc > bestScore) {
          bestScore = sc
          bestSlug = slug
        }
      }
      if (bestScore >= 5000) break
    } catch {}
  }

  // Strict gate: never blindly pick an unrelated trending book
  if (!bestSlug || bestScore <= 0) {
    return { found: false, chapters: 0 }
  }

  try {
    const bRes = await fetch(`https://novelfire.net${bestSlug}`, {
      headers: { 'User-Agent': BROWSER_UA },
      signal: signal ?? AbortSignal.timeout(8000),
    })
    if (!bRes.ok) return { found: false, chapters: 0 }
    const bHtml = await bRes.text()
    const chMatch = bHtml.match(/(\d[\d,]*)\s*<\/strong>\s*<small[^>]*>\s*Chapters/i)
    const count = chMatch ? Number(chMatch[1].replace(/,/g, '')) || 0 : 0
    const rawH1 = bHtml.match(/<h1[^>]*class="[^"]*novel-title[^"]*"[^>]*>([\s\S]*?)<\/h1>/i)?.[1]
      || bHtml.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1]
      || ''
    const title = rawH1 ? decodeHtmlEntities(rawH1.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()) : clean
    // Double-check actual book H1 title against aliases too
    if (title && scoreStrictTitleMatch(title, allAliases) <= 0 && bestScore < 5000) {
      return { found: false, chapters: 0 }
    }
    return { found: count > 0, title, slug: bestSlug, chapters: count }
  } catch {
    return { found: false, chapters: 0 }
  }
}

export async function probeCompanionMedia(
  seriesName: string,
  mangaProvider: MangaProvider = 'auto',
): Promise<CompanionMediaProbe> {
  const clean = seriesName.trim()
  if (!clean) {
    return {
      novel: { found: false, chapters: 0 },
      manga: { found: false, chapters: 0, minChapter: 1, maxChapter: 0 },
      anime: { found: false, totalEpisodes: 0, entries: [] },
    }
  }
  const key = `${clean.toLowerCase()}::${mangaProvider}`
  const cached = mediaProbeCache.get(key)
  if (cached && Date.now() - cached.at < 15 * 60 * 1000) {
    return cached.res
  }

  const probeNovel = () => findBestNovelFireBook(clean)

  const probeManga = async (): Promise<CompanionMediaProbe['manga']> => {
    if (mangaProvider === 'weebcentral') {
      const wc = await findWeebCentralManga(clean)
      return wc
        ? { found: true, provider: 'weebcentral', title: wc.title, mangaId: wc.id, chapters: wc.chapters.length, minChapter: wc.minChapter, maxChapter: wc.maxChapter }
        : { found: false, provider: 'weebcentral', chapters: 0, minChapter: 1, maxChapter: 0 }
    }
    if (mangaProvider === 'mangapill') {
      const mp = await findMangaPillManga(clean)
      return mp
        ? { found: true, provider: 'mangapill', title: mp.title, mangaId: mp.id, chapters: mp.chapters.length, minChapter: mp.minChapter, maxChapter: mp.maxChapter }
        : { found: false, provider: 'mangapill', chapters: 0, minChapter: 1, maxChapter: 0 }
    }
    if (mangaProvider === 'mangadex') {
      const md = await findBestMangaDexMatch(clean)
      return md
        ? { found: md.chapters > 0, provider: 'mangadex', title: md.title, mangaId: md.id, chapters: md.chapters, minChapter: md.minChapter, maxChapter: md.maxChapter }
        : { found: false, provider: 'mangadex', chapters: 0, minChapter: 1, maxChapter: 0 }
    }
    // Auto: WeebCentral & MangaPill in parallel -> pick most complete (prefer WeebCentral on ties), fallback MangaDex
    const [wc, mp] = await Promise.all([findWeebCentralManga(clean), findMangaPillManga(clean)])
    if (wc && mp) {
      const winner = wc.chapters.length >= mp.chapters.length * 0.9 ? wc : mp
      return {
        found: true,
        provider: winner.provider,
        title: winner.title,
        mangaId: winner.id,
        chapters: winner.chapters.length,
        minChapter: winner.minChapter,
        maxChapter: winner.maxChapter,
      }
    }
    const direct = wc ?? mp
    if (direct) {
      return {
        found: true,
        provider: direct.provider,
        title: direct.title,
        mangaId: direct.id,
        chapters: direct.chapters.length,
        minChapter: direct.minChapter,
        maxChapter: direct.maxChapter,
      }
    }
    const md = await findBestMangaDexMatch(clean)
    return md
      ? { found: md.chapters > 0, provider: 'mangadex', title: md.title, mangaId: md.id, chapters: md.chapters, minChapter: md.minChapter, maxChapter: md.maxChapter }
      : { found: false, chapters: 0, minChapter: 1, maxChapter: 0 }
  }

  const probeAnime = async (): Promise<CompanionMediaProbe['anime']> => {
    try {
      const hits = await searchHiAnime(clean)
      if (!hits.length) return { found: false, totalEpisodes: 0, entries: [] }

      // Determine franchise stem from query + primary hit (handles Romaji query -> English HiAnime titles)
      const normWords = (s: string) =>
        s
          .toLowerCase()
          .replace(/[^a-z0-9\s]+/g, ' ')
          .split(/\s+/)
          .filter((w) => w.length >= 3 && !/^(the|and|for|with|from|part|season|movie|ova|ona|special|specials|2nd|3rd|4th|episode)$/.test(w))

      const qWords = normWords(clean)
      const firstWords = normWords(hits[0].title).slice(0, 4)
      const franchiseTokens = new Set([...qWords, ...firstWords])

      const matched = hits.filter((h, idx) => {
        if (idx === 0) return true
        const hw = normWords(h.title)
        const overlap = hw.filter((w) => franchiseTokens.has(w)).length
        return overlap >= Math.min(2, Math.max(1, firstWords.length))
      })

      const typeRank = (t: string) => {
        const u = t.toUpperCase()
        if (u === 'TV') return 0
        if (u === 'MOVIE') return 1
        if (u === 'OVA' || u === 'ONA') return 2
        return 3
      }

      const entries: CompanionAnimeEntry[] = matched
        .map((h) => ({
          id: h.id,
          title: h.title,
          type: (h.mediaType || 'TV').toUpperCase(),
          episodes: Math.max(1, Number(h.subCount) || 1),
        }))
        .sort((a, b) => {
          const td = typeRank(a.type) - typeRank(b.type)
          if (td !== 0) return td
          return a.title.localeCompare(b.title, undefined, { numeric: true })
        })

      const totalEpisodes = entries.reduce((acc, e) => acc + e.episodes, 0)
      return { found: entries.length > 0, totalEpisodes, entries }
    } catch {
      return { found: false, totalEpisodes: 0, entries: [] }
    }
  }

  const [novel, manga, anime] = await Promise.all([probeNovel(), probeManga(), probeAnime()])
  const res: CompanionMediaProbe = { novel, manga, anime }
  mediaProbeCache.set(key, { res, at: Date.now() })
  return res
}

export type WikiScanResult = {
  ok: boolean
  apiUrl: string
  baseUrl: string
  sitename: string
  totalPages: number
  sections: WikiScanSection[]
  pages: ScannedWikiPage[]
  error?: string
}

export type WikiExtractProgress = {
  jobId: string
  seriesName: string
  phase: 'wiki' | 'novel' | 'subtitles' | 'manga' | 'portraits' | 'done' | 'stopped' | 'error'
  done: number
  total: number
  skipped: number
  failed: number
  currentItem: string
  vaultPath: string
  recentFile?: string
  error?: string
}

export type VaultSectionSummary = {
  name: string
  files: { name: string; relPath: string; size: number }[]
}

export type LoregateVaultSummary = {
  name: string
  path: string
  sitename?: string
  wikiUrl?: string
  updatedAt: number
  totalFiles: number
  counts: Record<string, number>
}

function decodeHtmlEntities(s: string): string {
  return s
    .replace(/&#(\d+);/g, (_, n) => {
      const code = Number(n)
      return Number.isFinite(code) ? String.fromCodePoint(code) : ''
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => {
      const code = parseInt(h, 16)
      return Number.isFinite(code) ? String.fromCodePoint(code) : ''
    })
    .replace(/&nbsp;/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#039;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
}

export function sanitizeFilename(name: string): string {
  const cleaned = name
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120)
  return cleaned || 'Untitled'
}

export function classifyWikiPage(title: string, categories: string[], preset: WikiPreset = 'anime'): string {
  const t = title.toLowerCase()
  const cats = categories.map((c) => c.toLowerCase())
  const hasCat = (re: RegExp) => cats.some((c) => re.test(c))

  if (/\/gallery|image gallery|\/images$/i.test(t) || hasCat(/\bgaller(y|ies)\b|image galleries/)) {
    return 'Galleries'
  }
  if (/\/relationships?$/i.test(t) || hasCat(/\brelationships?\b/)) {
    return 'Relationships'
  }

  // Characters ALWAYS take priority over Volume/Arc appearance tags (e.g. "Volume 1 Characters")
  const isCharCat =
    hasCat(/\bcharacters?\b|\bprotagonists?\b|\bantagonists?\b|\bnpcs?\b|\bplayable\b|\bheroes?\b|\bvillains?\b|\bstudents?\b|\bsorcerers?\b|\bmain cast\b|\bawakened\b|\bsaints?\b|\bsovereigns?\b|\bsleepers?\b|\bmasters?\b/) ||
    (hasCat(/\b(male|female)\b/) && hasCat(/\b(human|alive|dead|deceased|unknown status)\b/))
  if (isCharCat && !/list of|chart|catalogue|category/i.test(t)) {
    return 'Characters'
  }

  if (preset === 'game') {
    if (hasCat(/\bvoice[- ]?lines?\b|\bdialogue\b|\bquotes?\b/) || /\/voice[- ]?lines?|\/quotes?$/i.test(t)) {
      return 'Voice-Lines-and-Dialogue'
    }
    if (hasCat(/\bboss(es)?\b|\benemies\b|\bmonsters?\b|\bcreatures?\b|\bhostiles?\b|\bmobs?\b/)) {
      return 'Enemies-and-Bosses'
    }
    if (hasCat(/\bweapons?\b|\bitems?\b|\bgear\b|\bequipment\b|\barmor\b|\baccessories\b|\bconsumables?\b|\bartifacts?\b|\brelics?\b|\btools?\b|\bmaterials?\b/)) {
      return 'Weapons-and-Items'
    }
    if (hasCat(/\bskills?\b|\babilities\b|\bpowers?\b|\bmagic\b|\bspells?\b|\btalents?\b|\bpassives?\b|\btechniques?\b|\bperks?\b/)) {
      return 'Skills-and-Abilities'
    }
    if (hasCat(/\bquests?\b|\bmissions?\b|\bstory\b|\barcs?\b|\bevents?\b|\bchapters?\b|\bacts?\b|\bwalkthrough\b/)) {
      return 'Quests-and-Story'
    }
    if (hasCat(/\blocations?\b|\bregions?\b|\bareas?\b|\bmaps?\b|\bdungeons?\b|\bworlds?\b|\brealms?\b|\bbiomes?\b|\bcities?\b|\bplaces?\b/)) {
      return 'Locations-and-Regions'
    }
    if (hasCat(/\bfactions?\b|\borganizations?\b|\bguilds?\b|\bclans?\b|\bgroups?\b|\bteams?\b/)) {
      return 'Factions-and-Organizations'
    }
    if (hasCat(/\bmusic\b|\bsoundtracks?\b|\bost\b|\baudio\b|\bsongs?\b/)) {
      return 'Music-and-Audio'
    }
    if (hasCat(/\bdisambiguation\b|\bstubs?\b|\btemplates?\b|\bpolicies\b|\bwiki\b|\bmeta\b|\bhelp\b/)) {
      return 'Wiki-Meta'
    }
    return 'Lore-and-Codex'
  }

  if (preset === 'anime' && (/^(episode|ep\.?)\s*\d+/i.test(t) || hasCat(/\b(anime )?episodes?\b/))) {
    return 'Anime-Episodes'
  }
  if (/^(chapter|ch\.?)\s*\d+/i.test(t) || hasCat(/\b(manga |novel )?chapters?\b/)) {
    return preset === 'novel' ? 'Chapters' : 'Manga-Chapters'
  }
  if (/^volume\s*\d+/i.test(t) || hasCat(/^volumes?$/i)) {
    return 'Volumes'
  }
  if (hasCat(/\b(story )?arcs?\b|\bsagas?\b|\bevents?\b|\bbattles?\b|\bnightmares?\b/)) {
    return 'Story-Arcs'
  }
  if (preset === 'novel') {
    if (hasCat(/\bboss(es)?\b|\benemies\b|\bmonsters?\b|\bcreatures?\b|\bnightmare creatures?\b|\bcurses?\b/)) {
      return 'Enemies-and-Creatures'
    }
    if (hasCat(/\bweapons?\b|\bitems?\b|\babilities\b|\bskills?\b|\bpowers?\b|\btechniques?\b|\bmagic\b|\bspells?\b|\bmemories\b|\bechoes?\b|\baspects?\b|\bartifacts?\b|\bflaws?\b|\battributes?\b/)) {
      return 'Items-and-Abilities'
    }
    if (hasCat(/\borganizations?\b|\bfactions?\b|\bguilds?\b|\bclans?\b|\bfamilies\b|\bgroups?\b|\bcohorts?\b/)) {
      return 'Factions-and-Groups'
    }
  }
  if (hasCat(/\blocations?\b|\bplaces?\b|\bregions?\b|\bworlds?\b|\bschools?\b|\bcities?\b|\bkingdoms?\b|\bdungeons?\b|\bareas?\b|\brealms?\b|\bcitadels?\b/)) {
    return preset === 'anime' ? 'Locations-and-Schools' : 'Locations'
  }
  if (hasCat(/\bvoice actors?\b|\bseiyuu\b|\bstaff\b|\bcast\b|\bcreators?\b|\bauthors?\b/)) {
    return 'Cast-and-Staff'
  }
  if (preset === 'anime' && hasCat(/\bmusic\b|\bsoundtracks?\b|\bost\b|\bopenings?\b|\bendings?\b|\bsongs?\b/)) {
    return 'Music-and-Audio'
  }
  if ((preset === 'anime' || preset === 'manga') && hasCat(/\bmedia\b|\bpublications?\b|\bbooks?\b|\bmerchandise\b|\bblu-ray\b|\bdvd\b/)) {
    return 'Media-and-Publications'
  }
  if (hasCat(/\bdisambiguation\b|\bstubs?\b|\btemplates?\b|\bpolicies\b|\bwiki\b|\bmeta\b|\bhelp\b/)) {
    return 'Wiki-Meta'
  }
  return 'Lore-and-Concepts'
}

export function isJunkWikiImage(filename: string, width?: number, height?: number): boolean {
  const lower = filename.toLowerCase()
  if (/\.(svg|ico|gif)$/i.test(lower)) return true
  if (/(?:^|[\s_:-])(icon|logo|badge|stub|flag|arrow|placeholder|wordmark|favicon|ui|button|banner-bg)(?:[\s_.:-]|$)/i.test(lower)) {
    return true
  }
  if (typeof width === 'number' && typeof height === 'number' && (width < 180 || height < 180)) {
    return true
  }
  return false
}

async function runPool<T>(
  items: T[],
  concurrency: number,
  signal: AbortSignal,
  fn: (item: T, index: number) => Promise<void>,
): Promise<void> {
  if (!items.length) return
  let cursor = 0
  const count = Math.max(1, Math.min(concurrency, items.length))
  const worker = async () => {
    while (!signal.aborted) {
      const idx = cursor++
      if (idx >= items.length) break
      await fn(items[idx], idx)
    }
  }
  await Promise.all(Array.from({ length: count }, () => worker()))
}

export function isSafePublicWikiUrl(raw: string): boolean {
  let u: URL
  try {
    u = new URL(raw)
  } catch {
    return false
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return false
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (!host) return false
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    /^(fc|fd|fe80)/i.test(host)
  ) {
    return false
  }
  return true
}

async function fetchWithBackoff(url: string, init: RequestInit, attempts = 3): Promise<Response | null> {
  if (!isSafePublicWikiUrl(url)) return null
  for (let i = 0; i < attempts; i++) {
    if (init.signal?.aborted) return null
    try {
      const r = await fetch(url, init)
      if (r.status === 429 || r.status === 503) {
        await new Promise((res) => setTimeout(res, 700 * (i + 1)))
        continue
      }
      return r
    } catch {
      if (init.signal?.aborted) return null
      if (i + 1 < attempts) await new Promise((res) => setTimeout(res, 350 * (i + 1)))
    }
  }
  return null
}

async function downloadWikiPageImages(
  apiUrl: string,
  imageNames: string[],
  destDir: string,
  signal: AbortSignal,
  maxPerPage = 14,
): Promise<string[]> {
  if (!isSafePublicWikiUrl(apiUrl)) return []
  const cleanNames = imageNames.filter((n) => !isJunkWikiImage(n)).slice(0, maxPerPage * 2)
  if (!cleanNames.length) return []

  const saved: string[] = []
  const batch = cleanNames.slice(0, 30).map((n) => (n.startsWith('File:') ? n : `File:${n}`))
  try {
    const qs = new URLSearchParams({
      action: 'query',
      titles: batch.join('|'),
      prop: 'imageinfo',
      iiprop: 'url|size|mime',
      format: 'json',
    })
    const r = await fetch(`${apiUrl}?${qs.toString()}`, {
      headers: { 'User-Agent': WIKI_UA, Accept: 'application/json' },
      signal,
    })
    if (!r.ok) return []
    const j = (await r.json().catch(() => null)) as any
    const targets: { url: string; fname: string; abs: string }[] = []
    for (const p of Object.values(j?.query?.pages || {}) as any[]) {
      if (targets.length >= maxPerPage) break
      const ii = p?.imageinfo?.[0]
      const url = typeof ii?.url === 'string' ? ii.url : ''
      const title = String(p?.title || '').replace(/^File:/i, '')
      if (!url || isJunkWikiImage(title, ii?.width, ii?.height)) continue
      const ext = extname(title) || '.jpg'
      const fname = sanitizeFilename(basename(title, ext)).slice(0, 80) + ext
      targets.push({ url, fname, abs: join(destDir, fname) })
    }
    if (!targets.length) return []
    mkdirSync(destDir, { recursive: true })
    await runPool(targets, 6, signal, async (t) => {
      if (existsSync(t.abs)) {
        saved.push(t.fname)
        return
      }
      const ir = await fetchWithBackoff(t.url, { headers: { 'User-Agent': WIKI_UA }, signal }, 2)
      if (ir && ir.ok) {
        await writeFile(t.abs, Buffer.from(await ir.arrayBuffer()))
        saved.push(t.fname)
      }
    })
  } catch {}
  return saved
}

export async function searchWikiPages(
  apiUrl: string,
  query: string,
  limit = 10,
): Promise<{ ok: boolean; results: { title: string; snippet: string }[]; error?: string }> {
  if (!apiUrl || !query.trim()) return { ok: false, results: [], error: 'apiUrl and query required' }
  if (!isSafePublicWikiUrl(apiUrl)) return { ok: false, results: [], error: 'Disallowed wiki URL.' }
  try {
    const qs = new URLSearchParams({
      action: 'query',
      list: 'search',
      srsearch: query.trim(),
      srlimit: String(Math.min(20, Math.max(1, limit))),
      format: 'json',
    })
    const r = await fetch(`${apiUrl}?${qs.toString()}`, {
      headers: { 'User-Agent': WIKI_UA, Accept: 'application/json' },
      signal: AbortSignal.timeout(10_000),
    })
    if (!r.ok) return { ok: false, results: [], error: `HTTP ${r.status}` }
    const j = (await r.json()) as any
    const hits = Array.isArray(j?.query?.search) ? j.query.search : []
    return {
      ok: true,
      results: hits.map((h: any) => ({
        title: String(h.title || ''),
        snippet: cleanInlineHtml(String(h.snippet || '')),
      })),
    }
  } catch (e) {
    return { ok: false, results: [], error: e instanceof Error ? e.message : String(e) }
  }
}

export async function fetchWikiPageMarkdown(
  apiUrl: string,
  baseUrl: string,
  title: string,
  preset: WikiPreset = 'anime',
): Promise<{ ok: boolean; title?: string; section?: string; markdown?: string; error?: string }> {
  if (!isSafePublicWikiUrl(apiUrl)) return { ok: false, error: 'Disallowed wiki URL.' }
  try {
    const qs = new URLSearchParams({
      action: 'parse',
      page: title.trim(),
      prop: 'text|categories|revid',
      disableeditsection: '1',
      disabletoc: '1',
      format: 'json',
    })
    const r = await fetch(`${apiUrl}?${qs.toString()}`, {
      headers: { 'User-Agent': WIKI_UA, Accept: 'application/json' },
      signal: AbortSignal.timeout(12_000),
    })
    if (!r.ok) return { ok: false, error: `HTTP ${r.status}` }
    const j = (await r.json()) as any
    if (j?.error) return { ok: false, error: j.error.info || 'Page not found' }
    const html = String(j?.parse?.text?.['*'] || '')
    const resolvedTitle = String(j?.parse?.title || title)
    const cats = Array.isArray(j?.parse?.categories)
      ? j.parse.categories.map((c: any) => String(c?.['*'] || '').replace(/_/g, ' ')).filter(Boolean)
      : []
    const sec = classifyWikiPage(resolvedTitle, cats, preset)
    const revid = Number(j?.parse?.revid) || 0
    const url = `${baseUrl}/wiki/${encodeURIComponent(resolvedTitle.replace(/ /g, '_'))}`
    const markdown = htmlToWikiMarkdown({
      title: resolvedTitle,
      section: sec,
      url,
      categories: cats,
      revid,
      html,
    })
    return { ok: true, title: resolvedTitle, section: sec, markdown }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

const UNCHECKED_BY_DEFAULT = new Set(['Galleries', 'Cast-and-Staff', 'Music-and-Audio', 'Wiki-Meta'])

async function probeMediaWikiApi(apiUrl: string): Promise<DiscoveredWiki | null> {
  if (!isSafePublicWikiUrl(apiUrl)) return null
  try {
    const r = await fetch(
      `${apiUrl}?action=query&meta=siteinfo&siprop=general|statistics&format=json`,
      {
        headers: { 'User-Agent': WIKI_UA, Accept: 'application/json' },
        signal: AbortSignal.timeout(6000),
      },
    )
    if (!r.ok) return null
    const j = (await r.json().catch(() => null)) as any
    const g = j?.query?.general
    const st = j?.query?.statistics
    if (!g?.sitename) return null
    const canonicalBase =
      typeof g.server === 'string' && g.server.trim()
        ? (g.server.startsWith('//') ? `https:${g.server}` : g.server).replace(/\/+$/, '')
        : `${new URL(apiUrl).protocol}//${new URL(apiUrl).host}`
    const u = new URL(canonicalBase)
    const canonicalApi = `${u.protocol}//${u.host}${new URL(apiUrl).pathname}`
    return {
      apiUrl: canonicalApi,
      baseUrl: `${u.protocol}//${u.host}`,
      host: u.host,
      sitename: String(g.sitename),
      articles: Number(st?.articles) || 0,
      pages: Number(st?.pages) || 0,
    }
  } catch {
    return null
  }
}

const GENERIC_META_WIKIS = new Set([
  'video-game-databank',
  'gamicus',
  'nintendo',
  'logos',
  'fiction',
  'villains',
  'heroes',
  'shipping',
  'vsbattles',
  'allthetropes',
  'anime',
  'manga',
  'characterprofile',
  'deathbattle',
  'fanon',
  'powerlisting',
  'superpower-wiki',
  'dubbing',
  'international-dubbing',
  'voice-actors',
  'podiobooks',
  'listofdeaths',
  'greatestmovies',
  'terribletvshows',
  'loathsomecharacters',
  'inconsistently-heinous',
  'pure-evil-wiki',
  'pure-good-wiki',
  'near-pure-evil',
  'hero-fanon',
  'villain-fanon',
])

const discoverCache = new Map<string, { res: DiscoveredWiki[]; at: number }>()

function addSlugsFromPhrase(phrase: string, slugs: Set<string>) {
  const words = phrase
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
  if (!words.length) return
  if (words.length <= 5) {
    slugs.add(words.join('-'))
    slugs.add(words.join(''))
  }
  if (words.length >= 2 && words.length <= 4) {
    const initials = words.map((w) => w[0]).join('')
    if (initials.length >= 2) slugs.add(initials)
  }
  if (words.length === 1 && words[0].length >= 3 && words[0].length <= 24) {
    slugs.add(words[0])
  }
}

async function resolveWikidataWikiSlugs(query: string): Promise<{ slugs: string[]; directApis: string[] }> {
  const slugs: string[] = []
  const directApis: string[] = []
  try {
    const sr = await fetch(
      `https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${encodeURIComponent(query)}&language=en&limit=5&format=json`,
      { headers: { 'User-Agent': WIKI_UA }, signal: AbortSignal.timeout(5000) },
    )
    if (!sr.ok) return { slugs, directApis }
    const sj = (await sr.json().catch(() => null)) as any
    const ids: string[] = Array.isArray(sj?.search) ? sj.search.map((x: any) => String(x?.id || '')).filter(Boolean) : []
    if (!ids.length) return { slugs, directApis }

    const er = await fetch(
      `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${ids.join('|')}&props=claims&format=json`,
      { headers: { 'User-Agent': WIKI_UA }, signal: AbortSignal.timeout(5000) },
    )
    if (!er.ok) return { slugs, directApis }
    const ej = (await er.json().catch(() => null)) as any
    for (const id of ids) {
      const ent = ej?.entities?.[id]
      // P6262 = Fandom article ID ("<subdomain>:<Page>")
      for (const c of ent?.claims?.P6262 ?? []) {
        const val = String(c?.mainsnak?.datavalue?.value || '')
        const sub = val.split(':')[0]?.trim().toLowerCase()
        if (sub && /^[a-z0-9-]+$/.test(sub)) slugs.push(sub)
      }
      // P856 = official website (sometimes a wiki.gg / miraheze / mediawiki site)
      for (const c of ent?.claims?.P856 ?? []) {
        const val = String(c?.mainsnak?.datavalue?.value || '')
        if (/^https?:\/\/[^/]*(?:fandom\.com|wiki\.gg|miraheze\.org|wiki\.)/i.test(val)) {
          try {
            const u = new URL(val)
            directApis.push(`${u.protocol}//${u.host}/api.php`)
          } catch {}
        }
      }
    }
  } catch {}
  return { slugs, directApis }
}

async function resolveAniListAliases(query: string): Promise<string[]> {
  const aliases: string[] = []
  try {
    const r = await fetch('https://graphql.anilist.co', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        query: `query($s:String){Page(perPage:4){media(search:$s){title{romaji english} synonyms}}}`,
        variables: { s: query },
      }),
      signal: AbortSignal.timeout(5000),
    })
    if (!r.ok) return aliases
    const j = (await r.json().catch(() => null)) as any
    const list: any[] = Array.isArray(j?.data?.Page?.media) ? j.data.Page.media : []
    for (const m of list) {
      if (m?.title?.english) aliases.push(String(m.title.english))
      if (m?.title?.romaji) aliases.push(String(m.title.romaji))
      for (const syn of m?.synonyms ?? []) {
        const s = String(syn || '').trim()
        if (s && /^[a-z0-9\s:'\-!?.]+$/i.test(s) && s.length <= 40) aliases.push(s)
      }
    }
  } catch {}
  return [...new Set(aliases)]
}

async function resolveWikipediaTitles(query: string): Promise<string[]> {
  try {
    const r = await fetch(
      `https://en.wikipedia.org/w/api.php?action=opensearch&search=${encodeURIComponent(query)}&limit=3&format=json`,
      { headers: { 'User-Agent': WIKI_UA }, signal: AbortSignal.timeout(4500) },
    )
    if (!r.ok) return []
    const j = (await r.json().catch(() => null)) as any
    return Array.isArray(j?.[1]) ? j[1].map(String).filter(Boolean) : []
  } catch {
    return []
  }
}

export async function discoverWikis(rawInput: string): Promise<{ ok: boolean; results: DiscoveredWiki[]; error?: string }> {
  const input = rawInput.trim()
  if (!input) return { ok: true, results: [] }

  // Direct URL pasted
  if (/^https?:\/\//i.test(input) || /^[a-z0-9-]+\.(fandom\.com|wiki\.gg|miraheze\.org)/i.test(input)) {
    const normalized = /^https?:\/\//i.test(input) ? input : `https://${input}`
    try {
      const u = new URL(normalized)
      const origin = `${u.protocol}//${u.host}`
      const candidates = [
        `${origin}/api.php`,
        `${origin}/w/api.php`,
      ]
      const hits = (await Promise.all(candidates.map(probeMediaWikiApi))).filter(
        (x): x is DiscoveredWiki => Boolean(x),
      )
      return {
        ok: true,
        results: hits,
        ...(hits.length ? {} : { error: `No MediaWiki API found at ${origin}` }),
      }
    } catch {
      return { ok: false, results: [], error: 'Invalid wiki URL.' }
    }
  }

  const cacheKey = input.toLowerCase()
  const cached = discoverCache.get(cacheKey)
  if (cached && Date.now() - cached.at < 10 * 60 * 1000) {
    return { ok: true, results: cached.res }
  }

  // Run Wikidata (P6262 Fandom ID), AniList aliases/romaji/synonyms, and Wikipedia OpenSearch in parallel
  const [wdRaw, aniAliases, wikiTitles] = await Promise.all([
    resolveWikidataWikiSlugs(input),
    resolveAniListAliases(input),
    resolveWikipediaTitles(input),
  ])

  const slugs = new Set<string>()
  const directApis = new Set<string>(wdRaw.directApis)

  addSlugsFromPhrase(input, slugs)
  for (const s of wdRaw.slugs) slugs.add(s)
  for (const a of aniAliases) addSlugsFromPhrase(a, slugs)

  // If raw Wikidata search returned no Fandom IDs, try Wikidata on the top AniList & Wikipedia canonical titles
  if (wdRaw.slugs.length === 0) {
    const secondaryTitles = [...new Set([aniAliases[0], wikiTitles[0]].filter((t): t is string => Boolean(t) && t.toLowerCase() !== input.toLowerCase()))]
    if (secondaryTitles.length > 0) {
      const wdExtras = await Promise.all(secondaryTitles.map(resolveWikidataWikiSlugs))
      for (const wd2 of wdExtras) {
        for (const s of wd2.slugs) slugs.add(s)
        for (const api of wd2.directApis) directApis.add(api)
      }
    }
  }

  // Filter out generic meta-wikis unless user literally searched for them
  const queryNorm = input.toLowerCase().replace(/[^a-z0-9]+/g, '')
  const filteredSlugs = [...slugs]
    .filter((s) => s.length >= 2 && s.length <= 36)
    .filter((s) => !GENERIC_META_WIKIS.has(s) || queryNorm.includes(s.replace(/-/g, '')))
    .slice(0, 14)

  const candidates = new Set<string>(directApis)
  for (const s of filteredSlugs) {
    candidates.add(`https://${s}.fandom.com/api.php`)
    candidates.add(`https://${s}.wiki.gg/api.php`)
    candidates.add(`https://${s}.miraheze.org/w/api.php`)
  }

  const hits = (await Promise.all([...candidates].map(probeMediaWikiApi))).filter(
    (x): x is DiscoveredWiki => x !== null && x.articles > 0,
  )

  const seen = new Set<string>()
  const deduped = hits
    .filter((h) => {
      const sub = h.host.split('.')[0]?.toLowerCase() || ''
      if (GENERIC_META_WIKIS.has(sub) && !queryNorm.includes(sub.replace(/-/g, ''))) return false
      const key = h.host.toLowerCase()
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    .sort((a, b) => {
      // Prefer wiki.gg / dedicated wikis with strong article counts
      const scoreHost = (w: DiscoveredWiki) => {
        const sub = w.host.split('.')[0]?.toLowerCase() || ''
        const wdBonus = wdRaw.slugs.includes(sub) ? 50000 : 0
        const ggBonus = w.host.endsWith('.wiki.gg') ? 5000 : 0
        return wdBonus + ggBonus + w.articles
      }
      return scoreHost(b) - scoreHost(a)
    })

  discoverCache.set(cacheKey, { res: deduped, at: Date.now() })
  return { ok: true, results: deduped }
}

const scanCache = new Map<string, { res: WikiScanResult; at: number }>()

export async function scanWikiIndex(apiUrl: string, preset: WikiPreset = 'anime', maxPages = 4000): Promise<WikiScanResult> {
  const cleanApi = apiUrl.trim()
  if (!isSafePublicWikiUrl(cleanApi)) {
    return {
      ok: false,
      apiUrl: cleanApi,
      baseUrl: '',
      sitename: '',
      totalPages: 0,
      sections: [],
      pages: [],
      error: 'Disallowed or invalid wiki API URL.',
    }
  }
  const cacheKey = `${cleanApi}::${preset}`
  const cached = scanCache.get(cacheKey)
  if (cached && Date.now() - cached.at < 15 * 60 * 1000) {
    return cached.res
  }

  const info = await probeMediaWikiApi(cleanApi)
  if (!info) {
    return {
      ok: false,
      apiUrl: cleanApi,
      baseUrl: '',
      sitename: '',
      totalPages: 0,
      sections: [],
      pages: [],
      error: 'Could not reach MediaWiki API.',
    }
  }

  const pageMap = new Map<number, ScannedWikiPage>()
  let contParams: Record<string, string> = {}
  let loops = 0

  try {
    while (pageMap.size < maxPages && loops < 40) {
      loops++
      const qs = new URLSearchParams({
        action: 'query',
        generator: 'allpages',
        gapnamespace: '0',
        gapfilterredir: 'nonredirects',
        gaplimit: '500',
        prop: 'categories|info',
        cllimit: 'max',
        format: 'json',
        ...contParams,
      })
      const r = await fetch(`${cleanApi}?${qs.toString()}`, {
        headers: { 'User-Agent': WIKI_UA, Accept: 'application/json' },
        signal: AbortSignal.timeout(15_000),
      })
      if (!r.ok) throw new Error(`HTTP ${r.status}`)
      const j = (await r.json()) as any
      const pagesObj = j?.query?.pages || {}
      for (const raw of Object.values(pagesObj) as any[]) {
        const pid = Number(raw?.pageid)
        const title = String(raw?.title || '').trim()
        if (!pid || !title) continue
        const newCats: string[] = Array.isArray(raw?.categories)
          ? raw.categories.map((c: any) => String(c?.title || '').replace(/^Category:/i, '').trim()).filter(Boolean)
          : []
        const existing = pageMap.get(pid)
        if (existing) {
          for (const c of newCats) {
            if (!existing.categories.includes(c)) existing.categories.push(c)
          }
          existing.section = classifyWikiPage(existing.title, existing.categories, preset)
        } else {
          pageMap.set(pid, {
            pageid: pid,
            title,
            revid: Number(raw?.lastrevid) || 0,
            categories: newCats,
            section: classifyWikiPage(title, newCats, preset),
          })
        }
      }
      if (j?.continue && typeof j.continue === 'object') {
        contParams = {}
        for (const [k, v] of Object.entries(j.continue)) {
          contParams[k] = String(v)
        }
      } else {
        break
      }
    }

    const pages = [...pageMap.values()].sort((a, b) => a.title.localeCompare(b.title))
    const sectionCounts = new Map<string, number>()
    for (const p of pages) {
      sectionCounts.set(p.section, (sectionCounts.get(p.section) || 0) + 1)
    }
    const sections: WikiScanSection[] = [...sectionCounts.entries()]
      .map(([name, count]) => ({
        name,
        count,
        defaultChecked: !UNCHECKED_BY_DEFAULT.has(name),
      }))
      .sort((a, b) => {
        if (a.name === 'Characters') return -1
        if (b.name === 'Characters') return 1
        return b.count - a.count
      })

    const res: WikiScanResult = {
      ok: true,
      apiUrl: cleanApi,
      baseUrl: info.baseUrl,
      sitename: info.sitename,
      totalPages: pages.length,
      sections,
      pages,
    }
    scanCache.set(cacheKey, { res, at: Date.now() })
    return res
  } catch (e) {
    return {
      ok: false,
      apiUrl: cleanApi,
      baseUrl: info.baseUrl,
      sitename: info.sitename,
      totalPages: 0,
      sections: [],
      pages: [],
      error: e instanceof Error ? e.message : String(e),
    }
  }
}

function cleanInlineHtml(html: string): string {
  return decodeHtmlEntities(
    html
      .replace(/<sup[^>]*class="[^"]*reference[^"]*"[^>]*>[\s\S]*?<\/sup>/gi, '')
      .replace(/<br\s*\/?>/gi, ', ')
      .replace(/<\/?[^>]+>/g, ' ')
      .replace(/\[\s*\d+\s*\]/g, '')
      .replace(/\s+/g, ' ')
      .replace(/\s+([,.;:!?])/g, '$1')
      .trim(),
  )
}

export function extractInfoboxFacts(html: string): [string, string][] {
  const facts: [string, string][] = []
  const seen = new Set<string>()

  // 1. Fandom Portable Infobox
  const piRe =
    /<h3[^>]*class="[^"]*pi-data-label[^"]*"[^>]*>([\s\S]*?)<\/h3>\s*<div[^>]*class="[^"]*pi-data-value[^"]*"[^>]*>([\s\S]*?)<\/div>/gi
  let m: RegExpExecArray | null
  while ((m = piRe.exec(html)) !== null) {
    const label = cleanInlineHtml(m[1]).replace(/:$/, '')
    const val = cleanInlineHtml(m[2])
    if (label && val && !seen.has(label.toLowerCase())) {
      seen.add(label.toLowerCase())
      facts.push([label, val])
    }
  }

  // 2. Standard MediaWiki / Wiki.gg infobox table fallback
  if (facts.length === 0) {
    const boxMatch = html.match(/<table[^>]*class="[^"]*infobox[^"]*"[^>]*>([\s\S]*?)<\/table>/i)
    if (boxMatch) {
      const rowRe = /<tr[^>]*>[\s\S]*?<th[^>]*>([\s\S]*?)<\/th>[\s\S]*?<td[^>]*>([\s\S]*?)<\/td>[\s\S]*?<\/tr>/gi
      while ((m = rowRe.exec(boxMatch[1])) !== null) {
        const label = cleanInlineHtml(m[1]).replace(/:$/, '')
        const val = cleanInlineHtml(m[2])
        if (label && val && !seen.has(label.toLowerCase())) {
          seen.add(label.toLowerCase())
          facts.push([label, val])
        }
      }
    }
  }

  return facts
}

export function htmlToWikiMarkdown(params: {
  title: string
  section: string
  url: string
  categories: string[]
  revid: number
  html: string
}): string {
  const facts = extractInfoboxFacts(params.html)

  // Strip noise blocks before converting body prose
  let body = params.html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, '')
    .replace(/<aside[^>]*class="[^"]*portable-infobox[^"]*"[^>]*>[\s\S]*?<\/aside>/gi, '')
    .replace(/<table[^>]*class="[^"]*(?:infobox|navbox|mbox|ambox|tmbox|ombox|toc)[^"]*"[^>]*>[\s\S]*?<\/table>/gi, '')
    .replace(/<div[^>]*class="[^"]*(?:toc|navbox|mw-editsection|printfooter|catlinks|wikia-gallery|gallery)[^"]*"[^>]*>[\s\S]*?<\/div>/gi, '')
    .replace(/<sup[^>]*class="[^"]*reference[^"]*"[^>]*>[\s\S]*?<\/sup>/gi, '')
    .replace(/<span[^>]*class="[^"]*mw-editsection[^"]*"[^>]*>[\s\S]*?<\/span>/gi, '')

  // Convert structural tags to clean Markdown
  body = body
    .replace(/<h2[^>]*>([\s\S]*?)<\/h2>/gi, (_, inner) => `\n\n## ${cleanInlineHtml(inner)}\n\n`)
    .replace(/<h3[^>]*>([\s\S]*?)<\/h3>/gi, (_, inner) => `\n\n### ${cleanInlineHtml(inner)}\n\n`)
    .replace(/<h4[^>]*>([\s\S]*?)<\/h4>/gi, (_, inner) => `\n\n#### ${cleanInlineHtml(inner)}\n\n`)
    .replace(/<blockquote[^>]*>([\s\S]*?)<\/blockquote>/gi, (_, inner) => {
      const txt = cleanInlineHtml(inner)
      return txt ? `\n\n> ${txt}\n\n` : ''
    })
    .replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, (_, inner) => {
      const txt = cleanInlineHtml(inner)
      return txt ? `\n- ${txt}` : ''
    })
    .replace(/<p[^>]*>([\s\S]*?)<\/p>/gi, (_, inner) => {
      const txt = cleanInlineHtml(inner)
      return txt ? `\n\n${txt}\n\n` : ''
    })
    .replace(/<tr[^>]*>([\s\S]*?)<\/tr>/gi, (_, inner) => {
      const cells = [...inner.matchAll(/<(?:td|th)[^>]*>([\s\S]*?)<\/(?:td|th)>/gi)]
        .map((c) => cleanInlineHtml(c[1]).replace(/\|/g, '\\|'))
        .filter(Boolean)
      return cells.length ? `\n| ${cells.join(' | ')} |` : ''
    })
    .replace(/<\/?[^>]+>/g, '')

  body = decodeHtmlEntities(body)
    .replace(/\[\s*\d+\s*\]/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()

  // Remove trailing empty References / Navigation sections
  body = body.replace(/\n##\s*(References|Navigation|Site Navigation|External Links)\s*$/i, '').trim()

  const fmCats = params.categories.map((c) => `"${c.replace(/"/g, '\\"')}"`).join(', ')
  const lines: string[] = [
    '---',
    `title: "${params.title.replace(/"/g, '\\"')}"`,
    `section: "${params.section}"`,
    `url: "${params.url}"`,
    `categories: [${fmCats}]`,
    `revid: ${params.revid}`,
    '---',
    '',
    `# ${params.title}`,
  ]

  if (facts.length > 0) {
    lines.push('', '## Quick Facts', '', '| Detail | Information |', '| :--- | :--- |')
    for (const [k, v] of facts) {
      lines.push(`| **${k.replace(/\|/g, '\\|')}** | ${v.replace(/\|/g, '\\|')} |`)
    }
    lines.push('', '---')
  }

  if (body) {
    lines.push('', body)
  }

  return lines.join('\n') + '\n'
}

type VaultManifest = {
  seriesName: string
  sitename: string
  apiUrl: string
  baseUrl: string
  updatedAt: number
  pages: Record<string, { title: string; section: string; revid: number; relPath: string }>
}

const activeJobs = new Map<string, { ctrl: AbortController; lastProgress?: WikiExtractProgress }>()

export function getActiveWikiExtractions(): WikiExtractProgress[] {
  const list: WikiExtractProgress[] = []
  for (const j of activeJobs.values()) {
    if (j.lastProgress) list.push(j.lastProgress)
  }
  return list
}

export function stopWikiExtraction(jobId: string): boolean {
  const job = activeJobs.get(jobId)
  if (!job) return false
  job.ctrl.abort()
  activeJobs.delete(jobId)
  return true
}

export async function startWikiExtraction(
  params: {
    jobId: string
    apiUrl: string
    seriesName: string
    outputRoot: string
    preset?: WikiPreset
    selectedSections: string[]
    includeImages?: boolean
    includeNovel?: boolean
    novelFrom?: number
    novelTo?: number
    includeSubtitles?: boolean
    selectedAnimeIds?: string[]
    includeManga?: boolean
    mangaProvider?: MangaProvider
    mangaIndexOnly?: boolean
    mangaFrom?: number
    mangaTo?: number
    includePortraits?: boolean
  },
  onProgress: (p: WikiExtractProgress) => void,
): Promise<{ ok: boolean; vaultPath: string; done: number; skipped: number; failed: number; error?: string }> {
  const ctrl = new AbortController()
  const jobEntry: { ctrl: AbortController; lastProgress?: WikiExtractProgress } = { ctrl }
  activeJobs.set(params.jobId, jobEntry)
  const rawOnProgress = onProgress
  const reportProgress = (p: WikiExtractProgress) => {
    jobEntry.lastProgress = p
    rawOnProgress(p)
  }
  onProgress = reportProgress

  const safeSeries = sanitizeFilename(params.seriesName)
  const vaultPath = join(params.outputRoot, safeSeries)
  const wikiRoot = join(vaultPath, 'Wiki')
  mkdirSync(wikiRoot, { recursive: true })

  const manifestPath = join(vaultPath, 'manifest.json')
  let manifest: VaultManifest = {
    seriesName: params.seriesName,
    sitename: params.seriesName,
    apiUrl: params.apiUrl,
    baseUrl: '',
    updatedAt: Date.now(),
    pages: {},
  }
  if (existsSync(manifestPath)) {
    try {
      const prev = JSON.parse(readFileSync(manifestPath, 'utf8'))
      if (prev && typeof prev === 'object') {
        manifest = { ...manifest, ...prev, pages: prev.pages || {} }
      }
    } catch {}
  }

  try {
    const preset: WikiPreset = params.preset || 'anime'
    const scan = await scanWikiIndex(params.apiUrl, preset)
    if (!scan.ok) {
      onProgress({
        jobId: params.jobId,
        seriesName: params.seriesName,
        phase: 'error',
        done: 0,
        total: 0,
        skipped: 0,
        failed: 0,
        currentItem: '',
        vaultPath,
        error: scan.error || 'Failed to scan wiki.',
      })
      return { ok: false, vaultPath, done: 0, skipped: 0, failed: 0, error: scan.error }
    }

    manifest.sitename = scan.sitename
    manifest.baseUrl = scan.baseUrl
    const allowed = new Set(params.selectedSections)
    const targetPages = scan.pages.filter((p) => allowed.has(p.section))

    let done = 0
    let skipped = 0
    let failed = 0
    const total = targetPages.length

    onProgress({
      jobId: params.jobId,
      seriesName: params.seriesName,
      phase: 'wiki',
      done: 0,
      total,
      skipped: 0,
      failed: 0,
      currentItem: `Starting ${total} pages…`,
      vaultPath,
    })

    // 5-worker concurrent queue with gentle 429 retry
    let cursor = 0
    const worker = async () => {
      while (!ctrl.signal.aborted) {
        const idx = cursor++
        if (idx >= targetPages.length) break
        const page = targetPages[idx]
        const secDir = join(wikiRoot, page.section)
        mkdirSync(secDir, { recursive: true })
        const fileName = `${sanitizeFilename(page.title)}.md`
        const relPath = join('Wiki', page.section, fileName)
        const absPath = join(vaultPath, relPath)

        // Incremental sync: skip if revid matches and file exists
        const prev = manifest.pages[String(page.pageid)]
        if (prev && prev.revid === page.revid && page.revid > 0 && existsSync(absPath)) {
          skipped++
          done++
          if (done % 5 === 0 || done === total) {
            onProgress({
              jobId: params.jobId,
              seriesName: params.seriesName,
              phase: 'wiki',
              done,
              total,
              skipped,
              failed,
              currentItem: `Up to date: ${relPath}`,
              vaultPath,
            })
          }
          continue
        }

        let success = false
        for (let attempt = 0; attempt < 3 && !ctrl.signal.aborted; attempt++) {
          try {
            const wantImages = Boolean(params.includeImages || page.section === 'Galleries')
            const qs = new URLSearchParams({
              action: 'parse',
              pageid: String(page.pageid),
              prop: wantImages ? 'text|categories|images' : 'text|categories',
              disableeditsection: '1',
              disabletoc: '1',
              format: 'json',
            })
            const r = isSafePublicWikiUrl(params.apiUrl)
              ? await fetch(`${params.apiUrl}?${qs.toString()}`, {
                  headers: { 'User-Agent': WIKI_UA, Accept: 'application/json' },
                  signal: ctrl.signal,
                })
              : null
            if (!r) throw new Error('Disallowed wiki URL.')
            if (r.status === 429) {
              await new Promise((res) => setTimeout(res, 1200 * (attempt + 1)))
              continue
            }
            if (!r.ok) throw new Error(`HTTP ${r.status}`)
            const j = (await r.json()) as any
            const html = String(j?.parse?.text?.['*'] || '')
            const pageUrl = `${scan.baseUrl}/wiki/${encodeURIComponent(page.title.replace(/ /g, '_'))}`
            let md = htmlToWikiMarkdown({
              title: page.title,
              section: page.section,
              url: pageUrl,
              categories: page.categories,
              revid: page.revid,
              html,
            })
            if (wantImages && Array.isArray(j?.parse?.images) && j.parse.images.length > 0 && !ctrl.signal.aborted) {
              const pageFolder = sanitizeFilename(page.title.replace(/\/gallery$/i, ''))
              const imgDest = join(vaultPath, 'Images', pageFolder)
              const downloaded = await downloadWikiPageImages(
                params.apiUrl,
                j.parse.images.map(String),
                imgDest,
                ctrl.signal,
                page.section === 'Galleries' ? 20 : 6,
              )
              if (downloaded.length > 0) {
                md += `\n## Extracted Images\n\n` + downloaded.map((f) => `- \`Images/${pageFolder}/${f}\``).join('\n') + '\n'
              }
            }
            writeFileSync(absPath, md, 'utf8')
            manifest.pages[String(page.pageid)] = {
              title: page.title,
              section: page.section,
              revid: page.revid,
              relPath,
            }
            success = true
            break
          } catch {
            if (ctrl.signal.aborted) break
            await new Promise((res) => setTimeout(res, 500 * (attempt + 1)))
          }
        }

        if (!success && !ctrl.signal.aborted) failed++
        done++
        onProgress({
          jobId: params.jobId,
          seriesName: params.seriesName,
          phase: 'wiki',
          done,
          total,
          skipped,
          failed,
          currentItem: relPath,
          vaultPath,
          recentFile: success ? relPath : undefined,
        })
      }
    }

    const workers = Array.from({ length: Math.min(10, Math.max(1, total)) }, () => worker())
    await Promise.all(workers)

    // Optional Companion 0: Light / Web Novel Chapters (NovelFire — 10 concurrent workers)
    if (params.includeNovel && !ctrl.signal.aborted) {
      try {
        const fromCh = Math.max(1, Math.floor(Number(params.novelFrom) || 1))
        const toCh = Math.max(fromCh, Math.min(10000, Math.floor(Number(params.novelTo) || fromCh + 29)))
        onProgress({
          jobId: params.jobId,
          seriesName: params.seriesName,
          phase: 'novel',
          done: 0,
          total: toCh - fromCh + 1,
          skipped,
          failed,
          currentItem: `Searching NovelFire for "${params.seriesName}"…`,
          vaultPath,
        })
        const bookMatch = await findBestNovelFireBook(params.seriesName, ctrl.signal)
        const bestSlug = bookMatch.found ? bookMatch.slug : ''

        if (bestSlug && !ctrl.signal.aborted) {
          const bookUrl = `https://novelfire.net${bestSlug}`
          const novelDir = join(vaultPath, 'Novel')
          mkdirSync(novelDir, { recursive: true })
          const existingMap = new Map<string, string>()
          for (const f of readdirSync(novelDir)) {
            const m = f.match(/^Chapter (\d{4})/)
            if (m) existingMap.set(m[1], f)
          }
          const chNums = Array.from({ length: toCh - fromCh + 1 }, (_, idx) => fromCh + idx)
          let chDone = 0
          await runPool(chNums, 10, ctrl.signal, async (num) => {
            const pad = String(num).padStart(4, '0')
            const existing = existingMap.get(pad)
            if (existing) {
              chDone++
              if (chDone % 5 === 0 || chDone === chNums.length) {
                onProgress({
                  jobId: params.jobId,
                  seriesName: params.seriesName,
                  phase: 'novel',
                  done: chDone,
                  total: chNums.length,
                  skipped: skipped + 1,
                  failed,
                  currentItem: `Up to date: Novel/${existing}`,
                  vaultPath,
                })
              }
              return
            }
            const chUrl = `${bookUrl}/chapter-${num}`
            const r = await fetchWithBackoff(
              chUrl,
              { headers: { 'User-Agent': BROWSER_UA, Referer: bookUrl }, signal: ctrl.signal },
              3,
            )
            if (r && r.ok) {
              try {
                const html = await r.text()
                const rawTitle =
                  html.match(/<span class="chapter-title"[^>]*>([\s\S]*?)<\/span>/i)?.[1] ||
                  html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] ||
                  `Chapter ${num}`
                const cleanTitle = decodeHtmlEntities(rawTitle.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim())
                const contentBlock = html.match(/<div[^>]+id="content"[^>]*>([\s\S]*?)<\/div>/i)?.[1] || ''
                const paras = [...contentBlock.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)]
                  .map((m) => decodeHtmlEntities(m[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()))
                  .filter((p) => p.length > 0 && !/novelfire\.net|read latest chapters/i.test(p))
                if (paras.length > 0) {
                  const shortTitle = sanitizeFilename(cleanTitle.replace(/^chapter\s*\d+\s*[-:–]?\s*/i, ''))
                  const fname = `Chapter ${pad}${shortTitle ? ` - ${shortTitle.slice(0, 72)}` : ''}.md`
                  const md = [
                    '---',
                    `title: "${cleanTitle.replace(/"/g, '\\"')}"`,
                    `chapter: ${num}`,
                    `url: "${chUrl}"`,
                    '---',
                    '',
                    `# ${cleanTitle}`,
                    '',
                    paras.join('\n\n'),
                    '',
                  ].join('\n')
                  await writeFile(join(novelDir, fname), md, 'utf8')
                  existingMap.set(pad, fname)
                  chDone++
                  onProgress({
                    jobId: params.jobId,
                    seriesName: params.seriesName,
                    phase: 'novel',
                    done: chDone,
                    total: chNums.length,
                    skipped,
                    failed,
                    currentItem: `Novel/${fname}`,
                    vaultPath,
                    recentFile: `Novel/${fname}`,
                  })
                  return
                }
              } catch {}
            }
            chDone++
            onProgress({
              jobId: params.jobId,
              seriesName: params.seriesName,
              phase: 'novel',
              done: chDone,
              total: chNums.length,
              skipped,
              failed,
              currentItem: `Skipped Chapter ${num}`,
              vaultPath,
            })
          })
        }
      } catch {}
    }

    // Optional Companion 1: Batch Anime Subtitles (All Selected Seasons, Movies, OVAs & Specials — 4 concurrent workers)
    if (params.includeSubtitles && !ctrl.signal.aborted) {
      try {
        onProgress({
          jobId: params.jobId,
          seriesName: params.seriesName,
          phase: 'subtitles',
          done: 0,
          total: 1,
          skipped,
          failed,
          currentItem: `Discovering anime seasons & movies for "${params.seriesName}"…`,
          vaultPath,
        })
        const probe = await probeCompanionMedia(params.seriesName, params.mangaProvider || 'auto')
        const wantedSet =
          Array.isArray(params.selectedAnimeIds) && params.selectedAnimeIds.length > 0
            ? new Set(params.selectedAnimeIds)
            : null
        const targetEntries = wantedSet
          ? probe.anime.entries.filter((e) => wantedSet.has(e.id))
          : probe.anime.entries

        if (targetEntries.length > 0 && !ctrl.signal.aborted) {
          const subRoot = join(vaultPath, 'Subtitles')
          mkdirSync(subRoot, { recursive: true })

          // Pre-fetch episode lists for all selected seasons/movies in parallel
          const queue: { entry: CompanionAnimeEntry; ep: { epId: string; epNo: string; title?: string }; epCountForEntry: number }[] = []
          const fetchedLists = await Promise.all(
            targetEntries.map(async (entry) => {
              try {
                const eps = await fetchHiAnimeEpisodes(entry.id)
                return { entry, eps }
              } catch {
                return { entry, eps: [] }
              }
            }),
          )
          for (const { entry, eps } of fetchedLists) {
            for (const ep of eps) queue.push({ entry, ep, epCountForEntry: eps.length })
          }

          let subDone = 0
          const subTotal = queue.length
          await runPool(queue, 4, ctrl.signal, async (item) => {
            const { entry, ep, epCountForEntry } = item
            const seasonFolder = targetEntries.length > 1 ? sanitizeFilename(entry.title).slice(0, 80) : ''
            const destDir = seasonFolder ? join(subRoot, seasonFolder) : subRoot
            mkdirSync(destDir, { recursive: true })
            const epPad = /^\d+$/.test(ep.epNo) && ep.epNo.length < 2 ? `0${ep.epNo}` : ep.epNo
            const fileName =
              entry.type === 'MOVIE' && epCountForEntry === 1
                ? `${sanitizeFilename(entry.title).slice(0, 90)}.txt`
                : `Ep ${epPad}${ep.title ? ` - ${sanitizeFilename(ep.title).slice(0, 72)}` : ''}.txt`
            const absSub = join(destDir, fileName)
            const relSub = seasonFolder ? `Subtitles/${seasonFolder}/${fileName}` : `Subtitles/${fileName}`

            if (existsSync(absSub)) {
              subDone++
              onProgress({
                jobId: params.jobId,
                seriesName: params.seriesName,
                phase: 'subtitles',
                done: subDone,
                total: subTotal,
                skipped: skipped + 1,
                failed,
                currentItem: `Up to date: ${relSub}`,
                vaultPath,
              })
              return
            }

            let wrote = false
            try {
              const stream = await resolveHiAnimeStream({
                animeId: entry.id,
                epNo: ep.epNo,
                epId: ep.epId,
                mode: 'sub',
              })
              if (stream.ok && stream.subtitleProxyUrl) {
                const subRes = await fetchLoregateSubtitles(stream.subtitleProxyUrl)
                if (subRes.ok && subRes.cues.length > 0) {
                  const header = `# ${entry.title} [${entry.type}] — Episode ${ep.epNo}${ep.title ? `: ${ep.title}` : ''}\n\n`
                  const body = subRes.cues.map((c) => `[${c.startFormatted}] ${c.text}`).join('\n')
                  await writeFile(absSub, header + body + '\n', 'utf8')
                  wrote = true
                }
              }
            } catch {}
            subDone++
            onProgress({
              jobId: params.jobId,
              seriesName: params.seriesName,
              phase: 'subtitles',
              done: subDone,
              total: subTotal,
              skipped,
              failed,
              currentItem: wrote ? relSub : `No EN subs: ${relSub}`,
              vaultPath,
              recentFile: wrote ? relSub : undefined,
            })
          })
        }
      } catch {}
    }

    // Optional Companion 2: Manga Chapters Index + High-Speed Concurrent Page Downloader (4 chapters x 6 pages)
    if (params.includeManga && !ctrl.signal.aborted) {
      try {
        const mFrom = Math.max(1, Number(params.mangaFrom) || 1)
        const mTo = Math.max(mFrom, Math.min(5000, Number(params.mangaTo) || mFrom + 9))
        const reqProv: MangaProvider = params.mangaProvider || 'auto'
        onProgress({
          jobId: params.jobId,
          seriesName: params.seriesName,
          phase: 'manga',
          done: 0,
          total: 1,
          skipped,
          failed,
          currentItem: `Searching ${reqProv === 'auto' ? 'WeebCentral / MangaPill / MangaDex' : reqProv} for "${params.seriesName}"…`,
          vaultPath,
        })

        let resolved: ResolvedMangaSeries | null = null
        if (reqProv === 'weebcentral') {
          resolved = await findWeebCentralManga(params.seriesName, ctrl.signal)
        } else if (reqProv === 'mangapill') {
          resolved = await findMangaPillManga(params.seriesName, ctrl.signal)
        } else if (reqProv === 'auto') {
          const [wc, mp] = await Promise.all([
            findWeebCentralManga(params.seriesName, ctrl.signal),
            findMangaPillManga(params.seriesName, ctrl.signal),
          ])
          if (wc && mp) {
            resolved = wc.chapters.length >= mp.chapters.length * 0.9 ? wc : mp
          } else {
            resolved = wc ?? mp
          }
        }

        if (resolved && !ctrl.signal.aborted) {
          const mangaDir = join(vaultPath, 'Manga')
          mkdirSync(mangaDir, { recursive: true })
          const provLabel = resolved.provider === 'weebcentral' ? 'WeebCentral' : 'MangaPill'
          const lines: string[] = [
            `# ${resolved.title || params.seriesName} — Manga Chapters (${provLabel})`,
            '',
            `Chapters: ${resolved.chapters.length} · Range: #${resolved.minChapter}–${resolved.maxChapter}`,
            '',
          ]
          const downloadable: ResolvedMangaChapter[] = []
          for (const ch of resolved.chapters) {
            lines.push(`- **Chapter ${ch.num}**${ch.title ? ` — ${ch.title}` : ''}`)
            if (ch.numFloat >= mFrom && ch.numFloat <= mTo) {
              downloadable.push(ch)
            }
          }
          await writeFile(join(mangaDir, 'Chapters.md'), lines.join('\n') + '\n', 'utf8')

          if (params.mangaIndexOnly) {
            onProgress({
              jobId: params.jobId,
              seriesName: params.seriesName,
              phase: 'manga',
              done: 1,
              total: 1,
              skipped,
              failed,
              currentItem: `Manga/Chapters.md (${resolved.chapters.length} chapters indexed · ${provLabel})`,
              vaultPath,
              recentFile: 'Manga/Chapters.md',
            })
          } else {
            const referer = resolved.provider === 'weebcentral' ? 'https://weebcentral.com/' : 'https://mangapill.com/'
            let mDone = 0
            await runPool(downloadable, 4, ctrl.signal, async (ch) => {
              const chPad = /^\d+$/.test(ch.num) ? ch.num.padStart(3, '0') : sanitizeFilename(ch.num)
              const chFolder = `Chapter ${chPad}`
              const chDir = join(mangaDir, chFolder)
              if (existsSync(chDir) && readdirSync(chDir).some((f) => /\.(jpe?g|png|webp)$/i.test(f))) {
                mDone++
                onProgress({
                  jobId: params.jobId,
                  seriesName: params.seriesName,
                  phase: 'manga',
                  done: mDone,
                  total: downloadable.length,
                  skipped: skipped + 1,
                  failed,
                  currentItem: `Up to date: Manga/${chFolder}`,
                  vaultPath,
                })
                return
              }
              try {
                let imgUrls: string[] = []
                if (resolved!.provider === 'weebcentral') {
                  const r = await fetchWithBackoff(
                    `${ch.url}/images?is_prev=False&current_page=1&reading_style=long_strip`,
                    { headers: { 'User-Agent': BROWSER_UA, 'HX-Request': 'true', Referer: referer }, signal: ctrl.signal },
                    3,
                  )
                  const ih = r && r.ok ? await r.text() : ''
                  imgUrls = [...ih.matchAll(/src="(https?:\/\/[^"]+\.(?:png|jpe?g|webp)[^"]*)"/gi)].map((m) => m[1])
                } else {
                  const r = await fetchWithBackoff(
                    ch.url,
                    { headers: { 'User-Agent': BROWSER_UA, Referer: referer }, signal: ctrl.signal },
                    3,
                  )
                  const ih = r && r.ok ? await r.text() : ''
                  imgUrls = [...ih.matchAll(/data-src="(https?:\/\/[^"]+)"/gi)].map((m) => m[1])
                }
                if (imgUrls.length > 0) {
                  mkdirSync(chDir, { recursive: true })
                  await runPool(imgUrls, 6, ctrl.signal, async (u, pi) => {
                    const ext = extname(new URL(u).pathname) || '.jpg'
                    const ir = await fetchWithBackoff(
                      u,
                      { headers: { 'User-Agent': BROWSER_UA, Referer: referer }, signal: ctrl.signal },
                      2,
                    )
                    if (ir && ir.ok) {
                      await writeFile(
                        join(chDir, `${String(pi + 1).padStart(3, '0')}${ext}`),
                        Buffer.from(await ir.arrayBuffer()),
                      )
                    }
                  })
                  mDone++
                  onProgress({
                    jobId: params.jobId,
                    seriesName: params.seriesName,
                    phase: 'manga',
                    done: mDone,
                    total: downloadable.length,
                    skipped,
                    failed,
                    currentItem: `Manga/${chFolder} (${imgUrls.length} pages · ${provLabel})`,
                    vaultPath,
                    recentFile: `Manga/${chFolder}`,
                  })
                  return
                }
              } catch {}
              mDone++
              onProgress({
                jobId: params.jobId,
                seriesName: params.seriesName,
                phase: 'manga',
                done: mDone,
                total: downloadable.length,
                skipped,
                failed,
                currentItem: `Skipped Manga/${chFolder}`,
                vaultPath,
              })
            })
          }
        } else if ((reqProv === 'mangadex' || reqProv === 'auto') && !ctrl.signal.aborted) {
          const manga = await findBestMangaDexMatch(params.seriesName, ctrl.signal)
          if (manga?.id) {
            const chapters: any[] = []
            let offset = 0
            let feedTotal = 500
            while (offset < feedTotal && offset < 5000 && !ctrl.signal.aborted) {
              const feedRes = await fetch(
                `https://api.mangadex.org/manga/${manga.id}/feed?translatedLanguage[]=en&order[chapter]=asc&limit=500&offset=${offset}`,
                { headers: { 'User-Agent': WIKI_UA }, signal: ctrl.signal },
              )
              const feedJson = (await feedRes.json().catch(() => null)) as any
              const batch = Array.isArray(feedJson?.data) ? feedJson.data : []
              chapters.push(...batch)
              feedTotal = Number(feedJson?.total) || chapters.length
              if (batch.length < 500) break
              offset += 500
            }
            const seenCh = new Set<string>()
            const downloadable: { id: string; num: string; numFloat: number; title: string }[] = []
            const lines: string[] = [
              `# ${manga.title || params.seriesName} — Manga Chapters (MangaDex)`,
              '',
              `Status: ${manga.status || 'unknown'} · Year: ${manga.year || '—'}`,
              '',
            ]
            for (const ch of chapters) {
              const num = String(ch?.attributes?.chapter || '').trim()
              if (!num || seenCh.has(num)) continue
              const pagesCount = Number(ch?.attributes?.pages) || 0
              const t = String(ch?.attributes?.title || '').trim()
              const nf = parseFloat(num)
              if (pagesCount > 0) {
                seenCh.add(num)
                lines.push(`- **Chapter ${num}**${t ? ` — ${t}` : ''} (${pagesCount} pages)`)
                if (Number.isFinite(nf) && nf >= mFrom && nf <= mTo) {
                  downloadable.push({ id: String(ch.id), num, numFloat: nf, title: t })
                }
              }
            }
            const mangaDir = join(vaultPath, 'Manga')
            mkdirSync(mangaDir, { recursive: true })
            await writeFile(join(mangaDir, 'Chapters.md'), lines.join('\n') + '\n', 'utf8')

            if (params.mangaIndexOnly) {
              onProgress({
                jobId: params.jobId,
                seriesName: params.seriesName,
                phase: 'manga',
                done: 1,
                total: 1,
                skipped,
                failed,
                currentItem: `Manga/Chapters.md (${seenCh.size} chapters indexed · MangaDex)`,
                vaultPath,
                recentFile: 'Manga/Chapters.md',
              })
            } else {
              let mDone = 0
              await runPool(downloadable, 3, ctrl.signal, async (ch) => {
                const chPad = /^\d+$/.test(ch.num) ? ch.num.padStart(3, '0') : sanitizeFilename(ch.num)
                const chFolder = `Chapter ${chPad}${ch.title ? ` - ${sanitizeFilename(ch.title).slice(0, 48)}` : ''}`
                const chDir = join(mangaDir, chFolder)
                if (existsSync(chDir) && readdirSync(chDir).some((f) => /\.(jpe?g|png|webp)$/i.test(f))) {
                  mDone++
                  onProgress({
                    jobId: params.jobId,
                    seriesName: params.seriesName,
                    phase: 'manga',
                    done: mDone,
                    total: downloadable.length,
                    skipped: skipped + 1,
                    failed,
                    currentItem: `Up to date: Manga/${chFolder}`,
                    vaultPath,
                  })
                  return
                }
                try {
                  const ahRes = await fetchWithBackoff(
                    `https://api.mangadex.org/at-home/server/${ch.id}`,
                    { headers: { 'User-Agent': WIKI_UA }, signal: ctrl.signal },
                    3,
                  )
                  const ah = ahRes && ahRes.ok ? ((await ahRes.json().catch(() => null)) as any) : null
                  const baseUrl = String(ah?.baseUrl || '')
                  const hash = String(ah?.chapter?.hash || '')
                  const dataFiles: string[] = Array.isArray(ah?.chapter?.dataSaver) && ah.chapter.dataSaver.length
                    ? ah.chapter.dataSaver
                    : Array.isArray(ah?.chapter?.data)
                      ? ah.chapter.data
                      : []
                  const modeDir = Array.isArray(ah?.chapter?.dataSaver) && ah.chapter.dataSaver.length ? 'data-saver' : 'data'
                  if (baseUrl && hash && dataFiles.length > 0) {
                    mkdirSync(chDir, { recursive: true })
                    await runPool(dataFiles, 6, ctrl.signal, async (fname, pi) => {
                      const ext = extname(fname) || '.jpg'
                      const imgUrl = `${baseUrl}/${modeDir}/${hash}/${fname}`
                      const ir = await fetchWithBackoff(imgUrl, { headers: { 'User-Agent': WIKI_UA }, signal: ctrl.signal }, 2)
                      if (ir && ir.ok) {
                        await writeFile(
                          join(chDir, `${String(pi + 1).padStart(3, '0')}${ext}`),
                          Buffer.from(await ir.arrayBuffer()),
                        )
                      }
                    })
                    mDone++
                    onProgress({
                      jobId: params.jobId,
                      seriesName: params.seriesName,
                      phase: 'manga',
                      done: mDone,
                      total: downloadable.length,
                      skipped,
                      failed,
                      currentItem: `Manga/${chFolder} (${dataFiles.length} pages · MangaDex)`,
                      vaultPath,
                      recentFile: `Manga/${chFolder}`,
                    })
                    return
                  }
                } catch {}
                mDone++
              })
            }
          }
        }
      } catch {}
    }

    // Optional Companion 3: Character Portraits from AniList
    if (params.includePortraits && !ctrl.signal.aborted) {
      try {
        onProgress({
          jobId: params.jobId,
          seriesName: params.seriesName,
          phase: 'portraits',
          done: 0,
          total: 1,
          skipped,
          failed,
          currentItem: `Fetching character portraits…`,
          vaultPath,
        })
        const q = `
          query($search: String) {
            Media(search: $search, type: ANIME) {
              characters(sort: [ROLE, RELEVANCE], perPage: 20) {
                edges {
                  node { name { full } image { large } }
                }
              }
            }
          }
        `
        const r = await fetch('https://graphql.anilist.co', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'User-Agent': WIKI_UA },
          body: JSON.stringify({ query: q, variables: { search: params.seriesName } }),
          signal: ctrl.signal,
        })
        const j = (await r.json().catch(() => null)) as any
        const edges = Array.isArray(j?.data?.Media?.characters?.edges) ? j.data.Media.characters.edges : []
        const imgDir = join(vaultPath, 'Images')
        mkdirSync(imgDir, { recursive: true })
        for (let i = 0; i < edges.length && !ctrl.signal.aborted; i++) {
          const name = String(edges[i]?.node?.name?.full || '').trim()
          const url = String(edges[i]?.node?.image?.large || '').trim()
          if (!name || !url || !isSafePublicWikiUrl(url)) continue
          const dest = join(imgDir, `${sanitizeFilename(name)}.jpg`)
          if (existsSync(dest)) continue
          try {
            const imgRes = await fetch(url, { signal: ctrl.signal })
            if (imgRes.ok) {
              writeFileSync(dest, Buffer.from(await imgRes.arrayBuffer()))
            }
          } catch {}
          onProgress({
            jobId: params.jobId,
            seriesName: params.seriesName,
            phase: 'portraits',
            done: i + 1,
            total: edges.length,
            skipped,
            failed,
            currentItem: `Images/${sanitizeFilename(name)}.jpg`,
            vaultPath,
          })
        }
      } catch {}
    }

    // Write manifest.json + master INDEX.md
    manifest.updatedAt = Date.now()
    writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8')
    writeVaultIndex(vaultPath, manifest)

    const finalPhase = ctrl.signal.aborted ? 'stopped' : 'done'
    onProgress({
      jobId: params.jobId,
      seriesName: params.seriesName,
      phase: finalPhase,
      done,
      total,
      skipped,
      failed,
      currentItem: finalPhase === 'stopped' ? 'Stopped by user.' : 'Extraction complete.',
      vaultPath,
    })
    return { ok: true, vaultPath, done, skipped, failed }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    onProgress({
      jobId: params.jobId,
      seriesName: params.seriesName,
      phase: 'error',
      done: 0,
      total: 0,
      skipped: 0,
      failed: 0,
      currentItem: '',
      vaultPath,
      error: msg,
    })
    return { ok: false, vaultPath, done: 0, skipped: 0, failed: 0, error: msg }
  } finally {
    activeJobs.delete(params.jobId)
  }
}

function writeVaultIndex(vaultPath: string, manifest: VaultManifest) {
  const sections = listVaultFiles(vaultPath)
  const lines: string[] = [
    `# ${manifest.seriesName} — Loregate Canon Vault`,
    '',
    `- Source: ${manifest.sitename} (${manifest.baseUrl})`,
    `- Updated: ${new Date(manifest.updatedAt).toISOString()}`,
    '',
  ]
  for (const sec of sections) {
    lines.push(`## ${sec.section} (${sec.files.length})`, '')
    for (const f of sec.files.slice(0, 200)) {
      lines.push(`- [${f.name.replace(/\.(md|txt)$/i, '')}](${f.relPath})`)
    }
    if (sec.files.length > 200) lines.push(`- …and ${sec.files.length - 200} more`)
    lines.push('')
  }
  writeFileSync(join(vaultPath, 'INDEX.md'), lines.join('\n'), 'utf8')
}

export function listLoregateVaults(outputRoot: string): LoregateVaultSummary[] {
  if (!outputRoot || !existsSync(outputRoot)) return []
  const vaults: LoregateVaultSummary[] = []
  for (const entry of readdirSync(outputRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const vaultPath = join(outputRoot, entry.name)
    const manifestPath = join(vaultPath, 'manifest.json')
    let sitename: string | undefined
    let wikiUrl: string | undefined
    let updatedAt = 0
    if (existsSync(manifestPath)) {
      try {
        const m = JSON.parse(readFileSync(manifestPath, 'utf8'))
        sitename = m.sitename
        wikiUrl = m.apiUrl || m.baseUrl
        updatedAt = Number(m.updatedAt) || 0
      } catch {}
    }
    if (!updatedAt) {
      try {
        updatedAt = statSync(vaultPath).mtimeMs
      } catch {}
    }
    const sections = listVaultFiles(vaultPath)
    const counts: Record<string, number> = {}
    let totalFiles = 0
    for (const s of sections) {
      counts[s.section] = s.files.length
      totalFiles += s.files.length
    }
    if (totalFiles > 0 || existsSync(manifestPath)) {
      vaults.push({ name: entry.name, path: vaultPath, sitename, wikiUrl, updatedAt, totalFiles, counts })
    }
  }
  return vaults.sort((a, b) => b.updatedAt - a.updatedAt)
}

export function listVaultFiles(vaultPath: string): { section: string; files: { name: string; relPath: string; size: number }[] }[] {
  if (!vaultPath || !existsSync(vaultPath)) return []
  const out: { section: string; files: { name: string; relPath: string; size: number }[] }[] = []

  const collectDir = (sectionLabel: string, dirPath: string) => {
    if (!existsSync(dirPath)) return
    const files: { name: string; relPath: string; size: number }[] = []
    for (const e of readdirSync(dirPath, { withFileTypes: true })) {
      if (!e.isFile()) continue
      if (!/\.(md|txt)$/i.test(e.name)) continue
      const abs = join(dirPath, e.name)
      const size = statSync(abs).size
      files.push({ name: e.name, relPath: relative(vaultPath, abs).replace(/\\/g, '/'), size })
    }
    if (files.length > 0) {
      files.sort((a, b) => a.name.localeCompare(b.name))
      out.push({ section: sectionLabel, files })
    }
  }

  const wikiDir = join(vaultPath, 'Wiki')
  if (existsSync(wikiDir)) {
    for (const e of readdirSync(wikiDir, { withFileTypes: true })) {
      if (e.isDirectory()) collectDir(e.name, join(wikiDir, e.name))
    }
  }
  collectDir('Novel', join(vaultPath, 'Novel'))

  // Subtitles may contain both direct .txt files and per-season/movie subfolders
  const subRootDir = join(vaultPath, 'Subtitles')
  if (existsSync(subRootDir)) {
    const subFiles: { name: string; relPath: string; size: number }[] = []
    for (const e of readdirSync(subRootDir, { withFileTypes: true })) {
      const abs = join(subRootDir, e.name)
      if (e.isFile() && /\.(md|txt)$/i.test(e.name)) {
        subFiles.push({ name: e.name, relPath: relative(vaultPath, abs).replace(/\\/g, '/'), size: statSync(abs).size })
      } else if (e.isDirectory()) {
        for (const sub of readdirSync(abs, { withFileTypes: true })) {
          if (!sub.isFile() || !/\.(md|txt)$/i.test(sub.name)) continue
          const subAbs = join(abs, sub.name)
          subFiles.push({
            name: `${e.name} / ${sub.name}`,
            relPath: relative(vaultPath, subAbs).replace(/\\/g, '/'),
            size: statSync(subAbs).size,
          })
        }
      }
    }
    if (subFiles.length > 0) {
      subFiles.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
      out.push({ section: 'Subtitles', files: subFiles })
    }
  }

  // Include both Manga/Chapters.md and downloaded Manga/Chapter XXX image folders
  const mangaDir = join(vaultPath, 'Manga')
  if (existsSync(mangaDir)) {
    const mangaEntries: { name: string; relPath: string; size: number }[] = []
    for (const e of readdirSync(mangaDir, { withFileTypes: true })) {
      const abs = join(mangaDir, e.name)
      const rel = relative(vaultPath, abs).replace(/\\/g, '/')
      if (e.isFile() && /\.(md|txt)$/i.test(e.name)) {
        mangaEntries.push({ name: e.name, relPath: rel, size: statSync(abs).size })
      } else if (e.isDirectory()) {
        const imgs = readdirSync(abs).filter((f) => /\.(jpe?g|png|webp)$/i.test(f))
        if (imgs.length > 0) {
          mangaEntries.push({ name: `${e.name} (${imgs.length}p)`, relPath: `manga-dir:${rel}`, size: imgs.length })
        }
      }
    }
    if (mangaEntries.length > 0) {
      mangaEntries.sort((a, b) => a.name.localeCompare(b.name))
      out.push({ section: 'Manga', files: mangaEntries })
    }
  }

  // Include extracted Wiki/Gallery Image folders
  const imagesDir = join(vaultPath, 'Images')
  if (existsSync(imagesDir)) {
    const imgEntries: { name: string; relPath: string; size: number }[] = []
    const rootImgs = readdirSync(imagesDir, { withFileTypes: true }).filter(
      (e) => e.isFile() && /\.(jpe?g|png|webp)$/i.test(e.name),
    )
    if (rootImgs.length > 0) {
      imgEntries.push({ name: `Portraits (${rootImgs.length})`, relPath: 'image-dir:Images', size: rootImgs.length })
    }
    for (const e of readdirSync(imagesDir, { withFileTypes: true })) {
      if (!e.isDirectory()) continue
      const abs = join(imagesDir, e.name)
      const count = readdirSync(abs).filter((f) => /\.(jpe?g|png|webp)$/i.test(f)).length
      if (count > 0) {
        const rel = relative(vaultPath, abs).replace(/\\/g, '/')
        imgEntries.push({ name: `${e.name} (${count})`, relPath: `image-dir:${rel}`, size: count })
      }
    }
    if (imgEntries.length > 0) {
      imgEntries.sort((a, b) => a.name.localeCompare(b.name))
      out.push({ section: 'Images', files: imgEntries })
    }
  }

  out.sort((a, b) => {
    if (a.section === 'Characters') return -1
    if (b.section === 'Characters') return 1
    return a.section.localeCompare(b.section)
  })
  return out
}

const MAX_MANGA_PAGES = 120
const MAX_MANGA_PAGE_BYTES = 12 * 1024 * 1024
const MAX_MANGA_TOTAL_BYTES = 80 * 1024 * 1024

export function readMangaChapterPages(
  vaultPath: string,
  relDir: string,
): { ok: boolean; pages?: { name: string; dataUrl: string }[]; error?: string } {
  const cleanRel = relDir.replace(/^(?:manga-dir|image-dir):/, '')
  const base = resolve(vaultPath)
  const target = resolve(base, cleanRel)
  if (!target.startsWith(base + sep) || !existsSync(target)) {
    return { ok: false, error: 'Manga chapter folder not found.' }
  }
  try {
    const mimeMap: Record<string, string> = {
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.png': 'image/png',
      '.webp': 'image/webp',
    }
    const imgs = readdirSync(target)
      .filter((f) => /\.(jpe?g|png|webp)$/i.test(f))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
      .slice(0, MAX_MANGA_PAGES)
    const pages: { name: string; dataUrl: string }[] = []
    let totalBytes = 0
    for (const name of imgs) {
      const fullPath = join(target, name)
      let sz = 0
      try {
        sz = statSync(fullPath).size
      } catch {
        continue
      }
      if (sz <= 0 || sz > MAX_MANGA_PAGE_BYTES) continue
      if (totalBytes + sz > MAX_MANGA_TOTAL_BYTES) break
      const ext = extname(name).toLowerCase()
      const buf = readFileSync(fullPath)
      totalBytes += buf.length
      pages.push({ name, dataUrl: `data:${mimeMap[ext] || 'image/jpeg'};base64,${buf.toString('base64')}` })
    }
    return { ok: true, pages }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

const MAX_EPUB_FILE_BYTES = 50 * 1024 * 1024
const MAX_ZIP_ENTRIES = 1000
const MAX_ZIP_ENTRY_BYTES = 5 * 1024 * 1024
const MAX_ZIP_TOTAL_BYTES = 100 * 1024 * 1024

// Pure-Node zero-dependency ZIP reader for .epub Light Novel import (works on Linux, macOS, Windows)
function readZipEntries(buf: Buffer): Map<string, Buffer> {
  const entries = new Map<string, Buffer>()
  if (buf.length < 22) return entries
  let eocd = -1
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65558); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i
      break
    }
  }
  if (eocd === -1) return entries
  const cdSize = buf.readUInt32LE(eocd + 12)
  const cdOffset = buf.readUInt32LE(eocd + 16)
  if (cdOffset + cdSize > buf.length) return entries
  let ptr = cdOffset
  const end = cdOffset + cdSize
  let totalBytes = 0
  let count = 0
  while (ptr + 46 <= end && count < MAX_ZIP_ENTRIES && buf.readUInt32LE(ptr) === 0x02014b50) {
    const method = buf.readUInt16LE(ptr + 10)
    const compSize = buf.readUInt32LE(ptr + 20)
    const nameLen = buf.readUInt16LE(ptr + 28)
    const extraLen = buf.readUInt16LE(ptr + 30)
    const commentLen = buf.readUInt16LE(ptr + 32)
    const localOffset = buf.readUInt32LE(ptr + 42)
    if (ptr + 46 + nameLen > buf.length) break
    const name = buf.subarray(ptr + 46, ptr + 46 + nameLen).toString('utf8')
    ptr += 46 + nameLen + extraLen + commentLen
    if (name.endsWith('/') || localOffset + 30 > buf.length) continue
    if (buf.readUInt32LE(localOffset) !== 0x04034b50) continue
    const lNameLen = buf.readUInt16LE(localOffset + 26)
    const lExtraLen = buf.readUInt16LE(localOffset + 28)
    const dataStart = localOffset + 30 + lNameLen + lExtraLen
    if (dataStart < 0 || dataStart + compSize > buf.length) continue
    const slice = buf.subarray(dataStart, dataStart + compSize)
    try {
      let data: Buffer | null = null
      if (method === 0) {
        if (slice.length > MAX_ZIP_ENTRY_BYTES) continue
        data = slice
      } else if (method === 8) {
        data = inflateRawSync(slice, { maxOutputLength: MAX_ZIP_ENTRY_BYTES })
      }
      if (!data) continue
      if (totalBytes + data.length > MAX_ZIP_TOTAL_BYTES) break
      totalBytes += data.length
      entries.set(name, data)
      count++
    } catch {}
  }
  return entries
}

export function importEpubToVault(
  vaultPath: string,
  epubPath: string,
): { ok: boolean; imported: number; error?: string } {
  try {
    if (!existsSync(epubPath)) return { ok: false, imported: 0, error: 'EPUB file not found.' }
    const fileSize = statSync(epubPath).size
    if (fileSize <= 0 || fileSize > MAX_EPUB_FILE_BYTES) {
      return { ok: false, imported: 0, error: 'EPUB file exceeds 50 MB limit.' }
    }
    const entries = readZipEntries(readFileSync(epubPath))
    const htmlFiles = [...entries.entries()]
      .filter(([name]) => /\.(xhtml|html|htm)$/i.test(name) && !/(toc|nav|cover|copyright|titlepage)/i.test(basename(name)))
      .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))
    if (htmlFiles.length === 0) {
      return { ok: false, imported: 0, error: 'No readable chapters found inside EPUB.' }
    }
    const novelDir = join(vaultPath, 'Novel')
    mkdirSync(novelDir, { recursive: true })
    let imported = 0
    for (const [, data] of htmlFiles) {
      const html = data.toString('utf8')
      const hTitle =
        html.match(/<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/i)?.[1] ||
        html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ||
        `Chapter ${imported + 1}`
      const cleanTitle = decodeHtmlEntities(hTitle.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim())
      const bodyMatch = html.match(/<body[^>]*>([\s\S]*?)<\/body>/i)?.[1] || html
      const paras = [...bodyMatch.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)]
        .map((m) => decodeHtmlEntities(m[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()))
        .filter((p) => p.length > 0)
      if (paras.length < 2) continue
      imported++
      const pad = String(imported).padStart(4, '0')
      const short = sanitizeFilename(cleanTitle).slice(0, 72)
      const fname = `Chapter ${pad}${short ? ` - ${short}` : ''}.md`
      const md = `# ${cleanTitle}\n\n${paras.join('\n\n')}\n`
      writeFileSync(join(novelDir, fname), md, 'utf8')
    }
    return { ok: true, imported }
  } catch (e) {
    return { ok: false, imported: 0, error: e instanceof Error ? e.message : String(e) }
  }
}

export function readVaultFile(vaultPath: string, relPath: string): { ok: boolean; content?: string; error?: string } {
  const base = resolve(vaultPath)
  const target = resolve(base, relPath)
  if (!target.startsWith(base + sep)) {
    return { ok: false, error: 'Path escapes vault directory.' }
  }
  if (!existsSync(target)) return { ok: false, error: 'File not found.' }
  try {
    return { ok: true, content: readFileSync(target, 'utf8') }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

export function searchVaultFiles(
  vaultPath: string,
  query: string,
  limit = 25,
): { relPath: string; section: string; name: string; snippet: string }[] {
  const q = query.trim().toLowerCase()
  if (!q) return []
  const sections = listVaultFiles(vaultPath)
  const hits: { relPath: string; section: string; name: string; snippet: string; score: number }[] = []

  for (const sec of sections) {
    if (hits.length >= limit * 2) break
    for (const f of sec.files) {
      const nameHit = f.name.toLowerCase().includes(q)
      const read = readVaultFile(vaultPath, f.relPath)
      if (!read.ok || !read.content) continue
      const lower = read.content.toLowerCase()
      const idx = lower.indexOf(q)
      if (!nameHit && idx === -1) continue
      const pos = idx >= 0 ? idx : 0
      const start = Math.max(0, pos - 70)
      const end = Math.min(read.content.length, pos + 150)
      const snippet = read.content.slice(start, end).replace(/\s+/g, ' ').trim()
      hits.push({
        relPath: f.relPath,
        section: sec.section,
        name: basename(f.name, '.md').replace(/\.txt$/i, ''),
        snippet,
        score: nameHit ? 2 : 1,
      })
      if (hits.length >= limit * 2) break
    }
  }
  return hits
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ score: _, ...rest }) => rest)
}

const TOP_LEVEL_VAULT_SECTIONS = new Set(['Novel', 'Manga', 'Subtitles', 'Images'])

export function deleteVaultSections(
  vaultPath: string,
  sections: string[],
): { ok: boolean; deleted: string[]; error?: string } {
  const cleanVault = String(vaultPath || '').trim()
  if (!cleanVault || !existsSync(cleanVault)) {
    return { ok: false, deleted: [], error: 'Vault directory not found.' }
  }
  const base = resolve(cleanVault)
  const wikiBase = resolve(base, 'Wiki')
  const deleted: string[] = []
  const deletedSet = new Set<string>()

  for (const raw of sections) {
    const sec = String(raw || '').trim()
    if (!sec || sec === '.' || sec === '..' || /[/\\]/.test(sec)) continue
    const isTop = TOP_LEVEL_VAULT_SECTIONS.has(sec)
    const target = isTop ? resolve(base, sec) : resolve(wikiBase, sec)
    const allowedParent = isTop ? base : wikiBase
    if (!target.startsWith(allowedParent + sep) || target === base || target === wikiBase) continue
    if (!existsSync(target)) continue
    try {
      rmSync(target, { recursive: true, force: true })
      deleted.push(sec)
      deletedSet.add(sec.toLowerCase())
    } catch {}
  }

  if (deleted.length > 0) {
    const manifestPath = join(base, 'manifest.json')
    if (existsSync(manifestPath)) {
      try {
        const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
        if (manifest && typeof manifest === 'object') {
          if (manifest.pages && typeof manifest.pages === 'object') {
            for (const [pageId, entry] of Object.entries(manifest.pages as Record<string, { section?: string }>)) {
              const secName = String(entry?.section || '').toLowerCase()
              if (secName && deletedSet.has(secName)) {
                delete manifest.pages[pageId]
              }
            }
          }
          manifest.updatedAt = new Date().toISOString()
          writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8')
        }
      } catch {}
    }
  }

  return { ok: true, deleted }
}

export function deleteLoregateVault(
  vaultPath: string,
  rootDir?: string,
): { ok: boolean; error?: string } {
  const cleanVault = String(vaultPath || '').trim()
  if (!cleanVault) return { ok: false, error: 'Missing vault path.' }
  const target = resolve(cleanVault)
  if (!existsSync(target)) return { ok: false, error: 'Vault directory not found.' }
  try {
    if (!statSync(target).isDirectory()) return { ok: false, error: 'Target is not a directory.' }
  } catch {
    return { ok: false, error: 'Could not inspect vault directory.' }
  }
  if (!rootDir || !rootDir.trim()) {
    return { ok: false, error: 'Missing Loregate root directory.' }
  }
  const base = resolve(rootDir.trim())
  if (target === base || !target.startsWith(base + sep)) {
    return { ok: false, error: 'Vault path escapes Loregate root directory.' }
  }
  const looksLikeVault =
    existsSync(join(target, 'manifest.json')) ||
    existsSync(join(target, 'Wiki')) ||
    existsSync(join(target, 'Novel')) ||
    existsSync(join(target, 'Manga')) ||
    existsSync(join(target, 'Subtitles')) ||
    existsSync(join(target, 'Images'))
  if (!looksLikeVault) {
    return { ok: false, error: 'Directory does not appear to be a Loregate vault.' }
  }
  try {
    rmSync(target, { recursive: true, force: true })
    return { ok: true }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}
