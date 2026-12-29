import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { OrbitNotification, OrbitNotificationsResult } from '../../../shared/orbit'
import { desk } from '../../lib/desk'
import { Loader } from '../../ui/bits'
import { IconBell, IconCheckAll, IconOrbit, IconReload, IconTrash, IconUsers } from '../../ui/icons'

const PAGE_SIZE = 15

function relTime(iso: string): string {
  const ts = Date.parse(iso)
  if (!Number.isFinite(ts)) return ''
  const sec = Math.max(0, Math.floor((Date.now() - ts) / 1000))
  if (sec < 60) return 'just now'
  const min = Math.floor(sec / 60)
  if (min < 60) return `${min}m ago`
  const hr = Math.floor(min / 60)
  if (hr < 24) return `${hr}h ago`
  const day = Math.floor(hr / 24)
  if (day < 30) return `${day}d ago`
  const mo = Math.floor(day / 30)
  return `${mo}mo ago`
}

export function OrbitNotifsButton({
  accountId,
  onOpenBotId,
  onOpenCreator,
}: {
  accountId?: string
  onOpenBotId: (botId: string) => void
  onOpenCreator: (creatorId: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [items, setItems] = useState<OrbitNotification[]>([])
  const [unreadCount, setUnreadCount] = useState(0)
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [busyAction, setBusyAction] = useState<'read' | 'clear' | null>(null)
  const [error, setError] = useState('')
  const [pos, setPos] = useState<{ top: number; left: number; width: number } | null>(null)
  const btnRef = useRef<HTMLButtonElement>(null)
  const popRef = useRef<HTMLDivElement>(null)

  const isAndroid =
    typeof window !== 'undefined' &&
    (((window as unknown as { hs?: { platform?: string } }).hs?.platform === 'android') ||
      document.documentElement.dataset.platform === 'android')

  const load = useCallback(async (offset = 0, append = false) => {
    if (!accountId) return
    if (append) setLoadingMore(true)
    else setLoading(true)
    setError('')
    try {
      const res = (await desk.call('orbit:notifications', { limit: PAGE_SIZE, offset })) as OrbitNotificationsResult
      if (!res?.ok) {
        setError(res?.error || 'Could not load notifications.')
        return
      }
      setUnreadCount(Number(res.unreadCount) || 0)
      setHasMore(Boolean(res.hasMore))
      setItems((prev) => {
        if (!append) return res.items || []
        const seen = new Set(prev.map((p) => p.id))
        return [...prev, ...(res.items || []).filter((n) => !seen.has(n.id))]
      })
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load notifications.')
    } finally {
      if (append) setLoadingMore(false)
      else setLoading(false)
    }
  }, [accountId])

  useEffect(() => {
    if (!accountId) {
      setItems([])
      setUnreadCount(0)
      setHasMore(false)
      return
    }
    void load(0, false)
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void load(0, false)
    }, 90_000)
    return () => clearInterval(timer)
  }, [accountId, load])

  useEffect(() => {
    if (!isAndroid) return
    void desk.call('orbit:notifs:badge', unreadCount).catch(() => {})
  }, [isAndroid, unreadCount])

  const measure = useCallback(() => {
    const el = btnRef.current
    const width = Math.min(368, window.innerWidth - 16)
    if (!el || isAndroid) {
      const r = el?.getBoundingClientRect()
      if (!r || (r.width === 0 && r.height === 0) || isAndroid) {
        setPos({ top: 8, left: Math.max(8, window.innerWidth - width - 8), width })
        return
      }
      const left = Math.max(8, Math.min(r.right - width, window.innerWidth - width - 8))
      setPos({ top: r.bottom + 8, left, width })
      return
    }
    const r = el.getBoundingClientRect()
    const left = Math.max(8, Math.min(r.right - width, window.innerWidth - width - 8))
    setPos({ top: r.bottom + 8, left, width })
  }, [isAndroid])

  useLayoutEffect(() => {
    if (open) measure()
  }, [open, measure])

  useEffect(() => {
    const onToggle = () => {
      setOpen((prev) => {
        const next = !prev
        if (next) void load(0, false)
        return next
      })
    }
    const onClose = () => setOpen(false)
    window.addEventListener('orbit:toggle-notifs', onToggle)
    window.addEventListener('orbit:close-overlays', onClose)
    return () => {
      window.removeEventListener('orbit:toggle-notifs', onToggle)
      window.removeEventListener('orbit:close-overlays', onClose)
    }
  }, [load])

  useEffect(() => {
    if (!open) return
    const onDown = (e: Event) => {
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
    window.addEventListener('pointerdown', onDown, true)
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('resize', measure)
    return () => {
      window.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('resize', measure)
    }
  }, [open, measure])

  const toggleOpen = () => {
    const next = !open
    setOpen(next)
    if (next) void load(0, false)
  }

  const handleMarkAllRead = async () => {
    if (busyAction || !items.length) return
    setBusyAction('read')
    setError('')
    try {
      const res = (await desk.call('orbit:notifications:readAll')) as { ok: boolean; error?: string }
      if (!res?.ok) {
        setError(res?.error || 'Could not mark notifications read.')
        return
      }
      setUnreadCount(0)
      setItems((prev) => prev.map((n) => ({ ...n, isRead: true })))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not mark notifications read.')
    } finally {
      setBusyAction(null)
    }
  }

  const handleArchiveAll = async () => {
    if (busyAction || !items.length) return
    setBusyAction('clear')
    setError('')
    try {
      const res = (await desk.call('orbit:notifications:archiveAll')) as { ok: boolean; error?: string }
      if (!res?.ok) {
        setError(res?.error || 'Could not clear notifications.')
        return
      }
      setUnreadCount(0)
      setHasMore(false)
      setItems([])
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not clear notifications.')
    } finally {
      setBusyAction(null)
    }
  }

  const handleClickItem = (n: OrbitNotification) => {
    if (n.characterId) {
      onOpenBotId(n.characterId)
      setOpen(false)
    } else if (n.creatorId) {
      onOpenCreator(n.creatorId)
      setOpen(false)
    }
  }

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        className={`orbit-topbar-notif-btn${open ? ' open' : ''}`}
        onClick={toggleOpen}
        title={unreadCount > 0 ? `Notifications (${unreadCount} unread)` : 'Notifications'}
        aria-label="Notifications"
        aria-expanded={open}
      >
        <IconBell />
        {unreadCount > 0 && (
          <span className="orbit-notif-badge" aria-hidden="true">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {open && pos && createPortal(
        <div
          ref={popRef}
          className="orbit-notif-pop"
          role="dialog"
          aria-label="Notifications"
          style={{ top: pos.top, left: pos.left, width: pos.width }}
        >
          <div className="orbit-notif-head">
            <div className="orbit-notif-head-left">
              <strong>Notifications</strong>
              {unreadCount > 0 && <span className="orbit-notif-head-count">{unreadCount} unread</span>}
            </div>
            <div className="orbit-notif-head-actions">
              <button
                type="button"
                className="iconbtn"
                disabled={busyAction !== null || items.length === 0}
                title="Mark all as read"
                aria-label="Mark all as read"
                onClick={() => void handleMarkAllRead()}
              >
                {busyAction === 'read' ? <Loader size={12} /> : <IconCheckAll />}
              </button>
              <button
                type="button"
                className="iconbtn"
                disabled={busyAction !== null || items.length === 0}
                title="Clear all notifications"
                aria-label="Clear all notifications"
                onClick={() => void handleArchiveAll()}
              >
                {busyAction === 'clear' ? <Loader size={12} /> : <IconTrash />}
              </button>
              <button
                type="button"
                className="iconbtn"
                disabled={loading || busyAction !== null}
                title="Refresh notifications"
                aria-label="Refresh notifications"
                onClick={() => void load(0, false)}
              >
                {loading ? <Loader size={12} /> : <IconReload />}
              </button>
            </div>
          </div>

          <div className="orbit-notif-list">
            {error && (
              <div className="orbit-notif-empty" role="alert">
                <span>{error}</span>
              </div>
            )}

            {loading && items.length === 0 ? (
              Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className="orbit-notif-row skel" aria-hidden="true">
                  <span className="orbit-skel-bar orbit-notif-thumb" />
                  <div className="orbit-notif-content">
                    <span className="orbit-skel-bar" style={{ width: '58%', height: 11 }} />
                    <span className="orbit-skel-bar" style={{ width: '88%', height: 10, marginTop: 6 }} />
                    <span className="orbit-skel-bar" style={{ width: '28%', height: 9, marginTop: 6 }} />
                  </div>
                </div>
              ))
            ) : !error && items.length === 0 ? (
              <div className="orbit-notif-empty">
                <span>No notifications yet.</span>
              </div>
            ) : (
              items.map((n) => {
                const clickable = Boolean(n.characterId || n.creatorId)
                const isFollower = n.workflow.includes('follower')
                return (
                  <button
                    key={n.id}
                    type="button"
                    className={`orbit-notif-row${n.isRead ? '' : ' unread'}${clickable ? ' clickable' : ''}`}
                    disabled={!clickable}
                    onClick={() => handleClickItem(n)}
                  >
                    <span className="orbit-notif-thumb" aria-hidden="true">
                      {n.image ? (
                        <img
                          src={n.image}
                          alt=""
                          loading="lazy"
                          onError={(e) => {
                            e.currentTarget.style.display = 'none'
                          }}
                        />
                      ) : isFollower ? (
                        <IconUsers />
                      ) : (
                        <IconOrbit size={16} />
                      )}
                    </span>
                    <div className="orbit-notif-content">
                      <div className="orbit-notif-subject">
                        {!n.isRead && <i className="orbit-notif-dot" aria-hidden="true" />}
                        <span>{n.subject || 'Notification'}</span>
                      </div>
                      {n.body && <div className="orbit-notif-body">{n.body}</div>}
                      <div className="orbit-notif-meta">
                        <span>{relTime(n.createdAt)}</span>
                      </div>
                    </div>
                  </button>
                )
              })
            )}

            {hasMore && !loading && (
              <button
                type="button"
                className="btn small quiet orbit-notif-more"
                disabled={loadingMore}
                onClick={() => void load(items.length, true)}
              >
                {loadingMore ? <Loader size={12} /> : 'Load more'}
              </button>
            )}
          </div>
        </div>,
        document.body,
      )}
    </>
  )
}
