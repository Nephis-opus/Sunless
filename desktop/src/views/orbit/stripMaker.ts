export type StripPatternKey = 'halves-v' | 'halves-h' | 'thirds-v' | 'thirds-h' | 'quarters'
export type StripBlockFit = 'natural' | 'square'
export type StripSizingMode = 'original' | 'widest' | 'narrowest'
export type StripAlignMode = 'center' | 'left' | 'right'
export type StripFormat = 'webp' | 'png' | 'jpeg'

export interface StripPatternDef {
  cells: number
  cols: number
  rows: number
  label: string
}

export const STRIP_PATTERNS: Record<StripPatternKey, StripPatternDef> = {
  'halves-v': { cells: 2, cols: 2, rows: 1, label: 'Two, side by side' },
  'halves-h': { cells: 2, cols: 1, rows: 2, label: 'Two, stacked' },
  'thirds-v': { cells: 3, cols: 3, rows: 1, label: 'Three, side by side' },
  'thirds-h': { cells: 3, cols: 1, rows: 3, label: 'Three, stacked' },
  quarters: { cells: 4, cols: 2, rows: 2, label: 'Four, quartered' },
}

export interface LoadedCellImage {
  file: File
  url: string
  width: number
  height: number
  img: HTMLImageElement
}

export interface StripSingleItem {
  id: number
  type: 'single'
  file: File
  url: string
  width: number
  height: number
  img: HTMLImageElement
}

export interface StripBlockItem {
  id: number
  type: 'block'
  pattern: StripPatternKey
  fit?: StripBlockFit
  cells: Array<LoadedCellImage | null>
}

export type StripItem = StripSingleItem | StripBlockItem

export interface LayoutDimensionItem {
  type: 'single' | 'block'
  width?: number
  height?: number
  pattern?: StripPatternKey
  fit?: StripBlockFit
  cellDimensions?: Array<{ width: number; height: number } | null>
}

export interface StripSlotBox {
  x: number
  y: number
  w: number
  h: number
}

export interface StripLayoutPlan {
  canvasWidth: number
  canvasHeight: number
  gap: number
  slots: StripSlotBox[]
  clampedScale: number
}

export interface StripBuildOptions {
  sizing: StripSizingMode
  align: StripAlignMode
  gap: number
  background: 'transparent' | '#ffffff' | '#000000'
  format: StripFormat
  limitSize: boolean
  maxSizeMb: number
  onStatus?: (msg: string) => void
}

export interface StripBuildOutput {
  blob: Blob
  dataUrl: string
  mimeType: string
  ext: 'webp' | 'png' | 'jpg'
  width: number
  height: number
  bytes: number
  note: string | null
}

// Chromium Skia safe upper limits so multi-image 4K strips never produce null blobs.
const MAX_CANVAS_SIDE = 16_384
const MAX_CANVAS_PIXELS = 128_000_000

export function blockNativeSize(cellDimensions: Array<{ width: number; height: number } | null | undefined>): number {
  const sizes = cellDimensions
    .filter((c): c is { width: number; height: number } => Boolean(c && c.width > 0 && c.height > 0))
    .map((c) => Math.max(c.width, c.height))
  return sizes.length ? Math.max(...sizes) : 800
}

function rowAspectRatios(
  pattern: StripPatternKey,
  cellDimensions: Array<{ width: number; height: number } | null | undefined>,
): number[] {
  const p = STRIP_PATTERNS[pattern]
  const ratios: number[] = []
  for (let r = 0; r < p.rows; r++) {
    const rowVals: number[] = []
    for (let c = 0; c < p.cols; c++) {
      const cell = cellDimensions[r * p.cols + c]
      if (cell && cell.width > 0 && cell.height > 0) {
        rowVals.push(cell.height / cell.width)
      }
    }
    if (!rowVals.length) {
      ratios.push(1)
    } else if (p.cols === 1) {
      ratios.push(rowVals[0])
    } else {
      rowVals.sort((a, b) => a - b)
      const mid = Math.floor(rowVals.length / 2)
      ratios.push(rowVals.length % 2 === 0 ? (rowVals[mid - 1] + rowVals[mid]) / 2 : rowVals[mid])
    }
  }
  return ratios
}

export function blockNaturalSize(
  pattern: StripPatternKey,
  cellDimensions: Array<{ width: number; height: number } | null | undefined>,
): { nw: number; nh: number } {
  const p = STRIP_PATTERNS[pattern]
  const valid = cellDimensions.filter((c): c is { width: number; height: number } => Boolean(c && c.width > 0 && c.height > 0))
  const colW = valid.length ? Math.max(...valid.map((c) => c.width)) : 800
  const nw = Math.max(1, Math.round(colW * p.cols))
  const ratios = rowAspectRatios(pattern, cellDimensions)
  const nh = Math.max(1, Math.round(ratios.reduce((sum, ratio) => sum + colW * ratio, 0)))
  return { nw, nh }
}

export function getCellRects(pattern: StripPatternKey, w: number, h: number): Array<[number, number, number, number]> {
  const p = STRIP_PATTERNS[pattern]
  const cw = w / p.cols
  const ch = h / p.rows
  const rects: Array<[number, number, number, number]> = []
  for (let r = 0; r < p.rows; r++) {
    for (let c = 0; c < p.cols; c++) {
      rects.push([c * cw, r * ch, cw, ch])
    }
  }
  return rects
}

export function getBlockCellRects(
  pattern: StripPatternKey,
  cellDimensions: Array<{ width: number; height: number } | null | undefined>,
  w: number,
  h: number,
  fit: StripBlockFit = 'natural',
): Array<[number, number, number, number]> {
  if (fit === 'square') return getCellRects(pattern, w, h)
  const p = STRIP_PATTERNS[pattern]
  const cw = w / p.cols
  const ratios = rowAspectRatios(pattern, cellDimensions)
  const ratioSum = ratios.reduce((sum, r) => sum + r, 0) || p.rows
  const rects: Array<[number, number, number, number]> = []
  let y = 0
  for (let r = 0; r < p.rows; r++) {
    const rh = r === p.rows - 1 ? h - y : (ratios[r] / ratioSum) * h
    for (let c = 0; c < p.cols; c++) {
      rects.push([c * cw, y, cw, rh])
    }
    y += rh
  }
  return rects
}

export function computeCoverCrop(
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
  focusY = 0.5,
): { sx: number; sy: number; sw: number; sh: number } {
  const iw = Math.max(1, srcW)
  const ih = Math.max(1, srcH)
  const dw = Math.max(1, dstW)
  const dh = Math.max(1, dstH)
  const scale = Math.max(dw / iw, dh / ih)
  const sw = dw / scale
  const sh = dh / scale
  const fy = Math.max(0, Math.min(1, focusY))
  return {
    sx: (iw - sw) / 2,
    sy: Math.max(0, Math.min(ih - sh, (ih - sh) * fy)),
    sw,
    sh,
  }
}

export function computeStripLayout(
  items: LayoutDimensionItem[],
  opts: { sizing: StripSizingMode; align: StripAlignMode; gap: number },
): StripLayoutPlan {
  if (items.length === 0) {
    return { canvasWidth: 0, canvasHeight: 0, gap: 0, slots: [], clampedScale: 1 }
  }

  const gap = Math.max(0, Math.min(200, Math.round(Number(opts.gap) || 0)))
  const nativeSizes = items.map((item) => {
    if (item.type === 'block') {
      const fit: StripBlockFit = item.fit ?? (item.pattern ? 'natural' : 'square')
      if (fit === 'natural' && item.pattern) {
        return blockNaturalSize(item.pattern, item.cellDimensions ?? [])
      }
      const side = blockNativeSize(item.cellDimensions ?? [])
      return { nw: side, nh: side }
    }
    return {
      nw: Math.max(1, Math.round(item.width || 1)),
      nh: Math.max(1, Math.round(item.height || 1)),
    }
  })

  let targetWidth: number | null = null
  if (opts.sizing === 'widest') {
    targetWidth = Math.max(...nativeSizes.map((s) => s.nw))
  } else if (opts.sizing === 'narrowest') {
    targetWidth = Math.min(...nativeSizes.map((s) => s.nw))
  }

  const rawDrawn = nativeSizes.map(({ nw, nh }) => {
    if (targetWidth === null) return { w: nw, h: nh }
    const scale = targetWidth / nw
    return { w: Math.max(1, Math.round(nw * scale)), h: Math.max(1, Math.round(nh * scale)) }
  })

  const rawMaxW = Math.max(1, targetWidth !== null ? targetWidth : Math.max(...rawDrawn.map((d) => d.w)))
  const rawTotalH = Math.max(1, rawDrawn.reduce((sum, d) => sum + d.h, 0) + gap * (items.length - 1))

  // Guard Chromium canvas dimension/area caps cleanly by scaling down proportionally only if exceeded.
  let clampedScale = 1
  if (rawMaxW > MAX_CANVAS_SIDE) clampedScale = Math.min(clampedScale, MAX_CANVAS_SIDE / rawMaxW)
  if (rawTotalH > MAX_CANVAS_SIDE) clampedScale = Math.min(clampedScale, MAX_CANVAS_SIDE / rawTotalH)
  if (rawMaxW * clampedScale * (rawTotalH * clampedScale) > MAX_CANVAS_PIXELS) {
    clampedScale = Math.min(clampedScale, Math.sqrt(MAX_CANVAS_PIXELS / (rawMaxW * rawTotalH)))
  }

  const scaledGap = clampedScale < 1 ? Math.max(0, Math.round(gap * clampedScale)) : gap
  const drawn = rawDrawn.map((d) => ({
    w: Math.max(1, Math.round(d.w * clampedScale)),
    h: Math.max(1, Math.round(d.h * clampedScale)),
  }))

  const canvasWidth = Math.max(1, Math.round(rawMaxW * clampedScale))
  const canvasHeight = Math.max(1, drawn.reduce((sum, d) => sum + d.h, 0) + scaledGap * (items.length - 1))

  const slots: StripSlotBox[] = []
  let y = 0
  for (const { w, h } of drawn) {
    let x = 0
    if (opts.align === 'center') x = Math.round((canvasWidth - w) / 2)
    else if (opts.align === 'right') x = canvasWidth - w
    slots.push({ x, y, w, h })
    y += h + scaledGap
  }

  return { canvasWidth, canvasHeight, gap: scaledGap, slots, clampedScale }
}

function canvasToBlob(canvas: HTMLCanvasElement, mime: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) reject(new Error(`Browser could not encode ${mime} at ${canvas.width}×${canvas.height}`))
        else resolve(blob)
      },
      mime,
      quality,
    )
  })
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const fr = new FileReader()
    fr.onload = () => resolve(String(fr.result || ''))
    fr.onerror = () => reject(new Error('Failed to encode preview data'))
    fr.readAsDataURL(blob)
  })
}

function canvasWithBg(sourceCanvas: HTMLCanvasElement, fill: string): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = sourceCanvas.width
  c.height = sourceCanvas.height
  const ctx = c.getContext('2d')
  if (!ctx) throw new Error('2D canvas context unavailable')
  ctx.fillStyle = fill
  ctx.fillRect(0, 0, c.width, c.height)
  ctx.drawImage(sourceCanvas, 0, 0)
  return c
}

function scaledCanvas(sourceCanvas: HTMLCanvasElement, factor: number): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(sourceCanvas.width * factor))
  c.height = Math.max(1, Math.round(sourceCanvas.height * factor))
  const ctx = c.getContext('2d')
  if (!ctx) throw new Error('2D canvas context unavailable')
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(sourceCanvas, 0, 0, c.width, c.height)
  return c
}

async function binarySearchQuality(
  canvas: HTMLCanvasElement,
  mime: string,
  targetBytes: number,
  loInit = 0.05,
  hiInit = 0.98,
): Promise<Blob | null> {
  let lo = loInit
  let hi = hiInit
  let best: Blob | null = null
  for (let i = 0; i < 9; i++) {
    const mid = (lo + hi) / 2
    const candidate = await canvasToBlob(canvas, mime, mid)
    if (candidate.size <= targetBytes) {
      best = candidate
      lo = mid
    } else {
      hi = mid
    }
  }
  return best
}

async function fitCanvasUnderSize(
  masterCanvas: HTMLCanvasElement,
  preferredMime: string,
  hasTransparency: boolean,
  targetBytes: number,
): Promise<{ blob: Blob; width: number; height: number; note: string | null }> {
  const initialQuality = preferredMime === 'image/png' ? undefined : 0.96
  const direct = await canvasToBlob(masterCanvas, preferredMime, initialQuality)
  if (direct.size <= targetBytes) {
    return { blob: direct, width: masterCanvas.width, height: masterCanvas.height, note: null }
  }

  // Prefer lossy WebP first if PNG exceeded cap with transparency intact, otherwise JPEG / WebP.
  const firstFallbackMime = preferredMime === 'image/jpeg' ? 'image/jpeg' : hasTransparency ? 'image/webp' : preferredMime
  const firstWork = firstFallbackMime === 'image/jpeg' && hasTransparency ? canvasWithBg(masterCanvas, '#ffffff') : masterCanvas
  const tuned = await binarySearchQuality(firstWork, firstFallbackMime, targetBytes)
  if (tuned) {
    const note =
      firstFallbackMime === preferredMime
        ? 'Compressed quality to fit size cap'
        : `Encoded as ${firstFallbackMime === 'image/webp' ? 'WebP' : 'JPEG'} to fit size cap`
    return { blob: tuned, width: firstWork.width, height: firstWork.height, note }
  }

  // Fallback to JPEG if WebP binary search didn't shrink enough, then scale down proportionally.
  const scaleWork = hasTransparency && firstFallbackMime !== 'image/webp' ? canvasWithBg(masterCanvas, '#ffffff') : firstWork
  const scaleMime = firstFallbackMime === 'image/webp' ? 'image/webp' : 'image/jpeg'
  if (scaleMime === 'image/jpeg' && firstFallbackMime !== 'image/jpeg') {
    const jpgTuned = await binarySearchQuality(scaleWork, 'image/jpeg', targetBytes)
    if (jpgTuned) {
      return { blob: jpgTuned, width: scaleWork.width, height: scaleWork.height, note: 'Encoded as JPEG to fit size cap' }
    }
  }

  let current = scaleWork
  let lastBlob = direct
  for (let attempt = 0; attempt < 12; attempt++) {
    current = scaledCanvas(current, 0.85)
    lastBlob = await canvasToBlob(current, scaleMime, 0.78)
    if (lastBlob.size <= targetBytes) {
      return {
        blob: lastBlob,
        width: current.width,
        height: current.height,
        note: `Resized to ${current.width}×${current.height} to fit size cap`,
      }
    }
  }

  return {
    blob: lastBlob,
    width: current.width,
    height: current.height,
    note: 'Compressed as far as possible cleanly',
  }
}

export async function buildStripImage(items: StripItem[], opts: StripBuildOptions): Promise<StripBuildOutput> {
  if (items.length === 0) throw new Error('Add at least one image first')
  const incompleteBlock = items.find((it) => it.type === 'block' && it.cells.some((c) => !c))
  if (incompleteBlock) throw new Error('Fill all cells in your split blocks first')

  const dimItems: LayoutDimensionItem[] = items.map((item) =>
    item.type === 'block'
      ? {
          type: 'block',
          pattern: item.pattern,
          fit: item.fit ?? 'natural',
          cellDimensions: item.cells.map((c) => (c ? { width: c.width, height: c.height } : null)),
        }
      : { type: 'single', width: item.width, height: item.height },
  )

  const plan = computeStripLayout(dimItems, {
    sizing: opts.sizing,
    align: opts.align,
    gap: opts.gap,
  })

  const canvas = document.createElement('canvas')
  canvas.width = plan.canvasWidth
  canvas.height = plan.canvasHeight
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas unavailable')
  ctx.imageSmoothingQuality = 'high'

  const hasTransparency = opts.background === 'transparent'
  if (!hasTransparency) {
    ctx.fillStyle = opts.background
    ctx.fillRect(0, 0, canvas.width, canvas.height)
  }

  items.forEach((item, idx) => {
    const slot = plan.slots[idx]
    if (!slot) return
    if (item.type === 'block') {
      const dims = item.cells.map((c) => (c ? { width: c.width, height: c.height } : null))
      const fit: StripBlockFit = item.fit ?? 'natural'
      const rects = getBlockCellRects(item.pattern, dims, slot.w, slot.h, fit)
      rects.forEach(([rx, ry, rw, rh], cellIdx) => {
        const cell = item.cells[cellIdx]
        if (!cell) return
        const crop = computeCoverCrop(cell.width, cell.height, rw, rh, 0.18)
        ctx.drawImage(cell.img, crop.sx, crop.sy, crop.sw, crop.sh, slot.x + rx, slot.y + ry, rw, rh)
      })
    } else {
      ctx.drawImage(item.img, slot.x, slot.y, slot.w, slot.h)
    }
  })

  const preferredMime = opts.format === 'jpeg' ? 'image/jpeg' : opts.format === 'png' ? 'image/png' : 'image/webp'
  const targetBytes = Math.max(0.1, Number(opts.maxSizeMb) || 10) * 1024 * 1024

  let finalBlob: Blob
  let outW = canvas.width
  let outH = canvas.height
  let note: string | null =
    plan.clampedScale < 1 ? `Scaled proportionally to ${canvas.width}×${canvas.height} browser limit` : null

  if (opts.limitSize) {
    opts.onStatus?.('Optimizing to fit size cap…')
    const fitted = await fitCanvasUnderSize(canvas, preferredMime, hasTransparency, targetBytes)
    finalBlob = fitted.blob
    outW = fitted.width
    outH = fitted.height
    if (fitted.note) note = note ? `${note}; ${fitted.note.toLowerCase()}` : fitted.note
  } else {
    finalBlob = await canvasToBlob(canvas, preferredMime, preferredMime === 'image/png' ? undefined : 0.96)
  }

  const outMime = finalBlob.type || preferredMime
  const ext: 'webp' | 'png' | 'jpg' = outMime === 'image/png' ? 'png' : outMime === 'image/jpeg' ? 'jpg' : 'webp'
  const dataUrl = await blobToDataUrl(finalBlob)

  return {
    blob: finalBlob,
    dataUrl,
    mimeType: outMime,
    ext,
    width: outW,
    height: outH,
    bytes: finalBlob.size,
    note,
  }
}
