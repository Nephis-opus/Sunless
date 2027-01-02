import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { desk } from '../../lib/desk'
import { Loader } from '../../ui/bits'
import type {
  MangaCategory,
  MangaChapter,
  MangaDetail,
  MangaDiscoverItem,
  MangaDiscoverPayload,
  MangaEditionPair,
  MangaFitMode,
  MangaLibraryState,
  MangaProgressEntry,
  MangaReadDirection,
  MangaReadingMode,
  MangaSourceId,
  MangaSourceMatch,
} from '../../../shared/manga'
import '../../manga.css'

const CATEGORIES: Array<{ id: MangaCategory; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'manga', label: 'Manga' },
  { id: 'manhwa', label: 'Manhwa' },
  { id: 'manhua', label: 'Manhua' },
]

function countryLabel(code?: string): string | null {
  if (code === 'KR') return 'Manhwa'
  if (code === 'CN') return 'Manhua'
  if (code === 'JP') return 'Manga'
  return null
}

function formatStatus(s?: string): string {
  if (!s) return ''
  return s
    .toLowerCase()
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase())
}

function shortDate(iso?: string): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
}

function sortChaptersNum(list: MangaChapter[], dir: 'desc' | 'asc'): MangaChapter[] {
  const arr = [...list]
  arr.sort((a, b) => {
    const na = parseFloat(a.chapter)
    const nb = parseFloat(b.chapter)
    const cmp =
      Number.isFinite(na) && Number.isFinite(nb) && na !== nb
        ? na - nb
        : a.chapter.localeCompare(b.chapter, undefined, { numeric: true })
    return dir === 'desc' ? -cmp : cmp
  })
  return arr
}

function defaultModeForCountry(country?: string): MangaReadingMode {
  return country === 'KR' || country === 'CN' ? 'vertical' : 'paged'
}

function defaultDirForCountry(country?: string): MangaReadDirection {
  return country === 'JP' ? 'rtl' : 'ltr'
}

function sourceName(s: MangaSourceId): string {
  if (s === 'weebcentral') return 'WeebCentral'
  if (s === 'mangakatana') return 'MangaKatana'
  if (s === 'manhwa18') return 'Manhwa18'
  return 'Toonily'
}

const ALL_SOURCES: MangaSourceId[] = ['weebcentral', 'mangakatana', 'manhwa18', 'toonily']
const SFW_SOURCES: MangaSourceId[] = ['weebcentral', 'mangakatana']

interface DropdownOption {
  value: string
  label: string
  meta?: string
}

function MangaDropdown({
  value,
  options,
  onChange,
  onOpenChange,
  searchable = false,
  surface = false,
  ariaLabel,
}: {
  value: string
  options: DropdownOption[]
  onChange: (value: string) => void
  onOpenChange?: (open: boolean) => void
  searchable?: boolean
  surface?: boolean
  ariaLabel?: string
}) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const wrapRef = useRef<HTMLDivElement>(null)
  const activeRef = useRef<HTMLButtonElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)

  const setOpenState = useCallback(
    (next: boolean) => {
      setOpen(next)
      if (!next) setQ('')
      onOpenChange?.(next)
    },
    [onOpenChange],
  )

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpenState(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        setOpenState(false)
      }
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [open, setOpenState])

  useEffect(() => {
    if (!open) return
    if (searchable && searchRef.current) searchRef.current.focus()
    window.requestAnimationFrame(() => {
      activeRef.current?.scrollIntoView({ block: 'center' })
    })
  }, [open, searchable])

  const current = options.find((o) => o.value === value)
  const filtered = useMemo(() => {
    const f = q.trim().toLowerCase()
    if (!f) return options
    return options.filter(
      (o) => o.label.toLowerCase().includes(f) || (o.meta || '').toLowerCase().includes(f),
    )
  }, [options, q])

  return (
    <div ref={wrapRef} className={`lgm-dd${open ? ' open' : ''}${surface ? ' surface' : ''}`}>
      <button
        type="button"
        className="lgm-dd-trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        onClick={(e) => {
          e.stopPropagation()
          setOpenState(!open)
        }}
      >
        <span>{current?.label || 'Select…'}</span>
        <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="m4 6 4 4 4-4" />
        </svg>
      </button>
      {open && (
        <div className="lgm-dd-menu" role="listbox" onClick={(e) => e.stopPropagation()}>
          {searchable && options.length > 10 && (
            <input
              ref={searchRef}
              className="lgm-dd-search"
              placeholder="Jump to chapter…"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          )}
          <div className="lgm-dd-list">
            {filtered.length === 0 ? (
              <div style={{ padding: '10px 9px', fontSize: 11.5, opacity: 0.5 }}>No matches</div>
            ) : (
              filtered.map((o) => {
                const isActive = o.value === value
                return (
                  <button
                    key={o.value}
                    ref={isActive ? activeRef : undefined}
                    type="button"
                    role="option"
                    aria-selected={isActive}
                    className={`lgm-dd-item${isActive ? ' on' : ''}`}
                    onClick={() => {
                      onChange(o.value)
                      setOpenState(false)
                    }}
                  >
                    <span>{o.label}</span>
                    {o.meta && <small>{o.meta}</small>}
                  </button>
                )
              })
            )}
          </div>
        </div>
      )}
    </div>
  )
}

export function OrbitMangaView({
  resetSeq = 0,
  say,
}: {
  resetSeq?: number
  say: (text: string) => void
}) {
  const [category, setCategory] = useState<MangaCategory>('all')
  const [includeAdult, setIncludeAdult] = useState<boolean>(() => {
    try { return localStorage.getItem('sl.manga.adult') === '1' } catch { return false }
  })
  const toggleAdult = useCallback(() => {
    setIncludeAdult((v) => {
      const next = !v
      try { localStorage.setItem('sl.manga.adult', next ? '1' : '0') } catch {}
      return next
    })
  }, [])
  const [discover, setDiscover] = useState<MangaDiscoverPayload | null>(null)
  const [discoverLoading, setDiscoverLoading] = useState(false)
  const [searchInput, setSearchInput] = useState('')
  const [searchResults, setSearchResults] = useState<MangaDiscoverItem[] | null>(null)
  const [searching, setSearching] = useState(false)
  const [library, setLibrary] = useState<MangaLibraryState>({ progress: {}, bookmarks: {} })

  // Active series detail
  const [selected, setSelected] = useState<MangaDetail | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [matches, setMatches] = useState<Record<MangaSourceId, MangaSourceMatch | null>>({
    weebcentral: null,
    mangakatana: null,
    manhwa18: null,
    toonily: null,
  })
  const [editions, setEditions] = useState<Partial<Record<MangaSourceId, MangaEditionPair>>>({})
  const [activeEdition, setActiveEdition] = useState<Partial<Record<MangaSourceId, 'normal' | 'uncensored'>>>({})
  const [matchingSources, setMatchingSources] = useState(false)
  const [source, setSource] = useState<MangaSourceId>('weebcentral')
  const [chaptersBySource, setChaptersBySource] = useState<Partial<Record<MangaSourceId, MangaChapter[]>>>({})
  const [chaptersLoading, setChaptersLoading] = useState<Partial<Record<MangaSourceId, boolean>>>({})
  const [chaptersError, setChaptersError] = useState<Partial<Record<MangaSourceId, string>>>({})
  const [chSort, setChSort] = useState<'desc' | 'asc'>('desc')
  const [chFilter, setChFilter] = useState('')

  // Manual source matcher
  const [matcherOpen, setMatcherOpen] = useState(false)
  const [matcherQuery, setMatcherQuery] = useState('')
  const [matcherResults, setMatcherResults] = useState<MangaSourceMatch[]>([])
  const [matcherBusy, setMatcherBusy] = useState(false)

  // Reader state
  const [readingChapter, setReadingChapter] = useState<MangaChapter | null>(null)
  const [pages, setPages] = useState<string[]>([])
  const [pagesLoading, setPagesLoading] = useState(false)
  const [pagesError, setPagesError] = useState<string | null>(null)
  const [pageIndex, setPageIndex] = useState(0)
  const [readingMode, setReadingMode] = useState<MangaReadingMode>('paged')
  const [direction, setDirection] = useState<MangaReadDirection>('rtl')
  const [fitMode, setFitMode] = useState<MangaFitMode>('height')
  const [doublePage, setDoublePage] = useState(false)
  const [barsHidden, setBarsHidden] = useState(false)
  const [chapterMenuOpen, setChapterMenuOpen] = useState(false)
  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const [isDragging, setIsDragging] = useState(false)

  const stripRef = useRef<HTMLDivElement>(null)
  const pagedRef = useRef<HTMLDivElement>(null)
  const hideTimerRef = useRef<number | null>(null)
  const saveTimerRef = useRef<number | null>(null)
  const prefetchCacheRef = useRef<Map<string, string[]>>(new Map())
  const chapterMenuOpenRef = useRef(false)
  chapterMenuOpenRef.current = chapterMenuOpen
  const zoomRef = useRef(1)
  zoomRef.current = zoom
  const panRef = useRef({ x: 0, y: 0 })
  panRef.current = pan
  const dragRef = useRef<{
    active: boolean
    moved: boolean
    startX: number
    startY: number
    originX: number
    originY: number
    scrollLeft: number
    scrollTop: number
  }>({ active: false, moved: false, startX: 0, startY: 0, originX: 0, originY: 0, scrollLeft: 0, scrollTop: 0 })
  const swipeLockRef = useRef(0)

  const clampZoom = (z: number) => Math.max(0.5, Math.min(4, Math.round(z * 100) / 100))

  const resetViewTransform = useCallback(() => {
    setZoom(1)
    setPan({ x: 0, y: 0 })
  }, [])

  const applyZoomAtPoint = useCallback((nextZoomRaw: number, clientX?: number, clientY?: number) => {
    const nextZ = clampZoom(nextZoomRaw)
    const prevZ = zoomRef.current
    if (nextZ === prevZ) return
    if (readingMode === 'paged' && pagedRef.current) {
      if (nextZ <= 1.01) {
        setZoom(nextZ)
        setPan({ x: 0, y: 0 })
        return
      }
      const rect = pagedRef.current.getBoundingClientRect()
      const cx = (clientX ?? rect.left + rect.width / 2) - (rect.left + rect.width / 2)
      const cy = (clientY ?? rect.top + rect.height / 2) - (rect.top + rect.height / 2)
      const ratio = nextZ / prevZ
      setZoom(nextZ)
      setPan((p) => ({
        x: Math.round(cx - (cx - p.x) * ratio),
        y: Math.round(cy - (cy - p.y) * ratio),
      }))
      return
    }
    if (readingMode === 'vertical' && stripRef.current) {
      const el = stripRef.current
      const prevH = Math.max(1, el.scrollHeight)
      const prevRatio = el.scrollTop / prevH
      setZoom(nextZ)
      window.requestAnimationFrame(() => {
        if (!stripRef.current) return
        stripRef.current.scrollTop = prevRatio * stripRef.current.scrollHeight
        if (nextZ > 1.01 && stripRef.current.scrollWidth > stripRef.current.clientWidth) {
          stripRef.current.scrollLeft = (stripRef.current.scrollWidth - stripRef.current.clientWidth) / 2
        }
      })
      return
    }
    setZoom(nextZ)
  }, [readingMode])

  const loadLibrary = useCallback(async () => {
    try {
      const res = (await desk.call('loregate:manga:library')) as MangaLibraryState
      if (res && typeof res === 'object') setLibrary(res)
    } catch {}
  }, [])

  const loadDiscover = useCallback(async (cat: MangaCategory, force = false, adult = includeAdult) => {
    setDiscoverLoading(true)
    try {
      const res = (await desk.call('loregate:manga:discover', force, cat, adult)) as MangaDiscoverPayload
      setDiscover(res)
    } catch (err) {
      say(err instanceof Error ? err.message : 'Failed to load manga catalog')
    } finally {
      setDiscoverLoading(false)
    }
  }, [say, includeAdult])

  useEffect(() => {
    loadLibrary()
  }, [loadLibrary])

  useEffect(() => {
    loadDiscover(category, false, includeAdult)
  }, [category, includeAdult, loadDiscover])

  // Reset to discover home when sidebar Lounge -> Manga is clicked again
  useEffect(() => {
    if (resetSeq > 0) {
      setReadingChapter(null)
      setSelected(null)
      setMatcherOpen(false)
    }
  }, [resetSeq])

  // Debounced AniList search
  useEffect(() => {
    const q = searchInput.trim()
    if (!q) {
      setSearchResults(null)
      setSearching(false)
      return
    }
    setSearching(true)
    const t = window.setTimeout(async () => {
      try {
        const list = (await desk.call('loregate:manga:search', q, category, includeAdult)) as MangaDiscoverItem[]
        setSearchResults(Array.isArray(list) ? list : [])
      } catch (err) {
        say(err instanceof Error ? err.message : 'Manga search failed')
      } finally {
        setSearching(false)
      }
    }, 320)
    return () => window.clearTimeout(t)
  }, [searchInput, category, includeAdult, say])

  const loadChaptersFor = useCallback(
    async (src: MangaSourceId, match: MangaSourceMatch | null, lang: string, force = false) => {
      if (!match) {
        setChaptersBySource((p) => ({ ...p, [src]: [] }))
        setChaptersError((p) => ({ ...p, [src]: '' }))
        return
      }
      setChaptersLoading((p) => ({ ...p, [src]: true }))
      setChaptersError((p) => ({ ...p, [src]: '' }))
      try {
        const list = (await desk.call(
          'loregate:manga:chapters',
          src,
          match.sourceSeriesId,
          lang,
          force,
        )) as MangaChapter[]
        setChaptersBySource((p) => ({ ...p, [src]: Array.isArray(list) ? list : [] }))
      } catch (err) {
        setChaptersError((p) => ({ ...p, [src]: err instanceof Error ? err.message : String(err) }))
        setChaptersBySource((p) => ({ ...p, [src]: [] }))
      } finally {
        setChaptersLoading((p) => ({ ...p, [src]: false }))
      }
    },
    [],
  )

  const openSeries = useCallback(
    async (anilistId: number, seed?: Partial<MangaDiscoverItem>, savedProgress?: MangaProgressEntry) => {
      setReadingChapter(null)
      setMatcherOpen(false)
      setChFilter('')
      setChaptersBySource({})
      setChaptersError({})
      setMatches({ weebcentral: null, mangakatana: null, manhwa18: null, toonily: null })
      setEditions({})
      setActiveEdition({})
      setDetailLoading(true)
      setMatchingSources(true)

      if (seed && seed.title) {
        setSelected({
          anilistId,
          title: seed.title,
          altTitles: seed.altTitles || [],
          cover: seed.cover,
          banner: seed.banner,
          score: seed.score,
          status: seed.status,
          format: seed.format,
          country: seed.country,
          chapters: seed.chapters,
          volumes: seed.volumes,
          year: seed.year,
          genres: seed.genres || [],
          description: seed.description,
          staff: [],
          characters: [],
          tags: [],
        })
      }

      let detail: MangaDetail | null = null
      try {
        detail = (await desk.call('loregate:manga:detail', anilistId)) as MangaDetail | null
        if (detail) setSelected(detail)
      } catch (err) {
        say(err instanceof Error ? err.message : 'Failed to load manga details')
      } finally {
        setDetailLoading(false)
      }

      const title = detail?.title || seed?.title || ''
      const altTitles = detail?.altTitles || seed?.altTitles || []
      if (!title) {
        setMatchingSources(false)
        return
      }
      setMatcherQuery(title)

      const prog = savedProgress || library.progress[String(anilistId)]
      const wantAdultSources = Boolean(includeAdult || detail?.isAdult || seed?.isAdult)
      try {
        const res = (await desk.call('loregate:manga:match', title, altTitles, wantAdultSources)) as {
          weebcentral: MangaSourceMatch | null
          mangakatana: MangaSourceMatch | null
          manhwa18: MangaSourceMatch | null
          toonily: MangaSourceMatch | null
          editions?: Partial<Record<MangaSourceId, MangaEditionPair>>
        }
        const nextEditions = res?.editions || {}
        const nextMatches: Record<MangaSourceId, MangaSourceMatch | null> = {
          weebcentral: res?.weebcentral || null,
          mangakatana: res?.mangakatana || null,
          manhwa18: res?.manhwa18 || null,
          toonily: res?.toonily || null,
        }
        const nextActiveEd: Partial<Record<MangaSourceId, 'normal' | 'uncensored'>> = {}
        for (const s of ALL_SOURCES) {
          const pair = nextEditions[s]
          if (pair?.normal) nextActiveEd[s] = 'normal'
          else if (pair?.uncensored) nextActiveEd[s] = 'uncensored'
        }
        const savedSource: MangaSourceId | null =
          prog?.source && ALL_SOURCES.includes(prog.source) ? prog.source : null
        if (savedSource && prog?.sourceSeriesId) {
          const pair = nextEditions[savedSource]
          // Respect saved edition if it matches either paired version
          if (pair?.uncensored && prog.sourceSeriesId === pair.uncensored.sourceSeriesId) {
            nextMatches[savedSource] = pair.uncensored
            nextActiveEd[savedSource] = 'uncensored'
          } else if (pair?.normal && prog.sourceSeriesId === pair.normal.sourceSeriesId) {
            nextMatches[savedSource] = pair.normal
            nextActiveEd[savedSource] = 'normal'
          } else {
            nextMatches[savedSource] = {
              source: savedSource,
              sourceSeriesId: prog.sourceSeriesId,
              title: prog.sourceTitle || title,
              score: 100,
            }
          }
        }
        setEditions(nextEditions)
        setActiveEdition(nextActiveEd)
        setMatches(nextMatches)

        const order: MangaSourceId[] = detail?.isAdult || seed?.isAdult
          ? ['manhwa18', 'toonily', 'weebcentral', 'mangakatana']
          : wantAdultSources
            ? ['weebcentral', 'mangakatana', 'manhwa18', 'toonily']
            : SFW_SOURCES
        const preferred: MangaSourceId =
          savedSource || order.find((s) => nextMatches[s]) || order[0]
        setSource(preferred)

        await Promise.all(
          (wantAdultSources ? ALL_SOURCES : SFW_SOURCES).map((s) =>
            loadChaptersFor(s, nextMatches[s], 'en'),
          ),
        )
      } catch (err) {
        say(err instanceof Error ? err.message : 'Could not match sources')
      } finally {
        setMatchingSources(false)
      }
    },
    [library.progress, loadChaptersFor, includeAdult, say],
  )

  // Switch active source automatically if preferred has 0 chapters and another matched source has chapters
  useEffect(() => {
    if (!selected || matchingSources) return
    const curList = chaptersBySource[source]
    const savedSource = library.progress[String(selected.anilistId)]?.source
    const validSaved = Boolean(savedSource && ALL_SOURCES.includes(savedSource))
    if (Array.isArray(curList) && curList.length === 0 && !validSaved) {
      const pool = includeAdult || selected.isAdult ? ALL_SOURCES : SFW_SOURCES
      const alt = pool.find((s) => s !== source && (chaptersBySource[s]?.length || 0) > 0)
      if (alt) setSource(alt)
    }
  }, [chaptersBySource, source, selected, matchingSources, library.progress, includeAdult])

  const activeChaptersRaw = chaptersBySource[source] || []
  const sortedChaptersAsc = useMemo(() => sortChaptersNum(activeChaptersRaw, 'asc'), [activeChaptersRaw])
  const visibleChapters = useMemo(() => {
    const ordered = sortChaptersNum(activeChaptersRaw, chSort)
    const f = chFilter.trim().toLowerCase()
    if (!f) return ordered
    return ordered.filter(
      (c) =>
        c.chapter.toLowerCase().includes(f) ||
        (c.title || '').toLowerCase().includes(f) ||
        (c.group || '').toLowerCase().includes(f),
    )
  }, [activeChaptersRaw, chSort, chFilter])

  const persistProgress = useCallback(
    (
      ch: MangaChapter,
      pIdx: number,
      pCount: number,
      mode: MangaReadingMode,
      dir: MangaReadDirection,
      scrollRatio?: number,
    ) => {
      if (!selected) return
      const match = matches[ch.source]
      const payload = {
        anilistId: selected.anilistId,
        title: selected.title,
        cover: selected.cover,
        country: selected.country,
        format: selected.format,
        source: ch.source,
        sourceSeriesId: match?.sourceSeriesId || '',
        sourceTitle: match?.title || selected.title,
        chapterId: ch.id,
        chapter: ch.chapter,
        chapterTitle: ch.title,
        pageIndex: pIdx,
        pageCount: pCount,
        scrollRatio,
        readingMode: mode,
        readDirection: dir,
        markRead: true,
      }
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current)
      saveTimerRef.current = window.setTimeout(async () => {
        try {
          const next = (await desk.call('loregate:manga:progress:save', payload)) as MangaLibraryState
          if (next) setLibrary(next)
        } catch {}
      }, 280)
    },
    [selected, matches],
  )

  const openChapter = useCallback(
    async (ch: MangaChapter, startPage = 0) => {
      if (!selected) return
      const prog = library.progress[String(selected.anilistId)]
      const mode = readingChapter ? readingMode : prog?.readingMode || defaultModeForCountry(selected.country)
      const dir = readingChapter ? direction : prog?.readDirection || defaultDirForCountry(selected.country)

      setReadingChapter(ch)
      setReadingMode(mode)
      setDirection(dir)
      setPageIndex(startPage)
      setPagesError(null)
      setBarsHidden(false)
      resetViewTransform()

      const cacheKey = `${ch.source}:${ch.id}`
      const cached = prefetchCacheRef.current.get(cacheKey)
      if (cached?.length) {
        setPages(cached)
        setPagesLoading(false)
        persistProgress(ch, Math.min(startPage, cached.length - 1), cached.length, mode, dir)
      } else {
        setPages([])
        setPagesLoading(true)
        try {
          const res = (await desk.call('loregate:manga:pages', ch.source, ch.id)) as {
            ok: boolean
            pages: string[]
            error?: string
          }
          if (!res?.ok || !res.pages?.length) {
            setPagesError(res?.error || 'Could not load chapter pages.')
          } else {
            prefetchCacheRef.current.set(cacheKey, res.pages)
            setPages(res.pages)
            const clamped = Math.min(startPage, res.pages.length - 1)
            setPageIndex(clamped)
            persistProgress(ch, clamped, res.pages.length, mode, dir)
          }
        } catch (err) {
          setPagesError(err instanceof Error ? err.message : String(err))
        } finally {
          setPagesLoading(false)
        }
      }

      if (stripRef.current) stripRef.current.scrollTop = 0
    },
    [selected, library.progress, readingChapter, readingMode, direction, persistProgress],
  )

  // Prefetch next 3 images in paged mode + next chapter page list when near end
  const currentAscIdx = useMemo(
    () => (readingChapter ? sortedChaptersAsc.findIndex((c) => c.id === readingChapter.id) : -1),
    [readingChapter, sortedChaptersAsc],
  )
  const prevChapter = currentAscIdx > 0 ? sortedChaptersAsc[currentAscIdx - 1] : null
  const nextChapter =
    currentAscIdx >= 0 && currentAscIdx < sortedChaptersAsc.length - 1
      ? sortedChaptersAsc[currentAscIdx + 1]
      : null

  useEffect(() => {
    if (!readingChapter || !pages.length) return
    for (let i = 1; i <= 3; i++) {
      const url = pages[pageIndex + i]
      if (url) {
        const img = new Image()
        img.src = url
      }
    }
    if (nextChapter && pageIndex >= Math.max(0, pages.length - 3)) {
      const cacheKey = `${nextChapter.source}:${nextChapter.id}`
      if (!prefetchCacheRef.current.has(cacheKey)) {
        desk
          .call('loregate:manga:pages', nextChapter.source, nextChapter.id)
          .then((res: any) => {
            if (res?.ok && Array.isArray(res.pages) && res.pages.length) {
              prefetchCacheRef.current.set(cacheKey, res.pages)
            }
          })
          .catch(() => {})
      }
    }
  }, [readingChapter, pages, pageIndex, nextChapter])

  // Auto-hide reader bars after idle (stays pinned while chapter menu is open)
  const pokeBars = useCallback(() => {
    setBarsHidden(false)
    if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current)
    if (chapterMenuOpenRef.current) return
    hideTimerRef.current = window.setTimeout(() => {
      if (!chapterMenuOpenRef.current) setBarsHidden(true)
    }, 2600)
  }, [])

  useEffect(() => {
    if (!readingChapter) return
    pokeBars()
    return () => {
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current)
    }
  }, [readingChapter, pokeBars])

  const stepPage = useCallback(
    (delta: number) => {
      if (!readingChapter || !pages.length) return
      const step = doublePage && readingMode === 'paged' ? 2 : 1
      const target = pageIndex + delta * step
      if (target >= pages.length) {
        if (nextChapter) openChapter(nextChapter, 0)
        return
      }
      if (target < 0) {
        if (prevChapter) openChapter(prevChapter, 0)
        return
      }
      const clamped = Math.max(0, Math.min(pages.length - 1, target))
      setPageIndex(clamped)
      setPan({ x: 0, y: 0 })
      persistProgress(readingChapter, clamped, pages.length, readingMode, direction)
    },
    [readingChapter, pages.length, doublePage, readingMode, pageIndex, nextChapter, prevChapter, openChapter, persistProgress, direction],
  )

  // Trackpad pinch-to-zoom, two-finger pan, and horizontal swipe page flip (non-passive wheel)
  useEffect(() => {
    if (!readingChapter) return
    const target = readingMode === 'paged' ? pagedRef.current : stripRef.current
    if (!target) return

    const onWheel = (e: WheelEvent) => {
      // Trackpad pinch gesture on macOS/Linux/Windows emits wheel with ctrlKey=true
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault()
        e.stopPropagation()
        const factor = Math.exp(-e.deltaY * 0.0045)
        applyZoomAtPoint(zoomRef.current * factor, e.clientX, e.clientY)
        return
      }
      if (readingMode === 'paged') {
        if (zoomRef.current > 1.02) {
          e.preventDefault()
          e.stopPropagation()
          setPan((p) => ({
            x: Math.round(p.x - e.deltaX),
            y: Math.round(p.y - e.deltaY),
          }))
          return
        }
        // Horizontal two-finger trackpad swipe flips pages when unzoomed
        if (Math.abs(e.deltaX) > 36 && Math.abs(e.deltaX) > Math.abs(e.deltaY) * 1.5) {
          e.preventDefault()
          const now = Date.now()
          if (now - swipeLockRef.current < 380) return
          swipeLockRef.current = now
          const forward = e.deltaX > 0 ? 1 : -1
          stepPage(direction === 'rtl' ? -forward : forward)
        }
      }
    }

    target.addEventListener('wheel', onWheel, { passive: false })
    return () => target.removeEventListener('wheel', onWheel)
  }, [readingChapter, readingMode, direction, stepPage, applyZoomAtPoint])

  // Pointer drag-pan for both paged (when zoomed) and vertical strip
  const onReaderPointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.button !== 1) return
    if (readingMode === 'paged' && zoomRef.current <= 1.02) return
    if (readingMode === 'vertical' && zoomRef.current <= 1.02 && e.button === 0) return
    const el = stripRef.current
    dragRef.current = {
      active: true,
      moved: false,
      startX: e.clientX,
      startY: e.clientY,
      originX: panRef.current.x,
      originY: panRef.current.y,
      scrollLeft: el?.scrollLeft || 0,
      scrollTop: el?.scrollTop || 0,
    }
    setIsDragging(true)
    e.currentTarget.setPointerCapture?.(e.pointerId)
  }, [readingMode])

  const onReaderPointerMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current
    if (!d.active) return
    const dx = e.clientX - d.startX
    const dy = e.clientY - d.startY
    if (Math.abs(dx) > 4 || Math.abs(dy) > 4) d.moved = true
    if (readingMode === 'paged') {
      setPan({ x: Math.round(d.originX + dx), y: Math.round(d.originY + dy) })
    } else if (stripRef.current) {
      stripRef.current.scrollLeft = d.scrollLeft - dx
      stripRef.current.scrollTop = d.scrollTop - dy
    }
  }, [readingMode])

  const onReaderPointerUp = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current.active) return
    dragRef.current.active = false
    setIsDragging(false)
    try { e.currentTarget.releasePointerCapture?.(e.pointerId) } catch {}
  }, [])

  const onReaderDoubleClick = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement | null)?.closest('.lgm-reader-bar')) return
    e.stopPropagation()
    if (zoomRef.current > 1.05) {
      resetViewTransform()
    } else {
      applyZoomAtPoint(2, e.clientX, e.clientY)
    }
  }, [applyZoomAtPoint, resetViewTransform])

  // Reader keyboard shortcuts
  useEffect(() => {
    if (!readingChapter) return
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return
      if (e.key === 'Escape') {
        e.preventDefault()
        if (zoomRef.current > 1.05) {
          resetViewTransform()
        } else {
          setReadingChapter(null)
        }
        return
      }
      if (e.key === '+' || e.key === '=') {
        e.preventDefault()
        applyZoomAtPoint(zoomRef.current * 1.25)
        return
      }
      if (e.key === '-' || e.key === '_') {
        e.preventDefault()
        applyZoomAtPoint(zoomRef.current / 1.25)
        return
      }
      if (e.key === '0') {
        e.preventDefault()
        resetViewTransform()
        return
      }
      if (readingMode === 'paged') {
        if (e.key === 'ArrowRight') {
          e.preventDefault()
          stepPage(direction === 'rtl' ? -1 : 1)
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault()
          stepPage(direction === 'rtl' ? 1 : -1)
        } else if (e.key === ' ' || e.key === 'j') {
          e.preventDefault()
          stepPage(e.shiftKey ? -1 : 1)
        } else if (e.key === 'k') {
          e.preventDefault()
          stepPage(-1)
        }
      } else if (stripRef.current) {
        if (e.key === 'ArrowRight' || e.key === 'j') {
          stripRef.current.scrollBy({ top: window.innerHeight * 0.72, behavior: 'smooth' })
        } else if (e.key === 'ArrowLeft' || e.key === 'k') {
          stripRef.current.scrollBy({ top: -window.innerHeight * 0.72, behavior: 'smooth' })
        }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [readingChapter, readingMode, direction, stepPage, applyZoomAtPoint, resetViewTransform])

  const onStripScroll = useCallback(() => {
    if (!readingChapter || !pages.length || !stripRef.current) return
    const el = stripRef.current
    const maxScroll = Math.max(1, el.scrollHeight - el.clientHeight)
    const ratio = Math.max(0, Math.min(1, el.scrollTop / maxScroll))
    const estIdx = Math.min(pages.length - 1, Math.floor(ratio * pages.length))
    if (estIdx !== pageIndex) setPageIndex(estIdx)
    persistProgress(readingChapter, estIdx, pages.length, readingMode, direction, ratio)
  }, [readingChapter, pages.length, pageIndex, readingMode, direction, persistProgress])

  const runManualMatch = useCallback(async () => {
    const q = matcherQuery.trim()
    if (!q) return
    setMatcherBusy(true)
    try {
      const targets = selected ? [selected.title, ...selected.altTitles] : [q]
      const list = (await desk.call('loregate:manga:source-search', source, q, targets)) as MangaSourceMatch[]
      setMatcherResults(Array.isArray(list) ? list : [])
    } catch (err) {
      say(err instanceof Error ? err.message : 'Source search failed')
    } finally {
      setMatcherBusy(false)
    }
  }, [matcherQuery, selected, source, say])

  const toggleBookmark = useCallback(
    async (item: MangaDiscoverItem) => {
      try {
        const res = (await desk.call('loregate:manga:bookmark:toggle', {
          anilistId: item.anilistId,
          title: item.title,
          cover: item.cover,
          country: item.country,
          format: item.format,
          score: item.score,
        })) as { bookmarked: boolean; state: MangaLibraryState }
        if (res?.state) setLibrary(res.state)
        say(res?.bookmarked ? 'Saved to Manga library' : 'Removed from Manga library')
      } catch (err) {
        say(err instanceof Error ? err.message : 'Failed to update bookmark')
      }
    },
    [say],
  )

  const removeProgress = useCallback(async (anilistId: number) => {
    try {
      const next = (await desk.call('loregate:manga:progress:remove', anilistId)) as MangaLibraryState
      if (next) setLibrary(next)
    } catch {}
  }, [])

  const continueList = useMemo(
    () =>
      Object.values(library.progress || {})
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
        .slice(0, 12),
    [library.progress],
  )
  const bookmarksList = useMemo(
    () => Object.values(library.bookmarks || {}).sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0)),
    [library.bookmarks],
  )

  // -------------------------------------------------------------------------
  // READER VIEW
  // -------------------------------------------------------------------------
  if (readingChapter && selected) {
    const spreadPages =
      readingMode === 'paged' && doublePage && pageIndex + 1 < pages.length
        ? [pages[pageIndex], pages[pageIndex + 1]]
        : pages[pageIndex]
          ? [pages[pageIndex]]
          : []

    return (
      <div
        className={`lgm-reader${barsHidden ? ' bars-hidden' : ''}`}
        onMouseMove={pokeBars}
      >
        <div className="lgm-reader-bar top">
          <button
            type="button"
            className="lgm-r-btn"
            onClick={() => setReadingChapter(null)}
            title="Back to chapters (Esc)"
          >
            ← Back
          </button>
          <div className="lgm-r-title grow">
            <b>{selected.title}</b>
            <span>
              {readingChapter.title || `Chapter ${readingChapter.chapter}`} · {sourceName(readingChapter.source)}
            </span>
          </div>
          <MangaDropdown
            value={readingChapter.id}
            ariaLabel="Chapter"
            searchable
            options={sortedChaptersAsc.map((c) => ({
              value: c.id,
              label: c.title || `Chapter ${c.chapter}`,
              meta: c.pageCount ? `${c.pageCount}p` : undefined,
            }))}
            onOpenChange={(isOpen) => {
              setChapterMenuOpen(isOpen)
              chapterMenuOpenRef.current = isOpen
              if (isOpen) {
                setBarsHidden(false)
                if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current)
              } else {
                pokeBars()
              }
            }}
            onChange={(id) => {
              const target = sortedChaptersAsc.find((c) => c.id === id)
              if (target) openChapter(target, 0)
            }}
          />
          <button
            type="button"
            className={`lgm-r-btn${readingMode === 'vertical' ? ' on' : ''}`}
            onClick={() => {
              const next: MangaReadingMode = readingMode === 'vertical' ? 'paged' : 'vertical'
              setReadingMode(next)
              resetViewTransform()
              persistProgress(readingChapter, pageIndex, pages.length, next, direction)
            }}
            title="Toggle vertical strip / paged reading"
          >
            {readingMode === 'vertical' ? 'Strip' : 'Paged'}
          </button>
          {readingMode === 'paged' && (
            <>
              <button
                type="button"
                className="lgm-r-btn"
                onClick={() => {
                  const next: MangaReadDirection = direction === 'rtl' ? 'ltr' : 'rtl'
                  setDirection(next)
                  persistProgress(readingChapter, pageIndex, pages.length, readingMode, next)
                }}
                title="Reading direction"
              >
                {direction.toUpperCase()}
              </button>
              <button
                type="button"
                className={`lgm-r-btn${doublePage ? ' on' : ''}`}
                onClick={() => setDoublePage((v) => !v)}
                title="Double-page spread"
              >
                {doublePage ? '2-Page' : '1-Page'}
              </button>
            </>
          )}
          <div className="lgm-r-zoom" role="group" aria-label="Zoom">
            <button type="button" onClick={() => applyZoomAtPoint(zoom / 1.25)} aria-label="Zoom out">−</button>
            <button
              type="button"
              className="lgm-r-zoom-val"
              onClick={resetViewTransform}
              title="Reset zoom (0)"
            >
              {Math.round(zoom * 100)}%
            </button>
            <button type="button" onClick={() => applyZoomAtPoint(zoom * 1.25)} aria-label="Zoom in">+</button>
          </div>
          <button
            type="button"
            className="lgm-r-btn"
            onClick={() => setFitMode((m) => (m === 'height' ? 'width' : 'height'))}
            title="Toggle fit width / height"
          >
            {fitMode === 'height' ? 'Fit H' : 'Fit W'}
          </button>
        </div>

        {pagesLoading ? (
          <div className="lgm-reader-state">
            <Loader size={18} />
            <span>Loading pages from {sourceName(readingChapter.source)}…</span>
          </div>
        ) : pagesError ? (
          <div className="lgm-reader-state">
            <div>{pagesError}</div>
            <div className="row">
              <button type="button" className="lgm-r-btn" onClick={() => openChapter(readingChapter, pageIndex)}>
                Retry
              </button>
              <button type="button" className="lgm-r-btn" onClick={() => setReadingChapter(null)}>
                Back to chapters
              </button>
            </div>
          </div>
        ) : readingMode === 'vertical' ? (
          <div
            ref={stripRef}
            className={`lgm-strip${zoom > 1.02 ? ' is-zoomed' : ''}${isDragging ? ' is-dragging' : ''}`}
            onScroll={onStripScroll}
            onPointerDown={onReaderPointerDown}
            onPointerMove={onReaderPointerMove}
            onPointerUp={onReaderPointerUp}
            onPointerCancel={onReaderPointerUp}
            onDoubleClick={onReaderDoubleClick}
            onClick={() => {
              if (dragRef.current.moved) {
                dragRef.current.moved = false
                return
              }
              setBarsHidden((v) => !v)
            }}
          >
            <div
              className={`lgm-strip-inner${fitMode === 'width' ? ' fit-full' : ''}`}
              style={
                zoom !== 1
                  ? {
                      width: `${Math.round((fitMode === 'width' ? 100 : 88) * zoom)}%`,
                      maxWidth: 'none',
                    }
                  : undefined
              }
            >
              {pages.map((src, i) => (
                <img
                  key={`${readingChapter.id}:${i}`}
                  src={src}
                  alt={`Page ${i + 1}`}
                  className="lgm-strip-page"
                  loading={i < 4 ? 'eager' : 'lazy'}
                  decoding="async"
                  draggable={false}
                />
              ))}
            </div>
            <div className="lgm-strip-end" onClick={(e) => e.stopPropagation()}>
              <div style={{ fontFamily: 'var(--mono)', fontSize: 11 }}>
                Finished {readingChapter.title || `Chapter ${readingChapter.chapter}`}
              </div>
              <div className="row">
                {prevChapter && (
                  <button type="button" className="lgm-r-btn" onClick={() => openChapter(prevChapter, 0)}>
                    ← Ch. {prevChapter.chapter}
                  </button>
                )}
                {nextChapter ? (
                  <button type="button" className="lgm-r-btn on" onClick={() => openChapter(nextChapter, 0)}>
                    Next: Ch. {nextChapter.chapter} →
                  </button>
                ) : (
                  <button type="button" className="lgm-r-btn" onClick={() => setReadingChapter(null)}>
                    Back to series
                  </button>
                )}
              </div>
            </div>
          </div>
        ) : (
          <div
            ref={pagedRef}
            className={`lgm-paged${zoom > 1.02 ? ' is-zoomed' : ''}${isDragging ? ' is-dragging' : ''}`}
            onPointerDown={onReaderPointerDown}
            onPointerMove={onReaderPointerMove}
            onPointerUp={onReaderPointerUp}
            onPointerCancel={onReaderPointerUp}
            onDoubleClick={onReaderDoubleClick}
          >
            <div
              className="lgm-nav-zone left"
              onClick={() => stepPage(direction === 'rtl' ? 1 : -1)}
            />
            <div
              className="lgm-nav-zone center"
              onClick={() => setBarsHidden((v) => !v)}
            />
            <div
              className="lgm-nav-zone right"
              onClick={() => stepPage(direction === 'rtl' ? -1 : 1)}
            />
            <div
              className="lgm-paged-stage"
              style={
                zoom !== 1 || pan.x !== 0 || pan.y !== 0
                  ? { transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})` }
                  : undefined
              }
            >
              <div
                className={`lgm-paged-spread${direction === 'rtl' ? ' rtl' : ''}${spreadPages.length > 1 ? ' double' : ''}`}
              >
                {spreadPages.map((src, i) => (
                  <img
                    key={`${readingChapter.id}:${pageIndex + i}`}
                    src={src}
                    alt={`Page ${pageIndex + i + 1}`}
                    className={`lgm-paged-img ${fitMode === 'height' ? 'fit-height' : 'fit-width'}`}
                    draggable={false}
                  />
                ))}
              </div>
            </div>
          </div>
        )}

        <div className="lgm-reader-bar bottom">
          <button
            type="button"
            className="lgm-r-btn"
            disabled={!prevChapter}
            onClick={() => prevChapter && openChapter(prevChapter, 0)}
          >
            ← Prev Ch
          </button>
          <span className="lgm-r-count">
            {pages.length ? `${pageIndex + 1} / ${pages.length}` : '0 / 0'}
          </span>
          <input
            type="range"
            className="lgm-r-scrubber"
            min={0}
            max={Math.max(0, pages.length - 1)}
            value={Math.min(pageIndex, Math.max(0, pages.length - 1))}
            onChange={(e) => {
              const idx = Number(e.target.value)
              setPageIndex(idx)
              if (readingMode === 'vertical' && stripRef.current) {
                const imgs = stripRef.current.querySelectorAll('.lgm-strip-page')
                imgs[idx]?.scrollIntoView({ behavior: 'auto' })
              }
              persistProgress(readingChapter, idx, pages.length, readingMode, direction)
            }}
            aria-label="Page"
          />
          <button
            type="button"
            className="lgm-r-btn"
            disabled={!nextChapter}
            onClick={() => nextChapter && openChapter(nextChapter, 0)}
          >
            Next Ch →
          </button>
        </div>
      </div>
    )
  }

  // -------------------------------------------------------------------------
  // DETAIL VIEW
  // -------------------------------------------------------------------------
  if (selected) {
    const prog = library.progress[String(selected.anilistId)]
    const readSet = new Set(prog?.readChapterIds || [])
    const bookmarked = Boolean(library.bookmarks[String(selected.anilistId)])
    const activeMatch = matches[source]
    const firstOrSavedChapter =
      (prog && activeChaptersRaw.find((c) => c.id === prog.chapterId)) || sortedChaptersAsc[0] || null
    const primaryLabel =
      prog && activeChaptersRaw.some((c) => c.id === prog.chapterId)
        ? `Continue Ch. ${prog.chapter}`
        : firstOrSavedChapter
          ? `Read Ch. ${firstOrSavedChapter.chapter}`
          : 'No chapters yet'

    return (
      <div className="lgm-root">
        <header className="lgm-topbar">
          <button type="button" className="lgm-icon-btn" onClick={() => setSelected(null)}>
            ← Manga
          </button>
          <span className="grow" style={{ fontSize: 12.5, color: 'var(--dim)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {selected.title}
          </span>
          <button
            type="button"
            className={`lgm-icon-btn${bookmarked ? ' on' : ''}`}
            onClick={() => toggleBookmark(selected)}
          >
            {bookmarked ? 'Saved' : 'Save'}
          </button>
        </header>

        <div className="lgm-scroll">
          <div className="lgm-detail-banner">
            {(selected.banner || selected.cover) && (
              <img className="lgm-detail-bg" src={selected.banner || selected.cover} alt="" />
            )}
            <div className="lgm-detail-scrim" />
            <div className="lgm-detail-inner">
              {selected.cover && <img className="lgm-detail-cover" src={selected.cover} alt={selected.title} />}
              <div className="lgm-detail-info">
                <div className="lgm-eyebrow">
                  {[countryLabel(selected.country), formatStatus(selected.status), selected.year]
                    .filter(Boolean)
                    .join(' · ') || 'Manga'}
                </div>
                <h1 className="lgm-detail-title">{selected.title}</h1>
                {selected.romaji && selected.romaji !== selected.title && (
                  <div className="lgm-detail-alt">{selected.romaji}</div>
                )}
                <div className="lgm-detail-facts">
                  {selected.score && <span>★ {selected.score}</span>}
                  {selected.chapters && <span>{selected.chapters} chapters</span>}
                  {selected.volumes && <span>{selected.volumes} volumes</span>}
                  {detailLoading && <span>Loading metadata…</span>}
                </div>
                {selected.genres?.length > 0 && (
                  <div className="lgm-detail-genres">
                    {selected.genres.map((g) => (
                      <span key={g} className="lgm-pill">
                        {g}
                      </span>
                    ))}
                  </div>
                )}
                <div className="lgm-detail-actions">
                  <button
                    type="button"
                    className="lgm-btn-primary"
                    disabled={!firstOrSavedChapter}
                    onClick={() => {
                      if (!firstOrSavedChapter) return
                      const startIdx =
                        prog && prog.chapterId === firstOrSavedChapter.id ? prog.pageIndex || 0 : 0
                      openChapter(firstOrSavedChapter, startIdx)
                    }}
                  >
                    {primaryLabel}
                  </button>
                  <button
                    type="button"
                    className="lgm-icon-btn"
                    onClick={() => {
                      setMatcherOpen((v) => !v)
                      if (!matcherOpen && !matcherResults.length) runManualMatch()
                    }}
                  >
                    {matcherOpen ? 'Close match' : 'Wrong match?'}
                  </button>
                </div>
              </div>
            </div>
          </div>

          {selected.description && <p className="lgm-detail-desc">{selected.description}</p>}

          <div className="lgm-ch-bar">
            <div className="lgm-src-tabs" role="tablist" aria-label="Chapter source">
              {(includeAdult || selected.isAdult ? ALL_SOURCES : SFW_SOURCES).map((src) => {
                const count = chaptersBySource[src]?.length
                const busy = chaptersLoading[src] || matchingSources
                return (
                  <button
                    key={src}
                    type="button"
                    role="tab"
                    aria-selected={source === src}
                    className={`lgm-src-tab${source === src ? ' on' : ''}`}
                    onClick={() => setSource(src)}
                  >
                    {sourceName(src)}
                    <small>{busy ? '…' : typeof count === 'number' ? count : '—'}</small>
                  </button>
                )
              })}
            </div>

            <div className="lgm-ch-controls">
              {(() => {
                const pair = editions[source]
                if (!pair?.normal || !pair?.uncensored) return null
                const curEd = activeEdition[source] || (matches[source]?.sourceSeriesId === pair.uncensored.sourceSeriesId ? 'uncensored' : 'normal')
                const switchEd = (ed: 'normal' | 'uncensored') => {
                  const target = ed === 'uncensored' ? pair.uncensored : pair.normal
                  if (!target || target.sourceSeriesId === matches[source]?.sourceSeriesId) return
                  setActiveEdition((p) => ({ ...p, [source]: ed }))
                  setMatches((p) => ({ ...p, [source]: target }))
                  loadChaptersFor(source, target, 'en')
                }
                return (
                  <div className="lgm-cats" role="group" aria-label="Edition" style={{ marginRight: 6 }}>
                    <button
                      type="button"
                      className={`lgm-cat${curEd === 'normal' ? ' on' : ''}`}
                      onClick={() => switchEd('normal')}
                      title={pair.normal.title}
                    >
                      Normal
                    </button>
                    <button
                      type="button"
                      className={`lgm-cat${curEd === 'uncensored' ? ' on' : ''}`}
                      onClick={() => switchEd('uncensored')}
                      title={pair.uncensored.title}
                    >
                      Uncensored
                    </button>
                  </div>
                )
              })()}
              <input
                className="lgm-ch-filter"
                placeholder="Filter chapters…"
                value={chFilter}
                onChange={(e) => setChFilter(e.target.value)}
              />
              <button
                type="button"
                className="lgm-icon-btn"
                onClick={() => setChSort((d) => (d === 'desc' ? 'asc' : 'desc'))}
                title="Sort chapters"
              >
                {chSort === 'desc' ? 'Newest' : 'Oldest'}
              </button>
            </div>
          </div>

          {matcherOpen && (
            <div className="lgm-match-box">
              <div className="lgm-match-row">
                <input
                  value={matcherQuery}
                  onChange={(e) => setMatcherQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') runManualMatch()
                  }}
                  placeholder={`Search ${sourceName(source)}…`}
                />
                <button type="button" className="lgm-btn-primary" onClick={runManualMatch} disabled={matcherBusy}>
                  {matcherBusy ? 'Searching…' : 'Search'}
                </button>
              </div>
              {matcherResults.length > 0 ? (
                <div className="lgm-match-list">
                  {matcherResults.map((m) => (
                    <button
                      key={`${m.source}:${m.sourceSeriesId}`}
                      type="button"
                      className={`lgm-match-item${activeMatch?.sourceSeriesId === m.sourceSeriesId ? ' on' : ''}`}
                      onClick={() => {
                        setMatches((p) => ({ ...p, [source]: m }))
                        setMatcherOpen(false)
                        loadChaptersFor(source, m, 'en', true)
                      }}
                    >
                      {m.cover ? <img src={m.cover} alt="" /> : <div style={{ width: 34, height: 48 }} />}
                      <div style={{ minWidth: 0 }}>
                        <b>{m.title}</b>
                        <span>
                          {m.year ? `${m.year} · ` : ''}match {m.score}%
                        </span>
                      </div>
                    </button>
                  ))}
                </div>
              ) : !matcherBusy ? (
                <div style={{ fontSize: 12, color: 'var(--faint)' }}>
                  No results yet — try an alternate or Japanese title.
                </div>
              ) : null}
            </div>
          )}

          {chaptersLoading[source] || matchingSources ? (
            <div className="lgm-empty">
              <Loader size={14} /> <span style={{ marginLeft: 8 }}>Matching &amp; loading chapters from {sourceName(source)}…</span>
            </div>
          ) : chaptersError[source] ? (
            <div className="lgm-empty">{chaptersError[source]}</div>
          ) : !activeMatch ? (
            <div className="lgm-empty">
              No match found on {sourceName(source)}. Try another source tab or click <b>Wrong match?</b> to search manually.
            </div>
          ) : visibleChapters.length === 0 ? (
            <div className="lgm-empty">
              {activeMatch.title} has no chapters on {sourceName(source)}. Try another source tab or click <b>Wrong match?</b>.
            </div>
          ) : (
            <div className="lgm-ch-list">
              {visibleChapters.map((ch) => {
                const isCurrent = prog?.chapterId === ch.id
                const isRead = readSet.has(ch.id)
                return (
                  <button
                    key={ch.id}
                    type="button"
                    className={`lgm-ch-row${isRead ? ' read' : ''}${isCurrent ? ' current' : ''}`}
                    onClick={() => openChapter(ch, isCurrent ? prog?.pageIndex || 0 : 0)}
                  >
                    <span className="lgm-ch-title">{ch.title || `Chapter ${ch.chapter}`}</span>
                    {ch.group && ch.group !== 'WeebCentral' && (
                      <span className="lgm-ch-meta">{ch.group}</span>
                    )}
                    {ch.pageCount ? <span className="lgm-ch-meta">{ch.pageCount}p</span> : null}
                    {ch.publishedAt && <span className="lgm-ch-meta">{shortDate(ch.publishedAt)}</span>}
                    {isCurrent && <span className="lgm-ch-meta" style={{ color: 'var(--ink-strong)' }}>p.{(prog?.pageIndex || 0) + 1}</span>}
                  </button>
                )
              })}
            </div>
          )}

          {selected.characters?.length > 0 && (
            <div className="lgm-section" style={{ marginTop: 28 }}>
              <div className="lgm-sec-head">
                <h2 className="lgm-sec-title">Characters</h2>
              </div>
              <div className="lgm-chars">
                {selected.characters.map((ch) => (
                  <div key={ch.id} className="lgm-char">
                    {ch.image && <img src={ch.image} alt={ch.name} loading="lazy" />}
                    <div>
                      <b>{ch.name}</b>
                      <span>{ch.role.toLowerCase()}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    )
  }

  // -------------------------------------------------------------------------
  // DISCOVER VIEW
  // -------------------------------------------------------------------------
  const hero = !searchResults && discover?.trending?.[0] ? discover.trending[0] : null

  const renderGrid = (items: MangaDiscoverItem[]) => (
    <div className="lgm-grid">
      {items.map((item) => {
        const badge = countryLabel(item.country)
        return (
          <button
            key={item.anilistId}
            type="button"
            className="lgm-card"
            onClick={() => openSeries(item.anilistId, item)}
          >
            <div className="lgm-card-art">
              {item.cover && <img src={item.cover} alt={item.title} loading="lazy" decoding="async" />}
              {item.isAdult ? (
                <span className="lgm-card-badge">18+</span>
              ) : badge && badge !== 'Manga' ? (
                <span className="lgm-card-badge">{badge}</span>
              ) : null}
              {item.score && <span className="lgm-card-score">★ {item.score}</span>}
            </div>
            <div className="lgm-card-title">{item.title}</div>
            <div className="lgm-card-meta">
              {[item.year, item.chapters ? `${item.chapters} ch` : formatStatus(item.status)]
                .filter(Boolean)
                .join(' · ')}
            </div>
          </button>
        )
      })}
    </div>
  )

  return (
    <div className="lgm-root">
      <header className="lgm-topbar">
        <span className="lgm-brand">
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20" />
          </svg>
          Manga
        </span>

        <div className="lgm-search">
          <div className="lgm-search-box">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="11" cy="11" r="8" />
              <path d="m21 21-4.3-4.3" />
            </svg>
            <input
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search manga, manhwa, manhua…"
              aria-label="Search manga"
            />
            {searchInput && (
              <button
                type="button"
                className="lgm-clear"
                onClick={() => setSearchInput('')}
                aria-label="Clear search"
              >
                ×
              </button>
            )}
          </div>
        </div>

        <div className="lgm-cats" role="tablist" aria-label="Manga category">
          {CATEGORIES.map((c) => (
            <button
              key={c.id}
              type="button"
              role="tab"
              aria-selected={category === c.id}
              className={`lgm-cat${category === c.id ? ' on' : ''}`}
              onClick={() => setCategory(c.id)}
            >
              {c.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          className={`lgm-icon-btn${includeAdult ? ' on' : ''}`}
          onClick={toggleAdult}
          title={includeAdult ? 'Showing 18+ results and Manhwa18 / Toonily sources' : 'Include 18+ titles and mature sources (Manhwa18, Toonily)'}
        >
          18+
        </button>

        <button
          type="button"
          className="lgm-icon-btn"
          onClick={() => loadDiscover(category, true, includeAdult)}
          title="Refresh catalog"
        >
          Refresh
        </button>
      </header>

      <div className="lgm-scroll">
        {searchResults !== null ? (
          <div className="lgm-section">
            <div className="lgm-sec-head">
              <h2 className="lgm-sec-title">Search results</h2>
              <span className="lgm-sec-sub">
                {searching ? 'Searching…' : `${searchResults.length} titles`}
              </span>
            </div>
            {searching ? (
              <div className="lgm-empty"><Loader size={14} /></div>
            ) : searchResults.length === 0 ? (
              <div className="lgm-empty">No manga found for &quot;{searchInput.trim()}&quot;.</div>
            ) : (
              renderGrid(searchResults)
            )}
          </div>
        ) : (
          <>
            {hero && (
              <div className="lgm-hero">
                {(hero.banner || hero.cover) && (
                  <img className="lgm-hero-bg" src={hero.banner || hero.cover} alt="" />
                )}
                <div className="lgm-hero-scrim" />
                <div className="lgm-hero-body">
                  <div className="lgm-eyebrow">
                    Trending #{1} · {countryLabel(hero.country) || 'Manga'}
                  </div>
                  <h1 className="lgm-hero-title">{hero.title}</h1>
                  <div className="lgm-hero-meta">
                    {hero.score && <span>★ {hero.score}</span>}
                    {hero.year && <span>{hero.year}</span>}
                    {hero.status && <span>{formatStatus(hero.status)}</span>}
                    {hero.genres.slice(0, 3).map((g) => (
                      <span key={g}>{g}</span>
                    ))}
                  </div>
                  {hero.description && <p className="lgm-hero-desc">{hero.description}</p>}
                  <div className="lgm-hero-actions">
                    <button
                      type="button"
                      className="lgm-btn-primary"
                      onClick={() => openSeries(hero.anilistId, hero)}
                    >
                      Open series
                    </button>
                    <button
                      type="button"
                      className="lgm-icon-btn"
                      onClick={() => toggleBookmark(hero)}
                    >
                      {library.bookmarks[String(hero.anilistId)] ? 'Saved' : 'Save'}
                    </button>
                  </div>
                </div>
                {hero.cover && <img className="lgm-hero-cover" src={hero.cover} alt={hero.title} />}
              </div>
            )}

            {continueList.length > 0 && (
              <div className="lgm-section">
                <div className="lgm-sec-head">
                  <h2 className="lgm-sec-title">Continue reading</h2>
                  <span className="lgm-sec-sub">{continueList.length} in progress</span>
                </div>
                <div className="lgm-cont-row">
                  {continueList.map((entry) => {
                    const pct = entry.pageCount > 0 ? Math.min(100, Math.round(((entry.pageIndex + 1) / entry.pageCount) * 100)) : 0
                    return (
                      <div key={entry.anilistId} className="lgm-cont-card">
                        <button
                          type="button"
                          className="row grow"
                          style={{ gap: 12, minWidth: 0, textAlign: 'left' }}
                          onClick={() =>
                            openSeries(
                              entry.anilistId,
                              {
                                anilistId: entry.anilistId,
                                title: entry.title,
                                cover: entry.cover,
                                country: entry.country,
                                format: entry.format,
                              },
                              entry,
                            )
                          }
                        >
                          {entry.cover ? (
                            <img className="lgm-cont-art" src={entry.cover} alt={entry.title} />
                          ) : (
                            <div className="lgm-cont-art" />
                          )}
                          <div className="lgm-cont-body">
                            <div className="lgm-cont-title">{entry.title}</div>
                            <div className="lgm-cont-sub">
                              Ch. {entry.chapter} · p.{entry.pageIndex + 1}/{entry.pageCount || '?'} · {sourceName(entry.source)}
                            </div>
                            <div className="lgm-prog-track">
                              <div className="lgm-prog-fill" style={{ width: `${pct}%` }} />
                            </div>
                          </div>
                        </button>
                        <button
                          type="button"
                          className="lgm-cont-del"
                          onClick={(e) => {
                            e.stopPropagation()
                            removeProgress(entry.anilistId)
                          }}
                          title="Remove from Continue Reading"
                          aria-label="Remove"
                        >
                          ×
                        </button>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}

            {bookmarksList.length > 0 && (
              <div className="lgm-section">
                <div className="lgm-sec-head">
                  <h2 className="lgm-sec-title">Saved</h2>
                  <span className="lgm-sec-sub">{bookmarksList.length}</span>
                </div>
                {renderGrid(
                  bookmarksList.map((b) => ({
                    anilistId: b.anilistId,
                    title: b.title,
                    cover: b.cover,
                    country: b.country,
                    format: b.format,
                    score: b.score,
                    altTitles: [],
                    genres: [],
                  })),
                )}
              </div>
            )}

            {discoverLoading && !discover ? (
              <div className="lgm-empty">
                <Loader size={16} /> <span style={{ marginLeft: 8 }}>Loading manga catalog…</span>
              </div>
            ) : discover && !discover.ok ? (
              <div className="lgm-empty">
                Could not reach AniList: {discover.error || 'unknown error'}
              </div>
            ) : discover ? (
              <>
                <div className="lgm-section">
                  <div className="lgm-sec-head">
                    <h2 className="lgm-sec-title">Trending</h2>
                    <span className="lgm-sec-sub">AniList</span>
                  </div>
                  {renderGrid(discover.trending.slice(hero ? 1 : 0))}
                </div>
                <div className="lgm-section">
                  <div className="lgm-sec-head">
                    <h2 className="lgm-sec-title">Most popular</h2>
                  </div>
                  {renderGrid(discover.popular)}
                </div>
                <div className="lgm-section">
                  <div className="lgm-sec-head">
                    <h2 className="lgm-sec-title">Highest rated</h2>
                  </div>
                  {renderGrid(discover.topRated)}
                </div>
              </>
            ) : null}
          </>
        )}
      </div>
    </div>
  )
}
