import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type WheelEvent as ReactWheelEvent } from 'react'
import { createPortal } from 'react-dom'
import { mod } from '../lib/desk'

const MIN_ZOOM = -4
const MAX_ZOOM = 5
const STEP = 0.5
const TRACK_H = 144
const APPLY_DELAY_MS = 3000

function clampStep(v: number): number {
  const clamped = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, v))
  return Math.round(clamped / STEP) * STEP
}

function pctFor(level: number, defaultLevel: number): number {
  return Math.round(Math.pow(1.2, level - defaultLevel) * 100)
}

function ZoomIcon() {
  return (
    <svg width={16} height={16} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.25} aria-hidden="true">
      <circle cx="7" cy="7" r="4.25" />
      <path d="M10.2 10.2 13 13" />
      <path d="M7 5.2v3.6M5.2 7h3.6" />
    </svg>
  )
}

export function ZoomButton({
  level,
  defaultLevel,
  zoomPct,
  onSet,
  onReset,
}: {
  level: number
  defaultLevel: number
  zoomPct: number
  onSet: (level: number) => void
  onReset: () => void
}) {
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState(level)
  const [pendingApply, setPendingApply] = useState(false)
  const [pos, setPos] = useState<{ bottom: number; left: number } | null>(null)
  const btnRef = useRef<HTMLButtonElement>(null)
  const popRef = useRef<HTMLDivElement>(null)
  const trackRef = useRef<HTMLDivElement>(null)
  const draggingRef = useRef(false)
  const timerRef = useRef<number | null>(null)
  const pendingRef = useRef<number | null>(null)

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }, [])

  // Keep draft synced with external zoom changes when nothing is pending.
  useEffect(() => {
    if (pendingRef.current === null && !draggingRef.current) {
      setDraft(level)
    }
  }, [level])

  const commitNow = useCallback((next?: number) => {
    clearTimer()
    const target = next ?? pendingRef.current
    pendingRef.current = null
    setPendingApply(false)
    if (target !== null && target !== undefined && Math.abs(target - level) >= 0.01) {
      onSet(target)
    }
  }, [clearTimer, level, onSet])

  const scheduleDraft = useCallback((next: number) => {
    setDraft(next)
    pendingRef.current = next
    setPendingApply(Math.abs(next - level) >= 0.01)
    clearTimer()
    if (!draggingRef.current) {
      timerRef.current = window.setTimeout(() => {
        commitNow(next)
      }, APPLY_DELAY_MS)
    }
  }, [clearTimer, commitNow, level])

  // Flush cleanly if popover closes or component unmounts while a zoom change is queued.
  useEffect(() => {
    if (!open && pendingRef.current !== null) {
      commitNow()
    }
  }, [open, commitNow])

  useEffect(() => () => clearTimer(), [clearTimer])

  const shownLevel = pendingApply || draggingRef.current ? draft : level
  const shownPct = pendingApply || draggingRef.current ? pctFor(draft, defaultLevel) : zoomPct
  const pctRatio = Math.max(0, Math.min(1, (shownLevel - MIN_ZOOM) / (MAX_ZOOM - MIN_ZOOM)))
  const isDefault = Math.abs(shownLevel - defaultLevel) < 0.01

  const measure = useCallback(() => {
    const el = btnRef.current
    if (!el) return
    const r = el.getBoundingClientRect()
    const popW = 54
    const left = Math.max(8, Math.min(r.left + r.width / 2 - popW / 2, window.innerWidth - popW - 8))
    setPos({ bottom: window.innerHeight - r.top + 8, left })
  }, [])

  useLayoutEffect(() => {
    if (open) measure()
  }, [open, measure])

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node | null
      if (btnRef.current?.contains(t) || popRef.current?.contains(t)) return
      setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        setOpen(false)
        btnRef.current?.focus()
      }
    }
    window.addEventListener('mousedown', onDown, true)
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('resize', measure)
    return () => {
      window.removeEventListener('mousedown', onDown, true)
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('resize', measure)
    }
  }, [open, measure])

  const levelFromClientY = useCallback((clientY: number) => {
    const tr = trackRef.current
    if (!tr) return draft
    const r = tr.getBoundingClientRect()
    const ratio = 1 - Math.max(0, Math.min(1, (clientY - r.top) / r.height))
    return clampStep(MIN_ZOOM + ratio * (MAX_ZOOM - MIN_ZOOM))
  }, [draft])

  const onTrackPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault()
    draggingRef.current = true
    clearTimer()
    e.currentTarget.setPointerCapture(e.pointerId)
    const next = levelFromClientY(e.clientY)
    setDraft(next)
    pendingRef.current = next
    setPendingApply(Math.abs(next - level) >= 0.01)
  }

  const onTrackPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return
    const next = levelFromClientY(e.clientY)
    setDraft(next)
    pendingRef.current = next
    setPendingApply(Math.abs(next - level) >= 0.01)
  }

  const onTrackPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    draggingRef.current = false
    try { e.currentTarget.releasePointerCapture(e.pointerId) } catch {}
    if (pendingRef.current !== null) {
      scheduleDraft(pendingRef.current)
    }
  }

  const onWheel = (e: ReactWheelEvent<HTMLDivElement>) => {
    e.preventDefault()
    const delta = e.deltaY < 0 ? STEP : -STEP
    const base = pendingRef.current ?? draft
    scheduleDraft(clampStep(base + delta))
  }

  const handleReset = () => {
    clearTimer()
    pendingRef.current = null
    setPendingApply(false)
    setDraft(defaultLevel)
    onReset()
  }

  const ticks = Array.from({ length: Math.round((MAX_ZOOM - MIN_ZOOM) / 1) + 1 }, (_, i) => MIN_ZOOM + i)

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        className={`sbfoot-icon${open ? ' open' : ''}${!isDefault ? ' active' : ''}`}
        onClick={() => setOpen((v) => !v)}
        title={`Display zoom (${zoomPct}%) · ${mod}− / ${mod}+ / ${mod}0`}
        aria-label={`Display zoom ${zoomPct}%`}
        aria-expanded={open}
      >
        <ZoomIcon />
      </button>

      {open && pos && createPortal(
        <div
          ref={popRef}
          className="sbzoom-pop"
          style={{ bottom: pos.bottom, left: pos.left }}
          role="dialog"
          aria-label="Display zoom slider"
          onWheel={onWheel}
        >
          <button
            type="button"
            className="sbzoom-pct"
            onClick={() => (pendingApply ? commitNow() : handleReset())}
            title={pendingApply ? 'Click to apply now (auto-applies in 3s)' : `Reset zoom (${mod}0)`}
            aria-label={pendingApply ? `Apply ${shownPct}% now` : `Reset zoom from ${shownPct}%`}
          >
            {shownPct}%
          </button>

          <div
            ref={trackRef}
            className="sbzoom-track"
            style={{ height: TRACK_H }}
            role="slider"
            tabIndex={0}
            aria-label="Zoom level"
            aria-valuemin={MIN_ZOOM}
            aria-valuemax={MAX_ZOOM}
            aria-valuenow={shownLevel}
            aria-valuetext={`${shownPct}%`}
            onPointerDown={onTrackPointerDown}
            onPointerMove={onTrackPointerMove}
            onPointerUp={onTrackPointerUp}
            onPointerCancel={onTrackPointerUp}
            onKeyDown={(e) => {
              const base = pendingRef.current ?? draft
              if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
                e.preventDefault()
                scheduleDraft(clampStep(base + STEP))
              } else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
                e.preventDefault()
                scheduleDraft(clampStep(base - STEP))
              } else if (e.key === 'Enter' && pendingApply) {
                e.preventDefault()
                commitNow()
              } else if (e.key === '0' || e.key === 'Home') {
                e.preventDefault()
                handleReset()
              }
            }}
          >
            <div className="sbzoom-rail" />
            <div className="sbzoom-fill" style={{ height: `${pctRatio * 100}%` }} />
            <div className="sbzoom-ticks" aria-hidden="true">
              {ticks.map((t) => {
                const posPct = ((t - MIN_ZOOM) / (MAX_ZOOM - MIN_ZOOM)) * 100
                const isDef = Math.abs(t - defaultLevel) < 0.01
                return (
                  <i
                    key={t}
                    className={isDef ? 'def' : undefined}
                    style={{ bottom: `${posPct}%` }}
                  />
                )
              })}
            </div>
            <div
              className="sbzoom-thumb"
              style={{ bottom: `${pctRatio * 100}%` }}
            />
          </div>

          <button
            type="button"
            className="sbzoom-reset"
            disabled={!pendingApply && isDefault}
            onClick={() => (pendingApply ? commitNow() : handleReset())}
            title={pendingApply ? 'Apply zoom now (auto-applies after 3s)' : `Reset to default (${mod}0)`}
          >
            {pendingApply ? 'Apply' : 'Reset'}
          </button>
        </div>,
        document.body,
      )}
    </>
  )
}
