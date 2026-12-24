import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import {
  MODEL_CATALOG,
  buildAgentModelFamilies,
  codexFallbackIds,
  extractEffortKey,
  formatBaseModelName,
  getAgentThinkingState,
  pickThinkingOption,
  type ModelFamily,
} from '../../shared/models'
import type { AgentInfo } from '../../shared/types'
import { Menu } from './Access'
import { Mark } from './bits'
import { IconBack, IconChevron, IconThink } from './icons'
import { desk, now as appNow, reload, unavailable, useApp } from '../lib/desk'

// Human-friendly Kimi model label.
export function modelName(id: string) {
  const catalogEntry = MODEL_CATALOG.find((m) => m.id === id)
  if (catalogEntry) return catalogEntry.name
  return formatBaseModelName(id) || id
}

/** Clean base model label for chat composer UI (strips trailing effort suffix). */
export function baseModelName(id: string) {
  return formatBaseModelName(id) || modelName(id)
}

const lists = new Map<string, Promise<string[]>>()
function listOf(a: AgentInfo) {
  const cacheKey = `${a.id}::${a.subscription?.account ?? ''}::${a.subscription?.tier ?? ''}::${(a.models ?? []).join(',')}`
  if (!lists.has(cacheKey)) {
    lists.set(
      cacheKey,
      desk.call('agents:models', a.id)
        .then((r: unknown) => {
          const arr = Array.isArray(r) ? (r as string[]).filter((x) => typeof x === 'string' && x.trim()) : []
          if (!arr.length) lists.delete(cacheKey)
          return arr
        })
        .catch(() => {
          lists.delete(cacheKey)
          return []
        }),
    )
  }
  return lists.get(cacheKey)!
}

let pendingModels: Record<string, string> | null = null
function saveAgentModel(agentId: string, modelId: string) {
  const base = pendingModels ?? appNow().settings.models
  const next = { ...base, [agentId]: modelId }
  pendingModels = next
  void reload.settings({ models: next }).finally(() => {
    if (pendingModels === next) pendingModels = null
  })
}

// The crew menu: who is in the room, and beside each one the model it uses. The model opens that
// agent's list in place; picking one slides back. The same setting as on the Agents page.
// The first in the crew is the main agent; Make main moves another one to the front.
export function CrewMenu({ listed, crew, toggle, promote, footer }: { listed: AgentInfo[]; crew: string[]; toggle: (id: string) => void; promote: (id: string) => void; footer: ReactNode }) {
  const models = useApp((s) => s.settings.models)
  const [at, setAt] = useState<AgentInfo | null>(null)
  const [came, setCame] = useState(false)
  const open = (a: AgentInfo) => { setCame(true); setAt(a) }
  const back = () => setAt(null)
  return (
    <Fit>
      {at ? (
        <div key={at.id} className="slide in"><Choices a={at} value={models[at.id] ?? ''} back={back} /></div>
      ) : (
        <div key="crew" className={`slide${came ? ' returning' : ''}`}>
          {listed.map((a) => {
            const on = crew.includes(a.id)
            const why = unavailable(a)
            return (
              <div key={a.id} className={`crewrow${on ? ' checked' : ''}${why ? ' off' : ''}`}>
                <button className={`item${on ? ' checked' : ''}`} role="menuitemcheckbox" aria-checked={on} onClick={() => toggle(a.id)}>
                  <Mark seed={a.mark} size={14} />
                  <span className="grow"><b className="crewname"><span>{a.name}</span>{on && crew.length > 1 && (crew[0] === a.id
                    ? <em className="maintag">Main</em>
                    : !why && <em className="maintag make" role="button" tabIndex={0} onClick={(e) => { e.stopPropagation(); promote(a.id) }} onKeyDown={(e) => { if (e.key === 'Enter') { e.stopPropagation(); e.preventDefault(); promote(a.id) } }}>Make main</em>)}</b><span>{why ?? a.good}</span></span>
                  <i className="check" />
                </button>
                {on && !why && (() => {
                  const chipModel = models[a.id] || a.model || ''
                  return (
                    <button className="modelchip" onClick={() => open(a)} title={`Model for ${a.short}`}>
                      {chipModel ? baseModelName(chipModel) : 'Default model'}<IconChevron />
                    </button>
                  )
                })()}
              </div>
            )
          })}
          {footer}
        </div>
      )}
    </Fit>
  )
}

// Animates its height to whatever it holds, so the menu grows and shrinks instead of jumping.
function Fit({ children }: { children: ReactNode }) {
  const inner = useRef<HTMLDivElement>(null)
  const [h, setH] = useState<number | undefined>(undefined)
  useLayoutEffect(() => {
    const el = inner.current!
    const ro = new ResizeObserver(() => setH(el.offsetHeight))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return <div className="fit" style={{ height: h }}><div ref={inner}>{children}</div></div>
}

function Choices({ a, value, back }: { a: AgentInfo; value: string; back: () => void }) {
  const [list, setList] = useState<string[] | null>(null)
  const [find, setFind] = useState('')
  const [other, setOther] = useState(false)
  const agentSig = `${a.id}::${a.subscription?.account ?? ''}::${a.subscription?.tier ?? ''}::${(a.models ?? []).join(',')}`
  useEffect(() => { let on = true; setList(null); listOf(a).then((l) => on && setList(l)); return () => { on = false } }, [agentSig])
  const effectiveLive = list ?? a.models ?? []
  const families = useMemo(() => {
    const liveFamilies = buildAgentModelFamilies(effectiveLive)
    if (a.id !== 'codex-oauth') return liveFamilies
    const out = [...liveFamilies]
    const seen = new Set(out.map((f) => f.baseId.toLowerCase()))
    for (const f of buildAgentModelFamilies(codexFallbackIds())) {
      if (!seen.has(f.baseId.toLowerCase())) {
        seen.add(f.baseId.toLowerCase())
        out.push(f)
      }
    }
    return out
  }, [a.id, effectiveLive])
  const activeValue = value
  const currentEffort = extractEffortKey(activeValue || a.model || '').effort
  const selectedBaseId = activeValue ? extractEffortKey(activeValue).baseId.toLowerCase() : ''

  const pickRaw = (m: string) => { saveAgentModel(a.id, m); back() }
  const pickFamily = (f: ModelFamily) => {
    const targetId = pickThinkingOption(f, currentEffort, a.id === 'codex-oauth' ? 'medium' : 'high')
    pickRaw(targetId)
  }

  const q = find.toLowerCase()
  const shown = families.filter((f) => !q || f.title.toLowerCase().includes(q) || f.baseId.toLowerCase().includes(q))
  const fallback = a.model ? `now ${baseModelName(a.model)}` : 'picked for you'
  const customActive = Boolean(activeValue && list && !families.some((f) => f.baseId.toLowerCase() === selectedBaseId))

  return (
    <div className="modelset">
      <button className="modelhead" onClick={back}><IconBack /><Mark seed={a.mark} size={12} /><b>{a.short}</b><span>model</span></button>
      {families.length > 12 && <input className="modelfind" placeholder={`Find among ${families.length}`} value={find} onChange={(e) => setFind(e.target.value)} autoFocus />}
      <div className="modellist">
        <button role="menuitemradio" aria-checked={!activeValue} className={`item modelrow${!activeValue ? ' on' : ''}`} onClick={() => pickRaw('')}>
          <span className="grow">Default</span><span className="now">{fallback}</span>
        </button>
        {!families.length && list === null && <div className="menunote">Looking up models</div>}
        {shown.slice(0, 80).map((f) => {
          const on = selectedBaseId === f.baseId.toLowerCase()
          return (
            <button key={f.baseId} role="menuitemradio" aria-checked={on} className={`item modelrow${on ? ' on' : ''}`} onClick={() => pickFamily(f)}>
              <span className="grow">{f.title}</span>{f.title !== f.baseId && <code>{f.baseId}</code>}
            </button>
          )
        })}
        {customActive && (
          <button key={activeValue} role="menuitemradio" aria-checked className="item modelrow on" onClick={() => pickRaw(activeValue)}>
            <span className="grow">{baseModelName(activeValue)}</span><code>{activeValue}</code>
          </button>
        )}
      </div>
      {other ? (
        <input className="modelfind" autoFocus placeholder="Model id, then Enter" onKeyDown={(e) => { const v = e.currentTarget.value.trim(); if (e.key === 'Enter' && v) pickRaw(v) }} />
      ) : (
        <button className="item modelrow quiet" onClick={() => setOther(true)}><span className="grow">Another model by name</span></button>
      )}
    </div>
  )
}

export function ThinkAgentSlider({
  agent,
  family,
  activeIndex,
  activeModelId,
  onSelect,
}: {
  agent: AgentInfo
  family: ModelFamily
  activeIndex: number
  activeModelId: string
  onSelect: (modelId: string) => void
}) {
  const [draftIdx, setDraftIdx] = useState(activeIndex)
  const opts = family.options
  const maxIdx = Math.max(1, opts.length - 1)

  useEffect(() => {
    setDraftIdx(activeIndex)
  }, [activeIndex, activeModelId, family.baseId])

  const clamped = Math.max(0, Math.min(opts.length - 1, draftIdx))
  const current = opts[clamped] ?? opts[0]
  const pct = `${Math.round((clamped / maxIdx) * 100)}%`

  const commit = (nextIdx: number) => {
    const idx = Math.max(0, Math.min(opts.length - 1, nextIdx))
    setDraftIdx(idx)
    const target = opts[idx]
    if (target && target.modelId !== activeModelId) onSelect(target.modelId)
  }

  return (
    <div className="thinkrow">
      <div className="thinkhead">
        <Mark seed={agent.mark} size={13} />
        <b>{agent.short}</b>
        <span className="thinkmodel">{family.title}</span>
        <span className="thinkval">{current.label}</span>
      </div>
      <input
        type="range"
        className="thinkrange"
        min={0}
        max={opts.length - 1}
        step={1}
        value={clamped}
        style={{ '--pct': pct } as CSSProperties}
        aria-label={`${agent.short} ${family.title} thinking level (${current.label})`}
        aria-valuetext={current.label}
        onChange={(e) => setDraftIdx(e.currentTarget.valueAsNumber)}
        onPointerUp={(e) => commit(e.currentTarget.valueAsNumber)}
        onKeyUp={(e) => {
          if (['ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown'].includes(e.key)) {
            commit(e.currentTarget.valueAsNumber)
          }
        }}
        onBlur={(e) => commit(e.currentTarget.valueAsNumber)}
      />
      <div className="thinkticks">
        {opts.map((opt, idx) => (
          <button
            key={opt.effort}
            type="button"
            className={idx === clamped ? 'on' : ''}
            onClick={() => commit(idx)}
            title={`${family.title} (${opt.label})`}
          >
            {opt.shortLabel}
          </button>
        ))}
      </div>
    </div>
  )
}

/** Per-room thinking depth popover letting each active agent slide across its model's supported effort range. */
export function ThinkMenu({ crewAgents }: { crewAgents: AgentInfo[] }) {
  const models = useApp((s) => s.settings.models)
  const [liveByAgent, setLiveByAgent] = useState<Record<string, string[]>>({})
  const key = crewAgents.map((a) => `${a.id}:${a.subscription?.account ?? ''}:${a.subscription?.tier ?? ''}:${(a.models ?? []).join(',')}`).join('|')

  useEffect(() => {
    let alive = true
    for (const a of crewAgents) {
      void listOf(a).then((l) => {
        if (alive && l.length) setLiveByAgent((prev) => ({ ...prev, [a.id]: l }))
      })
    }
    return () => { alive = false }
  }, [key])

  const states = crewAgents.map((agent) => {
    const liveIds = liveByAgent[agent.id] ?? agent.models ?? []
    const state = getAgentThinkingState(models[agent.id], agent.model, liveIds)
    return { agent, ...state }
  })

  const adjustable = states.filter(
    (row): row is { agent: AgentInfo; families: ModelFamily[]; family: ModelFamily; activeModelId: string; activeEffort: NonNullable<typeof row.activeEffort>; activeIndex: number } =>
      Boolean(row.family && row.family.options.length > 1 && row.activeIndex >= 0),
  )

  if (!adjustable.length) return null

  const firstOpt = adjustable[0].family.options[adjustable[0].activeIndex]
  const allSame = adjustable.every((r) => r.family.options[r.activeIndex]?.shortLabel === firstOpt?.shortLabel)
  const label = adjustable.length === 1 || allSame ? (firstOpt?.shortLabel ?? 'Think') : 'Think'

  return (
    <Menu
      label={`Thinking depth (${label})`}
      button={<><IconThink /><span className="pilltext">{label}</span></>}
    >
      {() => (
        <div className="thinklist">
          {states.map((row) =>
            row.family && row.family.options.length > 1 && row.activeIndex >= 0 ? (
              <ThinkAgentSlider
                key={`${row.agent.id}::${row.family.baseId}`}
                agent={row.agent}
                family={row.family}
                activeIndex={row.activeIndex}
                activeModelId={row.activeModelId}
                onSelect={(nextModelId) => saveAgentModel(row.agent.id, nextModelId)}
              />
            ) : (
              <div key={row.agent.id} className="thinkrow fixed">
                <div className="thinkhead">
                  <Mark seed={row.agent.mark} size={13} />
                  <b>{row.agent.short}</b>
                  <span className="thinkmodel">
                    {row.family?.title || (row.activeModelId ? baseModelName(row.activeModelId) : 'Default model')}
                  </span>
                  <span className="thinkval">Fixed</span>
                </div>
              </div>
            ),
          )}
        </div>
      )}
    </Menu>
  )
}
