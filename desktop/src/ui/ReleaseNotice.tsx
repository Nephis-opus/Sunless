import { useEffect, useRef, useState } from 'react'
import { IconClose } from './icons'

const NOTICE_KEY = 'sl.notice.0.1.8.seen'

function hasSeenNotice(): boolean {
  try {
    return localStorage.getItem(NOTICE_KEY) === '1'
  } catch {
    return true
  }
}

/** One-time v0.1.8 update notice warning users that RPG, VN, and related modes are still WIP. */
export function ReleaseNotice({ active }: { active: boolean }) {
  const [open, setOpen] = useState<boolean>(() => !hasSeenNotice())
  const okRef = useRef<HTMLButtonElement>(null)

  const dismiss = () => {
    try {
      localStorage.setItem(NOTICE_KEY, '1')
    } catch {
      /* ignore */
    }
    setOpen(false)
  }

  useEffect(() => {
    if (!active || !open) return
    okRef.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        dismiss()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [active, open])

  if (!active || !open) return null

  return (
    <div
      className="scrim center"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) dismiss()
      }}
    >
      <div className="ncard" role="dialog" aria-modal="true" aria-labelledby="release-notice-title">
        <button type="button" className="iconbtn nclose" onClick={dismiss} aria-label="Close">
          <IconClose />
        </button>
        <div className="nbody" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, font: '500 10.5px var(--mono)', letterSpacing: '0.1em', textTransform: 'uppercase', color: 'var(--faint)' }}>
            <span style={{ width: 6, height: 6, borderRadius: '50%', background: '#d8a657', flexShrink: 0 }} aria-hidden="true" />
            <span>Sunless 0.1.8 · Work in progress</span>
          </div>
          <h2 id="release-notice-title" style={{ margin: 0, font: '400 22px/1.25 var(--serif)', color: 'var(--ink)' }}>
            RPG &amp; Visual Novel modes are under heavy work
          </h2>
          <p style={{ margin: 0, fontSize: 13, lineHeight: 1.55, color: 'var(--dim)' }}>
            Visual Novel Stage, Dating Sim, RPG Mode, and related features are still being built.
            Expect bugs, missing pieces, and things that may not work properly until they are finished.
          </p>
          <p style={{ margin: 0, fontSize: 12.5, lineHeight: 1.5, color: 'var(--faint)' }}>
            Regular JanitorAI-synced Orbit chats, Archive, LoreGate, and the rest of Sunless continue working normally.
          </p>
          <div className="row" style={{ marginTop: 4 }}>
            <span className="grow" />
            <button ref={okRef} type="button" className="btn small solid" onClick={dismiss}>
              Got it
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
