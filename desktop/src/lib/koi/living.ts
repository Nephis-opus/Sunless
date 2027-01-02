// Optional "Living Koi Pond" state & persistence (OFF by default).
// When disabled, nothing here is written and the classic pond runs untouched.

export type PondWeather = 'auto' | 'calm' | 'rain' | 'petals'

export interface PondState {
  lastFedAt: number
  fedCount: number
  health: number          // 0..1 stored baseline (decays with elapsed wall-clock time)
  overfeed: number        // 0..1 excess fullness above 100% (digests over time; 1.0 = lethal)
  lostCount: number       // total koi lost to overfeeding since last reset
  lastLostAt: number | null
  allLost: boolean        // true when every koi died from overfeeding
  sizeScale: number       // 0.55..1.30
  populationScale: number // 0..1.35
  weather: PondWeather
}

export type PondMoodLabel =
  | 'Thriving'
  | 'Content'
  | 'Peckish'
  | 'Hungry'
  | 'Starving'
  | 'Stuffed'
  | 'Chonky'
  | 'Bloated'
  | 'Critical'
  | 'All lost'

export interface PondStats {
  vitality: number        // 0..1 live nutrition after elapsed-time decay
  overfeed: number        // 0..1 live overfed fatness after digestion decay
  fedPct: number          // 0..200 display percentage (>100 when overfed)
  fatMult: number         // 1.0..2.15 belly girth multiplier
  tailBeatMult: number    // 0.38..1.0 tail beat speed multiplier
  sizeMult: number        // multiplier on koi span
  densityMult: number     // multiplier on target koi count (0 when all lost)
  speedMult: number       // multiplier on cruise speed
  desat: number           // 0..0.68 color fade when hungry or critically bloated
  moodLabel: PondMoodLabel
  lostCount: number
  lastLostAt: number | null
  allLost: boolean
  effectiveWeather: 'calm' | 'rain' | 'petals'
  lastFedAt: number
  fedCount: number
  weather: PondWeather
}

export const LIVING_KEY = 'sl.koi.living'
export const HUD_KEY = 'sl.koi.hud'
export const POND_STATE_KEY = 'sl.koi.pond'
export const POND_EVENT = 'sl:koi-living-changed'
export const POND_FEED_EVENT = 'sl:koi-feed'
export const POND_DEATH_EVENT = 'sl:koi-death'

const HOUR_MS = 60 * 60 * 1000
const GRACE_HOURS = 1        // 0..1h unfed stays full & happy
const DECAY_SPAN_HOURS = 28  // ~28h after grace to drift down to minimum vitality (~3.1%/hr)
const DIGEST_HOURS = 4       // 4h without feeding digests 100% overfeed back to normal (25%/hr)
const FULL_THRESHOLD = 0.96  // feeding past this starts adding fat/overfeed

function defaultState(now = Date.now()): PondState {
  return {
    lastFedAt: now,
    fedCount: 0,
    health: 0.85,
    overfeed: 0,
    lostCount: 0,
    lastLostAt: null,
    allLost: false,
    sizeScale: 1.0,
    populationScale: 1.0,
    weather: 'auto',
  }
}

function clamp01(n: number): number {
  return n < 0 ? 0 : n > 1 ? 1 : n
}

function clamp(n: number, lo: number, hi: number): number {
  return n < lo ? lo : n > hi ? hi : n
}

export function getLivingEnabled(): boolean {
  try {
    return localStorage.getItem(LIVING_KEY) === '1'
  } catch {
    return false
  }
}

export function setLivingEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(LIVING_KEY, enabled ? '1' : '0')
    if (enabled && !localStorage.getItem(POND_STATE_KEY)) {
      savePondState(defaultState())
    }
  } catch {
    /* ignore */
  }
  emitPondChange()
}

export function getPondHudEnabled(): boolean {
  try {
    return localStorage.getItem(HUD_KEY) === '1'
  } catch {
    return false
  }
}

export function setPondHudEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(HUD_KEY, enabled ? '1' : '0')
  } catch {
    /* ignore */
  }
  emitPondChange(true)
}

export function getPondState(): PondState {
  try {
    const raw = localStorage.getItem(POND_STATE_KEY)
    if (!raw) return defaultState()
    const p = JSON.parse(raw) as Partial<PondState>
    const d = defaultState()
    const weather: PondWeather =
      p.weather === 'calm' || p.weather === 'rain' || p.weather === 'petals' || p.weather === 'auto'
        ? p.weather
        : 'auto'
    return {
      lastFedAt: typeof p.lastFedAt === 'number' && Number.isFinite(p.lastFedAt) ? p.lastFedAt : d.lastFedAt,
      fedCount: typeof p.fedCount === 'number' && Number.isFinite(p.fedCount) ? Math.max(0, Math.floor(p.fedCount)) : 0,
      health: typeof p.health === 'number' && Number.isFinite(p.health) ? clamp01(p.health) : d.health,
      overfeed: typeof p.overfeed === 'number' && Number.isFinite(p.overfeed) ? clamp01(p.overfeed) : 0,
      lostCount: typeof p.lostCount === 'number' && Number.isFinite(p.lostCount) ? Math.max(0, Math.floor(p.lostCount)) : 0,
      lastLostAt: typeof p.lastLostAt === 'number' && Number.isFinite(p.lastLostAt) ? p.lastLostAt : null,
      allLost: Boolean(p.allLost),
      sizeScale: typeof p.sizeScale === 'number' && Number.isFinite(p.sizeScale) ? clamp(p.sizeScale, 0.55, 1.3) : 1,
      populationScale:
        typeof p.populationScale === 'number' && Number.isFinite(p.populationScale)
          ? clamp(p.populationScale, 0, 1.35)
          : 1,
      weather,
    }
  } catch {
    return defaultState()
  }
}

function savePondState(state: PondState): void {
  try {
    localStorage.setItem(POND_STATE_KEY, JSON.stringify(state))
  } catch {
    /* ignore */
  }
}

let lastEmitAt = 0
export function emitPondChange(force = false): void {
  const now = Date.now()
  if (!force && now - lastEmitAt < 250) return
  lastEmitAt = now
  try {
    window.dispatchEvent(new CustomEvent(POND_EVENT))
  } catch {
    /* ignore */
  }
}

export function triggerPondFeedAll(): void {
  try {
    window.dispatchEvent(new CustomEvent(POND_FEED_EVENT))
  } catch {
    /* ignore */
  }
}

export function triggerPondDeath(allLost = false): void {
  try {
    window.dispatchEvent(new CustomEvent(POND_DEATH_EVENT, { detail: { allLost } }))
  } catch {
    /* ignore */
  }
}

export function resolveAutoWeather(now = Date.now()): 'calm' | 'rain' | 'petals' {
  const dt = new Date(now)
  const hr = dt.getHours()
  // Gentle deterministic variation by 3-hour window so it feels alive without flickering
  const bucket = Math.floor(now / (3 * HOUR_MS)) % 5
  if (hr >= 20 || hr <= 4) return bucket === 0 || bucket === 3 ? 'rain' : 'calm'
  if (hr >= 6 && hr <= 11) return bucket === 1 || bucket === 4 ? 'petals' : 'calm'
  return bucket === 2 ? 'rain' : bucket === 4 ? 'petals' : 'calm'
}

export function getPondStats(now = Date.now()): PondStats {
  const s = getPondState()
  const effectiveWeather = s.weather === 'auto' ? resolveAutoWeather(now) : s.weather

  if (s.allLost) {
    return {
      vitality: 0,
      overfeed: 0,
      fedPct: 0,
      fatMult: 1,
      tailBeatMult: 1,
      sizeMult: 1,
      densityMult: 0,
      speedMult: 0,
      desat: 0,
      moodLabel: 'All lost',
      lostCount: s.lostCount,
      lastLostAt: s.lastLostAt,
      allLost: true,
      effectiveWeather,
      lastFedAt: s.lastFedAt,
      fedCount: s.fedCount,
      weather: s.weather,
    }
  }

  const hoursUnfed = Math.max(0, (now - s.lastFedAt) / HOUR_MS)
  // Overfeed digests away over DIGEST_HOURS before normal hunger decay kicks in.
  const overfeed = clamp01(s.overfeed - hoursUnfed / DIGEST_HOURS)
  const decay = hoursUnfed <= GRACE_HOURS ? 0 : clamp01((hoursUnfed - GRACE_HOURS) / DECAY_SPAN_HOURS)
  const vitality = overfeed > 0.005 ? 1 : clamp01(s.health * (1 - decay * 0.88))

  // Size shrinks visibly down to ~52% when starving, grows up to ~132% when thriving, puffs slightly when bloated.
  const sizeMult = clamp(0.52 + vitality * 0.48 * s.sizeScale + (s.sizeScale - 1) * 0.25 + overfeed * 0.12, 0.48, 1.42)
  // Population thins down as fish starve or die from overfeeding.
  const densityMult = clamp(0.18 + vitality * 0.82 * s.populationScale, 0.15, 1.38)
  // Belly girth balloons visibly when overfed; swimming and tail beat get noticeably sluggish.
  const fatMult = 1 + overfeed * 1.15
  const baseSpeed = clamp(0.58 + vitality * 0.52, 0.55, 1.15)
  const speedMult = clamp(baseSpeed * (1 - overfeed * 0.72), 0.28, 1.15)
  const tailBeatMult = clamp(1 - overfeed * 0.58, 0.38, 1.0)
  const hungerDesat = clamp((1 - vitality) * 0.68, 0, 0.68)
  const bloatDesat = clamp(Math.max(0, overfeed - 0.55) * 0.55, 0, 0.32)
  const desat = clamp(hungerDesat + bloatDesat, 0, 0.68)
  const fedPct = overfeed > 0.005 ? Math.round(100 + overfeed * 100) : Math.round(vitality * 100)

  const moodLabel: PondMoodLabel =
    overfeed >= 0.85
      ? 'Critical'
      : overfeed >= 0.55
        ? 'Bloated'
        : overfeed >= 0.25
          ? 'Chonky'
          : overfeed > 0.005
            ? 'Stuffed'
            : vitality >= 0.82
              ? 'Thriving'
              : vitality >= 0.6
                ? 'Content'
                : vitality >= 0.38
                  ? 'Peckish'
                  : vitality >= 0.18
                    ? 'Hungry'
                    : 'Starving'

  return {
    vitality,
    overfeed,
    fedPct,
    fatMult,
    tailBeatMult,
    sizeMult,
    densityMult,
    speedMult,
    desat,
    moodLabel,
    lostCount: s.lostCount,
    lastLostAt: s.lastLostAt,
    allLost: false,
    effectiveWeather,
    lastFedAt: s.lastFedAt,
    fedCount: s.fedCount,
    weather: s.weather,
  }
}

function applyFeeding(cur: PondState, live: PondStats, now: number, opts: { pellets: number; healthGain: number; sizeGain: number; popGain: number; overfeedGain: number }): { next: PondState; died: boolean; allLost: boolean } {
  const alreadyFull = live.vitality >= FULL_THRESHOLD || live.overfeed > 0.005
  // Build on live decayed vitality — never snap back to stale pre-decay cur.health.
  let nextHealth = clamp01(live.vitality + opts.healthGain)
  let nextSize = cur.sizeScale
  let nextPop = cur.populationScale
  let nextOverfeed = live.overfeed
  let nextLost = cur.lostCount
  let nextLastLost = cur.lastLostAt
  let nextAllLost = false
  let died = false

  if (alreadyFull) {
    nextHealth = 1
    nextOverfeed = live.overfeed + opts.overfeedGain
    if (nextOverfeed >= 0.9999) {
      died = true
      nextLost += 1
      nextLastLost = now
      nextPop = cur.populationScale - 0.25
      if (nextPop <= 0.12) {
        nextAllLost = true
        nextPop = 0
        nextOverfeed = 0
        nextHealth = 0
      } else {
        nextOverfeed = 0.68
      }
    }
  } else {
    nextSize = clamp(cur.sizeScale + opts.sizeGain, 0.55, 1.3)
    nextPop = clamp(cur.populationScale + opts.popGain, 0, 1.35)
    nextOverfeed = 0
  }

  return {
    next: {
      lastFedAt: now,
      fedCount: cur.fedCount + opts.pellets,
      health: nextHealth,
      overfeed: clamp01(nextOverfeed),
      lostCount: nextLost,
      lastLostAt: nextLastLost,
      allLost: nextAllLost,
      sizeScale: nextSize,
      populationScale: clamp(nextPop, 0, 1.35),
      weather: cur.weather,
    },
    died,
    allLost: nextAllLost,
  }
}

export function recordPelletEaten(bonus = 1): PondStats {
  const now = Date.now()
  const cur = getPondState()
  if (cur.allLost) return getPondStats(now)
  const live = getPondStats(now)
  const { next, died, allLost } = applyFeeding(cur, live, now, {
    pellets: 1,
    healthGain: 0.02 * bonus,
    sizeGain: 0.005 * bonus,
    popGain: 0.009 * bonus,
    overfeedGain: 0.025 * bonus,
  })
  savePondState(next)
  emitPondChange(died)
  if (died) triggerPondDeath(allLost)
  return getPondStats(now)
}

export function boostFeedPond(): PondStats {
  const now = Date.now()
  const cur = getPondState()
  if (cur.allLost) return getPondStats(now)
  const live = getPondStats(now)
  const { next, died, allLost } = applyFeeding(cur, live, now, {
    pellets: 5,
    healthGain: 0.15,
    sizeGain: 0.025,
    popGain: 0.04,
    overfeedGain: 0.12,
  })
  savePondState(next)
  emitPondChange(true)
  if (died) {
    triggerPondDeath(allLost)
  } else {
    triggerPondFeedAll()
  }
  return getPondStats(now)
}

export function setPondWeather(weather: PondWeather): void {
  const cur = getPondState()
  savePondState({ ...cur, weather })
  emitPondChange(true)
}

export function resetPond(): PondStats {
  const cur = getPondState()
  const next = { ...defaultState(), weather: cur.weather }
  savePondState(next)
  emitPondChange(true)
  return getPondStats()
}

export function formatFedAgo(ts: number): string {
  const mins = Math.max(0, Math.floor((Date.now() - ts) / 60_000))
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  const hrs = Math.floor(mins / 60)
  if (hrs < 48) return `${hrs}h ago`
  const days = Math.floor(hrs / 24)
  return `${days}d ago`
}
