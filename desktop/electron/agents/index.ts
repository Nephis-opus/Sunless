import type { Access, AgentInfo, Act, Connector, Usage } from '../../shared/types'
import type { Tool } from '../hands'
import { limitOf, type TurnImage, type Update } from './parse'
import { chat, listModels } from './http'
import { checkKimiAccounts, getKimiVault } from '../auth/kimi'
import { checkCodexPool, decodeCodexPool, mergeCodexPoolUpdate } from '../auth/codex'

export type Input = {
  prompt: string
  imagePrompt?: string
  system: string
  history?: string[]
  cacheKey?: string
  cwd: string
  access: Access
  model?: string
  session?: string
  allow?: string[]
  hands?: string
  tools?: Tool[]
  fresh?: boolean
  shouldStopAfterTools?: () => boolean
}

export type Result = {
  text: string
  acts: Act[]
  images?: TurnImage[]
  session?: string
  usage?: Usage
  denied: string[]
  error?: string
  limit?: { until: number; reason: string }
  ms: number
}

export type Running = { done: Promise<Result>; stop: () => void }

type Def = Omit<AgentInfo, 'found' | 'ready' | 'model' | 'models' | 'note' | 'bin' | 'version'> & {
  key?: string
  provider?: string
}

export const CATALOG: Def[] = [
  {
    id: 'codex-oauth',
    name: 'ChatGPT / Codex',
    short: 'Codex',
    maker: 'OpenAI subscription',
    via: 'oauth',
    key: 'codex-oauth',
    provider: 'codex-oauth',
    tools: true,
    mark: 'codex',
    good: 'Building, running and fixing tests',
    alphabet: '.-01',
  },
  {
    id: 'kimi',
    name: 'Moonshot Kimi',
    short: 'Kimi',
    maker: 'Moonshot AI',
    via: 'oauth',
    key: 'kimi',
    provider: 'kimi',
    tools: true,
    mark: 'kimi',
    good: 'Stacked Kimi accounts with live models and reasoning effort',
    alphabet: '.,oO0@',
  },
]

export const providerOf = (d: Def) => d.provider ?? d.id

export function useConnectors(_list: Connector[] = []) {}

export const def = (id: string) => CATALOG.find((d) => d.id === id)

export function persistKeyUpdate(
  keys: Record<string, string>,
  k: string,
  v: string,
  onSave?: (k: string, v: string) => void,
) {
  if (k === 'codex-oauth') {
    const merged = mergeCodexPoolUpdate(keys[k] ?? '', v)
    if (merged) {
      keys[k] = merged
      onSave?.(k, merged)
    }
    return
  }
  keys[k] = v
  onSave?.(k, v)
}

const failed = (error: string): Result => ({ text: '', acts: [], denied: [], error, ms: 0 })

async function checkKimi(
  d: Def,
  chosenModel: string | undefined,
  base: Omit<AgentInfo, 'found' | 'ready'>,
): Promise<AgentInfo> {
  const vault = getKimiVault()
  const creds = vault?.credentials('kimi') ?? []
  if (!creds.length) return { ...base, found: false, ready: false, models: [], model: chosenModel }
  try {
    const check = await checkKimiAccounts(
      creds,
      (id, status, warning) => vault?.markStatus(id, status, warning),
      (id, nextToken) => vault?.updateToken(id, nextToken),
      (id, patch) => vault?.updateMeta?.(id, patch),
    )
    const models = check.models
    const picked =
      (chosenModel && models.includes(chosenModel) ? chosenModel : undefined) ??
      models.find((m) => /^kimi-k3-agent-high$/i.test(m)) ??
      models.find((m) => /-high$/i.test(m)) ??
      models[0] ??
      chosenModel
    const subAccounts = creds.map((c, idx) => {
      const r = check.results.find((item) => item.id === c.id)
      const email = typeof c.meta?.email === 'string' && c.meta.email ? c.meta.email : undefined
      return {
        id: c.id,
        account: email || c.name || c.identifier || c.id,
        tier: c.plan || 'Kimi',
        modelCount: check.liveModels.length || undefined,
        active: Boolean(c.active ?? idx === 0),
        ready: Boolean(r?.ok),
        note: r?.reason,
      }
    })
    const activeSub = subAccounts.find((s) => s.active) ?? subAccounts[0]
    const note = check.ok
      ? `${check.working}/${check.total} active${check.liveModels.length ? ` · ${check.liveModels.length} live models` : ''}`
      : (check.results[0]?.reason || 'Kimi session check failed')
    return {
      ...base,
      found: true,
      ready: check.ok && models.length > 0,
      models,
      model: picked,
      note,
      subscription: {
        account: activeSub?.account || creds[0].name,
        tier: `${check.working}/${check.total}`,
        accounts: subAccounts,
      },
    }
  } catch (e) {
    return { ...base, found: true, ready: false, models: [], model: chosenModel, note: (e as Error).message }
  }
}

async function checkCodex(
  d: Def,
  raw: string,
  chosenModel: string | undefined,
  base: Omit<AgentInfo, 'found' | 'ready'>,
  onKeyUpdate?: (k: string, v: string) => void,
): Promise<AgentInfo> {
  if (!raw) return { ...base, found: false, ready: false, models: [], model: chosenModel }
  const pool = decodeCodexPool(raw)
  if (!pool.accounts.length) return { ...base, found: false, ready: false, models: [], model: chosenModel }
  try {
    const check = await checkCodexPool(raw, (enc) => onKeyUpdate?.(d.key!, enc))
    const picked = chosenModel && check.models.includes(chosenModel) ? chosenModel : (chosenModel || check.models[0])
    const note = check.models.length ? (check.note ?? base.note) : [check.note, 'No models returned from Codex endpoint'].filter(Boolean).join(' · ')
    return { ...base, found: true, ready: check.models.length > 0, models: check.models, model: picked, note, subscription: check.subscription }
  } catch (e) {
    return { ...base, found: true, ready: false, models: [], model: chosenModel, note: e instanceof Error ? e.message : String(e) }
  }
}

export async function detect(
  keys: Record<string, string>,
  models: Record<string, string>,
  health: Record<string, string>,
  onKeyUpdate?: (k: string, v: string) => void,
): Promise<AgentInfo[]> {
  return Promise.all(
    CATALOG.map((d) => {
      const base = { ...d, key: undefined, model: models[d.id], note: health[d.id] }
      if (d.id === 'codex-oauth') return checkCodex(d, keys[d.key!] ?? '', models[d.id], base, onKeyUpdate)
      return checkKimi(d, models[d.id], base)
    }),
  )
}

export async function syncAgents(
  prev: AgentInfo[],
  keys: Record<string, string>,
  models: Record<string, string>,
  health: Record<string, string>,
  onKeyUpdate?: (k: string, v: string) => void,
): Promise<AgentInfo[]> {
  if (!prev.length) return detect(keys, models, health, onKeyUpdate)
  const byId = new Map(prev.map((a) => [a.id, a]))
  return Promise.all(
    CATALOG.map(async (d): Promise<AgentInfo> => {
      const old = byId.get(d.id)
      const base = { ...d, key: undefined, model: models[d.id], note: health[d.id] }
      if (d.id === 'codex-oauth') {
        if (!old) return checkCodex(d, keys[d.key!] ?? '', models[d.id], base, onKeyUpdate)
        const raw = keys[d.key!] ?? ''
        const hasKey = !!raw
        const oldAccounts = old.subscription?.accounts ?? []
        if (hasKey && oldAccounts.length > 0 && raw.trim().startsWith('{')) {
          const pool = decodeCodexPool(raw)
          const oldActive = oldAccounts.find((a) => a.active)?.id ?? ''
          if (pool.accounts.length !== oldAccounts.length || pool.activeId !== oldActive) {
            return checkCodex(d, raw, models[d.id], base, onKeyUpdate)
          }
        }
        if (hasKey === old.found) {
          return { ...base, found: old.found, ready: old.ready, models: old.models, model: models[d.id] || old.models?.[0], note: old.note ?? base.note, subscription: old.subscription }
        }
        return checkCodex(d, raw, models[d.id], base, onKeyUpdate)
      }
      if (!old) return checkKimi(d, models[d.id], base)
      const creds = getKimiVault()?.credentials('kimi') ?? []
      const oldAccounts = old.subscription?.accounts ?? []
      if (creds.length !== oldAccounts.length || creds.some((c, i) => oldAccounts[i]?.id !== c.id) || !old.ready) {
        return checkKimi(d, models[d.id], base)
      }
      const chosen = models[d.id]
      const fallbackModel =
        (chosen && old.models?.includes(chosen) ? chosen : undefined) ??
        old.models?.find((m) => /-high$/i.test(m)) ??
        chosen ??
        old.models?.[0]
      return { ...base, found: old.found, ready: old.ready, models: old.models, model: fallbackModel, note: old.note ?? base.note, subscription: old.subscription }
    }),
  )
}

export async function modelsFor(id: string, keys: Record<string, string>, onKeyUpdate?: (k: string, v: string) => void) {
  const d = def(id)
  if (!d) return []
  return listModels(providerOf(d), keys[d.key ?? ''] ?? '', d.key && onKeyUpdate ? (v) => onKeyUpdate(d.key!, v) : undefined)
}

export async function testAgent(
  id: string,
  keys: Record<string, string>,
  models: Record<string, string>,
  health: Record<string, string>,
  onKeyUpdate?: (k: string, v: string) => void,
): Promise<{ agent: AgentInfo; note: string; models: string[] }> {
  const d = def(id)
  if (!d) throw new Error(`Unknown agent ${id}`)
  const base = { ...d, key: undefined, model: models[d.id], note: health[d.id] }
  if (d.id === 'codex-oauth') {
    const info = await checkCodex(d, keys[d.key!] ?? '', models[d.id], base, onKeyUpdate)
    if (!info.found) throw new Error('Not signed in with ChatGPT / Codex')
    if (!info.ready) throw new Error(info.note || 'Codex connection failed')
    const list = info.models ?? []
    const note = [info.note || 'Connected', list.length ? `${list.length} models` : ''].filter(Boolean).join(' · ')
    return { agent: info, note, models: list }
  }
  const info = await checkKimi(d, models[d.id], base)
  if (!info.found) throw new Error('No Kimi accounts stacked in Cookies')
  if (!info.ready) throw new Error(info.note || 'Kimi connection failed')
  const list = info.models ?? []
  const note = [info.note || 'Connected', list.length ? `${list.length} models` : ''].filter(Boolean).join(' · ')
  return { agent: info, note, models: list }
}

export function run(
  id: string,
  input: Input,
  keys: Record<string, string>,
  onUpdate: (u: Update) => void,
  onKeyUpdate?: (k: string, v: string) => void,
): Running {
  const d = def(id)
  if (!d) return { done: Promise.resolve(failed(`Unknown agent ${id}`)), stop() {} }
  const ctl = new AbortController()
  const t0 = Date.now()
  const collectedActs: Act[] = []
  const done = chat(
    providerOf(d),
    keys[d.key ?? ''] ?? '',
    input.model ?? '',
    input.system,
    input.prompt,
    ctl.signal,
    (delta) => onUpdate({ delta }),
    input.history,
    input.cacheKey,
    {
      tools: input.tools,
      cwd: input.cwd,
      access: input.access,
      onActs: (acts) => {
        collectedActs.push(...acts)
        onUpdate({ acts })
      },
      onWorking: (working) => onUpdate({ working }),
      onKeyUpdate: d.key && onKeyUpdate ? (v) => onKeyUpdate(d.key!, v) : undefined,
      shouldStopAfterTools: input.shouldStopAfterTools,
      imagePrompt: input.imagePrompt,
    },
  )
    .then((r) => ({ text: r.text, acts: r.acts ?? [], usage: r.usage, denied: [], ms: Date.now() - t0 }))
    .catch((e: Error) => {
      const error = ctl.signal.aborted ? 'Stopped' : e.message
      const lim = limitOf(error)
      return { ...failed(error), acts: collectedActs, limit: lim ? { until: lim.until, reason: error } : undefined, ms: Date.now() - t0 }
    })
  return { done, stop: () => ctl.abort() }
}
