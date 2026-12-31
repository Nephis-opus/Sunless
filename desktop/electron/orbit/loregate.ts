import { spawn, type ChildProcess } from 'node:child_process'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { basename, join } from 'node:path'
import { Readable } from 'node:stream'
import { net } from 'electron'

/** Route Loregate HTTP traffic through Electron's Chromium network stack so built-in DoH bypasses ISP DNS blocks. */
const netFetch: typeof fetch = (input, init) => net.fetch(input as Parameters<typeof net.fetch>[0], init as Parameters<typeof net.fetch>[1]) as unknown as Promise<Response>

const HIANIME_BASE = 'https://hianime.fm'
const HSTREAM_BASE = 'https://hstream.moe'
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
const OTAKU_KEY = Buffer.from('otaku-embed-v1', 'utf8')

export type AniSearchResult = {
  id: string
  title: string
  poster?: string
  subCount?: string
  dubCount?: string
  mediaType?: string
}

export type AniEpisodeItem = {
  epId: string
  epNo: string
  title?: string
  isFiller?: boolean
}

export type AniStreamVariant = {
  quality: string
  url: string
}

export type AniSkipSegment = {
  type: 'op' | 'ed'
  start: number
  end: number
}

export type AniResolvedStream = {
  ok: boolean
  animeId: string
  epNo: string
  mode: 'sub' | 'dub'
  quality: string
  variants: AniStreamVariant[]
  hlsProxyUrl?: string
  streamProxyUrl: string
  subtitleProxyUrl?: string
  skipTimes?: AniSkipSegment[]
  referer: string
  malId?: string
  error?: string
}

function decodeEntities(s: string): string {
  return s
    .replace(/&#039;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
}

export function deobfuscateOtakuBlob(b64: string): Record<string, any> | null {
  try {
    const raw = Buffer.from(b64.trim(), 'base64')
    const out = Buffer.allocUnsafe(raw.length)
    for (let i = 0; i < raw.length; i++) {
      out[i] = raw[i] ^ OTAKU_KEY[i % OTAKU_KEY.length]
    }
    return JSON.parse(out.toString('utf8')) as Record<string, any>
  } catch {
    return null
  }
}

async function fetchText(url: string, referer?: string, retries = 1): Promise<string> {
  const headers: Record<string, string> = {
    'User-Agent': USER_AGENT,
    Accept: 'text/html,application/json,*/*',
  }
  if (referer) headers.Referer = referer
  let lastErr: unknown
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await netFetch(url, { headers, signal: AbortSignal.timeout(12_000) })
      const text = await res.text()
      if (/just a moment/i.test(text) && res.status >= 400) {
        throw new Error(`Blocked by Cloudflare (${res.status}) on ${new URL(url).hostname}. Try again or switch network.`)
      }
      if ((res.status === 429 || res.status >= 500) && attempt < retries) {
        await new Promise((r) => setTimeout(r, 400 * (attempt + 1)))
        continue
      }
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} fetching ${url}`)
      }
      return text
    } catch (err) {
      lastErr = err
      const msg = err instanceof Error ? err.message : String(err)
      if (/Cloudflare|HTTP 4\d\d/.test(msg) || attempt >= retries) throw err
      await new Promise((r) => setTimeout(r, 400 * (attempt + 1)))
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(`Failed fetching ${url}`)
}

export async function searchHiAnime(query: string): Promise<AniSearchResult[]> {
  const q = query.trim()
  if (!q) return []
  const html = await fetchText(`${HIANIME_BASE}/search?keyword=${encodeURIComponent(q)}`)
  const mainOnly = html.split('id="main-sidebar"')[0] ?? html
  const flat = mainOnly.replace(/\r?\n/g, ' ')
  const results: AniSearchResult[] = []
  const blocks = flat.split('<div class="flw-item').slice(1)
  for (const block of blocks) {
    const linkMatch = block.match(/<h3 class="film-name">\s*<a href="[^"]*\/([^"/]+)"\s+title="([^"]*)"/)
    if (!linkMatch) continue
    const id = linkMatch[1].trim()
    const title = decodeEntities(linkMatch[2].trim())
    if (!id || !title || results.some((r) => r.id === id)) continue
    const poster =
      block.match(/<img[^>]+class="[^"]*film-poster-img[^"]*"[^>]+(?:data-src|src)="([^"]+)"/i)?.[1] ??
      block.match(/<img[^>]+(?:data-src|src)="([^"]+)"[^>]+class="[^"]*film-poster-img[^"]*"/i)?.[1] ??
      block.match(/<div class="film-poster">[\s\S]*?<img[^>]+(?:data-src|src)="([^"]+)"/i)?.[1]
    const subCount = block.match(/tick-sub[^>]*>[\s\S]*?(\d+)\s*<\/div>/i)?.[1]
    const dubCount = block.match(/tick-dub[^>]*>[\s\S]*?(\d+)\s*<\/div>/i)?.[1]
    const mediaType = block.match(/class="fdi-item"[^>]*>([^<]+)</i)?.[1]?.trim()
    results.push({ id, title, poster, subCount, dubCount, mediaType })
  }
  return results
}

export async function searchHStream(query: string): Promise<AniSearchResult[]> {
  const q = query.trim()
  if (!q) return []
  const html = await fetchText(`${HSTREAM_BASE}/search?search=${encodeURIComponent(q)}`, `${HSTREAM_BASE}/`)
  const linkRe = /<a[^>]+href="(https:\/\/hstream\.moe\/hentai\/([^"?#]+))"[^>]*>([\s\S]*?)<\/a>/gi
  const bySeries = new Map<string, { title: string; poster?: string; eps: Set<string> }>()
  let m: RegExpExecArray | null
  while ((m = linkRe.exec(html)) !== null) {
    const epSlug = m[2].trim()
    const body = m[3]
    const imgMatch = body.match(/<img[^>]+src="([^"]+)"/i)?.[1]
    const rawAlt = body.match(/alt="([^"]+)"/i)?.[1] || ''
    if (!imgMatch && !rawAlt) continue
    const epNumMatch = epSlug.match(/^(.*?)-(\d+)$/)
    const seriesSlug = (epNumMatch ? epNumMatch[1] : epSlug).trim()
    const epNo = epNumMatch ? epNumMatch[2] : '1'
    if (!seriesSlug) continue
    const cleanTitle = decodeEntities(
      rawAlt
        .replace(/\s*-\s*\d+\s*$/, '')
        .trim(),
    ) || seriesSlug.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
    const poster = imgMatch
      ? imgMatch.startsWith('http')
        ? imgMatch
        : `${HSTREAM_BASE}${imgMatch.startsWith('/') ? '' : '/'}${imgMatch}`
      : undefined
    const existing = bySeries.get(seriesSlug)
    if (existing) {
      existing.eps.add(epNo)
      if (!existing.poster && poster) existing.poster = poster
    } else {
      bySeries.set(seriesSlug, { title: cleanTitle, poster, eps: new Set([epNo]) })
    }
  }
  return [...bySeries.entries()].map(([slug, info]) => ({
    id: `hstream:${slug}`,
    title: info.title,
    poster: info.poster,
    subCount: String(info.eps.size),
  }))
}

export async function fetchHStreamEpisodes(animeId: string): Promise<AniEpisodeItem[]> {
  const seriesSlug = animeId.replace(/^hstream:/, '').trim()
  if (!seriesSlug) return []
  const searchWords = seriesSlug.replace(/-/g, ' ')
  const html = await fetchText(`${HSTREAM_BASE}/search?search=${encodeURIComponent(searchWords)}`, `${HSTREAM_BASE}/`)
  const linkRe = /<a[^>]+href="(https:\/\/hstream\.moe\/hentai\/([^"?#]+))"[^>]*>([\s\S]*?)<\/a>/gi
  const map = new Map<string, AniEpisodeItem>()
  let m: RegExpExecArray | null
  while ((m = linkRe.exec(html)) !== null) {
    const epSlug = m[2].trim()
    const epNumMatch = epSlug.match(/^(.*?)-(\d+)$/)
    const slugBase = epNumMatch ? epNumMatch[1] : epSlug
    if (slugBase !== seriesSlug) continue
    const epNo = epNumMatch ? epNumMatch[2] : '1'
    if (map.has(epNo)) continue
    const rawAlt = m[3].match(/alt="([^"]+)"/i)?.[1]
    map.set(epNo, {
      epId: epSlug,
      epNo,
      title: rawAlt ? decodeEntities(rawAlt.trim()) : `Episode ${epNo}`,
    })
  }
  if (map.size === 0) {
    map.set('1', { epId: `${seriesSlug}-1`, epNo: '1', title: 'Episode 1' })
  }
  return [...map.values()].sort((a, b) => (parseInt(a.epNo, 10) || 0) - (parseInt(b.epNo, 10) || 0))
}

export async function resolveHStreamStream(params: {
  animeId: string
  epNo: string
  epId?: string
}): Promise<AniResolvedStream> {
  const seriesSlug = params.animeId.replace(/^hstream:/, '').trim()
  const epSlug = (params.epId || `${seriesSlug}-${params.epNo}`).trim()
  const pageUrl = `${HSTREAM_BASE}/hentai/${encodeURIComponent(epSlug)}`
  const epRes = await netFetch(pageUrl, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,*/*' },
    signal: AbortSignal.timeout(12_000),
  })
  if (!epRes.ok) {
    return {
      ok: false,
      animeId: params.animeId,
      epNo: params.epNo,
      mode: 'sub',
      quality: '720p',
      variants: [],
      streamProxyUrl: '',
      referer: pageUrl,
      error: `HStream page HTTP ${epRes.status}`,
    }
  }
  const cookies = typeof epRes.headers.getSetCookie === 'function' ? epRes.headers.getSetCookie() : []
  const xsrfRaw = cookies.find((c) => c.startsWith('XSRF-TOKEN='))?.split(';')[0]
  const html = await epRes.text()
  const eId = html.match(/id="e_id"[^>]*value="([^"]+)"/i)?.[1]
  if (!eId || !xsrfRaw) {
    return {
      ok: false,
      animeId: params.animeId,
      epNo: params.epNo,
      mode: 'sub',
      quality: '720p',
      variants: [],
      streamProxyUrl: '',
      referer: pageUrl,
      error: 'Could not locate HStream episode token.',
    }
  }

  const apiRes = await netFetch(`${HSTREAM_BASE}/player/api`, {
    method: 'POST',
    headers: {
      'User-Agent': USER_AGENT,
      'Content-Type': 'application/json',
      'X-XSRF-TOKEN': decodeURIComponent(xsrfRaw.slice('XSRF-TOKEN='.length)),
      Cookie: cookies.map((c) => c.split(';')[0]).join('; '),
      Referer: pageUrl,
      Origin: HSTREAM_BASE,
    },
    body: JSON.stringify({ episode_id: eId }),
    signal: AbortSignal.timeout(12_000),
  })
  if (!apiRes.ok) {
    return {
      ok: false,
      animeId: params.animeId,
      epNo: params.epNo,
      mode: 'sub',
      quality: '720p',
      variants: [],
      streamProxyUrl: '',
      referer: pageUrl,
      error: `HStream player API HTTP ${apiRes.status}`,
    }
  }
  const data = (await apiRes.json()) as {
    stream_url?: string
    stream_domains?: string[]
    asia_stream_domains?: string[]
  }
  const domain = data.stream_domains?.[0] || data.asia_stream_domains?.[0]
  const streamPath = data.stream_url?.replace(/^\/+/, '')
  if (!domain || !streamPath) {
    return {
      ok: false,
      animeId: params.animeId,
      epNo: params.epNo,
      mode: 'sub',
      quality: '720p',
      variants: [],
      streamProxyUrl: '',
      referer: pageUrl,
      error: 'No stream mirror returned by HStream.',
    }
  }

  const base = `${domain.replace(/\/+$/, '')}/${streamPath}`
  const mp4Url = `${base}/x264.720p.mp4`
  const vttUrl = `${base}/eng.vtt`
  const port = await ensureLoregateMediaServer()
  const streamProxyUrl = `http://127.0.0.1:${port}/loregate/mp4?url=${encodeURIComponent(mp4Url)}&ref=${encodeURIComponent(`${HSTREAM_BASE}/`)}`
  const subtitleProxyUrl = `http://127.0.0.1:${port}/loregate/sub?url=${encodeURIComponent(vttUrl)}&ref=${encodeURIComponent(`${HSTREAM_BASE}/`)}`

  return {
    ok: true,
    animeId: params.animeId,
    epNo: params.epNo,
    mode: 'sub',
    quality: '720p',
    variants: [{ quality: '720p', url: mp4Url }],
    streamProxyUrl,
    subtitleProxyUrl,
    skipTimes: [],
    referer: `${HSTREAM_BASE}/`,
  }
}

export async function fetchHiAnimeEpisodes(animeId: string): Promise<AniEpisodeItem[]> {
  const cleanId = animeId.trim()
  if (!cleanId) return []
  if (cleanId.startsWith('hstream:')) return fetchHStreamEpisodes(cleanId)
  const numPart = cleanId.includes('-') ? cleanId.split('-').pop()! : cleanId
  const raw = await fetchText(`${HIANIME_BASE}/api/theme/episode/list/${encodeURIComponent(numPart)}`)
  const unescaped = raw.replace(/\\\//g, '/').replace(/\\"/g, '"')
  const items: AniEpisodeItem[] = []
  const chunkRe = /ep-item[\s\S]*?(?=ep-item|$)/g
  let m: RegExpExecArray | null
  while ((m = chunkRe.exec(unescaped)) !== null) {
    const chunk = m[0]
    const epNo = chunk.match(/data-number="([^"]+)"/)?.[1]
    const epId = chunk.match(/data-id="([0-9]+)"/)?.[1]
    const rawTitle = chunk.match(/title="([^"]+)"/)?.[1]
    const title = rawTitle ? decodeEntities(rawTitle.trim()) : undefined
    const isFiller = /ssl-item-filler/i.test(chunk)
    if (epNo && epId && chunk.includes(`/watch/${cleanId}?ep=`)) {
      if (!items.some((x) => x.epNo === epNo)) {
        items.push({ epId, epNo, title, ...(isFiller ? { isFiller: true } : {}) })
      }
    }
  }
  return items
}

export async function resolveHiAnimeStream(params: {
  animeId: string
  epNo: string
  epId?: string
  mode?: 'sub' | 'dub'
  quality?: string
}): Promise<AniResolvedStream> {
  if (params.animeId.trim().startsWith('hstream:')) {
    return resolveHStreamStream(params)
  }
  const mode: 'sub' | 'dub' = params.mode === 'dub' ? 'dub' : 'sub'
  const requestedQuality = (params.quality || 'best').trim().toLowerCase()
  const episodes = params.epId
    ? [{ epId: params.epId, epNo: params.epNo }]
    : await fetchHiAnimeEpisodes(params.animeId)
  const target = episodes.find((e) => e.epNo === String(params.epNo).trim())
  if (!target) {
    return {
      ok: false,
      animeId: params.animeId,
      epNo: params.epNo,
      mode,
      quality: requestedQuality,
      variants: [],
      streamProxyUrl: '',
      referer: '',
      error: `Episode ${params.epNo} not found.`,
    }
  }

  const serversRaw = await fetchText(`${HIANIME_BASE}/api/theme/episode/servers?episodeId=${encodeURIComponent(target.epId)}`)
  const serversClean = serversRaw.replace(/\\"/g, '"').replace(/\\\//g, '/')
  const blockRe = /server-item[\s\S]*?(?=server-item|$)/g
  const candidates: { name: string; url: string }[] = []
  let bm: RegExpExecArray | null
  while ((bm = blockRe.exec(serversClean)) !== null) {
    const b = bm[0]
    if (!b.includes(`data-type="${mode}"`)) continue
    const hash = b.match(/data-hash="([^"]+)"/)?.[1]
    if (!hash) continue
    const name = b.match(/data-server-name="([^"]+)"/)?.[1] || ''
    const url = Buffer.from(hash, 'base64').toString('utf8').trim()
    if (!url || !/^https?:\/\//i.test(url)) continue
    if (/zoko/i.test(name) || /zokoanime/i.test(url)) {
      candidates.push({ name: name || 'ZokoAnime', url })
    }
  }
  // Prefer primary ZokoAnime before backup ZokoStream / mirrors.
  candidates.sort((a, b) => {
    const score = (c: { name: string; url: string }) =>
      c.name === 'ZokoAnime' && !c.url.includes('backup') ? 0 : c.name === 'ZokoStream' ? 1 : 2
    return score(a) - score(b)
  })

  if (candidates.length === 0) {
    return {
      ok: false,
      animeId: params.animeId,
      epNo: params.epNo,
      mode,
      quality: requestedQuality,
      variants: [],
      streamProxyUrl: '',
      referer: '',
      error: `No compatible ${mode} source found for episode ${params.epNo}.${mode === 'dub' ? ' Try Sub.' : ''}`,
    }
  }

  let refr = HIANIME_BASE + '/'
  let malId: string | undefined
  let config: Record<string, any> | null = null
  let masterUrl = ''
  let playlist = ''
  let lastErr = 'Could not extract embed config.'

  for (const cand of candidates) {
    const candRef = cand.url.match(/^(https?:\/\/[^/]+)/)?.[1]
      ? `${cand.url.match(/^(https?:\/\/[^/]+)/)![1]}/`
      : HIANIME_BASE + '/'
    try {
      const embedHtml = await fetchText(cand.url, HIANIME_BASE + '/')
      const blob = embedHtml.match(/window\.__P="([^"]+)"/)?.[1]
      if (!blob) {
        lastErr = `${cand.name}: embed config not found.`
        continue
      }
      const parsed = deobfuscateOtakuBlob(blob)
      const primarySrc = typeof parsed?.src === 'string' ? parsed.src.trim() : ''
      const backupSrc = typeof parsed?.backup_src === 'string' ? parsed.backup_src.trim() : ''
      const srcCandidates: string[] = []
      if (primarySrc) srcCandidates.push(primarySrc)
      if (backupSrc && backupSrc !== primarySrc) srcCandidates.push(backupSrc)
      // Also synthesize edge-host alternates when `edges.known` is present.
      const knownHosts = Array.isArray(parsed?.edges?.known) ? (parsed.edges.known as unknown[]) : []
      if (primarySrc && knownHosts.length > 0) {
        try {
          const u = new URL(primarySrc)
          for (const h of knownHosts) {
            if (typeof h !== 'string' || !/^https?:\/\//i.test(h)) continue
            const alt = `${h.replace(/\/+$/, '')}${u.pathname}${u.search}`
            if (!srcCandidates.includes(alt)) srcCandidates.push(alt)
          }
        } catch {}
      }
      if (srcCandidates.length === 0) {
        lastErr = `${cand.name}: no HLS playlist in embed config.`
        continue
      }

      for (const srcUrl of srcCandidates) {
        try {
          const text = await fetchText(srcUrl, candRef)
          if (text.includes('#EXTM3U')) {
            refr = candRef
            malId = cand.url.match(/\/mal\/([0-9]+)\//)?.[1]
            config = parsed
            masterUrl = srcUrl
            playlist = text
            break
          }
          lastErr = `${cand.name}: upstream returned invalid playlist.`
        } catch (err) {
          lastErr = err instanceof Error ? err.message : String(err)
        }
      }
      if (playlist) break
    } catch (err) {
      lastErr = err instanceof Error ? err.message : String(err)
    }
  }

  if (!config || !masterUrl || !playlist) {
    return {
      ok: false,
      animeId: params.animeId,
      epNo: params.epNo,
      mode,
      quality: requestedQuality,
      variants: [],
      streamProxyUrl: '',
      referer: refr,
      error: lastErr || 'No working stream source found for this episode.',
    }
  }

  const subs = Array.isArray(config?.subtitles) ? config.subtitles : []
  const defaultSub =
    subs.find((s: any) => s?.default === true && typeof s?.src === 'string')?.src ??
    subs.find((s: any) => typeof s?.src === 'string')?.src ??
    ''

  const masterBase = masterUrl.slice(0, masterUrl.lastIndexOf('/') + 1)
  const lines = playlist.split(/\r?\n/)
  const variants: AniStreamVariant[] = []
  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i]
    if (ln.startsWith('#EXT-X-STREAM-INF')) {
      const resMatch = ln.match(/RESOLUTION=\d+x(\d+)/i)
      const q = resMatch ? `${resMatch[1]}p` : 'auto'
      const next = (lines[i + 1] || '').trim()
      if (next && !next.startsWith('#')) {
        const fullUrl = /^https?:\/\//i.test(next) ? next : `${masterBase}${next}`
        variants.push({ quality: q, url: fullUrl })
      }
    }
  }
  variants.sort((a, b) => (parseInt(b.quality, 10) || 0) - (parseInt(a.quality, 10) || 0))

  let chosen = variants[0] ?? { quality: 'auto', url: masterUrl }
  if (requestedQuality === 'worst' && variants.length) {
    chosen = variants[variants.length - 1]
  } else if (requestedQuality !== 'best' && requestedQuality !== 'auto') {
    const hit = variants.find((v) => v.quality.toLowerCase().includes(requestedQuality))
    if (hit) chosen = hit
  }

  const port = await ensureLoregateMediaServer()
  const hlsProxyUrl = `http://127.0.0.1:${port}/loregate/hls?url=${encodeURIComponent(chosen.url)}&ref=${encodeURIComponent(refr)}`
  const streamProxyUrl = `http://127.0.0.1:${port}/loregate/stream?url=${encodeURIComponent(chosen.url)}&ref=${encodeURIComponent(refr)}`
  const subtitleProxyUrl = defaultSub
    ? `http://127.0.0.1:${port}/loregate/sub?url=${encodeURIComponent(defaultSub)}&ref=${encodeURIComponent(refr)}`
    : undefined

  // Best-effort AniSkip OP/ED markers for yellow timeline highlights
  let skipTimes: AniSkipSegment[] = []
  if (malId && /^\d+$/.test(params.epNo)) {
    try {
      const skipRes = await netFetch(
        `https://api.aniskip.com/v2/skip-times/${malId}/${params.epNo}?types=op&types=ed&episodeLength=0`,
        { signal: AbortSignal.timeout(2500) },
      )
      if (skipRes.ok) {
        const j = (await skipRes.json()) as {
          found?: boolean
          results?: { skipType?: string; interval?: { startTime?: number; endTime?: number } }[]
        }
        if (j?.found && Array.isArray(j.results)) {
          skipTimes = j.results
            .filter(
              (r) =>
                (r.skipType === 'op' || r.skipType === 'ed') &&
                typeof r.interval?.startTime === 'number' &&
                typeof r.interval?.endTime === 'number',
            )
            .map((r) => ({
              type: r.skipType as 'op' | 'ed',
              start: r.interval!.startTime!,
              end: r.interval!.endTime!,
            }))
        }
      }
    } catch {}
  }

  return {
    ok: true,
    animeId: params.animeId,
    epNo: params.epNo,
    mode,
    quality: chosen.quality,
    variants,
    hlsProxyUrl,
    streamProxyUrl,
    subtitleProxyUrl,
    skipTimes,
    referer: refr,
    malId,
  }
}

let mediaServer: Server | null = null
let mediaPort = 0

const MAX_SEG_BYTES = 32 * 1024 * 1024
const MAX_FFMPEG_STREAMS = 2
let activeFfmpegStreams = 0

function isAllowedLocalOrigin(origin?: string): boolean {
  if (!origin) return true
  if (origin === 'null' || origin.startsWith('file://')) return true
  try {
    const u = new URL(origin)
    return u.hostname === '127.0.0.1' || u.hostname === 'localhost' || u.hostname === '[::1]'
  } catch {
    return false
  }
}

function safeHeaderVal(raw: string): string {
  return String(raw || '').replace(/[\r\n\0]+/g, ' ').trim()
}

function isSafePublicMediaUrl(raw: string): boolean {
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

function corsHeadersFor(origin?: string): Record<string, string> {
  const allow = origin && isAllowedLocalOrigin(origin) ? origin : 'http://127.0.0.1'
  return {
    'Access-Control-Allow-Origin': allow,
    'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
    'Access-Control-Allow-Headers': 'Range, Content-Type',
    'Cross-Origin-Resource-Policy': 'cross-origin',
    Vary: 'Origin',
  }
}

export function closeLoregateMediaServer() {
  if (mediaServer) {
    try {
      mediaServer.close()
    } catch {}
    mediaServer = null
    mediaPort = 0
  }
}

export function downloadLoregateEpisode(
  opts: { url: string; referer?: string; filename: string },
  cwd: string,
  onEvent: (kind: 'out' | 'err' | 'exit', text: string, code?: number | null) => void,
): { ok: boolean; error?: string; filePath?: string } {
  const targetUrl = String(opts?.url || '').trim()
  if (!isSafePublicMediaUrl(targetUrl)) {
    return { ok: false, error: 'Refusing invalid or private download URL.' }
  }
  const safeBase = basename(String(opts?.filename || 'episode.mp4')).replace(/[^a-zA-Z0-9._-]+/g, '_') || 'episode.mp4'
  const outName = safeBase.endsWith('.mp4') ? safeBase : `${safeBase}.mp4`
  const outPath = join(cwd, outName)
  const cleanRef = safeHeaderVal(opts?.referer || `${HIANIME_BASE}/`)
  const hdrs = `Referer: ${cleanRef}\r\nUser-Agent: ${USER_AGENT}\r\n`
  const ffArgs = [
    '-y',
    '-headers', hdrs,
    '-i', targetUrl,
    '-c', 'copy',
    '-bsf:a', 'aac_adtstoasc',
    outPath,
  ]
  const child = spawn('ffmpeg', ffArgs, { shell: false, cwd, stdio: ['ignore', 'pipe', 'pipe'] })
  child.stdout?.on('data', (chunk) => onEvent('out', String(chunk)))
  child.stderr?.on('data', (chunk) => onEvent('err', String(chunk)))
  child.on('error', (err) => {
    const msg = (err as NodeJS.ErrnoException)?.code === 'ENOENT'
      ? 'ffmpeg is not installed on this system (required for episode downloads).'
      : `Download failed: ${err.message}`
    onEvent('err', msg)
    onEvent('exit', '', 1)
  })
  child.on('close', (code) => {
    onEvent('exit', '', code ?? 0)
  })
  return { ok: true, filePath: outPath }
}

export async function ensureLoregateMediaServer(): Promise<number> {
  if (mediaServer && mediaPort > 0) return mediaPort
  mediaServer = createServer(async (req, res) => {
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined
    const cors = corsHeadersFor(origin)
    try {
      if (!isAllowedLocalOrigin(origin)) {
        res.writeHead(403)
        res.end('Forbidden origin')
        return
      }
      if (req.method === 'OPTIONS') {
        res.writeHead(204, cors)
        res.end()
        return
      }
      const u = new URL(req.url || '/', 'http://127.0.0.1')
      const targetUrl = u.searchParams.get('url') || ''
      const ref = safeHeaderVal(u.searchParams.get('ref') || `${HIANIME_BASE}/`)
      if (!targetUrl || !isSafePublicMediaUrl(targetUrl)) {
        res.writeHead(400, cors)
        res.end('Bad or disallowed URL')
        return
      }

      if (u.pathname === '/loregate/hls') {
        const playlist = await fetchText(targetUrl, ref)
        const base = targetUrl.slice(0, targetUrl.lastIndexOf('/') + 1)
        const resolveRel = (raw: string) => {
          const clean = raw.trim()
          if (/^https?:\/\//i.test(clean)) return clean
          try {
            return new URL(clean, base).toString()
          } catch {
            return `${base}${clean}`
          }
        }
        const proxyPath = (abs: string) => {
          const route = /\.m3u8(\?|$)/i.test(abs) ? '/loregate/hls' : '/loregate/seg'
          return `http://127.0.0.1:${mediaPort}${route}?url=${encodeURIComponent(abs)}&ref=${encodeURIComponent(ref)}`
        }
        const rewritten = playlist
          .split(/\r?\n/)
          .map((ln) => {
            const trimmed = ln.trim()
            if (!trimmed) return ln
            if (trimmed.startsWith('#')) {
              return ln.replace(/URI="([^"]+)"/g, (_, uri: string) => `URI="${proxyPath(resolveRel(uri))}"`)
            }
            return proxyPath(resolveRel(trimmed))
          })
          .join('\n')
        res.writeHead(200, {
          ...cors,
          'Content-Type': 'application/vnd.apple.mpegurl',
          'Cache-Control': 'no-store',
        })
        res.end(rewritten)
        return
      }

      if (u.pathname === '/loregate/seg') {
        let upstream: Response | null = null
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            const resTry = await netFetch(targetUrl, {
              headers: { 'User-Agent': USER_AGENT, Referer: ref },
              signal: AbortSignal.timeout(20_000),
            })
            if ((resTry.status === 429 || resTry.status >= 500) && attempt === 0) {
              await new Promise((r) => setTimeout(r, 350))
              continue
            }
            upstream = resTry
            break
          } catch (err) {
            if (attempt === 1) throw err
            await new Promise((r) => setTimeout(r, 350))
          }
        }
        if (!upstream || !upstream.ok) {
          res.writeHead(upstream?.status ?? 502, cors)
          res.end()
          return
        }
        const cl = Number(upstream.headers.get('content-length') || 0)
        if (cl > MAX_SEG_BYTES) {
          res.writeHead(413, cors)
          res.end('Segment too large')
          return
        }
        const buf = Buffer.from(await upstream.arrayBuffer())
        if (buf.length > MAX_SEG_BYTES) {
          res.writeHead(413, cors)
          res.end('Segment too large')
          return
        }
        res.writeHead(200, {
          ...cors,
          'Content-Type': 'video/mp2t',
          'Content-Length': String(buf.length),
          'Cache-Control': 'public, max-age=300',
        })
        res.end(buf)
        return
      }

      if (u.pathname === '/loregate/mp4') {
        const hdrs: Record<string, string> = { 'User-Agent': USER_AGENT, Referer: ref }
        if (typeof req.headers.range === 'string') hdrs.Range = req.headers.range
        const upstream = await netFetch(targetUrl, {
          headers: hdrs,
          signal: AbortSignal.timeout(30_000),
        })
        if (!upstream.ok && upstream.status !== 206) {
          res.writeHead(upstream.status, cors)
          res.end()
          return
        }
        const outHeaders: Record<string, string> = {
          ...cors,
          'Content-Type': upstream.headers.get('content-type') || 'video/mp4',
          'Accept-Ranges': upstream.headers.get('accept-ranges') || 'bytes',
          'Cache-Control': 'no-store',
        }
        const cl = upstream.headers.get('content-length')
        const cr = upstream.headers.get('content-range')
        if (cl) outHeaders['Content-Length'] = cl
        if (cr) outHeaders['Content-Range'] = cr
        res.writeHead(upstream.status, outHeaders)
        if (upstream.body) {
          const nodeStream = Readable.fromWeb(upstream.body as any)
          req.on('close', () => {
            try { nodeStream.destroy() } catch {}
          })
          nodeStream.pipe(res)
        } else {
          res.end()
        }
        return
      }

      if (u.pathname === '/loregate/sub') {
        const text = await fetchText(targetUrl, ref)
        let vtt = text.trim()
        if (!vtt.startsWith('WEBVTT')) {
          vtt = 'WEBVTT\n\n' + vtt.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2')
        }
        res.writeHead(200, {
          ...cors,
          'Content-Type': 'text/vtt; charset=utf-8',
        })
        res.end(vtt)
        return
      }

      if (u.pathname === '/loregate/stream') {
        if (activeFfmpegStreams >= MAX_FFMPEG_STREAMS) {
          res.writeHead(429, cors)
          res.end('Too many active streams')
          return
        }
        const format = (u.searchParams.get('format') || 'mp4').toLowerCase()
        const hdrs = `Referer: ${ref}\r\nUser-Agent: ${USER_AGENT}\r\n`
        const ffArgs =
          format === 'webm'
            ? [
                '-loglevel', 'error',
                '-headers', hdrs,
                '-i', targetUrl,
                '-c:v', 'libvpx',
                '-deadline', 'realtime',
                '-cpu-used', '8',
                '-b:v', '2M',
                '-c:a', 'libopus',
                '-f', 'webm',
                'pipe:1',
              ]
            : [
                '-loglevel', 'error',
                '-headers', hdrs,
                '-i', targetUrl,
                '-c', 'copy',
                '-bsf:a', 'aac_adtstoasc',
                '-f', 'mp4',
                '-movflags', 'frag_keyframe+empty_moov+default_base_moof',
                'pipe:1',
              ]
        activeFfmpegStreams += 1
        const ff = spawn('ffmpeg', ffArgs, { shell: false, stdio: ['ignore', 'pipe', 'pipe'] })
        ff.stderr?.resume()
        let released = false
        const release = () => {
          if (released) return
          released = true
          activeFfmpegStreams = Math.max(0, activeFfmpegStreams - 1)
          if (!ff.killed) {
            try { ff.kill('SIGKILL') } catch {}
          }
        }
        res.writeHead(200, {
          ...cors,
          'Content-Type': format === 'webm' ? 'video/webm' : 'video/mp4',
          'Cache-Control': 'no-store',
        })
        ff.stdout.pipe(res)
        req.on('close', release)
        res.on('close', release)
        ff.on('exit', release)
        ff.on('error', (err) => {
          release()
          const enoent = (err as NodeJS.ErrnoException)?.code === 'ENOENT'
          if (!res.headersSent) {
            res.writeHead(503, { ...cors, 'Content-Type': 'text/plain; charset=utf-8' })
            res.end(enoent ? 'ffmpeg is not installed on this system.' : 'Fallback stream failed.')
          } else {
            res.end()
          }
        })
        return
      }

      res.writeHead(404, cors)
      res.end('Not found')
    } catch (e) {
      if (!res.headersSent) res.writeHead(502, cors)
      res.end(e instanceof Error ? e.message : 'Proxy error')
    }
  })

  await new Promise<void>((resolve, reject) => {
    mediaServer!.once('error', reject)
    mediaServer!.listen(0, '127.0.0.1', resolve)
  })
  mediaPort = (mediaServer.address() as AddressInfo).port
  return mediaPort
}

const activeShellProcs = new Map<string, ChildProcess>()

export function runLoregateShell(
  runId: string,
  command: string,
  cwd: string,
  onChunk: (kind: 'out' | 'err' | 'exit', text: string, code?: number | null) => void,
): void {
  const prev = activeShellProcs.get(runId)
  if (prev && !prev.killed) {
    try { prev.kill('SIGTERM') } catch {}
  }

  const shellBin = process.platform === 'win32' ? 'cmd.exe' : 'bash'
  const shellArgs = process.platform === 'win32' ? ['/c', command] : ['-lc', command]
  const child = spawn(shellBin, shellArgs, {
    cwd,
    env: { ...process.env, TERM: 'dumb' },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  activeShellProcs.set(runId, child)

  child.stdout?.on('data', (d: Buffer) => onChunk('out', d.toString('utf8')))
  child.stderr?.on('data', (d: Buffer) => onChunk('err', d.toString('utf8')))
  child.on('error', (err) => {
    activeShellProcs.delete(runId)
    onChunk('err', err.message)
    onChunk('exit', '', 1)
  })
  child.on('close', (code) => {
    activeShellProcs.delete(runId)
    onChunk('exit', '', code)
  })
}

export type ReanimeComment = {
  id: string
  author: string
  avatar?: string
  level?: number
  role?: string
  time: string
  content: string
  likes: number
  dislikes: number
  replyCount: number
  isSpoiler?: boolean
}

export type ReanimeCommentsPage = {
  ok: boolean
  slug?: string
  total: number
  hasMore: boolean
  page: number
  comments: ReanimeComment[]
  error?: string
}

const reanimeSlugCache = new Map<string, string>()

function decodeSvelteData(arr: any[], idx: number, depth = 0): any {
  if (depth > 8 || !Array.isArray(arr) || idx < 0 || idx >= arr.length) return undefined
  const val = arr[idx]
  if (val === null || typeof val !== 'object') return val
  if (Array.isArray(val)) {
    return val.map((i) => (typeof i === 'number' ? decodeSvelteData(arr, i, depth + 1) : i))
  }
  const out: Record<string, any> = {}
  for (const [k, v] of Object.entries(val)) {
    out[k] = typeof v === 'number' ? decodeSvelteData(arr, v, depth + 1) : v
  }
  return out
}

function normTitle(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
}

export async function resolveReanimeSlug(animeTitle: string): Promise<string | null> {
  const key = normTitle(animeTitle)
  if (!key) return null
  const cached = reanimeSlugCache.get(key)
  if (cached) return cached

  const url = `https://reanime.cz/search/__data.json?q=${encodeURIComponent(animeTitle.trim())}`
  const res = await netFetch(url, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
    signal: AbortSignal.timeout(10_000),
  })
  if (!res.ok) return null
  const json = (await res.json()) as { nodes?: { data?: any[] }[] }
  const dataArr = json?.nodes?.[1]?.data
  if (!Array.isArray(dataArr) || dataArr.length === 0) return null

  const root = decodeSvelteData(dataArr, 0)
  const items: any[] = Array.isArray(root?.initial?.results) ? root.initial.results : []
  if (!items.length) return null

  const targetWords = new Set(key.split(' ').filter(Boolean))
  let bestSlug = ''
  let bestScore = -1

  for (const it of items) {
    const slug = typeof it?.anime_id === 'string' ? it.anime_id : ''
    if (!slug) continue
    const titles = [it?.title?.english, it?.title?.romaji, it?.title?.native]
      .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
      .map(normTitle)
    let score = 0
    for (const t of titles) {
      if (t === key) score = Math.max(score, 1000)
      else if (t.includes(key) || key.includes(t)) score = Math.max(score, 500 - Math.abs(t.length - key.length))
      else {
        const words = t.split(' ').filter(Boolean)
        const overlap = words.filter((w) => targetWords.has(w)).length
        score = Math.max(score, overlap * 40 - Math.abs(words.length - targetWords.size) * 5)
      }
    }
    if (score > bestScore) {
      bestScore = score
      bestSlug = slug
    }
  }

  const picked = bestSlug || (typeof items[0]?.anime_id === 'string' ? items[0].anime_id : '')
  if (picked) reanimeSlugCache.set(key, picked)
  return picked || null
}

export async function fetchReanimeComments(params: {
  animeTitle: string
  epNo: string
  page?: number
  sort?: 'top' | 'newest' | 'oldest'
  slug?: string
}): Promise<ReanimeCommentsPage> {
  const page = Math.max(1, Number(params.page) || 1)
  const sort = params.sort === 'newest' || params.sort === 'oldest' ? params.sort : 'top'
  const ep = String(params.epNo || '1').trim()
  try {
    const slug = params.slug?.trim() || (await resolveReanimeSlug(params.animeTitle))
    if (!slug) {
      return { ok: true, total: 0, hasMore: false, page, comments: [], error: 'No matching anime found on reanime.cz' }
    }
    const url = `https://reanime.cz/api/v1/anime/comments/${encodeURIComponent(slug)}/${encodeURIComponent(ep)}?page=${page}&sort=${sort}`
    const res = await netFetch(url, {
      headers: { 'User-Agent': USER_AGENT, Referer: `https://reanime.cz/watch/${slug}?ep=${ep}` },
      signal: AbortSignal.timeout(10_000),
    })
    if (!res.ok) {
      return { ok: false, slug, total: 0, hasMore: false, page, comments: [], error: `HTTP ${res.status}` }
    }
    const json = (await res.json()) as {
      comments?: any[]
      total_comments?: number
      total_root_comments?: number
      has_more?: boolean
    }
    const list: ReanimeComment[] = (Array.isArray(json.comments) ? json.comments : []).map((c: any) => ({
      id: String(c.id || Math.random().toString(36).slice(2)),
      author: String(c.author_display_name || c.author || 'Anonymous'),
      avatar: typeof c.authorPfp === 'string' ? c.authorPfp : undefined,
      level: typeof c.author_level === 'number' ? c.author_level : undefined,
      role: typeof c.author_role === 'string' ? c.author_role : undefined,
      time: String(c.time || ''),
      content: String(c.content || ''),
      likes: Number(c.likes ?? c.upvotes ?? 0) || 0,
      dislikes: Number(c.dislikes ?? c.downvotes ?? 0) || 0,
      replyCount: Number(c.reply_count ?? (Array.isArray(c.replies) ? c.replies.length : 0)) || 0,
      isSpoiler: Boolean(c.is_spoiler || c.spoiler),
    }))
    return {
      ok: true,
      slug,
      total: Number(json.total_comments ?? json.total_root_comments ?? list.length) || list.length,
      hasMore: Boolean(json.has_more),
      page,
      comments: list,
    }
  } catch (e) {
    return {
      ok: false,
      total: 0,
      hasMore: false,
      page,
      comments: [],
      error: e instanceof Error ? e.message : String(e),
    }
  }
}

export type SubtitleCue = {
  index: number
  start: number
  end: number
  startFormatted: string
  endFormatted: string
  text: string
}

export function formatLoregateTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '00:00'
  const total = Math.floor(sec)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const mm = m < 10 ? `0${m}` : String(m)
  const ss = s < 10 ? `0${s}` : String(s)
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`
}

function parseVttTimestamp(raw: string): number {
  const clean = raw.trim().replace(',', '.')
  const parts = clean.split(':')
  if (parts.length === 3) {
    return (parseFloat(parts[0]) || 0) * 3600 + (parseFloat(parts[1]) || 0) * 60 + (parseFloat(parts[2]) || 0)
  }
  if (parts.length === 2) {
    return (parseFloat(parts[0]) || 0) * 60 + (parseFloat(parts[1]) || 0)
  }
  return parseFloat(clean) || 0
}

export function parseVttCues(vttText: string): SubtitleCue[] {
  const cues: SubtitleCue[] = []
  const normalized = vttText.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const blocks = normalized.split(/\n{2,}/)
  for (const block of blocks) {
    const lines = block
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
    if (!lines.length) continue
    const tsIdx = lines.findIndex((l) => l.includes('-->'))
    if (tsIdx === -1) continue
    const tsLine = lines[tsIdx]
    const m = tsLine.match(/^(\d{1,2}:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?\s*-->\s*(\d{1,2}:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?/)
    if (!m) continue
    const [rawStart, rawEnd] = tsLine.split('-->').map((s) => s.trim().split(/\s+/)[0] || '')
    const start = parseVttTimestamp(rawStart)
    const end = parseVttTimestamp(rawEnd)
    const body = lines
      .slice(tsIdx + 1)
      .join(' ')
      .replace(/\{\\[^}]*\}/g, '')
      .replace(/<[^>]+>/g, '')
      .replace(/\s+/g, ' ')
      .trim()
    if (!body) continue
    cues.push({
      index: cues.length,
      start,
      end,
      startFormatted: formatLoregateTime(start),
      endFormatted: formatLoregateTime(end),
      text: decodeEntities(body),
    })
  }
  return cues
}

const subtitleCueCache = new Map<string, SubtitleCue[]>()

export async function fetchLoregateSubtitles(
  subtitleProxyUrl: string,
): Promise<{ ok: boolean; cues: SubtitleCue[]; error?: string }> {
  const url = subtitleProxyUrl.trim()
  if (!url) return { ok: false, cues: [], error: 'No subtitle URL available for this episode.' }
  const cached = subtitleCueCache.get(url)
  if (cached) return { ok: true, cues: cached }
  try {
    const res = await netFetch(url, { signal: AbortSignal.timeout(12_000) })
    if (!res.ok) return { ok: false, cues: [], error: `HTTP ${res.status} fetching subtitles` }
    const text = await res.text()
    const cues = parseVttCues(text)
    if (subtitleCueCache.size > 24) {
      const firstKey = subtitleCueCache.keys().next().value
      if (firstKey) subtitleCueCache.delete(firstKey)
    }
    subtitleCueCache.set(url, cues)
    return { ok: true, cues }
  } catch (e) {
    return { ok: false, cues: [], error: e instanceof Error ? e.message : String(e) }
  }
}

export function killLoregateShell(runId: string): boolean {
  const proc = activeShellProcs.get(runId)
  if (!proc || proc.killed) return false
  try {
    proc.kill('SIGTERM')
  } catch {}
  activeShellProcs.delete(runId)
  return true
}

// ---------------------------------------------------------------------------
// Loregate Workspace Discover (AniList GraphQL — free, public, zero API keys)
// ---------------------------------------------------------------------------

export type DiscoverCharacter = {
  id: number
  name: string
  nativeName?: string
  role: string
  image?: string
}

export type DiscoverAnime = {
  anilistId: number
  malId?: number
  title: string
  romajiTitle?: string
  synopsis: string
  bannerImage?: string
  coverImage?: string
  coverColor?: string
  score?: number // 0..10 (e.g. 8.7)
  popularity?: number
  format?: string
  status?: string
  seasonYear?: number
  episodes?: number
  duration?: number
  genres: string[]
  studio?: string
  nextAiring?: {
    episode: number
    airingAt: number
    timeUntilAiring: number
  } | null
  characters?: DiscoverCharacter[]
  similar?: DiscoverAnime[]
}

export type DiscoverPayload = {
  ok: boolean
  hero: DiscoverAnime[]
  trendingDay: DiscoverAnime[]
  trendingWeek: DiscoverAnime[]
  trendingMonth: DiscoverAnime[]
  airingNow: DiscoverAnime[]
  popular: DiscoverAnime[]
  topRated: DiscoverAnime[]
  upcoming: DiscoverAnime[]
  fetchedAt: number
  error?: string
}

const ANILIST_ENDPOINT = 'https://graphql.anilist.co'
const DISCOVER_TTL_MS = 10 * 60 * 1000
const discoverCache = new Map<string, { data: DiscoverPayload; at: number }>()
const detailCache = new Map<number, { data: DiscoverAnime; at: number }>()

function stripHtml(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  return decodeEntities(
    raw
      .replace(/<br\s*\/?>/gi, ' ')
      .replace(/<\/?[^>]+>/g, '')
      .replace(/\s+/g, ' ')
      .trim(),
  )
}

function mapAniListMedia(m: any): DiscoverAnime {
  const title = (m?.title?.english || m?.title?.romaji || m?.title?.native || 'Untitled').trim()
  const romaji = (m?.title?.romaji || '').trim()
  const rawScore = typeof m?.averageScore === 'number' ? m.averageScore : typeof m?.meanScore === 'number' ? m.meanScore : null
  const score = rawScore && rawScore > 0 ? Math.round((rawScore / 10) * 10) / 10 : undefined
  const studioNode = Array.isArray(m?.studios?.nodes) ? m.studios.nodes[0] : null
  const chars: DiscoverCharacter[] | undefined = Array.isArray(m?.characters?.edges)
    ? m.characters.edges
        .filter((e: any) => e?.node?.name?.full)
        .map((e: any) => ({
          id: Number(e.node.id) || 0,
          name: String(e.node.name.full),
          nativeName: typeof e.node.name.native === 'string' ? e.node.name.native : undefined,
          role: String(e.role || 'MAIN'),
          image: e.node.image?.large || e.node.image?.medium || undefined,
        }))
    : undefined

  return {
    anilistId: Number(m?.id) || 0,
    malId: typeof m?.idMal === 'number' ? m.idMal : undefined,
    title,
    romajiTitle: romaji && romaji !== title ? romaji : undefined,
    synopsis: stripHtml(m?.description),
    bannerImage: typeof m?.bannerImage === 'string' && m.bannerImage ? m.bannerImage : undefined,
    coverImage: m?.coverImage?.extraLarge || m?.coverImage?.large || undefined,
    coverColor: typeof m?.coverImage?.color === 'string' ? m.coverImage.color : undefined,
    score,
    popularity: typeof m?.popularity === 'number' ? m.popularity : undefined,
    format: typeof m?.format === 'string' ? m.format.replace(/_/g, ' ') : undefined,
    status: typeof m?.status === 'string' ? m.status.replace(/_/g, ' ') : undefined,
    seasonYear: typeof m?.seasonYear === 'number' ? m.seasonYear : typeof m?.startDate?.year === 'number' ? m.startDate.year : undefined,
    episodes: typeof m?.episodes === 'number' ? m.episodes : undefined,
    duration: typeof m?.duration === 'number' ? m.duration : undefined,
    genres: Array.isArray(m?.genres) ? m.genres.filter((g: unknown): g is string => typeof g === 'string').slice(0, 6) : [],
    studio: typeof studioNode?.name === 'string' ? studioNode.name : undefined,
    nextAiring:
      m?.nextAiringEpisode && typeof m.nextAiringEpisode.episode === 'number'
        ? {
            episode: m.nextAiringEpisode.episode,
            airingAt: Number(m.nextAiringEpisode.airingAt) || 0,
            timeUntilAiring: Number(m.nextAiringEpisode.timeUntilAiring) || 0,
          }
        : null,
    ...(chars ? { characters: chars } : {}),
    ...(Array.isArray(m?.recommendations?.nodes)
      ? {
          similar: m.recommendations.nodes
            .map((n: any) => n?.mediaRecommendation)
            .filter((rec: any) => rec && rec.id && (Boolean(m?.isAdult) || !rec.isAdult))
            .map((rec: any) => mapAniListMedia(rec)),
        }
      : {}),
  }
}

const MEDIA_CARD_FIELDS = `
  id
  idMal
  title { english romaji native }
  description(asHtml: false)
  bannerImage
  coverImage { extraLarge large color }
  averageScore
  meanScore
  popularity
  format
  status
  seasonYear
  startDate { year }
  episodes
  duration
  genres
  studios(isMain: true) { nodes { name } }
  nextAiringEpisode { episode airingAt timeUntilAiring }
`

async function queryAniList(query: string, variables: Record<string, unknown> = {}): Promise<any> {
  let lastErr: unknown = null
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await netFetch(ANILIST_ENDPOINT, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'User-Agent': USER_AGENT,
        },
        body: JSON.stringify({ query, variables }),
        signal: AbortSignal.timeout(18_000),
      })
      if (!res.ok) {
        if ((res.status >= 500 || res.status === 429) && attempt === 0) {
          await new Promise((r) => setTimeout(r, 600))
          continue
        }
        throw new Error(`AniList HTTP ${res.status}`)
      }
      const j = (await res.json()) as { data?: any; errors?: { message?: string }[] }
      if (j.errors?.length && !j.data) {
        throw new Error(j.errors[0]?.message || 'AniList query failed')
      }
      return j.data
    } catch (e) {
      lastErr = e
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 600))
        continue
      }
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr || 'AniList request failed'))
}

export async function fetchLoregateDiscover(force = false, adult = false): Promise<DiscoverPayload> {
  const now = Date.now()
  const cacheKey = adult ? 'adult' : 'sfw'
  const cached = discoverCache.get(cacheKey)
  if (!force && cached && now - cached.at < DISCOVER_TTL_MS) {
    return cached.data
  }

  const adultFlag = adult ? 'true' : 'false'
  const query = `
    query LoregateDiscover {
      trending: Page(page: 1, perPage: 16) {
        media(type: ANIME, sort: TRENDING_DESC, isAdult: ${adultFlag}) { ${MEDIA_CARD_FIELDS} }
      }
      airing: Page(page: 1, perPage: 20) {
        media(type: ANIME, status: RELEASING, sort: [TRENDING_DESC, POPULARITY_DESC], isAdult: ${adultFlag}) { ${MEDIA_CARD_FIELDS} }
      }
      popular: Page(page: 1, perPage: 16) {
        media(type: ANIME, sort: POPULARITY_DESC, isAdult: ${adultFlag}) { ${MEDIA_CARD_FIELDS} }
      }
      topRated: Page(page: 1, perPage: 16) {
        media(type: ANIME, sort: SCORE_DESC, isAdult: ${adultFlag}) { ${MEDIA_CARD_FIELDS} }
      }
      upcoming: Page(page: 1, perPage: 12) {
        media(type: ANIME, status: NOT_YET_RELEASED, sort: POPULARITY_DESC, isAdult: ${adultFlag}) { ${MEDIA_CARD_FIELDS} }
      }
    }
  `

  try {
    const data = await queryAniList(query)
    const trending = (Array.isArray(data?.trending?.media) ? data.trending.media : []).map(mapAniListMedia)
    const airingNow = (Array.isArray(data?.airing?.media) ? data.airing.media : []).map(mapAniListMedia)
    const popular = (Array.isArray(data?.popular?.media) ? data.popular.media : []).map(mapAniListMedia)
    const topRated = (Array.isArray(data?.topRated?.media) ? data.topRated.media : []).map(mapAniListMedia)
    const upcoming = (Array.isArray(data?.upcoming?.media) ? data.upcoming.media : []).map(mapAniListMedia)

    // Prioritize items with widescreen banners for the Hero Spotlight
    const withBanners = trending.filter((a: DiscoverAnime) => Boolean(a.bannerImage))
    const hero = (withBanners.length >= 4 ? withBanners : trending.length ? trending : popular).slice(0, 8)

    const payload: DiscoverPayload = {
      ok: true,
      hero,
      trendingDay: (trending.length ? trending : popular).slice(0, 10),
      trendingWeek: (airingNow.length ? airingNow : trending).slice(0, 10),
      trendingMonth: popular.slice(0, 10),
      airingNow: airingNow.length ? airingNow : trending,
      popular,
      topRated,
      upcoming,
      fetchedAt: now,
    }
    discoverCache.set(cacheKey, { data: payload, at: now })
    return payload
  } catch (e) {
    if (cached) return cached.data
    return {
      ok: false,
      hero: [],
      trendingDay: [],
      trendingWeek: [],
      trendingMonth: [],
      airingNow: [],
      popular: [],
      topRated: [],
      upcoming: [],
      fetchedAt: now,
      error: e instanceof Error ? e.message : String(e),
    }
  }
}

export async function fetchLoregateAnimeDetail(
  anilistId: number,
): Promise<{ ok: boolean; anime?: DiscoverAnime; error?: string }> {
  const id = Number(anilistId)
  if (!Number.isFinite(id) || id <= 0) return { ok: false, error: 'Invalid AniList ID' }
  const cached = detailCache.get(id)
  if (cached && Date.now() - cached.at < DISCOVER_TTL_MS) {
    return { ok: true, anime: cached.data }
  }
  const query = `
    query LoregateDetail($id: Int) {
      Media(id: $id, type: ANIME) {
        isAdult
        ${MEDIA_CARD_FIELDS}
        characters(sort: [ROLE, RELEVANCE], perPage: 12) {
          edges {
            role
            node {
              id
              name { full native }
              image { large medium }
            }
          }
        }
        recommendations(sort: RATING_DESC, perPage: 10) {
          nodes {
            mediaRecommendation {
              ${MEDIA_CARD_FIELDS}
              isAdult
            }
          }
        }
      }
    }
  `
  try {
    const data = await queryAniList(query, { id })
    if (!data?.Media) return { ok: false, error: 'Anime not found' }
    const mapped = mapAniListMedia(data.Media)
    if (detailCache.size > 40) {
      const first = detailCache.keys().next().value
      if (first !== undefined) detailCache.delete(first)
    }
    detailCache.set(id, { data: mapped, at: Date.now() })
    return { ok: true, anime: mapped }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

export type EpisodeMetaItem = {
  epNo: string
  title?: string
  overview?: string
  image?: string
  airdate?: string
}

const epMetaCache = new Map<number, { map: Record<string, EpisodeMetaItem>; at: number }>()

export async function fetchLoregateEpisodeMeta(
  anilistId: number,
): Promise<{ ok: boolean; episodes: Record<string, EpisodeMetaItem> }> {
  const id = Number(anilistId)
  if (!Number.isFinite(id) || id <= 0) return { ok: false, episodes: {} }
  const cached = epMetaCache.get(id)
  if (cached && Date.now() - cached.at < 30 * 60 * 1000) {
    return { ok: true, episodes: cached.map }
  }
  try {
    const res = await netFetch(`https://api.ani.zip/mappings?anilist_id=${encodeURIComponent(String(id))}`, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
      signal: AbortSignal.timeout(15_000),
    })
    if (!res.ok) return { ok: false, episodes: {} }
    const j = (await res.json()) as { episodes?: Record<string, any> }
    const out: Record<string, EpisodeMetaItem> = {}
    if (j?.episodes && typeof j.episodes === 'object') {
      for (const [k, raw] of Object.entries(j.episodes)) {
        if (!raw || typeof raw !== 'object') continue
        // Use the AniZip episode key (`k` / `raw.episode`) rather than TVDB's per-season `episodeNumber`
        // so multi-season shows like One Piece don't overwrite Ep 1..N with later seasons!
        const epNo = /^\d+$/.test(k) ? k : String(raw.episode ?? '').trim()
        if (!/^\d+$/.test(epNo)) continue
        const title =
          (typeof raw.title?.en === 'string' && raw.title.en.trim()) ||
          (typeof raw.title?.['x-jat'] === 'string' && raw.title['x-jat'].trim()) ||
          undefined
        const overview = typeof raw.overview === 'string' ? raw.overview.trim() : undefined
        const image = typeof raw.image === 'string' && /^https?:\/\//i.test(raw.image) ? raw.image : undefined
        const airdate = typeof raw.airdate === 'string' ? raw.airdate.trim() : undefined
        out[epNo] = { epNo, title, overview, image, airdate }
      }
    }
    if (epMetaCache.size > 40) {
      const first = epMetaCache.keys().next().value
      if (first !== undefined) epMetaCache.delete(first)
    }
    epMetaCache.set(id, { map: out, at: Date.now() })
    return { ok: true, episodes: out }
  } catch {
    return { ok: false, episodes: {} }
  }
}
