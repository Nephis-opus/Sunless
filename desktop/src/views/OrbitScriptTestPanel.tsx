import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  DEFAULT_ORBIT_CHAT_SETTINGS,
  replaceMacros,
  type OrbitCard,
  type OrbitChatMessage,
  type OrbitChatSession,
  type OrbitLorebookEntry,
  type OrbitPersona,
  type OrbitScript,
  type OrbitScriptDebugResult,
} from '../../shared/orbit'
import { desk, reason } from '../lib/desk'
import { IconBack, IconCheck, IconDown, IconPlus, IconSearch, IconUp } from '../ui/icons'
import { OrbitChatView } from './orbit/OrbitChatView'

type ChatSortMode = 'latest' | 'oldest' | 'messages'

function TrashSmallSvg() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2.5 4.5h11M6 4.5V3a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v1.5m2 0-.6 8.2a1.2 1.2 0 0 1-1.2 1.1H5.8a1.2 1.2 0 0 1-1.2-1.1L4 4.5" />
    </svg>
  )
}

function formatChatDate(ts: number): string {
  if (!ts) return '—'
  const d = new Date(ts)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}

export function OrbitScriptTestPanel({
  script,
  liveEntries,
  liveCode,
  allScripts,
  myCharacters,
  personas,
  activePersonaId,
  rightTab,
  onRightTabChange,
  onOpenAssignModal,
  onUnassignBot,
  onActiveSessionChange,
  onDebugResults,
  onDebugScriptsChange,
  busyBotId,
  say,
}: {
  script: OrbitScript
  liveEntries: OrbitLorebookEntry[]
  liveCode: string
  allScripts: OrbitScript[]
  myCharacters: OrbitCard[]
  personas: OrbitPersona[]
  activePersonaId: string
  rightTab: 'character' | 'test'
  onRightTabChange: (t: 'character' | 'test') => void
  onOpenAssignModal: () => void
  onUnassignBot: (botId: string) => void
  onActiveSessionChange?: (open: boolean) => void
  onDebugResults?: (results: OrbitScriptDebugResult[]) => void
  onDebugScriptsChange?: (scripts: OrbitScript[]) => void
  busyBotId: string | null
  say: (msg: string) => void
}) {
  const [selectedBotId, setSelectedBotId] = useState<string | null>(null)
  const [assignedOpen, setAssignedOpen] = useState(true)
  const [scriptOrderByBot, setScriptOrderByBot] = useState<Record<string, string[]>>({})

  useEffect(() => {
    void (desk.call('orbit:script:order:get') as Promise<Record<string, string[]>>)
      .then((map) => {
        if (map && typeof map === 'object') setScriptOrderByBot(map)
      })
      .catch(() => {})
  }, [])

  // Test Chat sessions state
  const [botSessions, setBotSessions] = useState<OrbitChatSession[]>([])
  const [sessionsLoading, setSessionsLoading] = useState(false)
  const [chatSort, setChatSort] = useState<ChatSortMode>('latest')
  const [sortOpen, setSortOpen] = useState(false)
  const sortRef = useRef<HTMLDivElement>(null)
  const [personaOpen, setPersonaOpen] = useState(false)
  const personaRef = useRef<HTMLDivElement>(null)
  const [chosenPersonaId, setChosenPersonaId] = useState<string>(activePersonaId)
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null)
  const [creatingChat, setCreatingChat] = useState(false)

  useEffect(() => {
    setChosenPersonaId(activePersonaId)
  }, [activePersonaId])

  useEffect(() => {
    onActiveSessionChange?.(Boolean(activeSessionId))
  }, [activeSessionId, onActiveSessionChange])

  // Auto-select sole assigned character when switching to Test Chat
  useEffect(() => {
    if (rightTab === 'test' && !selectedBotId && script.attachedCharacters.length === 1) {
      setSelectedBotId(script.attachedCharacters[0].id)
    }
  }, [rightTab, selectedBotId, script.attachedCharacters])

  // Close popovers on outside click / Escape
  useEffect(() => {
    if (!sortOpen && !personaOpen) return
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node
      if (sortOpen && sortRef.current && !sortRef.current.contains(target)) setSortOpen(false)
      if (personaOpen && personaRef.current && !personaRef.current.contains(target)) setPersonaOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSortOpen(false)
        setPersonaOpen(false)
      }
    }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [sortOpen, personaOpen])

  const selectedBot = useMemo(() => {
    if (!selectedBotId) return null
    const fromAttached = script.attachedCharacters.find((c) => c.id === selectedBotId)
    const fromMine = myCharacters.find((c) => c.id === selectedBotId)
    if (!fromAttached && !fromMine) return null
    return {
      id: selectedBotId,
      name: fromMine?.name || fromAttached?.name || selectedBotId,
      avatar: fromMine?.avatar || fromAttached?.avatar || '',
      card: fromMine ?? null,
    }
  }, [selectedBotId, script.attachedCharacters, myCharacters])

  // Scripts assigned to the selected character, in priority order
  const assignedScriptsForBot = useMemo(() => {
    if (!selectedBotId) return []
    const liveCurrent: OrbitScript = {
      ...script,
      entries: script.kind === 'lorebook' ? liveEntries : script.entries,
      code: script.kind === 'script' ? liveCode : script.code,
    }
    const botLower = selectedBotId.toLowerCase()
    const list = allScripts
      .map((s) => (s.id === script.id ? liveCurrent : s))
      .filter((s) => s.attachedCharacters.some((c) => String(c.id || '').trim().toLowerCase() === botLower))
    const savedOrder = scriptOrderByBot[botLower] ?? scriptOrderByBot[selectedBotId]
    if (!savedOrder?.length) return list
    const rank = new Map(savedOrder.map((id, i) => [id, i]))
    return [...list].sort((a, b) => (rank.get(a.id) ?? 999) - (rank.get(b.id) ?? 999))
  }, [selectedBotId, allScripts, script, liveEntries, liveCode, scriptOrderByBot])

  const moveAssignedScript = useCallback(
    (idx: number, delta: -1 | 1) => {
      if (!selectedBotId) return
      const nextIdx = idx + delta
      if (nextIdx < 0 || nextIdx >= assignedScriptsForBot.length) return
      const ids = assignedScriptsForBot.map((s) => s.id)
      const [moved] = ids.splice(idx, 1)
      ids.splice(nextIdx, 0, moved)
      const botLower = selectedBotId.toLowerCase()
      setScriptOrderByBot((prev) => ({ ...prev, [botLower]: ids }))
      void desk.call('orbit:script:order:set', botLower, ids).catch(() => {})
    },
    [selectedBotId, assignedScriptsForBot],
  )

  const refreshBotSessions = useCallback(async (botId: string) => {
    setSessionsLoading(true)
    try {
      const list = (await desk.call('orbit:sessions', botId)) as OrbitChatSession[]
      setBotSessions(Array.isArray(list) ? list : [])
    } catch {
      setBotSessions([])
    } finally {
      setSessionsLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!selectedBotId) {
      setBotSessions([])
      setActiveSessionId(null)
      return
    }
    setActiveSessionId(null)
    void refreshBotSessions(selectedBotId)
  }, [selectedBotId, refreshBotSessions])

  const activePersona = useMemo(
    () => personas.find((p) => p.id === chosenPersonaId) ?? personas[0] ?? null,
    [personas, chosenPersonaId],
  )

  const sortedSessions = useMemo(() => {
    const copy = [...botSessions]
    if (chatSort === 'oldest') return copy.sort((a, b) => (a.updatedAt || 0) - (b.updatedAt || 0))
    if (chatSort === 'messages') return copy.sort((a, b) => (b.messageCount || 0) - (a.messageCount || 0))
    return copy.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
  }, [botSessions, chatSort])

  const handleSelectPersona = useCallback(async (personaId: string) => {
    setChosenPersonaId(personaId)
    setPersonaOpen(false)
    try {
      await desk.call('orbit:persona:activate', personaId)
    } catch {}
  }, [])

  const handleOpenExistingChat = useCallback((s: OrbitChatSession) => {
    setActiveSessionId(s.id)
  }, [])

  const handleStartNewChat = useCallback(async () => {
    if (!selectedBot || creatingChat) return
    setCreatingChat(true)
    try {
      if (activePersona?.id) {
        try { await desk.call('orbit:persona:activate', activePersona.id) } catch {}
      }
      const botCard =
        selectedBot.card ??
        ((await desk.call('orbit:bot', selectedBot.id)) as OrbitCard | null)
      const personaName = activePersona?.name || 'User'
      const firstGreeting = botCard?.greetings?.[0]?.text || botCard?.firstMessage || ''
      const openingText = firstGreeting
        ? replaceMacros(firstGreeting, botCard?.chatName || selectedBot.name, personaName, activePersona?.pronouns)
        : `*${selectedBot.name} greets ${personaName}.*`
      const now = Date.now()
      const newSession: OrbitChatSession = {
        id: `local_${now}_${Math.random().toString(36).slice(2, 7)}`,
        botId: selectedBot.id,
        botName: botCard?.chatName || selectedBot.name,
        botAvatar: botCard?.avatar || selectedBot.avatar,
        botDescription: botCard?.description || '',
        creatorId: botCard?.creatorId,
        creatorName: botCard?.creatorName,
        greetingIdx: 0,
        summary: '',
        personaId: activePersona?.id || '',
        personaName,
        personaAvatar: activePersona?.avatar || '',
        createdAt: now,
        updatedAt: now,
        messageCount: 1,
        messagesHydrated: true,
        settings: { ...DEFAULT_ORBIT_CHAT_SETTINGS },
      }
      const firstMsg: OrbitChatMessage = {
        id: `msg_${now}`,
        role: 'assistant',
        author: newSession.botName,
        content: openingText,
        timestamp: now,
      }
      const created = (await desk.call('orbit:session:create', newSession, [firstMsg])) as OrbitChatSession
      const id = created?.id || newSession.id
      await refreshBotSessions(selectedBot.id)
      setActiveSessionId(id)
    } catch (e) {
      say(reason(e))
    } finally {
      setCreatingChat(false)
    }
  }, [selectedBot, creatingChat, activePersona, refreshBotSessions, say])

  useEffect(() => {
    onDebugScriptsChange?.(assignedScriptsForBot.length ? assignedScriptsForBot : [script])
  }, [assignedScriptsForBot, script, onDebugScriptsChange])

  const handleTurnDebug = useCallback(
    async (messages: OrbitChatMessage[], card: OrbitCard | null, personaName: string) => {
      const scriptsToRun = assignedScriptsForBot.length
        ? assignedScriptsForBot
        : [
            {
              ...script,
              entries: script.kind === 'lorebook' ? liveEntries : script.entries,
              code: script.kind === 'script' ? liveCode : script.code,
            },
          ]
      try {
        const res = (await desk.call('orbit:script:debug-run', {
          scripts: scriptsToRun,
          character: {
            name: card?.chatName || card?.name || selectedBot?.name || 'Character',
            personality: card?.personality || '',
            scenario: card?.scenario || '',
            example_dialogs: card?.exampleDialogs || '',
          },
          messages: messages.map((m) => ({ role: m.role, content: m.content })),
          personaName,
        })) as OrbitScriptDebugResult[]
        if (Array.isArray(res)) {
          onDebugResults?.(res)
        }
      } catch (e) {
        say(reason(e))
      }
    },
    [assignedScriptsForBot, script, liveEntries, liveCode, selectedBot, onDebugResults, say],
  )

  return (
    <aside className={`orbit-editor-right${rightTab === 'test' ? ' testing' : ''}`}>
      <div className="orbit-editor-right-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={rightTab === 'character'}
          className={`orbit-editor-right-tab${rightTab === 'character' ? ' on' : ''}`}
          onClick={() => onRightTabChange('character')}
        >
          Character
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={rightTab === 'test'}
          className={`orbit-editor-right-tab${rightTab === 'test' ? ' on' : ''}`}
          onClick={() => onRightTabChange('test')}
        >
          <span>Test Chat</span>
          {rightTab === 'test' && activeSessionId && (
            <span
              className="orbit-test-change-pill"
              onClick={(e) => {
                e.stopPropagation()
                setActiveSessionId(null)
              }}
              title="Switch to another chat"
            >
              change
            </span>
          )}
        </button>
      </div>

      {rightTab === 'character' ? (
        selectedBot ? (
          /* Selected Character Detail & Execution Priority */
          <div className="orbit-editor-right-pane">
            <button
              type="button"
              className="orbit-test-back-link"
              onClick={() => {
                setSelectedBotId(null)
                setActiveSessionId(null)
              }}
            >
              <IconBack /> Select Another Character
            </button>

            <div className="orbit-test-bot-banner">
              {selectedBot.avatar ? (
                <img src={selectedBot.avatar} alt="" className="orbit-test-bot-thumb" />
              ) : (
                <div className="orbit-test-bot-thumb placeholder" />
              )}
              <strong className="orbit-test-bot-name">{selectedBot.name}</strong>
            </div>

            <div className="orbit-test-assigned-head">
              <strong>Assigned Scripts ({assignedScriptsForBot.length})</strong>
              <button
                type="button"
                className="orbit-script-icon-btn"
                onClick={() => setAssignedOpen((o) => !o)}
                aria-expanded={assignedOpen}
                title={assignedOpen ? 'Collapse' : 'Expand'}
              >
                {assignedOpen ? <IconUp /> : <IconDown />}
              </button>
            </div>

            {assignedOpen && (
              <>
                <p className="orbit-script-create-hint">
                  Use the arrows to reorder execution priority. Scripts run from top to bottom.
                </p>
                <div className="orbit-test-priority-list">
                  {assignedScriptsForBot.map((sc, idx) => (
                    <div
                      key={sc.id}
                      className={`orbit-test-priority-row${sc.id === script.id ? ' current' : ''}`}
                    >
                      <div className="orbit-test-priority-arrows">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => moveAssignedScript(idx, -1)}
                          title="Move up"
                          aria-label="Move up"
                        >
                          <IconUp />
                        </button>
                        <button
                          type="button"
                          disabled={idx === assignedScriptsForBot.length - 1}
                          onClick={() => moveAssignedScript(idx, 1)}
                          title="Move down"
                          aria-label="Move down"
                        >
                          <IconDown />
                        </button>
                      </div>
                      <span className="orbit-test-priority-num">#{idx + 1}</span>
                      <span className="orbit-test-priority-title" title={sc.name}>
                        {sc.name}
                      </span>
                      {sc.id === script.id && (
                        <button
                          type="button"
                          className="orbit-script-icon-btn"
                          disabled={busyBotId === selectedBot.id}
                          onClick={() => onUnassignBot(selectedBot.id)}
                          title="Unlink this script from character"
                        >
                          ×
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </>
            )}

            <button
              type="button"
              className="btn primary small"
              style={{ width: '100%', justifyContent: 'center' }}
              onClick={() => onRightTabChange('test')}
            >
              Open Test Chat
            </button>
          </div>
        ) : (
          /* Assigned Character Grid */
          <div className="orbit-editor-right-pane">
            <p className="orbit-editor-right-heading">Characters that this script is assigned to</p>
            <p className="orbit-script-create-hint">Click a character to inspect priority or open Test Chat.</p>

            {script.attachedCharacters.length > 0 ? (
              <div className="orbit-editor-char-grid">
                {script.attachedCharacters.map((bot) => (
                  <div
                    key={bot.id}
                    className="orbit-editor-char-card clickable"
                    onClick={() => {
                      setSelectedBotId(bot.id)
                      onRightTabChange('test')
                    }}
                  >
                    {bot.avatar ? (
                      <img src={bot.avatar} alt="" className="orbit-editor-char-img" />
                    ) : (
                      <div className="orbit-editor-char-placeholder" />
                    )}
                    <button
                      type="button"
                      className="orbit-editor-char-remove"
                      disabled={busyBotId === bot.id}
                      onClick={(e) => {
                        e.stopPropagation()
                        onUnassignBot(bot.id)
                      }}
                      title="Unlink this character from the lorebook (does not delete the character)"
                      aria-label={`Unlink ${bot.name || bot.id}`}
                    >
                      ×
                    </button>
                    <div className="orbit-editor-char-name">{bot.name || bot.id}</div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="orbit-scripts-muted">No characters assigned yet.</p>
            )}

            <button
              type="button"
              className="btn ghost small orbit-editor-assign-btn"
              onClick={onOpenAssignModal}
            >
              Assign to your Characters
            </button>
          </div>
        )
      ) : !selectedBot ? (
        /* Test Chat without selected character */
        <div className="orbit-editor-right-pane">
          <p className="orbit-editor-right-heading">Select a Character to Test</p>
          <p className="orbit-script-create-hint">
            Pick an assigned character first to open a synced 1:1 Test Chat and live Debug Panel.
          </p>
          <button
            type="button"
            className="btn ghost small orbit-editor-assign-btn"
            onClick={() => onRightTabChange('character')}
          >
            Choose Assigned Character
          </button>
        </div>
      ) : !activeSessionId ? (
        /* Test Chat Picker (Screenshot 3) */
        <div className="orbit-editor-right-pane">
          <p className="orbit-editor-right-heading">Select a chat with {selectedBot.name}</p>

          <div className="orbit-test-picker-actions">
            <div className="orbit-scripts-sort-wrap" ref={personaRef} style={{ flex: 1 }}>
              <button
                type="button"
                className="orbit-scripts-sort-trigger"
                onClick={() => setPersonaOpen((o) => !o)}
              >
                <span className="orbit-editor-switcher-name">{activePersona?.name || 'Default Persona'}</span>
                <IconDown />
              </button>
              {personaOpen && (
                <div className="orbit-scripts-sort-menu">
                  {personas.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      className={`orbit-scripts-sort-item${p.id === activePersona?.id ? ' on' : ''}`}
                      onClick={() => void handleSelectPersona(p.id)}
                    >
                      <span>{p.name}</span>
                      {p.id === activePersona?.id && <IconCheck />}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <button
              type="button"
              className="btn primary small"
              disabled={creatingChat}
              onClick={() => void handleStartNewChat()}
            >
              <IconPlus /> {creatingChat ? 'Creating…' : 'New Chat'}
            </button>
          </div>

          <div className="orbit-scripts-sort-wrap" ref={sortRef}>
            <button
              type="button"
              className={`orbit-scripts-sort-trigger${sortOpen ? ' open' : ''}`}
              onClick={() => setSortOpen((o) => !o)}
            >
              <span>
                {chatSort === 'oldest' ? 'Oldest' : chatSort === 'messages' ? 'Most messages' : 'Latest'}
              </span>
              <IconDown />
            </button>
            {sortOpen && (
              <div className="orbit-scripts-sort-menu">
                {(
                  [
                    ['latest', 'Latest'],
                    ['oldest', 'Oldest'],
                    ['messages', 'Most messages'],
                  ] as const
                ).map(([val, label]) => (
                  <button
                    key={val}
                    type="button"
                    className={`orbit-scripts-sort-item${chatSort === val ? ' on' : ''}`}
                    onClick={() => {
                      setChatSort(val)
                      setSortOpen(false)
                    }}
                  >
                    <span>{label}</span>
                    {chatSort === val && <IconCheck />}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="orbit-test-session-list">
            {sessionsLoading ? (
              <p className="orbit-scripts-muted">Loading synced chats…</p>
            ) : sortedSessions.length > 0 ? (
              sortedSessions.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  className="orbit-test-session-row"
                  onClick={() => void handleOpenExistingChat(s)}
                >
                  <div className="orbit-test-session-copy">
                    <strong>{formatChatDate(s.updatedAt || s.createdAt)}</strong>
                    <span>{s.summary?.trim() || 'no summary'}</span>
                  </div>
                  <span className="orbit-test-session-count">{s.messageCount || 0}</span>
                </button>
              ))
            ) : (
              <p className="orbit-scripts-muted">No chats with this character yet. Click + New Chat to start one.</p>
            )}
          </div>
        </div>
      ) : (
        /* Live 1:1 Test Chat (full height — Terminal moved to left sidebar pane) */
        <div className="orbit-test-chat-stack">
          <div className="orbit-test-chat-viewport">
            <OrbitChatView
              sessionId={activeSessionId}
              personas={personas}
              activePersonaId={activePersona?.id || activePersonaId}
              compact
              onTurnSend={(msgs, card, pName) => void handleTurnDebug(msgs, card, pName)}
              onBack={() => setActiveSessionId(null)}
              onOpenBotId={() => onRightTabChange('character')}
              onSessionUpdated={() => void refreshBotSessions(selectedBot.id)}
              say={say}
            />
          </div>
        </div>
      )}
    </aside>
  )
}

export function OrbitScriptTerminal({
  script,
  scripts,
  results,
  onClear,
  onSelectEntry,
}: {
  script: OrbitScript
  scripts: OrbitScript[]
  results: OrbitScriptDebugResult[]
  onClear: () => void
  onSelectEntry?: (entryId: string) => void
}) {
  const [debugScriptId, setDebugScriptId] = useState<string>(script.id)
  const [menuOpen, setMenuOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)
  const [filter, setFilter] = useState('')
  const [loreTab, setLoreTab] = useState<'entries' | 'errors'>('entries')
  const [jsTab, setJsTab] = useState<'changes' | 'console' | 'errors'>('changes')

  useEffect(() => {
    setDebugScriptId(script.id)
  }, [script.id])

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

  const switcherList = useMemo(() => (scripts.length ? scripts : [script]), [scripts, script])

  const target = useMemo(() => {
    const fromRun = results.find((r) => r.scriptId === debugScriptId)
    if (fromRun) return fromRun
    const fallback = switcherList.find((s) => s.id === debugScriptId) ?? script
    return {
      scriptId: fallback.id,
      scriptName: fallback.name,
      kind: fallback.kind,
      at: 0,
      entries: [],
      changes: [],
      consoleLogs: [],
      errors: [],
      totalTokens: 0,
    } satisfies OrbitScriptDebugResult
  }, [results, debugScriptId, switcherList, script])

  const filteredLoreHits = useMemo(() => {
    const q = filter.trim().toLowerCase()
    if (!q) return target.entries
    return target.entries.filter(
      (h) =>
        h.entryName.toLowerCase().includes(q) ||
        h.content.toLowerCase().includes(q) ||
        h.keywords.some((k) => k.toLowerCase().includes(q)),
    )
  }, [target.entries, filter])

  const filteredConsole = useMemo(() => {
    const q = filter.trim().toLowerCase()
    if (!q) return target.consoleLogs
    return target.consoleLogs.filter((c) => c.text.toLowerCase().includes(q))
  }, [target.consoleLogs, filter])

  return (
    <section className="orbit-terminal-pane">
      <div className="orbit-terminal-head">
        <div className="orbit-scripts-sort-wrap" ref={menuRef} style={{ flex: 1, minWidth: 0 }}>
          <button
            type="button"
            className="orbit-debug-script-btn"
            onClick={() => setMenuOpen((o) => !o)}
          >
            <span className="orbit-editor-switcher-name">{target.scriptName}</span>
            <IconDown />
          </button>
          {menuOpen && (
            <div className="orbit-scripts-sort-menu">
              {switcherList.map((sc) => (
                <button
                  key={sc.id}
                  type="button"
                  className={`orbit-scripts-sort-item${sc.id === target.scriptId ? ' on' : ''}`}
                  onClick={() => {
                    setDebugScriptId(sc.id)
                    setMenuOpen(false)
                  }}
                >
                  <span className="orbit-editor-switcher-name">{sc.name}</span>
                  <small>{sc.kind === 'lorebook' ? 'Lore' : 'JS'}</small>
                </button>
              ))}
            </div>
          )}
        </div>

        <button
          type="button"
          className="orbit-script-icon-btn"
          onClick={onClear}
          title="Clear terminal output"
          aria-label="Clear terminal output"
        >
          <TrashSmallSvg />
        </button>
      </div>

      {target.kind === 'lorebook' ? (
        <>
          <div className="orbit-detail-tabs orbit-terminal-tabs cols-2" role="tablist" aria-label="Lorebook terminal sections">
            <button
              type="button"
              role="tab"
              aria-selected={loreTab === 'entries'}
              className={`orbit-detail-tab${loreTab === 'entries' ? ' on' : ''}`}
              onClick={() => setLoreTab('entries')}
            >
              Entries{target.entries.length > 0 ? ` (${target.entries.length})` : ''}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={loreTab === 'errors'}
              className={`orbit-detail-tab${loreTab === 'errors' ? ' on' : ''}`}
              onClick={() => setLoreTab('errors')}
            >
              Errors{target.errors.length > 0 ? ` (${target.errors.length})` : ''}
            </button>
          </div>

          {loreTab === 'entries' ? (
            <div className="orbit-terminal-body">
              <label className="search orbit-debug-filter">
                <IconSearch />
                <input
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                  placeholder="Filter activated entries…"
                />
              </label>
              {filteredLoreHits.length > 0 ? (
                <div className="orbit-debug-log-list">
                  {filteredLoreHits.map((hit) => (
                    <button
                      key={hit.entryId}
                      type="button"
                      className="orbit-debug-log-entry"
                      onClick={() => onSelectEntry?.(hit.entryId)}
                    >
                      <span className="orbit-debug-log-tag">LOG:</span>
                      <div className="orbit-debug-log-text">
                        <strong>
                          Lorebook entry activated: &quot;{hit.entryName}&quot; ({hit.tokens} tokens)
                        </strong>
                        <div className="orbit-debug-log-keys">
                          Keywords: {hit.keywords.join(', ')}
                        </div>
                        <pre className="orbit-debug-log-preview">{hit.content}</pre>
                      </div>
                    </button>
                  ))}
                </div>
              ) : (
                <p className="orbit-scripts-muted">
                  Send a message in Test Chat to see activated lorebook entries here.
                </p>
              )}
            </div>
          ) : (
            <div className="orbit-terminal-body">
              {target.errors.length > 0 ? (
                target.errors.map((err, i) => (
                  <div key={i} className="orbit-debug-error-row">{err}</div>
                ))
              ) : (
                <p className="orbit-scripts-muted">No lorebook errors on the last turn.</p>
              )}
            </div>
          )}
        </>
      ) : (
        <>
          <div className="orbit-detail-tabs orbit-terminal-tabs cols-3" role="tablist" aria-label="Script terminal sections">
            <button
              type="button"
              role="tab"
              aria-selected={jsTab === 'changes'}
              className={`orbit-detail-tab${jsTab === 'changes' ? ' on' : ''}`}
              onClick={() => setJsTab('changes')}
            >
              Changes{target.changes.length > 0 ? ` (${target.changes.length})` : ''}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={jsTab === 'console'}
              className={`orbit-detail-tab${jsTab === 'console' ? ' on' : ''}`}
              onClick={() => setJsTab('console')}
            >
              Console{target.consoleLogs.length > 0 ? ` (${target.consoleLogs.length})` : ''}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={jsTab === 'errors'}
              className={`orbit-detail-tab${jsTab === 'errors' ? ' on' : ''}`}
              onClick={() => setJsTab('errors')}
            >
              Errors{target.errors.length > 0 ? ` (${target.errors.length})` : ''}
            </button>
          </div>

          {jsTab === 'changes' ? (
            <div className="orbit-terminal-body">
              <div className="orbit-debug-legend">
                <span className="add">+ Added</span>
                <span className="remove">- Removed</span>
                <span className="modify">~ Modified</span>
              </div>
              {target.changes.length > 0 ? (
                target.changes.map((chg) => (
                  <div key={chg.field} className="orbit-debug-diff-card">
                    <div className="orbit-debug-diff-field">{chg.field}</div>
                    <div className="orbit-debug-diff-lines">
                      {chg.lines.map((ln, idx) => (
                        <div key={idx} className={`orbit-debug-diff-line ${ln.kind}`}>
                          {ln.text || ' '}
                        </div>
                      ))}
                    </div>
                  </div>
                ))
              ) : (
                <p className="orbit-scripts-muted">
                  Send a message in Test Chat to inspect prompt changes made by this script.
                </p>
              )}
            </div>
          ) : jsTab === 'console' ? (
            <div className="orbit-terminal-body">
              <label className="search orbit-debug-filter">
                <IconSearch />
                <input
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                  placeholder="Filter console output…"
                />
              </label>
              {filteredConsole.length > 0 ? (
                filteredConsole.map((c, i) => (
                  <div key={i} className={`orbit-debug-console-row ${c.level}`}>
                    <span className="orbit-debug-log-tag">{c.level.toUpperCase()}:</span>
                    <span>{c.text}</span>
                  </div>
                ))
              ) : (
                <p className="orbit-scripts-muted">No console output recorded.</p>
              )}
            </div>
          ) : (
            <div className="orbit-terminal-body">
              {target.errors.length > 0 ? (
                target.errors.map((err, i) => (
                  <div key={i} className="orbit-debug-error-row">{err}</div>
                ))
              ) : (
                <p className="orbit-scripts-muted">No script errors on the last turn.</p>
              )}
            </div>
          )}
        </>
      )}
    </section>
  )
}
