/**
 * Pure alpha-matte & foreground color decontamination math for local ISNet-Anime
 * background removal (matching rembg's `isnet-anime` preprocessing & eliminating
 * jagged edges and bright sky/studio fringe halos).
 */

export const ISNET_SIDE = 1024

/**
 * Detect images that are already transparent cutouts (e.g. creator-uploaded PNG sprites).
 * Samples the outer 2px border perimeter; if >= 8% of border pixels have alpha < 200,
 * we skip segmentation in <5ms so creator alpha channels stay untouched.
 */
export function isAlreadyTransparent(rgba: Uint8ClampedArray, width: number, height: number): boolean {
  if (width <= 0 || height <= 0 || rgba.length < width * height * 4) return false
  let sampled = 0
  let transparent = 0
  const strideX = Math.max(1, Math.floor(width / 256))
  const strideY = Math.max(1, Math.floor(height / 256))

  const checkPixel = (x: number, y: number) => {
    const a = rgba[(y * width + x) * 4 + 3]
    sampled++
    if (a < 200) transparent++
  }

  const topRows = Math.min(2, height)
  const botStart = Math.max(topRows, height - 2)
  for (let y = 0; y < topRows; y++) {
    for (let x = 0; x < width; x += strideX) checkPixel(x, y)
  }
  for (let y = botStart; y < height; y++) {
    for (let x = 0; x < width; x += strideX) checkPixel(x, y)
  }

  const leftCols = Math.min(2, width)
  const rightStart = Math.max(leftCols, width - 2)
  for (let y = topRows; y < botStart; y += strideY) {
    for (let x = 0; x < leftCols; x++) checkPixel(x, y)
    for (let x = rightStart; x < width; x++) checkPixel(x, y)
  }

  return sampled > 0 && transparent / sampled >= 0.08
}

/**
 * Exact `rembg` `dis_anime` (`isnet-anime.onnx`) input preprocessing:
 * - `[1, 3, 1024, 1024]` Float32 NCHW tensor
 * - `maxPix = max(RGB)` (clamped >= 1e-6)
 * - R: `r / maxPix - 0.485`
 * - G: `g / maxPix - 0.456`
 * - B: `b / maxPix - 0.406`
 * (`std = (1, 1, 1)`)
 */
export function buildIsnetInputTensor(rgba: Uint8ClampedArray, side: number = ISNET_SIDE): Float32Array {
  const area = side * side
  const out = new Float32Array(3 * area)
  let maxVal = 0
  for (let i = 0; i < area; i++) {
    const o = i * 4
    const r = rgba[o]
    const g = rgba[o + 1]
    const b = rgba[o + 2]
    if (r > maxVal) maxVal = r
    if (g > maxVal) maxVal = g
    if (b > maxVal) maxVal = b
  }
  const invMax = 1 / Math.max(maxVal, 1e-6)
  const gOff = area
  const bOff = area * 2
  for (let i = 0; i < area; i++) {
    const o = i * 4
    out[i] = rgba[o] * invMax - 0.485
    out[gOff + i] = rgba[o + 1] * invMax - 0.456
    out[bOff + i] = rgba[o + 2] * invMax - 0.406
  }
  return out
}

/**
 * Exact `rembg` `stretch_probabilities` on channel 0 of ISNet output.
 * Returns `null` when no foreground subject is detected (`min >= 0 && max < 0.1`).
 */
export function stretchIsnetProbabilities(raw: Float32Array, side: number = ISNET_SIDE): Uint8ClampedArray | null {
  const area = side * side
  if (raw.length < area) return null
  let min = Infinity
  let max = -Infinity
  for (let i = 0; i < area; i++) {
    const v = raw[i]
    if (!Number.isFinite(v)) continue
    if (v < min) min = v
    if (v > max) max = v
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) return null
  if (min >= 0 && max < 0.1) return null

  const out = new Uint8ClampedArray(area)
  const span = max - min
  if (span <= 1e-8) {
    const clamped = Math.max(0, Math.min(1, max))
    out.fill(Math.round(clamped * 255))
    return out
  }
  const invSpan = 1 / span
  for (let i = 0; i < area; i++) {
    const v = raw[i]
    const norm = Number.isFinite(v) ? (v - min) * invSpan : 0
    const clamped = norm < 0 ? 0 : norm > 1 ? 1 : norm
    out[i] = Math.round(clamped * 255)
  }
  return out
}

/**
 * Refines an upscaled continuous alpha matte and applies 5-pass weighted foreground
 * RGB diffusion (color decontamination) to semi-transparent edge pixels (`1 <= a < 232`).
 *
 * Eliminates both:
 * - jagged binary stair-stepping (keeps silky continuous alpha)
 * - bright sky / white studio halo fringes around dark hair, eyelashes, and fur
 * - GPU bilinear dark/bright border bleed (zeroes RGB of `alpha === 0` pixels)
 */
export function refineAndDecontaminate(
  srcRgba: Uint8ClampedArray,
  alphaMask: Uint8ClampedArray,
  width: number,
  height: number,
  diffusionPasses = 5,
): Uint8ClampedArray {
  const n = width * height
  const out = new Uint8ClampedArray(n * 4)
  const refinedAlpha = new Uint8ClampedArray(n)

  // Step 1: Continuous soft-matte curve (suppress faint haze <= 10, lock interior >= 246)
  for (let i = 0; i < n; i++) {
    const rawA = alphaMask[i]
    let a: number
    if (rawA <= 10) {
      a = 0
    } else if (rawA >= 246) {
      a = 255
    } else {
      const t = (rawA - 10) / 236
      const smooth = t * t * (3 - 2 * t)
      a = Math.round((0.68 * t + 0.32 * smooth) * 255)
    }
    // Preserve any existing transparency from source image if lower
    const srcA = srcRgba[i * 4 + 3]
    refinedAlpha[i] = srcA < a ? srcA : a
  }

  // Step 2: Initialize trusted foreground RGB field from opaque interior pixels (alpha >= 232)
  const fgR = new Float32Array(n)
  const fgG = new Float32Array(n)
  const fgB = new Float32Array(n)
  const conf = new Float32Array(n)

  const nextR = new Float32Array(n)
  const nextG = new Float32Array(n)
  const nextB = new Float32Array(n)
  const nextConf = new Float32Array(n)

  for (let i = 0; i < n; i++) {
    const a = refinedAlpha[i]
    if (a >= 232) {
      const o = i * 4
      fgR[i] = srcRgba[o]
      fgG[i] = srcRgba[o + 1]
      fgB[i] = srcRgba[o + 2]
      conf[i] = 1
    }
  }

  // Step 3: Multi-pass 3x3 weighted foreground RGB diffusion into semi-transparent boundary band
  const dx = [-1, 0, 1, -1, 1, -1, 0, 1]
  const dy = [-1, -1, -1, 0, 0, 1, 1, 1]
  const dw = [1, 2, 1, 2, 2, 1, 2, 1]

  for (let pass = 0; pass < diffusionPasses; pass++) {
    nextR.set(fgR)
    nextG.set(fgG)
    nextB.set(fgB)
    nextConf.set(conf)

    for (let y = 0; y < height; y++) {
      const rowOff = y * width
      for (let x = 0; x < width; x++) {
        const idx = rowOff + x
        const a = refinedAlpha[idx]
        if (a === 0 || conf[idx] >= 0.99) continue

        let sumW = 0
        let sumR = 0
        let sumG = 0
        let sumB = 0
        let maxNeighborConf = 0

        for (let k = 0; k < 8; k++) {
          const nx = x + dx[k]
          const ny = y + dy[k]
          if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue
          const nIdx = ny * width + nx
          const nc = conf[nIdx]
          if (nc <= 0) continue
          const w = dw[k] * nc
          sumW += w
          sumR += fgR[nIdx] * w
          sumG += fgG[nIdx] * w
          sumB += fgB[nIdx] * w
          if (nc > maxNeighborConf) maxNeighborConf = nc
        }

        if (sumW > 0) {
          nextR[idx] = sumR / sumW
          nextG[idx] = sumG / sumW
          nextB[idx] = sumB / sumW
          nextConf[idx] = Math.min(0.95, maxNeighborConf * 0.92)
        }
      }
    }

    fgR.set(nextR)
    fgG.set(nextG)
    fgB.set(nextB)
    conf.set(nextConf)
  }

  // Step 4: Compose final RGBA — pure foreground interior, decontaminated soft edges, zeroed empty pixels
  for (let i = 0; i < n; i++) {
    const a = refinedAlpha[i]
    const o = i * 4
    if (a === 0) {
      out[o] = 0
      out[o + 1] = 0
      out[o + 2] = 0
      out[o + 3] = 0
      continue
    }
    if (a >= 232 || conf[i] <= 0) {
      out[o] = srcRgba[o]
      out[o + 1] = srcRgba[o + 1]
      out[o + 2] = srcRgba[o + 2]
      out[o + 3] = a
      continue
    }
    // Stronger color replacement on outer wispy edges, smooth blend near solid boundary
    const t = (a - 1) / 231
    const replaceWeight = Math.min(1, (1 - t * 0.35) * Math.min(1, conf[i] * 1.15))
    const keepWeight = 1 - replaceWeight
    out[o] = Math.round(fgR[i] * replaceWeight + srcRgba[o] * keepWeight)
    out[o + 1] = Math.round(fgG[i] * replaceWeight + srcRgba[o + 1] * keepWeight)
    out[o + 2] = Math.round(fgB[i] * replaceWeight + srcRgba[o + 2] * keepWeight)
    out[o + 3] = a
  }

  return out
}
