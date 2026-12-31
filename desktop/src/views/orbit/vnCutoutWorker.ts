/// <reference lib="webworker" />

import * as ort from 'onnxruntime-web'
import {
  ISNET_SIDE,
  buildIsnetInputTensor,
  isAlreadyTransparent,
  refineAndDecontaminate,
  stretchIsnetProbabilities,
} from '../../../shared/cutoutMatte'

interface CutoutJobRequest {
  id: number
  dataUrl: string
  modelUrl: string
  wasmBaseUrl?: string
}

interface CutoutJobResponse {
  id: number
  ok: boolean
  dataUrl?: string
  alreadyTransparent?: boolean
  noSubject?: boolean
  provider?: string
  error?: string
}

let cachedSession: ort.InferenceSession | null = null
let cachedModelUrl = ''
let activeProvider = 'wasm'

async function getSession(modelUrl: string, wasmBaseUrl?: string): Promise<ort.InferenceSession> {
  if (cachedSession && cachedModelUrl === modelUrl) return cachedSession

  ort.env.wasm.wasmPaths = wasmBaseUrl || 'bio-asset://ort/'
  ort.env.wasm.numThreads = 1
  ort.env.wasm.simd = true

  const res = await fetch(modelUrl)
  if (!res.ok) throw new Error(`Failed to load ISNet-Anime model (HTTP ${res.status})`)
  const modelBytes = new Uint8Array(await res.arrayBuffer())

  try {
    cachedSession = await ort.InferenceSession.create(modelBytes, {
      executionProviders: ['webgpu', 'wasm'],
      graphOptimizationLevel: 'all',
    })
    activeProvider = 'webgpu/wasm'
  } catch {
    cachedSession = await ort.InferenceSession.create(modelBytes, {
      executionProviders: ['wasm'],
      graphOptimizationLevel: 'all',
    })
    activeProvider = 'wasm'
  }

  cachedModelUrl = modelUrl
  return cachedSession
}

async function blobToDataUrl(blob: Blob): Promise<string> {
  const buf = new Uint8Array(await blob.arrayBuffer())
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < buf.length; i += chunk) {
    binary += String.fromCharCode(...buf.subarray(i, i + chunk))
  }
  return `data:${blob.type || 'image/webp'};base64,${btoa(binary)}`
}

async function runCutout(req: CutoutJobRequest): Promise<CutoutJobResponse> {
  const imgRes = await fetch(req.dataUrl)
  if (!imgRes.ok) throw new Error('Failed to decode source image')
  const imgBlob = await imgRes.blob()
  const bitmap = await createImageBitmap(imgBlob)

  try {
    const MAX_SIDE = 1536
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height))
    const outW = Math.max(1, Math.round(bitmap.width * scale))
    const outH = Math.max(1, Math.round(bitmap.height * scale))

    // 1. Draw full-resolution source onto OffscreenCanvas
    const srcCanvas = new OffscreenCanvas(outW, outH)
    const srcCtx = srcCanvas.getContext('2d', { willReadFrequently: true })
    if (!srcCtx) throw new Error('OffscreenCanvas 2D unavailable')
    srcCtx.imageSmoothingEnabled = true
    srcCtx.imageSmoothingQuality = 'high'
    srcCtx.drawImage(bitmap, 0, 0, outW, outH)
    const srcData = srcCtx.getImageData(0, 0, outW, outH)

    // 2. Skip already-transparent PNGs/WebPs in <5ms
    if (isAlreadyTransparent(srcData.data, outW, outH)) {
      return { id: req.id, ok: true, alreadyTransparent: true }
    }

    // 3. Resize to 1024x1024 for ISNet-Anime
    const inCanvas = new OffscreenCanvas(ISNET_SIDE, ISNET_SIDE)
    const inCtx = inCanvas.getContext('2d', { willReadFrequently: true })
    if (!inCtx) throw new Error('OffscreenCanvas 2D unavailable')
    inCtx.imageSmoothingEnabled = true
    inCtx.imageSmoothingQuality = 'high'
    inCtx.drawImage(bitmap, 0, 0, ISNET_SIDE, ISNET_SIDE)
    const inRgba = inCtx.getImageData(0, 0, ISNET_SIDE, ISNET_SIDE).data

    const inputFloat = buildIsnetInputTensor(inRgba, ISNET_SIDE)
    const session = await getSession(req.modelUrl, req.wasmBaseUrl)
    const inputName = session.inputNames[0]
    const outputName = session.outputNames[0]
    const tensor = new ort.Tensor('float32', inputFloat, [1, 3, ISNET_SIDE, ISNET_SIDE])

    const results = await session.run({ [inputName]: tensor })
    const outTensor = results[outputName]
    const rawOut = outTensor.data as Float32Array

    // 4. Stretch continuous probabilities (no binary threshold!)
    const mask1024 = stretchIsnetProbabilities(rawOut, ISNET_SIDE)
    if (!mask1024) {
      return { id: req.id, ok: true, noSubject: true }
    }

    // 5. Upscale continuous matte cleanly using opaque RGB (avoids premultiplied alpha quantization)
    const mCanvas = new OffscreenCanvas(ISNET_SIDE, ISNET_SIDE)
    const mCtx = mCanvas.getContext('2d', { willReadFrequently: true })!
    const mImg = mCtx.createImageData(ISNET_SIDE, ISNET_SIDE)
    const md = mImg.data
    for (let i = 0; i < mask1024.length; i++) {
      const v = mask1024[i]
      const o = i * 4
      md[o] = v
      md[o + 1] = v
      md[o + 2] = v
      md[o + 3] = 255
    }
    mCtx.putImageData(mImg, 0, 0)

    const upCanvas = new OffscreenCanvas(outW, outH)
    const upCtx = upCanvas.getContext('2d', { willReadFrequently: true })!
    upCtx.imageSmoothingEnabled = true
    upCtx.imageSmoothingQuality = 'high'
    upCtx.drawImage(mCanvas, 0, 0, outW, outH)
    const upRgba = upCtx.getImageData(0, 0, outW, outH).data
    const upscaledAlpha = new Uint8ClampedArray(outW * outH)
    for (let i = 0; i < upscaledAlpha.length; i++) {
      upscaledAlpha[i] = upRgba[i * 4]
    }

    // 6. Soft matte refinement + 5-pass weighted foreground RGB diffusion (zero sky halo!)
    const finalRgba = refineAndDecontaminate(srcData.data, upscaledAlpha, outW, outH, 5)
    const outCanvas = new OffscreenCanvas(outW, outH)
    const outCtx = outCanvas.getContext('2d')!
    const outImg = new ImageData(new Uint8ClampedArray(finalRgba), outW, outH)
    outCtx.putImageData(outImg, 0, 0)

    let outBlob: Blob
    try {
      outBlob = await outCanvas.convertToBlob({ type: 'image/webp', quality: 0.94 })
      if (outBlob.type !== 'image/webp') {
        outBlob = await outCanvas.convertToBlob({ type: 'image/png' })
      }
    } catch {
      outBlob = await outCanvas.convertToBlob({ type: 'image/png' })
    }

    const outDataUrl = await blobToDataUrl(outBlob)
    return { id: req.id, ok: true, dataUrl: outDataUrl, provider: activeProvider }
  } finally {
    bitmap.close()
  }
}

self.onmessage = async (ev: MessageEvent<CutoutJobRequest>) => {
  const req = ev.data
  if (!req || typeof req.id !== 'number') return
  try {
    const res = await runCutout(req)
    self.postMessage(res)
  } catch (err) {
    const resp: CutoutJobResponse = {
      id: req.id,
      ok: false,
      error: err instanceof Error ? err.message : 'Cutout inference failed',
    }
    self.postMessage(resp)
  }
}
