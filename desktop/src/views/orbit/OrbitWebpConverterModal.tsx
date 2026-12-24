import { useCallback, useEffect, useRef, useState, type ChangeEvent, type DragEvent } from 'react'
import { createPortal } from 'react-dom'
import { desk } from '../../lib/desk'

interface WebpProgressEvent {
  jobId: string
  phase: 'probing' | 'encoding' | 'optimizing' | 'done' | 'cancelled' | 'error'
  pass: number
  totalPasses: number
  pct: number
  message: string
  bytes?: number
}

interface WebpConvertResponse {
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

const OUTPUT_DIR_STORAGE_KEY = 'singularity:orbit:webp:outputDir'
const VIDEO_EXT_RE = /\.(mp4|mov|webm|mkv|m4v|avi|gif)$/i

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function isSupportedVideoFile(file: File): boolean {
  const mime = (file.type || '').toLowerCase()
  return mime.startsWith('video/') || mime === 'image/gif' || VIDEO_EXT_RE.test(file.name || '')
}

function dataUrlToWebpFile(dataUrl: string, filename: string): File {
  const cleanB64 = dataUrl.includes(',') ? dataUrl.slice(dataUrl.indexOf(',') + 1) : dataUrl
  const bin = atob(cleanB64)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return new File([bytes], filename || 'avatar.webp', { type: 'image/webp' })
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const fr = new FileReader()
    fr.onload = () => resolve(String(fr.result || ''))
    fr.onerror = () => reject(new Error('Failed to read selected video'))
    fr.readAsDataURL(file)
  })
}

export function OrbitWebpConverterModal({
  open,
  onClose,
  onApplyAvatar,
  say,
}: {
  open: boolean
  onClose: () => void
  onApplyAvatar?: (file: File) => void
  say: (t: string) => void
}) {
  const [sourceFile, setSourceFile] = useState<File | null>(null)
  const [sourcePath, setSourcePath] = useState('')
  const [videoUrl, setVideoUrl] = useState('')
  const [videoDims, setVideoDims] = useState<{ width: number; height: number; duration: number } | null>(null)
  const [dragOver, setDragOver] = useState(false)

  const [outputDir, setOutputDir] = useState('')
  const [converting, setConverting] = useState(false)
  const [progress, setProgress] = useState<WebpProgressEvent | null>(null)
  const [result, setResult] = useState<WebpConvertResponse | null>(null)
  const [errorMsg, setErrorMsg] = useState('')

  const fileInputRef = useRef<HTMLInputElement>(null)
  const jobIdRef = useRef('')

  // Resolve default /Downloads folder (or saved user folder) once
  useEffect(() => {
    if (!open) return
    let alive = true
    const saved = (() => {
      try {
        return localStorage.getItem(OUTPUT_DIR_STORAGE_KEY) || ''
      } catch {
        return ''
      }
    })()
    if (saved) {
      setOutputDir(saved)
      return
    }
    void desk.call('orbit:webp:defaultDir').then((dir) => {
      if (alive && typeof dir === 'string' && dir.trim()) {
        setOutputDir(dir.trim())
      }
    })
    return () => {
      alive = false
    }
  }, [open])

  // Subscribe to live ffmpeg conversion progress
  useEffect(() => {
    if (!open) return
    return desk.on('orbit:webp:progress', (raw) => {
      const ev = raw as WebpProgressEvent | null
      if (!ev || ev.jobId !== jobIdRef.current) return
      setProgress(ev)
    })
  }, [open])

  // Revoke object URL on change or unmount
  useEffect(() => {
    return () => {
      if (videoUrl) URL.revokeObjectURL(videoUrl)
    }
  }, [videoUrl])

  // Close cleanly on Escape
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        if (converting && jobIdRef.current) {
          void desk.call('orbit:webp:cancel', jobIdRef.current)
        }
        onClose()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, converting, onClose])

  const loadVideoFile = useCallback(
    (file?: File | null) => {
      if (!file) return
      if (!isSupportedVideoFile(file)) {
        const msg = 'Select an MP4, WebM, MOV, MKV, or GIF file.'
        setErrorMsg(msg)
        say(msg)
        return
      }
      if (converting && jobIdRef.current) {
        void desk.call('orbit:webp:cancel', jobIdRef.current)
        jobIdRef.current = ''
        setConverting(false)
      }
      const nextPath = desk.pathOf?.(file) || ''
      setSourceFile(file)
      setSourcePath(nextPath)
      setVideoDims(null)
      setResult(null)
      setProgress(null)
      setErrorMsg('')
      setVideoUrl(URL.createObjectURL(file))
    },
    [converting, say],
  )

  const handlePickOutputDir = async () => {
    if (converting) return
    const picked = await desk.call('orbit:webp:pickDir', outputDir)
    if (typeof picked === 'string' && picked.trim()) {
      const clean = picked.trim()
      setOutputDir(clean)
      try {
        localStorage.setItem(OUTPUT_DIR_STORAGE_KEY, clean)
      } catch {}
    }
  }

  const handlePowerToggle = async () => {
    if (converting) {
      const id = jobIdRef.current
      if (id) {
        await desk.call('orbit:webp:cancel', id)
      }
      jobIdRef.current = ''
      setConverting(false)
      setProgress(null)
      return
    }

    if (result?.ok) {
      // Flip power back off to inspect source clip / re-run
      setResult(null)
      setProgress(null)
      setErrorMsg('')
      return
    }

    if (!sourceFile) {
      fileInputRef.current?.click()
      return
    }

    const id = `webp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    jobIdRef.current = id
    setConverting(true)
    setErrorMsg('')
    setResult(null)
    setProgress({
      jobId: id,
      phase: 'probing',
      pass: 0,
      totalPasses: 4,
      pct: 2,
      message: 'Starting conversion…',
    })

    try {
      let inputBase64: string | undefined
      if (!sourcePath) {
        if (sourceFile.size > 120 * 1024 * 1024) {
          throw new Error('Video over 120 MB without a local file path cannot be buffered.')
        }
        inputBase64 = await readFileAsBase64(sourceFile)
      }

      const res = (await desk.call('orbit:webp:convert', {
        jobId: id,
        inputPath: sourcePath || undefined,
        inputBase64,
        inputName: sourceFile.name,
        outputDir: outputDir || undefined,
      })) as WebpConvertResponse

      if (jobIdRef.current !== id) return
      if (res.cancelled) {
        setProgress(null)
        return
      }
      if (!res.ok) {
        const msg = res.error || 'WebP conversion failed.'
        setErrorMsg(msg)
        say(msg)
        return
      }

      setResult(res)
      say(`Saved ${res.filename || 'animated.webp'} (${formatBytes(res.bytes)})`)
    } catch (err) {
      if (jobIdRef.current !== id) return
      const msg = err instanceof Error ? err.message : 'WebP conversion failed.'
      setErrorMsg(msg)
      say(msg)
    } finally {
      if (jobIdRef.current === id) {
        jobIdRef.current = ''
        setConverting(false)
      }
    }
  }

  const handleClose = () => {
    if (converting && jobIdRef.current) {
      void desk.call('orbit:webp:cancel', jobIdRef.current)
      jobIdRef.current = ''
      setConverting(false)
    }
    onClose()
  }

  const handleApplyAvatar = () => {
    if (!result?.previewDataUrl || !onApplyAvatar) return
    const file = dataUrlToWebpFile(result.previewDataUrl, result.filename || 'avatar.webp')
    onApplyAvatar(file)
    onClose()
  }

  if (!open) return null

  const powerOn = converting || Boolean(result?.ok)
  const pct = converting ? Math.max(0, Math.min(100, progress?.pct ?? 0)) : result?.ok ? 100 : 0
  const ringRadius = 29
  const ringCirc = 2 * Math.PI * ringRadius
  const ringOffset = ringCirc * (1 - pct / 100)

  const statusHeadline = converting
    ? progress?.message || 'Converting…'
    : result?.ok
      ? `Converted · ${formatBytes(result.bytes)}`
      : sourceFile
        ? 'Ready to convert'
        : 'Upload a video first'

  const statusSub = converting
    ? `Pass ${Math.max(1, progress?.pass || 1)} of ${progress?.totalPasses || 4} · Click to cancel`
    : result?.ok
      ? [
          result.width && result.height ? `${result.width}×${result.height}` : '',
          result.fps ? `${result.fps} fps` : '',
          result.frames ? `${result.frames} frames` : '',
        ]
          .filter(Boolean)
          .join(' · ')
      : sourceFile
        ? 'Turn power on to auto-optimize ≤ 10 MB'
        : 'Click left slot or drop MP4'

  return createPortal(
    <div className="orbit-modal-backdrop" onClick={handleClose}>
      <div
        className="orbit-modal orbit-webp-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Convert to WebP"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="orbit-modal-head">
          <div>
            <h3>Convert to WebP</h3>
            <p className="quiet">One-click MP4 to looping animated WebP, auto-optimized under 10 MB.</p>
          </div>
          <button type="button" className="iconbtn" aria-label="Close" onClick={handleClose}>
            ✕
          </button>
        </div>

        <div className="orbit-webp-stage">
          {/* Left Side: Video / Converted WebP Slot */}
          <div
            className={`orbit-webp-dropzone${dragOver ? ' is-drag' : ''}${sourceFile ? ' has-media' : ''}${converting ? ' is-busy' : ''}`}
            role="button"
            tabIndex={0}
            title={sourceFile ? 'Click or drop another video to replace' : 'Click or drop MP4 video'}
            onClick={() => fileInputRef.current?.click()}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                fileInputRef.current?.click()
              }
            }}
            onDragOver={(e: DragEvent<HTMLDivElement>) => {
              e.preventDefault()
              setDragOver(true)
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e: DragEvent<HTMLDivElement>) => {
              e.preventDefault()
              setDragOver(false)
              loadVideoFile(e.dataTransfer.files?.[0])
            }}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept="video/mp4,video/webm,video/quicktime,video/x-matroska,image/gif,.mp4,.mov,.webm,.mkv,.m4v,.gif"
              style={{ display: 'none' }}
              onChange={(e: ChangeEvent<HTMLInputElement>) => {
                const file = e.target.files?.[0]
                e.target.value = ''
                loadVideoFile(file)
              }}
            />

            {result?.ok && result.previewDataUrl ? (
              <img
                className="orbit-webp-media"
                src={result.previewDataUrl}
                alt={result.filename || 'Converted animated WebP'}
              />
            ) : videoUrl ? (
              <video
                className="orbit-webp-media"
                src={videoUrl}
                autoPlay
                loop
                muted
                playsInline
                onLoadedMetadata={(e) => {
                  const v = e.currentTarget
                  if (v.videoWidth && v.videoHeight) {
                    setVideoDims({
                      width: v.videoWidth,
                      height: v.videoHeight,
                      duration: Number.isFinite(v.duration) ? v.duration : 0,
                    })
                  }
                }}
              />
            ) : (
              <div className="orbit-webp-empty">
                <svg
                  className="orbit-webp-empty-icon"
                  width="26"
                  height="26"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <rect x="2.75" y="4.5" width="18.5" height="15" rx="3" />
                  <path d="M10 9.25L15.25 12L10 14.75V9.25Z" fill="currentColor" stroke="none" />
                </svg>
                <span className="orbit-webp-empty-title">Click or drop video</span>
                <span className="orbit-webp-empty-sub">MP4 · WebM · MOV · GIF</span>
              </div>
            )}

            {sourceFile && (
              <div className="orbit-webp-hover-badge">
                {result?.ok ? 'Replace video' : 'Change video'}
              </div>
            )}
          </div>

          {/* Right Side: Clean Open Controls (No nested card boxes) */}
          <div className="orbit-webp-controls">
            <div className="orbit-webp-file-head">
              <div
                className="orbit-webp-file-name"
                title={result?.ok ? result.filename || sourceFile?.name : sourceFile?.name || ''}
              >
                {result?.ok
                  ? result.filename || sourceFile?.name
                  : sourceFile
                    ? sourceFile.name
                    : 'No video selected'}
              </div>
              <div className="orbit-webp-file-sub">
                {result?.ok
                  ? [
                      formatBytes(result.bytes),
                      result.width && result.height ? `${result.width}×${result.height}` : '',
                      result.fps ? `${result.fps} fps` : '',
                      result.frames ? `${result.frames}f` : '',
                    ]
                      .filter(Boolean)
                      .join(' · ')
                  : sourceFile
                    ? [
                        formatBytes(sourceFile.size),
                        videoDims ? `${videoDims.width}×${videoDims.height}` : '',
                        videoDims?.duration ? `${videoDims.duration.toFixed(1)}s` : '',
                      ]
                        .filter(Boolean)
                        .join(' · ')
                    : 'Drop or pick an MP4, WebM, MOV, or GIF'}
              </div>
            </div>

            <div className={`orbit-webp-power-area${powerOn ? ' on' : ''}${converting ? ' busy' : ''}`}>
              <button
                type="button"
                className={`orbit-webp-power-btn${powerOn ? ' on' : ''}${converting ? ' busy' : ''}`}
                aria-pressed={powerOn}
                aria-label={converting ? 'Cancel conversion' : result?.ok ? 'Reset preview' : 'Turn on WebP converter'}
                onClick={() => void handlePowerToggle()}
              >
                <svg className="orbit-webp-power-ring" viewBox="0 0 68 68" aria-hidden="true">
                  <circle className="orbit-webp-ring-track" cx="34" cy="34" r={ringRadius} />
                  {(converting || result?.ok) && (
                    <circle
                      className="orbit-webp-ring-fill"
                      cx="34"
                      cy="34"
                      r={ringRadius}
                      strokeDasharray={ringCirc}
                      strokeDashoffset={ringOffset}
                    />
                  )}
                </svg>
                <span className="orbit-webp-power-core">
                  <svg
                    width="20"
                    height="20"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    aria-hidden="true"
                  >
                    <path d="M12 3v7.5" />
                    <path d="M7.05 6.45a8 8 0 1 0 9.9 0" />
                  </svg>
                </span>
              </button>

              <div className="orbit-webp-power-copy">
                <div className="orbit-webp-power-state">{statusHeadline}</div>
                <div className="orbit-webp-power-sub">{statusSub}</div>
              </div>
            </div>

            <div className="orbit-webp-dir-section">
              <div className="orbit-webp-dir-head">
                <span className="orbit-field-label" style={{ margin: 0 }}>
                  Output directory
                </span>
                <button
                  type="button"
                  className="btn quiet small"
                  disabled={converting}
                  onClick={() => void handlePickOutputDir()}
                >
                  Change
                </button>
              </div>
              <div className="orbit-webp-dir-path" title={outputDir || 'Downloads'}>
                {outputDir || 'Downloads'}
              </div>

              {result?.ok && result.outputPath && (
                <div className="orbit-webp-saved-row">
                  <span className="orbit-webp-saved-name" title={result.outputPath}>
                    Saved · {result.filename}
                  </span>
                  <button
                    type="button"
                    className="btn quiet small"
                    onClick={() => void desk.call('orbit:webp:reveal', result.outputPath)}
                  >
                    Reveal
                  </button>
                </div>
              )}
            </div>

            {errorMsg && (
              <p className="orbit-field-error" style={{ margin: 0 }}>
                {errorMsg}
              </p>
            )}
          </div>
        </div>

        <div className="orbit-modal-foot orbit-webp-foot">
          <span className="orbit-token-note">Looping WebP · Auto-fits ≤ 10 MB</span>
          <div className="orbit-webp-foot-actions">
            {result?.ok && result.previewDataUrl && onApplyAvatar && (
              <button type="button" className="btn quiet small" onClick={handleApplyAvatar}>
                Use as Avatar
              </button>
            )}
            <button type="button" className="btn small" onClick={handleClose}>
              Done
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  )
}
