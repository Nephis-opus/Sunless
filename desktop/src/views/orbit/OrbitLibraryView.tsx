import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { OrbitCard, OrbitExclusiveCover, OrbitLibraryFolder } from '../../../shared/orbit'
import { desk } from '../../lib/desk'
import {
  IconCheck,
  IconDownload,
  IconFolder,
  IconFolderPlus,
  IconLibrary,
  IconMore,
  IconPlus,
  IconSearch,
} from '../../ui/icons'
import { OrbitCardSkeletonGrid, OrbitCardTile } from './OrbitCardTile'
import { GRID_PAGE_SIZE, OrbitPagination, scrollOrbitToTop } from './OrbitPagination'

type LibViewMode =
  | { kind: 'all' }
  | { kind: 'downloaded' }
  | { kind: 'unfoldered' }
  | { kind: 'folder'; folderId: string }

export function OrbitLibraryView({
  library,
  loadingLibrary,
  exclusiveCovers,
  showExclusiveCovers = true,
  onOpenBot,
  onOpenCreator,
  onToggleSave,
  onDownloadPng,
  say,
}: {
  library: OrbitCard[]
  loadingLibrary: boolean
  exclusiveCovers?: Record<string, OrbitExclusiveCover>
  showExclusiveCovers?: boolean
  onOpenBot: (bot: OrbitCard) => void
  onOpenCreator: (creatorId: string) => void
  onToggleSave: (bot: OrbitCard) => void
  onDownloadPng: (bot: OrbitCard) => void
  say: (msg: string) => void
}) {
  const [folders, setFolders] = useState<OrbitLibraryFolder[]>([])
  const [downloaded, setDownloaded] = useState<OrbitCard[]>([])
  const [loadingDownloaded, setLoadingDownloaded] = useState(false)
  const [foldersError, setFoldersError] = useState('')
  const [foldersRetrySeq, setFoldersRetrySeq] = useState(0)
  const [viewMode, setViewMode] = useState<LibViewMode>({ kind: 'all' })
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const [creatingFolder, setCreatingFolder] = useState(false)
  const [newFolderName, setNewFolderName] = useState('')
  const [folderMenuOpen, setFolderMenuOpen] = useState(false)
  const [renamingFolderId, setRenamingFolderId] = useState<string | null>(null)
  const [renameDraft, setRenameDraft] = useState('')
  const [confirmDeleteFolderId, setConfirmDeleteFolderId] = useState<string | null>(null)
  const [assignBot, setAssignBot] = useState<OrbitCard | null>(null)
  const [modalNewFolder, setModalNewFolder] = useState('')

  const rootRef = useRef<HTMLDivElement>(null)
  const createInputRef = useRef<HTMLInputElement>(null)
  const renameInputRef = useRef<HTMLInputElement>(null)
  const modalInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    let alive = true
    setFoldersError('')
    void (desk.call('orbit:library:folders') as Promise<OrbitLibraryFolder[]>)
      .then((list) => {
        if (!alive) return
        if (Array.isArray(list)) setFolders(list)
        else setFoldersError('Could not load folders.')
      })
      .catch((e) => {
        if (!alive) return
        setFoldersError(e instanceof Error ? e.message : 'Could not load folders.')
      })
    return () => {
      alive = false
    }
  }, [foldersRetrySeq])

  useEffect(() => {
    let alive = true
    if (viewMode.kind === 'downloaded') setLoadingDownloaded(true)
    void (desk.call('orbit:library:downloaded', '') as Promise<OrbitCard[]>)
      .then((list) => {
        if (!alive || !Array.isArray(list)) return
        setDownloaded(list)
      })
      .catch(() => {})
      .finally(() => {
        if (alive) setLoadingDownloaded(false)
      })
    return () => {
      alive = false
    }
  }, [viewMode.kind])

  useEffect(() => {
    if (!assignBot) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setAssignBot(null)
    }
    addEventListener('keydown', onKey)
    if (folders.length === 0) modalInputRef.current?.focus()
    return () => removeEventListener('keydown', onKey)
  }, [assignBot, folders.length])

  useEffect(() => {
    if (creatingFolder) createInputRef.current?.focus()
  }, [creatingFolder])

  useEffect(() => {
    if (renamingFolderId) renameInputRef.current?.focus()
  }, [renamingFolderId])

  useEffect(() => {
    const closeMenus = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) {
        setFolderMenuOpen(false)
      }
    }
    addEventListener('pointerdown', closeMenus)
    return () => removeEventListener('pointerdown', closeMenus)
  }, [])

  useEffect(() => {
    setPage(1)
    setFolderMenuOpen(false)
    setRenamingFolderId(null)
    setConfirmDeleteFolderId(null)
  }, [viewMode.kind, viewMode.kind === 'folder' ? viewMode.folderId : '', query])

  const savedIdSet = useMemo(() => new Set(library.map((c) => c.id.toLowerCase())), [library])

  const folderedIdSet = useMemo(() => {
    const s = new Set<string>()
    for (const f of folders) {
      for (const bid of f.botIds) {
        if (savedIdSet.has(bid.toLowerCase())) s.add(bid.toLowerCase())
      }
    }
    return s
  }, [folders, savedIdSet])

  const unfolderedCount = useMemo(
    () => library.filter((c) => !folderedIdSet.has(c.id.toLowerCase())).length,
    [library, folderedIdSet],
  )

  const activeFolder = viewMode.kind === 'folder' ? folders.find((f) => f.id === viewMode.folderId) || null : null

  const filtered = useMemo(() => {
    let list = viewMode.kind === 'downloaded' ? downloaded : library
    if (viewMode.kind === 'unfoldered') {
      list = list.filter((c) => !folderedIdSet.has(c.id.toLowerCase()))
    } else if (viewMode.kind === 'folder') {
      const f = folders.find((x) => x.id === viewMode.folderId)
      const set = new Set((f?.botIds || []).map((x) => x.toLowerCase()))
      list = list.filter((c) => set.has(c.id.toLowerCase()))
    }
    const q = query.trim().toLowerCase()
    if (q) {
      list = list.filter(
        (c) =>
          c.name.toLowerCase().includes(q) ||
          (c.creatorName || '').toLowerCase().includes(q),
      )
    }
    return list
  }, [library, downloaded, viewMode, folders, folderedIdSet, query])

  const totalPages = Math.max(1, Math.ceil(filtered.length / GRID_PAGE_SIZE))
  const safePage = Math.min(page, totalPages)
  const paged = filtered.slice((safePage - 1) * GRID_PAGE_SIZE, safePage * GRID_PAGE_SIZE)

  const goToPage = (next: number) => {
    const clamped = Math.max(1, Math.min(next, totalPages))
    if (clamped === safePage) return
    scrollOrbitToTop()
    setPage(clamped)
  }

  const handleCreateFolder = async (name: string, opts?: { openAfter?: boolean; assignBotId?: string }) => {
    const clean = name.trim()
    if (!clean) return
    try {
      const res = (await desk.call('orbit:library:folder:create', clean)) as {
        ok: boolean
        folder?: OrbitLibraryFolder
        folders?: OrbitLibraryFolder[]
        error?: string
      }
      if (!res?.ok) {
        say(res?.error || 'Could not create folder')
        return
      }
      if (Array.isArray(res.folders)) setFolders(res.folders)
      if (opts?.assignBotId && res.folder?.id) {
        const toggleRes = (await desk.call('orbit:library:folder:toggleBot', res.folder.id, opts.assignBotId)) as {
          ok: boolean
          folders?: OrbitLibraryFolder[]
          error?: string
        }
        if (Array.isArray(toggleRes?.folders)) setFolders(toggleRes.folders)
        if (!toggleRes?.ok) {
          say(toggleRes?.error || `Created "${clean}", but could not add card`)
          return
        }
        say(`Added to "${clean}"`)
        return
      }
      setNewFolderName('')
      setCreatingFolder(false)
      if (opts?.openAfter && res.folder?.id) {
        setViewMode({ kind: 'folder', folderId: res.folder.id })
      }
      say(`Created folder "${clean}"`)
    } catch (e) {
      say(e instanceof Error ? e.message : 'Could not create folder')
    }
  }

  const handleRenameFolder = async (folderId: string) => {
    const clean = renameDraft.trim()
    if (!clean) return
    try {
      const res = (await desk.call('orbit:library:folder:rename', folderId, clean)) as {
        ok: boolean
        folders?: OrbitLibraryFolder[]
        error?: string
      }
      if (!res?.ok) {
        say(res?.error || 'Could not rename folder')
        return
      }
      if (Array.isArray(res.folders)) setFolders(res.folders)
      setRenamingFolderId(null)
      say(`Renamed folder to "${clean}"`)
    } catch (e) {
      say(e instanceof Error ? e.message : 'Could not rename folder')
    }
  }

  const handleDeleteFolder = async (folderId: string) => {
    try {
      const res = (await desk.call('orbit:library:folder:delete', folderId)) as {
        ok: boolean
        folders?: OrbitLibraryFolder[]
        error?: string
      }
      if (!res?.ok) {
        say(res?.error || 'Could not delete folder')
        return
      }
      if (Array.isArray(res.folders)) setFolders(res.folders)
      setConfirmDeleteFolderId(null)
      setFolderMenuOpen(false)
      setViewMode({ kind: 'all' })
      say('Folder deleted')
    } catch (e) {
      say(e instanceof Error ? e.message : 'Could not delete folder')
    }
  }

  const handleToggleBotInFolder = async (folder: OrbitLibraryFolder, botId: string) => {
    try {
      const res = (await desk.call('orbit:library:folder:toggleBot', folder.id, botId)) as {
        ok: boolean
        added?: boolean
        folders?: OrbitLibraryFolder[]
        error?: string
      }
      if (!res?.ok) {
        say(res?.error || 'Could not update folder')
        return
      }
      if (Array.isArray(res.folders)) setFolders(res.folders)
      say(res.added ? `Added to "${folder.name}"` : `Removed from "${folder.name}"`)
    } catch (e) {
      say(e instanceof Error ? e.message : 'Could not update folder')
    }
  }

  const folderSavedCount = (f: OrbitLibraryFolder) =>
    f.botIds.filter((id) => savedIdSet.has(id.toLowerCase())).length

  return (
    <div className="orbit-chats-shell" ref={rootRef}>
      <div className="orbit-chats-main orbit-lib-main">
        {viewMode.kind === 'folder' && activeFolder && (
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
                  <button type="submit" className="btn small" disabled={!renameDraft.trim()}>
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
                {folderSavedCount(activeFolder)} saved {folderSavedCount(activeFolder) === 1 ? 'card' : 'cards'} in this folder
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
        )}

        {(viewMode.kind === 'downloaded' ? loadingDownloaded && downloaded.length === 0 : loadingLibrary && library.length === 0) ? (
          <OrbitCardSkeletonGrid count={GRID_PAGE_SIZE} />
        ) : filtered.length === 0 ? (
          viewMode.kind === 'folder' && activeFolder ? (
            <div className="orbit-folder-empty-box">
              <span className="orbit-folder-empty-icon"><IconFolder /></span>
              <b>Empty folder</b>
              <span>Click the folder icon on any saved card to add it here.</span>
              <button type="button" className="btn small" onClick={() => setViewMode({ kind: 'all' })}>
                Go to All saved
              </button>
            </div>
          ) : (
            <div className="orbit-empty">
              <b>
                {query.trim()
                  ? viewMode.kind === 'downloaded'
                    ? 'No downloaded cards match that search'
                    : 'No saved cards match that search'
                  : viewMode.kind === 'downloaded'
                    ? 'No downloaded bots yet'
                    : viewMode.kind === 'unfoldered'
                      ? 'Every saved card is in a folder'
                      : 'No saved cards yet'}
              </b>
              <span className="quiet" style={{ fontSize: 12.5 }}>
                {query.trim()
                  ? 'Try another name or creator handle.'
                  : viewMode.kind === 'downloaded'
                    ? 'Pull a character card from Archived Characters in Discover to find it here even without starting a chat.'
                    : viewMode.kind === 'unfoldered'
                      ? 'Switch to All saved to browse all bookmarked cards.'
                      : 'Bookmark any character card from Discover to keep it here.'}
              </span>
            </div>
          )
        ) : (
          <>
            <div className="orbit-grid">
              {paged.map((c) => {
                const isSaved = savedIdSet.has(c.id.toLowerCase())
                return (
                <OrbitCardTile
                  key={c.id}
                  card={c}
                  saved={isSaved}
                  exclusiveCoverUrl={showExclusiveCovers ? exclusiveCovers?.[c.id.toLowerCase()]?.url : undefined}
                  topLeftSlot={isSaved ? (
                    <button
                      type="button"
                      className={`orbit-card-action-btn${folderedIdSet.has(c.id.toLowerCase()) ? ' is-in-folder' : ''}`}
                      title="Organize in folders"
                      aria-label="Organize in folders"
                      onClick={(e) => {
                        e.stopPropagation()
                        setModalNewFolder('')
                        setAssignBot(c)
                      }}
                    >
                      <IconFolderPlus />
                    </button>
                  ) : undefined}
                  onOpenBot={onOpenBot}
                  onOpenCreator={onOpenCreator}
                  onToggleSave={onToggleSave}
                  onDownloadPng={onDownloadPng}
                />
                )
              })}
            </div>
            <OrbitPagination
              page={safePage}
              totalPages={totalPages}
              totalItems={filtered.length}
              onChange={goToPage}
            />
          </>
        )}
      </div>

      {/* Right Rail: Search + Library Nav + Local Folders */}
      <aside className="orbit-scripts-rail orbit-chats-rail" aria-label="Library navigation and folders">
        <div className="orbit-scripts-rail-group">
          <label className="search">
            <IconSearch />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={
                viewMode.kind === 'folder'
                  ? 'Filter folder…'
                  : viewMode.kind === 'downloaded'
                    ? 'Search downloaded…'
                    : 'Search library…'
              }
            />
          </label>
        </div>

        <div className="orbit-chats-rail-nav">
          <button
            type="button"
            className={`orbit-chats-rail-item${viewMode.kind === 'all' ? ' on' : ''}`}
            onClick={() => setViewMode({ kind: 'all' })}
          >
            <IconLibrary />
            <span className="grow">All saved</span>
            <small>{library.length}</small>
          </button>
          <button
            type="button"
            className={`orbit-chats-rail-item${viewMode.kind === 'downloaded' ? ' on' : ''}`}
            onClick={() => setViewMode({ kind: 'downloaded' })}
          >
            <IconDownload />
            <span className="grow">Downloaded</span>
            <small>{downloaded.length}</small>
          </button>
          <button
            type="button"
            className={`orbit-chats-rail-item${viewMode.kind === 'unfoldered' ? ' on' : ''}`}
            onClick={() => setViewMode({ kind: 'unfoldered' })}
          >
            <IconFolder />
            <span className="grow">Unfoldered</span>
            <small>{unfolderedCount}</small>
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
                void handleCreateFolder(newFolderName, { openAfter: true })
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
                <button type="submit" className="btn small" disabled={!newFolderName.trim()}>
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

          {foldersError ? (
            <div className="orbit-chats-folder-empty">
              <span>{foldersError}</span>
              <button
                type="button"
                className="btn small quiet"
                onClick={() => setFoldersRetrySeq((n) => n + 1)}
              >
                Retry
              </button>
            </div>
          ) : folders.length === 0 ? (
            <div className="orbit-chats-folder-empty">
              <IconFolderPlus />
              <span>Group saved cards into local folders.</span>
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
                    <small>{folderSavedCount(f)}</small>
                  </button>
                )
              })}
            </div>
          )}
        </div>
      </aside>

      {assignBot && createPortal(
        <div
          className="orbit-modal-backdrop"
          onClick={() => setAssignBot(null)}
        >
          <div
            className="orbit-modal orbit-lib-folder-modal"
            role="dialog"
            aria-modal="true"
            aria-label="Organize in folders"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="orbit-modal-head">
              <div>
                <h3>Folders</h3>
                <p className="quiet">{assignBot.name}</p>
              </div>
              <button type="button" className="iconbtn" aria-label="Close" onClick={() => setAssignBot(null)}>
                ✕
              </button>
            </div>

            <div className="orbit-lib-folder-checks">
              {folders.length === 0 ? (
                <p className="quiet" style={{ fontSize: 12.5, margin: '4px 0' }}>
                  No folders yet — create one below.
                </p>
              ) : (
                folders.map((f) => {
                  const inside = f.botIds.includes(assignBot.id.toLowerCase())
                  return (
                    <button
                      key={f.id}
                      type="button"
                      className={`orbit-lib-folder-check-row${inside ? ' on' : ''}`}
                      onClick={() => void handleToggleBotInFolder(f, assignBot.id)}
                    >
                      <span className={`orbit-chat-checkbox${inside ? ' is-checked' : ''}`}>
                        {inside && <IconCheck />}
                      </span>
                      <IconFolder />
                      <span className="grow truncate">{f.name}</span>
                      <small>{folderSavedCount(f)}</small>
                    </button>
                  )
                })
              )}
            </div>

            <form
              className="orbit-lib-folder-new-row"
              onSubmit={(e) => {
                e.preventDefault()
                const clean = modalNewFolder.trim()
                if (!clean) return
                setModalNewFolder('')
                void handleCreateFolder(clean, { assignBotId: assignBot.id })
              }}
            >
              <input
                ref={modalInputRef}
                className="orbit-input orbit-folder-inline-input"
                placeholder="New folder name…"
                value={modalNewFolder}
                onChange={(e) => setModalNewFolder(e.target.value)}
              />
              <button type="submit" className="btn small" disabled={!modalNewFolder.trim()}>
                <IconPlus /> Add
              </button>
            </form>

            <div className="orbit-modal-foot">
              <button type="button" className="btn small" onClick={() => setAssignBot(null)}>
                Done
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </div>
  )
}
