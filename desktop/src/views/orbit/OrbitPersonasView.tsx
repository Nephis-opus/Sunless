import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ChangeEvent, type DragEvent } from 'react'
import { createPortal } from 'react-dom'
import type { OrbitPersona, OrbitPersonaGroup } from '../../../shared/orbit'
import { desk } from '../../lib/desk'
import { Loader } from '../../ui/bits'
import { IconCheck, IconClose, IconFolder, IconMore, IconPlus, IconSearch, IconAgents } from '../../ui/icons'
import { ChoiceSelect } from '../../ui/Select'
import { OrbitCardFallbackAscii } from './OrbitAscii'
import { OrbitCardSkeletonGrid } from './OrbitCardTile'
import { GRID_PAGE_SIZE } from './OrbitPagination'
import { imageFileToUploadPayload, sanitizeOrbitBio } from './utils'

export function OrbitPersonaCardTile({
  persona,
  isActive,
  canDelete,
  activeLabel = 'Active',
  idleSubtitle = 'click to activate',
  compact = false,
  onActivate,
  onDoubleClick,
  onEdit,
  onDelete,
}: {
  persona: OrbitPersona
  isActive: boolean
  canDelete: boolean
  activeLabel?: string
  idleSubtitle?: string
  compact?: boolean
  onActivate: () => void
  onDoubleClick?: () => void
  onEdit?: () => void
  onDelete?: () => void
}) {
  const [imgErr, setImgErr] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [bioHeight, setBioHeight] = useState(0)
  const bioRef = useRef<HTMLDivElement>(null)
  const confirmTimerRef = useRef<number | null>(null)

  const isProfileDefault = persona.id === 'default' || Boolean(persona.isDefault)
  const allowDelete = canDelete && Boolean(onDelete) && !isProfileDefault
  const cleanTraits = compact ? '' : (sanitizeOrbitBio(persona.description) || 'No custom traits set yet.')

  useEffect(() => {
    setImgErr(false)
  }, [persona.avatar])

  useEffect(() => () => {
    if (confirmTimerRef.current !== null) window.clearTimeout(confirmTimerRef.current)
  }, [])

  useLayoutEffect(() => {
    if (compact) return
    const el = bioRef.current
    if (!el || !cleanTraits) {
      setBioHeight(0)
      return
    }
    const measure = () => setBioHeight(el.offsetHeight)
    measure()
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(measure)
      ro.observe(el)
      return () => ro.disconnect()
    }
  }, [cleanTraits, compact])

  const resetConfirm = () => {
    if (confirmTimerRef.current !== null) {
      window.clearTimeout(confirmTimerRef.current)
      confirmTimerRef.current = null
    }
    setConfirmDelete(false)
  }

  return (
    <article
      className={`orbit-card${isActive ? ' is-active-persona' : ''}${compact ? ' is-compact' : ''}`}
      style={compact ? undefined : ({ '--orbit-bio-h': `${bioHeight}px` } as CSSProperties)}
      onClick={onActivate}
      onDoubleClick={onDoubleClick}
      onMouseLeave={resetConfirm}
      title={isActive ? `${persona.name} (${activeLabel})` : persona.name}
    >
      {persona.avatar && !imgErr ? (
        <img
          className="orbit-card-bg-image"
          src={persona.avatar}
          alt={persona.name}
          loading="lazy"
          decoding="async"
          onError={() => setImgErr(true)}
        />
      ) : (
        <div className="orbit-card-bg-fallback">
          <OrbitCardFallbackAscii name={persona.name} />
        </div>
      )}

      <div className="orbit-card-gradient-overlay" />

      <div className="orbit-card-top-bar">
        {(onEdit || allowDelete) && (
          <div className="orbit-card-actions-group">
            {onEdit && (
              <button
                type="button"
                className="orbit-card-action-btn"
                title="Edit Persona"
                aria-label="Edit Persona"
                onClick={(e) => {
                  e.stopPropagation()
                  onEdit()
                }}
              >
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                  <path d="M12 20h9" />
                  <path d="M16.5 3.5a2.121 2.121 0 1 1 3 3L7 19l-4 1 1-4 12.5-12.5z" />
                </svg>
              </button>
            )}

            {allowDelete && (
              <button
                type="button"
                className={`orbit-card-action-btn${confirmDelete ? ' is-confirm-delete' : ' is-danger'}`}
                title={confirmDelete ? 'Click again to delete permanently' : 'Delete Persona'}
                aria-label={confirmDelete ? 'Confirm delete persona' : 'Delete Persona'}
                onClick={(e) => {
                  e.stopPropagation()
                  if (confirmDelete) {
                    resetConfirm()
                    onDelete?.()
                    return
                  }
                  setConfirmDelete(true)
                  if (confirmTimerRef.current !== null) window.clearTimeout(confirmTimerRef.current)
                  confirmTimerRef.current = window.setTimeout(() => {
                    setConfirmDelete(false)
                    confirmTimerRef.current = null
                  }, 3200)
                }}
              >
                {confirmDelete ? (
                  <span style={{ font: '700 9px/1 var(--sans)' }}>Del?</span>
                ) : (
                  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                    <polyline points="3 6 5 6 21 6" />
                    <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
                    <path d="M10 11v6M14 11v6" />
                  </svg>
                )}
              </button>
            )}
          </div>
        )}

        {(isActive || isProfileDefault || persona.pronouns) && (
          <div className={`orbit-card-stats-pill${isActive ? ' is-active' : ''}`}>
            {isActive ? (
              <span className="orbit-card-stat-item">
                <IconCheck />
                <span>{activeLabel}</span>
              </span>
            ) : isProfileDefault ? (
              <span className="orbit-card-stat-item">
                <span>Default</span>
              </span>
            ) : (
              <span className="orbit-card-stat-item">
                <span>{persona.pronouns}</span>
              </span>
            )}
          </div>
        )}
      </div>

      <div className="orbit-card-content-area">
        <div className="orbit-card-head">
          <h3 className="orbit-card-title" title={persona.name}>{persona.name}</h3>
          <span className="orbit-card-creator-row">
            <span className="orbit-card-creator-handle">
              {isProfileDefault ? 'they/them · default' : (persona.pronouns || (isActive ? activeLabel.toLowerCase() : idleSubtitle))}
            </span>
          </span>
        </div>

        {!compact && (
          <div ref={bioRef} className="orbit-card-bio-hover-preview">
            <p className="orbit-card-bio-hover-text">{cleanTraits}</p>
          </div>
        )}
      </div>
    </article>
  )
}

export function OrbitPersonasView({
  personas,
  groups = [],
  activeId,
  loading = false,
  error = '',
  onSync,
  onChange,
  say,
}: {
  personas: OrbitPersona[]
  groups?: OrbitPersonaGroup[]
  activeId: string
  loading?: boolean
  error?: string
  onSync?: () => void
  onChange: (next: { activeId: string; items: OrbitPersona[]; groups?: OrbitPersonaGroup[] }) => void
  say: (t: string) => void
}) {
  const [editingId, setEditingId] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [name, setName] = useState('')
  const [pronouns, setPronouns] = useState('')
  const [avatar, setAvatar] = useState('')
  const [groupId, setGroupId] = useState<string>('')
  const [description, setDescription] = useState('')
  const [isDefault, setIsDefault] = useState(false)
  const [showForm, setShowForm] = useState(false)
  const [uploadingAvatar, setUploadingAvatar] = useState(false)
  const [dragActive, setDragActive] = useState(false)
  const [selectedGroup, setSelectedGroup] = useState<string>('all')
  const [query, setQuery] = useState('')
  const [creatingGroup, setCreatingGroup] = useState(false)
  const [newGroupName, setNewGroupName] = useState('')
  const [groupBusy, setGroupBusy] = useState(false)
  const [groupMenuOpen, setGroupMenuOpen] = useState(false)
  const [renamingGroupId, setRenamingGroupId] = useState<string | null>(null)
  const [renameGroupDraft, setRenameGroupDraft] = useState('')
  const [confirmDeleteGroupId, setConfirmDeleteGroupId] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const createGroupInputRef = useRef<HTMLInputElement>(null)
  const renameGroupInputRef = useRef<HTMLInputElement>(null)
  const groupMenuRef = useRef<HTMLDivElement>(null)
  const editingIsProfileDefault = editingId === 'default'

  useEffect(() => {
    if (!showForm) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !uploadingAvatar && !saving) setShowForm(false)
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [showForm, uploadingAvatar, saving])

  useEffect(() => {
    if (creatingGroup) createGroupInputRef.current?.focus()
  }, [creatingGroup])

  useEffect(() => {
    if (renamingGroupId) renameGroupInputRef.current?.focus()
  }, [renamingGroupId])

  useEffect(() => {
    if (!groupMenuOpen) return
    const onDown = (e: MouseEvent) => {
      if (groupMenuRef.current && !groupMenuRef.current.contains(e.target as Node)) {
        setGroupMenuOpen(false)
      }
    }
    addEventListener('mousedown', onDown)
    return () => removeEventListener('mousedown', onDown)
  }, [groupMenuOpen])

  useEffect(() => {
    setGroupMenuOpen(false)
    setRenamingGroupId(null)
    setConfirmDeleteGroupId(null)
  }, [selectedGroup])

  const openNew = () => {
    setEditingId(null)
    setName('')
    setPronouns('')
    setAvatar('')
    setGroupId('')
    setDescription('')
    setIsDefault(false)
    setShowForm(true)
  }

  const openEdit = (p: OrbitPersona) => {
    setEditingId(p.id)
    setName(p.name)
    setPronouns(p.id === 'default' ? 'they/them' : (p.pronouns || ''))
    setAvatar(p.avatar || '')
    setGroupId(p.id === 'default' ? '' : (p.groupId || ''))
    setDescription(p.description || '')
    setIsDefault(p.id === 'default' ? true : Boolean(p.isDefault))
    setShowForm(true)
  }

  const uploadSelectedFile = async (file?: File | null) => {
    if (!file || uploadingAvatar) return
    if (file.size > 10 * 1024 * 1024) {
      say('Image must be under 10 MB')
      return
    }
    setUploadingAvatar(true)
    try {
      const payload = await imageFileToUploadPayload(file)
      const res = (await desk.call('orbit:persona:uploadImage', payload)) as {
        ok: boolean
        avatarUrl?: string
        mediaSaved?: boolean
        error?: string
      }
      if (!res.ok || !res.avatarUrl) {
        say(res.error || 'Image upload failed')
        return
      }
      setAvatar(res.avatarUrl)
      say(res.mediaSaved ? 'Uploaded to JanitorAI & Media Library' : 'Avatar uploaded to JanitorAI')
    } catch (err) {
      say(err instanceof Error ? err.message : 'Image upload failed')
    } finally {
      setUploadingAvatar(false)
    }
  }

  const handleAvatarUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    void uploadSelectedFile(file)
  }

  const handleAvatarDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setDragActive(false)
    const file = e.dataTransfer?.files?.[0]
    if (file) void uploadSelectedFile(file)
  }

  const handleSave = async () => {
    if (saving || uploadingAvatar) return
    if (!name.trim()) {
      say('Persona name is required')
      return
    }
    setSaving(true)
    try {
      const next = (await desk.call('orbit:persona:save', {
        ...(editingId ? { id: editingId } : {}),
        name: name.trim(),
        pronouns: editingIsProfileDefault ? 'they/them' : pronouns.trim(),
        avatar: avatar.trim(),
        groupId: editingIsProfileDefault ? null : (groupId || null),
        description: description.trim(),
        isDefault: editingIsProfileDefault ? true : isDefault,
      })) as { activeId: string; items: OrbitPersona[]; groups?: OrbitPersonaGroup[]; synced?: boolean; syncError?: string }
      onChange(next)
      setShowForm(false)
      if (next.synced) {
        say(editingId ? `Updated ${name.trim()} (synced)` : `Created ${name.trim()} on JanitorAI`)
      } else if (next.syncError) {
        say(`Saved locally (${next.syncError})`)
      } else {
        say(editingId ? `Updated ${name.trim()}` : `Created persona ${name.trim()}`)
      }
    } catch (e) {
      say(e instanceof Error ? e.message : 'Could not save persona')
    } finally {
      setSaving(false)
    }
  }

  const handleActivate = async (id: string) => {
    try {
      const next = (await desk.call('orbit:persona:activate', id)) as { activeId: string; items: OrbitPersona[]; groups?: OrbitPersonaGroup[] }
      onChange(next)
      const chosen = next.items.find((p) => p.id === id)
      if (chosen) say(`Active persona: ${chosen.name}`)
    } catch (e) {
      say(e instanceof Error ? e.message : 'Could not activate persona')
    }
  }

  const handleDelete = async (p: OrbitPersona) => {
    if (p.id === 'default' || p.isDefault) {
      say('Default persona cannot be deleted')
      return
    }
    if (personas.length <= 1) {
      say('Keep at least one persona')
      return
    }
    try {
      const next = (await desk.call('orbit:persona:delete', p.id)) as {
        ok?: boolean
        error?: string
        activeId: string
        items: OrbitPersona[]
        groups?: OrbitPersonaGroup[]
      }
      if (next.ok === false) {
        say(next.error || `Could not delete ${p.name}`)
        return
      }
      onChange(next)
      say(`Deleted ${p.name}`)
    } catch (e) {
      say(e instanceof Error ? e.message : `Could not delete ${p.name}`)
    }
  }

  const handleCreateGroup = async () => {
    const clean = newGroupName.trim()
    if (!clean || groupBusy) return
    setGroupBusy(true)
    try {
      const res = (await desk.call('orbit:persona:group:create', clean)) as {
        ok: boolean
        group?: OrbitPersonaGroup
        activeId: string
        items: OrbitPersona[]
        groups: OrbitPersonaGroup[]
        error?: string
      }
      if (!res?.ok) {
        say(res?.error || 'Could not create group')
        return
      }
      onChange({ activeId: res.activeId, items: res.items, groups: res.groups })
      setNewGroupName('')
      setCreatingGroup(false)
      if (res.group?.id) setSelectedGroup(res.group.id)
      say(`Created group "${clean}"`)
    } catch (e) {
      say(e instanceof Error ? e.message : 'Could not create group')
    } finally {
      setGroupBusy(false)
    }
  }

  const handleRenameGroup = async (gid: string) => {
    const clean = renameGroupDraft.trim()
    if (!clean || groupBusy) return
    setGroupBusy(true)
    try {
      const res = (await desk.call('orbit:persona:group:rename', gid, clean)) as {
        ok: boolean
        activeId: string
        items: OrbitPersona[]
        groups: OrbitPersonaGroup[]
        error?: string
      }
      if (!res?.ok) {
        say(res?.error || 'Could not rename group')
        return
      }
      onChange({ activeId: res.activeId, items: res.items, groups: res.groups })
      setRenamingGroupId(null)
      say(`Renamed group to "${clean}"`)
    } catch (e) {
      say(e instanceof Error ? e.message : 'Could not rename group')
    } finally {
      setGroupBusy(false)
    }
  }

  const handleDeleteGroup = async (gid: string) => {
    if (groupBusy) return
    setGroupBusy(true)
    try {
      const res = (await desk.call('orbit:persona:group:delete', gid)) as {
        ok: boolean
        activeId: string
        items: OrbitPersona[]
        groups: OrbitPersonaGroup[]
        error?: string
      }
      if (!res?.ok) {
        say(res?.error || 'Could not delete group')
        return
      }
      onChange({ activeId: res.activeId, items: res.items, groups: res.groups })
      setConfirmDeleteGroupId(null)
      setGroupMenuOpen(false)
      setSelectedGroup('all')
      say('Group deleted')
    } catch (e) {
      say(e instanceof Error ? e.message : 'Could not delete group')
    } finally {
      setGroupBusy(false)
    }
  }

  const activeGroupObj = selectedGroup !== 'all' && selectedGroup !== 'ungrouped'
    ? groups.find((g) => g.id === selectedGroup) || null
    : null

  const ungroupedCount = personas.filter((p) => !p.groupId).length
  const filteredPersonas = useMemo(() => {
    const q = query.trim().toLowerCase()
    return personas.filter((p) => {
      if (selectedGroup === 'ungrouped' && p.groupId) return false
      if (selectedGroup !== 'all' && selectedGroup !== 'ungrouped' && p.groupId !== selectedGroup) return false
      if (!q) return true
      return (
        p.name.toLowerCase().includes(q) ||
        (p.pronouns || '').toLowerCase().includes(q) ||
        (p.groupName || '').toLowerCase().includes(q) ||
        (p.description || '').toLowerCase().includes(q)
      )
    })
  }, [personas, selectedGroup, query])

  const groupOptions = useMemo(
    () => [
      { value: '', label: 'Ungrouped' },
      ...groups.map((g) => ({ value: g.id, label: g.name })),
    ],
    [groups],
  )

  return (
    <div className="orbit-chats-shell orbit-personas-shell">
      <div className="orbit-chats-main orbit-personas-main">
        {activeGroupObj && (
          <div className="orbit-folder-header">
            <div className="orbit-folder-header-meta">
              {renamingGroupId === activeGroupObj.id ? (
                <form
                  className="orbit-folder-rename-form"
                  onSubmit={(e) => {
                    e.preventDefault()
                    void handleRenameGroup(activeGroupObj.id)
                  }}
                >
                  <input
                    ref={renameGroupInputRef}
                    className="orbit-input orbit-folder-inline-input"
                    value={renameGroupDraft}
                    onChange={(e) => setRenameGroupDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') setRenamingGroupId(null)
                    }}
                    placeholder="Group name…"
                  />
                  <button type="submit" className="btn small" disabled={groupBusy || !renameGroupDraft.trim()}>
                    Save
                  </button>
                  <button type="button" className="btn ghost small" onClick={() => setRenamingGroupId(null)}>
                    Cancel
                  </button>
                </form>
              ) : (
                <h2>{activeGroupObj.name}</h2>
              )}
              <span className="quiet" style={{ fontSize: 12.5 }}>
                {filteredPersonas.length} {filteredPersonas.length === 1 ? 'persona' : 'personas'} in this group
              </span>
            </div>

            <div className="orbit-folder-header-actions" ref={groupMenuRef}>
              <div className="my-chats-select-wrap">
                <button
                  type="button"
                  className="orbit-folder-more-btn"
                  title="Group options"
                  aria-label="Group options"
                  onClick={(e) => {
                    e.stopPropagation()
                    setConfirmDeleteGroupId(null)
                    setGroupMenuOpen((v) => !v)
                  }}
                >
                  <IconMore />
                </button>
                {groupMenuOpen && (
                  <div className="my-chats-select-menu">
                    <button
                      type="button"
                      className="my-chats-select-opt"
                      onClick={() => {
                        setGroupMenuOpen(false)
                        setRenameGroupDraft(activeGroupObj.name)
                        setRenamingGroupId(activeGroupObj.id)
                      }}
                    >
                      <span>Rename group</span>
                    </button>
                    {confirmDeleteGroupId === activeGroupObj.id ? (
                      <button
                        type="button"
                        className="my-chats-select-opt is-danger"
                        disabled={groupBusy}
                        onClick={() => void handleDeleteGroup(activeGroupObj.id)}
                      >
                        <span>Confirm delete?</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="my-chats-select-opt is-danger"
                        onClick={() => setConfirmDeleteGroupId(activeGroupObj.id)}
                      >
                        <span>Delete group</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {error && personas.length > 0 && !loading && (
          <div className="orbit-empty-note" role="status" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            <span>{error}</span>
            {onSync && (
              <button type="button" className="btn small quiet" onClick={onSync}>
                Retry
              </button>
            )}
          </div>
        )}

        {loading && personas.length === 0 ? (
          <OrbitCardSkeletonGrid count={Math.min(8, GRID_PAGE_SIZE)} />
        ) : error && personas.length === 0 ? (
          <div className="orbit-empty">
            <b>Could not load personas</b>
            <span className="quiet" style={{ fontSize: 12.5 }}>{error}</span>
            {onSync && (
              <button type="button" className="btn small" style={{ marginTop: 6 }} onClick={onSync}>
                Retry
              </button>
            )}
          </div>
        ) : filteredPersonas.length === 0 ? (
          <div className="orbit-empty">
            <b>
              {query.trim()
                ? 'No personas match that search'
                : personas.length === 0
                  ? 'No personas synced yet'
                  : 'No personas in this group'}
            </b>
            <span className="quiet" style={{ fontSize: 12.5 }}>
              {query.trim()
                ? 'Try a different name, pronoun, or trait keyword.'
                : personas.length === 0
                  ? 'Sync your JanitorAI profile and personas, or create one.'
                  : 'Create a persona from the right panel to use it in chats.'}
            </span>
            {!query.trim() && personas.length === 0 && onSync && (
              <button type="button" className="btn small" style={{ marginTop: 6 }} onClick={onSync}>
                Sync from JanitorAI
              </button>
            )}
          </div>
        ) : (
          <div className="orbit-grid">
            {filteredPersonas.map((p) => (
              <OrbitPersonaCardTile
                key={p.id}
                persona={p}
                isActive={p.id === activeId}
                canDelete={personas.length > 1}
                onActivate={() => {
                  if (p.id !== activeId) void handleActivate(p.id)
                }}
                onEdit={() => openEdit(p)}
                onDelete={() => void handleDelete(p)}
              />
            ))}
          </div>
        )}
      </div>

      {/* Right Rail: Search + New Persona + Groups */}
      <aside className="orbit-scripts-rail orbit-chats-rail" aria-label="Persona search and groups">
        <div className="orbit-scripts-rail-group">
          <label className="search">
            <IconSearch />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search personas…"
            />
          </label>
          <button
            type="button"
            className="orbit-chars-export-btn"
            onClick={openNew}
          >
            <IconPlus />
            <span>New Persona</span>
          </button>
        </div>

        <div className="orbit-chats-rail-divider" />

        <div className="orbit-scripts-rail-group">
          <div className="orbit-chats-folders-head">
            <span className="orbit-scripts-rail-label">GROUPS</span>
            <button
              type="button"
              className="orbit-chats-folder-add-btn"
              title="New group"
              aria-label="New group"
              onClick={() => {
                setCreatingGroup((v) => !v)
                setNewGroupName('')
              }}
            >
              <IconPlus />
            </button>
          </div>

          {creatingGroup && (
            <form
              className="orbit-chats-folder-create"
              onSubmit={(e) => {
                e.preventDefault()
                void handleCreateGroup()
              }}
            >
              <input
                ref={createGroupInputRef}
                className="orbit-input orbit-folder-inline-input"
                placeholder="Group name…"
                value={newGroupName}
                onChange={(e) => setNewGroupName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setCreatingGroup(false)
                    setNewGroupName('')
                  }
                }}
              />
              <div className="orbit-chats-folder-create-actions">
                <button type="submit" className="btn small" disabled={groupBusy || !newGroupName.trim()}>
                  Create
                </button>
                <button
                  type="button"
                  className="btn ghost small"
                  onClick={() => {
                    setCreatingGroup(false)
                    setNewGroupName('')
                  }}
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          <div className="orbit-chats-rail-nav">
            <button
              type="button"
              className={`orbit-chats-rail-item${selectedGroup === 'all' ? ' on' : ''}`}
              onClick={() => setSelectedGroup('all')}
            >
              <IconAgents />
              <span className="grow">All</span>
              <small>{personas.length}</small>
            </button>
            <button
              type="button"
              className={`orbit-chats-rail-item${selectedGroup === 'ungrouped' ? ' on' : ''}`}
              onClick={() => setSelectedGroup('ungrouped')}
            >
              <IconFolder />
              <span className="grow">Ungrouped</span>
              <small>{ungroupedCount}</small>
            </button>
            {groups.map((g) => {
              const count = personas.filter((p) => p.groupId === g.id).length
              return (
                <button
                  key={g.id}
                  type="button"
                  className={`orbit-chats-rail-item${selectedGroup === g.id ? ' on' : ''}`}
                  onClick={() => setSelectedGroup(g.id)}
                >
                  <IconFolder />
                  <span className="grow truncate">{g.name}</span>
                  <small>{count}</small>
                </button>
              )
            })}
          </div>
        </div>
      </aside>

      {showForm && createPortal(
        <div
          className="orbit-modal-backdrop"
          onClick={() => { if (!uploadingAvatar && !saving) setShowForm(false) }}
        >
          <div
            className="orbit-modal orbit-persona-modal"
            role="dialog"
            aria-modal="true"
            aria-label={editingIsProfileDefault ? 'Edit Default Persona' : editingId ? 'Edit Persona' : 'Create Persona'}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="orbit-modal-head">
              <div>
                <h3>{editingIsProfileDefault ? 'Default Persona' : editingId ? 'Edit Persona' : 'Create Persona'}</h3>
              </div>
              <button
                type="button"
                className="iconbtn"
                disabled={uploadingAvatar || saving}
                aria-label="Close"
                onClick={() => setShowForm(false)}
              >
                ✕
              </button>
            </div>

            <div className="orbit-persona-editor-grid orbit-persona-modal-grid">
              <div
                role="button"
                tabIndex={0}
                aria-label="Upload persona image"
                className={`orbit-persona-dropzone${dragActive ? ' dragging' : ''}${uploadingAvatar ? ' uploading' : ''}`}
                onClick={() => { if (!uploadingAvatar) fileInputRef.current?.click() }}
                onKeyDown={(e) => {
                  if ((e.key === 'Enter' || e.key === ' ') && !uploadingAvatar) {
                    e.preventDefault()
                    fileInputRef.current?.click()
                  }
                }}
                onDragOver={(e) => { e.preventDefault(); setDragActive(true) }}
                onDragLeave={() => setDragActive(false)}
                onDrop={handleAvatarDrop}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif,image/bmp,image/avif"
                  style={{ display: 'none' }}
                  onChange={handleAvatarUpload}
                />
                {avatar ? (
                  <>
                    <img src={avatar} alt={name || 'Persona avatar'} />
                    {!uploadingAvatar && (
                      <button
                        type="button"
                        className="orbit-dropzone-clear"
                        title="Remove image"
                        aria-label="Remove image"
                        onClick={(e) => {
                          e.stopPropagation()
                          setAvatar('')
                        }}
                      >
                        <IconClose />
                      </button>
                    )}
                    <div className="orbit-persona-dropzone-overlay">Click or drop image</div>
                  </>
                ) : (
                  <div className="orbit-persona-dropzone-empty">
                    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
                      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                      <polyline points="17 8 12 3 7 8" />
                      <line x1="12" y1="3" x2="12" y2="15" />
                    </svg>
                    <span>Click or drop image</span>
                  </div>
                )}
                {uploadingAvatar && (
                  <div className="orbit-persona-dropzone-busy">
                    <Loader size={16} />
                    <span>Uploading…</span>
                  </div>
                )}
              </div>

              <div className="orbit-persona-editor-fields">
                <div className="orbit-persona-form-row">
                  <label className="orbit-field">
                    <span>Name</span>
                    <input className="orbit-input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Kaelen" autoFocus />
                  </label>
                  <label className="orbit-field">
                    <span>Pronouns</span>
                    <input
                      className="orbit-input"
                      value={editingIsProfileDefault ? 'they/them' : pronouns}
                      disabled={editingIsProfileDefault}
                      onChange={(e) => setPronouns(e.target.value)}
                      placeholder="e.g. he/him"
                    />
                  </label>
                </div>

                {!editingIsProfileDefault && (
                  <div className="orbit-persona-form-row-even">
                    <div className="orbit-field">
                      <span>Group</span>
                      <ChoiceSelect
                        value={groupId}
                        options={groupOptions}
                        onChange={setGroupId}
                        ariaLabel="Persona group"
                        variant="compact"
                      />
                    </div>
                    <div className="orbit-field">
                      <span>Default</span>
                      <button
                        type="button"
                        className={`orbit-active-toggle${isDefault ? ' on' : ''}`}
                        aria-pressed={isDefault}
                        onClick={() => setIsDefault((v) => !v)}
                      >
                        {isDefault && <IconCheck />}
                        <span>{isDefault ? 'Default' : 'Set as default'}</span>
                      </button>
                    </div>
                  </div>
                )}

                <label className="orbit-field" style={{ flex: 1 }}>
                  <span>{editingIsProfileDefault ? 'Profile Description' : 'Appearance, Background & Traits'}</span>
                  <textarea
                    className="orbit-textarea"
                    style={{ minHeight: 120, height: '100%' }}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder={editingIsProfileDefault ? 'Default persona description…' : 'Physical details, role in the world, temperament…'}
                  />
                </label>
              </div>
            </div>

            <div className="orbit-modal-foot">
              <button type="button" className="btn small quiet" disabled={uploadingAvatar || saving} onClick={() => setShowForm(false)}>
                Cancel
              </button>
              <button type="button" className="btn small" disabled={uploadingAvatar || saving || !name.trim()} onClick={() => void handleSave()}>
                {saving ? 'Saving…' : 'Save Persona'}
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </div>
  )
}
