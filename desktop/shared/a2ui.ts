// Google A2UI (Agent-to-User Interface) Protocol Schema, Incremental Streaming Parser & Validator
// Supports standard A2UI JSONL streaming (surfaceUpdate + dataModelUpdate) AND single-JSON fallback.

export type A2UIComponentType =
  | 'Card'
  | 'Stack'
  | 'Grid'
  | 'Tabs'
  | 'Divider'
  | 'Text'
  | 'Badge'
  | 'Metric'
  | 'Progress'
  | 'Checklist'
  | 'Table'
  | 'Diff'
  | 'Code'
  | 'Callout'
  | 'TextInput'
  | 'TextArea'
  | 'Select'
  | 'ChoicePills'
  | 'Toggle'
  | 'Slider'
  | 'TagInput'
  | 'Button'
  | 'ActionBar'

export interface A2UIActionSpec {
  kind?: 'agent' | 'app'
  id: string
  label?: string
  /** When true (default for agent actions), attaches the bound data model to the action payload */
  includeState?: boolean
  /** Optional static payload merged with state */
  payload?: Record<string, unknown>
  /** Optional safe http/https URL for 'open-url' app action */
  href?: string
  /** Optional text to copy for 'copy' app action */
  copyText?: string
}

export interface A2UIOption {
  label: string
  value: string
  description?: string
}

export interface A2UIComponent {
  id: string
  type: A2UIComponentType | string
  children?: string[]
  // Layout
  title?: string
  subtitle?: string
  direction?: 'row' | 'col'
  gap?: number
  align?: 'start' | 'center' | 'end' | 'stretch' | 'between'
  cols?: number
  collapsible?: boolean
  defaultCollapsed?: boolean
  tabs?: { id: string; label: string; child: string }[]
  // Display
  text?: string
  variant?: 'title' | 'body' | 'caption' | 'mono' | 'neutral' | 'accent' | 'ok' | 'warn' | 'danger' | 'info' | 'tip' | 'primary' | 'ghost'
  label?: string
  value?: unknown
  delta?: string
  max?: number
  min?: number
  step?: number
  unit?: string
  items?: { id?: string; label: string; checked?: boolean; bind?: string; meta?: string }[]
  headers?: string[]
  rows?: string[][]
  before?: string
  after?: string
  lang?: string
  code?: string
  // Inputs (two-way bound via JSON Pointer e.g. "/tone" or "/form/name")
  bind?: string
  placeholder?: string
  required?: boolean
  multiline?: boolean
  rowsCount?: number
  multiple?: boolean
  options?: A2UIOption[]
  // Actions
  action?: A2UIActionSpec
  primary?: boolean
  disabled?: boolean
}

export interface A2UISurfaceModel {
  surfaceId: string
  root: string
  title?: string
  subtitle?: string
  badge?: string
  components: Map<string, A2UIComponent>
  dataModel: Record<string, unknown>
  /** True when at least one valid surfaceUpdate arrived */
  ready: boolean
  /** Non-empty if the finished block could not be parsed cleanly */
  error?: string
}

export const A2UI_MAX_COMPONENTS = 120
export const A2UI_MAX_DEPTH = 12

/** Sanitize external URLs strictly to http/https (prevents javascript:/data:/file: injection) */
export function sanitizeA2UIUrl(raw?: string): string | null {
  if (!raw || typeof raw !== 'string') return null
  try {
    const u = new URL(raw.trim())
    if (u.protocol === 'http:' || u.protocol === 'https:') return u.toString()
  } catch {}
  return null
}

/** Read a value from a nested object by JSON Pointer (e.g. "/form/tone" or "tone") */
export function getPointer(obj: Record<string, unknown>, pointer?: string): unknown {
  if (!pointer) return undefined
  const clean = pointer.replace(/^\/+/, '')
  if (!clean) return obj
  const parts = clean.split('/')
  let cur: unknown = obj
  for (const p of parts) {
    if (cur == null || typeof cur !== 'object') return undefined
    cur = (cur as Record<string, unknown>)[p]
  }
  return cur
}

/** Immutably set a value on a nested object by JSON Pointer */
export function setPointer(obj: Record<string, unknown>, pointer: string, value: unknown): Record<string, unknown> {
  const clean = pointer.replace(/^\/+/, '')
  if (!clean) {
    return value && typeof value === 'object' && !Array.isArray(value)
      ? { ...(value as Record<string, unknown>) }
      : obj
  }
  const parts = clean.split('/')
  const clone: Record<string, unknown> = { ...obj }
  let cur: Record<string, unknown> = clone
  for (let i = 0; i < parts.length - 1; i++) {
    const key = parts[i]
    const next = cur[key]
    cur[key] = next && typeof next === 'object' && !Array.isArray(next) ? { ...(next as Record<string, unknown>) } : {}
    cur = cur[key] as Record<string, unknown>
  }
  cur[parts[parts.length - 1]] = value
  return clone
}

/** Repair missing/mismatched closing brackets (`}` / `]`) while respecting JSON strings. */
function repairJsonBrackets(input: string): string {
  const stack: ('}' | ']')[] = []
  let out = ''
  let inStr = false
  let esc = false
  for (let i = 0; i < input.length; i++) {
    const ch = input[i]
    if (inStr) {
      out += ch
      if (esc) esc = false
      else if (ch === '\\') esc = true
      else if (ch === '"') inStr = false
      continue
    }
    if (ch === '"') {
      inStr = true
      out += ch
    } else if (ch === '{') {
      stack.push('}')
      out += ch
    } else if (ch === '[') {
      stack.push(']')
      out += ch
    } else if (ch === '}' || ch === ']') {
      while (stack.length && stack[stack.length - 1] !== ch) {
        out = out.replace(/,\s*$/, '') + stack.pop()!
      }
      if (stack.length && stack[stack.length - 1] === ch) {
        stack.pop()
        out = out.replace(/,\s*$/, '') + ch
      }
    } else {
      out += ch
    }
  }
  if (inStr) out += '"'
  while (stack.length) {
    out = out.replace(/,\s*$/, '') + stack.pop()!
  }
  return out
}

/** Lightweight JSON repair for common LLM glitches (trailing commas, missing closing brackets) */
function tryParseJson(raw: string, allowBracketRepair = true): unknown | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  try {
    return JSON.parse(trimmed)
  } catch {
    const noTrailing = trimmed.replace(/,\s*([}\]])/g, '$1')
    try {
      return JSON.parse(noTrailing)
    } catch {
      if (!allowBracketRepair || (noTrailing[0] !== '{' && noTrailing[0] !== '[')) return null
      try {
        return JSON.parse(repairJsonBrackets(noTrailing))
      } catch {
        return null
      }
    }
  }
}

/**
 * Recursively normalizes a component (supporting flat IDs, nested inline child objects,
 * Google's `{ id, component: { Type: props } }`, and `{ children: { explicitList: [...] } }`)
 * and registers all discovered components into `out`.
 */
function registerComponentTree(
  raw: unknown,
  out: Map<string, A2UIComponent>,
  autoIdPrefix = 'c',
): string | null {
  if (out.size >= A2UI_MAX_COMPONENTS) return null
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>

  let type = ''
  let props: Record<string, unknown> = r
  if (r.component && typeof r.component === 'object' && !Array.isArray(r.component)) {
    const entries = Object.entries(r.component as Record<string, unknown>)
    if (entries.length > 0 && entries[0][1] && typeof entries[0][1] === 'object') {
      type = entries[0][0]
      props = entries[0][1] as Record<string, unknown>
    }
  } else if (typeof r.type === 'string' && r.type.trim()) {
    type = r.type.trim()
  }
  if (!type) return null

  const id =
    typeof r.id === 'string' && r.id.trim()
      ? r.id.trim()
      : `${autoIdPrefix}_${out.size + 1}`

  // Normalize `children`: supports string[], inline component objects[], or { explicitList: [...] }
  let rawChildren: unknown[] | undefined
  if (Array.isArray(props.children)) {
    rawChildren = props.children
  } else if (props.children && typeof props.children === 'object') {
    const cl = (props.children as Record<string, unknown>).explicitList
    if (Array.isArray(cl)) rawChildren = cl
  }

  let childIds: string[] | undefined
  if (rawChildren) {
    childIds = []
    for (let i = 0; i < rawChildren.length; i++) {
      const item = rawChildren[i]
      if (typeof item === 'string' && item.trim()) {
        childIds.push(item.trim())
      } else if (item && typeof item === 'object') {
        const nestedId = registerComponentTree(item, out, `${id}_${i}`)
        if (nestedId) childIds.push(nestedId)
      }
    }
  }

  // Also support inline `child` objects inside `Tabs`
  let normTabs = props.tabs as A2UIComponent['tabs']
  if (Array.isArray(props.tabs)) {
    normTabs = props.tabs
      .map((t, idx) => {
        if (!t || typeof t !== 'object') return null
        const tr = t as Record<string, unknown>
        const tabId = typeof tr.id === 'string' && tr.id.trim() ? tr.id.trim() : `${id}_tab_${idx}`
        const tabLabel = typeof tr.label === 'string' ? tr.label : `Tab ${idx + 1}`
        let childRef = ''
        if (typeof tr.child === 'string') childRef = tr.child
        else if (tr.child && typeof tr.child === 'object') {
          childRef = registerComponentTree(tr.child, out, `${tabId}_body`) ?? ''
        }
        return childRef ? { id: tabId, label: tabLabel, child: childRef } : null
      })
      .filter((x): x is { id: string; label: string; child: string } => Boolean(x))
  }

  const comp: A2UIComponent = {
    ...(props as Record<string, unknown>),
    id,
    type,
    ...(props.gap !== undefined && props.gap !== '' && Number.isFinite(Number(props.gap)) ? { gap: Number(props.gap) } : {}),
    ...(props.cols !== undefined && props.cols !== '' && Number.isFinite(Number(props.cols)) ? { cols: Number(props.cols) } : {}),
    ...(childIds !== undefined ? { children: childIds } : {}),
    ...(normTabs !== undefined ? { tabs: normTabs } : {}),
  }
  out.set(id, comp)
  return id
}

/** Ensures `model.root` resolves to a real component; wraps orphan top-level siblings in a vertical Stack. */
function ensureValidRoot(model: A2UISurfaceModel) {
  if (!model.ready || model.components.size === 0) return
  if (model.root && model.components.has(model.root)) return

  const referenced = new Set<string>()
  for (const c of model.components.values()) {
    for (const cid of c.children ?? []) referenced.add(cid)
    for (const t of c.tabs ?? []) referenced.add(t.child)
  }

  const orphans: string[] = []
  for (const id of model.components.keys()) {
    if (!referenced.has(id)) orphans.push(id)
  }

  if (orphans.length === 1) {
    model.root = orphans[0]
    return
  }
  if (orphans.length > 1) {
    const rootId = model.root && !model.components.has(model.root) ? model.root : '__a2ui_root'
    model.components.set(rootId, {
      id: rootId,
      type: 'Stack',
      direction: 'col',
      gap: 12,
      children: orphans,
    })
    model.root = rootId
    return
  }

  const first = model.components.keys().next().value
  if (first) model.root = first
}

function applyMessage(model: A2UISurfaceModel, msg: Record<string, unknown>) {
  // 1) surfaceUpdate / updateComponents
  const su = (msg.surfaceUpdate ?? msg.updateComponents ?? (msg.components ? msg : null)) as Record<string, unknown> | null
  if (su && typeof su === 'object') {
    if (typeof su.surfaceId === 'string' && su.surfaceId.trim()) model.surfaceId = su.surfaceId.trim()
    if (typeof su.root === 'string' && su.root.trim()) model.root = su.root.trim()
    if (typeof su.title === 'string') model.title = su.title
    if (typeof su.subtitle === 'string') model.subtitle = su.subtitle
    if (typeof su.badge === 'string') model.badge = su.badge
    if (Array.isArray(su.components)) {
      for (const rawComp of su.components) {
        if (model.components.size >= A2UI_MAX_COMPONENTS) break
        const regId = registerComponentTree(rawComp, model.components)
        if (regId && !model.root) model.root = regId
      }
      if (model.components.size > 0) model.ready = true
    }
  }

  // 2) dataModelUpdate / updateDataModel / data
  const dm = (msg.dataModelUpdate ?? msg.updateDataModel ?? (msg.data && typeof msg.data === 'object' ? { path: '/', contents: msg.data } : null)) as Record<string, unknown> | null
  if (dm && typeof dm === 'object') {
    const path = typeof dm.path === 'string' ? dm.path : '/'
    const contents = dm.contents ?? dm.value ?? dm.data
    if (contents !== undefined) {
      model.dataModel = setPointer(model.dataModel, path, contents)
    }
  }
}

/**
 * Incrementally parses an A2UI payload (JSONL or single JSON object).
 * Safe to call on every streaming token without throwing.
 */
export function parseA2UIPayload(raw: string, isStreaming = false): A2UISurfaceModel {
  const model: A2UISurfaceModel = {
    surfaceId: 'surface',
    root: '',
    components: new Map(),
    dataModel: {},
    ready: false,
  }

  const text = raw.trim()
  if (!text) return model

  // Try whole-payload JSON first (handles pretty-printed single JSON object or JSON array)
  const whole = tryParseJson(text, !isStreaming)
  if (whole) {
    if (Array.isArray(whole)) {
      for (const item of whole) {
        if (item && typeof item === 'object') applyMessage(model, item as Record<string, unknown>)
      }
    } else if (typeof whole === 'object') {
      applyMessage(model, whole as Record<string, unknown>)
    }
    if (!model.ready && !isStreaming) {
      model.error = 'A2UI payload contained no valid components.'
    } else {
      ensureValidRoot(model)
    }
    return model
  }

  // Incremental JSONL line-by-line parse (ideal for streaming!)
  const lines = text.split('\n')
  let parsedLines = 0
  for (const line of lines) {
    const obj = tryParseJson(line, !isStreaming)
    if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
      applyMessage(model, obj as Record<string, unknown>)
      parsedLines++
    }
  }

  if (!model.ready && !isStreaming && parsedLines === 0) {
    model.error = 'Could not parse A2UI JSON payload.'
  } else {
    ensureValidRoot(model)
  }
  return model
}

/** Convert an A2UI surface + current user form values into clean human-readable Markdown */
export function surfaceToMarkdown(model: A2UISurfaceModel, data: Record<string, unknown>, actionLabel?: string): string {
  const lines: string[] = []
  if (model.title) lines.push(`**${model.title}**${actionLabel ? ` — *${actionLabel}*` : ''}`)
  else if (actionLabel) lines.push(`**${actionLabel}**`)

  const entries = Object.entries(data).filter(([, v]) => v !== undefined && v !== '')
  for (const [k, v] of entries) {
    const label = k.replace(/[_-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
    if (Array.isArray(v)) {
      lines.push(`- **${label}:** ${v.join(', ') || 'None'}`)
    } else if (typeof v === 'boolean') {
      lines.push(`- **${label}:** ${v ? 'On' : 'Off'}`)
    } else if (typeof v === 'object' && v !== null) {
      lines.push(`- **${label}:** \`${JSON.stringify(v)}\``)
    } else {
      lines.push(`- **${label}:** ${String(v)}`)
    }
  }
  return lines.join('\n') || actionLabel || 'Submitted form'
}

/**
 * Compact A2UI system prompt spec (~320 tokens) injected into Sunless Room agents.
 * Uses positive grounding: plain markdown for normal prose, A2UI only when interactive UI beats text.
 */
export const A2UI_PROMPT_SPEC = [
  'Interactive UI (Google A2UI):',
  '- Write simple answers, explanations, and casual chat in plain markdown.',
  '- NEVER ask 2+ clarifying questions as a plain numbered/bulleted text list when you can let the person click instead. Whenever you need preferences/configuration from the user, are proposing options to choose from, showing a multi-metric summary/comparison, or asking confirmation before a major action, proactively emit a fenced ```a2ui block using JSONL (one JSON object per line) — the user should never have to ask for UI:',
  '  Line 1: {"surfaceUpdate":{"surfaceId":"id","root":"root","title":"Title","badge":"Optional","components":[{"id":"root","type":"Stack","direction":"col","gap":12,"children":[...]}]}}',
  '  Line 2: {"dataModelUpdate":{"surfaceId":"id","path":"/","contents":{...initial values...}}}',
  '- Allowed component types (each has unique "id" and "type"):',
  '  Layout: Card (title, subtitle, children), Stack (direction:"row"|"col", gap, align, children), Grid (cols:2|3|4, children), Tabs (tabs:[{id,label,child}]), Divider.',
  '  Display: Text (text, variant:"title"|"body"|"caption"|"mono"), Badge (label, variant:"neutral"|"accent"|"ok"|"warn"|"danger"), Metric (label, value, delta), Progress (label, value, max), Checklist (items:[{label,checked,bind}]), Table (headers, rows), Diff (before, after), Code (lang, code), Callout (variant:"info"|"warn"|"tip", text).',
  '  Inputs (bind via JSON pointer e.g. "/tone"): TextInput (label, bind, placeholder, required), TextArea (label, bind, placeholder, rowsCount), Select (label, bind, options:[{label,value}]), ChoicePills (label, bind, multiple, options:[{label,value}]), Toggle (label, bind), Slider (label, bind, min, max, step, unit), TagInput (label, bind, placeholder).',
  '  Actions: ActionBar (children), Button (label, variant:"primary"|"ghost"|"danger", primary, action:{kind:"agent"|"app", id, label, includeState:true}).',
  '- Keep surfaces tight, scannable, and directly actionable. When the user clicks an agent button, their bound state is returned to you on the next turn.',
].join('\n')
