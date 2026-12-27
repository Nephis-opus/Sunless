import { useCallback, useEffect, useRef, useState, type ChangeEvent, type DragEvent } from 'react'
import { createPortal } from 'react-dom'
import { desk } from '../../lib/desk'
import { Loader } from '../../ui/bits'
import { ChoiceSelect } from '../../ui/Select'
import {
  STRIP_PATTERNS,
  buildStripImage,
  type LoadedCellImage,
  type StripAlignMode,
  type StripBlockFit,
  type StripBuildOutput,
  type StripFormat,
  type StripItem,
  type StripPatternKey,
  type StripSizingMode,
} from './stripMaker'

const OUTPUT_DIR_STORAGE_KEY = 'singularity:orbit:strip:outputDir'
const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|bmp|avif)$/i

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function isImageFile(file: File): boolean {
  return (file.type || '').toLowerCase().startsWith('image/') || IMAGE_EXT_RE.test(file.name || '')
}

function loadImageElement(file: File): Promise<LoadedCellImage> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      resolve({
        file,
        url,
        width: img.naturalWidth || 1,
        height: img.naturalHeight || 1,
        img,
      })
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error(`Could not decode "${file.name || 'image'}"`))
    }
    img.src = url
  })
}

function dataUrlToFile(dataUrl: string, filename: string, mimeType: string): File {
  const cleanB64 = dataUrl.includes(',') ? dataUrl.slice(dataUrl.indexOf(',') + 1) : dataUrl
  const bin = atob(cleanB64)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return new File([bytes], filename, { type: mimeType })
}

function PatternGlyph({ pattern }: { pattern: StripPatternKey }) {
  const def = STRIP_PATTERNS[pattern]
  return (
    <span
      className="orbit-strip-picon"
      style={{
        gridTemplateColumns: `repeat(${def.cols}, 1fr)`,
        gridTemplateRows: `repeat(${def.rows}, 1fr)`,
      }}
      aria-hidden="true"
    >
      {Array.from({ length: def.cells }, (_, idx) => (
        <i key={idx} />
      ))}
    </span>
  )
}

export function OrbitStripMakerModal({
  open,
  onClose,
  onApplyAvatar,
  onInsertBioImage,
  say,
}: {
  open: boolean
  onClose: () => void
  onApplyAvatar?: (file: File) => void
  onInsertBioImage?: (url: string, alt: string) => void
  say: (t: string) => void
}) {
  const [items, setItems] = useState<StripItem[]>([])
  const [viewMode, setViewMode] = useState<'compose' | 'preview'>('compose')
  const [dragOver, setDragOver] = useState(false)

  // Layout & export options
  const [sizing, setSizing] = useState<StripSizingMode>('widest')
  const [align, setAlign] = useState<StripAlignMode>('center')
  const [gap, setGap] = useState(0)
  const [background, setBackground] = useState<'transparent' | '#ffffff' | '#000000'>('transparent')
  const [format, setFormat] = useState<StripFormat>('png')
  const [limitSize, setLimitSize] = useState(true)
  const [maxSizeMb, setMaxSizeMb] = useState(10)

  // Build, save & upload states
  const [outputDir, setOutputDir] = useState('')
  const [building, setBuilding] = useState(false)
  const [saving, setSaving] = useState(false)
  const [uploadingBio, setUploadingBio] = useState(false)
  const [statusMsg, setStatusMsg] = useState('')
  const [errorMsg, setErrorMsg] = useState('')
  const [built, setBuilt] = useState<StripBuildOutput | null>(null)
  const [savedFile, setSavedFile] = useState<{ outputPath: string; filename: string; bytes: number } | null>(null)

  const idRef = useRef(1)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const cellInputRef = useRef<HTMLInputElement>(null)
  const pendingCellTargetRef = useRef<{ blockId: number; cellIdx: number } | null>(null)
  const trackedUrlsRef = useRef<Set<string>>(new Set())

  const trackUrl = (url: string) => {
    trackedUrlsRef.current.add(url)
    return url
  }

  const releaseUrl = (url: string) => {
    if (trackedUrlsRef.current.has(url)) {
      URL.revokeObjectURL(url)
      trackedUrlsRef.current.delete(url)
    }
  }

  // Cleanup all tracked object URLs on unmount
  useEffect(() => {
    return () => {
      trackedUrlsRef.current.forEach((u) => URL.revokeObjectURL(u))
      trackedUrlsRef.current.clear()
    }
  }, [])

  // Resolve default /Downloads output folder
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

  // Escape closes cleanly
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  const appendImageFiles = useCallback(async (fileList: FileList | File[]) => {
    const valid = Array.from(fileList).filter(isImageFile)
    if (!valid.length) return
    setErrorMsg('')
    setStatusMsg('Loading images…')
    const loaded: StripItem[] = []
    for (const file of valid) {
      try {
        const res = await loadImageElement(file)
        trackUrl(res.url)
        loaded.push({
          id: idRef.current++,
          type: 'single',
          ...res,
        })
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Failed to load image')
      }
    }
    if (loaded.length > 0) {
      setItems((prev) => [...prev, ...loaded])
      setSavedFile(null)
      setViewMode('compose')
    }
    setStatusMsg('')
  }, [])

  const addSplitBlock = (pattern: StripPatternKey) => {
    const def = STRIP_PATTERNS[pattern]
    setErrorMsg('')
    setItems((prev) => [
      ...prev,
      {
        id: idRef.current++,
        type: 'block',
        pattern,
        fit: 'natural',
        cells: new Array(def.cells).fill(null),
      },
    ])
    setSavedFile(null)
    setViewMode('compose')
  }

  const setBlockFit = (blockId: number, fit: StripBlockFit) => {
    setItems((prev) => prev.map((it) => (it.id === blockId && it.type === 'block' ? { ...it, fit } : it)))
    setSavedFile(null)
  }

  const setCellFile = async (blockId: number, cellIdx: number, file?: File | null) => {
    if (!file || !isImageFile(file)) return
    setErrorMsg('')
    try {
      const loaded = await loadImageElement(file)
      trackUrl(loaded.url)
      setItems((prev) =>
        prev.map((it) => {
          if (it.id !== blockId || it.type !== 'block') return it
          const existing = it.cells[cellIdx]
          if (existing) releaseUrl(existing.url)
          const nextCells = [...it.cells]
          nextCells[cellIdx] = loaded
          return { ...it, cells: nextCells }
        }),
      )
      setSavedFile(null)
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not load cell image')
    }
  }

  const clearCell = (blockId: number, cellIdx: number) => {
    setItems((prev) =>
      prev.map((it) => {
        if (it.id !== blockId || it.type !== 'block') return it
        const existing = it.cells[cellIdx]
        if (existing) releaseUrl(existing.url)
        const nextCells = [...it.cells]
        nextCells[cellIdx] = null
        return { ...it, cells: nextCells }
      }),
    )
    setSavedFile(null)
  }

  const setBlockPattern = (blockId: number, nextPattern: StripPatternKey) => {
    const def = STRIP_PATTERNS[nextPattern]
    setItems((prev) =>
      prev.map((it) => {
        if (it.id !== blockId || it.type !== 'block') return it
        for (let i = def.cells; i < it.cells.length; i++) {
          const dropped = it.cells[i]
          if (dropped) releaseUrl(dropped.url)
        }
        const nextCells = Array.from({ length: def.cells }, (_, i) => it.cells[i] || null)
        return { ...it, pattern: nextPattern, cells: nextCells }
      }),
    )
    setSavedFile(null)
  }

  const moveItem = (idx: number, delta: -1 | 1) => {
    const nextIdx = idx + delta
    if (nextIdx < 0 || nextIdx >= items.length) return
    setItems((prev) => {
      const copy = [...prev]
      const tmp = copy[idx]
      copy[idx] = copy[nextIdx]
      copy[nextIdx] = tmp
      return copy
    })
    setSavedFile(null)
  }

  const removeItem = (idx: number) => {
    setItems((prev) => {
      const target = prev[idx]
      if (target?.type === 'single') {
        releaseUrl(target.url)
      } else if (target?.type === 'block') {
        target.cells.forEach((c) => {
          if (c) releaseUrl(c.url)
        })
      }
      return prev.filter((_, i) => i !== idx)
    })
    setSavedFile(null)
  }

  const clearAllItems = () => {
    items.forEach((it) => {
      if (it.type === 'single') releaseUrl(it.url)
      else it.cells.forEach((c) => { if (c) releaseUrl(c.url) })
    })
    setItems([])
    setBuilt(null)
    setSavedFile(null)
    setErrorMsg('')
    setStatusMsg('')
    setViewMode('compose')
  }

  const handleSelectBg = (bg: 'transparent' | '#ffffff' | '#000000') => {
    setBackground(bg)
    if (bg === 'transparent' && format === 'jpeg') {
      setFormat('webp')
    }
    setSavedFile(null)
  }

  const handleFormatChange = (nextFmt: StripFormat) => {
    setFormat(nextFmt)
    if (nextFmt === 'jpeg' && background === 'transparent') {
      setBackground('#ffffff')
    }
    setSavedFile(null)
  }

  const handleBuild = async () => {
    if (building) return
    setErrorMsg('')
    setStatusMsg('Compositing strip…')
    setBuilding(true)
    setSavedFile(null)
    try {
      const out = await buildStripImage(items, {
        sizing,
        align,
        gap,
        background,
        format,
        limitSize,
        maxSizeMb,
        onStatus: (msg) => setStatusMsg(msg),
      })
      setBuilt(out)
      setViewMode('preview')
      setStatusMsg(out.note || '')
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to build strip'
      setErrorMsg(msg)
      setStatusMsg('')
      say(msg)
    } finally {
      setBuilding(false)
    }
  }

  const handlePickOutputDir = async () => {
    const picked = await desk.call('orbit:webp:pickDir', outputDir)
    if (typeof picked === 'string' && picked.trim()) {
      const clean = picked.trim()
      setOutputDir(clean)
      setSavedFile(null)
      try {
        localStorage.setItem(OUTPUT_DIR_STORAGE_KEY, clean)
      } catch {}
    }
  }

  const handleSaveToFolder = async () => {
    if (!built || saving) return
    setSaving(true)
    setErrorMsg('')
    try {
      const res = (await desk.call('orbit:strip:save', {
        base64: built.dataUrl,
        filename: 'strip',
        ext: `.${built.ext}`,
        outputDir: outputDir || undefined,
      })) as { ok: boolean; outputPath?: string; filename?: string; bytes?: number; error?: string }
      if (!res?.ok || !res.outputPath) {
        throw new Error(res?.error || 'Could not save strip to folder')
      }
      setSavedFile({
        outputPath: res.outputPath,
        filename: res.filename || `strip.${built.ext}`,
        bytes: res.bytes || built.bytes,
      })
      say(`Saved ${res.filename} (${formatBytes(res.bytes || built.bytes)})`)
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Save failed'
      setErrorMsg(msg)
      say(msg)
    } finally {
      setSaving(false)
    }
  }

  const handleInsertIntoBio = async () => {
    if (!built || !onInsertBioImage || uploadingBio) return
    setUploadingBio(true)
    setErrorMsg('')
    try {
      const res = (await desk.call('orbit:bio:uploadMedia', {
        base64: built.dataUrl,
        filename: `strip.${built.ext}`,
        mimeType: built.mimeType,
      })) as { ok: boolean; mediaUrl?: string; error?: string }
      if (!res?.ok || !res.mediaUrl) {
        throw new Error(res?.error || 'Failed to upload strip to JanitorAI Media Library')
      }
      onInsertBioImage(res.mediaUrl, 'Character strip')
      onClose()
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Bio media upload failed'
      setErrorMsg(msg)
      say(msg)
    } finally {
      setUploadingBio(false)
    }
  }

  const handleApplyAvatar = () => {
    if (!built || !onApplyAvatar) return
    const file = dataUrlToFile(built.dataUrl, `strip.${built.ext}`, built.mimeType)
    onApplyAvatar(file)
    onClose()
  }

  if (!open) return null

  const hasIncompleteBlock = items.some((it) => it.type === 'block' && it.cells.some((c) => !c))
  const canBuild = items.length > 0 && !hasIncompleteBlock && !building

  return createPortal(
    <div className="orbit-modal-backdrop" onClick={onClose}>
      <div
        className="orbit-modal orbit-strip-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Strip Maker"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="orbit-modal-head">
          <div>
            <h3>Strip Maker</h3>
            <p className="quiet">Stack images &amp; multi-panel blocks top to bottom with full portrait framing.</p>
          </div>
          <button type="button" className="iconbtn" aria-label="Close" onClick={onClose}>
            ✕
          </button>
        </div>

        <div className="orbit-strip-stage">
          {/* Left Side: Composer / Preview Area */}
          <div
            className={`orbit-strip-canvas-pane${dragOver ? ' is-drag' : ''}`}
            onDragOver={(e: DragEvent<HTMLDivElement>) => {
              e.preventDefault()
              setDragOver(true)
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e: DragEvent<HTMLDivElement>) => {
              e.preventDefault()
              setDragOver(false)
              if (e.dataTransfer.files?.length) {
                void appendImageFiles(e.dataTransfer.files)
              }
            }}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              multiple
              style={{ display: 'none' }}
              onChange={(e: ChangeEvent<HTMLInputElement>) => {
                if (e.target.files?.length) void appendImageFiles(e.target.files)
                e.target.value = ''
              }}
            />
            <input
              ref={cellInputRef}
              type="file"
              accept="image/*"
              style={{ display: 'none' }}
              onChange={(e: ChangeEvent<HTMLInputElement>) => {
                const file = e.target.files?.[0]
                const target = pendingCellTargetRef.current
                e.target.value = ''
                if (file && target) {
                  void setCellFile(target.blockId, target.cellIdx, file)
                }
                pendingCellTargetRef.current = null
              }}
            />

            <div className="orbit-strip-pane-bar">
              <div className="orbit-strip-tabs">
                <button
                  type="button"
                  className={`orbit-strip-tab${viewMode === 'compose' ? ' on' : ''}`}
                  onClick={() => setViewMode('compose')}
                >
                  Slots ({items.length})
                </button>
                <button
                  type="button"
                  className={`orbit-strip-tab${viewMode === 'preview' ? ' on' : ''}`}
                  disabled={!built}
                  onClick={() => setViewMode('preview')}
                >
                  Preview
                </button>
              </div>

              <div className="orbit-strip-pane-actions">
                <button type="button" className="btn quiet small" onClick={() => fileInputRef.current?.click()}>
                  + Images
                </button>
                <button type="button" className="btn quiet small" onClick={() => addSplitBlock('quarters')}>
                  + Split
                </button>
                {items.length > 0 && (
                  <button type="button" className="ghostbtn" style={{ fontSize: 11.5 }} onClick={clearAllItems}>
                    Clear
                  </button>
                )}
              </div>
            </div>

            {viewMode === 'preview' && built ? (
              <div className={`orbit-strip-preview-view${background === 'transparent' ? ' is-checker' : ''}`}>
                <img src={built.dataUrl} alt="Combined strip preview" />
              </div>
            ) : items.length === 0 ? (
              <div
                className="orbit-strip-empty"
                role="button"
                tabIndex={0}
                onClick={() => fileInputRef.current?.click()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    fileInputRef.current?.click()
                  }
                }}
              >
                <svg
                  width="26"
                  height="26"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                  style={{ opacity: 0.8 }}
                >
                  <rect x="3" y="3" width="18" height="18" rx="3" />
                  <circle cx="8.5" cy="8.5" r="1.5" />
                  <path d="M21 15l-5-5L5 21" />
                </svg>
                <span className="orbit-webp-empty-title">Click or drop images</span>
                <span className="orbit-webp-empty-sub">PNG · JPG · WebP — stack full portraits vertically or pick a panel layout</span>
                <div
                  className="orbit-strip-quick-splits"
                  onClick={(e) => e.stopPropagation()}
                >
                  {(Object.keys(STRIP_PATTERNS) as StripPatternKey[]).map((key) => (
                    <button
                      key={key}
                      type="button"
                      className="orbit-strip-pattern-btn"
                      title={STRIP_PATTERNS[key].label}
                      onClick={() => addSplitBlock(key)}
                    >
                      <PatternGlyph pattern={key} />
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="orbit-strip-list">
                {items.map((item, idx) => (
                  <div key={item.id} className="orbit-strip-row">
                    <span className="orbit-strip-num">{idx + 1}</span>

                    {item.type === 'single' ? (
                      <>
                        <img className="orbit-strip-thumb" src={item.url} alt="" />
                        <div className="orbit-strip-row-meta">
                          <div className="orbit-strip-row-title" title={item.file.name}>
                            {item.file.name}
                          </div>
                          <div className="orbit-strip-row-sub">
                            {item.width}×{item.height}px · {formatBytes(item.file.size)}
                          </div>
                        </div>
                      </>
                    ) : (
                      <>
                        <div
                          className={`orbit-strip-block-grid${(item.fit ?? 'natural') === 'natural' && STRIP_PATTERNS[item.pattern].cols === 1 ? ' is-tall' : ''}`}
                          style={{
                            gridTemplateColumns: `repeat(${STRIP_PATTERNS[item.pattern].cols}, 1fr)`,
                            gridTemplateRows: `repeat(${STRIP_PATTERNS[item.pattern].rows}, 1fr)`,
                          }}
                        >
                          {item.cells.map((cell, ci) => (
                            <div
                              key={ci}
                              className={`orbit-strip-cell${cell ? ' filled' : ''}`}
                              title={cell ? cell.file.name : 'Click or drop image into cell'}
                              onDragOver={(e) => {
                                e.preventDefault()
                                e.stopPropagation()
                              }}
                              onDrop={(e) => {
                                e.preventDefault()
                                e.stopPropagation()
                                const f = e.dataTransfer.files?.[0]
                                if (f) void setCellFile(item.id, ci, f)
                              }}
                              onClick={() => {
                                pendingCellTargetRef.current = { blockId: item.id, cellIdx: ci }
                                cellInputRef.current?.click()
                              }}
                            >
                              {cell ? (
                                <>
                                  <img src={cell.url} alt="" />
                                  <button
                                    type="button"
                                    className="orbit-strip-cell-clear"
                                    aria-label="Clear cell"
                                    onClick={(e) => {
                                      e.stopPropagation()
                                      clearCell(item.id, ci)
                                    }}
                                  >
                                    ×
                                  </button>
                                </>
                              ) : (
                                <span className="orbit-strip-cell-plus">+</span>
                              )}
                            </div>
                          ))}
                        </div>

                        <div className="orbit-strip-row-meta">
                          <div className="orbit-strip-row-title">
                            {(item.fit ?? 'natural') === 'square' ? 'Split square' : 'Split block'} · {item.cells.filter(Boolean).length}/{item.cells.length}
                          </div>
                          <div className="orbit-strip-pattern-row">
                            {(Object.keys(STRIP_PATTERNS) as StripPatternKey[]).map((key) => (
                              <button
                                key={key}
                                type="button"
                                className={`orbit-strip-pattern-btn small${key === item.pattern ? ' on' : ''}`}
                                title={STRIP_PATTERNS[key].label}
                                onClick={() => setBlockPattern(item.id, key)}
                              >
                                <PatternGlyph pattern={key} />
                              </button>
                            ))}
                            <div className="orbit-strip-fit-seg" role="group" aria-label="Block aspect ratio">
                              <button
                                type="button"
                                className={(item.fit ?? 'natural') === 'natural' ? 'on' : ''}
                                title="Keep full portrait framing"
                                onClick={() => setBlockFit(item.id, 'natural')}
                              >
                                Full
                              </button>
                              <button
                                type="button"
                                className={item.fit === 'square' ? 'on' : ''}
                                title="Crop into a 1:1 square"
                                onClick={() => setBlockFit(item.id, 'square')}
                              >
                                Square
                              </button>
                            </div>
                          </div>
                        </div>
                      </>
                    )}

                    <div className="orbit-strip-row-controls">
                      <button
                        type="button"
                        className="iconbtn"
                        aria-label="Move up"
                        disabled={idx === 0}
                        onClick={() => moveItem(idx, -1)}
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        className="iconbtn"
                        aria-label="Move down"
                        disabled={idx === items.length - 1}
                        onClick={() => moveItem(idx, 1)}
                      >
                        ↓
                      </button>
                      <button
                        type="button"
                        className="iconbtn"
                        aria-label="Remove slot"
                        onClick={() => removeItem(idx)}
                      >
                        ✕
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Right Side: Open Layout & Export Options */}
          <div className="orbit-strip-controls">
            <div className="orbit-strip-opt-grid">
              <div className="orbit-strip-opt">
                <span>Sizing</span>
                <ChoiceSelect
                  value={sizing}
                  ariaLabel="Sizing"
                  minWidth={170}
                  options={[
                    { value: 'widest', label: 'Match widest' },
                    { value: 'narrowest', label: 'Match narrowest' },
                    { value: 'original', label: 'Keep original' },
                  ]}
                  onChange={(v) => {
                    setSizing(v as StripSizingMode)
                    setSavedFile(null)
                  }}
                />
              </div>

              <div className="orbit-strip-opt">
                <span>Alignment</span>
                <ChoiceSelect
                  value={align}
                  ariaLabel="Alignment"
                  minWidth={140}
                  options={[
                    { value: 'center', label: 'Center' },
                    { value: 'left', label: 'Left' },
                    { value: 'right', label: 'Right' },
                  ]}
                  onChange={(v) => {
                    setAlign(v as StripAlignMode)
                    setSavedFile(null)
                  }}
                />
              </div>

              <label className="orbit-strip-opt">
                <span>Gap (px)</span>
                <input
                  type="number"
                  className="orbit-input"
                  min={0}
                  max={200}
                  value={gap}
                  onChange={(e) => {
                    setGap(Math.max(0, Math.min(200, Number(e.target.value) || 0)))
                    setSavedFile(null)
                  }}
                />
              </label>

              <div className="orbit-strip-opt">
                <span>Background</span>
                <div className="orbit-strip-swatches">
                  <button
                    type="button"
                    className={`orbit-strip-swatch checker${background === 'transparent' ? ' on' : ''}`}
                    title="Transparent"
                    aria-label="Transparent background"
                    onClick={() => handleSelectBg('transparent')}
                  />
                  <button
                    type="button"
                    className={`orbit-strip-swatch${background === '#ffffff' ? ' on' : ''}`}
                    style={{ background: '#ffffff' }}
                    title="White"
                    aria-label="White background"
                    onClick={() => handleSelectBg('#ffffff')}
                  />
                  <button
                    type="button"
                    className={`orbit-strip-swatch${background === '#000000' ? ' on' : ''}`}
                    style={{ background: '#09090b' }}
                    title="Black"
                    aria-label="Black background"
                    onClick={() => handleSelectBg('#000000')}
                  />
                </div>
              </div>
            </div>

            <div className="orbit-strip-divider" />

            <div className="orbit-strip-opt-grid">
              <div className="orbit-strip-opt">
                <span>Format</span>
                <ChoiceSelect
                  value={format}
                  ariaLabel="Format"
                  minWidth={160}
                  options={[
                    { value: 'png', label: 'PNG (lossless)' },
                    { value: 'webp', label: 'WebP' },
                    { value: 'jpeg', label: 'JPEG' },
                  ]}
                  onChange={(v) => handleFormatChange(v as StripFormat)}
                />
              </div>

              <div className="orbit-strip-opt">
                <label className="orbit-strip-cap-toggle">
                  <input
                    type="checkbox"
                    checked={limitSize}
                    onChange={(e) => {
                      setLimitSize(e.target.checked)
                      setSavedFile(null)
                    }}
                  />
                  <span>Cap size (MB)</span>
                </label>
                <input
                  type="number"
                  className="orbit-input"
                  min={0.5}
                  step={0.5}
                  disabled={!limitSize}
                  value={maxSizeMb}
                  onChange={(e) => {
                    setMaxSizeMb(Math.max(0.5, Number(e.target.value) || 10))
                    setSavedFile(null)
                  }}
                />
              </div>
            </div>

            <button
              type="button"
              className="btn big orbit-strip-build-btn"
              disabled={!canBuild}
              onClick={() => void handleBuild()}
            >
              {building ? (
                <>
                  <Loader size={13} /> Building strip…
                </>
              ) : built ? (
                'Rebuild Strip'
              ) : (
                'Build Strip'
              )}
            </button>

            <div className="orbit-webp-dir-section">
              <div className="orbit-webp-dir-head">
                <span className="orbit-field-label" style={{ margin: 0 }}>
                  Output directory
                </span>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <button type="button" className="btn quiet small" onClick={() => void handlePickOutputDir()}>
                    Change
                  </button>
                  {built && (
                    <button
                      type="button"
                      className="btn quiet small"
                      disabled={saving}
                      onClick={() => void handleSaveToFolder()}
                    >
                      {saving ? <Loader size={11} /> : savedFile ? 'Save copy' : 'Save'}
                    </button>
                  )}
                </div>
              </div>
              <div className="orbit-webp-dir-path" title={outputDir || 'Downloads'}>
                {outputDir || 'Downloads'}
              </div>

              {savedFile && (
                <div className="orbit-webp-saved-row">
                  <span className="orbit-webp-saved-name" title={savedFile.outputPath}>
                    Saved · {savedFile.filename}
                  </span>
                  <button
                    type="button"
                    className="btn quiet small"
                    onClick={() => void desk.call('orbit:webp:reveal', savedFile.outputPath)}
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
          <span className="orbit-token-note">
            {built
              ? `${built.width}×${built.height}px · ${formatBytes(built.bytes)}${statusMsg ? ` · ${statusMsg}` : ''}`
              : hasIncompleteBlock
                ? 'Fill empty cells in your split block to build'
                : statusMsg || 'Client-side compositor · Zero uploads until you choose'}
          </span>
          <div className="orbit-webp-foot-actions">
            {built && onInsertBioImage && (
              <button
                type="button"
                className="btn quiet small"
                disabled={uploadingBio}
                onClick={() => void handleInsertIntoBio()}
              >
                {uploadingBio ? <Loader size={11} /> : 'Insert in Bio'}
              </button>
            )}
            {built && onApplyAvatar && (
              <button type="button" className="btn quiet small" onClick={handleApplyAvatar}>
                Use as Avatar
              </button>
            )}
            <button type="button" className="btn small" onClick={onClose}>
              Done
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  )
}
