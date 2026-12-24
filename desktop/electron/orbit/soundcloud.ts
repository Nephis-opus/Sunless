import type {
  OrbitMusicSearchItem,
  OrbitMusicSearchResult,
  OrbitSoundCloudResolveResult,
  OrbitSoundCloudTrack,
  OrbitSpotifyTrackMeta,
} from '../../shared/orbit'

type FetchFn = typeof fetch

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const CLIENT_ID_TTL_MS = 6 * 60 * 60 * 1000
const MAX_AUDIO_BYTES = 28 * 1024 * 1024

let cachedClientId = ''
let cachedClientIdAt = 0

interface RawTranscoding {
  url?: string
  preset?: string
  snipped?: boolean
  format?: { protocol?: string; mime_type?: string }
}

interface RawSoundCloudTrack {
  id?: number | string
  kind?: string
  title?: string
  permalink_url?: string
  artwork_url?: string | null
  duration?: number
  full_duration?: number
  policy?: string
  playback_count?: number
  track_authorization?: string
  publisher_metadata?: { artist?: string }
  user?: { username?: string; full_name?: string; avatar_url?: string | null; verified?: boolean }
  media?: { transcodings?: RawTranscoding[] }
}

/** Reset cached client_id (intended for deterministic unit tests). */
export function resetSoundCloudCache(): void {
  cachedClientId = ''
  cachedClientIdAt = 0
}

function upgradeArtworkUrl(raw?: string | null): string {
  const u = String(raw ?? '').trim()
  if (!u) return ''
  return u.replace(/-large\.(jpg|jpeg|png|webp)(\?.*)?$/i, '-t500x500.$1$2')
}

export function normalizeSoundCloudInput(raw: string): { kind: 'id' | 'url' | 'spotify' | 'invalid'; value: string } {
  const s = String(raw ?? '').trim()
  if (!s) return { kind: 'invalid', value: '' }
  if (/^\d{5,15}$/.test(s)) return { kind: 'id', value: s }

  const apiMatch = s.match(/api\.soundcloud\.com\/tracks\/(\d{5,15})/i)
  if (apiMatch) return { kind: 'id', value: apiMatch[1] }

  const playerMatch = s.match(/[?&]url=([^&]+)/i)
  if (s.includes('w.soundcloud.com/player') && playerMatch) {
    return normalizeSoundCloudInput(decodeURIComponent(playerMatch[1]))
  }

  const spotifyUriMatch = s.match(/^spotify:track:([a-zA-Z0-9]{15,30})$/i)
  if (spotifyUriMatch) {
    return { kind: 'spotify', value: `https://open.spotify.com/track/${spotifyUriMatch[1]}` }
  }

  let urlStr = s
  if (!/^https?:\/\//i.test(urlStr)) {
    if (/^(?:m\.|on\.)?soundcloud\.com\//i.test(urlStr)) {
      urlStr = `https://${urlStr}`
    } else if (/^(?:open\.spotify\.com|spotify\.link|spoti\.fi)\//i.test(urlStr)) {
      urlStr = `https://${urlStr}`
    } else {
      return { kind: 'invalid', value: '' }
    }
  }

  try {
    const parsed = new URL(urlStr)
    const host = parsed.hostname.toLowerCase()
    if (host === 'open.spotify.com' || host === 'spotify.link' || host === 'spoti.fi') {
      const trackMatch = parsed.pathname.match(/^(?:\/intl-[a-z-]+)?\/track\/([a-zA-Z0-9]{15,30})/i)
      if (trackMatch) {
        return { kind: 'spotify', value: `https://open.spotify.com/track/${trackMatch[1]}` }
      }
      if (host === 'spotify.link' || host === 'spoti.fi') {
        return { kind: 'spotify', value: parsed.toString() }
      }
      return { kind: 'invalid', value: '' }
    }
    if (!/(^|\.)soundcloud\.com$/i.test(host)) return { kind: 'invalid', value: '' }
    if (host === 'm.soundcloud.com') parsed.hostname = 'soundcloud.com'
    const cleanUrl = host === 'on.soundcloud.com' ? parsed.toString() : `${parsed.origin}${parsed.pathname}`
    return { kind: 'url', value: cleanUrl }
  } catch {
    return { kind: 'invalid', value: '' }
  }
}

export async function getSoundCloudClientId(fetchFn: FetchFn = fetch, forceRefresh = false): Promise<string> {
  if (!forceRefresh && cachedClientId && Date.now() - cachedClientIdAt < CLIENT_ID_TTL_MS) {
    return cachedClientId
  }

  const pageRes = await fetchFn('https://soundcloud.com/', {
    headers: { 'User-Agent': UA, Accept: 'text/html' },
  })
  if (!pageRes.ok) throw new Error(`SoundCloud homepage returned HTTP ${pageRes.status}`)
  const html = await pageRes.text()

  const scripts = [...html.matchAll(/https:\/\/a-v2\.sndcdn\.com\/assets\/[^"'\s]+\.js/g)].map((m) => m[0])
  for (const scriptUrl of scripts.slice(-6).reverse()) {
    const jsRes = await fetchFn(scriptUrl, { headers: { 'User-Agent': UA } })
    if (!jsRes.ok) continue
    const js = await jsRes.text()
    const match = js.match(/client_id\s*:\s*["']([a-zA-Z0-9]{20,40})["']/)
    if (match) {
      cachedClientId = match[1]
      cachedClientIdAt = Date.now()
      return cachedClientId
    }
  }
  throw new Error('Could not discover SoundCloud client_id')
}

function pickBestTranscoding(transcodings?: RawTranscoding[]): RawTranscoding | undefined {
  if (!Array.isArray(transcodings) || transcodings.length === 0) return undefined
  const prog = transcodings.find((t) => t.format?.protocol === 'progressive' && t.url)
  if (prog) return prog
  const hlsAacHigh = transcodings.find(
    (t) => t.format?.protocol === 'hls' && /audio\/mp4/i.test(t.format?.mime_type || '') && t.url,
  )
  if (hlsAacHigh) return hlsAacHigh
  const hlsMp3 = transcodings.find(
    (t) => t.format?.protocol === 'hls' && /audio\/mpeg(?!url)/i.test(t.format?.mime_type || '') && t.url,
  )
  if (hlsMp3) return hlsMp3
  return transcodings.find((t) => Boolean(t.url) && t.format?.mime_type !== 'audio/mpegurl') || transcodings.find((t) => Boolean(t.url))
}

function mapRawTrack(raw: RawSoundCloudTrack, fallbackUrl: string): OrbitSoundCloudTrack {
  const best = pickBestTranscoding(raw.media?.transcodings)
  const artwork = upgradeArtworkUrl(raw.artwork_url || raw.user?.avatar_url || '')
  const isPreview = raw.policy === 'SNIP' || best?.snipped === true
  return {
    trackId: String(raw.id ?? ''),
    url: String(raw.permalink_url || fallbackUrl),
    title: String(raw.title || 'Untitled Track'),
    artist: String(raw.user?.username || raw.user?.full_name || 'Unknown Artist'),
    artworkUrl: artwork,
    durationMs: Math.max(0, Number(raw.duration || 0)),
    ...(isPreview ? { isPreview: true } : {}),
    ...(best?.url ? { streamUrl: best.url } : {}),
    ...(best?.format?.protocol ? { streamProtocol: best.format.protocol } : {}),
    ...(best?.format?.mime_type ? { streamMimeType: best.format.mime_type.split(';')[0].trim() } : {}),
    ...(raw.track_authorization ? { trackAuthorization: raw.track_authorization } : {}),
  }
}

function decodeHtmlEntities(s: string): string {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/gi, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .trim()
}

function extractMetaTag(html: string, key: string): string {
  const re1 = new RegExp(`<meta[^>]+(?:property|name)=["']${key}["'][^>]+content=["']([^"']+)["']`, 'i')
  const re2 = new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${key}["']`, 'i')
  const m = html.match(re1) || html.match(re2)
  return m ? decodeHtmlEntities(m[1]) : ''
}

function tokenizeWords(s: string): string[] {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((w) => w.length > 0)
}

const EDIT_MODIFIERS = ['slowed', 'reverb', 'sped up', 'nightcore', 'bass boosted', 'tiktok', 'remix', 'cover', 'karaoke', 'instrumental', '8d', 'loop', '1 hour', 'mashup']

export function scoreSoundCloudMatch(
  raw: RawSoundCloudTrack,
  targetTitle: string,
  targetArtist: string,
  targetDurationMs: number,
): number {
  const titleLower = String(raw.title || '').toLowerCase()
  const candArtist = `${raw.publisher_metadata?.artist || ''} ${raw.user?.username || ''} ${raw.user?.full_name || ''}`.toLowerCase()
  const haystack = `${titleLower} ${candArtist}`

  const targetTitleWords = tokenizeWords(targetTitle)
  const targetArtistWords = tokenizeWords(targetArtist)
  const hayWords = new Set(tokenizeWords(haystack))

  let score = 0
  if (targetTitleWords.length > 0) {
    const matched = targetTitleWords.filter((w) => hayWords.has(w)).length
    score += (matched / targetTitleWords.length) * 50
  }
  if (targetArtistWords.length > 0) {
    const matched = targetArtistWords.filter((w) => hayWords.has(w)).length
    score += matched > 0 ? (matched / targetArtistWords.length) * 32 : -24
  }

  // Exact full-phrase match bonus
  const normTarget = targetTitleWords.join(' ')
  const normCandTitle = tokenizeWords(String(raw.title || '')).join(' ')
  if (normTarget && normCandTitle.includes(normTarget)) score += 16
  const normArtist = targetArtistWords.join(' ')
  if (normTarget && (normCandTitle === normTarget || (normArtist && normCandTitle === `${normArtist} ${normTarget}`))) {
    score += 14
  }

  // Duration closeness against Spotify metadata
  const dur = Number(raw.duration || 0)
  if (targetDurationMs > 0 && dur > 0) {
    const diffSec = Math.abs(dur - targetDurationMs) / 1000
    if (diffSec <= 4) score += 28
    else if (diffSec <= 12) score += 18
    else if (diffSec <= 25) score += 6
    else if (diffSec > 45) score -= 24
  }

  // Prefer full playable streams over 30s Go+ previews
  const best = pickBestTranscoding(raw.media?.transcodings)
  const isPreview = raw.policy === 'SNIP' || best?.snipped === true
  if (isPreview) score -= 65
  if (raw.user?.verified) score += 8

  // Penalize unintended edits/mashups unless requested in source title
  const spTitleLower = targetTitle.toLowerCase()
  if (/\s+[x×]\s+/i.test(titleLower) && !/\s+[x×]\s+/i.test(spTitleLower)) {
    score -= 26
  }
  for (const mod of EDIT_MODIFIERS) {
    if (haystack.includes(mod) && !spTitleLower.includes(mod)) {
      score -= 26
    }
  }

  score += Math.min(8, Math.log10(Math.max(1, Number(raw.playback_count || 1))))
  return score
}

async function fetchSpotifyTrackMeta(
  spotifyUrl: string,
  fetchFn: FetchFn,
): Promise<{ ok: boolean; meta?: OrbitSpotifyTrackMeta; error?: string }> {
  let targetUrl = spotifyUrl
  if (/\/\/(?:spotify\.link|spoti\.fi)\//i.test(targetUrl)) {
    try {
      const expanded = await resolveShortUrl(targetUrl, fetchFn)
      const reNorm = normalizeSoundCloudInput(expanded)
      if (reNorm.kind === 'spotify') targetUrl = reNorm.value
    } catch {
      // keep original
    }
  }

  const trackIdMatch = targetUrl.match(/\/track\/([a-zA-Z0-9]{15,30})/i)
  const embedUrl = trackIdMatch ? `https://open.spotify.com/embed/track/${trackIdMatch[1]}` : ''

  // Use neutral User-Agent ('Mozilla/5.0') so Spotify serves SSR meta tags instead of CSR shell
  const [embedRes, htmlRes, oeRes] = await Promise.all([
    embedUrl ? fetchFn(embedUrl, { headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'text/html' } }).catch(() => null) : Promise.resolve(null),
    fetchFn(targetUrl, { headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'text/html' } }).catch(() => null),
    fetchFn(`https://open.spotify.com/oembed?url=${encodeURIComponent(targetUrl)}`, { headers: { 'User-Agent': 'Mozilla/5.0' } }).catch(
      () => null,
    ),
  ])

  let title = ''
  let artist = ''
  let artworkUrl = ''
  let durationMs = 0

  if (embedRes && embedRes.ok) {
    const embedHtml = await embedRes.text()
    const nextMatch = embedHtml.match(/<script\s+id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i)
    if (nextMatch) {
      try {
        const nextJson = JSON.parse(nextMatch[1]) as {
          props?: {
            pageProps?: {
              state?: {
                data?: {
                  entity?: {
                    name?: string
                    title?: string
                    duration?: number
                    artists?: Array<{ name?: string }>
                    visualIdentity?: { image?: Array<{ url?: string }> }
                  }
                }
              }
            }
          }
        }
        const entity = nextJson?.props?.pageProps?.state?.data?.entity
        if (entity) {
          title = String(entity.name || entity.title || '').trim()
          if (Array.isArray(entity.artists)) {
            artist = entity.artists.map((a) => String(a?.name || '').trim()).filter(Boolean).join(', ')
          }
          if (typeof entity.duration === 'number' && entity.duration > 0) durationMs = entity.duration
          const imgs = entity.visualIdentity?.image
          if (Array.isArray(imgs) && imgs.length > 0) artworkUrl = String(imgs[imgs.length - 1]?.url || '').trim()
        }
      } catch {
        // ignore JSON parse issues and fall through to SSR/oEmbed
      }
    }
  }

  if (htmlRes && htmlRes.ok && (!title || !artist || !artworkUrl || !durationMs)) {
    const html = await htmlRes.text()
    if (!title) title = extractMetaTag(html, 'og:title')
    if (!artist) {
      artist = extractMetaTag(html, 'music:musician_description')
      if (!artist) {
        const ogDesc = extractMetaTag(html, 'og:description')
        if (ogDesc.includes('·')) artist = ogDesc.split('·')[0].trim()
      }
    }
    if (!artworkUrl) artworkUrl = extractMetaTag(html, 'og:image')
    if (!durationMs) {
      const durSec = Number(extractMetaTag(html, 'music:duration'))
      if (Number.isFinite(durSec) && durSec > 0) durationMs = durSec * 1000
    }
  }

  if (oeRes && oeRes.ok && (!title || !artworkUrl)) {
    const oe = (await oeRes.json().catch(() => null)) as { title?: string; thumbnail_url?: string } | null
    if (oe) {
      if (!title && oe.title) title = String(oe.title).trim()
      if (!artworkUrl && oe.thumbnail_url) artworkUrl = String(oe.thumbnail_url).trim()
    }
  }

  if (!title) {
    return { ok: false, error: 'Could not read track metadata from that Spotify link' }
  }
  return {
    ok: true,
    meta: { title, artist, artworkUrl, durationMs, url: targetUrl },
  }
}

export async function matchMetadataToSoundCloud(
  meta: OrbitSpotifyTrackMeta,
  fetchFn: FetchFn = fetch,
): Promise<OrbitSoundCloudResolveResult> {
  const cleanTitle = meta.title.replace(/\s*[\(\[]\s*(?:feat\.?|ft\.?|with)\b[^\)\]]*[\)\]]/gi, '').trim()
  const queries = [
    `${meta.artist} ${meta.title}`.trim(),
    cleanTitle && cleanTitle !== meta.title ? `${meta.artist} ${cleanTitle}`.trim() : '',
  ].filter(Boolean)

  const seenIds = new Set<string>()
  const rawPool: RawSoundCloudTrack[] = []
  for (const q of queries) {
    const searchRes = await fetchJsonWithClientId(
      (cid) =>
        `https://api-v2.soundcloud.com/search/tracks?q=${encodeURIComponent(q)}&limit=15&client_id=${encodeURIComponent(cid)}`,
      fetchFn,
    )
    const collection = (searchRes.data as { collection?: RawSoundCloudTrack[] } | null)?.collection
    if (Array.isArray(collection)) {
      for (const item of collection) {
        const id = String(item?.id ?? '')
        if (!id || seenIds.has(id)) continue
        if (item.policy === 'BLOCK' || !pickBestTranscoding(item.media?.transcodings)) continue
        seenIds.add(id)
        rawPool.push(item)
      }
    }
    if (rawPool.length >= 8) break
  }

  if (rawPool.length === 0) {
    return {
      ok: false,
      spotifyMeta: meta,
      error: `No matching SoundCloud tracks found for "${meta.title}"`,
    }
  }

  const ranked = rawPool
    .map((item) => ({
      item,
      score: scoreSoundCloudMatch(item, meta.title, meta.artist, meta.durationMs),
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 5)
    .map(({ item }) => {
      const mapped = mapRawTrack(item, meta.url)
      return mapped.artworkUrl ? mapped : { ...mapped, artworkUrl: meta.artworkUrl }
    })

  return {
    ok: true,
    track: ranked[0],
    candidates: ranked,
    spotifyMeta: meta,
  }
}

async function resolveSpotifyToSoundCloud(
  spotifyUrl: string,
  fetchFn: FetchFn,
): Promise<OrbitSoundCloudResolveResult> {
  const sp = await fetchSpotifyTrackMeta(spotifyUrl, fetchFn)
  if (!sp.ok || !sp.meta) return { ok: false, error: sp.error || 'Failed to read Spotify link' }
  return matchMetadataToSoundCloud(sp.meta, fetchFn)
}

function upgradeItunesArtwork(raw?: string): string {
  const s = String(raw ?? '').trim()
  if (!s) return ''
  return s.replace(/\/\d+x\d+bb\./i, '/500x500bb.')
}

export async function searchMusicCatalog(
  query: string,
  fetchFn: FetchFn = fetch,
): Promise<OrbitMusicSearchResult> {
  const q = String(query ?? '').trim()
  if (q.length < 2) return { ok: true, items: [] }

  try {
    const [itunesRes, scSearch] = await Promise.all([
      fetchFn(`https://itunes.apple.com/search?term=${encodeURIComponent(q)}&media=music&entity=song&limit=8`, {
        headers: { 'User-Agent': UA, Accept: 'application/json' },
      }).catch(() => null),
      fetchJsonWithClientId(
        (cid) =>
          `https://api-v2.soundcloud.com/search/tracks?q=${encodeURIComponent(q)}&limit=6&client_id=${encodeURIComponent(cid)}`,
        fetchFn,
      ).catch(() => ({ ok: false, status: 0, data: null })),
    ])

    const items: OrbitMusicSearchItem[] = []
    if (itunesRes && itunesRes.ok) {
      const json = (await itunesRes.json().catch(() => null)) as {
        results?: Array<{
          trackId?: number
          trackName?: string
          artistName?: string
          collectionName?: string
          artworkUrl100?: string
          artworkUrl60?: string
          trackTimeMillis?: number
        }>
      } | null
      for (const r of json?.results || []) {
        if (!r?.trackName || !r?.artistName) continue
        items.push({
          id: `studio:${r.trackId ?? items.length}`,
          source: 'studio',
          title: String(r.trackName).trim(),
          artist: String(r.artistName).trim(),
          album: r.collectionName ? String(r.collectionName).trim() : undefined,
          artworkUrl: upgradeItunesArtwork(r.artworkUrl100 || r.artworkUrl60 || ''),
          durationMs: Math.max(0, Number(r.trackTimeMillis || 0)),
        })
      }
    }

    const scCollection = (scSearch.data as { collection?: RawSoundCloudTrack[] } | null)?.collection
    if (Array.isArray(scCollection)) {
      for (const item of scCollection) {
        if (!item?.id || item.policy === 'BLOCK' || !pickBestTranscoding(item.media?.transcodings)) continue
        const mapped = mapRawTrack(item, '')
        items.push({
          id: `sc:${mapped.trackId}`,
          source: 'soundcloud',
          title: mapped.title,
          artist: mapped.artist,
          artworkUrl: mapped.artworkUrl,
          durationMs: mapped.durationMs,
          soundcloudTrack: mapped,
        })
      }
    }

    return { ok: true, items }
  } catch (err) {
    return {
      ok: false,
      items: [],
      error: err instanceof Error ? err.message : 'Music search failed',
    }
  }
}

async function fetchJsonWithClientId(urlBuilder: (cid: string) => string, fetchFn: FetchFn): Promise<{ ok: boolean; status: number; data: unknown }> {
  let cid = await getSoundCloudClientId(fetchFn)
  let res = await fetchFn(urlBuilder(cid), { headers: { 'User-Agent': UA, Accept: 'application/json' } })
  if (res.status === 401 || res.status === 403) {
    cid = await getSoundCloudClientId(fetchFn, true)
    res = await fetchFn(urlBuilder(cid), { headers: { 'User-Agent': UA, Accept: 'application/json' } })
  }
  const data = await res.json().catch(() => null)
  return { ok: res.ok, status: res.status, data }
}

async function resolveShortUrl(shortUrl: string, fetchFn: FetchFn): Promise<string> {
  const res = await fetchFn(shortUrl, {
    method: 'GET',
    redirect: 'follow',
    headers: { 'User-Agent': UA },
  })
  return res.url || shortUrl
}

export async function resolveSoundCloudTrack(
  input: string,
  fetchFn: FetchFn = fetch,
): Promise<OrbitSoundCloudResolveResult> {
  const norm = normalizeSoundCloudInput(input)
  if (norm.kind === 'invalid') {
    return { ok: false, error: 'Enter a valid SoundCloud or Spotify track URL, or track ID' }
  }

  if (norm.kind === 'spotify') {
    try {
      return await resolveSpotifyToSoundCloud(norm.value, fetchFn)
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Spotify conversion failed' }
    }
  }

  let target = norm
  if (target.kind === 'url' && /\/\/on\.soundcloud\.com\//i.test(target.value)) {
    try {
      const expanded = await resolveShortUrl(target.value, fetchFn)
      const reNorm = normalizeSoundCloudInput(expanded)
      if (reNorm.kind !== 'invalid') target = reNorm
    } catch {
      // Keep original URL if redirect resolution fails
    }
  }

  try {
    const apiResult = await fetchJsonWithClientId(
      (cid) =>
        target.kind === 'id'
          ? `https://api-v2.soundcloud.com/tracks/${encodeURIComponent(target.value)}?client_id=${encodeURIComponent(cid)}`
          : `https://api-v2.soundcloud.com/resolve?url=${encodeURIComponent(target.value)}&client_id=${encodeURIComponent(cid)}`,
      fetchFn,
    )

    if (apiResult.ok && apiResult.data && typeof apiResult.data === 'object') {
      const raw = apiResult.data as RawSoundCloudTrack & { kind?: string }
      if (raw.kind && raw.kind !== 'track') {
        return { ok: false, error: `That SoundCloud link points to a ${raw.kind}, not a track` }
      }
      if (raw.id) {
        return {
          ok: true,
          track: mapRawTrack(raw, target.kind === 'url' ? target.value : `https://soundcloud.com`),
        }
      }
    }

    // Fallback to public SoundCloud oEmbed for artwork + title/artist if api-v2 metadata failed on URL
    if (target.kind === 'url') {
      const oeRes = await fetchFn(
        `https://soundcloud.com/oembed?format=json&url=${encodeURIComponent(target.value)}`,
        { headers: { 'User-Agent': UA } },
      )
      if (oeRes.ok) {
        const oe = (await oeRes.json()) as { title?: string; author_name?: string; thumbnail_url?: string }
        const idMatch = oe.thumbnail_url?.match(/artworks-(\d+)-/i)
        return {
          ok: true,
          track: {
            trackId: idMatch?.[1] || '',
            url: target.value,
            title: String(oe.title || 'SoundCloud Track'),
            artist: String(oe.author_name || 'Unknown Artist'),
            artworkUrl: upgradeArtworkUrl(oe.thumbnail_url || ''),
            durationMs: 0,
          },
        }
      }
    }

    return { ok: false, error: `SoundCloud returned HTTP ${apiResult.status}` }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Failed to load SoundCloud track' }
  }
}

export async function fetchSoundCloudAudio(
  opts: { streamUrl: string; trackAuthorization?: string; mimeType?: string },
  fetchFn: FetchFn = fetch,
): Promise<{ ok: boolean; base64?: string; mimeType?: string; error?: string }> {
  const streamUrl = String(opts.streamUrl ?? '').trim()
  if (!streamUrl) return { ok: false, error: 'Track audio stream URL unavailable' }

  try {
    const streamInfo = await fetchJsonWithClientId((cid) => {
      const sep = streamUrl.includes('?') ? '&' : '?'
      const auth = opts.trackAuthorization ? `&track_authorization=${encodeURIComponent(opts.trackAuthorization)}` : ''
      return `${streamUrl}${sep}client_id=${encodeURIComponent(cid)}${auth}`
    }, fetchFn)

    const signedUrl = (streamInfo.data as { url?: string } | null)?.url
    if (!streamInfo.ok || !signedUrl) {
      return { ok: false, error: `Could not obtain stream URL (HTTP ${streamInfo.status})` }
    }

    const mediaRes = await fetchFn(signedUrl, { headers: { 'User-Agent': UA } })
    if (!mediaRes.ok) return { ok: false, error: `Audio CDN returned HTTP ${mediaRes.status}` }

    const ctype = (mediaRes.headers.get('content-type') || '').toLowerCase()
    const isPlaylist = ctype.includes('mpegurl') || signedUrl.includes('.m3u8') || signedUrl.includes('/hls')

    if (!isPlaylist) {
      const ab = await mediaRes.arrayBuffer()
      if (ab.byteLength > MAX_AUDIO_BYTES) return { ok: false, error: 'Audio stream exceeded buffer limit' }
      const mime = ctype.startsWith('audio/') ? ctype.split(';')[0].trim() : opts.mimeType || 'audio/mpeg'
      return { ok: true, base64: Buffer.from(ab).toString('base64'), mimeType: mime }
    }

    // Parse HLS VOD playlist (init segment + media segments)
    const m3u8 = await mediaRes.text()
    const mapMatch = m3u8.match(/#EXT-X-MAP:URI="([^"]+)"/i)
    const segUrls: string[] = []
    if (mapMatch) segUrls.push(new URL(mapMatch[1], signedUrl).toString())
    for (const rawLine of m3u8.split(/\r?\n/)) {
      const line = rawLine.trim()
      if (!line || line.startsWith('#')) continue
      segUrls.push(new URL(line, signedUrl).toString())
    }
    if (segUrls.length === 0) return { ok: false, error: 'Empty HLS audio playlist' }

    const chunks: Buffer[] = new Array(segUrls.length)
    let totalBytes = 0
    const CONCURRENCY = 6
    for (let i = 0; i < segUrls.length; i += CONCURRENCY) {
      const batch = segUrls.slice(i, i + CONCURRENCY)
      const fetched = await Promise.all(
        batch.map(async (u, offset) => {
          const r = await fetchFn(u, { headers: { 'User-Agent': UA } })
          if (!r.ok) throw new Error(`HLS segment failed (HTTP ${r.status})`)
          const buf = Buffer.from(await r.arrayBuffer())
          totalBytes += buf.byteLength
          if (totalBytes > MAX_AUDIO_BYTES) throw new Error('Track audio exceeded max download size')
          return { index: i + offset, buf }
        }),
      )
      for (const item of fetched) chunks[item.index] = item.buf
    }

    const joined = Buffer.concat(chunks)
    const hasMp4Init = Boolean(mapMatch) || segUrls.some((u) => /\.m4s(?:\?|$)/i.test(u))
    const resolvedMime = hasMp4Init ? 'audio/mp4' : opts.mimeType && opts.mimeType !== 'audio/mpegurl' ? opts.mimeType : 'audio/mpeg'
    return { ok: true, base64: joined.toString('base64'), mimeType: resolvedMime }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Failed to fetch audio stream' }
  }
}
