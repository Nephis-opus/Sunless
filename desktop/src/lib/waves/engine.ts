/* Exact procedural port of ASCII-Waves (waves.py) to real-time Canvas2D for Sunless. */
export type Theme = 'light' | 'dark'

const FPS = 30
const FRAME_MS = 1000 / FPS
const SECONDS = 14
const CW = 8
const CH = 12
const CELL_W = 5
const CELL_H = 7.5
const FOAM = ' .:~+oxO08@'
const WATER = "  .'.-~=:+ix"
const CREST = 'oO8@%#*'
const STREAK = '-=~'
const SPRAY = '.:+*o'
const FILM = '.:o+'
const SAND_BED = " ...'.,.:;+x"
const SAND_SPARK = '+:o*'
const PARTICLE_COUNT = 940
const SWELL_SMALL = 2
const SWELL_LARGE = 9

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v)
const smooth = (v: number) => {
  const t = v < 0 ? 0 : v > 1 ? 1 : v
  return t * t * (3 - 2 * t)
}
const step = (a: number, b: number, v: number) => smooth((v - a) / (b - a))
const bell = (x: number) => Math.exp(-x * x)
const mod = (a: number, b: number) => ((a % b) + b) % b

function pick(text: string, level: number): number {
  let id = Math.floor(level * text.length)
  if (id < 0) id = 0
  else if (id >= text.length) id = text.length - 1
  return text.charCodeAt(id)
}

function mulberry32(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function pulse(t: number, top: number, start: number, span: number, retreat: number): [number, number] {
  const u = (t - start) / span
  const flow = step(-0.25, 0.22, u)
  const up = 1 - Math.pow(Math.max(0, 1 - u), 1.72)
  const v = (t - start - span) / retreat
  const fall = step(0, 1.1, v)
  const reach = -17 + (top + 17) * flow * (up - fall)
  return [reach, flow * step(0.23, -0.12, v)]
}

/** Build a 1D normalized Gaussian kernel matching scipy.ndimage.gaussian_filter (truncate=3.0). */
function gaussianKernel(sigma: number): Float32Array {
  const r = Math.max(1, Math.ceil(sigma * 3))
  const k = new Float32Array(r * 2 + 1)
  let sum = 0
  const s2 = 2 * sigma * sigma
  for (let i = -r; i <= r; i++) {
    const val = Math.exp(-(i * i) / s2)
    k[i + r] = val
    sum += val
  }
  for (let i = 0; i < k.length; i++) k[i] /= sum
  return k
}

function blurSepRgb(
  src: Float32Array,
  tmp: Float32Array,
  dst: Float32Array,
  w: number,
  h: number,
  ky: Float32Array,
  kx: Float32Array,
) {
  const rx = (kx.length - 1) >> 1
  const ry = (ky.length - 1) >> 1
  // Horizontal pass
  for (let y = 0; y < h; y++) {
    const row = y * w
    for (let x = 0; x < w; x++) {
      let r = 0
      let g = 0
      let b = 0
      for (let i = -rx; i <= rx; i++) {
        let sx = x + i
        if (sx < 0) sx = 0
        else if (sx >= w) sx = w - 1
        const p = (row + sx) * 3
        const wt = kx[i + rx]
        r += src[p] * wt
        g += src[p + 1] * wt
        b += src[p + 2] * wt
      }
      const o = (row + x) * 3
      tmp[o] = r
      tmp[o + 1] = g
      tmp[o + 2] = b
    }
  }
  // Vertical pass
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let r = 0
      let g = 0
      let b = 0
      for (let i = -ry; i <= ry; i++) {
        let sy = y + i
        if (sy < 0) sy = 0
        else if (sy >= h) sy = h - 1
        const p = (sy * w + x) * 3
        const wt = ky[i + ry]
        r += tmp[p] * wt
        g += tmp[p + 1] * wt
        b += tmp[p + 2] * wt
      }
      const o = (y * w + x) * 3
      dst[o] = r
      dst[o + 1] = g
      dst[o + 2] = b
    }
  }
}

/** Build the exact 8x12 ASCII glyph atlas from waves.py glyphs() with gamma ** 0.7. */
function buildAtlas(fontFamily: string): { tiles: Uint8Array[]; means: Float32Array<ArrayBuffer> } {
  const tiles: Uint8Array[] = Array.from({ length: 128 }, () => new Uint8Array(CW * CH))
  const means = new Float32Array(128)
  const plate = document.createElement('canvas')
  plate.width = 48
  plate.height = 72
  const pCtx = plate.getContext('2d', { willReadFrequently: true })
  const small = document.createElement('canvas')
  small.width = CW
  small.height = CH
  const sCtx = small.getContext('2d', { willReadFrequently: true })
  if (!pCtx || !sCtx) return { tiles, means }

  const font = `500 44px ${fontFamily}`
  pCtx.font = font
  pCtx.textAlign = 'center'
  pCtx.textBaseline = 'alphabetic'
  pCtx.fillStyle = '#fff'
  pCtx.strokeStyle = '#fff'
  pCtx.lineWidth = 1.2

  for (let n = 33; n < 127; n++) {
    const ch = String.fromCharCode(n)
    pCtx.clearRect(0, 0, plate.width, plate.height)
    pCtx.fillText(ch, 24, 52)
    pCtx.strokeText(ch, 24, 52)

    sCtx.clearRect(0, 0, CW, CH)
    sCtx.imageSmoothingEnabled = true
    sCtx.imageSmoothingQuality = 'high'
    sCtx.drawImage(plate, 6, 8, 36, 54, 0, 0, CW, CH)
    const img = sCtx.getImageData(0, 0, CW, CH).data
    const tile = tiles[n]
    let sum = 0
    for (let i = 0; i < CW * CH; i++) {
      const a = img[i * 4 + 3] / 255
      const v = Math.min(255, Math.round(255 * Math.pow(a, 0.7)))
      tile[i] = v
      sum += v
    }
    means[n] = sum / (CW * CH * 255)
  }
  return { tiles, means }
}

// Precomputed Gaussian kernels matching waves.py lines 377-378:
// near = gaussian_filter(light, (0.76, 1.14, 0))
// far  = gaussian_filter(light**2 / 255, (2.7, 4.05, 0))
const NEAR_KY = gaussianKernel(0.76)
const NEAR_KX = gaussianKernel(1.14)
const FAR_KY = gaussianKernel(2.7)
const FAR_KX = gaussianKernel(4.05)

export class AsciiWavesEngine {
  private ctx: CanvasRenderingContext2D
  private paperCanvas: HTMLCanvasElement
  private paperCtx: CanvasRenderingContext2D
  private paperImg: ImageData | null = null
  private haloCanvas: HTMLCanvasElement
  private haloCtx: CanvasRenderingContext2D
  private haloImg: ImageData | null = null

  private theme: Theme
  private fontFamily = '"JetBrains Mono", "IBM Plex Mono", "DejaVu Sans Mono", ui-monospace, monospace'
  private atlasTiles: Uint8Array[] = []
  private atlasMeans = new Float32Array(128)

  private width = 0
  private height = 0
  private cols = 0
  private rows = 0
  private total = 0
  private cx = 0
  private cy = 0
  private ca = 0
  private sa = 0

  // Deterministic 256x256 tileable noise field.
  private readonly field = new Float32Array(256 * 256)

  // Per-cell arrays rebuilt only on resize.
  private S = new Float32Array(0)
  private D = new Float32Array(0)
  private bevel = new Float32Array(0)
  private phase = new Float32Array(0)
  private coarse = new Float32Array(0)
  private grain = new Float32Array(0)
  private glint = new Float32Array(0)
  private lit = new Float32Array(0)
  private frag = new Float32Array(0)
  private seed = new Float32Array(0)
  private dune = new Float32Array(0)
  private sandshine = new Float32Array(0)
  private fringe = new Float32Array(0)
  private bed = new Uint8Array(0)

  // Per-frame reusable output arrays (exact waves.py Page(letters, rgb)).
  private letters = new Uint8Array(0)
  private rgb = new Uint8Array(0) // length = total * 3
  private light = new Float32Array(0)
  private lightSq = new Float32Array(0)
  private blurTmp = new Float32Array(0)
  private nearBuf = new Float32Array(0)
  private farBuf = new Float32Array(0)

  // Exact waves.py 940 ballistic splash particles.
  private pPos = new Float32Array(PARTICLE_COUNT)
  private pEmit = new Float32Array(PARTICLE_COUNT)
  private pLife = new Float32Array(PARTICLE_COUNT)
  private pKicks = new Float32Array(PARTICLE_COUNT)
  private pCross = new Float32Array(PARTICLE_COUNT)
  private pSpark = new Float32Array(PARTICLE_COUNT)
  private pBevel = new Float32Array(PARTICLE_COUNT)
  private pPhase = new Float32Array(PARTICLE_COUNT)
  private pCoarse = new Float32Array(PARTICLE_COUNT)

  private raf = 0
  private lastDraw = 0
  private startTime = performance.now()
  private visible = true
  private disposed = false
  private resizeObserver: ResizeObserver
  private intersectionObserver: IntersectionObserver

  constructor(private canvas: HTMLCanvasElement, { theme = 'dark' }: { theme?: Theme } = {}) {
    const ctx = canvas.getContext('2d', { alpha: true })
    if (!ctx) throw new Error('Could not acquire 2D canvas context')
    this.ctx = ctx

    this.paperCanvas = document.createElement('canvas')
    const pCtx = this.paperCanvas.getContext('2d', { alpha: true })
    if (!pCtx) throw new Error('Could not acquire paper canvas context')
    this.paperCtx = pCtx

    this.haloCanvas = document.createElement('canvas')
    const hCtx = this.haloCanvas.getContext('2d', { alpha: true })
    if (!hCtx) throw new Error('Could not acquire halo canvas context')
    this.haloCtx = hCtx

    this.theme = theme
    const family = getComputedStyle(canvas).fontFamily
    if (family) this.fontFamily = family

    const rand = mulberry32(218493)
    for (let i = 0; i < this.field.length; i++) this.field[i] = rand() * 2 - 1

    const atlas = buildAtlas(this.fontFamily)
    this.atlasTiles = atlas.tiles
    this.atlasMeans = atlas.means

    // Pre-generate the 940 splash particle parameters from waves.py lines 303-311.
    const pr = mulberry32(424242)
    for (let i = 0; i < PARTICLE_COUNT; i++) {
      const p = (pr() * 2 - 1) * 120
      this.pPos[i] = p
      this.pEmit[i] = 0.24 + 1.96 * Math.pow(pr(), 1.36)
      this.pLife[i] = 0.23 + pr() * (0.63 - 0.23)
      this.pKicks[i] = 6 + pr() * (32 - 6)
      this.pCross[i] = (pr() * 2 - 1) * 11
      this.pSpark[i] = pr()
      this.pBevel[i] = 3.8 * Math.sin(0.083 * p + 0.6) + 2.7 * Math.sin(0.141 * p - 1.7) + 2.3 * this.noise(p / 14, 4.1)
      this.pPhase[i] = 0.0049 * p + 0.16 * Math.sin(p * 0.056 + 1.7) + 0.033 * Math.sin(p * 0.3)
      this.pCoarse[i] = this.noise(p / 6, 2.3)
    }

    this.resizeObserver = new ResizeObserver(() => this.resize())
    this.resizeObserver.observe(canvas)
    this.intersectionObserver = new IntersectionObserver(([entry]) => {
      this.visible = entry.isIntersecting
      this.schedule()
    })
    this.intersectionObserver.observe(canvas)
    document.addEventListener('visibilitychange', this.onVisibility)

    this.resize()
    // Rebuild glyph atlas once JetBrains Mono finishes loading so characters match exactly.
    document.fonts?.load(`500 44px ${this.fontFamily}`).then(() => {
      if (this.disposed) return
      const next = buildAtlas(this.fontFamily)
      this.atlasTiles = next.tiles
      this.atlasMeans = next.means
      this.draw(this.elapsed())
    }).catch(() => {})
    this.schedule()
  }

  destroy() {
    this.disposed = true
    cancelAnimationFrame(this.raf)
    this.resizeObserver.disconnect()
    this.intersectionObserver.disconnect()
    document.removeEventListener('visibilitychange', this.onVisibility)
  }

  setTheme(theme: Theme) {
    if (this.theme === theme) return
    this.theme = theme
    this.draw(this.elapsed())
  }

  private onVisibility = () => {
    this.schedule()
  }

  private elapsed() {
    return (performance.now() - this.startTime) / 1000
  }

  private noise(x: number, y: number): number {
    const fx = x + 512
    const fy = y + 512
    const ix = Math.floor(fx)
    const iy = Math.floor(fy)
    let a = fx - ix
    let b = fy - iy
    a = a * a * (3 - 2 * a)
    b = b * b * (3 - 2 * b)
    const i0 = ix & 255
    const i1 = (ix + 1) & 255
    const j0 = (iy & 255) << 8
    const j1 = ((iy + 1) & 255) << 8
    const f = this.field
    return ((1 - a) * f[j0 + i0] + a * f[j0 + i1]) * (1 - b) + ((1 - a) * f[j1 + i0] + a * f[j1 + i1]) * b
  }

  private resize() {
    const rect = this.canvas.getBoundingClientRect()
    if (rect.width < 2 || rect.height < 2) return
    const w = Math.round(rect.width)
    const h = Math.round(rect.height)
    if (w === this.width && h === this.height) return

    this.width = w
    this.height = h
    const cols = Math.max(40, Math.ceil(w / CELL_W))
    const rows = Math.max(24, Math.ceil(h / CELL_H))
    this.cols = cols
    this.rows = rows
    this.total = cols * rows

    // High-res CW x CH glyph bitmap per cell displayed at fine CELL_W x CELL_H CSS px.
    this.canvas.width = cols * CW
    this.canvas.height = rows * CH
    this.paperCanvas.width = cols * CW
    this.paperCanvas.height = rows * CH
    this.paperImg = this.paperCtx.createImageData(cols * CW, rows * CH)
    this.haloCanvas.width = cols
    this.haloCanvas.height = rows
    this.haloImg = this.haloCtx.createImageData(cols, rows)

    // Rotate exact waves.py (S, D) plane to match the user's sketch:
    // water fills bottom-left -> sloping gently down to the bottom-right corner.
    // D < edge is SEA (below the line), D > edge is DRY/SAND (above the line).
    const leftRatio = 0.78
    const rightRatio = 0.93
    const cx = cols * 0.5
    const cy = ((leftRatio + rightRatio) * 0.5) * rows
    const slopeY = (((rightRatio - leftRatio) * rows) / cols) * 1.5
    const invLen = 1 / Math.hypot(1, slopeY)
    const ca = slopeY * invLen // > 0
    const sa = -invLen         // < 0 so larger y (lower on screen) gives smaller D (SEA)
    this.cx = cx
    this.cy = cy
    this.ca = ca
    this.sa = sa

    this.S = new Float32Array(this.total)
    this.D = new Float32Array(this.total)
    this.bevel = new Float32Array(this.total)
    this.phase = new Float32Array(this.total)
    this.coarse = new Float32Array(this.total)
    this.grain = new Float32Array(this.total)
    this.glint = new Float32Array(this.total)
    this.lit = new Float32Array(this.total)
    this.frag = new Float32Array(this.total)
    this.seed = new Float32Array(this.total)
    this.dune = new Float32Array(this.total)
    this.sandshine = new Float32Array(this.total)
    this.fringe = new Float32Array(this.total)
    this.bed = new Uint8Array(this.total)

    const rand = mulberry32(218493)
    for (let r = 0; r < rows; r++) {
      const y0 = (r - cy) * 1.5
      const rowOff = r * cols
      for (let c = 0; c < cols; c++) {
        const x0 = c - cx
        const i = rowOff + c
        const s = sa * x0 - ca * y0
        const d = ca * x0 + sa * y0
        this.S[i] = s
        this.D[i] = d
        this.bevel[i] = 3.8 * Math.sin(0.083 * s + 0.6) + 2.7 * Math.sin(0.141 * s - 1.7) + 2.3 * this.noise(s / 14, 4.1)
        this.phase[i] = 0.0049 * s + 0.16 * Math.sin(s * 0.056 + 1.7) + 0.033 * Math.sin(s * 0.3)
        this.coarse[i] = this.noise(s / 6, 2.3)
        const sd = rand()
        const gr = rand()
        const gl = rand()
        const lt = rand()
        const fr = rand()
        this.seed[i] = sd
        this.grain[i] = gr
        this.glint[i] = gl
        this.lit[i] = lt
        this.frag[i] = fr

        // Exact waves.py beach precomputation (lines 107-111), full-width fade (no side cutoff).
        const ripples = this.noise(0.064 * s, 0.28 * d + 0.85 * Math.sin(s * 0.093))
        const dn = this.noise(0.046 * s, 0.075 * d) + 0.41 * ripples + 0.2 * this.noise(s * 0.15, d * 0.58)
        this.dune[i] = dn
        this.sandshine[i] = 0.39 + 0.42 * gr + 0.18 * dn + 0.13 * lt
        this.fringe[i] = step(34, 8, d + 3 * dn + 5 * gr)
        this.bed[i] = pick(SAND_BED, 0.08 + 0.65 * gl + 0.13 * dn)
      }
    }

    this.letters = new Uint8Array(this.total)
    this.rgb = new Uint8Array(this.total * 3)
    this.light = new Float32Array(this.total * 3)
    this.lightSq = new Float32Array(this.total * 3)
    this.blurTmp = new Float32Array(this.total * 3)
    this.nearBuf = new Float32Array(this.total * 3)
    this.farBuf = new Float32Array(this.total * 3)

    this.draw(this.elapsed())
  }

  private schedule() {
    cancelAnimationFrame(this.raf)
    if (this.disposed || !this.visible || document.hidden) return
    this.lastDraw = performance.now()
    this.raf = requestAnimationFrame(this.tick)
  }

  private tick = (now: number) => {
    if (this.disposed || !this.visible || document.hidden) return
    if (now - this.lastDraw >= FRAME_MS) {
      this.lastDraw = now
      this.draw((now - this.startTime) / 1000)
    }
    this.raf = requestAnimationFrame(this.tick)
  }

  private draw(rawTime: number) {
    const { cols, rows, total, paperImg, haloImg, ctx } = this
    if (!paperImg || !haloImg || total === 0) return

    const t = mod(rawTime, SECONDS)
    const w = (2 * Math.PI * t) / SECONDS
    const cosW = Math.cos(w)
    const sinW = Math.sin(w)
    const cos2W = Math.cos(2 * w)
    const sin2W = Math.sin(2 * w)
    const cos3W = Math.cos(3 * w)
    const sin3W = Math.sin(3 * w)

    const { S, D, bevel, phase, coarse, grain, glint, lit, frag, seed, dune, sandshine, fringe, bed, letters, rgb } = this
    letters.fill(32)
    rgb.fill(0)

    // Exact waves.py drift() + beach() + sea() math per cell.
    for (let i = 0; i < total; i++) {
      const dVal = D[i]
      if (dVal > 44) continue

      const sVal = S[i]
      const ph = phase[i]
      const bv = bevel[i]
      const cr = coarse[i]

      // drift(t, SWELL) — compressed travel range so crests wash right across the open bottom edge.
      const tp = t + ph
      const [a, pa] = pulse(mod(tp + 3, 14) - 3, SWELL_SMALL, -0.84, 3.02, 3.42)
      const [b, pb] = pulse(mod(tp + 0.55, 14) - 0.55, SWELL_LARGE, 5.62, 3.13, 4.15)
      const reach = a > b ? a : b
      const rush = pa > pb ? pa : pb
      const theta = (2 * Math.PI * tp) / 14
      const arc = bv + 2.5 * Math.sin(0.23 * sVal + 2 * theta) + 1.2 * Math.sin(0.59 * sVal - 4 * theta)
      const lipN = this.noise(sVal * 0.83, 3 * Math.sin(theta) + sVal * 0.09 + reach * 0.14)
      const edge = reach + arc + 1.5 * lipN + 1.6 * cr
      const z = edge - dVal
      const zBeach = dVal - edge

      const gVal = grain[i]
      const glVal = glint[i]
      const ltVal = lit[i]
      const frVal = frag[i]

      // Exact waves.py beach(t, edge) — amber sand + receding wet dark sheen + cyan sky reflection.
      if (zBeach > 0) {
        const frg = fringe[i]
        if (frg > 0 && seed[i] <= frg) {
          const high = mod(t - 7.29 + ph, 14)
          const low = mod(t - 1.12 + ph, 14)
          let wet = step(0.2, 1.19, high) * step(8.4, 1, high) * step(52, 41, dVal - bv)
          const wet2 = step(7, -1, dVal - bv) * step(0.05, 0.84, low) * step(5.6, 1, low)
          if (wet2 > wet) wet = wet2
          const wet3 = 0.8 * step(13, 0, zBeach)
          if (wet3 > wet) wet = wet3

          const lightB = frg * sandshine[i] * (0.91 + 0.23 * bell((dVal - 19) / 23))
          const gain = lightB * (1 - 0.53 * wet)
          if (gain >= 0.115) {
            const dn = dune[i]
            const mk = gVal > 0.93 ? pick(SAND_SPARK, ltVal) : bed[i]
            if (mk !== 32) {
              const t1 = clamp(gVal * 0.85 + 0.25 * dn, 0, 1)
              let sr = 129 + (255 - 129) * t1
              let sg = 62 + (184 - 62) * t1
              let sb = 34 + (90 - 34) * t1
              const t2 = clamp(wet * 0.49, 0, 1)
              sr += (189 - sr) * t2
              sg += (104 - sg) * t2
              sb += (61 - sb) * t2
              let rr = sr * gain * 1.42
              let rg = sg * gain * 1.42
              let rb = sb * gain * 1.42

              const reflected = wet * (0.6 + 0.37 * Math.sin(sVal * 0.13 - dVal * 0.33 + 4 * w)) * step(29, 2, zBeach)
              rr += (44 + (111 - 44) * gVal) * reflected
              rg += (95 + (226 - 95) * gVal) * reflected
              rb += (138 + (230 - 138) * gVal) * reflected

              letters[i] = mk
              const p3 = i * 3
              rgb[p3] = clamp(Math.round(rr), 0, 255)
              rgb[p3 + 1] = clamp(Math.round(rg), 0, 255)
              rgb[p3 + 2] = clamp(Math.round(rb), 0, 255)
            }
          }
        }
      }

      if (z < -13.5) continue

      // Exact sea() advected domain warp
      const q = sVal + 0.85 * Math.sin(0.47 * dVal - 4 * w) + 1.93 * Math.sin(dVal * 0.21 + 2 * w + sVal * 0.16)
      const advect = step(-52, -7, dVal) * 0.74 + 0.12
      const v = dVal - advect * edge + 0.065 * dVal * Math.sin(sVal * 0.069 + 2 * w)
      const dx = this.noise(q * 0.124 + 1.12 * cos2W, v * 0.103 + 1.07 * sin2W)
      const dy = this.noise(q * 0.084 - 1.7 * sinW, v * 0.137 + 1.2 * cosW)
      const p = q + dx * 4
      const r = v + dy * 3.6
      const eddy = this.noise(0.25 * p + sinW, r * 0.27 - cos2W)
      const fines = this.noise(p * 0.59 + cos3W, r * 0.54 + sin2W)
      const lace = Math.abs(eddy + 0.24 * fines + 0.37 * dx)
      const net = step(0.27, 0.015, lace)

      const swell = dVal + 0.9 * Math.sin(sVal * 0.51 - 3 * w) + 2.4 * Math.sin(0.094 * sVal + 3 * w) + 1.08 * cr
      const satin = this.noise(sVal / 8 + 0.64 * sin3W, swell * 0.55 + 3 * cos2W)
      const streak = Math.sin(0.81 * swell - 16 * w + 2.4 * satin)
      const ray = bell((sVal + 11 + 13 * Math.sin(0.068 * dVal + 2 * w)) / 23)
      const shallow = step(-40, 8, dVal - bv)
      const wave = step(0.39, 1, streak) * step(0.04, 0.86, satin + 0.53 * glVal)

      let water = 0.16 + 0.26 * shallow + 0.31 * (dy + 0.55) + 0.095 * fines + wave * (0.59 + 0.48 * ray)
      const glints = step(0.31, 0.96, Math.cos(0.36 * swell - 8 * w + dy + dx * 0.83)) * step(-0.56, 0.76, dx + 0.43 * eddy)
      water += glints * (0.49 + 0.38 * ray)
      water *= 0.89 + 0.21 * Math.sin(0.22 * swell - 6 * w + 1.1 * dx)

      let trail = 0
      let lip = 0
      let glimmer = 0
      for (let j = 0; j < 2; j++) {
        const start = j === 0 ? -0.84 : 5.62
        const speed = j === 0 ? 16 : 19
        const aa = mod(t + ph - start + 8, 14) - 8
        const center = -17 + speed * aa + bv * 0.75 + 2.3 * Math.sin(sVal * 0.15 - 3 * w + j) + 1.5 * cr
        const dz = center - dVal + eddy * 1.7 + fines * 0.7
        const rising = step(-4.2, -1, aa) * step(0.76, -0.04, aa)
        const wake = step(0.08, -0.2, aa) * step(-5, -0.5, aa)
        trail += wake * (0.45 * bell((dz + 3) / 7) + 0.31 * bell((dz + 19) / 3.7))
        const bright = step(-1.15, -0.84, aa - Math.abs(sVal + 16) * 0.007)
        lip += rising * bell(dz / (1.8 + 3.2 * bright)) * (0.39 + 1.12 * bright)
        glimmer += step(-0.34, 0.03, aa - Math.abs(sVal + 16) * 0.008) * step(2.44, 0.77, aa)
      }

      const arrival = 5.68 + 0.0077 * Math.abs(sVal + 13) + 0.062 * Math.sin(sVal * 0.19)
      const flash = step(-0.08, 0.17, t - arrival) * step(2.37, 0.32, t - arrival)
      const energy = (0.26 + 0.74 * rush) * (0.7 + 0.6 * glimmer) + 0.59 * flash

      if (z < 0) {
        // Exact waves.py spray motes & film flecks ahead of the wave edge.
        const spray = step(0, -1, z) * step(-3.4 - 10 * energy, -0.6, z) * (0.14 + 0.38 * energy) * (0.9 + 0.63 * eddy)
        if (frVal < spray) {
          letters[i] = pick(SPRAY, gVal)
          const mult = step(-0.01, 0.09, spray - frVal)
          const p3 = i * 3
          rgb[p3] = clamp(Math.round((37 + (231 - 37) * gVal) * mult), 0, 255)
          rgb[p3 + 1] = clamp(Math.round((141 + (255 - 141) * gVal) * mult), 0, 255)
          rgb[p3 + 2] = clamp(Math.round((187 + (253 - 187) * gVal) * mult), 0, 255)
        } else {
          const film = step(0.05, 1.8, -z) * step(13, 2, -z) * step(0.5, 0.03, rush)
          const fleck = film * step(0.8, 1, gVal) * step(-0.39, 0.69, dy + 0.35 * eddy)
          if (fleck > 0.18) {
            letters[i] = pick(FILM, ltVal)
            const k = clamp(fleck, 0, 1)
            const p3 = i * 3
            rgb[p3] = clamp(Math.round(61 + (167 - 61) * k), 0, 255)
            rgb[p3 + 1] = clamp(Math.round(127 + (236 - 127) * k), 0, 255)
            rgb[p3 + 2] = clamp(Math.round(158 + (255 - 158) * k), 0, 255)
          }
        }
        continue
      }

      const band = bell((z - 1.2) / 2.35)
      const bubbly = step(-0.5, 2, z) * bell((z - 5) / (7 + 9 * rush + 5 * dy))
      const veil = bell((z - 11 - 4 * dx - 2 * dy) / (13 + 6 * rush))
      const pocket = step(0.18, 0.73, lace - 0.28 * fines)
      const tidepool = step(-0.72, 0.34, dy + 0.43 * dx + 0.13 * eddy)
      const cord = bell((z - 17 - 7 * dx - 3 * eddy) / (2 + 1.6 * dy))

      let white =
        band * (0.71 + 0.43 * energy + 0.22 * gVal) +
        bubbly * (0.34 + 0.6 * energy) * (1 - 0.88 * pocket) +
        veil * (0.35 + 0.42 * energy) * (1.08 * net + 0.48 * eddy + 0.44 * dy) +
        cord * tidepool * (0.29 + 0.45 * rush) +
        lip +
        0.22 * step(0.86, 1.5, water)
      white *= clamp(0.76 + 0.52 * eddy + 0.33 * fines + 0.42 * net + 0.34 * glVal, 0.12, 1.44)
      white += flash * bell((z - 6) / 11) * (0.59 * net + 0.18 + 0.25 * eddy)
      if (white < 0) white = 0

      let blue = water + 0.86 * trail + bell((z - 5) / 19) * (0.35 + 0.21 * energy) + lip * 0.31
      blue *= 1 - 0.57 * pocket * veil
      const power = clamp(0.78 * blue + white, 0, 1.17)
      if (power < 0.083) continue

      // Exact waves.py tint stack.
      const tq = clamp(step(0.09, 1.2, 0.16 + 0.21 * dy + blue * 0.74), 0, 1)
      let crgbR = 20 + (14 - 20) * tq
      let crgbG = 35 + (147 - 35) * tq
      let crgbB = 102 + (217 - 102) * tq

      const k1 = clamp(step(0.1, 0.66, white + 0.29 * tidepool), 0, 1)
      crgbR += (29 - crgbR) * k1
      crgbG += (231 - crgbG) * k1
      crgbB += (224 - crgbB) * k1

      const k2 = clamp(step(0.14, 0.92, flash) * bell((z - 12) / 26) * 0.52, 0, 1)
      crgbR += (117 - crgbR) * k2
      crgbG += (236 - crgbG) * k2
      crgbB += (255 - crgbB) * k2

      const k3 = clamp(step(0.36, 1.04, white), 0, 1)
      crgbR += (240 - crgbR) * k3
      crgbG += (253 - crgbG) * k3
      crgbB += (255 - crgbB) * k3

      let mark = pick(WATER, 0.03 + 0.56 * blue + 0.23 * ltVal)
      if (white > 0.21) mark = pick(FOAM, 0.07 + white * 0.61 + 0.24 * ltVal + 0.11 * fines)
      if (white > 0.87 && frVal < 0.51) mark = pick(CREST, glVal)
      else if (white < 0.11 && streak > 0.37 && blue > 0.48) mark = pick(STREAK, frVal)
      if (mark === 32) continue

      letters[i] = mark
      const p3 = i * 3
      rgb[p3] = clamp(Math.round(crgbR * power), 0, 255)
      rgb[p3 + 1] = clamp(Math.round(crgbG * power), 0, 255)
      rgb[p3 + 2] = clamp(Math.round(crgbB * power), 0, 255)
    }

    // Exact waves.py ballistic splash particles (940 particles along both pulses).
    const { cx, cy, ca, sa } = this
    for (let j = 0; j < 2; j++) {
      const start = j === 0 ? -0.84 : 5.62
      const top = (j === 0 ? SWELL_SMALL : SWELL_LARGE) + 17
      const span = j === 0 ? 3.02 : 3.13
      for (let i = 0; i < PARTICLE_COUNT; i++) {
        const u = this.pEmit[i]
        const age = mod(t - start - u + 3, 14) - 3
        const life = this.pLife[i]
        if (age <= 0 || age >= life) continue
        const p = this.pPos[i]
        const ph0 = this.pPhase[i]
        const location = u + ph0
        const theta = (2 * Math.PI * (location + start)) / 14
        const flow = step(-0.25, 0.22, location / span)
        const run = -17 + top * flow * (1 - Math.pow(Math.max(0, 1 - location / span), 1.72))
        const head =
          run + this.pBevel[i] + 2.5 * Math.sin(0.23 * p + 2 * theta) + 1.2 * Math.sin(0.59 * p - 4 * theta) + 1.6 * this.pCoarse[i]
        const speed = (top * 1.72 * Math.pow(Math.max(0, 1 - location / span), 0.72)) / span
        const stretch = age / life
        const d = head + age * (speed * 0.8 + this.pKicks[i]) * (1 - 0.36 * stretch)
        const across = p + age * this.pCross[i]
        // Exact inverse rotation back to (x, y) grid coordinates.
        const x = Math.round(sa * across + ca * d + cx)
        const y = Math.round((-ca * across + sa * d - 27 * age * (life - age)) / 1.5 + cy)
        if (x < 0 || x >= cols || y < 0 || y >= rows) continue
        const factor = step(0, 0.14, stretch) * step(1, 0.46, stretch)
        const sp = this.pSpark[i]
        const sr = (121 + (245 - 121) * sp) * factor
        const sg = (219 + (255 - 219) * sp) * factor
        const sb = (245 + (255 - 245) * sp) * factor
        const idx = y * cols + x
        const p3 = idx * 3
        if (Math.max(sr, sg, sb) > Math.max(33, rgb[p3 + 1])) {
          letters[idx] = pick('..:+*o', sp)
          rgb[p3] = clamp(Math.round(sr), 0, 255)
          rgb[p3 + 1] = clamp(Math.round(sg), 0, 255)
          rgb[p3 + 2] = clamp(Math.round(sb), 0, 255)
        }
      }
    }

    // Exact waves.py print_art() renderer: glyph atlas blit + two-pass Gaussian halo + screen blend!
    const px = paperImg.data
    px.fill(0)
    const { atlasTiles, atlasMeans, light, lightSq, blurTmp, nearBuf, farBuf } = this
    const stride = cols * CW
    const isLight = this.theme === 'light'

    for (let r = 0; r < rows; r++) {
      const rowOff = r * cols
      const pyBase = r * CH
      for (let c = 0; c < cols; c++) {
        const i = rowOff + c
        const ch = letters[i]
        const p3 = i * 3
        if (ch === 32) {
          light[p3] = 0
          light[p3 + 1] = 0
          light[p3 + 2] = 0
          lightSq[p3] = 0
          lightSq[p3 + 1] = 0
          lightSq[p3 + 2] = 0
          continue
        }

        const rr = rgb[p3]
        const gg = rgb[p3 + 1]
        const bb = rgb[p3 + 2]

        // Light buffer for exact waves.py Gaussian halo.
        const m = atlasMeans[ch]
        const lr = m * rr
        const lg = m * gg
        const lb = m * bb
        light[p3] = lr
        light[p3 + 1] = lg
        light[p3 + 2] = lb
        lightSq[p3] = (lr * lr) / 255
        lightSq[p3 + 1] = (lg * lg) / 255
        lightSq[p3 + 2] = (lb * lb) / 255

        // Blit the exact 8x12 atlas glyph cell.
        const tile = atlasTiles[ch]
        const pxBase = c * CW
        for (let gy = 0; gy < CH; gy++) {
          let dst = ((pyBase + gy) * stride + pxBase) * 4
          const tRow = gy * CW
          for (let gx = 0; gx < CW; gx++) {
            const cov = tile[tRow + gx]
            if (cov > 0) {
              if (isLight) {
                px[dst] = Math.round(rr * 0.25)
                px[dst + 1] = Math.round(gg * 0.55)
                px[dst + 2] = Math.round(bb * 0.72)
                px[dst + 3] = Math.round(cov * 0.58)
              } else {
                px[dst] = (cov * rr + 127) >> 8
                px[dst + 1] = (cov * gg + 127) >> 8
                px[dst + 2] = (cov * bb + 127) >> 8
                px[dst + 3] = 255
              }
            }
            dst += 4
          }
        }
      }
    }

    const outW = this.canvas.width
    const outH = this.canvas.height
    this.paperCtx.putImageData(paperImg, 0, 0)
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, outW, outH)
    ctx.drawImage(this.paperCanvas, 0, 0)

    if (!isLight) {
      // Exact waves.py halo: 0.42 * near + 1.07 * far, bilinear upscaled & screen-blended!
      blurSepRgb(light, blurTmp, nearBuf, cols, rows, NEAR_KY, NEAR_KX)
      blurSepRgb(lightSq, blurTmp, farBuf, cols, rows, FAR_KY, FAR_KX)
      const hp = haloImg.data
      for (let i = 0; i < total; i++) {
        const p3 = i * 3
        const p4 = i << 2
        hp[p4] = clamp(Math.round(0.42 * nearBuf[p3] + 1.07 * farBuf[p3]), 0, 255)
        hp[p4 + 1] = clamp(Math.round(0.42 * nearBuf[p3 + 1] + 1.07 * farBuf[p3 + 1]), 0, 255)
        hp[p4 + 2] = clamp(Math.round(0.42 * nearBuf[p3 + 2] + 1.07 * farBuf[p3 + 2]), 0, 255)
        hp[p4 + 3] = 255
      }
      this.haloCtx.putImageData(haloImg, 0, 0)
      ctx.save()
      ctx.globalCompositeOperation = 'screen'
      ctx.imageSmoothingEnabled = true
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(this.haloCanvas, 0, 0, outW, outH)
      ctx.restore()
    }
  }
}
