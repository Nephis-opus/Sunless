import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  createReadStream,
  createWriteStream,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path'
import { app, net } from 'electron'
// @ts-expect-error unzipper ships without bundled TypeScript declarations
import * as unzipper from 'unzipper'
import type {
  ComicDetail,
  ComicDiscoverItem,
  ComicDiscoverPayload,
  ComicDownloadLink,
  ComicDownloadProgress,
  ComicFeed,
  ComicLibraryState,
  ComicProgressEntry,
  ComicSearchPayload,
  DownloadedComicEntry,
} from '../../shared/comic'
import { ensureLoregateMediaServer, registerLocalComicRoot } from './loregate'

const netFetch: typeof fetch = (input, init) =>
  net.fetch(input as Parameters<typeof net.fetch>[0], init as Parameters<typeof net.fetch>[1]) as unknown as Promise<Response>

const GC_BASE = 'https://getcomics.org'
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

const DISCOVER_TTL_MS = 10 * 60 * 1000
const discoverCache = new Map<string, { data: ComicDiscoverPayload; at: number }>()
const detailCache = new Map<string, { data: ComicDetail; at: number }>()
const activeDownloads = new Map<string, AbortController>()

const IMG_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif'])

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
    .replace(/&#8211;|&ndash;/gi, '–')
    .replace(/&#8212;|&mdash;/gi, '—')
    .replace(/&#8217;|&rsquo;/gi, '’')
    .replace(/&#8220;|&ldquo;/gi, '“')
    .replace(/&#8221;|&rdquo;/gi, '”')
}

function stripTags(raw: string): string {
  return decodeEntities(raw.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim())
}

function proxyImgUrl(port: number, url: string, referer = `${GC_BASE}/`): string {
  const p = new URLSearchParams({ url, ref: referer })
  return `http://127.0.0.1:${port}/loregate/img?${p.toString()}`
}

function cleanWpCover(raw: string): string {
  // Strip Jetpack ?fit= / ?resize= query params to fetch original crisp portrait cover
  return decodeEntities(raw).split('?')[0]
}

function idFromUrl(url: string): string {
  return `gc:${createHash('sha1').update(url).digest('hex').slice(0, 12)}`
}

function feedUrlFor(feed: ComicFeed, page: number): string {
  const base =
    feed === 'dc' ? `${GC_BASE}/cat/dc/` :
    feed === 'marvel' ? `${GC_BASE}/cat/marvel/` :
    feed === 'indie' ? `${GC_BASE}/cat/other-comics/` :
    `${GC_BASE}/`
  return page > 1 ? `${base}page/${page}/` : base
}

async function gcFetchHtml(url: string, referer = `${GC_BASE}/`): Promise<string> {
  const res = await netFetch(url, {
    headers: {
      'User-Agent': USER_AGENT,
      Accept: 'text/html,*/*',
      Referer: referer,
    },
    signal: AbortSignal.timeout(18_000),
  })
  if (!res.ok) throw new Error(`GetComics HTTP ${res.status}`)
  return await res.text()
}

function parseArticles(html: string, port: number): ComicDiscoverItem[] {
  const blocks = html.split('<article ').slice(1)
  const items: ComicDiscoverItem[] = []
  const seen = new Set<string>()
  for (const block of blocks) {
    const titleMatch = block.match(/<h1 class="post-title">\s*<a[^>]+href="(https:\/\/getcomics\.org\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/i)
    if (!titleMatch) continue
    const url = titleMatch[1].trim()
    if (seen.has(url)) continue
    seen.add(url)
    const title = stripTags(titleMatch[2])
    const imgMatch = block.match(/<div class="post-header-image">[\s\S]{0,420}?src="(https?:\/\/[^"]+)"/i)
    const rawCover = imgMatch?.[1] ? cleanWpCover(imgMatch[1]) : undefined
    const yearMatch = block.match(/Year\s*:\s*(?:<\/strong>)?\s*([^|<]+)/i)
    const sizeMatch = block.match(/Size\s*:\s*(?:<\/strong>)?\s*([^|<]+)/i)
    const excMatch = block.match(/<p class="post-excerpt">([\s\S]*?)<\/p>/i)
    const catMatch = block.match(/<a[^>]+rel="category tag"[^>]*>([^<]+)<\/a>/i)
    items.push({
      id: idFromUrl(url),
      url,
      title,
      cover: rawCover ? proxyImgUrl(port, rawCover, `${GC_BASE}/`) : undefined,
      year: yearMatch ? stripTags(yearMatch[1]) : undefined,
      size: sizeMatch ? stripTags(sizeMatch[1]) : undefined,
      excerpt: excMatch ? stripTags(excMatch[1]) : undefined,
      category: catMatch ? stripTags(catMatch[1]) : undefined,
    })
  }
  return items
}

function hasNextPage(html: string, curPage: number): boolean {
  const next = curPage + 1
  return /rel="next"/i.test(html) || new RegExp(`/page/${next}/`).test(html)
}

export async function fetchComicDiscover(
  feed: ComicFeed = 'latest',
  force = false,
  page = 1,
): Promise<ComicDiscoverPayload> {
  if (feed === 'downloaded') {
    const lib = loadComicLibrary()
    const items: ComicDiscoverItem[] = Object.values(lib.downloaded)
      .sort((a, b) => (b.downloadedAt || 0) - (a.downloadedAt || 0))
      .map((d) => ({
        id: d.id,
        url: '',
        title: d.title,
        cover: d.cover,
        year: d.year,
        size: d.size,
        category: `${d.pageCount} pages`,
      }))
    return { ok: true, feed, page: 1, hasMore: false, items, updatedAt: Date.now() }
  }

  const p = Math.max(1, Math.floor(Number(page) || 1))
  const key = `${feed}:${p}`
  const hit = discoverCache.get(key)
  if (!force && hit && Date.now() - hit.at < DISCOVER_TTL_MS) return hit.data

  try {
    const [html, port] = await Promise.all([
      gcFetchHtml(feedUrlFor(feed, p)),
      ensureLoregateMediaServer(),
    ])
    const items = parseArticles(html, port)
    const payload: ComicDiscoverPayload = {
      ok: true,
      feed,
      page: p,
      hasMore: hasNextPage(html, p),
      items,
      updatedAt: Date.now(),
    }
    discoverCache.set(key, { data: payload, at: Date.now() })
    return payload
  } catch (err) {
    return {
      ok: false,
      feed,
      page: p,
      hasMore: false,
      items: [],
      updatedAt: Date.now(),
      error: err instanceof Error ? err.message : String(err),
    }
  }
}

export async function searchComics(query: string, page = 1): Promise<ComicSearchPayload> {
  const q = query.trim()
  if (!q) return { items: [], page: 1, hasMore: false }
  const p = Math.max(1, Math.floor(Number(page) || 1))
  const url = p > 1
    ? `${GC_BASE}/page/${p}/?s=${encodeURIComponent(q)}`
    : `${GC_BASE}/?s=${encodeURIComponent(q)}`
  const [html, port] = await Promise.all([
    gcFetchHtml(url),
    ensureLoregateMediaServer(),
  ])
  return {
    items: parseArticles(html, port),
    page: p,
    hasMore: hasNextPage(html, p),
  }
}

export async function fetchComicDetail(item: ComicDiscoverItem): Promise<ComicDetail | null> {
  if (!item?.url || !item.url.startsWith(`${GC_BASE}/`)) return null
  const hit = detailCache.get(item.url)
  if (hit && Date.now() - hit.at < DISCOVER_TTL_MS) return hit.data

  const [html, port] = await Promise.all([
    gcFetchHtml(item.url),
    ensureLoregateMediaServer(),
  ])

  const downloads: ComicDownloadLink[] = []
  const seenDl = new Set<string>()
  const btnRe = /<a[^>]+href="(https?:\/\/[^"]+)"[^>]*class="aio-([^"]+)"[^>]*title="([^"]*)"[^>]*>/gi
  let m: RegExpExecArray | null
  while ((m = btnRe.exec(html)) !== null) {
    const href = decodeEntities(m[1].trim())
    const color = m[2].toLowerCase()
    const label = decodeEntities((m[3] || 'Download').trim())
    if (seenDl.has(href)) continue
    seenDl.add(href)
    // Skip dead Zippyshare links
    if (/zippyshare\.com/i.test(href)) continue
    const isDirect = /aio-red|red/i.test(color) || /download\s*now|main\s*server/i.test(label)
    downloads.push({ label, url: href, direct: isDirect })
  }

  // Fallback mirror order if class appears before href
  const btnRe2 = /<a[^>]+class="aio-([^"]+)"[^>]+href="(https?:\/\/[^"]+)"[^>]*title="([^"]*)"[^>]*>/gi
  while ((m = btnRe2.exec(html)) !== null) {
    const color = m[1].toLowerCase()
    const href = decodeEntities(m[2].trim())
    const label = decodeEntities((m[3] || 'Download').trim())
    if (seenDl.has(href) || /zippyshare\.com/i.test(href)) continue
    seenDl.add(href)
    const isDirect = /aio-red|red/i.test(color) || /download\s*now|main\s*server/i.test(label)
    downloads.push({ label, url: href, direct: isDirect })
  }

  const descMatch = html.match(/<p[^>]*style="text-align:\s*justify;"[^>]*>([\s\S]*?)<\/p>/i)
  const ogImg = html.match(/<meta[^>]+property="og:image"[^>]+content="(https?:\/\/[^"]+)"/i)
  const rawCover = item.cover ? undefined : (ogImg?.[1] ? cleanWpCover(ogImg[1]) : undefined)
  const yearMatch = html.match(/Year\s*:\s*(?:<\/strong>)?\s*([^|<]+)/i)
  const sizeMatch = html.match(/Size\s*:\s*(?:<\/strong>)?\s*([^|<]+)/i)

  const detail: ComicDetail = {
    ...item,
    cover: item.cover || (rawCover ? proxyImgUrl(port, rawCover, `${GC_BASE}/`) : undefined),
    year: item.year || (yearMatch ? stripTags(yearMatch[1]) : undefined),
    size: item.size || (sizeMatch ? stripTags(sizeMatch[1]) : undefined),
    description: descMatch ? stripTags(descMatch[1]) : item.excerpt,
    downloads: downloads.sort((a, b) => Number(b.direct) - Number(a.direct)),
  }
  detailCache.set(item.url, { data: detail, at: Date.now() })
  return detail
}

// ---------------------------------------------------------------------------
// Extraction helpers: .cbz/.zip (unzipper) and .cbr/.rar (7z / 7zz / unrar)
// ---------------------------------------------------------------------------

function naturalSort(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
}

function collectImagesRecursive(rootDir: string, cur = rootDir, acc: string[] = []): string[] {
  if (!existsSync(cur)) return acc
  for (const entry of readdirSync(cur, { withFileTypes: true })) {
    const full = join(cur, entry.name)
    if (entry.isDirectory()) collectImagesRecursive(rootDir, full, acc)
    else if (IMG_EXTS.has(extname(entry.name).toLowerCase())) acc.push(relative(rootDir, full))
  }
  return acc
}

async function extractZipSafe(archivePath: string, outDir: string): Promise<void> {
  mkdirSync(outDir, { recursive: true })
  await new Promise<void>((res, rej) => {
    createReadStream(archivePath)
      .pipe(unzipper.Parse())
      .on('entry', (entry: any) => {
        const entryPath = String(entry.path || '')
        const ext = extname(entryPath).toLowerCase()
        if (entry.type !== 'File' || !IMG_EXTS.has(ext) || entryPath.includes('__MACOSX')) {
          entry.autodrain()
          return
        }
        const safeDest = resolve(outDir, entryPath.replace(/^[/\\]+/, ''))
        if (!safeDest.startsWith(outDir + sep)) {
          entry.autodrain()
          return
        }
        mkdirSync(dirname(safeDest), { recursive: true })
        entry.pipe(createWriteStream(safeDest))
      })
      .on('close', res)
      .on('error', rej)
  })
}

async function extractWith7zOrUnrar(archivePath: string, outDir: string): Promise<void> {
  mkdirSync(outDir, { recursive: true })
  const bins: Array<[string, string[]]> = [
    ['7z', ['x', '-y', `-o${outDir}`, archivePath]],
    ['7zz', ['x', '-y', `-o${outDir}`, archivePath]],
    ['unrar', ['x', '-y', '-idq', archivePath, `${outDir}${sep}`]],
  ]
  let lastErr = 'No archive extractor found (install p7zip / 7z or unrar for .cbr files).'
  for (const [cmd, args] of bins) {
    try {
      const code = await new Promise<number | null>((res, rej) => {
        const proc = spawn(cmd, args, { stdio: 'ignore' })
        proc.on('error', rej)
        proc.on('close', res)
      })
      if (code === 0) return
      lastErr = `${cmd} exited with code ${code}`
    } catch (err: any) {
      if (err?.code !== 'ENOENT') lastErr = err?.message || String(err)
    }
  }
  throw new Error(lastErr)
}

async function extractArchiveAuto(archivePath: string, outDir: string): Promise<string[]> {
  const existing = collectImagesRecursive(outDir).sort(naturalSort)
  if (existing.length) return existing

  const ext = extname(archivePath).toLowerCase()
  if (ext === '.cbr' || ext === '.rar') {
    await extractWith7zOrUnrar(archivePath, outDir)
  } else {
    try {
      await extractZipSafe(archivePath, outDir)
    } catch {
      // Some mislabeled .cbz files are actually RARs — fall back to 7z/unrar
      await extractWith7zOrUnrar(archivePath, outDir)
    }
  }
  const rels = collectImagesRecursive(outDir).sort(naturalSort)
  if (!rels.length) throw new Error('No comic images found inside archive.')
  return rels
}

async function buildLocalPageUrls(token: string, rootDir: string, rels: string[]): Promise<string[]> {
  registerLocalComicRoot(token, rootDir)
  const port = await ensureLoregateMediaServer()
  return rels.map((rel) => {
    const p = new URLSearchParams({ token, file: rel })
    return `http://127.0.0.1:${port}/loregate/local-img?${p.toString()}`
  })
}

export async function openLocalComicFolder(dirPath: string): Promise<{
  ok: boolean
  title: string
  pages: string[]
  error?: string
}> {
  try {
    const abs = resolve(dirPath)
    if (!existsSync(abs)) return { ok: false, title: basename(abs), pages: [], error: 'Folder not found.' }
    const rels = collectImagesRecursive(abs).sort(naturalSort)
    if (!rels.length) return { ok: false, title: basename(abs), pages: [], error: 'No images found in folder.' }
    const token = createHash('sha1').update(abs).digest('hex').slice(0, 16)
    const pages = await buildLocalPageUrls(token, abs, rels)
    return { ok: true, title: basename(abs), pages }
  } catch (err) {
    return { ok: false, title: basename(dirPath), pages: [], error: err instanceof Error ? err.message : String(err) }
  }
}

export async function openLocalComicArchive(filePath: string): Promise<{
  ok: boolean
  title: string
  pages: string[]
  error?: string
}> {
  try {
    const abs = resolve(filePath)
    if (!existsSync(abs)) return { ok: false, title: basename(abs), pages: [], error: 'File not found.' }
    const token = createHash('sha1').update(abs).digest('hex').slice(0, 16)
    const outDir = join(app.getPath('userData'), 'data', 'orbit', 'cbz-cache', token)
    const rels = await extractArchiveAuto(abs, outDir)
    const pages = await buildLocalPageUrls(token, outDir, rels)
    return { ok: true, title: basename(abs, extname(abs)), pages }
  } catch (err) {
    return { ok: false, title: basename(filePath), pages: [], error: err instanceof Error ? err.message : String(err) }
  }
}

// ---------------------------------------------------------------------------
// Direct GetComics Download -> Auto-extract -> Local library
// ---------------------------------------------------------------------------

function comicsCacheDir(): string {
  return join(app.getPath('userData'), 'data', 'orbit', 'comics-downloads')
}

export function cancelComicDownload(id: string): void {
  const ctrl = activeDownloads.get(id)
  if (ctrl) {
    ctrl.abort()
    activeDownloads.delete(id)
  }
}

export async function downloadAndExtractComic(
  item: ComicDiscoverItem,
  dlUrl: string,
  onProgress: (p: ComicDownloadProgress) => void,
): Promise<{ ok: boolean; entry?: DownloadedComicEntry; pages?: string[]; error?: string }> {
  cancelComicDownload(item.id)
  const ctrl = new AbortController()
  activeDownloads.set(item.id, ctrl)

  const token = createHash('sha1').update(item.id).digest('hex').slice(0, 16)
  const dlDir = comicsCacheDir()
  const extractDir = join(dlDir, token)
  mkdirSync(dlDir, { recursive: true })

  let tmpPath = ''
  try {
    onProgress({ id: item.id, status: 'downloading', receivedBytes: 0, totalBytes: 0, percent: 0 })

    const res = await netFetch(dlUrl, {
      headers: {
        'User-Agent': USER_AGENT,
        Referer: item.url || `${GC_BASE}/`,
        Accept: '*/*',
      },
      redirect: 'follow',
      signal: ctrl.signal,
    })
    if (!res.ok) throw new Error(`Download HTTP ${res.status}`)

    const ct = (res.headers.get('content-type') || '').toLowerCase()
    if (ct.includes('text/html')) {
      throw new Error('Link returned a webpage instead of a comic archive — try another mirror.')
    }

    const finalUrl = res.url || dlUrl
    const extMatch = finalUrl.match(/\.(cbz|cbr|zip|rar)(?:\?|$)/i)
    const ext = extMatch ? `.${extMatch[1].toLowerCase()}` : '.cbr'
    const archivePath = join(dlDir, `${token}${ext}`)
    tmpPath = `${archivePath}.part`

    const totalBytes = Number(res.headers.get('content-length') || 0)
    const body = res.body
    if (!body) throw new Error('Empty download stream.')

    const ws = createWriteStream(tmpPath)
    const reader = body.getReader()
    let receivedBytes = 0
    let lastEmit = 0

    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        if (value) {
          receivedBytes += value.byteLength
          ws.write(Buffer.from(value))
          const now = Date.now()
          if (now - lastEmit > 160) {
            lastEmit = now
            onProgress({
              id: item.id,
              status: 'downloading',
              receivedBytes,
              totalBytes,
              percent: totalBytes > 0 ? Math.min(99, Math.round((receivedBytes / totalBytes) * 100)) : 0,
            })
          }
        }
      }
    } finally {
      await new Promise<void>((r) => ws.end(() => r()))
    }

    renameSync(tmpPath, archivePath)
    tmpPath = ''

    onProgress({ id: item.id, status: 'extracting', receivedBytes, totalBytes: totalBytes || receivedBytes, percent: 100 })
    const rels = await extractArchiveAuto(archivePath, extractDir)
    const pages = await buildLocalPageUrls(token, extractDir, rels)

    const sizeMb = `${Math.round((statSync(archivePath).size / (1024 * 1024)) * 10) / 10} MB`
    const entry: DownloadedComicEntry = {
      id: item.id,
      title: item.title,
      cover: item.cover,
      year: item.year,
      size: item.size || sizeMb,
      archivePath,
      extractDir,
      pageCount: pages.length,
      token,
      downloadedAt: Date.now(),
    }
    const lib = loadComicLibrary()
    lib.downloaded[item.id] = entry
    writeComicLibrary(lib)

    onProgress({ id: item.id, status: 'done', receivedBytes, totalBytes: totalBytes || receivedBytes, percent: 100 })
    return { ok: true, entry, pages }
  } catch (err: any) {
    if (tmpPath && existsSync(tmpPath)) {
      try { unlinkSync(tmpPath) } catch {}
    }
    const aborted = err?.name === 'AbortError'
    const msg = aborted ? 'Download canceled' : (err?.message || String(err))
    onProgress({ id: item.id, status: aborted ? 'canceled' : 'error', receivedBytes: 0, totalBytes: 0, percent: 0, error: msg })
    return { ok: false, error: msg }
  } finally {
    if (activeDownloads.get(item.id) === ctrl) activeDownloads.delete(item.id)
  }
}

export async function openDownloadedComic(id: string): Promise<{
  ok: boolean
  title: string
  pages: string[]
  error?: string
}> {
  const lib = loadComicLibrary()
  const entry = lib.downloaded[id]
  if (!entry || !existsSync(entry.extractDir)) {
    return { ok: false, title: entry?.title || '', pages: [], error: 'Downloaded files missing.' }
  }
  const rels = collectImagesRecursive(entry.extractDir).sort(naturalSort)
  if (!rels.length) return { ok: false, title: entry.title, pages: [], error: 'No pages found.' }
  const pages = await buildLocalPageUrls(entry.token, entry.extractDir, rels)
  return { ok: true, title: entry.title, pages }
}

export function deleteDownloadedComic(id: string): ComicLibraryState {
  const lib = loadComicLibrary()
  const entry = lib.downloaded[id]
  if (entry) {
    if (entry.extractDir && existsSync(entry.extractDir)) {
      try { rmSync(entry.extractDir, { recursive: true, force: true }) } catch {}
    }
    if (entry.archivePath && existsSync(entry.archivePath)) {
      try { unlinkSync(entry.archivePath) } catch {}
    }
    delete lib.downloaded[id]
    writeComicLibrary(lib)
  }
  return lib
}

// ---------------------------------------------------------------------------
// Local persistence: data/orbit/comics.json
// ---------------------------------------------------------------------------

function libraryPath(): string {
  return join(app.getPath('userData'), 'data', 'orbit', 'comics.json')
}

function emptyLibrary(): ComicLibraryState {
  return { progress: {}, downloaded: {}, bookmarks: {} }
}

export function loadComicLibrary(): ComicLibraryState {
  const p = libraryPath()
  if (!existsSync(p)) return emptyLibrary()
  try {
    const raw = JSON.parse(readFileSync(p, 'utf8')) as Partial<ComicLibraryState>
    return {
      progress: raw?.progress && typeof raw.progress === 'object' ? raw.progress : {},
      downloaded: raw?.downloaded && typeof raw.downloaded === 'object' ? raw.downloaded : {},
      bookmarks: raw?.bookmarks && typeof raw.bookmarks === 'object' ? raw.bookmarks : {},
    }
  } catch {
    return emptyLibrary()
  }
}

function writeComicLibrary(state: ComicLibraryState): void {
  const p = libraryPath()
  mkdirSync(dirname(p), { recursive: true })
  const tmp = `${p}.tmp`
  writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8')
  renameSync(tmp, p)
}

export function saveComicProgress(
  entry: Omit<ComicProgressEntry, 'updatedAt'>,
): ComicLibraryState {
  const state = loadComicLibrary()
  state.progress[entry.id] = {
    ...entry,
    updatedAt: Date.now(),
  }
  writeComicLibrary(state)
  return state
}

export function removeComicProgress(id: string): ComicLibraryState {
  const state = loadComicLibrary()
  delete state.progress[id]
  writeComicLibrary(state)
  return state
}

export function toggleComicBookmark(item: ComicDiscoverItem): { bookmarked: boolean; state: ComicLibraryState } {
  const state = loadComicLibrary()
  if (state.bookmarks[item.id]) {
    delete state.bookmarks[item.id]
    writeComicLibrary(state)
    return { bookmarked: false, state }
  }
  state.bookmarks[item.id] = {
    ...item,
    addedAt: Date.now(),
  }
  writeComicLibrary(state)
  return { bookmarked: true, state }
}
