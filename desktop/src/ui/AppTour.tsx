import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { IconBack, IconClose, IconForward } from './icons'

export type TourViewTarget = 'new' | 'cookies' | 'models' | 'access'

export interface TourStep {
  id: string
  badge: string
  title: string
  body: string
  tip?: string
  noteTag?: string
  /** Optional target element selector (CSS) to spotlight with a curly arrow */
  selector?: string
  /** Navigate main view when entering this step */
  view?: TourViewTarget
  /** Optional preferred card placement relative to the spotlight */
  prefer?: 'right' | 'left' | 'bottom' | 'top' | 'center'
  /** Optional flow diagram rendered on intro step */
  showMap?: boolean
  /** Optional quick action buttons shown on the final step */
  finalActions?: boolean
}

const TOUR_STEPS: TourStep[] = [
  {
    id: 'welcome',
    badge: 'QUICK TOUR',
    title: 'Welcome to Sunless',
    body: 'Never used a proxy app before? No problem. This 60-second walkthrough moves through the real app and shows exactly where to click first.',
    showMap: true,
    view: 'new',
    prefer: 'center',
  },
  {
    id: 'nav-cookies',
    badge: 'STEP 1 · START HERE',
    noteTag: 'Not Models!',
    title: 'Accounts live in Cookies',
    body: 'Almost everyone clicks Models first by mistake. To actually sign in, always start here in Cookies.',
    selector: '[data-tour="nav-cookies"]',
    view: 'new',
    prefer: 'right',
  },
  {
    id: 'cookies-stack',
    badge: 'STEP 2 · COOKIE STACKER',
    title: 'Stack 2–4 accounts for longer RP',
    body: 'Sign in with Kimi (Google login) or ChatGPT / Codex right here. Add up to 4 accounts — when one hits its rate limit mid-RP, Sunless auto-switches to the next one.',
    tip: 'Click the guide button in the corner anytime for step-by-step account setup.',
    selector: '[data-tour="cookie-guide"]',
    view: 'cookies',
    prefer: 'left',
  },
  {
    id: 'models',
    badge: 'STEP 3 · MODELS',
    title: 'Models picks — it doesn’t sign in',
    body: 'Once your cookies are added, this page shows the live models and effort settings your accounts unlocked.',
    tip: 'If this list looks empty, hop back to Cookies and check your login.',
    selector: '[data-tour="nav-models"]',
    view: 'models',
    prefer: 'right',
  },
  {
    id: 'access',
    badge: 'STEP 4 · PROXY URL',
    title: 'Your JanitorAI Proxy URL',
    body: 'Press Go live to get an HTTPS Proxy URL you can paste straight into the JanitorAI app, website, or SillyTavern — host on PC and chat on your phone. Keep Sunless open while chatting. Cloudflare needs no account; Tailscale gives a permanent link.',
    selector: '[data-tour="access-actions"]',
    view: 'access',
    prefer: 'bottom',
  },
  {
    id: 'orbit',
    badge: 'STEP 5 · ORBIT',
    title: 'A faster, cleaner JanitorAI',
    body: 'Discover bots, open full animated HTML bios, manage Chats, Library, Following, and Personas — all cached locally and way smoother.',
    selector: '[data-tour="nav-orbit"]',
    view: 'new',
    prefer: 'right',
  },
  {
    id: 'creator',
    badge: 'STEP 6 · CREATOR HUB',
    title: 'Build bots, scripts & bios',
    body: 'Manage My Characters, Create & Edit bots, Scripts & Lorebooks, Bio Studio (visual editor), Leaderboard, and AI Workers.',
    selector: '[data-tour="nav-creator"]',
    view: 'new',
    prefer: 'right',
  },
  {
    id: 'loregate',
    badge: 'STEP 7 · LOREGATE',
    title: 'Anime & Wiki vault',
    body: 'Watch anime (even synced watch parties with friends) and pull character wikis straight into clean markdown folders for your lorebooks.',
    selector: '[data-tour="nav-loregate"]',
    view: 'new',
    prefer: 'right',
  },
  {
    id: 'rooms',
    badge: 'STEP 8 · SUNLESS ROOMS',
    title: 'Chat directly inside Sunless',
    body: 'Start a New Room to talk straight to your stacked Kimi or Codex accounts — handy for brainstorming characters, scripts, or code without opening a browser.',
    selector: '[data-tour="nav-new"]',
    view: 'new',
    prefer: 'right',
  },
  {
    id: 'footer',
    badge: 'STEP 9 · ALL SET',
    title: 'Support · Settings · Zoom',
    body: 'Dev logs & updates live in Support, theme/profile & "Take tour" live in Settings, and the Zoom button lets you tweak UI size anytime.',
    selector: '[data-tour="sbfoot-row"]',
    view: 'new',
    prefer: 'right',
    finalActions: true,
  },
]

interface RectBox {
  left: number
  top: number
  width: number
  height: number
}

function measureSelector(selector?: string): RectBox | null {
  if (!selector) return null
  const el = document.querySelector<HTMLElement>(selector)
  if (!el) return null
  const r = el.getBoundingClientRect()
  if (r.width < 2 || r.height < 2) return null
  return { left: r.left, top: r.top, width: r.width, height: r.height }
}

function buildCurlyArrowPath(
  sx: number,
  sy: number,
  ex: number,
  ey: number,
): { curve: string; head: string } {
  const dx = ex - sx
  const dy = ey - sy
  const dist = Math.hypot(dx, dy) || 1
  const nx = -dy / dist
  const ny = dx / dist

  // Create a playful hand-drawn curly loop along the midpoint (matching golivearrow vibe)
  const midX = sx + dx * 0.48
  const midY = sy + dy * 0.48
  const curlSide = dx >= 0 ? -1 : 1
  const loopR = Math.max(12, Math.min(22, dist * 0.16))

  const c1x = sx + dx * 0.24 + nx * loopR * curlSide * 1.1
  const c1y = sy + dy * 0.24 + ny * loopR * curlSide * 1.1
  const lpX = midX + nx * loopR * curlSide * 0.35
  const lpY = midY + ny * loopR * curlSide * 0.35
  const c2x = midX - (dx / dist) * loopR * 0.9 - nx * loopR * curlSide * 1.25
  const c2y = midY - (dy / dist) * loopR * 0.9 - ny * loopR * curlSide * 1.25
  const c3x = midX + (dx / dist) * loopR * 0.5 - nx * loopR * curlSide * 1.05
  const c3y = midY + (dy / dist) * loopR * 0.5 - ny * loopR * curlSide * 1.05

  const outX = ex - (dx / dist) * Math.min(34, dist * 0.25) + nx * loopR * curlSide * 0.35
  const outY = ey - (dy / dist) * Math.min(34, dist * 0.25) + ny * loopR * curlSide * 0.35

  const curve = [
    `M ${sx.toFixed(1)} ${sy.toFixed(1)}`,
    `C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${lpX.toFixed(1)} ${lpY.toFixed(1)}`,
    `C ${c3x.toFixed(1)} ${c3y.toFixed(1)}, ${outX.toFixed(1)} ${outY.toFixed(1)}, ${ex.toFixed(1)} ${ey.toFixed(1)}`,
  ].join(' ')

  // Arrowhead aligned with final tangent from (outX, outY) -> (ex, ey)
  const tx = ex - outX
  const ty = ey - outY
  const tLen = Math.hypot(tx, ty) || 1
  const ux = tx / tLen
  const uy = ty / tLen
  const headLen = 10
  const spread = 6
  const hx1 = ex - ux * headLen - uy * spread
  const hy1 = ey - uy * headLen + ux * spread
  const hx2 = ex - ux * headLen + uy * spread
  const hy2 = ey - uy * headLen - ux * spread

  const head = `M ${hx1.toFixed(1)} ${hy1.toFixed(1)} L ${ex.toFixed(1)} ${ey.toFixed(1)} L ${hx2.toFixed(1)} ${hy2.toFixed(1)}`
  return { curve, head }
}

function buildSketchRectPath(x: number, y: number, w: number, h: number, r = 9): string {
  const rad = Math.min(r, w / 2, h / 2)
  // Slightly hand-drawn quadratic edges around the spotlighted target
  return [
    `M ${(x + rad).toFixed(1)} ${(y - 1).toFixed(1)}`,
    `Q ${(x + w * 0.5).toFixed(1)} ${(y - 2.2).toFixed(1)} ${(x + w - rad).toFixed(1)} ${(y - 0.8).toFixed(1)}`,
    `Q ${(x + w + 1.5).toFixed(1)} ${(y + 0.5).toFixed(1)} ${(x + w + 1.2).toFixed(1)} ${(y + rad).toFixed(1)}`,
    `Q ${(x + w + 2.2).toFixed(1)} ${(y + h * 0.5).toFixed(1)} ${(x + w + 0.8).toFixed(1)} ${(y + h - rad).toFixed(1)}`,
    `Q ${(x + w + 0.5).toFixed(1)} ${(y + h + 1.5).toFixed(1)} ${(x + w - rad).toFixed(1)} ${(y + h + 1.2).toFixed(1)}`,
    `Q ${(x + w * 0.5).toFixed(1)} ${(y + h + 2.2).toFixed(1)} ${(x + rad).toFixed(1)} ${(y + h + 0.8).toFixed(1)}`,
    `Q ${(x - 1.5).toFixed(1)} ${(y + h + 0.5).toFixed(1)} ${(x - 1.2).toFixed(1)} ${(y + h - rad).toFixed(1)}`,
    `Q ${(x - 2.2).toFixed(1)} ${(y + h * 0.5).toFixed(1)} ${(x - 0.8).toFixed(1)} ${(y + rad).toFixed(1)}`,
    `Q ${(x - 0.5).toFixed(1)} ${(y - 1.2).toFixed(1)} ${(x + rad).toFixed(1)} ${(y - 1).toFixed(1)}`,
    'Z',
  ].join(' ')
}

export function AppTour({
  open,
  onClose,
  onNavigate,
  onOpenOrbit,
}: {
  open: boolean
  onClose: () => void
  onNavigate: (view: TourViewTarget) => void
  onOpenOrbit: () => void
}) {
  const [idx, setIdx] = useState(0)
  const [targetRect, setTargetRect] = useState<RectBox | null>(null)
  const [vp, setVp] = useState({ w: typeof innerWidth === 'number' ? innerWidth : 1280, h: typeof innerHeight === 'number' ? innerHeight : 800 })
  const [cardSize, setCardSize] = useState({ w: 344, h: 210 })
  const cardRef = useRef<HTMLDivElement>(null)

  const step = TOUR_STEPS[Math.max(0, Math.min(idx, TOUR_STEPS.length - 1))]
  const isFirst = idx === 0
  const isLast = idx === TOUR_STEPS.length - 1

  const goStep = useCallback(
    (nextIdx: number) => {
      const clamped = Math.max(0, Math.min(TOUR_STEPS.length - 1, nextIdx))
      setIdx(clamped)
      const next = TOUR_STEPS[clamped]
      if (next.view) onNavigate(next.view)
    },
    [onNavigate],
  )

  useEffect(() => {
    if (!open) return
    setIdx(0)
    if (TOUR_STEPS[0].view) onNavigate(TOUR_STEPS[0].view)
  }, [open, onNavigate])

  useLayoutEffect(() => {
    if (!open) return
    const update = () => {
      setVp({ w: innerWidth, h: innerHeight })
      setTargetRect(measureSelector(step.selector))
      if (cardRef.current) {
        const cr = cardRef.current.getBoundingClientRect()
        if (cr.width > 0 && cr.height > 0) setCardSize({ w: cr.width, h: cr.height })
      }
    }
    update()
    const raf1 = requestAnimationFrame(update)
    const t1 = setTimeout(update, 110)
    const t2 = setTimeout(update, 260)
    const t3 = setTimeout(update, 480)
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    const ro = new ResizeObserver(update)
    ro.observe(document.body)
    return () => {
      cancelAnimationFrame(raf1)
      clearTimeout(t1)
      clearTimeout(t2)
      clearTimeout(t3)
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
      ro.disconnect()
    }
  }, [open, step.selector, idx])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        onClose()
      } else if (e.key === 'ArrowRight' || (e.key === 'Enter' && !(e.target as HTMLElement)?.closest?.('button'))) {
        e.preventDefault()
        if (isLast) onClose()
        else goStep(idx + 1)
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault()
        if (!isFirst) goStep(idx - 1)
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [open, idx, isFirst, isLast, goStep, onClose])

  const layout = useMemo(() => {
    const pad = 6
    const cardW = Math.min(352, vp.w - 32)
    const cardH = cardSize.h || 210
    const margin = 16

    if (!targetRect || step.prefer === 'center') {
      return {
        hole: null,
        cardLeft: Math.round((vp.w - cardW) / 2),
        cardTop: Math.round((vp.h - cardH) / 2),
        cardW,
        arrow: null,
      }
    }

    const hole = {
      x: Math.max(2, targetRect.left - pad),
      y: Math.max(2, targetRect.top - pad),
      w: Math.min(vp.w - 4, targetRect.width + pad * 2),
      h: Math.min(vp.h - 4, targetRect.height + pad * 2),
    }

    const gap = 82
    const clampX = (x: number) => Math.max(margin, Math.min(vp.w - cardW - margin, x))
    const clampY = (y: number) => Math.max(margin, Math.min(vp.h - cardH - margin, y))

    let side: 'right' | 'left' | 'bottom' | 'top' = step.prefer ?? 'right'
    const spaceR = vp.w - (hole.x + hole.w)
    const spaceL = hole.x
    const spaceB = vp.h - (hole.y + hole.h)
    const spaceT = hole.y

    if (side === 'right' && spaceR < cardW + 44 && spaceL >= cardW + 44) side = 'left'
    if (side === 'right' && spaceR < cardW + 44 && spaceL < cardW + 44) side = spaceB >= cardH + 40 ? 'bottom' : 'top'
    if (side === 'left' && spaceL < cardW + 44 && spaceR >= cardW + 44) side = 'right'
    if (side === 'left' && spaceL < cardW + 44 && spaceR < cardW + 44) side = spaceB >= cardH + 40 ? 'bottom' : 'top'
    if (side === 'bottom' && spaceB < cardH + 48 && spaceT >= cardH + 48) side = 'top'
    if (side === 'top' && spaceT < cardH + 48 && spaceB >= cardH + 48) side = 'bottom'

    let cardLeft = 0
    let cardTop = 0
    let sx = 0
    let sy = 0
    let ex = 0
    let ey = 0

    if (side === 'right') {
      cardLeft = clampX(hole.x + hole.w + gap)
      cardTop = clampY(hole.y + hole.h / 2 - cardH / 2)
      sx = cardLeft - 8
      sy = Math.max(cardTop + 28, Math.min(cardTop + cardH - 28, hole.y + hole.h / 2 - 14))
      ex = hole.x + hole.w + 8
      ey = hole.y + hole.h / 2
    } else if (side === 'left') {
      cardLeft = clampX(hole.x - cardW - gap)
      cardTop = clampY(hole.y + hole.h / 2 - cardH / 2)
      sx = cardLeft + cardW + 8
      sy = Math.max(cardTop + 28, Math.min(cardTop + cardH - 28, hole.y + hole.h / 2 - 10))
      ex = hole.x - 8
      ey = hole.y + hole.h / 2
    } else if (side === 'bottom') {
      cardLeft = clampX(hole.x + hole.w / 2 - cardW / 2)
      cardTop = clampY(hole.y + hole.h + gap - 10)
      sx = Math.max(cardLeft + 44, Math.min(cardLeft + cardW - 44, hole.x + hole.w / 2 + 26))
      sy = cardTop - 8
      ex = hole.x + hole.w / 2
      ey = hole.y + hole.h + 8
    } else {
      cardLeft = clampX(hole.x + hole.w / 2 - cardW / 2)
      cardTop = clampY(hole.y - cardH - gap + 10)
      sx = Math.max(cardLeft + 44, Math.min(cardLeft + cardW - 44, hole.x + hole.w / 2 - 22))
      sy = cardTop + cardH + 8
      ex = hole.x + hole.w / 2
      ey = hole.y - 8
    }

    const arrow = Math.hypot(ex - sx, ey - sy) >= 24 ? buildCurlyArrowPath(sx, sy, ex, ey) : null
    return { hole, cardLeft: Math.round(cardLeft), cardTop: Math.round(cardTop), cardW, arrow }
  }, [targetRect, vp, cardSize.h, step.prefer])

  if (!open) return null

  return (
    <div className="apptour" role="dialog" aria-modal="true" aria-label="Sunless interactive tour">
      <svg className="apptour-svg" viewBox={`0 0 ${vp.w} ${vp.h}`} width={vp.w} height={vp.h} aria-hidden="true">
        <defs>
          <mask id="sunless-tour-mask">
            <rect x="0" y="0" width={vp.w} height={vp.h} fill="white" />
            {layout.hole && (
              <rect
                className="apptour-hole"
                x={layout.hole.x}
                y={layout.hole.y}
                width={layout.hole.w}
                height={layout.hole.h}
                rx="9"
                fill="black"
              />
            )}
          </mask>
        </defs>
        <rect x="0" y="0" width={vp.w} height={vp.h} fill="rgba(0,0,0,0.68)" mask="url(#sunless-tour-mask)" />
        {layout.hole && (
          <path
            key={`ring-${step.id}`}
            className="apptour-ring"
            d={buildSketchRectPath(layout.hole.x, layout.hole.y, layout.hole.w, layout.hole.h, 9)}
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}
        {layout.arrow && (
          <g key={`arrow-${step.id}`} className="apptour-arrow">
            <path
              className="apptour-arrow-line"
              d={layout.arrow.curve}
              pathLength={1}
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path
              className="apptour-arrow-head"
              d={layout.arrow.head}
              pathLength={1}
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </g>
        )}
      </svg>

      <div
        ref={cardRef}
        key={`card-${step.id}`}
        className={`apptour-card${!layout.hole ? ' centered' : ''}`}
        style={{ left: layout.cardLeft, top: layout.cardTop, width: layout.cardW }}
      >
        <div className="apptour-head">
          <div className="apptour-badges">
            <span className="apptour-badge">{step.badge}</span>
            {step.noteTag && <span className="apptour-notetag">{step.noteTag}</span>}
          </div>
          <button type="button" className="apptour-close" onClick={onClose} title="Close tour (Esc)" aria-label="Close tour">
            <IconClose />
          </button>
        </div>

        <h3 className="apptour-title">{step.title}</h3>
        <p className="apptour-body">{step.body}</p>

        {step.showMap && (
          <div className="apptour-map" aria-label="Setup flow">
            <div className="apptour-map-node">
              <b>1. Cookies</b>
              <span>Sign in</span>
            </div>
            <svg className="apptour-map-arr" viewBox="0 0 28 16" fill="none" aria-hidden="true">
              <path d="M2 10 C 8 3, 18 3, 25 9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
              <path d="M21 4 L 26 9 L 20 12" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <div className="apptour-map-node">
              <b>2. Access</b>
              <span>Live link</span>
            </div>
            <svg className="apptour-map-arr" viewBox="0 0 28 16" fill="none" aria-hidden="true">
              <path d="M2 10 C 8 3, 18 3, 25 9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
              <path d="M21 4 L 26 9 L 20 12" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <div className="apptour-map-node">
              <b>3. Orbit / RP</b>
              <span>Play &amp; build</span>
            </div>
          </div>
        )}

        {step.tip && <div className="apptour-tip">{step.tip}</div>}

        <div className="apptour-dots" role="tablist" aria-label="Tour steps">
          {TOUR_STEPS.map((s, i) => (
            <button
              key={s.id}
              type="button"
              role="tab"
              aria-selected={i === idx}
              aria-label={`Go to ${s.title}`}
              className={`apptour-dot${i === idx ? ' on' : i < idx ? ' done' : ''}`}
              onClick={() => goStep(i)}
            />
          ))}
        </div>

        <div className="apptour-foot">
          {step.finalActions ? (
            <>
              <button
                type="button"
                className="btn small quiet"
                onClick={() => {
                  onClose()
                  onOpenOrbit()
                }}
              >
                Open Orbit
              </button>
              <button
                type="button"
                className="btn small"
                onClick={() => {
                  onClose()
                  onNavigate('cookies')
                }}
              >
                Go to Cookies
              </button>
            </>
          ) : (
            <>
              <button type="button" className="btn small quiet" onClick={onClose}>
                Skip
              </button>
              <div className="apptour-nav">
                {!isFirst && (
                  <button type="button" className="btn small quiet" onClick={() => goStep(idx - 1)}>
                    <IconBack />
                    Back
                  </button>
                )}
                <button type="button" className="btn small" onClick={() => goStep(idx + 1)}>
                  {isFirst ? 'Start tour' : 'Next'}
                  <IconForward />
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
