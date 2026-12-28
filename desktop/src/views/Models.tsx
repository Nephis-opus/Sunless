import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react'
import { MODEL_CATALOG, MODEL_PROVIDERS, groupModelsList, resolveCodexModel, type CatalogModel, type ModelGroup, type ModelProviderId } from '../../shared/models'
import type { AgentInfo } from '../../shared/types'
import { Loader, Mark } from '../ui/bits'
import { IconCheck, IconChevron, IconCopy, IconForward, IconReload } from '../ui/icons'
import { modelName } from '../ui/ModelPicker'
import { desk, reload, unavailable, useApp } from '../lib/desk'
import type { View } from '../App'

type KimiLiveModelDto = {
  id: string
  displayName: string
  description?: string
  scenario: string
  reasoningEffortOptions?: { effort: string; displayName: string; description?: string }[]
  contextLengthOptions?: { contextLength: string; displayName: string; available?: boolean }[]
}

const KIMI_EFFORT_SLUGS: Record<string, string> = {
  REASONING_EFFORT_NONE: 'none',
  REASONING_EFFORT_MINIMAL: 'minimal',
  REASONING_EFFORT_LOW: 'low',
  REASONING_EFFORT_MEDIUM: 'medium',
  REASONING_EFFORT_HIGH: 'high',
  REASONING_EFFORT_XHIGH: 'xhigh',
  REASONING_EFFORT_MAX: 'max',
}

function formatEffortSuffix(id: string): string {
  const { effort } = resolveCodexModel(id)
  if (!effort) return ''
  return effort === 'xhigh' ? 'X-High' : effort.charAt(0).toUpperCase() + effort.slice(1)
}

export function ModelsView({ go, say }: { go: (v: View) => void; say: (text: string) => void }) {
  const agents = useApp((s) => s.agents)
  const settings = useApp((s) => s.settings)

  const [kimiLive, setKimiLive] = useState<CatalogModel[]>([])
  const [loadingLive, setLoadingLive] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [liveError, setLiveError] = useState('')
  const [openMenuCard, setOpenMenuCard] = useState<string | null>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)

  const kimiAgent = useMemo(() => agents.find((a) => a.id === 'kimi'), [agents])
  const codexAgent = useMemo(() => agents.find((a) => a.id === 'codex-oauth'), [agents])

  const loadLiveModels = useCallback(async (forceRefresh = false): Promise<boolean> => {
    setLoadingLive(true)
    setLiveError('')
    try {
      const collected: CatalogModel[] = []
      const res = await desk.call('kimi:models', forceRefresh)
      if (Array.isArray(res)) {
        for (const m of res as KimiLiveModelDto[]) {
          if (!m || typeof m.id !== 'string' || !m.id.trim()) continue
          const baseId = m.id.startsWith('kimi-') ? m.id : `kimi-${m.id}`
          const title = m.displayName?.trim() || m.id
          const hasXl = m.contextLengthOptions?.some((c) => c.contextLength === 'CONTEXT_LENGTH_XL')
          const context = hasXl ? 'Up to 1M tokens' : undefined
          const efforts = Array.isArray(m.reasoningEffortOptions) ? m.reasoningEffortOptions : []
          const desc = m.description?.trim() || `Served via Moonshot Kimi (${m.scenario}).`
          if (efforts.length > 0) {
            for (const opt of efforts) {
              const slug = KIMI_EFFORT_SLUGS[opt.effort]
              if (!slug) continue
              const hasThinking = opt.effort !== 'REASONING_EFFORT_NONE'
              collected.push({
                id: `${baseId}-${slug}`,
                name: `Kimi ${title} (${slug === 'xhigh' ? 'X-High' : slug.charAt(0).toUpperCase() + slug.slice(1)})`,
                provider: 'kimi',
                ...(context ? { context } : {}),
                capabilities: hasThinking ? ['chat', 'reasoning', 'streaming'] : ['chat', 'streaming'],
                description: opt.description ? `${desc} ${opt.description}.` : desc,
                agentId: 'kimi',
                agentName: 'Moonshot Kimi',
                mark: 'kimi',
              })
            }
          } else {
            collected.push({
              id: baseId,
              name: `Kimi ${title}`,
              provider: 'kimi',
              ...(context ? { context } : {}),
              capabilities: ['chat', 'reasoning', 'streaming'],
              description: desc,
              agentId: 'kimi',
              agentName: 'Moonshot Kimi',
              mark: 'kimi',
            })
          }
        }
      }
      setKimiLive(collected)
      return true
    } catch (e) {
      setLiveError(e instanceof Error ? e.message : 'Could not load Kimi models.')
      return false
    } finally {
      setLoadingLive(false)
    }
  }, [])

  useEffect(() => { void loadLiveModels() }, [loadLiveModels])

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (!(e.target instanceof Element) || !e.target.closest('.modelvariant')) setOpenMenuCard(null)
    }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpenMenuCard(null) }
    document.addEventListener('click', onDocClick)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('click', onDocClick)
      document.removeEventListener('keydown', onKey)
    }
  }, [])

  const codexModels = useMemo(() => {
    const map = new Map<string, CatalogModel>()
    for (const m of MODEL_CATALOG) {
      if (m.provider === 'codex') map.set(m.id.toLowerCase(), m)
    }
    for (const id of codexAgent?.models ?? []) {
      const clean = id.trim()
      if (!clean) continue
      const key = clean.toLowerCase()
      const existing = map.get(key)
      if (existing) continue
      const effort = formatEffortSuffix(clean)
      const resolved = resolveCodexModel(clean)
      if (!resolved.effort && [...map.keys()].some((k) => k.startsWith(`${key}-`))) continue
      map.set(key, {
        id: clean,
        name: effort ? `${modelName(resolved.upstreamModel)} (${effort})` : modelName(clean),
        provider: 'codex',
        capabilities: ['chat', 'reasoning', 'code', 'tools', 'streaming'],
        description: `Live model served via ChatGPT / Codex${effort ? ` (${effort} reasoning)` : ''}.`,
        agentId: 'codex-oauth',
        agentName: 'ChatGPT / Codex',
        mark: 'codex',
      })
    }
    return [...map.values()]
  }, [codexAgent?.models])

  const allGroups = useMemo(() => groupModelsList([...kimiLive, ...codexModels]), [kimiLive, codexModels])

  const copyModelId = async (modelId: string) => {
    try {
      await navigator.clipboard.writeText(modelId)
      setCopiedId(modelId)
      say(`Copied ${modelId}`)
      window.setTimeout(() => setCopiedId((cur) => (cur === modelId ? null : cur)), 1600)
    } catch {
      say('Clipboard unavailable')
    }
  }

  const setAgentModel = async (agentId: string, modelId: string, openNewRoom = false) => {
    try {
      await reload.settings({ models: { ...settings.models, [agentId]: modelId } })
      say(openNewRoom ? `Selected ${modelName(modelId)} for new room` : `Default model set to ${modelId}`)
      if (openNewRoom) go({ name: 'new' })
    } catch (e) {
      say(e instanceof Error ? e.message : 'Could not update default model')
    }
  }

  const refreshAll = async () => {
    if (refreshing) return
    setRefreshing(true)
    try {
      const [kimiOk] = await Promise.all([loadLiveModels(true), reload.agents()])
      say(kimiOk ? 'Models refreshed' : 'Could not refresh Kimi models')
    } catch (e) {
      say(e instanceof Error ? e.message : 'Could not refresh models')
    } finally {
      setRefreshing(false)
    }
  }

  const sections: { provider: ModelProviderId; agent?: AgentInfo; groups: ModelGroup[]; emptyText: string }[] = [
    {
      provider: 'kimi',
      agent: kimiAgent,
      groups: allGroups.filter((g) => g.provider === 'kimi'),
      emptyText: 'No live Kimi models found yet. Sign in to Kimi in Cookies or click Refresh.',
    },
    {
      provider: 'codex',
      agent: codexAgent,
      groups: allGroups.filter((g) => g.provider === 'codex'),
      emptyText: 'Sign in to ChatGPT / Codex in Cookies to load your live models.',
    },
  ]

  return (
    <div className="page models-page">
      <div className="pagebody wide">
        <header className="pagehead row rise">
          <div className="grow"><h1>Models</h1></div>
          <button className="btn small quiet" onClick={() => void refreshAll()} disabled={loadingLive || refreshing}>
            {loadingLive || refreshing ? <Loader size={10} /> : <IconReload />}
            Refresh
          </button>
        </header>

        <div className="libbody">
          {sections.map((sect, si) => {
            const meta = MODEL_PROVIDERS.find((p) => p.id === sect.provider)!
            const accountCount = sect.agent?.subscription?.accounts?.length ?? 0
            const subtitle = sect.agent?.subscription?.account
              ? `${sect.agent.subscription.account}${accountCount > 1 ? ` · ${accountCount} stacked` : ''}`
              : meta.subtitle
            const isLoading = sect.provider === 'kimi' && loadingLive && !sect.groups.length
            return (
              <section key={sect.provider} className="modelsect rise" style={{ '--i': si + 1 } as CSSProperties}>
                <div className="modelsecthead">
                  <div className="modelsecttitle">
                    <Mark seed={meta.mark} size={18} />
                    <div className="grow">
                      <h2>{meta.label}</h2>
                      <span className="hint">{subtitle}</span>
                    </div>
                  </div>
                  <div className="row modelsectmeta">
                    <span className="hint mono">{sect.groups.length} {sect.groups.length === 1 ? 'model' : 'models'}</span>
                  </div>
                </div>

                {isLoading ? (
                  <div className="cookieempty"><Loader size={14} /></div>
                ) : sect.provider === 'kimi' && liveError && !sect.groups.length ? (
                  <div className="cookieempty">
                    <span>{liveError}</span>
                    <button type="button" className="btn small quiet" style={{ marginLeft: 8 }} onClick={() => void loadLiveModels(true)}>
                      Retry
                    </button>
                  </div>
                ) : !sect.groups.length ? (
                  <p className="cookieempty">{sect.emptyText}</p>
                ) : (
                  <div className="modelcards">
                    {sect.groups.map((group, gi) => (
                      <ModelGroupCard
                        key={`${group.provider}::${group.baseId}`}
                        cardKey={`${group.provider}::${group.baseId}`}
                        group={group}
                        index={gi}
                        openMenuCard={openMenuCard}
                        setOpenMenuCard={setOpenMenuCard}
                        copiedId={copiedId}
                        onCopy={copyModelId}
                        agent={sect.agent}
                        activeModels={settings.models}
                        onSelectModel={setAgentModel}
                        go={go}
                      />
                    ))}
                  </div>
                )}
              </section>
            )
          })}
        </div>
      </div>
    </div>
  )
}

function ModelGroupCard({
  cardKey,
  group,
  index,
  openMenuCard,
  setOpenMenuCard,
  copiedId,
  onCopy,
  agent,
  activeModels,
  onSelectModel,
  go,
}: {
  cardKey: string
  group: ModelGroup
  index: number
  openMenuCard: string | null
  setOpenMenuCard: (k: string | null) => void
  copiedId: string | null
  onCopy: (id: string) => void
  agent?: AgentInfo
  activeModels: Record<string, string>
  onSelectModel: (agentId: string, modelId: string, openRoom?: boolean) => Promise<void>
  go: (v: View) => void
}) {
  const [pickedVariantId, setPickedVariantId] = useState<string | null>(null)
  const variants = group.variants
  const agentKey = agent?.id ?? (group.provider === 'codex' ? 'codex-oauth' : 'kimi')

  const activeVariant = useMemo(() => {
    if (pickedVariantId) {
      const found = variants.find((v) => v.model.id === pickedVariantId)
      if (found) return found
    }
    const sel = activeModels[agentKey]
    if (sel) {
      const found = variants.find((v) => v.model.id === sel)
      if (found) return found
    }
    return variants.find((v) => v.label === (group.provider === 'codex' ? 'Medium' : 'High')) ?? variants.find((v) => v.label === 'High') ?? variants[0]
  }, [variants, pickedVariantId, activeModels, agentKey, group.provider])

  const active = activeVariant.model
  const agentReady = Boolean(agent && !unavailable(agent))
  const isDefault = Boolean(agent && activeModels[agent.id] === active.id)
  const menuOpen = openMenuCard === cardKey

  return (
    <article className="card static modelcard" style={{ '--i': Math.min(index, 14) } as CSSProperties}>
      <div className="modelcardhead">
        <div className="grow minw0">
          <div className="modelcardtitle">
            <Mark seed={group.provider} size={13} />
            <b>{group.title}</b>
          </div>
          <button
            type="button"
            className={`modelid-btn${copiedId === active.id ? ' is-copied' : ''}`}
            onClick={() => void onCopy(active.id)}
            title={copiedId === active.id ? 'Copied model ID' : `Copy ${active.id}`}
            aria-label={`Copy model ID ${active.id}`}
          >
            <span className="modelid">{active.id}</span>
            {copiedId === active.id ? <IconCheck /> : <IconCopy />}
          </button>
        </div>
        {variants.length > 1 && (
          <div className="modelvariant">
            <button
              type="button"
              className={`modelvariantbtn${menuOpen ? ' open' : ''}`}
              aria-haspopup="listbox"
              aria-expanded={menuOpen}
              onClick={(e) => {
                e.stopPropagation()
                setOpenMenuCard(menuOpen ? null : cardKey)
              }}
            >
              <span>{activeVariant.label}</span>
              <IconChevron />
            </button>
            {menuOpen && (
              <div className="modelvariantmenu" role="listbox">
                {variants.map((v) => {
                  const selected = v.model.id === active.id
                  return (
                    <button
                      key={v.model.id}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      className={`modelvariantopt${selected ? ' selected' : ''}`}
                      onClick={(e) => {
                        e.stopPropagation()
                        setPickedVariantId(v.model.id)
                        setOpenMenuCard(null)
                      }}
                      title={v.model.id}
                    >
                      <span>{v.label}</span>
                      {selected && <IconCheck />}
                    </button>
                  )
                })}
              </div>
            )}
          </div>
        )}
      </div>

      <p className="modeldesc">{active.description}</p>

      <div className="modelcardfoot">
        {agentReady && agent ? (
          <>
            <button type="button" className={`btn small ${isDefault ? 'active' : 'quiet'}`} onClick={() => void onSelectModel(agent.id, active.id, false)}>
              {isDefault ? <><IconCheck />Default</> : `Set for ${agent.short}`}
            </button>
            <button type="button" className="btn small" onClick={() => void onSelectModel(agent.id, active.id, true)}>
              <span>Use in room</span>
              <IconForward />
            </button>
          </>
        ) : (
          <button type="button" className="btn small quiet" onClick={() => go({ name: 'cookies' })}>
            Connect account
            <IconForward />
          </button>
        )}
      </div>
    </article>
  )
}
