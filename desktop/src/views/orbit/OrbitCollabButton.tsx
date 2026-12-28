import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { makeHttpsInviteLink, parseInviteCode, type CollabKind, type CollabLocation, type CollabPeer, type CollabSessionState } from '../../../shared/collab'
import { desk } from '../../lib/desk'
import { Loader } from '../../ui/bits'
import { IconCheck, IconCopy, IconForward, IconLink, IconRewind, IconStop, IconUsers } from '../../ui/icons'

// Lightweight cross-view bridge for the right-side Collab Chat dock & owner-page jump.
let globalUnread = 0
const unreadListeners = new Set<(n: number) => void>()

export function setCollabChatUnread(n: number) {
  globalUnread = Math.max(0, n)
  unreadListeners.forEach((fn) => fn(globalUnread))
}

export function useCollabChatUnread(): number {
  const [n, setN] = useState(globalUnread)
  useEffect(() => {
    setN(globalUnread)
    unreadListeners.add(setN)
    return () => { unreadListeners.delete(setN) }
  }, [])
  return n
}

export function openCollabChatPanel() {
  window.dispatchEvent(new CustomEvent('collab:open-chat'))
}

export function gotoCollabLocation(loc: CollabLocation) {
  window.dispatchEvent(new CustomEvent('collab:goto-location', { detail: loc }))
}

function statusLabel(state: CollabSessionState): string {
  if (!state.active) return 'Not sharing'
  if (state.status === 'connecting') return 'Opening room…'
  if (state.status === 'reconnecting') return 'Reconnecting…'
  if (state.status === 'error') return state.error || 'Could not connect'
  if (state.status === 'closed') return 'Sharing ended'
  const count = state.peers.length
  const verb = state.kind === 'watch' ? 'watching' : 'editing'
  if (count === 0) return 'Waiting for a friend'
  return `${count + 1} people ${verb}`
}

export function useCollabState(): CollabSessionState | null {
  const [state, setState] = useState<CollabSessionState | null>(null)
  useEffect(() => {
    let alive = true
    desk.call('collab:state')
      .then((res) => { if (alive && res) setState(res as CollabSessionState) })
      .catch(() => {})
    const off = desk.on('collab', (next) => {
      if (alive && next) setState(next as CollabSessionState)
    })
    return () => {
      alive = false
      off()
    }
  }, [])
  return state
}

export function CollabFieldBadge({ peers, field }: { peers: CollabPeer[]; field: string }) {
  const target = field.toLowerCase()
  const active = peers.filter((p) => p.editingField.toLowerCase() === target)
  if (!active.length) return null
  const label = active.length === 1
    ? `${active[0].name} is editing`
    : `${active.map((p) => p.name).slice(0, 2).join(', ')} editing`
  return (
    <span className="orbit-collab-field-badge" title={`${label} ${field}`}>
      <i className="orbit-collab-dot" />
      <span>{label}</span>
    </span>
  )
}

export function OrbitCollabButton({
  kind = 'character',
  targetId = 'draft',
  targetName = '',
  collab,
  variant = 'default',
  allowHost = true,
  className = '',
  onToast,
}: {
  kind?: CollabKind
  targetId?: string
  targetName?: string
  collab: CollabSessionState | null
  variant?: 'default' | 'icon'
  allowHost?: boolean
  className?: string
  onToast?: (msg: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState('')
  const [joinInput, setJoinInput] = useState('')
  const [pos, setPos] = useState<{ top: number; left: number; width: number } | null>(null)
  const btnRef = useRef<HTMLButtonElement>(null)
  const popRef = useRef<HTMLDivElement>(null)

  const isGlobal = variant === 'icon' || !allowHost
  const isThisRoom = Boolean(
    collab?.active &&
    (isGlobal ||
      (collab.kind === kind &&
        (collab.role === 'guest' || !targetId || collab.targetId === targetId || collab.targetId === 'draft'))),
  )
  const isOwner = isThisRoom && collab?.role === 'owner'
  const peers = isThisRoom ? (collab?.peers ?? []) : []
  const ownerPeer = peers.find((p) => p.role === 'owner') ?? null
  const ownerLoc = !isOwner ? (ownerPeer?.location ?? null) : null
  const activeKind: CollabKind = (isThisRoom && collab?.kind) ? collab.kind : kind
  const activeTargetId = (isThisRoom && collab?.targetId) ? collab.targetId : (targetId || 'draft')
  const unread = useCollabChatUnread()

  const measure = useCallback(() => {
    const el = btnRef.current
    if (!el) return
    const r = el.getBoundingClientRect()
    const width = Math.min(324, window.innerWidth - 16)
    const preferredLeft = r.left < 200 ? r.left : r.right - width
    const left = Math.max(8, Math.min(preferredLeft, window.innerWidth - width - 8))
    setPos({ top: r.bottom + 8, left, width })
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

  const copyLink = async (link: string) => {
    if (!link) return
    try {
      await navigator.clipboard.writeText(link)
      setCopied(true)
      onToast?.('Invite link copied')
      setTimeout(() => setCopied(false), 1800)
    } catch {
      onToast?.('Could not copy link')
    }
  }

  const startHosting = async () => {
    setBusy(true)
    setError('')
    try {
      const res = (await desk.call('collab:host', {
        kind,
        targetId: targetId || (kind === 'watch' ? 'watch' : 'draft'),
        targetName: targetName.trim() || (kind === 'script' ? 'Untitled lorebook' : kind === 'watch' ? 'Watch party' : 'Untitled character'),
      })) as { ok: boolean; error?: string; state?: CollabSessionState }
      if (!res?.ok) {
        setError(res?.error || 'Could not start sharing.')
        setOpen(true)
        return
      }
      if (res.state?.code) {
        const shareUrl = makeHttpsInviteLink(res.state.relayUrl, res.state.code) || res.state.link
        await copyLink(shareUrl)
      } else if (res.state?.link) {
        await copyLink(res.state.link)
      }
      setOpen(true)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not start sharing.')
      setOpen(true)
    } finally {
      setBusy(false)
    }
  }

  const handleJoin = async () => {
    const code = parseInviteCode(joinInput)
    if (!code) {
      setError('Paste a valid invite code or link.')
      return
    }
    setBusy(true)
    setError('')
    try {
      const res = (await desk.call('collab:join', code)) as { ok: boolean; error?: string }
      if (!res?.ok) {
        setError(res?.error || 'Could not join that room.')
        return
      }
      setJoinInput('')
      onToast?.("Joining friend's room…")
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not join that room.')
    } finally {
      setBusy(false)
    }
  }

  const handleStop = async () => {
    setBusy(true)
    try {
      await desk.call('collab:stop', isOwner)
      setOpen(false)
      onToast?.(isOwner ? 'Stopped sharing' : 'Left shared session')
    } finally {
      setBusy(false)
    }
  }

  const handleRevert = async () => {
    setBusy(true)
    setError('')
    try {
      const res = (await desk.call('collab:revert', {
        kind: activeKind,
        targetId: activeTargetId,
      })) as { ok: boolean; error?: string }
      if (!res?.ok) {
        setError(res?.error || 'Nothing to revert.')
        return
      }
      onToast?.('Reverted to safety copy')
    } finally {
      setBusy(false)
    }
  }

  const btnTitle = isThisRoom
    ? `Sharing${collab?.targetName ? `: ${collab.targetName}` : ''} (${peers.length + 1} live)`
    : 'Share or join a friend'

  return (
    <>
      {isThisRoom && !isOwner && ownerLoc && (
        <button
          type="button"
          className="btn small ghost orbit-collab-follow-pill"
          title={`Room owner (${ownerPeer?.name || 'Host'}) is on ${ownerLoc.label}. Click to jump there.`}
          onClick={() => gotoCollabLocation(ownerLoc)}
        >
          <span className="orbit-collab-dot" aria-hidden="true" />
          <span className="orbit-collab-follow-lbl">{ownerLoc.label}</span>
          <IconForward />
        </button>
      )}
      {variant === 'icon' ? (
        <button
          ref={btnRef}
          type="button"
          className={`orbit-collab-icon-btn${isThisRoom ? ' is-live' : ''}${open ? ' open' : ''}${className ? ` ${className}` : ''}`}
          disabled={busy}
          title={btnTitle}
          aria-label={btnTitle}
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          {busy ? <Loader size={12} /> : isThisRoom ? <IconUsers /> : <IconLink />}
          {unread > 0 ? (
            <span className="orbit-notif-badge">{unread > 9 ? '9+' : unread}</span>
          ) : isThisRoom ? (
            <span className="orbit-notif-badge">{peers.length > 0 ? peers.length + 1 : '•'}</span>
          ) : null}
        </button>
      ) : (
        <button
          ref={btnRef}
          type="button"
          className={`btn small orbit-collab-btn${isThisRoom ? ' is-live' : ' ghost'}${className ? ` ${className}` : ''}`}
          disabled={busy}
          title={btnTitle}
          aria-expanded={open}
          onClick={() => {
            if (isThisRoom || !allowHost) {
              setOpen((v) => !v)
            } else {
              void startHosting()
            }
          }}
        >
          {busy ? <Loader size={12} /> : isThisRoom ? <IconUsers /> : <IconLink />}
          <span>
            {isThisRoom
              ? peers.length > 0
                ? `${peers.length + 1} live`
                : 'Sharing'
              : allowHost
                ? kind === 'watch'
                  ? 'Watch together'
                  : 'Invite a friend'
                : 'Share'}
          </span>
          {unread > 0 && <span className="orbit-collab-inline-badge">{unread > 9 ? '9+' : unread}</span>}
        </button>
      )}

      {open && pos && createPortal(
        <div
          ref={popRef}
          className="orbit-collab-pop"
          style={{ top: pos.top, left: pos.left, width: pos.width }}
          role="dialog"
          aria-label="Sharing and Discord"
        >
          <div className="orbit-collab-head">
            <div className="orbit-collab-title">
              <b>
                {isThisRoom
                  ? collab?.targetName || (activeKind === 'watch' ? 'Watch party' : isOwner ? 'Sharing with friends' : 'Co-writing')
                  : kind === 'watch'
                    ? 'Watch party'
                    : 'Co-writing'}
              </b>
              <span>{collab ? statusLabel(collab) : 'Not sharing'}</span>
            </div>
            <span
              className={`orbit-collab-discord${collab?.discordConnected ? ' is-live' : ''}`}
              title={
                collab?.discordConnected
                  ? 'Connected to Discord. Use the + menu in a DM to invite friends to this room.'
                  : 'Discord Desktop not detected. Retrying automatically every 15s.'
              }
            >
              <i className="orbit-collab-discord-dot" aria-hidden="true" />
              {collab?.discordConnected ? 'Discord live' : 'Discord off'}
            </span>
          </div>

          {error && <p className="orbit-collab-error">{error}</p>}

          {isThisRoom && collab?.code && (
            <div className="orbit-collab-linkrow">
              <code className="orbit-collab-code" title={makeHttpsInviteLink(collab.relayUrl, collab.code) || collab.link}>{collab.code}</code>
              <button
                type="button"
                className="btn small"
                onClick={() => void copyLink(makeHttpsInviteLink(collab.relayUrl, collab.code) || collab.link)}
                title="Copy clickable invite link for Discord"
              >
                {copied ? <IconCheck /> : <IconCopy />}
                <span>{copied ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
          )}

          {isThisRoom && (
            <div className="orbit-collab-peers">
              <div className="orbit-collab-peer">
                {collab?.selfAvatar ? (
                  <img src={collab.selfAvatar} alt="" className="orbit-collab-avatar-img" />
                ) : (
                  <div className="orbit-collab-avatar">
                    {(collab?.selfName || 'Y').slice(0, 1).toUpperCase()}
                  </div>
                )}
                <div className="orbit-collab-peer-meta">
                  <b>{collab?.selfName || 'You'} {isOwner ? '(owner)' : '(guest)'}</b>
                  <span>
                    {activeKind === 'watch'
                      ? 'Playback stays synced'
                      : isOwner
                        ? 'Can publish & change rating'
                        : 'Edits sync live'}
                  </span>
                </div>
              </div>
              {peers.map((p) => {
                const subText = p.editingField
                  ? `Editing ${p.editingField}`
                  : p.location?.label
                    ? `On ${p.location.label}`
                    : 'Viewing'
                return (
                  <div key={p.id} className="orbit-collab-peer">
                    {p.avatar ? (
                      <img src={p.avatar} alt="" className="orbit-collab-avatar-img" />
                    ) : (
                      <div className="orbit-collab-avatar">{(p.name || 'F').slice(0, 1).toUpperCase()}</div>
                    )}
                    <div className="orbit-collab-peer-meta" style={{ flex: 1 }}>
                      <b>{p.name || 'Friend'} {p.role === 'owner' ? '(owner)' : ''}</b>
                      <span>{subText}</span>
                    </div>
                    {p.location && (
                      <button
                        type="button"
                        className="btn ghost small orbit-collab-go-btn"
                        onClick={() => {
                          gotoCollabLocation(p.location!)
                          setOpen(false)
                        }}
                        title={`Go to ${p.name || 'peer'}'s page (${p.location.label})`}
                      >
                        Go
                      </button>
                    )}
                  </div>
                )
              })}
            </div>
          )}

          {isThisRoom && (
            <div className="orbit-collab-actions">
              {collab?.snapshot && (
                <button
                  type="button"
                  className="btn ghost small"
                  disabled={busy}
                  onClick={() => void handleRevert()}
                  title="Restore the automatic safety copy saved before sharing"
                >
                  <IconRewind />
                  <span>Revert</span>
                </button>
              )}
              <button
                type="button"
                className="btn ghost small orbit-collab-stop"
                disabled={busy}
                onClick={() => void handleStop()}
              >
                <IconStop />
                <span>{isOwner ? (activeKind === 'watch' ? 'End party' : 'Stop sharing') : 'Leave'}</span>
              </button>
            </div>
          )}

          {!isThisRoom && (
            <>
              {allowHost && (
                <button
                  type="button"
                  className="btn small orbit-collab-host-btn"
                  disabled={busy}
                  onClick={() => void startHosting()}
                >
                  <IconLink />
                  <span>
                  {kind === 'script'
                    ? 'Invite a friend to this lorebook'
                    : kind === 'watch'
                      ? 'Start watch party with friends'
                      : 'Invite a friend to my draft'}
                </span>
                </button>
              )}
              <div className="orbit-collab-joinrow">
                <input
                  type="text"
                  className="orbit-input orbit-collab-join-input"
                  placeholder="Paste friend's code or link…"
                  value={joinInput}
                  onChange={(e) => {
                    setJoinInput(e.target.value)
                    if (error) setError('')
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && joinInput.trim()) void handleJoin()
                  }}
                />
                <button
                  type="button"
                  className="btn small"
                  disabled={busy || !joinInput.trim()}
                  onClick={() => void handleJoin()}
                >
                  Join
                </button>
              </div>
              <div className="orbit-collab-hint">
                {collab?.discordConnected
                  ? 'Your current activity is live on Discord. Join a friend or open a character to share.'
                  : 'Paste a friend’s invite link to co-write live. A safety copy is saved automatically first.'}
              </div>
            </>
          )}
        </div>,
        document.body,
      )}
    </>
  )
}
