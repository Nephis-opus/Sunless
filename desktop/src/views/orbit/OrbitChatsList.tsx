import { useEffect, useMemo, useRef, useState } from 'react'
import type {
  OrbitCard,
  OrbitChatFolder,
  OrbitChatFolderListResult,
  OrbitChatSession,
} from '../../../shared/orbit'
import { desk } from '../../lib/desk'
import {
  IconCheck,
  IconChat,
  IconClose,
  IconFolder,
  IconFolderPlus,
  IconGlobe,
  IconMore,
  IconPlus,
  IconSearch,
} from '../../ui/icons'
import { OrbitCardFallbackAscii } from './OrbitAscii'
import { IconRpgCompass } from './OrbitRpgWidgets'
import { formatOrbitDate, sanitizeOrbitBio } from './utils'

type TopSort = 'latest' | 'chats' | 'name'
type DrawerSort = 'latest' | 'oldest' | 'count'
type ChatsViewMode =
  | { kind: 'all' }
  | { kind: 'rpg' }
  | { kind: 'published' }
  | { kind: 'folder'; folderId: string }

type BotEntry = {
  botId: string
  botName: string
  botAvatar: string
  botDescription: string
  creatorId?: string
  isUnpublishedBot: boolean
  sessions: OrbitChatSession[]
  latestTs: number
}

function getTimeGroupTag(ts: number): string {
  if (!ts || ts <= 0) return 'Older'
  const diffDays = (Date.now() - ts) / 86_400_000
  if (diffDays < 1) return 'Today'
  if (diffDays < 2) return 'Yesterday'
  if (diffDays < 7) return 'This Week'
  if (diffDays < 30) return 'This Month'
  return 'Older'
}

function getUpstreamChatId(session: OrbitChatSession): number | null {
  if (session.upstreamChatId && Number.isFinite(session.upstreamChatId) && session.upstreamChatId > 0) {
    return Math.floor(session.upstreamChatId)
  }
  const m = String(session.id || '').match(/^jani_(\d+)$/)
  if (m) {
    const n = Number(m[1])
    if (Number.isFinite(n) && n > 0) return n
  }
  return null
}

export function OrbitChatsList({
  sessions,
  onOpenSession,
  onOpenBotId,
  onOpenCreatorId,
  onDeleteSession,
  onStartNewChat,
  onImportedSession,
  onOpenSettings: _onOpenSettings,
  say,
}: {
  sessions: OrbitChatSession[]
  onOpenSession: (session: OrbitChatSession) => void
  onOpenBotId: (botId: string) => void
  onOpenCreatorId: (creatorId: string) => void
  onDeleteSession: (sessionId: string) => void
  onStartNewChat?: (botId: string, fallback?: OrbitChatSession) => void
  onImportedSession?: (session: OrbitChatSession) => void
  onOpenSettings?: () => void
  say?: (msg: string) => void
}) {
  const [viewMode, setViewMode] = useState<ChatsViewMode>({ kind: 'all' })
  const [sortBy, setSortBy] = useState<TopSort>('latest')
  const [topSortOpen, setTopSortOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [expandedBotId, setExpandedBotId] = useState<string | null>(null)
  const [drawerSorts, setDrawerSorts] = useState<Record<string, DrawerSort>>({})
  const [openDrawerSortId, setOpenDrawerSortId] = useState<string | null>(null)
  const [confirmId, setConfirmId] = useState<string | null>(null)
  const [showAll, setShowAll] = useState(false)
  const [pullingDatacatId, setPullingDatacatId] = useState<string | null>(null)
  const [botMeta, setBotMeta] = useState<Record<string, { description: string; creatorId?: string }>>({})
  const [transcriptHitBots, setTranscriptHitBots] = useState<Record<string, string>>({})
  const searchGenRef = useRef(0)

  useEffect(() => {
    const q = query.trim()
    const gen = ++searchGenRef.current
    if (q.length < 2) {
      setTranscriptHitBots({})
      return
    }
    const timer = window.setTimeout(() => {
      void (desk.call('orbit:sessions:search', q) as Promise<{ sessionId: string; botId: string; msgId: string; snippet: string }[]>)
        .then((hits) => {
          if (searchGenRef.current !== gen) return
          const map: Record<string, string> = {}
          for (const h of Array.isArray(hits) ? hits : []) {
            const k = String(h.botId || '').toLowerCase()
            if (k && !map[k]) map[k] = h.snippet
          }
          setTranscriptHitBots(map)
        })
        .catch(() => {
          if (searchGenRef.current === gen) setTranscriptHitBots({})
        })
    }, 220)
    return () => window.clearTimeout(timer)
  }, [query])

  // Folders state (live JanitorAI sync)
  const [folders, setFolders] = useState<OrbitChatFolder[]>([])
  const [loadingFolders, setLoadingFolders] = useState(false)
  const [foldersError, setFoldersError] = useState('')
  const [creatingFolder, setCreatingFolder] = useState(false)
  const [newFolderName, setNewFolderName] = useState('')
  const [folderBusy, setFolderBusy] = useState(false)

  // Active folder view state
  const [folderItems, setFolderItems] = useState<Record<string, OrbitChatSession[]>>({})
  const [loadingFolderId, setLoadingFolderId] = useState<string | null>(null)
  const [folderError, setFolderError] = useState('')
  const [folderMenuOpen, setFolderMenuOpen] = useState(false)
  const [renamingFolderId, setRenamingFolderId] = useState<string | null>(null)
  const [renameDraft, setRenameDraft] = useState('')
  const [confirmDeleteFolderId, setConfirmDeleteFolderId] = useState<string | null>(null)

  // Add-to-folder picker popover & multi-select
  const [pickerSessionId, setPickerSessionId] = useState<string | null>(null)
  const [selectBotId, setSelectBotId] = useState<string | null>(null)
  const [selectedChatIds, setSelectedChatIds] = useState<number[]>([])
  const [bulkPickerOpen, setBulkPickerOpen] = useState(false)

  const rootRef = useRef<HTMLDivElement>(null)
  const createInputRef = useRef<HTMLInputElement>(null)
  const renameInputRef = useRef<HTMLInputElement>(null)
  const importRpgInputRef = useRef<HTMLInputElement>(null)
  const folderReqSeqRef = useRef(0)

  const handleImportRpgFile = async (file: File | undefined) => {
    if (!file) return
    try {
      const raw = await file.text()
      const parsed = JSON.parse(raw) as { session?: OrbitChatSession; messages?: unknown[]; card?: OrbitCard | null }
      const res = (await desk.call('orbit:rpg:import', parsed)) as { ok: boolean; session?: OrbitChatSession; error?: string }
      if (!res?.ok || !res.session) {
        say?.(res?.error || 'Could not import RPG campaign')
        return
      }
      say?.(`Imported RPG campaign (${res.session.botName})`)
      onImportedSession?.(res.session)
    } catch {
      say?.('Invalid RPG campaign JSON file')
    }
  }

  const loadFolders = async () => {
    setLoadingFolders(true)
    setFoldersError('')
    try {
      const res = (await desk.call('orbit:chats:folders')) as {
        ok: boolean
        folders?: OrbitChatFolder[]
        error?: string
      }
      if (res?.ok && Array.isArray(res.folders)) {
        setFolders(res.folders)
      } else {
        setFoldersError(res?.error || 'Could not load folders.')
      }
    } catch (e) {
      setFoldersError(e instanceof Error ? e.message : 'Could not load folders.')
    } finally {
      setLoadingFolders(false)
    }
  }

  const loadFolderItems = async (folderId: string) => {
    const seq = ++folderReqSeqRef.current
    setLoadingFolderId(folderId)
    setFolderError('')
    try {
      const res = (await desk.call('orbit:chats:folder:items', folderId, 1, 20)) as OrbitChatFolderListResult
      if (folderReqSeqRef.current !== seq) return
      if (!res?.ok) {
        setFolderError(res?.error || 'Could not load folder conversations.')
        return
      }
      setFolderItems((prev) => ({ ...prev, [folderId]: res.sessions || [] }))
      const resolvedCount = Math.max(res.total || 0, (res.sessions || []).length, (res.chatIds || []).length)
      setFolders((prev) =>
        prev.map((f) => (f.id === folderId ? { ...f, chatCount: resolvedCount } : f)),
      )
    } catch (e) {
      if (folderReqSeqRef.current !== seq) return
      setFolderError(e instanceof Error ? e.message : 'Could not load folder conversations.')
    } finally {
      if (folderReqSeqRef.current === seq) {
        setLoadingFolderId((cur) => (cur === folderId ? null : cur))
      }
    }
  }

  useEffect(() => {
    void loadFolders()
  }, [])

  useEffect(() => {
    if (creatingFolder) createInputRef.current?.focus()
  }, [creatingFolder])

  useEffect(() => {
    if (renamingFolderId) renameInputRef.current?.focus()
  }, [renamingFolderId])

  useEffect(() => {
    const closeMenus = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) {
        setTopSortOpen(false)
        setOpenDrawerSortId(null)
        setPickerSessionId(null)
        setFolderMenuOpen(false)
        setBulkPickerOpen(false)
      }
    }
    addEventListener('pointerdown', closeMenus)
    return () => removeEventListener('pointerdown', closeMenus)
  }, [])

  useEffect(() => {
    if (viewMode.kind === 'folder') {
      void loadFolderItems(viewMode.folderId)
      setFolderMenuOpen(false)
      setRenamingFolderId(null)
      setConfirmDeleteFolderId(null)
      setSelectBotId(null)
      setSelectedChatIds([])
    }
  }, [viewMode.kind === 'folder' ? viewMode.folderId : ''])

  // Fetch dossier bio & creatorId lazily when a character accordion opens without cached description
  useEffect(() => {
    if (!expandedBotId) return
    if (botMeta[expandedBotId]) return
    let alive = true
    void (desk.call('orbit:bot', expandedBotId) as Promise<OrbitCard | null>)
      .then((card) => {
        if (!alive || !card) return
        setBotMeta((prev) => ({
          ...prev,
          [expandedBotId]: {
            description: sanitizeOrbitBio(card.description || card.personality || ''),
            creatorId: card.creatorId || undefined,
          },
        }))
      })
      .catch(() => {})
    return () => { alive = false }
  }, [expandedBotId, botMeta])

  const { totalCharacters, totalChats, publishedCount, rpgCount, filteredEntries } = useMemo(() => {
    const byBot = new Map<string, OrbitChatSession[]>()
    let pubCount = 0
    let rpgTotal = 0
    for (const s of sessions) {
      if (s.isPublished) pubCount++
      if (s.rpg?.enabled || s.localOnly || s.id.startsWith('rpg_')) rpgTotal++
      const bId = String(s.botId || s.id).toLowerCase()
      const list = byBot.get(bId)
      if (list) list.push(s)
      else byBot.set(bId, [s])
    }

    const allEntries: BotEntry[] = []
    for (const [botId, botSessions] of byBot) {
      const sorted = [...botSessions].sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0))
      const first = sorted[0]
      const meta = botMeta[botId]
      allEntries.push({
        botId,
        botName: first?.botName || 'Character',
        botAvatar: first?.botAvatar || '',
        botDescription: meta?.description || sanitizeOrbitBio(first?.botDescription || ''),
        creatorId: meta?.creatorId || first?.creatorId || sorted.find((x) => x.creatorId)?.creatorId,
        isUnpublishedBot: sorted.some((x) => Boolean(x.isUnpublishedBot)),
        sessions: sorted,
        latestTs: sorted[0]?.updatedAt || sorted[0]?.createdAt || 0,
      })
    }

    const q = query.trim().toLowerCase()
    let entries = allEntries
    if (viewMode.kind === 'published') {
      entries = entries
        .map((e) => ({ ...e, sessions: e.sessions.filter((s) => Boolean(s.isPublished)) }))
        .filter((e) => e.sessions.length > 0)
    } else if (viewMode.kind === 'rpg') {
      entries = entries
        .map((e) => ({ ...e, sessions: e.sessions.filter((s) => Boolean(s.rpg?.enabled || s.localOnly || s.id.startsWith('rpg_'))) }))
        .filter((e) => e.sessions.length > 0)
    }
    if (q) {
      entries = entries.filter(
        (e) =>
          Boolean(transcriptHitBots[e.botId.toLowerCase()]) ||
          e.botName.toLowerCase().includes(q) ||
          e.botDescription.toLowerCase().includes(q) ||
          e.sessions.some(
            (s) =>
              (s.summary || '').toLowerCase().includes(q) ||
              (s.lastMessagePreview || '').toLowerCase().includes(q),
          ),
      )
    }

    if (sortBy === 'chats') {
      entries.sort((a, b) => b.sessions.length - a.sessions.length || b.latestTs - a.latestTs)
    } else if (sortBy === 'name') {
      entries.sort((a, b) => a.botName.localeCompare(b.botName))
    } else {
      entries.sort((a, b) => b.latestTs - a.latestTs)
    }

    return {
      totalCharacters: byBot.size,
      totalChats: sessions.length,
      publishedCount: pubCount,
      rpgCount: rpgTotal,
      filteredEntries: entries,
    }
  }, [sessions, viewMode.kind, query, sortBy, botMeta, transcriptHitBots])

  const activeFolder = viewMode.kind === 'folder' ? folders.find((f) => f.id === viewMode.folderId) || null : null
  const activeFolderSessions = useMemo(() => {
    if (viewMode.kind !== 'folder') return []
    const list = folderItems[viewMode.folderId] || []
    const q = query.trim().toLowerCase()
    const filtered = q
      ? list.filter(
          (s) =>
            (s.botName || '').toLowerCase().includes(q) ||
            (s.summary || '').toLowerCase().includes(q) ||
            (s.lastMessagePreview || '').toLowerCase().includes(q),
        )
      : list
    return [...filtered].sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0))
  }, [viewMode, folderItems, query])

  const handleCreateFolder = async () => {
    const clean = newFolderName.trim()
    if (!clean || folderBusy) return
    setFolderBusy(true)
    try {
      const res = (await desk.call('orbit:chats:folder:create', clean)) as {
        ok: boolean
        folder?: OrbitChatFolder
        error?: string
      }
      if (!res?.ok) {
        say?.(res?.error || 'Could not create folder')
        return
      }
      setNewFolderName('')
      setCreatingFolder(false)
      if (res.folder?.id) {
        setFolders((prev) => [...prev.filter((f) => f.id !== res.folder!.id), res.folder!])
        setViewMode({ kind: 'folder', folderId: res.folder.id })
      } else {
        await loadFolders()
      }
      say?.(`Created folder "${clean}"`)
    } catch (e) {
      say?.(e instanceof Error ? e.message : 'Could not create folder')
    } finally {
      setFolderBusy(false)
    }
  }

  const handleRenameFolder = async (folderId: string) => {
    const clean = renameDraft.trim()
    if (!clean || folderBusy) return
    setFolderBusy(true)
    try {
      const res = (await desk.call('orbit:chats:folder:rename', folderId, clean)) as { ok: boolean; error?: string }
      if (!res?.ok) {
        say?.(res?.error || 'Could not rename folder')
        return
      }
      setFolders((prev) => prev.map((f) => (f.id === folderId ? { ...f, name: clean } : f)))
      setRenamingFolderId(null)
      say?.(`Renamed folder to "${clean}"`)
    } catch (e) {
      say?.(e instanceof Error ? e.message : 'Could not rename folder')
    } finally {
      setFolderBusy(false)
    }
  }

  const handleDeleteFolder = async (folderId: string) => {
    if (folderBusy) return
    setFolderBusy(true)
    try {
      const res = (await desk.call('orbit:chats:folder:delete', folderId)) as { ok: boolean; error?: string }
      if (!res?.ok) {
        say?.(res?.error || 'Could not delete folder')
        return
      }
      setFolders((prev) => prev.filter((f) => f.id !== folderId))
      setFolderItems((prev) => {
        const next = { ...prev }
        delete next[folderId]
        return next
      })
      setConfirmDeleteFolderId(null)
      setFolderMenuOpen(false)
      setViewMode({ kind: 'all' })
      say?.('Folder deleted')
    } catch (e) {
      say?.(e instanceof Error ? e.message : 'Could not delete folder')
    } finally {
      setFolderBusy(false)
    }
  }

  const handleAddChatsToFolder = async (folder: OrbitChatFolder, chatIds: number[]) => {
    const cleanIds = Array.from(new Set(chatIds.filter((n) => Number.isFinite(n) && n > 0)))
    if (cleanIds.length === 0 || folderBusy) return
    setFolderBusy(true)
    try {
      const res = (await desk.call('orbit:chats:folder:addChats', folder.id, cleanIds)) as { ok: boolean; error?: string }
      if (!res?.ok) {
        say?.(res?.error || 'Could not add chat(s) to folder')
        return
      }
      setPickerSessionId(null)
      setBulkPickerOpen(false)
      setSelectedChatIds([])
      setSelectBotId(null)
      // Refresh folder counts & active folder list if cached
      void loadFolders()
      if (folderItems[folder.id] || (viewMode.kind === 'folder' && viewMode.folderId === folder.id)) {
        void loadFolderItems(folder.id)
      }
      say?.(`Added ${cleanIds.length} ${cleanIds.length === 1 ? 'chat' : 'chats'} to "${folder.name}"`)
    } catch (e) {
      say?.(e instanceof Error ? e.message : 'Could not add chat(s) to folder')
    } finally {
      setFolderBusy(false)
    }
  }

  const handleRemoveFromFolder = async (folderId: string, session: OrbitChatSession) => {
    const cid = getUpstreamChatId(session)
    if (!cid || folderBusy) return
    setFolderBusy(true)
    try {
      const res = (await desk.call('orbit:chats:folder:removeChat', folderId, cid)) as { ok: boolean; error?: string }
      if (!res?.ok) {
        say?.(res?.error || 'Could not remove chat from folder')
        return
      }
      setFolderItems((prev) => ({
        ...prev,
        [folderId]: (prev[folderId] || []).filter((s) => s.id !== session.id),
      }))
      setFolders((prev) =>
        prev.map((f) => (f.id === folderId ? { ...f, chatCount: Math.max(0, f.chatCount - 1) } : f)),
      )
      say?.('Removed from folder')
    } catch (e) {
      say?.(e instanceof Error ? e.message : 'Could not remove chat from folder')
    } finally {
      setFolderBusy(false)
    }
  }

  const toggleSelectChat = (session: OrbitChatSession) => {
    const cid = getUpstreamChatId(session)
    if (!cid) return
    setSelectedChatIds((prev) => (prev.includes(cid) ? prev.filter((x) => x !== cid) : [...prev, cid]))
  }

  const topSortLabel = sortBy === 'chats' ? 'Most Chats' : sortBy === 'name' ? 'Alphabetical' : 'Latest'

  const renderFolderPicker = (chatIds: number[], align: 'right' | 'up' = 'right') => (
    <div
      className={`orbit-folder-popover${align === 'up' ? ' is-up' : ''}`}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="orbit-folder-popover-head">Choose a folder</div>
      {folders.length === 0 ? (
        <div className="orbit-folder-popover-empty">
          <span>No folders yet</span>
          <button
            type="button"
            className="orbit-folder-popover-new"
            onClick={() => {
              setPickerSessionId(null)
              setBulkPickerOpen(false)
              setCreatingFolder(true)
            }}
          >
            <IconPlus /> Create folder
          </button>
        </div>
      ) : (
        <div className="orbit-folder-popover-list">
          {folders.map((f) => (
            <button
              key={f.id}
              type="button"
              className="orbit-folder-popover-opt"
              disabled={folderBusy}
              onClick={() => void handleAddChatsToFolder(f, chatIds)}
            >
              <IconFolder />
              <span className="grow">{f.name}</span>
              <small>{f.chatCount}</small>
            </button>
          ))}
        </div>
      )}
    </div>
  )

  return (
    <div className="orbit-chats-shell" ref={rootRef}>
      <div className="my-chats-view-wrapper orbit-chats-main">
        {viewMode.kind === 'folder' && activeFolder ? (
          <>
            <div className="orbit-folder-header">
              <div className="orbit-folder-header-meta">
                {renamingFolderId === activeFolder.id ? (
                  <form
                    className="orbit-folder-rename-form"
                    onSubmit={(e) => {
                      e.preventDefault()
                      void handleRenameFolder(activeFolder.id)
                    }}
                  >
                    <input
                      ref={renameInputRef}
                      className="orbit-input orbit-folder-inline-input"
                      value={renameDraft}
                      onChange={(e) => setRenameDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') setRenamingFolderId(null)
                      }}
                      placeholder="Folder name…"
                    />
                    <button type="submit" className="btn small" disabled={folderBusy || !renameDraft.trim()}>
                      Save
                    </button>
                    <button type="button" className="btn ghost small" onClick={() => setRenamingFolderId(null)}>
                      Cancel
                    </button>
                  </form>
                ) : (
                  <h2>{activeFolder.name}</h2>
                )}
                <span className="quiet" style={{ fontSize: 12.5 }}>
                  {activeFolder.chatCount} {activeFolder.chatCount === 1 ? 'conversation' : 'conversations'} in this folder
                </span>
              </div>

              <div className="orbit-folder-header-actions">
                <div className="my-chats-select-wrap">
                  <button
                    type="button"
                    className="orbit-folder-more-btn"
                    title="Folder options"
                    aria-label="Folder options"
                    onClick={(e) => {
                      e.stopPropagation()
                      setConfirmDeleteFolderId(null)
                      setFolderMenuOpen((v) => !v)
                    }}
                  >
                    <IconMore />
                  </button>
                  {folderMenuOpen && (
                    <div className="my-chats-select-menu">
                      <button
                        type="button"
                        className="my-chats-select-opt"
                        onClick={() => {
                          setFolderMenuOpen(false)
                          setRenameDraft(activeFolder.name)
                          setRenamingFolderId(activeFolder.id)
                        }}
                      >
                        <span>Rename folder</span>
                      </button>
                      {confirmDeleteFolderId === activeFolder.id ? (
                        <button
                          type="button"
                          className="my-chats-select-opt is-danger"
                          disabled={folderBusy}
                          onClick={() => void handleDeleteFolder(activeFolder.id)}
                        >
                          <span>Confirm delete?</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="my-chats-select-opt is-danger"
                          onClick={() => setConfirmDeleteFolderId(activeFolder.id)}
                        >
                          <span>Delete folder</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>

            {loadingFolderId === activeFolder.id && activeFolderSessions.length === 0 ? (
              <div className="orbit-folder-conv-list" aria-busy="true" aria-label="Loading folder conversations">
                {Array.from({ length: 5 }).map((_, i) => (
                  <div key={i} className="orbit-folder-conv-row is-skel" aria-hidden="true">
                    <span className="orbit-skel-circle orbit-folder-skel-ava" />
                    <div className="orbit-folder-skel-body">
                      <span className="orbit-skel-bar orbit-folder-skel-title" />
                      <span className="orbit-skel-bar orbit-folder-skel-line" />
                      <span className="orbit-skel-bar orbit-folder-skel-meta" />
                    </div>
                  </div>
                ))}
              </div>
            ) : folderError ? (
              <div className="orbit-folder-empty-box">
                <b>Could not load folder</b>
                <span>{folderError}</span>
                <button type="button" className="btn small" onClick={() => void loadFolderItems(activeFolder.id)}>
                  Retry
                </button>
              </div>
            ) : activeFolderSessions.length === 0 ? (
              <div className="orbit-folder-empty-box">
                <span className="orbit-folder-empty-icon"><IconFolder /></span>
                <b>Room for a new story</b>
                <span>Add conversations from All chats using the folder button next to a chat. They&apos;ll be waiting here whenever you need them.</span>
                <button type="button" className="btn small" onClick={() => setViewMode({ kind: 'all' })}>
                  Go to All chats
                </button>
              </div>
            ) : (
              <>
                <div className="orbit-folder-list-meta">
                  <span>Conversations</span>
                  <span>Most recent first</span>
                </div>
                <div className="orbit-folder-conv-list">
                  {activeFolderSessions.map((s) => {
                    const cid = getUpstreamChatId(s)
                    return (
                      <div
                        key={s.id}
                        className="orbit-folder-conv-row"
                        onClick={() => onOpenSession(s)}
                      >
                        <div className="my-chats-char-avatar">
                          {s.botAvatar ? (
                            <img src={s.botAvatar} alt={s.botName} onError={(e) => { e.currentTarget.style.display = 'none' }} />
                          ) : (
                            <OrbitCardFallbackAscii name={s.botName} />
                          )}
                        </div>
                        <div className="orbit-folder-conv-main">
                          <div className="orbit-folder-conv-top">
                            <span className="orbit-folder-conv-bot">{s.botName}</span>
                            {s.isUnpublishedBot && <span className="my-chats-unpub-badge">Unpublished</span>}
                          </div>
                          <div className="orbit-folder-conv-preview">
                            {s.summary?.trim() || s.lastMessagePreview?.trim() || 'No summary'}
                          </div>
                          <div className="orbit-folder-conv-foot">
                            <span>{formatOrbitDate(s.updatedAt || s.createdAt)}</span>
                            <span>·</span>
                            <span><IconChat /> {s.messageCount || 1}</span>
                            {s.personaName && (
                              <>
                                <span>·</span>
                                <span>as {s.personaName}</span>
                              </>
                            )}
                          </div>
                        </div>
                        <div className="orbit-folder-conv-actions" onClick={(e) => e.stopPropagation()}>
                          {cid && (
                            <div className="orbit-folder-picker-wrap">
                              <button
                                type="button"
                                className="my-chat-delete-btn"
                                title="Add to folder"
                                aria-label="Add to folder"
                                onClick={() => setPickerSessionId((cur) => (cur === s.id ? null : s.id))}
                              >
                                <IconFolderPlus />
                              </button>
                              {pickerSessionId === s.id && renderFolderPicker([cid])}
                            </div>
                          )}
                          <button
                            type="button"
                            className="my-chat-delete-btn"
                            title="Remove from folder"
                            aria-label="Remove from folder"
                            disabled={folderBusy}
                            onClick={() => void handleRemoveFromFolder(activeFolder.id, s)}
                          >
                            <IconClose />
                          </button>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </>
            )}
          </>
        ) : (
          <>
            {/* Top Row: Stat Pill + Search + Sort */}
            <div className="my-chats-header-row">
              <div className="my-chats-stat-pill">
                {totalCharacters} characters · {totalChats.toLocaleString()} chats
              </div>

              <div className="my-chats-controls-group">
                <div className="my-chats-select-wrap">
                  <button
                    type="button"
                    className="my-chats-select-btn"
                    onClick={(e) => {
                      e.stopPropagation()
                      setOpenDrawerSortId(null)
                      setTopSortOpen((v) => !v)
                    }}
                  >
                    <span>{topSortLabel}</span>
                    <span style={{ opacity: 0.6, fontSize: 10 }}>▾</span>
                  </button>

                  {topSortOpen && (
                    <div className="my-chats-select-menu">
                      {([
                        { id: 'latest', label: 'Latest' },
                        { id: 'chats', label: 'Most Chats' },
                        { id: 'name', label: 'Alphabetical' },
                      ] as const).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          className={`my-chats-select-opt${sortBy === opt.id ? ' on' : ''}`}
                          onClick={() => {
                            setSortBy(opt.id)
                            setTopSortOpen(false)
                          }}
                        >
                          <span>{opt.label}</span>
                          {sortBy === opt.id && <IconCheck />}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Grouped Character Accordion List */}
            <div className="my-chats-char-list">
              {filteredEntries.length === 0 ? (
                <div className="orbit-empty">
                  <b>No conversations found</b>
                  <span className="quiet" style={{ fontSize: 12.5 }}>
                    {viewMode.kind === 'published'
                      ? 'No published chats yet.'
                      : 'Start a character chat, or click Refresh to pull from JanitorAI.'}
                  </span>
                </div>
              ) : (
                (showAll ? filteredEntries : filteredEntries.slice(0, 15)).map((entry) => {
                  const isExpanded = expandedBotId === entry.botId
                  const isSelecting = selectBotId === entry.botId
                  const drawerSort: DrawerSort = drawerSorts[entry.botId] || 'latest'
                  const drawerSortLabel = drawerSort === 'oldest' ? 'Oldest' : drawerSort === 'count' ? 'Count' : 'Latest'

                  const sortedSessions = [...entry.sessions]
                  if (drawerSort === 'oldest') {
                    sortedSessions.sort((a, b) => (a.updatedAt || a.createdAt || 0) - (b.updatedAt || b.createdAt || 0))
                  } else if (drawerSort === 'count') {
                    sortedSessions.sort((a, b) => (b.messageCount || 1) - (a.messageCount || 1))
                  } else {
                    sortedSessions.sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0))
                  }

                  const grouped: { tag: string; list: OrbitChatSession[] }[] = []
                  const groupMap = new Map<string, OrbitChatSession[]>()
                  for (const s of sortedSessions) {
                    const tag = getTimeGroupTag(s.updatedAt || s.createdAt)
                    let bucket = groupMap.get(tag)
                    if (!bucket) {
                      bucket = []
                      groupMap.set(tag, bucket)
                      grouped.push({ tag, list: bucket })
                    }
                    bucket.push(s)
                  }

                  return (
                    <div key={entry.botId} className={`my-chats-char-card${isExpanded ? ' is-expanded' : ''}`}>
                      <button
                        type="button"
                        className="my-chats-char-summary-row"
                        onClick={() => {
                          if (isExpanded) {
                            setExpandedBotId(null)
                            if (selectBotId === entry.botId) {
                              setSelectBotId(null)
                              setSelectedChatIds([])
                            }
                          } else {
                            setExpandedBotId(entry.botId)
                          }
                        }}
                      >
                        <div className="my-chats-char-left">
                          <div className="my-chats-char-avatar">
                            {entry.botAvatar ? (
                              <img src={entry.botAvatar} alt={entry.botName} onError={(e) => { e.currentTarget.style.display = 'none' }} />
                            ) : (
                              <OrbitCardFallbackAscii name={entry.botName} />
                            )}
                          </div>
                          <div className="my-chats-char-meta">
                            <span className="my-chats-char-name">{entry.botName}</span>
                            <span className="my-chats-count-text">
                              <span className="my-chats-count-num">{entry.sessions.length}</span> {entry.sessions.length === 1 ? 'chat' : 'chats'}
                            </span>
                          </div>
                        </div>

                        <div className="my-chats-char-right">
                          {entry.isUnpublishedBot && <span className="my-chats-unpub-badge">Unpublished</span>}
                          <span className="my-chats-accordion-arrow">▼</span>
                        </div>
                      </button>

                      {isExpanded && (
                        <div className="my-chats-expanded-body">
                          <div className="my-chats-dossier-box">
                            <div className="my-chats-dossier-desc">
                              {entry.botDescription
                                ? (entry.botDescription.length > 320 ? `${entry.botDescription.slice(0, 320)}…` : entry.botDescription)
                                : 'Open Character Page to inspect full scenario and definition details.'}
                            </div>
                            <div className="my-chats-dossier-actions">
                              {onStartNewChat && (
                                <button
                                  type="button"
                                  className="my-chats-action-pill-btn"
                                  onClick={() => onStartNewChat(entry.botId, entry.sessions[0])}
                                  title="Start a new chat with this character and choose your persona"
                                >
                                  + New Chat
                                </button>
                              )}
                              <button
                                type="button"
                                className="my-chats-action-pill-btn"
                                onClick={() => onOpenBotId(entry.botId)}
                              >
                                Character Page
                              </button>
                              {entry.isUnpublishedBot && (
                                <button
                                  type="button"
                                  className="my-chats-action-pill-btn"
                                  disabled={pullingDatacatId === entry.botId}
                                  title="Opens this bot on Datacat — complete the check, click Download, and Sunless imports all intros automatically"
                                  onClick={async () => {
                                    setPullingDatacatId(entry.botId)
                                    try {
                                      const res = (await desk.call('orbit:datacat:pullCard', entry.botId)) as {
                                        ok: boolean
                                        canceled?: boolean
                                        intros?: number
                                        error?: string
                                      }
                                      if (!res || res.canceled) return
                                      if (!res.ok) {
                                        say?.(res.error || 'Could not pull card from Datacat')
                                        return
                                      }
                                      say?.(`Imported from Datacat · ${res.intros ?? 0} intros`)
                                      onOpenBotId(entry.botId)
                                    } catch (e) {
                                      say?.(e instanceof Error ? e.message : 'Datacat import failed')
                                    } finally {
                                      setPullingDatacatId((cur) => (cur === entry.botId ? null : cur))
                                    }
                                  }}
                                >
                                  {pullingDatacatId === entry.botId ? 'Waiting for download…' : 'Pull from Datacat'}
                                </button>
                              )}
                              {entry.creatorId && (
                                <button
                                  type="button"
                                  className="my-chats-action-pill-btn"
                                  onClick={() => onOpenCreatorId(entry.creatorId!)}
                                >
                                  Creator Profile
                                </button>
                              )}
                            </div>
                          </div>

                          <div className="my-chats-drawer-sort-row orbit-chats-drawer-bar">
                            <div className="my-chats-select-wrap">
                              <button
                                type="button"
                                className="my-chats-select-btn small"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  setTopSortOpen(false)
                                  setOpenDrawerSortId((cur) => (cur === entry.botId ? null : entry.botId))
                                }}
                              >
                                <span>{drawerSortLabel}</span>
                                <span style={{ opacity: 0.6, fontSize: 10 }}>▾</span>
                              </button>
                              {openDrawerSortId === entry.botId && (
                                <div className="my-chats-select-menu left">
                                  {([
                                    { id: 'latest', label: 'Latest' },
                                    { id: 'oldest', label: 'Oldest' },
                                    { id: 'count', label: 'Count' },
                                  ] as const).map((opt) => (
                                    <button
                                      key={opt.id}
                                      type="button"
                                      className={`my-chats-select-opt${drawerSort === opt.id ? ' on' : ''}`}
                                      onClick={() => {
                                        setDrawerSorts((prev) => ({ ...prev, [entry.botId]: opt.id }))
                                        setOpenDrawerSortId(null)
                                      }}
                                    >
                                      <span>{opt.label}</span>
                                      {drawerSort === opt.id && <IconCheck />}
                                    </button>
                                  ))}
                                </div>
                              )}
                            </div>

                            <button
                              type="button"
                              className={`orbit-chats-select-toggle${isSelecting ? ' is-on' : ''}`}
                              onClick={() => {
                                if (isSelecting) {
                                  setSelectBotId(null)
                                  setSelectedChatIds([])
                                  setBulkPickerOpen(false)
                                } else {
                                  setSelectBotId(entry.botId)
                                  setSelectedChatIds([])
                                  setPickerSessionId(null)
                                }
                              }}
                            >
                              <IconCheck />
                              <span>{isSelecting ? 'Done' : 'Select'}</span>
                            </button>
                          </div>

                          {grouped.map((g) => (
                            <div key={g.tag} className="my-chats-time-group">
                              <div className="my-chats-time-tag">{g.tag}</div>
                              <div className="my-chats-sessions-list">
                                {g.list.map((s) => {
                                  const cid = getUpstreamChatId(s)
                                  const isPicked = cid !== null && selectedChatIds.includes(cid)
                                  return (
                                    <div
                                      key={s.id}
                                      className={`my-chat-session-row${isPicked ? ' is-selected' : ''}`}
                                      onClick={() => {
                                        if (isSelecting) toggleSelectChat(s)
                                        else onOpenSession(s)
                                      }}
                                    >
                                      <div className="my-chat-session-left">
                                        {isSelecting ? (
                                          <span className={`orbit-chat-checkbox${isPicked ? ' is-checked' : ''}`}>
                                            {isPicked && <IconCheck />}
                                          </span>
                                        ) : (
                                          <span className="my-chat-chat-icon"><IconChat /></span>
                                        )}
                                        <div className="my-chat-text-col">
                                          <span className="my-chat-time-label">
                                            {formatOrbitDate(s.updatedAt || s.createdAt)}
                                            {(s.rpg?.enabled || s.localOnly || s.id.startsWith('rpg_')) && (
                                              <span className="orbit-rpg-badge">RPG · LOCAL</span>
                                            )}
                                          </span>
                                          <span className="my-chat-summary-preview">
                                            {s.rpgState?.scene?.location
                                              ? `Ep. ${String(s.rpgState.currentEpisode).padStart(2, '0')} · ${s.rpgState.scene.location} · ${s.rpgState.scene.clock}`
                                              : s.summary?.trim() || s.lastMessagePreview?.trim() || 'No summary'}
                                          </span>
                                        </div>
                                      </div>

                                      <div className="my-chat-session-right" onClick={(e) => e.stopPropagation()}>
                                        {s.personaAvatar && (
                                          <img
                                            src={s.personaAvatar}
                                            alt={s.personaName || 'Persona'}
                                            title={s.personaName || 'Persona'}
                                            className="my-chat-persona-bubble"
                                            onError={(e) => { e.currentTarget.style.display = 'none' }}
                                          />
                                        )}
                                        <span className="my-chat-msg-count-chip" title="Messages">
                                          <IconChat /> {s.messageCount || 1}
                                        </span>
                                        {!isSelecting && cid && (
                                          <div className="orbit-folder-picker-wrap">
                                            <button
                                              type="button"
                                              className="my-chat-delete-btn"
                                              title="Add to folder"
                                              aria-label="Add to folder"
                                              onClick={() => setPickerSessionId((cur) => (cur === s.id ? null : s.id))}
                                            >
                                              <IconFolderPlus />
                                            </button>
                                            {pickerSessionId === s.id && renderFolderPicker([cid])}
                                          </div>
                                        )}
                                        {!isSelecting && (
                                          confirmId === s.id ? (
                                            <button
                                              type="button"
                                              className="my-chat-confirm-del"
                                              onClick={() => {
                                                setConfirmId(null)
                                                onDeleteSession(s.id)
                                              }}
                                            >
                                              Delete?
                                            </button>
                                          ) : (
                                            <button
                                              type="button"
                                              className="my-chat-delete-btn"
                                              title="Delete Chat"
                                              onClick={() => setConfirmId(s.id)}
                                            >
                                              <IconClose />
                                            </button>
                                          )
                                        )}
                                      </div>
                                    </div>
                                  )
                                })}
                              </div>
                            </div>
                          ))}

                          {isSelecting && selectedChatIds.length > 0 && (
                            <div className="orbit-chats-bulk-bar">
                              <span>{selectedChatIds.length} selected</span>
                              <button
                                type="button"
                                className="btn ghost small"
                                onClick={() => setSelectedChatIds([])}
                              >
                                Clear
                              </button>
                              <div className="orbit-folder-picker-wrap">
                                <button
                                  type="button"
                                  className="btn small"
                                  disabled={folderBusy}
                                  onClick={() => setBulkPickerOpen((v) => !v)}
                                >
                                  <IconFolderPlus /> Add to folder
                                </button>
                                {bulkPickerOpen && renderFolderPicker(selectedChatIds, 'up')}
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )
                })
              )}
            </div>

            {!showAll && filteredEntries.length > 15 && (
              <div style={{ display: 'flex', justifyContent: 'center', paddingTop: 4 }}>
                <button type="button" className="btn quiet" onClick={() => setShowAll(true)}>
                  Load all ({filteredEntries.length - 15} more characters)
                </button>
              </div>
            )}
          </>
        )}
      </div>

      {/* Right Rail: Search + Navigation + Chat Folders */}
      <aside className="orbit-scripts-rail orbit-chats-rail" aria-label="Chats navigation and folders">
        <div className="orbit-scripts-rail-group">
          <label className="search">
            <IconSearch />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={viewMode.kind === 'folder' ? 'Filter folder…' : 'Search chats…'}
            />
          </label>
        </div>

        <div className="orbit-chats-rail-nav">
          <button
            type="button"
            className={`orbit-chats-rail-item${viewMode.kind === 'all' ? ' on' : ''}`}
            onClick={() => setViewMode({ kind: 'all' })}
          >
            <IconChat />
            <span className="grow">All chats</span>
            <small>{totalChats.toLocaleString()}</small>
          </button>
          <button
            type="button"
            className={`orbit-chats-rail-item${viewMode.kind === 'rpg' ? ' on' : ''}`}
            onClick={() => setViewMode({ kind: 'rpg' })}
          >
            <IconRpgCompass size={14} />
            <span className="grow">RPG Chats</span>
            <small>{rpgCount}</small>
          </button>
          <button
            type="button"
            className={`orbit-chats-rail-item${viewMode.kind === 'published' ? ' on' : ''}`}
            onClick={() => setViewMode({ kind: 'published' })}
          >
            <IconGlobe />
            <span className="grow">Published Chats</span>
            <small>{publishedCount}</small>
          </button>
          <input
            ref={importRpgInputRef}
            type="file"
            accept=".json,application/json"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0]
              e.target.value = ''
              void handleImportRpgFile(f)
            }}
          />
          <button
            type="button"
            className="orbit-chats-rail-item"
            onClick={() => importRpgInputRef.current?.click()}
            title="Import a local .json RPG campaign backup"
          >
            <IconPlus />
            <span className="grow">Import RPG</span>
          </button>
        </div>

        <div className="orbit-chats-rail-divider" />

        <div className="orbit-scripts-rail-group">
          <div className="orbit-chats-folders-head">
            <span className="orbit-scripts-rail-label">FOLDERS</span>
            <button
              type="button"
              className="orbit-chats-folder-add-btn"
              title="New folder"
              aria-label="New folder"
              onClick={() => {
                setCreatingFolder((v) => !v)
                setNewFolderName('')
              }}
            >
              <IconPlus />
            </button>
          </div>

          {creatingFolder && (
            <form
              className="orbit-chats-folder-create"
              onSubmit={(e) => {
                e.preventDefault()
                void handleCreateFolder()
              }}
            >
              <input
                ref={createInputRef}
                className="orbit-input orbit-folder-inline-input"
                placeholder="Folder name…"
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setCreatingFolder(false)
                    setNewFolderName('')
                  }
                }}
              />
              <div className="orbit-chats-folder-create-actions">
                <button type="submit" className="btn small" disabled={folderBusy || !newFolderName.trim()}>
                  Create
                </button>
                <button
                  type="button"
                  className="btn ghost small"
                  onClick={() => {
                    setCreatingFolder(false)
                    setNewFolderName('')
                  }}
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          {loadingFolders && folders.length === 0 ? (
            <div className="orbit-chats-folder-skel-list" aria-hidden="true">
              {Array.from({ length: 3 }).map((_, i) => (
                <div key={i} className="orbit-chats-folder-skel-row">
                  <span className="orbit-skel-bar" style={{ width: 14, height: 14, borderRadius: 4 }} />
                  <span className="orbit-skel-bar" style={{ flex: 1, height: 10 }} />
                </div>
              ))}
            </div>
          ) : foldersError ? (
            <div className="orbit-chats-folder-empty">
              <span>{foldersError}</span>
              <button type="button" className="btn small quiet" onClick={() => void loadFolders()}>
                Retry
              </button>
            </div>
          ) : folders.length === 0 ? (
            <div className="orbit-chats-folder-empty">
              <IconFolderPlus />
              <span>No folders yet.</span>
            </div>
          ) : (
            <div className="orbit-chats-folder-list">
              {folders.map((f) => {
                const isActive = viewMode.kind === 'folder' && viewMode.folderId === f.id
                return (
                  <button
                    key={f.id}
                    type="button"
                    className={`orbit-chats-rail-item${isActive ? ' on' : ''}`}
                    onClick={() => setViewMode({ kind: 'folder', folderId: f.id })}
                  >
                    <IconFolder />
                    <span className="grow truncate">{f.name}</span>
                    <small>{f.chatCount}</small>
                  </button>
                )
              })}
            </div>
          )}
        </div>
      </aside>
    </div>
  )
}
