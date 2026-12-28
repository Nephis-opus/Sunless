// Optional "Living Koi Pond" state & persistence (OFF by default).
// When disabled, nothing here is written and the classic pond runs untouched.

export type PondWeather = 'auto' | 'calm' | 'rain' | 'petals'

export interface PondState {
  lastFedAt: number
  fedCount: number
  health: number          // 0..1 stored baseline (decays with elapsed wall-clock time)
  sizeScale: number       // 0.55..1.30
  populationScale: number // 0.25..1.35
  weather: PondWeather
}

export interface PondStats {
  vitality: number        // 0..1 live nutrition after elapsed-time decay
  sizeMult: number        // multiplier on koi span
  densityMult: number     // multiplier on target koi count (clamped so >= 2 tiny fish remain)
  speedMult: number       // multiplier on cruise speed
  desat: number           // 0..0.72 color fade when hungry
  moodLabel: 'Thriving' | 'Content' | 'Peckish' | 'Hungry' | 'Starving'
  effectiveWeather: 'calm' | 'rain' | 'petals'
  lastFedAt: number
  fedCount: number
  weather: PondWeather
}

export const LIVING_KEY = 'sl.koi.living'
export const POND_STATE_KEY = 'sl.koi.pond'
export const POND_EVENT = 'sl:koi-living-changed'
export const POND_FEED_EVENT = 'sl:koi-feed'

const HOUR_MS = 60 * 60 * 1000
const GRACE_HOURS = 12      // 0..12h unfed stays full & happy
const DECAY_SPAN_HOURS = 156 // ~6.5 more days to drift down to minimum vitality

function defaultState(now = Date.now()): PondState {
  return {
    lastFedAt: now,
    fedCount: 0,
    health: 0.85,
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
      sizeScale: typeof p.sizeScale === 'number' && Number.isFinite(p.sizeScale) ? clamp(p.sizeScale, 0.55, 1.3) : 1,
      populationScale:
        typeof p.populationScale === 'number' && Number.isFinite(p.populationScale)
          ? clamp(p.populationScale, 0.25, 1.35)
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
  const hoursUnfed = Math.max(0, (now - s.lastFedAt) / HOUR_MS)
  const decay = hoursUnfed <= GRACE_HOURS ? 0 : clamp01((hoursUnfed - GRACE_HOURS) / DECAY_SPAN_HOURS)
  const vitality = clamp01(s.health * (1 - decay * 0.88))

  // Size shrinks visibly down to ~52% when starving, grows up to ~128% when thriving & well-fed.
  const sizeMult = clamp(0.52 + vitality * 0.48 * s.sizeScale + (s.sizeScale - 1) * 0.25, 0.48, 1.32)
  // Population thins down as fish starve, while staying graceful.
  const densityMult = clamp(0.24 + vitality * 0.76 * s.populationScale, 0.22, 1.38)
  const speedMult = clamp(0.58 + vitality * 0.52, 0.55, 1.15)
  const desat = clamp((1 - vitality) * 0.68, 0, 0.68)

  const moodLabel: PondStats['moodLabel'] =
    vitality >= 0.82
      ? 'Thriving'
      : vitality >= 0.6
        ? 'Content'
        : vitality >= 0.38
          ? 'Peckish'
          : vitality >= 0.18
            ? 'Hungry'
            : 'Starving'

  const effectiveWeather = s.weather === 'auto' ? resolveAutoWeather(now) : s.weather

  return {
    vitality,
    sizeMult,
    densityMult,
    speedMult,
    desat,
    moodLabel,
    effectiveWeather,
    lastFedAt: s.lastFedAt,
    fedCount: s.fedCount,
    weather: s.weather,
  }
}

export function recordPelletEaten(bonus = 1): PondStats {
  const now = Date.now()
  const cur = getPondState()
  const live = getPondStats(now)
  const next: PondState = {
    lastFedAt: now,
    fedCount: cur.fedCount + 1,
    health: clamp01(Math.max(live.vitality, cur.health * 0.85) + 0.045 * bonus),
    sizeScale: clamp(cur.sizeScale + 0.008 * bonus, 0.55, 1.3),
    populationScale: clamp(cur.populationScale + 0.015 * bonus, 0.25, 1.35),
    weather: cur.weather,
  }
  savePondState(next)
  emitPondChange()
  return getPondStats(now)
}

export function boostFeedPond(): PondStats {
  const now = Date.now()
  const cur = getPondState()
  const live = getPondStats(now)
  const next: PondState = {
    lastFedAt: now,
    fedCount: cur.fedCount + 5,
    health: clamp01(Math.max(live.vitality, cur.health) + 0.22),
    sizeScale: clamp(cur.sizeScale + 0.04, 0.55, 1.3),
    populationScale: clamp(cur.populationScale + 0.07, 0.25, 1.35),
    weather: cur.weather,
  }
  savePondState(next)
  emitPondChange(true)
  triggerPondFeedAll()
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
