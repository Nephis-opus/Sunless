/**
 * Subtle zero-asset WebAudio filtered-noise micro-foley for Orbit RPG Mode (strictly opt-in).
 * Zero synth beeps — short organic dry-wood die ticks, paper turns, and muted phone taps.
 */

let audioCtx: AudioContext | null = null

function getCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null
  const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!Ctor) return null
  if (!audioCtx) {
    try {
      audioCtx = new Ctor()
    } catch {
      return null
    }
  }
  if (audioCtx.state === 'suspended') {
    void audioCtx.resume().catch(() => {})
  }
  return audioCtx
}

function playNoiseBurst(durationSec: number, centerHz: number, q: number, peakGain: number, delaySec = 0) {
  const ctx = getCtx()
  if (!ctx) return
  const sampleCount = Math.max(128, Math.floor(ctx.sampleRate * durationSec))
  const buf = ctx.createBuffer(1, sampleCount, ctx.sampleRate)
  const data = buf.getChannelData(0)
  for (let i = 0; i < sampleCount; i++) {
    const env = Math.pow(1 - i / sampleCount, 2.4)
    data[i] = (Math.random() * 2 - 1) * env
  }
  const src = ctx.createBufferSource()
  src.buffer = buf

  const filter = ctx.createBiquadFilter()
  filter.type = 'bandpass'
  filter.frequency.value = centerHz
  filter.Q.value = q

  const gain = ctx.createGain()
  const t0 = ctx.currentTime + delaySec
  gain.gain.setValueAtTime(0.0001, t0)
  gain.gain.linearRampToValueAtTime(peakGain, t0 + 0.005)
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + durationSec)

  src.connect(filter)
  filter.connect(gain)
  gain.connect(ctx.destination)
  src.start(t0)
}

/** Dry wooden d20 tumble ticks. */
export function playRpgDiceSfx(enabled?: boolean) {
  if (!enabled) return
  playNoiseBurst(0.032, 1150, 2.8, 0.09, 0)
  playNoiseBurst(0.028, 1480, 3.2, 0.07, 0.075)
  playNoiseBurst(0.04, 920, 2.2, 0.11, 0.165)
}

/** Soft editorial paper page-turn on new episode. */
export function playRpgEpisodeSfx(enabled?: boolean) {
  if (!enabled) return
  playNoiseBurst(0.14, 2400, 0.9, 0.045, 0)
}

/** Muted double-tap haptic sound on incoming in-story text message. */
export function playRpgPhoneSfx(enabled?: boolean) {
  if (!enabled) return
  playNoiseBurst(0.024, 620, 3.6, 0.08, 0)
  playNoiseBurst(0.024, 780, 3.6, 0.06, 0.07)
}
