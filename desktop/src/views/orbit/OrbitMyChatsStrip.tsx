import { useEffect, useMemo, useRef, useState } from 'react'
import type { OrbitChatSession } from '../../../shared/orbit'
import { ago } from '../../lib/desk'
import { IconClock, IconChat, IconDown, IconLock } from './OrbitMyChatsIcons'

const OPEN_KEY = 'sl.orbit.mychats.open'
const BATCH = 8
const MAX_ITEMS = 16

function loadOpen(): boolean {
  try {
    const raw = localStorage.getItem(OPEN_KEY)
    if (raw === '0') return false
  } catch {}
  return true
}

function cleanSnippet(raw?: string): string {
  if (!raw) return ''
  return raw
    .replace(/\r?\n+/g, ' ')
    .replace(/\*+/g, '')
    .replace(/["“”]{2,}/g, '"')
    .replace(/\s+/g, ' ')
    .trim()
}

export function OrbitMyChatsStrip({
  sessions,
  onOpenSession,
  onSeeAll,
}: {
  sessions: OrbitChatSession[]
  onOpenSession: (s: OrbitChatSession) => void
  onSeeAll: () => void
}) {
  const [open, setOpen] = useState<boolean>(loadOpen)
  const [visibleCount, setVisibleCount] = useState<number>(BATCH)
  const scrollerRef = useRef<HTMLDivElement>(null)
  const loadedExtraRef = useRef(false)

  const capped = useMemo(() => {
    return [...sessions]
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
      .slice(0, MAX_ITEMS)
  }, [sessions])

  const shown = useMemo(() => capped.slice(0, visibleCount), [capped, visibleCount])
  const hasMore = visibleCount < capped.length

  useEffect(() => {
    try { localStorage.setItem(OPEN_KEY, open ? '1' : '0') } catch {}
  }, [open])

  const checkLoadMore = (el: HTMLDivElement | null) => {
    if (!el || loadedExtraRef.current || !hasMore) return
    if (el.scrollLeft + el.clientWidth >= el.scrollWidth - 140) {
      loadedExtraRef.current = true
      setVisibleCount(MAX_ITEMS)
    }
  }

  // If the first batch already fits completely without horizontal scroll, don't leave users stuck — keep it clickable/autoload on scroll or when more cards overflow.
  useEffect(() => {
    if (!open) return
    const el = scrollerRef.current
    if (!el || !hasMore) return
    if (el.scrollWidth <= el.clientWidth + 8 && visibleCount < capped.length) {
      setVisibleCount(MAX_ITEMS)
    }
  }, [open, shown.length, hasMore, visibleCount, capped.length])

  if (capped.length === 0) return null

  return (
    <section className="orbit-mychats" aria-label="My Chats">
      <div className="orbit-mychats-head">
        <button
          type="button"
          className={`orbit-mychats-toggle${open ? ' open' : ''}`}
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          <span>My Chats</span>
          <small className="orbit-mychats-count">{sessions.length}</small>
          <span className="orbit-mychats-chev" aria-hidden="true">
            <IconDown />
          </span>
        </button>

        {open && (
          <button
            type="button"
            className="orbit-mychats-all"
            onClick={onSeeAll}
            title="Open full Chats tab"
          >
            See all
          </button>
        )}
      </div>

      {open && (
        <div
          ref={scrollerRef}
          className="orbit-mychats-rail"
          onScroll={(e) => checkLoadMore(e.currentTarget)}
          onWheel={(e) => {
            const el = e.currentTarget
            if (el.scrollWidth <= el.clientWidth) return
            if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && !e.shiftKey) {
              el.scrollLeft += e.deltaY
              e.preventDefault()
              checkLoadMore(el)
            }
          }}
        >
          {shown.map((s) => {
            const snippet = cleanSnippet(s.lastMessagePreview || s.summary) || 'Tap to continue this chat.'
            const isPrivate = s.isPublished === false || s.isUnpublishedBot === true
            const msgs = Number.isFinite(s.messageCount) ? s.messageCount : 0
            return (
              <div
                key={s.id}
                role="button"
                tabIndex={0}
                className="orbit-mc-card"
                onClick={() => onOpenSession(s)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    onOpenSession(s)
                  }
                }}
                title={s.botName}
              >
                <div className="orbit-mc-title-row">
                  {isPrivate && (
                    <span className="orbit-mc-lock" title="Private / unpublished">
                      <IconLock />
                    </span>
                  )}
                  <span className="orbit-mc-title">{s.botName || 'Untitled character'}</span>
                </div>

                <div className="orbit-mc-body">
                  <div className="orbit-mc-art">
                    {s.botAvatar ? (
                      <img
                        src={s.botAvatar}
                        alt=""
                        loading="lazy"
                        className="orbit-mc-bot-img"
                        onError={(e) => { e.currentTarget.style.opacity = '0' }}
                      />
                    ) : (
                      <div className="orbit-mc-bot-fallback">
                        {(s.botName || '?').slice(0, 1).toUpperCase()}
                      </div>
                    )}
                    {s.personaAvatar && (
                      <img
                        src={s.personaAvatar}
                        alt={s.personaName || ''}
                        loading="lazy"
                        className="orbit-mc-persona-img"
                        title={s.personaName ? `Persona: ${s.personaName}` : undefined}
                        onError={(e) => { e.currentTarget.style.display = 'none' }}
                      />
                    )}
                  </div>

                  <p className="orbit-mc-snippet">{snippet}</p>
                </div>

                <div className="orbit-mc-foot">
                  <div className="orbit-mc-meta">
                    <span>
                      <IconClock />
                      {ago(s.updatedAt)}
                    </span>
                    <span>
                      <IconChat />
                      {msgs} {msgs === 1 ? 'message' : 'messages'}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="orbit-mc-continue"
                    onClick={(e) => {
                      e.stopPropagation()
                      onOpenSession(s)
                    }}
                  >
                    Continue
                  </button>
                </div>
              </div>
            )
          })}

          {hasMore && (
            <button
              type="button"
              className="orbit-mc-more"
              onClick={() => {
                loadedExtraRef.current = true
                setVisibleCount(MAX_ITEMS)
              }}
              title="Load remaining recent chats"
            >
              +{capped.length - visibleCount} more
            </button>
          )}
        </div>
      )}
    </section>
  )
}
