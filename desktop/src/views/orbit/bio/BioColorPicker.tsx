import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { BioFillLayer, BioGradientStop } from '../../../../shared/orbit'

function clamp(v: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, v))
}

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const clean = hex.replace('#', '').trim()
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean.padEnd(6, '0').slice(0, 6)
  const n = parseInt(full, 16)
  if (!Number.isFinite(n)) return { r: 255, g: 255, b: 255 }
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 }
}

function rgbToHex(r: number, g: number, b: number): string {
  const h = (n: number) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, '0')
  return `#${h(r)}${h(g)}${h(b)}`.toUpperCase()
}

function rgbToHsv(r: number, g: number, b: number): { h: number; s: number; v: number } {
  const rn = r / 255
  const gn = g / 255
  const bn = b / 255
  const max = Math.max(rn, gn, bn)
  const min = Math.min(rn, gn, bn)
  const d = max - min
  let h = 0
  if (d > 0) {
    if (max === rn) h = ((gn - bn) / d) % 6
    else if (max === gn) h = (bn - rn) / d + 2
    else h = (rn - gn) / d + 4
    h *= 60
    if (h < 0) h += 360
  }
  const s = max === 0 ? 0 : d / max
  return { h, s, v: max }
}

function hsvToRgb(h: number, s: number, v: number): { r: number; g: number; b: number } {
  const c = v * s
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1))
  const m = v - c
  let rn = 0
  let gn = 0
  let bn = 0
  if (h < 60) [rn, gn, bn] = [c, x, 0]
  else if (h < 120) [rn, gn, bn] = [x, c, 0]
  else if (h < 180) [rn, gn, bn] = [0, c, x]
  else if (h < 240) [rn, gn, bn] = [0, x, c]
  else if (h < 300) [rn, gn, bn] = [x, 0, c]
  else [rn, gn, bn] = [c, 0, x]
  return {
    r: Math.round((rn + m) * 255),
    g: Math.round((gn + m) * 255),
    b: Math.round((bn + m) * 255),
  }
}

function rgbToHsl(r: number, g: number, b: number): { h: number; s: number; l: number } {
  const rn = r / 255
  const gn = g / 255
  const bn = b / 255
  const max = Math.max(rn, gn, bn)
  const min = Math.min(rn, gn, bn)
  const l = (max + min) / 2
  const d = max - min
  let h = 0
  let s = 0
  if (d > 0) {
    s = d / (1 - Math.abs(2 * l - 1))
    if (max === rn) h = ((gn - bn) / d) % 6
    else if (max === gn) h = (bn - rn) / d + 2
    else h = (rn - gn) / d + 4
    h *= 60
    if (h < 0) h += 360
  }
  return { h: Math.round(h), s: Math.round(s * 100), l: Math.round(l * 100) }
}

const RECENT_KEY = 'sunless:bio:recent-colors'
const LEGACY_RECENT_KEY = 'singularity:bio:recent-colors'
function loadRecentColors(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_KEY) ?? localStorage.getItem(LEGACY_RECENT_KEY)
    const parsed = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed.slice(0, 14) : []
  } catch {
    return []
  }
}
export function pushRecentColor(hex: string) {
  try {
    const norm = hex.toUpperCase()
    const list = [norm, ...loadRecentColors().filter((c) => c !== norm)].slice(0, 14)
    localStorage.setItem(RECENT_KEY, JSON.stringify(list))
  } catch {}
}

export interface BioColorPickerProps {
  anchorRect: DOMRect
  color: string
  opacity?: number
  fillLayer?: BioFillLayer | null
  allowFillModes?: boolean
  documentColors: string[]
  onChangeColor: (hex: string, opacity: number) => void
  onChangeFillLayer?: (patch: Partial<BioFillLayer>) => void
  onStartEyedropper?: () => void
  onPickImageFill?: () => void
  onClose: () => void
}

export function BioColorPicker({
  anchorRect,
  color,
  opacity = 100,
  fillLayer,
  allowFillModes = false,
  documentColors,
  onChangeColor,
  onChangeFillLayer,
  onStartEyedropper,
  onPickImageFill,
  onClose,
}: BioColorPickerProps) {
  const popRef = useRef<HTMLDivElement | null>(null)
  const svRef = useRef<HTMLDivElement | null>(null)
  const [format, setFormat] = useState<'hex' | 'rgb' | 'hsl'>('hex')
  const [activeStopIdx, setActiveStopIdx] = useState(0)
  const [recentColors, setRecentColors] = useState<string[]>(() => loadRecentColors())

  const fillType = fillLayer?.type ?? 'solid'
  const isGrad = fillType === 'linear' || fillType === 'radial' || fillType === 'angular'
  const stops: BioGradientStop[] = useMemo(
    () =>
      fillLayer?.stops && fillLayer.stops.length >= 2
        ? fillLayer.stops
        : [
            { offset: 0, color: color || '#FFFFFF', opacity: 100 },
            { offset: 1, color: '#E4E4E7', opacity: 100 },
          ],
    [fillLayer?.stops, color],
  )
  const safeStopIdx = clamp(activeStopIdx, 0, stops.length - 1)
  const activeHex = isGrad ? stops[safeStopIdx].color : color
  const activeOp = isGrad ? (stops[safeStopIdx].opacity ?? 100) : opacity

  const rgb = useMemo(() => hexToRgb(activeHex || '#FFFFFF'), [activeHex])
  const [hsv, setHsv] = useState(() => rgbToHsv(rgb.r, rgb.g, rgb.b))
  const [hexDraft, setHexDraft] = useState((activeHex || '#FFFFFF').replace('#', ''))

  useEffect(() => {
    const nextRgb = hexToRgb(activeHex || '#FFFFFF')
    const nextHsv = rgbToHsv(nextRgb.r, nextRgb.g, nextRgb.b)
    setHsv((prev) => ({
      h: nextHsv.s === 0 ? prev.h : nextHsv.h,
      s: nextHsv.s,
      v: nextHsv.v,
    }))
    setHexDraft((activeHex || '#FFFFFF').replace('#', '').toUpperCase())
  }, [activeHex])

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (popRef.current && !popRef.current.contains(e.target as Node)) {
        pushRecentColor(activeHex)
        onClose()
      }
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        pushRecentColor(activeHex)
        onClose()
      }
    }
    window.addEventListener('mousedown', onDown, true)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown, true)
      window.removeEventListener('keydown', onKey)
    }
  }, [activeHex, onClose])

  const emitColor = (nextHex: string, nextOp: number) => {
    if (isGrad && onChangeFillLayer) {
      const nextStops = stops.map((st, idx) =>
        idx === safeStopIdx ? { ...st, color: nextHex, opacity: nextOp } : st,
      )
      onChangeFillLayer({ stops: nextStops, color: nextStops[0].color })
    } else {
      onChangeColor(nextHex, nextOp)
    }
  }

  const updateSvFromPointer = (clientX: number, clientY: number) => {
    const box = svRef.current?.getBoundingClientRect()
    if (!box) return
    const s = clamp((clientX - box.left) / box.width, 0, 1)
    const v = clamp(1 - (clientY - box.top) / box.height, 0, 1)
    const next = { h: hsv.h, s, v }
    setHsv(next)
    const c = hsvToRgb(next.h, next.s, next.v)
    emitColor(rgbToHex(c.r, c.g, c.b), activeOp)
  }

  const handleSvDown = (e: React.PointerEvent) => {
    e.preventDefault()
    updateSvFromPointer(e.clientX, e.clientY)
    const onMove = (ev: PointerEvent) => updateSvFromPointer(ev.clientX, ev.clientY)
    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      pushRecentColor(activeHex)
      setRecentColors(loadRecentColors())
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  const popW = 248
  const popH = allowFillModes ? 448 : 390
  const left = clamp(anchorRect.left - popW - 12, 12, window.innerWidth - popW - 12)
  const top = clamp(anchorRect.top - 24, 12, window.innerHeight - popH - 12)
  const pureHueHex = (() => {
    const c = hsvToRgb(hsv.h, 1, 1)
    return rgbToHex(c.r, c.g, c.b)
  })()
  const hsl = rgbToHsl(rgb.r, rgb.g, rgb.b)

  const gradCss = `linear-gradient(90deg, ${stops
    .slice()
    .sort((a, b) => a.offset - b.offset)
    .map((s) => `${s.color} ${Math.round(s.offset * 100)}%`)
    .join(', ')})`

  return createPortal(
    <div ref={popRef} className="bio-cp-pop" style={{ left, top, width: popW }} onMouseDown={(e) => e.stopPropagation()}>
      <div className="bio-cp-head">
        <span>{allowFillModes ? 'Fill' : 'Custom'}</span>
        <button type="button" className="bio-mini-iconbtn" onClick={onClose}>×</button>
      </div>

      {allowFillModes && onChangeFillLayer && (
        <div className="bio-cp-modes">
          {(['solid', 'linear', 'radial', 'angular', 'image'] as const).map((m) => (
            <button
              key={m}
              type="button"
              className={fillType === m ? 'on' : ''}
              onClick={() => {
                if (m === 'solid') onChangeFillLayer({ type: 'solid' })
                else if (m === 'image') {
                  onChangeFillLayer({ type: 'image', imageFit: fillLayer?.imageFit ?? 'cover' })
                  if (!fillLayer?.imageSrc) onPickImageFill?.()
                } else {
                  onChangeFillLayer({
                    type: m,
                    angle: fillLayer?.angle ?? 90,
                    stops: fillLayer?.stops?.length ? fillLayer.stops : stops,
                  })
                }
              }}
            >
              {m === 'solid' ? 'Solid' : m === 'linear' ? 'Linear' : m === 'radial' ? 'Radial' : m === 'angular' ? 'Conic' : 'Img'}
            </button>
          ))}
        </div>
      )}

      {fillType === 'image' && onChangeFillLayer ? (
        <div className="bio-cp-img-box">
          {fillLayer?.imageSrc ? (
            <img src={fillLayer.imageSrc} alt="" className="bio-cp-img-prev" />
          ) : (
            <div className="bio-cp-img-empty">No image selected</div>
          )}
          <div className="bio-cp-img-row">
            <button type="button" className="bio-topbar-btn primary" onClick={onPickImageFill}>
              Choose Image…
            </button>
            <div className="bio-cp-fit-pills">
              {(['cover', 'contain', 'fill', 'tile'] as const).map((fit) => (
                <button
                  key={fit}
                  type="button"
                  className={(fillLayer?.imageFit ?? 'cover') === fit ? 'on' : ''}
                  onClick={() => onChangeFillLayer({ imageFit: fit })}
                >
                  {fit === 'cover' ? 'Fill' : fit === 'contain' ? 'Fit' : fit === 'fill' ? 'Crop' : 'Tile'}
                </button>
              ))}
            </div>
          </div>
        </div>
      ) : (
        <>
          {isGrad && onChangeFillLayer && (
            <div className="bio-cp-grad-bar-wrap">
              <div
                className="bio-cp-grad-bar"
                style={{ background: gradCss }}
                onClick={(e) => {
                  const box = e.currentTarget.getBoundingClientRect()
                  const off = clamp((e.clientX - box.left) / box.width, 0, 1)
                  const next = [...stops, { offset: Number(off.toFixed(2)), color: activeHex, opacity: 100 }].sort(
                    (a, b) => a.offset - b.offset,
                  )
                  onChangeFillLayer({ stops: next })
                  setActiveStopIdx(next.findIndex((s) => Math.abs(s.offset - off) < 0.02))
                }}
              >
                {stops.map((st, idx) => (
                  <button
                    key={idx}
                    type="button"
                    className={`bio-cp-stop${idx === safeStopIdx ? ' on' : ''}`}
                    style={{ left: `${st.offset * 100}%`, background: st.color }}
                    onClick={(e) => {
                      e.stopPropagation()
                      setActiveStopIdx(idx)
                    }}
                    onDoubleClick={(e) => {
                      e.stopPropagation()
                      if (stops.length > 2) {
                        const next = stops.filter((_, i) => i !== idx)
                        onChangeFillLayer({ stops: next })
                        setActiveStopIdx(0)
                      }
                    }}
                    title="Click to select stop • Double-click to remove"
                  />
                ))}
              </div>
              <div className="bio-cp-angle-row">
                <span>Angle</span>
                <input
                  type="range"
                  min={0}
                  max={360}
                  value={fillLayer?.angle ?? 90}
                  onChange={(e) => onChangeFillLayer({ angle: Number(e.target.value) })}
                />
                <span className="mono">{Math.round(fillLayer?.angle ?? 90)}°</span>
              </div>
            </div>
          )}

          {/* 2D Saturation / Value Square */}
          <div
            ref={svRef}
            className="bio-cp-sv"
            style={{ backgroundColor: pureHueHex }}
            onPointerDown={handleSvDown}
          >
            <div className="bio-cp-sv-white" />
            <div className="bio-cp-sv-black" />
            <div
              className="bio-cp-sv-knob"
              style={{ left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%`, backgroundColor: activeHex }}
            />
          </div>

          {/* Eyedropper + Hue & Alpha Sliders */}
          <div className="bio-cp-sliders-row">
            {onStartEyedropper && (
              <button
                type="button"
                className="bio-cp-eye-btn"
                title="Eyedropper (I)"
                onClick={() => {
                  onStartEyedropper()
                  onClose()
                }}
              >
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M13.5 2.5a1.8 1.8 0 0 0-2.5 0L8.5 5l2.5 2.5L13.5 5a1.8 1.8 0 0 0 0-2.5z" />
                  <path d="M7.5 4l4.5 4.5" />
                  <path d="M9.5 6.5L3.8 12.2l-1.3 2.3 2.3-1.3 5.7-5.7" />
                </svg>
              </button>
            )}
            <div className="bio-cp-sliders">
              <input
                type="range"
                className="bio-cp-hue"
                min={0}
                max={360}
                value={Math.round(hsv.h)}
                onChange={(e) => {
                  const h = Number(e.target.value)
                  setHsv((prev) => ({ ...prev, h }))
                  const c = hsvToRgb(h, hsv.s, hsv.v)
                  emitColor(rgbToHex(c.r, c.g, c.b), activeOp)
                }}
              />
              <div className="bio-cp-alpha-wrap">
                <div
                  className="bio-cp-alpha-grad"
                  style={{ background: `linear-gradient(90deg, transparent, ${activeHex})` }}
                />
                <input
                  type="range"
                  className="bio-cp-alpha"
                  min={0}
                  max={100}
                  value={Math.round(activeOp)}
                  onChange={(e) => emitColor(activeHex, Number(e.target.value))}
                />
              </div>
            </div>
          </div>

          {/* Format selector + Hex / RGB / HSL inputs + Opacity */}
          <div className="bio-cp-inputs">
            <button
              type="button"
              className="bio-cp-fmt-btn"
              onClick={() => setFormat((f) => (f === 'hex' ? 'rgb' : f === 'rgb' ? 'hsl' : 'hex'))}
              title="Switch color format"
            >
              {format.toUpperCase()}
            </button>
            {format === 'hex' ? (
              <input
                type="text"
                className="bio-cp-hex-inp"
                value={hexDraft}
                onChange={(e) => {
                  const raw = e.target.value.replace(/[^0-9a-fA-F]/g, '').slice(0, 6).toUpperCase()
                  setHexDraft(raw)
                  if (raw.length === 6) emitColor(`#${raw}`, activeOp)
                }}
              />
            ) : format === 'rgb' ? (
              <div className="bio-cp-triple">
                {(['r', 'g', 'b'] as const).map((ch) => (
                  <input
                    key={ch}
                    type="number"
                    min={0}
                    max={255}
                    value={rgb[ch]}
                    onChange={(e) => {
                      const next = { ...rgb, [ch]: clamp(Number(e.target.value) || 0, 0, 255) }
                      emitColor(rgbToHex(next.r, next.g, next.b), activeOp)
                    }}
                  />
                ))}
              </div>
            ) : (
              <div className="bio-cp-triple">
                <input type="number" readOnly value={hsl.h} title="Hue" />
                <input type="number" readOnly value={hsl.s} title="Sat %" />
                <input type="number" readOnly value={hsl.l} title="Light %" />
              </div>
            )}
            <div className="bio-cp-op-inp">
              <input
                type="number"
                min={0}
                max={100}
                value={Math.round(activeOp)}
                onChange={(e) => emitColor(activeHex, clamp(Number(e.target.value) || 0, 0, 100))}
              />
              <span>%</span>
            </div>
          </div>

          {/* On this page (Document Colors) */}
          {documentColors.length > 0 && (
            <div className="bio-cp-swatches-sec">
              <div className="bio-cp-swatches-lbl">On this page</div>
              <div className="bio-cp-swatches">
                {documentColors.slice(0, 14).map((c) => (
                  <button
                    key={c}
                    type="button"
                    className={`bio-cp-swatch${c.toUpperCase() === activeHex.toUpperCase() ? ' on' : ''}`}
                    style={{ backgroundColor: c }}
                    title={c}
                    onClick={() => emitColor(c, activeOp)}
                  />
                ))}
              </div>
            </div>
          )}

          {/* Recent Colors */}
          {recentColors.length > 0 && (
            <div className="bio-cp-swatches-sec">
              <div className="bio-cp-swatches-lbl">Recent</div>
              <div className="bio-cp-swatches">
                {recentColors.map((c) => (
                  <button
                    key={c}
                    type="button"
                    className={`bio-cp-swatch${c.toUpperCase() === activeHex.toUpperCase() ? ' on' : ''}`}
                    style={{ backgroundColor: c }}
                    title={c}
                    onClick={() => emitColor(c, activeOp)}
                  />
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>,
    document.body,
  )
}
