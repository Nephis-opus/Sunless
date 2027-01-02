import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { desk } from '../../lib/desk'
import { Loader } from '../../ui/bits'
import type {
  ComicDetail,
  ComicDiscoverItem,
  ComicDiscoverPayload,
  ComicDownloadProgress,
  ComicFeed,
  ComicFitMode,
  ComicLibraryState,
  ComicReadingMode,
  ComicSearchPayload,
  DownloadedComicEntry,
} from '../../../shared/comic'
import '../../manga.css'

const FEEDS: Array<{ id: ComicFeed; label: string }> = [
  { id: 'latest', label: 'Latest' },
  { id: 'dc', label: 'DC' },
  { id: 'marvel', label: 'Marvel' },
  { id: 'indie', label: 'Indie' },
  { id: 'downloaded', label: 'Library' },
]

function fmtBytes(n: number): string {
  if (!n || n <= 0) return '0 MB'
  return `${(n / (1024 * 1024)).toFixed(1)} MB`
}

export function OrbitComicView({
  resetSeq = 0,
  say,
}: {
  resetSeq?: number
  say: (text: string) => void
}) {
  const [feed, setFeed] = useState<ComicFeed>('latest')
  const [discover, setDiscover] = useState<ComicDiscoverPayload | null>(null)
  const [discoverLoading, setDiscoverLoading] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [searchInput, setSearchInput] = useState('')
  const [searchResults, setSearchResults] = useState<ComicSearchPayload | null>(null)
  const [searching, setSearching] = useState(false)
  const [library, setLibrary] = useState<ComicLibraryState>({ progress: {}, downloaded: {}, bookmarks: {} })
  const [dlMap, setDlMap] = useState<Record<string, ComicDownloadProgress>>({})

  // Detail state
  const [selected, setSelected] = useState<ComicDetail | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)

  // Reader state
  const [readingMeta, setReadingMeta] = useState<{ id: string; title: string; cover?: string } | null>(null)
  const [pages, setPages] = useState<string[]>([])
  const [pageIndex, setPageIndex] = useState(0)
  const [readingMode, setReadingMode] = useState<ComicReadingMode>('paged')
  const [fitMode, setFitMode] = useState<ComicFitMode>('height')
  const [doublePage, setDoublePage] = useState(false)
  const [barsHidden, setBarsHidden] = useState(false)
  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const [isDragging, setIsDragging] = useState(false)

  const stripRef = useRef<HTMLDivElement>(null)
  const pagedRef = useRef<HTMLDivElement>(null)
  const hideTimerRef = useRef<number | null>(null)
  const saveTimerRef = useRef<number | null>(null)
  const zoomRef = useRef(1)
  zoomRef.current = zoom
  const panRef = useRef({ x: 0, y: 0 })
  panRef.current = pan
  const dragRef = useRef({
    active: false,
    moved: false,
    startX: 0,
    startY: 0,
    originX: 0,
    originY: 0,
    scrollLeft: 0,
    scrollTop: 0,
  })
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
    setZoom(nextZ)
  }, [readingMode])

  const loadLibrary = useCallback(async () => {
    try {
      const res = (await desk.call('loregate:comic:library')) as ComicLibraryState
      if (res && typeof res === 'object') setLibrary({ progress: res.progress || {}, downloaded: res.downloaded || {}, bookmarks: res.bookmarks || {} })
    } catch {}
  }, [])

  useEffect(() => {
    loadLibrary()
    const off = desk.on('loregate:comic:dl-progress', (p: ComicDownloadProgress) => {
      if (!p?.id) return
      setDlMap((prev) => ({ ...prev, [p.id]: p }))
      if (p.status === 'done') loadLibrary()
    })
    return off
  }, [loadLibrary])

  const loadDiscover = useCallback(async (f: ComicFeed, force = false, page = 1) => {
    if (page === 1) setDiscoverLoading(true)
    else setLoadingMore(true)
    try {
      const res = (await desk.call('loregate:comic:discover', f, force, page)) as ComicDiscoverPayload
      if (page === 1) {
        setDiscover(res)
      } else if (res?.ok) {
        setDiscover((prev) => {
          if (!prev) return res
          const seen = new Set(prev.items.map((x) => x.id))
          return { ...res, items: [...prev.items, ...res.items.filter((x) => !seen.has(x.id))] }
        })
      }
    } catch (err) {
      say(err instanceof Error ? err.message : 'Failed to load comics')
    } finally {
      if (page === 1) setDiscoverLoading(false)
      else setLoadingMore(false)
    }
  }, [say])

  useEffect(() => {
    loadDiscover(feed, false, 1)
  }, [feed, loadDiscover])

  useEffect(() => {
    if (resetSeq > 0) {
      setReadingMeta(null)
      setSelected(null)
    }
  }, [resetSeq])

  // Debounced search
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
        const res = (await desk.call('loregate:comic:search', q, 1)) as ComicSearchPayload
        setSearchResults({
          items: Array.isArray(res?.items) ? res.items : [],
          page: res?.page || 1,
          hasMore: Boolean(res?.hasMore),
        })
      } catch (err) {
        say(err instanceof Error ? err.message : 'Comic search failed')
      } finally {
        setSearching(false)
      }
    }, 340)
    return () => window.clearTimeout(t)
  }, [searchInput, say])

  const loadMoreSearch = useCallback(async () => {
    const q = searchInput.trim()
    if (!q || !searchResults?.hasMore || loadingMore) return
    setLoadingMore(true)
    try {
      const next = (await desk.call('loregate:comic:search', q, searchResults.page + 1)) as ComicSearchPayload
      setSearchResults((prev) => {
        if (!prev) return next
        const seen = new Set(prev.items.map((x) => x.id))
        return {
          items: [...prev.items, ...(next.items || []).filter((x) => !seen.has(x.id))],
          page: next.page || prev.page + 1,
          hasMore: Boolean(next.hasMore),
        }
      })
    } catch (err) {
      say(err instanceof Error ? err.message : 'Failed to load more results')
    } finally {
      setLoadingMore(false)
    }
  }, [searchInput, searchResults, loadingMore, say])

  const openReader = useCallback(
    (meta: { id: string; title: string; cover?: string }, pageList: string[], startPage = 0, mode?: ComicReadingMode) => {
      const prog = library.progress[meta.id]
      const m = mode || prog?.readingMode || 'paged'
      setReadingMeta(meta)
      setPages(pageList)
      setReadingMode(m)
      setPageIndex(Math.min(startPage, Math.max(0, pageList.length - 1)))
      setBarsHidden(false)
      resetViewTransform()
      if (stripRef.current) stripRef.current.scrollTop = 0
    },
    [library.progress, resetViewTransform],
  )

  const openDownloaded = useCallback(
    async (id: string, startPage?: number) => {
      const entry = library.downloaded[id]
      try {
        const res = (await desk.call('loregate:comic:open-downloaded', id)) as {
          ok: boolean
          title: string
          pages: string[]
          error?: string
        }
        if (!res?.ok || !res.pages?.length) {
          say(res?.error || 'Could not open downloaded comic.')
          return
        }
        const prog = library.progress[id]
        openReader(
          { id, title: res.title || entry?.title || 'Comic', cover: entry?.cover },
          res.pages,
          startPage ?? prog?.pageIndex ?? 0,
        )
      } catch (err) {
        say(err instanceof Error ? err.message : 'Failed to open comic')
      }
    },
    [library.downloaded, library.progress, openReader, say],
  )

  const openSeries = useCallback(
    async (item: ComicDiscoverItem) => {
      // If it's already a downloaded local entry without a web URL, jump straight into reading!
      if (!item.url && library.downloaded[item.id]) {
        openDownloaded(item.id)
        return
      }
      setReadingMeta(null)
      setDetailLoading(true)
      setSelected({ ...item, downloads: [] })
      try {
        const detail = (await desk.call('loregate:comic:detail', item)) as ComicDetail | null
        if (detail) setSelected(detail)
      } catch (err) {
        say(err instanceof Error ? err.message : 'Failed to load comic details')
      } finally {
        setDetailLoading(false)
      }
    },
    [library.downloaded, openDownloaded, say],
  )

  const startDownload = useCallback(
    async (detail: ComicDetail, dlUrl: string) => {
      setDlMap((p) => ({
        ...p,
        [detail.id]: { id: detail.id, status: 'downloading', receivedBytes: 0, totalBytes: 0, percent: 0 },
      }))
      try {
        const res = (await desk.call('loregate:comic:download', detail, dlUrl)) as {
          ok: boolean
          entry?: DownloadedComicEntry
          pages?: string[]
          error?: string
        }
        if (!res?.ok) {
          if (res?.error && res.error !== 'Download canceled') say(res.error)
          return
        }
        await loadLibrary()
        if (res.pages?.length && res.entry) {
          say(`Ready — ${res.pages.length} pages`)
          openReader(
            { id: res.entry.id, title: res.entry.title, cover: res.entry.cover },
            res.pages,
            0,
          )
        }
      } catch (err) {
        say(err instanceof Error ? err.message : 'Download failed')
      }
    },
    [loadLibrary, openReader, say],
  )

  const cancelDownload = useCallback(async (id: string) => {
    try { await desk.call('loregate:comic:cancel-download', id) } catch {}
  }, [])

  const deleteDownloaded = useCallback(
    async (id: string) => {
      try {
        const next = (await desk.call('loregate:comic:delete-downloaded', id)) as ComicLibraryState
        if (next) setLibrary(next)
        if (feed === 'downloaded') loadDiscover('downloaded', true, 1)
        say('Removed downloaded comic')
      } catch (err) {
        say(err instanceof Error ? err.message : 'Failed to delete comic')
      }
    },
    [feed, loadDiscover, say],
  )

  const openLocal = useCallback(
    async (kind: 'cbz' | 'folder') => {
      try {
        const res = (await desk.call(kind === 'cbz' ? 'loregate:comic:open-cbz' : 'loregate:comic:open-folder')) as {
          ok: boolean
          canceled?: boolean
          title: string
          pages: string[]
          error?: string
        }
        if (res?.canceled) return
        if (!res?.ok || !res.pages?.length) {
          say(res?.error || 'Could not open local comic.')
          return
        }
        openReader({ id: `local:${res.title}`, title: res.title }, res.pages, 0)
      } catch (err) {
        say(err instanceof Error ? err.message : 'Failed to open local comic')
      }
    },
    [openReader, say],
  )

  const persistProgress = useCallback((meta: { id: string; title: string; cover?: string }, pIdx: number, pCount: number, mode: ComicReadingMode) => {
    if (!meta.id || meta.id.startsWith('local:')) return
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current)
    saveTimerRef.current = window.setTimeout(async () => {
      try {
        const next = (await desk.call('loregate:comic:progress:save', {
          id: meta.id,
          title: meta.title,
          cover: meta.cover,
          pageIndex: pIdx,
          pageCount: pCount,
          readingMode: mode,
        })) as ComicLibraryState
        if (next) setLibrary(next)
      } catch {}
    }, 280)
  }, [])

  const pokeBars = useCallback(() => {
    setBarsHidden(false)
    if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current)
    hideTimerRef.current = window.setTimeout(() => setBarsHidden(true), 2600)
  }, [])

  useEffect(() => {
    if (!readingMeta) return
    pokeBars()
    return () => {
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current)
    }
  }, [readingMeta, pokeBars])

  const stepPage = useCallback(
    (delta: number) => {
      if (!readingMeta || !pages.length) return
      const step = doublePage && readingMode === 'paged' ? 2 : 1
      const clamped = Math.max(0, Math.min(pages.length - 1, pageIndex + delta * step))
      setPageIndex(clamped)
      setPan({ x: 0, y: 0 })
      persistProgress(readingMeta, clamped, pages.length, readingMode)
    },
    [readingMeta, pages.length, doublePage, readingMode, pageIndex, persistProgress],
  )

  // Trackpad pinch-zoom, two-finger pan, and horizontal swipe page flip
  useEffect(() => {
    if (!readingMeta) return
    const target = readingMode === 'paged' ? pagedRef.current : stripRef.current
    if (!target) return
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault()
        e.stopPropagation()
        applyZoomAtPoint(zoomRef.current * Math.exp(-e.deltaY * 0.0045), e.clientX, e.clientY)
        return
      }
      if (readingMode === 'paged') {
        if (zoomRef.current > 1.02) {
          e.preventDefault()
          e.stopPropagation()
          setPan((p) => ({ x: Math.round(p.x - e.deltaX), y: Math.round(p.y - e.deltaY) }))
          return
        }
        if (Math.abs(e.deltaX) > 36 && Math.abs(e.deltaX) > Math.abs(e.deltaY) * 1.5) {
          e.preventDefault()
          const now = Date.now()
          if (now - swipeLockRef.current < 380) return
          swipeLockRef.current = now
          stepPage(e.deltaX > 0 ? 1 : -1)
        }
      }
    }
    target.addEventListener('wheel', onWheel, { passive: false })
    return () => target.removeEventListener('wheel', onWheel)
  }, [readingMeta, readingMode, stepPage, applyZoomAtPoint])

  const onPointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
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

  const onPointerMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current
    if (!d.active) return
    const dx = e.clientX - d.startX
    const dy = e.clientY - d.startY
    if (Math.abs(dx) > 4 || Math.abs(dy) > 4) d.moved = true
    if (readingMode === 'paged') setPan({ x: Math.round(d.originX + dx), y: Math.round(d.originY + dy) })
    else if (stripRef.current) {
      stripRef.current.scrollLeft = d.scrollLeft - dx
      stripRef.current.scrollTop = d.scrollTop - dy
    }
  }, [readingMode])

  const onPointerUp = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current.active) return
    dragRef.current.active = false
    setIsDragging(false)
    try { e.currentTarget.releasePointerCapture?.(e.pointerId) } catch {}
  }, [])

  const onDoubleClick = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement | null)?.closest('.lgm-reader-bar')) return
    if (zoomRef.current > 1.05) resetViewTransform()
    else applyZoomAtPoint(2, e.clientX, e.clientY)
  }, [applyZoomAtPoint, resetViewTransform])

  // Keyboard shortcuts
  useEffect(() => {
    if (!readingMeta) return
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA') return
      if (e.key === 'Escape') {
        e.preventDefault()
        if (zoomRef.current > 1.05) resetViewTransform()
        else setReadingMeta(null)
      } else if (e.key === '+' || e.key === '=') {
        e.preventDefault()
        applyZoomAtPoint(zoomRef.current * 1.25)
      } else if (e.key === '-' || e.key === '_') {
        e.preventDefault()
        applyZoomAtPoint(zoomRef.current / 1.25)
      } else if (e.key === '0') {
        e.preventDefault()
        resetViewTransform()
      } else if (readingMode === 'paged') {
        if (e.key === 'ArrowRight' || e.key === ' ' || e.key === 'j') {
          e.preventDefault()
          stepPage(e.shiftKey && e.key === ' ' ? -1 : 1)
        } else if (e.key === 'ArrowLeft' || e.key === 'k') {
          e.preventDefault()
          stepPage(-1)
        }
      } else if (stripRef.current) {
        if (e.key === 'j') stripRef.current.scrollBy({ top: window.innerHeight * 0.72, behavior: 'smooth' })
        else if (e.key === 'k') stripRef.current.scrollBy({ top: -window.innerHeight * 0.72, behavior: 'smooth' })
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [readingMeta, readingMode, stepPage, applyZoomAtPoint, resetViewTransform])

  const onStripScroll = useCallback(() => {
    if (!readingMeta || !pages.length || !stripRef.current) return
    const el = stripRef.current
    const ratio = Math.max(0, Math.min(1, el.scrollTop / Math.max(1, el.scrollHeight - el.clientHeight)))
    const estIdx = Math.min(pages.length - 1, Math.floor(ratio * pages.length))
    if (estIdx !== pageIndex) setPageIndex(estIdx)
    persistProgress(readingMeta, estIdx, pages.length, readingMode)
  }, [readingMeta, pages.length, pageIndex, readingMode, persistProgress])

  const toggleBookmark = useCallback(
    async (item: ComicDiscoverItem) => {
      try {
        const res = (await desk.call('loregate:comic:bookmark:toggle', item)) as {
          bookmarked: boolean
          state: ComicLibraryState
        }
        if (res?.state) setLibrary(res.state)
        say(res?.bookmarked ? 'Saved to Comics bookmarks' : 'Removed bookmark')
      } catch (err) {
        say(err instanceof Error ? err.message : 'Failed to update bookmark')
      }
    },
    [say],
  )

  const continueList = useMemo(
    () =>
      Object.values(library.progress || {})
        .filter((p) => Boolean(library.downloaded[p.id]))
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
        .slice(0, 12),
    [library.progress, library.downloaded],
  )
  const downloadedCount = Object.keys(library.downloaded || {}).length

  // -------------------------------------------------------------------------
  // READER VIEW
  // -------------------------------------------------------------------------
  if (readingMeta) {
    const spreadPages =
      readingMode === 'paged' && doublePage && pageIndex + 1 < pages.length
        ? [pages[pageIndex], pages[pageIndex + 1]]
        : pages[pageIndex]
          ? [pages[pageIndex]]
          : []

    return (
      <div className={`lgm-reader${barsHidden ? ' bars-hidden' : ''}`} onMouseMove={pokeBars}>
        <div className="lgm-reader-bar top">
          <button type="button" className="lgm-r-btn" onClick={() => setReadingMeta(null)}>← Back</button>
          <div className="lgm-r-title grow">
            <b>{readingMeta.title}</b>
            <span>{pages.length} pages · local full-res</span>
          </div>
          <button
            type="button"
            className={`lgm-r-btn${readingMode === 'vertical' ? ' on' : ''}`}
            onClick={() => {
              const next: ComicReadingMode = readingMode === 'vertical' ? 'paged' : 'vertical'
              setReadingMode(next)
              resetViewTransform()
              persistProgress(readingMeta, pageIndex, pages.length, next)
            }}
          >
            {readingMode === 'vertical' ? 'Strip' : 'Paged'}
          </button>
          {readingMode === 'paged' && (
            <button type="button" className={`lgm-r-btn${doublePage ? ' on' : ''}`} onClick={() => setDoublePage((v) => !v)}>
              {doublePage ? '2-Page' : '1-Page'}
            </button>
          )}
          <div className="lgm-r-zoom">
            <button type="button" onClick={() => applyZoomAtPoint(zoom / 1.25)} aria-label="Zoom out">−</button>
            <button type="button" className="lgm-r-zoom-val" onClick={resetViewTransform}>{Math.round(zoom * 100)}%</button>
            <button type="button" onClick={() => applyZoomAtPoint(zoom * 1.25)} aria-label="Zoom in">+</button>
          </div>
          <button type="button" className="lgm-r-btn" onClick={() => setFitMode((m) => (m === 'height' ? 'width' : 'height'))}>
            {fitMode === 'height' ? 'Fit H' : 'Fit W'}
          </button>
        </div>

        {readingMode === 'vertical' ? (
          <div
            ref={stripRef}
            className={`lgm-strip${zoom > 1.02 ? ' is-zoomed' : ''}${isDragging ? ' is-dragging' : ''}`}
            onScroll={onStripScroll}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onDoubleClick={onDoubleClick}
            onClick={() => {
              if (dragRef.current.moved) { dragRef.current.moved = false; return }
              setBarsHidden((v) => !v)
            }}
          >
            <div
              className={`lgm-strip-inner${fitMode === 'width' ? ' fit-full' : ''}`}
              style={zoom !== 1 ? { width: `${Math.round((fitMode === 'width' ? 100 : 88) * zoom)}%`, maxWidth: 'none' } : undefined}
            >
              {pages.map((src, i) => (
                <img key={i} src={src} alt={`Page ${i + 1}`} className="lgm-strip-page" loading={i < 4 ? 'eager' : 'lazy'} decoding="async" draggable={false} />
              ))}
            </div>
          </div>
        ) : (
          <div
            ref={pagedRef}
            className={`lgm-paged${zoom > 1.02 ? ' is-zoomed' : ''}${isDragging ? ' is-dragging' : ''}`}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onDoubleClick={onDoubleClick}
          >
            <div className="lgm-nav-zone left" onClick={() => stepPage(-1)} />
            <div className="lgm-nav-zone center" onClick={() => setBarsHidden((v) => !v)} />
            <div className="lgm-nav-zone right" onClick={() => stepPage(1)} />
            <div
              className="lgm-paged-stage"
              style={zoom !== 1 || pan.x !== 0 || pan.y !== 0 ? { transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})` } : undefined}
            >
              <div className={`lgm-paged-spread${spreadPages.length > 1 ? ' double' : ''}`}>
                {spreadPages.map((src, i) => (
                  <img
                    key={`${pageIndex + i}`}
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
          <button type="button" className="lgm-r-btn" disabled={pageIndex <= 0} onClick={() => stepPage(-1)}>← Prev</button>
          <span className="lgm-r-count">{pages.length ? `${pageIndex + 1} / ${pages.length}` : '0 / 0'}</span>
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
                stripRef.current.querySelectorAll('.lgm-strip-page')[idx]?.scrollIntoView({ behavior: 'auto' })
              }
              persistProgress(readingMeta, idx, pages.length, readingMode)
            }}
          />
          <button type="button" className="lgm-r-btn" disabled={pageIndex >= pages.length - 1} onClick={() => stepPage(1)}>Next →</button>
        </div>
      </div>
    )
  }

  // -------------------------------------------------------------------------
  // DETAIL VIEW
  // -------------------------------------------------------------------------
  if (selected) {
    const dlEntry = library.downloaded[selected.id]
    const dlState = dlMap[selected.id]
    const isWorking = dlState?.status === 'downloading' || dlState?.status === 'extracting'
    const prog = library.progress[selected.id]
    const bookmarked = Boolean(library.bookmarks[selected.id])
    const directDl = selected.downloads.find((d) => d.direct)
    const mirrors = selected.downloads.filter((d) => !d.direct)

    return (
      <div className="lgm-root">
        <header className="lgm-topbar">
          <button type="button" className="lgm-icon-btn" onClick={() => setSelected(null)}>← Comics</button>
          <span className="grow" style={{ fontSize: 12.5, color: 'var(--dim)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {selected.title}
          </span>
          <button type="button" className={`lgm-icon-btn${bookmarked ? ' on' : ''}`} onClick={() => toggleBookmark(selected)}>
            {bookmarked ? 'Saved' : 'Save'}
          </button>
        </header>

        <div className="lgm-scroll">
          <div className="lgm-detail-banner">
            {selected.cover && <img className="lgm-detail-bg" src={selected.cover} alt="" />}
            <div className="lgm-detail-scrim" />
            <div className="lgm-detail-inner">
              {selected.cover && <img className="lgm-detail-cover" src={selected.cover} alt={selected.title} />}
              <div className="lgm-detail-info">
                <div className="lgm-eyebrow">
                  {['GetComics', selected.category, selected.year].filter(Boolean).join(' · ')}
                </div>
                <h1 className="lgm-detail-title">{selected.title}</h1>
                <div className="lgm-detail-facts">
                  {selected.size && <span>{selected.size}</span>}
                  {dlEntry && <span>{dlEntry.pageCount} pages downloaded</span>}
                  {detailLoading && <span>Fetching links…</span>}
                </div>

                <div className="lgm-detail-actions">
                  {dlEntry ? (
                    <>
                      <button
                        type="button"
                        className="lgm-btn-primary"
                        onClick={() => openDownloaded(selected.id, prog?.pageIndex ?? 0)}
                      >
                        {prog && prog.pageIndex > 0 ? `Continue (p.${prog.pageIndex + 1})` : 'Read now'}
                      </button>
                      <button type="button" className="lgm-icon-btn" onClick={() => deleteDownloaded(selected.id)}>
                        Delete file
                      </button>
                    </>
                  ) : isWorking ? (
                    <>
                      <button type="button" className="lgm-btn-primary" disabled>
                        {dlState.status === 'extracting'
                          ? 'Extracting pages…'
                          : dlState.totalBytes > 0
                            ? `${dlState.percent}% · ${fmtBytes(dlState.receivedBytes)} / ${fmtBytes(dlState.totalBytes)}`
                            : `Downloading… ${fmtBytes(dlState.receivedBytes)}`}
                      </button>
                      <button type="button" className="lgm-icon-btn" onClick={() => cancelDownload(selected.id)}>
                        Cancel
                      </button>
                    </>
                  ) : directDl ? (
                    <button type="button" className="lgm-btn-primary" onClick={() => startDownload(selected, directDl.url)}>
                      Download &amp; Read{selected.size ? ` · ${selected.size}` : ''}
                    </button>
                  ) : !detailLoading ? (
                    <span style={{ fontSize: 12.5, color: 'var(--faint)' }}>
                      No direct download — use a mirror below.
                    </span>
                  ) : null}
                </div>

                {isWorking && dlState.status === 'downloading' && (
                  <div className="lgm-prog-track" style={{ maxWidth: 320, marginTop: 12 }}>
                    <div className="lgm-prog-fill" style={{ width: `${dlState.percent}%` }} />
                  </div>
                )}

                {dlState?.status === 'error' && dlState.error && (
                  <div style={{ marginTop: 10, fontSize: 12, color: 'var(--bad)' }}>{dlState.error}</div>
                )}
              </div>
            </div>
          </div>

          {selected.description && <p className="lgm-detail-desc">{selected.description}</p>}

          {mirrors.length > 0 && (
            <div className="lgm-section">
              <div className="lgm-sec-head">
                <h2 className="lgm-sec-title">External mirrors</h2>
                <span className="lgm-sec-sub">Opens in browser · then use Open file</span>
              </div>
              <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
                {mirrors.map((m) => (
                  <button
                    key={m.url}
                    type="button"
                    className="lgm-icon-btn"
                    onClick={() => {
                      if (/^https:\/\//i.test(m.url)) window.open(m.url, '_blank', 'noopener,noreferrer')
                    }}
                  >
                    {m.label} ↗
                  </button>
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
  const hero = !searchResults && feed !== 'downloaded' && discover?.items?.[0] ? discover.items[0] : null
  const renderGrid = (items: ComicDiscoverItem[]) => (
    <div className="lgm-grid">
      {items.map((item) => {
        const isDl = Boolean(library.downloaded[item.id])
        const dl = dlMap[item.id]
        const activeDl = dl?.status === 'downloading' || dl?.status === 'extracting'
        return (
          <button key={item.id} type="button" className="lgm-card" onClick={() => openSeries(item)}>
            <div className="lgm-card-art">
              {item.cover && <img src={item.cover} alt={item.title} loading="lazy" decoding="async" />}
              {isDl ? (
                <span className="lgm-card-badge">Ready</span>
              ) : activeDl ? (
                <span className="lgm-card-badge">{dl.status === 'extracting' ? 'Extracting' : `${dl.percent}%`}</span>
              ) : null}
              {item.size && <span className="lgm-card-score">{item.size}</span>}
            </div>
            <div className="lgm-card-title">{item.title}</div>
            <div className="lgm-card-meta">
              {[item.year, item.category].filter(Boolean).join(' · ') || 'Comic'}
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
            <rect x="3" y="3" width="18" height="18" rx="2" />
            <path d="M12 3v18" />
            <path d="M3 11h9" />
            <path d="M12 14h9" />
          </svg>
          Comics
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
              placeholder="Search GetComics (DC, Marvel, TPBs, omnibus)…"
              aria-label="Search comics"
            />
            {searchInput && <button type="button" className="lgm-clear" onClick={() => setSearchInput('')}>×</button>}
          </div>
        </div>

        <div className="lgm-cats" role="tablist" aria-label="Comic feed">
          {FEEDS.map((f) => (
            <button
              key={f.id}
              type="button"
              role="tab"
              aria-selected={feed === f.id}
              className={`lgm-cat${feed === f.id ? ' on' : ''}`}
              onClick={() => setFeed(f.id)}
            >
              {f.id === 'downloaded' && downloadedCount > 0 ? `${f.label} (${downloadedCount})` : f.label}
            </button>
          ))}
        </div>

        <button type="button" className="lgm-icon-btn" onClick={() => openLocal('cbz')} title="Open local .cbz / .cbr / .zip / .rar comic">
          Open file
        </button>
        <button type="button" className="lgm-icon-btn" onClick={() => openLocal('folder')} title="Open folder of comic images">
          Folder
        </button>
      </header>

      <div className="lgm-scroll">
        {searchResults !== null ? (
          <div className="lgm-section">
            <div className="lgm-sec-head">
              <h2 className="lgm-sec-title">Search results</h2>
              <span className="lgm-sec-sub">{searching ? 'Searching…' : `${searchResults.items.length} releases`}</span>
            </div>
            {searching ? <div className="lgm-empty"><Loader size={14} /></div> :
              searchResults.items.length === 0 ? <div className="lgm-empty">No comics found for &quot;{searchInput.trim()}&quot;.</div> : (
                <>
                  {renderGrid(searchResults.items)}
                  {searchResults.hasMore && (
                    <div style={{ marginTop: 22, textAlign: 'center' }}>
                      <button type="button" className="lgm-icon-btn" onClick={loadMoreSearch} disabled={loadingMore}>
                        {loadingMore ? 'Loading…' : 'Load more'}
                      </button>
                    </div>
                  )}
                </>
              )}
          </div>
        ) : (
          <>
            {hero && (
              <div className="lgm-hero">
                {hero.cover && <img className="lgm-hero-bg" src={hero.cover} alt="" />}
                <div className="lgm-hero-scrim" />
                <div className="lgm-hero-body">
                  <div className="lgm-eyebrow">{FEEDS.find((f) => f.id === feed)?.label || 'Latest'} · GetComics</div>
                  <h1 className="lgm-hero-title">{hero.title}</h1>
                  <div className="lgm-hero-meta">
                    {hero.year && <span>{hero.year}</span>}
                    {hero.size && <span>{hero.size}</span>}
                    {hero.category && <span>{hero.category}</span>}
                  </div>
                  <div className="lgm-hero-actions">
                    <button type="button" className="lgm-btn-primary" onClick={() => openSeries(hero)}>
                      {library.downloaded[hero.id] ? 'Read now' : 'Open release'}
                    </button>
                    <button type="button" className="lgm-icon-btn" onClick={() => toggleBookmark(hero)}>
                      {library.bookmarks[hero.id] ? 'Saved' : 'Save'}
                    </button>
                  </div>
                </div>
                {hero.cover && <img className="lgm-hero-cover" src={hero.cover} alt={hero.title} />}
              </div>
            )}

            {continueList.length > 0 && feed !== 'downloaded' && (
              <div className="lgm-section">
                <div className="lgm-sec-head">
                  <h2 className="lgm-sec-title">Continue reading</h2>
                  <span className="lgm-sec-sub">{continueList.length}</span>
                </div>
                <div className="lgm-cont-row">
                  {continueList.map((entry) => {
                    const pct = entry.pageCount > 0 ? Math.min(100, Math.round(((entry.pageIndex + 1) / entry.pageCount) * 100)) : 0
                    return (
                      <div key={entry.id} className="lgm-cont-card">
                        <button
                          type="button"
                          className="row grow"
                          style={{ gap: 12, minWidth: 0, textAlign: 'left' }}
                          onClick={() => openDownloaded(entry.id, entry.pageIndex)}
                        >
                          {entry.cover ? <img className="lgm-cont-art" src={entry.cover} alt={entry.title} /> : <div className="lgm-cont-art" />}
                          <div className="lgm-cont-body">
                            <div className="lgm-cont-title">{entry.title}</div>
                            <div className="lgm-cont-sub">p.{entry.pageIndex + 1}/{entry.pageCount || '?'}</div>
                            <div className="lgm-prog-track"><div className="lgm-prog-fill" style={{ width: `${pct}%` }} /></div>
                          </div>
                        </button>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}

            {discoverLoading && !discover ? (
              <div className="lgm-empty"><Loader size={16} /></div>
            ) : discover && !discover.ok ? (
              <div className="lgm-empty">Could not reach GetComics: {discover.error || 'unknown error'}</div>
            ) : discover && discover.items.length === 0 ? (
              <div className="lgm-empty">
                {feed === 'downloaded'
                  ? 'No downloaded comics yet. Open any release and hit Download & Read, or use Open file.'
                  : 'No comics found.'}
              </div>
            ) : discover ? (
              <div className="lgm-section">
                <div className="lgm-sec-head">
                  <h2 className="lgm-sec-title">{FEEDS.find((f) => f.id === feed)?.label || 'Latest'}</h2>
                  <span className="lgm-sec-sub">GetComics · {discover.items.length}</span>
                </div>
                {renderGrid(discover.items.slice(hero ? 1 : 0))}
                {discover.hasMore && (
                  <div style={{ marginTop: 22, textAlign: 'center' }}>
                    <button
                      type="button"
                      className="lgm-icon-btn"
                      onClick={() => loadDiscover(feed, false, discover.page + 1)}
                      disabled={loadingMore}
                    >
                      {loadingMore ? 'Loading…' : 'Load more'}
                    </button>
                  </div>
                )}
              </div>
            ) : null}
          </>
        )}
      </div>
    </div>
  )
}
