import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { desk, reason, unavailable, useApp } from '../lib/desk'
import { IconSearch } from '../ui/icons'

type WikiPreset = 'anime' | 'manga' | 'novel' | 'game'
type MangaProvider = 'auto' | 'weebcentral' | 'mangapill' | 'mangadex'

type CompanionAnimeEntry = {
  id: string
  title: string
  type: string
  episodes: number
}

type CompanionMediaProbe = {
  novel: { found: boolean; title?: string; slug?: string; chapters: number }
  manga: {
    found: boolean
    provider?: Exclude<MangaProvider, 'auto'>
    title?: string
    mangaId?: string
    chapters: number
    minChapter?: number
    maxChapter: number
  }
  anime?: {
    found: boolean
    totalEpisodes: number
    entries: CompanionAnimeEntry[]
  }
}

const MANGA_PROVIDER_LABELS: Record<Exclude<MangaProvider, 'auto'>, string> = {
  weebcentral: 'WeebCentral',
  mangapill: 'MangaPill',
  mangadex: 'MangaDex',
}

function WikiDropdown({
  value,
  options,
  onChange,
  disabled,
  placeholder = 'Select…',
  ariaLabel,
  maxWidth = 240,
}: {
  value: string
  options: { value: string; label: string }[]
  onChange: (v: string) => void
  disabled?: boolean
  placeholder?: string
  ariaLabel?: string
  maxWidth?: number
}) {
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDocDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onDocDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDocDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const selected = options.find((o) => o.value === value)

  return (
    <div ref={wrapRef} className={`lg-wiki-dd${open ? ' open' : ''}`} style={{ maxWidth }}>
      <button
        type="button"
        className="lg-wiki-dd-trigger"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={disabled || options.length === 0}
        onClick={() => setOpen((o) => !o)}
        title={selected?.label || placeholder}
      >
        <span className="lg-wiki-dd-label">{selected?.label || placeholder}</span>
        <span className="lg-wiki-dd-caret" aria-hidden="true">▾</span>
      </button>
      {open && options.length > 0 && (
        <div className="lg-wiki-dd-menu" role="listbox" aria-label={ariaLabel}>
          {options.map((opt) => {
            const active = opt.value === value
            return (
              <button
                key={opt.value}
                type="button"
                role="option"
                aria-selected={active}
                className={`lg-wiki-dd-item${active ? ' on' : ''}`}
                onClick={() => {
                  onChange(opt.value)
                  setOpen(false)
                }}
                title={opt.label}
              >
                <span className="lg-wiki-dd-item-text">{opt.label}</span>
                {active && <span className="lg-wiki-dd-check" aria-hidden="true">✓</span>}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}

type WikiAccountOption = {
  id: string
  email: string
  plan?: string
  quotaPct?: number
}

type WikiAiAccountStatus = {
  id: string
  email: string
  state: 'active' | 'cooldown' | 'drained'
  untilMs?: number
  batchesDone: number
}

function fmtAccountReset(untilMs?: number): string {
  if (!untilMs) return ''
  const remSec = Math.max(0, Math.ceil((untilMs - Date.now()) / 1000))
  if (remSec <= 0) return ''
  if (remSec < 60) return `${remSec}s`
  const mins = Math.ceil(remSec / 60)
  if (mins < 60) return `${mins}m`
  const hrs = Math.floor(mins / 60)
  const r = mins % 60
  return r ? `${hrs}h ${r}m` : `${hrs}h`
}

function WikiAccountsDropdown({
  accounts,
  selectedIds,
  onChange,
  disabled,
  liveStatuses,
}: {
  accounts: WikiAccountOption[]
  selectedIds: string[]
  onChange: (ids: string[]) => void
  disabled?: boolean
  liveStatuses?: WikiAiAccountStatus[]
}) {
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDocDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onDocDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDocDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const selectedSet = new Set(selectedIds)
  const selectedAccounts = accounts.filter((a) => selectedSet.has(a.id))
  const statusById = new Map((liveStatuses ?? []).map((s) => [s.id, s]))
  const label =
    selectedAccounts.length > 1
      ? `${selectedAccounts.length} accounts`
      : selectedAccounts[0]?.email || accounts[0]?.email || 'Accounts'
  const allSelected = accounts.length > 0 && selectedAccounts.length === accounts.length

  const toggle = (id: string) => {
    if (disabled) return
    if (selectedSet.has(id)) {
      if (selectedAccounts.length <= 1) return
      onChange(selectedIds.filter((x) => x !== id))
    } else {
      onChange([...selectedIds, id])
    }
  }

  return (
    <div ref={wrapRef} className={`lg-wiki-dd${open ? ' open' : ''}`} style={{ maxWidth: 230 }}>
      <button
        type="button"
        className="lg-wiki-dd-trigger"
        aria-label="Accounts"
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={accounts.length === 0}
        onClick={() => setOpen((o) => !o)}
        title={selectedAccounts.map((a) => a.email).join(', ')}
      >
        <span className="lg-wiki-dd-label">{label}</span>
        <span className="lg-wiki-dd-caret" aria-hidden="true">▾</span>
      </button>
      {open && accounts.length > 0 && (
        <div className="lg-wiki-dd-menu lg-wiki-acct-menu" role="listbox" aria-multiselectable="true" aria-label="Accounts">
          {accounts.length >= 2 && (
            <div className="lg-wiki-acct-head">
              <span>Accounts ({selectedAccounts.length}/{accounts.length})</span>
              {!disabled && (
                <button
                  type="button"
                  className="lg-wiki-all-btn"
                  onClick={() => onChange(allSelected ? [accounts[0].id] : accounts.map((a) => a.id))}
                >
                  {allSelected ? 'Only 1' : `All (${accounts.length})`}
                </button>
              )}
            </div>
          )}
          {accounts.map((a) => {
            const on = selectedSet.has(a.id)
            const planTag = a.plan ? a.plan.replace(/-/g, ' ') : ''
            const live = statusById.get(a.id)
            const resetTxt = live ? fmtAccountReset(live.untilMs) : ''
            return (
              <button
                key={a.id}
                type="button"
                role="option"
                aria-selected={on}
                className={`lg-wiki-dd-item${on ? ' on' : ''}`}
                style={disabled ? { cursor: 'default' } : undefined}
                onClick={() => toggle(a.id)}
              >
                <span className="lg-wiki-acct-main">
                  <span className="lg-wiki-acct-email-row">
                    {live && <span className={`lg-wiki-acct-dot ${live.state}`} />}
                    <span className="lg-wiki-dd-item-text">{a.email}</span>
                  </span>
                  <span className="lg-wiki-acct-meta">
                    {live
                      ? live.state === 'active'
                        ? `Active${live.batchesDone ? ` · ${live.batchesDone} batches` : ''}`
                        : live.state === 'cooldown'
                          ? `Cooldown${resetTxt ? ` · ${resetTxt}` : ''}${live.batchesDone ? ` · ${live.batchesDone} batches` : ''}`
                          : `Drained${resetTxt ? ` · ${resetTxt}` : ''}${live.batchesDone ? ` · ${live.batchesDone} batches` : ''}`
                      : [
                          planTag,
                          typeof a.quotaPct === 'number' ? `${Math.round(a.quotaPct)}%` : '',
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                  </span>
                </span>
                <span className={`lg-wiki-acct-tick${on ? ' on' : ''}`} aria-hidden="true">
                  {on ? '✓' : ''}
                </span>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}

type WikiAiProgress = {
  jobId: string
  vaultPath: string
  workerRoomId?: string
  stage: 'schema' | 'normalize' | 'audit' | 'done' | 'stopped' | 'error'
  section: string
  done: number
  total: number
  skipped?: number
  failed?: number
  activeWorkers?: number
  totalWorkers?: number
  accountsActive?: number
  accountsTotal?: number
  accountStatuses?: WikiAiAccountStatus[]
  startedAt?: number
  etaSeconds?: number
  currentItem: string
  recentLog?: string
  error?: string
}

function fmtDuration(sec?: number): string {
  if (typeof sec !== 'number' || !Number.isFinite(sec) || sec < 0) return ''
  const s = Math.round(sec)
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  const r = s % 60
  return r > 0 ? `${m}m ${r}s` : `${m}m`
}

function aiStageLabel(p: WikiAiProgress): string {
  if (p.stage === 'schema') return `Stage 1/3 · Schema${p.section ? ` (${p.section})` : ''}`
  if (p.stage === 'normalize') return `Stage 2/3 · ${p.section || 'Normalizing'}`
  if (p.stage === 'audit') return 'Stage 3/3 · Index Audit'
  if (p.stage === 'done') return 'Complete'
  if (p.stage === 'stopped') return 'Stopped'
  return 'Error'
}

function aiPct(p: WikiAiProgress): number {
  if (p.stage === 'done') return 100
  if (p.stage === 'audit') return 96
  if (p.stage === 'schema') return 6
  if (p.total > 0) return Math.max(8, Math.min(95, Math.round((p.done / p.total) * 90) + 6))
  return 8
}

type DiscoveredWiki = {
  apiUrl: string
  baseUrl: string
  host: string
  sitename: string
  articles: number
  pages: number
}

type WikiScanSection = {
  name: string
  count: number
  defaultChecked: boolean
}

type WikiScanResult = {
  ok: boolean
  apiUrl: string
  baseUrl: string
  sitename: string
  totalPages: number
  sections: WikiScanSection[]
  error?: string
}

type WikiExtractProgress = {
  jobId: string
  seriesName: string
  phase: 'wiki' | 'subtitles' | 'manga' | 'portraits' | 'done' | 'stopped' | 'error'
  done: number
  total: number
  skipped: number
  failed: number
  currentItem: string
  vaultPath: string
  recentFile?: string
  error?: string
}

type LoregateVaultSummary = {
  name: string
  path: string
  sitename?: string
  wikiUrl?: string
  updatedAt: number
  totalFiles: number
  counts: Record<string, number>
}

type VaultSectionFiles = {
  section: string
  files: { name: string; relPath: string; size: number }[]
}

type VaultSearchHit = {
  relPath: string
  section: string
  name: string
  snippet: string
}

const OUTPUT_ROOT_STORAGE_KEY = 'orbit.loregate.wiki.root'

function fmtRelative(ts: number): string {
  if (!ts) return ''
  const diff = Math.max(0, Date.now() - ts)
  const mins = Math.floor(diff / 60_000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  const hrs = Math.floor(mins / 60)
  if (hrs < 24) return `${hrs}h ago`
  const days = Math.floor(hrs / 24)
  if (days < 30) return `${days}d ago`
  return new Date(ts).toLocaleDateString()
}

function renderInlineMd(text: string): ReactNode[] {
  const parts: ReactNode[] = []
  const re = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*)/g
  let last = 0
  let m: RegExpExecArray | null
  let key = 0
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) parts.push(text.slice(last, m.index))
    const tok = m[0]
    if (tok.startsWith('`')) {
      parts.push(<code key={key++} className="lg-wiki-inline-code">{tok.slice(1, -1)}</code>)
    } else if (tok.startsWith('**')) {
      parts.push(<strong key={key++}>{tok.slice(2, -2)}</strong>)
    } else if (tok.startsWith('*')) {
      parts.push(<em key={key++}>{tok.slice(1, -1)}</em>)
    }
    last = m.index + tok.length
  }
  if (last < text.length) parts.push(text.slice(last))
  return parts
}

function renderSimpleMarkdown(md: string) {
  // Normalize CRLF and strip YAML frontmatter for clean reading
  const cleaned = md.replace(/\r\n/g, '\n').replace(/^---\n[\s\S]*?\n---\n*/, '').trim()
  const lines = cleaned.split('\n')
  const blocks: ReactNode[] = []
  const isHr = (s: string) => /^(-{3,}|\*{3,}|_{3,})$/.test(s.trim())
  const isFence = (s: string) => /^(`{3,}|~{3,})/.test(s.trim())
  let i = 0

  while (i < lines.length) {
    const prevI = i
    const ln = lines[i]
    if (!ln.trim()) {
      i++
      continue
    }
    // Fenced code block (```markdown, ```yaml, ```, ~~~)
    if (isFence(ln)) {
      const start = i
      const fenceMatch = ln.trim().match(/^(`{3,}|~{3,})\s*([a-zA-Z0-9_-]*)/)
      const fenceChar = fenceMatch?.[1]?.[0] || '`'
      const fenceLen = fenceMatch?.[1]?.length || 3
      const lang = fenceMatch?.[2] || ''
      const closeRe = new RegExp(`^${fenceChar}{${fenceLen},}\\s*$`)
      const codeLines: string[] = []
      i++
      while (i < lines.length && !closeRe.test(lines[i].trim())) {
        codeLines.push(lines[i])
        i++
      }
      if (i < lines.length) i++ // consume closing fence
      blocks.push(
        <div key={start} className="lg-wiki-code-wrap">
          {lang && <div className="lg-wiki-code-lang">{lang}</div>}
          <pre className="lg-wiki-code"><code>{codeLines.join('\n')}</code></pre>
        </div>,
      )
      continue
    }
    if (ln.startsWith('# ')) {
      blocks.push(<h1 key={i} className="lg-wiki-h1">{renderInlineMd(ln.slice(2))}</h1>)
      i++
      continue
    }
    if (ln.startsWith('## ')) {
      blocks.push(<h2 key={i} className="lg-wiki-h2">{renderInlineMd(ln.slice(3))}</h2>)
      i++
      continue
    }
    if (ln.startsWith('### ')) {
      blocks.push(<h3 key={i} className="lg-wiki-h3">{renderInlineMd(ln.slice(4))}</h3>)
      i++
      continue
    }
    if (ln.startsWith('#### ')) {
      blocks.push(<h4 key={i} className="lg-wiki-h4">{renderInlineMd(ln.slice(5))}</h4>)
      i++
      continue
    }
    if (isHr(ln)) {
      blocks.push(<hr key={i} className="lg-wiki-hr" />)
      i++
      continue
    }
    // Markdown table (both standard header+separator and headerless pipe rows)
    if (ln.startsWith('|')) {
      const start = i
      const parseRow = (r: string) =>
        r
          .replace(/^\||\|$/g, '')
          .split('|')
          .map((c) => c.trim())
      const hasSep = i + 1 < lines.length && /^\|[\s:|-]+\|?$/.test(lines[i + 1])
      const header = hasSep ? parseRow(lines[i]) : null
      i += hasSep ? 2 : 0
      const rows: string[][] = []
      while (i < lines.length && lines[i].startsWith('|')) {
        if (!/^\|[\s:|-]+\|?$/.test(lines[i])) rows.push(parseRow(lines[i]))
        i++
      }
      blocks.push(
        <div key={start} className="lg-wiki-table-wrap">
          <table className="lg-wiki-table">
            {header && (
              <thead>
                <tr>
                  {header.map((h, ci) => <th key={ci}>{renderInlineMd(h)}</th>)}
                </tr>
              </thead>
            )}
            <tbody>
              {rows.map((r, ri) => (
                <tr key={ri}>
                  {r.map((c, ci) => <td key={ci}>{renderInlineMd(c)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      )
      continue
    }
    // Bullet list
    if (/^[-*]\s+/.test(ln)) {
      const start = i
      const items: string[] = []
      while (i < lines.length && /^[-*]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^[-*]\s+/, ''))
        i++
      }
      blocks.push(
        <ul key={start} className="lg-wiki-ul">
          {items.map((it, idx) => <li key={idx}>{renderInlineMd(it)}</li>)}
        </ul>,
      )
      continue
    }
    // Blockquote
    if (ln.startsWith('> ')) {
      blocks.push(<blockquote key={i} className="lg-wiki-quote">{renderInlineMd(ln.slice(2))}</blockquote>)
      i++
      continue
    }
    // Paragraph (always consume at least the current line so the loop can never stall)
    const start = i
    const para: string[] = [lines[i]]
    i++
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^#{1,4}\s/.test(lines[i]) &&
      !lines[i].startsWith('|') &&
      !/^[-*]\s+/.test(lines[i]) &&
      !lines[i].startsWith('> ') &&
      !isHr(lines[i]) &&
      !isFence(lines[i])
    ) {
      para.push(lines[i])
      i++
    }
    blocks.push(<p key={start} className="lg-wiki-p">{renderInlineMd(para.join(' '))}</p>)
    if (i === prevI) i++
  }

  return blocks
}

export function OrbitLoregateWiki({
  active,
  watchAnimeTitle,
}: {
  active: boolean
  watchAnimeTitle?: string
}) {
  const [mode, setMode] = useState<'home' | 'extract' | 'reader'>('home')
  const [outputRoot, setOutputRoot] = useState<string>(() => {
    try {
      return localStorage.getItem(OUTPUT_ROOT_STORAGE_KEY) || ''
    } catch {
      return ''
    }
  })

  // State A: Home / Discovery + Saved Vaults
  const [query, setQuery] = useState('')
  const [searching, setSearching] = useState(false)
  const [searchErr, setSearchErr] = useState<string | null>(null)
  const [results, setResults] = useState<DiscoveredWiki[]>([])
  const [vaults, setVaults] = useState<LoregateVaultSummary[]>([])
  const searchSeqRef = useRef(0)

  // State B: Pre-Scan & Extractor
  const agents = useApp((s) => s.agents)
  const usableAgents = useMemo(() => agents.filter((a) => !unavailable(a)), [agents])
  const [aiAgentId, setAiAgentId] = useState('')
  const isPooledAgent = aiAgentId === 'codex-oauth'
  const poolAccounts = useMemo<WikiAccountOption[]>(() => {
    if (aiAgentId !== 'codex-oauth') return []
    const agent = agents.find((a) => a.id === aiAgentId)
    const raw = agent?.subscription?.accounts ?? []
    return raw.map((acc) => ({
      id: acc.id,
      email: acc.account || acc.id,
      plan: acc.plan || acc.tier,
      quotaPct: acc.quotaPct,
    }))
  }, [agents, aiAgentId])
  const [selectedPoolAccountIds, setSelectedPoolAccountIds] = useState<string[]>([])
  const [aiModels, setAiModels] = useState<string[]>([])
  const [aiModel, setAiModel] = useState('')
  const [autoAiAfterExtract, setAutoAiAfterExtract] = useState(false)
  const [allowWebSearch, setAllowWebSearch] = useState(true)
  const [includeCompanionText, setIncludeCompanionText] = useState(false)
  const [forceRerun, setForceRerun] = useState(false)
  const [aiPanelOpen, setAiPanelOpen] = useState(false)
  const [aiTargetSection, setAiTargetSection] = useState<string>('ALL')
  const [aiJobId, setAiJobId] = useState<string | null>(null)
  const [aiProgress, setAiProgress] = useState<WikiAiProgress | null>(null)
  const [aiLogs, setAiLogs] = useState<string[]>([])
  const [acctStatusOpen, setAcctStatusOpen] = useState(false)
  const aiJobRef = useRef<string | null>(null)

  const [preset, setPreset] = useState<WikiPreset>('anime')
  const [scanLoading, setScanLoading] = useState(false)
  const [scanData, setScanData] = useState<WikiScanResult | null>(null)
  const [seriesName, setSeriesName] = useState('')
  const [selectedSections, setSelectedSections] = useState<Record<string, boolean>>({})
  const [includeImages, setIncludeImages] = useState(false)
  const [includeNovel, setIncludeNovel] = useState(false)
  const [novelFrom, setNovelFrom] = useState(1)
  const [novelTo, setNovelTo] = useState(30)
  const [includeSubtitles, setIncludeSubtitles] = useState(false)
  const [selectedAnimeIds, setSelectedAnimeIds] = useState<Record<string, boolean>>({})
  const [includeManga, setIncludeManga] = useState(false)
  const [mangaProvider, setMangaProvider] = useState<MangaProvider>('auto')
  const [mangaIndexOnly, setMangaIndexOnly] = useState(false)
  const [mangaFrom, setMangaFrom] = useState(1)
  const [mangaTo, setMangaTo] = useState(10)
  const [mediaProbe, setMediaProbe] = useState<CompanionMediaProbe | null>(null)
  const [mediaProbing, setMediaProbing] = useState(false)
  const [includePortraits, setIncludePortraits] = useState(false)
  const [activeJobId, setActiveJobId] = useState<string | null>(null)
  const [progress, setProgress] = useState<WikiExtractProgress | null>(null)
  const [recentFiles, setRecentFiles] = useState<string[]>([])
  const jobIdRef = useRef<string | null>(null)

  // State C: 2-Pane Vault Reader
  const [openVault, setOpenVault] = useState<LoregateVaultSummary | null>(null)
  const [vaultSections, setVaultSections] = useState<VaultSectionFiles[]>([])
  const [collapsedSecs, setCollapsedSecs] = useState<Record<string, boolean>>({})
  const [expandedLimits, setExpandedLimits] = useState<Record<string, number>>({})
  const [selectedRelPath, setSelectedRelPath] = useState<string | null>(null)
  const [fileContent, setFileContent] = useState('')
  const [mangaPages, setMangaPages] = useState<{ name: string; dataUrl: string }[]>([])
  const [epubStatus, setEpubStatus] = useState<string | null>(null)
  const [fileLoading, setFileLoading] = useState(false)
  const [vaultQuery, setVaultQuery] = useState('')
  const [searchHits, setSearchHits] = useState<VaultSearchHit[] | null>(null)
  const [copied, setCopied] = useState(false)
  const [deleteMode, setDeleteMode] = useState(false)
  const [selectedDeleteSecs, setSelectedDeleteSecs] = useState<Record<string, boolean>>({})
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false)
  const [deletingSecs, setDeletingSecs] = useState(false)
  const [pendingDeleteVault, setPendingDeleteVault] = useState<LoregateVaultSummary | null>(null)
  const [deletingVault, setDeletingVault] = useState(false)
  const [deleteErr, setDeleteErr] = useState<string | null>(null)
  const renderedDoc = useMemo(
    () => (selectedRelPath && !selectedRelPath.endsWith('.txt') && fileContent ? renderSimpleMarkdown(fileContent) : null),
    [selectedRelPath, fileContent],
  )

  const refreshVaults = async (rootOverride?: string) => {
    const r = rootOverride ?? outputRoot
    try {
      const list = (await desk.call('loregate:wiki:vaults', r || undefined)) as LoregateVaultSummary[]
      setVaults(Array.isArray(list) ? list : [])
    } catch {}
  }

  useEffect(() => {
    if (!active) return
    void (async () => {
      try {
        const running = (await desk.call('loregate:wiki:active-jobs')) as {
          extractions?: WikiExtractProgress[]
          ai?: WikiAiProgress[]
        } | null
        if (running?.extractions?.length) {
          const ex = running.extractions[0]
          jobIdRef.current = ex.jobId
          setActiveJobId(ex.jobId)
          setProgress(ex)
        }
        if (running?.ai?.length) {
          const ai = running.ai[0]
          aiJobRef.current = ai.jobId
          setAiJobId(ai.jobId)
          setAiProgress(ai)
          setAiPanelOpen(true)
        }
      } catch {}
      if (!outputRoot) {
        try {
          const def = (await desk.call('loregate:wiki:default-root')) as string
          if (def) {
            setOutputRoot(def)
            await refreshVaults(def)
            return
          }
        } catch {}
      }
      await refreshVaults()
    })()
  }, [active])

  // Default AI provider & load tier/cookie-scoped models whenever agent changes
  useEffect(() => {
    if (!usableAgents.length) return
    if (!aiAgentId || !usableAgents.some((a) => a.id === aiAgentId)) {
      setAiAgentId(usableAgents[0].id)
    }
  }, [usableAgents, aiAgentId])

  useEffect(() => {
    if (!aiAgentId) return
    let cancelled = false
    const agent = usableAgents.find((a) => a.id === aiAgentId)
    const fallbackModels = agent?.models?.length ? agent.models : agent?.model ? [agent.model] : []
    setAiModels(fallbackModels)
    if (fallbackModels.length && !fallbackModels.includes(aiModel)) {
      setAiModel(agent?.model || fallbackModels[0])
    }
    void (async () => {
      try {
        const res = (await desk.call('agents:models', aiAgentId)) as { models?: string[] } | string[] | null
        if (cancelled) return
        const list = Array.isArray(res) ? res : Array.isArray(res?.models) ? res.models : fallbackModels
        if (list.length) {
          setAiModels(list)
          setAiModel((prev) => (list.includes(prev) ? prev : agent?.model && list.includes(agent.model) ? agent.model : list[0]))
        }
      } catch {}
    })()
    return () => {
      cancelled = true
    }
  }, [aiAgentId])

  useEffect(() => {
    if (!poolAccounts.length) {
      setSelectedPoolAccountIds([])
      return
    }
    const validIds = new Set(poolAccounts.map((a) => a.id))
    setSelectedPoolAccountIds((prev) => {
      const kept = prev.filter((id) => validIds.has(id))
      if (kept.length > 0) return kept
      const agent = agents.find((a) => a.id === aiAgentId)
      const activeAcc = agent?.subscription?.accounts?.find((a) => a.active)
      return [activeAcc?.id || poolAccounts[0].id]
    })
  }, [poolAccounts, agents, aiAgentId])

  const startAiCleanup = async (vaultPath: string, sections?: string[]) => {
    if (!vaultPath || !aiAgentId || aiJobId) return
    const jid = `wikiai_${Date.now()}`
    aiJobRef.current = jid
    setAiJobId(jid)
    setAiPanelOpen(true)
    setAiLogs([])
    setAiProgress({
      jobId: jid,
      vaultPath,
      stage: 'schema',
      section: '',
      done: 0,
      total: 0,
      currentItem: 'Starting 3-stage AI normalization…',
    })
    const res = (await desk.call('loregate:wiki:ai-start', {
      jobId: jid,
      vaultPath,
      agentId: aiAgentId,
      model: aiModel,
      sections: sections?.length ? sections : undefined,
      accountIds:
        isPooledAgent && selectedPoolAccountIds.length > 0
          ? selectedPoolAccountIds
          : undefined,
      allowWebSearch,
      includeCompanionText,
      forceRerun,
    })) as { ok?: boolean; workerRoomId?: string } | null
    if (res?.workerRoomId) {
      window.dispatchEvent(new CustomEvent('orbit:open-worker', { detail: { roomId: res.workerRoomId } }))
    }
  }

  const openVaultWorker = async (vaultPath: string) => {
    if (!vaultPath) return
    try {
      const res = (await desk.call('loregate:wiki:open-worker', vaultPath, aiAgentId || undefined)) as {
        ok?: boolean
        roomId?: string
      } | null
      if (res?.ok && res.roomId) {
        window.dispatchEvent(new CustomEvent('orbit:open-worker', { detail: { roomId: res.roomId } }))
      }
    } catch {}
  }

  const stopAiCleanup = async () => {
    const id = aiJobId || aiJobRef.current || ''
    try {
      await desk.call('loregate:wiki:ai-stop', id)
    } catch {}
    aiJobRef.current = null
    setAiJobId(null)
    setAiProgress((prev) =>
      prev ? { ...prev, stage: 'stopped', currentItem: 'AI cleanup stopped.' } : null,
    )
  }

  // Probe NovelFire & Manga provider chapter counts whenever seriesName or mangaProvider changes in extract mode
  useEffect(() => {
    if (mode !== 'extract') return
    const q = seriesName.trim()
    if (!q || q === 'Series') return
    let cancelled = false
    setMediaProbing(true)
    const t = window.setTimeout(async () => {
      try {
        const res = (await desk.call('loregate:wiki:probe-media', q, mangaProvider)) as CompanionMediaProbe | null
        if (cancelled) return
        setMediaProbe(res ?? null)
        if (res?.novel?.found && res.novel.chapters > 0) {
          setNovelTo((prev) => (prev === 30 ? res.novel.chapters : prev))
        }
        if (res?.manga?.found && (res.manga.maxChapter || res.manga.chapters) > 0) {
          const mMin = Math.max(1, res.manga.minChapter || 1)
          const mMax = res.manga.maxChapter || res.manga.chapters
          setMangaFrom(mMin)
          setMangaTo(mMax)
        }
        if (res?.anime?.entries?.length) {
          const initAnime: Record<string, boolean> = {}
          for (const e of res.anime.entries) initAnime[e.id] = true
          setSelectedAnimeIds(initAnime)
        } else {
          setSelectedAnimeIds({})
        }
      } catch {
        if (!cancelled) setMediaProbe(null)
      } finally {
        if (!cancelled) setMediaProbing(false)
      }
    }, 250)
    return () => {
      cancelled = true
      window.clearTimeout(t)
    }
  }, [mode, seriesName, mangaProvider])

  // Subscribe to live extraction & AI cleanup progress
  useEffect(() => {
    const offExtract = desk.on('loregate:wiki-progress', (ev: unknown) => {
      const p = ev as WikiExtractProgress
      if (!p || !p.jobId) return
      if (jobIdRef.current && p.jobId !== jobIdRef.current) return
      jobIdRef.current = p.jobId
      setProgress(p)
      if (p.recentFile) {
        setRecentFiles((prev) => [p.recentFile!, ...prev].slice(0, 60))
      }
      if (p.phase === 'done' || p.phase === 'stopped' || p.phase === 'error') {
        setActiveJobId(null)
        void refreshVaults()
        if (p.phase === 'done' && autoAiAfterExtract && p.vaultPath && aiAgentId) {
          void startAiCleanup(p.vaultPath)
        }
      } else {
        setActiveJobId(p.jobId)
      }
    })
    const offAi = desk.on('loregate:wiki-ai-progress', (ev: unknown) => {
      const p = ev as WikiAiProgress
      if (!p || !p.jobId) return
      if (aiJobRef.current && p.jobId !== aiJobRef.current) return
      aiJobRef.current = p.jobId
      setAiProgress(p)
      if (p.recentLog) {
        setAiLogs((prev) => [p.recentLog!, ...prev].slice(0, 50))
      }
      if (p.stage === 'done' || p.stage === 'stopped' || p.stage === 'error') {
        setAiJobId(null)
        void refreshVaults()
        if (openVault && p.vaultPath === openVault.path) {
          void (async () => {
            const secs = (await desk.call('loregate:wiki:files', openVault.path)) as VaultSectionFiles[]
            if (Array.isArray(secs)) setVaultSections(secs)
            if (selectedRelPath) void loadVaultFile(openVault.path, selectedRelPath)
          })()
        }
      } else {
        setAiJobId(p.jobId)
      }
    })
    return () => {
      offExtract()
      offAi()
    }
  }, [outputRoot, autoAiAfterExtract, aiAgentId, aiModel, selectedPoolAccountIds, allowWebSearch, openVault, selectedRelPath])

  const handleSearch = async (raw?: string, silentEmpty = false) => {
    const q = (raw ?? query).trim()
    if (!q) {
      setResults([])
      setSearchErr(null)
      return
    }
    if (raw !== undefined) setQuery(q)
    const seq = ++searchSeqRef.current
    setSearching(true)
    setSearchErr(null)
    try {
      const res = (await desk.call('loregate:wiki:discover', q)) as {
        ok: boolean
        results: DiscoveredWiki[]
        error?: string
      }
      if (seq !== searchSeqRef.current) return
      if (!res?.ok) {
        setSearchErr(res?.error || 'Could not search wikis.')
        setResults([])
      } else {
        setResults(res.results ?? [])
        if (!res.results?.length && !silentEmpty) {
          setSearchErr(`No MediaWiki site found for "${q}". Try pasting the wiki URL directly.`)
        }
      }
    } catch (e) {
      if (seq !== searchSeqRef.current) return
      setSearchErr(reason(e))
      setResults([])
    } finally {
      if (seq === searchSeqRef.current) setSearching(false)
    }
  }

  // Live debounced wiki discovery as you type (matches Loregate Anime Search UX)
  useEffect(() => {
    if (mode !== 'home') return
    const q = query.trim()
    if (!q) {
      searchSeqRef.current++
      setResults([])
      setSearchErr(null)
      setSearching(false)
      return
    }
    if (q.length < 3) return
    const t = window.setTimeout(() => {
      void handleSearch(q, true)
    }, 450)
    return () => window.clearTimeout(t)
  }, [query, mode])

  const handleInspectWiki = async (
    wiki: { apiUrl: string; sitename?: string; seriesName?: string },
    presetOverride?: WikiPreset,
  ) => {
    const nextPreset = presetOverride ?? preset
    setMode('extract')
    setScanLoading(true)
    setScanData(null)
    setMediaProbe(null)
    setNovelFrom(1)
    setNovelTo(30)
    setMangaFrom(1)
    setMangaTo(10)
    setProgress(null)
    setRecentFiles([])
    const cleanName = (wiki.seriesName || wiki.sitename || '')
      .replace(/\s+Wiki$/i, '')
      .trim()
    setSeriesName(cleanName || 'Series')
    try {
      const res = (await desk.call('loregate:wiki:scan', wiki.apiUrl, nextPreset)) as WikiScanResult
      setScanData(res)
      if (res?.ok) {
        const defaults: Record<string, boolean> = {}
        for (const s of res.sections) defaults[s.name] = s.defaultChecked
        setSelectedSections(defaults)
        if (!cleanName && res.sitename) {
          setSeriesName(res.sitename.replace(/\s+Wiki$/i, '').trim())
        }
      }
    } catch (e) {
      setScanData({
        ok: false,
        apiUrl: wiki.apiUrl,
        baseUrl: '',
        sitename: '',
        totalPages: 0,
        sections: [],
        error: reason(e),
      })
    } finally {
      setScanLoading(false)
    }
  }

  const handlePickOutputDir = async () => {
    try {
      const picked = (await desk.call('loregate:wiki:pick-dir')) as string | null
      if (picked) {
        setOutputRoot(picked)
        try {
          localStorage.setItem(OUTPUT_ROOT_STORAGE_KEY, picked)
        } catch {}
        void refreshVaults(picked)
      }
    } catch {}
  }

  const selectedPageCount = useMemo(() => {
    if (!scanData?.sections) return 0
    return scanData.sections.reduce((acc, s) => acc + (selectedSections[s.name] ? s.count : 0), 0)
  }, [scanData, selectedSections])

  const handleStartExtract = async () => {
    if (!scanData?.ok || activeJobId) return
    const chosen = scanData.sections.filter((s) => selectedSections[s.name]).map((s) => s.name)
    if (!chosen.length && !includeNovel && !includeSubtitles && !includeManga && !includePortraits) return
    const jobId = `wiki_${Date.now()}`
    jobIdRef.current = jobId
    setActiveJobId(jobId)
    setRecentFiles([])
    setProgress({
      jobId,
      seriesName: seriesName.trim() || scanData.sitename,
      phase: 'wiki',
      done: 0,
      total: selectedPageCount,
      skipped: 0,
      failed: 0,
      currentItem: 'Preparing extraction…',
      vaultPath: '',
    })
    await desk.call('loregate:wiki:start', {
      jobId,
      apiUrl: scanData.apiUrl,
      seriesName: seriesName.trim() || scanData.sitename,
      outputRoot: outputRoot || undefined,
      preset,
      selectedSections: chosen,
      includeImages,
      includeNovel,
      novelFrom,
      novelTo,
      includeSubtitles: preset === 'anime' || preset === 'game' ? includeSubtitles : false,
      selectedAnimeIds:
        includeSubtitles && mediaProbe?.anime?.entries?.length
          ? mediaProbe.anime.entries.filter((e) => selectedAnimeIds[e.id] !== false).map((e) => e.id)
          : undefined,
      includeManga: preset !== 'game' ? includeManga : false,
      mangaProvider,
      mangaIndexOnly,
      mangaFrom,
      mangaTo,
      includePortraits,
    })
  }

  const handleStopExtract = async () => {
    if (!activeJobId) return
    await desk.call('loregate:wiki:stop', activeJobId)
  }

  const openVaultReader = async (vault: LoregateVaultSummary) => {
    setOpenVault(vault)
    setMode('reader')
    setVaultQuery('')
    setSearchHits(null)
    setSelectedRelPath(null)
    setFileContent('')
    setDeleteMode(false)
    setSelectedDeleteSecs({})
    setConfirmDeleteOpen(false)
    try {
      const secs = (await desk.call('loregate:wiki:files', vault.path)) as VaultSectionFiles[]
      const list = Array.isArray(secs) ? secs : []
      setVaultSections(list)
      // Collapse all folders except the first one so huge vaults open at 0ms
      const initCollapsed: Record<string, boolean> = {}
      list.forEach((s, idx) => {
        if (idx > 0) initCollapsed[s.section] = true
      })
      setCollapsedSecs(initCollapsed)
      setExpandedLimits({})
      const firstFile = list?.[0]?.files?.[0]
      if (firstFile) {
        void loadVaultFile(vault.path, firstFile.relPath)
      }
    } catch {
      setVaultSections([])
    }
  }

  const loadVaultFile = async (vaultPath: string, relPath: string) => {
    setSelectedRelPath(relPath)
    setFileLoading(true)
    setMangaPages([])
    setFileContent('')
    try {
      if (relPath.startsWith('manga-dir:') || relPath.startsWith('image-dir:')) {
        const res = (await desk.call('loregate:wiki:manga-pages', vaultPath, relPath)) as {
          ok: boolean
          pages?: { name: string; dataUrl: string }[]
        }
        setMangaPages(res?.ok && Array.isArray(res.pages) ? res.pages : [])
      } else {
        const res = (await desk.call('loregate:wiki:read', vaultPath, relPath)) as {
          ok: boolean
          content?: string
        }
        setFileContent(res?.ok && res.content ? res.content : '')
      }
    } catch {
      setFileContent('')
      setMangaPages([])
    } finally {
      setFileLoading(false)
    }
  }

  const handleImportEpub = async () => {
    if (!openVault) return
    setEpubStatus('Importing…')
    try {
      const res = (await desk.call('loregate:wiki:import-epub', openVault.path)) as {
        ok: boolean
        imported: number
        canceled?: boolean
        error?: string
      }
      if (res?.canceled) {
        setEpubStatus(null)
        return
      }
      if (res?.ok) {
        setEpubStatus(`Imported ${res.imported} chapters`)
        const secs = (await desk.call('loregate:wiki:files', openVault.path)) as VaultSectionFiles[]
        setVaultSections(Array.isArray(secs) ? secs : [])
        window.setTimeout(() => setEpubStatus(null), 3000)
      } else {
        setEpubStatus(res?.error || 'EPUB import failed')
      }
    } catch (e) {
      setEpubStatus(reason(e))
    }
  }

  // Full-text search inside open vault (debounced)
  useEffect(() => {
    if (!openVault) return
    const q = vaultQuery.trim()
    if (!q) {
      setSearchHits(null)
      return
    }
    const t = window.setTimeout(async () => {
      try {
        const hits = (await desk.call('loregate:wiki:search', openVault.path, q, 30)) as VaultSearchHit[]
        setSearchHits(Array.isArray(hits) ? hits : [])
      } catch {
        setSearchHits([])
      }
    }, 220)
    return () => window.clearTimeout(t)
  }, [vaultQuery, openVault])

  useEffect(() => {
    if (!confirmDeleteOpen && !pendingDeleteVault) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (confirmDeleteOpen && !deletingSecs) {
        setConfirmDeleteOpen(false)
        setDeleteErr(null)
      }
      if (pendingDeleteVault && !deletingVault) {
        setPendingDeleteVault(null)
        setDeleteErr(null)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [confirmDeleteOpen, deletingSecs, pendingDeleteVault, deletingVault])

  const handleConfirmDeleteVault = async () => {
    if (!pendingDeleteVault || deletingVault) return
    setDeletingVault(true)
    setDeleteErr(null)
    try {
      const targetPath = pendingDeleteVault.path
      const res = (await desk.call('loregate:wiki:delete-vault', targetPath, outputRoot || undefined)) as
        | { ok?: boolean; error?: string }
        | undefined
      if (res && res.ok === false) {
        setDeleteErr(res.error || 'Could not delete vault.')
        return
      }
      if (openVault?.path === targetPath) {
        setOpenVault(null)
        setVaultSections([])
        setSelectedRelPath(null)
        setFileContent('')
      }
      setPendingDeleteVault(null)
      await refreshVaults()
    } catch (e) {
      setDeleteErr(reason(e) || 'Could not delete vault.')
    } finally {
      setDeletingVault(false)
    }
  }

  const handleConfirmDeleteSections = async () => {
    if (!openVault || deletingSecs) return
    const chosen = vaultSections.filter((s) => selectedDeleteSecs[s.section]).map((s) => s.section)
    if (chosen.length === 0) {
      setConfirmDeleteOpen(false)
      setDeleteMode(false)
      setDeleteErr(null)
      return
    }
    setDeletingSecs(true)
    setDeleteErr(null)
    try {
      const res = (await desk.call('loregate:wiki:delete-sections', openVault.path, chosen)) as
        | { ok?: boolean; error?: string }
        | undefined
      if (res && res.ok === false) {
        setDeleteErr(res.error || 'Could not delete selected categories.')
        return
      }
      const secs = (await desk.call('loregate:wiki:files', openVault.path)) as VaultSectionFiles[]
      const nextSecs = Array.isArray(secs) ? secs : []
      setVaultSections(nextSecs)
      const totalFiles = nextSecs.reduce((acc, s) => acc + s.files.length, 0)
      setOpenVault((prev) => (prev ? { ...prev, totalFiles } : prev))
      const stillExists =
        selectedRelPath && nextSecs.some((s) => s.files.some((f) => f.relPath === selectedRelPath))
      if (!stillExists) {
        const firstFile = nextSecs[0]?.files[0]
        if (firstFile) {
          void loadVaultFile(openVault.path, firstFile.relPath)
        } else {
          setSelectedRelPath(null)
          setFileContent('')
          setMangaPages([])
        }
      }
      setConfirmDeleteOpen(false)
      setDeleteMode(false)
      setSelectedDeleteSecs({})
      setDeleteErr(null)
      void refreshVaults()
    } catch (e) {
      setDeleteErr(reason(e) || 'Could not delete selected categories.')
    } finally {
      setDeletingSecs(false)
    }
  }

  // -------------------------------------------------------------------------
  // STATE C: 2-Pane Vault Reader
  // -------------------------------------------------------------------------
  if (mode === 'reader' && openVault) {
    const selectedDeleteList = vaultSections.filter((s) => selectedDeleteSecs[s.section])
    const selectedDeleteCount = selectedDeleteList.length
    const selectedDeleteFilesTotal = selectedDeleteList.reduce((acc, s) => acc + s.files.length, 0)

    return (
      <div className="lg-wiki-root reader">
        <div className="lg-wiki-topbar lg-wiki-topbar-reader">
          <div className="lg-wiki-topbar-left">
            <button
              type="button"
              className="lg-wiki-back-btn"
              onClick={() => {
                setDeleteMode(false)
                setSelectedDeleteSecs({})
                setConfirmDeleteOpen(false)
                setMode('home')
                void refreshVaults()
              }}
            >
              <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path d="M10.25 3.25L5.5 8l4.75 4.75" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              <span>Wiki</span>
            </button>
            <span className="lg-wiki-sep">/</span>
            <h2 className="lg-wiki-title">{openVault.name}</h2>
            <span className="lg-wiki-meta">{openVault.totalFiles} files</span>
          </div>
          <div className="lg-wiki-topbar-actions">
            <div className="lg-wiki-topbar-group">
              <button
                type="button"
                className={`lg-wiki-textbtn${aiPanelOpen || aiJobId ? ' strong' : ''}`}
                onClick={() => setAiPanelOpen((v) => !v)}
              >
                {aiJobId ? 'AI Running…' : 'AI Cleanup'}
              </button>
              <button
                type="button"
                className="lg-wiki-textbtn"
                onClick={() => void openVaultWorker(openVault.path)}
                title="Open persistent Worker chat for this vault"
              >
                Open in Workers →
              </button>
            </div>
            <div className="lg-wiki-topbar-group right">
              {epubStatus && <span className="lg-wiki-meta">{epubStatus}</span>}
              <button
                type="button"
                className="lg-wiki-textbtn"
                onClick={() => void handleImportEpub()}
              >
                Import .epub
              </button>
              {fileContent && (
                <button
                  type="button"
                  className="lg-wiki-textbtn"
                  onClick={() => {
                    void navigator.clipboard?.writeText(fileContent)
                    setCopied(true)
                    window.setTimeout(() => setCopied(false), 1500)
                  }}
                >
                  {copied ? 'Copied' : 'Copy Markdown'}
                </button>
              )}
              <button
                type="button"
                className="lg-wiki-textbtn"
                onClick={() => void desk.call('loregate:wiki:open-dir', openVault.path)}
              >
                Open Folder
              </button>
              {openVault.wikiUrl && (
                <button
                  type="button"
                  className="lg-wiki-textbtn strong"
                  onClick={() =>
                    void handleInspectWiki({
                      apiUrl: openVault.wikiUrl!,
                      sitename: openVault.sitename,
                      seriesName: openVault.name,
                    })
                  }
                >
                  Sync
                </button>
              )}
            </div>
          </div>
        </div>

        {aiPanelOpen && (
          <div className="lg-wiki-ai-bar">
            <div className="lg-wiki-ai-controls">
              <WikiDropdown
                ariaLabel="AI Provider"
                value={aiAgentId}
                disabled={Boolean(aiJobId) || usableAgents.length === 0}
                placeholder="No connected provider"
                maxWidth={180}
                options={usableAgents.map((a) => ({ value: a.id, label: a.short }))}
                onChange={setAiAgentId}
              />

              <WikiDropdown
                ariaLabel="AI Model"
                value={aiModel}
                disabled={Boolean(aiJobId) || aiModels.length === 0}
                placeholder="Select model"
                maxWidth={270}
                options={aiModels.map((m) => ({ value: m, label: m }))}
                onChange={setAiModel}
              />

              {isPooledAgent && poolAccounts.length > 0 && (
                <WikiAccountsDropdown
                  accounts={poolAccounts}
                  selectedIds={selectedPoolAccountIds}
                  onChange={setSelectedPoolAccountIds}
                  disabled={Boolean(aiJobId)}
                  liveStatuses={aiProgress?.accountStatuses}
                />
              )}

              <WikiDropdown
                ariaLabel="Target Section"
                value={aiTargetSection}
                disabled={Boolean(aiJobId)}
                maxWidth={220}
                options={[
                  { value: 'ALL', label: 'All Wiki Sections' },
                  ...vaultSections
                    .filter((s) => !['Images', 'Manga', 'Subtitles', 'Novel'].includes(s.section))
                    .map((s) => ({ value: s.section, label: `${s.section} (${s.files.length})` })),
                ]}
                onChange={setAiTargetSection}
              />

              <label className="lg-wiki-inline-check">
                <input
                  type="checkbox"
                  checked={allowWebSearch}
                  disabled={Boolean(aiJobId)}
                  onChange={(e) => setAllowWebSearch(e.target.checked)}
                />
                <span>Web search</span>
              </label>

              <label
                className="lg-wiki-inline-check"
                title="Off by default: AI only reads Wiki/ files and skips Novel/Manga/Subtitles"
              >
                <input
                  type="checkbox"
                  checked={includeCompanionText}
                  disabled={Boolean(aiJobId)}
                  onChange={(e) => setIncludeCompanionText(e.target.checked)}
                />
                <span>Cross-check Novel / Subtitles</span>
              </label>

              <label
                className="lg-wiki-inline-check"
                title="Re-normalize files even if already formatted against the current schema"
              >
                <input
                  type="checkbox"
                  checked={forceRerun}
                  disabled={Boolean(aiJobId)}
                  onChange={(e) => setForceRerun(e.target.checked)}
                />
                <span>Force re-run</span>
              </label>

              {aiJobId ? (
                <button type="button" className="btn ghost small" onClick={() => void stopAiCleanup()}>
                  Stop
                </button>
              ) : (
                <button
                  type="button"
                  className="btn solid small"
                  disabled={!aiAgentId}
                  onClick={() =>
                    void startAiCleanup(
                      openVault.path,
                      aiTargetSection === 'ALL' ? undefined : [aiTargetSection],
                    )
                  }
                >
                  Run 3-Stage AI Cleanup
                </button>
              )}
            </div>

            {aiProgress && (
              <div className="lg-wiki-prog" style={{ marginTop: 10 }}>
                <div className="lg-wiki-prog-meta" style={{ marginBottom: 4 }}>
                  <span style={{ color: 'var(--ink)', fontWeight: 500 }}>
                    {aiStageLabel(aiProgress)} · {aiPct(aiProgress)}%
                  </span>
                  <span className="lg-wiki-prog-stats">
                    {aiProgress.totalWorkers && aiProgress.stage === 'normalize'
                      ? `${aiProgress.totalWorkers}w`
                      : ''}
                    {aiProgress.accountsTotal && aiProgress.accountsTotal >= 2 && aiProgress.stage === 'normalize' && (
                      <>
                        {aiProgress.totalWorkers ? ' · ' : ''}
                        <button
                          type="button"
                          className="lg-wiki-accts-btn"
                          title="Click to inspect live per-account status"
                          onClick={() => setAcctStatusOpen((v) => !v)}
                        >
                          {aiProgress.accountsActive ?? aiProgress.accountsTotal}/{aiProgress.accountsTotal} accts ▾
                        </button>
                      </>
                    )}
                    {aiProgress.total > 0
                      ? `${(aiProgress.totalWorkers || (aiProgress.accountsTotal && aiProgress.accountsTotal >= 2)) && aiProgress.stage === 'normalize' ? ' · ' : ''}${aiProgress.done} / ${aiProgress.total}`
                      : ''}
                    {aiProgress.skipped ? ` · ${aiProgress.skipped} skipped` : ''}
                    {aiProgress.failed ? ` · ${aiProgress.failed} failed` : ''}
                    {aiProgress.etaSeconds && aiProgress.stage === 'normalize'
                      ? ` · ~${fmtDuration(aiProgress.etaSeconds)} left`
                      : ''}
                  </span>
                </div>
                {acctStatusOpen && aiProgress.accountStatuses && aiProgress.accountStatuses.length > 0 && (
                  <div className="lg-wiki-acct-live-panel">
                    {aiProgress.accountStatuses.map((st) => {
                      const resetTxt = fmtAccountReset(st.untilMs)
                      return (
                        <div key={st.id} className="lg-wiki-acct-live-row">
                          <span className="lg-wiki-acct-email-row">
                            <span className={`lg-wiki-acct-dot ${st.state}`} />
                            <span className="lg-wiki-acct-live-email">{st.email}</span>
                          </span>
                          <span className="lg-wiki-acct-live-state">
                            {st.state === 'active'
                              ? 'Active'
                              : st.state === 'cooldown'
                                ? `Cooldown${resetTxt ? ` (${resetTxt})` : ''}`
                                : `Drained${resetTxt ? ` (${resetTxt})` : ''}`}
                            {st.batchesDone ? ` · ${st.batchesDone} batches` : ''}
                          </span>
                        </div>
                      )
                    })}
                  </div>
                )}
                <div className="lg-wiki-prog-bar">
                  <div style={{ width: `${aiPct(aiProgress)}%` }} />
                </div>
                <div className="lg-wiki-prog-meta">
                  <span>{aiProgress.currentItem}</span>
                </div>
              </div>
            )}
          </div>
        )}

        <div className="lg-wiki-reader-split">
          <aside className="lg-wiki-tree">
            <div className="lg-wiki-tree-search">
              <IconSearch />
              <input
                type="text"
                value={vaultQuery}
                onChange={(e) => setVaultQuery(e.target.value)}
                placeholder="Search vault…"
                aria-label="Search vault files"
              />
            </div>

            <div className="lg-wiki-tree-scroll">
              {searchHits !== null ? (
                searchHits.length === 0 ? (
                  <div className="lg-wiki-empty-note">No matches for &quot;{vaultQuery.trim()}&quot;</div>
                ) : (
                  <div className="lg-wiki-hit-list">
                    {searchHits.map((hit) => (
                      <button
                        key={hit.relPath}
                        type="button"
                        className={`lg-wiki-hit${selectedRelPath === hit.relPath ? ' on' : ''}`}
                        onClick={() => void loadVaultFile(openVault.path, hit.relPath)}
                      >
                        <div className="lg-wiki-hit-name">{hit.name}</div>
                        <div className="lg-wiki-hit-sec">{hit.section}</div>
                        <div className="lg-wiki-hit-snip">{hit.snippet}</div>
                      </button>
                    ))}
                  </div>
                )
              ) : (
                vaultSections.map((sec) => {
                  const closed = Boolean(collapsedSecs[sec.section])
                  const isDelChecked = Boolean(selectedDeleteSecs[sec.section])
                  return (
                    <div key={sec.section} className="lg-wiki-folder">
                      <button
                        type="button"
                        className={`lg-wiki-folder-head${deleteMode ? ' del-mode' : ''}${isDelChecked ? ' del-selected' : ''}`}
                        onClick={() => {
                          if (deleteMode) {
                            setSelectedDeleteSecs((p) => ({ ...p, [sec.section]: !p[sec.section] }))
                          } else {
                            setCollapsedSecs((p) => ({ ...p, [sec.section]: !p[sec.section] }))
                          }
                        }}
                      >
                        <span className="lg-wiki-caret">{closed ? '▸' : '▾'}</span>
                        <span className="lg-wiki-folder-name">{sec.section}</span>
                        <span className="lg-wiki-folder-count">{sec.files.length}</span>
                        {deleteMode && (
                          <span
                            className={`lg-wiki-del-tick${isDelChecked ? ' checked' : ''}`}
                            aria-hidden="true"
                          >
                            {isDelChecked && (
                              <svg width="10" height="10" viewBox="0 0 12 12" fill="none">
                                <path
                                  d="M2.2 6.3L4.8 8.9L9.8 3.3"
                                  stroke="currentColor"
                                  strokeWidth="1.9"
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                />
                              </svg>
                            )}
                          </span>
                        )}
                      </button>
                      {!closed && (
                        <div className="lg-wiki-folder-files">
                          {sec.files.slice(0, expandedLimits[sec.section] ?? 60).map((f) => (
                            <button
                              key={f.relPath}
                              type="button"
                              className={`lg-wiki-file-btn${selectedRelPath === f.relPath ? ' on' : ''}`}
                              onClick={() => void loadVaultFile(openVault.path, f.relPath)}
                              title={f.name}
                            >
                              {f.name.replace(/\.(md|txt)$/i, '')}
                            </button>
                          ))}
                          {sec.files.length > (expandedLimits[sec.section] ?? 60) && (
                            <button
                              type="button"
                              className="lg-wiki-textbtn"
                              style={{ padding: '4px 6px', fontSize: 11.5, textAlign: 'left' }}
                              onClick={() =>
                                setExpandedLimits((p) => ({
                                  ...p,
                                  [sec.section]: (p[sec.section] ?? 60) + 100,
                                }))
                              }
                            >
                              Show more ({sec.files.length - (expandedLimits[sec.section] ?? 60)} left)…
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  )
                })
              )}
            </div>

            {vaultSections.length > 0 && (
              <div className="lg-wiki-del-footer">
                <button
                  type="button"
                  className={`lg-wiki-del-bar${deleteMode ? ' active' : ''}`}
                  onClick={() => {
                    if (!deleteMode) {
                      setDeleteMode(true)
                      setSelectedDeleteSecs({})
                    } else if (selectedDeleteCount > 0) {
                      setConfirmDeleteOpen(true)
                    } else {
                      setDeleteMode(false)
                      setSelectedDeleteSecs({})
                    }
                  }}
                >
                  <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                    <path
                      d="M2.5 4.25h11M6.25 2.5h3.5M4.25 4.25l.65 8.6a1.2 1.2 0 0 0 1.2 1.15h3.8a1.2 1.2 0 0 0 1.2-1.15l.65-8.6M6.75 7v4.25M9.25 7v4.25"
                      stroke="currentColor"
                      strokeWidth="1.35"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                  <span>
                    {deleteMode
                      ? selectedDeleteCount > 0
                        ? `Delete (${selectedDeleteCount})`
                        : 'Delete'
                      : 'Delete'}
                  </span>
                </button>
                {deleteMode && selectedDeleteCount > 0 && (
                  <button
                    type="button"
                    className="lg-wiki-del-cancel"
                    title="Cancel selection"
                    onClick={() => {
                      setDeleteMode(false)
                      setSelectedDeleteSecs({})
                    }}
                  >
                    Cancel
                  </button>
                )}
              </div>
            )}
          </aside>

          <article className="lg-wiki-doc">
            {fileLoading ? (
              <div className="lg-wiki-empty-note">Loading…</div>
            ) : !selectedRelPath ? (
              <div className="lg-wiki-empty-note">Select a page from the left to read it.</div>
            ) : selectedRelPath.startsWith('image-dir:') ? (
              <div className="lg-wiki-img-grid">
                {mangaPages.length === 0 ? (
                  <div className="lg-wiki-empty-note">No images in this folder.</div>
                ) : (
                  mangaPages.map((pg) => (
                    <figure key={pg.name} className="lg-wiki-img-tile">
                      <img src={pg.dataUrl} alt={pg.name} loading="lazy" />
                      <figcaption>{pg.name}</figcaption>
                    </figure>
                  ))
                )}
              </div>
            ) : selectedRelPath.startsWith('manga-dir:') ? (
              <div className="lg-wiki-manga-strip">
                {mangaPages.length === 0 ? (
                  <div className="lg-wiki-empty-note">No images in this chapter folder.</div>
                ) : (
                  mangaPages.map((pg) => (
                    <img key={pg.name} src={pg.dataUrl} alt={pg.name} loading="lazy" />
                  ))
                )}
              </div>
            ) : selectedRelPath.endsWith('.txt') ? (
              <pre className="lg-wiki-pre">{fileContent}</pre>
            ) : (
              <div className="lg-wiki-prose">{renderedDoc}</div>
            )}
          </article>
        </div>

        {confirmDeleteOpen && (
          <div
            className="lg-wiki-modal-scrim"
            role="dialog"
            aria-modal="true"
            aria-labelledby="lg-wiki-del-modal-title"
            onClick={(e) => {
              if (e.target === e.currentTarget && !deletingSecs) setConfirmDeleteOpen(false)
            }}
          >
            <div className="lg-wiki-modal">
              <h3 id="lg-wiki-del-modal-title" className="lg-wiki-modal-title">
                Delete {selectedDeleteCount} {selectedDeleteCount === 1 ? 'category' : 'categories'}?
              </h3>
              <p className="lg-wiki-modal-sub">
                This will permanently remove {selectedDeleteFilesTotal.toLocaleString()}{' '}
                {selectedDeleteFilesTotal === 1 ? 'file' : 'files'} from disk inside this vault.
              </p>
              <div className="lg-wiki-modal-list">
                {selectedDeleteList.map((sec) => (
                  <div key={sec.section} className="lg-wiki-modal-row">
                    <span className="lg-wiki-modal-row-name">{sec.section}</span>
                    <span className="lg-wiki-modal-row-count">{sec.files.length}</span>
                  </div>
                ))}
              </div>
              {deleteErr && <div className="lg-wiki-err">{deleteErr}</div>}
              <div className="lg-wiki-modal-actions">
                <button
                  type="button"
                  className="lg-wiki-modal-btn"
                  disabled={deletingSecs}
                  onClick={() => {
                    setConfirmDeleteOpen(false)
                    setDeleteErr(null)
                  }}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="lg-wiki-modal-btn danger"
                  disabled={deletingSecs}
                  onClick={() => void handleConfirmDeleteSections()}
                >
                  {deletingSecs ? 'Deleting…' : 'Delete'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    )
  }

  // -------------------------------------------------------------------------
  // STATE B: Pre-Scan & Live Extractor
  // -------------------------------------------------------------------------
  if (mode === 'extract') {
    const pct =
      progress && progress.total > 0
        ? Math.min(100, Math.round((progress.done / progress.total) * 100))
        : 0

    return (
      <div className="lg-wiki-root">
        <div className="lg-wiki-topbar">
          <div className="lg-wiki-topbar-left">
            <button
              type="button"
              className="lg-wiki-back-btn"
              onClick={() => {
                setMode('home')
                void refreshVaults()
              }}
            >
              <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path d="M10.25 3.25L5.5 8l4.75 4.75" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              <span>Wiki</span>
            </button>
            <span className="lg-wiki-sep">/</span>
            <h2 className="lg-wiki-title">{seriesName || scanData?.sitename || 'Scanning…'}</h2>
            {scanData?.baseUrl && (
              <span className="lg-wiki-meta">{scanData.baseUrl.replace(/^https?:\/\//, '')}</span>
            )}
          </div>
          <div className="lg-wiki-topbar-right">
            <button
              type="button"
              className="lg-wiki-textbtn"
              onClick={handlePickOutputDir}
              title={outputRoot}
            >
              Output: {outputRoot ? outputRoot.split('/').slice(-2).join('/') : 'Default'}
            </button>
          </div>
        </div>

        <div className="lg-wiki-preset-bar" role="tablist" aria-label="Media Preset">
          {(
            [
              ['anime', 'Anime'],
              ['manga', 'Manga'],
              ['novel', 'Light / Web Novel'],
              ['game', 'Game'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={preset === id}
              disabled={Boolean(activeJobId)}
              className={`lg-wiki-preset-btn${preset === id ? ' on' : ''}`}
              onClick={() => {
                setPreset(id)
                if (scanData?.apiUrl) {
                  void handleInspectWiki(
                    { apiUrl: scanData.apiUrl, sitename: scanData.sitename, seriesName },
                    id,
                  )
                }
              }}
            >
              {label}
            </button>
          ))}
        </div>

        {scanLoading ? (
          <div className="lg-wiki-empty-note" style={{ padding: '32px 0' }}>
            Indexing wiki pages and categories…
          </div>
        ) : !scanData?.ok ? (
          <div className="lg-wiki-err">{scanData?.error || 'Could not scan this wiki.'}</div>
        ) : (
          <div className="lg-wiki-extract-grid">
            {/* Left Column: Discovered Categories + Extras Checklist */}
            <div className="lg-wiki-checklist">
              <div className="lg-wiki-subhead">
                <span>Wiki Categories</span>
                <span className="lg-wiki-meta">{scanData.totalPages} pages</span>
              </div>

              <div className="lg-wiki-check-rows">
                {scanData.sections.map((sec) => (
                  <label key={sec.name} className="lg-wiki-check-row">
                    <input
                      type="checkbox"
                      checked={Boolean(selectedSections[sec.name])}
                      disabled={Boolean(activeJobId)}
                      onChange={(e) =>
                        setSelectedSections((p) => ({ ...p, [sec.name]: e.target.checked }))
                      }
                    />
                    <span className="lg-wiki-check-name">{sec.name.replace(/-/g, ' ')}</span>
                    <span className="lg-wiki-check-count">{sec.count}</span>
                  </label>
                ))}
              </div>

              <div className="lg-wiki-subhead" style={{ marginTop: 22 }}>
                <span>Companion Extras</span>
              </div>

              <div className="lg-wiki-check-rows">
                <label className="lg-wiki-check-row">
                  <input
                    type="checkbox"
                    checked={includeImages}
                    disabled={Boolean(activeJobId)}
                    onChange={(e) => setIncludeImages(e.target.checked)}
                  />
                  <span className="lg-wiki-check-name">
                    {preset === 'game' ? 'Illustrations & Gallery Images (full-res)' : 'Wiki & Gallery Images (full-res)'}
                  </span>
                </label>

                <label className="lg-wiki-check-row">
                  <input
                    type="checkbox"
                    checked={includeNovel}
                    disabled={Boolean(activeJobId)}
                    onChange={(e) => {
                      const next = e.target.checked
                      setIncludeNovel(next)
                      if (next && mediaProbe?.novel?.found && mediaProbe.novel.chapters > 0 && novelTo === 30) {
                        setNovelTo(mediaProbe.novel.chapters)
                      }
                    }}
                  />
                  <span className="lg-wiki-check-name">Light / Web Novel (NovelFire)</span>
                  <span className="lg-wiki-check-count">
                    {mediaProbing
                      ? '…'
                      : mediaProbe?.novel?.found
                        ? `${mediaProbe.novel.chapters.toLocaleString()} ch`
                        : mediaProbe
                          ? 'none'
                          : ''}
                  </span>
                </label>
                {includeNovel && (
                  <>
                    {mediaProbe?.novel?.found && mediaProbe.novel.title && (
                      <div className="lg-wiki-range-row" style={{ borderBottom: 'none', paddingBottom: 2, color: 'var(--muted)' }}>
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={mediaProbe.novel.title}>
                          Matched: {mediaProbe.novel.title}
                        </span>
                      </div>
                    )}
                    <div className="lg-wiki-range-row">
                      <span>Ch</span>
                      <input
                        type="number"
                        min={1}
                        value={novelFrom}
                        disabled={Boolean(activeJobId)}
                        onChange={(e) => setNovelFrom(Math.max(1, Number(e.target.value) || 1))}
                      />
                      <span>to</span>
                      <input
                        type="number"
                        min={novelFrom}
                        value={novelTo}
                        disabled={Boolean(activeJobId)}
                        onChange={(e) => setNovelTo(Math.max(novelFrom, Number(e.target.value) || novelFrom))}
                      />
                      {mediaProbe?.novel?.found && mediaProbe.novel.chapters > 0 && (
                        <button
                          type="button"
                          className={`lg-wiki-all-btn${novelFrom === 1 && novelTo === mediaProbe.novel.chapters ? ' on' : ''}`}
                          disabled={Boolean(activeJobId)}
                          onClick={() => {
                            setNovelFrom(1)
                            setNovelTo(mediaProbe.novel.chapters)
                          }}
                        >
                          All ({mediaProbe.novel.chapters.toLocaleString()})
                        </button>
                      )}
                    </div>
                  </>
                )}

                {preset !== 'game' && (
                  <>
                    <label className="lg-wiki-check-row">
                      <input
                        type="checkbox"
                        checked={includeManga}
                        disabled={Boolean(activeJobId)}
                        onChange={(e) => {
                          const next = e.target.checked
                          setIncludeManga(next)
                          const mMin = Math.max(1, mediaProbe?.manga?.minChapter || 1)
                          const mMax = mediaProbe?.manga?.maxChapter || mediaProbe?.manga?.chapters || 0
                          if (next && mediaProbe?.manga?.found && mMax > 0 && mangaTo === 10) {
                            setMangaFrom(mMin)
                            setMangaTo(mMax)
                          }
                        }}
                      />
                      <span className="lg-wiki-check-name">
                        Manga Chapters
                        {mediaProbe?.manga?.provider ? ` (${MANGA_PROVIDER_LABELS[mediaProbe.manga.provider]})` : ''}
                      </span>
                      <span className="lg-wiki-check-count">
                        {mediaProbing
                          ? '…'
                          : mediaProbe?.manga?.found
                            ? mediaProbe.manga.chapters < (mediaProbe.manga.maxChapter || 0) * 0.8
                              ? `${mediaProbe.manga.chapters.toLocaleString()} avail (#${mediaProbe.manga.minChapter || 1}–${mediaProbe.manga.maxChapter})`
                              : `${mediaProbe.manga.chapters.toLocaleString()} ch`
                            : mediaProbe
                              ? 'none'
                              : ''}
                      </span>
                    </label>
                    {includeManga && (
                      <>
                        {mediaProbe?.manga?.found && mediaProbe.manga.title && (
                          <div className="lg-wiki-range-row" style={{ borderBottom: 'none', paddingBottom: 2, color: 'var(--muted)' }}>
                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={mediaProbe.manga.title}>
                              Matched: {mediaProbe.manga.title}
                            </span>
                          </div>
                        )}
                        <div className="lg-wiki-range-row" style={{ borderBottom: mangaIndexOnly ? undefined : 'none', paddingBottom: mangaIndexOnly ? 10 : 4 }}>
                          <span>Host</span>
                          <WikiDropdown
                            ariaLabel="Manga Provider"
                            value={mangaProvider}
                            disabled={Boolean(activeJobId)}
                            maxWidth={155}
                            options={[
                              { value: 'auto', label: 'Auto (Best)' },
                              { value: 'weebcentral', label: 'WeebCentral' },
                              { value: 'mangapill', label: 'MangaPill' },
                              { value: 'mangadex', label: 'MangaDex' },
                            ]}
                            onChange={(v) => setMangaProvider(v as MangaProvider)}
                          />
                          <label className="lg-wiki-inline-check" style={{ marginLeft: 'auto', fontSize: 11.5 }}>
                            <input
                              type="checkbox"
                              checked={mangaIndexOnly}
                              disabled={Boolean(activeJobId)}
                              onChange={(e) => setMangaIndexOnly(e.target.checked)}
                            />
                            <span>Index only</span>
                          </label>
                        </div>
                        {!mangaIndexOnly && (
                          <div className="lg-wiki-range-row">
                            <span>Ch</span>
                            <input
                              type="number"
                              min={1}
                              value={mangaFrom}
                              disabled={Boolean(activeJobId)}
                              onChange={(e) => setMangaFrom(Math.max(1, Number(e.target.value) || 1))}
                            />
                            <span>to</span>
                            <input
                              type="number"
                              min={mangaFrom}
                              value={mangaTo}
                              disabled={Boolean(activeJobId)}
                              onChange={(e) => setMangaTo(Math.max(mangaFrom, Number(e.target.value) || mangaFrom))}
                            />
                            {mediaProbe?.manga?.found && (mediaProbe.manga.maxChapter || mediaProbe.manga.chapters) > 0 && (() => {
                              const mMin = Math.max(1, mediaProbe.manga.minChapter || 1)
                              const mMax = mediaProbe.manga.maxChapter || mediaProbe.manga.chapters
                              return (
                                <button
                                  type="button"
                                  className={`lg-wiki-all-btn${mangaFrom === mMin && mangaTo === mMax ? ' on' : ''}`}
                                  disabled={Boolean(activeJobId)}
                                  onClick={() => {
                                    setMangaFrom(mMin)
                                    setMangaTo(mMax)
                                  }}
                                >
                                  All ({mediaProbe.manga.chapters.toLocaleString()})
                                </button>
                              )
                            })()}
                          </div>
                        )}
                      </>
                    )}
                  </>
                )}

                {(preset === 'anime' || preset === 'game') && (() => {
                  const entries = mediaProbe?.anime?.entries ?? []
                  const selCount = entries.reduce((acc, e) => acc + (selectedAnimeIds[e.id] !== false ? e.episodes : 0), 0)
                  const allSelected = entries.length > 0 && entries.every((e) => selectedAnimeIds[e.id] !== false)
                  return (
                    <>
                      <label className="lg-wiki-check-row">
                        <input
                          type="checkbox"
                          checked={includeSubtitles}
                          disabled={Boolean(activeJobId)}
                          onChange={(e) => setIncludeSubtitles(e.target.checked)}
                        />
                        <span className="lg-wiki-check-name">Episode Subtitles (.txt)</span>
                        <span className="lg-wiki-check-count">
                          {mediaProbing
                            ? '…'
                            : entries.length > 0
                              ? `${selCount} eps (${entries.length})`
                              : mediaProbe
                                ? 'none'
                                : ''}
                        </span>
                      </label>
                      {includeSubtitles && entries.length > 0 && (
                        <div className="lg-wiki-seasons">
                          <div className="lg-wiki-seasons-head">
                            <span>Seasons &amp; Movies</span>
                            <button
                              type="button"
                              className="lg-wiki-all-btn on"
                              disabled={Boolean(activeJobId)}
                              onClick={() => {
                                const next: Record<string, boolean> = {}
                                for (const e of entries) next[e.id] = !allSelected
                                setSelectedAnimeIds(next)
                              }}
                            >
                              {allSelected ? 'None' : `All (${mediaProbe?.anime?.totalEpisodes || selCount})`}
                            </button>
                          </div>
                          {entries.map((ent) => (
                            <label key={ent.id} className="lg-wiki-season-row">
                              <input
                                type="checkbox"
                                checked={selectedAnimeIds[ent.id] !== false}
                                disabled={Boolean(activeJobId)}
                                onChange={(e) =>
                                  setSelectedAnimeIds((prev) => ({ ...prev, [ent.id]: e.target.checked }))
                                }
                              />
                              <span className="lg-wiki-season-title" title={ent.title}>
                                {ent.title}
                              </span>
                              <span className="lg-wiki-season-meta">
                                {ent.type !== 'TV' ? `${ent.type} · ` : ''}
                                {ent.episodes} ep{ent.episodes === 1 ? '' : 's'}
                              </span>
                            </label>
                          ))}
                        </div>
                      )}
                    </>
                  )
                })()}

                <label className="lg-wiki-check-row">
                  <input
                    type="checkbox"
                    checked={includePortraits}
                    disabled={Boolean(activeJobId)}
                    onChange={(e) => setIncludePortraits(e.target.checked)}
                  />
                  <span className="lg-wiki-check-name">Character Portraits</span>
                </label>
              </div>
            </div>

            {/* Right Column: Action + Slim Progress + Live Activity */}
            <div className="lg-wiki-runner">
              <div className="lg-wiki-runner-head">
                <div className="lg-wiki-series-input-wrap">
                  <label htmlFor="lg-series-name">Folder Name</label>
                  <input
                    id="lg-series-name"
                    type="text"
                    value={seriesName}
                    disabled={Boolean(activeJobId)}
                    onChange={(e) => setSeriesName(e.target.value)}
                  />
                </div>

                {activeJobId ? (
                  <button
                    type="button"
                    className="btn ghost"
                    onClick={() => void handleStopExtract()}
                  >
                    Stop
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn solid"
                    disabled={selectedPageCount === 0 && !includeNovel && !includeSubtitles && !includeManga && !includePortraits}
                    onClick={() => void handleStartExtract()}
                  >
                    Extract ({selectedPageCount} pages)
                  </button>
                )}
              </div>

              {progress && (
                <div className="lg-wiki-prog">
                  <div className="lg-wiki-prog-bar">
                    <div style={{ width: `${progress.phase === 'done' ? 100 : pct}%` }} />
                  </div>
                  <div className="lg-wiki-prog-meta">
                    <span>
                      {progress.phase === 'done'
                        ? `Done · ${progress.done} processed (${progress.skipped} unchanged${progress.failed ? `, ${progress.failed} failed` : ''})`
                        : progress.phase === 'stopped'
                          ? `Stopped at ${progress.done} / ${progress.total}`
                          : progress.phase === 'error'
                            ? `Error: ${progress.error}`
                            : `${progress.currentItem} · ${progress.done} / ${progress.total}`}
                    </span>
                    {progress.vaultPath && (progress.phase === 'done' || progress.phase === 'stopped') && (
                      <div style={{ display: 'flex', gap: 14 }}>
                        <button
                          type="button"
                          className="lg-wiki-textbtn"
                          onClick={() => void desk.call('loregate:wiki:open-dir', progress.vaultPath)}
                        >
                          Open Folder
                        </button>
                        <button
                          type="button"
                          className="lg-wiki-textbtn strong"
                          onClick={() =>
                            void openVaultReader({
                              name: seriesName.trim() || scanData.sitename,
                              path: progress.vaultPath,
                              sitename: scanData.sitename,
                              wikiUrl: scanData.apiUrl,
                              updatedAt: Date.now(),
                              totalFiles: progress.done,
                              counts: {},
                            })
                          }
                        >
                          Open Vault →
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              )}

              <div className="lg-wiki-ai-inline">
                <label className="lg-wiki-inline-check">
                  <input
                    type="checkbox"
                    checked={autoAiAfterExtract}
                    disabled={Boolean(activeJobId) || usableAgents.length === 0}
                    onChange={(e) => setAutoAiAfterExtract(e.target.checked)}
                  />
                  <span>Run 3-Stage AI Uniform Cleanup after extraction</span>
                </label>
                {autoAiAfterExtract && usableAgents.length > 0 && (
                  <div className="lg-wiki-ai-controls" style={{ marginTop: 8 }}>
                    <WikiDropdown
                      ariaLabel="AI Provider"
                      value={aiAgentId}
                      disabled={Boolean(activeJobId)}
                      maxWidth={180}
                      options={usableAgents.map((a) => ({ value: a.id, label: a.short }))}
                      onChange={setAiAgentId}
                    />
                    <WikiDropdown
                      ariaLabel="AI Model"
                      value={aiModel}
                      disabled={Boolean(activeJobId) || aiModels.length === 0}
                      placeholder="Select model"
                      maxWidth={270}
                      options={aiModels.map((m) => ({ value: m, label: m }))}
                      onChange={setAiModel}
                    />
                    {isPooledAgent && poolAccounts.length > 0 && (
                      <WikiAccountsDropdown
                        accounts={poolAccounts}
                        selectedIds={selectedPoolAccountIds}
                        onChange={setSelectedPoolAccountIds}
                        disabled={Boolean(activeJobId)}
                      />
                    )}
                    <label className="lg-wiki-inline-check">
                      <input
                        type="checkbox"
                        checked={allowWebSearch}
                        disabled={Boolean(activeJobId)}
                        onChange={(e) => setAllowWebSearch(e.target.checked)}
                      />
                      <span>Web search</span>
                    </label>
                    <label
                      className="lg-wiki-inline-check"
                      title="Off by default: AI only reads Wiki/ files and skips Novel/Manga/Subtitles"
                    >
                      <input
                        type="checkbox"
                        checked={includeCompanionText}
                        disabled={Boolean(activeJobId)}
                        onChange={(e) => setIncludeCompanionText(e.target.checked)}
                      />
                      <span>Cross-check Novel / Subtitles</span>
                    </label>
                  </div>
                )}
              </div>

              {aiProgress && (
                <div className="lg-wiki-prog">
                  <div className="lg-wiki-prog-meta" style={{ marginBottom: 4 }}>
                    <span style={{ color: 'var(--ink)', fontWeight: 500 }}>
                      {aiStageLabel(aiProgress)} · {aiPct(aiProgress)}%
                    </span>
                    <span>
                      {aiProgress.total > 0 ? `${aiProgress.done} / ${aiProgress.total}` : ''}
                      {aiProgress.skipped ? ` · ${aiProgress.skipped} skipped` : ''}
                      {aiProgress.etaSeconds && aiProgress.stage === 'normalize'
                        ? ` · ~${fmtDuration(aiProgress.etaSeconds)} left`
                        : ''}
                    </span>
                  </div>
                  <div className="lg-wiki-prog-bar">
                    <div style={{ width: `${aiPct(aiProgress)}%` }} />
                  </div>
                  <div className="lg-wiki-prog-meta">
                    <span>{aiProgress.currentItem}</span>
                    <div style={{ display: 'flex', gap: 12 }}>
                      {aiProgress.vaultPath && (
                        <button
                          type="button"
                          className="lg-wiki-textbtn strong"
                          onClick={() => void openVaultWorker(aiProgress.vaultPath)}
                        >
                          Open in Workers →
                        </button>
                      )}
                      {aiJobId && (
                        <button type="button" className="lg-wiki-textbtn" onClick={() => void stopAiCleanup()}>
                          Stop AI
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {(recentFiles.length > 0 || aiLogs.length > 0) && (
                <div className="lg-wiki-feed">
                  {aiLogs.map((l, i) => (
                    <div key={`ai-${i}`} className="lg-wiki-feed-row">
                      <span>✦</span>
                      <span>{l}</span>
                    </div>
                  ))}
                  {recentFiles.map((f, i) => (
                    <div key={`${f}-${i}`} className="lg-wiki-feed-row">
                      <span>✓</span>
                      <span>{f}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    )
  }

  // -------------------------------------------------------------------------
  // STATE A: Wiki Home (Discovery + Saved Local Vaults)
  // -------------------------------------------------------------------------
  return (
    <div className="lg-wiki-root">
      <div className="lg-wiki-hero-head">
        <div>
          <h1 className="lg-wiki-page-title">Wiki Extractor</h1>
        </div>
        <button
          type="button"
          className="lg-wiki-folder-btn"
          onClick={handlePickOutputDir}
          title={outputRoot ? `Change folder (${outputRoot})` : 'Choose output folder'}
        >
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M2 4.25A1.25 1.25 0 0 1 3.25 3h2.9l1.35 1.5h5.25A1.25 1.25 0 0 1 14 5.75v6A1.25 1.25 0 0 1 12.75 13h-9.5A1.25 1.25 0 0 1 2 11.75v-7.5Z" />
          </svg>
          <span>{outputRoot ? outputRoot.split(/[/\\]/).filter(Boolean).slice(-2).join('/') : 'Loregate'}</span>
        </button>
      </div>

      {/* Unboxed Search / URL Bar */}
      <form
        className="lg-wiki-search-form"
        onSubmit={(e) => {
          e.preventDefault()
          void handleSearch()
        }}
      >
        <IconSearch />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search any anime, game, manga, or paste a wiki URL (Fandom, Wiki.gg, Miraheze)…"
          aria-label="Search wiki or paste URL"
        />
        <button type="submit" className="lg-wiki-textbtn strong" disabled={searching || !query.trim()}>
          {searching ? 'Searching…' : 'Find Wiki'}
        </button>
      </form>

      {watchAnimeTitle && (
        <div className="lg-wiki-watch-hint">
          <button
            type="button"
            className="lg-wiki-textbtn"
            onClick={() => void handleSearch(watchAnimeTitle)}
          >
            Use current Watch anime: {watchAnimeTitle} →
          </button>
        </div>
      )}

      {searchErr && <div className="lg-wiki-err">{searchErr}</div>}

      {/* Active Background Extraction / AI Cleanup Banner (never lose visibility or Stop control) */}
      {(activeJobId && progress) && (
        <div className="lg-wiki-prog">
          <div className="lg-wiki-prog-bar">
            <div style={{ width: `${progress.total > 0 ? Math.min(100, Math.round((progress.done / progress.total) * 100)) : 10}%` }} />
          </div>
          <div className="lg-wiki-prog-meta">
            <span>
              Extracting {progress.seriesName}: {progress.currentItem} · {progress.done} / {progress.total}
            </span>
            <button type="button" className="lg-wiki-textbtn strong" onClick={() => void handleStopExtract()}>
              Stop Extraction
            </button>
          </div>
        </div>
      )}

      {(aiJobId && aiProgress) && (
        <div className="lg-wiki-prog">
          <div className="lg-wiki-prog-meta" style={{ marginBottom: 4 }}>
            <span style={{ color: 'var(--ink)', fontWeight: 500 }}>
              {aiStageLabel(aiProgress)} · {aiPct(aiProgress)}%
            </span>
            <span>
              {aiProgress.total > 0 ? `${aiProgress.done} / ${aiProgress.total}` : ''}
              {aiProgress.skipped ? ` · ${aiProgress.skipped} skipped` : ''}
              {aiProgress.etaSeconds && aiProgress.stage === 'normalize'
                ? ` · ~${fmtDuration(aiProgress.etaSeconds)} left`
                : ''}
            </span>
          </div>
          <div className="lg-wiki-prog-bar">
            <div style={{ width: `${aiPct(aiProgress)}%` }} />
          </div>
          <div className="lg-wiki-prog-meta">
            <span>{aiProgress.currentItem}</span>
            <div style={{ display: 'flex', gap: 14 }}>
              {aiProgress.vaultPath && (
                <button
                  type="button"
                  className="lg-wiki-textbtn strong"
                  onClick={() => void openVaultWorker(aiProgress.vaultPath)}
                >
                  Open in Workers →
                </button>
              )}
              <button type="button" className="lg-wiki-textbtn strong" onClick={() => void stopAiCleanup()}>
                Stop AI
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Search Results (clean hairline rows, zero boxes) */}
      {results.length > 0 && (
        <div className="lg-wiki-list-section">
          <div className="lg-wiki-subhead">
            <span>Matching Wikis</span>
            <span className="lg-wiki-meta">{results.length} found</span>
          </div>
          <div className="lg-wiki-rows">
            {results.map((w) => (
              <div
                key={w.apiUrl}
                className="lg-wiki-row"
                role="button"
                tabIndex={0}
                onClick={() => void handleInspectWiki(w)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    void handleInspectWiki(w)
                  }
                }}
              >
                <div className="lg-wiki-row-main">
                  <span className="lg-wiki-row-title">{w.sitename}</span>
                  <span className="lg-wiki-row-sub">{w.host}</span>
                </div>
                <div className="lg-wiki-row-right">
                  <span className="lg-wiki-meta">{w.articles.toLocaleString()} articles</span>
                  <span className="lg-wiki-row-go">Inspect →</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Extracted Local Vaults */}
      <div className="lg-wiki-list-section">
        <div className="lg-wiki-subhead">
          <span>Extracted Vaults</span>
          <span className="lg-wiki-meta">{vaults.length} saved</span>
        </div>

        {vaults.length === 0 ? (
          <div className="lg-wiki-empty-note">
            No extracted vaults yet. Search a series above to pull its wiki into clean Markdown folders.
          </div>
        ) : (
          <div className="lg-wiki-rows">
            {vaults.map((v) => {
              const summaryParts = Object.entries(v.counts)
                .slice(0, 4)
                .map(([sec, n]) => `${n} ${sec.toLowerCase().replace(/-/g, ' ')}`)
                .join(' · ')
              return (
                <div key={v.path} className="lg-wiki-row">
                  <div
                    className="lg-wiki-row-main clickable"
                    role="button"
                    tabIndex={0}
                    onClick={() => void openVaultReader(v)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        void openVaultReader(v)
                      }
                    }}
                  >
                    <span className="lg-wiki-row-title">{v.name}</span>
                    <span className="lg-wiki-row-sub">
                      {summaryParts || `${v.totalFiles} files`}
                      {v.updatedAt ? ` · ${fmtRelative(v.updatedAt)}` : ''}
                    </span>
                  </div>
                  <div className="lg-wiki-row-right">
                    <button
                      type="button"
                      className="lg-wiki-textbtn strong"
                      onClick={() => void openVaultReader(v)}
                    >
                      Open
                    </button>
                    <button
                      type="button"
                      className="lg-wiki-textbtn"
                      onClick={() => void desk.call('loregate:wiki:open-dir', v.path)}
                    >
                      Folder
                    </button>
                    <button
                      type="button"
                      className="lg-wiki-vault-del-btn"
                      title={`Delete ${v.name}`}
                      aria-label={`Delete ${v.name}`}
                      onClick={() => setPendingDeleteVault(v)}
                    >
                      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                        <path
                          d="M2.5 4.25h11M6.25 2.5h3.5M4.25 4.25l.65 8.6a1.2 1.2 0 0 0 1.2 1.15h3.8a1.2 1.2 0 0 0 1.2-1.15l.65-8.6M6.75 7v4.25M9.25 7v4.25"
                          stroke="currentColor"
                          strokeWidth="1.35"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {pendingDeleteVault && (
        <div
          className="lg-wiki-modal-scrim"
          role="dialog"
          aria-modal="true"
          aria-labelledby="lg-wiki-del-vault-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !deletingVault) setPendingDeleteVault(null)
          }}
        >
          <div className="lg-wiki-modal">
            <h3 id="lg-wiki-del-vault-title" className="lg-wiki-modal-title">
              Delete &ldquo;{pendingDeleteVault.name}&rdquo;?
            </h3>
            <p className="lg-wiki-modal-sub">
              This will permanently remove the entire project vault ({pendingDeleteVault.totalFiles.toLocaleString()}{' '}
              {pendingDeleteVault.totalFiles === 1 ? 'file' : 'files'}) from disk.
            </p>
            {Object.keys(pendingDeleteVault.counts).length > 0 && (
              <div className="lg-wiki-modal-list">
                {Object.entries(pendingDeleteVault.counts).map(([sec, count]) => (
                  <div key={sec} className="lg-wiki-modal-row">
                    <span className="lg-wiki-modal-row-name">{sec}</span>
                    <span className="lg-wiki-modal-row-count">{count}</span>
                  </div>
                ))}
              </div>
            )}
            {deleteErr && <div className="lg-wiki-err">{deleteErr}</div>}
            <div className="lg-wiki-modal-actions">
              <button
                type="button"
                className="lg-wiki-modal-btn"
                disabled={deletingVault}
                onClick={() => {
                  setPendingDeleteVault(null)
                  setDeleteErr(null)
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                className="lg-wiki-modal-btn danger"
                disabled={deletingVault}
                onClick={() => void handleConfirmDeleteVault()}
              >
                {deletingVault ? 'Deleting…' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
