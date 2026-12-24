// Model types, catalog grouping, and effort variant helpers for Sunless (Kimi & Codex).

export type ModelProviderId = 'kimi' | 'codex'

export type CatalogModel = {
  id: string
  name: string
  provider: ModelProviderId
  context?: string
  capabilities: string[]
  description: string
  agentId?: string
  agentName?: string
  mark?: string
}

export type ModelGroupVariant = {
  label: string
  order: number
  isVariant: boolean
  model: CatalogModel
}

export type ModelGroup = {
  provider: ModelProviderId
  baseId: string
  title: string
  variants: ModelGroupVariant[]
}

export type ModelProviderMeta = {
  id: ModelProviderId
  label: string
  mark: string
  subtitle: string
}

export const MODEL_PROVIDERS: ModelProviderMeta[] = [
  { id: 'kimi', label: 'Kimi', mark: 'kimi', subtitle: 'Moonshot AI live models with reasoning effort and web search' },
  { id: 'codex', label: 'ChatGPT / Codex', mark: 'codex', subtitle: 'OpenAI subscription frontier models for coding, reasoning & agentic tasks' },
]

// Live models are fetched upstream; Codex includes catalog fallbacks when signed in before live probe completes.
export const MODEL_CATALOG: CatalogModel[] = [
  ...(['high', 'xhigh', 'max', 'medium', 'low'] as const).map((effort): CatalogModel => ({
    id: `gpt-6-luna-${effort}`,
    name: `GPT-6 Luna (${effort === 'xhigh' ? 'X-High' : effort.charAt(0).toUpperCase() + effort.slice(1)})`,
    provider: 'codex',
    context: '400K tokens',
    capabilities: ['chat', 'reasoning', 'code', 'tools', 'streaming'],
    description: `Next-generation GPT-6 Luna in ChatGPT / Codex (${effort} reasoning).`,
    agentId: 'codex-oauth',
    mark: 'codex',
  })),
  ...(['high', 'xhigh', 'max', 'ultra', 'medium', 'low'] as const).map((effort): CatalogModel => ({
    id: `gpt-5.6-terra-${effort}`,
    name: `GPT-5.6 Terra (${effort === 'xhigh' ? 'X-High' : effort.charAt(0).toUpperCase() + effort.slice(1)})`,
    provider: 'codex',
    context: '400K tokens',
    capabilities: ['chat', 'reasoning', 'code', 'tools', 'streaming'],
    description: `High-capacity GPT-5.6 Terra in ChatGPT / Codex (${effort} reasoning).`,
    agentId: 'codex-oauth',
    mark: 'codex',
  })),
  ...(['high', 'xhigh', 'max', 'medium', 'low'] as const).map((effort): CatalogModel => ({
    id: `gpt-5.6-luna-${effort}`,
    name: `GPT-5.6 Luna (${effort === 'xhigh' ? 'X-High' : effort.charAt(0).toUpperCase() + effort.slice(1)})`,
    provider: 'codex',
    context: '400K tokens',
    capabilities: ['chat', 'reasoning', 'code', 'tools', 'streaming'],
    description: `Fast, capable GPT-5.6 Luna in ChatGPT / Codex (${effort} reasoning).`,
    agentId: 'codex-oauth',
    mark: 'codex',
  })),
]

const VARIANT_PATTERNS: { regex: RegExp; label: string; order: number }[] = [
  { regex: /-(?:thinking-search|think-search)$/i, label: 'Thinking + Search', order: 4 },
  { regex: /-(?:thinking|think)$/i, label: 'Thinking', order: 2 },
  { regex: /-search$/i, label: 'Search', order: 3 },
  { regex: /-highspeed$/i, label: 'Highspeed', order: 5 },
  { regex: /-ultra$/i, label: 'Ultra', order: -2 },
  { regex: /-max$/i, label: 'Max', order: -1 },
  { regex: /-(?:xhigh|extra-high)$/i, label: 'X-High', order: 0 },
  { regex: /-extra-low$/i, label: 'Extra-Low', order: 4 },
  { regex: /-minimal$/i, label: 'Minimal', order: 5 },
  { regex: /-high$/i, label: 'High', order: 1 },
  { regex: /-medium$/i, label: 'Medium', order: 2 },
  { regex: /-low$/i, label: 'Low', order: 3 },
  { regex: /-none$/i, label: 'None', order: 6 },
]

export function getModelVariantInfo(model: Pick<CatalogModel, 'id'>): {
  baseId: string
  label: string
  order: number
  isVariant: boolean
} {
  const id = (model.id || '').trim()
  const lower = id.toLowerCase()
  for (const p of VARIANT_PATTERNS) {
    const match = p.regex.exec(lower)
    if (match) {
      return {
        baseId: id.slice(0, match.index),
        label: p.label,
        order: p.order,
        isVariant: true,
      }
    }
  }
  return { baseId: id, label: 'Base', order: 1, isVariant: false }
}

export function getCleanModelTitle(name: string, baseId: string): string {
  let clean = (name || baseId).trim()
  clean = clean.replace(/\s*\((?:Ultra|Max|High|Medium|Low|Extra-Low|Minimal|None|XHigh|X-High|Thinking|Search|Default|Highspeed)\)/gi, '')
  clean = clean.replace(/\b(?:Ultra|Max|High|Medium|Low|Extra-Low|Minimal|None|XHigh|X-High|Xhigh)\b/gi, '')
  clean = clean.replace(/\s+(?:Thinking\s+Search|Thinking|Search|Highspeed|Flagship)$/gi, '')
  clean = clean.replace(/\s{2,}/g, ' ')
  return clean.trim() || baseId
}

export function groupModelsList(models: CatalogModel[]): ModelGroup[] {
  const map = new Map<string, ModelGroup>()

  for (const m of models) {
    const info = getModelVariantInfo(m)
    const key = `${m.provider}::${info.baseId.toLowerCase()}`
    let group = map.get(key)
    if (!group) {
      group = {
        provider: m.provider,
        baseId: info.baseId,
        title: getCleanModelTitle(m.name, info.baseId),
        variants: [],
      }
      map.set(key, group)
    }
    group.variants.push({
      label: info.label,
      order: info.order,
      isVariant: info.isVariant,
      model: m,
    })
  }

  for (const group of map.values()) {
    group.variants.sort((a, b) => a.order - b.order || a.label.localeCompare(b.label))
  }

  return [...map.values()]
}

export type EffortKey = 'none' | 'minimal' | 'extra-low' | 'low' | 'medium' | 'high' | 'xhigh' | 'max' | 'ultra'

export type ThinkingOption = {
  effort: EffortKey
  label: string
  shortLabel: string
  modelId: string
  order: number
}

export type ModelFamily = {
  baseId: string
  title: string
  options: ThinkingOption[]
}

const EFFORT_META: { regex: RegExp; effort: EffortKey; label: string; shortLabel: string; order: number }[] = [
  { regex: /-none$/i, effort: 'none', label: 'Off', shortLabel: 'Off', order: 0 },
  { regex: /-minimal$/i, effort: 'minimal', label: 'Minimal', shortLabel: 'Min', order: 1 },
  { regex: /-extra-low$/i, effort: 'extra-low', label: 'Extra Low', shortLabel: 'X-Low', order: 2 },
  { regex: /-low$/i, effort: 'low', label: 'Low', shortLabel: 'Low', order: 3 },
  { regex: /-medium$/i, effort: 'medium', label: 'Medium', shortLabel: 'Med', order: 4 },
  { regex: /-high$/i, effort: 'high', label: 'High', shortLabel: 'High', order: 5 },
  { regex: /-(?:xhigh|extra-high)$/i, effort: 'xhigh', label: 'X-High', shortLabel: 'X-High', order: 6 },
  { regex: /-max$/i, effort: 'max', label: 'Max', shortLabel: 'Max', order: 7 },
  { regex: /-ultra$/i, effort: 'ultra', label: 'Ultra', shortLabel: 'Ultra', order: 8 },
]

export function extractEffortKey(modelId: string): { baseId: string; effort: EffortKey; order: number; label: string; shortLabel: string } {
  const id = (modelId || '').trim()
  for (const m of EFFORT_META) {
    const match = m.regex.exec(id)
    if (match) {
      return { baseId: id.slice(0, match.index), effort: m.effort, order: m.order, label: m.label, shortLabel: m.shortLabel }
    }
  }
  return { baseId: id, effort: 'high', order: 5, label: 'Default', shortLabel: 'Def' }
}

export function formatBaseModelName(modelId: string): string {
  const base = extractEffortKey(modelId).baseId
  if (!base) return ''
  const lower = base.toLowerCase()
  if (lower === 'kimi-k3-agent' || lower === 'k3-agent') return 'Kimi K3'
  if (lower === 'kimi-k2d6-chat' || lower === 'k2d6-chat') return 'Kimi Instant'
  const kMatch = lower.match(/^(?:kimi-)?k(\d+)(?:d(\d+))?(-agent)?(-preview)?$/)
  if (kMatch) {
    const ver = kMatch[2] ? `${kMatch[1]}.${kMatch[2]}` : kMatch[1]
    const suffix = kMatch[4] ? ' Preview' : ''
    return `Kimi K${ver}${suffix}`
  }
  const gptMatch = lower.match(/^gpt-([\d.]+)(?:-(.+))?$/)
  if (gptMatch) {
    const rest = gptMatch[2] ? ' ' + gptMatch[2].split('-').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ') : ''
    return `GPT-${gptMatch[1]}${rest}`
  }
  return base.split('-').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ')
}

export type CodexEffort = 'low' | 'medium' | 'high' | 'xhigh' | 'max' | 'ultra'

export const CODEX_REASONING_LEVELS: readonly CodexEffort[] = ['high', 'xhigh', 'max', 'ultra', 'medium', 'low']

const CODEX_EFFORT_SET = new Set<string>(CODEX_REASONING_LEVELS)

export type ResolvedCodexModel = {
  upstreamModel: string
  effort?: CodexEffort
}

export function resolveCodexModel(modelName: string): ResolvedCodexModel {
  const cleaned = (modelName || '').trim().replace(/^codex\//i, '')
  const lower = cleaned.toLowerCase()
  const suffixes: [string, CodexEffort][] = [
    ['-extra-high', 'xhigh'],
    ['-ultra', 'ultra'],
    ['-max', 'max'],
    ['-xhigh', 'xhigh'],
    ['-high', 'high'],
    ['-medium', 'medium'],
    ['-low', 'low'],
  ]
  for (const [suffix, effort] of suffixes) {
    if (lower.endsWith(suffix) && cleaned.length > suffix.length) {
      return { upstreamModel: cleaned.slice(0, -suffix.length), effort }
    }
  }
  return { upstreamModel: cleaned }
}

export function expandCodexModels(entries: { slug: string; levels?: string[] }[]): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const entry of entries) {
    const slug = entry.slug.trim()
    if (!slug) continue
    if (CODEX_EFFORT_SET.has(slug.split('-').pop()?.toLowerCase() ?? '')) {
      if (!seen.has(slug)) { seen.add(slug); out.push(slug) }
      continue
    }
    const rawLevels = (entry.levels ?? [])
      .map((l) => l.trim().toLowerCase())
      .filter((l): l is CodexEffort => CODEX_EFFORT_SET.has(l))
    const levels: CodexEffort[] = rawLevels.length
      ? CODEX_REASONING_LEVELS.filter((l) => rawLevels.includes(l))
      : ['high', 'xhigh', 'max', 'medium', 'low']
    for (const level of levels) {
      const id = `${slug}-${level}`
      if (!seen.has(id)) { seen.add(id); out.push(id) }
    }
  }
  return out
}

export function codexFallbackIds(): string[] {
  return MODEL_CATALOG.filter((m) => m.agentId === 'codex-oauth').map((m) => m.id)
}

export function buildAgentModelFamilies(liveIds: string[]): ModelFamily[] {
  const map = new Map<string, ModelFamily>()
  const seen = new Set<string>()
  for (const raw of liveIds) {
    const id = (raw || '').trim()
    if (!id || seen.has(id)) continue
    seen.add(id)
    const info = extractEffortKey(id)
    const key = info.baseId.toLowerCase()
    let fam = map.get(key)
    if (!fam) {
      fam = {
        baseId: info.baseId,
        title: formatBaseModelName(info.baseId),
        options: [],
      }
      map.set(key, fam)
    }
    if (!fam.options.some((o) => o.effort === info.effort)) {
      fam.options.push({
        effort: info.effort,
        label: info.label,
        shortLabel: info.shortLabel,
        modelId: id,
        order: info.order,
      })
    }
  }
  for (const fam of map.values()) {
    fam.options.sort((a, b) => a.order - b.order)
  }
  return [...map.values()]
}

export function pickThinkingOption(family: ModelFamily, preferred: EffortKey, fallback: EffortKey = 'high'): string {
  if (!family.options.length) return family.baseId
  return (
    family.options.find((o) => o.effort === preferred)?.modelId ??
    family.options.find((o) => o.effort === fallback)?.modelId ??
    family.options[0].modelId
  )
}

export function getAgentThinkingState(selected: string | undefined, fallback: string | undefined, liveIds: string[]) {
  const families = buildAgentModelFamilies(liveIds)
  const activeModelId = (selected || fallback || liveIds[0] || '').trim()
  const activeInfo = extractEffortKey(activeModelId)
  const family = families.find((f) => f.baseId.toLowerCase() === activeInfo.baseId.toLowerCase()) ?? families[0]
  const activeIndex = family ? family.options.findIndex((o) => o.modelId === activeModelId) : -1
  const resolvedIndex = activeIndex >= 0 ? activeIndex : (family && family.options.length ? 0 : -1)
  return {
    families,
    family,
    activeModelId,
    activeEffort: activeInfo.effort,
    activeIndex: resolvedIndex,
  }
}
