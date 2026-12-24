import { readFileSync, writeFileSync } from 'node:fs'
import { basename, extname } from 'node:path'
import { isAnimatedWebpBytes, isGifBytes } from '../shared/orbit'

type NativeImageLike = {
  isEmpty(): boolean
  getSize(): { width: number; height: number }
  resize(opts: { width?: number; height?: number; quality?: 'good' | 'better' | 'best' }): NativeImageLike
  crop(rect: { x: number; y: number; width: number; height: number }): NativeImageLike
  toJPEG(quality: number): Buffer
  toPNG(): Buffer
}

type NativeImageApi = {
  createFromBuffer(buffer: Buffer): NativeImageLike
}

let cachedNativeImage: NativeImageApi | null | undefined

function loadNativeImage(): NativeImageApi | null {
  if (cachedNativeImage !== undefined) return cachedNativeImage
  try {
    // Dynamic require keeps pure Node test harnesses working without Electron runtime.
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const electron = require('electron') as { nativeImage?: NativeImageApi }
    cachedNativeImage = electron?.nativeImage ?? null
  } catch {
    cachedNativeImage = null
  }
  return cachedNativeImage
}

export function getImageDimensions(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 16) return null
  // PNG: 8-byte signature + IHDR chunk (width at 16..19, height at 20..23)
  if (buf.length >= 24 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    const width = buf.readUInt32BE(16)
    const height = buf.readUInt32BE(20)
    if (width > 0 && height > 0) return { width, height }
  }
  // JPEG: scan SOF0/SOF1/SOF2 markers
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) {
        i++
        continue
      }
      const marker = buf[i + 1]
      if (marker === 0xd9 || marker === 0xda) break
      const len = buf.readUInt16BE(i + 2)
      if (len < 2) break
      if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
        const height = buf.readUInt16BE(i + 5)
        const width = buf.readUInt16BE(i + 7)
        if (width > 0 && height > 0) return { width, height }
      }
      i += 2 + len
    }
  }
  // WebP: RIFF....WEBP + VP8X / VP8 / VP8L
  if (buf.length >= 30 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
    const chunk = buf.toString('ascii', 12, 16)
    if (chunk === 'VP8X' && buf.length >= 30) {
      const width = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16))
      const height = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16))
      if (width > 0 && height > 0) return { width, height }
    } else if (chunk === 'VP8 ' && buf.length >= 30) {
      const width = buf.readUInt16LE(26) & 0x3fff
      const height = buf.readUInt16LE(28) & 0x3fff
      if (width > 0 && height > 0) return { width, height }
    } else if (chunk === 'VP8L' && buf.length >= 25) {
      const bits = buf.readUInt32LE(21)
      const width = (bits & 0x3fff) + 1
      const height = ((bits >> 14) & 0x3fff) + 1
      if (width > 0 && height > 0) return { width, height }
    }
  }
  const ni = loadNativeImage()
  if (ni) {
    try {
      const img = ni.createFromBuffer(buf)
      if (!img.isEmpty()) {
        const size = img.getSize()
        if (size.width > 0 && size.height > 0) return size
      }
    } catch {}
  }
  return null
}

/**
 * Downscales & JPEG-compresses an image buffer for LLM vision tool results so
 * multi-step tool loops never re-upload multi-megabyte raw PNG base64 payloads.
 */
export function toVisionThumbnail(
  buf: Buffer,
  fallbackMime: string,
  maxDim = 768,
): { data: string; mime: string } {
  const ni = loadNativeImage()
  if (ni) {
    try {
      let img = ni.createFromBuffer(buf)
      if (!img.isEmpty()) {
        const { width, height } = img.getSize()
        if (width > maxDim || height > maxDim) {
          img = width >= height
            ? img.resize({ width: maxDim, quality: 'good' })
            : img.resize({ height: maxDim, quality: 'good' })
        }
        const jpg = img.toJPEG(80)
        if (jpg.length > 0 && jpg.length < buf.length) {
          return { data: jpg.toString('base64'), mime: 'image/jpeg' }
        }
      }
    } catch {}
  }
  return { data: buf.toString('base64'), mime: fallbackMime }
}

/**
 * Deterministically center-crops an image file on disk to an exact aspect ratio
 * (e.g. 3:4 for character card avatars) using Electron nativeImage.
 */
export function cropImageToAspect(
  filePath: string,
  aspectW: number,
  aspectH: number,
): { width: number; height: number; cropped: boolean } | null {
  const buf = readFileSync(filePath)
  const dims = getImageDimensions(buf)
  const ni = loadNativeImage()
  if (!ni) return dims ? { ...dims, cropped: false } : null
  try {
    const img = ni.createFromBuffer(buf)
    if (img.isEmpty()) return dims ? { ...dims, cropped: false } : null
    const { width, height } = img.getSize()
    if (width <= 0 || height <= 0) return null
    const targetRatio = aspectW / aspectH
    const currentRatio = width / height
    if (Math.abs(currentRatio - targetRatio) < 0.008) {
      return { width, height, cropped: false }
    }
    let cropW = width
    let cropH = height
    if (currentRatio > targetRatio) {
      cropW = Math.max(2, Math.floor(height * targetRatio))
      if (cropW % 2 === 1 && cropW > 2) cropW -= 1
    } else {
      cropH = Math.max(2, Math.floor(width / targetRatio))
      if (cropH % 2 === 1 && cropH > 2) cropH -= 1
    }
    const x = Math.max(0, Math.floor((width - cropW) / 2))
    // Slight upper-center bias (35% from top) preserves heads/faces in portraits.
    const y = Math.max(0, Math.floor((height - cropH) * 0.35))
    const cropped = img.crop({ x, y, width: cropW, height: cropH })
    const ext = extname(filePath).toLowerCase()
    const out = ext === '.jpg' || ext === '.jpeg' ? cropped.toJPEG(92) : cropped.toPNG()
    if (out.length > 0) {
      writeFileSync(filePath, out)
      return { width: cropW, height: cropH, cropped: true }
    }
    return { width, height, cropped: false }
  } catch {
    return dims ? { ...dims, cropped: false } : null
  }
}

/**
 * Optimizes oversized local images before uploading to JanitorAI image storage
 * so 2MB+ PNGs succeed cleanly on the first request without agent retry loops.
 */
export function optimizeImageForUpload(
  buf: Buffer,
  filename: string,
  mimeType: string,
  maxBytes = 1_400_000,
): { base64: string; filename: string; mimeType: string } {
  const normalizedMime = String(mimeType ?? '').split(';')[0].trim().toLowerCase()
  const gif = normalizedMime === 'image/gif' || isGifBytes(buf)
  const animatedWebp = isAnimatedWebpBytes(buf)
  if (gif || animatedWebp) {
    // Preserve animated containers raw up to JanitorAI's 10 MB limit instead of flattening frame 0 to JPEG.
    if (buf.length > 10 * 1024 * 1024) {
      throw new Error('Animated image must be under 10 MB')
    }
    return {
      base64: buf.toString('base64'),
      filename,
      mimeType: gif ? 'image/gif' : 'image/webp',
    }
  }
  if (buf.length <= maxBytes) {
    return { base64: buf.toString('base64'), filename, mimeType }
  }
  const ni = loadNativeImage()
  if (ni) {
    try {
      let img = ni.createFromBuffer(buf)
      if (!img.isEmpty()) {
        const { width, height } = img.getSize()
        const maxDim = 1600
        if (width > maxDim || height > maxDim) {
          img = width >= height
            ? img.resize({ width: maxDim, quality: 'better' })
            : img.resize({ height: maxDim, quality: 'better' })
        }
        let jpg = img.toJPEG(90)
        if (jpg.length > maxBytes) jpg = img.toJPEG(82)
        if (jpg.length > 0 && jpg.length < buf.length) {
          const stem = basename(filename, extname(filename)) || 'image'
          return {
            base64: jpg.toString('base64'),
            filename: `${stem}.jpg`,
            mimeType: 'image/jpeg',
          }
        }
      }
    } catch {}
  }
  return { base64: buf.toString('base64'), filename, mimeType }
}
