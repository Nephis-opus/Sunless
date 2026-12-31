import { useEffect, useMemo, useState } from 'react'
import type {
  OrbitRpgActorState,
  OrbitRpgArcPace,
  OrbitRpgCommitmentStage,
  OrbitRpgConfig,
  OrbitRpgContentRating,
  OrbitRpgDiceMode,
  OrbitRpgModuleId,
  OrbitRpgRule,
  OrbitRpgScoringMode,
  OrbitRpgState,
  OrbitScript,
  OrbitVnAccentId,
  OrbitVnCharacterDisplay,
} from '../../../shared/orbit'
import {
  clampNum,
  cloneRpgState,
  createDefaultActor,
  formatMod,
  RPG_MODULE_META,
  statModifier,
} from '../../../shared/rpg'
import {
  BOND_DIMENSIONS,
  COMMITMENT_LADDER,
  DEFAULT_GIFT_CATALOG,
  INTIMACY_CATALOG,
  VN_ACCENT_PRESETS,
  advanceWorldClock,
  computeWarmth,
  createDefaultBondStats,
  createDefaultWorldClock,
  formatWorldClock,
  resolveWarmthStage,
} from '../../../shared/vn'
import { desk } from '../../lib/desk'
import { AsciiWaves } from '../../ui/AsciiWaves'
import { RpgBodySilhouette, RpgInlineEdit } from './OrbitRpgWidgets'

export type RpgSubTab = 'psyche' | 'stage' | 'world' | 'episodes' | 'sheet' | 'gear' | 'memories' | 'modules'

export function OrbitRpgDrawer({
  config,
  state,
  initialTab,
  models,
  onUpdateConfig,
  onUpdateState,
  onUseAbility,
  onUseItem,
  onSendActionCue,
  onManualRoll,
  onExportCampaign,
  onOpenSprites,
  onOpenScenes,
  onOpenGallery,
  onOpenPromptInspector,
}: {
  config: OrbitRpgConfig
  state: OrbitRpgState
  initialTab?: RpgSubTab
  models?: Array<{ id: string; label: string }>
  onUpdateConfig: (patch: Partial<OrbitRpgConfig>) => void
  onUpdateState: (next: OrbitRpgState) => void
  onUseAbility: (name: string, cost: string) => void
  onUseItem: (name: string) => void
  onSendActionCue?: (cue: string) => void
  onManualRoll: (stat: string, dc: number, mod: number, reason: string) => void
  onExportCampaign: () => void
  onOpenSprites?: (actor: OrbitRpgActorState) => void
  onOpenScenes?: () => void
  onOpenGallery?: () => void
  onOpenPromptInspector?: () => void
}) {
  const m = config.modules
  const availableTabs = useMemo(() => {
    const out: Array<{ id: RpgSubTab; label: string }> = []
    if (m.scene_psyche) out.push({ id: 'psyche', label: 'Bond' })
    out.push({ id: 'stage', label: 'Stage' })
    out.push({ id: 'world', label: 'World' })
    if (m.episodes) out.push({ id: 'episodes', label: 'Episodes' })
    if (m.dice_stats) out.push({ id: 'sheet', label: 'Sheet' })
    if (m.gear_status) out.push({ id: 'gear', label: 'Gear' })
    if (m.memories) out.push({ id: 'memories', label: 'Memories' })
    out.push({ id: 'modules', label: 'Modules' })
    return out
  }, [m])

  const [subTab, setSubTab] = useState<RpgSubTab>(initialTab || availableTabs[0]?.id || 'stage')
  useEffect(() => {
    if (initialTab && availableTabs.some((t) => t.id === initialTab)) setSubTab(initialTab)
  }, [initialTab])
  const activeTab = availableTabs.some((t) => t.id === subTab) ? subTab : availableTabs[0]?.id ?? 'modules'

  const [allScripts, setAllScripts] = useState<OrbitScript[]>([])
  useEffect(() => {
    if (activeTab !== 'world') return
    void (desk.call('orbit:scripts:list') as Promise<OrbitScript[] | null>)
      .then((res) => { if (Array.isArray(res)) setAllScripts(res) })
      .catch(() => {})
  }, [activeTab])

  const [dateTitleDraft, setDateTitleDraft] = useState('')
  const [dateAgendaDraft, setDateAgendaDraft] = useState('')
  const [newRuleName, setNewRuleName] = useState('')
  const [newRuleWarmth, setNewRuleWarmth] = useState(50)
  const [newRuleActionVal, setNewRuleActionVal] = useState('')
  const [newFactDraft, setNewFactDraft] = useState('')

  const actorList = useMemo(() => Object.values(state.actors), [state.actors])
  const npcActors = useMemo(() => actorList.filter((a) => !a.isUser), [actorList])
  const userActor = useMemo(() => actorList.find((a) => a.isUser) ?? actorList[0], [actorList])

  const [selectedActorName, setSelectedActorName] = useState<string>(() => npcActors[0]?.name || actorList[0]?.name || '')
  const activeActor: OrbitRpgActorState | undefined =
    state.actors[selectedActorName] ?? npcActors[0] ?? actorList[0]

  // Quick-add local form states
  const [newItemName, setNewItemName] = useState('')
  const [newAbilityName, setNewAbilityName] = useState('')
  const [newAbilityCost, setNewAbilityCost] = useState('15 Energy')
  const [newGoalDraft, setNewGoalDraft] = useState('')
  const [newActorDraft, setNewActorDraft] = useState('')
  const [rollStat, setRollStat] = useState<string>(() => Object.keys(userActor?.stats ?? { STR: 10 })[0] || 'Check')
  const [rollDc, setRollDc] = useState(12)
  const [rollReason, setRollReason] = useState('')

  const mutate = (fn: (draft: OrbitRpgState) => void) => {
    const next = cloneRpgState(state)
    fn(next)
    onUpdateState(next)
  }

  const toggleModule = (id: OrbitRpgModuleId) => {
    onUpdateConfig({
      preset: 'custom',
      modules: { ...config.modules, [id]: !config.modules[id] },
    })
  }

  const curEp = state.episodes.find((e) => e.number === state.currentEpisode) ?? state.episodes[state.episodes.length - 1]
  const curArc = state.arcs[state.arcs.length - 1]

  return (
    <div className="orbit-rpg-drawer">
      {/* Selective Sub-Tabs */}
      <div className="orbit-rpg-subtabs" role="tablist">
        {availableTabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={activeTab === t.id}
            className={`orbit-rpg-subtab${activeTab === t.id ? ' on' : ''}`}
            onClick={() => setSubTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Multi-Actor Selector (auto-hidden when <= 1 NPC in Psyche/Memories) */}
      {(activeTab === 'psyche' || activeTab === 'memories') && npcActors.length > 1 && (
        <div className="orbit-rpg-actor-bar">
          {npcActors.map((a) => (
            <button
              key={a.name}
              type="button"
              className={`orbit-rpg-actor-pill${activeActor?.name === a.name ? ' on' : ''}`}
              onClick={() => setSelectedActorName(a.name)}
            >
              {a.name}
            </button>
          ))}
        </div>
      )}

      {/* 1. SCENE & PSYCHE */}
      {activeTab === 'psyche' && (
        <div className="orbit-rpg-stack">
          <div className="orbit-rpg-section">
            <div className="orbit-rpg-kicker">SCENE</div>
            <div className="orbit-rpg-kv-grid">
              <div className="orbit-rpg-kv">
                <span>Location</span>
                <RpgInlineEdit
                  value={state.scene.location}
                  onSave={(v) => mutate((d) => { d.scene.location = v })}
                />
              </div>
              <div className="orbit-rpg-kv">
                <span>Clock</span>
                <RpgInlineEdit
                  value={state.scene.clock}
                  onSave={(v) => mutate((d) => { d.scene.clock = v })}
                />
              </div>
              <div className="orbit-rpg-kv">
                <span>Weather</span>
                <select
                  className="orbit-rpg-mini-select"
                  value={state.scene.weather}
                  onChange={(e) => mutate((d) => { d.scene.weather = e.target.value as OrbitRpgState['scene']['weather'] })}
                >
                  <option value="clear">Clear</option>
                  <option value="rain">Rain</option>
                  <option value="storm">Storm</option>
                  <option value="petals">Petals</option>
                  <option value="night">Night</option>
                  <option value="fog">Fog</option>
                </select>
              </div>
              <div className="orbit-rpg-kv">
                <span>Mood</span>
                <RpgInlineEdit
                  value={state.scene.mood}
                  onSave={(v) => mutate((d) => { d.scene.mood = v })}
                />
              </div>
            </div>
          </div>

          {activeActor && (
            <div className="orbit-rpg-section">
              <div className="orbit-rpg-head-row">
                <span className="orbit-rpg-kicker">{activeActor.name.toUpperCase()} · PSYCHE</span>
                <span className="orbit-rpg-mono-dim">{activeActor.intensity}%</span>
              </div>

              {/* Surface vs True Monochrome Split Card */}
              <div className="orbit-rpg-psyche-split">
                <div className="orbit-rpg-psyche-half">
                  <small>OUTWARD</small>
                  <RpgInlineEdit
                    value={activeActor.surfaceEmotion}
                    onSave={(v) => mutate((d) => {
                      const a = d.actors[activeActor.name]
                      if (a) a.surfaceEmotion = v
                    })}
                  />
                </div>
                <div className="orbit-rpg-psyche-divider" />
                <div className="orbit-rpg-psyche-half">
                  <small>BENEATH</small>
                  <RpgInlineEdit
                    value={activeActor.trueEmotion}
                    onSave={(v) => mutate((d) => {
                      const a = d.actors[activeActor.name]
                      if (a) a.trueEmotion = v
                    })}
                  />
                </div>
              </div>

              <div className="orbit-rpg-meter-track">
                <div
                  className={`orbit-rpg-meter-fill${activeActor.intensity >= 80 ? ' high' : activeActor.intensity >= 55 ? ' mid' : ''}`}
                  style={{ width: `${clampNum(activeActor.intensity, 0, 100)}%` }}
                />
              </div>
              {activeActor.trigger && (
                <p className="orbit-rpg-caption">Trigger: {activeActor.trigger}</p>
              )}

              {/* Relationship / Trust */}
              <div className="orbit-rpg-rel-block">
                <div className="orbit-rpg-head-row">
                  <RpgInlineEdit
                    value={activeActor.relationshipLabel}
                    onSave={(v) => mutate((d) => {
                      const a = d.actors[activeActor.name]
                      if (a) a.relationshipLabel = v
                    })}
                  />
                  <span className="orbit-rpg-mono-dim">Trust {activeActor.trust}/100</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={activeActor.trust}
                  className="orbit-rpg-range"
                  onChange={(e) => mutate((d) => {
                    const a = d.actors[activeActor.name]
                    if (a) a.trust = Number(e.target.value)
                  })}
                />
                {activeActor.relationshipLog.length > 0 && (
                  <div className="orbit-rpg-log">
                    {activeActor.relationshipLog.slice(-4).reverse().map((r, i) => (
                      <div key={i} className="orbit-rpg-log-row">
                        <span className={r.delta > 0 ? 'pos' : 'neg'}>
                          {r.delta > 0 ? `+${r.delta}` : r.delta}
                        </span>
                        <span className="grow">{r.reason}</span>
                        <small>{r.clock}</small>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Quick Add Character to Cast (for Group Dynamics) */}
          <form
            className="orbit-rpg-add-row"
            onSubmit={(e) => {
              e.preventDefault()
              const name = newActorDraft.trim()
              if (!name) return
              mutate((d) => {
                if (!d.actors[name]) d.actors[name] = createDefaultActor(name, config.preset, false)
              })
              setSelectedActorName(name)
              setNewActorDraft('')
            }}
          >
            <input
              className="orbit-input orbit-rpg-compact-input grow"
              placeholder="Track another character in scene…"
              value={newActorDraft}
              onChange={(e) => setNewActorDraft(e.target.value)}
            />
            <button type="submit" className="btn small quiet">Add</button>
          </form>

          {/* 7-Stat Bond Breakdown, Ladders & Hidden Mind */}
          {activeActor && !activeActor.isUser && (() => {
            const bond = activeActor.bond ?? createDefaultBondStats(activeActor.trust)
            const warmth = computeWarmth(bond, activeActor.trust)
            const stage = resolveWarmthStage(warmth)
            const rating = config.contentRating ?? 'mature'
            const unlockedIntimacy = INTIMACY_CATALOG.filter((it) => {
              const ratingOk =
                rating === 'explicit' ||
                (rating === 'mature' && it.rating !== 'explicit') ||
                (rating === 'soft' && it.rating === 'soft')
              return ratingOk && warmth >= it.minWarmth
            })
            return (
              <>
                <div className="orbit-rpg-section">
                  <div className="orbit-rpg-head-row">
                    <span className="orbit-rpg-kicker">7-STAT BOND · {stage.label.toUpperCase()} ({warmth})</span>
                    {onOpenSprites && (
                      <button type="button" className="ghostbtn mono" onClick={() => onOpenSprites(activeActor)}>
                        Sprites ↗
                      </button>
                    )}
                  </div>
                  <div className="orbit-vn-bond-grid">
                    {BOND_DIMENSIONS.map((dim) => (
                      <div key={dim.key} className="orbit-vn-bond-row">
                        <span className="orbit-vn-bond-lbl">{dim.label}</span>
                        <div className="orbit-vn-bond-track">
                          <div className="orbit-vn-bond-barfill" style={{ width: `${bond[dim.key]}%` }} />
                        </div>
                        <span className="orbit-vn-bond-val">{bond[dim.key]}</span>
                      </div>
                    ))}
                  </div>
                  <div className="orbit-vn-ladder-row">
                    <span className="orbit-rpg-kicker">COMMITMENT</span>
                    <div className="orbit-vn-chip-wrap">
                      {COMMITMENT_LADDER.map((st) => {
                        const locked = warmth < st.minWarmth && activeActor.commitment !== st.id
                        const active = (activeActor.commitment || 'none') === st.id
                        return (
                          <button
                            key={st.id}
                            type="button"
                            disabled={locked}
                            className={`orbit-vn-pill${active ? ' is-on' : ''}`}
                            title={locked ? `Requires Warmth ${st.minWarmth}` : st.label}
                            onClick={() =>
                              mutate((d) => {
                                const a = d.actors[activeActor.name]
                                if (a) a.commitment = st.id as OrbitRpgCommitmentStage
                              })
                            }
                          >
                            {st.label}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                  {(activeActor.passingMood || activeActor.unmetNeed || activeActor.privateIntention) && (
                    <div className="orbit-vn-mind-box">
                      {activeActor.passingMood && <div><span>Mood</span><b>{activeActor.passingMood}</b></div>}
                      {activeActor.unmetNeed && <div><span>Unmet Need</span><b>{activeActor.unmetNeed}</b></div>}
                      {activeActor.privateIntention && <div><span>Private Intention</span><b>{activeActor.privateIntention}</b></div>}
                    </div>
                  )}
                </div>

                {onSendActionCue && unlockedIntimacy.length > 0 && (
                  <div className="orbit-rpg-section">
                    <div className="orbit-rpg-head-row">
                      <span className="orbit-rpg-kicker">WARMTH ACTIONS ({rating.toUpperCase()})</span>
                      {state.aftercare?.active && (
                        <span className="orbit-rpg-mono-dim">Aftercare · {state.aftercare.turnsLeft}t</span>
                      )}
                    </div>
                    <div className="orbit-vn-chip-wrap">
                      {unlockedIntimacy.map((act) => (
                        <button
                          key={act.id}
                          type="button"
                          className="orbit-vn-pill"
                          onClick={() => {
                            if (act.id === 'intimate_scene') {
                              mutate((d) => {
                                d.aftercare = { active: true, turnsLeft: 3 }
                              })
                            }
                            onSendActionCue(`*${act.promptCue}*`)
                          }}
                        >
                          {act.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )
          })()}
        </div>
      )}

      {/* 1B. STAGE & VISUAL NOVEL CONTROLS */}
      {activeTab === 'stage' && (
        <div className="orbit-rpg-stack">
          <div className="orbit-rpg-section">
            <div className="orbit-rpg-kicker">STAGE ASSETS</div>
            <div className="orbit-vn-btn-grid">
              {onOpenSprites && activeActor && (
                <button type="button" className="btn small quiet" onClick={() => onOpenSprites(activeActor)}>
                  Sprites &amp; Outfits
                </button>
              )}
              {onOpenScenes && (
                <button type="button" className="btn small quiet" onClick={onOpenScenes}>
                  Scenes &amp; Mood BGM
                </button>
              )}
              {onOpenGallery && (
                <button type="button" className="btn small quiet" onClick={onOpenGallery}>
                  CG Gallery
                </button>
              )}
              {onOpenPromptInspector && (
                <button type="button" className="btn small quiet" onClick={onOpenPromptInspector}>
                  Prompt Inspector
                </button>
              )}
            </div>
          </div>

          <div className="orbit-rpg-section">
            <div className="orbit-rpg-kicker">PRESENTATION &amp; AESTHETIC</div>
            <div className="orbit-vn-setting-row">
              <span>View Mode</span>
              <div className="orbit-vn-mode-seg">
                <button
                  type="button"
                  className={`orbit-vn-seg-btn${(config.presentation ?? 'stage') === 'stage' ? ' is-on' : ''}`}
                  onClick={() => onUpdateConfig({ presentation: 'stage' })}
                >
                  VN Stage
                </button>
                <button
                  type="button"
                  className={`orbit-vn-seg-btn${config.presentation === 'log' ? ' is-on' : ''}`}
                  onClick={() => onUpdateConfig({ presentation: 'log' })}
                >
                  Log
                </button>
              </div>
            </div>
            <div className="orbit-vn-setting-row">
              <span>Character Layer</span>
              <div className="orbit-vn-mode-seg">
                {(['auto', 'portrait', 'cinema'] as OrbitVnCharacterDisplay[]).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    className={`orbit-vn-seg-btn${(config.characterDisplay ?? 'auto') === mode ? ' is-on' : ''}`}
                    onClick={() => onUpdateConfig({ characterDisplay: mode })}
                  >
                    {mode === 'auto' ? 'Auto' : mode === 'portrait' ? 'Portrait' : 'Cinema'}
                  </button>
                ))}
              </div>
            </div>
            <div className="orbit-vn-setting-row">
              <span>Accent Tint</span>
              <div className="orbit-vn-accent-row">
                {(Object.keys(VN_ACCENT_PRESETS) as OrbitVnAccentId[]).map((aid) => (
                  <button
                    key={aid}
                    type="button"
                    className={`orbit-vn-swatch${(config.accent ?? 'alabaster') === aid ? ' is-on' : ''}`}
                    style={{ background: VN_ACCENT_PRESETS[aid].hex }}
                    title={VN_ACCENT_PRESETS[aid].label}
                    onClick={() => onUpdateConfig({ accent: aid })}
                  />
                ))}
              </div>
            </div>
          </div>

          <div className="orbit-rpg-section">
            <div className="orbit-rpg-kicker">SIMULATION ENGINE</div>
            <div className="orbit-vn-setting-row">
              <span>Scoring Engine</span>
              <div className="orbit-vn-mode-seg">
                {(['judge', 'single_pass'] as OrbitRpgScoringMode[]).map((sm) => (
                  <button
                    key={sm}
                    type="button"
                    className={`orbit-vn-seg-btn${(config.scoringMode ?? 'judge') === sm ? ' is-on' : ''}`}
                    onClick={() => onUpdateConfig({ scoringMode: sm })}
                  >
                    {sm === 'judge' ? 'Judge Pass' : 'Single-Pass'}
                  </button>
                ))}
              </div>
            </div>
            {(config.scoringMode ?? 'judge') === 'judge' && models && models.length > 0 && (
              <div className="orbit-vn-setting-row">
                <span>Judge Model</span>
                <select
                  className="orbit-input orbit-rpg-compact-input"
                  value={config.judgeModel || ''}
                  onChange={(e) => onUpdateConfig({ judgeModel: e.target.value })}
                >
                  <option value="">Same as chat model</option>
                  {models.map((mo) => (
                    <option key={mo.id} value={mo.id}>{mo.label}</option>
                  ))}
                </select>
              </div>
            )}
            <div className="orbit-vn-setting-row">
              <span>Content Rating</span>
              <div className="orbit-vn-mode-seg">
                {(['soft', 'mature', 'explicit'] as OrbitRpgContentRating[]).map((cr) => (
                  <button
                    key={cr}
                    type="button"
                    className={`orbit-vn-seg-btn${(config.contentRating ?? 'mature') === cr ? ' is-on' : ''}`}
                    onClick={() => onUpdateConfig({ contentRating: cr })}
                  >
                    {cr.charAt(0).toUpperCase() + cr.slice(1)}
                  </button>
                ))}
              </div>
            </div>
            <label className="orbit-rpg-toggle-row">
              <div className="grow">
                <b>Anti-Slop Prose Hygiene</b>
                <span>Detects 35+ AI clichés &amp; echoes and steers next turn</span>
              </div>
              <input
                type="checkbox"
                checked={config.antiSlop !== false}
                onChange={(e) => onUpdateConfig({ antiSlop: e.target.checked })}
              />
            </label>
            <label className="orbit-rpg-toggle-row">
              <div className="grow">
                <b>Per-Mood Background Music</b>
                <span>Crossfade SoundCloud / MusicMania tracks by mood</span>
              </div>
              <input
                type="checkbox"
                checked={Boolean(config.enableBgm)}
                onChange={(e) => onUpdateConfig({ enableBgm: e.target.checked })}
              />
            </label>
          </div>
        </div>
      )}

      {/* 1C. WORLD CLOCK, DATES, GIFTS, RULES & LOREBOOKS */}
      {activeTab === 'world' && (() => {
        const wc = state.worldClock ?? createDefaultWorldClock()
        const attached = new Set(config.attachedLorebookIds || [])
        return (
          <div className="orbit-rpg-stack">
            <div className="orbit-rpg-section">
              <div className="orbit-rpg-head-row">
                <span className="orbit-rpg-kicker">WORLD CLOCK · {wc.season.toUpperCase()}</span>
                <span className="orbit-rpg-mono-dim">Energy {wc.energy}/{wc.maxEnergy}</span>
              </div>
              <div className="orbit-vn-clock-readout">{formatWorldClock(wc)}</div>
              <div className="orbit-vn-btn-grid">
                <button
                  type="button"
                  className="btn small quiet"
                  onClick={() =>
                    mutate((d) => {
                      const nextWc = advanceWorldClock(d.worldClock ?? createDefaultWorldClock(), 1, false)
                      d.worldClock = nextWc
                      d.scene.clock = formatWorldClock(nextWc)
                    })
                  }
                >
                  Advance Phase →
                </button>
                <button
                  type="button"
                  className="btn small quiet"
                  onClick={() =>
                    mutate((d) => {
                      const nextWc = advanceWorldClock(d.worldClock ?? createDefaultWorldClock(), 1, true)
                      d.worldClock = nextWc
                      d.scene.clock = formatWorldClock(nextWc)
                    })
                  }
                >
                  Rest to Morning
                </button>
              </div>
            </div>

            {/* Live Scored Date / Hangout */}
            <div className="orbit-rpg-section">
              <div className="orbit-rpg-kicker">LIVE SCORED SCENE</div>
              {state.activeDate?.active ? (
                <div className="orbit-vn-date-box">
                  <div className="orbit-rpg-head-row">
                    <b>{state.activeDate.title}</b>
                    <span className="orbit-rpg-mono-dim">Rapport {state.activeDate.rapport}%</span>
                  </div>
                  <div className="orbit-vn-bond-track">
                    <div className="orbit-vn-bond-barfill" style={{ width: `${state.activeDate.rapport}%` }} />
                  </div>
                  <button
                    type="button"
                    className="btn small quiet"
                    onClick={() =>
                      mutate((d) => {
                        if (!d.activeDate) return
                        const r = d.activeDate.rapport
                        d.activeDate.active = false
                        d.activeDate.verdict = r >= 75 ? 'great' : r >= 48 ? 'good' : 'awkward'
                        const npc = Object.values(d.actors).find((a) => !a.isUser)
                        if (npc?.bond) {
                          const boost = r >= 75 ? 6 : r >= 48 ? 3 : -2
                          npc.bond.affection = clampNum(npc.bond.affection + boost, 0, 100)
                          npc.bond.chemistry = clampNum(npc.bond.chemistry + Math.round(boost * 0.7), 0, 100)
                          npc.trust = computeWarmth(npc.bond, npc.trust)
                        }
                        if (!d.storyFlags) d.storyFlags = []
                        if (d.activeDate.stakes && !d.storyFlags.includes('first_date')) d.storyFlags.push('first_date')
                      })
                    }
                  >
                    End &amp; Settle Verdict
                  </button>
                </div>
              ) : (
                <div className="orbit-vn-stack-sm">
                  <input
                    className="orbit-input orbit-rpg-compact-input"
                    placeholder="Date / hangout spot (e.g. Evening Cafe)…"
                    value={dateTitleDraft}
                    onChange={(e) => setDateTitleDraft(e.target.value)}
                  />
                  <input
                    className="orbit-input orbit-rpg-compact-input"
                    placeholder="Optional character hidden agenda…"
                    value={dateAgendaDraft}
                    onChange={(e) => setDateAgendaDraft(e.target.value)}
                  />
                  <div className="orbit-vn-btn-grid">
                    <button
                      type="button"
                      className="btn small quiet"
                      onClick={() => {
                        const title = dateTitleDraft.trim() || 'Evening Date'
                        mutate((d) => {
                          d.activeDate = { active: true, title, stakes: true, agenda: dateAgendaDraft.trim() || undefined, rapport: 50, turns: 0 }
                          if (d.worldClock) d.worldClock.energy = Math.max(0, d.worldClock.energy - 25)
                        })
                        setDateTitleDraft('')
                        setDateAgendaDraft('')
                      }}
                    >
                      Start Date (Stakes)
                    </button>
                    <button
                      type="button"
                      className="btn small quiet"
                      onClick={() => {
                        const title = dateTitleDraft.trim() || 'Casual Hangout'
                        mutate((d) => {
                          d.activeDate = { active: true, title, stakes: false, rapport: 55, turns: 0 }
                          if (d.worldClock) d.worldClock.energy = Math.max(0, d.worldClock.energy - 15)
                        })
                        setDateTitleDraft('')
                        setDateAgendaDraft('')
                      }}
                    >
                      Hangout
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Gift Shop */}
            <div className="orbit-rpg-section">
              <div className="orbit-rpg-head-row">
                <span className="orbit-rpg-kicker">GIFT SHOP</span>
                <span className="orbit-rpg-mono-dim">{state.currency.amount} {state.currency.name}</span>
              </div>
              <div className="orbit-vn-gift-list">
                {DEFAULT_GIFT_CATALOG.map((g) => (
                  <div key={g.id} className="orbit-vn-gift-row">
                    <div className="grow">
                      <b>{g.name}</b>
                      <span>{g.note}</span>
                    </div>
                    <button
                      type="button"
                      className="orbit-vn-pill"
                      disabled={state.currency.amount < g.cost}
                      onClick={() => {
                        mutate((d) => {
                          if (d.currency.amount < g.cost) return
                          d.currency.amount -= g.cost
                          const npc = Object.values(d.actors).find((a) => !a.isUser)
                          if (npc?.bond) {
                            npc.bond.affection = clampNum(npc.bond.affection + g.baseBoost, 0, 100)
                            npc.trust = computeWarmth(npc.bond, npc.trust)
                          }
                        })
                        onSendActionCue?.(`*Offers ${g.name} (${g.note})*`)
                      }}
                    >
                      Give · {g.cost}
                    </button>
                  </div>
                ))}
              </div>
            </div>

            {/* Remembered Facts */}
            <div className="orbit-rpg-section">
              <div className="orbit-rpg-kicker">REMEMBERED FACTS</div>
              <div className="orbit-vn-fact-list">
                {(state.rememberedFacts || []).map((f) => (
                  <div key={f.id} className="orbit-vn-fact-row">
                    <span>{f.text}</span>
                    <button
                      type="button"
                      className="orbit-rpg-x"
                      onClick={() => mutate((d) => { d.rememberedFacts = (d.rememberedFacts || []).filter((x) => x.id !== f.id) })}
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
              <form
                className="row"
                style={{ gap: 6, marginTop: 6 }}
                onSubmit={(e) => {
                  e.preventDefault()
                  const t = newFactDraft.trim()
                  if (!t) return
                  mutate((d) => {
                    if (!d.rememberedFacts) d.rememberedFacts = []
                    d.rememberedFacts.push({ id: `f_${Date.now().toString(36)}`, text: t, clock: d.scene.clock, pinned: true })
                  })
                  setNewFactDraft('')
                }}
              >
                <input
                  className="orbit-input orbit-rpg-compact-input grow"
                  placeholder="Pin a durable remembered fact…"
                  value={newFactDraft}
                  onChange={(e) => setNewFactDraft(e.target.value)}
                />
                <button type="submit" className="btn small quiet">Pin</button>
              </form>
            </div>

            {/* No-Code "When This, Then That" Rules */}
            <div className="orbit-rpg-section">
              <div className="orbit-rpg-kicker">WORLD RULES (WHEN → THEN)</div>
              {(state.rules || []).map((r) => (
                <div key={r.id} className="orbit-vn-fact-row">
                  <span>
                    <b>{r.name}</b> · Warmth ≥ {r.condition.value} → {r.action.value}
                    {r.fired ? ' (fired)' : ''}
                  </span>
                  <button
                    type="button"
                    className="orbit-rpg-x"
                    onClick={() => mutate((d) => { d.rules = (d.rules || []).filter((x) => x.id !== r.id) })}
                  >
                    ×
                  </button>
                </div>
              ))}
              <form
                className="orbit-vn-stack-sm"
                style={{ marginTop: 6 }}
                onSubmit={(e) => {
                  e.preventDefault()
                  if (!newRuleName.trim() || !newRuleActionVal.trim()) return
                  const rule: OrbitRpgRule = {
                    id: `rule_${Date.now().toString(36)}`,
                    name: newRuleName.trim(),
                    enabled: true,
                    condition: { type: 'warmth_gte', value: newRuleWarmth },
                    action: { type: 'remember_fact', value: newRuleActionVal.trim() },
                  }
                  mutate((d) => {
                    if (!d.rules) d.rules = []
                    d.rules.push(rule)
                  })
                  setNewRuleName('')
                  setNewRuleActionVal('')
                }}
              >
                <div className="row" style={{ gap: 6 }}>
                  <input
                    className="orbit-input orbit-rpg-compact-input grow"
                    placeholder="Rule name…"
                    value={newRuleName}
                    onChange={(e) => setNewRuleName(e.target.value)}
                  />
                  <input
                    type="number"
                    min={0}
                    max={100}
                    className="orbit-input orbit-rpg-compact-input"
                    style={{ width: 62 }}
                    title="Warmth threshold"
                    value={newRuleWarmth}
                    onChange={(e) => setNewRuleWarmth(Number(e.target.value) || 0)}
                  />
                </div>
                <div className="row" style={{ gap: 6 }}>
                  <input
                    className="orbit-input orbit-rpg-compact-input grow"
                    placeholder="Remember fact when reached…"
                    value={newRuleActionVal}
                    onChange={(e) => setNewRuleActionVal(e.target.value)}
                  />
                  <button type="submit" className="btn small quiet">Add</button>
                </div>
              </form>
            </div>

            {/* Attached JanitorAI Lorebooks & Scripts */}
            <div className="orbit-rpg-section">
              <div className="orbit-rpg-kicker">ATTACHED JANITOR LOREBOOKS &amp; SCRIPTS</div>
              {allScripts.length === 0 ? (
                <p className="orbit-rpg-caption">No Lorebooks or Scripts cached yet — open Creator Hub → Scripts &amp; Lorebooks to sync yours.</p>
              ) : (
                <div className="orbit-rpg-mod-list">
                  {allScripts.slice(0, 20).map((sc) => {
                    const isOn = attached.has(sc.id)
                    return (
                      <label key={sc.id} className="orbit-rpg-toggle-row">
                        <div className="grow">
                          <b>{sc.name}</b>
                          <span>{sc.kind === 'lorebook' ? 'Lorebook' : 'JS Script'}</span>
                        </div>
                        <input
                          type="checkbox"
                          checked={isOn}
                          onChange={() => {
                            const nextIds = isOn
                              ? [...attached].filter((x) => x !== sc.id)
                              : [...attached, sc.id]
                            onUpdateConfig({ attachedLorebookIds: nextIds })
                          }}
                        />
                      </label>
                    )
                  })}
                </div>
              )}
            </div>
          </div>
        )
      })()}

      {/* 2. EPISODES & ARCS */}
      {activeTab === 'episodes' && (
        <div className="orbit-rpg-stack">
          <div className="orbit-rpg-waves-banner">
            <AsciiWaves className="orbit-rpg-waves-bg" />
            <div className="orbit-rpg-waves-fg">
              <span className="orbit-rpg-kicker">EPISODE {String(state.currentEpisode).padStart(2, '0')}</span>
              <div className="orbit-rpg-ep-heading">
                <RpgInlineEdit
                  value={curEp?.title || `Episode ${state.currentEpisode}`}
                  onSave={(v) => mutate((d) => {
                    const ep = d.episodes.find((x) => x.number === d.currentEpisode)
                    if (ep) ep.title = v
                  })}
                />
              </div>
              <span className="orbit-rpg-mono-dim">
                {curEp?.messageCount ?? 0} / {state.episodeThreshold} msgs
              </span>
            </div>
          </div>

          {curEp && (
            <div className="orbit-rpg-section">
              <div className="orbit-rpg-head-row">
                <span className="orbit-rpg-kicker">EPISODE PLAN</span>
                <button
                  type="button"
                  className="ghostbtn mono"
                  onClick={() => mutate((d) => {
                    const ep = d.episodes.find((x) => x.number === d.currentEpisode)
                    if (!ep) return
                    ep.closedAt = Date.now()
                    if (!ep.summary) ep.summary = ep.events.slice(-4).join(' · ') || 'Episode concluded.'
                    const nextNum = ep.number + 1
                    d.currentEpisode = nextNum
                    d.episodes.push({ number: nextNum, title: `Episode ${nextNum}`, plan: '', events: [], messageCount: 0 })
                    const arc = d.arcs[d.arcs.length - 1]
                    if (arc) arc.episodeNumbers.push(nextNum)
                  })}
                >
                  Close Ep →
                </button>
              </div>
              <textarea
                className="orbit-textarea orbit-rpg-mini-ta"
                value={curEp.plan}
                placeholder="Plot direction for this episode…"
                onChange={(e) => mutate((d) => {
                  const ep = d.episodes.find((x) => x.number === d.currentEpisode)
                  if (ep) ep.plan = e.target.value
                })}
              />

              <div className="orbit-rpg-kicker" style={{ marginTop: 8 }}>MICRO-EVENTS ({curEp.events.length})</div>
              {curEp.events.length === 0 ? (
                <p className="orbit-rpg-caption">Key beats auto-record here as the episode unfolds.</p>
              ) : (
                <div className="orbit-rpg-log">
                  {curEp.events.map((ev, i) => (
                    <div key={i} className="orbit-rpg-log-row">
                      <span className="orbit-rpg-mono-dim">{String(i + 1).padStart(2, '0')}</span>
                      <span className="grow">{ev}</span>
                      <button
                        type="button"
                        className="orbit-rpg-x"
                        onClick={() => mutate((d) => {
                          const ep = d.episodes.find((x) => x.number === d.currentEpisode)
                          if (ep) ep.events.splice(i, 1)
                        })}
                        aria-label="Delete event"
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {curArc && (
            <div className="orbit-rpg-section">
              <div className="orbit-rpg-head-row">
                <span className="orbit-rpg-kicker">ACTIVE ARC</span>
                <div className="seg small">
                  {(['slow', 'medium', 'fast'] as OrbitRpgArcPace[]).map((p) => (
                    <button
                      key={p}
                      type="button"
                      className={curArc.pace === p ? 'on' : ''}
                      onClick={() => mutate((d) => {
                        const a = d.arcs[d.arcs.length - 1]
                        if (a) a.pace = p
                      })}
                    >
                      {p}
                    </button>
                  ))}
                </div>
              </div>
              <div className="orbit-rpg-kv-grid">
                <div className="orbit-rpg-kv">
                  <span>Title</span>
                  <RpgInlineEdit
                    value={curArc.title}
                    onSave={(v) => mutate((d) => {
                      const a = d.arcs[d.arcs.length - 1]
                      if (a) a.title = v
                    })}
                  />
                </div>
                <div className="orbit-rpg-kv">
                  <span>Auto-Close</span>
                  <RpgInlineEdit
                    value={state.episodeThreshold}
                    numeric
                    min={15}
                    max={500}
                    onSave={(v) => mutate((d) => {
                      d.episodeThreshold = clampNum(Number(v) || 50, 15, 500)
                    })}
                  />
                </div>
              </div>
              <div className="orbit-rpg-log">
                {curArc.goals.map((g, i) => (
                  <div key={i} className="orbit-rpg-log-row">
                    <span className="orbit-rpg-mono-dim">◆</span>
                    <span className="grow">{g}</span>
                    <button
                      type="button"
                      className="orbit-rpg-x"
                      onClick={() => mutate((d) => {
                        const a = d.arcs[d.arcs.length - 1]
                        if (a) a.goals.splice(i, 1)
                      })}
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
              <form
                className="orbit-rpg-add-row"
                onSubmit={(e) => {
                  e.preventDefault()
                  const g = newGoalDraft.trim()
                  if (!g) return
                  mutate((d) => {
                    const a = d.arcs[d.arcs.length - 1]
                    if (a) a.goals.push(g)
                  })
                  setNewGoalDraft('')
                }}
              >
                <input
                  className="orbit-input orbit-rpg-compact-input grow"
                  placeholder="Add arc goal…"
                  value={newGoalDraft}
                  onChange={(e) => setNewGoalDraft(e.target.value)}
                />
                <button type="submit" className="btn small quiet">Add</button>
              </form>
            </div>
          )}

          {state.episodes.filter((e) => e.closedAt).length > 0 && (
            <div className="orbit-rpg-section">
              <div className="orbit-rpg-kicker">PAST EPISODES</div>
              <div className="orbit-rpg-log">
                {state.episodes.filter((e) => e.closedAt).reverse().map((ep) => (
                  <div key={ep.number} className="orbit-rpg-past-ep">
                    <b>Ep. {String(ep.number).padStart(2, '0')} · {ep.title}</b>
                    <p>{ep.summary || 'No summary'}</p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* 3. DICE & STAT SHEET */}
      {activeTab === 'sheet' && userActor && (
        <div className="orbit-rpg-stack">
          <div className="orbit-rpg-section">
            <div className="orbit-rpg-head-row">
              <span className="orbit-rpg-kicker">{userActor.name.toUpperCase()} · VITALS</span>
              <div className="seg small">
                {(['prompt', 'auto', 'manual'] as OrbitRpgDiceMode[]).map((dm) => (
                  <button
                    key={dm}
                    type="button"
                    className={config.diceMode === dm ? 'on' : ''}
                    onClick={() => onUpdateConfig({ diceMode: dm })}
                  >
                    {dm}
                  </button>
                ))}
              </div>
            </div>

            <div className="orbit-rpg-vitals">
              <div className="orbit-rpg-vital-row">
                <span>HP</span>
                <div className="orbit-rpg-meter-track grow">
                  <div
                    className={`orbit-rpg-meter-fill${userActor.hp <= userActor.maxHp * 0.25 ? ' high' : ''}`}
                    style={{ width: `${clampNum((userActor.hp / Math.max(1, userActor.maxHp)) * 100, 0, 100)}%` }}
                  />
                </div>
                <RpgInlineEdit
                  value={userActor.hp}
                  numeric
                  min={0}
                  max={userActor.maxHp}
                  onSave={(v) => mutate((d) => {
                    const u = Object.values(d.actors).find((a) => a.isUser)
                    if (u) u.hp = clampNum(Number(v) || 0, 0, u.maxHp)
                  })}
                />
                <small>/{userActor.maxHp}</small>
              </div>
              <div className="orbit-rpg-vital-row">
                <span>EN</span>
                <div className="orbit-rpg-meter-track grow">
                  <div
                    className="orbit-rpg-meter-fill"
                    style={{ width: `${clampNum((userActor.energy / Math.max(1, userActor.maxEnergy)) * 100, 0, 100)}%` }}
                  />
                </div>
                <RpgInlineEdit
                  value={userActor.energy}
                  numeric
                  min={0}
                  max={userActor.maxEnergy}
                  onSave={(v) => mutate((d) => {
                    const u = Object.values(d.actors).find((a) => a.isUser)
                    if (u) u.energy = clampNum(Number(v) || 0, 0, u.maxEnergy)
                  })}
                />
                <small>/{userActor.maxEnergy}</small>
              </div>
            </div>

            <div className="orbit-rpg-stats-grid">
              {Object.entries(userActor.stats).map(([statName, val]) => (
                <div key={statName} className="orbit-rpg-stat-cell">
                  <span className="orbit-rpg-stat-name">{statName}</span>
                  <RpgInlineEdit
                    className="orbit-rpg-stat-val"
                    value={val}
                    numeric
                    min={1}
                    max={30}
                    onSave={(v) => mutate((d) => {
                      const u = Object.values(d.actors).find((a) => a.isUser)
                      if (u) u.stats[statName] = clampNum(Number(v) || 10, 1, 30)
                    })}
                  />
                  <span className="orbit-rpg-stat-mod">{formatMod(statModifier(val))}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="orbit-rpg-section">
            <div className="orbit-rpg-kicker">MANUAL d20 ROLL</div>
            <div className="orbit-rpg-roll-form">
              <select
                className="orbit-rpg-mini-select"
                value={rollStat}
                onChange={(e) => setRollStat(e.target.value)}
              >
                {Object.keys(userActor.stats).map((s) => (
                  <option key={s} value={s}>{s} ({formatMod(statModifier(userActor.stats[s]))})</option>
                ))}
                <option value="Luck">Luck (+0)</option>
              </select>
              <label className="orbit-rpg-dc-input">
                <span>DC</span>
                <input
                  type="number"
                  min={5}
                  max={25}
                  value={rollDc}
                  onChange={(e) => setRollDc(clampNum(Number(e.target.value) || 12, 5, 25))}
                />
              </label>
            </div>
            <div className="orbit-rpg-add-row">
              <input
                className="orbit-input orbit-rpg-compact-input grow"
                placeholder="What are you attempting? (optional)"
                value={rollReason}
                onChange={(e) => setRollReason(e.target.value)}
              />
              <button
                type="button"
                className="btn small"
                onClick={() => {
                  const mod = userActor.stats[rollStat] !== undefined ? statModifier(userActor.stats[rollStat]) : 0
                  onManualRoll(rollStat, rollDc, mod, rollReason.trim() || `${rollStat} check`)
                  setRollReason('')
                }}
              >
                Roll
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 4. GEAR, BODY & ABILITIES */}
      {activeTab === 'gear' && userActor && (
        <div className="orbit-rpg-stack">
          <div className="orbit-rpg-section">
            <div className="orbit-rpg-kicker">BODY STATUS · {userActor.name.toUpperCase()}</div>
            <RpgBodySilhouette
              body={userActor.body}
              onUpdateZone={(zone, patch) => mutate((d) => {
                const u = Object.values(d.actors).find((a) => a.isUser)
                if (u) u.body[zone] = patch
              })}
            />
          </div>

          <div className="orbit-rpg-section">
            <div className="orbit-rpg-head-row">
              <span className="orbit-rpg-kicker">INVENTORY ({state.inventory.length})</span>
              <span className="orbit-rpg-mono-dim">
                <RpgInlineEdit
                  value={state.currency.amount}
                  numeric
                  min={0}
                  onSave={(v) => mutate((d) => { d.currency.amount = Math.max(0, Number(v) || 0) })}
                />{' '}
                {state.currency.name}
              </span>
            </div>

            {state.inventory.length === 0 ? (
              <p className="orbit-rpg-caption">Items picked up or equipped in-story appear here.</p>
            ) : (
              <div className="orbit-rpg-item-list">
                {state.inventory.map((it) => (
                  <div key={it.id} className="orbit-rpg-item-row">
                    <button
                      type="button"
                      className={`orbit-rpg-eq-dot${it.equipped ? ' on' : ''}`}
                      title={it.equipped ? 'Equipped (click to stow)' : 'Stored (click to equip)'}
                      onClick={() => mutate((d) => {
                        const target = d.inventory.find((x) => x.id === it.id)
                        if (target) target.equipped = !target.equipped
                      })}
                    />
                    <div className="grow" style={{ minWidth: 0 }}>
                      <div className="orbit-rpg-item-name">
                        {it.name}
                        {it.qty > 1 && <small> ×{it.qty}</small>}
                        {it.keyItem && <span className="orbit-rpg-key-tag">KEY</span>}
                      </div>
                      {it.note && <div className="orbit-rpg-caption">{it.note}</div>}
                    </div>
                    <button type="button" className="ghostbtn mono" onClick={() => onUseItem(it.name)}>
                      Use
                    </button>
                    {!it.keyItem && (
                      <button
                        type="button"
                        className="orbit-rpg-x"
                        onClick={() => mutate((d) => { d.inventory = d.inventory.filter((x) => x.id !== it.id) })}
                      >
                        ×
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}

            <form
              className="orbit-rpg-add-row"
              onSubmit={(e) => {
                e.preventDefault()
                const name = newItemName.trim()
                if (!name) return
                mutate((d) => {
                  d.inventory.push({
                    id: `it_${Date.now().toString(36)}`,
                    name,
                    category: 'Misc',
                    equipped: false,
                    keyItem: false,
                    qty: 1,
                    pinned: true,
                  })
                })
                setNewItemName('')
              }}
            >
              <input
                className="orbit-input orbit-rpg-compact-input grow"
                placeholder="Add item…"
                value={newItemName}
                onChange={(e) => setNewItemName(e.target.value)}
              />
              <button type="submit" className="btn small quiet">Add</button>
            </form>
          </div>

          <div className="orbit-rpg-section">
            <div className="orbit-rpg-kicker">ABILITIES ({state.abilities.length})</div>
            {state.abilities.map((ab) => (
              <div key={ab.id} className="orbit-rpg-item-row">
                <div className="grow" style={{ minWidth: 0 }}>
                  <div className="orbit-rpg-item-name">
                    {ab.name} <small className="orbit-rpg-mono-dim">{ab.cost}</small>
                  </div>
                  {ab.description && <div className="orbit-rpg-caption">{ab.description}</div>}
                </div>
                <button type="button" className="ghostbtn mono" onClick={() => onUseAbility(ab.name, ab.cost)}>
                  Invoke
                </button>
                <button
                  type="button"
                  className="orbit-rpg-x"
                  onClick={() => mutate((d) => { d.abilities = d.abilities.filter((x) => x.id !== ab.id) })}
                >
                  ×
                </button>
              </div>
            ))}
            <form
              className="orbit-rpg-add-row"
              onSubmit={(e) => {
                e.preventDefault()
                const name = newAbilityName.trim()
                if (!name) return
                mutate((d) => {
                  d.abilities.push({
                    id: `ab_${Date.now().toString(36)}`,
                    name,
                    description: '',
                    cost: newAbilityCost.trim() || '10 Energy',
                    pinned: true,
                  })
                })
                setNewAbilityName('')
              }}
            >
              <input
                className="orbit-input orbit-rpg-compact-input grow"
                placeholder="Ability name…"
                value={newAbilityName}
                onChange={(e) => setNewAbilityName(e.target.value)}
              />
              <input
                className="orbit-input orbit-rpg-compact-input"
                style={{ width: 84 }}
                placeholder="Cost"
                value={newAbilityCost}
                onChange={(e) => setNewAbilityCost(e.target.value)}
              />
              <button type="submit" className="btn small quiet">Add</button>
            </form>
          </div>
        </div>
      )}

      {/* 5. DUAL-LAYER MEMORIES */}
      {activeTab === 'memories' && activeActor && (
        <div className="orbit-rpg-stack">
          <div className="orbit-rpg-section">
            <div className="orbit-rpg-head-row">
              <span className="orbit-rpg-kicker">{activeActor.name.toUpperCase()} · MEMORIES</span>
              <span className="orbit-rpg-mono-dim">{activeActor.memories.length}</span>
            </div>
            {activeActor.memories.length === 0 ? (
              <p className="orbit-rpg-caption">
                Notable beats auto-save here with both an objective fact and {activeActor.name}&apos;s emotional voice.
              </p>
            ) : (
              <div className="orbit-rpg-mem-list">
                {[...activeActor.memories].reverse().map((mem) => (
                  <div key={mem.id} className={`orbit-rpg-mem-card${mem.pinned ? ' pinned' : ''}`}>
                    <div className="orbit-rpg-mem-meta">
                      <span>{mem.clock}{mem.emotion ? ` · ${mem.emotion}` : ''}</span>
                      <div className="row" style={{ gap: 6 }}>
                        <button
                          type="button"
                          className="ghostbtn mono"
                          onClick={() => mutate((d) => {
                            const a = d.actors[activeActor.name]
                            const hit = a?.memories.find((x) => x.id === mem.id)
                            if (hit) hit.pinned = !hit.pinned
                          })}
                        >
                          {mem.pinned ? 'Pinned' : 'Pin'}
                        </button>
                        <button
                          type="button"
                          className="orbit-rpg-x"
                          onClick={() => mutate((d) => {
                            const a = d.actors[activeActor.name]
                            if (a) a.memories = a.memories.filter((x) => x.id !== mem.id)
                          })}
                        >
                          ×
                        </button>
                      </div>
                    </div>
                    <p className="orbit-rpg-mem-fact">{mem.fact}</p>
                    <p className="orbit-rpg-mem-voice">&ldquo;{mem.voice}&rdquo;</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* 6. SELECTIVE MODULES & PREFERENCES */}
      {activeTab === 'modules' && (
        <div className="orbit-rpg-stack">
          <div className="orbit-rpg-section">
            <div className="orbit-rpg-kicker">SELECTIVE MODULES</div>
            <p className="orbit-rpg-caption">Only active modules inject into prompts — off modules cost zero tokens.</p>
            <div className="orbit-rpg-mod-list">
              {RPG_MODULE_META.map((mod) => (
                <label key={mod.id} className="orbit-rpg-toggle-row">
                  <div className="grow">
                    <b>{mod.label}</b>
                    <span>{mod.desc}</span>
                  </div>
                  <input
                    type="checkbox"
                    checked={Boolean(config.modules[mod.id])}
                    onChange={() => toggleModule(mod.id)}
                  />
                </label>
              ))}
            </div>
          </div>

          <div className="orbit-rpg-section">
            <div className="orbit-rpg-kicker">IMMERSION</div>
            <label className="orbit-rpg-toggle-row">
              <div className="grow">
                <b>Inner Thoughts</b>
                <span>Show italicized character thoughts inline</span>
              </div>
              <input
                type="checkbox"
                checked={config.showInnerThoughts}
                onChange={(e) => onUpdateConfig({ showInnerThoughts: e.target.checked })}
              />
            </label>
            <label className="orbit-rpg-toggle-row">
              <div className="grow">
                <b>Action Chips</b>
                <span>2–3 optional 1-tap reply ideas above composer</span>
              </div>
              <input
                type="checkbox"
                checked={config.showActionChips}
                onChange={(e) => onUpdateConfig({ showActionChips: e.target.checked })}
              />
            </label>
            <label className="orbit-rpg-toggle-row">
              <div className="grow">
                <b>Koi Pond Weather Sync</b>
                <span>Story rain &amp; petals gently drift in chat margins</span>
              </div>
              <input
                type="checkbox"
                checked={config.syncWeatherToPond}
                onChange={(e) => onUpdateConfig({ syncWeatherToPond: e.target.checked })}
              />
            </label>
            <label className="orbit-rpg-toggle-row">
              <div className="grow">
                <b>Subtle Foley Audio</b>
                <span>Quiet wood dice tick, page turn &amp; text tap</span>
              </div>
              <input
                type="checkbox"
                checked={config.enableSfx}
                onChange={(e) => onUpdateConfig({ enableSfx: e.target.checked })}
              />
            </label>
          </div>

          <div className="orbit-rpg-section">
            <div className="orbit-rpg-kicker">LOCAL CAMPAIGN BACKUP</div>
            <button type="button" className="btn small quiet" onClick={onExportCampaign}>
              Export RPG Campaign (.json)
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
