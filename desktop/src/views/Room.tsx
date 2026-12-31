import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { Act, AgentInfo, Event, Live, LiveRun, LiveTurn, QuoteRef, RoomMeta, TurnPart, Verdict } from '../../shared/types'
import { plan, plansBefore, type Step } from '../../shared/plan'
import { searchOf, stepOf, type Search } from '../../shared/steps'
import { Loader, Mark, Sure, Thumb } from '../ui/bits'
import fourSeasonsUrl from '../assets/four-seasons.mp4'
import { Menu } from '../ui/Access'
import { Inline, Rich } from '../ui/Rich'
import { A2UIProvider } from '../ui/a2ui/a2uiContext'
import { FileChip, FilePane, FileViewerProvider, parseFileRef, type OpenFileTab } from '../ui/FilePane'
import { openReport } from '../lib/report'
import { IconBranches, IconChevron, IconClose, IconCopy, IconDiff, IconFolder, IconFork, IconMore, IconPanel, IconPin, IconReview, IconRewind, IconSplit, IconGlobe, IconX } from '../ui/icons'
import { agentOf, clock, desk, KIND_LABEL, mod, money, reason, short, tokens, unavailable, useApp, type Access } from '../lib/desk'
import { Changes } from './Changes'
import { Composer } from './Composer'

type Data = { meta: RoomMeta; events: Event[]; live: Live }
const WorkspaceCtx = createContext<string | undefined>(undefined)
type Say = Extract<Event, { kind: 'say' }>
type Actions = {
  decide(ref: string, i: number): void
  pick(arena: string, who: string): void
  answer(run: string, a: 'once' | 'always' | 'deny'): void
  kill(run: string): void
  pin(ev: string): void
  fork(ev: string): void
  checkpoint(ev: string): boolean
  changed(ev: string): Promise<string[]>
  rewind(target: { event?: string; ref?: string }): void
  undo(ev: string, text: string): void
  review(ev: string): void
  ask(text: string): void
}

const remembered = (key: string, fallback: boolean) => {
  const v = localStorage.getItem('hs.' + key) ?? localStorage.getItem('lb.' + key)
  return v === null ? fallback : v === 'true'
}

export function RoomView({ id, access, setAccess, open, focus, say, compact = false }: {
  id: string; access: Access; setAccess: (a: Access) => void; open: (room: string) => void; focus?: string; say: (t: string) => void; compact?: boolean
}) {
  // Shown as stopped the moment the button is pressed; the engine confirms a few ms later.
  const [stopping, setStopping] = useState(false)
  const [data, setData] = useState<Data | null>(null)
  const [failed, setFailed] = useState(false)
  const [panel, setPanel] = useState(() => (compact ? false : remembered('panel', innerWidth >= 1280)))
  const [replay, setReplay] = useState<number | null>(null)
  const [arena, setArena] = useState(false)
  const [review, setReview] = useState<string | null>(null)
  const [draft, setDraft] = useState<{ text: string; files?: string[]; n: number } | undefined>(undefined)
  const [quotes, setQuotes] = useState<QuoteRef[]>([])
  const [undoTarget, setUndoTarget] = useState<{ id: string; text: string } | null>(null)
  const [undoFiles, setUndoFiles] = useState<UndoFile[]>([])
  const [undoLoading, setUndoLoading] = useState(false)
  const [undoRevert, setUndoRevert] = useState(true)
  const [undoing, setUndoing] = useState(false)
  const [openTabs, setOpenTabs] = useState<OpenFileTab[]>([])
  const [activeFile, setActiveFile] = useState<string>('')
  const [fileExpanded, setFileExpanded] = useState(false)
  const openFile = (rawPath: string, opts?: { startLine?: number; endLine?: number }) => {
    const parsed = parseFileRef(rawPath)
    if (!parsed.path) return
    const tab: OpenFileTab = {
      path: parsed.path,
      name: parsed.path.split('/').filter(Boolean).pop() || parsed.path,
      startLine: opts?.startLine ?? parsed.startLine,
      endLine: opts?.endLine ?? parsed.endLine,
    }
    setOpenTabs((prev) => {
      const idx = prev.findIndex((t) => t.path === tab.path)
      if (idx >= 0) {
        const next = [...prev]
        next[idx] = { ...next[idx], startLine: tab.startLine, endLine: tab.endLine }
        return next
      }
      return [...prev, tab].slice(-10)
    })
    setActiveFile(tab.path)
    setFileExpanded(false)
  }
  const closeFileTab = (path: string) => {
    setOpenTabs((prev) => {
      const next = prev.filter((t) => t.path !== path)
      if (activeFile === path) setActiveFile(next[next.length - 1]?.path ?? '')
      if (!next.length) setFileExpanded(false)
      return next
    })
  }
  const closeFilePane = () => {
    setOpenTabs([])
    setActiveFile('')
    setFileExpanded(false)
  }
  const early = useRef<Event[]>([])
  const agents = useApp((s) => s.agents)

  useEffect(() => {
    let alive = true
    early.current = []
    setData(null)
    setFailed(false)
    setReplay(null)
    desk.call('room', id).then((d: Data | null) => {
      if (!alive) return
      if (!d?.meta) return setFailed(true)
      const seen = new Set(d.events.map((e) => e.id))
      setData({ ...d, events: [...d.events, ...early.current.filter((e) => !seen.has(e.id))] })
    }, () => { if (alive) setFailed(true) })
    const offs = [
      desk.on('room:event', ({ room, event }: { room: string; event: Event }) => {
        if (room !== id) return
        setData((d) => {
          if (!d) { early.current.push(event); return d }
          return d.events.some((e) => e.id === event.id) ? d : { ...d, events: [...d.events, event] }
        })
      }),
      desk.on('room:live', ({ room, live }: { room: string; live: Live }) => { if (room === id) setData((d) => d && { ...d, live }) }),
      desk.on('room:meta', (meta: RoomMeta) => { if (meta?.id === id) setData((d) => d && { ...d, meta }) }),
    ]
    return () => { alive = false; offs.forEach((f) => f()) }
  }, [id])

  useEffect(() => {
    if (!data || replay === null) return
    if (replay >= data.events.length) { const t = setTimeout(() => setReplay(null), 1200); return () => clearTimeout(t) }
    const gap = replay ? data.events[replay].at - data.events[replay - 1].at : 0
    const t = setTimeout(() => setReplay(replay + 1), Math.min(1400, Math.max(260, gap / 6)))
    return () => clearTimeout(t)
  }, [replay, data])

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === '\\') { e.preventDefault(); togglePanel() }
      // j and k move between messages when nothing is being typed.
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement)?.tagName ?? '') || (e.target as HTMLElement)?.isContentEditable
      if (!typing && !e.metaKey && !e.ctrlKey && !e.altKey && (e.key === 'j' || e.key === 'k')) {
        const transcript = document.querySelector('.transcript')
        if (!transcript) return
        const list = [...document.querySelectorAll<HTMLElement>('.transcript .column > .ev, .transcript .column > .mine')]
        if (!list.length) return
        const box = transcript.getBoundingClientRect()
        const cur = list.findIndex((el) => el.classList.contains('kfocus'))
        const from = cur >= 0 ? cur : list.findIndex((el) => el.getBoundingClientRect().bottom > box.top + 40)
        const next = list[Math.max(0, Math.min(list.length - 1, from + (e.key === 'j' ? 1 : -1)))]
        list.forEach((el) => el.classList.remove('kfocus'))
        next.classList.add('kfocus')
        next.scrollIntoView({ block: 'center', behavior: 'smooth' })
      }
      // Esc refuses a pending command first; only with nothing waiting does it stop the turn. An Esc
      // that closed something, or was typed into a field, a menu or a dialog, is not meant for the turn.
      if (e.key === 'Escape' && !e.defaultPrevented && !typing && !(e.target as HTMLElement)?.closest?.('[role=dialog],[role=menu],[role=listbox]') && !document.querySelector('.scrim')
        && data?.live.turns.length && !data.live.runs.some((r) => r.state === 'asking')) stop()
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  })

  const turning = data?.live.turns.length ?? 0
  useEffect(() => { if (!turning) setStopping(false) }, [turning])
  const addQuote = (q: QuoteRef) => {
    setQuotes((prev) => [...prev, q].slice(-6))
    requestAnimationFrame(() => {
      const el = document.querySelector<HTMLElement>(
        '.room .composer .composer-editor, .room .composer textarea',
      )
      el?.focus()
    })
  }
  function stop() {
    setStopping(true)
    desk.call('room:stop', id).catch((e) => {
      setStopping(false)
      say(reason(e))
    })
  }

  // Defined before the loading return: the shortcut can fire while the room is still loading.
  const togglePanel = () => setPanel((p) => { localStorage.setItem('hs.panel', String(!p)); return !p })
  if (!data) return failed
    ? (
      <div className="room loading">
        <div className="roomfail">
          <p>This room could not be opened. It may have been deleted, or its file could not be read.</p>
          <button className="btn small quiet" onClick={() => dispatchEvent(new CustomEvent('hs:go', { detail: { name: 'new' } }))}>Back to New room</button>
        </div>
      </div>
    )
    : <div className="room loading"><Loader size={14} /></div>
  const { meta, events, live } = data
  const busy = !stopping && (live.turns.length > 0 || live.runs.length > 0)
  const actions: Actions = {
    decide: (ref, i) => desk.call('room:decide', id, ref, i, access),
    pick: (a, who) => desk.call('room:pick', id, a, who),
    answer: (run, a) => desk.call('run:answer', run, a),
    kill: (run) => desk.call('run:kill', run),
    pin: (ev) => {
      void desk.call('room:pin', id, ev)
        .then(() => say('Pinned to shared memory'))
        .catch((e) => say(reason(e)))
    },
    ask: (text) => desk.call('room:send', id, text, access, false),
    fork: async (ev) => {
      try {
        const copy = await desk.call('room:fork', id, ev)
        if (copy) open(copy.id)
      } catch (e) {
        say(reason(e))
      }
    },
    checkpoint: (ev) => !!meta.checkpoints?.some((c) => c.event === ev),
    changed: async (ev) => (await desk.call('room:changed', id, ev).catch(() => [])) ?? [],
    rewind: async (target) => {
      try {
        const r = await desk.call('room:rewind', id, target)
        say(target.ref ? 'Rewind undone' : `Folder rewound${r?.removed ? `, ${r.removed} new file${r.removed > 1 ? 's' : ''} removed` : ''}`)
      } catch (e) { say(reason(e)) }
    },
    undo: (evId, text) => {
      setUndoTarget({ id: evId, text })
      setUndoFiles([])
      const hasCp = !!meta.checkpoints?.some((c) => c.event === evId)
      setUndoRevert(hasCp)
      setUndoLoading(hasCp)
      if (hasCp) {
        void desk.call('room:changed:diff', id, evId).then((list: UndoFile[] | null) => {
          const arr = Array.isArray(list) ? list : []
          setUndoFiles(arr)
          setUndoRevert(arr.length > 0)
        }).catch(() => {
          setUndoFiles([])
          setUndoRevert(false)
        }).finally(() => {
          setUndoLoading(false)
        })
      }
    },
    review: (ev) => setReview(ev),
  }

  const runUndo = async () => {
    if (!undoTarget || undoing) return
    setUndoing(true)
    try {
      const targetId = undoTarget.id
      const res = (await desk.call('room:undo', id, targetId, { revertFiles: undoRevert && undoFiles.length > 0 })) as {
        ok?: boolean
        text?: string
        files?: string[]
        quotes?: QuoteRef[]
        revertedFiles?: boolean
        removedFiles?: number
      } | null
      const fresh = (await desk.call('room', id)) as Data | null
      if (fresh?.meta) setData(fresh)
      setUndoTarget(null)
      setUndoFiles([])
      if (res?.quotes) setQuotes(res.quotes)
      if (res?.text !== undefined) {
        setDraft({ text: res.text, files: res.files, n: Date.now() })
      }
      if (res?.revertedFiles) {
        say(`Undone & reverted files${res.removedFiles ? ` (${res.removedFiles} removed)` : ''}`)
      } else {
        say('Conversation rewound')
      }
    } catch (e) {
      say(reason(e))
      setUndoTarget(null)
    } finally {
      setUndoing(false)
    }
  }
  const reviewed = review ? events.find((e) => e.id === review) : undefined
  const send = (text: string, files?: string[], sentQuotes?: QuoteRef[]) => desk.call('room:send', id, text, access, arena, files, sentQuotes)
  const pick = async () => { const p = await desk.call('pick'); if (p) desk.call('room:workspace', id, p) }
  const shown = replay === null ? events : events.slice(0, replay)

  const hasFilePane = !compact && openTabs.length > 0
  return (
    <WorkspaceCtx.Provider value={meta.workspace}>
    <FileViewerProvider openFile={openFile}>
    <div className={`room${hasFilePane ? (fileExpanded ? ' withfiles expanded' : ' withfiles') : panel ? ' withdetails' : ''}${stopping ? ' stopping' : ''}${compact ? ' compact' : ''}`}>
      <section className="convo">
        {!compact && (
          <header className="roomhead">
            <Title name={meta.name} rename={(n) => desk.call('room:rename', id, n)} />
            {meta.forkedFrom && <button className="tag" onClick={() => open(meta.forkedFrom!.room)}>fork</button>}
            <span className="spacer" />
            <button className="ghostbtn mono" onClick={pick} title={meta.workspace}><IconFolder />{short(meta.workspace)}</button>
            <RoomMenu id={id} meta={meta} canReplay={events.length > 1} replay={() => setReplay(0)} open={open} say={say} />
            <button className={`iconbtn${panel ? ' on' : ''}`} onClick={togglePanel} aria-label="Room panel" aria-pressed={panel} title="Room panel"><IconPanel /></button>
          </header>
        )}
        {replay !== null && (
          <div className="replaybar">
            <span className="dot" />Replaying<code>{Math.min(replay, events.length)} / {events.length}</code>
            <span className="spacer" />
            <button className="btn small quiet" onClick={() => setReplay(null)}>Stop</button>
          </div>
        )}
        <A2UIProvider roomId={id} disabled={replay !== null} onAgentMessage={(msg) => actions.ask(msg)} say={say}>
          <Transcript key={id} events={shown} live={replay === null ? live : null} agents={agents} actions={actions} focus={focus} empty={!events.length} onQuote={addQuote} />
        </A2UIProvider>
        <div className="dock">
          <Composer
            crew={meta.crew} setCrew={(c) => desk.call('room:crew', id, c)} onSend={send} access={access} setAccess={setAccess}
            busy={busy} onStop={stop} arena={compact ? false : arena} setArena={compact ? undefined : setArena} draft={draft}
            quotes={quotes} onRemoveQuote={(i) => setQuotes((q) => q.filter((_, idx) => idx !== i))} onClearQuotes={() => setQuotes([])}
            pack={meta.pack} folder={meta.workspace} compact={compact}
            placeholder={compact ? 'Ask Worker to edit anything...' : meta.crew.length > 1 ? 'Message the room. @ to address one agent, ! to run a command.' : 'Message the room. Start with ! to run a command.'}
          />
        </div>
      </section>
      {hasFilePane ? (
        <FilePane
          roomId={id}
          workspace={meta.workspace}
          tabs={openTabs}
          activePath={activeFile}
          onSelect={setActiveFile}
          onCloseTab={closeFileTab}
          onClosePane={closeFilePane}
          expanded={fileExpanded}
          onToggleExpand={() => setFileExpanded((v) => !v)}
        />
      ) : panel && <Panel meta={meta} events={events} live={live} agents={agents} say={say} />}
      {review && (
        <Changes room={id} event={review} title={reviewed?.kind === 'you' ? reviewed.text.split('\n')[0].slice(0, 80) : 'this message'}
          close={() => setReview(null)} rewind={() => actions.rewind({ event: review })} />
      )}
      {undoTarget && (
        <ConfirmUndoModal
          files={undoFiles}
          loading={undoLoading}
          revertFiles={undoRevert}
          setRevertFiles={setUndoRevert}
          busy={undoing}
          onCancel={() => !undoing && setUndoTarget(null)}
          onConfirm={() => void runUndo()}
        />
      )}
    </div>
    </FileViewerProvider>
    </WorkspaceCtx.Provider>
  )
}

function Title({ name, rename }: { name: string; rename: (n: string) => void }) {
  const [editing, setEditing] = useState(false)
  // The room menu's Rename opens the same inline field as a double click.
  useEffect(() => { const on = () => setEditing(true); addEventListener('hs:rename', on); return () => removeEventListener('hs:rename', on) }, [])
  const [value, setValue] = useState(name)
  useEffect(() => setValue(name), [name])
  // Enter or Esc unmounts the field, and the blur that follows must not save a second time.
  const closed = useRef(false)
  useEffect(() => { if (editing) closed.current = false }, [editing])
  if (!editing) return <h1 onDoubleClick={() => setEditing(true)} title="Double click to rename">{name}</h1>
  const done = (save: boolean) => {
    if (closed.current) return
    closed.current = true
    if (save && value.trim() && value.trim() !== name) rename(value.trim())
    setValue(name)
    setEditing(false)
  }
  return (
    <input className="titleedit" autoFocus value={value} onChange={(e) => setValue(e.target.value)} onBlur={() => done(true)}
      onKeyDown={(e) => { if (e.key === 'Enter') done(true); if (e.key === 'Escape') { e.preventDefault(); done(false) } }} />
  )
}

function RoomMenu({ id, meta, canReplay, replay, open, say }: { id: string; meta: RoomMeta; canReplay: boolean; replay: () => void; open: (r: string) => void; say: (t: string) => void }) {
  return (
    <Menu bare label="Room actions" button={<IconMore />} className="right">
      {(close) => (
        <>
          <button className="item" disabled={!canReplay} onClick={() => { replay(); close() }}>
            <span className="grow"><b>Replay</b><span>Watch the room happen again, faster</span></span>
          </button>
          <button className="item" onClick={async () => {
            close()
            try {
              const s = await desk.call('room:skill', id)
              say(s ? `Saved “${s.name}” as a skill. Type / in any composer to use it.` : 'Nothing to learn from yet')
            } catch (e) {
              say(reason(e))
            }
          }}>
            <span className="grow"><b>Save as skill</b><span>Keep the brief and the steps that worked</span></span>
          </button>
          <button className="item" onClick={async () => {
            close()
            try {
              const c = await desk.call('room:fork', id, '')
              if (c) open(c.id)
            } catch (e) {
              say(reason(e))
            }
          }}>
            <span className="grow"><b>Fork room</b><span>Try another direction, keep this one as it is</span></span>
          </button>
          <button className="item" onClick={() => { close(); dispatchEvent(new Event('hs:rename')) }}>
            <span className="grow"><b>Rename</b><span>{meta.name}</span></span>
          </button>
          <button className="item" onClick={() => { desk.call('room:mark', id, { pinned: !meta.pinned }); close(); say(meta.pinned ? 'Unpinned' : 'Pinned to the top of your rooms') }}>
            <span className="grow"><b>{meta.pinned ? 'Unpin' : 'Pin to top'}</b><span>Keep it above the rest of your rooms</span></span>
            {meta.pinned && <i className="check" />}
          </button>
          <button className="item" onClick={() => { desk.call('room:mark', id, { archived: !meta.archived }); close(); say(meta.archived ? 'Back in your rooms' : 'Archived. Find it under Archived in the sidebar.') }}>
            <span className="grow"><b>{meta.archived ? 'Unarchive' : 'Archive'}</b><span>{meta.archived ? 'Bring it back to your rooms' : 'Out of the list, nothing deleted'}</span></span>
          </button>
          <button className="item" onClick={() => {
            close()
            void desk.call('reveal', meta.workspace)
              .then((res) => { if (res === 'missing') say('Folder could not be found') })
              .catch((e) => say(reason(e)))
          }}>
            <span className="grow"><b>Open folder</b><span>{short(meta.workspace)}</span></span>
          </button>
          <div className="sep" />
          <button className="item" onClick={async () => {
            close()
            try {
              if (await desk.call('room:export', id, 'html')) say('Replay saved. Open it in any browser and press Play.')
            } catch (e) {
              say(reason(e))
            }
          }}>
            <span className="grow"><b>Export replay</b><span>One HTML file that plays the room back</span></span>
          </button>
          <div className="sep" />
          <Sure className="item danger" act={() => { close(); void desk.call('room:remove', id).catch((e) => say(reason(e))) }}>
            {(sure) => <span className="grow"><b>{sure ? 'Click again to delete' : 'Delete room'}</b><span>The folder and its files stay where they are</span></span>}
          </Sure>
        </>
      )}
    </Menu>
  )
}

// The saved event a live row turns into when its turn ends.
const replaces = (e: Event, t: LiveTurn) => e.at >= t.started && (e.kind === 'say' ? e.who === t.who : e.kind === 'hands' ? e.to === t.who : e.kind === 'image' && !!t.image && e.by === t.who)

// The transcript is a timeline. Agent turns hang off a thin thread in the gutter so a chain of
// handoffs reads as one piece of work; your messages sit on the right and break the thread.
function Transcript({ events, live, agents, actions, focus, empty, onQuote }: { events: Event[]; live: Live | null; agents: AgentInfo[]; actions: Actions; focus?: string; empty: boolean; onQuote?: (q: QuoteRef) => void }) {
  const box = useRef<HTMLDivElement>(null)
  const [quotePop, setQuotePop] = useState<{ x: number; y: number; quote: QuoteRef } | null>(null)

  useEffect(() => {
    if (!onQuote) return
    const readSelection = (): { x: number; y: number; quote: QuoteRef } | null => {
      const sel = window.getSelection()
      if (!sel || sel.isCollapsed || !sel.rangeCount) return null
      const text = sel.toString().trim()
      if (!text) return null
      const root = box.current
      const range = sel.getRangeAt(0)
      const anchorEl = range.commonAncestorContainer.nodeType === 1
        ? (range.commonAncestorContainer as HTMLElement)
        : range.commonAncestorContainer.parentElement
      if (!root || !anchorEl || !root.contains(anchorEl)) return null
      const msgEl = anchorEl.closest<HTMLElement>('[data-from]')
      const from = (msgEl?.dataset.from === 'user' ? 'user' : 'assistant') as 'assistant' | 'user'
      const who = msgEl?.dataset.who || undefined
      const rect = range.getBoundingClientRect()
      if (!rect.width && !rect.height) return null
      const x = Math.min(Math.max(76, rect.right), window.innerWidth - 90)
      const y = Math.min(rect.bottom + 8, window.innerHeight - 44)
      return { x, y, quote: { text: text.slice(0, 4000), from, who } }
    }
    const update = () => setQuotePop(readSelection())
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'l') {
        const cur = readSelection()
        if (!cur) return
        e.preventDefault()
        onQuote(cur.quote)
        window.getSelection()?.removeAllRanges()
        setQuotePop(null)
      }
    }
    document.addEventListener('selectionchange', update)
    document.addEventListener('mouseup', update)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('selectionchange', update)
      document.removeEventListener('mouseup', update)
      document.removeEventListener('keydown', onKey)
    }
  }, [onQuote])
  const stick = useRef(true)
  const size = events.length + (live ? live.turns.reduce((n, t) => n + t.text.length + t.acts.length, 0) + live.runs.reduce((n, r) => n + r.out.length + r.state.length, 0) : 0)
  // Opening a room lands at the bottom at once. After that the view eases after new content
  // instead of jumping to it, for as long as you stay at the bottom.
  const opened = useRef(false)
  // Where the follower last put the view, so its own scrolls are not read as the reader's.
  const ours = useRef(-1)
  const lastTop = useRef(0)
  useLayoutEffect(() => {
    const el = box.current
    if (!el || !stick.current) return
    if (!opened.current) { el.scrollTop = el.scrollHeight; ours.current = el.scrollTop; opened.current = events.length > 0; return }
  }, [size])
  const working = !!live?.turns.length || !!live?.runs.length
  useEffect(() => {
    let raf = 0
    const follow = () => {
      const el = box.current
      if (el && stick.current) {
        const gap = el.scrollHeight - el.clientHeight - el.scrollTop
        if (gap > 0.5) {
          el.scrollTop += Math.max(1, gap * 0.16)
          ours.current = el.scrollTop
          raf = requestAnimationFrame(follow)
          return
        }
      }
      if (raf) cancelAnimationFrame(raf)
      raf = 0
    }
    raf = requestAnimationFrame(follow)
    const stop = working
      ? null
      : setTimeout(() => {
          if (raf) cancelAnimationFrame(raf)
          raf = 0
        }, 1500)
    return () => {
      if (raf) cancelAnimationFrame(raf)
      if (stop) clearTimeout(stop)
    }
  }, [working, size])
  // A turn that finishes swaps its live row for the saved event. The swap must not play the
  // arrival again, so events that replace a live row are marked settled and never animate in.
  const settled = useRef(new Set<string>())
  // When a live row becomes its saved event the column can come out a few pixels shorter, which
  // would pull the view up. While a turn is live the column keeps the tallest height it has
  // reached, and holds it through the swap. It lets go when the next turn starts, when the width
  // changes and text reflows, and when a rewind or a fork removes events.
  const column = useRef<HTMLDivElement>(null)
  const tallest = useRef({ h: 0, n: 0, w: 0 })
  const holding = useRef(working)
  holding.current = working
  const release = () => { tallest.current.h = 0; if (column.current) column.current.style.minHeight = '' }
  useEffect(() => {
    const el = column.current
    if (!el) return
    const ro = new ResizeObserver(() => {
      if (el.offsetWidth !== tallest.current.w) { tallest.current.w = el.offsetWidth; release() }
      if (!holding.current) return
      const h = el.offsetHeight
      if (h > tallest.current.h) { tallest.current.h = h; el.style.minHeight = `${h}px` }
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  useLayoutEffect(() => { release() }, [working])
  useLayoutEffect(() => {
    if (events.length < tallest.current.n) release()
    tallest.current.n = events.length
  }, [events.length])
  const seen = useRef(new Map<string, LiveTurn>())
  for (const t of live?.turns ?? []) seen.current.set(t.id, t)
  useEffect(() => {
    if (!focus) return
    const el = box.current?.querySelector(`[data-id="${focus}"]`)
    if (!el) return
    stick.current = false
    el.scrollIntoView({ block: 'center', behavior: 'smooth' })
    el.classList.add('flash')
    setTimeout(() => el.classList.remove('flash'), 1600)
  }, [focus, events.length > 0])

  const chosen = useMemo(() => new Map(events.flatMap((e) => (e.kind === 'chose' ? [[e.ref, e.label] as const] : []))), [events])
  const picks = useMemo(() => new Map(events.flatMap((e) => (e.kind === 'pick' ? [[e.arena, e.who] as const] : []))), [events])
  const priors = useMemo(() => plansBefore(events), [events])
  const current = useMemo(() => plan(events), [events])
  const arenas = new Set<string>()
  const rows: ReactNode[] = []
  let last = ''
  for (const e of events) {
    if (e.kind === 'say' && e.arena) {
      if (arenas.has(e.arena)) continue
      arenas.add(e.arena)
      const done = events.filter((x): x is Say => x.kind === 'say' && x.arena === e.arena)
      const going = live?.turns.filter((t) => t.arena === e.arena) ?? []
      rows.push(<Arena key={e.id} id={e.arena} done={done} going={going} picked={picks.get(e.arena)} agents={agents} pick={actions.pick} />)
      last = ''
      continue
    }
    if (e.kind === 'run' && e.who !== 'you') continue
    const speaker = e.kind === 'say' ? e.who : e.kind
    if (!settled.current.has(e.id) && [...seen.current.values()].some((t) => replaces(e, t))) settled.current.add(e.id)
    rows.push(<Settled.Provider key={e.id} value={settled.current.has(e.id)}><Row e={e} grouped={e.kind === 'say' && last === speaker} agents={agents} actions={actions} chosen={chosen} prior={priors.get(e.id)} /></Settled.Provider>)
    last = speaker
  }
  const landed = (t: LiveTurn) => events.some((e) => replaces(e, t))
  for (const t of live?.turns ?? []) {
    if (landed(t)) continue
    if (t.arena) {
      if (!arenas.has(t.arena)) { arenas.add(t.arena); rows.push(<Arena key={t.id} id={t.arena} done={[]} going={live!.turns.filter((x) => x.arena === t.arena)} agents={agents} pick={actions.pick} />) }
      continue
    }
    const helper = live!.turns.find((x) => x.from === t.who && x.id !== t.id)
    rows.push(<LiveRow key={t.id} t={t} agents={agents} doing={live!.active === t.who ? live!.doing : ''} grouped={t.kind === 'say' && last === t.who} helper={helper && agentOf(helper.who, agents)} prior={current} />)
    last = t.who
  }
  // Show user !commands and approval prompts inline; quiet background agent runs stay in Working / Acts.
  const first = live?.runs.find((r) => r.state === 'asking')?.id
  for (const r of live?.runs ?? []) {
    if (r.who !== 'you' && r.state !== 'asking') continue
    rows.push(<Ev key={r.id} mark={null} className="evrun"><RunBlock run={r} answer={actions.answer} kill={actions.kill} keys={r.id === first} /></Ev>)
  }

  return (
    <div className="transcript" ref={box}
      onScroll={(e) => {
        // Following stops on any move up the reader makes, by wheel, scrollbar, keys or j and k,
        // and starts again once they come back within reach of the bottom.
        const el = e.currentTarget
        const top = el.scrollTop
        const up = top < lastTop.current - 0.5
        lastTop.current = top
        if (Math.abs(top - ours.current) < 1) return
        const gap = el.scrollHeight - el.clientHeight - top
        stick.current = gap < 2 || (!up && gap < 80)
      }}>
      <div className="column" ref={column}>
        {empty && !live?.turns.length && <div className="roomempty">Nothing here yet. Say what you need and the crew takes it from there.</div>}
        {rows}
        <div className="tail" />
      </div>
      {quotePop && onQuote && createPortal(
        <div
          className="quote-pop"
          style={{ left: quotePop.x, top: quotePop.y }}
          onMouseDown={(e) => {
            e.preventDefault()
            onQuote(quotePop.quote)
            window.getSelection()?.removeAllRanges()
            setQuotePop(null)
          }}
        >
          <span>Quote</span>
          <kbd>Ctrl+L</kbd>
        </div>,
        document.body,
      )}
    </div>
  )
}

const Settled = createContext(false)

function Ev({ mark, grouped = false, className = '', id, from, who, children }: { mark: ReactNode; grouped?: boolean; className?: string; id?: string; from?: 'assistant' | 'user'; who?: string; children: ReactNode }) {
  const settled = useContext(Settled)
  return (
    <div className={`ev ${className}${grouped ? ' grouped' : ''}${settled ? ' settled' : ''}`} data-id={id} data-from={from} data-who={who}>
      <div className="gut">{!grouped && mark}</div>
      <div className="evbody">{children}</div>
    </div>
  )
}

function wallText(e: Extract<Event, { kind: 'wall' }>, agents: AgentInfo[]) {
  const from = agentOf(e.from, agents).short
  const isMidTurn = /stalled|mid-response|timeout|timed out|aborted/i.test(e.reason)
  const why = /^(is |hit )/.test(e.reason) ? `${from} ${e.reason}` : isMidTurn ? `${from} stopped: ${e.reason}` : `${from} could not start: ${e.reason}`
  const next = e.to ? `${agentOf(e.to, agents).short} took over with the same memory.` : ''
  return `${why}. ${next}${e.until && e.until > Date.now() ? ` Back at ${clock(e.until)}.` : ''}`
}

function Row({ e, grouped, agents, actions, chosen, prior }: { e: Event; grouped: boolean; agents: AgentInfo[]; actions: Actions; chosen: Map<string, string>; prior?: Step[] }) {
  switch (e.kind) {
    case 'you': {
      const hasInlineQuotes = Boolean(e.quotes && e.quotes.length > 0 && /@\[Quote \d+\]/.test(e.text))
      return (
        <div className="mine" data-id={e.id} data-from="user">
          {e.to && <span className="to">to {e.to.map((w) => agentOf(w, agents).short).join(', ')}</span>}
          {e.arena && <span className="to"><IconSplit />side by side</span>}
          <div className="bubble">
            {hasInlineQuotes && e.quotes ? (
              <div className="mine-inline-text" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', wordBreak: 'break-word', lineHeight: 1.55 }}>
                {e.text.split(/(@\[Quote \d+\])/g).map((part, idx) => {
                  const m = part.match(/^@\[Quote (\d+)\]$/)
                  if (m) {
                    const q = e.quotes![Number(m[1]) - 1]
                    if (q) {
                      return (
                        <span key={idx} className="inline-quote-chip" title={q.who ? `${q.who}: ${q.text}` : q.text}>
                          <span className="inline-quote-mark" aria-hidden="true">“</span>
                          <span className="inline-quote-txt">{q.text.replace(/\s+/g, ' ').trim()}</span>
                        </span>
                      )
                    }
                  }
                  return <span key={idx}>{part}</span>
                })}
              </div>
            ) : (
              <>
                {e.quotes && e.quotes.length > 0 && (
                  <div className="mine-quotes">
                    {e.quotes.map((q, idx) => (
                      <div key={`${idx}-${q.text.slice(0, 20)}`} className="mine-quote" title={q.text}>
                        <span className="quote-mark" aria-hidden="true">“</span>
                        <span className="mine-quote-text">{q.text.replace(/\s+/g, ' ').trim()}</span>
                      </div>
                    ))}
                  </div>
                )}
                <Rich text={e.text} />
              </>
            )}
            {e.files && <div className="attached">{e.files.map((f) => <span key={f} className="file" title={f}><Thumb path={f} /><span>{f.split(/[\\/]/).pop()}</span></span>)}</div>}
          </div>
          <MineBar e={e} actions={actions} />
        </div>
      )
    }
    case 'say': {
      const a = agentOf(e.who, agents)
      return (
        <Ev id={e.id} from="assistant" who={e.who} mark={<Mark seed={a.mark} size={16} />} grouped={grouped} className="turn">
          {!grouped && <div className="who"><b className="name">{a.short}</b><span className="when">{clock(e.at)}</span></div>}
          <TurnParts parts={e.parts} acts={e.acts} text={e.text} ms={e.ms} prior={prior} eventId={e.id} />
          {e.error && <div className={`err${e.error === 'Stopped' ? ' soft' : ''}`}>{e.error === 'Stopped' ? 'Stopped' : e.error}{e.error !== 'Stopped' && <button className="reportbtn" onClick={() => openReport({ context: `${a.short}: ${e.error}` })}>Report this</button>}</div>}
          {e.proof?.map((p) => (
            <div key={p.claim} className={`proof${p.ok ? '' : ' bad'}`}><i />{p.ok ? 'Proved' : 'Not proved'}: {p.claim}<span>{p.text.replace(/`/g, '')}</span></div>
          ))}
          <Tools e={e} actions={actions} />
        </Ev>
      )
    }
    case 'image': {
      const by = agentOf(e.by, agents)
      const receiver = e.for && e.for !== e.by ? agentOf(e.for, agents) : null
      return (
        <Ev id={e.id} mark={<Mark seed={by.mark} size={16} />} className="hands">
          <div className="handhead"><b className="name">{by.short}</b>{receiver ? <><span>made an image for</span><Mark seed={receiver.mark} size={12} /><span>{receiver.short}</span></> : <span>made an image</span>}<span className="when">{clock(e.at)}</span></div>
          <Picture path={e.path} prompt={e.prompt} size={e.size} />
        </Ev>
      )
    }
    case 'hands': {
      const from = agentOf(e.from, agents)
      const to = agentOf(e.to, agents)
      return (
        <Ev id={e.id} mark={<Mark seed={to.mark} size={16} />} className="hands">
          <div className="handhead">
            <b className="name">{to.short}</b><span>{e.via === 'tool' ? 'lent a hand to' : 'answered'}</span><Mark seed={from.mark} size={12} /><span>{from.short}</span>
            {e.via === 'tool' && <span className="tag" title={`${from.short} called ${to.short} through the room's tools and kept working with the answer`}>mid-turn</span>}
            <span className="when">{clock(e.at)}</span>
          </div>
          <div className="exchange">
            <p className="asked">{e.ask}</p>
            {e.parts?.length
              ? <TurnParts parts={e.parts} acts={e.acts} text={e.answer} ms={e.ms} prior={prior} eventId={e.id} />
              : (
                <>
                  <div className="got">{e.answer ? <Rich text={e.answer} prior={prior} eventId={e.id} /> : <span className="err">{e.error ?? 'No answer'}</span>}</div>
                  <Acts acts={e.acts} />
                </>
              )}
          </div>
          <Tools e={e} actions={actions} />
        </Ev>
      )
    }
    case 'wall':
      return (
        <Ev id={e.id} mark={<span className="gutdot" />} className="note">
          <span className="switch"><Mark seed={agentOf(e.from, agents).mark} size={12} /><i className="wire" />{e.to && <Mark seed={agentOf(e.to, agents).mark} size={12} />}</span>
          <span>{wallText(e, agents)}</span>
          {!/limit|turned off|budget/.test(e.reason) && <button className="reportbtn" onClick={() => openReport({ context: wallText(e, agents) })}>Report this</button>}
        </Ev>
      )
    case 'joined':
      return (
        <Ev id={e.id} mark={<span className="gutdot" />} className="note joinline">
          <span className="switch"><Mark seed={agentOf(e.by, agents).mark} size={12} /><i className="wire" /><Mark seed={agentOf(e.who, agents).mark} size={12} /></span>
          <span>{agentOf(e.by, agents).short} brought in {agentOf(e.who, agents).short}<span className="quiet">: {e.task}</span></span>
        </Ev>
      )
    case 'left':
      return (
        <Ev id={e.id} mark={<span className="gutdot" />} className="note joinline">
          <span className="switch"><Mark seed={agentOf(e.who, agents).mark} size={12} /></span>
          <span className="quiet">{agentOf(e.who, agents).short} stepped out</span>
        </Ev>
      )
    case 'decide': {
      const c = chosen.get(e.id)
      return (
        <Ev id={e.id} mark={<span className={`gutdot${c ? '' : ' warn'}`} />} className="decision">
          <div className={`decide${c ? ' settled' : ''}`}>
            <span className="needs">{c ? `You chose: ${c}` : 'Needs you'}</span>
            <p>{e.text}</p>
            {!c && <div className="row">{e.options.map((o, i) => (
              <button key={o.label} className={`btn small${i ? ' quiet' : ''}`} onClick={() => actions.decide(e.id, i)}>{o.label}</button>
            ))}</div>}
          </div>
        </Ev>
      )
    }
    case 'run':
      return (
        <Ev id={e.id} mark={null} className="evrun">
          <RunBlock run={{ ...e, state: e.code === null ? 'denied' : 'done' }} />
        </Ev>
      )
    case 'pick':
      return <Ev id={e.id} mark={<span className="gutdot" />} className="note"><span>You kept {agentOf(e.who, agents).short}’s answer. It is in the room’s memory as a decision.</span></Ev>
    case 'note':
      return (
        <Ev id={e.id} mark={<span className={`gutdot${e.tone === 'bad' ? ' bad' : e.tone === 'warn' ? ' warn' : ''}`} />} className={`note${e.tone ? ' ' + e.tone : ''}`}>
          <span><Rich text={e.text} /></span>
          {e.undo && <button className="btn small quiet" onClick={() => actions.rewind({ ref: e.undo })}>Undo</button>}
        </Ev>
      )
    case 'crew':
      return (
        <Ev id={e.id} mark={<span className="gutdot" />} className="note">
          <span className="stack">{e.crew.map((w) => <span key={w}><Mark seed={agentOf(w, agents).mark} size={12} /></span>)}</span>
          <span>Crew is now {e.crew.map((w) => agentOf(w, agents).short).join(', ')}</span>
        </Ev>
      )
    default:
      return null
  }
}

function LiveRow({ t, agents, doing, grouped, helper, prior }: { t: LiveTurn; agents: AgentInfo[]; doing: string; grouped: boolean; helper?: AgentInfo; prior?: Step[] }) {
  const a = agentOf(t.who, agents)
  // A line that hands work to a crewmate becomes its own handoff block when the
  // turn ends, so it is never typed out here first.
  const said = t.kind === 'say' ? t.text.replace(/(^|\n)@[\w.-]+:[^\n]*(?=\n|$)/g, '').replace(/(^|\n)@[\w.-]*:?[^\n]*$/, '').trimEnd() : t.text
  const shown = useSmooth(said)
  const quiet = !said.trim()
  const working = <Working t={t} a={a} fallback={doing} waiting={helper} />
  if (t.image) {
    const from = agentOf(t.from ?? '', agents)
    return (
      <Ev mark={<Mark seed={a.mark} size={16} active />} className="hands live">
        <div className="handhead"><b className="name">{a.short}</b><span>is drawing an image for</span><Mark seed={from.mark} size={12} /><span>{from.short}</span></div>
        <Developing t={t} a={a} />
      </Ev>
    )
  }
  if (t.kind === 'hands') {
    const from = agentOf(t.from ?? '', agents)
    return (
      <Ev mark={<Mark seed={a.mark} size={16} active />} className="hands live">
        <div className="handhead"><b className="name">{from.short}</b><span>asked</span><Mark seed={a.mark} size={12} /><b className="name">{a.short}</b></div>
        <div className="exchange">
          <p className="asked">{t.ask}</p>
          {!quiet && <div className="got"><Rich text={shown} caret prior={prior} /></div>}
          <Acts acts={t.acts} live />
          {quiet && working}
        </div>
      </Ev>
    )
  }
  return (
    <Ev mark={<Mark seed={a.mark} size={16} active />} grouped={grouped} className="turn live">
      {!grouped && <div className="who"><b className="name">{a.short}</b></div>}
      {t.parts?.length
        ? <TurnParts parts={t.parts} acts={t.acts} text={said} live started={t.started} prior={prior} />
        : (
          <>
            <Acts acts={t.acts} live started={t.started} />
            {!quiet && <Rich text={shown} caret prior={prior} />}
          </>
        )}
      {(quiet || !!t.now) && working}
    </Ev>
  )
}

// Text as it streams in, let out at an even reading pace. Agents send words in bursts; shown
// as they come, the line stutters. This keeps a steady speed and only hurries when far behind,
// so it never trails the agent by more than a moment.
function useSmooth(text: string) {
  const target = useRef(text)
  target.current = text
  const [n, setN] = useState(0)
  const shown = useRef(0)
  const committed = useRef(0)
  const timer = useRef<ReturnType<typeof setTimeout> | 0>(0)
  const raf = useRef(0)

  useEffect(() => {
    return () => {
      if (timer.current) { clearTimeout(timer.current); timer.current = 0 }
      if (raf.current) { cancelAnimationFrame(raf.current); raf.current = 0 }
    }
  }, [])

  useEffect(() => {
    if (shown.current > target.current.length) {
      shown.current = target.current.length
      committed.current = shown.current
      setN(shown.current)
    }
    if (shown.current >= target.current.length) {
      if (timer.current) { clearTimeout(timer.current); timer.current = 0 }
      if (raf.current) { cancelAnimationFrame(raf.current); raf.current = 0 }
      return
    }
    if (raf.current || timer.current) return

    let last = performance.now()
    const tick = (now: number) => {
      raf.current = 0
      const dt = Math.min(80, now - last)
      last = now
      const left = target.current.length - shown.current
      if (left > 0) {
        shown.current = Math.min(target.current.length, shown.current + Math.max(70, left * 4.5) * dt / 1000)
        const next = Math.floor(shown.current)
        if (next !== committed.current) {
          committed.current = next
          setN(next)
        }
        if (shown.current < target.current.length) {
          timer.current = setTimeout(() => { timer.current = 0; raf.current = requestAnimationFrame(tick) }, 42)
        }
      }
    }
    raf.current = requestAnimationFrame(tick)
  }, [text])

  return n >= text.length ? text : text.slice(0, n)
}

// Seconds since a live turn started, ticking while it runs.
const formatElapsed = (since: number) => {
  const s = Math.max(0, Math.floor((Date.now() - since) / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}
function useElapsed(since: number) {
  const [label, setLabel] = useState(() => formatElapsed(since))
  useEffect(() => {
    setLabel(formatElapsed(since))
    const t = setInterval(() => setLabel(formatElapsed(since)), 500)
    return () => clearInterval(t)
  }, [since])
  return label
}

// What an agent is doing right now, in words: the verb, the command or tool, and how long it
// has taken so far.
function Working({ t, a, fallback, waiting }: { t: LiveTurn; a: AgentInfo; fallback: string; waiting?: AgentInfo }) {
  const elapsed = useElapsed(t.started)
  // Mid-turn help: the crewmate's own row below shows the work, this line says who has it.
  if (waiting) return <div className="workline"><Loader size={10} /><span className="shimmer">Waiting for {waiting.short}</span><time>{elapsed}</time></div>
  const search = t.now ? searchOf(t.now) : null
  if (search) return <SearchLive search={search} elapsed={elapsed} />
  const step = t.now ? stepOf(t.now) : null
  return (
    <div className="workline">
      <Loader size={10} />
      {step ? <><span className="shimmer">{step.verb}</span>{step.text && <code>{step.text}</code>}</> : <span className="shimmer">{fallback.startsWith(a.short + ' ') ? fallback : `${a.short} is thinking`}</span>}
      <time>{elapsed}</time>
    </div>
  )
}

// While the search runs: where it looks, for what, and a field of dots with light moving across
// it, the same field an image develops on.
function SearchLive({ search, elapsed }: { search: Search; elapsed: string }) {
  return (
    <div className="xsearch live">
      <header>
        <SourceIcon search={search} />
        <span className="shimmer">Searching {search.source}</span>{search.query && <><span>for</span><span className="query">“{search.query}”</span></>}
        <span className="meta">{[...search.filters, elapsed].join(' · ')}</span>
      </header>
      <div className="dotfield" aria-hidden><i className="dots" /><i className="dots lit" /></div>
    </div>
  )
}

const SourceIcon = ({ search }: { search: Search }) => <span className="src">{search.source === 'X' ? <IconX /> : <IconGlobe />}</span>

// What a search found, read from the command's own output: one line per post as
// "@handle · text · likes", with the total on the first line.
type Post = { handle: string; text: string; likes: string }
function postsOf(out = ''): { total?: string; posts: Post[] } {
  const lines = out.split('\n').map((l) => l.trim()).filter(Boolean)
  const posts = lines.map((l) => l.match(/^@(\S+)\s+·\s+(.+?)\s+·\s+([\d.,]+k?)$/)).filter((m): m is RegExpMatchArray => !!m).map((m) => ({ handle: m[1], text: m[2], likes: m[3] }))
  const total = lines.find((l) => /^\d[\d,]*\s+(posts|results)$/.test(l))
  return { total, posts }
}

// A face for a handle that has none here: a mirrored five by five pattern from the handle itself,
// so the same person always looks the same.
function Ident({ seed }: { seed: string }) {
  let h = 2166136261
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619)
  const cells: ReactNode[] = []
  for (let y = 0; y < 5; y++) for (let x = 0; x < 3; x++) {
    if (!((h >>> (y * 3 + x)) & 1)) continue
    cells.push(<rect key={`${x}${y}`} x={x * 4 + 2} y={y * 4 + 2} width="3.4" height="3.4" rx=".6" />)
    if (x < 2) cells.push(<rect key={`m${x}${y}`} x={(4 - x) * 4 + 2} y={y * 4 + 2} width="3.4" height="3.4" rx=".6" />)
  }
  return <svg className="ident" viewBox="0 0 24 24" aria-hidden>{cells}</svg>
}

function Sources({ search, out }: { search: Search; out?: string }) {
  const { total, posts } = postsOf(out)
  const shown = posts.slice(0, 4)
  return (
    <div className="xsearch done">
      <header>
        <SourceIcon search={search} />
        <b>Searched {search.source}</b>{search.query && <><span>for</span><span className="query">“{search.query}”</span></>}
        {search.filters.length > 0 && <span className="meta">{search.filters.join(' · ')}</span>}
      </header>
      {shown.length > 0 && <div className="posts">
        {shown.map((p, i) => (
          <article key={p.handle + i} className="post" style={{ '--i': i } as CSSProperties}>
            <div className="by"><Ident seed={p.handle} /><b>@{p.handle}</b><small><IconHeart />{p.likes}</small></div>
            <p>{p.text}</p>
          </article>
        ))}
      </div>}
      {total && shown.length > 0 && <footer>Top {shown.length} of {total}</footer>}
    </div>
  )
}


const IconHeart = () => <svg width="11" height="11" viewBox="0 0 24 24" aria-hidden><path fill="currentColor" d="M12 21s-7.5-4.6-9.6-9.3C.9 8.2 3 4.5 6.7 4.5c2.1 0 3.6 1.1 4.4 2.5h1.8c.8-1.4 2.3-2.5 4.4-2.5 3.7 0 5.8 3.7 4.3 7.2C19.5 16.4 12 21 12 21z" /></svg>

// An image on its way, at the size it will arrive. Light passes over a field of dots until the
// picture lands in the same place.
function Developing({ t, a }: { t: LiveTurn; a: AgentInfo }) {
  const elapsed = useElapsed(t.started)
  const [w, h] = (t.size?.match(/^(\d+)x(\d+)$/)?.slice(1).map(Number)) ?? [1024, 1024]
  return (
    <figure className="developing" style={{ '--ar': `${w} / ${h}` } as CSSProperties}>
      <div className="canvas" role="img" aria-label={`${a.short} is drawing an image`}>
        <i className="dots" /><i className="dots lit" />
      </div>
      <figcaption><span>Generating image</span><small>{w} × {h} · {elapsed}</small></figcaption>
    </figure>
  )
}

function cleanPicPrompt(raw: string): string {
  const s = raw.trim()
  if (!/^(?:The conversation so far|Since your last turn|You were just brought in)/i.test(s)) return s
  const brief = s.match(/## Brief\s*\n+([\s\S]*?)(?:\n+---|\n+You are up|$)/i)?.[1]?.trim()
  if (brief) return brief
  const person = [...s.matchAll(/(?:^|\n)Person:\s*(.+)/gi)].pop()?.[1]?.trim()
  return person || s
}

function Picture({ path, prompt, size }: { path: string; prompt: string; size?: string }) {
  // Known size: the frame takes its final shape before the file has loaded, so nothing moves.
  const asked = size?.match(/^(\d+)x(\d+)$/)?.slice(1).join(' / ')
  // The file has the last word: a provider can return a slightly different shape than asked.
  const [real, setReal] = useState<string | null>(null)
  const ratio = real ?? asked
  const [src, setSrc] = useState<string | null>(null)
  const [missing, setMissing] = useState(false)
  const [showPrompt, setShowPrompt] = useState(false)
  useEffect(() => {
    let alive = true
    desk.call('file:image', path)
      .then((url: string | null) => { if (!alive) return; if (url) setSrc(url); else setMissing(true) })
      .catch(() => { if (alive) setMissing(true) })
    return () => { alive = false }
  }, [path])
  const trimmedPrompt = cleanPicPrompt(prompt)
  return (
    <figure className="picture">
      <button className={`frame${src ? ' loaded' : ''}${ratio ? ' sized' : ''}`} style={ratio ? { aspectRatio: ratio } : undefined} onClick={() => desk.call('reveal', path)} title="Open">
        {src ? <img src={src} alt={prompt} onLoad={(e) => setReal(`${e.currentTarget.naturalWidth} / ${e.currentTarget.naturalHeight}`)} /> : missing ? <span className="err soft">The file is no longer there</span> : <Loader size={12} />}
      </button>
      <figcaption>
        <div className="picmeta">
          <code>{short(path)}</code>
          {trimmedPrompt && (
            <button type="button" className="picpromptbtn" aria-expanded={showPrompt} onClick={() => setShowPrompt((v) => !v)}>
              {showPrompt ? 'Hide prompt' : 'Prompt'}
            </button>
          )}
        </div>
        {showPrompt && trimmedPrompt && <span className="picprompt">{trimmedPrompt}</span>}
      </figcaption>
    </figure>
  )
}

const toolName = (name: string) => name.replace(/^mcp__sunless__|^sunless\./, '').replace(/_/g, ' ')

function fmtWorked(ms: number): string {
  const secs = Math.max(1, Math.round(ms / 1000))
  if (secs < 60) return `${secs}s`
  const mins = Math.floor(secs / 60)
  const rem = secs % 60
  return rem > 0 && mins < 10 ? `${mins}m ${rem}s` : `${mins}m`
}

function actLabel(a: Act): { verb: string; code: string; tail: string; bad: boolean } {
  if (a.t === 'cmd') return { verb: 'Ran', code: a.command, tail: a.exit === null ? 'stopped' : a.exit === 0 ? '' : `exit ${a.exit}`, bad: a.exit !== 0 }
  if (a.t === 'edit') {
    const verb = a.change === 'add' || a.change === 'write' ? 'Wrote' : a.change === 'delete' ? 'Deleted' : 'Edited'
    return { verb, code: a.path, tail: '', bad: false }
  }
  if (a.t === 'thought') {
    const secs = Math.max(1, Math.round((a.ms ?? 1000) / 1000))
    return { verb: `Thought for ${secs}s`, code: '', tail: '', bad: false }
  }
  if (a.t === 'agent') return { verb: 'Subagent', code: a.task, tail: a.state, bad: a.state === 'failed' }

  const n = toolName(a.name).toLowerCase()
  const det = a.detail || ''
  const bad = a.ok === false
  if (n === 'vault read' || n === 'read file') return { verb: 'Analyzed', code: det, tail: bad ? 'failed' : '', bad }
  if (n === 'vault write' || n === 'write file') return { verb: 'Wrote', code: det, tail: bad ? 'failed' : '', bad }
  if (n === 'vault move' || n === 'vault move batch') return { verb: 'Moved', code: det, tail: bad ? 'failed' : '', bad }
  if (n === 'vault delete') return { verb: 'Deleted', code: det, tail: bad ? 'failed' : '', bad }
  if (n === 'vault list files') return { verb: 'Listed', code: det || 'vault files', tail: bad ? 'failed' : '', bad }
  if (n === 'vault search') return { verb: 'Searched vault', code: det, tail: bad ? 'failed' : '', bad }
  if (n === 'wiki fetch page') return { verb: 'Fetched wiki', code: det, tail: bad ? 'failed' : '', bad }
  if (n === 'wiki search') return { verb: 'Searched wiki', code: det, tail: bad ? 'failed' : '', bad }
  if (n === 'web search') return { verb: 'Searched', code: det, tail: bad ? 'failed' : '', bad }
  return { verb: toolName(a.name), code: det, tail: bad ? 'failed' : '', bad }
}

function summarizeTimeline(acts: Act[]): string {
  let read = 0
  let edited = 0
  let searched = 0
  let ran = 0
  let other = 0
  for (const a of acts) {
    if (a.t === 'thought') continue
    if (a.t === 'cmd') { ran++; continue }
    if (a.t === 'edit') { edited++; continue }
    if (a.t === 'tool') {
      const n = toolName(a.name).toLowerCase()
      if (/read|list|fetch/.test(n)) read++
      else if (/write|edit|move|delete/.test(n)) edited++
      else if (/search/.test(n)) searched++
      else other++
    }
  }
  const phrases: string[] = []
  if (read) phrases.push(read === 1 ? 'Explored file' : 'Explored files')
  if (ran) phrases.push(ran === 1 ? 'ran command' : 'ran commands')
  if (searched) phrases.push('searched web')
  if (edited) phrases.push(edited === 1 ? 'edited file' : 'edited files')
  if (!phrases.length && other) phrases.push(`${other} tool call${other > 1 ? 's' : ''}`)
  if (!phrases.length) phrases.push('Thought')
  const raw = phrases.join(', ')
  return raw.charAt(0).toUpperCase() + raw.slice(1)
}

function shortCwd(ws?: string): string {
  if (!ws) return '$'
  const clean = ws.replace(/[\\/]+$/, '')
  const homeMatch = clean.match(/^(?:\/home\/[^/]+|\/Users\/[^/]+|[A-Za-z]:\\Users\\[^\\]+)(.*)$/)
  const rest = homeMatch ? (homeMatch[1] || '').replace(/\\/g, '/').split('/').filter(Boolean) : clean.replace(/\\/g, '/').split('/').filter(Boolean)
  if (!rest.length) return homeMatch ? '~ $' : '/ $'
  const base = rest[rest.length - 1]
  if (homeMatch) return rest.length === 1 ? `~/${base} $` : `~/.../${base} $`
  return rest.length <= 2 ? `${rest.join('/')} $` : `.../${base} $`
}

function cmdSummary(cmd: string): string {
  const first = cmd.split('\n').find((l) => l.trim())?.trim() || cmd.trim()
  return first.length > 72 ? `${first.slice(0, 72)}…` : first
}

type ScrollFade = 'none' | 'top' | 'bottom' | 'both'

function useScrollFade<T extends HTMLElement>(active: boolean, dep?: unknown, stickBottom = false) {
  const ref = useRef<T | null>(null)
  const [fade, setFade] = useState<ScrollFade>('none')
  const pinnedRef = useRef(true)

  const measure = (el: T | null) => {
    if (!el) return
    const overflow = el.scrollHeight - el.clientHeight > 4
    if (!overflow) { setFade('none'); return }
    const hasTop = el.scrollTop > 4
    const hasBottom = el.scrollTop + el.clientHeight < el.scrollHeight - 4
    setFade(hasTop && hasBottom ? 'both' : hasTop ? 'top' : hasBottom ? 'bottom' : 'none')
  }

  useEffect(() => {
    if (!active) return
    const el = ref.current
    if (!el) return
    if (stickBottom && pinnedRef.current) el.scrollTop = el.scrollHeight
    measure(el)
    const raf = requestAnimationFrame(() => measure(ref.current))
    const ro = new ResizeObserver(() => measure(ref.current))
    ro.observe(el)
    return () => { cancelAnimationFrame(raf); ro.disconnect() }
  }, [active, dep, stickBottom])

  const onScroll = () => {
    const el = ref.current
    if (!el) return
    pinnedRef.current = el.scrollTop + el.clientHeight >= el.scrollHeight - 24
    measure(el)
  }

  return { ref, fade, onScroll }
}

function CmdActRow({ act, defaultOpen = false }: { act: Extract<Act, { t: 'cmd' }>; defaultOpen?: boolean }) {
  const workspace = useContext(WorkspaceCtx)
  const [expanded, setExpanded] = useState(defaultOpen)
  const bad = act.exit !== 0
  const status = act.exit === null ? 'stopped' : act.exit === 0 ? '' : `Exited with code ${act.exit}`
  const summary = cmdSummary(act.command)
  const out = act.out?.trim()
  const scroll = useScrollFade<HTMLDivElement>(expanded, `${act.command.length}:${act.out?.length ?? 0}`)
  return (
    <div className={`ag-cmd${expanded ? ' open' : ''}${bad ? ' bad' : ''}`}>
      <button
        type="button"
        className="ag-trigger ag-trigger-sub ag-cmd-trigger"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
      >
        <span className="ag-cmd-title">
          <span className="ag-cmd-verb">Ran</span>
          <span className="ag-cmd-sum">{summary}</span>
          {status && <span className={`ag-cmd-status${bad ? ' bad' : ''}`}>· {status}</span>}
        </span>
        <IconChevron />
      </button>
      <div className={`ag-collapse${expanded ? ' open' : ''}`} aria-hidden={!expanded}>
        <div className="ag-collapse-inner">
          <div ref={scroll.ref} onScroll={scroll.onScroll} data-fade={scroll.fade} className="ag-cmd-box ag-fade-scroll">
            <div className="ag-cmd-line">
              <span className="ag-cmd-cwd">{shortCwd(workspace)}</span>
              <pre className="ag-cmd-code">{act.command}</pre>
            </div>
            {out && <pre className={`ag-cmd-out${bad ? ' bad' : ''}`}>{act.out}</pre>}
          </div>
        </div>
      </div>
    </div>
  )
}

function ThoughtActRow({ text, ms }: { text: string; ms?: number }) {
  const [expanded, setExpanded] = useState(false)
  const secs = Math.max(1, Math.round((ms ?? 1000) / 1000))
  const scroll = useScrollFade<HTMLDivElement>(expanded, text.length)
  return (
    <div className={`ag-thought${expanded ? ' open' : ''}`}>
      <button
        type="button"
        className="ag-trigger ag-trigger-sub"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
      >
        <span>Thought for {secs}s</span>
        <IconChevron />
      </button>
      <div className={`ag-collapse${expanded ? ' open' : ''}`} aria-hidden={!expanded}>
        <div className="ag-collapse-inner">
          <div ref={scroll.ref} onScroll={scroll.onScroll} data-fade={scroll.fade} className="ag-thought-body ag-fade-scroll">{text}</div>
        </div>
      </div>
    </div>
  )
}

// 3-level collapsible work log:
// Level 1: "Worked for 4m ›" (or live "Working · 1m 12s ▾")
// Level 2: "Explored files, edited files, searched web ▾"
// Level 3: Clean unboxed timeline rows (Thought for Xs ›, Analyzed, Wrote, Moved, Searched...)
function TurnParts({
  parts,
  acts,
  text,
  ms,
  live = false,
  started,
  prior,
  eventId,
}: {
  parts?: TurnPart[]
  acts: Act[]
  text: string
  ms?: number
  live?: boolean
  started?: number
  prior?: Step[]
  eventId?: string
}) {
  if (!parts?.length) {
    return (
      <>
        <Acts acts={acts} live={live} ms={ms} started={started} />
        {text && <Rich text={text} caret={live} prior={prior} eventId={eventId} />}
      </>
    )
  }
  const subs = acts.filter((a): a is Extract<Act, { t: 'agent' }> => a.t === 'agent')
  const visibleParts = parts.filter((p) => (p.t === 'text' ? !!p.text.trim() : p.acts.length > 0))
  const actBlocks = visibleParts.filter((p) => p.t === 'acts').length
  const lastIdx = visibleParts.length - 1
  return (
    <>
      {subs.length > 0 && <Subagents list={subs} />}
      {visibleParts.map((p, i) => {
        const isLast = i === lastIdx
        if (p.t === 'acts') {
          return (
            <Acts
              key={`a${i}`}
              acts={p.acts}
              live={live && isLast}
              ms={!live && actBlocks === 1 ? ms : undefined}
              started={live && isLast ? started : undefined}
            />
          )
        }
        return (
          <Rich
            key={`t${i}`}
            text={p.text}
            caret={live && isLast}
            prior={prior}
            eventId={eventId ? `${eventId}:${i}` : undefined}
          />
        )
      })}
    </>
  )
}

function Acts({ acts, live = false, ms, started }: { acts: Act[]; live?: boolean; ms?: number; started?: number }) {
  const [outerOpen, setOuterOpen] = useState(live)
  const [innerOpen, setInnerOpen] = useState(true)
  const [now, setNow] = useState(() => Date.now())
  const wasLive = useRef(live)
  const listScroll = useScrollFade<HTMLDivElement>(outerOpen && innerOpen, acts.length, live)

  useEffect(() => {
    if (wasLive.current && !live) setOuterOpen(false)
    wasLive.current = live
  }, [live])

  useEffect(() => {
    if (!live || !started) return
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [live, started])

  if (!acts.length) return null

  const subs = acts.filter((a): a is Extract<Act, { t: 'agent' }> => a.t === 'agent')
  const postCards = acts.flatMap((a, i) => {
    if (a.t !== 'cmd' || !postsOf(a.out).posts.length) return []
    const q = searchOf(a.command)
    return q ? [<Sources key={`s${i}`} search={q} out={a.out} />] : []
  })
  const items = acts.filter((a) => a.t !== 'agent' && !(a.t === 'tool' && /make_image$/.test(a.name)))
  if (!items.length && !subs.length && !postCards.length) return null

  const totalThoughtMs = items.reduce((acc, a) => acc + (a.t === 'thought' ? (a.ms ?? 1000) : 0), 0)
  const elapsedMs = live && started ? Math.max(1000, now - started) : (ms ?? Math.max(1000, totalThoughtMs))
  const failed = items.filter((a) => actLabel(a).bad).length
  const summaryLine = summarizeTimeline(items)

  return (
    <>
      {subs.length > 0 && <Subagents list={subs} />}
      {postCards}
      {items.length > 0 && (
        <div className="ag-worklog">
          <button
            type="button"
            className="ag-trigger ag-trigger-main"
            onClick={() => setOuterOpen((v) => !v)}
            aria-expanded={outerOpen}
          >
            <span>{live ? `Working · ${fmtWorked(elapsedMs)}` : `Worked for ${fmtWorked(elapsedMs)}`}</span>
            {failed > 0 && <span className="ag-fail">· {failed} failed</span>}
            <IconChevron />
          </button>

          <div className={`ag-collapse${outerOpen ? ' open' : ''}`} aria-hidden={!outerOpen}>
            <div className="ag-collapse-inner">
              <div className="ag-group">
                <button
                  type="button"
                  className="ag-trigger ag-trigger-sub"
                  onClick={() => setInnerOpen((v) => !v)}
                  aria-expanded={innerOpen}
                >
                  <span>{summaryLine}</span>
                  <IconChevron />
                </button>

                <div className={`ag-collapse${innerOpen ? ' open' : ''}`} aria-hidden={!innerOpen}>
                  <div className="ag-collapse-inner">
                    <div ref={listScroll.ref} onScroll={listScroll.onScroll} data-fade={listScroll.fade} className="ag-items ag-fade-scroll">
                      {items.map((a, i) => {
                        if (a.t === 'thought') return <ThoughtActRow key={i} text={a.text} ms={a.ms} />
                        if (a.t === 'cmd') return <CmdActRow key={i} act={a} defaultOpen={live && i === items.length - 1} />
                        const l = actLabel(a)
                        const isFileAct = a.t === 'edit' || (a.t === 'tool' && /^(?:read_file|write_file|edit_file|vault_read|vault_write)$/i.test(toolName(a.name).replace(/ /g, '_')))
                        return (
                          <div key={i} className={`ag-row${l.bad ? ' bad' : ''}`}>
                            <span className="ag-verb">{l.verb}</span>
                            {l.code && (
                              isFileAct ? (
                                <FileChip path={l.code} title={l.code} />
                              ) : (
                                <span className="ag-code" title={l.code.length > 24 ? l.code : undefined}>
                                  {l.code}
                                </span>
                              )
                            )}
                            {l.tail && <span className="ag-tail">{l.tail}</span>}
                          </div>
                        )
                      })}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  )
}

// Subagents an agent started for parts of its work, one row each: what it was asked, which kind
// and model, what it is doing now, and how long it took. Rows keep their place as they finish.
type Sub = Extract<Act, { t: 'agent' }>
const took = (ms: number) => (ms < 60_000 ? `${Math.max(1, Math.round(ms / 1000))} s` : `${Math.floor(ms / 60_000)} min ${Math.round((ms % 60_000) / 1000)} s`)

function Subagents({ list }: { list: Sub[] }) {
  const running = list.filter((s) => s.state === 'running').length
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    if (!running) return
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [running])
  const failed = list.filter((s) => s.state === 'failed').length
  const longest = Math.max(...list.map((s) => s.ms ?? now - s.started))
  return (
    <div className={`subs${running ? ' live' : ''}`}>
      <header>
        <IconBranches />
        {running ? <span className="shimmer">{running === list.length ? `Running ${list.length} subagent${list.length > 1 ? 's' : ''}` : `${running} of ${list.length} subagents running`}</span>
          : <span><b>{list.length} subagent{list.length > 1 ? 's' : ''}</b> finished</span>}
        <span className="meta">{failed > 0 && <span className="bad">{failed} failed · </span>}{took(longest)}</span>
      </header>
      {list.map((s) => (
        <div key={s.id} className={`subrow ${s.state}`}>
          <span className="subicon">{s.state === 'running' ? <Loader size={10} /> : s.state === 'failed' ? <IconClose /> : <span className="subtick">✓</span>}</span>
          <div className="subwhat">
            <div className="subline"><span className="subtask">{s.task}</span>{(s.kind || s.model) && <small>{[s.kind, s.model].filter(Boolean).join(' · ')}</small>}</div>
            <div className="subdoing">
              {s.state === 'running' ? (s.last ? <code>{s.last}</code> : <span>Starting</span>) : s.note ? <span className="subnote">{s.note}</span> : null}
              <small>{s.tools ? `${s.tools} tool${s.tools > 1 ? 's' : ''} · ` : ''}{took(s.ms ?? now - s.started)}</small>
            </div>
          </div>
        </div>
      ))}
    </div>
  )
}

function agoLabel(at: number): string {
  if (!at) return ''
  const diff = Math.max(0, Date.now() - at)
  const mins = Math.floor(diff / 60_000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  const hrs = Math.floor(mins / 60)
  if (hrs < 24) return `${hrs}h ago`
  return `${Math.floor(hrs / 24)}d ago`
}

// Under your message on hover: timestamp, copy, undo (rewinds conversation + optional file revert), and diff if checkpointed.
function MineBar({ e, actions }: { e: Extract<Event, { kind: 'you' }>; actions: Actions }) {
  const [copied, setCopied] = useState(false)
  const hasCp = actions.checkpoint(e.id)
  return (
    <div className="minebar">
      {e.at > 0 && <span className="minewhen">{agoLabel(e.at)}</span>}
      {hasCp && (
        <button type="button" onClick={() => actions.review(e.id)} title="View files changed after this message">
          <IconDiff />
        </button>
      )}
      <button
        type="button"
        onClick={() => {
          void navigator.clipboard?.writeText(e.text).then(() => {
            setCopied(true)
            window.setTimeout(() => setCopied(false), 1200)
          }).catch(() => {})
        }}
        title={copied ? 'Copied' : 'Copy message'}
      >
        <IconCopy />
      </button>
      <button
        type="button"
        onClick={() => actions.undo(e.id, e.text)}
        title="Undo from this message"
      >
        <IconRewind />
      </button>
    </div>
  )
}

type UndoFile = {
  path: string
  status: 'added' | 'modified' | 'deleted' | 'renamed'
  added: number
  removed: number
}

function ConfirmUndoModal({
  files,
  loading,
  revertFiles,
  setRevertFiles,
  busy,
  onCancel,
  onConfirm,
}: {
  files: UndoFile[]
  loading: boolean
  revertFiles: boolean
  setRevertFiles: (v: boolean) => void
  busy: boolean
  onCancel: () => void
  onConfirm: () => void
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (busy) return
      if (e.key === 'Escape') {
        e.preventDefault()
        onCancel()
      } else if (e.key === 'Enter' && !(e.target as HTMLElement | null)?.closest?.('button, input')) {
        e.preventDefault()
        onConfirm()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [busy, onCancel, onConfirm])

  const willRevert = revertFiles && files.length > 0

  return createPortal(
    <div
      className="scrim center undoscrim"
      role="dialog"
      aria-modal="true"
      aria-labelledby="undo-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onCancel()
      }}
    >
      <div className="undomodal">
        <div className="undomodal-head">
          <h3 id="undo-modal-title">Confirm Undo</h3>
          <button type="button" className="iconbtn" disabled={busy} onClick={onCancel} aria-label="Close">
            <IconClose />
          </button>
        </div>
        <p className="undomodal-sub">
          {loading
            ? 'Checking file changes since this message…'
            : files.length > 0
              ? 'Confirming this undo action will make the following changes:'
              : 'Confirming this undo action will rewind the conversation. No file changes to revert.'}
        </p>
        {files.length > 0 && (
          <div className="undomodal-files">
            <label className="undomodal-check">
              <input
                type="checkbox"
                checked={revertFiles}
                disabled={busy}
                onChange={(e) => setRevertFiles(e.target.checked)}
              />
              <span className="undomodal-box" aria-hidden="true">
                {revertFiles && (
                  <svg viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M2.5 6.2 5 8.7 9.5 3.5" />
                  </svg>
                )}
              </span>
              <span>Revert file changes</span>
            </label>
            <div className={`undomodal-list${willRevert ? '' : ' off'}`}>
              {files.map((f) => {
                const name = f.path.split('/').pop() || f.path
                const undoAdd = f.removed
                const undoDel = f.added
                return (
                  <div key={f.path} className="undomodal-file" title={f.path}>
                    <svg className="undomodal-ficon" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinejoin="round" aria-hidden="true">
                      <path d="M4 2.5h5l3 3v8H4z" />
                      <path d="M9 2.5v3h3" />
                    </svg>
                    <span className="undomodal-fname">{name}</span>
                    {(undoAdd > 0 || undoDel > 0) && (
                      <span className="undomodal-stat mono">
                        {undoAdd > 0 && <i className="plus">+{undoAdd}</i>}
                        {undoDel > 0 && <i className="minus">-{undoDel}</i>}
                      </span>
                    )}
                    {f.status === 'added' && undoAdd === 0 && undoDel === 0 && (
                      <span className="undomodal-stat mono"><i className="minus">remove</i></span>
                    )}
                    {f.status === 'deleted' && undoAdd === 0 && undoDel === 0 && (
                      <span className="undomodal-stat mono"><i className="plus">restore</i></span>
                    )}
                  </div>
                )
              })}
            </div>
          </div>
        )}
        <div className="undomodal-actions">
          <button type="button" className="btn small undomodal-cancel" disabled={busy} onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="btn small solid undomodal-confirm" disabled={busy || loading} onClick={onConfirm}>
            {busy ? 'Undoing…' : 'Confirm ↵'}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}

function Tools({ e, actions }: { e: Extract<Event, { kind: 'say' | 'hands' }>; actions: Actions }) {
  const [copied, setCopied] = useState(false)
  const text = e.kind === 'say' ? e.text : e.answer
  const u = e.usage
  return (
    <div className="msgtools">
      {e.ms ? <span>{(e.ms / 1000).toFixed(1)}s</span> : null}
      {u && u.input + u.output > 0 ? <span>{tokens(u.input + u.output + u.cached)} tokens{u.cached ? `, ${Math.round((u.cached / (u.input + u.cached)) * 100)}% cached` : ''}</span> : null}
      {u && u.cost > 0 ? <span>{money(u.cost)}</span> : null}
      <span className="spacer" />
      {text && (
        <button
          onClick={() => {
            void navigator.clipboard?.writeText(text).then(() => {
              setCopied(true)
              window.setTimeout(() => setCopied(false), 1200)
            }).catch(() => {})
          }}
          title={copied ? 'Copied' : 'Copy'}
        >
          <IconCopy />
        </button>
      )}
      {text && <button onClick={() => actions.pin(e.id)} title="Pin to shared memory"><IconPin /></button>}
      {text && <Review e={e} actions={actions} />}
      <button onClick={() => actions.fork(e.id)} title="Fork the room from here"><IconFork /></button>
    </div>
  )
}

// A second opinion on one answer: another agent checks it before you build on it.
function Review({ e, actions }: { e: Extract<Event, { kind: 'say' | 'hands' }>; actions: Actions }) {
  const agents = useApp((s) => s.agents)
  const author = e.kind === 'say' ? e.who : e.to
  const others = agents.filter((a) => a.ready && a.id !== author)
  if (!others.length) return null
  const name = agentOf(author, agents).short
  return (
    <Menu bare label="Have another agent review this" button={<IconReview />} className="up">
      {(close) => (
        <>
          <div className="menuhead">Review {name}'s answer with</div>
          {others.map((a) => (
            <button key={a.id} className="item" onClick={() => {
              close()
              const raw = (e.kind === 'say' ? e.text : e.answer).trim()
              const excerpt = raw.length > 600 ? `${raw.slice(0, 600)}…` : raw
              const quoteBlock = excerpt ? `\n\nSelected answer from ${name} (${e.id}):\n> ${excerpt.replace(/\n/g, '\n> ')}` : ''
              actions.ask(`@${a.id} Review this specific answer from ${name} before I use it. Check the facts, the code and any claim that something works. List only real problems, most serious first, or say plainly that it holds up.${quoteBlock}`)
            }}>
              <Mark seed={a.mark} size={14} /><span className="grow"><b>{a.short}</b><span>{a.good}</span></span>
            </button>
          ))}
        </>
      )}
    </Menu>
  )
}

function Arena({ id, done, going, picked, agents, pick }: { id: string; done: Say[]; going: LiveTurn[]; picked?: string; agents: AgentInfo[]; pick: Actions['pick'] }) {
  const cols = [
    ...done.map((e) => ({ who: e.who, text: e.text, acts: e.acts, live: false, error: e.error, ms: e.ms, usage: e.usage })),
    ...going.map((t) => ({ who: t.who, text: t.text, acts: t.acts, live: true, error: undefined, ms: undefined, usage: undefined })),
  ]
  const settled = !going.length
  return (
    <div className="arena">
      <div className="arenahead">
        <IconSplit /><b>Side by side</b>
        <span>{picked ? `You kept ${agentOf(picked, agents).short}` : settled ? 'Keep the answer you like best' : `${going.length} still working`}</span>
      </div>
      <div className="arenacols" style={{ '--n': Math.min(cols.length, 3) } as CSSProperties}>
        {cols.map((c) => {
          const a = agentOf(c.who, agents)
          return (
            <div key={c.who + id} className={`arenacol${picked === c.who ? ' picked' : picked ? ' dim' : ''}`}>
              <div className="who"><Mark seed={a.mark} size={14} active={c.live} /><b className="name">{a.short}</b><span className="when">{c.ms ? `${(c.ms / 1000).toFixed(1)} s` : ''}</span></div>
              {c.text ? <Rich text={c.text} caret={c.live} /> : c.error ? <div className="err">{c.error}</div> : <div className="busyline"><span className="shimmer">Thinking</span></div>}
              <Acts acts={c.acts} live={c.live} />
              {settled && !picked && !c.error && <button className="btn small quiet keep" onClick={() => pick(id, c.who)}>Keep this one</button>}
            </div>
          )
        })}
      </div>
    </div>
  )
}

type RunView = { id?: string; command: string; cwd: string; state: LiveRun['state'] | 'done' | 'denied'; verdict?: Verdict; out: string; code?: number | null; ms?: number; how?: string }

// A command in the room: what it is, what the mode made of it, and its output.
function RunBlock({ run, answer, kill, keys = true }: { run: RunView; answer?: Actions['answer']; kill?: Actions['kill']; keys?: boolean }) {
  const asking = run.state === 'asking'
  useEffect(() => {
    if (!asking || !answer || !run.id || !keys) return
    const key = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      if (target?.tagName === 'TEXTAREA' || target?.isContentEditable) return
      // ⌘Enter runs it, so pressing Enter on some other button never approves a command.
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); answer(run.id!, 'once') }
      if (e.key === 'Escape') { e.preventDefault(); answer(run.id!, 'deny') }
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [asking, run.id, answer, keys])
  const failed = run.state === 'done' && run.code !== 0
  const v = run.verdict
  const status =
    run.state === 'checking' ? 'checking' :
    run.state === 'asking' ? 'waiting for you' :
    run.state === 'running' ? 'running' :
    run.state === 'denied' ? run.how ?? 'not run' :
    `exit ${run.code ?? '?'} · ${((run.ms ?? 0) / 1000).toFixed(1)} s`
  return (
    <div className={`term ${run.state}${failed ? ' failed' : ''}`}>
      <div className="termhead">
        <code className="cmd"><span>$</span>{run.command}</code>
        <span className="spacer" />
        <span className={`status${failed || run.state === 'denied' ? ' bad' : ''}`}>
          {v && v.kind !== 'blocked' && run.state !== 'checking' && <span className="kind">{KIND_LABEL[v.kind]} ·</span>}
          {(run.state === 'running' || run.state === 'checking') && <Loader size={9} />}{status}
        </span>
        {run.state === 'running' && kill && run.id && <button className="btn small quiet" onClick={() => kill(run.id!)}>Stop</button>}
      </div>
      {asking && answer && run.id && (
        <div className="ask">
          <span>This {v?.reason}. Run it in <code>{short(run.cwd)}</code>?</span>
          <div className="row">
            <button className="btn small" onClick={() => answer(run.id!, 'once')}>Run <kbd>{mod}↵</kbd></button>
            {v?.kind !== 'danger' && <button className="btn small quiet" onClick={() => answer(run.id!, 'always')}>Always in this folder</button>}
            <button className="btn small quiet" onClick={() => answer(run.id!, 'deny')}>Don’t run</button>
          </div>
        </div>
      )}
      {run.state === 'denied' && v && <div className="ask note">This {v.reason}.</div>}
      {(run.out || run.state === 'running') && <pre className="out">{run.out}{run.state === 'running' && <span className="caret" />}</pre>}
    </div>
  )
}

// The room at a glance: animated Four Seasons ASCII scene, crew, progress, and shared memory.
function Panel({ meta, events, live, agents, say }: { meta: RoomMeta; events: Event[]; live: Live; agents: AgentInfo[]; say: (t: string) => void }) {
  const crew = meta.crew.map((id) => agentOf(id, agents))

  const state = live.waiting ? 'waiting' : live.active ? 'working' : 'idle'
  const caption = live.waiting ? 'Waiting for you' : live.doing || (events.length ? 'Quiet' : 'Ready when you are')
  const steps = useMemo(() => plan(events, crew), [events, meta.crew.join(), agents])
  const done = steps.filter((s) => s.done).length

  return (
    <aside className="panel">
      <div className={`panelhead ${state}`}><i /><span>{caption}</span></div>
      <div className="now now-seasons" aria-hidden="true">
        <video
          src={fourSeasonsUrl}
          autoPlay
          loop
          muted
          playsInline
          preload="auto"
          className="nowvideo"
        />
      </div>

      <section>
        <h2>Crew<small>{crew.length}</small></h2>
        {crew.map((a, i) => {
          const why = unavailable(a)
          // The main agent follows the room; everyone else is on call until brought in.
          const working = live.turns.some((t) => t.who === a.id)
          const role = i === 0 ? 'Main' : 'On call'
          const status = working ? (live.waiting && live.active === a.id ? 'Waiting for your OK' : i === 0 ? 'Main, working' : 'Working') : why ?? role
          return (
            <div key={a.id} className={`crew${working ? ' on' : ''}${why ? ' spent' : ''}`} title={a.name}>
              <Mark seed={a.mark} size={16} active={working && !live.waiting} />
              <span className="grow">{a.short}<small>{status}</small></span>
            </div>
          )
        })}
      </section>

      {steps.length > 0 && (
        <section>
          <h2>Progress<small>{done} of {steps.length}</small></h2>
          <div className="stepbar">{steps.map((s, i) => <i key={i} className={s.done ? 'done' : ''} />)}</div>
          {steps.map((s, i) => (
            <div key={i} className={`task${s.done ? ' done' : ''}`}><i /><span className="grow"><Inline text={s.text} /></span><small>{agentOf(s.who, agents).short}</small></div>
          ))}
        </section>
      )}

      <Memory meta={meta} crew={crew} say={say} />
      <Receipt meta={meta} events={events} agents={agents} />
    </aside>
  )
}

// What this room cost, who spent it, and what the shared memory saved.
// How long each agent's prompt cache stays warm. Providers keep a cached prompt for about five
// minutes after it was last used; a message after that pays for the whole room again.
const CACHE_MS = 5 * 60e3
function CacheClock({ events, agents }: { events: Event[]; agents: AgentInfo[] }) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t) }, [])
  const last = new Map<string, number>()
  for (const e of events) {
    if (e.kind !== 'say' && e.kind !== 'hands') continue
    const u = e.usage
    if (!u || !(u.cached > 0 || (u.written ?? 0) > 0)) continue
    last.set(e.kind === 'say' ? e.who : e.to, e.at)
  }
  const warm = [...last.entries()].map(([who, at]) => ({ who, left: at + CACHE_MS - now })).filter((x) => x.left > -60e3)
  if (!warm.length) return null
  const fmt = (ms: number) => `${Math.floor(ms / 60e3)}:${String(Math.floor((ms % 60e3) / 1000)).padStart(2, '0')}`
  return (
    <div className="cacheclock" title="A message while the cache is warm only pays for what is new. After it cools, the next message reads the whole room again.">
      {warm.map(({ who, left }) => {
        const a = agentOf(who, agents)
        return (
          <div key={who} className={`cclock${left <= 0 ? ' cold' : left < 60e3 ? ' soon' : ''}`}>
            <Mark seed={a.mark} size={12} />
            <span className="grow">{a.short} cache</span>
            <i style={{ '--k': Math.max(0, Math.min(1, left / CACHE_MS)) } as CSSProperties} />
            <span className="mono">{left > 0 ? `warm ${fmt(left)}` : 'cooled'}</span>
          </div>
        )
      })}
    </div>
  )
}

function Receipt({ meta, events, agents }: { meta: RoomMeta; events: Event[]; agents: AgentInfo[] }) {
  const rows = useMemo(() => {
    const by = new Map<string, { cost: number; tokens: number; turns: number; ms: number }>()
    for (const e of events) {
      if (e.kind !== 'say' && e.kind !== 'hands') continue
      const who = e.kind === 'say' ? e.who : e.to
      const r = by.get(who) ?? { cost: 0, tokens: 0, turns: 0, ms: 0 }
      r.cost += e.usage?.cost ?? 0
      r.tokens += (e.usage?.input ?? 0) + (e.usage?.output ?? 0) + (e.usage?.cached ?? 0)
      r.turns += 1
      r.ms += e.ms ?? 0
      by.set(who, r)
    }
    return [...by.entries()].sort((a, b) => b[1].cost - a[1].cost || b[1].tokens - a[1].tokens)
  }, [events])
  if (!rows.length) return null
  const total = rows.reduce((n, [, r]) => n + r.cost, 0)
  const saved = Math.max(0, meta.saved.full - meta.saved.sent) / 4
  const checks = meta.checkpoints?.length ?? 0
  return (
    <section>
      <h2>Receipt<small>{money(total) || 'free'}</small></h2>
      {rows.map(([who, r]) => {
        const a = agentOf(who, agents)
        return (
          <div key={who} className="receipt">
            <Mark seed={a.mark} size={12} />
            <span className="grow">{a.short}<small>{r.turns} turn{r.turns > 1 ? 's' : ''} · {(r.ms / 1000).toFixed(0)} s</small></span>
            <span className="mono">{tokens(r.tokens)}</span>
            <span className="mono amount">{r.cost ? money(r.cost) : a.via === 'cli' ? 'plan' : 'free'}</span>
          </div>
        )
      })}
      <CacheClock events={events} agents={agents} />
      <div className="memfoot">
        {saved > 0 && `Shared memory kept ${tokens(saved)} tokens from being sent again. `}
        {checks > 0 ? `${checks} checkpoint${checks > 1 ? 's' : ''} of the folder; hover your message to rewind.` : ''}
      </div>
    </section>
  )
}

const ORDER = (id: string) => (id === 'brief' ? 0 : id === 'decisions' ? 1 : id === 'files' ? 2 : 3)

// What the room knows, and whether each agent has the latest of it. An agent that is behind only
// gets the changes on its next turn, never the whole thing again.
function Memory({ meta, crew, say }: { meta: RoomMeta; crew: AgentInfo[]; say: (t: string) => void }) {
  const [open, setOpen] = useState<string | null>(null)
  const [draft, setDraft] = useState<string | null>(null)
  const blocks = [...meta.blocks].sort((a, b) => ORDER(a.id) - ORDER(b.id) || b.at - a.at)
  const total = blocks.reduce((n, b) => n + b.text.length / 4, 0)
  const behindOf = (id: string, v: number) => crew.filter((a) => (meta.seen[a.id]?.[id] ?? 0) < v)
  const behind = new Set(blocks.flatMap((b) => behindOf(b.id, b.v).map((a) => a.id))).size
  return (
    <section>
      <h2>Shared memory<small>{blocks.length ? `${tokens(total)} tokens` : ''}</small></h2>
      {!blocks.length && <p className="hint">The brief, answers between agents, changed files and your decisions collect here. Pin any message to add it.</p>}
      {blocks.map((b) => {
        const late = behindOf(b.id, b.v)
        const isOpen = open === b.id
        return (
          <div key={b.id} className={`memrow${isOpen ? ' open' : ''}`}>
            <button className="mem" onClick={() => { setOpen(isOpen ? null : b.id); setDraft(null) }}>
              <span className="grow" title={b.title}><b>{b.title}</b><small>{tokens(b.text.length / 4)}</small></span>
              {late.length
                ? <span className="late">{late.map((a) => <Mark key={a.id} seed={a.mark} size={12} />)}behind</span>
                : <span className="fresh">current</span>}
            </button>
            {isOpen && (
              <div className="memtext">
                {draft === null ? <pre>{b.text}</pre> : <textarea autoFocus value={draft} onChange={(e) => setDraft(e.target.value)} rows={6} />}
                <div className="row">
                  {draft === null ? (
                    <>
                      {b.id !== 'files' && <button className="btn small quiet" onClick={() => setDraft(b.text)}>Edit</button>}
                      {b.id !== 'brief' && (
                        <Sure className="btn small quiet" act={() => {
                          void desk.call('room:block', meta.id, b.id, null)
                            .then(() => setOpen(null))
                            .catch((e) => say(reason(e)))
                        }}>
                          {(sure) => (sure ? 'Confirm?' : 'Remove')}
                        </Sure>
                      )}
                    </>
                  ) : (
                    <>
                      <button className="btn small" onClick={() => {
                        void desk.call('room:block', meta.id, b.id, draft)
                          .then(() => setDraft(null))
                          .catch((e) => say(reason(e)))
                      }}>Save</button>
                      <button className="btn small quiet" onClick={() => setDraft(null)}>Cancel</button>
                    </>
                  )}
                </div>
              </div>
            )}
          </div>
        )
      })}
      {blocks.length > 0 && (
        <div className="memfoot">
          {behind > 0 ? `${behind === 1 ? 'One agent is' : `${behind} agents are`} behind. They get only the changes on their next turn.` : 'Everyone has the latest.'}
          {meta.saved.full > meta.saved.sent && ` So far ${tokens(meta.saved.sent / 4)} memory tokens sent instead of ${tokens(meta.saved.full / 4)}.`}
        </div>
      )}
    </section>
  )
}
