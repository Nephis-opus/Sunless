import { useEffect, useRef } from 'react'
import { dots } from './glyphs'
import { glyph, nextPattern, PATTERNS } from './patterns'

// A band of code characters with a label in a cut-out in the middle. By default characters come in
// runs (0000 |||| \\\\ ---- llll !!!! ****) that drift into each other under a passing light. With
// `patterned` it draws one of several slow patterns instead (ripples, tides, a weave, a vortex,
// dunes, a moiré, a current, the crew gathering), a different one each visit, faint where a pattern
// is quiet so the band never shows holes. With `word` set the band spells it out of its own
// characters, the rest of the band dimmed.

const FAMILIES = ['0', '|', '\\', '-', 'l', '!', '*', '^', '~', ':', 'i', '/']
const LH = 8
// Brightness is drawn in steps: each row becomes one string per step, so a frame is a few dozen
// fillText calls instead of one per character. Monospace keeps the spaced strings in register.
const STEPS = 5

const hash = (x: number, y: number) => {
  let h = Math.imul((x | 0) ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul((y | 0) ^ 0xc2b2ae35, 0x27d4eb2f)
  h ^= h >>> 15
  h = Math.imul(h, 0x2c1b3c6d)
  h ^= h >>> 12
  return (h >>> 0) / 4294967296
}
function noise(x: number, y: number) {
  const xi = Math.floor(x), yi = Math.floor(y)
  const xf = x - xi, yf = y - yi
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf)
  const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1)
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v
}
const smooth = (a: number, b: number, x: number) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t) }

export function Band({ rows = 18, label = '', word, busy = false, patterned = false, className = '' }: { rows?: number; label?: string; word?: string; busy?: boolean; patterned?: boolean; className?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const props = useRef({ label, word, busy })
  props.current = { label, word, busy }

  useEffect(() => {
    let pattern: ((c: number, r: number, t: number, cols: number, rows: number) => number) | null = null
    if (patterned) {
      let last: string | null = null
      try { last = localStorage.getItem('hs.band') ?? localStorage.getItem('lb.band') } catch {}
      const name = nextPattern(last)
      try { localStorage.setItem('hs.band', name) } catch {}
      pattern = PATTERNS[name]
    }
    const el = canvas.current!
    const ctx = el.getContext('2d')!
    const dpr = Math.min(2, devicePixelRatio || 1)
    let w = 0, cw = 7.2, raf = 0, clock = 0, prev = performance.now()
    let ink = '#f0eee8'
    let shownWord = props.current.word, wordAt = performance.now() / 1000 + 0.3, wordK = 0
    let shownLabel = props.current.label, labelAt = 0
    const h = rows * LH
    let bufCols = -1
    let bufs: string[][] = []
    const rowMax = new Int32Array(STEPS)

    const size = () => {
      w = el.getBoundingClientRect().width
      el.width = Math.round(w * dpr); el.height = Math.round(h * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.font = '7.5px "JetBrains Mono", "IBM Plex Mono", ui-monospace, monospace'
      ctx.textBaseline = 'middle'
      cw = ctx.measureText('0').width
    }

    const draw = (now: number) => {
      const p = props.current
      const sec = now / 1000
      clock += Math.min(0.1, (now - prev) / 1000) * (p.busy ? 2.6 : 1)
      prev = now
      const t = clock
      if (p.word && p.word !== shownWord) { shownWord = p.word; wordAt = sec }
      wordK += ((p.word ? 1 : 0) - wordK) * 0.06
      if (p.label !== shownLabel) { shownLabel = p.label; labelAt = sec }

      ctx.clearRect(0, 0, w, h)
      ctx.fillStyle = ink
      const baseCols = Math.floor(w / cw)
      if (baseCols <= 0) { ctx.setTransform(dpr, 0, 0, dpr, 0, 0); return }

      // Clip to canvas bounds so fallback monospace font width drift on Windows never spills past edges.
      ctx.save()
      ctx.beginPath()
      ctx.rect(0, 0, w, h)
      ctx.clip()

      // Scale dot-matrix letters proportionally for the denser grid so they stay crisp and balanced.
      let lit: Set<number> | null = null, w0 = 0, wordW = 1, s = 1
      let dWord: ReturnType<typeof dots> | null = null
      let sx = 2, sy = 1
      if (shownWord && wordK > 0.01) {
        dWord = dots(shownWord)
        const baseSx = Math.max(1, Math.min(3, Math.floor((baseCols - 4) / dWord.width)))
        const need = (dWord.width * baseSx + 4) * cw
        if (need > w) s = Math.max(0.45, w / need)
      }
      ctx.setTransform(dpr * s, 0, 0, dpr * s, 0, 0)
      const cols = Math.floor(w / (cw * s))
      const effRows = s < 1 ? Math.max(rows, Math.round(h / (LH * s))) : rows
      if (cols <= 0) { ctx.restore(); return }
      if (cols !== bufCols) {
        bufCols = cols
        bufs = Array.from({ length: STEPS }, () => Array<string>(cols).fill(' '))
      }

      if (dWord) {
        sx = Math.max(1, Math.min(3, Math.floor((cols - 4) / dWord.width)))
        sy = Math.max(1, Math.min(2, Math.floor((effRows - 2) / dWord.height)))
        w0 = Math.floor((cols - dWord.width * sx) / 2)
        const r0 = Math.floor((effRows - dWord.height * sy) / 2)
        wordW = dWord.width * sx
        lit = new Set()
        for (const [x, y] of dWord.dots) {
          for (let b = 0; b < sy; b++) {
            for (let a = 0; a < sx; a++) lit.add((r0 + y * sy + b) * 1000 + w0 + x * sx + a)
          }
        }
      }

      // Label cut-out: measure in exact CSS pixels so the cleared box stays dead-centered on every OS font.
      const text = shownWord && wordK > 0.5 ? '' : shownLabel
      const labelFont = '500 12px "JetBrains Mono", "IBM Plex Mono", ui-monospace, monospace'
      const asciiFont = '7.5px "JetBrains Mono", "IBM Plex Mono", ui-monospace, monospace'
      const mid = Math.floor(effRows / 2)
      let labelPxW = 0
      if (text) {
        ctx.font = labelFont
        labelPxW = ctx.measureText(text).width
        ctx.font = asciiFont
      }

      const sweep = ((t * 16) % (cols + 80)) - 40
      const labelPhase = Math.floor(sec * 24)
      const jitterRowOff = Math.floor(t * 0.7)
      const sparkleOff = Math.floor(t * 1.4)
      for (let r = 0; r < effRows; r++) {
        const y = r * LH + LH / 2
        rowMax.fill(-1)
        const put = (c: number, ch: string, a: number) => {
          const st = Math.max(0, Math.min(STEPS - 1, Math.round(a * (STEPS - 1))))
          if (st === 0) return
          bufs[st][c] = ch
          if (c > rowMax[st]) rowMax[st] = c
        }
        for (let c = 0; c < cols; c++) {
          let ch: string, a: number
          if (pattern) {
            const v = pattern(c, r, t, cols, effRows)
            ch = glyph(v, c, r)
            a = 0.13 + 0.8 * v ** 1.25
          } else {
            const v = noise(c / 32 + t * 0.045, r / 5.2 - t * 0.03) * 0.75 + noise(c / 10 - t * 0.07, r / 2.6) * 0.25
            const jitter = (hash(c, r + jitterRowOff) - 0.5) * 0.09
            ch = FAMILIES[Math.max(0, Math.min(FAMILIES.length - 1, Math.floor((v + jitter) * FAMILIES.length * 1.15 - 0.6)))]
            const glow = noise(c / 16 - t * 0.1, r / 3.8 + 9)
            const sd = (c - sweep) / 10
            const sg = sd * sd
            a = 0.16 + glow * 0.3 + (sg < 5 ? 0.32 / (1 + sg + 0.5 * sg * sg) : 0)
            if (hash(c * 31 + 17, r * 73 + sparkleOff) > 0.985) a += 0.35
          }
          let out = ch
          if (lit) {
            const inWord = lit.has(r * 1000 + c)
            const k = wordK * smooth(0, 1, (sec - wordAt) * 1.6 - ((c - w0) / wordW) * 1.2)
            if (inWord) { a = a * (1 - k) + 0.95 * k; if (k > 0.5) out = '0' }
            else a *= 1 - 0.6 * k
          }
          put(c, out, Math.min(1, a))
        }
        for (let st = 1; st < STEPS; st++) {
          const end = rowMax[st]
          if (end < 0) continue
          ctx.globalAlpha = st / (STEPS - 1)
          ctx.fillText(bufs[st].slice(0, end + 1).join(''), 0, y)
          bufs[st].fill(' ', 0, end + 1)
        }
      }
      if (text) {
        // Clear the label slot in exact pixels after drawing ASCII rows, then center the label at w / 2.
        const cutW = labelPxW + 24
        const logicalW = w / s
        ctx.clearRect((logicalW - cutW) / 2, (mid - 2) * LH, cutW, 5 * LH)
        let shown = ''
        for (let i = 0; i < text.length; i++) {
          const settled = sec - labelAt > 0.06 + i * 0.022
          shown += settled ? text[i] : FAMILIES[Math.floor(hash(i, labelPhase) * FAMILIES.length)]
        }
        ctx.font = labelFont
        ctx.globalAlpha = 0.94
        ctx.textAlign = 'center'
        ctx.fillText(shown, logicalW / 2, (mid + 0.5) * LH)
        ctx.textAlign = 'left'
        ctx.font = asciiFont
      }
      ctx.globalAlpha = 1
      ctx.restore()
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }

    // Only runs while the band can be seen and the window is in front, paced cleanly so main-thread vblanks stay open.
    let visible = true, stopped = false, timer: ReturnType<typeof setTimeout> | 0 = 0
    const step = (now: number) => {
      raf = 0
      if (stopped || !visible || document.hidden) return
      draw(now)
      timer = setTimeout(() => {
        timer = 0
        if (!stopped && visible && !document.hidden) raf = requestAnimationFrame(step)
      }, props.current.busy ? 32 : 48)
    }
    const wake = () => {
      if (stopped || !visible || document.hidden) return
      if (!raf && !timer) { prev = performance.now(); raf = requestAnimationFrame(step) }
    }

    // The ink follows the theme the moment it flips, not on a later frame.
    const colour = () => { ink = getComputedStyle(document.documentElement).getPropertyValue('--ink').trim() || ink }
    colour()
    const theme = new MutationObserver(() => { colour(); draw(performance.now()) })
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-look'] })
    size()
    const ro = new ResizeObserver(() => { size(); draw(performance.now()) })
    ro.observe(el)
    const seen = new IntersectionObserver(([e]) => { visible = e.isIntersecting; wake() })
    seen.observe(el)
    document.addEventListener('visibilitychange', wake)
    wake()
    return () => { stopped = true; if (timer) clearTimeout(timer); cancelAnimationFrame(raf); ro.disconnect(); seen.disconnect(); theme.disconnect(); document.removeEventListener('visibilitychange', wake) }
  }, [rows, patterned])

  return <canvas ref={canvas} className={`band ${className}`} style={{ height: rows * LH }} aria-hidden="true" />
}
