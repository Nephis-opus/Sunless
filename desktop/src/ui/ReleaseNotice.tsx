import { useEffect, useRef, useState } from 'react'
import { IconClose } from './icons'

const NOTICE_KEY = 'sl.notice.0.1.13.seen'

const ITEMS: Array<{ label: string; text: string }> = [
  { label: 'Lounge', text: 'Anime moved here, plus Manga, Light Novels, and Comics (GetComics + .cbz/.cbr).' },
  { label: 'Orbit', text: 'Script v2 UI, Resend button, editable Standard/Ultimate prompts, 2M context preset.' },
  { label: 'Access', text: 'Optional custom API key under Proxy URL.' },
  { label: 'Quality of life', text: 'Alt+1–4 tabs, movable home bar, real creator badges, and chat sync/dedup fixes.' },
]

function hasSeenNotice(): boolean {
  try {
    return localStorage.getItem(NOTICE_KEY) === '1'
  } catch {
    return true
  }
}

/** One-time v0.1.13 what's-new notice. */
export function ReleaseNotice({
  active,
  onOpenLounge,
}: {
  active: boolean
  onOpenLounge?: () => void
}) {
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

  const openLounge = () => {
    dismiss()
    onOpenLounge?.()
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
        <div className="nbody" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <h2 id="release-notice-title" style={{ margin: 0, font: '400 21px/1.25 var(--serif)', color: 'var(--ink)' }}>
            What’s new in 0.1.13
          </h2>
          <ul style={{ margin: 0, padding: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: 10 }}>
            {ITEMS.map((item) => (
              <li key={item.label} style={{ fontSize: 13, lineHeight: 1.5, color: 'var(--dim)' }}>
                <b style={{ color: 'var(--ink)', fontWeight: 500 }}>{item.label}</b>
                {' — '}
                {item.text}
              </li>
            ))}
          </ul>
          <div className="row" style={{ marginTop: 4, gap: 8, flexWrap: 'nowrap' }}>
            <span className="grow" />
            {onOpenLounge && (
              <button type="button" className="btn small quiet" onClick={openLounge}>
                Open Lounge
              </button>
            )}
            <button ref={okRef} type="button" className="btn small solid" onClick={dismiss}>
              Got it
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
