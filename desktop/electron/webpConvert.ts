import { spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, extname, join } from 'node:path'
import { isAnimatedWebpBytes } from '../shared/orbit'

export const WEBP_TARGET_MAX_BYTES = 10_000_000
export const JANITOR_MAX_IMAGE_BYTES = 10 * 1024 * 1024

export interface VideoProbeMeta {
  width: number
  height: number
  fps: number
  durationSec: number
}

export interface WebpPassPreset {
  maxDim: number
  maxFps: number
  quality: number
  compression: number
  denoise: string
}

export interface WebpConvertProgress {
  jobId: string
  phase: 'probing' | 'encoding' | 'optimizing' | 'done' | 'cancelled' | 'error'
  pass: number
  totalPasses: number
  pct: number
  message: string
  bytes?: number
}

export interface WebpConvertRequest {
  jobId: string
  inputPath?: string
  inputBase64?: string
  inputName?: string
  outputDir: string
}

export interface WebpConvertResult {
  ok: boolean
  cancelled?: boolean
  outputPath?: string
  filename?: string
  bytes?: number
  width?: number
  height?: number
  fps?: number
  frames?: number
  quality?: number
  previewDataUrl?: string
  error?: string
}

const WEBP_PASS_LADDER: readonly WebpPassPreset[] = [
  { maxDim: 1080, maxFps: 24, quality: 75, compression: 5, denoise: '1.0:1.0:2.5:2.5' },
  { maxDim: 900, maxFps: 20, quality: 70, compression: 6, denoise: '1.2:1.2:3.0:3.0' },
  { maxDim: 768, maxFps: 16, quality: 60, compression: 6, denoise: '1.5:1.5:3.5:3.5' },
  { maxDim: 640, maxFps: 12, quality: 50, compression: 6, denoise: '1.8:1.8:4.0:4.0' },
]

interface ActiveJob {
  proc: ChildProcess | null
  cancelled: boolean
}

const activeJobs = new Map<string, ActiveJob>()

function resolveMediaBinary(bin: 'ffmpeg' | 'ffprobe'): string | null {
  const candidates =
    process.platform === 'win32'
      ? [bin, `${bin}.exe`]
      : [bin, `/usr/bin/${bin}`, `/opt/homebrew/bin/${bin}`, `/usr/local/bin/${bin}`]

  for (const candidate of candidates) {
    if (candidate.includes('/') && existsSync(candidate)) return candidate
  }
  return candidates[0]
}

export function selectWebpLadder(): readonly WebpPassPreset[] {
  return WEBP_PASS_LADDER
}

export function buildWebpFilterChain(meta: VideoProbeMeta, preset: WebpPassPreset): { vf: string; targetFps: number } {
  const filters: string[] = []
  const srcFps = meta.fps > 0 ? meta.fps : preset.maxFps
  const targetFps = Math.min(srcFps, preset.maxFps)
  if (meta.fps <= 0 || srcFps > preset.maxFps + 0.01) {
    filters.push(`fps=${Number(targetFps.toFixed(2))}`)
  }

  const maxSrcDim = Math.max(meta.width || 0, meta.height || 0)
  const needsScale = maxSrcDim === 0 || maxSrcDim > preset.maxDim || meta.width % 2 !== 0 || meta.height % 2 !== 0
  if (needsScale) {
    filters.push(
      `scale='min(${preset.maxDim},iw)':'min(${preset.maxDim},ih)':force_original_aspect_ratio=decrease:force_divisible_by=2:flags=lanczos`,
    )
  }

  filters.push(`hqdn3d=${preset.denoise}`)
  return { vf: filters.join(','), targetFps: Math.round(targetFps * 100) / 100 }
}

export function findAvailableOutputPath(
  outputDir: string,
  sourceName: string,
  targetExt = '.webp',
): { path: string; filename: string } {
  const normExt = targetExt.startsWith('.') ? targetExt : `.${targetExt}`
  const rawStem = basename(sourceName || 'animated', extname(sourceName || 'animated'))
  const cleanStem = rawStem.replace(/[<>:"/\\|?*\x00-\x1f]+/g, '_').replace(/^\.+/, '').trim() || 'animated'
  let candidate = `${cleanStem}${normExt}`
  let full = join(outputDir, candidate)
  let n = 2
  while (existsSync(full) && n < 1000) {
    candidate = `${cleanStem}-${n}${normExt}`
    full = join(outputDir, candidate)
    n++
  }
  return { path: full, filename: candidate }
}

export function saveBase64FileToDir(opts: {
  base64: string
  filename: string
  ext: string
  outputDir: string
}): { ok: boolean; outputPath?: string; filename?: string; bytes?: number; error?: string } {
  const cleanB64 = String(opts.base64 ?? '').replace(/^data:[^;]+;base64,/, '').trim()
  if (!cleanB64) return { ok: false, error: 'Empty image payload.' }
  const outDir = String(opts.outputDir || '').trim()
  if (!outDir) return { ok: false, error: 'Output directory is required.' }
  const buf = Buffer.from(cleanB64, 'base64')
  if (buf.byteLength === 0) return { ok: false, error: 'Invalid base64 image data.' }
  mkdirSync(outDir, { recursive: true })
  const target = findAvailableOutputPath(outDir, opts.filename || 'strip', opts.ext || '.png')
  const tmpPath = join(outDir, `.${basename(target.filename)}.${randomUUID().slice(0, 8)}.tmp`)
  try {
    writeFileSync(tmpPath, buf)
    renameSync(tmpPath, target.path)
    return { ok: true, outputPath: target.path, filename: target.filename, bytes: buf.byteLength }
  } catch (err) {
    try {
      if (existsSync(tmpPath)) rmSync(tmpPath, { force: true })
    } catch {}
    return { ok: false, error: err instanceof Error ? err.message : 'Failed to save file' }
  }
}

export function inspectWebpSummary(buf: Uint8Array): { width: number | null; height: number | null; frames: number; animated: boolean } {
  let pos = 12
  let width: number | null = null
  let height: number | null = null
  let frames = 0
  while (pos + 8 <= buf.length) {
    const c0 = buf[pos]
    const c1 = buf[pos + 1]
    const c2 = buf[pos + 2]
    const c3 = buf[pos + 3]
    const size =
      (buf[pos + 4] | (buf[pos + 5] << 8) | (buf[pos + 6] << 16) | (buf[pos + 7] << 24)) >>> 0
    if (c0 === 0x56 && c1 === 0x50 && c2 === 0x38 && c3 === 0x58 && pos + 18 <= buf.length) {
      width = 1 + (buf[pos + 12] | (buf[pos + 13] << 8) | (buf[pos + 14] << 16))
      height = 1 + (buf[pos + 15] | (buf[pos + 16] << 8) | (buf[pos + 17] << 16))
    } else if (c0 === 0x41 && c1 === 0x4e && c2 === 0x4d && c3 === 0x46) {
      frames++
    }
    const next = pos + 8 + size + (size & 1)
    if (next <= pos + 8) break
    pos = next
  }
  return { width, height, frames, animated: isAnimatedWebpBytes(buf) }
}

function parseFrameRate(raw?: string): number {
  const s = String(raw ?? '').trim()
  if (!s) return 0
  if (s.includes('/')) {
    const [num, den] = s.split('/').map(Number)
    if (Number.isFinite(num) && Number.isFinite(den) && den > 0) return num / den
    return 0
  }
  const v = Number(s)
  return Number.isFinite(v) && v > 0 ? v : 0
}

export async function probeVideoFile(inputPath: string): Promise<VideoProbeMeta> {
  const ffprobeBin = resolveMediaBinary('ffprobe') || 'ffprobe'
  return new Promise<VideoProbeMeta>((resolve) => {
    const proc = spawn(
      ffprobeBin,
      [
        '-v',
        'error',
        '-select_streams',
        'v:0',
        '-show_entries',
        'format=duration:stream=width,height,avg_frame_rate,r_frame_rate',
        '-of',
        'json',
        inputPath,
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    )
    let stdout = ''
    proc.stdout?.on('data', (chunk) => {
      stdout += String(chunk)
    })
    proc.on('error', () => resolve({ width: 0, height: 0, fps: 24, durationSec: 0 }))
    proc.on('close', (code) => {
      if (code !== 0) {
        resolve({ width: 0, height: 0, fps: 24, durationSec: 0 })
        return
      }
      try {
        const parsed = JSON.parse(stdout) as {
          streams?: Array<{ width?: number; height?: number; avg_frame_rate?: string; r_frame_rate?: string }>
          format?: { duration?: string }
        }
        const stream = parsed.streams?.[0]
        const width = Number(stream?.width ?? 0) || 0
        const height = Number(stream?.height ?? 0) || 0
        const fps = parseFrameRate(stream?.avg_frame_rate) || parseFrameRate(stream?.r_frame_rate) || 24
        const durationSec = Number(parsed.format?.duration ?? 0) || 0
        resolve({ width, height, fps, durationSec })
      } catch {
        resolve({ width: 0, height: 0, fps: 24, durationSec: 0 })
      }
    })
  })
}

export function cancelWebpJob(jobId: string): boolean {
  const job = activeJobs.get(jobId)
  if (!job) return false
  job.cancelled = true
  const proc = job.proc
  if (proc && !proc.killed) {
    try {
      proc.kill('SIGTERM')
    } catch {}
    setTimeout(() => {
      try {
        if (!proc.killed) proc.kill('SIGKILL')
      } catch {}
    }, 1500).unref()
  }
  return true
}

function runFfmpegWebpPass(opts: {
  ffmpegBin: string
  job: ActiveJob
  inputPath: string
  outputPath: string
  vf: string
  preset: WebpPassPreset
  durationSec: number
  onPct: (pct: number) => void
}): Promise<{ ok: boolean; error?: string }> {
  return new Promise((resolve) => {
    const args = [
      '-y',
      '-v',
      'error',
      '-progress',
      'pipe:1',
      '-i',
      opts.inputPath,
      '-vf',
      opts.vf,
      '-c:v',
      'libwebp_anim',
      '-loop',
      '0',
      '-an',
      '-q:v',
      String(opts.preset.quality),
      '-compression_level',
      String(opts.preset.compression),
      '-preset',
      'default',
      opts.outputPath,
    ]
    const proc = spawn(opts.ffmpegBin, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    opts.job.proc = proc

    let stderr = ''
    let stdoutBuf = ''
    const totalUs = opts.durationSec > 0 ? opts.durationSec * 1_000_000 : 0

    proc.stdout?.on('data', (chunk) => {
      stdoutBuf += String(chunk)
      let nl = stdoutBuf.indexOf('\n')
      while (nl !== -1) {
        const line = stdoutBuf.slice(0, nl).trim()
        stdoutBuf = stdoutBuf.slice(nl + 1)
        if (totalUs > 0 && line.startsWith('out_time_us=')) {
          const us = Number(line.slice('out_time_us='.length))
          if (Number.isFinite(us) && us >= 0) {
            opts.onPct(Math.min(99, Math.max(2, Math.round((us / totalUs) * 100))))
          }
        }
        nl = stdoutBuf.indexOf('\n')
      }
    })

    proc.stderr?.on('data', (chunk) => {
      stderr += String(chunk)
    })

    proc.on('error', (err) => {
      opts.job.proc = null
      const msg = (err as NodeJS.ErrnoException).code === 'ENOENT'
        ? 'ffmpeg was not found on PATH. Install ffmpeg with libwebp support.'
        : err.message
      resolve({ ok: false, error: msg })
    })

    proc.on('close', (code) => {
      opts.job.proc = null
      if (opts.job.cancelled) {
        resolve({ ok: false, error: 'Conversion cancelled' })
        return
      }
      if (code !== 0) {
        const cleanErr = stderr.trim().split('\n').pop() || `ffmpeg exited with code ${code ?? 1}`
        resolve({ ok: false, error: cleanErr })
        return
      }
      resolve({ ok: true })
    })
  })
}

export async function convertVideoToWebp(
  req: WebpConvertRequest,
  onProgress?: (progress: WebpConvertProgress) => void,
): Promise<WebpConvertResult> {
  const jobId = String(req.jobId || randomUUID()).trim()
  const outDir = String(req.outputDir || '').trim()
  if (!outDir) return { ok: false, error: 'Output directory is required' }

  const ffmpegBin = resolveMediaBinary('ffmpeg')
  if (!ffmpegBin) {
    return { ok: false, error: 'ffmpeg was not found on PATH. Install ffmpeg with libwebp support.' }
  }

  const job: ActiveJob = { proc: null, cancelled: false }
  activeJobs.set(jobId, job)

  let tempInputPath = ''
  let tempOutputPath = ''
  try {
    let sourcePath = String(req.inputPath ?? '').trim()
    const sourceName = String(req.inputName || (sourcePath ? basename(sourcePath) : 'video.mp4')).trim() || 'video.mp4'

    if (!sourcePath && req.inputBase64) {
      const cleanB64 = req.inputBase64.replace(/^data:[^;]+;base64,/, '').trim()
      const ext = extname(sourceName) || '.mp4'
      tempInputPath = join(tmpdir(), `singularity-webp-in-${jobId}${ext}`)
      writeFileSync(tempInputPath, Buffer.from(cleanB64, 'base64'))
      sourcePath = tempInputPath
    }

    if (!sourcePath || !existsSync(sourcePath)) {
      return { ok: false, error: 'Selected video file could not be read from disk.' }
    }

    mkdirSync(outDir, { recursive: true })
    const ladder = selectWebpLadder()

    onProgress?.({
      jobId,
      phase: 'probing',
      pass: 0,
      totalPasses: ladder.length,
      pct: 2,
      message: 'Inspecting video stream…',
    })

    const meta = await probeVideoFile(sourcePath)
    if (job.cancelled) return { ok: false, cancelled: true, error: 'Conversion cancelled' }

    const target = findAvailableOutputPath(outDir, sourceName)
    tempOutputPath = join(outDir, `.${basename(target.filename, '.webp')}.${jobId}.tmp.webp`)

    let winningPreset: WebpPassPreset | null = null
    let winningFps = Math.round(meta.fps || 24)
    let winningSize = 0

    for (let i = 0; i < ladder.length; i++) {
      if (job.cancelled) return { ok: false, cancelled: true, error: 'Conversion cancelled' }
      const preset = ladder[i]
      const { vf, targetFps } = buildWebpFilterChain(meta, preset)
      const passNum = i + 1
      const phase = i === 0 ? 'encoding' : 'optimizing'

      onProgress?.({
        jobId,
        phase,
        pass: passNum,
        totalPasses: ladder.length,
        pct: 4,
        message:
          i === 0
            ? `Encoding animated WebP (${preset.maxDim}px, ${targetFps} fps)…`
            : `Optimizing under 10 MB (${preset.maxDim}px, ${targetFps} fps)…`,
      })

      const res = await runFfmpegWebpPass({
        ffmpegBin,
        job,
        inputPath: sourcePath,
        outputPath: tempOutputPath,
        vf,
        preset,
        durationSec: meta.durationSec,
        onPct: (pct) => {
          onProgress?.({
            jobId,
            phase,
            pass: passNum,
            totalPasses: ladder.length,
            pct,
            message:
              i === 0
                ? `Encoding animated WebP… ${pct}%`
                : `Optimizing under 10 MB (pass ${passNum})… ${pct}%`,
          })
        },
      })

      if (job.cancelled) return { ok: false, cancelled: true, error: 'Conversion cancelled' }
      if (!res.ok) return { ok: false, error: res.error || 'WebP encoding failed' }
      if (!existsSync(tempOutputPath)) return { ok: false, error: 'ffmpeg did not produce a WebP file' }

      const size = statSync(tempOutputPath).size
      if (size <= WEBP_TARGET_MAX_BYTES || (i === ladder.length - 1 && size <= JANITOR_MAX_IMAGE_BYTES)) {
        winningPreset = preset
        winningFps = targetFps
        winningSize = size
        break
      }
      winningSize = size
    }

    if (!winningPreset) {
      const mb = (winningSize / (1024 * 1024)).toFixed(2)
      return {
        ok: false,
        error: `Output remained ${mb} MB after optimization (exceeds JanitorAI's 10 MB cap). Try trimming the clip shorter.`,
      }
    }

    renameSync(tempOutputPath, target.path)
    tempOutputPath = ''

    const buf = readFileSync(target.path)
    const info = inspectWebpSummary(buf)
    const result: WebpConvertResult = {
      ok: true,
      outputPath: target.path,
      filename: target.filename,
      bytes: buf.byteLength,
      width: info.width ?? (meta.width || undefined),
      height: info.height ?? (meta.height || undefined),
      fps: winningFps,
      frames: info.frames,
      quality: winningPreset.quality,
      previewDataUrl: `data:image/webp;base64,${buf.toString('base64')}`,
    }

    onProgress?.({
      jobId,
      phase: 'done',
      pass: 1,
      totalPasses: ladder.length,
      pct: 100,
      bytes: buf.byteLength,
      message: `Saved ${target.filename}`,
    })

    return result
  } finally {
    activeJobs.delete(jobId)
    if (tempInputPath && existsSync(tempInputPath)) {
      try {
        rmSync(tempInputPath, { force: true })
      } catch {}
    }
    if (tempOutputPath && existsSync(tempOutputPath)) {
      try {
        rmSync(tempOutputPath, { force: true })
      } catch {}
    }
  }
}
