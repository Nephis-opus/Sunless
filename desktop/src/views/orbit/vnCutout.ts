import { desk } from '../../lib/desk'

export interface CutoutModelStatus {
  ready: boolean
  downloading: boolean
  progress: number
  modelUrl: string
  sizeBytes: number
}

export interface CutoutResult {
  status: 'ready' | 'passthrough' | 'needs_model' | 'error'
  url: string
  error?: string
}

interface WorkerResponse {
  id: number
  ok: boolean
  dataUrl?: string
  alreadyTransparent?: boolean
  noSubject?: boolean
  provider?: string
  error?: string
}

const memCache = new Map<string, { status: 'ready' | 'passthrough'; url: string }>()
const inflight = new Map<string, Promise<CutoutResult>>()

let workerInst: Worker | null = null
let workerChain: Promise<void> = Promise.resolve()
let nextJobId = 1

function getWorker(): Worker {
  if (!workerInst) {
    workerInst = new Worker(new URL('./vnCutoutWorker.ts', import.meta.url), { type: 'module' })
  }
  return workerInst
}

function runWorkerJob(payload: { dataUrl: string; modelUrl: string; wasmBaseUrl: string }): Promise<WorkerResponse> {
  const jobId = nextJobId++
  const run = () =>
    new Promise<WorkerResponse>((resolve) => {
      const w = getWorker()
      const onMsg = (ev: MessageEvent<WorkerResponse>) => {
        if (!ev.data || ev.data.id !== jobId) return
        cleanup()
        resolve(ev.data)
      }
      const onErr = (ev: ErrorEvent) => {
        cleanup()
        try {
          workerInst?.terminate()
        } catch {}
        workerInst = null
        resolve({ id: jobId, ok: false, error: ev.message || 'Cutout worker crashed' })
      }
      const cleanup = () => {
        w.removeEventListener('message', onMsg)
        w.removeEventListener('error', onErr)
      }
      w.addEventListener('message', onMsg)
      w.addEventListener('error', onErr)
      w.postMessage({ id: jobId, ...payload })
    })

  // Serialize inference jobs one-by-one so GPU/WASM memory stays lean
  const chained = workerChain.then(run, run)
  workerChain = chained.then(
    () => undefined,
    () => undefined,
  )
  return chained
}

export async function getCutoutModelStatus(): Promise<CutoutModelStatus> {
  try {
    const res = (await desk.call('orbit:vn:cutout:modelStatus')) as CutoutModelStatus | null
    if (res && typeof res.ready === 'boolean') return res
  } catch {}
  return {
    ready: false,
    downloading: false,
    progress: 0,
    modelUrl: 'bio-asset://model/isnet-anime.onnx',
    sizeBytes: 0,
  }
}

export function subscribeCutoutProgress(
  cb: (info: { progress: number; downloadedBytes: number; totalBytes: number }) => void,
): () => void {
  return desk.on('orbit:vn:cutout-progress', (val) => {
    if (val && typeof val.progress === 'number') {
      cb({
        progress: val.progress,
        downloadedBytes: Number(val.downloadedBytes || 0),
        totalBytes: Number(val.totalBytes || 0),
      })
    }
  })
}

export async function downloadCutoutModel(
  onProgress?: (pct: number) => void,
): Promise<{ ok: boolean; modelUrl?: string; error?: string }> {
  const unsub = onProgress ? subscribeCutoutProgress((info) => onProgress(info.progress)) : null
  try {
    const res = (await desk.call('orbit:vn:cutout:ensureModel')) as {
      ok?: boolean
      modelUrl?: string
      error?: string
    } | null
    return { ok: Boolean(res?.ok), modelUrl: res?.modelUrl, error: res?.error }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Model download failed' }
  } finally {
    unsub?.()
  }
}

export async function checkCutoutCache(srcUrl: string): Promise<string | null> {
  const clean = srcUrl.trim()
  if (!clean) return null
  const mem = memCache.get(clean)
  if (mem) return mem.url
  if (clean.includes('vn_cut_')) return clean
  try {
    const res = (await desk.call('orbit:vn:cutout:checkCache', clean)) as { hit?: boolean; url?: string } | null
    if (res?.hit && res.url) {
      memCache.set(clean, { status: 'ready', url: res.url })
      return res.url
    }
  } catch {}
  return null
}

export async function requestCutout(
  srcUrl: string,
  opts?: { autoDownload?: boolean; onDownloadProgress?: (pct: number) => void },
): Promise<CutoutResult> {
  const clean = srcUrl.trim()
  if (!clean) return { status: 'error', url: clean, error: 'Empty image URL' }

  const mem = memCache.get(clean)
  if (mem) return { status: mem.status, url: mem.url }
  if (clean.includes('vn_cut_')) return { status: 'ready', url: clean }

  const pending = inflight.get(clean)
  if (pending) return pending

  const job = (async (): Promise<CutoutResult> => {
    try {
      // 1. Check permanent disk cache first (0ms hit)
      const cached = await checkCutoutCache(clean)
      if (cached) return { status: 'ready', url: cached }

      // 2. Check model readiness
      let status = await getCutoutModelStatus()
      if (!status.ready) {
        if (!opts?.autoDownload) {
          return { status: 'needs_model', url: clean }
        }
        const dl = await downloadCutoutModel(opts.onDownloadProgress)
        if (!dl.ok) {
          return { status: 'error', url: clean, error: dl.error || 'Model download failed' }
        }
        status = await getCutoutModelStatus()
        if (!status.ready) {
          return { status: 'error', url: clean, error: 'Model file not ready after download' }
        }
      }

      // 3. Fetch image bytes via Electron main process (avoids cross-origin canvas tainting)
      const fetched = (await desk.call('orbit:vn:cutout:fetchImage', clean)) as {
        ok?: boolean
        dataUrl?: string
        error?: string
      } | null
      if (!fetched?.ok || !fetched.dataUrl) {
        return { status: 'error', url: clean, error: fetched?.error || 'Could not load source image' }
      }

      // 4. Run ISNet-Anime + soft matte + 5-pass color decontamination off main thread
      const workerRes = await runWorkerJob({
        dataUrl: fetched.dataUrl,
        modelUrl: status.modelUrl,
        wasmBaseUrl: 'bio-asset://ort/',
      })
      if (!workerRes.ok) {
        return { status: 'error', url: clean, error: workerRes.error || 'Cutout failed' }
      }
      if (workerRes.alreadyTransparent || workerRes.noSubject || !workerRes.dataUrl) {
        memCache.set(clean, { status: 'passthrough', url: clean })
        return { status: 'passthrough', url: clean }
      }

      // 5. Persist transparent WebP to permanent local cache
      const saved = (await desk.call('orbit:vn:cutout:saveCache', {
        srcUrl: clean,
        dataUrl: workerRes.dataUrl,
      })) as { ok?: boolean; url?: string; error?: string } | null
      if (saved?.ok && saved.url) {
        memCache.set(clean, { status: 'ready', url: saved.url })
        return { status: 'ready', url: saved.url }
      }
      memCache.set(clean, { status: 'ready', url: workerRes.dataUrl })
      return { status: 'ready', url: workerRes.dataUrl }
    } catch (err) {
      return { status: 'error', url: clean, error: err instanceof Error ? err.message : 'Cutout failed' }
    } finally {
      inflight.delete(clean)
    }
  })()

  inflight.set(clean, job)
  return job
}
