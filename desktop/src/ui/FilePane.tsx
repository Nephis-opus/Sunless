import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Loader } from './bits'
import { IconClose } from './icons'
import { desk } from '../lib/desk'

export type OpenFileTab = {
  /** Requested or resolved path relative to workspace root (POSIX separators) */
  path: string
  /** Display name (basename) */
  name: string
  startLine?: number
  endLine?: number
}

export type FilePayload = {
  path: string
  content: string
  truncated: boolean
}

type FileViewerApi = {
  openFile: (rawPath: string, opts?: { startLine?: number; endLine?: number }) => void
}

const FileViewerCtx = createContext<FileViewerApi | null>(null)

export function FileViewerProvider({ openFile, children }: { openFile: FileViewerApi['openFile']; children: ReactNode }) {
  const value = useMemo(() => ({ openFile }), [openFile])
  return <FileViewerCtx.Provider value={value}>{children}</FileViewerCtx.Provider>
}

export function useFileViewer() {
  return useContext(FileViewerCtx)
}

const FILE_EXT_RE = /\.(tsx?|jsx?|mjs|cjs|css|scss|json|md|html?|svg|py|go|rs|java|kt|swift|sh|bash|zsh|ya?ml|toml|sql|txt|xml|env|lock)$/i

/** Parses `file:///path#L10-L20`, `path/to/file.ts#L12`, or `path/to/file.ts:12` into path + line range. */
export function parseFileRef(raw: string): { path: string; startLine?: number; endLine?: number; label: string } {
  let s = raw.trim()
  if (/^file:\/\//i.test(s)) {
    try {
      s = decodeURIComponent(new URL(s).pathname)
    } catch {
      s = s.replace(/^file:\/\//i, '')
    }
  }
  let startLine: number | undefined
  let endLine: number | undefined
  const hashMatch = s.match(/#L(\d+)(?:-L?(\d+))?$/i)
  if (hashMatch) {
    startLine = Number(hashMatch[1])
    endLine = hashMatch[2] ? Number(hashMatch[2]) : startLine
    s = s.slice(0, hashMatch.index)
  } else {
    const colonMatch = s.match(/:(\d+)(?:-(\d+))?$/)
    if (colonMatch && FILE_EXT_RE.test(s.slice(0, colonMatch.index))) {
      startLine = Number(colonMatch[1])
      endLine = colonMatch[2] ? Number(colonMatch[2]) : startLine
      s = s.slice(0, colonMatch.index)
    }
  }
  const clean = s.replace(/\\/g, '/').trim()
  const base = clean.split('/').filter(Boolean).pop() || clean
  const range = startLine ? (endLine && endLine !== startLine ? ` #L${startLine}-${endLine}` : ` #L${startLine}`) : ''
  return { path: clean, startLine, endLine, label: `${base}${range}` }
}

/** True when an inline code token looks like a real source filename/path worth making clickable. */
export function isLikelyFileRef(raw: string): boolean {
  const trimmed = raw.trim()
  if (!trimmed || trimmed.length > 180 || /\s/.test(trimmed)) return false
  if (/^https?:\/\//i.test(trimmed)) return false
  const { path } = parseFileRef(trimmed)
  if (!path || path.startsWith('-') || path.includes('(') || path.includes(')') || path.includes('*')) return false
  return FILE_EXT_RE.test(path)
}

/** Compact colored file-type icon matching editor conventions. */
export function FileIcon({ path, size = 13 }: { path: string; size?: number }) {
  const clean = path.toLowerCase().split(/[?#]/)[0]
  if (/\.(tsx|jsx)$/.test(clean)) {
    return (
      <svg className="ag-ficon react" width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <circle cx="12" cy="12" r="2.2" fill="#4f9cf9" />
        <ellipse cx="12" cy="12" rx="10" ry="4" stroke="#4f9cf9" strokeWidth="1.7" />
        <ellipse cx="12" cy="12" rx="10" ry="4" stroke="#4f9cf9" strokeWidth="1.7" transform="rotate(60 12 12)" />
        <ellipse cx="12" cy="12" rx="10" ry="4" stroke="#4f9cf9" strokeWidth="1.7" transform="rotate(120 12 12)" />
      </svg>
    )
  }
  if (/\.(ts|mts|cts)$/.test(clean)) {
    return <span className="ag-ficon badge ts" aria-hidden="true">TS</span>
  }
  if (/\.(js|mjs|cjs)$/.test(clean)) {
    return <span className="ag-ficon badge js" aria-hidden="true">JS</span>
  }
  if (/\.(css|scss)$/.test(clean)) {
    return <span className="ag-ficon badge css" aria-hidden="true">#</span>
  }
  if (/\.json$/.test(clean)) {
    return <span className="ag-ficon badge json" aria-hidden="true">{'{}'}</span>
  }
  if (/\.html?$/.test(clean)) {
    return <span className="ag-ficon badge html" aria-hidden="true">{'<>'}</span>
  }
  if (/\.md$/.test(clean)) {
    return <span className="ag-ficon badge md" aria-hidden="true">M</span>
  }
  return (
    <svg className="ag-ficon doc" width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 2.25h5l3 3v8.5H4z" />
      <path d="M9 2.25v3h3" />
    </svg>
  )
}

/** Inline clickable file chip used in responses and work-log rows. */
export function FileChip({
  path,
  label,
  title,
  className = '',
}: {
  path: string
  label?: string
  title?: string
  className?: string
}) {
  const viewer = useFileViewer()
  const parsed = parseFileRef(path)
  const display = label ?? parsed.label
  if (!viewer) {
    return <code className={className} title={title ?? parsed.path}>{display}</code>
  }
  return (
    <button
      type="button"
      className={`ag-filechip${className ? ` ${className}` : ''}`}
      title={title ?? parsed.path}
      onClick={(e) => {
        e.stopPropagation()
        viewer.openFile(parsed.path, { startLine: parsed.startLine, endLine: parsed.endLine })
      }}
    >
      <FileIcon path={parsed.path} />
      <span className="ag-filechip-txt">{display}</span>
    </button>
  )
}

const TOKEN_RE = /(\/\/[^\n]*|\/\*[\s\S]*?\*\/|`(?:\\.|[^`\\])*`|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\b(?:import|export|from|const|let|var|function|return|if|else|for|while|switch|case|break|continue|async|await|try|catch|finally|throw|new|class|extends|type|interface|default|true|false|null|undefined|typeof|in|of|as|void)\b|\b\d+(?:\.\d+)?\b|<\/?[A-Za-z][\w.-]*)/g

function highlightLine(line: string, lang: string): ReactNode {
  if (!line) return ' '
  if (!/^(tsx?|jsx?|mjs|cjs|css|scss|json|html?|svg)$/i.test(lang)) return line
  const out: ReactNode[] = []
  let last = 0
  TOKEN_RE.lastIndex = 0
  let m: RegExpExecArray | null
  while ((m = TOKEN_RE.exec(line))) {
    if (m.index > last) out.push(line.slice(last, m.index))
    const tok = m[0]
    let cls = 'tok-kw'
    if (tok.startsWith('//') || tok.startsWith('/*')) cls = 'tok-com'
    else if (tok.startsWith('"') || tok.startsWith("'") || tok.startsWith('`')) cls = 'tok-str'
    else if (/^\d/.test(tok)) cls = 'tok-num'
    else if (tok.startsWith('<')) cls = 'tok-tag'
    out.push(<span key={m.index} className={cls}>{tok}</span>)
    last = m.index + tok.length
  }
  if (last < line.length) out.push(line.slice(last))
  return out
}

export function FilePane({
  roomId,
  workspace,
  tabs,
  activePath,
  onSelect,
  onCloseTab,
  onClosePane,
  expanded,
  onToggleExpand,
}: {
  roomId: string
  workspace: string
  tabs: OpenFileTab[]
  activePath: string
  onSelect: (path: string) => void
  onCloseTab: (path: string) => void
  onClosePane: () => void
  expanded: boolean
  onToggleExpand: () => void
}) {
  const activeTab = tabs.find((t) => t.path === activePath) ?? tabs[0]
  const [cache, setCache] = useState<Record<string, FilePayload | null>>({})
  const [loading, setLoading] = useState(false)
  const [reloadTick, setReloadTick] = useState(0)
  const bodyRef = useRef<HTMLDivElement>(null)

  const targetPath = activeTab?.path ?? ''
  useEffect(() => {
    if (!targetPath) return
    let alive = true
    setLoading(true)
    void desk.call('room:file', roomId, targetPath)
      .then((res: FilePayload | null) => {
        if (!alive) return
        setCache((prev) => ({ ...prev, [targetPath]: res ?? null }))
      })
      .catch(() => {
        if (!alive) return
        setCache((prev) => ({ ...prev, [targetPath]: null }))
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => { alive = false }
  }, [roomId, targetPath, reloadTick])

  const data = targetPath ? cache[targetPath] : undefined
  const lines = useMemo(() => (data?.content ?? '').split('\n'), [data?.content])
  const ext = (data?.path ?? targetPath).split('.').pop() ?? ''

  useEffect(() => {
    if (!activeTab?.startLine || !data?.content || !bodyRef.current) return
    const target = bodyRef.current.querySelector<HTMLElement>(`[data-line="${activeTab.startLine}"]`)
    if (target) {
      target.scrollIntoView({ block: 'center', behavior: 'smooth' })
    }
  }, [activeTab?.startLine, activeTab?.path, data?.content, reloadTick])

  const wsName = workspace.replace(/\\/g, '/').split('/').filter(Boolean).pop() || 'workspace'
  const relPath = data?.path ?? targetPath
  const crumbs = relPath.replace(/\\/g, '/').split('/').filter(Boolean)

  return (
    <aside className="filepane" aria-label="File viewer">
      <header className="fp-tabs">
        <div className="fp-tablist" role="tablist">
          {tabs.map((tab) => {
            const on = tab.path === activeTab?.path
            return (
              <div
                key={tab.path}
                role="tab"
                aria-selected={on}
                className={`fp-tab${on ? ' on' : ''}`}
                onClick={() => onSelect(tab.path)}
                title={tab.path}
              >
                <FileIcon path={tab.path} size={12} />
                <span className="fp-tab-name">{tab.name}</span>
                <button
                  type="button"
                  className="fp-tab-x"
                  aria-label={`Close ${tab.name}`}
                  onClick={(e) => {
                    e.stopPropagation()
                    onCloseTab(tab.path)
                  }}
                >
                  <IconClose />
                </button>
              </div>
            )
          })}
        </div>
        <div className="fp-head-actions">
          <button
            type="button"
            className="iconbtn fp-act"
            onClick={onToggleExpand}
            title={expanded ? 'Restore split view' : 'Expand file viewer'}
            aria-label={expanded ? 'Restore split view' : 'Expand file viewer'}
          >
            <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" strokeLinejoin="round">
              {expanded ? (
                <path d="M6 2v4H2M10 14v-4h4M14 2h-4v4M2 14h4v-4" />
              ) : (
                <path d="M9.5 2.5h4v4M6.5 13.5h-4v-4M13.5 2.5 9 7M2.5 13.5 7 9" />
              )}
            </svg>
          </button>
          <button
            type="button"
            className="iconbtn fp-act"
            onClick={onClosePane}
            title="Close file viewer"
            aria-label="Close file viewer"
          >
            <IconClose />
          </button>
        </div>
      </header>

      <div className="fp-crumbs">
        <div className="fp-crumb-path">
          <span className="fp-crumb">{wsName}</span>
          {crumbs.map((seg, i) => {
            const isLast = i === crumbs.length - 1
            return (
              <span key={`${seg}-${i}`} className={`fp-crumb-seg${isLast ? ' last' : ''}`}>
                <span className="fp-sep">›</span>
                {isLast && <FileIcon path={relPath} size={12} />}
                <span>{seg}</span>
              </span>
            )
          })}
        </div>
        <div className="fp-crumb-actions">
          <button
            type="button"
            className="iconbtn fp-act"
            onClick={() => setReloadTick((n) => n + 1)}
            title="Reload file"
            aria-label="Reload file"
          >
            <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" strokeLinejoin="round">
              <path d="M13 8a5 5 0 1 1-1.46-3.54L13 6" />
              <path d="M13 2.5V6H9.5" />
            </svg>
          </button>
        </div>
      </div>

      <div className="fp-body" ref={bodyRef}>
        {loading && !data && (
          <div className="fp-state"><Loader size={14} /></div>
        )}
        {!loading && data === null && (
          <div className="fp-state">
            <b>File not found in workspace</b>
            <span className="mono">{targetPath}</span>
          </div>
        )}
        {data && (
          <div className="fp-code" role="region" aria-label={data.path}>
            {lines.map((line, i) => {
              const num = i + 1
              const inRange = Boolean(
                activeTab?.startLine &&
                num >= activeTab.startLine &&
                num <= (activeTab.endLine ?? activeTab.startLine),
              )
              return (
                <div key={num} data-line={num} className={`fp-line${inRange ? ' hl' : ''}`}>
                  <span className="fp-ln">{num}</span>
                  <span className="fp-tx">{highlightLine(line, ext)}</span>
                </div>
              )
            })}
            {data.truncated && (
              <div className="fp-trunc">Showing first 200 KB of file</div>
            )}
          </div>
        )}
      </div>
    </aside>
  )
}
