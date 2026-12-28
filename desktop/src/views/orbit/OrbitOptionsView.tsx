import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  ORBIT_EXTRACTION_SCRIPT,
  type OrbitAccountStatus,
  type OrbitCoverCreatorInfo,
  type OrbitSavedAccountSummary,
} from '../../../shared/orbit'
import { desk } from '../../lib/desk'
import { AsciiHeadline } from '../../ui/AsciiHeadline'
import { Toggle } from '../../ui/bits'
import { IconGoogle, IconPlus, IconSearch } from '../../ui/icons'
import { OrbitBlocksSection } from './OrbitBlocksSection'
import { OrbitPersonaCardTile } from './OrbitPersonasView'

type OrbitInfo = {
  account: OrbitAccountStatus
  accounts?: OrbitSavedAccountSummary[]
}

function formatLastUsed(ts: number): string {
  const diff = Math.max(0, Date.now() - ts)
  const mins = Math.floor(diff / 60_000)
  if (mins < 1) return 'Used just now'
  if (mins < 60) return `Used ${mins}m ago`
  const hrs = Math.floor(mins / 60)
  if (hrs < 24) return `Used ${hrs}h ago`
  const days = Math.floor(hrs / 24)
  return `Used ${days}d ago`
}

export function OrbitOptionsView({
  refreshSeq = 0,
  onAccountChange,
  onSwitchAccount,
  onAddOrReconnect,
  onReconnect,
  onConnectSession,
  onAccountsUpdated,
  showExclusiveCovers = true,
  onToggleExclusiveCovers,
  coverCreator,
  onCoverCreatorChange,
  onOpenBotId,
  onOpenCreator,
  say,
}: {
  refreshSeq?: number
  onAccountChange?: (status: OrbitAccountStatus) => void
  onSwitchAccount?: (userId: string) => Promise<boolean>
  onAddOrReconnect?: () => Promise<boolean>
  onReconnect?: () => Promise<boolean>
  onConnectSession?: (raw: string) => Promise<boolean>
  onAccountsUpdated?: (accounts: OrbitSavedAccountSummary[]) => void
  showExclusiveCovers?: boolean
  onToggleExclusiveCovers?: (next: boolean) => void
  coverCreator?: OrbitCoverCreatorInfo | null
  onCoverCreatorChange?: (info: OrbitCoverCreatorInfo | null) => void
  onOpenBotId?: (botId: string) => void
  onOpenCreator?: (creatorId: string) => void
  say: (t: string) => void
}) {
  const [info, setInfo] = useState<OrbitInfo | null>(null)
  const [coverKeyDraft, setCoverKeyDraft] = useState('')
  const [coverKeyOpen, setCoverKeyOpen] = useState(false)
  const [showCoverKey, setShowCoverKey] = useState(false)
  const [coverKeyBusy, setCoverKeyBusy] = useState(false)
  const [busyAuth, setBusyAuth] = useState(false)
  const [switchingId, setSwitchingId] = useState<string | null>(null)
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null)
  const [importOpen, setImportOpen] = useState(false)
  const [importRaw, setImportRaw] = useState('')
  const [showImportRaw, setShowImportRaw] = useState(false)
  const [copiedScript, setCopiedScript] = useState(false)
  const [switchOpen, setSwitchOpen] = useState(false)
  const [pickedUserId, setPickedUserId] = useState<string>('')
  const [switchQuery, setSwitchQuery] = useState('')
  const [brokenAvatars, setBrokenAvatars] = useState<Record<string, boolean>>({})

  const markAvatarBroken = (key: string) => {
    setBrokenAvatars((prev) => (prev[key] ? prev : { ...prev, [key]: true }))
  }

  const load = async () => {
    try {
      const inf = (await desk.call('orbit:info')) as OrbitInfo
      setInfo(inf)
      if (Array.isArray(inf?.accounts)) {
        onAccountsUpdated?.(inf.accounts)
      }
    } catch (e) {
      say(e instanceof Error ? e.message : 'Could not load account info')
    }
  }

  useEffect(() => {
    void load()
  }, [refreshSeq])

  useEffect(() => {
    if (!switchOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !switchingId) setSwitchOpen(false)
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [switchOpen, switchingId])

  useEffect(() => {
    if (!confirmRemoveId) return
    const t = window.setTimeout(() => setConfirmRemoveId(null), 3500)
    return () => window.clearTimeout(t)
  }, [confirmRemoveId])

  const handleBrowserLogin = async (opts?: { reconnect?: boolean }) => {
    setBusyAuth(true)
    try {
      const fn = opts?.reconnect && onReconnect ? onReconnect : onAddOrReconnect
      if (fn) {
        await fn()
        await load()
        return
      }
      const res = (await desk.call('orbit:account:login', { freshAccount: !opts?.reconnect })) as {
        ok: boolean
        status: OrbitAccountStatus
        accounts?: OrbitSavedAccountSummary[]
        canceled?: boolean
        error?: string
      }
      if (!res.ok) {
        if (!res.canceled && res.error) say(res.error)
      } else {
        await load()
        onAccountChange?.(res.status)
        say(`Connected${res.status.username ? ` as @${res.status.username.replace(/^@/, '')}` : ''}`)
      }
    } catch (e) {
      say(e instanceof Error ? e.message : 'Sign-in failed')
    } finally {
      setBusyAuth(false)
    }
  }

  const handleSwitch = async (userId: string): Promise<boolean> => {
    setBusyAuth(true)
    setSwitchingId(userId)
    try {
      if (onSwitchAccount) {
        const ok = await onSwitchAccount(userId)
        await load()
        return ok
      }
      const res = (await desk.call('orbit:account:switch', userId)) as {
        ok: boolean
        status: OrbitAccountStatus
        error?: string
      }
      await load()
      if (res.ok) {
        onAccountChange?.(res.status)
        say(`Switched to${res.status.username ? ` @${res.status.username.replace(/^@/, '')}` : ' account'}`)
        return true
      }
      if (res.error) say(res.error)
      return false
    } catch (e) {
      say(e instanceof Error ? e.message : 'Account switch failed')
      return false
    } finally {
      setSwitchingId(null)
      setBusyAuth(false)
    }
  }

  const handleRemoveAccount = async (sa: OrbitSavedAccountSummary) => {
    if (confirmRemoveId !== sa.userId) {
      setConfirmRemoveId(sa.userId)
      return
    }
    setConfirmRemoveId(null)
    setBusyAuth(true)
    try {
      const res = (await desk.call('orbit:account:remove', sa.userId)) as {
        ok: boolean
        wasActive: boolean
        status: OrbitAccountStatus
        accounts: OrbitSavedAccountSummary[]
        error?: string
      }
      if (res.ok) {
        setInfo((prev) => (prev ? { ...prev, account: res.status, accounts: res.accounts } : { account: res.status, accounts: res.accounts }))
        onAccountsUpdated?.(res.accounts)
        if (res.wasActive) {
          onAccountChange?.(res.status)
        }
        say(`Removed @${sa.username.replace(/^@/, '')}`)
      } else {
        say(res.error || 'Could not remove account')
      }
    } catch (e) {
      say(e instanceof Error ? e.message : 'Could not remove account')
    } finally {
      setBusyAuth(false)
    }
  }

  const handleSyncAccount = async () => {
    setBusyAuth(true)
    try {
      const res = (await desk.call('orbit:account:sync')) as {
        ok: boolean
        status: OrbitAccountStatus
        error?: string
        importedFollowing: number
        importedPersonas?: number
        importedFavorites?: number
        importedMyCharacters?: number
        importedChats?: number
      }
      await load()
      onAccountChange?.(res.status)
      const parts = [
        res.importedPersonas ? `${res.importedPersonas} personas` : '',
        res.importedFollowing ? `${res.importedFollowing} creators` : '',
        res.importedFavorites ? `${res.importedFavorites} favorites` : '',
        res.importedMyCharacters ? `${res.importedMyCharacters} characters` : '',
        res.importedChats ? `${res.importedChats} chats` : '',
      ].filter(Boolean)
      say(res.ok ? `Account synced${parts.length ? ` (${parts.join(', ')})` : ''}` : (res.error || 'Sync failed — check your JanitorAI session'))
    } catch (e) {
      say(e instanceof Error ? e.message : 'Sync failed — check your JanitorAI session')
    } finally {
      setBusyAuth(false)
    }
  }

  const handlePasteConnect = async () => {
    const clean = importRaw.trim()
    if (!clean) return
    setBusyAuth(true)
    try {
      if (onConnectSession) {
        const ok = await onConnectSession(clean)
        if (ok) {
          setImportRaw('')
          setShowImportRaw(false)
          setImportOpen(false)
          await load()
        }
        return
      }
      const res = (await desk.call('orbit:account:connect', clean)) as {
        ok: boolean
        status: OrbitAccountStatus
        error?: string
      }
      if (!res.ok) {
        if (res.error) say(res.error)
      } else {
        setImportRaw('')
        setShowImportRaw(false)
        setImportOpen(false)
        await load()
        onAccountChange?.(res.status)
        say(`Connected${res.status.username ? ` as @${res.status.username.replace(/^@/, '')}` : ''}`)
      }
    } catch (e) {
      say(e instanceof Error ? e.message : 'Failed to connect session')
    } finally {
      setBusyAuth(false)
    }
  }

  const handleDisconnect = async () => {
    setBusyAuth(true)
    try {
      const next = (await desk.call('orbit:account:disconnect')) as OrbitAccountStatus
      await load()
      onAccountChange?.(next)
      say('Janitor account disconnected')
    } catch (e) {
      say(e instanceof Error ? e.message : 'Could not disconnect account')
    } finally {
      setBusyAuth(false)
    }
  }

  const acct = info?.account
  const allAccounts = info?.accounts ?? []
  const otherAccounts = allAccounts.filter((a) => !a.active)
  const handle = acct?.username || acct?.email || acct?.userId || 'JanitorAI User'
  const initial = handle.replace(/^@/, '').trim().slice(0, 1).toUpperCase() || '?'
  const statusLine = !acct?.connected
    ? 'Disconnected'
    : acct.expired
      ? 'Session expired — reconnect to resume sync'
      : acct.canRefresh
        ? 'Auto-refresh active · Persistent session'
        : acct.expiresAt
          ? `Active session · Valid until ${new Date(acct.expiresAt).toLocaleTimeString()}`
          : 'Active session'

  const handleSaveCoverKey = async () => {
    const clean = coverKeyDraft.trim()
    if (!clean || coverKeyBusy) return
    setCoverKeyBusy(true)
    try {
      const res = (await desk.call('orbit:covers:setToken', clean)) as OrbitCoverCreatorInfo
      onCoverCreatorChange?.(res)
      if (res?.ok) {
        setCoverKeyDraft('')
        setCoverKeyOpen(false)
        setShowCoverKey(false)
        say(`Verified as @${(res.handle || res.creatorId || 'creator').replace(/^@/, '')}`)
      } else {
        say(res?.error || 'Invalid or unverified creator key')
      }
    } catch (e) {
      say(e instanceof Error ? e.message : 'Could not verify creator key')
    } finally {
      setCoverKeyBusy(false)
    }
  }

  const handleClearCoverKey = async () => {
    if (coverKeyBusy) return
    setCoverKeyBusy(true)
    try {
      await desk.call('orbit:covers:clearToken')
      onCoverCreatorChange?.({ ok: false, configured: false })
      setCoverKeyDraft('')
      setCoverKeyOpen(false)
      setShowCoverKey(false)
      say('Creator upload key cleared')
    } catch (e) {
      say(e instanceof Error ? e.message : 'Could not clear creator key')
    } finally {
      setCoverKeyBusy(false)
    }
  }

  return (
    <div className="lg-wiki-root orbit-options-shell rise">
      <div className="lg-wiki-hero-head orbit-options-head">
        <div>
          <h1 className="lg-wiki-page-title"><AsciiHeadline text="Settings" /></h1>
          <p className="lg-wiki-page-sub">
            JanitorAI accounts and session sync.
          </p>
        </div>
      </div>

      <section className="orbit-options-section">
        <div className="orbit-options-kicker">Active Account</div>

        {acct?.connected ? (
          <div className="orbit-options-account">
            <div className="orbit-options-identity">
              {acct.avatar && !brokenAvatars[`active:${acct.avatar}`] ? (
                <img
                  className="orbit-options-avatar"
                  src={acct.avatar}
                  alt=""
                  onError={() => markAvatarBroken(`active:${acct.avatar}`)}
                />
              ) : (
                <div className="orbit-options-avatar fallback" aria-hidden="true">{initial}</div>
              )}

              <div className="orbit-options-meta">
                <h2 className="orbit-options-handle">@{handle.replace(/^@/, '')}</h2>
                <p className={`orbit-options-status${acct.expired ? ' warn' : ''}`}>{statusLine}</p>
              </div>
            </div>

            <div className="orbit-options-actions">
              {acct.expired ? (
                <button
                  type="button"
                  className="btn small"
                  disabled={busyAuth}
                  onClick={() => void handleBrowserLogin({ reconnect: true })}
                >
                  Reconnect
                </button>
              ) : (
                <button
                  type="button"
                  className="btn small"
                  disabled={busyAuth}
                  onClick={() => void handleSyncAccount()}
                >
                  {busyAuth && !switchingId ? 'Syncing…' : 'Sync Account'}
                </button>
              )}
              {otherAccounts.length > 0 && (
                <button
                  type="button"
                  className="lg-wiki-textbtn"
                  disabled={busyAuth}
                  onClick={() => {
                    const firstOther = otherAccounts[0]?.userId || ''
                    setPickedUserId(firstOther)
                    setSwitchQuery('')
                    setSwitchOpen(true)
                  }}
                >
                  Switch
                </button>
              )}
              <button
                type="button"
                className="lg-wiki-textbtn orbit-options-disconnect"
                disabled={busyAuth}
                title="Sign out without deleting saved local data"
                onClick={() => void handleDisconnect()}
              >
                Disconnect
              </button>
            </div>
          </div>
        ) : (
          <div className="orbit-options-account">
            <div className="orbit-options-meta">
              <h2 className="orbit-options-handle">Not connected</h2>
              <p className="orbit-options-desc">
                Sign in to sync your characters, following feed, chats, and personas.
              </p>
            </div>
            <div className="orbit-options-actions">
              <button
                type="button"
                className="btn"
                disabled={busyAuth}
                onClick={() => void handleBrowserLogin()}
              >
                <IconGoogle /> Sign in with JanitorAI
              </button>
            </div>
          </div>
        )}
      </section>

      <section className="orbit-options-section orbit-options-saved-section">
        <div className="orbit-options-section-head">
          <div className="orbit-options-kicker">
            Saved Accounts{otherAccounts.length > 0 ? ` · ${otherAccounts.length}` : ''}
          </div>
          <div className="orbit-options-actions">
            <button
              type="button"
              className="lg-wiki-textbtn orbit-options-add-btn"
              disabled={busyAuth}
              onClick={() => setImportOpen((v) => !v)}
            >
              {importOpen ? 'Close Import' : 'Paste Session'}
            </button>
            <button
              type="button"
              className="lg-wiki-textbtn orbit-options-add-btn"
              disabled={busyAuth}
              onClick={() => void handleBrowserLogin()}
            >
              <IconPlus /> Add Account
            </button>
          </div>
        </div>

        {importOpen && (
          <div className="orbit-options-import">
            <div className="orbit-options-import-hint">
              <span>
                Sign in on janitorai.com, run the script in DevTools Console (F12), close the tab, then paste here.
              </span>
              <button
                type="button"
                className="lg-wiki-textbtn"
                onClick={() => {
                  void navigator.clipboard.writeText(ORBIT_EXTRACTION_SCRIPT)
                  setCopiedScript(true)
                  setTimeout(() => setCopiedScript(false), 1800)
                }}
              >
                {copiedScript ? 'Copied' : 'Copy Script'}
              </button>
            </div>
            <div className="orbit-options-import-row">
              <input
                type={showImportRaw ? 'text' : 'password'}
                className="orbit-options-import-input"
                placeholder="Paste extracted session JSON…"
                value={importRaw}
                disabled={busyAuth}
                onChange={(e) => setImportRaw(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && importRaw.trim()) void handlePasteConnect()
                }}
              />
              <button
                type="button"
                className="lg-wiki-textbtn"
                disabled={busyAuth}
                onClick={() => setShowImportRaw((v) => !v)}
              >
                {showImportRaw ? 'Hide' : 'Show'}
              </button>
              <button
                type="button"
                className="btn small"
                disabled={busyAuth || !importRaw.trim()}
                onClick={() => void handlePasteConnect()}
              >
                Connect
              </button>
            </div>
          </div>
        )}

        {otherAccounts.length === 0 ? (
          <p className="orbit-options-empty-note">
            No other accounts saved yet.
          </p>
        ) : (
          <div className="orbit-options-account-list">
            {otherAccounts.map((sa) => {
              const cleanHandle = (sa.username || sa.email || sa.userId).replace(/^@/, '')
              const rowInit = cleanHandle.trim().slice(0, 1).toUpperCase() || '?'
              const rowExpired = sa.expired && !sa.canRefresh
              const isConfirming = confirmRemoveId === sa.userId
              const rowStatus = rowExpired
                ? 'Session expired — reconnect required'
                : `${sa.canRefresh ? 'Persistent session' : 'Saved session'} · ${formatLastUsed(sa.lastUsedAt)}`
              return (
                <div
                  key={sa.userId}
                  className="orbit-options-saved-row"
                  onMouseLeave={() => {
                    if (confirmRemoveId === sa.userId) setConfirmRemoveId(null)
                  }}
                >
                  <div className="orbit-options-saved-id">
                    {sa.avatar && !brokenAvatars[`row:${sa.userId}:${sa.avatar}`] ? (
                      <img
                        className="orbit-options-saved-avatar"
                        src={sa.avatar}
                        alt=""
                        onError={() => markAvatarBroken(`row:${sa.userId}:${sa.avatar}`)}
                      />
                    ) : (
                      <div className="orbit-options-saved-avatar fallback" aria-hidden="true">{rowInit}</div>
                    )}
                    <div className="orbit-options-saved-meta">
                      <span className="orbit-options-saved-handle">@{cleanHandle}</span>
                      <span className={`orbit-options-saved-status${rowExpired ? ' warn' : ''}`}>{rowStatus}</span>
                    </div>
                  </div>
                  <div className="orbit-options-actions">
                    <button
                      type="button"
                      className="btn small"
                      disabled={busyAuth}
                      onClick={() => void handleSwitch(sa.userId)}
                    >
                      {switchingId === sa.userId ? 'Switching…' : 'Switch'}
                    </button>
                    <button
                      type="button"
                      className={`lg-wiki-textbtn orbit-options-disconnect${isConfirming ? ' is-confirm' : ''}`}
                      disabled={busyAuth}
                      title={isConfirming ? 'Click again to delete this saved session and local data' : 'Delete saved session and local data'}
                      onClick={() => void handleRemoveAccount(sa)}
                    >
                      {isConfirming ? 'Confirm?' : 'Remove'}
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </section>

      <section className="orbit-options-section orbit-options-covers">
        <div className="orbit-options-section-head">
          <span className="orbit-options-kicker">Orbit Exclusive Covers</span>
        </div>

        <div className="orbit-options-cover-row">
          <div className="orbit-options-cover-copy">
            <span className="orbit-options-cover-label">Show exclusive covers</span>
            <span className="orbit-options-saved-status">
              Display Orbit-exclusive bot covers set by verified creators first. Flip any card on hover to view the original JanitorAI image.
            </span>
          </div>
          <Toggle
            on={showExclusiveCovers}
            set={(next) => onToggleExclusiveCovers?.(next)}
            label="Show exclusive covers"
          />
        </div>

        <div className="orbit-options-cover-key">
          {coverCreator?.ok ? (
            <div className="orbit-options-cover-row">
              <div className="orbit-options-cover-copy">
                <span className="orbit-options-cover-label">Verified creator</span>
                <span className="orbit-options-saved-status ok">
                  @{`${(coverCreator.handle || coverCreator.creatorId || 'creator').replace(/^@/, '')}`} — open any of your bots to set an exclusive cover (up to 6 MB WebP/PNG/JPEG/GIF).
                </span>
              </div>
              <div className="orbit-options-actions">
                <button
                  type="button"
                  className="lg-wiki-textbtn"
                  disabled={coverKeyBusy}
                  onClick={() => {
                    setCoverKeyOpen((v) => !v)
                    setCoverKeyDraft('')
                    setShowCoverKey(false)
                  }}
                >
                  {coverKeyOpen ? 'Cancel' : 'Replace key'}
                </button>
                <button
                  type="button"
                  className="lg-wiki-textbtn orbit-options-disconnect"
                  disabled={coverKeyBusy}
                  onClick={() => void handleClearCoverKey()}
                >
                  Clear
                </button>
              </div>
            </div>
          ) : !coverKeyOpen ? (
            <div>
              <button
                type="button"
                className="lg-wiki-textbtn"
                onClick={() => setCoverKeyOpen(true)}
              >
                Have a verified creator key?
              </button>
            </div>
          ) : (
            <div className="orbit-options-cover-row">
              <div className="orbit-options-cover-copy">
                <span className="orbit-options-cover-label">Verified creator upload key</span>
                <span className="orbit-options-saved-status">
                  Only verified creators can upload Orbit-exclusive covers.
                </span>
              </div>
              <button
                type="button"
                className="lg-wiki-textbtn"
                disabled={coverKeyBusy}
                onClick={() => {
                  setCoverKeyOpen(false)
                  setCoverKeyDraft('')
                  setShowCoverKey(false)
                }}
              >
                Cancel
              </button>
            </div>
          )}

          {coverKeyOpen && (
            <div className="orbit-options-import-row">
              <input
                type={showCoverKey ? 'text' : 'password'}
                className="orbit-options-import-input"
                placeholder={coverCreator?.ok ? 'Paste new verified creator key (slc_…)…' : 'Paste verified creator key (slc_…)…'}
                value={coverKeyDraft}
                disabled={coverKeyBusy}
                autoFocus
                onChange={(e) => setCoverKeyDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && coverKeyDraft.trim()) void handleSaveCoverKey()
                  if (e.key === 'Escape' && !coverKeyBusy) {
                    setCoverKeyOpen(false)
                    setCoverKeyDraft('')
                    setShowCoverKey(false)
                  }
                }}
              />
              <button
                type="button"
                className="lg-wiki-textbtn"
                disabled={coverKeyBusy}
                onClick={() => setShowCoverKey((v) => !v)}
              >
                {showCoverKey ? 'Hide' : 'Show'}
              </button>
              <button
                type="button"
                className="btn small"
                disabled={coverKeyBusy || !coverKeyDraft.trim()}
                onClick={() => void handleSaveCoverKey()}
              >
                {coverKeyBusy ? 'Checking…' : 'Verify & Save'}
              </button>
            </div>
          )}
        </div>
      </section>

      <OrbitBlocksSection
        connected={Boolean(acct?.connected && !acct?.expired)}
        onOpenBotId={onOpenBotId}
        onOpenCreator={onOpenCreator}
        say={say}
      />

      {switchOpen && createPortal(
        <div
          className="orbit-modal-backdrop"
          onClick={() => { if (!switchingId) setSwitchOpen(false) }}
        >
          <div
            className="orbit-modal"
            role="dialog"
            aria-modal="true"
            aria-label="Switch Account"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="orbit-modal-head">
              <div>
                <h3>Switch Account</h3>
              </div>
              <button
                type="button"
                className="iconbtn"
                disabled={Boolean(switchingId)}
                aria-label="Close"
                onClick={() => setSwitchOpen(false)}
              >
                ✕
              </button>
            </div>

            {allAccounts.length > 6 && (
              <label className="orbit-picker-search">
                <IconSearch />
                <input
                  value={switchQuery}
                  onChange={(e) => setSwitchQuery(e.target.value)}
                  placeholder="Search accounts…"
                  autoFocus
                />
              </label>
            )}

            <div className="orbit-picker-scroll">
              <div className="orbit-picker-grid">
                {allAccounts
                  .filter((a) => {
                    const q = switchQuery.trim().toLowerCase()
                    if (!q) return true
                    return (
                      (a.username || '').toLowerCase().includes(q) ||
                      (a.email || '').toLowerCase().includes(q) ||
                      (a.userId || '').toLowerCase().includes(q)
                    )
                  })
                  .map((sa) => {
                    const cleanHandle = (sa.username || sa.email || sa.userId).replace(/^@/, '')
                    const isPicked = sa.userId === pickedUserId
                    const expired = sa.expired && !sa.canRefresh
                    const badge = sa.active ? 'active' : expired ? 'expired' : sa.canRefresh ? 'saved' : 'session'
                    const sub = sa.active
                      ? 'Active now'
                      : expired
                        ? 'Expired · reconnect'
                        : formatLastUsed(sa.lastUsedAt)
                    return (
                      <OrbitPersonaCardTile
                        key={sa.userId}
                        persona={{
                          id: sa.userId,
                          name: `@${cleanHandle}`,
                          avatar: sa.avatar || '',
                          pronouns: badge,
                          description: '',
                          isDefault: false,
                          updatedAt: sa.lastUsedAt || 0,
                        }}
                        isActive={isPicked}
                        canDelete={false}
                        compact={true}
                        activeLabel="Selected"
                        idleSubtitle={sub}
                        onActivate={() => setPickedUserId(sa.userId)}
                        onDoubleClick={() => {
                          if (!sa.active && !busyAuth) {
                            void handleSwitch(sa.userId).then((ok) => {
                              if (ok) setSwitchOpen(false)
                            })
                          }
                        }}
                      />
                    )
                  })}
              </div>
            </div>

            <div className="orbit-modal-foot">
              <button
                type="button"
                className="btn small quiet"
                disabled={busyAuth}
                onClick={() => {
                  setSwitchOpen(false)
                  void handleBrowserLogin()
                }}
              >
                <IconPlus /> Add Account
              </button>
              <div style={{ flex: 1 }} />
              <button
                type="button"
                className="btn small quiet"
                disabled={Boolean(switchingId)}
                onClick={() => setSwitchOpen(false)}
              >
                Cancel
              </button>
              {(() => {
                const chosen = allAccounts.find((a) => a.userId === pickedUserId)
                const isAlreadyActive = !chosen || chosen.active
                const cleanName = chosen ? `@${(chosen.username || chosen.email || chosen.userId).replace(/^@/, '')}` : ''
                return (
                  <button
                    type="button"
                    className="btn small"
                    disabled={busyAuth || isAlreadyActive}
                    onClick={() => {
                      if (!chosen || chosen.active) return
                      void handleSwitch(chosen.userId).then((ok) => {
                        if (ok) setSwitchOpen(false)
                      })
                    }}
                  >
                    {switchingId ? 'Switching…' : isAlreadyActive ? 'Active' : `Switch to ${cleanName}`}
                  </button>
                )
              })()}
            </div>
          </div>
        </div>,
        document.body,
      )}
    </div>
  )
}
