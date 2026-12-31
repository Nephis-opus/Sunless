import { useEffect, useState } from 'react'
import type {
  OrbitRpgBodyPartState,
  OrbitRpgBodyZone,
  OrbitRpgInjurySeverity,
  OrbitRpgInnerThought,
  OrbitRpgPendingCheck,
} from '../../../shared/orbit'
import { BODY_ZONES, checkBandLabel, formatMod } from '../../../shared/rpg'
import { AsciiHeadline } from '../../ui/AsciiHeadline'

/* ---- Crisp 1.5px Monochrome RPG Icons ---- */

export function IconRpgD20({ size = 15 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polygon points="12 2 21 7 21 17 12 22 3 17 3 7 12 2" />
      <polygon points="12 6.2 17.6 15.2 6.4 15.2 12 6.2" />
      <line x1="12" y1="2" x2="12" y2="6.2" />
      <line x1="21" y1="7" x2="17.6" y2="15.2" />
      <line x1="3" y1="7" x2="6.4" y2="15.2" />
      <line x1="12" y1="22" x2="17.6" y2="15.2" />
      <line x1="12" y1="22" x2="6.4" y2="15.2" />
    </svg>
  )
}

export function IconRpgPhone({ size = 15 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="6" y="2.5" width="12" height="19" rx="2.5" />
      <line x1="10.5" y1="18.2" x2="13.5" y2="18.2" />
    </svg>
  )
}

export function IconRpgBag({ size = 15 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6 8h12l1 12H5L6 8Z" />
      <path d="M9 8V6a3 3 0 0 1 6 0v2" />
    </svg>
  )
}

export function IconRpgEye({ open = true, size = 15 }: { open?: boolean; size?: number }) {
  return open ? (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6Z" />
      <circle cx="12" cy="12" r="2.7" />
    </svg>
  ) : (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 3l18 18" />
      <path d="M10.6 10.6a2.5 2.5 0 0 0 2.8 2.8" />
      <path d="M9.4 5.4A9.8 9.8 0 0 1 12 5c6 0 9.5 7 9.5 7a16 16 0 0 1-3.3 4.1" />
      <path d="M6.2 6.2A15.8 15.8 0 0 0 2.5 12s3.5 7 9.5 7a9.7 9.7 0 0 0 3.5-.6" />
    </svg>
  )
}

export function IconRpgCompass({ size = 15 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <polygon points="15.5 8.5 13.4 13.4 8.5 15.5 10.6 10.6 15.5 8.5" />
    </svg>
  )
}

/* ---- Inline Click-to-Edit Text/Number ---- */

export function RpgInlineEdit({
  value,
  onSave,
  placeholder = 'Click to edit',
  className = '',
  numeric = false,
  min,
  max,
}: {
  value: string | number
  onSave: (next: string) => void
  placeholder?: string
  className?: string
  numeric?: boolean
  min?: number
  max?: number
}) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(String(value))

  useEffect(() => {
    setDraft(String(value))
  }, [value])

  const commit = () => {
    setEditing(false)
    const trimmed = draft.trim()
    if (!trimmed && !numeric) return
    if (trimmed !== String(value)) onSave(trimmed)
  }

  if (editing) {
    return (
      <input
        type={numeric ? 'number' : 'text'}
        min={min}
        max={max}
        className={`orbit-rpg-inline-input ${className}`.trim()}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            commit()
          } else if (e.key === 'Escape') {
            setDraft(String(value))
            setEditing(false)
          }
        }}
        autoFocus
      />
    )
  }

  return (
    <button
      type="button"
      className={`orbit-rpg-inline-val ${className}`.trim()}
      onClick={() => setEditing(true)}
      title="Click to edit"
    >
      {String(value) || placeholder}
    </button>
  )
}

/* ---- Editorial Episode Chapter Divider ---- */

export function RpgEpisodeDivider({ number, title }: { number: number; title: string }) {
  return (
    <div className="orbit-rpg-ep-divider" role="separator" aria-label={`Episode ${number}: ${title}`}>
      <span className="orbit-rpg-ep-line" />
      <span className="orbit-rpg-ep-label">
        <span className="orbit-rpg-ep-num">EP. {String(number).padStart(2, '0')}</span>
        <span className="orbit-rpg-ep-sep">·</span>
        <span className="orbit-rpg-ep-title">
          <AsciiHeadline text={title || `Episode ${number}`} />
        </span>
      </span>
      <span className="orbit-rpg-ep-line" />
    </div>
  )
}

/* ---- Screenplay Margin-Indented Inner Thoughts ---- */

export function RpgThoughtsBlock({ thoughts }: { thoughts: OrbitRpgInnerThought[] }) {
  if (!thoughts.length) return null
  return (
    <div className="orbit-rpg-thoughts" aria-label="Inner thoughts">
      {thoughts.map((t, i) => (
        <div key={`${t.speaker}-${i}`} className="orbit-rpg-thought-line">
          <span className="orbit-rpg-thought-speaker">{t.speaker} · THOUGHT</span>
          <p>{t.text}</p>
        </div>
      ))}
    </div>
  )
}

/* ---- Tactile Monochrome d20 Check Card ---- */

export function RpgCheckCard({
  check,
  busy = false,
  onRoll,
}: {
  check: OrbitRpgPendingCheck
  busy?: boolean
  onRoll?: () => void
}) {
  const [rolling, setRolling] = useState(false)
  const [previewDie, setPreviewDie] = useState<number>(check.die ?? 20)

  const handleClickRoll = () => {
    if (rolling || busy || check.rolled || !onRoll) return
    setRolling(true)
    let ticks = 0
    const iv = window.setInterval(() => {
      ticks++
      setPreviewDie(1 + Math.floor(Math.random() * 20))
      if (ticks >= 7) {
        window.clearInterval(iv)
        setRolling(false)
        onRoll()
      }
    }, 52)
  }

  const bandClass =
    check.band === 'crit_success' || check.band === 'success'
      ? ' is-pass'
      : check.band === 'partial'
        ? ' is-partial'
        : check.band === 'fail' || check.band === 'crit_fail'
          ? ' is-fail'
          : ''

  return (
    <div className={`orbit-rpg-check-card${bandClass}${rolling ? ' is-rolling' : ''}`}>
      <div className={`orbit-rpg-d20-badge${rolling ? ' spinning' : ''}`}>
        <svg viewBox="0 0 40 40" width="34" height="34" fill="none" stroke="currentColor" strokeWidth="1.2" aria-hidden="true">
          <polygon points="20 3 35 11.5 35 28.5 20 37 5 28.5 5 11.5" />
          <polygon points="20 8.5 30 25.5 10 25.5" opacity="0.35" />
        </svg>
        <span className="orbit-rpg-d20-num">{check.rolled ? check.die : rolling ? previewDie : '20'}</span>
      </div>

      <div className="orbit-rpg-check-body">
        <div className="orbit-rpg-check-top">
          <span className="orbit-rpg-check-stat">{check.stat.toUpperCase()} CHECK</span>
          <span className="orbit-rpg-check-dc">DC {check.dc}</span>
          {typeof check.modifier === 'number' && (
            <span className="orbit-rpg-check-mod">{formatMod(check.modifier)}</span>
          )}
        </div>
        <div className="orbit-rpg-check-reason">{check.reason}</div>
        {check.rolled && (
          <div className="orbit-rpg-check-verdict">
            <span className="orbit-rpg-check-math">
              d20({check.die}) {formatMod(check.modifier ?? 0)} = <b>{check.total}</b>
            </span>
            <span className="orbit-rpg-check-band">{checkBandLabel(check.band)}</span>
          </div>
        )}
      </div>

      {!check.rolled && onRoll && (
        <button
          type="button"
          className="btn small orbit-rpg-roll-btn"
          disabled={rolling || busy}
          onClick={handleClickRoll}
        >
          {rolling ? 'Rolling…' : 'Roll d20'}
        </button>
      )}
    </div>
  )
}

/* ---- Minimalist NieR/MGS Wireframe Body Status Silhouette ---- */

const SEVERITY_ORDER: OrbitRpgInjurySeverity[] = ['healthy', 'scratched', 'injured', 'critical']

export function RpgBodySilhouette({
  body,
  onUpdateZone,
}: {
  body: Record<OrbitRpgBodyZone, OrbitRpgBodyPartState>
  onUpdateZone: (zone: OrbitRpgBodyZone, patch: OrbitRpgBodyPartState) => void
}) {
  const [selected, setSelected] = useState<OrbitRpgBodyZone>('torso')
  const activePart = body[selected] ?? { severity: 'healthy', note: '' }
  const activeLabel = BODY_ZONES.find((z) => z.id === selected)?.label || selected

  const clsFor = (z: OrbitRpgBodyZone) => {
    const sev = body[z]?.severity ?? 'healthy'
    return `orbit-rpg-zone sev-${sev}${selected === z ? ' is-sel' : ''}`
  }

  return (
    <div className="orbit-rpg-body-wrap">
      <svg className="orbit-rpg-body-svg" viewBox="0 0 120 186" role="img" aria-label="Body status silhouette">
        {/* Head */}
        <circle cx="60" cy="22" r="13" className={clsFor('head')} onClick={() => setSelected('head')} />
        {/* Torso */}
        <path d="M43 40 L77 40 L73 98 L47 98 Z" className={clsFor('torso')} onClick={() => setSelected('torso')} />
        {/* Left Arm (viewer left = actor right, labeled cleanly) */}
        <path d="M40 42 L26 46 L18 96 L28 98 L36 60 Z" className={clsFor('r_arm')} onClick={() => setSelected('r_arm')} />
        {/* Right Arm */}
        <path d="M80 42 L94 46 L102 96 L92 98 L84 60 Z" className={clsFor('l_arm')} onClick={() => setSelected('l_arm')} />
        {/* Right Leg */}
        <path d="M47 102 L58 102 L55 174 L43 174 Z" className={clsFor('r_leg')} onClick={() => setSelected('r_leg')} />
        {/* Left Leg */}
        <path d="M62 102 L73 102 L77 174 L65 174 Z" className={clsFor('l_leg')} onClick={() => setSelected('l_leg')} />
      </svg>

      <div className="orbit-rpg-body-detail">
        <div className="orbit-rpg-body-head">
          <span>{activeLabel}</span>
          <button
            type="button"
            className={`orbit-rpg-sev-pill sev-${activePart.severity}`}
            onClick={() => {
              const nextIdx = (SEVERITY_ORDER.indexOf(activePart.severity) + 1) % SEVERITY_ORDER.length
              onUpdateZone(selected, { ...activePart, severity: SEVERITY_ORDER[nextIdx] })
            }}
            title="Click to cycle injury status"
          >
            {activePart.severity}
          </button>
        </div>

        <input
          className="orbit-input orbit-rpg-compact-input"
          value={activePart.note}
          placeholder={`Note for ${activeLabel.toLowerCase()}…`}
          onChange={(e) => onUpdateZone(selected, { ...activePart, note: e.target.value })}
        />

        <div className="orbit-rpg-zone-pills">
          {BODY_ZONES.map((z) => {
            const sev = body[z.id]?.severity ?? 'healthy'
            return (
              <button
                key={z.id}
                type="button"
                className={`orbit-rpg-zone-chip sev-${sev}${selected === z.id ? ' on' : ''}`}
                onClick={() => setSelected(z.id)}
              >
                {z.label}
              </button>
            )
          })}
        </div>
      </div>
    </div>
  )
}
