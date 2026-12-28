import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import {
  hasMusicManiaTag,
  resolveCreatorAvatarUrl,
  resolveOrbitEventTheme,
  type OrbitCard,
  type OrbitEventTheme,
} from '../../../shared/orbit'
import { OrbitCardFallbackAscii } from './OrbitAscii'
import { compactCount, sanitizeOrbitBio } from './utils'

function OrbitEventBadge({ theme }: { theme: OrbitEventTheme }) {
  switch (theme) {
    case 'xmas':
      return (
        <svg className="orbit-event-xmas-lights" viewBox="0 0 220 16" preserveAspectRatio="none" aria-hidden="true">
          <path d="M0 3 Q28 9 55 3 T110 3 T165 3 T220 3" fill="none" stroke="rgba(255,255,255,0.22)" strokeWidth="1" />
          {[
            { cx: 18, c: '#ef4444' },
            { cx: 42, c: '#22c55e' },
            { cx: 66, c: '#facc15' },
            { cx: 92, c: '#38bdf8' },
            { cx: 118, c: '#f472b6' },
            { cx: 144, c: '#22c55e' },
            { cx: 170, c: '#ef4444' },
            { cx: 196, c: '#facc15' },
          ].map((b) => (
            <g key={b.cx}>
              <circle cx={b.cx} cy="7.5" r="2.2" fill={b.c} />
              <circle cx={b.cx} cy="7.5" r="4.5" fill={b.c} opacity="0.25" />
            </g>
          ))}
        </svg>
      )
    case 'ny2025':
      return <span className="orbit-event-stamp-2025" aria-hidden="true">2025</span>
    case 'kinktober':
      return (
        <svg className="orbit-event-corner-emblem" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 3c.5 0 1 .9 1 2h-2c0-1.1.5-2 1-2Z" fill="#22c55e" />
          <ellipse cx="12" cy="13.5" rx="8.5" ry="7" fill="#ea580c" />
          <ellipse cx="12" cy="13.5" rx="5" ry="6.8" fill="#f97316" />
          <polygon points="8.2,11.5 10.6,11.5 9.4,9.6" fill="#180c04" />
          <polygon points="13.4,11.5 15.8,11.5 14.6,9.6" fill="#180c04" />
          <path d="M8 15.2c1.2 1.8 6.8 1.8 8 0-.8 2.2-7.2 2.2-8 0Z" fill="#fde047" />
        </svg>
      )
    case 'valentine':
      return (
        <svg className="orbit-event-corner-emblem is-valentine" viewBox="0 0 24 24" aria-hidden="true">
          <path
            d="M12 20.5s-6.8-4.4-8.6-8.4C1.9 8.8 4.4 5 8 5c2 0 3.3 1.1 4 2.3C12.7 6.1 14 5 16 5c3.6 0 6.1 3.8 4.6 7.1-1.8 4-8.6 8.4-8.6 8.4Z"
            fill="rgba(251, 113, 133, 0.28)"
            stroke="#fb7185"
            strokeWidth="1.4"
          />
        </svg>
      )
    case 'passport':
      return (
        <>
          <svg className="orbit-event-watermark-left" viewBox="0 0 28 28" aria-hidden="true">
            <path d="M14 25c0-6 1-10 3-14" stroke="currentColor" strokeWidth="1.6" fill="none" strokeLinecap="round" />
            <path d="M17 11c-3-3-7-3-10-1 3-1 6 0 8 2M17 11c3-3 7-3 9-1-3-1-6 0-8 2M17 11c0-4-2-7-4-9 1 3 2 5 3 8" stroke="currentColor" strokeWidth="1.4" fill="none" strokeLinecap="round" />
          </svg>
          <svg className="orbit-event-corner-emblem is-passport" viewBox="0 0 24 24" aria-hidden="true">
            <path
              d="M12 20c-4.5 0-8-2.8-8-7.2C4 8.5 7.6 5 12 5s8 3.5 8 7.8c0 4.4-3.5 7.2-8 7.2Zm0-15v15M7.5 6.8L12 19.5M16.5 6.8L12 19.5"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.3"
              strokeLinecap="round"
            />
          </svg>
        </>
      )
    case 'spring':
      return (
        <svg className="orbit-event-corner-emblem" viewBox="0 0 24 24" aria-hidden="true">
          {[0, 72, 144, 216, 288].map((deg) => (
            <ellipse
              key={deg}
              cx="12"
              cy="6.6"
              rx="2.6"
              ry="4.2"
              fill="#fbcfe8"
              transform={`rotate(${deg} 12 12)`}
            />
          ))}
          <circle cx="12" cy="12" r="2.2" fill="#f472b6" />
        </svg>
      )
  }
}

export function OrbitCardTile({
  card,
  saved,
  exclusiveCoverUrl,
  showVisibility = false,
  hideSaveButton = false,
  topLeftSlot,
  onOpenBot,
  onOpenCreator,
  onToggleSave,
  onDownloadPng,
  onEditBot,
  onDeleteBot,
}: {
  card: OrbitCard
  saved: boolean
  exclusiveCoverUrl?: string
  showVisibility?: boolean
  hideSaveButton?: boolean
  topLeftSlot?: ReactNode
  onOpenBot: (bot: OrbitCard) => void
  onOpenCreator: (creatorId: string) => void
  onToggleSave: (bot: OrbitCard) => void
  onDownloadPng?: (bot: OrbitCard) => void
  onEditBot?: (bot: OrbitCard) => void
  onDeleteBot?: (bot: OrbitCard) => void
}) {
  const [imgErr, setImgErr] = useState(false)
  const [altImgErr, setAltImgErr] = useState(false)
  const [useOriginalCover, setUseOriginalCover] = useState(false)
  const [creatorImgErr, setCreatorImgErr] = useState(false)
  const [bioHeight, setBioHeight] = useState(0)
  const bioRef = useRef<HTMLDivElement>(null)

  const displayChats = card.chats || 0
  const displayMsgs = card.messages || 0
  const cleanBio = sanitizeOrbitBio(card.description || card.personality || card.scenario || '')
  const creatorAvatar = resolveCreatorAvatarUrl(card.creatorAvatar)
  const creatorHandle = card.creatorName || 'Janitor Creator'
  const showVisBadge = card.isPublic === false || (showVisibility && card.isPublic !== undefined)
  const hasExclusive = Boolean(exclusiveCoverUrl && !altImgErr)
  const showingExclusive = hasExclusive && !useOriginalCover
  const activeAvatar = showingExclusive ? exclusiveCoverUrl : card.avatar
  const eventTheme = resolveOrbitEventTheme(card.tags)
  const hasMusic = hasMusicManiaTag(card.tags)

  useEffect(() => {
    setImgErr(false)
  }, [card.avatar])

  useEffect(() => {
    setAltImgErr(false)
    setUseOriginalCover(false)
  }, [card.id, exclusiveCoverUrl])

  useEffect(() => {
    setCreatorImgErr(false)
  }, [creatorAvatar])

  useLayoutEffect(() => {
    const el = bioRef.current
    if (!el || !cleanBio) {
      setBioHeight(0)
      return
    }
    const measure = () => setBioHeight(el.offsetHeight)
    measure()
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(measure)
      ro.observe(el)
      return () => ro.disconnect()
    }
  }, [cleanBio])

  return (
    <article
      className={`orbit-card${eventTheme ? ' has-event-theme' : ''}`}
      data-event-theme={eventTheme || undefined}
      style={{ '--orbit-bio-h': `${bioHeight}px` } as CSSProperties}
      onClick={() => onOpenBot(card)}
    >
      {activeAvatar && !(showingExclusive ? altImgErr : imgErr) ? (
        <img
          className="orbit-card-bg-image"
          src={activeAvatar}
          alt={card.name}
          loading="lazy"
          onError={() => {
            if (showingExclusive) setAltImgErr(true)
            else setImgErr(true)
          }}
        />
      ) : (
        <div className="orbit-card-bg-fallback">
          <OrbitCardFallbackAscii name={card.name} />
        </div>
      )}

      <div className="orbit-card-gradient-overlay" />

      <div className="orbit-card-top-bar">
        <div className="orbit-card-actions-group">
          {topLeftSlot}
          {hasExclusive && (
            <button
              type="button"
              className={`orbit-card-action-btn orbit-card-cover-btn${showingExclusive ? ' is-orbit-cover' : ''}`}
              title={showingExclusive ? 'Show original JanitorAI cover' : 'Show Orbit exclusive cover'}
              aria-label={showingExclusive ? 'Show original JanitorAI cover' : 'Show Orbit exclusive cover'}
              onClick={(e) => {
                e.stopPropagation()
                setUseOriginalCover((v) => !v)
              }}
            >
              <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <polyline points="17 1 21 5 17 9" />
                <path d="M3 11V9a4 4 0 0 1 4-4h14" />
                <polyline points="7 23 3 19 7 15" />
                <path d="M21 13v2a4 4 0 0 1-4 4H3" />
              </svg>
            </button>
          )}
          {!hideSaveButton && (
            <button
              type="button"
              className={`orbit-card-action-btn${saved ? ' is-saved' : ''}`}
              title={saved ? 'Saved in Library' : 'Save to Library'}
              aria-label={saved ? 'Saved in Library' : 'Save to Library'}
              onClick={(e) => {
                e.stopPropagation()
                onToggleSave(card)
              }}
            >
              {saved ? (
                <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" stroke="currentColor" strokeWidth="1" aria-hidden="true">
                  <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" />
                </svg>
              ) : (
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                  <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" />
                </svg>
              )}
            </button>
          )}

          {onEditBot && (
            <button
              type="button"
              className="orbit-card-action-btn"
              title="Edit Character"
              aria-label="Edit Character"
              onClick={(e) => {
                e.stopPropagation()
                onEditBot(card)
              }}
            >
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M12 20h9" />
                <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
              </svg>
            </button>
          )}

          {onDeleteBot ? (
            <button
              type="button"
              className="orbit-card-action-btn is-danger"
              title="Delete Character"
              aria-label="Delete Character"
              onClick={(e) => {
                e.stopPropagation()
                onDeleteBot(card)
              }}
            >
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <polyline points="3 6 5 6 21 6" />
                <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
                <path d="M10 11v6" />
                <path d="M14 11v6" />
                <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
              </svg>
            </button>
          ) : onDownloadPng && (
            <button
              type="button"
              className="orbit-card-action-btn"
              title="Download SillyTavern V2 PNG"
              aria-label="Download SillyTavern V2 PNG"
              onClick={(e) => {
                e.stopPropagation()
                onDownloadPng(card)
              }}
            >
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                <polyline points="7 10 12 15 17 10" />
                <line x1="12" y1="15" x2="12" y2="3" />
              </svg>
            </button>
          )}
        </div>

        <div className="orbit-card-stats-pill">
          {hasMusic && (
            <span className="orbit-card-stat-item is-music" title="Music Mania Track">
              ♪
            </span>
          )}
          <span className="orbit-card-stat-item" title="Total Chats">
            <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
            </svg>
            <span>{compactCount(displayChats)}</span>
          </span>
          <span className="orbit-card-stat-item" title="Total Messages">
            <svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <line x1="4" y1="6" x2="20" y2="6" />
              <line x1="4" y1="12" x2="20" y2="12" />
              <line x1="4" y1="18" x2="14" y2="18" />
            </svg>
            <span>{compactCount(displayMsgs)}</span>
          </span>
        </div>
      </div>

      <div className="orbit-card-content-area">
        <div className="orbit-card-head">
          {(showVisBadge || hasExclusive) && (
            <div className="orbit-badges">
              {showVisBadge && (
                <span className={`orbit-pill ${card.isPublic === false ? 'private' : 'public'}`}>
                  {card.isPublic === false && (
                    <svg viewBox="0 0 24 24" width="10" height="10" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
                      <rect x="4" y="11" width="16" height="10" rx="2" />
                      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
                    </svg>
                  )}
                  {card.isPublic === false ? 'Private' : 'Public'}
                </span>
              )}
              {hasExclusive && (
                <span className={`orbit-pill orbit-cover-badge${showingExclusive ? ' is-exclusive' : ''}`}>
                  {showingExclusive ? 'Orbit' : 'Orig'}
                </span>
              )}
            </div>
          )}
          <h3 className="orbit-card-title" title={card.name}>{card.name}</h3>

          <button
            type="button"
            className="orbit-card-creator-row"
            title={`Creator: ${creatorHandle}`}
            onClick={(e) => {
              e.stopPropagation()
              onOpenCreator(card.creatorId || creatorHandle)
            }}
          >
            <span className="orbit-card-creator-handle">@{creatorHandle}</span>
            {creatorAvatar && !creatorImgErr && (
              <img
                className="orbit-card-creator-avatar-inline"
                src={creatorAvatar}
                alt=""
                loading="lazy"
                onError={() => setCreatorImgErr(true)}
              />
            )}
          </button>
        </div>

        {cleanBio && (
          <div ref={bioRef} className="orbit-card-bio-hover-preview">
            <p className="orbit-card-bio-hover-text">{cleanBio}</p>
          </div>
        )}
      </div>

      {eventTheme && (
        <div className="orbit-card-event-fx" aria-hidden="true">
          <OrbitEventBadge theme={eventTheme} />
        </div>
      )}
    </article>
  )
}

export function OrbitCardSkeletonGrid({ count = 12, className = 'orbit-grid' }: { count?: number; className?: string }) {
  return (
    <div className={className} aria-busy="true" aria-label="Loading character cards">
      {Array.from({ length: count }, (_, idx) => (
        <div key={idx} className="orbit-card orbit-card-skeleton" aria-hidden="true">
          <div className="orbit-skel-shimmer" />
          <div className="orbit-card-top-bar">
            <div className="orbit-skel-pill" />
          </div>
          <div className="orbit-card-content-area orbit-skel-content">
            <div className="orbit-skel-line title" />
            <div className="orbit-skel-line short" />
            <div className="orbit-skel-creator">
              <div className="orbit-skel-handle" />
              <div className="orbit-skel-avatar" />
            </div>
          </div>
        </div>
      ))}
    </div>
  )
}
