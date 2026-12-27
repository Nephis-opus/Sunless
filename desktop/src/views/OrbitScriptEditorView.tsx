import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import {
  buildSillyTavernWorldInfo,
  normalizeLorebookEntry,
  serializeLorebookEntriesForJanitor,
  type OrbitCard,
  type OrbitLorebookEntry,
  type OrbitPersona,
  type OrbitScript,
  type OrbitScriptDebugResult,
  type OrbitScriptEditorSection,
} from '../../shared/orbit'
import { desk, reason } from '../lib/desk'
import { IconBack, IconCheck, IconCopy, IconDown, IconPlus, IconSearch } from '../ui/icons'
import { OrbitCollabButton, useCollabState } from './orbit/OrbitCollabButton'
import { OrbitScriptTerminal, OrbitScriptTestPanel } from './OrbitScriptTestPanel'

function SidebarToggleSvg() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="2" y="2.5" width="12" height="11" rx="2" />
      <path d="M6 2.5v11" />
    </svg>
  )
}

function ScriptFileSvg() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5.5 5 2.5 8l3 3M10.5 5l3 3-3 3M9 3.5l-2 9" />
    </svg>
  )
}

function TerminalSvg() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="2" y="2.5" width="12" height="11" rx="2" />
      <path d="M5 6.5 7 8 5 9.5M8.5 9.5H11" />
    </svg>
  )
}

const EDITOR_THEMES = [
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

const SECONDARY_LOGIC_OPTS = [
  { value: 0, label: 'AND ANY' },
  { value: 3, label: 'AND ALL' },
  { value: 2, label: 'NOT ANY' },
  { value: 1, label: 'NOT ALL' },
]

const PLACEMENT_OPTS = [
  { value: 'default', label: 'Default' },
  { value: 'before_char', label: 'Before Char Defs' },
  { value: 'after_char', label: 'After Char Defs' },
  { value: 'scenario', label: 'Scenario' },
  { value: 'at_depth', label: 'At Depth' },
]

const POSITION_OPTS = [
  { value: 'before', label: 'Before' },
  { value: 'after', label: 'After' },
]

const ENTRY_SORT_OPTS = [
  { value: 'priority', label: 'Priority' },
  { value: 'order', label: 'Insertion Order' },
  { value: 'name', label: 'Name (A–Z)' },
  { value: 'active', label: 'Active First' },
] as const

type EntrySortMode = (typeof ENTRY_SORT_OPTS)[number]['value']
type ViewMode = 'cards' | 'list' | 'json'

type HistorySnapshot = {
  id: string
  at: number
  label: string
  entries?: OrbitLorebookEntry[]
  code?: string
}

function estimateTokens(text: string): number {
  const s = text.trim()
  return s ? Math.ceil(s.length / 4) : 0
}

function syncTextareaHeight(el: HTMLTextAreaElement | null) {
  if (!el) return
  el.style.height = 'auto'
  el.style.height = `${Math.max(110, el.scrollHeight + 4)}px`
}

function OrbitSelect<T extends string | number>({
  value,
  options,
  onChange,
  ariaLabel,
}: {
  value: T
  options: readonly { value: T; label: string }[]
  onChange: (v: T) => void
  ariaLabel: string
}) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const currentLabel = options.find((o) => o.value === value)?.label ?? String(value)

  return (
    <div className="orbit-scripts-sort-wrap" ref={ref}>
      <button
        type="button"
        className={`orbit-scripts-sort-trigger${open ? ' open' : ''}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        onClick={() => setOpen((o) => !o)}
      >
        <span>{currentLabel}</span>
        <IconDown />
      </button>
      {open && (
        <div className="orbit-scripts-sort-menu" role="listbox" aria-label={ariaLabel}>
          {options.map((opt) => (
            <button
              key={String(opt.value)}
              type="button"
              role="option"
              aria-selected={opt.value === value}
              className={`orbit-scripts-sort-item${opt.value === value ? ' on' : ''}`}
              onClick={() => {
                onChange(opt.value)
                setOpen(false)
              }}
            >
              <span>{opt.label}</span>
              {opt.value === value && <IconCheck />}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

function TrashSvg() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2.5 4.5h11M6 4.5V3a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v1.5m2 0-.6 8.2a1.2 1.2 0 0 1-1.2 1.1H5.8a1.2 1.2 0 0 1-1.2-1.1L4 4.5" />
    </svg>
  )
}

function GripSvg() {
  return (
    <svg width="12" height="14" viewBox="0 0 12 14" fill="currentColor" aria-hidden="true">
      <circle cx="3.5" cy="3" r="1.1" />
      <circle cx="8.5" cy="3" r="1.1" />
      <circle cx="3.5" cy="7" r="1.1" />
      <circle cx="8.5" cy="7" r="1.1" />
      <circle cx="3.5" cy="11" r="1.1" />
      <circle cx="8.5" cy="11" r="1.1" />
    </svg>
  )
}

function historyKey(scriptId: string) {
  return `hs.orbit.script.history.${scriptId}`
}

function loadHistory(scriptId: string): HistorySnapshot[] {
  try {
    const raw = localStorage.getItem(historyKey(scriptId))
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function saveHistory(scriptId: string, list: HistorySnapshot[]) {
  try {
    localStorage.setItem(historyKey(scriptId), JSON.stringify(list.slice(0, 20)))
  } catch {}
}

export function OrbitScriptEditorView({
  script,
  allScripts,
  myCharacters,
  personas = [],
  activePersonaId = 'default',
  section,
  onSectionChange,
  onSelectScript,
  onScriptUpdated,
  onScriptDeleted,
  onBack,
  say,
}: {
  script: OrbitScript
  allScripts: OrbitScript[]
  myCharacters: OrbitCard[]
  personas?: OrbitPersona[]
  activePersonaId?: string
  section: OrbitScriptEditorSection
  onSectionChange: (s: OrbitScriptEditorSection) => void
  onSelectScript: (sc: OrbitScript) => void
  onScriptUpdated: (sc: OrbitScript) => void
  onScriptDeleted?: (id: string) => void
  onBack: () => void
  say: (msg: string) => void
}) {
  const [entries, setEntries] = useState<OrbitLorebookEntry[]>(script.entries ?? [])
  const [code, setCode] = useState<string>(script.code ?? '')
  const [dirty, setDirty] = useState(false)
  const [publishing, setPublishing] = useState(false)
  const [confirmDeleteEntryId, setConfirmDeleteEntryId] = useState<string | null>(null)
  const confirmDeleteEntryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [confirmDeleteScript, setConfirmDeleteScript] = useState(false)
  const [deletingScript, setDeletingScript] = useState(false)
  const confirmDeleteScriptTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [hydrating, setHydrating] = useState(false)
  const [hydrateError, setHydrateError] = useState<string | null>(null)

  const [viewMode, setViewMode] = useState<ViewMode>(section === 'json' ? 'json' : 'cards')
  const [rightTab, setRightTab] = useState<'character' | 'test'>(section === 'test' ? 'test' : 'character')
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [tagFilter, setTagFilter] = useState<string>('all')
  const [sortMode, setSortMode] = useState<EntrySortMode>('priority')
  const [checksOpen, setChecksOpen] = useState(false)
  const [dragIdx, setDragIdx] = useState<number | null>(null)

  const [rawJsonText, setRawJsonText] = useState('')
  const [rawJsonError, setRawJsonError] = useState<string | null>(null)
  const [copiedJson, setCopiedJson] = useState(false)

  const [switcherOpen, setSwitcherOpen] = useState(false)
  const switcherRef = useRef<HTMLDivElement>(null)

  const [configureOpen, setConfigureOpen] = useState(false)
  const [cfgTitle, setCfgTitle] = useState(script.name)
  const [cfgTheme, setCfgTheme] = useState(script.color || 'purple')
  const [cfgDesc, setCfgDesc] = useState(script.description)
  const [cfgImage, setCfgImage] = useState(script.image || '')
  const [cfgPublic, setCfgPublic] = useState(Boolean(script.isPublic))
  const [cfgCodePublic, setCfgCodePublic] = useState(Boolean(script.isCodePublic))
  const [cfgComments, setCfgComments] = useState(Boolean(script.isCommentAllowed))
  const [savingCfg, setSavingCfg] = useState(false)
  const cfgImgRef = useRef<HTMLInputElement>(null)

  const [historyOpen, setHistoryOpen] = useState(false)
  const [historyList, setHistoryList] = useState<HistorySnapshot[]>(() => loadHistory(script.id))

  const [assignOpen, setAssignOpen] = useState(false)
  const [assignSearch, setAssignSearch] = useState('')
  const [assignDraftIds, setAssignDraftIds] = useState<string[]>([])
  const [savingAssign, setSavingAssign] = useState(false)
  const [busyBotId, setBusyBotId] = useState<string | null>(null)

  const [tagDraftByEntry, setTagDraftByEntry] = useState<Record<string, string>>({})
  const jsonImportRef = useRef<HTMLInputElement>(null)
  const textUploadRef = useRef<HTMLInputElement>(null)

  const [leftSidebarOpen, setLeftSidebarOpen] = useState(false)
  const [leftPane, setLeftPane] = useState<'script' | 'terminal'>('script')
  const [testChatOpen, setTestChatOpen] = useState(false)
  const [debugResults, setDebugResults] = useState<OrbitScriptDebugResult[]>([])
  const [debugScripts, setDebugScripts] = useState<OrbitScript[]>([script])

  const terminalBadgeCount = useMemo(() => {
    const cur = debugResults.find((r) => r.scriptId === script.id) ?? debugResults[0]
    if (!cur) return 0
    return cur.entries.length + cur.changes.length + cur.errors.length
  }, [debugResults, script.id])

  // Sync sidebar section selection into editor sub-views
  useEffect(() => {
    if (section === 'json') setViewMode('json')
    else if (section === 'entries' && viewMode === 'json') setViewMode('cards')
    else if (section === 'characters') setRightTab('character')
    else if (section === 'test') setRightTab('test')
    else if (section === 'configure') setConfigureOpen(true)
    else if (section === 'history') setHistoryOpen(true)
  }, [section])

  // Reload state when switching scripts
  useEffect(() => {
    setEntries(script.entries ?? [])
    setCode(script.code ?? '')
    setDirty(false)
    setExpandedId(null)
    setTagFilter('all')
    setCfgTitle(script.name)
    setCfgTheme(script.color || 'purple')
    setCfgDesc(script.description)
    setCfgImage(script.image || '')
    setCfgPublic(Boolean(script.isPublic))
    setCfgCodePublic(Boolean(script.isCodePublic))
    setCfgComments(Boolean(script.isCommentAllowed))
    setHistoryList(loadHistory(script.id))
  }, [script.id])

  // Hydrate full detail from JanitorAI when opening editor
  useEffect(() => {
    let alive = true
    setHydrating(true)
    setHydrateError(null)
    void (async () => {
      try {
        const res = (await desk.call('orbit:script:detail', script.id)) as {
          ok: boolean
          script: OrbitScript | null
          error?: string
        }
        if (alive && res?.ok && res?.script) {
          onScriptUpdated(res.script)
          setEntries(res.script.entries ?? [])
          setCode(res.script.code ?? '')
          setCfgTitle(res.script.name)
          setCfgTheme(res.script.color || 'purple')
          setCfgDesc(res.script.description)
          setCfgPublic(Boolean(res.script.isPublic))
          setCfgCodePublic(Boolean(res.script.isCodePublic))
          setCfgComments(Boolean(res.script.isCommentAllowed))
          setDirty(false)
        } else if (alive && !res?.ok) {
          const rawErr = res?.error || ''
          setHydrateError(
            /not found|404|403|forbidden|private/i.test(rawErr) || !script.isPublic
              ? `This ${script.kind === 'lorebook' ? 'lorebook' : 'script'} is private on JanitorAI — its creator hasn't made its contents public.`
              : rawErr || `Could not load ${script.kind === 'lorebook' ? 'lorebook' : 'script'} details from JanitorAI.`,
          )
        }
      } catch (e) {
        if (alive) {
          setHydrateError(e instanceof Error ? e.message : 'Failed to load details from JanitorAI.')
        }
      }
      if (alive) setHydrating(false)
    })()
    return () => { alive = false }
  }, [script.id])

  // Mirror active script & unsaved local edits to Electron main so Creator Workers always read exact live state
  useEffect(() => {
    const draft: OrbitScript = {
      ...script,
      name: cfgTitle || script.name,
      color: cfgTheme || script.color,
      description: cfgDesc,
      isPublic: cfgPublic,
      isCodePublic: cfgCodePublic,
      isCommentAllowed: cfgComments,
      entries: script.kind === 'lorebook' ? entries : script.entries,
      code: script.kind === 'script' ? code : script.code,
    }
    const timer = window.setTimeout(() => {
      void desk.call('orbit:script:active', script.id, draft).catch(() => {})
    }, 150)
    return () => window.clearTimeout(timer)
  }, [script, entries, code, cfgTitle, cfgTheme, cfgDesc, cfgPublic, cfgCodePublic, cfgComments])

  useEffect(() => {
    return () => {
      void desk.call('orbit:script:active', null, null).catch(() => {})
    }
  }, [])

  // Receive live Worker edits, auto-snapshots, Terminal debug outputs, and section focus
  useEffect(() => {
    const offLive = desk.on(
      'orbit:script-live',
      (payload: { script?: OrbitScript; dirty?: boolean; snapshotReason?: string }) => {
        const next = payload?.script
        if (!next || next.id !== script.id) return
        if (payload.snapshotReason) {
          const snap: HistorySnapshot = {
            id: `snap_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
            at: Date.now(),
            label: payload.snapshotReason,
            entries: next.kind === 'lorebook' ? (next.entries ?? []) : undefined,
            code: next.kind === 'script' ? (next.code ?? '') : undefined,
          }
          setHistoryList((prev) => {
            const list = [snap, ...prev].slice(0, 25)
            saveHistory(next.id, list)
            return list
          })
        }
        onScriptUpdated(next)
        if (next.kind === 'lorebook' && Array.isArray(next.entries)) setEntries(next.entries)
        if (next.kind === 'script' && typeof next.code === 'string') setCode(next.code)
        setCfgTitle(next.name)
        setCfgTheme(next.color || 'purple')
        setCfgDesc(next.description)
        setCfgPublic(Boolean(next.isPublic))
        setCfgCodePublic(Boolean(next.isCodePublic))
        setCfgComments(Boolean(next.isCommentAllowed))
        if (typeof payload.dirty === 'boolean') setDirty(payload.dirty)
      },
    )
    const offDebug = desk.on('orbit:script-debug-results', (results: OrbitScriptDebugResult[]) => {
      if (Array.isArray(results)) setDebugResults(results)
    })
    const offOpen = desk.on(
      'orbit:script-open',
      (payload: { scriptId?: string; section?: OrbitScriptEditorSection | 'terminal' }) => {
        if (!payload || payload.scriptId !== script.id) return
        if (payload.section === 'terminal') {
          setLeftSidebarOpen(true)
          setLeftPane('terminal')
        } else if (payload.section) {
          if (payload.section === 'entries' || payload.section === 'json') setLeftPane('script')
          onSectionChange(payload.section)
        }
      },
    )
    return () => {
      offLive()
      offDebug()
      offOpen()
    }
  }, [script.id, onScriptUpdated, onSectionChange])

  // Sunless Multiplayer: live script/lorebook co-writing (per-field diff + 90ms debounce)
  const collab = useCollabState()
  const isCollabScript = Boolean(collab?.active && collab.kind === 'script' && (collab.role === 'guest' || collab.targetId === script.id))
  const isCollabGuest = isCollabScript && collab?.role === 'guest'
  const skipCollabPushRef = useRef(false)
  const lastCollabScriptRef = useRef<{ name: string; description: string; color?: string; depth?: number; entriesJson: string; code: string } | null>(null)
  const lastLocalCodeAtRef = useRef(0)
  const lastLocalEntriesAtRef = useRef(0)

  useEffect(() => {
    if (!isCollabScript) return
    const offScripts = desk.on('orbit:scripts', (list: unknown) => {
      if (!Array.isArray(list)) return
      const match = (list as OrbitScript[]).find((sc) => sc.id === script.id || (collab?.targetId && sc.id === collab.targetId))
      if (!match) return
      const now = Date.now()
      skipCollabPushRef.current = true
      if (match.kind === 'lorebook' && Array.isArray(match.entries)) {
        if (now - lastLocalEntriesAtRef.current >= 1000) {
          setEntries(match.entries.map(normalizeLorebookEntry))
        }
      } else if (typeof match.code === 'string') {
        if (now - lastLocalCodeAtRef.current >= 1000) {
          setCode(match.code)
        }
      }
      onScriptUpdated(match)
    })
    return () => offScripts()
  }, [isCollabScript, script.id, collab?.targetId, onScriptUpdated])

  useEffect(() => {
    if (!isCollabScript || hydrating) return
    const entriesJson = script.kind === 'lorebook' ? JSON.stringify(entries) : ''
    if (skipCollabPushRef.current) {
      skipCollabPushRef.current = false
      lastCollabScriptRef.current = {
        name: script.name,
        description: script.description,
        color: script.color,
        depth: script.depth,
        entriesJson,
        code: script.kind === 'script' ? code : '',
      }
      return
    }
    const prev = lastCollabScriptRef.current
    const fields: string[] = []
    if (prev) {
      if (prev.name !== script.name) fields.push('name')
      if (prev.description !== script.description) fields.push('description')
      if (prev.color !== script.color) fields.push('color')
      if (prev.depth !== script.depth) fields.push('depth')
      if (script.kind === 'lorebook' && prev.entriesJson !== entriesJson) {
        fields.push('entries')
        lastLocalEntriesAtRef.current = Date.now()
      }
      if (script.kind === 'script' && prev.code !== code) {
        fields.push('code')
        lastLocalCodeAtRef.current = Date.now()
      }
      if (fields.length === 0) return
    }
    const timer = window.setTimeout(() => {
      lastCollabScriptRef.current = {
        name: script.name,
        description: script.description,
        color: script.color,
        depth: script.depth,
        entriesJson,
        code: script.kind === 'script' ? code : '',
      }
      void desk.call(
        'collab:pushScript',
        {
          id: script.id,
          name: script.name,
          kind: script.kind,
          description: script.description,
          color: script.color,
          depth: script.depth,
          entries: script.kind === 'lorebook' ? entries : undefined,
          code: script.kind === 'script' ? code : undefined,
          updatedAt: new Date().toISOString(),
        },
        fields.length > 0 ? fields : undefined,
      ).catch(() => {})
    }, 90)
    return () => window.clearTimeout(timer)
  }, [isCollabScript, hydrating, script.id, script.name, script.kind, script.description, script.color, script.depth, entries, code])

  // Sync Raw JSON text when switching to JSON view
  useEffect(() => {
    if (viewMode === 'json') {
      setRawJsonText(JSON.stringify(serializeLorebookEntriesForJanitor(entries), null, 2))
      setRawJsonError(null)
    }
  }, [viewMode])

  useEffect(() => {
    if (!switcherOpen) return
    const onDown = (e: PointerEvent) => {
      if (switcherRef.current && !switcherRef.current.contains(e.target as Node)) setSwitcherOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSwitcherOpen(false)
    }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [switcherOpen])

  const mutateEntries = useCallback((updater: (prev: OrbitLorebookEntry[]) => OrbitLorebookEntry[]) => {
    setEntries((prev) => {
      const next = updater(prev)
      setDirty(true)
      return next
    })
  }, [])

  const updateEntry = useCallback(
    (entryId: string, patch: Partial<OrbitLorebookEntry>) => {
      mutateEntries((prev) => prev.map((e) => (e.id === entryId ? { ...e, ...patch } : e)))
    },
    [mutateEntries],
  )

  const addEntry = useCallback(() => {
    const id = `entry-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
    const nextEntry: OrbitLorebookEntry = {
      id,
      name: `New Entry ${entries.length + 1}`,
      comment: '',
      category: '',
      tags: [],
      content: '',
      keys: [],
      keysRaw: '',
      secondaryKeys: [],
      enabled: true,
      constant: false,
      selective: false,
      selectiveLogic: 0,
      priority: entries.length + 1,
      probability: 100,
      minMessages: 0,
      insertionOrder: 100,
      caseSensitive: false,
      matchWholeWords: true,
      placement: 'default',
      placementPosition: 'after',
      depth: null,
      activationMode: 'standard',
      conditionScript: '',
      groupLabels: [],
      groupWeight: 100,
      useOrderInsteadOfWeight: false,
      prioritizeInclusion: false,
    }
    mutateEntries((prev) => [nextEntry, ...prev])
    setExpandedId(id)
    setViewMode('cards')
    onSectionChange('entries')
  }, [entries.length, mutateEntries, onSectionChange])

  const deleteEntry = useCallback(
    (entryId: string) => {
      mutateEntries((prev) => prev.filter((e) => e.id !== entryId))
      if (expandedId === entryId) setExpandedId(null)
    },
    [expandedId, mutateEntries],
  )

  const handlePublish = useCallback(async () => {
    if (publishing) return
    setPublishing(true)
    try {
      if (script.kind === 'script') {
        const syntax = (await desk.call('orbit:script:check-syntax', code)) as {
          ok: boolean
          error?: string
          line?: number
        }
        if (syntax && !syntax.ok) {
          say(`Syntax error${syntax.line ? ` (line ${syntax.line})` : ''}: ${syntax.error || 'Invalid JS'}`)
          return
        }
      }
      const patch =
        script.kind === 'lorebook'
          ? { entries, depth: script.depth ?? 3 }
          : { code }
      const res = (await desk.call('orbit:script:update', script.id, patch)) as {
        ok: boolean
        script: OrbitScript | null
        error?: string
      }
      if (!res?.ok) {
        say(res?.error || 'Failed to publish script to JanitorAI.')
        return
      }
      const snap: HistorySnapshot = {
        id: `rev-${Date.now()}`,
        at: Date.now(),
        label: script.kind === 'lorebook' ? `${entries.length} entries` : `${code.length} chars`,
        ...(script.kind === 'lorebook' ? { entries } : { code }),
      }
      const nextHist = [snap, ...historyList].slice(0, 20)
      setHistoryList(nextHist)
      saveHistory(script.id, nextHist)

      if (res.script) onScriptUpdated(res.script)
      setDirty(false)
      say(`Published "${script.name}" to JanitorAI.`)
      if (isCollabScript) {
        void desk.call('collab:notifyEvent', { event: 'published', targetName: script.name }).catch(() => {})
      }
    } catch (e) {
      say(reason(e))
    } finally {
      setPublishing(false)
    }
  }, [publishing, script, entries, code, historyList, onScriptUpdated, say, isCollabScript])

  const handleDeleteCurrentScript = useCallback(async () => {
    if (deletingScript) return
    if (!confirmDeleteScript) {
      setConfirmDeleteScript(true)
      if (confirmDeleteScriptTimerRef.current) clearTimeout(confirmDeleteScriptTimerRef.current)
      confirmDeleteScriptTimerRef.current = setTimeout(() => setConfirmDeleteScript(false), 3500)
      return
    }
    if (confirmDeleteScriptTimerRef.current) clearTimeout(confirmDeleteScriptTimerRef.current)
    setConfirmDeleteScript(false)
    setDeletingScript(true)
    try {
      const res = (await desk.call('orbit:script:delete', script.id)) as { ok?: boolean; error?: string }
      if (!res?.ok) {
        say(res?.error || 'Failed to delete script on JanitorAI.')
        return
      }
      setConfigureOpen(false)
      say(`Deleted "${script.name}".`)
      if (onScriptDeleted) onScriptDeleted(script.id)
      else onBack()
    } catch (e) {
      say(reason(e))
    } finally {
      setDeletingScript(false)
    }
  }, [deletingScript, confirmDeleteScript, script.id, script.name, onScriptDeleted, onBack, say])

  useEffect(() => {
    return () => {
      if (confirmDeleteEntryTimerRef.current) clearTimeout(confirmDeleteEntryTimerRef.current)
      if (confirmDeleteScriptTimerRef.current) clearTimeout(confirmDeleteScriptTimerRef.current)
    }
  }, [])

  const handleSaveConfigure = useCallback(async () => {
    const cleanTitle = cfgTitle.trim()
    if (!cleanTitle || savingCfg) return
    setSavingCfg(true)
    try {
      const res = (await desk.call('orbit:script:update', script.id, {
        title: cleanTitle,
        theme: cfgTheme,
        description: cfgDesc.trim(),
        ...(cfgImage ? { image: cfgImage } : {}),
        isPublic: cfgPublic,
        isCodePublic: cfgCodePublic,
        isCommentAllowed: cfgComments,
      })) as { ok: boolean; script: OrbitScript | null; error?: string }
      if (!res?.ok) {
        say(res?.error || 'Failed to save script settings.')
        return
      }
      if (res.script) onScriptUpdated(res.script)
      setConfigureOpen(false)
      say('Saved script settings to JanitorAI.')
    } catch (e) {
      say(reason(e))
    } finally {
      setSavingCfg(false)
    }
  }, [cfgTitle, cfgTheme, cfgDesc, cfgImage, cfgPublic, cfgCodePublic, cfgComments, savingCfg, script.id, onScriptUpdated, onSectionChange, say])

  const handleImportJsonFile = useCallback(
    async (file?: File | null) => {
      if (!file) return
      try {
        const text = await file.text()
        const parsed = JSON.parse(text)
        const rawList: Record<string, any>[] = Array.isArray(parsed)
          ? parsed
          : parsed?.entries && Array.isArray(parsed.entries)
            ? parsed.entries
            : parsed?.entries && typeof parsed.entries === 'object'
              ? Object.values(parsed.entries)
              : []
        const imported = rawList
          .filter((x): x is Record<string, any> => Boolean(x && typeof x === 'object'))
          .map((x, idx) => normalizeLorebookEntry(x, entries.length + idx))
        if (!imported.length) {
          say('No lorebook entries found in that JSON file.')
          return
        }
        mutateEntries((prev) => [...prev, ...imported])
        say(`Imported ${imported.length} ${imported.length === 1 ? 'entry' : 'entries'} from ${file.name}.`)
      } catch {
        say('Could not parse JSON file.')
      }
    },
    [entries.length, mutateEntries, say],
  )

  const handleUploadTextFiles = useCallback(
    async (files: FileList | null) => {
      if (!files || !files.length) return
      const added: OrbitLorebookEntry[] = []
      for (const file of Array.from(files)) {
        const text = (await file.text()).trim()
        if (!text) continue
        const stem = file.name.replace(/\.[^.]+$/, '').trim() || 'Uploaded Entry'
        added.push(
          normalizeLorebookEntry(
            {
              id: `entry-${Date.now()}-${added.length}`,
              name: stem,
              keys: [stem],
              content: text,
              enabled: true,
            },
            entries.length + added.length,
          ),
        )
      }
      if (added.length) {
        mutateEntries((prev) => [...prev, ...added])
        say(`Added ${added.length} ${added.length === 1 ? 'entry' : 'entries'} from uploaded text.`)
      }
    },
    [entries.length, mutateEntries, say],
  )

  const handleRawJsonEdit = useCallback(
    (nextText: string) => {
      setRawJsonText(nextText)
      try {
        const parsed = JSON.parse(nextText)
        const arr = Array.isArray(parsed)
          ? parsed
          : parsed?.entries && Array.isArray(parsed.entries)
            ? parsed.entries
            : parsed?.entries && typeof parsed.entries === 'object'
              ? Object.values(parsed.entries)
              : null
        if (!arr) {
          setRawJsonError('Expected a JSON array of entry objects.')
          return
        }
        const normalized = arr
          .filter((x: unknown): x is Record<string, any> => Boolean(x && typeof x === 'object'))
          .map((x: Record<string, any>, i: number) => normalizeLorebookEntry(x, i))
        setRawJsonError(null)
        setEntries(normalized)
        setDirty(true)
      } catch (e) {
        setRawJsonError(e instanceof Error ? e.message : 'Invalid JSON syntax')
      }
    },
    [],
  )

  const openAssignModal = useCallback(() => {
    setAssignDraftIds(script.attachedCharacters.map((c) => c.id))
    setAssignSearch('')
    setAssignOpen(true)
  }, [script.attachedCharacters])

  const handleSaveAssignModal = useCallback(async () => {
    if (savingAssign) return
    setSavingAssign(true)
    try {
      const res = (await desk.call('orbit:script:set-characters', script.id, assignDraftIds)) as {
        ok: boolean
        script: OrbitScript | null
        error?: string
      }
      if (!res?.ok) {
        say(res?.error || 'Failed to update assigned characters on JanitorAI.')
        return
      }
      if (res.script) onScriptUpdated(res.script)
      setAssignOpen(false)
      say(`Updated assigned characters (${assignDraftIds.length}) and synced to JanitorAI.`)
    } catch (e) {
      say(reason(e))
    } finally {
      setSavingAssign(false)
    }
  }, [savingAssign, script.id, assignDraftIds, onScriptUpdated, say])

  const handleUnassignBot = useCallback(
    async (botId: string) => {
      setBusyBotId(botId)
      try {
        const res = (await desk.call('orbit:script:detach', script.id, botId)) as {
          ok: boolean
          script: OrbitScript | null
          error?: string
        }
        if (!res?.ok) {
          say(res?.error || 'Failed to unassign character on JanitorAI.')
          return
        }
        if (res.script) onScriptUpdated(res.script)
        say('Removed character and synced to JanitorAI.')
      } catch (e) {
        say(reason(e))
      } finally {
        setBusyBotId(null)
      }
    },
    [script.id, onScriptUpdated, say],
  )

  // Warnings / Lorebook Checks
  const warnings = useMemo(() => {
    const out: { entryId: string; entryName: string; message: string }[] = []
    for (const e of entries) {
      if (!e.enabled) continue
      if (!e.constant && e.keys.length === 0) {
        out.push({ entryId: e.id, entryName: e.name, message: 'No trigger keys set on a non-constant entry.' })
      }
      for (const k of e.keys) {
        const rm = k.trim().match(/^\/(.+)\/([gimsuy]*)$/)
        if (rm) {
          try {
            new RegExp(rm[1], rm[2])
          } catch {
            out.push({ entryId: e.id, entryName: e.name, message: `Invalid RegEx key: ${k}` })
          }
        }
      }
      if (!e.content.trim()) {
        out.push({ entryId: e.id, entryName: e.name, message: 'Entry content is empty.' })
      } else if (estimateTokens(e.content) > 1500) {
        out.push({ entryId: e.id, entryName: e.name, message: `Large entry (~${estimateTokens(e.content)} tokens).` })
      }
    }
    return out
  }, [entries])

  const allTags = useMemo(() => {
    const set = new Set<string>()
    for (const e of entries) {
      if (e.category) set.add(e.category)
      for (const t of e.tags ?? []) set.add(t)
    }
    return [...set].sort((a, b) => a.localeCompare(b))
  }, [entries])

  const tagFilterOptions = useMemo(
    () => [{ value: 'all', label: 'Filter by tag' }, ...allTags.map((t) => ({ value: t, label: t }))],
    [allTags],
  )

  const visibleEntries = useMemo(() => {
    const filtered =
      tagFilter === 'all'
        ? [...entries]
        : entries.filter((e) => e.category === tagFilter || (e.tags ?? []).includes(tagFilter))
    if (sortMode === 'order') return filtered.sort((a, b) => a.insertionOrder - b.insertionOrder)
    if (sortMode === 'name') return filtered.sort((a, b) => a.name.localeCompare(b.name))
    if (sortMode === 'active') return filtered.sort((a, b) => Number(b.enabled) - Number(a.enabled) || a.priority - b.priority)
    return filtered.sort((a, b) => a.priority - b.priority)
  }, [entries, tagFilter, sortMode])

  const assignCandidates = useMemo(() => {
    const q = assignSearch.trim().toLowerCase()
    const selectedSet = new Set(assignDraftIds)
    const filtered = myCharacters.filter((c) => !q || c.name.toLowerCase().includes(q))
    // Keep currently selected bots visible near the top when not searching
    return q
      ? filtered
      : [...filtered].sort((a, b) => Number(selectedSet.has(b.id)) - Number(selectedSet.has(a.id)))
  }, [myCharacters, assignDraftIds, assignSearch])

  const handleExportWorldInfo = useCallback(() => {
    const payload = script.kind === 'lorebook' ? buildSillyTavernWorldInfo({ ...script, entries }) : { ...script, code }
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    const slug = script.name.replace(/[^a-z0-9-_]+/gi, '_').slice(0, 48) || script.id
    a.download = script.kind === 'lorebook' ? `${slug}.worldinfo.json` : `${slug}.json`
    a.click()
    URL.revokeObjectURL(url)
    say(`Exported ${slug}`)
  }, [script, entries, code, say])

  const activeThemeHex = EDITOR_THEMES.find((t) => t.id === (script.color || '').toLowerCase())?.hex

  return (
    <div className="orbit-editor-shell">
      {/* Top Bar */}
      <header className="orbit-editor-topbar">
        <div className="orbit-editor-topbar-left">
          <button
            type="button"
            className={`btn ghost small orbit-editor-side-toggle${leftSidebarOpen ? ' on' : ''}`}
            onClick={() => setLeftSidebarOpen((o) => !o)}
            title={leftSidebarOpen ? 'Hide Script / Terminal sidebar' : 'Show Script / Terminal sidebar'}
            aria-expanded={leftSidebarOpen}
          >
            <SidebarToggleSvg />
            {terminalBadgeCount > 0 && leftPane !== 'terminal' && <i className="orbit-editor-side-dot" />}
          </button>

          <button type="button" className="btn ghost small" onClick={onBack} title="Back to Scripts & Lorebooks">
            <IconBack />
          </button>

          <div className="orbit-editor-switcher" ref={switcherRef}>
            <button
              type="button"
              className="orbit-editor-title-btn"
              onClick={() => setSwitcherOpen((o) => !o)}
              title="Switch to another script or lorebook"
            >
              <span
                className="orbit-editor-theme-pip"
                style={activeThemeHex ? ({ background: activeThemeHex } as CSSProperties) : undefined}
              />
              <span className="orbit-editor-title-text">{script.name}</span>
              <IconDown />
            </button>
            {switcherOpen && (
              <div className="orbit-editor-switcher-menu">
                {allScripts.map((sc) => (
                  <button
                    key={sc.id}
                    type="button"
                    className={`orbit-scripts-sort-item${sc.id === script.id ? ' on' : ''}`}
                    onClick={() => {
                      setSwitcherOpen(false)
                      if (sc.id !== script.id) onSelectScript(sc)
                    }}
                  >
                    <span className="orbit-editor-switcher-name">{sc.name}</span>
                    <small>{sc.kind === 'lorebook' ? 'Lore' : 'JS'}</small>
                  </button>
                ))}
              </div>
            )}
          </div>

          <span className={`orbit-editor-status${hydrating ? ' loading' : dirty ? ' dirty' : ''}`}>
            {hydrating ? 'Loading…' : dirty ? 'Unsaved changes' : 'Synced'}
          </span>
        </div>

        <div className="orbit-editor-topbar-center">
          <span className="orbit-editor-center-tokens">
            {(script.kind === 'lorebook'
              ? entries.reduce((sum, e) => sum + estimateTokens(e.content), 0)
              : estimateTokens(code)
            ).toLocaleString('en-US')}{' '}
            tokens
          </span>
          <span className="orbit-editor-center-kind">
            {script.kind === 'lorebook'
              ? `Lorebook · ${entries.length} ${entries.length === 1 ? 'entry' : 'entries'}`
              : 'Advanced JS Script'}
          </span>
        </div>

        <div className="orbit-editor-topbar-right">
          <OrbitCollabButton
            kind="script"
            targetId={script.id}
            targetName={script.name}
            collab={collab}
            onToast={say}
          />
          <button
            type="button"
            className="btn ghost small"
            onClick={() => {
              setHistoryOpen(true)
              onSectionChange('history')
            }}
          >
            History
          </button>
          <button
            type="button"
            className="btn ghost small"
            onClick={handleExportWorldInfo}
            title="Export SillyTavern World Info / JSON"
          >
            Export JSON
          </button>
          <button
            type="button"
            className="btn ghost small"
            onClick={() => {
              setConfigureOpen(true)
              onSectionChange('configure')
            }}
          >
            Configure
          </button>
          <button
            type="button"
            className="btn primary small"
            disabled={publishing || isCollabGuest}
            title={isCollabGuest ? 'Only the owner can publish this' : undefined}
            onClick={() => void handlePublish()}
          >
            {publishing ? 'Publishing…' : isCollabGuest ? 'Owner publishes' : 'Publish'}
          </button>
        </div>
      </header>

      {/* Outer Workspace: Collapsible Outer Sidebar (Script / Terminal) + Rounded Inner Sheet */}
      <div className="orbit-editor-workspace">
        {leftSidebarOpen && (
          <aside className="orbit-editor-side" aria-label="Editor sections">
            <button
              type="button"
              className={`sbitem${leftPane === 'script' ? ' on' : ''}`}
              onClick={() => setLeftPane('script')}
            >
              {leftPane === 'script' && <i className="sbsel" />}
              <ScriptFileSvg />
              <span>Script</span>
            </button>
            <button
              type="button"
              className={`sbitem${leftPane === 'terminal' ? ' on' : ''}`}
              onClick={() => setLeftPane('terminal')}
            >
              {leftPane === 'terminal' && <i className="sbsel" />}
              <TerminalSvg />
              <span>Terminal</span>
              {terminalBadgeCount > 0 && <small>{terminalBadgeCount}</small>}
            </button>
          </aside>
        )}

        <div
          className={`orbit-editor-body${rightTab === 'test' ? ' testing' : ''}${
            rightTab === 'test' && testChatOpen ? ' chat-active' : ''
          }${leftPane === 'terminal' ? ' terminal-open' : ''}`}
        >
          <div className="orbit-editor-main">
            {leftPane === 'terminal' ? (
              <OrbitScriptTerminal
                script={script}
                scripts={debugScripts}
                results={debugResults}
                onClear={() => setDebugResults([])}
                onSelectEntry={(entryId) => {
                  setLeftPane('script')
                  setViewMode('cards')
                  setExpandedId(entryId)
                  onSectionChange('entries')
                }}
              />
            ) : script.kind === 'lorebook' ? (
            <>
              {/* Lorebook Toolbar */}
              <div className="orbit-editor-toolbar">
                <div className="orbit-editor-view-pills" role="group" aria-label="View mode">
                  <button
                    type="button"
                    className={`orbit-editor-view-btn${viewMode === 'cards' ? ' on' : ''}`}
                    onClick={() => { setViewMode('cards'); onSectionChange('entries') }}
                    title="Cards view"
                  >
                    Cards
                  </button>
                  <button
                    type="button"
                    className={`orbit-editor-view-btn${viewMode === 'list' ? ' on' : ''}`}
                    onClick={() => { setViewMode('list'); onSectionChange('entries') }}
                    title="Compact list view"
                  >
                    List
                  </button>
                  <button
                    type="button"
                    className={`orbit-editor-view-btn${viewMode === 'json' ? ' on' : ''}`}
                    onClick={() => { setViewMode('json'); onSectionChange('json') }}
                    title="Raw JSON editor"
                  >
                    {'</>'}
                  </button>
                </div>

                {viewMode !== 'json' && (
                  <>
                    <div className="orbit-editor-toolbar-select">
                      <OrbitSelect
                        value={tagFilter}
                        options={tagFilterOptions}
                        onChange={setTagFilter}
                        ariaLabel="Filter by tag"
                      />
                    </div>
                    <div className="orbit-editor-toolbar-select">
                      <OrbitSelect
                        value={sortMode}
                        options={ENTRY_SORT_OPTS}
                        onChange={setSortMode}
                        ariaLabel="Sort entries"
                      />
                    </div>
                  </>
                )}

                <div className="orbit-editor-toolbar-actions">
                  <button type="button" className="btn small" onClick={addEntry}>
                    <IconPlus /> Add Entry
                  </button>
                  <input
                    ref={jsonImportRef}
                    type="file"
                    accept=".json,application/json"
                    style={{ display: 'none' }}
                    onChange={(e) => {
                      void handleImportJsonFile(e.target.files?.[0])
                      e.target.value = ''
                    }}
                  />
                  <button type="button" className="btn ghost small" onClick={() => jsonImportRef.current?.click()}>
                    Import JSON
                  </button>
                  <input
                    ref={textUploadRef}
                    type="file"
                    accept=".txt,.md,text/plain,text/markdown"
                    multiple
                    style={{ display: 'none' }}
                    onChange={(e) => {
                      void handleUploadTextFiles(e.target.files)
                      e.target.value = ''
                    }}
                  />
                  <button type="button" className="btn ghost small" onClick={() => textUploadRef.current?.click()}>
                    Upload text
                  </button>
                </div>
              </div>

              {/* Lorebook Checks Banner */}
              {viewMode !== 'json' && (
                <section className="orbit-editor-checks">
                  <button
                    type="button"
                    className="orbit-editor-checks-head"
                    onClick={() => setChecksOpen((o) => !o)}
                  >
                    <div>
                      <strong>Lorebook checks</strong>
                      <p>Notes on how bots read this lorebook today. Nothing here changes your entries.</p>
                      <span className={warnings.length > 0 ? 'warn' : ''}>
                        Entries with warnings: {warnings.length}
                      </span>
                    </div>
                    <IconDown />
                  </button>
                  {checksOpen && warnings.length > 0 && (
                    <div className="orbit-editor-checks-list">
                      {warnings.map((w, idx) => (
                        <button
                          key={`${w.entryId}-${idx}`}
                          type="button"
                          className="orbit-editor-check-item"
                          onClick={() => {
                            setViewMode('cards')
                            setExpandedId(w.entryId)
                          }}
                        >
                          <strong>{w.entryName}</strong>
                          <span>{w.message}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </section>
              )}

              {/* View Mode: Raw JSON */}
              {viewMode === 'json' ? (
                <section className="orbit-editor-json-wrap">
                  <div className="orbit-editor-json-note">
                    <span>You can copy and paste the &quot;entries&quot; content of your SillyTavern World Info. Do not include the &quot;entries&quot; key.</span>
                    <button
                      type="button"
                      className="btn ghost small"
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(rawJsonText)
                          setCopiedJson(true)
                          setTimeout(() => setCopiedJson(false), 1500)
                        } catch {}
                      }}
                    >
                      {copiedJson ? <IconCheck /> : <IconCopy />}
                      {copiedJson ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                  {rawJsonError && <div className="orbit-scripts-banner">{rawJsonError}</div>}
                  <textarea
                    className="orbit-editor-json-area"
                    value={rawJsonText}
                    onChange={(e) => handleRawJsonEdit(e.target.value)}
                    spellCheck={false}
                  />
                </section>
              ) : viewMode === 'list' ? (
                /* View Mode: Compact List */
                <div className="orbit-editor-compact-list">
                  {visibleEntries.map((entry) => (
                    <div
                      key={entry.id}
                      className={`orbit-editor-compact-row${entry.enabled ? '' : ' off'}`}
                      onClick={() => {
                        setViewMode('cards')
                        setExpandedId(entry.id)
                      }}
                    >
                      <strong>{entry.name}</strong>
                      <span className="orbit-editor-compact-keys">
                        {entry.constant ? '[Constant]' : (entry.keys.slice(0, 4).join(', ') || '(no keys)')}
                      </span>
                      <span className="orbit-scripts-pill">{estimateTokens(entry.content)} tok</span>
                      <label className="orbit-editor-active-toggle" onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          checked={entry.enabled}
                          onChange={(e) => updateEntry(entry.id, { enabled: e.target.checked })}
                        />
                        <span>Active</span>
                      </label>
                    </div>
                  ))}
                  {visibleEntries.length === 0 && (
                    <div className="orbit-scripts-empty">
                      <p>No entries yet. Click <strong>+ Add Entry</strong> to create your first lorebook entry.</p>
                    </div>
                  )}
                </div>
              ) : (
                /* View Mode: Expandable Cards */
                <div className="orbit-editor-entry-stack">
                  {visibleEntries.map((entry, idx) => {
                    const isOpen = expandedId === entry.id
                    const tagDraft = tagDraftByEntry[entry.id] ?? ''
                    return (
                      <article
                        key={entry.id}
                        className={`orbit-editor-entry${isOpen ? ' open' : ''}${entry.enabled ? '' : ' off'}`}
                        draggable={!isOpen}
                        onDragStart={() => setDragIdx(idx)}
                        onDragOver={(e) => {
                          if (dragIdx !== null && dragIdx !== idx) e.preventDefault()
                        }}
                        onDrop={() => {
                          if (dragIdx === null || dragIdx === idx) return
                          mutateEntries((prev) => {
                            const copy = [...prev]
                            const [moved] = copy.splice(dragIdx, 1)
                            copy.splice(idx, 0, moved)
                            return copy.map((item, i) => ({ ...item, priority: i + 1 }))
                          })
                          setDragIdx(null)
                        }}
                        onDragEnd={() => setDragIdx(null)}
                      >
                        <div
                          className="orbit-editor-entry-head"
                          onClick={() => setExpandedId(isOpen ? null : entry.id)}
                        >
                          <span className="orbit-editor-grip" title="Drag to reorder">
                            <GripSvg />
                          </span>
                          <div className="orbit-editor-entry-summary">
                            <div className="orbit-editor-entry-title">
                              <strong>{entry.name}</strong>
                              {entry.keys.length > 0 && (
                                <span className="orbit-editor-entry-keys-preview">
                                  {' — '}
                                  {entry.keys.slice(0, 4).join(', ')}
                                  {entry.keys.length > 4 ? '…' : ''}
                                </span>
                              )}
                            </div>
                            <div className="orbit-editor-entry-chips">
                              {entry.category && <span className="orbit-editor-cat-chip">{entry.category}</span>}
                              {entry.constant && <span className="orbit-scripts-pill constant">Constant</span>}
                              {(entry.tags ?? []).map((t, ti) => (
                                <span key={`${t}-${ti}`} className="orbit-editor-tag-chip">#{t.replace(/^#/, '')}</span>
                              ))}
                              <span className="orbit-scripts-pill">{estimateTokens(entry.content)} tok</span>
                            </div>
                          </div>

                          <div className="orbit-editor-entry-head-right" onClick={(e) => e.stopPropagation()}>
                            <label className="orbit-editor-active-toggle">
                              <input
                                type="checkbox"
                                checked={entry.enabled}
                                onChange={(e) => updateEntry(entry.id, { enabled: e.target.checked })}
                              />
                              <span>Active</span>
                            </label>
                            <button
                              type="button"
                              className="orbit-script-icon-btn"
                              disabled={isCollabGuest}
                              style={confirmDeleteEntryId === entry.id ? { width: 'auto', padding: '0 8px', color: '#f87171', borderColor: 'rgba(248,113,113,0.4)', fontSize: 11 } : undefined}
                              onClick={() => {
                                if (isCollabGuest) return
                                if (confirmDeleteEntryId !== entry.id) {
                                  setConfirmDeleteEntryId(entry.id)
                                  if (confirmDeleteEntryTimerRef.current) clearTimeout(confirmDeleteEntryTimerRef.current)
                                  confirmDeleteEntryTimerRef.current = setTimeout(() => {
                                    setConfirmDeleteEntryId((cur) => (cur === entry.id ? null : cur))
                                  }, 3000)
                                  return
                                }
                                if (confirmDeleteEntryTimerRef.current) clearTimeout(confirmDeleteEntryTimerRef.current)
                                setConfirmDeleteEntryId(null)
                                deleteEntry(entry.id)
                              }}
                              title={isCollabGuest ? 'Only the owner can delete entries' : confirmDeleteEntryId === entry.id ? 'Click again to delete entry' : 'Delete entry'}
                              aria-label={confirmDeleteEntryId === entry.id ? `Confirm delete ${entry.name}` : `Delete ${entry.name}`}
                            >
                              {confirmDeleteEntryId === entry.id ? 'Confirm?' : <TrashSvg />}
                            </button>
                          </div>
                        </div>

                        {isOpen && (
                          <div className="orbit-editor-entry-body">
                            {/* Tags */}
                            <div className="orbit-script-create-field">
                              <div className="orbit-script-create-label-row">
                                <strong>Tags</strong>
                              </div>
                              <div className="orbit-editor-tag-input-box">
                                {(entry.tags ?? []).map((t, ti) => (
                                  <span key={`${t}-${ti}`} className="orbit-editor-tag-chip removable">
                                    #{t.replace(/^#/, '')}
                                    <button
                                      type="button"
                                      onClick={() =>
                                        updateEntry(entry.id, {
                                          tags: (entry.tags ?? []).filter((_, i) => i !== ti),
                                        })
                                      }
                                    >
                                      ×
                                    </button>
                                  </span>
                                ))}
                                <input
                                  type="text"
                                  value={tagDraft}
                                  placeholder="Add tag & press Enter…"
                                  onChange={(e) =>
                                    setTagDraftByEntry((prev) => ({ ...prev, [entry.id]: e.target.value }))
                                  }
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter' || e.key === ',') {
                                      e.preventDefault()
                                      const clean = tagDraft.trim().replace(/^#/, '')
                                      if (clean && !(entry.tags ?? []).includes(clean)) {
                                        updateEntry(entry.id, { tags: [...(entry.tags ?? []), clean] })
                                      }
                                      setTagDraftByEntry((prev) => ({ ...prev, [entry.id]: '' }))
                                    }
                                  }}
                                />
                              </div>
                              <p className="orbit-script-create-hint">
                                These tags have no impact on the entry content; they are only for your own organization.
                              </p>
                            </div>

                            {/* Entry Name & Comment */}
                            <div className="orbit-editor-grid-2">
                              <div className="orbit-script-create-field">
                                <label className="orbit-editor-label">Entry Name</label>
                                <input
                                  type="text"
                                  className="orbit-script-create-input"
                                  value={entry.name}
                                  onChange={(e) => updateEntry(entry.id, { name: e.target.value })}
                                />
                              </div>
                              <div className="orbit-script-create-field">
                                <label className="orbit-editor-label">Comment</label>
                                <input
                                  type="text"
                                  className="orbit-script-create-input"
                                  value={entry.comment ?? ''}
                                  onChange={(e) => updateEntry(entry.id, { comment: e.target.value })}
                                  placeholder="Optional internal note…"
                                />
                              </div>
                            </div>

                            {/* Constant */}
                            <div className="orbit-script-create-field">
                              <label className="orbit-editor-label">Constant</label>
                              <label className="orbit-editor-checkline">
                                <input
                                  type="checkbox"
                                  checked={entry.constant}
                                  onChange={(e) => updateEntry(entry.id, { constant: e.target.checked })}
                                />
                                <span>Always include this entry</span>
                              </label>
                            </div>

                            {/* Case Sensitive & Match Whole Words */}
                            <div className="orbit-editor-grid-2">
                              <div className="orbit-script-create-field">
                                <label className="orbit-editor-label">Case Sensitive</label>
                                <label className="orbit-editor-checkline">
                                  <input
                                    type="checkbox"
                                    checked={entry.caseSensitive}
                                    onChange={(e) => updateEntry(entry.id, { caseSensitive: e.target.checked })}
                                  />
                                  <span>Keys must match case (Example ≠ example)</span>
                                </label>
                                <p className="orbit-script-create-hint">Ignored on RegEx keys</p>
                              </div>
                              <div className="orbit-script-create-field">
                                <label className="orbit-editor-label">Match Whole Words</label>
                                <label className="orbit-editor-checkline">
                                  <input
                                    type="checkbox"
                                    checked={entry.matchWholeWords ?? true}
                                    onChange={(e) => updateEntry(entry.id, { matchWholeWords: e.target.checked })}
                                  />
                                  <span>Match complete words only (king ≠ liking)</span>
                                </label>
                                <p className="orbit-script-create-hint">Ignored on RegEx keys</p>
                              </div>
                            </div>

                            {/* Keys */}
                            <div className="orbit-script-create-field">
                              <div className="orbit-script-create-label-row">
                                <label className="orbit-editor-label">
                                  Keys<span className="orbit-script-create-req">*</span>
                                </label>
                              </div>
                              <textarea
                                className="orbit-script-create-textarea orbit-editor-keys-area"
                                value={entry.keysRaw ?? entry.keys.join(', ')}
                                onChange={(e) => {
                                  const raw = e.target.value
                                  updateEntry(entry.id, {
                                    keysRaw: raw,
                                    keys: raw.split(',').map((k) => k.trim()).filter(Boolean),
                                  })
                                }}
                                placeholder="Ichika, Ichika Nakano, /pattern/gi"
                              />
                              <p className="orbit-script-create-hint">
                                When these words appear in chat, this lore will be activated. Use RegEx by wrapping in slashes (e.g. /pattern/gi).
                              </p>
                            </div>

                            {/* Secondary Keys */}
                            <div className="orbit-editor-grid-2">
                              <div className="orbit-script-create-field">
                                <label className="orbit-editor-label">Secondary Keys</label>
                                <OrbitSelect
                                  value={entry.selectiveLogic ?? 0}
                                  options={SECONDARY_LOGIC_OPTS}
                                  onChange={(v) => updateEntry(entry.id, { selectiveLogic: v })}
                                  ariaLabel="Secondary keys logic"
                                />
                                <p className="orbit-script-create-hint">Use secondary keys to either include or exclude entries</p>
                              </div>
                              <div className="orbit-script-create-field">
                                <label className="orbit-editor-label">&nbsp;</label>
                                <textarea
                                  className="orbit-script-create-textarea orbit-editor-keys-area"
                                  value={entry.secondaryKeys.join(', ')}
                                  onChange={(e) =>
                                    updateEntry(entry.id, {
                                      secondaryKeys: e.target.value.split(',').map((k) => k.trim()).filter(Boolean),
                                      selective: e.target.value.trim().length > 0,
                                    })
                                  }
                                  placeholder="Secondary keys (comma-separated)"
                                />
                              </div>
                            </div>

                            {/* Placement & Position */}
                            <div className="orbit-editor-grid-2">
                              <div className="orbit-script-create-field">
                                <label className="orbit-editor-label">Placement</label>
                                <OrbitSelect
                                  value={entry.placement ?? 'default'}
                                  options={PLACEMENT_OPTS}
                                  onChange={(v) => updateEntry(entry.id, { placement: v })}
                                  ariaLabel="Entry placement"
                                />
                              </div>
                              <div className="orbit-script-create-field">
                                <label className="orbit-editor-label">Position</label>
                                <OrbitSelect
                                  value={entry.placementPosition ?? 'after'}
                                  options={POSITION_OPTS}
                                  onChange={(v) => updateEntry(entry.id, { placementPosition: v })}
                                  ariaLabel="Entry position"
                                />
                              </div>
                            </div>

                            {/* Content (auto-growing) */}
                            <div className="orbit-script-create-field">
                              <div className="orbit-script-create-label-row">
                                <label className="orbit-editor-label">
                                  Content<span className="orbit-script-create-req">*</span>
                                </label>
                                <span className="orbit-script-create-count">{estimateTokens(entry.content)} tokens</span>
                              </div>
                              <textarea
                                className="orbit-script-create-textarea orbit-editor-content-area"
                                value={entry.content}
                                ref={(el) => syncTextareaHeight(el)}
                                onChange={(e) => {
                                  updateEntry(entry.id, { content: e.target.value })
                                  syncTextareaHeight(e.target)
                                }}
                                placeholder="Write the lore content injected when this entry activates…"
                              />
                            </div>

                            {/* Depth */}
                            <div className="orbit-script-create-field">
                              <label className="orbit-editor-label">Depth</label>
                              <input
                                type="number"
                                min={1}
                                max={20}
                                className="orbit-script-create-input"
                                value={entry.depth ?? ''}
                                placeholder={`${script.depth ?? 3} (lorebook default)`}
                                onChange={(e) => {
                                  const raw = e.target.value.trim()
                                  updateEntry(entry.id, { depth: raw ? Math.max(1, Math.min(20, Number(raw) || 3)) : null })
                                }}
                              />
                              <p className="orbit-script-create-hint">How many messages to search (leave empty to use lorebook setting)</p>
                            </div>

                            {/* Activation Conditions */}
                            <div className="orbit-editor-divider" />
                            <div className="orbit-script-create-field">
                              <label className="orbit-editor-label">Activation Conditions</label>
                              <div className="orbit-editor-radio-row">
                                <button
                                  type="button"
                                  className={`orbit-scripts-radio${(entry.activationMode ?? 'standard') === 'standard' ? ' on' : ''}`}
                                  onClick={() => updateEntry(entry.id, { activationMode: 'standard' })}
                                >
                                  <span className="orbit-scripts-radio-dot" />
                                  <span>Standard</span>
                                </button>
                                <button
                                  type="button"
                                  className={`orbit-scripts-radio${entry.activationMode === 'advanced' ? ' on' : ''}`}
                                  onClick={() => updateEntry(entry.id, { activationMode: 'advanced' })}
                                >
                                  <span className="orbit-scripts-radio-dot" />
                                  <span>Advanced (Script)</span>
                                </button>
                              </div>
                            </div>

                            {entry.activationMode === 'advanced' ? (
                              <div className="orbit-script-create-field">
                                <textarea
                                  className="orbit-script-create-textarea orbit-editor-mono"
                                  value={entry.conditionScript ?? ''}
                                  onChange={(e) => updateEntry(entry.id, { conditionScript: e.target.value })}
                                  placeholder="return context.chat.message_count >= 5;"
                                />
                              </div>
                            ) : (
                              <div className="orbit-editor-grid-2">
                                <div className="orbit-script-create-field">
                                  <label className="orbit-editor-label">Min Messages</label>
                                  <input
                                    type="number"
                                    min={0}
                                    className="orbit-script-create-input"
                                    value={entry.minMessages}
                                    onChange={(e) => updateEntry(entry.id, { minMessages: Math.max(0, Number(e.target.value) || 0) })}
                                  />
                                  <p className="orbit-script-create-hint">Activate after this many messages</p>
                                </div>
                                <div className="orbit-script-create-field">
                                  <label className="orbit-editor-label">Probability</label>
                                  <input
                                    type="number"
                                    min={0}
                                    max={100}
                                    className="orbit-script-create-input"
                                    value={entry.probability}
                                    onChange={(e) =>
                                      updateEntry(entry.id, { probability: Math.max(0, Math.min(100, Number(e.target.value) || 0)) })
                                    }
                                  />
                                  <p className="orbit-script-create-hint">Chance of activation % (0–100)</p>
                                </div>
                              </div>
                            )}

                            {/* Inclusion Groups */}
                            <div className="orbit-editor-divider" />
                            <div className="orbit-script-create-field">
                              <label className="orbit-editor-label">Inclusion Groups</label>
                              <div className="orbit-editor-grid-2">
                                <div className="orbit-script-create-field">
                                  <label className="orbit-editor-sublabel">Group Label(s)</label>
                                  <input
                                    type="text"
                                    className="orbit-script-create-input"
                                    value={(entry.groupLabels ?? []).join(', ')}
                                    onChange={(e) =>
                                      updateEntry(entry.id, {
                                        groupLabels: e.target.value.split(',').map((g) => g.trim()).filter(Boolean),
                                      })
                                    }
                                    placeholder="e.g., combat, social (comma-separated)"
                                  />
                                  <p className="orbit-script-create-hint">Only one entry from each group will be activated</p>
                                </div>
                                <div className="orbit-script-create-field">
                                  <label className="orbit-editor-sublabel">Group Weight</label>
                                  <input
                                    type="number"
                                    min={1}
                                    className="orbit-script-create-input"
                                    value={entry.groupWeight ?? 100}
                                    onChange={(e) => updateEntry(entry.id, { groupWeight: Math.max(1, Number(e.target.value) || 100) })}
                                  />
                                  <p className="orbit-script-create-hint">Weight for random selection within group</p>
                                </div>
                              </div>
                              <div className="orbit-editor-grid-2" style={{ marginTop: 8 }}>
                                <div className="orbit-script-create-field">
                                  <label className="orbit-editor-sublabel">Group Selection Mode</label>
                                  <label className="orbit-editor-checkline">
                                    <input
                                      type="checkbox"
                                      checked={Boolean(entry.useOrderInsteadOfWeight)}
                                      onChange={(e) => updateEntry(entry.id, { useOrderInsteadOfWeight: e.target.checked })}
                                    />
                                    <span>Use insertion order instead of weight</span>
                                  </label>
                                </div>
                                <div className="orbit-script-create-field">
                                  <label className="orbit-editor-sublabel">Key Match Priority</label>
                                  <label className="orbit-editor-checkline">
                                    <input
                                      type="checkbox"
                                      checked={Boolean(entry.prioritizeInclusion)}
                                      onChange={(e) => updateEntry(entry.id, { prioritizeInclusion: e.target.checked })}
                                    />
                                    <span>Prioritize by number of matched keys</span>
                                  </label>
                                </div>
                              </div>
                            </div>
                          </div>
                        )}
                      </article>
                    )
                  })}

                  {visibleEntries.length === 0 && (
                    <div className="orbit-scripts-empty">
                      <p>
                        {hydrateError
                          ? hydrateError
                          : entries.length === 0
                            ? 'No entries yet. Click + Add Entry or Import JSON to start building this lorebook.'
                            : 'No entries match the selected tag filter.'}
                      </p>
                      {!hydrateError && (
                        <button type="button" className="btn small" onClick={addEntry}>
                          <IconPlus /> Add Entry
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}
            </>
          ) : (
            /* Advanced JS Script Editor */
            <section className="orbit-editor-json-wrap">
              <textarea
                className="orbit-editor-json-area orbit-editor-js-area"
                value={code}
                onChange={(e) => {
                  setCode(e.target.value)
                  setDirty(true)
                }}
                placeholder="// Write your JanitorAI script logic here..."
                spellCheck={false}
              />
            </section>
          )}
        </div>

        {/* Right Panel: Characters | Live Synced Test Chat */}
        <OrbitScriptTestPanel
          script={script}
          liveEntries={entries}
          liveCode={code}
          allScripts={allScripts}
          myCharacters={myCharacters}
          personas={personas}
          activePersonaId={activePersonaId}
          rightTab={rightTab}
          onRightTabChange={(t) => {
            setRightTab(t)
            onSectionChange(t === 'test' ? 'test' : 'characters')
          }}
          onOpenAssignModal={openAssignModal}
          onUnassignBot={(botId) => void handleUnassignBot(botId)}
          onActiveSessionChange={setTestChatOpen}
          onDebugResults={setDebugResults}
          onDebugScriptsChange={setDebugScripts}
          busyBotId={busyBotId}
          say={say}
        />
        </div>
      </div>

      {/* Assign Characters Modal (Persona-style multi-select grid) */}
      {assignOpen &&
        createPortal(
          <div className="orbit-modal-backdrop" onClick={() => { if (!savingAssign) setAssignOpen(false) }}>
            <div
              className="orbit-modal orbit-editor-assign-modal"
              role="dialog"
              aria-modal="true"
              aria-label="Assign Characters"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="orbit-modal-head">
                <div>
                  <h3>Assign Characters</h3>
                  <p className="orbit-script-create-hint">
                    Select or deselect characters for {script.name} — synced directly to JanitorAI.
                  </p>
                </div>
                <button
                  type="button"
                  className="orbit-script-icon-btn"
                  onClick={() => { if (!savingAssign) setAssignOpen(false) }}
                  aria-label="Close"
                >
                  ×
                </button>
              </div>

              <div className="orbit-editor-assign-toolbar">
                <label className="search" style={{ flex: 1 }}>
                  <IconSearch />
                  <input
                    value={assignSearch}
                    onChange={(e) => setAssignSearch(e.target.value)}
                    placeholder="Search your characters…"
                    autoFocus
                  />
                </label>
                <span className="orbit-scripts-sync-pill">
                  {assignDraftIds.length} selected
                </span>
              </div>

              <div className="orbit-editor-assign-grid">
                {assignCandidates.map((bot) => {
                  const selected = assignDraftIds.includes(bot.id)
                  return (
                    <button
                      key={bot.id}
                      type="button"
                      className={`orbit-editor-assign-tile${selected ? ' selected' : ''}`}
                      onClick={() => {
                        setAssignDraftIds((prev) =>
                          prev.includes(bot.id) ? prev.filter((id) => id !== bot.id) : [...prev, bot.id],
                        )
                      }}
                    >
                      <div className="orbit-editor-assign-tile-media">
                        {bot.avatar ? (
                          <img src={bot.avatar} alt="" />
                        ) : (
                          <div className="orbit-editor-char-placeholder" />
                        )}
                        <span className={`orbit-editor-assign-check${selected ? ' on' : ''}`}>
                          {selected && <IconCheck />}
                        </span>
                      </div>
                      <div className="orbit-editor-assign-tile-name">{bot.name}</div>
                    </button>
                  )
                })}
                {assignCandidates.length === 0 && (
                  <p className="orbit-scripts-muted" style={{ gridColumn: '1 / -1', textAlign: 'center', padding: '24px 0' }}>
                    No characters match your search.
                  </p>
                )}
              </div>

              <div className="orbit-editor-cfg-foot">
                <button
                  type="button"
                  className="btn ghost small"
                  disabled={savingAssign}
                  onClick={() => setAssignOpen(false)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn primary small"
                  disabled={savingAssign}
                  onClick={() => void handleSaveAssignModal()}
                >
                  {savingAssign ? 'Syncing…' : `Save (${assignDraftIds.length} selected)`}
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}

      {/* Configure Modal ("Edit Script") */}
      {configureOpen &&
        createPortal(
          <div className="orbit-modal-backdrop" onClick={() => setConfigureOpen(false)}>
            <div
              className="orbit-modal orbit-editor-cfg-modal"
              role="dialog"
              aria-modal="true"
              aria-label="Edit Script"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="orbit-modal-head">
                <h3>Edit Script</h3>
                <button
                  type="button"
                  className="orbit-script-icon-btn"
                  onClick={() => setConfigureOpen(false)}
                  aria-label="Close"
                >
                  ×
                </button>
              </div>

              <div className="orbit-editor-cfg-body">
                <div className="orbit-script-create-field">
                  <div className="orbit-script-create-label-row">
                    <label>Script Name<span className="orbit-script-create-req">*</span></label>
                    <span className="orbit-script-create-count">{cfgTitle.length}/100</span>
                  </div>
                  <input
                    type="text"
                    className="orbit-script-create-input"
                    value={cfgTitle}
                    maxLength={100}
                    onChange={(e) => setCfgTitle(e.target.value.slice(0, 100))}
                  />
                </div>

                <div className="orbit-script-create-field">
                  <div className="orbit-script-create-label-row">
                    <strong>Theme</strong>
                    <span className="orbit-script-create-count">
                      {EDITOR_THEMES.find((t) => t.id === cfgTheme)?.label ?? cfgTheme}
                    </span>
                  </div>
                  <div className="orbit-script-theme-row">
                    {EDITOR_THEMES.map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        className={`orbit-script-theme-dot${cfgTheme === t.id ? ' on' : ''}`}
                        style={{ background: t.hex }}
                        title={t.label}
                        onClick={() => setCfgTheme(t.id)}
                      >
                        {cfgTheme === t.id && <IconCheck />}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="orbit-script-create-field">
                  <div className="orbit-script-create-label-row">
                    <label>Description<span className="orbit-script-create-opt">(optional)</span></label>
                    <span className="orbit-script-create-count">{cfgDesc.length}/500</span>
                  </div>
                  <textarea
                    className="orbit-script-create-textarea"
                    style={{ minHeight: 88 }}
                    value={cfgDesc}
                    maxLength={500}
                    onChange={(e) => setCfgDesc(e.target.value.slice(0, 500))}
                    placeholder="Describe what this script does…"
                  />
                </div>

                <div className="orbit-script-create-field">
                  <label className="orbit-editor-label">Image<span className="orbit-script-create-opt">(optional)</span></label>
                  <input
                    ref={cfgImgRef}
                    type="file"
                    accept="image/*"
                    style={{ display: 'none' }}
                    onChange={(e) => {
                      const f = e.target.files?.[0]
                      if (!f) return
                      const r = new FileReader()
                      r.onload = () => { if (typeof r.result === 'string') setCfgImage(r.result) }
                      r.readAsDataURL(f)
                      e.target.value = ''
                    }}
                  />
                  <button type="button" className="orbit-script-media-box" onClick={() => cfgImgRef.current?.click()}>
                    {cfgImage ? 'Change Cover Image' : 'Open Media Library'}
                  </button>
                </div>

                <div className="orbit-script-create-field">
                  <label className="orbit-editor-label">Visibility</label>
                  <div className="orbit-editor-toggle-card">
                    <label className="orbit-editor-toggle-row">
                      <div>
                        <strong>Public Script</strong>
                        <span>Allow anyone to view the public page of your script</span>
                      </div>
                      <input type="checkbox" checked={cfgPublic} onChange={(e) => setCfgPublic(e.target.checked)} />
                    </label>
                    <label className="orbit-editor-toggle-row">
                      <div>
                        <strong>Allow Code Copying</strong>
                        <span>Let others clone or copy the script code</span>
                      </div>
                      <input type="checkbox" checked={cfgCodePublic} onChange={(e) => setCfgCodePublic(e.target.checked)} />
                    </label>
                    <label className="orbit-editor-toggle-row">
                      <div>
                        <strong>Allow Comments</strong>
                        <span>Enable users to leave comments and feedback</span>
                      </div>
                      <input type="checkbox" checked={cfgComments} onChange={(e) => setCfgComments(e.target.checked)} />
                    </label>
                  </div>
                </div>
              </div>

              <div className="orbit-editor-cfg-foot">
                <button
                  type="button"
                  className="btn ghost small"
                  style={{ marginRight: 'auto', color: '#f87171', borderColor: confirmDeleteScript ? 'rgba(248,113,113,0.5)' : 'rgba(248,113,113,0.22)' }}
                  disabled={deletingScript}
                  onClick={() => void handleDeleteCurrentScript()}
                >
                  {deletingScript ? 'Deleting…' : confirmDeleteScript ? 'Confirm delete?' : 'Delete'}
                </button>
                <button type="button" className="btn ghost small" onClick={() => setConfigureOpen(false)}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn primary small"
                  disabled={!cfgTitle.trim() || savingCfg}
                  onClick={() => void handleSaveConfigure()}
                >
                  {savingCfg ? 'Saving…' : 'Save Changes'}
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}

      {/* History Modal */}
      {historyOpen &&
        createPortal(
          <div className="orbit-modal-backdrop" onClick={() => setHistoryOpen(false)}>
            <div
              className="orbit-modal orbit-editor-cfg-modal"
              role="dialog"
              aria-modal="true"
              aria-label="Revision History"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="orbit-modal-head">
                <h3>Revision History</h3>
                <button
                  type="button"
                  className="orbit-script-icon-btn"
                  onClick={() => setHistoryOpen(false)}
                  aria-label="Close"
                >
                  ×
                </button>
              </div>
              <div className="orbit-editor-cfg-body">
                {historyList.length > 0 ? (
                  historyList.map((snap) => (
                    <div key={snap.id} className="orbit-editor-hist-row">
                      <div>
                        <strong>{snap.label}</strong>
                        <p className="orbit-script-create-hint">{new Date(snap.at).toLocaleString()}</p>
                      </div>
                      <button
                        type="button"
                        className="btn ghost small"
                        onClick={() => {
                          if (snap.entries) setEntries(snap.entries)
                          if (snap.code !== undefined) setCode(snap.code)
                          setDirty(true)
                          setHistoryOpen(false)
                          say('Restored revision — click Publish to sync to JanitorAI.')
                        }}
                      >
                        Restore
                      </button>
                    </div>
                  ))
                ) : (
                  <p className="orbit-scripts-muted">No published snapshots recorded in Orbit yet. Click Publish to create the first snapshot.</p>
                )}
              </div>
            </div>
          </div>,
          document.body,
        )}
    </div>
  )
}
