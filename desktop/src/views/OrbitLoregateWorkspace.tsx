import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { desk, reason } from '../lib/desk'
import { ChoiceSelect } from '../ui/Select'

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
  score?: number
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

export type ContinueWatchingItem = {
  animeId: string
  title: string
  poster?: string
  epNo: string
  epTitle?: string
  mode: 'sub' | 'dub'
  currentTime: number
  duration: number
  updatedAt: number
}

type ReanimeComment = {
  id: string
  author: string
  avatar?: string
  time: string
  content: string
  likes: number
  replyCount: number
  isSpoiler?: boolean
}

type ReanimeCommentsPage = {
  ok: boolean
  total: number
  hasMore: boolean
  comments: ReanimeComment[]
  error?: string
}

type EpisodeMetaItem = {
  epNo: string
  title?: string
  overview?: string
  image?: string
  airdate?: string
}

function fmtAirDate(raw?: string): string {
  if (!raw) return ''
  const d = new Date(raw)
  if (Number.isNaN(d.getTime())) return raw
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }).toUpperCase()
}

function GridViewIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3.5" y="3.5" width="7" height="7" rx="1.5" />
      <rect x="13.5" y="3.5" width="7" height="7" rx="1.5" />
      <rect x="3.5" y="13.5" width="7" height="7" rx="1.5" />
      <rect x="13.5" y="13.5" width="7" height="7" rx="1.5" />
    </svg>
  )
}

function ListViewIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3.5" y="4.5" width="17" height="4.5" rx="1.2" />
      <rect x="3.5" y="11" width="17" height="4.5" rx="1.2" />
      <rect x="3.5" y="17.5" width="17" height="2.5" rx="1" />
    </svg>
  )
}

function SearchMiniIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="11" cy="11" r="7.5" />
      <path d="m20 20-3.8-3.8" />
    </svg>
  )
}

export const CONTINUE_STORAGE_KEY = 'orbit.loregate.continue'

export function loadContinueWatching(): ContinueWatchingItem[] {
  try {
    const raw = localStorage.getItem(CONTINUE_STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

export function saveContinueWatching(items: ContinueWatchingItem[]) {
  try {
    localStorage.setItem(CONTINUE_STORAGE_KEY, JSON.stringify(items.slice(0, 16)))
  } catch {}
}

function fmtSec(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '00:00'
  const t = Math.floor(sec)
  const m = Math.floor(t / 60)
  const s = t % 60
  return `${m < 10 ? `0${m}` : m}:${s < 10 ? `0${s}` : s}`
}

function fmtCountdown(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return 'Soon'
  const d = Math.floor(sec / 86400)
  const h = Math.floor((sec % 86400) / 3600)
  const m = Math.floor((sec % 3600) / 60)
  if (d > 0) return `${d}d ${h}h`
  if (h > 0) return `${h}h ${m}m`
  return `${m}m`
}

function PlayIcon({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M7 5.2v13.6a1 1 0 0 0 1.5.86l11.2-6.8a1 1 0 0 0 0-1.72L8.5 4.34A1 1 0 0 0 7 5.2Z" />
    </svg>
  )
}

function InfoIcon({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9.5" />
      <path d="M12 16v-4.5M12 8h.01" />
    </svg>
  )
}

function StarIcon({ size = 11 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="m12 2.4 2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.3l-5.9 3.1 1.2-6.5-4.8-4.6 6.6-.9L12 2.4Z" />
    </svg>
  )
}

function OrbitAnimeCard({
  anime,
  onWatch,
  onDetails,
}: {
  anime: DiscoverAnime
  onWatch: (anime: DiscoverAnime) => void
  onDetails: (anime: DiscoverAnime) => void
}) {
  const bioRef = useRef<HTMLDivElement>(null)
  const [bioHeight, setBioHeight] = useState(0)

  useLayoutEffect(() => {
    const el = bioRef.current
    if (!el) return
    const measure = () => setBioHeight(Math.ceil(el.getBoundingClientRect().height))
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [anime.synopsis, anime.genres.length])

  const metaParts = [
    anime.format,
    anime.duration ? `${anime.duration}m` : null,
    anime.studio || (anime.seasonYear ? String(anime.seasonYear) : null),
  ].filter(Boolean)

  return (
    <article
      className="orbit-card lg-anime-card"
      style={{ '--orbit-bio-h': `${bioHeight}px` } as CSSProperties}
      onClick={() => onDetails(anime)}
    >
      {anime.coverImage ? (
        <img
          src={anime.coverImage}
          alt={anime.title}
          className="orbit-card-bg-image"
          loading="lazy"
        />
      ) : (
        <div className="orbit-card-bg-fallback" />
      )}
      <div className="orbit-card-gradient-overlay" />

      {/* Top Bar: Rating / Episode Stats Pill + Quick Hover Actions */}
      <div className="orbit-card-top-bar">
        <div className="orbit-card-stats-pill">
          {anime.score !== undefined && (
            <span className="orbit-card-stat-item lg-star-stat">
              <StarIcon />
              {anime.score.toFixed(1)}
            </span>
          )}
          {(anime.episodes || anime.nextAiring) && (
            <span className="orbit-card-stat-item">
              {anime.nextAiring
                ? `EP ${Math.max(1, anime.nextAiring.episode - 1)}${anime.episodes ? `/${anime.episodes}` : ''}`
                : `${anime.episodes} EP`}
            </span>
          )}
        </div>

        <div className="orbit-card-actions-group">
          <button
            type="button"
            className="orbit-card-action-btn"
            title={`Watch ${anime.title}`}
            onClick={(e) => {
              e.stopPropagation()
              onWatch(anime)
            }}
          >
            <PlayIcon size={13} />
          </button>
        </div>
      </div>

      {/* Bottom Slide-Up Content Area (Exact Orbit Bot-Card Hover Reveal) */}
      <div className="orbit-card-content-area">
        <div className="orbit-card-head">
          <h4 className="orbit-card-title">{anime.title}</h4>
          {metaParts.length > 0 && (
            <div className="lg-card-meta-row">
              {metaParts.join(' · ')}
            </div>
          )}
        </div>

        <div ref={bioRef} className="orbit-card-bio-hover-preview">
          {anime.synopsis && (
            <p className="orbit-card-bio-hover-text">{anime.synopsis}</p>
          )}
        </div>
      </div>
    </article>
  )
}

export function OrbitLoregateWorkspace({
  active,
  ambiEnabled = true,
  adultMode = false,
  onToggleAdultMode,
  continueList,
  onRemoveContinue,
  onResumeContinue,
  onWatchDiscoverAnime,
}: {
  active: boolean
  ambiEnabled?: boolean
  adultMode?: boolean
  onToggleAdultMode?: (next: boolean) => void
  continueList: ContinueWatchingItem[]
  onRemoveContinue: (animeId: string) => void
  onResumeContinue: (item: ContinueWatchingItem) => void
  onWatchDiscoverAnime: (
    anime: DiscoverAnime,
    mode?: 'sub' | 'dub',
    epNo?: string,
    resolvedHiAnime?: { id: string; title: string; poster?: string },
  ) => void
}) {
  void ambiEnabled
  const rootRef = useRef<HTMLDivElement>(null)
  const [data, setData] = useState<DiscoverPayload | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const [heroIdx, setHeroIdx] = useState(0)
  const [heroPaused, setHeroPaused] = useState(false)
  const [trendRange, setTrendRange] = useState<'day' | 'week' | 'month'>('day')
  const [airingPage, setAiringPage] = useState(0)
  const [browseTab, setBrowseTab] = useState<'popular' | 'topRated' | 'upcoming'>('popular')

  // Full-page Orbit-style Anime Detail View state
  const [detailBase, setDetailBase] = useState<DiscoverAnime | null>(null)
  const [detailFull, setDetailFull] = useState<DiscoverAnime | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailTab, setDetailTab] = useState<'episodes' | 'overview' | 'characters' | 'comments'>('episodes')
  const [detailMode, setDetailMode] = useState<'sub' | 'dub'>('sub')
  const [detailEpisodes, setDetailEpisodes] = useState<{ epId: string; epNo: string; title?: string; isFiller?: boolean }[]>([])
  const [detailEpMeta, setDetailEpMeta] = useState<Record<string, EpisodeMetaItem>>({})
  const [epViewMode, setEpViewMode] = useState<'grid' | 'list'>('grid')
  const [epSearch, setEpSearch] = useState('')
  const [epPage, setEpPage] = useState(0)
  const [detailHiAnime, setDetailHiAnime] = useState<{ id: string; title: string; poster?: string; subCount?: string; dubCount?: string } | null>(null)
  const [detailEpisodesLoading, setDetailEpisodesLoading] = useState(false)
  const [detailComments, setDetailComments] = useState<ReanimeComment[]>([])
  const [detailCommentsTotal, setDetailCommentsTotal] = useState(0)
  const [detailCommentsLoading, setDetailCommentsLoading] = useState(false)
  const [revealedSpoilers, setRevealedSpoilers] = useState<Record<string, boolean>>({})
  const detailReqRef = useRef(0)

  const loadDiscover = async (force = false, adult = adultMode) => {
    setLoading(true)
    setError(null)
    try {
      const res = (await desk.call('loregate:discover', force, adult)) as DiscoverPayload
      if (res?.ok) {
        setData(res)
        setHeroIdx(0)
        setAiringPage(0)
      } else {
        setError(res?.error || 'Could not load anime catalog.')
      }
    } catch (e) {
      setError(reason(e))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    setHeroIdx(0)
    if (!active) return
    void loadDiscover(false, adultMode)
  }, [active, adultMode])

  // Auto-advance Hero Spotlight every 7s when visible and not hovered
  const heroItems = data?.hero ?? []
  useEffect(() => {
    if (!active || heroPaused || heroItems.length <= 1 || detailBase) return
    const t = window.setInterval(() => {
      setHeroIdx((i) => (i + 1) % heroItems.length)
    }, 7000)
    return () => window.clearInterval(t)
  }, [active, heroPaused, heroItems.length, detailBase])

  const closeDetails = () => {
    detailReqRef.current++
    setDetailBase(null)
    setDetailFull(null)
  }

  // Close Details view on Escape
  useEffect(() => {
    if (!detailBase && !detailFull) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeDetails()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [detailBase, detailFull])

  const openDetails = async (anime: DiscoverAnime) => {
    const reqId = ++detailReqRef.current
    setDetailBase(anime)
    setDetailFull(null)
    setDetailTab('episodes')
    setDetailEpisodes([])
    setDetailEpMeta({})
    setEpSearch('')
    setEpPage(0)
    setDetailHiAnime(null)
    setDetailComments([])
    setDetailCommentsTotal(0)
    setRevealedSpoilers({})
    setDetailLoading(true)
    setDetailEpisodesLoading(true)
    setDetailCommentsLoading(true)

    // Scroll Workspace container back to top smoothly
    const scrollHost = rootRef.current?.closest('.orbit-editor-body')
    if (scrollHost) scrollHost.scrollTop = 0

    // 1. Fetch full AniList detail (cast + similar anime)
    void (async () => {
      try {
        const res = (await desk.call('loregate:anime:detail', anime.anilistId)) as {
          ok: boolean
          anime?: DiscoverAnime
        }
        if (reqId === detailReqRef.current && res?.ok && res.anime) setDetailFull(res.anime)
      } catch {} finally {
        if (reqId === detailReqRef.current) setDetailLoading(false)
      }
    })()

    // 2. Resolve episodes list in parallel (HiAnime for Anime mode, HStream for 18+ mode)
    void (async () => {
      try {
        const provider = adultMode ? 'hstream' : 'hianime'
        const queries = [anime.title, anime.romajiTitle].filter((q): q is string => Boolean(q && q.trim()))
        for (const q of queries) {
          const results = (await desk.call('loregate:ani:search', q, provider)) as { id: string; title: string; poster?: string }[]
          if (reqId !== detailReqRef.current) return
          if (Array.isArray(results) && results.length > 0) {
            const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
            const target = norm(q)
            const best =
              results.find((r) => norm(r.title) === target) ??
              results.find((r) => norm(r.title).includes(target) || target.includes(norm(r.title))) ??
              results[0]
            setDetailHiAnime(best)
            const eps = (await desk.call('loregate:ani:episodes', best.id)) as {
              epId: string
              epNo: string
              title?: string
              isFiller?: boolean
            }[]
            if (reqId === detailReqRef.current && Array.isArray(eps)) {
              setDetailEpisodes(eps)
            }
            break
          }
        }
      } catch {} finally {
        if (reqId === detailReqRef.current) setDetailEpisodesLoading(false)
      }
    })()

    // 2b. Fetch per-episode thumbnails, overviews, and air dates from AniZip in parallel
    void (async () => {
      try {
        const res = (await desk.call('loregate:anime:episodes-meta', anime.anilistId)) as {
          ok: boolean
          episodes?: Record<string, EpisodeMetaItem>
        }
        if (reqId === detailReqRef.current && res?.ok && res.episodes) {
          setDetailEpMeta(res.episodes)
        }
      } catch {}
    })()

    // 3. Fetch Ep 1 fan comments in parallel
    void (async () => {
      try {
        const res = (await desk.call('loregate:comments', {
          animeTitle: anime.title,
          epNo: '1',
          page: 1,
          sort: 'top',
        })) as ReanimeCommentsPage
        if (reqId === detailReqRef.current && res?.ok) {
          setDetailComments(res.comments ?? [])
          setDetailCommentsTotal(res.total ?? 0)
        }
      } catch {} finally {
        if (reqId === detailReqRef.current) setDetailCommentsLoading(false)
      }
    })()
  }

  const currentHero = heroItems[heroIdx % Math.max(1, heroItems.length)] ?? null
  const trendingList =
    trendRange === 'day'
      ? data?.trendingDay ?? []
      : trendRange === 'week'
        ? data?.trendingWeek ?? []
        : data?.trendingMonth ?? []

  const airingAll = data?.airingNow ?? []
  const AIRING_PAGE_SIZE = 10
  const airingMaxPage = Math.max(0, Math.ceil(airingAll.length / AIRING_PAGE_SIZE) - 1)
  const airingSlice = airingAll.slice(airingPage * AIRING_PAGE_SIZE, (airingPage + 1) * AIRING_PAGE_SIZE)

  const browseList =
    browseTab === 'popular'
      ? data?.popular ?? []
      : browseTab === 'topRated'
        ? data?.topRated ?? []
        : data?.upcoming ?? []

  const shownDetail = detailFull ?? detailBase
  const detailResume = shownDetail
    ? continueList.find((c) => c.title.toLowerCase() === shownDetail.title.toLowerCase())
    : undefined

  if (shownDetail) {
    const similarList = shownDetail.similar ?? []
    const epTotal = detailEpisodes.length || shownDetail.episodes || 0
    return (
      <div ref={rootRef} className="lg-ws-root">
        <div className="orbit-detail-shell">
          {/* Top Crumb Bar (exact Orbit Bot Detail bar) */}
          <div className="orbit-crumb">
            <button
              type="button"
              className="btn ghost small"
              onClick={closeDetails}
            >
              ‹ Back to Home
            </button>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              {shownDetail.studio && (
                <span style={{ font: '500 12px var(--mono)', color: 'var(--muted)' }}>
                  {shownDetail.studio}
                </span>
              )}
              {shownDetail.seasonYear && (
                <span className="lg-hero-pill">{shownDetail.seasonYear}</span>
              )}
            </div>
          </div>

          {/* Two-Column Orbit Detail Grid */}
          <div className="orbit-detail-grid">
            {/* Left Sticky Poster + Stats + Primary Watch CTA */}
            <div className="orbit-poster-col">
              <div className="orbit-poster">
                {shownDetail.coverImage ? (
                  <img src={shownDetail.coverImage} alt={shownDetail.title} />
                ) : (
                  <div className="orbit-card-bg-fallback" />
                )}
              </div>

              <div className="orbit-stat-row">
                <div className="orbit-stat-box">
                  <b>{shownDetail.score !== undefined ? `★ ${shownDetail.score.toFixed(1)}` : '—'}</b>
                  <span>SCORE</span>
                </div>
                <div className="orbit-stat-box">
                  <b>{epTotal > 0 ? epTotal : '—'}</b>
                  <span>EPISODES</span>
                </div>
                <div className="orbit-stat-box">
                  <b>{shownDetail.duration ? `${shownDetail.duration}m` : shownDetail.format || '—'}</b>
                  <span>{shownDetail.duration ? 'DURATION' : 'FORMAT'}</span>
                </div>
              </div>

              <div className="orbit-action-stack">
                <button
                  type="button"
                  className="btn solid"
                  style={{ width: '100%', height: 40, justifyContent: 'center', gap: 8, fontWeight: 600 }}
                  onClick={() => {
                    if (detailResume) onResumeContinue(detailResume)
                    else onWatchDiscoverAnime(shownDetail, detailMode, '1', detailHiAnime ?? undefined)
                  }}
                >
                  <PlayIcon size={14} />
                  <span>{detailResume ? `Resume Ep ${detailResume.epNo}` : 'Watch Ep 1'}</span>
                </button>

                <div className="orbit-action-pair">
                  <button
                    type="button"
                    className={`btn ghost small${detailMode === 'sub' ? ' lg-mode-on' : ''}`}
                    style={{ justifyContent: 'center' }}
                    onClick={() => setDetailMode('sub')}
                  >
                    SUB
                  </button>
                  <button
                    type="button"
                    className={`btn ghost small${detailMode === 'dub' ? ' lg-mode-on' : ''}`}
                    style={{ justifyContent: 'center' }}
                    onClick={() => setDetailMode('dub')}
                  >
                    DUB
                  </button>
                </div>

                {shownDetail.nextAiring && (
                  <div className="lg-detail-airing-box">
                    Ep {shownDetail.nextAiring.episode} airs in {fmtCountdown(shownDetail.nextAiring.timeUntilAiring)}
                  </div>
                )}
              </div>
            </div>

            {/* Right Main Column: Title, Tags, Orbit 4-Tab Bar, Tab Content */}
            <div className="orbit-main-col">
              <div>
                <h1 className="lg-orbit-detail-title">{shownDetail.title}</h1>
                {shownDetail.romajiTitle && (
                  <div className="lg-orbit-detail-sub">{shownDetail.romajiTitle}</div>
                )}
                <div className="lg-orbit-detail-tags">
                  {shownDetail.status && <span className="lg-orbit-tag strong">{shownDetail.status}</span>}
                  {shownDetail.format && <span className="lg-orbit-tag">{shownDetail.format}</span>}
                  {shownDetail.genres.map((g) => (
                    <span key={g} className="lg-orbit-tag">{g}</span>
                  ))}
                </div>
              </div>

              {/* Orbit-style 4-Tab Bar: Episodes (in place of Bio) | Overview | Characters | Comments */}
              <div className="orbit-detail-tabs" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={detailTab === 'episodes'}
                  className={`orbit-detail-tab${detailTab === 'episodes' ? ' on' : ''}`}
                  onClick={() => setDetailTab('episodes')}
                >
                  Episodes{epTotal > 0 ? ` (${epTotal})` : ''}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={detailTab === 'overview'}
                  className={`orbit-detail-tab${detailTab === 'overview' ? ' on' : ''}`}
                  onClick={() => setDetailTab('overview')}
                >
                  Overview
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={detailTab === 'characters'}
                  className={`orbit-detail-tab${detailTab === 'characters' ? ' on' : ''}`}
                  onClick={() => setDetailTab('characters')}
                >
                  Characters{shownDetail.characters?.length ? ` (${shownDetail.characters.length})` : ''}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={detailTab === 'comments'}
                  className={`orbit-detail-tab${detailTab === 'comments' ? ' on' : ''}`}
                  onClick={() => setDetailTab('comments')}
                >
                  Comments{detailCommentsTotal > 0 ? ` (${detailCommentsTotal})` : ''}
                </button>
              </div>

              {/* Tab Panel Card (matching Orbit Bio/Personality panel) */}
              <div className="lg-orbit-tab-panel">
                {detailTab === 'episodes' && (() => {
                  const q = epSearch.trim().toLowerCase()
                  const filtered = q
                    ? detailEpisodes.filter((ep) => {
                        const meta = detailEpMeta[ep.epNo]
                        const t = (meta?.title || ep.title || '').toLowerCase()
                        return ep.epNo.toLowerCase().includes(q) || t.includes(q)
                      })
                    : detailEpisodes
                  const pageSize = epViewMode === 'list' ? 15 : 100
                  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize))
                  const safePage = Math.min(epPage, totalPages - 1)
                  const pageItems = filtered.slice(safePage * pageSize, (safePage + 1) * pageSize)
                  const activeEpNo = detailResume?.epNo || detailEpisodes[0]?.epNo
                  const hasDub = Boolean(detailHiAnime?.dubCount && Number(detailHiAnime.dubCount) > 0)

                  return (
                    <div className="lg-ep-browser">
                      {/* Header Toolbar: Episodes + Count + Range Selector | SUB/DUB + Grid/List Toggle */}
                      <div className="lg-ep-toolbar">
                        <div className="lg-ep-toolbar-left">
                          <span className="lg-ep-heading">Episodes</span>
                          {detailEpisodes.length > 0 && (
                            <span className="lg-ep-count-pill">{detailEpisodes.length}</span>
                          )}
                          {totalPages > 1 && (
                            <ChoiceSelect
                              value={String(safePage)}
                              ariaLabel="Episode range"
                              variant="chip"
                              minWidth={110}
                              options={Array.from({ length: totalPages }).map((_, idx) => {
                                const first = filtered[idx * pageSize]?.epNo ?? String(idx * pageSize + 1)
                                const last =
                                  filtered[Math.min(filtered.length - 1, (idx + 1) * pageSize - 1)]?.epNo ??
                                  String((idx + 1) * pageSize)
                                return { value: String(idx), label: `${first}-${last}` }
                              })}
                              onChange={(v) => setEpPage(Number(v))}
                            />
                          )}
                        </div>

                        <div className="lg-ep-toolbar-right">
                          <div className="lg-seg-pills">
                            <button
                              type="button"
                              className={`lg-seg-pill${detailMode === 'sub' ? ' on' : ''}`}
                              onClick={() => setDetailMode('sub')}
                            >
                              SUB
                            </button>
                            <button
                              type="button"
                              className={`lg-seg-pill${detailMode === 'dub' ? ' on' : ''}`}
                              onClick={() => setDetailMode('dub')}
                            >
                              DUB
                            </button>
                          </div>

                          <button
                            type="button"
                            className="lg-ep-view-btn"
                            title={epViewMode === 'grid' ? 'Switch to detailed list view (15 per page)' : 'Switch to compact grid view'}
                            onClick={() => {
                              setEpViewMode((m) => (m === 'grid' ? 'list' : 'grid'))
                              setEpPage(0)
                            }}
                          >
                            {epViewMode === 'grid' ? <ListViewIcon /> : <GridViewIcon />}
                          </button>
                        </div>
                      </div>

                      {/* Episode Search Bar */}
                      <div className="lg-ep-search-wrap">
                        <input
                          type="text"
                          className="lg-ep-search-input"
                          value={epSearch}
                          onChange={(e) => {
                            setEpSearch(e.target.value)
                            setEpPage(0)
                          }}
                          placeholder="Search episodes..."
                          aria-label="Search episodes"
                        />
                        <span className="lg-ep-search-icon">
                          <SearchMiniIcon />
                        </span>
                      </div>

                      {/* Episode Grid or Detailed List (15 per page) */}
                      {detailEpisodesLoading ? (
                        <div className="lg-detail-muted">Loading episodes…</div>
                      ) : pageItems.length === 0 ? (
                        <div className="lg-detail-muted">
                          {detailEpisodes.length === 0
                            ? 'No playable episodes matched yet. Click Watch Ep 1 to search & play directly.'
                            : `No episodes matching "${epSearch.trim()}".`}
                        </div>
                      ) : epViewMode === 'grid' ? (
                        <div className="lg-ep-grid">
                          {pageItems.map((ep) => {
                            const meta = detailEpMeta[ep.epNo]
                            const isCurrent = activeEpNo === ep.epNo
                            const tip = `${ep.epNo}. ${meta?.title || ep.title || `Episode ${ep.epNo}`}${ep.isFiller ? ' (Filler)' : ''}`
                            return (
                              <button
                                key={ep.epId || ep.epNo}
                                type="button"
                                title={tip}
                                className={`lg-ep-tile${isCurrent ? ' active' : ''}${ep.isFiller ? ' filler' : ''}`}
                                onClick={() =>
                                  onWatchDiscoverAnime(shownDetail, detailMode, ep.epNo, detailHiAnime ?? undefined)
                                }
                              >
                                {ep.epNo}
                              </button>
                            )
                          })}
                        </div>
                      ) : (
                        <div className="lg-ep-cards">
                          {pageItems.map((ep) => {
                            const meta = detailEpMeta[ep.epNo]
                            const isCurrent = activeEpNo === ep.epNo
                            const epNumPad = /^\d+$/.test(ep.epNo) && ep.epNo.length < 2 ? `0${ep.epNo}` : ep.epNo
                            const epTitle = meta?.title || ep.title || `Episode ${ep.epNo}`
                            const air = fmtAirDate(meta?.airdate)
                            return (
                              <button
                                key={ep.epId || ep.epNo}
                                type="button"
                                className={`lg-ep-card${isCurrent ? ' active' : ''}${ep.isFiller ? ' filler' : ''}`}
                                onClick={() =>
                                  onWatchDiscoverAnime(shownDetail, detailMode, ep.epNo, detailHiAnime ?? undefined)
                                }
                              >
                                <div className="lg-ep-card-thumb">
                                  {meta?.image ? (
                                    <img src={meta.image} alt={epTitle} loading="lazy" />
                                  ) : (
                                    <div className="lg-ep-card-thumb-empty">
                                      <span className="lg-ep-card-playbox">
                                        <PlayIcon size={13} />
                                      </span>
                                    </div>
                                  )}
                                  <div className="lg-ep-card-thumb-hover">
                                    <PlayIcon size={15} />
                                  </div>
                                </div>

                                <div className="lg-ep-card-body">
                                  <div className="lg-ep-card-title">
                                    <span className="lg-ep-card-num">{epNumPad}.</span> {epTitle}
                                  </div>
                                  {meta?.overview && (
                                    <p className="lg-ep-card-desc">{meta.overview}</p>
                                  )}
                                  <div className="lg-ep-card-foot">
                                    <div className="lg-ep-card-badges">
                                      <span className={`lg-ep-badge${detailMode === 'sub' ? ' on' : ''}`}>SUB</span>
                                      {(hasDub || detailMode === 'dub') && (
                                        <span className={`lg-ep-badge${detailMode === 'dub' ? ' on' : ''}`}>DUB</span>
                                      )}
                                      {ep.isFiller && <span className="lg-ep-badge filler">FILLER</span>}
                                    </div>
                                    {air && <span className="lg-ep-card-date">{air}</span>}
                                  </div>
                                </div>
                              </button>
                            )
                          })}
                        </div>
                      )}

                      {/* Pagination Bar when multiple pages exist */}
                      {totalPages > 1 && (
                        <div className="lg-ep-pager-bar">
                          <button
                            type="button"
                            className="lg-mini-btn"
                            disabled={safePage <= 0}
                            onClick={() => setEpPage((p) => Math.max(0, p - 1))}
                          >
                            ‹ Prev
                          </button>
                          <span className="lg-ep-pager-info">
                            Page {safePage + 1} / {totalPages}
                          </span>
                          <button
                            type="button"
                            className="lg-mini-btn"
                            disabled={safePage >= totalPages - 1}
                            onClick={() => setEpPage((p) => Math.min(totalPages - 1, p + 1))}
                          >
                            Next ›
                          </button>
                        </div>
                      )}
                    </div>
                  )
                })()}

                {detailTab === 'overview' && (
                  <>
                    <div className="lg-orbit-panel-head">
                      <span>SYNOPSIS &amp; DETAILS</span>
                      {shownDetail.popularity && <span>{shownDetail.popularity.toLocaleString()} members</span>}
                    </div>
                    <div className="orbit-rich-prose">
                      <p>{shownDetail.synopsis || 'No synopsis available.'}</p>
                    </div>
                  </>
                )}

                {detailTab === 'characters' && (
                  <>
                    <div className="lg-orbit-panel-head">
                      <span>CAST &amp; CHARACTERS</span>
                      <span>Click Watch to inspect scenes &amp; dialogue</span>
                    </div>
                    {detailLoading && !shownDetail.characters ? (
                      <div className="lg-detail-muted">Loading characters…</div>
                    ) : shownDetail.characters?.length ? (
                      <div className="lg-cast-grid">
                        {shownDetail.characters.map((ch) => (
                          <div key={ch.id} className="lg-cast-card">
                            {ch.image ? (
                              <img src={ch.image} alt={ch.name} loading="lazy" />
                            ) : (
                              <div className="lg-cast-fallback">{ch.name.slice(0, 1)}</div>
                            )}
                            <div className="lg-cast-name" title={ch.name}>{ch.name}</div>
                            <div className="lg-cast-role">{ch.role}</div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="lg-detail-muted">No character list available.</div>
                    )}
                  </>
                )}

                {detailTab === 'comments' && (
                  <>
                    <div className="lg-orbit-panel-head">
                      <span>EPISODE 1 COMMENTS</span>
                      {detailCommentsTotal > 0 && <span>{detailCommentsTotal} total</span>}
                    </div>
                    {detailCommentsLoading ? (
                      <div className="lg-detail-muted">Loading comments…</div>
                    ) : detailComments.length === 0 ? (
                      <div className="lg-detail-muted">No comments yet for this title.</div>
                    ) : (
                      <div className="lg-detail-comments">
                        {detailComments.map((c) => {
                          const hidden = Boolean(c.isSpoiler && !revealedSpoilers[c.id])
                          return (
                            <div key={c.id} className="lg-detail-comment">
                              <div className="lg-detail-comment-head">
                                <strong>{c.author}</strong>
                                <span>{c.time}</span>
                                {c.likes > 0 && <span>▲ {c.likes}</span>}
                              </div>
                              {hidden ? (
                                <button
                                  type="button"
                                  className="lg-mini-btn"
                                  onClick={() => setRevealedSpoilers((p) => ({ ...p, [c.id]: true }))}
                                >
                                  Show spoiler
                                </button>
                              ) : (
                                <p>{c.content}</p>
                              )}
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Bottom Full-Width Section: Similar Anime (in place of "More by this creator") */}
          {(detailLoading || similarList.length > 0) && (
            <section className="lg-section" style={{ marginTop: 12 }}>
              <div className="lg-section-head">
                <h3 className="lg-section-title">Similar Anime</h3>
                {similarList.length > 0 && (
                  <span className="lg-section-sub">{similarList.length} recommendations</span>
                )}
              </div>
              <div className="lg-anime-grid">
                {detailLoading && !similarList.length
                  ? Array.from({ length: 5 }).map((_, i) => (
                      <div key={i} className="orbit-card orbit-card-skeleton lg-anime-card" />
                    ))
                  : similarList.map((rec) => (
                      <OrbitAnimeCard
                        key={rec.anilistId}
                        anime={rec}
                        onWatch={(a) => onWatchDiscoverAnime(a, 'sub')}
                        onDetails={(a) => void openDetails(a)}
                      />
                    ))}
              </div>
            </section>
          )}
        </div>
      </div>
    )
  }

  return (
    <div ref={rootRef} className="lg-ws-root">
      {error && !data && (
        <div className="lg-ws-error">
          <span>Could not load Loregate catalog: {error}</span>
          <button type="button" className="btn ghost small" onClick={() => void loadDiscover(true)}>
            Retry
          </button>
        </div>
      )}

      {/* SECTION 1: Hero Spotlight Banner + Downward-Only Ambient Light */}
      {currentHero ? (
        <div className="lg-hero-stage">
          <div
            className="lg-hero-ambilight"
            aria-hidden="true"
            style={{
              backgroundImage: `url(${currentHero.bannerImage || currentHero.coverImage || ''})`,
            }}
          />
          <section
            className="lg-hero"
            onMouseEnter={() => setHeroPaused(true)}
            onMouseLeave={() => setHeroPaused(false)}
          >
            {onToggleAdultMode && (
              <div className="lg-hero-mode-switch" role="group" aria-label="Content provider mode">
                <span className={`lg-mode-thumb${adultMode ? ' right' : ''}`} aria-hidden="true" />
                <button
                  type="button"
                  className={`lg-mode-opt${!adultMode ? ' on' : ''}`}
                  onClick={() => onToggleAdultMode(false)}
                >
                  Anime
                </button>
                <button
                  type="button"
                  className={`lg-mode-opt${adultMode ? ' on' : ''}`}
                  onClick={() => onToggleAdultMode(true)}
                >
                  18+
                </button>
              </div>
            )}
          <div className="lg-hero-bg-clip">
            <img
              className="lg-hero-bg"
              src={currentHero.bannerImage || currentHero.coverImage || ''}
              alt=""
              aria-hidden="true"
              decoding="async"
            />
          </div>
          <div className="lg-hero-scrim" />

          <div className="lg-hero-body">
            <div className="lg-hero-meta">
              {currentHero.score !== undefined && (
                <span className="lg-hero-pill star">
                  <StarIcon />
                  {currentHero.score.toFixed(1)}
                </span>
              )}
              {currentHero.format && <span className="lg-hero-pill">{currentHero.format}</span>}
              {currentHero.seasonYear && <span className="lg-hero-pill">{currentHero.seasonYear}</span>}
              {currentHero.episodes && <span className="lg-hero-pill">{currentHero.episodes} EPS</span>}
              {currentHero.nextAiring && (
                <span className="lg-hero-pill">
                  EP {currentHero.nextAiring.episode} in {fmtCountdown(currentHero.nextAiring.timeUntilAiring)}
                </span>
              )}
            </div>

            <h2 className="lg-hero-title">{currentHero.title}</h2>

            <div className="lg-hero-actions">
              <button
                type="button"
                className="lg-hero-btn primary"
                onClick={() => onWatchDiscoverAnime(currentHero, 'sub')}
              >
                <PlayIcon size={14} />
                <span>Watch Now</span>
              </button>
              <button
                type="button"
                className="lg-hero-btn ghost"
                onClick={() => void openDetails(currentHero)}
              >
                <InfoIcon size={14} />
                <span>Details</span>
              </button>
            </div>
          </div>

          {heroItems.length > 1 && (
            <>
              <div className="lg-hero-arrows">
                <button
                  type="button"
                  className="lg-hero-arrow"
                  aria-label="Previous featured anime"
                  onClick={() => setHeroIdx((i) => (i - 1 + heroItems.length) % heroItems.length)}
                >
                  ‹
                </button>
                <button
                  type="button"
                  className="lg-hero-arrow"
                  aria-label="Next featured anime"
                  onClick={() => setHeroIdx((i) => (i + 1) % heroItems.length)}
                >
                  ›
                </button>
              </div>
              <div className="lg-hero-dots" aria-label="Featured slides">
                {heroItems.map((h, i) => (
                  <button
                    key={h.anilistId}
                    type="button"
                    className={`lg-hero-dot${i === heroIdx % heroItems.length ? ' on' : ''}`}
                    aria-label={h.title}
                    onClick={() => setHeroIdx(i)}
                  />
                ))}
              </div>
            </>
          )}
          </section>
        </div>
      ) : loading ? (
        <div className="lg-hero-stage">
          <div className="lg-hero skeleton" />
        </div>
      ) : null}

      {/* SECTION 2: Continue Watching Shelf */}
      {continueList.length > 0 && (
        <section className="lg-section">
          <div className="lg-section-head">
            <h3 className="lg-section-title">Continue Watching</h3>
            <span className="lg-section-sub">{continueList.length} saved</span>
          </div>
          <div className="lg-continue-row">
            {continueList.map((item) => {
              const pct = item.duration > 0 ? Math.min(100, Math.max(2, (item.currentTime / item.duration) * 100)) : 0
              return (
                <div
                  key={`${item.animeId}-${item.epNo}`}
                  className="lg-continue-card"
                  role="button"
                  tabIndex={0}
                  onClick={() => onResumeContinue(item)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      onResumeContinue(item)
                    }
                  }}
                >
                  <div className="lg-continue-thumb">
                    {item.poster ? (
                      <img src={item.poster} alt={item.title} loading="lazy" />
                    ) : (
                      <div className="lg-continue-placeholder" />
                    )}
                    <div className="lg-continue-scrim" />
                    <span className="lg-continue-ep">EP {item.epNo}</span>
                    <button
                      type="button"
                      className="lg-continue-remove"
                      title="Remove from Continue Watching"
                      onClick={(e) => {
                        e.stopPropagation()
                        onRemoveContinue(item.animeId)
                      }}
                    >
                      ×
                    </button>
                    <div className="lg-continue-play">
                      <PlayIcon size={16} />
                    </div>
                    <span className="lg-continue-time">
                      {fmtSec(item.currentTime)}
                      {item.duration > 0 ? ` / ${fmtSec(item.duration)}` : ''}
                    </span>
                    <div className="lg-continue-bar">
                      <div style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                  <div className="lg-continue-title" title={item.title}>
                    {item.title}
                  </div>
                  {item.epTitle && (
                    <div className="lg-continue-epname" title={item.epTitle}>
                      {item.epTitle}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </section>
      )}

      {/* SECTION 3: Two-Column Split (Main Browse Grids | Sticky Top Trending Rail) */}
      <div className="lg-ws-columns">
        {/* Left Main Column */}
        <div className="lg-ws-main">
          {/* Airing Now / Latest Episodes Grid */}
          <section className="lg-section">
            <div className="lg-section-head">
              <h3 className="lg-section-title">Airing Now</h3>
              <div className="lg-section-controls">
                <button
                  type="button"
                  className="lg-mini-btn"
                  disabled={loading}
                  onClick={() => void loadDiscover(true)}
                  title="Refresh catalog"
                >
                  Refresh
                </button>
                <div className="lg-pager">
                  <button
                    type="button"
                    className="lg-pager-btn"
                    disabled={airingPage <= 0}
                    onClick={() => setAiringPage((p) => Math.max(0, p - 1))}
                    aria-label="Previous page"
                  >
                    ‹
                  </button>
                  <button
                    type="button"
                    className="lg-pager-btn"
                    disabled={airingPage >= airingMaxPage}
                    onClick={() => setAiringPage((p) => Math.min(airingMaxPage, p + 1))}
                    aria-label="Next page"
                  >
                    ›
                  </button>
                </div>
              </div>
            </div>

            <div className="lg-anime-grid">
              {loading && !airingSlice.length
                ? Array.from({ length: 10 }).map((_, i) => (
                    <div key={i} className="orbit-card orbit-card-skeleton lg-anime-card" />
                  ))
                : airingSlice.map((anime) => (
                    <OrbitAnimeCard
                      key={anime.anilistId}
                      anime={anime}
                      onWatch={(a) => onWatchDiscoverAnime(a, 'sub')}
                      onDetails={(a) => void openDetails(a)}
                    />
                  ))}
            </div>
          </section>

          {/* Popular / Top Rated / Upcoming Shelf */}
          <section className="lg-section">
            <div className="lg-section-head">
              <h3 className="lg-section-title">Explore</h3>
              <div className="lg-seg-pills">
                {(
                  [
                    ['popular', 'Popular'],
                    ['topRated', 'Top Rated'],
                    ['upcoming', 'Upcoming'],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    className={`lg-seg-pill${browseTab === id ? ' on' : ''}`}
                    onClick={() => setBrowseTab(id)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="lg-anime-grid">
              {loading && !browseList.length
                ? Array.from({ length: 8 }).map((_, i) => (
                    <div key={i} className="orbit-card orbit-card-skeleton lg-anime-card" />
                  ))
                : browseList.slice(0, 12).map((anime) => (
                    <OrbitAnimeCard
                      key={anime.anilistId}
                      anime={anime}
                      onWatch={(a) => onWatchDiscoverAnime(a, 'sub')}
                      onDetails={(a) => void openDetails(a)}
                    />
                  ))}
            </div>
          </section>
        </div>

        {/* Right Rail: Top Trending Leaderboard (#1 - #10) */}
        <aside className="lg-ws-rail" aria-label="Top Trending">
          <div className="lg-section-head">
            <h3 className="lg-section-title">Top Trending</h3>
            <div className="lg-seg-pills">
              {(
                [
                  ['day', 'Day'],
                  ['week', 'Week'],
                  ['month', 'Month'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className={`lg-seg-pill${trendRange === id ? ' on' : ''}`}
                  onClick={() => setTrendRange(id)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="lg-trend-list">
            {loading && !trendingList.length
              ? Array.from({ length: 8 }).map((_, i) => (
                  <div key={i} className="lg-trend-row skeleton" />
                ))
              : trendingList.map((anime, idx) => (
                  <div
                    key={anime.anilistId}
                    className="lg-trend-row"
                    role="button"
                    tabIndex={0}
                    onClick={() => void openDetails(anime)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        void openDetails(anime)
                      }
                    }}
                  >
                    {(anime.bannerImage || anime.coverImage) && (
                      <div
                        className="lg-trend-bg"
                        style={{ backgroundImage: `url(${anime.bannerImage || anime.coverImage})` }}
                      />
                    )}
                    <span className={`lg-trend-rank${idx < 3 ? ' top' : ''}`}>{idx + 1}</span>
                    <div className="lg-trend-info">
                      <div className="lg-trend-title">{anime.title}</div>
                      <div className="lg-trend-meta">
                        {anime.score !== undefined && (
                          <span className="lg-star-stat">
                            <StarIcon size={10} />
                            {anime.score.toFixed(1)}
                          </span>
                        )}
                        {anime.format && <span>{anime.format}</span>}
                        {anime.episodes && <span>{anime.episodes} EP</span>}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="lg-trend-play"
                      title={`Watch ${anime.title}`}
                      onClick={(e) => {
                        e.stopPropagation()
                        onWatchDiscoverAnime(anime, 'sub')
                      }}
                    >
                      <PlayIcon size={12} />
                    </button>
                  </div>
                ))}
          </div>
        </aside>
      </div>
    </div>
  )
}
