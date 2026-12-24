import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { ORBIT_EXTRACTION_SCRIPT, type OrbitAccountStatus, type OrbitSavedAccountSummary } from '../../../shared/orbit'
import { desk } from '../../lib/desk'
import { AsciiHeadline } from '../../ui/AsciiHeadline'
import { IconGoogle, IconPlus, IconSearch } from '../../ui/icons'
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
  onAccountChange,
  onSwitchAccount,
  onAddOrReconnect,
  onConnectSession,
  onAccountsUpdated,
  say,
}: {
  onAccountChange?: (status: OrbitAccountStatus) => void
  onSwitchAccount?: (userId: string) => Promise<boolean>
  onAddOrReconnect?: () => Promise<boolean>
  onConnectSession?: (raw: string) => Promise<boolean>
  onAccountsUpdated?: (accounts: OrbitSavedAccountSummary[]) => void
  say: (t: string) => void
}) {
  const [info, setInfo] = useState<OrbitInfo | null>(null)
  const [busyAuth, setBusyAuth] = useState(false)
  const [switchingId, setSwitchingId] = useState<string | null>(null)
  const [importOpen, setImportOpen] = useState(false)
  const [importRaw, setImportRaw] = useState('')
  const [copiedScript, setCopiedScript] = useState(false)
  const [switchOpen, setSwitchOpen] = useState(false)
  const [pickedUserId, setPickedUserId] = useState<string>('')
  const [switchQuery, setSwitchQuery] = useState('')

  const load = async () => {
    const inf = (await desk.call('orbit:info')) as OrbitInfo
    setInfo(inf)
    if (Array.isArray(inf?.accounts)) {
      onAccountsUpdated?.(inf.accounts)
    }
  }

  useEffect(() => {
    void load()
  }, [])

  const handleBrowserLogin = async () => {
    setBusyAuth(true)
    try {
      if (onAddOrReconnect) {
        await onAddOrReconnect()
        await load()
        return
      }
      const res = (await desk.call('orbit:account:login', { freshAccount: true })) as {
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
        say(`Connected${res.status.username ? ` as @${res.status.username}` : ''}`)
      }
    } finally {
      setBusyAuth(false)
    }
  }

  const handleSwitch = async (userId: string) => {
    setBusyAuth(true)
    setSwitchingId(userId)
    try {
      if (onSwitchAccount) {
        await onSwitchAccount(userId)
        await load()
        return
      }
      const res = (await desk.call('orbit:account:switch', userId)) as {
        ok: boolean
        status: OrbitAccountStatus
        error?: string
      }
      await load()
      if (res.ok) {
        onAccountChange?.(res.status)
        say(`Switched to${res.status.username ? ` @${res.status.username}` : ' account'}`)
      } else if (res.error) {
        say(res.error)
      }
    } finally {
      setSwitchingId(null)
      setBusyAuth(false)
    }
  }

  const handleRemoveAccount = async (sa: OrbitSavedAccountSummary) => {
    setBusyAuth(true)
    try {
      const res = (await desk.call('orbit:account:remove', sa.userId)) as {
        ok: boolean
        wasActive: boolean
        status: OrbitAccountStatus
        accounts: OrbitSavedAccountSummary[]
      }
      if (res.ok) {
        setInfo((prev) => (prev ? { ...prev, account: res.status, accounts: res.accounts } : { account: res.status, accounts: res.accounts }))
        onAccountsUpdated?.(res.accounts)
        if (res.wasActive) {
          onAccountChange?.(res.status)
        }
        say(`Removed @${sa.username.replace(/^@/, '')}`)
      }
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
        importedFavorites?: number
        importedMyCharacters?: number
        importedChats?: number
      }
      await load()
      onAccountChange?.(res.status)
      const parts = [
        res.importedFollowing ? `${res.importedFollowing} creators` : '',
        res.importedFavorites ? `${res.importedFavorites} favorites` : '',
        res.importedMyCharacters ? `${res.importedMyCharacters} characters` : '',
        res.importedChats ? `${res.importedChats} chats` : '',
      ].filter(Boolean)
      say(res.ok ? `Account synced${parts.length ? ` (${parts.join(', ')})` : ''}` : (res.error || 'Sync failed — check your JanitorAI session'))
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
        setImportOpen(false)
        await load()
        onAccountChange?.(res.status)
        say(`Connected${res.status.username ? ` as @${res.status.username.replace(/^@/, '')}` : ''}`)
      }
    } finally {
      setBusyAuth(false)
    }
  }

  const handleDisconnect = async () => {
    const next = (await desk.call('orbit:account:disconnect')) as OrbitAccountStatus
    await load()
    onAccountChange?.(next)
    say('Janitor account disconnected')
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

  return (
    <div className="lg-wiki-root orbit-options-shell rise">
      <div className="lg-wiki-hero-head orbit-options-head">
        <div>
          <h1 className="lg-wiki-page-title"><AsciiHeadline text="Settings" /></h1>
          <p className="lg-wiki-page-sub">
            Manage your JanitorAI accounts, background token renewal, and isolated account sync.
          </p>
        </div>
      </div>

      <section className="orbit-options-section">
        <div className="orbit-options-kicker">Active Account</div>

        {acct?.connected ? (
          <div className="orbit-options-account">
            <div className="orbit-options-identity">
              {acct.avatar ? (
                <img className="orbit-options-avatar" src={acct.avatar} alt="" />
              ) : (
                <div className="orbit-options-avatar fallback" aria-hidden="true">{initial}</div>
              )}

              <div className="orbit-options-meta">
                <h2 className="orbit-options-handle">@{handle.replace(/^@/, '')}</h2>
                <p className={`orbit-options-status${acct.expired ? ' warn' : ''}`}>{statusLine}</p>
              </div>
            </div>

            <div className="orbit-options-actions">
              <button
                type="button"
                className="btn small"
                disabled={busyAuth}
                onClick={handleSyncAccount}
              >
                {busyAuth && !switchingId ? 'Syncing…' : 'Sync Account'}
              </button>
              <button
                type="button"
                className="lg-wiki-textbtn"
                disabled={busyAuth}
                onClick={() => {
                  const activeId = allAccounts.find((a) => a.active)?.userId || acct.userId || ''
                  const firstOther = otherAccounts[0]?.userId || ''
                  setPickedUserId(firstOther || activeId)
                  setSwitchQuery('')
                  setSwitchOpen(true)
                }}
              >
                Switch
              </button>
              <button
                type="button"
                className="lg-wiki-textbtn orbit-options-disconnect"
                disabled={busyAuth}
                onClick={handleDisconnect}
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
                Sign in with JanitorAI to sync your characters, following feed, chats, and automatic background session renewal.
              </p>
            </div>
            <div className="orbit-options-actions">
              <button
                type="button"
                className="btn"
                disabled={busyAuth}
                onClick={handleBrowserLogin}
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
              onClick={handleBrowserLogin}
            >
              <IconPlus /> Add Account
            </button>
          </div>
        </div>

        {importOpen && (
          <div className="orbit-options-import">
            <div className="orbit-options-import-hint">
              <span>
                For email/password accounts (e.g. Yahoo): sign in on janitorai.com in an incognito tab, run the script in DevTools Console (F12), close the tab so auto-refresh stays exclusive, then paste here.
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
                type="password"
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
            No other accounts saved yet. Add another JanitorAI account to switch cleanly with isolated characters, chats, personas, and scripts.
          </p>
        ) : (
          <div className="orbit-options-account-list">
            {otherAccounts.map((sa) => {
              const cleanHandle = (sa.username || sa.email || sa.userId).replace(/^@/, '')
              const rowInit = cleanHandle.trim().slice(0, 1).toUpperCase() || '?'
              const rowExpired = sa.expired && !sa.canRefresh
              const rowStatus = rowExpired
                ? 'Session expired — reconnect required'
                : `${sa.canRefresh ? 'Persistent session' : 'Saved session'} · ${formatLastUsed(sa.lastUsedAt)}`
              return (
                <div key={sa.userId} className="orbit-options-saved-row">
                  <div className="orbit-options-saved-id">
                    {sa.avatar ? (
                      <img className="orbit-options-saved-avatar" src={sa.avatar} alt="" />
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
                      className="lg-wiki-textbtn orbit-options-disconnect"
                      disabled={busyAuth}
                      onClick={() => void handleRemoveAccount(sa)}
                    >
                      Remove
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </section>

      {switchOpen && createPortal(
        <div
          className="orbit-modal-backdrop"
          onClick={() => { if (!switchingId) setSwitchOpen(false) }}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && !switchingId) setSwitchOpen(false)
          }}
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
                <p className="quiet">Pick a saved JanitorAI account with isolated chats, characters, and scripts</p>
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
                          isDefault: Boolean(sa.active),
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
                            void handleSwitch(sa.userId).then(() => setSwitchOpen(false))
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
                      void handleSwitch(chosen.userId).then(() => setSwitchOpen(false))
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
