import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import { createPortal } from 'react-dom'
import type { OrbitMediaFile, OrbitMediaFolder } from '../../../shared/orbit'
import { desk } from '../../lib/desk'
import { Loader } from '../../ui/bits'
import {
  IconCheck,
  IconCopy,
  IconFolder,
  IconPlus,
  IconReload,
  IconSearch,
} from '../../ui/icons'
import { ChoiceSelect } from '../../ui/Select'
import { OrbitPagination } from './OrbitPagination'

type SortMode = 'latest' | 'oldest' | 'name'

type PendingUpload = {
  tempId: string
  mediaId?: string
  name: string
  previewUrl: string
  folderId: string | null
  status: 'uploading' | 'processing' | 'error'
  error?: string
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const fr = new FileReader()
    fr.onload = () => {
      const s = String(fr.result || '')
      const comma = s.indexOf(',')
      resolve(comma >= 0 ? s.slice(comma + 1) : s)
    }
    fr.onerror = () => reject(new Error('Failed to read image'))
    fr.readAsDataURL(file)
  })
}

export function OrbitMediaLibraryView({
  say,
}: {
  say: (msg: string) => void
}) {
  const [folders, setFolders] = useState<OrbitMediaFolder[]>([])
  const [files, setFiles] = useState<OrbitMediaFile[]>([])
  const [activeFolderId, setActiveFolderId] = useState<string | null>(null)
  const [page, setPage] = useState(1)
  const [total, setTotal] = useState<number | undefined>(undefined)
  const [totalPages, setTotalPages] = useState(1)
  const [loading, setLoading] = useState(true)
  const [loadErr, setLoadErr] = useState('')

  const [search, setSearch] = useState('')
  const [sort, setSort] = useState<SortMode>('latest')
  const [pendingUploads, setPendingUploads] = useState<PendingUpload[]>([])
  const [dragOver, setDragOver] = useState(false)
  const [copiedId, setCopiedId] = useState<string | null>(null)

  const [creatingFolder, setCreatingFolder] = useState(false)
  const [newFolderName, setNewFolderName] = useState('')
  const [renamingFolderId, setRenamingFolderId] = useState<string | null>(null)
  const [renameFolderDraft, setRenameFolderDraft] = useState('')
  const [confirmDeleteFolderId, setConfirmDeleteFolderId] = useState<string | null>(null)

  const [previewFile, setPreviewFile] = useState<OrbitMediaFile | null>(null)
  const [renamingFileId, setRenamingFileId] = useState<string | null>(null)
  const [renameFileDraft, setRenameFileDraft] = useState('')
  const [moveFile, setMoveFile] = useState<OrbitMediaFile | null>(null)
  const [confirmDeleteFileId, setConfirmDeleteFileId] = useState<string | null>(null)

  const uploadInputRef = useRef<HTMLInputElement>(null)
  const createInputRef = useRef<HTMLInputElement>(null)
  const objectUrlsRef = useRef<Set<string>>(new Set())
  const uploadChainRef = useRef<Promise<void>>(Promise.resolve())
  const viewRef = useRef<{ folderId: string | null; page: number }>({ folderId: null, page: 1 })
  const mountedRef = useRef(true)

  useEffect(() => {
    viewRef.current = { folderId: activeFolderId, page }
  }, [activeFolderId, page])

  useEffect(() => {
    mountedRef.current = true
    const urls = objectUrlsRef.current
    return () => {
      mountedRef.current = false
      for (const u of urls) URL.revokeObjectURL(u)
      urls.clear()
    }
  }, [])

  const revokePreview = useCallback((url: string) => {
    if (!objectUrlsRef.current.has(url)) return
    objectUrlsRef.current.delete(url)
    URL.revokeObjectURL(url)
  }, [])

  const load = useCallback(async (folderId: string | null, nextPage: number, opts?: { silent?: boolean }) => {
    const silent = Boolean(opts?.silent)
    if (!silent) {
      setLoading(true)
      setLoadErr('')
    }
    try {
      const res = (await desk.call('orbit:media:list', folderId, nextPage)) as {
        ok: boolean
        folders: OrbitMediaFolder[]
        files: OrbitMediaFile[]
        page?: number
        total?: number
        totalPages?: number
        hasMore?: boolean
        error?: string
      }
      if (!mountedRef.current) return
      if (viewRef.current.folderId !== folderId || viewRef.current.page !== nextPage) return
      if (!res?.ok) {
        if (!silent) setLoadErr(res?.error || 'Could not load Media Library.')
        return
      }
      const nextFiles = Array.isArray(res.files) ? res.files : []
      setFolders(Array.isArray(res.folders) ? res.folders : [])
      setFiles(nextFiles)
      setPendingUploads((prev) => {
        if (!prev.some((p) => p.status === 'processing' && p.mediaId)) return prev
        const readyIds = new Set(nextFiles.filter((f) => f.id && f.url).map((f) => f.id))
        const remaining: PendingUpload[] = []
        let changed = false
        for (const p of prev) {
          if (p.status === 'processing' && p.mediaId && readyIds.has(p.mediaId)) {
            revokePreview(p.previewUrl)
            changed = true
          } else {
            remaining.push(p)
          }
        }
        return changed ? remaining : prev
      })
      setTotal(typeof res.total === 'number' ? res.total : undefined)
      if (typeof res.totalPages === 'number' && res.totalPages > 0) {
        setTotalPages(res.totalPages)
      } else if (res.hasMore) {
        setTotalPages(Math.max(nextPage + 1, 2))
      } else {
        setTotalPages(nextPage)
      }
    } catch (e) {
      if (!mountedRef.current || silent) return
      setLoadErr(e instanceof Error ? e.message : 'Could not load Media Library.')
    } finally {
      if (mountedRef.current && !silent) setLoading(false)
    }
  }, [revokePreview])

  useEffect(() => {
    void load(activeFolderId, page)
  }, [activeFolderId, page, load])

  useEffect(() => {
    if (creatingFolder) createInputRef.current?.focus()
  }, [creatingFolder])

  useEffect(() => {
    if (!previewFile && !moveFile) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMoveFile(null)
        setPreviewFile(null)
        setConfirmDeleteFileId(null)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [previewFile, moveFile])

  useEffect(() => {
    if (!confirmDeleteFolderId) return
    const t = window.setTimeout(() => setConfirmDeleteFolderId(null), 3500)
    return () => window.clearTimeout(t)
  }, [confirmDeleteFolderId])

  useEffect(() => {
    if (!confirmDeleteFileId) return
    const t = window.setTimeout(() => setConfirmDeleteFileId(null), 3500)
    return () => window.clearTimeout(t)
  }, [confirmDeleteFileId])

  const activeFolder = useMemo(
    () => folders.find((f) => f.id === activeFolderId) ?? null,
    [folders, activeFolderId],
  )

  const processingIds = useMemo(() => {
    const s = new Set<string>()
    for (const p of pendingUploads) {
      if (p.status === 'processing' && p.mediaId) s.add(p.mediaId)
    }
    return s
  }, [pendingUploads])

  const shownFiles = useMemo(() => {
    const q = search.trim().toLowerCase()
    const filtered = files.filter((f) => {
      if (processingIds.has(f.id)) return false
      if (!f.url) return false
      return !q || f.name.toLowerCase().includes(q)
    })
    const sorted = filtered.slice()
    if (sort === 'name') {
      sorted.sort((a, b) => a.name.localeCompare(b.name))
    } else if (sort === 'oldest') {
      sorted.sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')))
    } else {
      sorted.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
    }
    return sorted
  }, [files, processingIds, search, sort])

  const copyUrl = (file: OrbitMediaFile) => {
    if (!file.url) return
    void navigator.clipboard.writeText(file.url).then(() => {
      setCopiedId(file.id)
      say('Image URL copied')
      window.setTimeout(() => setCopiedId((prev) => (prev === file.id ? null : prev)), 1600)
    })
  }

  const hasProcessing = useMemo(
    () => pendingUploads.some((p) => p.status === 'processing' && p.folderId === activeFolderId),
    [pendingUploads, activeFolderId],
  )

  useEffect(() => {
    if (!hasProcessing) return
    let tries = 0
    const timer = window.setInterval(() => {
      tries++
      if (tries > 12) {
        window.clearInterval(timer)
        return
      }
      void load(viewRef.current.folderId, viewRef.current.page, { silent: true })
    }, 2500)
    return () => window.clearInterval(timer)
  }, [hasProcessing, load])

  const uploadingCount = useMemo(
    () => pendingUploads.filter((p) => p.status === 'uploading' || p.status === 'processing').length,
    [pendingUploads],
  )

  const visiblePending = useMemo(() => {
    const q = search.trim().toLowerCase()
    return pendingUploads.filter(
      (p) => p.folderId === activeFolderId && (!q || p.name.toLowerCase().includes(q)),
    )
  }, [pendingUploads, activeFolderId, search])

  const visiblePendingUploadingCount = useMemo(() => {
    const existingIds = new Set(files.map((f) => f.id))
    return visiblePending.filter(
      (p) => (p.status === 'uploading' || p.status === 'processing') && !(p.mediaId && existingIds.has(p.mediaId)),
    ).length
  }, [visiblePending, files])

  const dismissPending = (tempId: string) => {
    setPendingUploads((prev) => {
      const target = prev.find((p) => p.tempId === tempId)
      if (target) revokePreview(target.previewUrl)
      return prev.filter((p) => p.tempId !== tempId)
    })
  }

  const handleUploadFiles = (fileList: FileList | File[]) => {
    const arr = Array.from(fileList).filter((f) => f.type.startsWith('image/'))
    if (arr.length === 0) return

    const targetFolderId = activeFolderId
    const targetPage = page
    const staged: Array<{ file: File; pending: PendingUpload }> = arr.map((file, idx) => {
      const previewUrl = URL.createObjectURL(file)
      objectUrlsRef.current.add(previewUrl)
      return {
        file,
        pending: {
          tempId: `upload-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 8)}`,
          name: file.name || 'image.webp',
          previewUrl,
          folderId: targetFolderId,
          status: 'uploading',
        },
      }
    })

    setPendingUploads((prev) => [...staged.map((s) => s.pending), ...prev])

    uploadChainRef.current = uploadChainRef.current.then(async () => {
      let uploaded = 0
      let queued = 0
      let needsSync = false
      for (const { file, pending } of staged) {
        try {
          const base64 = await fileToBase64(file)
          const res = (await desk.call('orbit:media:upload', {
            base64,
            filename: pending.name,
            mimeType: file.type || 'image/webp',
            folderId: targetFolderId,
          })) as { ok: boolean; mediaId?: string; mediaUrl?: string; queued?: boolean; error?: string }

          if (!mountedRef.current) return

          if (!res?.ok) {
            const msg = res?.error || `Failed to upload ${pending.name}`
            setPendingUploads((prev) =>
              prev.map((p) => (p.tempId === pending.tempId ? { ...p, status: 'error', error: msg } : p)),
            )
            say(msg)
            continue
          }

          if (res.mediaId && res.mediaUrl) {
            uploaded++
            if (viewRef.current.folderId === targetFolderId) {
              setTotal((prev) => (typeof prev === 'number' ? prev + 1 : prev))
            }
            const created: OrbitMediaFile = {
              id: res.mediaId,
              name: pending.name,
              url: res.mediaUrl,
              folderId: targetFolderId,
              createdAt: new Date().toISOString(),
            }
            if (viewRef.current.folderId === targetFolderId && viewRef.current.page === targetPage) {
              setFiles((prev) => (prev.some((f) => f.id === created.id) ? prev : [created, ...prev]))
            }
            setPendingUploads((prev) => prev.filter((p) => p.tempId !== pending.tempId))
            revokePreview(pending.previewUrl)
          } else if (res.queued && res.mediaId) {
            queued++
            setPendingUploads((prev) =>
              prev.map((p) =>
                p.tempId === pending.tempId
                  ? { ...p, status: 'processing', mediaId: res.mediaId }
                  : p,
              ),
            )
          } else {
            uploaded++
            needsSync = true
            setPendingUploads((prev) => prev.filter((p) => p.tempId !== pending.tempId))
            revokePreview(pending.previewUrl)
          }
        } catch (e) {
          if (!mountedRef.current) return
          const msg = e instanceof Error ? e.message : `Failed to upload ${pending.name}`
          setPendingUploads((prev) =>
            prev.map((p) => (p.tempId === pending.tempId ? { ...p, status: 'error', error: msg } : p)),
          )
          say(msg)
        }
      }

      if (!mountedRef.current) return
      if (uploaded > 0 && queued === 0) {
        say(`Uploaded ${uploaded} image${uploaded === 1 ? '' : 's'}`)
      } else if (queued > 0) {
        say(`${queued} image${queued === 1 ? '' : 's'} processing on JanitorAI…`)
      }
      if (needsSync || (uploaded > 0 && viewRef.current.folderId === targetFolderId && viewRef.current.page === targetPage)) {
        void load(viewRef.current.folderId, viewRef.current.page, { silent: true })
      }
    })
  }

  const handleCreateFolder = async () => {
    const clean = newFolderName.trim()
    if (!clean) return
    try {
      const res = (await desk.call('orbit:media:folder:create', clean, null)) as {
        ok: boolean
        folder?: OrbitMediaFolder
        error?: string
      }
      if (!res?.ok || !res.folder) {
        say(res?.error || 'Could not create folder')
        return
      }
      setFolders((prev) => [res.folder!, ...prev])
      setNewFolderName('')
      setCreatingFolder(false)
      say(`Created folder "${res.folder.name}"`)
    } catch (e) {
      say(e instanceof Error ? e.message : 'Could not create folder')
    }
  }

  const handleRenameFolder = async (folderId: string) => {
    const clean = renameFolderDraft.trim()
    if (!clean) {
      setRenamingFolderId(null)
      return
    }
    try {
      const res = (await desk.call('orbit:media:folder:rename', folderId, clean)) as {
        ok: boolean
        folder?: OrbitMediaFolder
        error?: string
      }
      if (!res?.ok) {
        say(res?.error || 'Could not rename folder')
        return
      }
      setFolders((prev) => prev.map((f) => (f.id === folderId ? { ...f, name: res.folder?.name || clean } : f)))
      setRenamingFolderId(null)
      say('Folder renamed')
    } catch (e) {
      say(e instanceof Error ? e.message : 'Could not rename folder')
    }
  }

  const handleDeleteFolder = async (folder: OrbitMediaFolder) => {
    if (confirmDeleteFolderId !== folder.id) {
      setConfirmDeleteFolderId(folder.id)
      return
    }
    setConfirmDeleteFolderId(null)
    try {
      const res = (await desk.call('orbit:media:folder:delete', [folder.id])) as { ok: boolean; error?: string }
      if (!res?.ok) {
        say(res?.error || 'Could not delete folder')
        return
      }
      setFolders((prev) => prev.filter((f) => f.id !== folder.id))
      if (activeFolderId === folder.id) {
        setActiveFolderId(null)
        setPage(1)
      }
      say(`Deleted folder "${folder.name}"`)
    } catch (e) {
      say(e instanceof Error ? e.message : 'Could not delete folder')
    }
  }

  const handleRenameFile = async (file: OrbitMediaFile) => {
    const clean = renameFileDraft.trim()
    if (!clean || clean === file.name) {
      setRenamingFileId(null)
      return
    }
    try {
      const res = (await desk.call('orbit:media:file:update', file.id, { name: clean })) as {
        ok: boolean
        file?: OrbitMediaFile
        error?: string
      }
      if (!res?.ok) {
        say(res?.error || 'Could not rename image')
        return
      }
      const nextName = res.file?.name || clean
      setFiles((prev) => prev.map((f) => (f.id === file.id ? { ...f, name: nextName } : f)))
      setPreviewFile((prev) => (prev && prev.id === file.id ? { ...prev, name: nextName } : prev))
      setRenamingFileId(null)
      say('Image renamed')
    } catch (e) {
      say(e instanceof Error ? e.message : 'Could not rename image')
    }
  }

  const handleMoveFile = async (file: OrbitMediaFile, targetFolderId: string | null) => {
    try {
      const res = (await desk.call('orbit:media:file:update', file.id, { folderId: targetFolderId })) as {
        ok: boolean
        error?: string
      }
      if (!res?.ok) {
        say(res?.error || 'Could not move image')
        return
      }
      setMoveFile(null)
      if (activeFolderId !== targetFolderId) {
        setFiles((prev) => prev.filter((f) => f.id !== file.id))
        setPreviewFile((prev) => (prev && prev.id === file.id ? null : prev))
      } else {
        setFiles((prev) => prev.map((f) => (f.id === file.id ? { ...f, folderId: targetFolderId } : f)))
      }
      const targetName = targetFolderId ? folders.find((f) => f.id === targetFolderId)?.name || 'folder' : 'All media'
      say(`Moved to ${targetName}`)
    } catch (e) {
      say(e instanceof Error ? e.message : 'Could not move image')
    }
  }

  const handleDeleteFile = async (file: OrbitMediaFile) => {
    if (confirmDeleteFileId !== file.id) {
      setConfirmDeleteFileId(file.id)
      return
    }
    setConfirmDeleteFileId(null)
    try {
      const res = (await desk.call('orbit:media:file:delete', file.id)) as { ok: boolean; error?: string }
      if (!res?.ok) {
        say(res?.error || 'Could not delete image')
        return
      }
      setFiles((prev) => prev.filter((f) => f.id !== file.id))
      setPreviewFile((prev) => (prev && prev.id === file.id ? null : prev))
      if (typeof total === 'number' && total > 0) setTotal(total - 1)
      say('Image deleted')
    } catch (e) {
      say(e instanceof Error ? e.message : 'Could not delete image')
    }
  }

  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setDragOver(false)
    if (e.dataTransfer.files?.length) void handleUploadFiles(e.dataTransfer.files)
  }

  return (
    <div
      className={`orbit-scripts-shell orbit-media-shell${dragOver ? ' is-drag' : ''}`}
      onDragOver={(e) => { e.preventDefault(); setDragOver(true) }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragOver(false) }}
      onDrop={onDrop}
    >
      <input
        ref={uploadInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
        multiple
        hidden
        onChange={(e) => {
          if (e.target.files?.length) void handleUploadFiles(e.target.files)
          e.target.value = ''
        }}
      />

      <aside className="orbit-scripts-rail orbit-media-rail" aria-label="Media Library folders">
        <div className="orbit-scripts-rail-group">
          <button
            type="button"
            className="btn small orbit-media-upload-btn"
            onClick={() => uploadInputRef.current?.click()}
          >
            {uploadingCount > 0 ? (
              <><Loader size={12} /> Uploading ({uploadingCount})…</>
            ) : (
              <><IconPlus /> Upload</>
            )}
          </button>
        </div>

        <div className="orbit-scripts-rail-group">
          <span className="orbit-scripts-rail-label">SORT BY</span>
          <ChoiceSelect
            value={sort}
            options={[
              { value: 'latest', label: 'Latest' },
              { value: 'oldest', label: 'Oldest' },
              { value: 'name', label: 'Name' },
            ]}
            onChange={(v) => setSort(v as SortMode)}
          />
        </div>

        <div className="orbit-scripts-rail-group orbit-media-folder-group">
          <div className="orbit-media-folder-head">
            <span className="orbit-scripts-rail-label">FOLDERS ({folders.length})</span>
            <button
              type="button"
              className="orbit-media-mini-btn"
              title="New folder"
              aria-label="New folder"
              onClick={() => setCreatingFolder((v) => !v)}
            >
              <IconPlus />
            </button>
          </div>

          {creatingFolder && (
            <div className="orbit-media-new-folder">
              <input
                ref={createInputRef}
                type="text"
                placeholder="Folder name…"
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleCreateFolder()
                  if (e.key === 'Escape') { setCreatingFolder(false); setNewFolderName('') }
                }}
              />
              <button type="button" className="btn small" onClick={() => void handleCreateFolder()}>Add</button>
            </div>
          )}

          <div className="orbit-media-folder-list">
            <button
              type="button"
              className={`orbit-media-folder-item${activeFolderId === null ? ' on' : ''}`}
              onClick={() => { setActiveFolderId(null); setPage(1) }}
            >
              <IconFolder />
              <span>All media</span>
            </button>

            {folders.map((folder) => {
              const isRenaming = renamingFolderId === folder.id
              const isConfirm = confirmDeleteFolderId === folder.id
              return (
                <div
                  key={folder.id}
                  className={`orbit-media-folder-row${activeFolderId === folder.id ? ' on' : ''}`}
                >
                  {isRenaming ? (
                    <input
                      type="text"
                      className="orbit-media-folder-rename"
                      value={renameFolderDraft}
                      autoFocus
                      onChange={(e) => setRenameFolderDraft(e.target.value)}
                      onBlur={() => void handleRenameFolder(folder.id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void handleRenameFolder(folder.id)
                        if (e.key === 'Escape') setRenamingFolderId(null)
                      }}
                    />
                  ) : (
                    <>
                      <button
                        type="button"
                        className="orbit-media-folder-item"
                        onClick={() => { setActiveFolderId(folder.id); setPage(1) }}
                      >
                        <IconFolder />
                        <span>{folder.name}</span>
                      </button>
                      <div className="orbit-media-folder-actions">
                        <button
                          type="button"
                          title="Rename folder"
                          aria-label={`Rename ${folder.name}`}
                          onClick={() => {
                            setRenamingFolderId(folder.id)
                            setRenameFolderDraft(folder.name)
                          }}
                        >
                          ✎
                        </button>
                        <button
                          type="button"
                          className={isConfirm ? 'is-confirm' : ''}
                          title={isConfirm ? 'Click again to delete folder' : 'Delete folder'}
                          aria-label={`Delete ${folder.name}`}
                          onClick={() => void handleDeleteFolder(folder)}
                        >
                          {isConfirm ? '?' : '×'}
                        </button>
                      </div>
                    </>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      </aside>

      <div className="orbit-media-main">
        <header className="orbit-media-head">
          <div className="orbit-media-head-copy">
            <h1>{activeFolder ? activeFolder.name : 'Media Library'}</h1>
            <p>
              {activeFolder && (
                <>
                  <button
                    type="button"
                    className="orbit-media-crumb-btn"
                    onClick={() => { setActiveFolderId(null); setPage(1) }}
                  >
                    All media
                  </button>
                  <span> / {activeFolder.name} · </span>
                </>
              )}
              {typeof total === 'number'
                ? `${total + visiblePendingUploadingCount} files`
                : `${files.length + visiblePendingUploadingCount} shown`}
              {' · drop images anywhere to upload'}
            </p>
          </div>
          <div className="orbit-media-head-actions">
            <label className="orbit-media-search">
              <IconSearch />
              <input
                type="text"
                placeholder="Filter this page…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </label>
            <button
              type="button"
              className="btn small quiet"
              disabled={loading}
              onClick={() => void load(activeFolderId, page)}
              title="Refresh"
            >
              <IconReload />
            </button>
          </div>
        </header>

        {loadErr ? (
          <div className="orbit-empty">
            <b>Could not load Media Library</b>
            <span className="quiet" style={{ fontSize: 12.5 }}>{loadErr}</span>
            <button type="button" className="btn small" onClick={() => void load(activeFolderId, page)}>Retry</button>
          </div>
        ) : loading ? (
          <div className="orbit-media-grid" aria-busy="true">
            {Array.from({ length: 12 }, (_, idx) => (
              <div key={idx} className="orbit-media-tile is-skel" />
            ))}
          </div>
        ) : shownFiles.length === 0 && visiblePending.length === 0 ? (
          <div className="orbit-empty">
            <b>{search.trim() ? 'No matching images on this page' : 'No images here yet'}</b>
            <span className="quiet" style={{ fontSize: 12.5 }}>
              {search.trim() ? 'Clear the filter or switch pages.' : 'Upload or drag images into this window.'}
            </span>
          </div>
        ) : (
          <>
            <div className="orbit-media-grid">
              {visiblePending.map((item) => {
                const isBusy = item.status === 'uploading' || item.status === 'processing'
                return (
                <article
                  key={item.tempId}
                  className={`orbit-media-tile is-pending${item.status === 'error' ? ' is-error' : ''}`}
                  aria-busy={isBusy}
                >
                  <div className="orbit-media-thumb">
                    <img src={item.previewUrl} alt={item.name} />
                    {item.status === 'error' && (
                      <div className="orbit-media-tile-actions is-visible">
                        <button
                          type="button"
                          className="orbit-card-action-btn is-danger"
                          title="Dismiss"
                          aria-label="Dismiss failed upload"
                          onClick={() => dismissPending(item.tempId)}
                        >
                          ×
                        </button>
                      </div>
                    )}
                    {isBusy ? (
                      <div className="orbit-media-upload-bar" aria-live="polite">
                        <div className="orbit-media-progress" aria-hidden="true"><span /></div>
                        <span className="orbit-media-status">
                          <Loader size={10} /> {item.status === 'processing' ? 'Processing…' : 'Uploading…'}
                        </span>
                      </div>
                    ) : (
                      <div className="orbit-media-upload-bar is-error" aria-live="polite">
                        <span className="orbit-media-status is-error" title={item.error || 'Upload failed'}>
                          {item.error || 'Upload failed'}
                        </span>
                      </div>
                    )}
                  </div>
                  <div className="orbit-media-meta">
                    <span className="orbit-media-name" title={item.name}>{item.name}</span>
                  </div>
                </article>
                )
              })}
              {shownFiles.map((file) => {
                const isCopied = copiedId === file.id
                const isConfirm = confirmDeleteFileId === file.id
                return (
                  <article
                    key={file.id || file.url}
                    className="orbit-media-tile"
                    onClick={() => setPreviewFile(file)}
                  >
                    <div className="orbit-media-thumb">
                      <img src={file.url} alt={file.name} loading="lazy" />
                      <div className="orbit-media-tile-actions" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          className="orbit-card-action-btn"
                          title={isCopied ? 'Copied' : 'Copy URL'}
                          aria-label="Copy URL"
                          onClick={() => copyUrl(file)}
                        >
                          {isCopied ? <IconCheck /> : <IconCopy />}
                        </button>
                        <button
                          type="button"
                          className="orbit-card-action-btn"
                          title="Move to folder"
                          aria-label="Move to folder"
                          onClick={() => setMoveFile(file)}
                        >
                          <IconFolder />
                        </button>
                        <button
                          type="button"
                          className={`orbit-card-action-btn is-danger${isConfirm ? ' is-confirm-delete' : ''}`}
                          title={isConfirm ? 'Click again to delete' : 'Delete'}
                          aria-label="Delete image"
                          onClick={() => void handleDeleteFile(file)}
                        >
                          {isConfirm ? 'Del?' : '×'}
                        </button>
                      </div>
                    </div>
                    <div className="orbit-media-meta">
                      {renamingFileId === file.id ? (
                        <input
                          type="text"
                          className="orbit-media-name-input"
                          value={renameFileDraft}
                          autoFocus
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => setRenameFileDraft(e.target.value)}
                          onBlur={() => void handleRenameFile(file)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') void handleRenameFile(file)
                            if (e.key === 'Escape') setRenamingFileId(null)
                          }}
                        />
                      ) : (
                        <span
                          className="orbit-media-name"
                          title={`${file.name} — double-click to rename`}
                          onDoubleClick={(e) => {
                            e.stopPropagation()
                            setRenamingFileId(file.id)
                            setRenameFileDraft(file.name)
                          }}
                        >
                          {file.name}
                        </span>
                      )}
                    </div>
                  </article>
                )
              })}
            </div>
            {(totalPages > 1 || page > 1) && (
              <OrbitPagination
                page={page}
                totalPages={totalPages}
                totalItems={total ?? files.length}
                onChange={(next) => setPage(next)}
              />
            )}
          </>
        )}
      </div>

      {previewFile && createPortal(
        <div className="orbit-modal-backdrop" onClick={() => setPreviewFile(null)}>
          <div className="orbit-modal orbit-media-modal" onClick={(e) => e.stopPropagation()}>
            <div className="orbit-modal-head">
              <h3>{previewFile.name}</h3>
              <button type="button" className="iconbtn" onClick={() => setPreviewFile(null)} aria-label="Close">×</button>
            </div>
            <div className="orbit-media-preview-body">
              <img src={previewFile.url} alt={previewFile.name} />
            </div>
            <div className="orbit-media-preview-url mono">{previewFile.url}</div>
            <div className="orbit-modal-foot">
              <button
                type="button"
                className="btn small quiet"
                onClick={() => {
                  setRenamingFileId(previewFile.id)
                  setRenameFileDraft(previewFile.name)
                  setPreviewFile(null)
                }}
              >
                Rename
              </button>
              <button type="button" className="btn small quiet" onClick={() => setMoveFile(previewFile)}>
                Move
              </button>
              <button
                type="button"
                className="btn small quiet"
                onClick={() => void handleDeleteFile(previewFile)}
              >
                {confirmDeleteFileId === previewFile.id ? 'Confirm delete?' : 'Delete'}
              </button>
              <div style={{ flex: 1 }} />
              <button type="button" className="btn small" onClick={() => copyUrl(previewFile)}>
                {copiedId === previewFile.id ? 'Copied' : 'Copy URL'}
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}

      {moveFile && createPortal(
        <div className="orbit-modal-backdrop" onClick={() => setMoveFile(null)}>
          <div className="orbit-modal orbit-media-move-modal" onClick={(e) => e.stopPropagation()}>
            <div className="orbit-modal-head">
              <h3>Move "{moveFile.name}"</h3>
              <button type="button" className="iconbtn" onClick={() => setMoveFile(null)} aria-label="Close">×</button>
            </div>
            <div className="orbit-media-move-list">
              <button
                type="button"
                className={`orbit-media-folder-item${moveFile.folderId === null ? ' on' : ''}`}
                onClick={() => void handleMoveFile(moveFile, null)}
              >
                <IconFolder />
                <span>All media (root)</span>
              </button>
              {folders.map((folder) => (
                <button
                  key={folder.id}
                  type="button"
                  className={`orbit-media-folder-item${moveFile.folderId === folder.id ? ' on' : ''}`}
                  onClick={() => void handleMoveFile(moveFile, folder.id)}
                >
                  <IconFolder />
                  <span>{folder.name}</span>
                </button>
              ))}
            </div>
          </div>
        </div>,
        document.body,
      )}
    </div>
  )
}
