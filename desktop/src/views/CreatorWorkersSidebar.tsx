import { useEffect, useRef, useState } from 'react'
import type { QuoteRef } from '../../shared/types'
import { Loader, Sure } from '../ui/bits'
import { IconBack, IconCheck, IconDown, IconPlus } from '../ui/icons'
import { ago, desk, reason, unavailable, useApp, type Access } from '../lib/desk'
import { Composer } from './Composer'
import { RoomView } from './Room'

function defaultWorkerCrew(usable: string[], preferred: string[]): string[] {
  const fromPreferred = preferred.filter((id) => usable.includes(id))
  if (fromPreferred.length) return [fromPreferred[0]]
  return usable.length ? [usable[0]] : []
}

const CHARACTER_PROMPTS = [
  {
    label: 'Polish character definition',
    prompt: 'Inspect my current character draft and polish the personality, scenario, and formatting so it roleplays vividly while staying true to the concept.',
  },
  {
    label: 'Write 3 alternate greetings',
    prompt: 'Read the current character draft and write 3 distinct, atmospheric opening greetings in first_messages.',
  },
  {
    label: 'Build styled Character Bio',
    prompt: 'Create a rich HTML Character Bio matching the character aesthetic and apply it directly to the live draft.',
  },
  {
    label: 'Pick tags & Music Mania track',
    prompt: 'Search official tags, add fitting custom tags, and find & attach a matching Music Mania track for the current character.',
  },
]

const SCRIPT_PROMPTS = [
  {
    label: 'Audit & debug this script',
    prompt: 'Read the currently open script or lorebook, check for syntax, trigger, or logic bugs, run script_validate_and_test, and fix any issues you find.',
  },
  {
    label: 'Write canon lorebook entries',
    prompt: 'Cross-reference the assigned character’s full definition with creator_get_bot_card, then write well-keyed lorebook entries and test them in the sandbox.',
  },
  {
    label: 'Run sandbox trigger tests',
    prompt: 'Run script_validate_and_test with realistic test messages against the assigned character and report all triggered entries, prompt diffs, console output, and errors.',
  },
  {
    label: 'Optimize token budget',
    prompt: 'Inspect the open script or lorebook, tighten verbose phrasing to reduce token usage without losing behavioral rules, and verify everything passes sandbox tests.',
  },
]

const LOREGATE_PROMPTS = [
  {
    label: 'Turn this scene into a greeting',
    prompt: 'Check what I am watching right now in Loregate Watch, read the subtitles around my current timestamp, look at the current frame, and write a vivid opening greeting straight into my Create Character draft.',
  },
  {
    label: 'Extract speech style & quotes',
    prompt: 'Read the subtitles from this episode in Loregate Watch and extract authentic voice patterns, catchphrases, and example_dialogs directly into my character draft.',
  },
  {
    label: 'Add this scene to my lorebook',
    prompt: 'Read the subtitles around my current timestamp in Loregate Watch and add clean, well-keyed canon lorebook entries to my active lorebook.',
  },
  {
    label: 'Inspect frame for appearance',
    prompt: 'Capture the current frame in Loregate Watch, inspect the character’s outfit, expression, and setting, and update the appearance/scenario details in my Create Character draft.',
  },
]

const BIO_PROMPTS = [
  {
    label: 'Build a character bio layout',
    prompt: 'Inspect the open Bio Studio project and build a clean, balanced character bio layout matching the current character aesthetic.',
  },
  {
    label: 'Tidy spacing & alignment',
    prompt: 'Inspect the layers in the current Bio Studio page, fix spacing, alignment, and hierarchy, and keep text readable.',
  },
  {
    label: 'Swap palette & typography',
    prompt: 'Update the Bio Studio project variables and text styles for cohesive dark monochrome contrast.',
  },
  {
    label: 'Export & apply to character',
    prompt: 'Check the current Bio Studio page, export it cleanly, and apply the generated bio to the active character draft.',
  },
]

const EDIT_PROMPTS = [
  {
    label: 'Audit & tighten this bot',
    prompt: 'Read the active Updating Bot draft, find weak phrasing or bloat, and tighten personality and scenario without losing voice.',
  },
  {
    label: 'Write 3 alternate greetings',
    prompt: 'Read the active Updating Bot draft and add 3 distinct alternate greetings matching the character tone.',
  },
  {
    label: 'Refresh tags & bio',
    prompt: 'Check the active Updating Bot tags and bio HTML, suggest cleaner official/custom tags, and polish the bio.',
  },
  {
    label: 'Review comments for feedback',
    prompt: 'Pull recent comments on the active Updating Bot with creator_get_bot_comments and summarize recurring requests or bugs.',
  },
]

export function CreatorWorkersSidebar({
  workspace,
  creatorTab = 'create',
  activeRoomId,
  setActiveRoomId,
  onBack,
  onOpenFullRoom,
  say,
}: {
  workspace: string
  creatorTab?: 'characters' | 'scripts' | 'loregate' | 'leaderboard' | 'media' | 'bio-editor' | 'create' | 'edit'
  activeRoomId: string | null
  setActiveRoomId: (id: string | null) => void
  onBack: () => void
  onOpenFullRoom: (id: string) => void
  say: (text: string) => void
}) {
  const agents = useApp((s) => s.agents)
  const settings = useApp((s) => s.settings)
  const allRooms = useApp((s) => s.rooms)

  // Creator Hub Workers operate with full unrestricted permissions by default.
  const [workerAccess, setWorkerAccess] = useState<Access>('full')
  const [menuOpen, setMenuOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)

  const workerRooms = allRooms
    .filter((r) => r.pack === 'creator-hub' && !r.archived)
    .sort((a, b) => b.updated - a.updated)
  const currentRoom = activeRoomId
    ? allRooms.find((r) => r.id === activeRoomId && !r.archived && (r.pack === 'creator-hub' || r.pack === 'loregate-wiki')) ?? null
    : null
  const loaded = useApp((s) => s.loaded)

  useEffect(() => {
    if (loaded && activeRoomId && !allRooms.some((r) => r.id === activeRoomId && !r.archived && (r.pack === 'creator-hub' || r.pack === 'loregate-wiki'))) {
      setActiveRoomId(null)
    }
  }, [loaded, activeRoomId, allRooms, setActiveRoomId])

  useEffect(() => {
    if (!menuOpen) return
    const onDown = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false)
    }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [menuOpen])

  const usable = agents
    .filter((a) => !unavailable(a))
    .sort((a, b) => Number(b.tools) - Number(a.tools))
    .map((a) => a.id)

  const [chosen, setChosen] = useState<string[] | null>(null)
  const crew = chosen?.length ? chosen : defaultWorkerCrew(usable, settings.defaultCrew)
  const [starting, setStarting] = useState(false)
  const [draft, setDraft] = useState<{ text: string; files?: string[]; n: number } | undefined>(undefined)
  const [emptyQuotes, setEmptyQuotes] = useState<QuoteRef[]>([])

  useEffect(() => {
    if (activeRoomId) return
    const onExternalQuote = (ev: Event) => {
      const q = (ev as CustomEvent<QuoteRef>).detail
      if (!q?.text?.trim()) return
      setEmptyQuotes((prev) => [...prev, { text: q.text.trim().slice(0, 1200), from: q.from ?? 'user', who: q.who }].slice(-6))
      requestAnimationFrame(() => {
        const el = document.querySelector<HTMLElement>('.creator-workers-body .composer .composer-editor, .creator-workers-body .composer textarea')
        el?.focus()
      })
    }
    window.addEventListener('orbit:quote-to-worker', onExternalQuote)
    return () => window.removeEventListener('orbit:quote-to-worker', onExternalQuote)
  }, [activeRoomId])

  const startWorkerRoom = async (text: string, files?: string[], sentQuotes?: QuoteRef[]) => {
    if (!crew.length || starting) return
    setStarting(true)
    try {
      const meta = await desk.call('room:create', {
        crew,
        workspace,
        pack: 'creator-hub',
        about: text,
      })
      if (!meta) throw new Error('Could not start Creator Worker room.')
      await desk.call('room:send', meta.id, text, workerAccess, false, files, sentQuotes)
      setEmptyQuotes([])
      setActiveRoomId(meta.id)
      setStarting(false)
    } catch (e) {
      setStarting(false)
      setDraft({ text, files, n: Date.now() })
      say(reason(e))
    }
  }

  return (
    <div className="cw-panel">
      <header className="cw-head">
        <button
          type="button"
          className="iconbtn"
          onClick={onBack}
          title="Back to Creator Hub sidebar"
          aria-label="Back to Creator Hub sidebar"
        >
          <IconBack />
        </button>

        <div className="cw-switcher" ref={menuRef}>
          <button
            type="button"
            className={`cw-titlebtn${menuOpen ? ' open' : ''}`}
            onClick={() => setMenuOpen((o) => !o)}
            aria-expanded={menuOpen}
            title={currentRoom ? currentRoom.name : 'Workers'}
          >
            <span className="cw-titlename">{currentRoom ? currentRoom.name : 'Workers'}</span>
            <IconDown />
          </button>

          {menuOpen && (
            <div className="menu cw-drop" role="menu" aria-label="Worker rooms">
              <button
                type="button"
                className={`item${!activeRoomId ? ' on' : ''}`}
                onClick={() => {
                  setActiveRoomId(null)
                  setMenuOpen(false)
                }}
              >
                <IconPlus />
                <span className="grow">
                  <b>New worker chat</b>
                  <span>Start a fresh Creator Hub thread</span>
                </span>
                {!activeRoomId && <IconCheck />}
              </button>

              {workerRooms.length > 0 && <div className="sep" />}
              <div className="cw-droplist">
                {workerRooms.map((r) => {
                  const active = r.id === activeRoomId
                  return (
                    <div key={r.id} className={`cw-droprow${active ? ' on' : ''}`}>
                      <button
                        type="button"
                        className="item cw-dropitem"
                        onClick={() => {
                          setActiveRoomId(r.id)
                          setMenuOpen(false)
                        }}
                      >
                        <span className="grow">
                          <b>{r.name}</b>
                          <span>{r.waiting ? 'Needs you' : r.busy ? 'Working' : ago(r.updated)}</span>
                        </span>
                        {r.busy ? <Loader size={10} /> : active ? <IconCheck /> : null}
                      </button>
                      <Sure
                        className="cw-dropdel"
                        act={async () => {
                          await desk.call('room:remove', r.id)
                          if (active) setActiveRoomId(null)
                        }}
                      >
                        {(sure) => <span>{sure ? 'Del?' : '×'}</span>}
                      </Sure>
                    </div>
                  )
                })}
              </div>

              {currentRoom && (
                <>
                  <div className="sep" />
                  <button
                    type="button"
                    className="item"
                    onClick={() => {
                      setMenuOpen(false)
                      onOpenFullRoom(currentRoom.id)
                    }}
                  >
                    <span className="grow">
                      <b>Open in full room</b>
                      <span>Expand into full Sunless workspace</span>
                    </span>
                  </button>
                </>
              )}
            </div>
          )}
        </div>

        <button
          type="button"
          className="iconbtn"
          onClick={() => {
            setActiveRoomId(null)
            setDraft(undefined)
          }}
          title="New worker chat"
          aria-label="New worker chat"
        >
          <IconPlus />
        </button>
      </header>

      <div className="creator-workers-body">
        {activeRoomId ? (
          <RoomView
            key={activeRoomId}
            id={activeRoomId}
            access={workerAccess}
            setAccess={setWorkerAccess}
            open={(rid) => setActiveRoomId(rid)}
            say={say}
            compact
          />
        ) : (
          <div className="cw-emptywrap">
            <div className="cw-empty">
              <h3>Creator Workers</h3>
              <div className="cw-prompts">
                {(creatorTab === 'scripts'
                  ? SCRIPT_PROMPTS
                  : creatorTab === 'loregate'
                    ? LOREGATE_PROMPTS
                    : creatorTab === 'bio-editor'
                      ? BIO_PROMPTS
                      : creatorTab === 'edit'
                        ? EDIT_PROMPTS
                        : CHARACTER_PROMPTS
                ).map((q) => (
                  <button
                    key={q.label}
                    type="button"
                    className="cw-promptchip"
                    onClick={() => setDraft({ text: q.prompt, n: Date.now() })}
                  >
                    {q.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="dock">
              {usable.length > 0 ? (
                <Composer
                  crew={crew}
                  setCrew={setChosen}
                  onSend={startWorkerRoom}
                  access={workerAccess}
                  setAccess={setWorkerAccess}
                  busy={starting}
                  draft={draft}
                  quotes={emptyQuotes}
                  onRemoveQuote={(i) => setEmptyQuotes((q) => q.filter((_, idx) => idx !== i))}
                  onClearQuotes={() => setEmptyQuotes([])}
                  autoFocus
                  compact
                  pack="creator-hub"
                  folder={workspace}
                  placeholder="Ask Worker to edit anything..."
                />
              ) : (
                <div className="cw-noagents">
                  <b>No agent ready yet</b>
                  <span>Connect an agent on the Agents page to use Workers.</span>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
