import type {
  OrbitChatMessage,
  OrbitRpgActorState,
  OrbitRpgBodyPartState,
  OrbitRpgBodyZone,
  OrbitRpgCheckBand,
  OrbitRpgConfig,
  OrbitRpgGenrePreset,
  OrbitRpgInjurySeverity,
  OrbitRpgInnerThought,
  OrbitRpgModuleId,
  OrbitRpgPendingCheck,
  OrbitRpgState,
  OrbitRpgWeather,
  OrbitVnExpressionId,
  OrbitVnSceneTag,
} from './orbit'
import { buildAntiSlopSteering, buildRpGuardrails } from './slop'
import {
  VN_EXPRESSION_SLOTS,
  VN_MOODS,
  VN_SCENE_CATALOG,
  buildHiddenMindAndBondPrompt,
  buildRememberedFactsBlock,
  buildVnSceneInstruction,
  createDefaultBondStats,
  createDefaultWorldClock,
  extractVnSceneTag,
  formatWorldClock,
  stripVnSceneTagLive,
} from './vn'

export const RPG_MODULE_META: Array<{
  id: OrbitRpgModuleId
  label: string
  short: string
  desc: string
}> = [
  {
    id: 'episodes',
    label: 'Episodes & Arcs',
    short: 'Episodes',
    desc: 'Auto-chaptering, micro-event log, arc goals & story pacing',
  },
  {
    id: 'scene_psyche',
    label: 'Scene & Psyche',
    short: 'Psyche',
    desc: 'Location/clock/weather, surface vs true emotions, trust & inner thoughts',
  },
  {
    id: 'memories',
    label: 'Dual Memories',
    short: 'Memories',
    desc: 'Factual records paired with in-character emotional voice notes',
  },
  {
    id: 'dice_stats',
    label: 'd20 Checks & Stats',
    short: 'Dice',
    desc: 'Real RNG d20 skill checks, modifiers & lightweight stat sheets',
  },
  {
    id: 'gear_status',
    label: 'Gear, Body & Abilities',
    short: 'Gear',
    desc: 'Inventory, currency, clickable body status, abilities & quick actions',
  },
  {
    id: 'phone_sim',
    label: 'Modern Phone',
    short: 'Phone',
    desc: 'In-story texting threads, contacts & reactive Pulse social feed',
  },
]

export const RPG_PRESET_META: Record<
  OrbitRpgGenrePreset,
  {
    label: string
    desc: string
    arcType: string
    currency: string
    stats: Record<string, number>
    modules: Record<OrbitRpgModuleId, boolean>
  }
> = {
  romance: {
    label: 'Romance / Drama',
    desc: 'Emotions, memories, episodes & texting — no combat clutter',
    arcType: 'romance',
    currency: 'USD',
    stats: { Charm: 12, Empathy: 12, Wits: 10, Composure: 10, Boldness: 10, Insight: 12 },
    modules: {
      episodes: true,
      scene_psyche: true,
      memories: true,
      dice_stats: false,
      gear_status: false,
      phone_sim: true,
    },
  },
  fantasy: {
    label: 'Fantasy / Action',
    desc: 'Full tabletop stakes — d20 checks, gear, injuries & story arcs',
    arcType: 'fantasy',
    currency: 'Gold',
    stats: { STR: 12, DEX: 12, CON: 12, INT: 10, WIS: 10, CHA: 10 },
    modules: {
      episodes: true,
      scene_psyche: true,
      memories: true,
      dice_stats: true,
      gear_status: true,
      phone_sim: false,
    },
  },
  mystery: {
    label: 'Mystery / Thriller',
    desc: 'Clues, hidden motives, checks, episodes & late-night texts',
    arcType: 'mystery',
    currency: 'USD',
    stats: { Insight: 14, Wits: 12, Stealth: 12, Nerve: 10, Charm: 10, Grit: 10 },
    modules: {
      episodes: true,
      scene_psyche: true,
      memories: true,
      dice_stats: true,
      gear_status: false,
      phone_sim: true,
    },
  },
  custom: {
    label: 'Custom',
    desc: 'Pick any combination of the 6 modules freely',
    arcType: 'custom',
    currency: 'Credits',
    stats: { STR: 10, DEX: 10, CON: 10, INT: 10, WIS: 10, CHA: 10 },
    modules: {
      episodes: true,
      scene_psyche: true,
      memories: true,
      dice_stats: true,
      gear_status: true,
      phone_sim: false,
    },
  },
}

export const BODY_ZONES: Array<{ id: OrbitRpgBodyZone; label: string }> = [
  { id: 'head', label: 'Head' },
  { id: 'torso', label: 'Torso' },
  { id: 'l_arm', label: 'L. Arm' },
  { id: 'r_arm', label: 'R. Arm' },
  { id: 'l_leg', label: 'L. Leg' },
  { id: 'r_leg', label: 'R. Leg' },
]

export function createDefaultBody(): Record<OrbitRpgBodyZone, OrbitRpgBodyPartState> {
  return {
    head: { severity: 'healthy', note: '' },
    torso: { severity: 'healthy', note: '' },
    l_arm: { severity: 'healthy', note: '' },
    r_arm: { severity: 'healthy', note: '' },
    l_leg: { severity: 'healthy', note: '' },
    r_leg: { severity: 'healthy', note: '' },
  }
}

export function createDefaultRpgConfig(
  preset: OrbitRpgGenrePreset = 'romance',
  presentation: 'stage' | 'log' = 'stage',
): OrbitRpgConfig {
  const meta = RPG_PRESET_META[preset] ?? RPG_PRESET_META.romance
  return {
    enabled: true,
    preset,
    presentation,
    characterDisplay: 'auto',
    accent: 'alabaster',
    scoringMode: 'judge',
    contentRating: 'mature',
    antiSlop: true,
    enableBgm: false,
    attachedLorebookIds: [],
    modules: { ...meta.modules },
    diceMode: 'prompt',
    showInnerThoughts: false,
    showActionChips: false,
    enableSfx: false,
    syncWeatherToPond: true,
    autoCutout: true,
  }
}

export function createDefaultActor(
  name: string,
  preset: OrbitRpgGenrePreset = 'romance',
  isUser = false,
): OrbitRpgActorState {
  const meta = RPG_PRESET_META[preset] ?? RPG_PRESET_META.romance
  return {
    name: name.trim() || (isUser ? 'User' : 'Character'),
    isUser,
    surfaceEmotion: 'Composed',
    trueEmotion: 'Curious',
    intensity: 35,
    trigger: '',
    passingMood: 'Steady',
    unmetNeed: '',
    privateIntention: '',
    bond: createDefaultBondStats(isUser ? 50 : 18),
    commitment: 'none',
    expression: 'neutral',
    outfitId: 'base',
    emotionLog: [],
    relationshipLabel: isUser ? 'Protagonist' : 'Acquaintance',
    trust: isUser ? 50 : 18,
    relationshipLog: [],
    hp: 100,
    maxHp: 100,
    energy: 100,
    maxEnergy: 100,
    stats: { ...meta.stats },
    body: createDefaultBody(),
    needs: { hunger: 85, fatigue: 85 },
    memories: [],
  }
}

export function createInitialRpgState(
  botName: string,
  personaName: string,
  config: OrbitRpgConfig,
): OrbitRpgState {
  const meta = RPG_PRESET_META[config.preset] ?? RPG_PRESET_META.romance
  const cleanBot = botName.trim() || 'Character'
  const cleanUser = personaName.trim() || 'User'
  const actors: Record<string, OrbitRpgActorState> = {}
  actors[cleanUser] = createDefaultActor(cleanUser, config.preset, true)
  if (cleanBot.toLowerCase() !== cleanUser.toLowerCase()) {
    actors[cleanBot] = createDefaultActor(cleanBot, config.preset, false)
  }
  const wc = createDefaultWorldClock()

  return {
    scene: {
      location: 'Opening Scene',
      clock: formatWorldClock(wc),
      weather: 'clear',
      mood: 'Steady',
      bgId: config.preset === 'romance' ? 'school-hallway' : config.preset === 'fantasy' ? 'forest' : 'city-street',
      vnMood: 'calm',
      activeSpeaker: cleanBot,
    },
    worldClock: wc,
    actors,
    episodes: [
      {
        number: 1,
        title: 'Opening Beat',
        plan: 'Establish the scene, tone, and initial dynamic.',
        events: [],
        messageCount: 1,
      },
    ],
    currentEpisode: 1,
    episodeThreshold: 50,
    arcs: [
      {
        id: 'arc_1',
        title: 'First Arc',
        type: meta.arcType,
        goals: ['Let the opening conflict or connection take shape naturally.'],
        pace: 'medium',
        episodeNumbers: [1],
      },
    ],
    inventory: [],
    currency: { name: meta.currency, amount: 100 },
    abilities: [],
    pendingCheck: null,
    choices: [],
    rememberedFacts: [],
    storyFlags: [],
    activeDate: null,
    aftercare: null,
    rules: [],
    customScenes: [],
    sceneWarmthLocks: {},
    cgGallery: [],
    bgmTracks: {},
    phone: {
      contacts:
        cleanBot.toLowerCase() !== cleanUser.toLowerCase()
          ? [{ name: cleanBot, number: '555-0142' }]
          : [],
      messages: [],
      posts: [],
      unreadCount: 0,
    },
  }
}

export function statModifier(score: number): number {
  const n = Number.isFinite(score) ? score : 10
  return Math.floor((n - 10) / 2)
}

export function formatMod(mod: number): string {
  return mod >= 0 ? `+${mod}` : String(mod)
}

export function clampNum(v: number, lo: number, hi: number): number {
  if (!Number.isFinite(v)) return lo
  return Math.max(lo, Math.min(hi, v))
}

export function normalizeWeather(raw: unknown): OrbitRpgWeather | null {
  if (typeof raw !== 'string') return null
  const s = raw.trim().toLowerCase()
  if (!s) return null
  if (s.includes('storm') || s.includes('thunder')) return 'storm'
  if (s.includes('rain') || s.includes('drizzle') || s.includes('shower')) return 'rain'
  if (s.includes('petal') || s.includes('sakura') || s.includes('blossom') || s.includes('cherry')) return 'petals'
  if (s.includes('fog') || s.includes('mist') || s.includes('haze')) return 'fog'
  if (s.includes('night') || s.includes('midnight') || s.includes('dusk')) return 'night'
  if (s.includes('clear') || s.includes('sun') || s.includes('calm') || s.includes('indoor') || s.includes('warm')) return 'clear'
  return null
}

function normalizeSeverity(raw: unknown): OrbitRpgInjurySeverity | null {
  if (typeof raw !== 'string') return null
  const s = raw.trim().toLowerCase()
  if (s === 'healthy' || s === 'healed' || s === 'ok' || s === 'fine') return 'healthy'
  if (s === 'scratched' || s === 'minor' || s === 'bruised' || s === 'light') return 'scratched'
  if (s === 'injured' || s === 'wounded' || s === 'hurt' || s === 'moderate') return 'injured'
  if (s === 'critical' || s === 'severe' || s === 'broken' || s === 'heavy') return 'critical'
  return null
}

function normalizeBodyZone(raw: unknown): OrbitRpgBodyZone | null {
  if (typeof raw !== 'string') return null
  const s = raw.trim().toLowerCase().replace(/[\s.-]+/g, '_')
  if (s === 'head' || s === 'face' || s === 'neck') return 'head'
  if (s === 'torso' || s === 'chest' || s === 'ribs' || s === 'abdomen' || s === 'back') return 'torso'
  if (s === 'l_arm' || s === 'left_arm' || s === 'left_hand' || s === 'l_hand') return 'l_arm'
  if (s === 'r_arm' || s === 'right_arm' || s === 'right_hand' || s === 'r_hand') return 'r_arm'
  if (s === 'l_leg' || s === 'left_leg' || s === 'left_foot' || s === 'l_foot') return 'l_leg'
  if (s === 'r_leg' || s === 'right_leg' || s === 'right_foot' || s === 'r_foot') return 'r_leg'
  return null
}

export function cloneRpgState(state: OrbitRpgState): OrbitRpgState {
  return JSON.parse(JSON.stringify(state)) as OrbitRpgState
}

/**
 * Resolve the active RPG state from the conversation timeline (strictly respecting swipes,
 * regenerates, edits, and deletions!).
 */
export function resolveHeadRpgState(
  messages: OrbitChatMessage[],
  fallback?: OrbitRpgState | null,
): OrbitRpgState | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]
    if (m.role !== 'assistant') continue
    if (Array.isArray(m.swipes) && m.swipes.length > 0) {
      const idx = clampNum(typeof m.swipeIdx === 'number' ? m.swipeIdx : m.swipes.length - 1, 0, m.swipes.length - 1)
      const sw = m.swipes[idx]
      if (sw?.rpgSnapshot) return sw.rpgSnapshot
    }
    if (m.rpgSnapshot) return m.rpgSnapshot
  }
  return fallback ?? null
}

/**
 * Build a tight, strictly selective system prompt addendum for active RPG modules.
 * 0 enabled modules => returns empty string (0 extra tokens).
 */
export function buildRpgSystemPrompt(
  config: OrbitRpgConfig | undefined,
  state: OrbitRpgState | undefined | null,
  botName: string,
  personaName: string,
  extra?: {
    recentAssistantTexts?: string[]
    lastUserText?: string
    activeIntentCue?: string
  },
): string {
  if (!config?.enabled || !state) return ''
  const m = config.modules
  const anyEnabled = Object.values(m).some(Boolean)
  const isStage = config.presentation === 'stage'
  if (!anyEnabled && !isStage) return ''

  const lines: string[] = []
  lines.push(buildRpGuardrails(personaName, config.contentRating ?? 'mature'))

  if (config.antiSlop !== false && extra?.recentAssistantTexts?.length) {
    const slopCue = buildAntiSlopSteering(extra.recentAssistantTexts, extra.lastUserText, personaName)
    if (slopCue) lines.push(slopCue)
  }

  const factsBlock = buildRememberedFactsBlock(state)
  if (factsBlock) lines.push(factsBlock)

  const bondBlock = buildHiddenMindAndBondPrompt(state)
  if (bondBlock) lines.push(bondBlock)

  if (extra?.activeIntentCue) lines.push(extra.activeIntentCue)

  if (anyEnabled) {
    lines.push('[Orbit RPG Director — Active Local State]')
    lines.push(
      `Write your full immersive in-character prose FIRST (never break voice or refer to JSON/HUD inside the prose). At the VERY END of your reply, append ONE compact JSON block wrapped strictly in <orbit-rpg>{...}</orbit-rpg> updating ONLY fields that meaningfully changed this turn.`,
    )
  }

  const schemaKeys: string[] = []

  if (m.scene_psyche) {
    const sc = state.scene
    lines.push(`Scene: location="${sc.location}" | clock="${sc.clock}" | weather="${sc.weather}" | mood="${sc.mood}"`)
    const actorSummaries = Object.values(state.actors)
      .filter((a) => !a.isUser)
      .slice(0, 6)
      .map(
        (a) =>
          `${a.name}: surface=${a.surfaceEmotion}, true=${a.trueEmotion}(${a.intensity}%), rel=${a.relationshipLabel}(trust ${a.trust}/100)`,
      )
    if (actorSummaries.length > 0) {
      lines.push(`Characters: ${actorSummaries.join(' ; ')}`)
    }
    schemaKeys.push(
      `"scene":{"location?":"str","clock?":"str","weather?":"clear|rain|storm|petals|night|fog","mood?":"str","elapsed?":"e.g. 15m"}`,
    )
    schemaKeys.push(
      `"actors":[{"name":"CharacterName","surface?":"str","true?":"str","intensity?":0-100,"trigger?":"short reason","trustDelta?":-15..15,"relLabel?":"str","relReason?":"short"}]`,
    )
    if (config.showInnerThoughts) {
      lines.push(
        `Inner Thoughts ON: Before <orbit-rpg>, you may include 1-2 brief character thoughts as <orbit-thought speaker="Name">brief italicized inner monologue</orbit-thought>.`,
      )
    }
  }

  if (m.episodes) {
    const ep = state.episodes.find((e) => e.number === state.currentEpisode) ?? state.episodes[state.episodes.length - 1]
    const arc = state.arcs[state.arcs.length - 1]
    if (ep) {
      const recentEvs = ep.events.slice(-5).join(' ; ')
      lines.push(
        `Episode ${ep.number} "${ep.title}" (${ep.messageCount}/${state.episodeThreshold} msgs)${ep.plan ? ` · Plan: ${ep.plan}` : ''}${recentEvs ? ` · Recent: ${recentEvs}` : ''}`,
      )
    }
    if (arc) {
      lines.push(`Arc "${arc.title}" (${arc.type}, pace=${arc.pace}) · Goals: ${arc.goals.join(' | ')}`)
    }
    const closedEps = state.episodes.filter((e) => e.summary).slice(-3)
    if (closedEps.length > 0) {
      lines.push(`Past Episodes: ${closedEps.map((e) => `Ep.${e.number} "${e.title}": ${e.summary}`).join(' || ')}`)
    }
    schemaKeys.push(`"episode":{"title?":"str","event?":"1 short factual beat","plan?":"str","summary?":"if episode closes"}`)
  }

  if (m.memories) {
    const memLines: string[] = []
    for (const a of Object.values(state.actors)) {
      if (a.isUser || a.memories.length === 0) continue
      const pinned = a.memories.filter((x) => x.pinned)
      const recent = a.memories.filter((x) => !x.pinned).slice(-3)
      const picked = [...pinned.slice(0, 2), ...recent].slice(0, 4)
      if (picked.length > 0) {
        memLines.push(`${a.name}: ${picked.map((x) => `[${x.fact} / "${x.voice}"]`).join(' ; ')}`)
      }
    }
    if (memLines.length > 0) {
      lines.push(`Key Character Memories: ${memLines.join(' || ')}`)
    }
    schemaKeys.push(`"memory":{"actor":"Name","fact":"short objective record","voice":"1 short line in character's emotional voice"}`)
  }

  if (m.dice_stats) {
    const userActor = Object.values(state.actors).find((a) => a.isUser)
    if (userActor) {
      const statStr = Object.entries(userActor.stats)
        .map(([k, v]) => `${k}:${v}(${formatMod(statModifier(v))})`)
        .join(' ')
      lines.push(`${personaName || userActor.name} Sheet: HP ${userActor.hp}/${userActor.maxHp}, Energy ${userActor.energy}/${userActor.maxEnergy}, ${statStr}`)
    }
    if (config.diceMode === 'prompt') {
      lines.push(
        `Dice Mode=PROMPT: When ${personaName || 'User'} attempts a genuinely risky/uncertain action, stop right before resolving the outcome and emit "check":{"stat":"StatName","dc":8-22,"reason":"short reason"}. Do NOT narrate success/failure until the roll result arrives.`,
      )
      schemaKeys.push(`"check":{"stat":"str","dc":10-20,"reason":"str"}`)
    } else if (config.diceMode === 'auto') {
      lines.push(`Dice Mode=AUTO: Emit "check" for risky actions and narrate the tense setup; keep stakes grounded.`)
      schemaKeys.push(`"check":{"stat":"str","dc":10-20,"reason":"str"}`)
    }
  }

  if (m.gear_status) {
    const eq = state.inventory.filter((i) => i.equipped).map((i) => i.name)
    const bag = state.inventory.filter((i) => !i.equipped).map((i) => `${i.name}${i.qty > 1 ? `×${i.qty}` : ''}`)
    const injuries: string[] = []
    for (const a of Object.values(state.actors)) {
      for (const z of BODY_ZONES) {
        const part = a.body[z.id]
        if (part && part.severity !== 'healthy') {
          injuries.push(`${a.name} ${z.label}:${part.severity}${part.note ? `(${part.note})` : ''}`)
        }
      }
    }
    lines.push(
      `Gear & Status: Currency=${state.currency.amount} ${state.currency.name} | Equipped=[${eq.join(', ')}] | Bag=[${bag.slice(0, 12).join(', ')}]${injuries.length ? ` | Injuries=[${injuries.join('; ')}]` : ''}`,
    )
    if (state.abilities.length > 0) {
      lines.push(`Abilities: ${state.abilities.map((ab) => `${ab.name}(${ab.cost})`).join(', ')}`)
    }
    schemaKeys.push(
      `"gear":{"add?":[{"name":"str","category?":"str","equipped?":false,"keyItem?":false,"note?":"str"}],"remove?":["name"],"currencyDelta?":0,"hpDelta?":0,"energyDelta?":0,"injury?":{"actor":"Name","zone":"head|torso|l_arm|r_arm|l_leg|r_leg","severity":"healthy|scratched|injured|critical","note":"str"}}`,
    )
    if (config.showActionChips) {
      schemaKeys.push(`"choices":["2-3 short next-action ideas for ${personaName || 'User'}"]`)
    }
  } else if (config.showActionChips) {
    schemaKeys.push(`"choices":["2-3 short next-action ideas for ${personaName || 'User'}"]`)
  }

  if (m.phone_sim) {
    const recentTexts = state.phone.messages.slice(-4)
    if (recentTexts.length > 0) {
      lines.push(
        `Recent Phone Texts: ${recentTexts.map((t) => `${t.from}→${t.to}: "${t.text}"`).join(' | ')}`,
      )
    }
    schemaKeys.push(
      `"phone":{"texts?":[{"from":"Name","text":"short sms","anonymous?":false}],"posts?":[{"author":"Name","handle":"@tag","text":"short social post"}]}`,
    )
  }

  if (schemaKeys.length > 0) {
    lines.push(`Allowed <orbit-rpg> keys (omit unchanged keys, valid single-line JSON only): { ${schemaKeys.join(', ')} }`)
    lines.push(`Never output <orbit-rpg> anywhere except the very end of the reply. Active cast includes ${botName} and any other characters present in scene.`)
  }

  if (isStage) {
    const npcActors = Object.values(state.actors).filter((a) => !a.isUser)
    const primaryNpc = npcActors[0]
    const outfitIds = primaryNpc?.sprites?.outfits
      ? Object.values(primaryNpc.sprites.outfits)
          .filter((o) => o.modelSelectable !== false)
          .map((o) => o.id)
      : []
    const bgIds = [
      ...VN_SCENE_CATALOG.map((s) => s.id),
      ...(state.customScenes || []).map((c) => c.id),
    ].slice(0, 34)
    const vnInstr = buildVnSceneInstruction({
      expressionIds: VN_EXPRESSION_SLOTS.slice(0, 21).map((e) => e.id),
      backgroundIds: bgIds,
      moodIds: config.enableBgm ? VN_MOODS.map((x) => x.id) : undefined,
      outfitIds,
      currentOutfitId: primaryNpc?.outfitId || 'base',
      multiActor: npcActors.length > 1,
    })
    if (vnInstr) lines.push(vnInstr)
  }

  return lines.join('\n')
}

export interface StreamingRpgParseResult {
  visibleText: string
  innerThoughts: OrbitRpgInnerThought[]
  completedRpgRaw: string | null
  hasOpenRpgTag: boolean
  vnTag?: OrbitVnSceneTag
}

const THOUGHT_OPEN_RE = /<orbit-thought(?:\s+speaker="([^"]*)")?\s*>([\s\S]*?)<\/orbit-thought>/gi
const RPG_COMPLETE_RE = /<orbit-rpg>([\s\S]*?)<\/orbit-rpg>/i
const PARTIAL_OPEN_PREFIXES = ['<orbit-rpg>', '<orbit-thought', '<<scene:']

/**
 * Zero-flicker streaming tag stripper.
 * Extracts completed `<orbit-thought>`, `<<scene:...>>`, and `<orbit-rpg>` blocks and holds back any incomplete
 * trailing `<orbit-...` or `<<scene:` prefix so users NEVER see raw XML/JSON flashing while streaming.
 */
export function stripStreamingRpgTags(raw: string, isFinal = false): StreamingRpgParseResult {
  let working = String(raw || '')
  const innerThoughts: OrbitRpgInnerThought[] = []
  let completedRpgRaw: string | null = null
  let hasOpenRpgTag = false
  let vnTag: OrbitVnSceneTag | undefined

  // 0. Extract / strip <<scene:...>> visual novel directive
  if (isFinal) {
    const vnRes = extractVnSceneTag(working)
    working = vnRes.text
    vnTag = vnRes.tag
  } else {
    working = stripVnSceneTagLive(working)
  }

  // 1. Extract completed <orbit-rpg>...</orbit-rpg>
  const rpgMatch = working.match(RPG_COMPLETE_RE)
  if (rpgMatch) {
    completedRpgRaw = rpgMatch[1].trim()
    working = working.replace(RPG_COMPLETE_RE, '')
  }

  // 2. Strip unclosed <orbit-rpg>... while streaming (or truncated at stream end)
  const openRpgIdx = working.toLowerCase().indexOf('<orbit-rpg>')
  if (openRpgIdx >= 0) {
    hasOpenRpgTag = true
    if (isFinal && !completedRpgRaw) {
      const tail = working.slice(openRpgIdx + '<orbit-rpg>'.length).trim()
      if (tail.startsWith('{') && tail.includes('}')) {
        completedRpgRaw = tail
      }
    }
    working = working.slice(0, openRpgIdx)
  }

  // 3. Extract completed <orbit-thought> blocks
  working = working.replace(THOUGHT_OPEN_RE, (_full, speaker, body) => {
    const cleanBody = String(body || '').trim()
    if (cleanBody) {
      innerThoughts.push({
        speaker: String(speaker || '').trim() || 'Thought',
        text: cleanBody,
      })
    }
    return ''
  })

  // 4. Strip unclosed <orbit-thought... while streaming
  const openThoughtIdx = working.toLowerCase().indexOf('<orbit-thought')
  if (openThoughtIdx >= 0) {
    working = working.slice(0, openThoughtIdx)
  }

  // 5. Hold back any partial trailing tag prefix like "<", "<orb", "<orbit-r", "<<scene" during streaming
  if (!isFinal) {
    const lastLt = working.lastIndexOf('<')
    if (lastLt >= 0 && working.length - lastLt <= 24) {
      const tail = working.slice(lastLt).toLowerCase()
      const couldBeTag = PARTIAL_OPEN_PREFIXES.some(
        (prefix) => prefix.startsWith(tail) || tail.startsWith(prefix.slice(0, Math.min(prefix.length, tail.length))),
      )
      if (couldBeTag) {
        working = working.slice(0, lastLt)
      }
    }
  }

  // Clean trailing extra blank lines left by stripped tags
  const visibleText = isFinal ? working.replace(/\n{3,}/g, '\n\n').trim() : working.replace(/\s+$/, (m) => (m.includes('\n\n') ? '\n' : m))

  return {
    visibleText,
    innerThoughts,
    completedRpgRaw,
    hasOpenRpgTag,
    ...(vnTag ? { vnTag } : {}),
  }
}

/**
 * Forgiving JSON parser for `<orbit-rpg>` payloads (strips markdown code fences,
 * removes trailing commas, extracts first balanced `{...}` object).
 */
export function parseRpgDirectorJson(raw: string | null | undefined): Record<string, unknown> | null {
  if (!raw || !raw.trim()) return null
  let cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim()

  const start = cleaned.indexOf('{')
  if (start < 0) return null

  let depth = 0
  let inStr = false
  let esc = false
  let end = -1
  for (let i = start; i < cleaned.length; i++) {
    const ch = cleaned[i]
    if (inStr) {
      if (esc) {
        esc = false
      } else if (ch === '\\') {
        esc = true
      } else if (ch === '"') {
        inStr = false
      }
      continue
    }
    if (ch === '"') {
      inStr = true
    } else if (ch === '{') {
      depth++
    } else if (ch === '}') {
      depth--
      if (depth === 0) {
        end = i
        break
      }
    }
  }
  if (end < 0) return null
  cleaned = cleaned.slice(start, end + 1)
  // Remove trailing commas before } or ]
  cleaned = cleaned.replace(/,\s*([}\]])/g, '$1')

  try {
    const parsed = JSON.parse(cleaned)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}

function findOrCreateActor(
  state: OrbitRpgState,
  rawName: string,
  preset: OrbitRpgGenrePreset,
  personaName: string,
): OrbitRpgActorState {
  const clean = rawName.trim()
  const existingKey = Object.keys(state.actors).find((k) => k.toLowerCase() === clean.toLowerCase())
  if (existingKey) return state.actors[existingKey]
  const isUser = clean.toLowerCase() === personaName.trim().toLowerCase()
  const created = createDefaultActor(clean, preset, isUser)
  state.actors[created.name] = created
  return created
}

export interface ApplyRpgPatchResult {
  nextState: OrbitRpgState
  deltaLabels: string[]
  pendingCheck: OrbitRpgPendingCheck | null
  openedNewEpisode: number | null
}

/**
 * Pure deterministic reducer applying a parsed `<orbit-rpg>` patch strictly for enabled modules.
 */
export function applyRpgDirectorPatch(
  prev: OrbitRpgState,
  patch: Record<string, unknown> | null,
  config: OrbitRpgConfig,
  totalMessages: number,
  botName: string,
  personaName: string,
  vnTag?: OrbitVnSceneTag | null,
): ApplyRpgPatchResult {
  const next = cloneRpgState(prev)
  const deltas: string[] = []
  let pendingCheck: OrbitRpgPendingCheck | null = null
  let openedNewEpisode: number | null = null
  const m = config.modules

  // Clear stale pending check on new assistant turn unless a new check is emitted
  next.pendingCheck = null

  // Apply Visual Novel <<scene:...>> directive cleanly (works even without <orbit-rpg> JSON)
  if (vnTag) {
    if (vnTag.background) next.scene.bgId = vnTag.background
    if (vnTag.mood) next.scene.vnMood = vnTag.mood
    const speakerName = vnTag.speaker || botName
    if (speakerName) {
      next.scene.activeSpeaker = speakerName
      const actor = findOrCreateActor(next, speakerName, config.preset, personaName)
      if (vnTag.expression) actor.expression = vnTag.expression as OrbitVnExpressionId
      if (vnTag.outfit) actor.outfitId = vnTag.outfit
    }
  }

  if (!patch) {
    // Still bump current episode message count even if model omitted <orbit-rpg>
    if (m.episodes) {
      const ep = next.episodes.find((e) => e.number === next.currentEpisode)
      if (ep) ep.messageCount += 1
    }
    return { nextState: next, deltaLabels: deltas, pendingCheck: null, openedNewEpisode: null }
  }

  // 1. Scene & Psyche
  if (m.scene_psyche) {
    const sc = patch.scene as Record<string, unknown> | undefined
    if (sc && typeof sc === 'object') {
      if (typeof sc.location === 'string' && sc.location.trim() && sc.location.trim() !== next.scene.location) {
        next.scene.location = sc.location.trim().slice(0, 64)
        deltas.push(next.scene.location)
      }
      if (typeof sc.clock === 'string' && sc.clock.trim()) {
        next.scene.clock = sc.clock.trim().slice(0, 36)
      }
      if (typeof sc.elapsed === 'string' && sc.elapsed.trim()) {
        deltas.push(`+${sc.elapsed.trim().slice(0, 14)}`)
      }
      const w = normalizeWeather(sc.weather)
      if (w && w !== next.scene.weather) {
        next.scene.weather = w
      }
      if (typeof sc.mood === 'string' && sc.mood.trim()) {
        next.scene.mood = sc.mood.trim().slice(0, 32)
      }
    }

    const actorsPatch = Array.isArray(patch.actors) ? patch.actors : []
    for (const rawEntry of actorsPatch.slice(0, 8)) {
      if (!rawEntry || typeof rawEntry !== 'object') continue
      const entry = rawEntry as Record<string, unknown>
      const name = typeof entry.name === 'string' && entry.name.trim() ? entry.name.trim() : botName
      const actor = findOrCreateActor(next, name, config.preset, personaName)
      const prevSurf = actor.surfaceEmotion
      const prevTrue = actor.trueEmotion

      if (typeof entry.surface === 'string' && entry.surface.trim()) {
        actor.surfaceEmotion = entry.surface.trim().slice(0, 32)
      }
      const trueRaw = entry.true ?? entry.trueEmotion
      if (typeof trueRaw === 'string' && trueRaw.trim()) {
        actor.trueEmotion = trueRaw.trim().slice(0, 32)
      }
      if (typeof entry.intensity === 'number' && Number.isFinite(entry.intensity)) {
        actor.intensity = clampNum(Math.round(entry.intensity), 0, 100)
      }
      if (typeof entry.trigger === 'string' && entry.trigger.trim()) {
        actor.trigger = entry.trigger.trim().slice(0, 120)
      }
      if (actor.surfaceEmotion !== prevSurf || actor.trueEmotion !== prevTrue) {
        actor.emotionLog.push({
          surface: actor.surfaceEmotion,
          trueEmotion: actor.trueEmotion,
          intensity: actor.intensity,
          trigger: actor.trigger || undefined,
          clock: next.scene.clock,
        })
        if (actor.emotionLog.length > 30) actor.emotionLog = actor.emotionLog.slice(-30)
      }

      if (typeof entry.relLabel === 'string' && entry.relLabel.trim()) {
        actor.relationshipLabel = entry.relLabel.trim().slice(0, 32)
      }
      if (typeof entry.trustDelta === 'number' && Number.isFinite(entry.trustDelta) && entry.trustDelta !== 0) {
        const d = clampNum(Math.round(entry.trustDelta), -25, 25)
        actor.trust = clampNum(actor.trust + d, 0, 100)
        actor.relationshipLog.push({
          delta: d,
          reason:
            (typeof entry.relReason === 'string' && entry.relReason.trim()) ||
            (typeof entry.trigger === 'string' && entry.trigger.trim()) ||
            'Scene shift',
          clock: next.scene.clock,
        })
        if (actor.relationshipLog.length > 25) actor.relationshipLog = actor.relationshipLog.slice(-25)
        deltas.push(`${d > 0 ? '+' : ''}${d} ${actor.name}`)
      }
    }
  }

  // 2. Episodes & Arcs
  if (m.episodes) {
    let ep = next.episodes.find((e) => e.number === next.currentEpisode)
    if (!ep) {
      ep = { number: next.currentEpisode, title: `Episode ${next.currentEpisode}`, plan: '', events: [], messageCount: 0 }
      next.episodes.push(ep)
    }
    ep.messageCount += 1

    const epPatch = patch.episode as Record<string, unknown> | undefined
    if (epPatch && typeof epPatch === 'object') {
      if (typeof epPatch.title === 'string' && epPatch.title.trim()) {
        ep.title = epPatch.title.trim().slice(0, 64)
      }
      if (typeof epPatch.plan === 'string' && epPatch.plan.trim()) {
        ep.plan = epPatch.plan.trim().slice(0, 220)
      }
      if (typeof epPatch.event === 'string' && epPatch.event.trim()) {
        const ev = epPatch.event.trim().slice(0, 180)
        if (!ep.events.includes(ev)) {
          ep.events.push(ev)
          if (ep.events.length > 40) ep.events = ep.events.slice(-40)
        }
      }
      if (typeof epPatch.summary === 'string' && epPatch.summary.trim() && ep.messageCount >= Math.max(8, next.episodeThreshold - 2)) {
        ep.summary = epPatch.summary.trim().slice(0, 320)
      }
    }

    if (ep.messageCount >= next.episodeThreshold && totalMessages > 2) {
      if (!ep.summary) {
        ep.summary = ep.events.slice(-4).join(' · ') || `Completed around ${next.scene.location} (${next.scene.clock}).`
      }
      ep.closedAt = Date.now()
      const nextNum = ep.number + 1
      next.currentEpisode = nextNum
      openedNewEpisode = nextNum
      next.episodes.push({
        number: nextNum,
        title: `Episode ${nextNum}`,
        plan: '',
        events: [],
        messageCount: 0,
      })
      const curArc = next.arcs[next.arcs.length - 1]
      if (curArc && !curArc.episodeNumbers.includes(nextNum)) {
        curArc.episodeNumbers.push(nextNum)
      }
      deltas.push(`Ep. ${nextNum}`)
    }
  }

  // 3. Dual-Layer Memories
  if (m.memories) {
    const rawMem = patch.memory
    const memList = Array.isArray(rawMem) ? rawMem : rawMem && typeof rawMem === 'object' ? [rawMem] : []
    for (const item of memList.slice(0, 3)) {
      if (!item || typeof item !== 'object') continue
      const obj = item as Record<string, unknown>
      const fact = typeof obj.fact === 'string' ? obj.fact.trim().slice(0, 220) : ''
      const voice = typeof obj.voice === 'string' ? obj.voice.trim().slice(0, 220) : ''
      if (!fact && !voice) continue
      const actorName = typeof obj.actor === 'string' && obj.actor.trim() ? obj.actor.trim() : botName
      const actor = findOrCreateActor(next, actorName, config.preset, personaName)
      actor.memories.push({
        id: `mem_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        fact: fact || voice,
        voice: voice || fact,
        emotion: actor.trueEmotion,
        clock: next.scene.clock,
      })
      if (actor.memories.length > 35) {
        const pinned = actor.memories.filter((x) => x.pinned)
        const unpinned = actor.memories.filter((x) => !x.pinned).slice(-25)
        actor.memories = [...pinned, ...unpinned]
      }
      deltas.push(`Memory · ${actor.name}`)
    }
  }

  // 4. Dice Check
  if (m.dice_stats && patch.check && typeof patch.check === 'object') {
    const ch = patch.check as Record<string, unknown>
    const stat = typeof ch.stat === 'string' && ch.stat.trim() ? ch.stat.trim().slice(0, 24) : 'Check'
    const dc = clampNum(Math.round(Number(ch.dc) || 12), 5, 30)
    const reason = typeof ch.reason === 'string' && ch.reason.trim() ? ch.reason.trim().slice(0, 120) : `${stat} check`
    const userActor = Object.values(next.actors).find((a) => a.isUser)
    const statKey = userActor
      ? Object.keys(userActor.stats).find((k) => k.toLowerCase() === stat.toLowerCase())
      : undefined
    const mod = statKey && userActor ? statModifier(userActor.stats[statKey]) : 0

    if (config.diceMode === 'auto') {
      pendingCheck = rollD20Check(stat, dc, mod, reason, userActor?.name)
      deltas.push(`${stat} ${pendingCheck.total} (${checkBandShort(pendingCheck.band)})`)
    } else if (config.diceMode === 'prompt') {
      pendingCheck = {
        id: `chk_${Date.now().toString(36)}`,
        stat,
        dc,
        reason,
        actor: userActor?.name,
        modifier: mod,
        rolled: false,
      }
      next.pendingCheck = pendingCheck
      deltas.push(`${stat} DC ${dc}`)
    }
  }

  // 5. Gear, Body Status & Needs
  if (m.gear_status && patch.gear && typeof patch.gear === 'object') {
    const g = patch.gear as Record<string, unknown>
    if (Array.isArray(g.add)) {
      for (const rawIt of g.add.slice(0, 6)) {
        const itObj = typeof rawIt === 'string' ? { name: rawIt } : (rawIt as Record<string, unknown>)
        const name = typeof itObj?.name === 'string' ? itObj.name.trim().slice(0, 64) : ''
        if (!name) continue
        const existing = next.inventory.find((x) => x.name.toLowerCase() === name.toLowerCase())
        if (existing) {
          existing.qty += 1
        } else {
          next.inventory.push({
            id: `it_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
            name,
            category: typeof itObj.category === 'string' && itObj.category.trim() ? itObj.category.trim() : 'Misc',
            equipped: Boolean(itObj.equipped),
            keyItem: Boolean(itObj.keyItem),
            qty: 1,
            note: typeof itObj.note === 'string' ? itObj.note.trim().slice(0, 120) : '',
          })
        }
        deltas.push(`+${name}`)
      }
    }
    if (Array.isArray(g.remove)) {
      for (const rem of g.remove.slice(0, 6)) {
        const name = typeof rem === 'string' ? rem.trim() : ''
        if (!name) continue
        const idx = next.inventory.findIndex((x) => x.name.toLowerCase() === name.toLowerCase() && !x.keyItem)
        if (idx >= 0) {
          if (next.inventory[idx].qty > 1) next.inventory[idx].qty -= 1
          else next.inventory.splice(idx, 1)
          deltas.push(`-${name}`)
        }
      }
    }
    if (typeof g.currencyDelta === 'number' && Number.isFinite(g.currencyDelta) && g.currencyDelta !== 0) {
      const d = Math.round(g.currencyDelta)
      next.currency.amount = Math.max(0, next.currency.amount + d)
      deltas.push(`${d > 0 ? '+' : ''}${d} ${next.currency.name}`)
    }
    const userActor = Object.values(next.actors).find((a) => a.isUser)
    if (userActor) {
      if (typeof g.hpDelta === 'number' && Number.isFinite(g.hpDelta) && g.hpDelta !== 0) {
        const d = Math.round(g.hpDelta)
        userActor.hp = clampNum(userActor.hp + d, 0, userActor.maxHp)
        deltas.push(`${d > 0 ? '+' : ''}${d} HP`)
      }
      if (typeof g.energyDelta === 'number' && Number.isFinite(g.energyDelta) && g.energyDelta !== 0) {
        const d = Math.round(g.energyDelta)
        userActor.energy = clampNum(userActor.energy + d, 0, userActor.maxEnergy)
      }
    }
    const rawInj = g.injury
    const injList = Array.isArray(rawInj) ? rawInj : rawInj && typeof rawInj === 'object' ? [rawInj] : []
    for (const rInj of injList.slice(0, 4)) {
      if (!rInj || typeof rInj !== 'object') continue
      const io = rInj as Record<string, unknown>
      const zone = normalizeBodyZone(io.zone)
      const sev = normalizeSeverity(io.severity)
      if (!zone || !sev) continue
      const actorName = typeof io.actor === 'string' && io.actor.trim() ? io.actor.trim() : personaName
      const actor = findOrCreateActor(next, actorName, config.preset, personaName)
      actor.body[zone] = {
        severity: sev,
        note: typeof io.note === 'string' ? io.note.trim().slice(0, 140) : '',
      }
      const zLabel = BODY_ZONES.find((z) => z.id === zone)?.label || zone
      deltas.push(`${zLabel} → ${sev}`)
    }
  }

  // 6. Action Chips
  if (Array.isArray(patch.choices)) {
    next.choices = patch.choices
      .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
      .map((x) => x.trim().slice(0, 72))
      .slice(0, 3)
  }

  // 7. Modern Phone
  if (m.phone_sim && patch.phone && typeof patch.phone === 'object') {
    const ph = patch.phone as Record<string, unknown>
    if (Array.isArray(ph.texts)) {
      for (const rawT of ph.texts.slice(0, 3)) {
        if (!rawT || typeof rawT !== 'object') continue
        const to = rawT as Record<string, unknown>
        const text = typeof to.text === 'string' ? to.text.trim().slice(0, 280) : ''
        if (!text) continue
        const anonymous = Boolean(to.anonymous)
        const from = anonymous
          ? 'Unknown Number'
          : (typeof to.from === 'string' && to.from.trim()) || botName
        next.phone.messages.push({
          id: `sms_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
          from,
          to: personaName || 'User',
          text,
          clock: next.scene.clock,
          read: false,
          anonymous,
        })
        if (!next.phone.contacts.some((c) => c.name.toLowerCase() === from.toLowerCase())) {
          next.phone.contacts.push({
            name: from,
            number: anonymous ? 'Private' : `555-01${Math.floor(10 + Math.random() * 89)}`,
            unknown: anonymous,
          })
        }
        next.phone.unreadCount += 1
        deltas.push(`Text · ${from}`)
      }
      if (next.phone.messages.length > 80) next.phone.messages = next.phone.messages.slice(-80)
    }
    if (Array.isArray(ph.posts)) {
      for (const rawP of ph.posts.slice(0, 3)) {
        if (!rawP || typeof rawP !== 'object') continue
        const po = rawP as Record<string, unknown>
        const text = typeof po.text === 'string' ? po.text.trim().slice(0, 280) : ''
        if (!text) continue
        const author = (typeof po.author === 'string' && po.author.trim()) || botName
        const handle =
          (typeof po.handle === 'string' && po.handle.trim()) ||
          `@${author.toLowerCase().replace(/[^a-z0-9]+/g, '')}`
        next.phone.posts.unshift({
          id: `post_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
          author,
          handle,
          text,
          clock: next.scene.clock,
          likes: Math.floor(4 + Math.random() * 85),
          replies: [],
        })
      }
      if (next.phone.posts.length > 50) next.phone.posts = next.phone.posts.slice(0, 50)
    }
  }

  return {
    nextState: next,
    deltaLabels: deltas.slice(0, 5),
    pendingCheck,
    openedNewEpisode,
  }
}

export function cryptoRandomInt(min: number, max: number): number {
  const span = max - min + 1
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function') {
    const arr = new Uint32Array(1)
    globalThis.crypto.getRandomValues(arr)
    return min + (arr[0] % span)
  }
  return min + Math.floor(Math.random() * span)
}

export function evaluateCheckBand(die: number, total: number, dc: number): OrbitRpgCheckBand {
  if (die === 1) return 'crit_fail'
  if (die === 20) return 'crit_success'
  if (total >= dc + 5) return 'crit_success'
  if (total >= dc) return 'success'
  if (total >= dc - 3) return 'partial'
  return 'fail'
}

export function checkBandLabel(band?: OrbitRpgCheckBand): string {
  switch (band) {
    case 'crit_success':
      return 'CRITICAL SUCCESS'
    case 'success':
      return 'SUCCESS'
    case 'partial':
      return 'PARTIAL · AT A COST'
    case 'crit_fail':
      return 'CRITICAL FAILURE'
    case 'fail':
    default:
      return 'FAILURE'
  }
}

export function checkBandShort(band?: OrbitRpgCheckBand): string {
  switch (band) {
    case 'crit_success':
      return 'CRIT'
    case 'success':
      return 'PASS'
    case 'partial':
      return 'PARTIAL'
    case 'crit_fail':
      return 'FUMBLE'
    case 'fail':
    default:
      return 'FAIL'
  }
}

export function rollD20Check(
  stat: string,
  dc: number,
  modifier: number,
  reason: string,
  actor?: string,
  existingId?: string,
): OrbitRpgPendingCheck {
  const die = cryptoRandomInt(1, 20)
  const total = die + modifier
  const band = evaluateCheckBand(die, total, dc)
  return {
    id: existingId || `chk_${Date.now().toString(36)}`,
    stat,
    dc,
    reason,
    actor,
    rolled: true,
    die,
    modifier,
    total,
    band,
  }
}

export function formatRollSystemTurn(check: OrbitRpgPendingCheck): string {
  const die = check.die ?? 10
  const mod = check.modifier ?? 0
  const total = check.total ?? die + mod
  return `[RPG Roll Result · ${check.stat} (${check.reason}): d20(${die}) ${formatMod(mod)} = ${total} vs DC ${check.dc} → ${checkBandLabel(check.band)}. Narrate the concrete consequence faithfully.]`
}

/**
 * Fallback single-shot state extractor when a weak model forgets `<orbit-rpg>` on a turn.
 */
export function buildRpgTurnExtractionPrompt(
  prose: string,
  config: OrbitRpgConfig,
  state: OrbitRpgState,
  botName: string,
  personaName: string,
): { system: string; user: string } {
  const directive = buildRpgSystemPrompt(config, state, botName, personaName)
  return {
    system: `You are a silent RPG state extractor. Read the latest roleplay turn and output ONLY a single valid <orbit-rpg>{...}</orbit-rpg> JSON block capturing meaningful state changes (no prose, no markdown fences).\n\n${directive}`,
    user: `Latest turn to extract state from:\n\n${prose.slice(0, 3500)}`,
  }
}
