import { useEffect, useState, type MouseEvent } from 'react'
import { Mark, Toggle } from '../ui/bits'
import { Logo } from '../ui/Logo'
import { Maker } from '../ui/Maker'
import { desk, reload, short, unavailable, useApp } from '../lib/desk'

export function Settings({ theme, setTheme, restart }: {
  theme: 'dark' | 'light'; setTheme: (t: 'dark' | 'light', e?: MouseEvent) => void; restart: () => void; say?: (t: string) => void
}) {
  const settings = useApp((s) => s.settings)
  const agents = useApp((s) => s.agents)
  const env = useApp((s) => s.env)
  const [secure, setSecure] = useState(true)
  useEffect(() => { desk.call('keys:secure').then((v: boolean | null) => setSecure(v !== false)) }, [])
  // In the order a new room fills its crew, so the Main shown here is the one a new room gets.
  const usable = agents.filter((a) => !unavailable(a)).sort((a, b) => Number(b.tools) - Number(a.tools))
  const crew = settings.defaultCrew

  return (
    <div className="page">
      <header className="pagehead"><h1>Settings</h1></header>

      <section className="group">
        <h2>Appearance</h2>
        <div className="settings">
          <div className="setting">
            <div className="grow"><b>Theme</b><span>Dark is ink on black. Light is ink on paper.</span></div>
            <div className="seg">{(['dark', 'light'] as const).map((t) => <button key={t} className={t === theme ? 'on' : ''} onClick={(e) => setTheme(t, e)} title={`Switch to ${t} theme`}>{t === 'dark' ? 'Dark' : 'Light'}</button>)}</div>
          </div>
        </div>
      </section>

      <section className="group">
        <h2>Rooms</h2>
        <div className="settings">
          <div className="setting col">
            <div className="grow"><b>Default crew</b><span>Who joins a new room. Without a choice, the first three that are ready.</span></div>
            <div className="chips">
              {usable.map((a) => {
                const on = crew.includes(a.id)
                return (
                  <button key={a.id} className={`chip${on ? ' on' : ''}`} onClick={() => reload.settings({ defaultCrew: on ? crew.filter((c) => c !== a.id) : [...crew, a.id] })} title={on ? `Remove ${a.name} from default crew` : `Add ${a.name} to default crew`}>
                    <Mark seed={a.mark} size={12} />{a.short}
                  </button>
                )
              })}
              {!usable.length && <span className="quiet">No agent is ready yet.</span>}
            </div>
          </div>
          <div className="setting">
            <div className="grow"><b>Notifications</b><span>When a room needs you or finishes while Sunless is in the background.</span></div>
            <Toggle on={settings.notify} set={(v) => reload.settings({ notify: v })} label="Notifications" />
          </div>
          <div className="setting">
            <div className="grow"><b>Install updates automatically</b><span>Background update checks are disabled in this build so nothing phones home.</span></div>
            <Toggle on={settings.autoUpdate !== false} set={(v) => reload.settings({ autoUpdate: v })} label="Install updates automatically" />
          </div>
          <div className="setting">
            <div className="grow"><b>Checkpoints</b><span>Save the folder before every message so any change can be rewound. Kept outside the project, in its own history.</span></div>
            <Toggle on={settings.snapshots !== false} set={(v) => reload.settings({ snapshots: v })} label="Checkpoints" />
          </div>
          <div className="setting">
            <div className="grow"><b>Interactive panels (A2UI)</b><span>Let agents render interactive forms, choice pills, and action cards inside messages.</span></div>
            <Toggle on={settings.a2ui !== false} set={(v) => reload.settings({ a2ui: v })} label="Interactive panels (A2UI)" />
          </div>
          <div className="setting col">
            <div className="grow"><b>Main agent</b><span>Takes your messages in a new room and brings the others in when they are better placed. The rest stay on call and do not read along. Change it per room in the agent menu.</span></div>
            <div className="chips">
              {usable.map((a) => {
                const main = (crew.find((id) => usable.some((u) => u.id === id)) ?? usable[0]?.id) === a.id
                return (
                  <button key={a.id} className={`chip${main ? ' on' : ''}`} onClick={() => reload.settings({ defaultCrew: [a.id, ...(crew.length ? crew : usable.slice(0, 3).map((u) => u.id)).filter((c) => c !== a.id)] })} title={`Set ${a.name} as lead agent for new rooms`}>
                    <Mark seed={a.mark} size={12} />{a.short}
                  </button>
                )
              })}
            </div>
          </div>
        </div>
      </section>

      <section className="group">
        <h2>Data</h2>
        <div className="settings">
          <div className="setting">
            <div className="grow"><b>Stored on this computer</b><span className="mono">{short(env.data) || 'not set'}</span></div>
            <button className="btn small quiet" onClick={() => desk.call('reveal', env.data)} title="Reveal Sunless data folder in file manager">Open</button>
          </div>
          {!secure && (
            <div className="setting">
              <div className="grow"><b>No system keychain</b><span>Saved credentials are stored encoded, not encrypted. Install a keyring such as GNOME Keyring or KWallet to seal them.</span></div>
            </div>
          )}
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
