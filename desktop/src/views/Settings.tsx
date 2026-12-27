import { useEffect, useRef, useState, type ChangeEvent, type DragEvent, type MouseEvent } from 'react'
import { Mark, Toggle } from '../ui/bits'
import { Logo } from '../ui/Logo'
import { Maker } from '../ui/Maker'
import { readAvatar } from '../lib/avatar'
import { desk, mod, reason, reload, short, unavailable, useApp } from '../lib/desk'

export function Settings({ theme, setTheme, zoom, defaultZoom, onZoomStep, onZoomReset, takeTour, restart, say }: {
  theme: 'dark' | 'light'
  setTheme: (t: 'dark' | 'light', e?: MouseEvent) => void
  zoom: number
  defaultZoom: number
  onZoomStep: (delta: number) => void
  onZoomReset: () => void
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
  const [discordConnected, setDiscordConnected] = useState(false)

  useEffect(() => {
    desk.call('keys:secure').then((v: boolean | null) => setSecure(v !== false)).catch(() => {})
    desk.call('discord:status').then((v: { connected?: boolean } | null) => setDiscordConnected(Boolean(v?.connected))).catch(() => {})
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

  // In the order a new room fills its crew, so the Main shown here is the one a new room gets.
  const usable = agents.filter((a) => !unavailable(a)).sort((a, b) => Number(b.tools) - Number(a.tools))
  const crew = settings.defaultCrew

  const zoomPct = Math.round(Math.pow(1.2, zoom - defaultZoom) * 100)
  return (
    <div className="page">
      <header className="pagehead"><h1>Settings</h1></header>

      <section className="group">
        <h2>Profile</h2>
        <div className="settings">
          <div className="setting col">
            <div className="pfcard">
              <button
                type="button"
                className={`pfavatar${dragOver ? ' drag' : ''}${avatar ? ' hasimg' : ''}`}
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
              <div className="pfmeta">
                <label className="pffield">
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
                <div className="pfactions">
                  <button type="button" className="btn small quiet" onClick={() => fileRef.current?.click()}>
                    {avatar ? 'Change picture' : 'Upload picture'}
                  </button>
                  {avatar && (
                    <button type="button" className="btn small quiet" onClick={() => { setAvatar(''); setProfileErr('') }}>
                      Remove picture
                    </button>
                  )}
                  <span className="spacer" />
                  {profileDirty && (
                    <>
                      <button type="button" className="btn small quiet" disabled={savingProfile} onClick={resetProfile}>Cancel</button>
                      <button type="button" className="btn small solid" disabled={savingProfile} onClick={() => void saveProfile()}>
                        {savingProfile ? 'Saving…' : 'Save'}
                      </button>
                    </>
                  )}
                </div>
                {profileErr && <p className="pferr" role="alert">{profileErr}</p>}
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="group">
        <h2>Appearance</h2>
        <div className="settings">
          <div className="setting">
            <div className="grow"><b>Theme</b><span>Dark is ink on black. Light is ink on paper.</span></div>
            <div className="seg">{(['dark', 'light'] as const).map((t) => <button key={t} className={t === theme ? 'on' : ''} onClick={(e) => setTheme(t, e)} title={`Switch to ${t} theme`}>{t === 'dark' ? 'Dark' : 'Light'}</button>)}</div>
          </div>
          <div className="setting">
            <div className="grow"><b>Display zoom</b><span>Adjust interface scale. Shortcut: {mod}− / {mod}+ / {mod}0.</span></div>
            <div className="seg zoom" role="group" aria-label="Display zoom">
              <button type="button" onClick={() => onZoomStep(-0.5)} disabled={zoom <= -4} title={`Zoom out (${mod}−)`} aria-label="Zoom out">−</button>
              <button type="button" className="pct" onClick={onZoomReset} title={`Reset zoom (${mod}0)`} aria-label={`Reset zoom from ${zoomPct}%`}>{zoomPct}%</button>
              <button type="button" onClick={() => onZoomStep(0.5)} disabled={zoom >= 5} title={`Zoom in (${mod}+)`} aria-label="Zoom in">+</button>
            </div>
          </div>
        </div>
      </section>

      <section className="group">
        <h2>Rooms</h2>
        <div className="settings">
          <div className="setting col">
            <div className="grow"><b>Default crew</b><span>Who joins a new room by default.</span></div>
            <div className="chips">
              {usable.map((a) => {
                const on = crew.includes(a.id)
                return (
                  <button key={a.id} className={`chip${on ? ' on' : ''}`} onClick={() => void updateSettings({ defaultCrew: on ? crew.filter((c) => c !== a.id) : [...crew, a.id] })} title={on ? `Remove ${a.name} from default crew` : `Add ${a.name} to default crew`}>
                    <Mark seed={a.mark} size={12} />{a.short}
                  </button>
                )
              })}
              {!usable.length && <span className="quiet">No agent is ready yet.</span>}
            </div>
          </div>
          <div className="setting">
            <div className="grow"><b>Notifications</b><span>When a room needs you or finishes while Sunless is in the background.</span></div>
            <Toggle on={settings.notify} set={(v) => void updateSettings({ notify: v })} label="Notifications" />
          </div>
          <div className="setting">
            <div className="grow"><b>Install updates automatically</b><span>Download new releases in the background and install when you restart. Turn off to download manually.</span></div>
            <Toggle on={settings.autoUpdate !== false} set={(v) => void updateSettings({ autoUpdate: v })} label="Install updates automatically" />
          </div>
          <div className="setting">
            <div className="grow"><b>Checkpoints</b><span>Save the folder before every message so any change can be rewound. Kept outside the project, in its own history.</span></div>
            <Toggle on={settings.snapshots !== false} set={(v) => void updateSettings({ snapshots: v })} label="Checkpoints" />
          </div>
          <div className="setting">
            <div className="grow"><b>Interactive panels (A2UI)</b><span>Let agents render interactive forms, choice pills, and action cards inside messages.</span></div>
            <Toggle on={settings.a2ui !== false} set={(v) => void updateSettings({ a2ui: v })} label="Interactive panels (A2UI)" />
          </div>
          <div className="setting col">
            <div className="grow"><b>Main agent</b><span>Takes your messages in a new room and brings the others in when they are better placed. The rest stay on call and do not read along. Change it per room in the agent menu.</span></div>
            <div className="chips">
              {usable.map((a) => {
                const main = (crew.find((id) => usable.some((u) => u.id === id)) ?? usable[0]?.id) === a.id
                return (
                  <button key={a.id} className={`chip${main ? ' on' : ''}`} onClick={() => void updateSettings({ defaultCrew: [a.id, ...(crew.length ? crew : usable.slice(0, 3).map((u) => u.id)).filter((c) => c !== a.id)] })} title={`Set ${a.name} as lead agent for new rooms`}>
                    <Mark seed={a.mark} size={12} />{a.short}
                  </button>
                )
              })}
              {!usable.length && <span className="quiet">No agent is ready yet.</span>}
            </div>
          </div>
        </div>
      </section>

      <section className="group">
        <h2>Sharing &amp; Discord</h2>
        <div className="settings">
          <div className="setting">
            <div className="grow">
              <b>Show what I&apos;m editing on Discord</b>
              <span>Displays your active bot or lorebook on Discord with a Join button when sharing.{discordConnected ? ' Connected.' : ''}</span>
            </div>
            <Toggle
              on={settings.discordActivity !== false}
              set={(v) => void updateSettings({ discordActivity: v })}
              label="Show what I'm editing on Discord"
            />
          </div>
        </div>
      </section>

      <section className="group">
        <h2>Data</h2>
        <div className="settings">
          <div className="setting">
            <div className="grow"><b>Stored on this computer</b><span className="mono">{short(env.data) || 'not set'}</span></div>
            <button className="btn small quiet" disabled={!env.data} onClick={() => void openDataFolder()} title="Reveal Sunless data folder in file manager">Open</button>
          </div>
          {!secure && (
            <div className="setting">
              <div className="grow"><b>No system keychain</b><span>Saved credentials are stored encoded, not encrypted. Install a keyring such as GNOME Keyring or KWallet to seal them.</span></div>
            </div>
          )}
          <div className="setting">
            <div className="grow"><b>Interactive app tour</b><span>Walk through Cookies, Access, Orbit, Creator Hub, and Loregate with guided arrows.</span></div>
            <button className="btn small quiet" onClick={takeTour} title="Start the interactive app tour">Take tour</button>
          </div>
          <div className="setting">
            <div className="grow"><b>Welcome screens</b><span>See the first run again.</span></div>
            <button className="btn small quiet" onClick={restart} title="Re-open the onboarding walkthrough">Show again</button>
          </div>
        </div>
        <p className="about"><Logo size={16} /><b>Sunless</b><span>{env.version}</span></p>
        <Maker />
      </section>
    </div>
  )
}
