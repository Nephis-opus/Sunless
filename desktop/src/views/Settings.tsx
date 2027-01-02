import { useEffect, useRef, useState, type ChangeEvent, type DragEvent, type MouseEvent } from 'react'
import { AsciiHeadline } from '../ui/AsciiHeadline'
import { Menu } from '../ui/Access'
import { Mark, Toggle } from '../ui/bits'
import { Maker } from '../ui/Maker'
import { readAvatar } from '../lib/avatar'
import {
  boostFeedPond,
  formatFedAgo,
  getLivingEnabled,
  getPondHudEnabled,
  getPondStats,
  POND_EVENT,
  resetPond,
  setLivingEnabled,
  setPondHudEnabled,
  setPondWeather,
  type PondStats,
  type PondWeather,
} from '../lib/koi/living'
import { desk, reason, reload, short, unavailable, useApp } from '../lib/desk'

const altPrefix = /Mac/.test(navigator.platform) ? '⌥' : 'Alt+'

export function Settings({ theme, setTheme, takeTour, restart, say }: {
  theme: 'dark' | 'light'
  setTheme: (t: 'dark' | 'light', e?: MouseEvent) => void
  takeTour: () => void
  restart: () => void
  say?: (t: string) => void
}) {
  const settings = useApp((s) => s.settings)
  const agents = useApp((s) => s.agents)
  const env = useApp((s) => s.env)
  const [secure, setSecure] = useState(true)
  const savedName = settings.profile?.name ?? ''
  const savedAvatar = settings.profile?.avatar ?? ''
  const [name, setName] = useState(savedName)
  const [avatar, setAvatar] = useState(savedAvatar)
  const [profileErr, setProfileErr] = useState('')
  const [savingProfile, setSavingProfile] = useState(false)
  const [dragOver, setDragOver] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const [livingPond, setLivingPond] = useState<boolean>(() => getLivingEnabled())
  const [pondHud, setPondHud] = useState<boolean>(() => getPondHudEnabled())
  const [pondStats, setPondStats] = useState<PondStats>(() => getPondStats())

  useEffect(() => {
    desk.call('keys:secure').then((v: boolean | null) => setSecure(v !== false)).catch(() => {})
    const onPond = () => {
      setLivingPond(getLivingEnabled())
      setPondHud(getPondHudEnabled())
      setPondStats(getPondStats())
    }
    window.addEventListener(POND_EVENT, onPond)
    return () => window.removeEventListener(POND_EVENT, onPond)
  }, [])
  useEffect(() => { setName(savedName) }, [savedName])
  useEffect(() => { setAvatar(savedAvatar) }, [savedAvatar])

  const notify = (msg: string) => say?.(msg)
  const updateSettings = async (patch: Parameters<typeof reload.settings>[0]) => {
    try {
      await reload.settings(patch)
    } catch (e) {
      notify(reason(e))
    }
  }

  const cleanName = name.trim()
  const profileDirty = cleanName !== savedName || avatar !== savedAvatar
  const initial = (cleanName || savedName || 'U').slice(0, 1).toUpperCase()

  const applyAvatarFile = async (file: File | undefined) => {
    if (!file) return
    setProfileErr('')
    try {
      setAvatar(await readAvatar(file))
    } catch (e) {
      setProfileErr(reason(e, 'Could not load that image.'))
    }
  }
  const onPickAvatar = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    await applyAvatarFile(file)
  }
  const onDropAvatar = async (e: DragEvent<HTMLButtonElement>) => {
    e.preventDefault()
    setDragOver(false)
    await applyAvatarFile(e.dataTransfer.files?.[0])
  }
  const saveProfile = async () => {
    if (savingProfile || !profileDirty) return
    setSavingProfile(true)
    setProfileErr('')
    try {
      const next: { name?: string; avatar?: string } = {}
      if (cleanName) next.name = cleanName
      if (avatar) next.avatar = avatar
      await reload.settings({ profile: next })
      notify('Profile saved')
    } catch (e) {
      const msg = reason(e, 'Could not save profile.')
      setProfileErr(msg)
      notify(msg)
    } finally {
      setSavingProfile(false)
    }
  }
  const resetProfile = () => {
    setName(savedName)
    setAvatar(savedAvatar)
    setProfileErr('')
  }
  const openDataFolder = async () => {
    if (!env.data) return
    try {
      const res = await desk.call('reveal', env.data)
      if (res === 'missing') notify('Data folder could not be found')
    } catch (e) {
      notify(reason(e))
    }
  }

  // In the order a new room fills its crew, so the lead shown here matches new rooms.
  const usable = agents.filter((a) => !unavailable(a)).sort((a, b) => Number(b.tools) - Number(a.tools))
  const crew = settings.defaultCrew
  const leadId = crew.find((id) => usable.some((u) => u.id === id)) ?? usable[0]?.id ?? ''
  const versionLabel = env.version ? `v${env.version.replace(/^v/i, '')}` : ''

  return (
    <div className="page settings-page rise">
      <div className="settings-shell">
        <header className="settings-head">
          <div className="settings-head-row">
            <h1><AsciiHeadline text="Settings" /></h1>
            {versionLabel && <span className="settings-ver">{versionLabel}</span>}
          </div>
          <p>Profile, appearance, room defaults, and local data.</p>
        </header>

        <section className="settings-section">
          <div className="settings-kicker">Profile</div>
          <div className="settings-profile">
            <button
              type="button"
              className={`settings-avatar${dragOver ? ' drag' : ''}${avatar ? ' hasimg' : ''}`}
              onClick={() => fileRef.current?.click()}
              onDragOver={(e) => { e.preventDefault(); setDragOver(true) }}
              onDragLeave={() => setDragOver(false)}
              onDrop={onDropAvatar}
              aria-label={avatar ? 'Change profile picture' : 'Upload profile picture'}
              title="Click or drop an image"
            >
              {avatar ? <img src={avatar} alt="Profile picture" /> : <span>{initial}</span>}
              <i className="pfavatar-overlay" aria-hidden="true">
                <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M2.5 11.5v2h11v-2M8 2.5v7.5M5 5.5 8 2.5l3 3" />
                </svg>
              </i>
            </button>
            <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden onChange={onPickAvatar} />

            <div className="settings-profile-meta">
              <label className="settings-name-field">
                <span>Display name</span>
                <input
                  type="text"
                  value={name}
                  maxLength={64}
                  placeholder="Optional display name"
                  onChange={(e) => { setName(e.target.value); setProfileErr('') }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && profileDirty) void saveProfile()
                    if (e.key === 'Escape' && profileDirty) resetProfile()
                  }}
                />
              </label>
              {profileErr && <p className="pferr" role="alert">{profileErr}</p>}
            </div>

            <div className="settings-profile-actions">
              <button type="button" className="btn small quiet" onClick={() => fileRef.current?.click()}>
                {avatar ? 'Change picture' : 'Upload picture'}
              </button>
              {avatar && (
                <button type="button" className="btn small quiet" onClick={() => { setAvatar(''); setProfileErr('') }}>
                  Remove
                </button>
              )}
              {profileDirty && (
                <>
                  <button type="button" className="btn small quiet" disabled={savingProfile} onClick={resetProfile}>Cancel</button>
                  <button type="button" className="btn small solid" disabled={savingProfile} onClick={() => void saveProfile()}>
                    {savingProfile ? 'Saving…' : 'Save'}
                  </button>
                </>
              )}
            </div>
          </div>
        </section>

        <section className="settings-section">
          <div className="settings-kicker">Appearance</div>
          <div className="settings-rows">
            <div className="settings-row">
              <div className="grow"><b>Theme</b><span>Dark is ink on black. Light is ink on paper.</span></div>
              <div className="seg">{(['dark', 'light'] as const).map((t) => <button key={t} className={t === theme ? 'on' : ''} onClick={(e) => setTheme(t, e)} title={`Switch to ${t} theme`}>{t === 'dark' ? 'Dark' : 'Light'}</button>)}</div>
            </div>
            <div className="settings-row">
              <div className="grow">
                <b>Living koi pond</b>
                <span>Optional. Koi shrink and thin out if unfed, react to your cursor, and get lily pads & weather.</span>
              </div>
              <Toggle
                on={livingPond}
                set={(on) => {
                  setLivingEnabled(on)
                  setLivingPond(on)
                  setPondStats(getPondStats())
                  say?.(on ? 'Living koi pond enabled' : 'Living koi pond turned off')
                }}
                label="Living koi pond"
              />
            </div>
            {livingPond && (
              <>
                <div className="settings-row">
                  <div className="grow">
                    <b>Pond weather</b>
                    <span>Auto shifts gently between calm, rain ripples, and petals.</span>
                  </div>
                  <div className="seg">
                    {([
                      { id: 'auto', label: 'Auto' },
                      { id: 'calm', label: 'Calm' },
                      { id: 'rain', label: 'Rain' },
                      { id: 'petals', label: 'Petals' },
                    ] as const satisfies ReadonlyArray<{ id: PondWeather; label: string }>).map((opt) => (
                      <button
                        key={opt.id}
                        className={pondStats.weather === opt.id ? 'on' : ''}
                        onClick={() => {
                          setPondWeather(opt.id)
                          setPondStats(getPondStats())
                        }}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="settings-row">
                  <div className="grow">
                    <b>Show hunger on home screen</b>
                    <span>Accessibility option. Shows a quiet fullness percentage over the main pond.</span>
                  </div>
                  <Toggle
                    on={pondHud}
                    set={(on) => {
                      setPondHudEnabled(on)
                      setPondHud(on)
                      say?.(on ? 'Hunger display turned on' : 'Hunger display turned off')
                    }}
                    label="Show hunger on home screen"
                  />
                </div>
                <div className="settings-row">
                  <div className="grow">
                    <b
                      style={
                        pondStats.allLost
                          ? { color: '#ef6b6b' }
                          : pondStats.moodLabel === 'Bloated' || pondStats.moodLabel === 'Critical'
                            ? { color: '#e6b25c' }
                            : undefined
                      }
                    >
                      {pondStats.moodLabel} · {pondStats.fedPct}% fed
                    </b>
                    <span>
                      {pondStats.allLost
                        ? `All ${pondStats.lostCount} koi were overfed. Reset to repopulate the pond.`
                        : `Last fed ${formatFedAgo(pondStats.lastFedAt)}${pondStats.lostCount > 0 ? ` · ${pondStats.lostCount} lost` : ''} · click pond to ripple · right-click to feed · double-click to splash.`}
                    </span>
                  </div>
                  <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                    <button
                      type="button"
                      className="btn small quiet"
                      disabled={pondStats.allLost}
                      onClick={() => {
                        const prevLost = pondStats.lostCount
                        const next = boostFeedPond()
                        setPondStats(next)
                        if (next.allLost) say?.('Every koi was overfed. Reset the pond to start over.')
                        else if (next.lostCount > prevLost) say?.('A koi was overfed and floated off')
                        else if (next.moodLabel === 'Critical') say?.('Critically bloated. Stop feeding.')
                        else if (next.moodLabel === 'Bloated') say?.('They are getting bloated and slow')
                        else if (next.moodLabel === 'Chonky') say?.('Getting chonky')
                        else say?.('Fed the koi')
                      }}
                    >
                      Feed
                    </button>
                    <button
                      type="button"
                      className="btn small quiet"
                      onClick={() => {
                        setPondStats(resetPond())
                        say?.('Pond reset')
                      }}
                    >
                      Reset
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        </section>

        <section className="settings-section">
          <div className="settings-kicker">Rooms</div>

          <div className="settings-crew-block">
            <div className="settings-crew-head">
              <b>Default crew</b>
              <span>Toggle who joins new rooms and pick who leads.</span>
            </div>
            {usable.length > 0 ? (
              <div className="settings-crew-list">
                {usable.map((a) => {
                  const inCrew = crew.includes(a.id)
                  const isLead = leadId === a.id
                  return (
                    <div key={a.id} className={`settings-crew-row${inCrew ? ' is-in' : ''}${isLead ? ' is-lead' : ''}`}>
                      <div className="settings-crew-id">
                        <Mark seed={a.mark} size={18} />
                        <div className="settings-crew-text">
                          <b>{a.name || a.short}</b>
                          {a.good && <span>{a.good}</span>}
                        </div>
                      </div>
                      <div className="settings-crew-controls">
                        <button
                          type="button"
                          className={`settings-lead-btn${isLead ? ' on' : ''}`}
                          onClick={() =>
                            void updateSettings({
                              defaultCrew: [a.id, ...(crew.length ? crew : usable.slice(0, 3).map((u) => u.id)).filter((c) => c !== a.id)],
                            })
                          }
                          title={isLead ? `${a.short} leads new rooms` : `Make ${a.short} lead for new rooms`}
                        >
                          {isLead ? 'Lead' : 'Make lead'}
                        </button>
                        <Toggle
                          on={inCrew}
                          set={(v) =>
                            void updateSettings({
                              defaultCrew: v
                                ? [...crew.filter((c) => c !== a.id), a.id]
                                : crew.filter((c) => c !== a.id),
                            })
                          }
                          label={`Include ${a.name || a.short} in default crew`}
                        />
                      </div>
                    </div>
                  )
                })}
              </div>
            ) : (
              <p className="settings-empty">No agents connected yet. Sign in from Cookies to configure room defaults.</p>
            )}
          </div>

          <div className="settings-rows settings-rows-spaced">
            <div className="settings-row">
              <div className="grow"><b>Notifications</b><span>Alert when a room finishes in the background.</span></div>
              <Toggle on={settings.notify} set={(v) => void updateSettings({ notify: v })} label="Notifications" />
            </div>
            <div className="settings-row">
              <div className="grow"><b>Auto-updates</b><span>Download new releases in the background.</span></div>
              <Toggle on={settings.autoUpdate !== false} set={(v) => void updateSettings({ autoUpdate: v })} label="Auto-updates" />
            </div>
            <div className="settings-row">
              <div className="grow"><b>Checkpoints</b><span>Snapshot the folder before each message so changes can rewind.</span></div>
              <Toggle on={settings.snapshots !== false} set={(v) => void updateSettings({ snapshots: v })} label="Checkpoints" />
            </div>
            <div className="settings-row">
              <div className="grow"><b>Interactive panels</b><span>Allow agents to render forms, pills, and cards in chat.</span></div>
              <Toggle on={settings.a2ui !== false} set={(v) => void updateSettings({ a2ui: v })} label="Interactive panels" />
            </div>
            <div className="settings-row">
              <div className="grow"><b>Discord status</b><span>Show what you're browsing, editing, or watching on Discord with DM invites.</span></div>
              <Toggle on={settings.discordActivity !== false} set={(v) => void updateSettings({ discordActivity: v })} label="Discord status" />
            </div>
          </div>
        </section>

        <section className="settings-section">
          <div className="settings-kicker">Accessibility</div>
          <div className="settings-rows">
            <div className="settings-row">
              <div className="grow">
                <b>Switch tabs with {altPrefix}1–4</b>
                <span>Jump between Sunless, Orbit, Creator, and Loregate. Numpad Alt codes (like Alt+0151 for —) are always ignored.</span>
              </div>
              <Toggle
                on={settings.altTabShortcuts !== false}
                set={(v) => {
                  void updateSettings({ altTabShortcuts: v })
                  say?.(v ? `${altPrefix}1–4 tab shortcuts enabled` : `${altPrefix}1–4 tab shortcuts disabled`)
                }}
                label={`Switch tabs with ${altPrefix}1–4`}
              />
            </div>
            <div className="settings-row">
              <div className="grow">
                <b>Home prompt position</b>
                <span>Move or hide the headline and prompt box over the koi pond.</span>
              </div>
              {(() => {
                const pos = settings.homeComposerPosition ?? 'center'
                const labels: Record<'top' | 'center' | 'bottom' | 'hidden', string> = {
                  top: 'Top',
                  center: 'Center',
                  bottom: 'Bottom',
                  hidden: 'Hidden',
                }
                const descs: Record<'top' | 'center' | 'bottom' | 'hidden', string> = {
                  top: 'Pinned near the top edge',
                  center: 'Default centered layout',
                  bottom: 'Pinned near the bottom edge',
                  hidden: 'Show only the koi pond',
                }
                return (
                  <Menu
                    label="Home prompt position"
                    className="up"
                    button={<>{labels[pos]}</>}
                  >
                    {(close) => (
                      <>
                        {(['top', 'center', 'bottom', 'hidden'] as const).map((opt) => (
                          <button
                            key={opt}
                            type="button"
                            className={`item${pos === opt ? ' on' : ''}`}
                            onClick={() => {
                              void updateSettings({ homeComposerPosition: opt })
                              say?.(`Home prompt position: ${labels[opt]}`)
                              close()
                            }}
                          >
                            <span className="grow">
                              <b>{labels[opt]}</b>
                              <span>{descs[opt]}</span>
                            </span>
                          </button>
                        ))}
                      </>
                    )}
                  </Menu>
                )
              })()}
            </div>
          </div>
        </section>

        <section className="settings-section">
          <div className="settings-kicker">Data</div>
          <div className="settings-data-bar">
            <div className="settings-data-path">
              <span className="mono">{short(env.data) || 'not set'}</span>
              {!secure && <em className="settings-warn">Unencrypted — install GNOME Keyring or KWallet</em>}
            </div>
            <div className="settings-data-actions">
              <button type="button" className="btn small quiet" disabled={!env.data} onClick={() => void openDataFolder()}>Open folder</button>
              <button type="button" className="btn small quiet" onClick={takeTour}>Take tour</button>
              <button type="button" className="btn small quiet" onClick={restart}>Welcome</button>
            </div>
          </div>
          <div className="settings-foot">
            <Maker />
          </div>
        </section>
      </div>
    </div>
  )
}
