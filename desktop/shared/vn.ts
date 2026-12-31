/**
 * Unified Visual Novel Stage, 7-Stat Dating Sim, World Clock & Rules Engine
 * (inspired by Hakoniwa / pnotisdev/rp, MIT, fused with Sunless Orbit).
 * Pure TypeScript — runs identically in Electron main, React renderer, and mirrored in Kotlin.
 */

import type {
  OrbitRpgActorState,
  OrbitRpgBondStats,
  OrbitRpgCommitmentStage,
  OrbitRpgConfig,
  OrbitRpgIntentId,
  OrbitRpgRule,
  OrbitRpgState,
  OrbitRpgWorldClock,
  OrbitVnAccentId,
  OrbitVnBgResolution,
  OrbitVnCustomScene,
  OrbitVnExpressionId,
  OrbitVnMoodId,
  OrbitVnSceneCatalogEntry,
  OrbitVnSceneTag,
  OrbitVnSpriteMap,
} from './orbit'

export const VN_ACCENT_PRESETS: Record<OrbitVnAccentId, { label: string; hex: string; soft: string }> = {
  alabaster: { label: 'Alabaster', hex: '#f4f4f5', soft: 'rgba(244, 244, 245, 0.14)' },
  bone: { label: 'Warm Bone', hex: '#e4dfd5', soft: 'rgba(228, 223, 213, 0.15)' },
  crimson: { label: 'Crimson Wax', hex: '#c2686e', soft: 'rgba(194, 104, 110, 0.16)' },
  amber: { label: 'Dusk Amber', hex: '#c9a070', soft: 'rgba(201, 160, 112, 0.16)' },
  slate: { label: 'Slate Indigo', hex: '#8899c2', soft: 'rgba(136, 153, 194, 0.16)' },
  jade: { label: 'Muted Jade', hex: '#76ab93', soft: 'rgba(118, 171, 147, 0.16)' },
}

export const VN_MOODS: { id: OrbitVnMoodId; label: string }[] = [
  { id: 'calm', label: 'Calm' },
  { id: 'warm', label: 'Warm' },
  { id: 'tense', label: 'Tense' },
  { id: 'melancholy', label: 'Melancholy' },
  { id: 'romantic', label: 'Romantic' },
  { id: 'combat', label: 'Combat' },
  { id: 'night', label: 'Night' },
]

export const INTENT_CHIPS: { id: OrbitRpgIntentId; label: string; hint: string }[] = [
  { id: 'flirt', label: 'Flirt', hint: 'playful romantic interest or charm' },
  { id: 'tease', label: 'Tease', hint: 'lighthearted teasing or banter' },
  { id: 'open_up', label: 'Open up', hint: 'genuine emotional vulnerability or honesty' },
  { id: 'reassure', label: 'Reassure', hint: 'comfort, steadiness, and warmth' },
  { id: 'apologize', label: 'Apologize', hint: 'owning a mistake and trying to mend friction' },
]

export const VN_EXPRESSION_SLOTS: { id: OrbitVnExpressionId; label: string; family: OrbitVnExpressionId[] }[] = [
  { id: 'neutral', label: 'Neutral', family: ['neutral'] },
  { id: 'happy', label: 'Happy', family: ['happy', 'neutral'] },
  { id: 'smirk', label: 'Smirk', family: ['smirk', 'teasing', 'happy', 'neutral'] },
  { id: 'laughing', label: 'Laughing', family: ['laughing', 'happy', 'neutral'] },
  { id: 'sad', label: 'Sad', family: ['sad', 'guilty', 'neutral'] },
  { id: 'crying', label: 'Crying', family: ['crying', 'sad', 'neutral'] },
  { id: 'angry', label: 'Angry', family: ['angry', 'annoyed', 'determined', 'neutral'] },
  { id: 'annoyed', label: 'Annoyed', family: ['annoyed', 'angry', 'neutral'] },
  { id: 'surprised', label: 'Surprised', family: ['surprised', 'shy', 'neutral'] },
  { id: 'scared', label: 'Scared', family: ['scared', 'surprised', 'sad', 'neutral'] },
  { id: 'blush', label: 'Blush', family: ['blush', 'embarrassed', 'shy', 'happy', 'neutral'] },
  { id: 'loving', label: 'Loving', family: ['loving', 'smitten', 'blush', 'happy', 'neutral'] },
  { id: 'flirty', label: 'Flirty', family: ['flirty', 'smirk', 'teasing', 'blush', 'happy', 'neutral'] },
  { id: 'smitten', label: 'Smitten', family: ['smitten', 'loving', 'blush', 'happy', 'neutral'] },
  { id: 'yearning', label: 'Yearning', family: ['yearning', 'loving', 'sad', 'blush', 'neutral'] },
  { id: 'sultry', label: 'Sultry', family: ['sultry', 'flirty', 'smirk', 'blush', 'neutral'] },
  { id: 'aroused', label: 'Aroused', family: ['aroused', 'sultry', 'blush', 'flirty', 'neutral'] },
  { id: 'embarrassed', label: 'Embarrassed', family: ['embarrassed', 'blush', 'shy', 'neutral'] },
  { id: 'thinking', label: 'Thinking', family: ['thinking', 'neutral'] },
  { id: 'determined', label: 'Determined', family: ['determined', 'angry', 'neutral'] },
  { id: 'sleepy', label: 'Sleepy', family: ['sleepy', 'relieved', 'neutral'] },
  { id: 'teasing', label: 'Teasing', family: ['teasing', 'smirk', 'flirty', 'happy', 'neutral'] },
  { id: 'shy', label: 'Shy', family: ['shy', 'blush', 'embarrassed', 'neutral'] },
  { id: 'guilty', label: 'Guilty', family: ['guilty', 'sad', 'shy', 'neutral'] },
  { id: 'relieved', label: 'Relieved', family: ['relieved', 'happy', 'neutral'] },
]

export const VN_SCENE_CATALOG: OrbitVnSceneCatalogEntry[] = [
  { id: 'classroom', label: 'Classroom', outdoor: false, hasDay: true, hasNight: true, defaultWarmth: 0, keywords: ['classroom', 'class', 'desk', 'chalkboard', 'homeroom', 'lecture'] },
  { id: 'school-hallway', label: 'School Hallway', outdoor: false, hasDay: true, hasNight: true, defaultWarmth: 0, keywords: ['hallway', 'corridor', 'locker', 'stairwell', 'school hall'] },
  { id: 'school-rooftop', label: 'School Rooftop', outdoor: true, hasDay: true, hasNight: true, defaultWarmth: 15, keywords: ['school rooftop', 'school roof', 'chain-link', 'fence'] },
  { id: 'rooftop', label: 'City Rooftop', outdoor: true, hasDay: true, hasNight: false, defaultWarmth: 20, keywords: ['rooftop', 'roof', 'skyline', 'overlook'] },
  { id: 'school-gate', label: 'School Gate', outdoor: true, hasDay: true, hasNight: true, defaultWarmth: 0, keywords: ['school gate', 'front gate', 'campus gate', 'entrance'] },
  { id: 'school-courtyard', label: 'Courtyard', outdoor: true, hasDay: true, hasNight: true, defaultWarmth: 0, keywords: ['courtyard', 'quad', 'campus bench'] },
  { id: 'club-room', label: 'Club Room', outdoor: false, hasDay: true, hasNight: true, defaultWarmth: 0, keywords: ['club room', 'clubroom', 'student council', 'practice room'] },
  { id: 'cafeteria', label: 'Cafeteria', outdoor: false, hasDay: true, hasNight: true, defaultWarmth: 0, keywords: ['cafeteria', 'canteen', 'lunch hall', 'dining hall'] },
  { id: 'library', label: 'Library', outdoor: false, hasDay: true, hasNight: true, defaultWarmth: 0, keywords: ['library', 'bookshelf', 'study room', 'stacks', 'archive'] },
  { id: 'gymnasium', label: 'Gymnasium', outdoor: false, hasDay: true, hasNight: true, defaultWarmth: 0, keywords: ['gym', 'gymnasium', 'court', 'dojo', 'training hall'] },
  { id: 'school-nurse-office', label: 'Infirmary', outdoor: false, hasDay: true, hasNight: true, defaultWarmth: 0, keywords: ['infirmary', 'nurse', 'sickbay', 'clinic'] },
  { id: 'cafe', label: 'Café', outdoor: false, hasDay: true, hasNight: false, defaultWarmth: 0, keywords: ['cafe', 'café', 'coffee', 'bakery', 'tea shop', 'booth'] },
  { id: 'restaurant', label: 'Restaurant', outdoor: false, hasDay: true, hasNight: true, defaultWarmth: 10, keywords: ['restaurant', 'diner', 'izakaya', 'ramen', 'tavern', 'bar'] },
  { id: 'convenience-store', label: 'Convenience Store', outdoor: false, hasDay: true, hasNight: true, defaultWarmth: 0, keywords: ['convenience store', 'konbini', 'store', 'shop', 'market'] },
  { id: 'city-street', label: 'City Street', outdoor: true, hasDay: true, hasNight: true, defaultWarmth: 0, keywords: ['street', 'sidewalk', 'alley', 'downtown', 'shibuya', 'tokyo', 'city', 'avenue'] },
  { id: 'train-station', label: 'Train Station', outdoor: true, hasDay: true, hasNight: true, defaultWarmth: 0, keywords: ['train', 'station', 'platform', 'subway', 'commute'] },
  { id: 'park', label: 'Park', outdoor: true, hasDay: true, hasNight: true, defaultWarmth: 0, keywords: ['park', 'bench', 'trees', 'fountain', 'garden', 'walkway'] },
  { id: 'forest', label: 'Forest', outdoor: true, hasDay: true, hasNight: true, defaultWarmth: 15, keywords: ['forest', 'woods', 'trail', 'clearing', 'mountain'] },
  { id: 'shrine', label: 'Shrine', outdoor: true, hasDay: true, hasNight: true, defaultWarmth: 15, keywords: ['shrine', 'temple', 'torii', 'sanctuary', 'altar'] },
  { id: 'festival', label: 'Festival', outdoor: true, hasDay: true, hasNight: true, defaultWarmth: 25, keywords: ['festival', 'matsuri', 'stalls', 'lanterns', 'fair'] },
  { id: 'fireworks-viewing', label: 'Fireworks Hill', outdoor: true, hasDay: true, hasNight: true, defaultWarmth: 35, keywords: ['fireworks', 'riverbank', 'hilltop', 'summer sky'] },
  { id: 'beach', label: 'Beach', outdoor: true, hasDay: true, hasNight: true, defaultWarmth: 35, keywords: ['beach', 'shore', 'ocean', 'coast', 'waves', 'sea'] },
  { id: 'karaoke', label: 'Karaoke', outdoor: false, hasDay: true, hasNight: true, defaultWarmth: 15, keywords: ['karaoke', 'lounge', 'club'] },
  { id: 'movie-theater', label: 'Cinema', outdoor: false, hasDay: true, hasNight: true, defaultWarmth: 20, keywords: ['cinema', 'movie', 'theater', 'theatre'] },
  { id: 'onsen', label: 'Hot Spring', outdoor: true, hasDay: true, hasNight: true, defaultWarmth: 55, keywords: ['onsen', 'hot spring', 'bathhouse'] },
  { id: 'hospital', label: 'Hospital', outdoor: false, hasDay: true, hasNight: true, defaultWarmth: 0, keywords: ['hospital', 'ward', 'medical'] },
  { id: 'office', label: 'Office', outdoor: false, hasDay: true, hasNight: true, defaultWarmth: 0, keywords: ['office', 'headquarters', 'agency', 'studio', 'workspace'] },
  { id: 'living-room', label: 'Living Room', outdoor: false, hasDay: true, hasNight: true, defaultWarmth: 35, keywords: ['living room', 'apartment', 'dorm', 'couch', 'sofa', 'flat', 'house', 'home'] },
  { id: 'kitchen', label: 'Kitchen', outdoor: false, hasDay: true, hasNight: true, defaultWarmth: 40, keywords: ['kitchen', 'counter', 'cooking', 'breakfast', 'table'] },
  { id: 'bedroom', label: 'Bedroom', outdoor: false, hasDay: true, hasNight: true, defaultWarmth: 65, keywords: ['bedroom', 'bed', 'my room', 'her room', 'his room', 'pillow'] },
  { id: 'shower', label: 'Bathroom', outdoor: false, hasDay: true, hasNight: true, defaultWarmth: 80, keywords: ['shower', 'bathroom', 'bath'] },
]

export const OUTDOOR_SCENE_IDS = new Set(VN_SCENE_CATALOG.filter((s) => s.outdoor).map((s) => s.id))

export const BOND_DIMENSIONS: { key: keyof OrbitRpgBondStats; label: string; short: string; desc: string }[] = [
  { key: 'affection', label: 'Affection', short: 'AFF', desc: 'overall fondness and warmth' },
  { key: 'trust', label: 'Trust', short: 'TRU', desc: 'reliability and emotional safety' },
  { key: 'chemistry', label: 'Chemistry', short: 'CHM', desc: 'romantic or electric spark' },
  { key: 'comfort', label: 'Comfort', short: 'CMF', desc: 'ease being around each other' },
  { key: 'respect', label: 'Respect', short: 'RSP', desc: 'esteem and admiration' },
  { key: 'curiosity', label: 'Curiosity', short: 'CUR', desc: 'desire to know more about you' },
  { key: 'tension', label: 'Tension', short: 'TNS', desc: 'friction or unresolved conflict (dramatic, not always bad)' },
]

export const WARMTH_STAGES: { id: string; label: string; min: number }[] = [
  { id: 'strangers', label: 'Strangers', min: 0 },
  { id: 'acquaintances', label: 'Acquaintances', min: 15 },
  { id: 'friendly', label: 'Friendly', min: 35 },
  { id: 'close', label: 'Close', min: 55 },
  { id: 'devoted', label: 'Devoted', min: 75 },
  { id: 'sweethearts', label: 'Sweethearts', min: 90 },
]

export const COMMITMENT_LADDER: { id: OrbitRpgCommitmentStage; label: string; minWarmth: number }[] = [
  { id: 'none', label: 'Unspoken', minWarmth: 0 },
  { id: 'dating', label: 'Dating', minWarmth: 45 },
  { id: 'exclusive', label: 'Exclusive', minWarmth: 65 },
  { id: 'living_together', label: 'Living Together', minWarmth: 80 },
  { id: 'married', label: 'Married', minWarmth: 92 },
]

export const DEFAULT_GIFT_CATALOG: { id: string; name: string; cost: number; category: string; note: string; baseBoost: number }[] = [
  { id: 'gift_coffee', name: 'Hot Canned Coffee', cost: 15, category: 'Drink', note: 'Warm from the vending machine.', baseBoost: 2 },
  { id: 'gift_pastry', name: 'Strawberry Shortcake', cost: 35, category: 'Sweet', note: 'Boxed from the station bakery.', baseBoost: 4 },
  { id: 'gift_book', name: 'Paperback Novel', cost: 45, category: 'Keep', note: 'A quiet thoughtful pick.', baseBoost: 5 },
  { id: 'gift_umbrella', name: 'Clear Folding Umbrella', cost: 30, category: 'Practical', note: 'Useful on sudden rainy evenings.', baseBoost: 3 },
  { id: 'gift_flowers', name: 'Small White Bouquet', cost: 65, category: 'Gesture', note: 'Wrapped in kraft paper.', baseBoost: 6 },
  { id: 'gift_charm', name: 'Shrine Good-Luck Charm', cost: 50, category: 'Keep', note: 'Tied with a pale silk cord.', baseBoost: 5 },
  { id: 'gift_earphones', name: 'Vintage Earphones', cost: 95, category: 'Special', note: 'For sharing songs on the train.', baseBoost: 8 },
]

export const INTIMACY_CATALOG: { id: string; label: string; minWarmth: number; rating: 'soft' | 'mature' | 'explicit'; promptCue: string }[] = [
  { id: 'hold_hand', label: 'Take their hand', minWarmth: 25, rating: 'soft', promptCue: 'Reaches out gently to take their hand.' },
  { id: 'brush_hair', label: 'Tuck hair behind ear', minWarmth: 35, rating: 'soft', promptCue: 'Quietly brushes a loose strand of hair behind their ear.' },
  { id: 'embrace', label: 'Pull into a quiet embrace', minWarmth: 40, rating: 'soft', promptCue: 'Draws them close into a warm, unhurried embrace.' },
  { id: 'forehead_kiss', label: 'Kiss their forehead', minWarmth: 45, rating: 'soft', promptCue: 'Presses a soft, lingering kiss to their forehead.' },
  { id: 'close_kiss', label: 'Lean in for a kiss', minWarmth: 55, rating: 'mature', promptCue: 'Closes the distance slowly, pausing a breath away to kiss them.' },
  { id: 'neck_whisper', label: 'Whisper against their neck', minWarmth: 65, rating: 'mature', promptCue: 'Leans close enough for their breath to brush their neck, speaking low.' },
  { id: 'intimate_scene', label: 'Spend the night together', minWarmth: 78, rating: 'explicit', promptCue: 'Draws them closer as the night deepens, inviting real intimacy if they are willing.' },
]

export function createDefaultBondStats(initialTrust = 0): OrbitRpgBondStats {
  const base = Math.max(0, Math.min(100, initialTrust))
  return {
    affection: base,
    trust: base,
    chemistry: Math.round(base * 0.8),
    comfort: Math.round(base * 0.85),
    respect: Math.max(10, Math.round(base * 0.9)),
    curiosity: Math.max(15, base),
    tension: 10,
  }
}

export function computeWarmth(bond?: OrbitRpgBondStats | null, fallbackTrust = 0): number {
  if (!bond) return Math.max(0, Math.min(100, Math.round(fallbackTrust)))
  const positive =
    bond.affection * 0.28 +
    bond.trust * 0.22 +
    bond.chemistry * 0.16 +
    bond.comfort * 0.16 +
    bond.respect * 0.10 +
    bond.curiosity * 0.08
  const tensionDrag = bond.tension > 55 ? (bond.tension - 55) * 0.25 : 0
  return Math.max(0, Math.min(100, Math.round(positive - tensionDrag)))
}

export function resolveWarmthStage(warmth: number): { id: string; label: string; min: number; nextMin: number | null } {
  let matched = WARMTH_STAGES[0]
  let nextMin: number | null = WARMTH_STAGES[1]?.min ?? null
  for (let i = 0; i < WARMTH_STAGES.length; i++) {
    if (warmth >= WARMTH_STAGES[i].min) {
      matched = WARMTH_STAGES[i]
      nextMin = WARMTH_STAGES[i + 1]?.min ?? null
    }
  }
  return { ...matched, nextMin }
}

export function createDefaultWorldClock(): OrbitRpgWorldClock {
  return {
    day: 1,
    weekdayIdx: 0, // Mon
    season: 'Spring',
    phase: 'evening',
    energy: 100,
    maxEnergy: 100,
  }
}

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const PHASES: OrbitRpgWorldClock['phase'][] = ['morning', 'afternoon', 'evening', 'night']
const SEASONS: OrbitRpgWorldClock['season'][] = ['Spring', 'Summer', 'Autumn', 'Winter']

export function formatWorldClock(wc?: OrbitRpgWorldClock | null): string {
  if (!wc) return 'Day 1 · Evening'
  const wd = WEEKDAYS[((wc.weekdayIdx % 7) + 7) % 7]
  const ph = wc.phase.charAt(0).toUpperCase() + wc.phase.slice(1)
  return `Day ${wc.day} (${wd}) · ${ph}`
}

export function advanceWorldClock(
  wc: OrbitRpgWorldClock,
  steps = 1,
  restToNextMorning = false,
): OrbitRpgWorldClock {
  const next = { ...wc }
  if (restToNextMorning) {
    next.day += 1
    next.weekdayIdx = (next.weekdayIdx + 1) % 7
    next.phase = 'morning'
    next.energy = next.maxEnergy
    if (next.day % 28 === 1) {
      const sIdx = SEASONS.indexOf(next.season)
      next.season = SEASONS[(sIdx + 1) % SEASONS.length]
    }
    return next
  }
  let idx = PHASES.indexOf(next.phase)
  if (idx < 0) idx = 0
  for (let i = 0; i < Math.max(1, steps); i++) {
    idx += 1
    if (idx >= PHASES.length) {
      idx = 0
      next.day += 1
      next.weekdayIdx = (next.weekdayIdx + 1) % 7
      next.energy = next.maxEnergy
      if (next.day % 28 === 1) {
        const sIdx = SEASONS.indexOf(next.season)
        next.season = SEASONS[(sIdx + 1) % SEASONS.length]
      }
    }
  }
  next.phase = PHASES[idx]
  return next
}

export function isClockNight(clockStr?: string, wc?: OrbitRpgWorldClock | null): boolean {
  if (wc?.phase === 'night') return true
  const s = (clockStr || '').toLowerCase()
  return /\b(night|midnight|late|22:|23:|00:|01:|02:|03:|11\s*pm|10\s*pm|12\s*am)\b/.test(s)
}

// ---------------------------------------------------------------------------
// Light <<scene:...>> Tag Parsing & Zero-Flicker Live Stripper
// ---------------------------------------------------------------------------

const SCENE_TAG_PREFIX = '<<scene:'
const SCENE_TAG_RE = /\n?<<scene:([^>]*)>>/gi

export function stripVnSceneTagLive(raw: string): string {
  let out = raw.replace(SCENE_TAG_RE, '')
  const openFull = out.toLowerCase().lastIndexOf(SCENE_TAG_PREFIX)
  if (openFull >= 0) {
    return out.slice(0, openFull).replace(/\s+$/, '')
  }
  const dblIdx = out.lastIndexOf('<<')
  const idx = dblIdx >= 0 && out.length - dblIdx <= SCENE_TAG_PREFIX.length ? dblIdx : out.lastIndexOf('<')
  if (idx >= 0) {
    const tail = out.slice(idx).toLowerCase()
    if (SCENE_TAG_PREFIX.startsWith(tail)) {
      out = out.slice(0, idx).replace(/\s+$/, '')
    }
  }
  return out
}

export function extractVnSceneTag(raw: string): { text: string; tag?: OrbitVnSceneTag } {
  let lastMatch: RegExpMatchArray | null = null
  const re = new RegExp(SCENE_TAG_RE.source, 'gi')
  let m: RegExpExecArray | null
  while ((m = re.exec(raw)) !== null) {
    lastMatch = m
  }
  if (!lastMatch) {
    return { text: stripVnSceneTagLive(raw).trimEnd() }
  }
  const tag: OrbitVnSceneTag = {}
  for (const pair of lastMatch[1].split(',')) {
    const eq = pair.indexOf('=')
    if (eq < 0) continue
    const key = pair.slice(0, eq).trim().toLowerCase()
    const val = pair.slice(eq + 1).trim().toLowerCase()
    if (!val) continue
    if (key === 'expression' || key === 'expr') tag.expression = val
    else if (key === 'background' || key === 'bg' || key === 'scene') tag.background = val
    else if (key === 'mood') tag.mood = val as OrbitVnMoodId
    else if (key === 'outfit') tag.outfit = val
    else if (key === 'speaker') tag.speaker = pair.slice(eq + 1).trim()
  }
  return {
    text: raw.replace(SCENE_TAG_RE, '').trim(),
    tag: Object.keys(tag).length > 0 ? tag : undefined,
  }
}

export function buildVnSceneInstruction(opts: {
  expressionIds: string[]
  backgroundIds: string[]
  moodIds?: string[]
  outfitIds?: string[]
  currentOutfitId?: string
  multiActor?: boolean
}): string {
  const fields: string[] = []
  if (opts.expressionIds.length) fields.push('expression=ID')
  if (opts.backgroundIds.length) fields.push('background=ID')
  if (opts.moodIds && opts.moodIds.length) fields.push('mood=ID')
  if (opts.outfitIds && opts.outfitIds.length > 1) fields.push('outfit=ID')
  if (opts.multiActor) fields.push('speaker=Name')
  if (fields.length === 0) return ''

  const lines = [
    `[Visual Novel Stage Tag] After finishing your in-character prose, append one compact final line in this exact format (metadata only — never mention it in prose):`,
    `<<scene:${fields.join(',')}>>`,
  ]
  if (opts.expressionIds.length) lines.push(`Valid expression IDs: ${opts.expressionIds.join(', ')}`)
  if (opts.backgroundIds.length) lines.push(`Valid background IDs: ${opts.backgroundIds.join(', ')}`)
  if (opts.moodIds && opts.moodIds.length) lines.push(`Valid mood IDs: ${opts.moodIds.join(', ')}`)
  if (opts.outfitIds && opts.outfitIds.length > 1) {
    lines.push(
      `Valid outfit IDs: ${opts.outfitIds.join(', ')} (currently wearing "${opts.currentOutfitId || 'base'}"; only change outfit if they actually changed clothes in-story).`,
    )
  }
  return lines.join('\n')
}

// ---------------------------------------------------------------------------
// Expression Same-Family Resolution + Bulk Filename Mapper
// ---------------------------------------------------------------------------

export function matchExpressionFilename(filename: string): OrbitVnExpressionId | null {
  const base = filename
    .toLowerCase()
    .replace(/\.[a-z0-9]+$/i, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
  if (!base) return null
  // Exact token match first
  for (const slot of VN_EXPRESSION_SLOTS) {
    if (base === slot.id || base.split(' ').includes(slot.id)) return slot.id
  }
  // Common synonyms (specific nuances before generic smile/sad)
  const syn: [RegExp, OrbitVnExpressionId][] = [
    [/smug|cocky|sneer/, 'smirk'],
    [/laugh|giggle|chuckle/, 'laughing'],
    [/flirt|wink|seduc/, 'flirty'],
    [/smile|grin|cheer|joy|glad/, 'happy'],
    [/mad|furious|rage|glare/, 'angry'],
    [/grump|irritat|frown|pout/, 'annoyed'],
    [/cry|tear|sob|weep/, 'crying'],
    [/down|upset|sorrow|hurt/, 'sad'],
    [/shock|gasp|wide/, 'surprised'],
    [/fear|afraid|nervous|panic/, 'scared'],
    [/fluster|blush|rosy/, 'blush'],
    [/love|affection|fond|heart/, 'loving'],
    [/flirt|wink|seduc/, 'flirty'],
    [/embarrass|awkward/, 'embarrassed'],
    [/think|ponder|curious/, 'thinking'],
    [/serious|focus|stern|resolve/, 'determined'],
    [/tired|yawn|drowsy/, 'sleepy'],
    [/default|idle|normal|base/, 'neutral'],
  ]
  for (const [re, id] of syn) {
    if (re.test(base)) return id
  }
  return null
}

export function resolveExpressionSprite(
  spriteMap: OrbitVnSpriteMap | undefined | null,
  rawExpression: string | undefined,
  outfitId = 'base',
  warmth = 100,
): { url: string | null; matchedExpression: OrbitVnExpressionId; lockedFallback?: boolean } {
  const req = (rawExpression || 'neutral').trim().toLowerCase() as OrbitVnExpressionId
  const slotDef = VN_EXPRESSION_SLOTS.find((s) => s.id === req) ?? VN_EXPRESSION_SLOTS[0]
  if (!spriteMap) return { url: null, matchedExpression: slotDef.id }

  const activeOutfit = spriteMap.outfits?.[outfitId]
  const baseOutfit = spriteMap.outfits?.base
  const outfitAllowed = !activeOutfit || (activeOutfit.minWarmth ?? 0) <= warmth

  const tryFamily = (slots?: OrbitVnSpriteMap['outfits'][string]['slots']) => {
    if (!slots) return null
    for (const candidate of slotDef.family) {
      const entry = slots[candidate]
      if (entry?.url && (entry.minWarmth ?? 0) <= warmth) {
        return { url: entry.url, matchedExpression: candidate }
      }
    }
    return null
  }

  const tryAny = (slots?: OrbitVnSpriteMap['outfits'][string]['slots']) => {
    if (!slots) return null
    for (const [k, entry] of Object.entries(slots)) {
      if (entry?.url && (entry.minWarmth ?? 0) <= warmth) {
        return { url: entry.url, matchedExpression: k as OrbitVnExpressionId }
      }
    }
    return null
  }

  if (outfitAllowed && activeOutfit) {
    const fam = tryFamily(activeOutfit.slots)
    if (fam) return fam
  }
  const baseFam = tryFamily(baseOutfit?.slots)
  if (baseFam) return baseFam

  if (outfitAllowed && activeOutfit) {
    const anyActive = tryAny(activeOutfit.slots)
    if (anyActive) return anyActive
  }
  const anyBase = tryAny(baseOutfit?.slots)
  if (anyBase) return anyBase

  return { url: null, matchedExpression: slotDef.id }
}

// ---------------------------------------------------------------------------
// Deterministic Background Resolution (Day / Night + Warmth Locks)
// ---------------------------------------------------------------------------

export function matchSceneKeyword(text: string, customScenes: OrbitVnCustomScene[] = []): string | null {
  const lower = (text || '').toLowerCase()
  if (!lower.trim()) return null
  for (const cs of customScenes) {
    if (cs.id && (lower.includes(cs.id.toLowerCase()) || lower.includes(cs.label.toLowerCase()))) {
      return cs.id
    }
  }
  for (const entry of VN_SCENE_CATALOG) {
    if (lower.includes(entry.id) || lower.includes(entry.label.toLowerCase())) return entry.id
    for (const kw of entry.keywords) {
      if (lower.includes(kw)) return entry.id
    }
  }
  return null
}

export function resolveVnBackground(opts: {
  explicitTagId?: string
  locationText?: string
  recentText?: string
  worldDefaultId?: string
  isNight: boolean
  warmth: number
  customScenes?: OrbitVnCustomScene[]
  warmthLocks?: Record<string, number>
}): OrbitVnBgResolution {
  const custom = opts.customScenes || []
  const locks = opts.warmthLocks || {}

  const findEntry = (id?: string) => {
    if (!id) return null
    const clean = id.trim().toLowerCase()
    const cust = custom.find((c) => c.id.toLowerCase() === clean)
    if (cust) {
      const minW = locks[cust.id] ?? cust.minWarmth ?? 0
      return { id: cust.id, label: cust.label, outdoor: Boolean(cust.outdoor), minWarmth: minW, custom: cust, builtin: null as OrbitVnSceneCatalogEntry | null }
    }
    const bi = VN_SCENE_CATALOG.find((s) => s.id === clean)
    if (bi) {
      const minW = locks[bi.id] ?? bi.defaultWarmth
      return { id: bi.id, label: bi.label, outdoor: bi.outdoor, minWarmth: minW, custom: null as OrbitVnCustomScene | null, builtin: bi }
    }
    return null
  }

  const candidates: { id?: string; source: OrbitVnBgResolution['source'] }[] = [
    { id: opts.explicitTagId, source: 'tag' },
    { id: matchSceneKeyword(opts.locationText || '', custom) ?? undefined, source: 'location' },
    { id: matchSceneKeyword(opts.recentText || '', custom) ?? undefined, source: 'text' },
    { id: opts.worldDefaultId || 'city-street', source: 'world-default' },
  ]

  for (const cand of candidates) {
    const entry = findEntry(cand.id)
    if (!entry) continue
    if (entry.minWarmth > opts.warmth && cand.source !== 'world-default') {
      continue // Locked by warmth — fall through to unlocked scene
    }
    if (entry.custom) {
      const url = opts.isNight && entry.custom.nightUrl ? entry.custom.nightUrl : entry.custom.dayUrl
      return {
        id: entry.id,
        label: entry.label,
        url,
        isNight: opts.isNight,
        applyNightGrade: opts.isNight && !entry.custom.nightUrl,
        outdoor: entry.outdoor,
        source: cand.source,
      }
    }
    if (entry.builtin) {
      const useNight = opts.isNight && entry.builtin.hasNight
      const folder = useNight ? 'night' : entry.builtin.hasDay ? 'day' : 'night'
      return {
        id: entry.id,
        label: entry.label,
        url: `./vn-scenes/${folder}/${entry.id}.webp`,
        isNight: opts.isNight,
        applyNightGrade: opts.isNight && !entry.builtin.hasNight,
        outdoor: entry.outdoor,
        source: cand.source,
      }
    }
  }

  return {
    id: 'city-street',
    label: opts.locationText || 'Scene',
    url: `./vn-scenes/${opts.isNight ? 'night' : 'day'}/city-street.webp`,
    isNight: opts.isNight,
    applyNightGrade: false,
    outdoor: true,
    source: 'world-default',
  }
}

// ---------------------------------------------------------------------------
// App-Owned Relationship Judge Prompt & Clamped Verdict Reducer
// ---------------------------------------------------------------------------

export function buildRelationshipJudgePrompt(opts: {
  charName: string
  personaName: string
  userMessage: string
  assistantReply: string
  intent?: OrbitRpgIntentId | null
  state: OrbitRpgState
  config: OrbitRpgConfig
}): { system: string; user: string } {
  const actor =
    Object.values(opts.state.actors).find((a) => !a.isUser && a.name.toLowerCase() === opts.charName.toLowerCase()) ||
    Object.values(opts.state.actors).find((a) => !a.isUser)
  const bond = actor?.bond ?? createDefaultBondStats(actor?.trust ?? 0)
  const warmth = computeWarmth(bond, actor?.trust ?? 0)
  const stage = resolveWarmthStage(warmth)
  const intentObj = opts.intent ? INTENT_CHIPS.find((x) => x.id === opts.intent) : null

  const system = [
    `You are an impartial, strict relationship & narrative judge for a roleplay simulation. Output ONLY ONE compact valid JSON object — no prose, no markdown fences.`,
    `Never inflate numbers. Most ordinary turns shift stats by 0 to ±2. Reserve ±4..±6 ONLY for major emotional turning points.`,
    `Current state for ${opts.charName}: Warmth=${warmth}/100 (${stage.label}), Commitment=${actor?.commitment || 'none'}, Bond=${JSON.stringify(bond)}, Mood="${actor?.passingMood || 'steady'}", UnmetNeed="${actor?.unmetNeed || 'none'}".`,
    opts.state.activeDate?.active
      ? `Active Date/Hangout ("${opts.state.activeDate.title}", stakes=${opts.state.activeDate.stakes}): include "dateRapportDelta":-15..15.`
      : '',
    opts.state.aftercare?.active
      ? `Active Aftercare window (turn ${opts.state.aftercare.turnsLeft} left): judge warmth & care.`
      : '',
    `JSON schema (omit unchanged keys):`,
    `{"actor":"${opts.charName}","deltas":{"affection?":-6..6,"trust?":-6..6,"chemistry?":-6..6,"comfort?":-6..6,"respect?":-6..6,"curiosity?":-6..6,"tension?":-6..6},"reason":"<=8 word concrete reason","surface?":"str","true?":"str","mood?":"str","unmetNeed?":"str","privateIntention?":"str","fact?":"1 short durable fact worth remembering forever","flag?":"snake_case_milestone","dateRapportDelta?":-15..15,"aftercareVerdict?":"tender|awkward|cold"}`,
  ]
    .filter(Boolean)
    .join('\n')

  const user = [
    intentObj ? `${opts.personaName}'s tagged intent: ${intentObj.label} (${intentObj.hint})` : '',
    `${opts.personaName}: ${opts.userMessage.slice(0, 1200)}`,
    `${opts.charName}: ${opts.assistantReply.slice(0, 2000)}`,
  ]
    .filter(Boolean)
    .join('\n\n')

  return { system, user }
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, Math.round(v)))
}

export interface ApplyJudgeResult {
  nextState: OrbitRpgState
  whispers: string[]
  triggeredRules: string[]
}

export function applyJudgeVerdict(
  prev: OrbitRpgState,
  verdict: Record<string, unknown> | null,
  config: OrbitRpgConfig,
  charName: string,
): ApplyJudgeResult {
  const next: OrbitRpgState = JSON.parse(JSON.stringify(prev))
  const whispers: string[] = []
  if (!verdict) return { nextState: next, whispers, triggeredRules: [] }

  const targetName =
    (typeof verdict.actor === 'string' && verdict.actor.trim()) || charName || 'Character'
  const actorKey =
    Object.keys(next.actors).find((k) => k.toLowerCase() === targetName.toLowerCase()) ||
    Object.keys(next.actors).find((k) => !next.actors[k].isUser)

  if (actorKey) {
    const actor: OrbitRpgActorState = next.actors[actorKey]
    if (!actor.bond) actor.bond = createDefaultBondStats(actor.trust)
    const reason = (typeof verdict.reason === 'string' && verdict.reason.trim().slice(0, 80)) || 'Scene shift'

    if (verdict.deltas && typeof verdict.deltas === 'object') {
      const dObj = verdict.deltas as Record<string, unknown>
      for (const dim of BOND_DIMENSIONS) {
        const raw = Number(dObj[dim.key])
        if (!Number.isFinite(raw) || raw === 0) continue
        // Hard anti-cheese clamp: max ±6 per turn
        const delta = clamp(raw, -6, 6)
        actor.bond[dim.key] = clamp(actor.bond[dim.key] + delta, 0, 100)
        actor.relationshipLog.push({
          delta,
          dimension: dim.label,
          reason,
          clock: next.scene.clock,
        })
        if (actor.relationshipLog.length > 35) actor.relationshipLog = actor.relationshipLog.slice(-35)
        whispers.push(`${delta > 0 ? '+' : ''}${delta} ${dim.label} — ${reason}`)
      }
      // Sync warmth & legacy trust mirror
      const warmth = computeWarmth(actor.bond, actor.trust)
      actor.trust = warmth
      actor.relationshipLabel = resolveWarmthStage(warmth).label

      // Sustained high tension breakup warning / scar check
      if (actor.bond.tension >= 85 && actor.commitment && actor.commitment !== 'none') {
        actor.tensionWarning = (actor.tensionWarning ?? 0) + 1
        if (actor.tensionWarning >= 3) {
          actor.commitment = 'none'
          actor.breakupScar = true
          actor.bond.trust = Math.max(0, actor.bond.trust - 22)
          actor.bond.comfort = Math.max(0, actor.bond.comfort - 20)
          actor.bond.chemistry = Math.max(0, actor.bond.chemistry - 15)
          actor.tensionWarning = 0
          whispers.push(`Breakup · Sustained tension fractured the relationship`)
        } else {
          whispers.push(`Tension Warning (${actor.tensionWarning}/3)`)
        }
      } else if (actor.bond.tension < 65) {
        actor.tensionWarning = 0
      }
    }

    if (typeof verdict.surface === 'string' && verdict.surface.trim()) {
      actor.surfaceEmotion = verdict.surface.trim().slice(0, 32)
    }
    if (typeof verdict.true === 'string' && verdict.true.trim()) {
      actor.trueEmotion = verdict.true.trim().slice(0, 32)
    }
    if (typeof verdict.mood === 'string' && verdict.mood.trim()) {
      actor.passingMood = verdict.mood.trim().slice(0, 40)
    }
    if (typeof verdict.unmetNeed === 'string' && verdict.unmetNeed.trim()) {
      actor.unmetNeed = verdict.unmetNeed.trim().slice(0, 64)
    }
    if (typeof verdict.privateIntention === 'string' && verdict.privateIntention.trim()) {
      actor.privateIntention = verdict.privateIntention.trim().slice(0, 120)
    }
  }

  // Durable remembered fact
  if (typeof verdict.fact === 'string' && verdict.fact.trim()) {
    const f = verdict.fact.trim().slice(0, 200)
    if (!next.rememberedFacts) next.rememberedFacts = []
    if (!next.rememberedFacts.some((x) => x.text.toLowerCase() === f.toLowerCase())) {
      next.rememberedFacts.push({
        id: `fact_${Date.now().toString(36)}`,
        text: f,
        clock: next.scene.clock,
      })
      if (next.rememberedFacts.length > 40) {
        const pinned = next.rememberedFacts.filter((x) => x.pinned)
        const rest = next.rememberedFacts.filter((x) => !x.pinned).slice(-30)
        next.rememberedFacts = [...pinned, ...rest]
      }
    }
  }

  // Story flag
  if (typeof verdict.flag === 'string' && verdict.flag.trim()) {
    const flag = verdict.flag.trim().toLowerCase().replace(/[^a-z0-9_]+/g, '_')
    if (!next.storyFlags) next.storyFlags = []
    if (flag && !next.storyFlags.includes(flag)) {
      next.storyFlags.push(flag)
      whispers.push(`Milestone · ${flag.replace(/_/g, ' ')}`)
    }
  }

  // Live Date rapport update
  if (next.activeDate?.active && typeof verdict.dateRapportDelta === 'number' && Number.isFinite(verdict.dateRapportDelta)) {
    const d = clamp(verdict.dateRapportDelta, -15, 15)
    next.activeDate.rapport = clamp(next.activeDate.rapport + d, 0, 100)
    next.activeDate.turns += 1
    if (next.activeDate.stakes && next.activeDate.rapport <= 12) {
      next.activeDate.active = false
      next.activeDate.verdict = 'walkout'
      whispers.push(`Date Ended · They walked out`)
    }
  }

  // Aftercare window
  if (next.aftercare?.active) {
    next.aftercare.turnsLeft = Math.max(0, next.aftercare.turnsLeft - 1)
    const v = typeof verdict.aftercareVerdict === 'string' ? verdict.aftercareVerdict.toLowerCase() : ''
    if (next.aftercare.turnsLeft === 0 || ['tender', 'awkward', 'cold'].includes(v)) {
      const settled = (['tender', 'awkward', 'cold'].includes(v) ? v : 'tender') as 'tender' | 'awkward' | 'cold'
      next.aftercare.active = false
      next.aftercare.verdict = settled
      if (actorKey && next.actors[actorKey]?.bond) {
        const b = next.actors[actorKey].bond!
        if (settled === 'tender') {
          b.comfort = clamp(b.comfort + 5, 0, 100)
          b.trust = clamp(b.trust + 4, 0, 100)
          whispers.push(`Aftercare · Tender (+5 Comfort, +4 Trust)`)
        } else if (settled === 'cold') {
          b.comfort = clamp(b.comfort - 8, 0, 100)
          b.tension = clamp(b.tension + 10, 0, 100)
          next.actors[actorKey].unmetNeed = 'reassurance after vulnerability'
          whispers.push(`Aftercare · Cold (-8 Comfort, +10 Tension)`)
        } else {
          whispers.push(`Aftercare · Awkward`)
        }
      }
    }
  }

  // Evaluate No-Code World Rules ("When This, Then That")
  const triggeredRules = evaluateWorldRules(next, config, actorKey)
  for (const rMsg of triggeredRules) whispers.push(rMsg)

  return {
    nextState: next,
    whispers: whispers.slice(0, 4),
    triggeredRules,
  }
}

// ---------------------------------------------------------------------------
// No-Code "When This, Then That" Rules Evaluator
// ---------------------------------------------------------------------------

export function evaluateWorldRules(
  state: OrbitRpgState,
  config: OrbitRpgConfig,
  primaryActorKey?: string,
): string[] {
  const rules: OrbitRpgRule[] = state.rules || []
  if (rules.length === 0) return []
  const actor =
    (primaryActorKey ? state.actors[primaryActorKey] : undefined) ||
    Object.values(state.actors).find((a) => !a.isUser)
  const warmth = computeWarmth(actor?.bond, actor?.trust ?? 0)
  const notes: string[] = []

  for (const rule of rules) {
    if (!rule.enabled) continue
    if (rule.fired && !rule.repeatable) continue

    let matched = false
    switch (rule.condition.type) {
      case 'warmth_gte':
        matched = warmth >= Number(rule.condition.value || 0)
        break
      case 'stat_gte': {
        const k = rule.condition.stat as keyof OrbitRpgBondStats | undefined
        matched = Boolean(k && actor?.bond && actor.bond[k] >= Number(rule.condition.value || 0))
        break
      }
      case 'flag_set':
        matched = Boolean(state.storyFlags?.includes(String(rule.condition.value || '')))
        break
      case 'phase_is':
        matched = (state.worldClock?.phase || 'evening') === String(rule.condition.value || '')
        break
      case 'episode_gte':
        matched = state.currentEpisode >= Number(rule.condition.value || 1)
        break
      case 'has_item':
        matched = state.inventory.some((i) => i.name.toLowerCase() === String(rule.condition.value || '').toLowerCase())
        break
    }
    if (!matched) continue

    rule.fired = true
    switch (rule.action.type) {
      case 'set_flag': {
        const f = String(rule.action.value || '').trim().toLowerCase().replace(/[^a-z0-9_]+/g, '_')
        if (f) {
          if (!state.storyFlags) state.storyFlags = []
          if (!state.storyFlags.includes(f)) state.storyFlags.push(f)
        }
        break
      }
      case 'remember_fact': {
        const txt = String(rule.action.value || '').trim()
        if (txt) {
          if (!state.rememberedFacts) state.rememberedFacts = []
          state.rememberedFacts.push({ id: `rule_${Date.now().toString(36)}`, text: txt, clock: state.scene.clock, pinned: true })
        }
        break
      }
      case 'unlock_cg': {
        const cgId = String(rule.action.value || '').trim()
        if (cgId && state.cgGallery) {
          const hit = state.cgGallery.find((c) => c.id === cgId)
          if (hit) hit.unlocked = true
        }
        notes.push(`CG Unlocked · ${rule.name}`)
        break
      }
      case 'notify':
        notes.push(String(rule.action.value || rule.name))
        break
      case 'send_text': {
        const txt = String(rule.action.value || '').trim()
        if (txt && config.modules.phone_sim) {
          state.phone.messages.push({
            id: `sms_r_${Date.now().toString(36)}`,
            from: actor?.name || 'Character',
            to: 'You',
            text: txt,
            clock: state.scene.clock,
            read: false,
          })
          state.phone.unreadCount += 1
          notes.push(`Text · ${actor?.name || 'Character'}`)
        }
        break
      }
    }
  }
  return notes
}

export function buildRememberedFactsBlock(state: OrbitRpgState | null | undefined): string {
  const facts = state?.rememberedFacts || []
  if (facts.length === 0) return ''
  const pinned = facts.filter((f) => f.pinned).slice(0, 6)
  const recent = facts.filter((f) => !f.pinned).slice(-8)
  const list = [...pinned, ...recent]
  return `[Remembered Facts]\n${list.map((f) => `- ${f.text}`).join('\n')}`
}

export function buildHiddenMindAndBondPrompt(state: OrbitRpgState | null | undefined): string {
  if (!state) return ''
  const lines: string[] = []
  const npcs = Object.values(state.actors).filter((a) => !a.isUser).slice(0, 4)
  for (const a of npcs) {
    const bond = a.bond ?? createDefaultBondStats(a.trust)
    const warmth = computeWarmth(bond, a.trust)
    const stage = resolveWarmthStage(warmth)
    const extras = [
      a.passingMood ? `mood=${a.passingMood}` : '',
      a.unmetNeed ? `unmetNeed="${a.unmetNeed}"` : '',
      a.privateIntention ? `privateIntention="${a.privateIntention}"` : '',
      a.commitment && a.commitment !== 'none' ? `commitment=${a.commitment}` : '',
      a.breakupScar ? `carries breakup scar` : '',
    ].filter(Boolean)
    lines.push(
      `${a.name}: Warmth ${warmth}/100 (${stage.label}) [AFF:${bond.affection} TRU:${bond.trust} CHM:${bond.chemistry} CMF:${bond.comfort} RSP:${bond.respect} CUR:${bond.curiosity} TNS:${bond.tension}]${extras.length ? ` · ${extras.join(' · ')}` : ''}`,
    )
  }
  if (state.activeDate?.active) {
    lines.push(
      `Active ${state.activeDate.stakes ? 'Date' : 'Hangout'}: "${state.activeDate.title}" (rapport ${state.activeDate.rapport}/100${state.activeDate.agenda ? `, hidden agenda: ${state.activeDate.agenda}` : ''})`,
    )
  }
  if (state.aftercare?.active) {
    lines.push(`Aftercare Window Active (${state.aftercare.turnsLeft} turns): write the character in the tender, raw aftermath of intimacy; respond authentically to how the player treats them.`)
  }
  if (state.storyFlags && state.storyFlags.length > 0) {
    lines.push(`Story Flags: ${state.storyFlags.slice(-10).join(', ')}`)
  }
  return lines.length ? `[Bond & Inner World]\n${lines.join('\n')}` : ''
}

export function formatIntentCue(intent?: OrbitRpgIntentId | null): string {
  if (!intent) return ''
  const item = INTENT_CHIPS.find((x) => x.id === intent)
  return item ? `[Player's unspoken tone this turn: ${item.label} — ${item.hint}]` : ''
}
