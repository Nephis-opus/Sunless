import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { desk } from '../../lib/desk'
import { Loader } from '../../ui/bits'
import type {
  NovelChapter,
  NovelChapterContent,
  NovelDetail,
  NovelDiscoverItem,
  NovelDiscoverPayload,
  NovelFontFamily,
  NovelLibraryState,
  NovelProgressEntry,
  NovelReaderPrefs,
  NovelSourceId,
  NovelSourceMatch,
  NovelTheme,
  NovelWidth,
} from '../../../shared/novel'
import '../../manga.css'
import '../../novel.css'

const SOURCES: NovelSourceId[] = ['novelbuddy', 'novelfull', 'novgo']

const DEFAULT_PREFS: NovelReaderPrefs = {
  theme: 'obsidian',
  font: 'serif',
  fontSize: 18,
  lineHeight: 1.75,
  width: 'medium',
}

function loadPrefs(): NovelReaderPrefs {
  try {
    const raw = JSON.parse(localStorage.getItem('sl.novel.prefs') || 'null')
    if (!raw || typeof raw !== 'object') return DEFAULT_PREFS
    return {
      theme: raw.theme === 'sepia' || raw.theme === 'paper' ? raw.theme : 'obsidian',
      font: raw.font === 'sans' || raw.font === 'mono' ? raw.font : 'serif',
      fontSize: typeof raw.fontSize === 'number' ? Math.max(14, Math.min(28, raw.fontSize)) : 18,
      lineHeight: typeof raw.lineHeight === 'number' ? Math.max(1.4, Math.min(2.2, raw.lineHeight)) : 1.75,
      width: raw.width === 'narrow' || raw.width === 'wide' ? raw.width : 'medium',
    }
  } catch {
    return DEFAULT_PREFS
  }
}

function sourceLabel(s: NovelSourceId): string {
  if (s === 'novelbuddy') return 'NovelBuddy'
  if (s === 'novelfull') return 'NovelFull'
  return 'NovGo'
}

function formatStatus(s?: string): string {
  if (!s) return ''
  return s
    .toLowerCase()
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase())
}

function NovelChapterDropdown({
  value,
  options,
  onChange,
}: {
  value: string
  options: Array<{ value: string; label: string }>
  onChange: (v: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const wrapRef = useRef<HTMLDivElement>(null)
  const activeRef = useRef<HTMLButtonElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) {
        setOpen(false)
        setQ('')
      }
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        setOpen(false)
        setQ('')
      }
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    searchRef.current?.focus()
    window.requestAnimationFrame(() => activeRef.current?.scrollIntoView({ block: 'center' }))
  }, [open])

  const current = options.find((o) => o.value === value)
  const filtered = useMemo(() => {
    const f = q.trim().toLowerCase()
    if (!f) return options.slice(0, 250)
    return options.filter((o) => o.label.toLowerCase().includes(f)).slice(0, 250)
  }, [options, q])

  return (
    <div ref={wrapRef} className={`lgm-dd${open ? ' open' : ''}`}>
      <button
        type="button"
        className="lgm-dd-trigger"
        onClick={(e) => {
          e.stopPropagation()
          setOpen((v) => !v)
        }}
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <span>{current?.label || 'Chapters'}</span>
        <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
          <path d="m4 6 4 4 4-4" />
        </svg>
      </button>
      {open && (
        <div className="lgm-dd-menu" role="listbox" onClick={(e) => e.stopPropagation()}>
          {options.length > 10 && (
            <input
              ref={searchRef}
              className="lgm-dd-search"
              placeholder="Jump to chapter…"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          )}
          <div className="lgm-dd-list">
            {filtered.map((o) => (
              <button
                key={o.value}
                ref={o.value === value ? activeRef : undefined}
                type="button"
                role="option"
                aria-selected={o.value === value}
                className={`lgm-dd-item${o.value === value ? ' on' : ''}`}
                onClick={() => {
                  onChange(o.value)
                  setOpen(false)
                  setQ('')
                }}
              >
                <span>{o.label}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

export function OrbitNovelView({
  resetSeq = 0,
  say,
}: {
  resetSeq?: number
  say: (text: string) => void
}) {
  const [includeAdult, setIncludeAdult] = useState<boolean>(() => {
    try { return localStorage.getItem('sl.novel.adult') === '1' } catch { return false }
  })
  const [prefs, setPrefs] = useState<NovelReaderPrefs>(loadPrefs)
  const updatePrefs = useCallback((patch: Partial<NovelReaderPrefs>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch }
      try { localStorage.setItem('sl.novel.prefs', JSON.stringify(next)) } catch {}
      return next
    })
  }, [])

  const [discover, setDiscover] = useState<NovelDiscoverPayload | null>(null)
  const [discoverLoading, setDiscoverLoading] = useState(false)
  const [searchInput, setSearchInput] = useState('')
  const [searchResults, setSearchResults] = useState<{ anilist: NovelDiscoverItem[]; webnovels: NovelDiscoverItem[] } | null>(null)
  const [searching, setSearching] = useState(false)
  const [library, setLibrary] = useState<NovelLibraryState>({ progress: {}, bookmarks: {} })

  // Series detail
  const [selected, setSelected] = useState<NovelDetail | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [matches, setMatches] = useState<Record<NovelSourceId, NovelSourceMatch | null>>({
    novelbuddy: null,
    novelfull: null,
    novgo: null,
  })
  const [matchingSources, setMatchingSources] = useState(false)
  const [source, setSource] = useState<NovelSourceId>('novelbuddy')
  const [chaptersBySource, setChaptersBySource] = useState<Partial<Record<NovelSourceId, NovelChapter[]>>>({})
  const [chaptersLoading, setChaptersLoading] = useState<Partial<Record<NovelSourceId, boolean>>>({})
  const [chaptersError, setChaptersError] = useState<Partial<Record<NovelSourceId, string>>>({})
  const [chSort, setChSort] = useState<'asc' | 'desc'>('asc')
  const [chFilter, setChFilter] = useState('')
  const [chLimit, setChLimit] = useState(200)

  // Manual matcher
  const [matcherOpen, setMatcherOpen] = useState(false)
  const [matcherQuery, setMatcherQuery] = useState('')
  const [matcherResults, setMatcherResults] = useState<NovelSourceMatch[]>([])
  const [matcherBusy, setMatcherBusy] = useState(false)

  // Reader
  const [readingChapter, setReadingChapter] = useState<NovelChapter | null>(null)
  const [content, setContent] = useState<NovelChapterContent | null>(null)
  const [contentLoading, setContentLoading] = useState(false)
  const [scrollPct, setScrollPct] = useState(0)
  const [typeMenuOpen, setTypeMenuOpen] = useState(false)

  const scrollRef = useRef<HTMLDivElement>(null)
  const typeWrapRef = useRef<HTMLDivElement>(null)
  const saveTimerRef = useRef<number | null>(null)
  const contentCacheRef = useRef<Map<string, NovelChapterContent>>(new Map())

  const loadLibrary = useCallback(async () => {
    try {
      const res = (await desk.call('loregate:novel:library')) as NovelLibraryState
      if (res && typeof res === 'object') setLibrary(res)
    } catch {}
  }, [])

  const loadDiscover = useCallback(async (force = false, adult = includeAdult) => {
    setDiscoverLoading(true)
    try {
      const res = (await desk.call('loregate:novel:discover', force, adult)) as NovelDiscoverPayload
      setDiscover(res)
    } catch (err) {
      say(err instanceof Error ? err.message : 'Failed to load light novels')
    } finally {
      setDiscoverLoading(false)
    }
  }, [say, includeAdult])

  useEffect(() => {
    loadLibrary()
  }, [loadLibrary])

  useEffect(() => {
    loadDiscover(false, includeAdult)
  }, [includeAdult, loadDiscover])

  useEffect(() => {
    if (resetSeq > 0) {
      setReadingChapter(null)
      setSelected(null)
      setMatcherOpen(false)
    }
  }, [resetSeq])

  // Close typography popover on outside click
  useEffect(() => {
    if (!typeMenuOpen) return
    const onDown = (e: MouseEvent) => {
      if (!typeWrapRef.current?.contains(e.target as Node)) setTypeMenuOpen(false)
    }
    window.addEventListener('mousedown', onDown)
    return () => window.removeEventListener('mousedown', onDown)
  }, [typeMenuOpen])

  // Debounced AniList + NovelBuddy search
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
        const res = (await desk.call('loregate:novel:search', q, includeAdult)) as {
          anilist: NovelDiscoverItem[]
          webnovels: NovelDiscoverItem[]
        }
        setSearchResults({
          anilist: Array.isArray(res?.anilist) ? res.anilist : [],
          webnovels: Array.isArray(res?.webnovels) ? res.webnovels : [],
        })
      } catch (err) {
        say(err instanceof Error ? err.message : 'Novel search failed')
      } finally {
        setSearching(false)
      }
    }, 340)
    return () => window.clearTimeout(t)
  }, [searchInput, includeAdult, say])

  const loadChaptersFor = useCallback(async (src: NovelSourceId, match: NovelSourceMatch | null, force = false) => {
    if (!match) {
      setChaptersBySource((p) => ({ ...p, [src]: [] }))
      setChaptersError((p) => ({ ...p, [src]: '' }))
      return
    }
    setChaptersLoading((p) => ({ ...p, [src]: true }))
    setChaptersError((p) => ({ ...p, [src]: '' }))
    try {
      const list = (await desk.call('loregate:novel:chapters', src, match.sourceSeriesId, force)) as NovelChapter[]
      setChaptersBySource((p) => ({ ...p, [src]: Array.isArray(list) ? list : [] }))
    } catch (err) {
      setChaptersError((p) => ({ ...p, [src]: err instanceof Error ? err.message : String(err) }))
      setChaptersBySource((p) => ({ ...p, [src]: [] }))
    } finally {
      setChaptersLoading((p) => ({ ...p, [src]: false }))
    }
  }, [])

  const openSeries = useCallback(
    async (item: NovelDiscoverItem, savedProgress?: NovelProgressEntry) => {
      setReadingChapter(null)
      setContent(null)
      setMatcherOpen(false)
      setChFilter('')
      setChLimit(200)
      setChaptersBySource({})
      setChaptersError({})
      setMatches({ novelbuddy: null, novelfull: null, novgo: null })
      setDetailLoading(item.id.startsWith('al:'))
      setMatchingSources(true)

      setSelected({
        ...item,
        authors: [],
        characters: [],
      })

      let detail: NovelDetail | null = null
      if (item.id.startsWith('al:')) {
        try {
          detail = (await desk.call('loregate:novel:detail', item.id)) as NovelDetail | null
          if (detail) setSelected(detail)
        } catch (err) {
          say(err instanceof Error ? err.message : 'Failed to load novel metadata')
        } finally {
          setDetailLoading(false)
        }
      }

      const title = detail?.title || item.title
      const altTitles = detail?.altTitles || item.altTitles || []
      setMatcherQuery(title)
      const prog = savedProgress || library.progress[item.id]

      try {
        const res = (await desk.call('loregate:novel:match', title, altTitles)) as {
          novelbuddy: NovelSourceMatch | null
          novelfull: NovelSourceMatch | null
          novgo: NovelSourceMatch | null
        }
        const nextMatches: Record<NovelSourceId, NovelSourceMatch | null> = {
          novelbuddy: res?.novelbuddy || null,
          novelfull: res?.novelfull || null,
          novgo: res?.novgo || null,
        }
        // If opened directly from a NovelBuddy search hit, pin that exact ID
        if (item.sourceHint && SOURCES.includes(item.sourceHint) && item.sourceSeriesId) {
          nextMatches[item.sourceHint] = {
            source: item.sourceHint,
            sourceSeriesId: item.sourceSeriesId,
            title: item.title,
            cover: item.cover,
            score: 100,
          }
        }
        const savedSource: NovelSourceId | null =
          prog?.source && SOURCES.includes(prog.source) ? prog.source : null
        if (savedSource && prog?.sourceSeriesId) {
          nextMatches[savedSource] = {
            source: savedSource,
            sourceSeriesId: prog.sourceSeriesId,
            title: prog.sourceTitle || title,
            score: 100,
          }
        }
        setMatches(nextMatches)
        const preferred: NovelSourceId =
          savedSource || SOURCES.find((s) => nextMatches[s]) || 'novelbuddy'
        setSource(preferred)

        await Promise.all(SOURCES.map((s) => loadChaptersFor(s, nextMatches[s])))
      } catch (err) {
        say(err instanceof Error ? err.message : 'Could not match novel sources')
      } finally {
        setMatchingSources(false)
      }
    },
    [library.progress, loadChaptersFor, say],
  )

  useEffect(() => {
    if (!selected || matchingSources) return
    const curList = chaptersBySource[source]
    const savedSource = library.progress[selected.id]?.source
    const validSaved = Boolean(savedSource && SOURCES.includes(savedSource))
    if (Array.isArray(curList) && curList.length === 0 && !validSaved) {
      const alt = SOURCES.find((s) => s !== source && (chaptersBySource[s]?.length || 0) > 0)
      if (alt) setSource(alt)
    }
  }, [chaptersBySource, source, selected, matchingSources, library.progress])

  const activeChaptersRaw = chaptersBySource[source] || []
  // Backend returns chapters in true chronological reading order (Arc 1 -> latest).
  const sortedAsc = activeChaptersRaw
  const visibleChapters = useMemo(() => {
    const ordered = chSort === 'desc' ? [...activeChaptersRaw].reverse() : activeChaptersRaw
    const f = chFilter.trim().toLowerCase()
    if (!f) return ordered
    return ordered.filter((c) => c.title.toLowerCase().includes(f) || c.chapter.toLowerCase().includes(f))
  }, [activeChaptersRaw, chSort, chFilter])

  const persistProgress = useCallback(
    (ch: NovelChapter, scrollRatio: number) => {
      if (!selected) return
      const match = matches[ch.source]
      const payload = {
        id: selected.id,
        anilistId: selected.anilistId,
        title: selected.title,
        cover: selected.cover,
        source: ch.source,
        sourceSeriesId: match?.sourceSeriesId || '',
        sourceTitle: match?.title || selected.title,
        chapterId: ch.id,
        chapter: ch.chapter,
        chapterTitle: ch.title,
        scrollRatio,
        markRead: true,
      }
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current)
      saveTimerRef.current = window.setTimeout(async () => {
        try {
          const next = (await desk.call('loregate:novel:progress:save', payload)) as NovelLibraryState
          if (next) setLibrary(next)
        } catch {}
      }, 320)
    },
    [selected, matches],
  )

  const openChapter = useCallback(
    async (ch: NovelChapter, restoreRatio = 0) => {
      if (!selected) return
      setReadingChapter(ch)
      setTypeMenuOpen(false)
      setScrollPct(Math.round(restoreRatio * 100))

      const cacheKey = `${ch.source}:${ch.id}`
      const cached = contentCacheRef.current.get(cacheKey)
      if (cached) {
        setContent(cached)
        setContentLoading(false)
      } else {
        setContent(null)
        setContentLoading(true)
        try {
          const res = (await desk.call('loregate:novel:content', ch.source, ch.id)) as NovelChapterContent
          setContent(res)
          if (res?.ok && res.blocks?.length) contentCacheRef.current.set(cacheKey, res)
        } catch (err) {
          setContent({
            ok: false,
            source: ch.source,
            chapterId: ch.id,
            blocks: [],
            error: err instanceof Error ? err.message : String(err),
          })
        } finally {
          setContentLoading(false)
        }
      }

      persistProgress(ch, restoreRatio)
      window.requestAnimationFrame(() => {
        if (!scrollRef.current) return
        const el = scrollRef.current
        el.scrollTop = restoreRatio > 0.02 ? restoreRatio * Math.max(0, el.scrollHeight - el.clientHeight) : 0
      })
    },
    [selected, persistProgress],
  )

  const curAscIdx = useMemo(
    () => (readingChapter ? sortedAsc.findIndex((c) => c.id === readingChapter.id) : -1),
    [readingChapter, sortedAsc],
  )
  const prevChapter = curAscIdx > 0 ? sortedAsc[curAscIdx - 1] : null
  const nextChapter = curAscIdx >= 0 && curAscIdx < sortedAsc.length - 1 ? sortedAsc[curAscIdx + 1] : null

  // Prefetch next chapter text in background
  useEffect(() => {
    if (!readingChapter || !nextChapter) return
    const key = `${nextChapter.source}:${nextChapter.id}`
    if (contentCacheRef.current.has(key)) return
    const t = window.setTimeout(() => {
      desk
        .call('loregate:novel:content', nextChapter.source, nextChapter.id)
        .then((res: any) => {
          if (res?.ok && Array.isArray(res.blocks) && res.blocks.length) {
            contentCacheRef.current.set(key, res)
          }
        })
        .catch(() => {})
    }, 1500)
    return () => window.clearTimeout(t)
  }, [readingChapter, nextChapter])

  // Keyboard shortcuts inside reader
  useEffect(() => {
    if (!readingChapter) return
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA') return
      if (e.key === 'Escape') {
        e.preventDefault()
        if (typeMenuOpen) setTypeMenuOpen(false)
        else setReadingChapter(null)
      } else if (e.key === 'ArrowRight' && nextChapter) {
        e.preventDefault()
        openChapter(nextChapter, 0)
      } else if (e.key === 'ArrowLeft' && prevChapter) {
        e.preventDefault()
        openChapter(prevChapter, 0)
      } else if (e.key === 'j' && scrollRef.current) {
        scrollRef.current.scrollBy({ top: window.innerHeight * 0.65, behavior: 'smooth' })
      } else if (e.key === 'k' && scrollRef.current) {
        scrollRef.current.scrollBy({ top: -window.innerHeight * 0.65, behavior: 'smooth' })
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [readingChapter, typeMenuOpen, nextChapter, prevChapter, openChapter])

  const onReaderScroll = useCallback(() => {
    if (!readingChapter || !scrollRef.current) return
    const el = scrollRef.current
    const maxScroll = Math.max(1, el.scrollHeight - el.clientHeight)
    const ratio = Math.max(0, Math.min(1, el.scrollTop / maxScroll))
    setScrollPct(Math.round(ratio * 100))
    persistProgress(readingChapter, ratio)
  }, [readingChapter, persistProgress])

  const runManualMatch = useCallback(async () => {
    const q = matcherQuery.trim()
    if (!q) return
    setMatcherBusy(true)
    try {
      const targets = selected ? [selected.title, ...selected.altTitles] : [q]
      const list = (await desk.call('loregate:novel:source-search', source, q, targets)) as NovelSourceMatch[]
      setMatcherResults(Array.isArray(list) ? list : [])
    } catch (err) {
      say(err instanceof Error ? err.message : 'Source search failed')
    } finally {
      setMatcherBusy(false)
    }
  }, [matcherQuery, selected, source, say])

  const toggleBookmark = useCallback(
    async (item: NovelDiscoverItem) => {
      try {
        const res = (await desk.call('loregate:novel:bookmark:toggle', {
          id: item.id,
          anilistId: item.anilistId,
          sourceHint: item.sourceHint,
          sourceSeriesId: item.sourceSeriesId,
          title: item.title,
          cover: item.cover,
          score: item.score,
        })) as { bookmarked: boolean; state: NovelLibraryState }
        if (res?.state) setLibrary(res.state)
        say(res?.bookmarked ? 'Saved to Light Novels library' : 'Removed from library')
      } catch (err) {
        say(err instanceof Error ? err.message : 'Failed to update bookmark')
      }
    },
    [say],
  )

  const removeProgress = useCallback(async (id: string) => {
    try {
      const next = (await desk.call('loregate:novel:progress:remove', id)) as NovelLibraryState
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
  // BOOK READER VIEW
  // -------------------------------------------------------------------------
  if (readingChapter && selected) {
    return (
      <div className={`lgn-reader theme-${prefs.theme}`}>
        <div className="lgn-progress-hair">
          <i style={{ width: `${scrollPct}%` }} />
        </div>
        <header className="lgn-rbar">
          <button type="button" className="lgn-rbtn" onClick={() => setReadingChapter(null)}>
            ← Back
          </button>
          <div className="lgn-rtitle">
            <b>{selected.title}</b>
            <span>
              {readingChapter.title}
              {content?.readingMinutes ? ` · ${content.readingMinutes} min read` : ''}
              {content?.wordCount ? ` · ${content.wordCount.toLocaleString()} words` : ''}
            </span>
          </div>
          <NovelChapterDropdown
            value={readingChapter.id}
            options={sortedAsc.map((c) => ({ value: c.id, label: c.title }))}
            onChange={(id) => {
              const target = sortedAsc.find((c) => c.id === id)
              if (target) openChapter(target, 0)
            }}
          />
          <div ref={typeWrapRef} className="lgn-type-wrap">
            <button
              type="button"
              className={`lgn-rbtn${typeMenuOpen ? ' on' : ''}`}
              onClick={() => setTypeMenuOpen((v) => !v)}
              title="Typography & theme"
            >
              Aa
            </button>
            {typeMenuOpen && (
              <div className="lgn-type-pop">
                <div className="lgn-type-row">
                  <div className="lgn-type-label"><span>Theme</span></div>
                  <div className="lgn-seg">
                    {(['obsidian', 'sepia', 'paper'] as NovelTheme[]).map((t) => (
                      <button
                        key={t}
                        type="button"
                        className={prefs.theme === t ? 'on' : ''}
                        onClick={() => updatePrefs({ theme: t })}
                      >
                        {t[0].toUpperCase() + t.slice(1)}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="lgn-type-row">
                  <div className="lgn-type-label"><span>Typeface</span></div>
                  <div className="lgn-seg">
                    {(['serif', 'sans', 'mono'] as NovelFontFamily[]).map((f) => (
                      <button
                        key={f}
                        type="button"
                        className={prefs.font === f ? 'on' : ''}
                        onClick={() => updatePrefs({ font: f })}
                      >
                        {f[0].toUpperCase() + f.slice(1)}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="lgn-type-row">
                  <div className="lgn-type-label"><span>Width</span></div>
                  <div className="lgn-seg">
                    {(['narrow', 'medium', 'wide'] as NovelWidth[]).map((w) => (
                      <button
                        key={w}
                        type="button"
                        className={prefs.width === w ? 'on' : ''}
                        onClick={() => updatePrefs({ width: w })}
                      >
                        {w[0].toUpperCase() + w.slice(1)}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="lgn-type-row">
                  <div className="lgn-type-label">
                    <span>Size</span>
                    <span>{prefs.fontSize}px</span>
                  </div>
                  <input
                    type="range"
                    min={14}
                    max={28}
                    step={1}
                    value={prefs.fontSize}
                    onChange={(e) => updatePrefs({ fontSize: Number(e.target.value) })}
                  />
                </div>
                <div className="lgn-type-row">
                  <div className="lgn-type-label">
                    <span>Spacing</span>
                    <span>{prefs.lineHeight.toFixed(2)}</span>
                  </div>
                  <input
                    type="range"
                    min={1.4}
                    max={2.2}
                    step={0.05}
                    value={prefs.lineHeight}
                    onChange={(e) => updatePrefs({ lineHeight: Number(e.target.value) })}
                  />
                </div>
              </div>
            )}
          </div>
          <button
            type="button"
            className="lgn-rbtn"
            disabled={!prevChapter}
            onClick={() => prevChapter && openChapter(prevChapter, 0)}
          >
            ←
          </button>
          <button
            type="button"
            className="lgn-rbtn"
            disabled={!nextChapter}
            onClick={() => nextChapter && openChapter(nextChapter, 0)}
          >
            →
          </button>
        </header>

        {contentLoading ? (
          <div className="lgn-rstate">
            <Loader size={16} />
            <span>Loading chapter from {sourceLabel(readingChapter.source)}…</span>
          </div>
        ) : !content || !content.ok ? (
          <div className="lgn-rstate">
            <div>{content?.error || 'Failed to load chapter.'}</div>
            <div className="row">
              <button type="button" className="lgn-rbtn" onClick={() => openChapter(readingChapter, 0)}>
                Retry
              </button>
              <button type="button" className="lgn-rbtn" onClick={() => setReadingChapter(null)}>
                Back to chapters
              </button>
            </div>
          </div>
        ) : (
          <div ref={scrollRef} className="lgn-scroll" onScroll={onReaderScroll}>
            <article
              className={`lgn-article font-${prefs.font} width-${prefs.width}`}
              style={{ fontSize: prefs.fontSize, lineHeight: prefs.lineHeight }}
            >
              <header className="lgn-ch-head">
                <div className="lgn-ch-eyebrow">
                  {selected.title} · {sourceLabel(readingChapter.source)}
                </div>
                <h1 className="lgn-ch-h1">{content.title || readingChapter.title}</h1>
              </header>

              {content.blocks.map((b, i) => {
                if (b.type === 'hr') return <hr key={i} />
                if (b.type === 'h') return <h2 key={i}>{b.text}</h2>
                return <p key={i}>{b.text}</p>
              })}

              <footer className="lgn-ch-footer">
                <button
                  type="button"
                  className="lgn-rbtn"
                  disabled={!prevChapter}
                  onClick={() => prevChapter && openChapter(prevChapter, 0)}
                >
                  ← {prevChapter ? `Ch. ${prevChapter.chapter}` : 'First'}
                </button>
                <span style={{ fontFamily: 'var(--mono)', fontSize: 11, color: 'var(--lgn-dim)' }}>
                  {scrollPct}%
                </span>
                <button
                  type="button"
                  className={`lgn-rbtn${nextChapter ? ' on' : ''}`}
                  disabled={!nextChapter}
                  onClick={() => nextChapter && openChapter(nextChapter, 0)}
                >
                  {nextChapter ? `Next: Ch. ${nextChapter.chapter} →` : 'Latest'}
                </button>
              </footer>
            </article>
          </div>
        )}
      </div>
    )
  }

  // -------------------------------------------------------------------------
  // DETAIL VIEW
  // -------------------------------------------------------------------------
  if (selected) {
    const prog = library.progress[selected.id]
    const readSet = new Set(prog?.readChapterIds || [])
    const bookmarked = Boolean(library.bookmarks[selected.id])
    const activeMatch = matches[source]
    const startChapter =
      (prog && activeChaptersRaw.find((c) => c.id === prog.chapterId)) || sortedAsc[0] || null

    return (
      <div className="lgm-root">
        <header className="lgm-topbar">
          <button type="button" className="lgm-icon-btn" onClick={() => setSelected(null)}>
            ← Light Novels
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
                  {['Light Novel', formatStatus(selected.status), selected.year].filter(Boolean).join(' · ')}
                </div>
                <h1 className="lgm-detail-title">{selected.title}</h1>
                {selected.romaji && selected.romaji !== selected.title && (
                  <div className="lgm-detail-alt">{selected.romaji}</div>
                )}
                <div className="lgm-detail-facts">
                  {selected.score && <span>★ {selected.score}</span>}
                  {selected.volumes && <span>{selected.volumes} volumes</span>}
                  {selected.chapters && <span>{selected.chapters} chapters</span>}
                  {selected.authors?.length > 0 && <span>{selected.authors[0]}</span>}
                  {detailLoading && <span>Loading metadata…</span>}
                </div>
                {selected.genres?.length > 0 && (
                  <div className="lgm-detail-genres">
                    {selected.genres.map((g) => (
                      <span key={g} className="lgm-pill">{g}</span>
                    ))}
                  </div>
                )}
                <div className="lgm-detail-actions">
                  <button
                    type="button"
                    className="lgm-btn-primary"
                    disabled={!startChapter}
                    onClick={() => {
                      if (!startChapter) return
                      const restore = prog && prog.chapterId === startChapter.id ? prog.scrollRatio || 0 : 0
                      openChapter(startChapter, restore)
                    }}
                  >
                    {prog && activeChaptersRaw.some((c) => c.id === prog.chapterId)
                      ? `Continue Ch. ${prog.chapter}`
                      : startChapter
                        ? `Read Ch. ${startChapter.chapter}`
                        : 'No chapters yet'}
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
            <div className="lgm-src-tabs" role="tablist" aria-label="Novel source">
              {SOURCES.map((src) => {
                const count = chaptersBySource[src]?.length
                const busy = chaptersLoading[src] || matchingSources
                return (
                  <button
                    key={src}
                    type="button"
                    role="tab"
                    aria-selected={source === src}
                    className={`lgm-src-tab${source === src ? ' on' : ''}`}
                    onClick={() => {
                      setSource(src)
                      setChLimit(200)
                    }}
                  >
                    {sourceLabel(src)}
                    <small>{busy ? '…' : typeof count === 'number' ? count : '—'}</small>
                  </button>
                )
              })}
            </div>
            <div className="lgm-ch-controls">
              <input
                className="lgm-ch-filter"
                placeholder="Filter chapters…"
                value={chFilter}
                onChange={(e) => setChFilter(e.target.value)}
              />
              <button
                type="button"
                className="lgm-icon-btn"
                onClick={() => setChSort((d) => (d === 'asc' ? 'desc' : 'asc'))}
              >
                {chSort === 'asc' ? 'Oldest' : 'Newest'}
              </button>
            </div>
          </div>

          {matcherOpen && (
            <div className="lgm-match-box">
              <div className="lgm-match-row">
                <input
                  value={matcherQuery}
                  onChange={(e) => setMatcherQuery(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') runManualMatch() }}
                  placeholder={`Search ${sourceLabel(source)}…`}
                />
                <button type="button" className="lgm-btn-primary" onClick={runManualMatch} disabled={matcherBusy}>
                  {matcherBusy ? 'Searching…' : 'Search'}
                </button>
              </div>
              {matcherResults.length > 0 && (
                <div className="lgm-match-list">
                  {matcherResults.map((m) => (
                    <button
                      key={`${m.source}:${m.sourceSeriesId}`}
                      type="button"
                      className={`lgm-match-item${activeMatch?.sourceSeriesId === m.sourceSeriesId ? ' on' : ''}`}
                      onClick={() => {
                        setMatches((p) => ({ ...p, [source]: m }))
                        setMatcherOpen(false)
                        loadChaptersFor(source, m, true)
                      }}
                    >
                      {m.cover ? <img src={m.cover} alt="" /> : <div style={{ width: 34, height: 48 }} />}
                      <div style={{ minWidth: 0 }}>
                        <b>{m.title}</b>
                        <span>{m.chaptersLabel || `match ${m.score}%`}</span>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {chaptersLoading[source] || matchingSources ? (
            <div className="lgm-empty">
              <Loader size={14} /> <span style={{ marginLeft: 8 }}>Matching &amp; loading chapters from {sourceLabel(source)}…</span>
            </div>
          ) : chaptersError[source] ? (
            <div className="lgm-empty">{chaptersError[source]}</div>
          ) : !activeMatch ? (
            <div className="lgm-empty">
              No match on {sourceLabel(source)}. Try the other tab or click <b>Wrong match?</b>.
            </div>
          ) : visibleChapters.length === 0 ? (
            <div className="lgm-empty">No chapters found on {sourceLabel(source)}.</div>
          ) : (
            <>
              <div className="lgm-ch-list">
                {visibleChapters.slice(0, chLimit).map((ch) => {
                  const isCurrent = prog?.chapterId === ch.id
                  const isRead = readSet.has(ch.id)
                  return (
                    <button
                      key={ch.id}
                      type="button"
                      className={`lgm-ch-row${isRead ? ' read' : ''}${isCurrent ? ' current' : ''}`}
                      onClick={() => openChapter(ch, isCurrent ? prog?.scrollRatio || 0 : 0)}
                    >
                      <span className="lgm-ch-title">{ch.title}</span>
                      {isCurrent && (
                        <span className="lgm-ch-meta" style={{ color: 'var(--ink-strong)' }}>
                          {Math.round((prog?.scrollRatio || 0) * 100)}%
                        </span>
                      )}
                    </button>
                  )
                })}
              </div>
              {visibleChapters.length > chLimit && (
                <div style={{ marginTop: 14, textAlign: 'center' }}>
                  <button
                    type="button"
                    className="lgm-icon-btn"
                    onClick={() => setChLimit((n) => n + 250)}
                  >
                    Show more ({visibleChapters.length - chLimit} remaining)
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    )
  }

  // -------------------------------------------------------------------------
  // DISCOVER VIEW
  // -------------------------------------------------------------------------
  const hero = !searchResults && discover?.trending?.[0] ? discover.trending[0] : null

  const renderGrid = (items: NovelDiscoverItem[]) => (
    <div className="lgm-grid">
      {items.map((item) => (
        <button key={item.id} type="button" className="lgm-card" onClick={() => openSeries(item)}>
          <div className="lgm-card-art">
            {item.cover && <img src={item.cover} alt={item.title} loading="lazy" decoding="async" />}
            {item.isAdult && <span className="lgm-card-badge">18+</span>}
            {item.score && <span className="lgm-card-score">★ {item.score}</span>}
          </div>
          <div className="lgm-card-title">{item.title}</div>
          <div className="lgm-card-meta">
            {[
              item.year,
              item.volumes ? `${item.volumes} vol` : item.chapters ? `${item.chapters} ch` : formatStatus(item.status),
            ]
              .filter(Boolean)
              .join(' · ')}
          </div>
        </button>
      ))}
    </div>
  )

  return (
    <div className="lgm-root">
      <header className="lgm-topbar">
        <span className="lgm-brand">
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z" />
            <path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z" />
          </svg>
          Light Novels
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
              placeholder="Search light novels & web novels (e.g. Shadow Slave, Re:Zero)…"
              aria-label="Search light novels"
            />
            {searchInput && (
              <button type="button" className="lgm-clear" onClick={() => setSearchInput('')} aria-label="Clear search">
                ×
              </button>
            )}
          </div>
        </div>

        <button
          type="button"
          className={`lgm-icon-btn${includeAdult ? ' on' : ''}`}
          onClick={() => {
            setIncludeAdult((v) => {
              const next = !v
              try { localStorage.setItem('sl.novel.adult', next ? '1' : '0') } catch {}
              return next
            })
          }}
        >
          18+
        </button>

        <button type="button" className="lgm-icon-btn" onClick={() => loadDiscover(true, includeAdult)}>
          Refresh
        </button>
      </header>

      <div className="lgm-scroll">
        {searchResults !== null ? (
          <>
            {searching ? (
              <div className="lgm-empty"><Loader size={14} /></div>
            ) : !searchResults.anilist.length && !searchResults.webnovels.length ? (
              <div className="lgm-empty">No novels found for &quot;{searchInput.trim()}&quot;.</div>
            ) : (
              <>
                {searchResults.webnovels.length > 0 && (
                  <div className="lgm-section" style={{ marginTop: 20 }}>
                    <div className="lgm-sec-head">
                      <h2 className="lgm-sec-title">Web &amp; Light Novels</h2>
                      <span className="lgm-sec-sub">NovelBuddy · {searchResults.webnovels.length}</span>
                    </div>
                    {renderGrid(searchResults.webnovels)}
                  </div>
                )}
                {searchResults.anilist.length > 0 && (
                  <div className="lgm-section" style={{ marginTop: searchResults.webnovels.length ? 0 : 20 }}>
                    <div className="lgm-sec-head">
                      <h2 className="lgm-sec-title">AniList catalog</h2>
                      <span className="lgm-sec-sub">{searchResults.anilist.length}</span>
                    </div>
                    {renderGrid(searchResults.anilist)}
                  </div>
                )}
              </>
            )}
          </>
        ) : (
          <>
            {hero && (
              <div className="lgm-hero">
                {(hero.banner || hero.cover) && <img className="lgm-hero-bg" src={hero.banner || hero.cover} alt="" />}
                <div className="lgm-hero-scrim" />
                <div className="lgm-hero-body">
                  <div className="lgm-eyebrow">Trending #1 · Light Novel</div>
                  <h1 className="lgm-hero-title">{hero.title}</h1>
                  <div className="lgm-hero-meta">
                    {hero.score && <span>★ {hero.score}</span>}
                    {hero.year && <span>{hero.year}</span>}
                    {hero.volumes && <span>{hero.volumes} volumes</span>}
                    {hero.genres.slice(0, 3).map((g) => <span key={g}>{g}</span>)}
                  </div>
                  {hero.description && <p className="lgm-hero-desc">{hero.description}</p>}
                  <div className="lgm-hero-actions">
                    <button type="button" className="lgm-btn-primary" onClick={() => openSeries(hero)}>
                      Open novel
                    </button>
                    <button type="button" className="lgm-icon-btn" onClick={() => toggleBookmark(hero)}>
                      {library.bookmarks[hero.id] ? 'Saved' : 'Save'}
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
                  <span className="lgm-sec-sub">{continueList.length}</span>
                </div>
                <div className="lgm-cont-row">
                  {continueList.map((entry) => (
                    <div key={entry.id} className="lgm-cont-card">
                      <button
                        type="button"
                        className="row grow"
                        style={{ gap: 12, minWidth: 0, textAlign: 'left' }}
                        onClick={() =>
                          openSeries(
                            {
                              id: entry.id,
                              anilistId: entry.anilistId,
                              sourceHint: entry.source,
                              sourceSeriesId: entry.sourceSeriesId,
                              title: entry.title,
                              cover: entry.cover,
                              altTitles: [],
                              genres: [],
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
                            Ch. {entry.chapter} · {Math.round((entry.scrollRatio || 0) * 100)}% · {sourceLabel(entry.source)}
                          </div>
                          <div className="lgm-prog-track">
                            <div className="lgm-prog-fill" style={{ width: `${Math.round((entry.scrollRatio || 0) * 100)}%` }} />
                          </div>
                        </div>
                      </button>
                      <button
                        type="button"
                        className="lgm-cont-del"
                        onClick={(e) => {
                          e.stopPropagation()
                          removeProgress(entry.id)
                        }}
                        aria-label="Remove"
                      >
                        ×
                      </button>
                    </div>
                  ))}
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
                    id: b.id,
                    anilistId: b.anilistId,
                    sourceHint: b.sourceHint,
                    sourceSeriesId: b.sourceSeriesId,
                    title: b.title,
                    cover: b.cover,
                    score: b.score,
                    altTitles: [],
                    genres: [],
                  })),
                )}
              </div>
            )}

            {discoverLoading && !discover ? (
              <div className="lgm-empty"><Loader size={16} /></div>
            ) : discover && !discover.ok ? (
              <div className="lgm-empty">Could not reach AniList: {discover.error || 'unknown error'}</div>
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
                  <div className="lgm-sec-head"><h2 className="lgm-sec-title">Most popular</h2></div>
                  {renderGrid(discover.popular)}
                </div>
                <div className="lgm-section">
                  <div className="lgm-sec-head"><h2 className="lgm-sec-title">Highest rated</h2></div>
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
