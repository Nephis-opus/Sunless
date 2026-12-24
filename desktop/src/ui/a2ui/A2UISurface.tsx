import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import {
  A2UI_MAX_DEPTH,
  getPointer,
  parseA2UIPayload,
  setPointer,
  surfaceToMarkdown,
  type A2UIActionSpec,
  type A2UIComponent,
  type A2UIOption,
} from '../../../shared/a2ui'
import { useA2UI, type A2UISubmissionRecord } from './a2uiContext'
import './a2ui.css'

/** Custom obsidian portaled select (zero native <select>) */
function A2UISelectField({
  value,
  options,
  placeholder,
  disabled,
  onChange,
}: {
  value: string
  options: A2UIOption[]
  placeholder?: string
  disabled?: boolean
  onChange: (val: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [rect, setRect] = useState<DOMRect | null>(null)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (
        menuRef.current &&
        !menuRef.current.contains(e.target as Node) &&
        triggerRef.current &&
        !triggerRef.current.contains(e.target as Node)
      ) {
        setOpen(false)
      }
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('mousedown', onDown, true)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown, true)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  const active = options.find((o) => o.value === value)
  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        className={`a2ui-select-btn${open ? ' open' : ''}`}
        onClick={() => {
          if (disabled) return
          if (!open && triggerRef.current) setRect(triggerRef.current.getBoundingClientRect())
          setOpen((v) => !v)
        }}
      >
        <span className={active ? '' : 'muted'}>{active?.label ?? placeholder ?? 'Select…'}</span>
        <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
          <path d="M2 3.5L5 6.5L8 3.5" />
        </svg>
      </button>
      {open &&
        rect &&
        createPortal(
          <div
            ref={menuRef}
            className="a2ui-select-menu"
            style={{
              left: Math.min(rect.left, window.innerWidth - Math.max(rect.width, 180) - 12),
              top: Math.min(rect.bottom + 4, window.innerHeight - 220),
              minWidth: Math.max(rect.width, 160),
            }}
          >
            {options.map((opt) => (
              <button
                key={opt.value}
                type="button"
                className={opt.value === value ? 'on' : ''}
                onClick={() => {
                  onChange(opt.value)
                  setOpen(false)
                }}
              >
                <span>{opt.label}</span>
                {opt.description && <small>{opt.description}</small>}
              </button>
            ))}
          </div>,
          document.body,
        )}
    </>
  )
}

function A2UITagInput({
  tags,
  placeholder,
  disabled,
  onChange,
}: {
  tags: string[]
  placeholder?: string
  disabled?: boolean
  onChange: (next: string[]) => void
}) {
  const [draft, setDraft] = useState('')
  const addTag = () => {
    const clean = draft.trim()
    if (!clean) return
    if (!tags.includes(clean)) onChange([...tags, clean])
    setDraft('')
  }
  return (
    <div className="a2ui-tags-wrap">
      {tags.map((t) => (
        <span key={t} className="a2ui-tag-chip">
          {t}
          {!disabled && (
            <button type="button" onClick={() => onChange(tags.filter((x) => x !== t))}>
              ×
            </button>
          )}
        </span>
      ))}
      {!disabled && (
        <input
          type="text"
          className="a2ui-tags-inp"
          placeholder={placeholder || 'Add tag + Enter…'}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ',') {
              e.preventDefault()
              addTag()
            } else if (e.key === 'Backspace' && !draft && tags.length > 0) {
              onChange(tags.slice(0, -1))
            }
          }}
        />
      )}
    </div>
  )
}

export function A2UISurface({
  raw,
  isStreaming = false,
  blockKey,
}: {
  raw: string
  isStreaming?: boolean
  blockKey: string
}) {
  const ctx = useA2UI()
  const model = useMemo(() => parseA2UIPayload(raw, isStreaming), [raw, isStreaming])
  const surfaceKey = `${blockKey}:${model.surfaceId}`

  const [data, setData] = useState<Record<string, unknown>>(() => model.dataModel)
  const [activeTabs, setActiveTabs] = useState<Record<string, string>>({})
  const [collapsed, setCollapsed] = useState(false)
  const [showJson, setShowJson] = useState(false)
  const [missingFields, setMissingFields] = useState<Set<string>>(() => new Set())
  const [submission, setSubmission] = useState<A2UISubmissionRecord | null>(() => ctx?.getSubmission(surfaceKey) ?? null)
  const [editingSubmitted, setEditingSubmitted] = useState(false)

  // Merge incoming streaming dataModel updates without clobbering user edits
  const seededRef = useRef(false)
  useEffect(() => {
    if (!model.ready) return
    if (!seededRef.current || isStreaming) {
      setData((prev) => ({ ...model.dataModel, ...prev }))
      if (!isStreaming) seededRef.current = true
    }
  }, [model.dataModel, model.ready, isStreaming])

  useEffect(() => {
    const saved = ctx?.getSubmission(surfaceKey) ?? null
    setSubmission(saved)
    if (saved?.data) setData((prev) => ({ ...prev, ...saved.data }))
  }, [ctx, surfaceKey])

  // Streaming skeleton while waiting for first valid surfaceUpdate line
  if (!model.ready && isStreaming) {
    return (
      <div className="a2ui-shell a2ui-shimmer">
        <div className="a2ui-shell-head">
          <span className="a2ui-shell-title">Building interactive surface…</span>
        </div>
        <div className="a2ui-skel-lines">
          <span style={{ width: '68%' }} />
          <span style={{ width: '92%' }} />
          <span style={{ width: '48%' }} />
        </div>
      </div>
    )
  }

  // Fallback if malformed after streaming ended
  if (!model.ready || model.error) {
    return (
      <details className="a2ui-fallback">
        <summary>Interactive surface could not be parsed — inspect raw A2UI</summary>
        <pre className="codeblock" data-lang="a2ui">{raw}</pre>
      </details>
    )
  }

  const isReadOnly = Boolean(ctx?.disabled || (submission && !editingSubmitted))

  const updateBind = (pointer: string, val: unknown) => {
    setData((prev) => setPointer(prev, pointer, val))
    if (missingFields.has(pointer)) {
      setMissingFields((prev) => {
        const next = new Set(prev)
        next.delete(pointer)
        return next
      })
    }
  }

  const handleAction = (action?: A2UIActionSpec) => {
    if (!action || isReadOnly) return
    // Validate required inputs before agent submission
    if ((action.kind ?? 'agent') === 'agent') {
      const missing = new Set<string>()
      for (const comp of model.components.values()) {
        if (comp.required && comp.bind) {
          const val = getPointer(data, comp.bind)
          const empty = val === undefined || val === null || val === '' || (Array.isArray(val) && val.length === 0)
          if (empty) missing.add(comp.bind)
        }
      }
      if (missing.size > 0) {
        setMissingFields(missing)
        ctx?.say?.('Fill in the highlighted required fields first')
        return
      }
    }
    ctx?.triggerAction(surfaceKey, model, action, data)
    if ((action.kind ?? 'agent') === 'agent') {
      setSubmission({
        actionId: action.id,
        actionLabel: action.label || action.id,
        data,
        submittedAt: Date.now(),
      })
      setEditingSubmitted(false)
    }
  }

  const findPrimaryAction = (): A2UIActionSpec | undefined => {
    for (const c of model.components.values()) {
      if (c.type === 'Button' && (c.primary || c.variant === 'primary') && c.action) return c.action
    }
    return undefined
  }

  const renderNode = (id: string, depth: number, visited: Set<string>): ReactNode => {
    if (depth > A2UI_MAX_DEPTH || visited.has(id)) return null
    const comp: A2UIComponent | undefined = model.components.get(id)
    if (!comp) return null
    const nextVisited = new Set(visited)
    nextVisited.add(id)

    const renderChildren = () =>
      (comp.children ?? []).map((cid) => <div key={cid} className="a2ui-child-slot">{renderNode(cid, depth + 1, nextVisited)}</div>)

    switch (comp.type) {
      case 'Card':
        return (
          <div className={depth === 0 ? 'a2ui-card-flat' : 'a2ui-card'}>
            {(comp.title || comp.subtitle) && (
              <div className="a2ui-card-head">
                {comp.title && <strong>{comp.title}</strong>}
                {comp.subtitle && <span>{comp.subtitle}</span>}
              </div>
            )}
            <div className="a2ui-col" style={{ gap: comp.gap ?? 12 }}>
              {renderChildren()}
            </div>
          </div>
        )

      case 'Stack':
        return (
          <div
            className={comp.direction === 'row' ? 'a2ui-row' : 'a2ui-col'}
            style={{
              gap: comp.gap ?? 8,
              alignItems:
                comp.align === 'center'
                  ? 'center'
                  : comp.align === 'end'
                    ? 'flex-end'
                    : comp.align === 'start'
                      ? 'flex-start'
                      : undefined,
              justifyContent: comp.align === 'between' ? 'space-between' : undefined,
            }}
          >
            {renderChildren()}
          </div>
        )

      case 'Grid': {
        const cols = Math.max(1, Math.min(4, comp.cols ?? 2))
        return (
          <div className="a2ui-grid" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gap: comp.gap ?? 10 }}>
            {renderChildren()}
          </div>
        )
      }

      case 'Tabs': {
        const tabs = comp.tabs ?? []
        if (tabs.length === 0) return null
        const activeId = activeTabs[comp.id] ?? tabs[0].id
        const activeTab = tabs.find((t) => t.id === activeId) ?? tabs[0]
        return (
          <div className="a2ui-tabs">
            <div className="a2ui-tabs-bar">
              {tabs.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  className={t.id === activeTab.id ? 'on' : ''}
                  onClick={() => setActiveTabs((prev) => ({ ...prev, [comp.id]: t.id }))}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <div className="a2ui-tabs-body">{renderNode(activeTab.child, depth + 1, nextVisited)}</div>
          </div>
        )
      }

      case 'Divider':
        return <hr className="a2ui-divider" />

      case 'Text':
        return <div className={`a2ui-text a2ui-text-${comp.variant ?? 'body'}`}>{comp.text ?? String(comp.value ?? '')}</div>

      case 'Badge':
        return <span className={`a2ui-badge a2ui-badge-${comp.variant ?? 'neutral'}`}>{comp.label ?? comp.text}</span>

      case 'Metric':
        return (
          <div className="a2ui-metric">
            <span className="a2ui-metric-lbl">{comp.label}</span>
            <strong className="a2ui-metric-val">{String(comp.bind ? (getPointer(data, comp.bind) ?? comp.value ?? '—') : (comp.value ?? '—'))}</strong>
            {comp.delta && <span className="a2ui-metric-delta">{comp.delta}</span>}
          </div>
        )

      case 'Progress': {
        const rawVal = Number(comp.bind ? (getPointer(data, comp.bind) ?? comp.value ?? 0) : (comp.value ?? 0)) || 0
        const max = Math.max(1, comp.max ?? 100)
        const pct = Math.max(0, Math.min(100, Math.round((rawVal / max) * 100)))
        return (
          <div className="a2ui-progress">
            <div className="a2ui-progress-top">
              <span>{comp.label}</span>
              <span className="mono">{pct}%</span>
            </div>
            <div className="a2ui-progress-track">
              <div className="a2ui-progress-fill" style={{ width: `${pct}%` }} />
            </div>
          </div>
        )
      }

      case 'Checklist':
        return (
          <div className="a2ui-checklist">
            {(comp.items ?? []).map((it, idx) => {
              const boundVal = it.bind ? Boolean(getPointer(data, it.bind)) : Boolean(it.checked)
              return (
                <label key={it.id ?? idx} className={`a2ui-check-item${boundVal ? ' done' : ''}`}>
                  <input
                    type="checkbox"
                    checked={boundVal}
                    disabled={isReadOnly || !it.bind}
                    onChange={(e) => {
                      if (it.bind) updateBind(it.bind, e.target.checked)
                    }}
                  />
                  <span>{it.label}</span>
                  {it.meta && <small>{it.meta}</small>}
                </label>
              )
            })}
          </div>
        )

      case 'Table':
        return (
          <div className="a2ui-table-wrap">
            <table className="a2ui-table">
              {comp.headers && comp.headers.length > 0 && (
                <thead>
                  <tr>{comp.headers.map((h, i) => <th key={i}>{h}</th>)}</tr>
                </thead>
              )}
              <tbody>
                {(comp.rows ?? []).map((row, ri) => (
                  <tr key={ri}>{row.map((cell, ci) => <td key={ci}>{cell}</td>)}</tr>
                ))}
              </tbody>
            </table>
          </div>
        )

      case 'Diff':
        return (
          <div className="a2ui-diff">
            {comp.before && (
              <div className="a2ui-diff-del">
                {comp.before.split('\n').map((l, i) => <div key={i}>- {l}</div>)}
              </div>
            )}
            {comp.after && (
              <div className="a2ui-diff-add">
                {comp.after.split('\n').map((l, i) => <div key={i}>+ {l}</div>)}
              </div>
            )}
          </div>
        )

      case 'Code':
        return (
          <div className="a2ui-code-wrap">
            <pre className="a2ui-code" data-lang={comp.lang || undefined}>{comp.code ?? comp.text ?? ''}</pre>
            <button
              type="button"
              className="a2ui-code-copy"
              onClick={() => {
                void navigator.clipboard.writeText(comp.code ?? comp.text ?? '')
                ctx?.say?.('Copied code')
              }}
            >
              Copy
            </button>
          </div>
        )

      case 'Callout':
        return <div className={`a2ui-callout a2ui-callout-${comp.variant ?? 'info'}`}>{comp.text}</div>

      case 'TextInput': {
        const val = String((comp.bind ? getPointer(data, comp.bind) : comp.value) ?? '')
        const isMiss = Boolean(comp.bind && missingFields.has(comp.bind))
        return (
          <label className={`a2ui-field${isMiss ? ' err' : ''}`}>
            {comp.label && <span className="a2ui-lbl">{comp.label}{comp.required ? ' *' : ''}</span>}
            <input
              type="text"
              className="a2ui-inp"
              disabled={isReadOnly}
              placeholder={comp.placeholder}
              value={val}
              onChange={(e) => comp.bind && updateBind(comp.bind, e.target.value)}
            />
          </label>
        )
      }

      case 'TextArea': {
        const val = String((comp.bind ? getPointer(data, comp.bind) : comp.value) ?? '')
        const isMiss = Boolean(comp.bind && missingFields.has(comp.bind))
        return (
          <label className={`a2ui-field${isMiss ? ' err' : ''}`}>
            {comp.label && <span className="a2ui-lbl">{comp.label}{comp.required ? ' *' : ''}</span>}
            <textarea
              className="a2ui-textarea"
              rows={comp.rowsCount ?? 3}
              disabled={isReadOnly}
              placeholder={comp.placeholder}
              value={val}
              onChange={(e) => comp.bind && updateBind(comp.bind, e.target.value)}
            />
          </label>
        )
      }

      case 'Select': {
        const val = String((comp.bind ? getPointer(data, comp.bind) : comp.value) ?? '')
        const isMiss = Boolean(comp.bind && missingFields.has(comp.bind))
        return (
          <div className={`a2ui-field${isMiss ? ' err' : ''}`}>
            {comp.label && <span className="a2ui-lbl">{comp.label}{comp.required ? ' *' : ''}</span>}
            <A2UISelectField
              value={val}
              options={comp.options ?? []}
              placeholder={comp.placeholder}
              disabled={isReadOnly}
              onChange={(next) => comp.bind && updateBind(comp.bind, next)}
            />
          </div>
        )
      }

      case 'ChoicePills': {
        const rawVal = comp.bind ? getPointer(data, comp.bind) : comp.value
        const selectedArr = comp.multiple
          ? Array.isArray(rawVal)
            ? rawVal.map(String)
            : []
          : rawVal !== undefined && rawVal !== ''
            ? [String(rawVal)]
            : []
        const isMiss = Boolean(comp.bind && missingFields.has(comp.bind))
        return (
          <div className={`a2ui-field${isMiss ? ' err' : ''}`}>
            {comp.label && <span className="a2ui-lbl">{comp.label}{comp.required ? ' *' : ''}</span>}
            <div className="a2ui-pills">
              {(comp.options ?? []).map((opt) => {
                const isOn = selectedArr.includes(opt.value)
                return (
                  <button
                    key={opt.value}
                    type="button"
                    disabled={isReadOnly}
                    title={opt.label}
                    className={`a2ui-pill${isOn ? ' on' : ''}`}
                    onClick={() => {
                      if (!comp.bind) return
                      if (comp.multiple) {
                        const next = isOn ? selectedArr.filter((x) => x !== opt.value) : [...selectedArr, opt.value]
                        updateBind(comp.bind, next)
                      } else {
                        updateBind(comp.bind, opt.value)
                      }
                    }}
                  >
                    {opt.label}
                  </button>
                )
              })}
            </div>
          </div>
        )
      }

      case 'Toggle': {
        const checked = Boolean(comp.bind ? getPointer(data, comp.bind) : comp.value)
        return (
          <label className="a2ui-toggle-row">
            <span className="a2ui-lbl">{comp.label}</span>
            <button
              type="button"
              role="switch"
              aria-checked={checked}
              disabled={isReadOnly}
              className={`a2ui-switch${checked ? ' on' : ''}`}
              onClick={() => comp.bind && updateBind(comp.bind, !checked)}
            >
              <span />
            </button>
          </label>
        )
      }

      case 'Slider': {
        const num = Number((comp.bind ? getPointer(data, comp.bind) : comp.value) ?? comp.min ?? 0) || 0
        return (
          <div className="a2ui-field">
            <div className="a2ui-slider-head">
              <span className="a2ui-lbl">{comp.label}</span>
              <span className="a2ui-slider-val mono">{num}{comp.unit ?? ''}</span>
            </div>
            <input
              type="range"
              className="a2ui-slider"
              disabled={isReadOnly}
              min={comp.min ?? 0}
              max={comp.max ?? 100}
              step={comp.step ?? 1}
              value={num}
              onChange={(e) => comp.bind && updateBind(comp.bind, Number(e.target.value))}
            />
          </div>
        )
      }

      case 'TagInput': {
        const rawVal = comp.bind ? getPointer(data, comp.bind) : comp.value
        const tags = Array.isArray(rawVal) ? rawVal.map(String) : []
        return (
          <div className="a2ui-field">
            {comp.label && <span className="a2ui-lbl">{comp.label}</span>}
            <A2UITagInput
              tags={tags}
              placeholder={comp.placeholder}
              disabled={isReadOnly}
              onChange={(next) => comp.bind && updateBind(comp.bind, next)}
            />
          </div>
        )
      }

      case 'ActionBar':
        return <div className="a2ui-actionbar">{renderChildren()}</div>

      case 'Button': {
        const variant = comp.primary ? 'primary' : (comp.variant ?? 'ghost')
        return (
          <button
            type="button"
            disabled={isReadOnly || comp.disabled}
            className={`a2ui-btn a2ui-btn-${variant}`}
            onClick={() => handleAction(comp.action)}
          >
            {comp.label ?? comp.text ?? 'Action'}
          </button>
        )
      }

      default:
        // Unknown hallucinated component -> gracefully render children if any
        return comp.children?.length ? <>{renderChildren()}</> : null
    }
  }

  // Compact Completed Bar after submission (with "Edit & Resend")
  if (submission && !editingSubmitted) {
    const summaryPairs = Object.entries(submission.data)
      .filter(([, v]) => v !== undefined && v !== '')
      .slice(0, 4)
      .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : typeof v === 'boolean' ? (v ? 'On' : 'Off') : String(v)}`)
    return (
      <div className="a2ui-shell a2ui-submitted">
        <div className="a2ui-submitted-left">
          <span className="a2ui-submitted-check">✓</span>
          <strong>{model.title || submission.actionLabel}</strong>
          {summaryPairs.length > 0 && <span className="a2ui-submitted-meta">{summaryPairs.join(' · ')}</span>}
        </div>
        <button
          type="button"
          className="a2ui-hdr-btn"
          onClick={() => setEditingSubmitted(true)}
        >
          Edit &amp; Resend
        </button>
      </div>
    )
  }

  return (
    <div
      className="a2ui-shell"
      onKeyDown={(e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
          const primary = findPrimaryAction()
          if (primary) {
            e.preventDefault()
            handleAction(primary)
          }
        }
      }}
    >
      <div className="a2ui-shell-head">
        <div className="a2ui-shell-head-l">
          <span className="a2ui-shell-title">{model.title || 'Interactive Panel'}</span>
          {isStreaming && <span className="a2ui-stream-tag">live</span>}
        </div>
        <div className="a2ui-shell-head-r">
          <button
            type="button"
            className="a2ui-hdr-btn"
            title="Copy as Markdown"
            onClick={() => {
              void navigator.clipboard.writeText(surfaceToMarkdown(model, data))
              ctx?.say?.('Copied surface as Markdown')
            }}
          >
            Copy
          </button>
          <button
            type="button"
            className={`a2ui-hdr-btn${showJson ? ' on' : ''}`}
            title="Inspect A2UI JSON"
            onClick={() => setShowJson((v) => !v)}
          >
            JSON
          </button>
          <button
            type="button"
            className="a2ui-hdr-btn"
            title={collapsed ? 'Expand' : 'Collapse'}
            onClick={() => setCollapsed((v) => !v)}
          >
            {collapsed ? 'Show' : 'Hide'}
          </button>
        </div>
      </div>

      {!collapsed && (
        <div className="a2ui-shell-body">
          {showJson ? (
            <pre className="a2ui-code" data-lang="a2ui">{raw}</pre>
          ) : (
            renderNode(model.root, 0, new Set())
          )}
        </div>
      )}
    </div>
  )
}
