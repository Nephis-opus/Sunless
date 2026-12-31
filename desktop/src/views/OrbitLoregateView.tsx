import { useEffect, useRef, useState, type CSSProperties } from 'react'
import Hls from 'hls.js'
import { desk, reason } from '../lib/desk'
import { IconSearch } from '../ui/icons'
import {
  OrbitLoregateWorkspace,
  loadContinueWatching,
  saveContinueWatching,
  type ContinueWatchingItem,
  type DiscoverAnime,
} from './OrbitLoregateWorkspace'
import { OrbitLoregateWiki } from './OrbitLoregateWiki'
import { OrbitCollabButton, useCollabState } from './orbit/OrbitCollabButton'
import type { CollabWatchState } from '../../shared/collab'

type LeftSection = 'workspace' | 'sources' | 'exports'

type AmbilightSettings = {
  enabled: boolean
  opacity: number      // 0..100
  blur: number         // 0..180 px
  spread: number       // 100..220 %
  edge: number         // 15..95 %
  saturation: number   // 50..250 %
  brightness: number   // 50..180 %
  smoothing: number    // 5..100 %
  fps: number          // 10..60
  glass: number        // 20..90 %
}

const DEFAULT_AMBILIGHT: AmbilightSettings = {
  enabled: true,
  opacity: 78,
  blur: 68,
  spread: 126,
  edge: 72,
  saturation: 155,
  brightness: 112,
  smoothing: 26,
  fps: 24,
  glass: 54,
}

const AMBILIGHT_STORAGE_KEY = 'orbit.loregate.ambilight'

function loadAmbilightSettings(): AmbilightSettings {
  try {
    const raw = localStorage.getItem(AMBILIGHT_STORAGE_KEY)
    if (!raw) return DEFAULT_AMBILIGHT
    return { ...DEFAULT_AMBILIGHT, ...JSON.parse(raw) }
  } catch {
    return DEFAULT_AMBILIGHT
  }
}

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '00:00'
  const total = Math.floor(sec)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const mm = m < 10 ? `0${m}` : String(m)
  const ss = s < 10 ? `0${s}` : String(s)
  if (h > 0) return `${h}:${mm}:${ss}`
  return `${mm}:${ss}`
}

type AniSkipSegment = { type: 'op' | 'ed'; start: number; end: number }
type ReanimeComment = {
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
type ReanimeCommentsPage = {
  ok: boolean
  slug?: string
  total: number
  hasMore: boolean
  page: number
  comments: ReanimeComment[]
  error?: string
}
type PlayerSettingsMenu = 'root' | 'speed' | 'quality' | 'subtitles' | 'subSize' | 'subTiming' | 'volBoost' | 'audio'

function PlaySvg() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M7 5.2v13.6a1 1 0 0 0 1.5.86l11.2-6.8a1 1 0 0 0 0-1.72L8.5 4.34A1 1 0 0 0 7 5.2Z" />
    </svg>
  )
}

function PauseSvg() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <rect x="6" y="4.5" width="4.2" height="15" rx="1.2" />
      <rect x="13.8" y="4.5" width="4.2" height="15" rx="1.2" />
    </svg>
  )
}

function VolumeSvg({ muted }: { muted: boolean }) {
  return muted ? (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M11 5 6 9H3v6h3l5 4V5Z" fill="currentColor" />
      <path d="m22 9-6 6M16 9l6 6" />
    </svg>
  ) : (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M11 5 6 9H3v6h3l5 4V5Z" fill="currentColor" />
      <path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13" />
    </svg>
  )
}

function SkipBack10Svg() {
  return (
    <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 5a7 7 0 1 1-6.7 9" />
      <path d="M12 2.5 9.2 5l2.8 2.5" />
      <text x="12" y="15.2" textAnchor="middle" fill="currentColor" stroke="none" fontSize="7.4" fontWeight="700" fontFamily="monospace">10</text>
    </svg>
  )
}

function SkipFwdSvg({ secs }: { secs: number }) {
  return (
    <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 5a7 7 0 1 0 6.7 9" />
      <path d="m12 2.5 2.8 2.5-2.8 2.5" />
      <text x="12" y="15.2" textAnchor="middle" fill="currentColor" stroke="none" fontSize="7.2" fontWeight="700" fontFamily="monospace">{secs}</text>
    </svg>
  )
}

function CameraSvg() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 8a2 2 0 0 1 2-2h2.2l1.4-2h4.8l1.4 2H18a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8Z" />
      <circle cx="12" cy="13" r="3.4" />
    </svg>
  )
}

function DownloadSvg() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 4v11m0 0-4-4m4 4 4-4M4 19h16" />
    </svg>
  )
}

function GearSvg() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
    </svg>
  )
}

function PipSvg() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <rect x="12" y="11" width="6.5" height="5" rx="1" fill="currentColor" stroke="none" />
    </svg>
  )
}

function FullscreenSvg() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 9V5h4M20 9V5h-4M4 15v4h4M20 15v4h-4" />
    </svg>
  )
}

type TermLine = {
  id: string
  kind: 'cmd' | 'out' | 'info' | 'err'
  text: string
  action?: { label: string; onClick: () => void }
}

type AniSearchResult = { id: string; title: string; poster?: string; subCount?: string; dubCount?: string }
type AniEpisodeItem = { epId: string; epNo: string; title?: string }
type AniStreamVariant = { quality: string; url: string }
type AniResolvedStream = {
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

function GateSvg() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 13.5V6a5 5 0 0 1 10 0v7.5" />
      <path d="M1.5 13.5h13" />
      <path d="M6.5 13.5V9.5a1.5 1.5 0 0 1 3 0v4" />
    </svg>
  )
}

function AmbilightSvg() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="8" cy="8" r="3" />
      <path d="M8 1.5v1.6M8 12.9v1.6M1.5 8h1.6M12.9 8h1.6M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M12.6 3.4l-1.1 1.1M4.5 11.5l-1.1 1.1" />
    </svg>
  )
}

const TERM_RUN_ID = 'loregate-main'

export function OrbitLoregateView({ active = true }: { active?: boolean }) {
  const [leftSection, setLeftSection] = useState<LeftSection>('workspace')
  useEffect(() => {
    const onHome = () => setLeftSection('workspace')
    const onSection = (e: Event) => {
      const detail = (e as CustomEvent<string>).detail
      if (detail === 'workspace' || detail === 'exports' || detail === 'sources') {
        setLeftSection(detail)
      }
    }
    window.addEventListener('loregate:home', onHome)
    window.addEventListener('loregate:section', onSection)
    return () => {
      window.removeEventListener('loregate:home', onHome)
      window.removeEventListener('loregate:section', onSection)
    }
  }, [])
  useEffect(() => {
    window.dispatchEvent(new CustomEvent('loregate:section-changed', { detail: leftSection }))
  }, [leftSection])
  const [adultMode, setAdultMode] = useState(false)
  const [continueList, setContinueList] = useState<ContinueWatchingItem[]>(() => loadContinueWatching())
  const lastContinueSaveRef = useRef(0)

  // Sources: Web / Video Player state
  const [activeMedia, setActiveMedia] = useState<{
    mode: 'video' | 'iframe' | 'none'
    src: string
    hlsUrl?: string
    subUrl?: string
    title?: string
  }>({ mode: 'none', src: '' })
  const [playerError, setPlayerError] = useState<string | null>(null)
  const shellRef = useRef<HTMLDivElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const videoWrapRef = useRef<HTMLDivElement>(null)
  const previewVideoRef = useRef<HTMLVideoElement>(null)
  const previewCanvasRef = useRef<HTMLCanvasElement>(null)
  const previewHlsRef = useRef<Hls | null>(null)
  const previewSeekTimerRef = useRef<number | null>(null)

  const ambilightRef = useRef<HTMLCanvasElement>(null)
  const [ambi, setAmbi] = useState<AmbilightSettings>(() => loadAmbilightSettings())
  const [ambiOpen, setAmbiOpen] = useState(false)
  const ambiMenuRef = useRef<HTMLDivElement>(null)

  // Custom player controls & hover timeline preview state
  const [isPlaying, setIsPlaying] = useState(false)
  const [curTime, setCurTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [volume, setVolume] = useState(1)
  const [muted, setMuted] = useState(false)
  const [subsOn, setSubsOn] = useState(true)
  const [activeCueText, setActiveCueText] = useState('')
  const [playbackSpeed, setPlaybackSpeed] = useState(1)
  const [subSize, setSubSize] = useState(100)
  const [subTiming, setSubTiming] = useState(0)
  const [volBoost, setVolBoost] = useState(1)
  const [playerMenuOpen, setPlayerMenuOpen] = useState(false)
  const [playerMenuPage, setPlayerMenuPage] = useState<PlayerSettingsMenu>('root')
  const [volHover, setVolHover] = useState(false)
  const playerMenuRef = useRef<HTMLDivElement>(null)
  const pendingSeekRef = useRef<number | null>(null)
  const gainNodeRef = useRef<GainNode | null>(null)
  const audioCtxRef = useRef<AudioContext | null>(null)

  const [controlsVisible, setControlsVisible] = useState(false)
  const controlsTimerRef = useRef<number | null>(null)
  const [hoverSeek, setHoverSeek] = useState<{ time: number; pct: number } | null>(null)
  const [previewReady, setPreviewReady] = useState(false)

  // Header live anime search bar state
  const [searchQuery, setSearchQuery] = useState('')
  const [searchResults, setSearchResults] = useState<AniSearchResult[]>([])
  const [searchLoading, setSearchLoading] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const searchWrapRef = useRef<HTMLDivElement>(null)
  const searchTimerRef = useRef<number | null>(null)

  const hlsRef = useRef<Hls | null>(null)
  const awayTimerRef = useRef<number | null>(null)

  useEffect(() => {
    try {
      localStorage.setItem(AMBILIGHT_STORAGE_KEY, JSON.stringify(ambi))
    } catch {}
  }, [ambi])

  useEffect(() => {
    if (!ambiOpen && !searchOpen && !playerMenuOpen) return
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node
      if (ambiOpen && ambiMenuRef.current && !ambiMenuRef.current.contains(target)) setAmbiOpen(false)
      if (searchOpen && searchWrapRef.current && !searchWrapRef.current.contains(target)) setSearchOpen(false)
      if (playerMenuOpen && playerMenuRef.current && !playerMenuRef.current.contains(target)) setPlayerMenuOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setAmbiOpen(false)
        setSearchOpen(false)
        setPlayerMenuOpen(false)
      }
    }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [ambiOpen, searchOpen, playerMenuOpen])

  const triggerHeaderSearch = async (raw: string) => {
    const q = raw.trim()
    if (!q) {
      setSearchResults([])
      setSearchLoading(false)
      return
    }
    setSearchLoading(true)
    setSearchOpen(true)
    try {
      const res = (await desk.call('loregate:ani:search', q, adultMode ? 'hstream' : 'hianime')) as AniSearchResult[]
      setSearchResults(Array.isArray(res) ? res : [])
    } catch {
      setSearchResults([])
    } finally {
      setSearchLoading(false)
    }
  }

  const handleHeaderSearchChange = (val: string) => {
    setSearchQuery(val)
    if (searchTimerRef.current !== null) window.clearTimeout(searchTimerRef.current)
    if (!val.trim()) {
      setSearchResults([])
      setSearchOpen(false)
      setSearchLoading(false)
      return
    }
    setSearchOpen(true)
    searchTimerRef.current = window.setTimeout(() => {
      searchTimerRef.current = null
      void triggerHeaderSearch(val)
    }, 340)
  }

  // ani-cli interactive session state
  const [aniResults, setAniResults] = useState<AniSearchResult[]>([])
  const [selectedAnime, setSelectedAnime] = useState<AniSearchResult | null>(null)
  const [aniEpisodes, setAniEpisodes] = useState<AniEpisodeItem[]>([])
  const [aniMode, setAniMode] = useState<'sub' | 'dub'>('sub')
  const [aniQuality, setAniQuality] = useState<string>('best')
  const [playingEp, setPlayingEp] = useState<AniResolvedStream | null>(null)
  const [resolvingEp, setResolvingEp] = useState<{ epNo: string; title: string; mode: 'sub' | 'dub' } | null>(null)
  const [lastAttempt, setLastAttempt] = useState<{ anime: AniSearchResult; epNo: string; mode: 'sub' | 'dub'; quality: string } | null>(null)
  const [pausedIdleEp, setPausedIdleEp] = useState<{ anime: AniSearchResult; epNo: string; mode: 'sub' | 'dub'; quality: string } | null>(null)
  const [termStage, setTermStage] = useState<'idle' | 'pick-anime' | 'pick-ep'>('idle')
  const [shellBusy, setShellBusy] = useState(false)
  const reqSeqRef = useRef(0)

  // Sources: Bottom Comments panel state
  const [termHeight] = useState(215)
  const [comments, setComments] = useState<ReanimeComment[]>([])
  const [commentsTotal, setCommentsTotal] = useState(0)
  const [commentsPage, setCommentsPage] = useState(1)
  const [commentsHasMore, setCommentsHasMore] = useState(false)
  const [commentsSort, setCommentsSort] = useState<'top' | 'newest'>('top')
  const [commentsSlug, setCommentsSlug] = useState<string | undefined>(undefined)
  const [commentsLoading, setCommentsLoading] = useState(false)
  const [commentsError, setCommentsError] = useState<string | null>(null)
  const [revealedSpoilers, setRevealedSpoilers] = useState<Record<string, boolean>>({})

  const loadComments = async (
    title: string,
    epNo: string,
    startPage = 1,
    sort: 'top' | 'newest' = commentsSort,
    slugHint?: string,
  ) => {
    if (!title.trim() || !epNo.trim()) return
    setCommentsLoading(true)
    setCommentsError(null)
    try {
      // Fetch up to 15 comments per batch (reanime.cz returns 5 per page)
      const batch: ReanimeComment[] = []
      const seenBatch = new Set<string>()
      let curPage = startPage
      let slug = slugHint
      let total = 0
      let hasMore = false
      let lastErr: string | undefined

      for (let step = 0; step < 3 && batch.length < 15; step++) {
        const res = (await desk.call('loregate:comments', {
          animeTitle: title,
          epNo,
          page: curPage,
          sort,
          slug,
        })) as ReanimeCommentsPage
        if (res?.slug) slug = res.slug
        if (typeof res?.total === 'number' && res.total > 0) total = res.total
        hasMore = Boolean(res?.hasMore)
        if (!res?.ok && res?.error) {
          lastErr = res.error
          break
        }
        const incoming = Array.isArray(res?.comments) ? res.comments : []
        for (const c of incoming) {
          if (!seenBatch.has(c.id)) {
            seenBatch.add(c.id)
            batch.push(c)
          }
        }
        if (!hasMore || incoming.length === 0) break
        curPage += 1
      }

      if (slug) setCommentsSlug(slug)
      setCommentsTotal(total || batch.length)
      setCommentsHasMore(hasMore)
      setCommentsPage(curPage)
      if (startPage === 1) {
        setComments(batch.slice(0, 15))
      } else {
        setComments((prev) => {
          const seen = new Set(prev.map((c) => c.id))
          return [...prev, ...batch.filter((c) => !seen.has(c.id))]
        })
      }
      if (lastErr && batch.length === 0) setCommentsError(lastErr)
    } catch (e) {
      setCommentsError(reason(e))
    } finally {
      setCommentsLoading(false)
    }
  }

  useEffect(() => {
    setCommentsSlug(undefined)
    setComments([])
    setCommentsTotal(0)
    setCommentsHasMore(false)
    setRevealedSpoilers({})
  }, [selectedAnime?.id])

  useEffect(() => {
    if (!selectedAnime?.title || !playingEp?.epNo) return
    void loadComments(selectedAnime.title, playingEp.epNo, 1, commentsSort, commentsSlug)
  }, [selectedAnime?.title, playingEp?.epNo, commentsSort])

  // Keep lightweight internal logger references quiet (terminal removed)
  const [, setTermInput] = useState('')
  const [cmdHistory, setCmdHistory] = useState<string[]>([])
  const [histIdx, setHistIdx] = useState(-1)
  const termEndRef = useRef<HTMLDivElement>(null)
  const [, setTermLines] = useState<TermLine[]>([])
  void setTermInput
  void cmdHistory
  void histIdx
  void termEndRef

  const appendLine = (kind: TermLine['kind'], text: string, action?: TermLine['action']) => {
    setTermLines((prev) => [
      ...prev.slice(-20),
      { id: `t_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, kind, text, action },
    ])
  }

  useEffect(() => {
    // No-op (terminal removed)
  }, [])

  // Wire hls.js for instant duration + full scrubbing on HLS anime streams
  useEffect(() => {
    const video = videoRef.current
    if (!video || activeMedia.mode !== 'video') return
    if (!activeMedia.hlsUrl) return
    if (!Hls.isSupported()) {
      video.src = activeMedia.src
      return
    }
    const hls = new Hls({
      enableWorker: true,
      lowLatencyMode: false,
      backBufferLength: 60,
    })
    hlsRef.current = hls
    let networkRetries = 0
    let mediaRetries = 0
    let retryTimer: number | null = null
    hls.loadSource(activeMedia.hlsUrl)
    hls.attachMedia(video)
    hls.on(Hls.Events.MANIFEST_PARSED, () => {
      setPlayerError(null)
      networkRetries = 0
      mediaRetries = 0
      if (pendingSeekRef.current !== null && pendingSeekRef.current > 0) {
        video.currentTime = pendingSeekRef.current
        pendingSeekRef.current = null
      }
      video.playbackRate = playbackSpeed
      void video.play().catch(() => {})
    })
    hls.on(Hls.Events.ERROR, (_ev, data) => {
      if (!data.fatal) return
      if (data.type === Hls.ErrorTypes.NETWORK_ERROR && networkRetries < 3) {
        networkRetries += 1
        if (retryTimer !== null) window.clearTimeout(retryTimer)
        retryTimer = window.setTimeout(() => {
          retryTimer = null
          if (hlsRef.current === hls) hls.startLoad()
        }, 450 * networkRetries)
        return
      }
      if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRetries < 2) {
        mediaRetries += 1
        hls.recoverMediaError()
        return
      }
      hls.destroy()
      if (hlsRef.current === hls) hlsRef.current = null
      appendLine('info', '[player] HLS failed — trying fallback stream…')
      setActiveMedia((prev) => ({ ...prev, hlsUrl: undefined }))
    })
    return () => {
      if (retryTimer !== null) window.clearTimeout(retryTimer)
      hls.destroy()
      if (hlsRef.current === hls) hlsRef.current = null
    }
  }, [activeMedia.mode, activeMedia.hlsUrl, activeMedia.src])

  // Leaving Loregate pauses immediately and only terminates the stream after 2 minutes away
  useEffect(() => {
    if (active) {
      if (awayTimerRef.current !== null) {
        window.clearTimeout(awayTimerRef.current)
        awayTimerRef.current = null
      }
      return
    }
    const video = videoRef.current
    if (video && !video.paused) {
      try {
        video.pause()
      } catch {}
    }
    if (activeMedia.mode !== 'none' && awayTimerRef.current === null) {
      awayTimerRef.current = window.setTimeout(() => {
        awayTimerRef.current = null
        if (hlsRef.current) {
          hlsRef.current.destroy()
          hlsRef.current = null
        }
        if (selectedAnime && playingEp) {
          setPausedIdleEp({
            anime: selectedAnime,
            epNo: playingEp.epNo,
            mode: playingEp.mode,
            quality: playingEp.quality,
          })
        }
        setActiveMedia({ mode: 'none', src: '' })
        appendLine('info', '[player] Stream closed after 2 minutes away from Loregate.')
      }, 120_000)
    }
  }, [active, activeMedia.mode, selectedAnime, playingEp])

  useEffect(() => {
    return () => {
      if (awayTimerRef.current !== null) {
        window.clearTimeout(awayTimerRef.current)
        awayTimerRef.current = null
      }
      if (controlsTimerRef.current !== null) {
        window.clearTimeout(controlsTimerRef.current)
        controlsTimerRef.current = null
      }
    }
  }, [])

  const bumpControls = () => {
    setControlsVisible(true)
    if (controlsTimerRef.current !== null) window.clearTimeout(controlsTimerRef.current)
    controlsTimerRef.current = window.setTimeout(() => {
      controlsTimerRef.current = null
      setControlsVisible(false)
    }, 1500)
  }

  const hideControlsNow = () => {
    if (controlsTimerRef.current !== null) {
      window.clearTimeout(controlsTimerRef.current)
      controlsTimerRef.current = null
    }
    setControlsVisible(false)
  }

  // Secondary lightweight HLS stream for instant timeline hover preview frames
  useEffect(() => {
    const pv = previewVideoRef.current
    setPreviewReady(false)
    if (previewHlsRef.current) {
      previewHlsRef.current.destroy()
      previewHlsRef.current = null
    }
    if (!pv || activeMedia.mode !== 'video') return
    if (activeMedia.hlsUrl && Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        autoStartLoad: false,
        maxBufferLength: 3,
        maxMaxBufferLength: 6,
      })
      previewHlsRef.current = hls
      hls.loadSource(activeMedia.hlsUrl)
      hls.attachMedia(pv)
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        hls.startLoad(0)
      })
      return () => {
        hls.destroy()
        if (previewHlsRef.current === hls) previewHlsRef.current = null
      }
    } else if (activeMedia.src && !activeMedia.src.includes('/loregate/stream?')) {
      pv.src = activeMedia.src
    }
  }, [activeMedia.mode, activeMedia.hlsUrl, activeMedia.src])

  // Directional Ambilight sampling (customizable FPS & smoothing, zero work when paused/hidden)
  useEffect(() => {
    const canvas = ambilightRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    if (!ambi.enabled || !active || leftSection !== 'sources' || activeMedia.mode !== 'video') {
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      return
    }

    let rafId = 0
    let lastDraw = 0
    let initialized = false
    const intervalMs = Math.max(16, Math.round(1000 / Math.max(10, Math.min(60, ambi.fps))))
    const alpha = Math.max(0.05, Math.min(1, ambi.smoothing / 100))

    const tick = (ts: number) => {
      rafId = window.requestAnimationFrame(tick)
      if (ts - lastDraw < intervalMs) return
      const video = videoRef.current
      if (!video || video.readyState < 2 || video.paused || video.ended) return
      lastDraw = ts
      try {
        ctx.globalAlpha = initialized ? alpha : 1
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
        initialized = true
      } catch {}
    }

    rafId = window.requestAnimationFrame(tick)
    return () => window.cancelAnimationFrame(rafId)
  }, [ambi.enabled, ambi.fps, ambi.smoothing, active, leftSection, activeMedia.mode, activeMedia.hlsUrl, activeMedia.src])

  // Align the Ambilight canvas directly via DOM style (zero React re-renders during 60fps sidebar slide)
  useEffect(() => {
    const syncRect = () => {
      const shell = shellRef.current
      const wrap = videoWrapRef.current
      const canvas = ambilightRef.current
      if (!shell || !wrap || !canvas) return
      const s = shell.getBoundingClientRect()
      const w = wrap.getBoundingClientRect()
      if (w.width <= 0 || w.height <= 0) return

      const left = w.left - s.left
      const top = w.top - s.top
      const workersOpen = Boolean(document.querySelector('.cw-panel'))

      if (workersOpen) {
        canvas.style.left = `${left}px`
        canvas.style.top = `${top - 16}px`
        canvas.style.width = `${Math.max(w.width, s.width - left)}px`
        canvas.style.height = `${Math.round(w.height * 1.28)}px`
        canvas.style.transformOrigin = '38% center'
      } else {
        canvas.style.left = `${left}px`
        canvas.style.top = `${top}px`
        canvas.style.width = `${Math.max(w.width, s.width - left)}px`
        canvas.style.height = `${w.height}px`
        canvas.style.transformOrigin = '38% center'
      }
    }

    syncRect()
    // Track every frame of the 280ms sidebar slide at 60fps with zero React re-renders
    let rafId = 0
    const start = performance.now()
    const glide = (now: number) => {
      syncRect()
      if (now - start < 320) {
        rafId = window.requestAnimationFrame(glide)
      }
    }
    rafId = window.requestAnimationFrame(glide)

    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(syncRect) : null
    if (ro && shellRef.current) ro.observe(shellRef.current)
    if (ro && videoWrapRef.current) ro.observe(videoWrapRef.current)
    window.addEventListener('resize', syncRect)
    return () => {
      window.cancelAnimationFrame(rafId)
      ro?.disconnect()
      window.removeEventListener('resize', syncRect)
    }
  }, [termHeight, leftSection, active, activeMedia.mode])

  const handleTogglePlay = () => {
    const v = videoRef.current
    if (!v) return
    if (v.paused) void v.play().catch(() => {})
    else v.pause()
  }

  const handleSkip = (delta: number) => {
    const v = videoRef.current
    if (!v) return
    v.currentTime = Math.max(0, Math.min(v.duration || 0, v.currentTime + delta))
  }

  // Keep native track hidden and render cues cleanly in our positioned subtitle overlay
  useEffect(() => {
    const v = videoRef.current
    setActiveCueText('')
    if (!v || activeMedia.mode !== 'video' || !activeMedia.subUrl) return

    const syncTrack = () => {
      const track = v.textTracks?.[0]
      if (!track) return
      track.mode = 'hidden'
      const onCue = () => {
        if (!track.activeCues || track.activeCues.length === 0) {
          setActiveCueText('')
          return
        }
        const lines: string[] = []
        for (let i = 0; i < track.activeCues.length; i++) {
          const c = track.activeCues[i] as VTTCue
          if (c?.text) lines.push(c.text.replace(/<[^>]+>/g, ''))
        }
        setActiveCueText(lines.join('\n'))
      }
      track.addEventListener('cuechange', onCue)
      onCue()
      return () => track.removeEventListener('cuechange', onCue)
    }

    let cleanupCue: (() => void) | undefined
    const attach = () => {
      cleanupCue?.()
      cleanupCue = syncTrack()
    }
    attach()
    v.textTracks.addEventListener('addtrack', attach)
    const timer = window.setTimeout(attach, 400)
    return () => {
      window.clearTimeout(timer)
      v.textTracks.removeEventListener('addtrack', attach)
      cleanupCue?.()
    }
  }, [activeMedia.mode, activeMedia.subUrl, activeMedia.hlsUrl, activeMedia.src])

  const handleToggleSubs = (force?: boolean) => {
    const next = typeof force === 'boolean' ? force : !subsOn
    setSubsOn(next)
  }

  const handleSetSpeed = (rate: number) => {
    setPlaybackSpeed(rate)
    if (videoRef.current) videoRef.current.playbackRate = rate
  }

  const handleShiftSubTiming = (deltaSec: number) => {
    const next = Math.round((subTiming + deltaSec) * 10) / 10
    const diff = next - subTiming
    setSubTiming(next)
    const track = videoRef.current?.textTracks?.[0]
    if (track?.cues) {
      for (let i = 0; i < track.cues.length; i++) {
        const c = track.cues[i]
        c.startTime = Math.max(0, c.startTime + diff)
        c.endTime = Math.max(c.startTime + 0.1, c.endTime + diff)
      }
    }
  }

  const handleSetVolBoost = (boost: number) => {
    setVolBoost(boost)
    const video = videoRef.current
    if (!video) return
    try {
      if (!audioCtxRef.current) {
        const ctx = new AudioContext()
        const src = ctx.createMediaElementSource(video)
        const gain = ctx.createGain()
        src.connect(gain)
        gain.connect(ctx.destination)
        audioCtxRef.current = ctx
        gainNodeRef.current = gain
      }
      if (audioCtxRef.current.state === 'suspended') void audioCtxRef.current.resume()
      if (gainNodeRef.current) gainNodeRef.current.gain.value = boost
    } catch {}
  }

  const handleSkipOp = () => {
    const v = videoRef.current
    if (!v) return
    const activeOp = playingEp?.skipTimes?.find(
      (s) => v.currentTime >= s.start - 5 && v.currentTime < s.end - 1,
    )
    if (activeOp) {
      v.currentTime = activeOp.end
      return
    }
    handleSkip(85)
  }

  const handleScreenshot = () => {
    const v = videoRef.current
    if (!v || v.readyState < 2 || !v.videoWidth || !v.videoHeight) return
    const c = document.createElement('canvas')
    c.width = v.videoWidth
    c.height = v.videoHeight
    const ctx = c.getContext('2d')
    if (!ctx) return
    try {
      ctx.drawImage(v, 0, 0, c.width, c.height)
      const dataUrl = c.toDataURL('image/png')
      const a = document.createElement('a')
      const slug = (selectedAnime?.title || 'frame').replace(/[^a-z0-9-_]+/gi, '_').slice(0, 40)
      a.href = dataUrl
      a.download = `${slug}_ep${playingEp?.epNo || '1'}_${Math.floor(v.currentTime)}s.png`
      a.click()
      appendLine('info', `[player] Saved screenshot (${c.width}×${c.height}) at ${formatTime(v.currentTime)}.`)
    } catch (e) {
      appendLine('err', `[player] Screenshot failed: ${reason(e)}`)
    }
  }

  const handleDownloadEpisode = async () => {
    if (!playingEp || !selectedAnime) return
    const slug = selectedAnime.title.replace(/[^a-z0-9-_]+/gi, '_').slice(0, 40)
    const outFile = `${slug}_ep${playingEp.epNo}_${playingEp.quality}.mp4`
    const chosenVar = playingEp.variants.find((v) => v.quality === playingEp.quality) ?? playingEp.variants[0]
    if (!chosenVar) return
    appendLine('info', `[download] Saving ${outFile}…`)
    setShellBusy(true)
    const res = (await desk.call('loregate:download-episode', {
      url: chosenVar.url,
      referer: playingEp.referer,
      filename: outFile,
    })) as { ok?: boolean; error?: string }
    if (!res?.ok) {
      setShellBusy(false)
      appendLine('err', res?.error || 'Could not start download.')
    }
  }

  const handleTogglePip = async () => {
    const v = videoRef.current
    if (!v) return
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture()
      } else if (document.pictureInPictureEnabled) {
        await v.requestPictureInPicture()
      }
    } catch {}
  }

  const handleToggleFullscreen = () => {
    const el = videoWrapRef.current
    if (!el) return
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {})
    } else {
      void el.requestFullscreen().catch(() => {})
    }
  }

  // Watch-section keyboard shortcuts (Space = play/pause, Left/Right = ±10s, M = mute, F = fullscreen)
  useEffect(() => {
    if (!active || leftSection !== 'sources' || activeMedia.mode !== 'video') return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const el = (e.target as HTMLElement | null) ?? (document.activeElement as HTMLElement | null)
      if (
        el &&
        (el.tagName === 'INPUT' ||
          el.tagName === 'TEXTAREA' ||
          el.tagName === 'SELECT' ||
          el.isContentEditable ||
          Boolean(el.closest('.cw-panel, .creator-workers, [contenteditable="true"], [role="textbox"]')))
      ) {
        return
      }
      const v = videoRef.current
      if (!v) return

      if (e.code === 'Space') {
        e.preventDefault()
        if (v.paused) void v.play().catch(() => {})
        else v.pause()
        bumpControls()
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault()
        v.currentTime = Math.max(0, v.currentTime - 10)
        setCurTime(v.currentTime)
        bumpControls()
      } else if (e.key === 'ArrowRight') {
        e.preventDefault()
        v.currentTime = Math.min(v.duration || 0, v.currentTime + 10)
        setCurTime(v.currentTime)
        bumpControls()
      } else if (e.key === 'm' || e.key === 'M') {
        e.preventDefault()
        const nextMuted = !v.muted
        v.muted = nextMuted
        setMuted(nextMuted)
        bumpControls()
      } else if (e.key === 'f' || e.key === 'F') {
        e.preventDefault()
        handleToggleFullscreen()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [active, leftSection, activeMedia.mode])

  const handleTimelineHover = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!duration || duration <= 0) return
    const rect = e.currentTarget.getBoundingClientRect()
    const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
    const targetSec = pct * duration
    setHoverSeek({ time: targetSec, pct })

    if (previewSeekTimerRef.current !== null) window.clearTimeout(previewSeekTimerRef.current)
    previewSeekTimerRef.current = window.setTimeout(() => {
      previewSeekTimerRef.current = null
      const pv = previewVideoRef.current
      if (!pv || pv.readyState < 1) return
      if (Math.abs(pv.currentTime - targetSec) < 0.8) return
      try {
        pv.currentTime = targetSec
      } catch {}
    }, 90)
  }

  const handleTimelineLeave = () => {
    setHoverSeek(null)
    if (previewSeekTimerRef.current !== null) {
      window.clearTimeout(previewSeekTimerRef.current)
      previewSeekTimerRef.current = null
    }
  }

  const handleTimelineClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const v = videoRef.current
    if (!v || !duration || duration <= 0) return
    const rect = e.currentTarget.getBoundingClientRect()
    const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
    v.currentTime = pct * duration
    setCurTime(pct * duration)
  }

  const drawPreviewFrame = () => {
    const pv = previewVideoRef.current
    const cv = previewCanvasRef.current
    if (!pv || !cv || pv.readyState < 2) return
    const ctx = cv.getContext('2d')
    if (!ctx) return
    try {
      ctx.drawImage(pv, 0, 0, cv.width, cv.height)
      setPreviewReady(true)
    } catch {}
  }

  // Subscribe to real shell stdout/stderr stream
  useEffect(() => {
    const off = desk.on(
      'loregate:term',
      (ev: { runId?: string; kind?: 'out' | 'err' | 'exit'; text?: string; code?: number | null }) => {
        if (!ev || ev.runId !== TERM_RUN_ID) return
        if (ev.kind === 'out' && ev.text) {
          appendLine('out', ev.text.replace(/\n+$/, ''))
        } else if (ev.kind === 'err' && ev.text) {
          appendLine('err', ev.text.replace(/\n+$/, ''))
        } else if (ev.kind === 'exit') {
          setShellBusy(false)
          if (typeof ev.code === 'number' && ev.code !== 0) {
            appendLine('err', `[exit ${ev.code}]`)
          }
        }
      },
    )
    return off
  }, [])

  const playAnimeEpisode = async (
    anime: AniSearchResult,
    epNo: string,
    mode: 'sub' | 'dub' = aniMode,
    quality: string = aniQuality,
    epList: AniEpisodeItem[] = aniEpisodes,
    existingSeq?: number,
  ): Promise<{ ok: boolean; error?: string }> => {
    const seq = existingSeq ?? ++reqSeqRef.current
    const epItem = epList.find((e) => e.epNo === epNo)
    setPlayerError(null)
    setPausedIdleEp(null)
    setLastAttempt({ anime, epNo, mode, quality })
    setResolvingEp({ epNo, title: anime.title, mode })
    appendLine('info', `[anime] Resolving ${anime.title} · Ep ${epNo} (${mode}, ${quality})…`)
    try {
      const res = (await desk.call('loregate:ani:resolve', {
        animeId: anime.id,
        epNo,
        epId: epItem?.epId,
        mode,
        quality,
      })) as AniResolvedStream
      if (seq !== reqSeqRef.current) return { ok: false, error: 'Superseded' }
      setResolvingEp(null)
      if (!res?.ok || !res.streamProxyUrl) {
        const msg = res?.error || 'Failed to resolve episode stream.'
        setPlayerError(msg)
        appendLine('err', msg)
        return { ok: false, error: msg }
      }
      setPlayingEp(res)
      setActiveMedia({
        mode: 'video',
        src: res.streamProxyUrl,
        hlsUrl: res.hlsProxyUrl,
        subUrl: res.subtitleProxyUrl,
        title: `${anime.title} · Ep ${res.epNo}`,
      })
      appendLine(
        'info',
        `[anime] Streaming Ep ${res.epNo} (${res.quality}${res.subtitleProxyUrl ? ' + subs' : ''}) in player.`,
      )
      return { ok: true }
    } catch (e) {
      if (seq !== reqSeqRef.current) return { ok: false, error: 'Superseded' }
      setResolvingEp(null)
      const msg = reason(e)
      setPlayerError(msg)
      appendLine('err', msg)
      return { ok: false, error: msg }
    }
  }

  const selectAnime = async (
    anime: AniSearchResult,
    autoEp?: string,
    modeOverride?: 'sub' | 'dub',
    qualOverride?: string,
  ): Promise<{ ok: boolean; error?: string }> => {
    const seq = ++reqSeqRef.current
    setSelectedAnime(anime)
    setAniEpisodes([])
    setPlayingEp(null)
    setPausedIdleEp(null)
    setActiveMedia({ mode: 'none', src: '' })
    setPlayerError(null)
    setResolvingEp({ epNo: autoEp || '', title: anime.title, mode: modeOverride ?? aniMode })
    appendLine('info', `[anime] Fetching episodes for "${anime.title}"…`)
    try {
      const eps = (await desk.call('loregate:ani:episodes', anime.id)) as AniEpisodeItem[]
      if (seq !== reqSeqRef.current) return { ok: false, error: 'Superseded' }
      setAniEpisodes(eps)
      if (!eps.length) {
        setResolvingEp(null)
        const msg = 'No episodes found for this title.'
        setPlayerError(msg)
        appendLine('err', msg)
        setTermStage('idle')
        return { ok: false, error: msg }
      }
      if (autoEp) {
        const targetEp = eps.find((e) => e.epNo === autoEp)?.epNo ?? eps[0].epNo
        setTermStage('pick-ep')
        return await playAnimeEpisode(anime, targetEp, modeOverride ?? aniMode, qualOverride ?? aniQuality, eps, seq)
      }
      setResolvingEp(null)
      setTermStage('pick-ep')
      const preview = eps.slice(0, 24).map((e) => e.epNo).join(', ')
      const more = eps.length > 24 ? ` … (${eps.length} total)` : ''
      appendLine(
        'out',
        `Episodes [${eps[0].epNo}–${eps[eps.length - 1].epNo}]: ${preview}${more}\nType an episode number (e.g. "1" or "ep 1 --dub") to play.`,
      )
      return { ok: true }
    } catch (e) {
      if (seq !== reqSeqRef.current) return { ok: false, error: 'Superseded' }
      setResolvingEp(null)
      const msg = reason(e)
      setPlayerError(msg)
      appendLine('err', msg)
      return { ok: false, error: msg }
    }
  }

  // LoreGate Watch Party sync (broadcasts episode/play/pause/seek when hosting or joined)
  const collab = useCollabState()
  const isWatchCollab = Boolean(collab?.active && collab.kind === 'watch')
  const remoteWatchApplyRef = useRef(0)
  const lastWatchPushRef = useRef({ key: '', time: 0, paused: true, at: 0 })
  const collabSeekRef = useRef<number | null>(null)
  const selectAnimeRef = useRef(selectAnime)
  selectAnimeRef.current = selectAnime

  useEffect(() => {
    const off = desk.on('orbit:watch-sync', (incoming: unknown) => {
      const w = incoming as CollabWatchState | null
      if (!w || !w.animeId) return
      remoteWatchApplyRef.current = Date.now()
      setLeftSection('sources')
      const sameAnime = selectedAnime?.id === w.animeId
      const sameEp = sameAnime && playingEp?.epNo === w.epNo && playingEp?.mode === w.mode
      if (!sameEp) {
        collabSeekRef.current = w.currentTime
        void selectAnimeRef.current(
          {
            id: w.animeId,
            title: w.animeTitle || 'Watch party',
            poster: w.poster || '',
          },
          w.epNo,
          w.mode,
          w.quality,
        ).then(() => {
          const v = videoRef.current
          if (!v) return
          if (collabSeekRef.current !== null) {
            try { v.currentTime = collabSeekRef.current } catch {}
            collabSeekRef.current = null
          }
          if (w.paused) v.pause()
          else void v.play().catch(() => {})
        })
        return
      }
      const v = videoRef.current
      if (!v) return
      const drift = Math.abs((v.currentTime || 0) - w.currentTime)
      if (drift > 2.0) {
        try { v.currentTime = w.currentTime } catch {}
      }
      if (w.paused && !v.paused) v.pause()
      else if (!w.paused && v.paused) void v.play().catch(() => {})
    })
    return () => off()
  }, [selectedAnime?.id, playingEp?.epNo, playingEp?.mode])

  useEffect(() => {
    if (!isWatchCollab || !selectedAnime?.id || !playingEp?.epNo) return
    if (Date.now() - remoteWatchApplyRef.current < 1500) return
    const now = Date.now()
    const epItem = aniEpisodes.find((e) => e.epNo === playingEp.epNo)
    const key = `${selectedAnime.id}:${playingEp.epNo}:${playingEp.mode}`
    const t = videoRef.current?.currentTime ?? curTime
    const paused = !isPlaying
    const prev = lastWatchPushRef.current
    const changedState = prev.key !== key || prev.paused !== paused
    const jumpedTime = Math.abs(t - prev.time) > 2.2
    const heartbeatDue = now - prev.at > 4000
    if (!changedState && !jumpedTime && !heartbeatDue) return
    lastWatchPushRef.current = { key, time: t, paused, at: now }
    void desk.call('collab:pushWatch', {
      animeId: selectedAnime.id,
      animeTitle: selectedAnime.title,
      poster: selectedAnime.poster || '',
      epNo: playingEp.epNo,
      epTitle: epItem?.title,
      mode: playingEp.mode,
      quality: playingEp.quality,
      currentTime: t,
      paused,
      updatedAt: now,
    }).catch(() => {})
  }, [isWatchCollab, selectedAnime?.id, selectedAnime?.title, selectedAnime?.poster, playingEp?.epNo, playingEp?.mode, playingEp?.quality, aniEpisodes, isPlaying, curTime])

  // Sync live Loregate Watch state to main process for Creator Hub Workers
  const lastStatePushRef = useRef(0)
  useEffect(() => {
    if (!active) return
    let details = 'Browsing LoreGate'
    let state = 'Anime & Wiki'
    if (leftSection === 'exports') {
      details = 'Browsing Wiki vaults'
      state = 'In LoreGate'
    } else if (selectedAnime?.title && playingEp?.epNo) {
      details = `Watching ${selectedAnime.title}`
      state = `Episode ${playingEp.epNo}${isPlaying ? '' : ' (Paused)'}`
    } else if (selectedAnime?.title) {
      details = `Viewing ${selectedAnime.title}`
      state = 'In LoreGate'
    } else if (adultMode) {
      details = 'Browsing LoreGate'
      state = 'In LoreGate'
    }
    void desk.call('discord:presence', { details, state }).catch(() => {})
  }, [active, leftSection, selectedAnime?.title, playingEp?.epNo, isPlaying, adultMode])
  useEffect(() => {
    const epItem = playingEp ? aniEpisodes.find((e) => e.epNo === playingEp.epNo) : undefined
    void desk.call('loregate:state:sync', {
      active,
      anime: selectedAnime,
      episodes: aniEpisodes,
      playing: playingEp
        ? {
            epNo: playingEp.epNo,
            epTitle: epItem?.title,
            mode: playingEp.mode,
            quality: playingEp.quality,
            subtitleProxyUrl: playingEp.subtitleProxyUrl,
            skipTimes: playingEp.skipTimes,
            malId: playingEp.malId,
          }
        : null,
      currentTime: videoRef.current?.currentTime ?? curTime,
      duration: videoRef.current?.duration || duration || 0,
      paused: !isPlaying,
      commentsSlug,
    })
    lastStatePushRef.current = Date.now()
  }, [active, selectedAnime, aniEpisodes, playingEp, duration, isPlaying, commentsSlug])

  // Throttled playback timestamp sync (~1s) so Workers always know exact currentTime
  useEffect(() => {
    const now = Date.now()
    if (now - lastStatePushRef.current < 900) return
    lastStatePushRef.current = now
    void desk.call('loregate:state:sync', {
      currentTime: curTime,
      duration,
      paused: !isPlaying,
    })
  }, [curTime, duration, isPlaying])

  // Persist Continue Watching progress to localStorage (only once >= 5s played, throttled ~4s)
  useEffect(() => {
    if (!selectedAnime?.id || !playingEp?.epNo) return
    if (curTime < 5) return
    const now = Date.now()
    if (now - lastContinueSaveRef.current < 4000) return
    lastContinueSaveRef.current = now
    const epItem = aniEpisodes.find((e) => e.epNo === playingEp.epNo)
    const entry: ContinueWatchingItem = {
      animeId: selectedAnime.id,
      title: selectedAnime.title,
      poster: selectedAnime.poster,
      epNo: playingEp.epNo,
      epTitle: epItem?.title,
      mode: playingEp.mode,
      currentTime: Math.max(0, Math.floor(curTime)),
      duration: Math.max(0, Math.floor(duration)),
      updatedAt: now,
    }
    setContinueList((prev) => {
      const next = [entry, ...prev.filter((p) => p.animeId !== entry.animeId)].slice(0, 16)
      saveContinueWatching(next)
      return next
    })
  }, [selectedAnime?.id, selectedAnime?.title, selectedAnime?.poster, playingEp?.epNo, playingEp?.mode, curTime, duration, isPlaying, aniEpisodes])

  const handleRemoveContinue = (animeId: string) => {
    setContinueList((prev) => {
      const next = prev.filter((p) => p.animeId !== animeId)
      saveContinueWatching(next)
      return next
    })
  }

  const handleResumeContinue = (item: ContinueWatchingItem) => {
    if (item.currentTime > 2) pendingSeekRef.current = item.currentTime
    setLeftSection('sources')
    void selectAnime(
      { id: item.animeId, title: item.title, poster: item.poster },
      item.epNo,
      item.mode,
    )
  }

  const handleWatchDiscoverAnime = async (
    anime: DiscoverAnime,
    mode: 'sub' | 'dub' = 'sub',
    epNo = '1',
    resolvedHiAnime?: { id: string; title: string; poster?: string },
  ) => {
    setLeftSection('sources')
    if (resolvedHiAnime?.id) {
      await selectAnime(
        { ...resolvedHiAnime, poster: resolvedHiAnime.poster || anime.coverImage },
        epNo,
        mode,
      )
      return
    }
    const queries = [anime.title, anime.romajiTitle].filter((q): q is string => Boolean(q && q.trim()))
    const provider = adultMode ? 'hstream' : 'hianime'
    for (const q of queries) {
      try {
        const results = (await desk.call('loregate:ani:search', q, provider)) as AniSearchResult[]
        if (Array.isArray(results) && results.length > 0) {
          const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
          const target = norm(q)
          const best =
            results.find((r) => norm(r.title) === target) ??
            results.find((r) => norm(r.title).includes(target) || target.includes(norm(r.title))) ??
            results[0]
          await selectAnime(
            { ...best, poster: best.poster || anime.coverImage },
            epNo,
            mode,
          )
          return
        }
      } catch {}
    }
  }

  // Bidirectional command bridge so Creator Hub Workers can inspect frames & control playback
  const workerBridgeRef = useRef({
    selectedAnime,
    aniEpisodes,
    playingEp,
    aniMode,
    aniQuality,
    selectAnime,
    playAnimeEpisode,
  })
  workerBridgeRef.current = {
    selectedAnime,
    aniEpisodes,
    playingEp,
    aniMode,
    aniQuality,
    selectAnime,
    playAnimeEpisode,
  }

  useEffect(() => {
    const off = desk.on(
      'loregate:worker-cmd',
      async (ev: { reqId?: string; action?: string; payload?: Record<string, unknown> }) => {
        if (!ev?.reqId || !ev?.action) return
        const reply = (result: Record<string, unknown>) => {
          void desk.call('loregate:worker-cmd-reply', ev.reqId!, result)
        }
        try {
          const ctx = workerBridgeRef.current
          const payload = ev.payload ?? {}
          const v = videoRef.current

          if (ev.action === 'capture_frame') {
            if (!v || v.readyState < 2 || !v.videoWidth || !v.videoHeight) {
              reply({ ok: false, error: 'No video frame is ready yet. Load and play an episode in Loregate Watch first.' })
              return
            }
            const targetTs =
              typeof payload.timestamp === 'number' && Number.isFinite(payload.timestamp)
                ? Math.max(0, Math.min(v.duration || payload.timestamp, payload.timestamp))
                : null
            if (targetTs !== null && Math.abs(v.currentTime - targetTs) > 0.35) {
              await new Promise<void>((resolve) => {
                let done = false
                const finish = () => {
                  if (done) return
                  done = true
                  v.removeEventListener('seeked', finish)
                  resolve()
                }
                v.addEventListener('seeked', finish, { once: true })
                window.setTimeout(finish, 4000)
                v.currentTime = targetTs
              })
              setCurTime(v.currentTime)
              await new Promise<void>((resolve) => window.setTimeout(resolve, 60))
            }

            const maxW = 1280
            const scale = v.videoWidth > maxW ? maxW / v.videoWidth : 1
            const w = Math.max(1, Math.round(v.videoWidth * scale))
            const h = Math.max(1, Math.round(v.videoHeight * scale))
            const canvas = document.createElement('canvas')
            canvas.width = w
            canvas.height = h
            const c = canvas.getContext('2d')
            if (!c) {
              reply({ ok: false, error: 'Canvas 2D context unavailable.' })
              return
            }
            c.drawImage(v, 0, 0, w, h)
            const dataUrl = canvas.toDataURL('image/png')
            reply({
              ok: true,
              dataUrl,
              width: w,
              height: h,
              timestamp: Math.round(v.currentTime * 10) / 10,
              formattedTime: formatTime(v.currentTime),
              animeTitle: ctx.selectedAnime?.title ?? null,
              epNo: ctx.playingEp?.epNo ?? null,
            })
            return
          }

          if (ev.action === 'seek') {
            if (!v) {
              reply({ ok: false, error: 'No video is loaded in Loregate Watch.' })
              return
            }
            const rawTs = Number(payload.timestamp)
            if (!Number.isFinite(rawTs) || rawTs < 0) {
              reply({ ok: false, error: 'Invalid seek timestamp.' })
              return
            }
            const clamped = Math.max(0, v.duration ? Math.min(v.duration, rawTs) : rawTs)
            v.currentTime = clamped
            setCurTime(clamped)
            setLeftSection('sources')
            bumpControls()
            reply({
              ok: true,
              action: 'seek',
              currentTime: Math.round(clamped * 10) / 10,
              formattedTime: formatTime(clamped),
            })
            return
          }

          if (ev.action === 'play' || ev.action === 'pause' || ev.action === 'toggle_play') {
            if (!v) {
              reply({ ok: false, error: 'No video is loaded in Loregate Watch.' })
              return
            }
            if (ev.action === 'play' || (ev.action === 'toggle_play' && v.paused)) {
              await v.play().catch(() => {})
            } else {
              v.pause()
            }
            bumpControls()
            reply({
              ok: true,
              action: ev.action,
              paused: v.paused,
              currentTime: Math.round(v.currentTime * 10) / 10,
              formattedTime: formatTime(v.currentTime),
            })
            return
          }

          if (ev.action === 'load_anime') {
            const anime = payload.anime as AniSearchResult | undefined
            if (!anime?.id) {
              reply({ ok: false, error: 'Missing anime object.' })
              return
            }
            const epNo = typeof payload.epNo === 'string' && payload.epNo.trim() ? payload.epNo.trim() : '1'
            const modeOverride = payload.mode === 'dub' ? 'dub' : payload.mode === 'sub' ? 'sub' : undefined
            const ts = typeof payload.timestamp === 'number' && Number.isFinite(payload.timestamp) ? payload.timestamp : null
            if (ts !== null && ts > 0) pendingSeekRef.current = ts
            setLeftSection('sources')
            setSearchOpen(false)
            const result = await ctx.selectAnime(anime, epNo, modeOverride)
            if (!result?.ok) {
              reply({ ok: false, error: result?.error || 'Failed to load anime.' })
              return
            }
            reply({
              ok: true,
              action: 'load_anime',
              anime: anime.title,
              epNo,
              mode: modeOverride ?? ctx.aniMode,
            })
            return
          }

          if (ev.action === 'play_episode') {
            if (!ctx.selectedAnime) {
              reply({ ok: false, error: 'No anime is loaded yet. Use action="load_anime" first.' })
              return
            }
            const epNo = typeof payload.epNo === 'string' && payload.epNo.trim() ? payload.epNo.trim() : ''
            if (!epNo) {
              reply({ ok: false, error: 'Missing epNo.' })
              return
            }
            const modeOverride = payload.mode === 'dub' ? 'dub' : payload.mode === 'sub' ? 'sub' : undefined
            const ts = typeof payload.timestamp === 'number' && Number.isFinite(payload.timestamp) ? payload.timestamp : null
            if (ts !== null && ts > 0) pendingSeekRef.current = ts
            setLeftSection('sources')
            const result = await ctx.playAnimeEpisode(
              ctx.selectedAnime,
              epNo,
              modeOverride ?? ctx.aniMode,
              ctx.aniQuality,
              ctx.aniEpisodes,
            )
            if (!result?.ok) {
              reply({ ok: false, error: result?.error || 'Failed to play episode.' })
              return
            }
            reply({
              ok: true,
              action: 'play_episode',
              anime: ctx.selectedAnime.title,
              epNo,
              mode: modeOverride ?? ctx.aniMode,
            })
            return
          }

          reply({ ok: false, error: `Unsupported player command: ${ev.action}` })
        } catch (err) {
          reply({ ok: false, error: reason(err) })
        }
      },
    )
    void desk.call('loregate:ready', true).catch(() => {})
    return () => {
      void desk.call('loregate:ready', false).catch(() => {})
      off?.()
    }
  }, [])

  const runAniSearch = async (rawArgs: string) => {
    let q = rawArgs.trim()
    let mode: 'sub' | 'dub' = aniMode
    let qual = aniQuality
    let epArg: string | undefined

    if (/\s--dub\b/i.test(q)) {
      mode = 'dub'
      setAniMode('dub')
      q = q.replace(/\s--dub\b/gi, '').trim()
    } else if (/\s--sub\b/i.test(q)) {
      mode = 'sub'
      setAniMode('sub')
      q = q.replace(/\s--sub\b/gi, '').trim()
    }
    const qMatch = q.match(/(?:^|\s)(?:-q|--quality)\s+(\S+)/i)
    if (qMatch) {
      qual = qMatch[1]
      setAniQuality(qual)
      q = q.replace(qMatch[0], ' ').trim()
    }
    const epMatch = q.match(/(?:^|\s)(?:-e|--episode)\s+(\S+)/i)
    if (epMatch) {
      epArg = epMatch[1]
      q = q.replace(epMatch[0], ' ').trim()
    }

    if (!q) {
      appendLine('info', 'Usage: ani <anime name> [-e <ep>] [--dub] [-q 1080p|720p|best]')
      return
    }

    appendLine('info', `[anime] Searching HiAnime for "${q}"…`)
    try {
      const results = (await desk.call('loregate:ani:search', q)) as AniSearchResult[]
      setAniResults(results)
      if (!results.length) {
        appendLine('err', `No results found for "${q}".`)
        setTermStage('idle')
        return
      }
      if (results.length === 1 || epArg) {
        await selectAnime(results[0], epArg, mode, qual)
        return
      }
      setTermStage('pick-anime')
      results.slice(0, 12).forEach((r, idx) => {
        appendLine('out', `  [${idx + 1}] ${r.title}`, {
          label: 'Select',
          onClick: () => void selectAnime(r),
        })
      })
      appendLine('info', 'Type a number (1–' + Math.min(results.length, 12) + ') or click Select.')
    } catch (e) {
      appendLine('err', reason(e))
    }
  }

  const executeTerminalCommand = async (rawCmd: string) => {
    const cmd = rawCmd.trim()
    if (!cmd) return
    setCmdHistory((prev) => [cmd, ...prev.filter((c) => c !== cmd)].slice(0, 50))
    setHistIdx(-1)
    appendLine('cmd', `$ ${cmd}`)

    if (cmd === 'clear' || cmd === 'cls') {
      setTermLines([])
      return
    }
    if (cmd === 'help') {
      appendLine(
        'info',
        [
          'Commands:',
          '  ani <query> [-e N] [--dub] [-q 1080p]  Search & play anime in the left player',
          '  ep <N> [--dub|--sub] [-q 720p]         Play episode N of selected anime',
          '  sub | dub                              Switch audio mode',
          '  clear                                  Clear terminal',
          '  <any shell command>                    Runs directly in bash',
        ].join('\n'),
      )
      return
    }
    if (cmd === 'sub' || cmd === 'dub') {
      setAniMode(cmd)
      appendLine('info', `[anime] Mode set to ${cmd}.`)
      if (selectedAnime && playingEp) {
        await playAnimeEpisode(selectedAnime, playingEp.epNo, cmd, aniQuality)
      }
      return
    }

    // Numeric selection while picking anime or episode
    if (/^\d+$/.test(cmd)) {
      const n = Number(cmd)
      if (termStage === 'pick-anime' && aniResults[n - 1]) {
        await selectAnime(aniResults[n - 1])
        return
      }
      if (termStage === 'pick-ep' && selectedAnime) {
        await playAnimeEpisode(selectedAnime, cmd)
        return
      }
    }

    if (/^(ani|ani-cli)(\s|$)/i.test(cmd)) {
      const rest = cmd.replace(/^(ani-cli|ani)\s*/i, '')
      await runAniSearch(rest)
      return
    }

    if (/^ep\s+/i.test(cmd) && selectedAnime) {
      let rest = cmd.replace(/^ep\s+/i, '').trim()
      let mode = aniMode
      if (/--dub\b/i.test(rest)) {
        mode = 'dub'
        rest = rest.replace(/--dub\b/gi, '').trim()
      } else if (/--sub\b/i.test(rest)) {
        mode = 'sub'
        rest = rest.replace(/--sub\b/gi, '').trim()
      }
      const epNo = rest.split(/\s+/)[0]
      if (epNo) {
        await playAnimeEpisode(selectedAnime, epNo, mode, aniQuality)
        return
      }
    }

    // Real bash command execution
    setShellBusy(true)
    try {
      await desk.call('loregate:shell:run', TERM_RUN_ID, cmd)
    } catch (e) {
      setShellBusy(false)
      appendLine('err', reason(e))
    }
  }

  const handleTermSubmit = (e: React.FormEvent) => {
    e.preventDefault()
  }
  void handleTermSubmit
  void executeTerminalCommand
  void aniResults
  void termStage
  void shellBusy

  const currentEpIdx = playingEp ? aniEpisodes.findIndex((e) => e.epNo === playingEp.epNo) : -1
  const prevEp = currentEpIdx > 0 ? aniEpisodes[currentEpIdx - 1] : null
  const nextEp = currentEpIdx >= 0 && currentEpIdx < aniEpisodes.length - 1 ? aniEpisodes[currentEpIdx + 1] : null

  const glowLive = ambi.enabled && leftSection === 'sources' && activeMedia.mode === 'video'

  const ambiStyle = {
    '--lg-ambi-opacity': String(ambi.opacity / 100),
    '--lg-ambi-blur': `${ambi.blur}px`,
    '--lg-ambi-spread': String(ambi.spread / 100),
    '--lg-ambi-edge': `${ambi.edge}%`,
    '--lg-ambi-sat': `${ambi.saturation}%`,
    '--lg-ambi-bright': `${ambi.brightness}%`,
    '--lg-glass': String(ambi.glass / 100),
    '--lg-sub-size': `${(subSize / 100) * 1.15}rem`,
  } as CSSProperties

  return (
    <div
      ref={shellRef}
      className={`orbit-editor-shell loregate-shell${leftSection === 'sources' ? ' watch-mode' : ''}${glowLive ? ' ambilight-on' : ''}${active ? '' : ' is-hidden'}`}
      style={ambiStyle}
    >
      {/* Directional Ambilight Glow Layer (aligned pixel-for-pixel to the video box via direct DOM sync) */}
      <div className="loregate-ambilight-layer" aria-hidden="true">
        <canvas
          ref={ambilightRef}
          width={48}
          height={27}
          className={`loregate-ambilight-canvas${glowLive ? ' on' : ''}`}
        />
      </div>

      {/* External Outer-Chrome Header */}
      <header className="orbit-editor-topbar">
        <div className="orbit-editor-topbar-left">
          <span className="orbit-editor-title-btn" style={{ cursor: 'default' }}>
            <GateSvg />
            <span className="orbit-editor-title-text">Loregate</span>
          </span>
        </div>

        {leftSection === 'exports' ? (
          <div className="orbit-editor-topbar-center" />
        ) : (
        <div className="orbit-editor-topbar-center">
          <div className="loregate-search-wrap" ref={searchWrapRef}>
            <form
              className="loregate-search-box"
              onSubmit={(e) => {
                e.preventDefault()
                if (searchTimerRef.current !== null) {
                  window.clearTimeout(searchTimerRef.current)
                  searchTimerRef.current = null
                }
                void triggerHeaderSearch(searchQuery)
              }}
            >
              <IconSearch />
              <input
                type="text"
                value={searchQuery}
                onFocus={() => {
                  if (searchQuery.trim() && (searchResults.length > 0 || searchLoading)) setSearchOpen(true)
                }}
                onChange={(e) => handleHeaderSearchChange(e.target.value)}
                placeholder={adultMode ? 'Search 18+ (HStream)…' : 'Search anime…'}
                aria-label={adultMode ? 'Search 18+' : 'Search anime'}
              />
              {searchQuery && (
                <button
                  type="button"
                  className="loregate-search-clear"
                  onClick={() => {
                    setSearchQuery('')
                    setSearchResults([])
                    setSearchOpen(false)
                  }}
                  aria-label="Clear search"
                >
                  ×
                </button>
              )}
            </form>

            {searchOpen && (
              <div className="loregate-search-pop" role="listbox" aria-label="Anime search results">
                {searchLoading ? (
                  <div className="loregate-search-state">Searching…</div>
                ) : searchResults.length === 0 ? (
                  <div className="loregate-search-state">No anime found for &quot;{searchQuery.trim()}&quot;</div>
                ) : (
                  searchResults.slice(0, 14).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className="loregate-search-item"
                      onClick={() => {
                        setSearchOpen(false)
                        setLeftSection('sources')
                        void selectAnime(item, '1')
                      }}
                    >
                      {item.poster ? (
                        <img src={item.poster} alt="" className="loregate-search-poster" loading="lazy" />
                      ) : (
                        <div className="loregate-search-poster placeholder" />
                      )}
                      <div className="loregate-search-meta">
                        <span className="loregate-search-title">{item.title}</span>
                        {(item.subCount || item.dubCount) && (
                          <div className="loregate-search-badges">
                            {item.subCount && <span>SUB {item.subCount}</span>}
                            {item.dubCount && <span>DUB {item.dubCount}</span>}
                          </div>
                        )}
                      </div>
                    </button>
                  ))
                )}
              </div>
            )}
          </div>
        </div>
        )}

        <div className="orbit-editor-topbar-right">
          <OrbitCollabButton
            variant="default"
            kind="watch"
            targetId={selectedAnime?.id || 'watch'}
            targetName={selectedAnime?.title ? (playingEp?.epNo ? `${selectedAnime.title} · Ep ${playingEp.epNo}` : selectedAnime.title) : 'Watch party'}
            allowHost={Boolean(selectedAnime?.id && playingEp?.epNo)}
            className="orbit-editor-side-toggle orbit-collab-btn-flat"
            collab={collab}
          />
          {leftSection !== 'exports' && (
          <div className="loregate-ambi-wrap" ref={ambiMenuRef}>
            <button
              type="button"
              className={`btn ghost small orbit-editor-side-toggle${ambi.enabled ? ' on' : ''}`}
              onClick={() => setAmbiOpen((o) => !o)}
              title="Ambient Lighting Settings"
              aria-label="Ambient Lighting Settings"
              aria-expanded={ambiOpen}
              style={{ gap: 5, padding: '0 8px' }}
            >
              <AmbilightSvg />
              <span style={{ fontSize: 11.5 }}>Glow</span>
            </button>

            {ambiOpen && (
              <div className="loregate-ambi-pop" role="dialog" aria-label="Ambient lighting settings">
                <div className="loregate-ambi-pop-head">
                  <span>Ambient Light</span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <button
                      type="button"
                      className="btn ghost small"
                      style={{ height: 22, padding: '0 7px', fontSize: 11 }}
                      onClick={() => setAmbi(DEFAULT_AMBILIGHT)}
                    >
                      Reset
                    </button>
                    <label className="loregate-switch">
                      <input
                        type="checkbox"
                        checked={ambi.enabled}
                        onChange={(e) => setAmbi((p) => ({ ...p, enabled: e.target.checked }))}
                      />
                      <span />
                    </label>
                  </div>
                </div>

                {(
                  [
                    ['opacity', 'Intensity', 0, 100, '%'],
                    ['blur', 'Blur', 0, 180, 'px'],
                    ['spread', 'Spread', 100, 220, '%'],
                    ['edge', 'Edge reach', 20, 95, '%'],
                    ['saturation', 'Saturation', 50, 250, '%'],
                    ['brightness', 'Brightness', 50, 180, '%'],
                    ['smoothing', 'Response speed', 5, 100, '%'],
                    ['fps', 'Frame rate', 10, 60, ' fps'],
                    ['glass', 'Panel glass darkness', 20, 90, '%'],
                  ] as const
                ).map(([key, label, min, max, unit]) => (
                  <label key={key} className="loregate-ambi-slider">
                    <div className="loregate-ambi-slider-row">
                      <span>{label}</span>
                      <code>
                        {ambi[key]}
                        {unit}
                      </code>
                    </div>
                    <input
                      type="range"
                      min={min}
                      max={max}
                      value={ambi[key]}
                      onChange={(e) =>
                        setAmbi((prev) => ({ ...prev, [key]: Number(e.target.value) }))
                      }
                    />
                  </label>
                ))}
              </div>
            )}
          </div>
          )}
        </div>
      </header>

      {/* Outer Workspace: Full-Width Rounded Inner Sheet */}
      <div className="orbit-editor-workspace">
        <div
          className={`orbit-editor-body${leftSection === 'sources' ? ' loregate-sources-scroll' : leftSection === 'workspace' ? ' loregate-workspace-scroll' : ' loregate-wiki-scroll'}`}
          style={
            leftSection === 'sources'
              ? { display: 'flex', flexDirection: 'column', gap: 18, padding: '14px 18px 40px', overflowY: 'auto' }
              : leftSection === 'workspace'
                ? { display: 'flex', flexDirection: 'column', padding: '16px 22px 48px', overflowY: 'auto' }
                : { display: 'flex', flexDirection: 'column', padding: '22px 28px 40px', overflowY: 'auto' }
          }
        >
          {/* Sources stays mounted (hidden via CSS when viewing Workspace/Exports) so playback never stops */}
          <div
            style={{
              display: leftSection === 'sources' ? 'flex' : 'none',
              flexDirection: 'column',
              gap: 20,
              width: '100%',
            }}
          >
              {/* Sources Top Row: Exact 16:9 Video (width-driven) | Equal-Height Episodes Sidebar */}
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'minmax(0, 1fr) 260px',
                  gap: 12,
                  alignItems: 'stretch',
                  width: '100%',
                  flexShrink: 0,
                }}
              >
                {/* Left Column: Unboxed Anime Title + Exact 16:9 Video */}
                <div
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 6,
                    minWidth: 0,
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      height: 24,
                      maxWidth: '100%',
                      flexShrink: 0,
                      padding: '0 2px',
                    }}
                  >
                    <span
                      className="loregate-head-pill"
                      title={selectedAnime?.title}
                      style={{
                        fontSize: 13,
                        fontWeight: 600,
                        color: 'var(--ink)',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {selectedAnime?.title || 'No anime selected'}
                    </span>
                  </div>

                  {/* Video Window with Custom Controls & Hover Timeline Preview */}
                  <div
                    ref={videoWrapRef}
                    className="loregate-video-wrap"
                    style={{
                      ...(activeMedia.mode === 'video' && isPlaying && !controlsVisible ? { cursor: 'none' } : {}),
                    }}
                    onMouseEnter={bumpControls}
                    onMouseMove={bumpControls}
                    onMouseLeave={() => {
                      hideControlsNow()
                      handleTimelineLeave()
                    }}
                  >
                  {activeMedia.mode === 'video' ? (
                    <>
                      <video
                        ref={videoRef}
                        key={activeMedia.hlsUrl || activeMedia.src}
                        src={activeMedia.hlsUrl ? undefined : activeMedia.src}
                        autoPlay
                        crossOrigin="anonymous"
                        onClick={handleTogglePlay}
                        onDoubleClick={handleToggleFullscreen}
                        onPlay={() => setIsPlaying(true)}
                        onPause={() => setIsPlaying(false)}
                        onTimeUpdate={(e) => setCurTime(e.currentTarget.currentTime)}
                        onLoadedMetadata={(e) => {
                          setDuration(e.currentTarget.duration || 0)
                          e.currentTarget.volume = volume
                          e.currentTarget.muted = muted
                        }}
                        onDurationChange={(e) => setDuration(e.currentTarget.duration || 0)}
                        onError={() => {
                          if (activeMedia.hlsUrl) return
                          if (
                            activeMedia.src.includes('/loregate/stream?') &&
                            !activeMedia.src.includes('format=webm')
                          ) {
                            appendLine('info', '[player] Switching stream to WebM (open codec) for Electron playback…')
                            setActiveMedia((prev) => ({
                              ...prev,
                              src: `${prev.src}&format=webm`,
                            }))
                          } else {
                            setPlayerError('Video playback failed on the current stream.')
                            appendLine('err', '[player] Video playback error on current stream.')
                          }
                        }}
                        style={{ width: '100%', height: '100%', objectFit: 'contain', background: '#000', cursor: 'pointer' }}
                      >
                        {activeMedia.subUrl && (
                          <track kind="subtitles" src={activeMedia.subUrl} srcLang="en" label="English" default />
                        )}
                      </video>

                      {/* Hidden lightweight preview video for instant timeline thumbnails */}
                      <video
                        ref={previewVideoRef}
                        muted
                        playsInline
                        preload="metadata"
                        crossOrigin="anonymous"
                        onSeeked={drawPreviewFrame}
                        style={{ position: 'fixed', width: 1, height: 1, opacity: 0, pointerEvents: 'none' }}
                      />

                      {/* Positioned Subtitle Overlay (never clipped at bottom, glides above controls) */}
                      {subsOn && activeCueText && (
                        <div className={`loregate-sub-overlay${controlsVisible || !isPlaying || playerMenuOpen ? ' lifted' : ''}`}>
                          <span>{activeCueText}</span>
                        </div>
                      )}

                      {/* Custom Player Overlay Controls (Floating Dark Glass Pills + Settings Menu) */}
                      <div className={`loregate-player-bar${controlsVisible || !isPlaying || playerMenuOpen ? ' show' : ''}`}>
                        {/* Timeline with Yellow OP/ED Markers, Cyan Thumb & Hover Preview */}
                        <div
                          className="loregate-timeline"
                          onMouseMove={handleTimelineHover}
                          onMouseLeave={handleTimelineLeave}
                          onClick={handleTimelineClick}
                        >
                          {hoverSeek && (
                            <div
                              className="loregate-preview-pop"
                              style={{ left: `${Math.max(10, Math.min(90, hoverSeek.pct * 100))}%` }}
                            >
                              <canvas
                                ref={previewCanvasRef}
                                width={160}
                                height={90}
                                className="loregate-preview-canvas"
                                style={{ opacity: previewReady ? 1 : 0.35 }}
                              />
                              <span className="loregate-preview-time">{formatTime(hoverSeek.time)}</span>
                            </div>
                          )}
                          <div className="loregate-timeline-track">
                            {duration > 0 &&
                              (playingEp?.skipTimes ?? []).map((seg, idx) => (
                                <div
                                  key={`${seg.type}-${idx}`}
                                  className="loregate-timeline-skip"
                                  style={{
                                    left: `${Math.max(0, Math.min(100, (seg.start / duration) * 100))}%`,
                                    width: `${Math.max(0.5, ((seg.end - seg.start) / duration) * 100)}%`,
                                  }}
                                />
                              ))}
                            <div
                              className="loregate-timeline-fill"
                              style={{ width: duration > 0 ? `${Math.min(100, (curTime / duration) * 100)}%` : '0%' }}
                            />
                            {hoverSeek && (
                              <div
                                className="loregate-timeline-hover"
                                style={{ width: `${hoverSeek.pct * 100}%` }}
                              />
                            )}
                          </div>
                          <div
                            className="loregate-timeline-thumb"
                            style={{ left: duration > 0 ? `${Math.min(100, (curTime / duration) * 100)}%` : '0%' }}
                          />
                        </div>

                        <div className="loregate-player-row">
                          {/* Left Floating Pill: Play + Volume + Time */}
                          <div className="loregate-pill-cluster">
                            <button type="button" className="loregate-icon-btn" onClick={handleTogglePlay} title={isPlaying ? 'Pause' : 'Play'}>
                              {isPlaying ? <PauseSvg /> : <PlaySvg />}
                            </button>

                            <div
                              className="loregate-vol-wrap"
                              onMouseEnter={() => setVolHover(true)}
                              onMouseLeave={() => setVolHover(false)}
                            >
                              <button
                                type="button"
                                className="loregate-icon-btn"
                                onClick={() => {
                                  const next = !muted
                                  setMuted(next)
                                  if (videoRef.current) videoRef.current.muted = next
                                }}
                                title={muted ? 'Unmute' : 'Mute'}
                              >
                                <VolumeSvg muted={muted || volume === 0} />
                              </button>
                              {volHover && (
                                <input
                                  type="range"
                                  min={0}
                                  max={1}
                                  step={0.05}
                                  value={muted ? 0 : volume}
                                  onChange={(e) => {
                                    const val = Number(e.target.value)
                                    setVolume(val)
                                    setMuted(val === 0)
                                    if (videoRef.current) {
                                      videoRef.current.volume = val
                                      videoRef.current.muted = val === 0
                                    }
                                  }}
                                  className="loregate-vol-slider"
                                  aria-label="Volume"
                                />
                              )}
                            </div>

                            <span className="loregate-player-time">
                              {formatTime(curTime)} / {formatTime(duration)}
                            </span>
                          </div>

                          {/* Right Floating Pill: -10s, +10s, +85s, Screenshot, Download, Settings, PiP, Fullscreen */}
                          <div className="loregate-pill-cluster" ref={playerMenuRef} style={{ position: 'relative' }}>
                            <button type="button" className="loregate-icon-btn" onClick={() => handleSkip(-10)} title="Rewind 10s">
                              <SkipBack10Svg />
                            </button>
                            <button type="button" className="loregate-icon-btn" onClick={() => handleSkip(10)} title="Forward 10s">
                              <SkipFwdSvg secs={10} />
                            </button>
                            <button type="button" className="loregate-icon-btn" onClick={handleSkipOp} title="Skip OP / +85s">
                              <SkipFwdSvg secs={85} />
                            </button>
                            <button type="button" className="loregate-icon-btn" onClick={handleScreenshot} title="Save current frame PNG">
                              <CameraSvg />
                            </button>
                            <button type="button" className="loregate-icon-btn" onClick={handleDownloadEpisode} title="Download episode">
                              <DownloadSvg />
                            </button>
                            <button
                              type="button"
                              className={`loregate-icon-btn${playerMenuOpen ? ' on' : ''}`}
                              onClick={() => {
                                setPlayerMenuOpen((o) => !o)
                                setPlayerMenuPage('root')
                              }}
                              title="Player Settings"
                            >
                              <GearSvg />
                            </button>
                            <button type="button" className="loregate-icon-btn" onClick={() => void handleTogglePip()} title="Picture-in-Picture">
                              <PipSvg />
                            </button>
                            <button type="button" className="loregate-icon-btn" onClick={handleToggleFullscreen} title="Fullscreen">
                              <FullscreenSvg />
                            </button>

                            {/* Frosted Dark Settings Popover */}
                            {playerMenuOpen && (
                              <div className="loregate-vmenu" role="menu" aria-label="Video settings">
                                {playerMenuPage === 'root' ? (
                                  <>
                                    <button type="button" className="loregate-vmenu-row" onClick={() => setPlayerMenuPage('speed')}>
                                      <span>Playback Speed</span>
                                      <small>{playbackSpeed === 1 ? 'Normal' : `${playbackSpeed}x`} ›</small>
                                    </button>
                                    <button type="button" className="loregate-vmenu-row" onClick={() => setPlayerMenuPage('quality')}>
                                      <span>Quality</span>
                                      <small>{playingEp?.quality || 'Auto'} ›</small>
                                    </button>
                                    <button type="button" className="loregate-vmenu-row" onClick={() => setPlayerMenuPage('subtitles')}>
                                      <span>Subtitles</span>
                                      <small>{activeMedia.subUrl ? (subsOn ? 'English' : 'Off') : 'None'} ›</small>
                                    </button>
                                    <button type="button" className="loregate-vmenu-row" onClick={() => setPlayerMenuPage('subSize')}>
                                      <span>Subtitle Size</span>
                                      <small>{subSize}% ›</small>
                                    </button>
                                    <button type="button" className="loregate-vmenu-row" onClick={() => setPlayerMenuPage('subTiming')}>
                                      <span>Subtitle Timing</span>
                                      <small>{subTiming >= 0 ? `${subTiming.toFixed(1)}s` : `${subTiming.toFixed(1)}s`} ›</small>
                                    </button>
                                    <button type="button" className="loregate-vmenu-row" onClick={() => setPlayerMenuPage('volBoost')}>
                                      <span>Volume Boost</span>
                                      <small>{volBoost === 1 ? 'Off' : `${Math.round(volBoost * 100)}%`} ›</small>
                                    </button>
                                    <button type="button" className="loregate-vmenu-row" onClick={() => setPlayerMenuPage('audio')}>
                                      <span>Audio Tracks</span>
                                      <small>{(playingEp?.mode || aniMode) === 'dub' ? 'English (Dub)' : 'Native (Sub)'} ›</small>
                                    </button>
                                  </>
                                ) : playerMenuPage === 'speed' ? (
                                  <>
                                    <button type="button" className="loregate-vmenu-back" onClick={() => setPlayerMenuPage('root')}>‹ Playback Speed</button>
                                    {[0.5, 0.75, 1, 1.25, 1.5, 2].map((r) => (
                                      <button key={r} type="button" className={`loregate-vmenu-row${playbackSpeed === r ? ' on' : ''}`} onClick={() => { handleSetSpeed(r); setPlayerMenuPage('root') }}>
                                        <span>{r === 1 ? 'Normal' : `${r}x`}</span>
                                        {playbackSpeed === r && <small>✓</small>}
                                      </button>
                                    ))}
                                  </>
                                ) : playerMenuPage === 'quality' ? (
                                  <>
                                    <button type="button" className="loregate-vmenu-back" onClick={() => setPlayerMenuPage('root')}>‹ Quality</button>
                                    {(playingEp?.variants ?? []).map((v) => (
                                      <button
                                        key={v.quality}
                                        type="button"
                                        className={`loregate-vmenu-row${playingEp?.quality === v.quality ? ' on' : ''}`}
                                        onClick={() => {
                                          if (selectedAnime && playingEp) {
                                            pendingSeekRef.current = videoRef.current?.currentTime ?? 0
                                            setAniQuality(v.quality)
                                            void playAnimeEpisode(selectedAnime, playingEp.epNo, playingEp.mode, v.quality)
                                          }
                                          setPlayerMenuOpen(false)
                                        }}
                                      >
                                        <span>{v.quality}</span>
                                        {playingEp?.quality === v.quality && <small>✓</small>}
                                      </button>
                                    ))}
                                  </>
                                ) : playerMenuPage === 'subtitles' ? (
                                  <>
                                    <button type="button" className="loregate-vmenu-back" onClick={() => setPlayerMenuPage('root')}>‹ Subtitles</button>
                                    <button type="button" className={`loregate-vmenu-row${!subsOn ? ' on' : ''}`} onClick={() => { handleToggleSubs(false); setPlayerMenuPage('root') }}>
                                      <span>Off</span>
                                      {!subsOn && <small>✓</small>}
                                    </button>
                                    {activeMedia.subUrl && (
                                      <button type="button" className={`loregate-vmenu-row${subsOn ? ' on' : ''}`} onClick={() => { handleToggleSubs(true); setPlayerMenuPage('root') }}>
                                        <span>English</span>
                                        {subsOn && <small>✓</small>}
                                      </button>
                                    )}
                                  </>
                                ) : playerMenuPage === 'subSize' ? (
                                  <>
                                    <button type="button" className="loregate-vmenu-back" onClick={() => setPlayerMenuPage('root')}>‹ Subtitle Size</button>
                                    {[75, 100, 125, 150, 175].map((sz) => (
                                      <button key={sz} type="button" className={`loregate-vmenu-row${subSize === sz ? ' on' : ''}`} onClick={() => { setSubSize(sz); setPlayerMenuPage('root') }}>
                                        <span>{sz}%</span>
                                        {subSize === sz && <small>✓</small>}
                                      </button>
                                    ))}
                                  </>
                                ) : playerMenuPage === 'subTiming' ? (
                                  <>
                                    <button type="button" className="loregate-vmenu-back" onClick={() => setPlayerMenuPage('root')}>‹ Subtitle Timing</button>
                                    <div className="loregate-vmenu-timing">
                                      <button type="button" className="btn ghost small" onClick={() => handleShiftSubTiming(-0.2)}>-0.2s</button>
                                      <code>{subTiming.toFixed(1)}s</code>
                                      <button type="button" className="btn ghost small" onClick={() => handleShiftSubTiming(0.2)}>+0.2s</button>
                                    </div>
                                  </>
                                ) : playerMenuPage === 'volBoost' ? (
                                  <>
                                    <button type="button" className="loregate-vmenu-back" onClick={() => setPlayerMenuPage('root')}>‹ Volume Boost</button>
                                    {[1, 1.25, 1.5, 2].map((b) => (
                                      <button key={b} type="button" className={`loregate-vmenu-row${volBoost === b ? ' on' : ''}`} onClick={() => { handleSetVolBoost(b); setPlayerMenuPage('root') }}>
                                        <span>{b === 1 ? 'Off' : `${Math.round(b * 100)}%`}</span>
                                        {volBoost === b && <small>✓</small>}
                                      </button>
                                    ))}
                                  </>
                                ) : (
                                  <>
                                    <button type="button" className="loregate-vmenu-back" onClick={() => setPlayerMenuPage('root')}>‹ Audio Tracks</button>
                                    {(['sub', 'dub'] as const).map((m) => {
                                      const cur = (playingEp?.mode || aniMode) === m
                                      return (
                                        <button
                                          key={m}
                                          type="button"
                                          className={`loregate-vmenu-row${cur ? ' on' : ''}`}
                                          onClick={() => {
                                            setAniMode(m)
                                            if (selectedAnime && playingEp && playingEp.mode !== m) {
                                              pendingSeekRef.current = videoRef.current?.currentTime ?? 0
                                              void playAnimeEpisode(selectedAnime, playingEp.epNo, m, playingEp.quality)
                                            }
                                            setPlayerMenuOpen(false)
                                          }}
                                        >
                                          <span>{m === 'sub' ? 'Native (Sub)' : 'English (Dub)'}</span>
                                          {cur && <small>✓</small>}
                                        </button>
                                      )
                                    })}
                                  </>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    </>
                  ) : activeMedia.mode === 'iframe' ? (
                    <iframe
                      key={activeMedia.src}
                      src={activeMedia.src}
                      title="Loregate Source Window"
                      allow="autoplay; fullscreen; picture-in-picture"
                      allowFullScreen
                      style={{ width: '100%', height: '100%', border: 'none', background: '#000' }}
                    />
                  ) : pausedIdleEp ? (
                    <div className="orbit-scripts-empty" style={{ border: 'none', background: 'transparent' }}>
                      <p style={{ color: 'var(--ink)', fontWeight: 600, fontSize: 13.5 }}>
                        Stream paused while away
                      </p>
                      <p>
                        {pausedIdleEp.anime.title} · Ep {pausedIdleEp.epNo} ({pausedIdleEp.mode})
                      </p>
                      <button
                        type="button"
                        className="btn small"
                        style={{ marginTop: 8 }}
                        onClick={() =>
                          void playAnimeEpisode(
                            pausedIdleEp.anime,
                            pausedIdleEp.epNo,
                            pausedIdleEp.mode,
                            pausedIdleEp.quality,
                          )
                        }
                      >
                        Resume Ep {pausedIdleEp.epNo}
                      </button>
                    </div>
                  ) : (
                    <div className="orbit-scripts-empty" style={{ border: 'none', background: 'transparent' }}>
                      <p style={{ color: 'var(--ink)', fontWeight: 600, fontSize: 13.5 }}>
                        Loregate Anime Player
                      </p>
                      <p>
                        Use the search bar above to pick an anime and start watching.
                      </p>
                    </div>
                  )}

                  {resolvingEp && !playerError && (
                    <div className="loregate-player-error" role="status" style={{ background: 'rgba(5, 5, 6, 0.86)' }}>
                      <span style={{ color: 'var(--ink)', font: '500 12.5px var(--mono)' }}>
                        Loading {resolvingEp.title}
                        {resolvingEp.epNo ? ` · Ep ${resolvingEp.epNo}` : ''}
                        {resolvingEp.epNo ? ` (${resolvingEp.mode})` : ''}…
                      </span>
                    </div>
                  )}

                  {playerError && (
                    <div className="loregate-player-error" role="alert">
                      <span>{playerError}</span>
                      <div style={{ display: 'flex', gap: 8 }}>
                        {(lastAttempt || (selectedAnime && playingEp)) && (
                          <button
                            type="button"
                            className="btn small"
                            onClick={() => {
                              const t = lastAttempt ?? {
                                anime: selectedAnime!,
                                epNo: playingEp!.epNo,
                                mode: playingEp!.mode,
                                quality: playingEp!.quality,
                              }
                              void playAnimeEpisode(t.anime, t.epNo, t.mode, t.quality)
                            }}
                          >
                            Retry
                          </button>
                        )}
                        {lastAttempt && lastAttempt.mode === 'dub' && (
                          <button
                            type="button"
                            className="btn small quiet"
                            onClick={() =>
                              void playAnimeEpisode(lastAttempt.anime, lastAttempt.epNo, 'sub', lastAttempt.quality)
                            }
                          >
                            Try Sub
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                  </div>
                </div>

                {/* Right Column: Unboxed EPISODES Header + Scrollable Episodes Box (matches exact 16:9 video height) */}
                <div
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 6,
                    minWidth: 0,
                    minHeight: 0,
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 6,
                      height: 24,
                      flexShrink: 0,
                      padding: '0 2px',
                    }}
                  >
                    <span className="loregate-head-pill" style={{ font: '600 11.5px var(--mono)', color: 'var(--ink)' }}>
                      EPISODES{aniEpisodes.length > 0 ? ` (${aniEpisodes.length})` : ''}
                    </span>
                    {playingEp && selectedAnime && (
                      <div style={{ display: 'flex', gap: 4 }}>
                        <button
                          type="button"
                          className="btn ghost small"
                          style={{ height: 22, padding: '0 7px', fontSize: 11 }}
                          disabled={!prevEp}
                          onClick={() => prevEp && void playAnimeEpisode(selectedAnime, prevEp.epNo)}
                        >
                          Prev
                        </button>
                        <button
                          type="button"
                          className="btn ghost small"
                          style={{ height: 22, padding: '0 7px', fontSize: 11 }}
                          disabled={!nextEp}
                          onClick={() => nextEp && void playAnimeEpisode(selectedAnime, nextEp.epNo)}
                        >
                          Next
                        </button>
                      </div>
                    )}
                  </div>

                  <aside
                    className="loregate-panel"
                    style={{
                      position: 'relative',
                      flex: 1,
                      minHeight: 0,
                      borderRadius: 12,
                      border: '1px solid var(--line)',
                      background: 'var(--ground)',
                      overflow: 'hidden',
                    }}
                  >
                  <div
                    style={{
                      position: 'absolute',
                      inset: 0,
                      overflowY: 'auto',
                      padding: 6,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 4,
                    }}
                  >
                    {aniEpisodes.length > 0 && selectedAnime ? (
                      aniEpisodes.map((ep) => {
                        const active = playingEp?.epNo === ep.epNo
                        return (
                          <button
                            key={ep.epId}
                            type="button"
                            onClick={() => void playAnimeEpisode(selectedAnime, ep.epNo)}
                            title={ep.title ? `Ep ${ep.epNo}: ${ep.title}` : `Episode ${ep.epNo}`}
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              gap: 8,
                              width: '100%',
                              padding: '7px 9px',
                              borderRadius: 8,
                              border: `1px solid ${active ? 'var(--ink)' : 'var(--line)'}`,
                              background: active ? 'var(--ink)' : 'transparent',
                              color: active ? 'var(--ground)' : 'var(--ink)',
                              textAlign: 'left',
                              cursor: 'pointer',
                              flexShrink: 0,
                            }}
                          >
                            <span
                              style={{
                                font: '600 11.5px var(--mono)',
                                opacity: active ? 0.9 : 0.65,
                                flexShrink: 0,
                              }}
                            >
                              Ep {ep.epNo}
                            </span>
                            <span
                              style={{
                                fontSize: 12,
                                fontWeight: active ? 600 : 400,
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                                minWidth: 0,
                                flex: 1,
                              }}
                            >
                              {ep.title || `Episode ${ep.epNo}`}
                            </span>
                          </button>
                        )
                      })
                    ) : (
                      <div
                        style={{
                          padding: '16px 10px',
                          fontSize: 12,
                          color: 'var(--dim)',
                          lineHeight: 1.5,
                        }}
                      >
                        Search an anime in the top bar to list its episodes here.
                      </div>
                    )}
                  </div>
                  </aside>
                </div>
              </div>

              {/* Sources Bottom: Unboxed Expandable Episode Comments (scrolls naturally with page) */}
              <section className="loregate-comments-section">
                <div className="loregate-comments-head">
                  <span className="loregate-comments-title loregate-head-pill">
                    COMMENTS{commentsTotal > 0 ? ` (${commentsTotal})` : ''}
                  </span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <button
                      type="button"
                      className={`btn small ${commentsSort === 'top' ? 'primary' : 'ghost'}`}
                      style={{ height: 24, padding: '0 9px', fontSize: 11.5 }}
                      onClick={() => setCommentsSort('top')}
                    >
                      Top
                    </button>
                    <button
                      type="button"
                      className={`btn small ${commentsSort === 'newest' ? 'primary' : 'ghost'}`}
                      style={{ height: 24, padding: '0 9px', fontSize: 11.5 }}
                      onClick={() => setCommentsSort('newest')}
                    >
                      Newest
                    </button>
                    {selectedAnime && playingEp && (
                      <button
                        type="button"
                        className="btn ghost small"
                        style={{ height: 24, padding: '0 9px', fontSize: 11.5 }}
                        disabled={commentsLoading}
                        onClick={() => void loadComments(selectedAnime.title, playingEp.epNo, 1, commentsSort, commentsSlug)}
                      >
                        Refresh
                      </button>
                    )}
                  </div>
                </div>

                <div className="loregate-comments-list">
                  {!selectedAnime || !playingEp ? (
                    <span className="loregate-comments-empty">
                      Pick an anime and episode to view comments.
                    </span>
                  ) : commentsLoading && comments.length === 0 ? (
                    <span className="loregate-comments-empty">Loading comments…</span>
                  ) : commentsError && comments.length === 0 ? (
                    <span className="loregate-comments-empty" style={{ color: '#f87171' }}>
                      Could not load comments: {commentsError}
                    </span>
                  ) : comments.length === 0 ? (
                    <span className="loregate-comments-empty">
                      No comments found for {selectedAnime.title} · Ep {playingEp.epNo}.
                    </span>
                  ) : (
                    <>
                      {comments.map((c) => {
                        const isHiddenSpoiler = c.isSpoiler && !revealedSpoilers[c.id]
                        return (
                          <div key={c.id} className="loregate-comment-row">
                            {c.avatar ? (
                              <img src={c.avatar} alt="" className="loregate-comment-ava" loading="lazy" />
                            ) : (
                              <div className="loregate-comment-ava placeholder">
                                {c.author.slice(0, 1).toUpperCase()}
                              </div>
                            )}
                            <div className="loregate-comment-main">
                              <div className="loregate-comment-meta">
                                <b>{c.author}</b>
                                {c.time && <span className="loregate-comment-time">{c.time}</span>}
                              </div>
                              {isHiddenSpoiler ? (
                                <button
                                  type="button"
                                  className="loregate-comment-spoiler"
                                  onClick={() => setRevealedSpoilers((p) => ({ ...p, [c.id]: true }))}
                                >
                                  Spoiler — click to reveal
                                </button>
                              ) : (
                                <p className="loregate-comment-text">{c.content}</p>
                              )}
                              {(c.likes > 0 || c.replyCount > 0) && (
                                <div className="loregate-comment-foot">
                                  {c.likes > 0 && <span>▲ {c.likes}</span>}
                                  {c.replyCount > 0 && <span>{c.replyCount} {c.replyCount === 1 ? 'reply' : 'replies'}</span>}
                                </div>
                              )}
                            </div>
                          </div>
                        )
                      })}
                      {commentsHasMore && (
                        <button
                          type="button"
                          className="btn ghost small"
                          style={{ alignSelf: 'flex-start', marginTop: 6 }}
                          disabled={commentsLoading}
                          onClick={() =>
                            void loadComments(
                              selectedAnime.title,
                              playingEp.epNo,
                              commentsPage + 1,
                              commentsSort,
                              commentsSlug,
                            )
                          }
                        >
                          {commentsLoading ? 'Loading…' : 'Load more comments'}
                        </button>
                      )}
                    </>
                  )}
                </div>
              </section>
          </div>

          {leftSection === 'workspace' && (
            <OrbitLoregateWorkspace
              active={active && leftSection === 'workspace'}
              ambiEnabled={ambi.enabled}
              adultMode={adultMode}
              onToggleAdultMode={(next) => {
                setAdultMode(next)
                setSearchResults([])
                setSearchOpen(false)
              }}
              continueList={continueList}
              onRemoveContinue={handleRemoveContinue}
              onResumeContinue={handleResumeContinue}
              onWatchDiscoverAnime={(a, m, epNo, hi) => void handleWatchDiscoverAnime(a, m, epNo, hi)}
            />
          )}

          {leftSection === 'exports' && (
            <OrbitLoregateWiki
              active={active && leftSection === 'exports'}
              watchAnimeTitle={selectedAnime?.title}
            />
          )}
        </div>
      </div>
    </div>
  )
}
