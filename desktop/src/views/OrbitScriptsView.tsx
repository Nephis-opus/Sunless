import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import {
  buildSillyTavernWorldInfo,
  type OrbitCard,
  type OrbitPersona,
  type OrbitScript,
  type OrbitScriptEditorSection,
  type OrbitScriptKind,
  type OrbitScriptsSyncResult,
} from '../../shared/orbit'
import { desk, reason } from '../lib/desk'
import { IconBack, IconCheck, IconDown, IconPlus, IconSearch } from '../ui/icons'
import { OrbitScriptEditorView } from './OrbitScriptEditorView'

type SortMode = 'updated' | 'messages' | 'bots' | 'alpha' | 'created'
type TypeFilter = 'all' | 'script' | 'lorebook'

const SORT_OPTIONS: { value: SortMode; label: string }[] = [
  { value: 'updated', label: 'Recently updated' },
  { value: 'messages', label: 'Most messages' },
  { value: 'bots', label: 'Most attached bots' },
  { value: 'alpha', label: 'Alphabetical (A–Z)' },
  { value: 'created', label: 'Newest created' },
]

const SCRIPT_THEMES = [
  { id: 'purple', label: 'Purple', hex: '#7c4dff' },
  { id: 'indigo', label: 'Indigo', hex: '#4f46e5' },
  { id: 'sky', label: 'Sky', hex: '#38bdf8' },
  { id: 'teal', label: 'Teal', hex: '#14b8a6' },
  { id: 'green', label: 'Green', hex: '#22c55e' },
  { id: 'emerald', label: 'Emerald', hex: '#10b981' },
  { id: 'mint', label: 'Mint', hex: '#0d9488' },
  { id: 'orange', label: 'Orange', hex: '#ea580c' },
  { id: 'sunset', label: 'Sunset', hex: '#f59e0b' },
  { id: 'red', label: 'Red', hex: '#ef4444' },
  { id: 'candy', label: 'Candy', hex: '#ec4899' },
] as const

const THEME_HEX_MAP: Record<string, string> = {
  ...Object.fromEntries(SCRIPT_THEMES.map((t) => [t.id, t.hex])),
  yellow: '#f59e0b',
  sunset: '#f59e0b',
  gold: '#f59e0b',
  sky: '#38bdf8',
  cyan: '#06b6d4',
  violet: '#7c4dff',
  rose: '#ec4899',
  candy: '#ec4899',
  magenta: '#ec4899',
  lime: '#22c55e',
}

function resolveThemeHex(color?: string): string | undefined {
  const c = (color ?? '').trim().toLowerCase()
  if (!c) return undefined
  if (/^#[0-9a-f]{3,8}$/i.test(c)) return c
  return THEME_HEX_MAP[c]
}

function formatShortDate(iso?: string): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

function formatMessages(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0 messages'
  if (n === 1) return '1 message'
  return `${n.toLocaleString('en-US')} messages`
}

function BookIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2.5 3.5A1.5 1.5 0 0 1 4 2h3.5a1.5 1.5 0 0 1 1.5 1.5v10a1 1 0 0 0-1-1H4a1.5 1.5 0 0 0-1.5 1.5v-10Z" />
      <path d="M13.5 3.5A1.5 1.5 0 0 0 12 2H8.5A1.5 1.5 0 0 0 7 3.5v10a1 1 0 0 1 1-1h4a1.5 1.5 0 0 1 1.5 1.5v-10Z" />
    </svg>
  )
}

function CodeBracesIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5.5 3C4.4 3 4 3.6 4 4.5v2c0 .8-.5 1.5-1.5 1.5 1 0 1.5.7 1.5 1.5v2c0 .9.4 1.5 1.5 1.5" />
      <path d="M10.5 3c1.1 0 1.5.6 1.5 1.5v2c0 .8.5 1.5 1.5 1.5-1 0-1.5.7-1.5 1.5v2c0 .9-.4 1.5-1.5 1.5" />
    </svg>
  )
}

function BotUsersIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="8" cy="5.2" r="2.6" />
      <path d="M3.2 13.5c.6-2.4 2.3-3.6 4.8-3.6s4.2 1.2 4.8 3.6" />
    </svg>
  )
}

function ExportIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M8 2.5v7.5m0 0L5 7m3 3 3-3" />
      <path d="M2.5 11.5v1.5a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-1.5" />
    </svg>
  )
}

function IconRefresh() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M13.5 8a5.5 5.5 0 1 1-1.4-3.7" />
      <path d="M13.5 2.5v2.8h-2.8" />
    </svg>
  )
}

export function OrbitScriptsView({
  myCharacters,
  personas = [],
  activePersonaId = 'default',
  editorSection = 'entries',
  onEditorSectionChange,
  onEditorOpenChange,
  initialScript = null,
  onInitialScriptConsumed,
  say,
  onCountChange,
}: {
  myCharacters: OrbitCard[]
  personas?: OrbitPersona[]
  activePersonaId?: string
  editorSection?: OrbitScriptEditorSection
  onEditorSectionChange?: (s: OrbitScriptEditorSection) => void
  onEditorOpenChange?: (open: boolean) => void
  initialScript?: OrbitScript | null
  onInitialScriptConsumed?: () => void
  say: (msg: string) => void
  onCountChange?: (count: number) => void
}) {
  const [scripts, setScripts] = useState<OrbitScript[]>([])
  const [loading, setLoading] = useState(false)
  const [exportingAll, setExportingAll] = useState(false)
  const [exportAllProgress, setExportAllProgress] = useState<{ done: number; total: number; currentName?: string } | null>(null)
  const [syncError, setSyncError] = useState<string | null>(null)
  const [lastSyncedAt, setLastSyncedAt] = useState<number>(0)

  const [query, setQuery] = useState('')
  const [sortBy, setSortBy] = useState<SortMode>('updated')
  const [sortOpen, setSortOpen] = useState(false)
  const sortMenuRef = useRef<HTMLDivElement>(null)
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all')

  useEffect(() => {
    if (!sortOpen) return
    const onDown = (e: PointerEvent) => {
      if (sortMenuRef.current && !sortMenuRef.current.contains(e.target as Node)) setSortOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSortOpen(false)
    }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [sortOpen])
  const [docsOpen, setDocsOpen] = useState(false)

  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [externalScript, setExternalScript] = useState<OrbitScript | null>(null)
  const [creating, setCreating] = useState(false)
  const [newTitle, setNewTitle] = useState('')
  const [newType, setNewType] = useState<OrbitScriptKind>('lorebook')
  const [newTheme, setNewTheme] = useState<string>('purple')
  const [newDesc, setNewDesc] = useState('')
  const [newDepth, setNewDepth] = useState<number>(3)
  const [newImage, setNewImage] = useState<string>('')
  const [newImageName, setNewImageName] = useState<string>('')
  const [createError, setCreateError] = useState<string | null>(null)
  const [submittingCreate, setSubmittingCreate] = useState(false)
  const imageInputRef = useRef<HTMLInputElement>(null)

  const syncFromUpstream = useCallback(async (quiet = false) => {
    setLoading(true)
    setSyncError(null)
    try {
      const res = (await desk.call('orbit:scripts:sync')) as OrbitScriptsSyncResult
      if (Array.isArray(res?.scripts)) {
        setScripts(res.scripts)
        onCountChange?.(res.scripts.length)
      }
      if (res?.ok) {
        setLastSyncedAt(res.syncedAt || Date.now())
        if (!quiet) say(`Synced ${res.scripts.length} scripts & lorebooks from JanitorAI.`)
      } else if (res?.error) {
        setSyncError(res.error)
        if (!quiet) say(res.error)
      }
    } catch (e) {
      const msg = reason(e)
      setSyncError(msg)
      if (!quiet) say(msg)
    } finally {
      setLoading(false)
    }
  }, [onCountChange, say])

  useEffect(() => {
    const offOpen = desk.on('orbit:script-open', (payload: { scriptId?: string; section?: OrbitScriptEditorSection | 'terminal' }) => {
      const sid = payload?.scriptId
      if (!sid) return
      setCreating(false)
      setSelectedId(sid)
      if (payload.section && payload.section !== 'terminal') {
        onEditorSectionChange?.(payload.section)
      }
      void (async () => {
        try {
          const cached = (await desk.call('orbit:scripts:cached')) as OrbitScript[]
          if (Array.isArray(cached)) {
            setScripts(cached)
            onCountChange?.(cached.length)
          }
        } catch {}
      })()
    })
    return offOpen
  }, [onEditorSectionChange, onCountChange])

  useEffect(() => {
    if (!initialScript?.id) return
    setCreating(false)
    setExternalScript(initialScript)
    setSelectedId(initialScript.id)
    onEditorSectionChange?.('entries')
    onInitialScriptConsumed?.()
  }, [initialScript, onEditorSectionChange, onInitialScriptConsumed])

  useEffect(() => {
    let alive = true
    void (async () => {
      try {
        const cached = (await desk.call('orbit:scripts:cached')) as OrbitScript[]
        if (alive && Array.isArray(cached)) {
          setScripts(cached)
          onCountChange?.(cached.length)
        }
      } catch {}
      if (alive) void syncFromUpstream(true)
    })()

    const unsub = desk.on('orbit:scripts', (list) => {
      if (Array.isArray(list)) {
        setScripts(list as OrbitScript[])
        onCountChange?.(list.length)
      }
    })
    const offExportProgress = desk.on('orbit:scripts:exportProgress', (raw: unknown) => {
      const ev = raw as { done?: number; total?: number; currentName?: string } | null
      if (!ev || typeof ev.total !== 'number') return
      setExportAllProgress({ done: ev.done ?? 0, total: ev.total, currentName: ev.currentName })
    })
    return () => {
      alive = false
      unsub()
      offExportProgress()
    }
  }, [onCountChange, syncFromUpstream])

  const selectedScript = useMemo(
    () =>
      selectedId
        ? scripts.find((s) => s.id === selectedId) ??
          (externalScript?.id === selectedId ? externalScript : null)
        : null,
    [scripts, selectedId, externalScript],
  )

  useEffect(() => {
    onEditorOpenChange?.(Boolean(selectedScript && !creating))
    return () => onEditorOpenChange?.(false)
  }, [selectedScript, creating, onEditorOpenChange])

  const openInspector = useCallback((sc: OrbitScript) => {
    setSelectedId(sc.id)
    onEditorSectionChange?.('entries')
  }, [onEditorSectionChange])

  const counts = useMemo(() => {
    let lorebooks = 0
    let advanced = 0
    for (const s of scripts) {
      if (s.kind === 'lorebook') lorebooks++
      else advanced++
    }
    return { all: scripts.length, lorebooks, advanced }
  }, [scripts])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = scripts.filter((s) => {
      if (typeFilter === 'lorebook' && s.kind !== 'lorebook') return false
      if (typeFilter === 'script' && s.kind !== 'script') return false
      if (!q) return true
      if (s.name.toLowerCase().includes(q)) return true
      if (s.description.toLowerCase().includes(q)) return true
      if (s.kind.includes(q)) return true
      if (s.attachedCharacters.some((c) => (c.name ?? c.id).toLowerCase().includes(q))) return true
      if (s.entries?.some((e) => e.name.toLowerCase().includes(q) || e.keys.some((k) => k.toLowerCase().includes(q)))) {
        return true
      }
      return false
    })

    return list.sort((a, b) => {
      if (sortBy === 'messages') return b.messageCount - a.messageCount || a.name.localeCompare(b.name)
      if (sortBy === 'bots') return b.characterCount - a.characterCount || a.name.localeCompare(b.name)
      if (sortBy === 'alpha') return a.name.localeCompare(b.name)
      if (sortBy === 'created') {
        const ta = Date.parse(a.createdAt || '') || 0
        const tb = Date.parse(b.createdAt || '') || 0
        return tb - ta
      }
      const ta = Date.parse(a.updatedAt || a.createdAt || '') || 0
      const tb = Date.parse(b.updatedAt || b.createdAt || '') || 0
      return tb - ta || a.name.localeCompare(b.name)
    })
  }, [scripts, query, typeFilter, sortBy])

  const handleExportJson = useCallback(async (sc: OrbitScript) => {
    let target = sc
    const needsHydrate =
      (sc.kind === 'lorebook' && sc.entries === undefined) ||
      (sc.kind === 'script' && sc.code === undefined)
    if (needsHydrate) {
      try {
        const res = (await desk.call('orbit:script:detail', sc.id)) as { ok: boolean; script: OrbitScript | null }
        if (res?.script) {
          target = res.script
          setScripts((prev) => prev.map((item) => (item.id === res.script!.id ? res.script! : item)))
        }
      } catch {}
    }
    const payload = target.kind === 'lorebook' ? buildSillyTavernWorldInfo(target) : target
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    const slug = target.name.replace(/[^a-z0-9-_]+/gi, '_').slice(0, 48) || target.id
    const suffix = target.kind === 'lorebook' ? '.worldinfo.json' : '.json'
    a.download = `${slug}${suffix}`
    a.click()
    URL.revokeObjectURL(url)
    say(`Exported ${slug}${suffix}`)
  }, [say])

  const handleExportAll = useCallback(async () => {
    if (exportingAll || scripts.length === 0) return
    setExportingAll(true)
    setExportAllProgress({ done: 0, total: scripts.length })
    try {
      const res = (await desk.call('orbit:scripts:exportAll')) as {
        ok: boolean
        canceled?: boolean
        aborted?: boolean
        dir?: string
        total: number
        saved: number
        failed: number
        lorebooks?: number
        scripts?: number
        errors?: Array<{ id: string; name: string; error: string }>
      } | null
      if (!res || res.canceled) return
      const parts: string[] = []
      if ((res.lorebooks ?? 0) > 0) parts.push(`${res.lorebooks} lorebook${res.lorebooks === 1 ? '' : 's'}`)
      if ((res.scripts ?? 0) > 0) parts.push(`${res.scripts} script${res.scripts === 1 ? '' : 's'}`)
      const detail = parts.length > 0 ? ` (${parts.join(', ')})` : ''
      if (res.aborted) {
        say(`Export stopped (account switched) · saved ${res.saved}/${res.total}${detail}`)
      } else if (res.failed > 0) {
        const firstErr = res.errors?.[0]?.error ? ` — ${res.errors[0].error}` : ''
        say(`Saved ${res.saved}/${res.total}${detail} · ${res.failed} failed${firstErr}`)
      } else {
        say(`Saved ${res.saved}/${res.total}${detail}`)
      }
    } catch (e) {
      say(reason(e))
    } finally {
      setExportingAll(false)
      setExportAllProgress(null)
    }
  }, [exportingAll, scripts.length, say])

  const openCreateForm = useCallback(() => {
    setSelectedId(null)
    setNewTitle('')
    setNewType('lorebook')
    setNewTheme('purple')
    setNewDesc('')
    setNewDepth(3)
    setNewImage('')
    setNewImageName('')
    setCreateError(null)
    setDocsOpen(false)
    setCreating(true)
  }, [])

  const handleCreateImagePick = useCallback((file?: File | null) => {
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setNewImage(reader.result)
        setNewImageName(file.name)
      }
    }
    reader.readAsDataURL(file)
  }, [])

  const handleCreateSubmit = useCallback(async () => {
    const title = newTitle.trim()
    if (!title) {
      setCreateError('Please enter a Script Name at the top of the form.')
      return
    }
    if (submittingCreate) return
    setCreateError(null)
    setSubmittingCreate(true)
    try {
      const res = (await desk.call('orbit:script:create', {
        title,
        type: newType,
        theme: newTheme,
        description: newDesc.trim(),
        depth: newType === 'lorebook' ? Math.max(1, Math.min(10, newDepth || 3)) : undefined,
        ...(newImage ? { image: newImage } : {}),
      })) as { ok: boolean; script: OrbitScript | null; error?: string }
      if (!res?.ok || !res.script) {
        const err = res?.error || 'Failed to create script on JanitorAI.'
        setCreateError(err)
        say(err)
        return
      }
      setScripts((prev) => {
        const next = [res.script!, ...prev.filter((item) => item.id !== res.script!.id)]
        onCountChange?.(next.length)
        return next
      })
      setCreating(false)
      say(`Created "${res.script.name}" and synced to JanitorAI.`)
    } catch (e) {
      const err = reason(e)
      setCreateError(err)
      say(err)
    } finally {
      setSubmittingCreate(false)
    }
  }, [newTitle, newType, newTheme, newDesc, newDepth, newImage, submittingCreate, onCountChange, say])

  if (creating) {
    const activeThemeObj = SCRIPT_THEMES.find((t) => t.id === newTheme) ?? SCRIPT_THEMES[0]
    return (
      <div className="orbit-scripts-shell">
        <aside className="orbit-script-create-rail" aria-label="New Script navigation">
          <h2>New Script</h2>
          <button
            type="button"
            className="orbit-script-create-nav"
            onClick={() => setCreating(false)}
          >
            <IconBack /> Scripts
          </button>
          <button
            type="button"
            className={`orbit-script-create-nav${docsOpen ? ' on' : ''}`}
            onClick={() => setDocsOpen((o) => !o)}
          >
            <BookIcon /> Docs
          </button>
        </aside>

        <div className="orbit-scripts-main">
          <header className="orbit-scripts-head">
            <div>
              <h2>Create a script</h2>
              <p>Customize character interactions with conditions, lorebook entries, or advanced JavaScript.</p>
            </div>
          </header>

          {docsOpen && (
            <section className="orbit-scripts-docs">
              <div className="orbit-scripts-section-bar">
                <h3>Scripts &amp; Lorebooks Quick Reference</h3>
                <button type="button" className="btn ghost small" onClick={() => setDocsOpen(false)}>Close</button>
              </div>
              <div className="orbit-scripts-docs-grid">
                <div>
                  <strong>Lorebook</strong>
                  <p>Organize world info into keyword-triggered entries. Message Depth controls how many recent chat turns are scanned for triggers (1–10).</p>
                </div>
                <div>
                  <strong>Advanced Script</strong>
                  <p>Write custom JavaScript to read chat context and dynamically modify character personality or scenario before each reply.</p>
                </div>
              </div>
            </section>
          )}

          <form
            className="orbit-script-create-form"
            onSubmit={(e) => {
              e.preventDefault()
              void handleCreateSubmit()
            }}
          >
            <div className="orbit-script-create-field">
              <div className="orbit-script-create-label-row">
                <label htmlFor="orbit-new-script-name">
                  Script Name<span className="orbit-script-create-req">*</span>
                </label>
                <span className="orbit-script-create-count">{newTitle.length}/100</span>
              </div>
              <input
                id="orbit-new-script-name"
                type="text"
                className="orbit-script-create-input"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value.slice(0, 100))}
                maxLength={100}
                placeholder="Enter a name for your script"
                autoFocus
                required
              />
            </div>

            <div className="orbit-script-create-field">
              <div className="orbit-script-create-label-row">
                <strong>Script Type</strong>
              </div>
              <div className="orbit-script-type-grid" role="radiogroup" aria-label="Script Type">
                <button
                  type="button"
                  role="radio"
                  aria-checked={newType === 'lorebook'}
                  className={`orbit-script-type-card${newType === 'lorebook' ? ' on' : ''}`}
                  onClick={() => setNewType('lorebook')}
                >
                  <span className="orbit-script-type-icon"><BookIcon /></span>
                  <span className="orbit-script-type-copy">
                    <strong>Lorebook</strong>
                    <span>Create entries to build your universe</span>
                  </span>
                  <span className="orbit-scripts-radio-dot" />
                </button>

                <button
                  type="button"
                  role="radio"
                  aria-checked={newType === 'script'}
                  className={`orbit-script-type-card${newType === 'script' ? ' on' : ''}`}
                  onClick={() => setNewType('script')}
                >
                  <span className="orbit-script-type-icon"><CodeBracesIcon /></span>
                  <span className="orbit-script-type-copy">
                    <strong>Advanced</strong>
                    <span>Write custom JavaScript code for full control</span>
                  </span>
                  <span className="orbit-scripts-radio-dot" />
                </button>
              </div>
            </div>

            <div className="orbit-script-create-field">
              <div className="orbit-script-create-label-row">
                <strong>Theme</strong>
                <span className="orbit-script-create-count">{activeThemeObj.label}</span>
              </div>
              <div className="orbit-script-theme-row" role="radiogroup" aria-label="Script theme">
                {SCRIPT_THEMES.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    role="radio"
                    aria-checked={newTheme === t.id}
                    aria-label={t.label}
                    title={t.label}
                    className={`orbit-script-theme-dot${newTheme === t.id ? ' on' : ''}`}
                    style={{ background: t.hex }}
                    onClick={() => setNewTheme(t.id)}
                  >
                    {newTheme === t.id && <IconCheck />}
                  </button>
                ))}
              </div>
            </div>

            <div className="orbit-script-create-field">
              <div className="orbit-script-create-label-row">
                <label htmlFor="orbit-new-script-desc">
                  Description<span className="orbit-script-create-opt">(optional)</span>
                </label>
                <span className="orbit-script-create-count">{newDesc.length}/500</span>
              </div>
              <textarea
                id="orbit-new-script-desc"
                className="orbit-script-create-textarea"
                value={newDesc}
                onChange={(e) => setNewDesc(e.target.value.slice(0, 500))}
                maxLength={500}
                placeholder="Describe what this script does..."
              />
            </div>

            <div className="orbit-script-create-field">
              <div className="orbit-script-create-label-row">
                <strong>Image<span className="orbit-script-create-opt">(optional)</span></strong>
              </div>
              <input
                ref={imageInputRef}
                type="file"
                accept="image/*"
                style={{ display: 'none' }}
                onChange={(e) => {
                  handleCreateImagePick(e.target.files?.[0])
                  e.target.value = ''
                }}
              />
              {newImage ? (
                <div className="orbit-script-media-preview">
                  <img src={newImage} alt="Selected script cover" />
                  <span className="orbit-scripts-picker-name">{newImageName || 'Selected image'}</span>
                  <button
                    type="button"
                    className="btn ghost small"
                    onClick={() => imageInputRef.current?.click()}
                  >
                    Change
                  </button>
                  <button
                    type="button"
                    className="btn ghost small"
                    onClick={() => {
                      setNewImage('')
                      setNewImageName('')
                    }}
                  >
                    Remove
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className="orbit-script-media-box"
                  onClick={() => imageInputRef.current?.click()}
                >
                  Open Media Library
                </button>
              )}
              <p className="orbit-script-create-hint">
                Upload an image from your device (images on JanitorAI are moderated before approval)
              </p>
            </div>

            {newType === 'lorebook' && (
              <div className="orbit-script-create-field">
                <div className="orbit-script-depth-row">
                  <div>
                    <div className="orbit-script-create-label-row">
                      <label htmlFor="orbit-new-script-depth">
                        Message Depth<span className="orbit-script-create-req">*</span>
                      </label>
                    </div>
                    <p className="orbit-script-create-hint">
                      How many recent chat messages the lorebook checks, newest first. Choose a value from 1 to 10.
                    </p>
                  </div>
                  <input
                    id="orbit-new-script-depth"
                    type="number"
                    min={1}
                    max={10}
                    className="orbit-script-depth-input"
                    value={newDepth}
                    onChange={(e) => {
                      const n = Number(e.target.value)
                      if (Number.isFinite(n)) setNewDepth(Math.max(1, Math.min(10, Math.round(n))))
                    }}
                  />
                </div>
              </div>
            )}

            {createError && (
              <div className="orbit-scripts-banner" role="alert">
                <span>{createError}</span>
              </div>
            )}

            <div className="orbit-script-create-foot">
              <button
                type="submit"
                className="btn primary"
                disabled={submittingCreate}
              >
                {submittingCreate ? 'Creating…' : 'Create script'}
              </button>
            </div>
          </form>
        </div>
      </div>
    )
  }

  if (selectedScript) {
    return (
      <OrbitScriptEditorView
        script={selectedScript}
        allScripts={scripts}
        myCharacters={myCharacters}
        personas={personas}
        activePersonaId={activePersonaId}
        section={editorSection}
        onSectionChange={(s) => onEditorSectionChange?.(s)}
        onSelectScript={(sc) => {
          setExternalScript(null)
          setSelectedId(sc.id)
          onEditorSectionChange?.('entries')
        }}
        onScriptUpdated={(updated) => {
          setScripts((prev) => prev.map((item) => (item.id === updated.id ? updated : item)))
          setExternalScript((prev) => (prev?.id === updated.id ? updated : prev))
        }}
        onScriptDeleted={(deletedId) => {
          setScripts((prev) => prev.filter((item) => item.id !== deletedId))
          setExternalScript((prev) => (prev?.id === deletedId ? null : prev))
          setSelectedId(null)
          onEditorOpenChange?.(false)
        }}
        onBack={() => {
          setSelectedId(null)
          setExternalScript(null)
          onEditorOpenChange?.(false)
        }}
        say={say}
      />
    )
  }

  return (
    <div className="orbit-scripts-shell">
      <aside className="orbit-scripts-rail" aria-label="Scripts filters">
        <div className="orbit-scripts-rail-group">
          <span className="orbit-scripts-rail-label">SEARCH</span>
          <label className="search">
            <IconSearch />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search scripts…"
            />
          </label>
        </div>

        <div className="orbit-scripts-rail-group">
          <span className="orbit-scripts-rail-label">SORT BY</span>
          <div className="orbit-scripts-sort-wrap" ref={sortMenuRef}>
            <button
              type="button"
              className={`orbit-scripts-sort-trigger${sortOpen ? ' open' : ''}`}
              aria-haspopup="listbox"
              aria-expanded={sortOpen}
              onClick={() => setSortOpen((o) => !o)}
            >
              <span>{SORT_OPTIONS.find((o) => o.value === sortBy)?.label ?? 'Recently updated'}</span>
              <IconDown />
            </button>
            {sortOpen && (
              <div className="orbit-scripts-sort-menu" role="listbox" aria-label="Sort scripts">
                {SORT_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    role="option"
                    aria-selected={sortBy === opt.value}
                    className={`orbit-scripts-sort-item${sortBy === opt.value ? ' on' : ''}`}
                    onClick={() => {
                      setSortBy(opt.value)
                      setSortOpen(false)
                    }}
                  >
                    <span>{opt.label}</span>
                    {sortBy === opt.value && <IconCheck />}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="orbit-scripts-rail-group">
          <span className="orbit-scripts-rail-label">TYPE</span>
          <div className="orbit-scripts-radio-list" role="radiogroup" aria-label="Script type">
            {(
              [
                ['all', 'All', counts.all],
                ['script', 'Advanced', counts.advanced],
                ['lorebook', 'Lorebooks', counts.lorebooks],
              ] as const
            ).map(([val, label, count]) => (
              <button
                key={val}
                type="button"
                role="radio"
                aria-checked={typeFilter === val}
                className={`orbit-scripts-radio${typeFilter === val ? ' on' : ''}`}
                onClick={() => setTypeFilter(val)}
              >
                <span className="orbit-scripts-radio-dot" />
                <span className="orbit-scripts-radio-text">{label}</span>
                <small>{count}</small>
              </button>
            ))}
          </div>
        </div>

        <div className="orbit-scripts-rail-group">
          <button
            type="button"
            className="orbit-chars-export-btn"
            disabled={exportingAll || scripts.length === 0}
            onClick={() => void handleExportAll()}
            title="Download all scripts and lorebooks into a folder (lorebooks as SillyTavern World Info JSON)"
          >
            <ExportIcon />
            <span>
              {exportingAll && exportAllProgress
                ? `Exporting ${exportAllProgress.done}/${exportAllProgress.total}…`
                : 'Download all'}
            </span>
          </button>
        </div>

        <div className="orbit-scripts-rail-foot">
          <button
            type="button"
            className={`orbit-scripts-docs-btn${docsOpen ? ' on' : ''}`}
            onClick={() => setDocsOpen((o) => !o)}
          >
            <BookIcon /> Docs
          </button>
        </div>
      </aside>

      <div className="orbit-scripts-main">
        <header className="orbit-scripts-head" style={{ justifyContent: 'flex-end' }}>
          <div className="orbit-scripts-head-actions">
            <button
              type="button"
              className="btn ghost small"
              onClick={() => void syncFromUpstream(false)}
              disabled={loading}
              title={lastSyncedAt ? `Last synced ${new Date(lastSyncedAt).toLocaleTimeString()}` : 'Sync from JanitorAI'}
              aria-label="Sync scripts from JanitorAI"
            >
              <IconRefresh />
            </button>
            <button
              type="button"
              className="btn primary small"
              onClick={openCreateForm}
              title="Create a new Script or Lorebook"
            >
              <IconPlus /> New Script
            </button>
          </div>
        </header>

        {docsOpen && (
          <section className="orbit-scripts-docs">
            <div className="orbit-scripts-section-bar">
              <h3>Scripts &amp; Lorebooks Quick Reference</h3>
              <button type="button" className="btn ghost small" onClick={() => setDocsOpen(false)}>Close</button>
            </div>
            <div className="orbit-scripts-docs-grid">
              <div>
                <strong>Lorebook Entries</strong>
                <p>Inject world info dynamically when <code>keys</code> (and optional <code>secondary_keys</code>) match recent chat messages. Use <code>constant</code> for always-on entries, <code>priority</code> for ordering, and <code>min_messages</code> to gate later plot reveals.</p>
              </div>
              <div>
                <strong>Advanced Scripts (JS)</strong>
                <p>Run custom conditional logic before prompts reach the model. Read <code>context.chat.last_message</code> and append to <code>context.character.personality</code> or <code>context.character.scenario</code>.</p>
              </div>
            </div>
          </section>
        )}

        {syncError && (
          <div className="orbit-scripts-banner" role="status">
            <span>{syncError}</span>
            <button type="button" className="btn ghost small" onClick={() => void syncFromUpstream(false)}>
              Retry
            </button>
          </div>
        )}

        {filtered.length > 0 ? (
          <div className="orbit-scripts-grid">
            {filtered.map((sc) => {
              const themeHex = resolveThemeHex(sc.color)
              return (
              <article
                key={sc.id}
                className="orbit-script-card"
                data-themed={themeHex ? '1' : undefined}
                style={themeHex ? ({ '--script-accent': themeHex } as CSSProperties) : undefined}
                onClick={() => void openInspector(sc)}
              >
                <div className="orbit-script-card-top">
                  <h3 className="orbit-script-card-title">{sc.name}</h3>
                  <span className={`orbit-script-badge ${sc.kind}`}>
                    {sc.kind === 'lorebook' ? <BookIcon /> : <CodeBracesIcon />}
                    {sc.kind === 'lorebook' ? 'Lorebook' : 'Script'}
                  </span>
                </div>

                {sc.description && (
                  <p className="orbit-script-card-desc">{sc.description}</p>
                )}

                <div className="orbit-script-card-foot">
                  <span className="orbit-script-card-meta" title={sc.updatedAt}>
                    {formatShortDate(sc.updatedAt)} · {formatMessages(sc.messageCount)}
                  </span>
                  <div className="orbit-script-card-right" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      className="orbit-script-bots-pill"
                      onClick={() => void openInspector(sc)}
                      title={`${sc.characterCount} attached ${sc.characterCount === 1 ? 'character' : 'characters'}`}
                    >
                      <BotUsersIcon /> {sc.characterCount}
                    </button>
                    <button
                      type="button"
                      className="orbit-script-icon-btn"
                      onClick={() => handleExportJson(sc)}
                      title="Export JSON"
                      aria-label={`Export ${sc.name}`}
                    >
                      <ExportIcon />
                    </button>
                  </div>
                </div>
              </article>
              )
            })}
          </div>
        ) : loading ? (
          <div className="orbit-scripts-grid" aria-busy="true" aria-label="Loading scripts and lorebooks">
            {Array.from({ length: 9 }).map((_, i) => (
              <div key={i} className="orbit-script-card orbit-script-skel" aria-hidden="true">
                <div className="orbit-script-card-top">
                  <span className="orbit-skel-bar orbit-script-skel-title" />
                  <span className="orbit-skel-bar orbit-script-skel-badge" />
                </div>
                <div className="orbit-script-skel-desc">
                  <span className="orbit-skel-bar line" />
                  <span className="orbit-skel-bar line short" />
                </div>
                <div className="orbit-script-card-foot">
                  <span className="orbit-skel-bar orbit-script-skel-meta" />
                  <span className="orbit-skel-bar orbit-script-skel-pill" />
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="orbit-scripts-empty">
            {scripts.length === 0 ? (
              <>
                <p>No Scripts or Lorebooks synced yet.</p>
                <button type="button" className="btn small" onClick={() => void syncFromUpstream(false)}>
                  <IconRefresh /> Sync from JanitorAI
                </button>
              </>
            ) : (
              <p>No scripts or lorebooks match your current search or type filter.</p>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
