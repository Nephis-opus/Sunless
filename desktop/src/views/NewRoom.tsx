import { useEffect, useState, type CSSProperties } from 'react'
import type { Skill } from '../../shared/types'
import { AsciiHeadline } from '../ui/AsciiHeadline'
import { KoiPond } from '../ui/KoiPond'
import { getLivingEnabled, getPondHudEnabled, getPondStats, POND_EVENT, type PondStats } from '../lib/koi/living'
import { IconFolder, IconFolderPlus } from '../ui/icons'
import { Menu } from '../ui/Access'
import { desk, machine, short, unavailable, useApp, type Access, reason } from '../lib/desk'
import { HERO_DIALOGUES, HERO_ROTATE_MS, isCompactHeroDialogue, pickHeroDialogueIndex } from '../lib/heroDialogues'
import type { View } from '../App'
import { Composer } from './Composer'

function defaultCrew(ids: string[], preferred: string[]) {
  const fromSettings = preferred.filter((id) => ids.includes(id))
  if (fromSettings.length) return fromSettings
  return ids.slice(0, 3)
}

const skillText = (s: Skill) => `${s.brief}\n\nSteps that worked last time:\n${s.steps.map((x) => `- ${x}`).join('\n')}`

export function NewRoom({ onCreated, go, say, access, setAccess, workspace, setWorkspace, skill, pack: startPack, text }: {
  say: (t: string) => void
  onCreated: (id: string) => void; go: (v: View) => void; access: Access; setAccess: (a: Access) => void; workspace: string; setWorkspace: (w: string) => void; skill?: Skill; pack?: string; text?: string
}) {
  const agents = useApp((s) => s.agents)
  const skills = useApp((s) => s.skills)
  const settings = useApp((s) => s.settings)
  const env = useApp((s) => s.env)
  const usable = agents.filter((a) => !unavailable(a)).sort((a, b) => Number(b.tools) - Number(a.tools)).map((a) => a.id)
  const [chosen, setChosen] = useState<string[] | null>(() => (skill && skill.crew.every((c) => usable.includes(c)) ? skill.crew : null))
  const crew = chosen ?? defaultCrew(usable, settings.defaultCrew)
  const composerPos = settings.homeComposerPosition ?? 'center'
  const [pondHud, setPondHud] = useState<{ show: boolean; stats: PondStats }>(() => ({
    show: getLivingEnabled() && getPondHudEnabled(),
    stats: getPondStats(),
  }))

  useEffect(() => {
    const sync = () => {
      setPondHud({
        show: getLivingEnabled() && getPondHudEnabled(),
        stats: getPondStats(),
      })
    }
    window.addEventListener(POND_EVENT, sync)
    const timer = window.setInterval(sync, 30_000)
    return () => {
      window.removeEventListener(POND_EVENT, sync)
      window.clearInterval(timer)
    }
  }, [])
  const [pack, setPack] = useState<string | undefined>(skill?.pack ?? startPack)
  const [draft, setDraft] = useState<{ text: string; files?: string[]; n: number } | undefined>(() => (skill ? { text: skillText(skill), n: 1 } : text ? { text, n: 1 } : undefined))
  const useSkill = (s: Skill) => {
    if (s.crew.every((c) => usable.includes(c))) setChosen(s.crew)
    if (s.pack) setPack(s.pack)
    setDraft({ text: skillText(s), n: Date.now() })
  }
  const [arena, setArena] = useState(false)
  const [starting, setStarting] = useState(false)
  const [heroIndex, setHeroIndex] = useState(() => pickHeroDialogueIndex())

  useEffect(() => {
    const interval = setInterval(() => {
      setHeroIndex((prev) => pickHeroDialogueIndex(prev))
    }, HERO_ROTATE_MS)
    return () => clearInterval(interval)
  }, [])

  const start = async (text: string, files?: string[]) => {
    if (!crew.length || starting) return
    setStarting(true)
    // If the room can't be made, the person keeps what they wrote and hears why.
    try {
      const meta = await desk.call('room:create', { crew, workspace, pack, about: text })
      if (!meta) throw new Error('The room could not be created. Check that the folder can be written to.')
      if (workspace) remember(workspace)
      await desk.call('room:send', meta.id, text, access, arena, files)
      onCreated(meta.id)
    } catch (e) {
      setStarting(false)
      setDraft({ text, files, n: Date.now() })
      say(reason(e))
    }
  }
  const pick = async () => {
    try {
      const p = await desk.call('pick')
      if (p) setWorkspace(p)
    } catch (e) {
      say(reason(e))
    }
  }
  const recent = recents().filter((r) => r !== workspace)

  const headline = HERO_DIALOGUES[heroIndex]
  const compactHeadline = isCompactHeroDialogue(headline)

  return (
    <div className={`newroom${starting ? ' starting' : ''}`}>
      <header className="newtopbar">
        <div className="newmeta">
          <Menu label="Where the room works" className="foldermenu" button={<><IconFolder />{workspace ? <span className="mono">{short(workspace)}</span> : 'New folder for this room'}</>}>
            {(close) => (
              <>
                <button className={`item${!workspace ? ' on' : ''}`} onClick={() => { setWorkspace(''); close() }}>
                  <IconFolderPlus />
                  <span className="grow"><b>New folder for this room</b><span>Inside {short(env.cwd)}, named after what you ask</span></span>
                </button>
                {recent.slice(0, 4).map((r) => (
                  <button key={r} className="item" onClick={() => { setWorkspace(r); close() }}>
                    <IconFolder />
                    <span className="grow"><b className="mono">{short(r)}</b><span>Used recently</span></span>
                  </button>
                ))}
                <button className="item" onClick={() => { close(); pick() }}>
                  <IconFolder />
                  <span className="grow"><b>Choose a folder…</b><span>An existing project on {machine()}</span></span>
                </button>
              </>
            )}
          </Menu>
        </div>
      </header>
      <div className={`newstage${composerPos === 'top' ? ' is-pos-top' : composerPos === 'bottom' ? ' is-pos-bottom' : ''}`}>
        <KoiPond />
        {pondHud.show && (
          <div
            role="status"
            aria-live="polite"
            style={{
              position: 'absolute',
              right: 18,
              bottom: 16,
              zIndex: 4,
              pointerEvents: 'none',
              padding: '5px 10px',
              borderRadius: 999,
              border: '1px solid var(--line)',
              background: 'color-mix(in srgb, var(--ground) 72%, transparent)',
              backdropFilter: 'blur(8px)',
              font: '500 11px var(--mono)',
              fontVariantNumeric: 'tabular-nums',
              letterSpacing: '0.02em',
              color: pondHud.stats.allLost
                ? '#ef6b6b'
                : pondHud.stats.moodLabel === 'Bloated' || pondHud.stats.moodLabel === 'Critical'
                  ? '#e6b25c'
                  : 'var(--dim)',
            }}
          >
            {pondHud.stats.moodLabel} · {pondHud.stats.fedPct}% fed
            {pondHud.stats.lostCount > 0 ? ` · ${pondHud.stats.lostCount} lost` : ''}
          </div>
        )}
        {composerPos !== 'hidden' && (
        <div className="newbody">
        <h1 className={`rise newheadline${compactHeadline ? ' compact' : ''}`} style={{ '--i': 1 } as CSSProperties}>
          <AsciiHeadline text={headline} />
        </h1>
        <div className="rise" style={{ '--i': 2 } as CSSProperties}>
          {crew.length ? (
            <Composer crew={crew} setCrew={setChosen} onSend={start} access={access} setAccess={setAccess} draft={draft} arena={arena} setArena={setArena} pack={pack} folder={workspace}
              placeholder="Describe the goal in your own words. The crew plans it, splits it up and checks each other’s work." />
          ) : (
            <div className="noagents">
              <b>No accounts ready yet.</b>
              <span>Sign in to Kimi or Codex in Cookies to start a room or turn on your Access link.</span>
              <button className="btn small" onClick={() => go({ name: 'cookies' })}>Open Cookies</button>
            </div>
          )}
        </div>
        {skills.length > 0 && (
          <div className="skills rise" style={{ '--i': 5 } as CSSProperties}>
            <span className="label">Your skills</span>
            {skills.slice(0, 4).map((s) => (
              <button key={s.id} onClick={() => useSkill(s)}>
                <b>{s.name}</b><span>{s.steps.length} steps</span>
              </button>
            ))}
          </div>
        )}
      </div>
        )}
      </div>
    </div>
  )
}

// Folders you picked before, newest first. A convenience kept on this machine only.
function recents(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem('hs.recentFolders') ?? localStorage.getItem('lb.recentFolders') ?? '[]')
    return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}
function remember(folder: string) {
  try { localStorage.setItem('hs.recentFolders', JSON.stringify([folder, ...recents().filter((f) => f !== folder)].slice(0, 6))) } catch {}
}
