import { Fragment, useEffect, useId, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { formatResetCountdown } from '../../shared/cookies'
import type { QuotaWindow } from '../../shared/types'
import { dots, glyph } from './glyphs'

export const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches

// Hand-drawn 7 by 7 dot marks.
const MARKS: Record<string, string[]> = {
  sunless: ['..###..', '.#...#.', '#..#..#', '#.#.#.#', '#..#..#', '.#...#.', '..###..'],
  singularity: ['..###..', '.#...#.', '#..#..#', '#.#.#.#', '#..#..#', '.#...#.', '..###..'],
}

// Any other tool gets its initial from the same dot font as the wordmark.
function cells(seed: string) {
  const drawn = MARKS[seed]
  if (drawn) return drawn.flatMap((row, y) => [...row].flatMap((ch, x) => (ch === '#' ? [[x, y]] : [])))
  return glyph(seed[0] ?? '?').flatMap((bits, y) => Array.from({ length: 5 }, (_, x) => ((bits >> (4 - x)) & 1 ? [[x + 1, y]] : [])).flat())
}

import { BRANDS, BRAND_COLOR } from './brands'

export function Mark({ seed, size = 16, blink = 0, active = false }: { seed: string; size?: number; blink?: number; active?: boolean }) {
  const key = seed
  const color = BRAND_COLOR[key]
  const brand = BRANDS[key]
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const on = useMemo(() => cells(seed), [seed])
  if (color) {
    const gid = (i: number) => `m-${uid}-${i}`
    return (
      <svg key={blink} className={`mark brand${blink ? ' blink' : ''}${active ? ' active' : ''}`} width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
        {color.gradients && (
          <defs>
            {color.gradients.map((g, i) => (
              <linearGradient key={i} id={gid(i)} gradientUnits="userSpaceOnUse" x1={g.x1} y1={g.y1} x2={g.x2} y2={g.y2}>
                {g.stops.map((st, si) => <stop key={si} offset={st.offset} stopColor={st.color} stopOpacity={st.opacity} />)}
              </linearGradient>
            ))}
          </defs>
        )}
        {color.paths.map((p, i) => (
          <path key={i} d={p.d} fill={p.gradient !== undefined ? `url(#${gid(p.gradient)})` : p.fill} fillRule={p.fillRule} fillOpacity={p.fillOpacity} />
        ))}
      </svg>
    )
  }
  if (brand) return (
    <svg key={blink} className={`mark brand${blink ? ' blink' : ''}${active ? ' active' : ''}`} width={size} height={size} viewBox="0 0 24 24" fillRule="evenodd" aria-hidden="true">
      {brand.map((d, i) => <path key={i} d={d} />)}
    </svg>
  )
  const grid = size >= 20
  return (
    <svg key={blink} className={`mark${blink ? ' blink' : ''}${active ? ' active' : ''}`} width={size} height={size} viewBox="0 0 7 7" aria-hidden="true">
      {grid && Array.from({ length: 49 }, (_, i) => <circle key={'g' + i} className="off" cx={(i % 7) + 0.5} cy={Math.floor(i / 7) + 0.5} r=".3" />)}
      {on.map(([x, y], i) => (
        <circle key={i} className="on" cx={x + 0.5} cy={y + 0.5} r=".42" style={{ '--d': `${(Math.abs(x - 3) + Math.abs(y - 3)) * 70}ms` } as CSSProperties} />
      ))}
    </svg>
  )
}

export function Loader({ size = 14 }: { size?: number }) {
  const r = size <= 10 ? 1.35 : 1.25
  return (
    <svg className="loader" width={size} height={size} viewBox="0 0 16 16" fill="currentColor" role="img" aria-label="Working">
      <circle cx="8" cy="2.8" r={r} />
      <circle cx="11.68" cy="4.32" r={r} fillOpacity="0.78" />
      <circle cx="13.2" cy="8" r={r} fillOpacity="0.58" />
      <circle cx="11.68" cy="11.68" r={r} fillOpacity="0.42" />
      <circle cx="8" cy="13.2" r={r} fillOpacity="0.3" />
      <circle cx="4.32" cy="11.68" r={r} fillOpacity="0.22" />
      <circle cx="2.8" cy="8" r={r} fillOpacity="0.16" />
      <circle cx="4.32" cy="4.32" r={r} fillOpacity="0.16" />
    </svg>
  )
}

// Each cell is a share of what is left, so the picture is the number.
export function Meter({ value, cells = 20, tone }: { value: number; cells?: number; tone?: 'warn' | 'bad' }) {
  const lit = Math.round(value * cells)
  return (
    <span className={`meter${tone ? ' ' + tone : ''}`} role="img" aria-label={`${Math.round(value * 100)} percent left`}>
      {Array.from({ length: cells }, (_, i) => <i key={i} className={i < lit ? 'on' : ''} style={{ '--i': i } as CSSProperties} />)}
    </span>
  )
}

export function QuotaMeters({
  windows,
  geminiPct: _geminiPct,
  thirdPartyPct: _thirdPartyPct,
  quotaPct,
  quotaDetail,
  cooldownUntil,
}: {
  windows?: QuotaWindow[]
  geminiPct?: number
  thirdPartyPct?: number
  quotaPct?: number
  quotaDetail?: string
  cooldownUntil?: number
}) {
  const cooling = Boolean(cooldownUntil && cooldownUntil > Date.now())
  const rows: QuotaWindow[] = windows?.length ? [...windows] : []
  if (!rows.length && quotaPct !== undefined) rows.push({ label: 'Quota', pct: quotaPct })

  if (rows.length) {
    return (
      <div className="qmeters" title={quotaDetail || undefined}>
        {rows.map((r) => {
          const pct = Math.max(0, Math.min(100, Math.round(r.pct)))
          const tone = cooling || pct === 0 ? 'bad' : pct < 25 ? 'warn' : undefined
          const resetIn = formatResetCountdown(r.resetAt)
          return (
            <Fragment key={r.label}>
              <span className="qmeters-lbl">{r.label}</span>
              <Meter value={pct / 100} cells={14} tone={tone} />
              <span className={`qmeters-val${tone ? ` ${tone}` : ''}`}>
                {pct}%{resetIn ? <span className="qmeters-rst"> · resets {resetIn}</span> : null}
              </span>
            </Fragment>
          )
        })}
      </div>
    )
  }

  if (!quotaDetail) return null
  return <span className="aleft"><span>{quotaDetail}</span></span>
}

// Text drawn in our own dot matrix. Dots arrive column by column when it first appears.
export function Matrix({ text, dot = 4, gap = 2, animate = true, className = '' }: { text: string; dot?: number; gap?: number; animate?: boolean; className?: string }) {
  const m = useMemo(() => dots(text), [text])
  const step = dot + gap
  return (
    <svg className={`matrix ${animate ? 'in' : ''} ${className}`} width={m.width * step - gap} height={m.height * step - gap} role="img" aria-label={text}>
      {m.dots.map(([x, y], i) => (
        <rect key={i} x={x * step} y={y * step} width={dot} height={dot} rx={dot * 0.18} style={{ '--d': `${x * 14 + y * 6}ms` } as CSSProperties} />
      ))}
    </svg>
  )
}

// One shared clock for every small live strip, paced cleanly so twenty of them never spin an idle 60 Hz loop.
const strips = new Set<() => void>()
let clock = 0
let stripTimer: ReturnType<typeof setTimeout> | 0 = 0
function stopStrips() {
  if (stripTimer) { clearTimeout(stripTimer); stripTimer = 0 }
  if (clock) { cancelAnimationFrame(clock); clock = 0 }
}
function tickStrips() {
  stopStrips()
  const schedule = () => {
    if (!strips.size) return
    stripTimer = setTimeout(() => {
      stripTimer = 0
      if (!strips.size) return
      clock = requestAnimationFrame(frame)
    }, 110)
  }
  const frame = () => {
    clock = 0
    if (!strips.size) return
    if (!document.hidden) strips.forEach((f) => f())
    schedule()
  }
  clock = requestAnimationFrame(frame)
}

// A line of an agent's own alphabet, drifting. Used wherever an agent is working.
export function Strip({ alphabet, length = 18, calm = false }: { alphabet: string; length?: number; calm?: boolean }) {
  const ref = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const ramp = ' ' + alphabet
    const seed = Math.random() * 10
    const draw = () => {
      const now = performance.now() / (calm ? 900 : 380)
      let line = ''
      for (let i = 0; i < length; i++) {
        const v = Math.sin(i * 0.6 + now + seed) + Math.sin(i * 0.23 - now * 0.7)
        line += ramp[Math.max(0, Math.min(ramp.length - 1, Math.floor(((v + 2) / 4) * ramp.length)))]
      }
      if (ref.current) ref.current.textContent = line
    }
    draw()
    if (still()) return
    strips.add(draw)
    if (strips.size === 1) tickStrips()
    return () => { strips.delete(draw); if (!strips.size) stopStrips() }
  }, [alphabet, length, calm])
  return <span ref={ref} className="strip" aria-hidden="true" />
}

const NOISE = '#%*+=-:.'

// Settles out of characters, left to right, once. For headings that matter, never for body text.
export function Resolve({ text, speed = 28, delay = 0 }: { text: string; speed?: number; delay?: number }) {
  const [shown, setShown] = useState(still() ? text : '')
  useEffect(() => {
    if (still()) return setShown(text)
    let raf = 0, timer: ReturnType<typeof setTimeout> | 0 = 0, lastOut = ''
    const t0 = performance.now() + delay
    const frame = (now: number) => {
      raf = 0
      const k = Math.max(0, (now - t0) / speed)
      const settled = Math.floor(k / 2)
      let out = text.slice(0, settled)
      for (let i = settled; i < Math.min(text.length, settled + 6); i++) out += text[i] === ' ' ? ' ' : NOISE[(i * 7 + Math.floor(now / 40)) % NOISE.length]
      if (out !== lastOut) {
        lastOut = out
        setShown(out)
      }
      if (settled < text.length) timer = setTimeout(() => { timer = 0; raf = requestAnimationFrame(frame) }, 36)
    }
    raf = requestAnimationFrame(frame)
    return () => { if (timer) clearTimeout(timer); cancelAnimationFrame(raf) }
  }, [text, speed, delay])
  return <span className="resolve" aria-label={text}><span aria-hidden="true">{shown}</span><span className="ghost" aria-hidden="true">{text.slice(shown.length)}</span></span>
}

// A small preview of a file on disk: the image itself when it is one, its extension otherwise.
export function Thumb({ path }: { path: string }) {
  const [src, setSrc] = useState<string | null>(null)
  const image = /\.(png|jpe?g|gif|webp)$/i.test(path)
  useEffect(() => {
    setSrc(null)
    if (!image || !window.hs) return
    let alive = true
    // A file that cannot be read keeps the extension tile.
    window.hs.call('file:image', path).then((url: string | null) => { if (alive && url) setSrc(url) }, () => {})
    return () => { alive = false }
  }, [path, image])
  return src ? <img className="thumb" src={src} alt="" /> : <i className="thumb">{path.split('.').pop()?.slice(0, 4) || 'file'}</i>
}

// A destructive button that asks twice. Moving the pointer away, tabbing away or Esc disarms it,
// so a stray second click later never deletes anything.
export function Sure({ act, className, label, children }: { act: () => void; className: string; label?: string; children: (sure: boolean) => ReactNode }) {
  const [sure, setSure] = useState(false)
  const off = () => setSure(false)
  return (
    <button className={`${className}${sure ? ' sure' : ''}`} aria-label={sure ? undefined : label} title={label}
      onClick={() => { if (!sure) return setSure(true); off(); act() }} onMouseLeave={off} onBlur={off}
      onKeyDown={(e) => { if (e.key === 'Escape' && sure) { e.preventDefault(); e.stopPropagation(); off() } }}>
      {children(sure)}
    </button>
  )
}

export function Toggle({ on, set, label }: { on: boolean; set: (on: boolean) => void; label: string }) {
  return <button className={`toggle${on ? ' on' : ''}`} role="switch" aria-checked={on} aria-label={label} title={label} onClick={() => set(!on)}><i /></button>
}
