import { useEffect, useRef, useState } from 'react'
import type {
  OrbitRpgActorState,
  OrbitRpgState,
  OrbitVnCgEntry,
  OrbitVnCustomScene,
  OrbitVnExpressionId,
  OrbitVnMoodId,
  OrbitVnSpriteMap,
} from '../../../shared/orbit'
import {
  VN_EXPRESSION_SLOTS,
  VN_MOODS,
  VN_SCENE_CATALOG,
  computeWarmth,
  matchExpressionFilename,
} from '../../../shared/vn'
import { desk } from '../../lib/desk'
import { IconClose, IconPlus } from '../../ui/icons'
import { requestCutout } from './vnCutout'

interface MediaLibraryItem {
  id?: string
  url: string
  name?: string
}

async function fileToSavedUrl(file: File): Promise<string> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ''))
    reader.onerror = () => reject(new Error('Failed to read image'))
    reader.readAsDataURL(file)
  })
  try {
    const res = (await desk.call('orbit:vn:saveAsset', { dataUrl, filename: file.name })) as {
      ok?: boolean
      url?: string
    } | null
    if (res?.ok && res.url) return res.url
  } catch {}
  return dataUrl
}

function useMediaLibraryImages(open: boolean) {
  const [items, setItems] = useState<MediaLibraryItem[]>([])
  const [loading, setLoading] = useState(false)
  useEffect(() => {
    if (!open) return
    let alive = true
    setLoading(true)
    void (desk.call('orbit:media:list', {}) as Promise<{ items?: Array<{ id?: string; url?: string; imageUrl?: string; name?: string }> } | null>)
      .then((res) => {
        if (!alive) return
        const list = (res?.items || [])
          .map((x) => ({ id: x.id, url: x.url || x.imageUrl || '', name: x.name || '' }))
          .filter((x) => Boolean(x.url))
        setItems(list)
      })
      .catch(() => {})
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [open])
  return { items, loading }
}

// ---------------------------------------------------------------------------
// 1. 25-Slot Expression Sprite & Outfit Manager Modal
// ---------------------------------------------------------------------------

export function OrbitVnSpritesModal({
  actor,
  onSaveActor,
  onClose,
}: {
  actor: OrbitRpgActorState
  onSaveActor: (next: OrbitRpgActorState) => void
  onClose: () => void
}) {
  const initialMap: OrbitVnSpriteMap = actor.sprites ?? {
    activeOutfitId: 'base',
    outfits: {
      base: { id: 'base', label: 'Base', minWarmth: 0, modelSelectable: true, slots: {} },
    },
  }
  const [spriteMap, setSpriteMap] = useState<OrbitVnSpriteMap>(initialMap)
  const [outfitId, setOutfitId] = useState<string>(initialMap.activeOutfitId || 'base')
  const [newOutfitName, setNewOutfitName] = useState('')
  const [pickingSlot, setPickingSlot] = useState<OrbitVnExpressionId | null>(null)
  const [bulkStatus, setBulkStatus] = useState<string>('')
  const [cuttingAll, setCuttingAll] = useState<boolean>(false)
  const bulkInputRef = useRef<HTMLInputElement>(null)
  const slotInputRef = useRef<HTMLInputElement>(null)
  const { items: mediaItems, loading: mediaLoading } = useMediaLibraryImages(Boolean(pickingSlot))

  const activeOutfit = spriteMap.outfits[outfitId] ?? spriteMap.outfits.base

  const commitMap = (nextMap: OrbitVnSpriteMap) => {
    setSpriteMap(nextMap)
    onSaveActor({ ...actor, outfitId: nextMap.activeOutfitId, sprites: nextMap })
  }

  const setSlot = (expr: OrbitVnExpressionId, url: string, minWarmth?: number) => {
    const cur = spriteMap.outfits[outfitId] ?? { id: outfitId, label: outfitId, slots: {} }
    const existing = cur.slots[expr]
    const nextOutfit = {
      ...cur,
      slots: {
        ...cur.slots,
        [expr]: { url, minWarmth: minWarmth ?? existing?.minWarmth ?? 0 },
      },
    }
    commitMap({ ...spriteMap, outfits: { ...spriteMap.outfits, [outfitId]: nextOutfit } })
  }

  const clearSlot = (expr: OrbitVnExpressionId) => {
    const cur = spriteMap.outfits[outfitId]
    if (!cur) return
    const nextSlots = { ...cur.slots }
    delete nextSlots[expr]
    commitMap({ ...spriteMap, outfits: { ...spriteMap.outfits, [outfitId]: { ...cur, slots: nextSlots } } })
  }

  const handleBulkFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return
    const cur = spriteMap.outfits[outfitId] ?? { id: outfitId, label: outfitId, slots: {} }
    const nextSlots = { ...cur.slots }
    let matched = 0
    for (const f of Array.from(files)) {
      const expr = matchExpressionFilename(f.name)
      if (!expr) continue
      const url = await fileToSavedUrl(f)
      nextSlots[expr] = { url, minWarmth: nextSlots[expr]?.minWarmth ?? 0 }
      matched++
    }
    commitMap({ ...spriteMap, outfits: { ...spriteMap.outfits, [outfitId]: { ...cur, slots: nextSlots } } })
    setBulkStatus(`Mapped ${matched}/${files.length} expression files`)
    window.setTimeout(() => setBulkStatus(''), 3200)
  }

  const addOutfit = () => {
    const label = newOutfitName.trim()
    if (!label) return
    const id = label.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 24) || `outfit_${Date.now().toString(36)}`
    if (spriteMap.outfits[id]) {
      setOutfitId(id)
      setNewOutfitName('')
      return
    }
    const nextMap: OrbitVnSpriteMap = {
      ...spriteMap,
      outfits: {
        ...spriteMap.outfits,
        [id]: { id, label, minWarmth: 0, modelSelectable: true, slots: {} },
      },
    }
    commitMap(nextMap)
    setOutfitId(id)
    setNewOutfitName('')
  }

  const handleCutoutAllSprites = async () => {
    if (cuttingAll) return
    const cur = spriteMap.outfits[outfitId]
    if (!cur) return
    const entries = Object.entries(cur.slots).filter(([, s]) => Boolean(s?.url)) as Array<
      [OrbitVnExpressionId, { url: string; minWarmth?: number }]
    >
    if (entries.length === 0) return
    setCuttingAll(true)
    const nextSlots = { ...cur.slots }
    let cutCount = 0
    let skipCount = 0
    try {
      for (let i = 0; i < entries.length; i++) {
        const [expr, slot] = entries[i]
        setBulkStatus(`Cutting out ${i + 1}/${entries.length}…`)
        const res = await requestCutout(slot.url, {
          autoDownload: true,
          onDownloadProgress: (pct) => setBulkStatus(`Downloading ISNet-Anime… ${pct}%`),
        })
        if (res.status === 'ready' && res.url && res.url !== slot.url) {
          nextSlots[expr] = { ...slot, url: res.url }
          cutCount++
        } else if (res.status === 'passthrough') {
          skipCount++
        }
      }
      commitMap({ ...spriteMap, outfits: { ...spriteMap.outfits, [outfitId]: { ...cur, slots: nextSlots } } })
      setBulkStatus(
        cutCount > 0
          ? `Cut out ${cutCount} sprite${cutCount === 1 ? '' : 's'}${skipCount ? ` (${skipCount} already PNG)` : ''}`
          : skipCount > 0
            ? 'All sprites already have transparent backgrounds'
            : 'No sprites updated',
      )
      window.setTimeout(() => setBulkStatus(''), 3600)
    } finally {
      setCuttingAll(false)
    }
  }

  const filledCount = Object.values(activeOutfit?.slots || {}).filter((s) => Boolean(s?.url)).length

  return (
    <div className="orbit-vn-modal-backdrop" onClick={onClose}>
      <div className="orbit-vn-modal" onClick={(e) => e.stopPropagation()}>
        <div className="orbit-vn-modal-head">
          <div>
            <div className="orbit-vn-modal-kicker">CHARACTER SPRITES · {actor.name.toUpperCase()}</div>
            <h3 className="orbit-vn-modal-title">Expressions & Outfits ({filledCount}/25)</h3>
          </div>
          <button type="button" className="orbit-vn-modal-close" onClick={onClose} aria-label="Close">
            <IconClose />
          </button>
        </div>

        {/* Outfit Axis Bar */}
        <div className="orbit-vn-outfit-bar">
          {Object.values(spriteMap.outfits).map((o) => (
            <button
              key={o.id}
              type="button"
              className={`orbit-vn-pill${outfitId === o.id ? ' is-on' : ''}`}
              onClick={() => {
                setOutfitId(o.id)
                commitMap({ ...spriteMap, activeOutfitId: o.id })
              }}
            >
              {o.label}
              {o.minWarmth ? ` · ${o.minWarmth}` : ''}
            </button>
          ))}
          <div className="orbit-vn-inline-add">
            <input
              value={newOutfitName}
              onChange={(e) => setNewOutfitName(e.target.value)}
              placeholder="New outfit…"
              onKeyDown={(e) => {
                if (e.key === 'Enter') addOutfit()
              }}
            />
            <button type="button" onClick={addOutfit} title="Add outfit">
              <IconPlus />
            </button>
          </div>
        </div>

        {/* Bulk Upload + Auto Cutout Row */}
        <div className="orbit-vn-modal-bar">
          <button type="button" className="orbit-vn-action-btn" onClick={() => bulkInputRef.current?.click()}>
            + Bulk upload by filename
          </button>
          {filledCount > 0 && (
            <button
              type="button"
              className="orbit-vn-action-btn"
              disabled={cuttingAll}
              onClick={() => void handleCutoutAllSprites()}
              title="Run local ISNet-Anime background removal across all filled slots in this outfit"
            >
              {cuttingAll ? 'Cutting out…' : 'Cut out all sprites'}
            </button>
          )}
          <span className="orbit-vn-hint">e.g. blush.png → Blush · Missing slots fall back by emotion family & Base outfit</span>
          {bulkStatus && <span className="orbit-vn-status">{bulkStatus}</span>}
          <input
            ref={bulkInputRef}
            type="file"
            accept="image/*"
            multiple
            hidden
            onChange={(e) => void handleBulkFiles(e.target.files)}
          />
          <input
            ref={slotInputRef}
            type="file"
            accept="image/*"
            hidden
            onChange={async (e) => {
              const f = e.target.files?.[0]
              if (f && pickingSlot) {
                const url = await fileToSavedUrl(f)
                setSlot(pickingSlot, url)
                setPickingSlot(null)
              }
              e.target.value = ''
            }}
          />
        </div>

        {/* Media Library inline picker when a slot is selected */}
        {pickingSlot && (
          <div className="orbit-vn-picker-bar">
            <div className="orbit-vn-picker-head">
              <span>Assign sprite for <strong>{pickingSlot}</strong></span>
              <div className="orbit-vn-picker-btns">
                <button type="button" className="orbit-vn-action-btn" onClick={() => slotInputRef.current?.click()}>
                  Upload File
                </button>
                <button type="button" className="orbit-vn-pill" onClick={() => setPickingSlot(null)}>
                  Cancel
                </button>
              </div>
            </div>
            <div className="orbit-vn-media-strip">
              {mediaLoading && <span className="orbit-vn-hint">Loading Janitor Media Library…</span>}
              {!mediaLoading && mediaItems.length === 0 && (
                <span className="orbit-vn-hint">No Media Library images cached — use Upload File above.</span>
              )}
              {mediaItems.slice(0, 30).map((it, i) => (
                <button
                  key={it.id || i}
                  type="button"
                  className="orbit-vn-media-thumb"
                  onClick={() => {
                    setSlot(pickingSlot, it.url)
                    setPickingSlot(null)
                  }}
                >
                  <img src={it.url} alt={it.name || ''} />
                </button>
              ))}
            </div>
          </div>
        )}

        {/* 4-Column Expression Grid */}
        <div className="orbit-vn-expr-grid">
          {VN_EXPRESSION_SLOTS.map((slot) => {
            const entry = activeOutfit?.slots?.[slot.id]
            return (
              <div key={slot.id} className={`orbit-vn-expr-card${entry?.url ? ' has-art' : ''}`}>
                <button
                  type="button"
                  className="orbit-vn-expr-thumb"
                  onClick={() => setPickingSlot(slot.id)}
                  title={`Set ${slot.label} sprite`}
                >
                  {entry?.url ? (
                    <img src={entry.url} alt={slot.label} />
                  ) : (
                    <span className="orbit-vn-expr-empty">+</span>
                  )}
                </button>
                <div className="orbit-vn-expr-foot">
                  <span className="orbit-vn-expr-lbl">{slot.label}</span>
                  <div className="orbit-vn-expr-meta">
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={entry?.minWarmth ?? 0}
                      title="Minimum warmth required to unlock"
                      onChange={(e) => {
                        if (!entry?.url) return
                        setSlot(slot.id, entry.url, Math.max(0, Math.min(100, Number(e.target.value) || 0)))
                      }}
                    />
                    {entry?.url && (
                      <button type="button" className="orbit-vn-expr-del" onClick={() => clearSlot(slot.id)} title="Clear">
                        ×
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// 2. Scene Backgrounds Grid & Per-Mood MusicMania BGM Modal
// ---------------------------------------------------------------------------

export function OrbitVnScenesModal({
  rpgState,
  onUpdateState,
  onClose,
}: {
  rpgState: OrbitRpgState
  onUpdateState: (next: OrbitRpgState) => void
  onClose: () => void
}) {
  const [previewNight, setPreviewNight] = useState(rpgState.worldClock?.phase === 'night')
  const [tab, setTab] = useState<'scenes' | 'bgm'>('scenes')
  const [customName, setCustomName] = useState('')
  const [customOutdoor, setCustomOutdoor] = useState(false)
  const [bgmQuery, setBgmQuery] = useState('')
  const [bgmMood, setBgmMood] = useState<OrbitVnMoodId>('calm')
  const [bgmResults, setBgmResults] = useState<Array<{ title: string; artist?: string; url: string }>>([])
  const [bgmSearching, setBgmSearching] = useState(false)
  const customFileRef = useRef<HTMLInputElement>(null)

  const primaryNpc = Object.values(rpgState.actors || {}).find((a) => !a.isUser)
  const warmth = computeWarmth(primaryNpc?.bond, primaryNpc?.trust ?? 0)
  const locks = rpgState.sceneWarmthLocks || {}

  const selectScene = (id: string, label: string) => {
    onUpdateState({
      ...rpgState,
      scene: { ...rpgState.scene, bgId: id, location: label },
    })
  }

  const setLock = (id: string, val: number) => {
    onUpdateState({
      ...rpgState,
      sceneWarmthLocks: { ...locks, [id]: Math.max(0, Math.min(100, val)) },
    })
  }

  const handleAddCustomScene = async (file: File | null) => {
    if (!file) return
    const label = customName.trim() || file.name.replace(/\.[^.]+$/, '')
    const id = label.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 28) || `scene-${Date.now().toString(36)}`
    const url = await fileToSavedUrl(file)
    const entry: OrbitVnCustomScene = { id, label, dayUrl: url, outdoor: customOutdoor, minWarmth: 0 }
    onUpdateState({
      ...rpgState,
      customScenes: [...(rpgState.customScenes || []).filter((c) => c.id !== id), entry],
      scene: { ...rpgState.scene, bgId: id, location: label },
    })
    setCustomName('')
  }

  const searchMusic = async () => {
    const q = bgmQuery.trim()
    if (!q) return
    setBgmSearching(true)
    try {
      const res = (await desk.call('orbit:music:search', q)) as Array<{
        title?: string
        name?: string
        artist?: string
        url?: string
        permalink_url?: string
      }> | null
      setBgmResults(
        (res || [])
          .map((r) => ({
            title: r.title || r.name || 'Track',
            artist: r.artist || '',
            url: r.url || r.permalink_url || '',
          }))
          .filter((r) => Boolean(r.url))
          .slice(0, 8),
      )
    } catch {
      setBgmResults([])
    } finally {
      setBgmSearching(false)
    }
  }

  return (
    <div className="orbit-vn-modal-backdrop" onClick={onClose}>
      <div className="orbit-vn-modal is-wide" onClick={(e) => e.stopPropagation()}>
        <div className="orbit-vn-modal-head">
          <div>
            <div className="orbit-vn-modal-kicker">VISUAL NOVEL STAGE · WARMTH {warmth}/100</div>
            <h3 className="orbit-vn-modal-title">Scene Backgrounds & Mood BGM</h3>
          </div>
          <div className="orbit-vn-modal-head-right">
            <div className="orbit-vn-mode-seg">
              <button type="button" className={`orbit-vn-seg-btn${tab === 'scenes' ? ' is-on' : ''}`} onClick={() => setTab('scenes')}>
                Scenes
              </button>
              <button type="button" className={`orbit-vn-seg-btn${tab === 'bgm' ? ' is-on' : ''}`} onClick={() => setTab('bgm')}>
                Mood BGM
              </button>
            </div>
            <button type="button" className="orbit-vn-modal-close" onClick={onClose} aria-label="Close">
              <IconClose />
            </button>
          </div>
        </div>

        {tab === 'scenes' ? (
          <>
            <div className="orbit-vn-modal-bar">
              <div className="orbit-vn-mode-seg">
                <button type="button" className={`orbit-vn-seg-btn${!previewNight ? ' is-on' : ''}`} onClick={() => setPreviewNight(false)}>
                  Day
                </button>
                <button type="button" className={`orbit-vn-seg-btn${previewNight ? ' is-on' : ''}`} onClick={() => setPreviewNight(true)}>
                  Night
                </button>
              </div>
              <div className="orbit-vn-inline-add">
                <input value={customName} onChange={(e) => setCustomName(e.target.value)} placeholder="Custom scene name…" />
                <label className="orbit-vn-check-inline">
                  <input type="checkbox" checked={customOutdoor} onChange={(e) => setCustomOutdoor(e.target.checked)} />
                  Outdoor
                </label>
                <button type="button" className="orbit-vn-action-btn" onClick={() => customFileRef.current?.click()}>
                  + Upload Scene
                </button>
                <input
                  ref={customFileRef}
                  type="file"
                  accept="image/*"
                  hidden
                  onChange={(e) => {
                    void handleAddCustomScene(e.target.files?.[0] || null)
                    e.target.value = ''
                  }}
                />
              </div>
            </div>

            <div className="orbit-vn-scene-grid">
              {(rpgState.customScenes || []).map((cs) => {
                const isActive = rpgState.scene.bgId === cs.id
                const minW = locks[cs.id] ?? cs.minWarmth ?? 0
                return (
                  <div key={cs.id} className={`orbit-vn-scene-card${isActive ? ' is-active' : ''}`}>
                    <button type="button" className="orbit-vn-scene-thumb" onClick={() => selectScene(cs.id, cs.label)}>
                      <img src={previewNight && cs.nightUrl ? cs.nightUrl : cs.dayUrl} alt={cs.label} />
                    </button>
                    <div className="orbit-vn-expr-foot">
                      <span className="orbit-vn-expr-lbl">{cs.label}</span>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={minW}
                        title="Warmth threshold"
                        onChange={(e) => setLock(cs.id, Number(e.target.value) || 0)}
                      />
                    </div>
                  </div>
                )
              })}

              {VN_SCENE_CATALOG.map((sc) => {
                const isActive = rpgState.scene.bgId === sc.id
                const minW = locks[sc.id] ?? sc.defaultWarmth
                const locked = minW > warmth
                const folder = previewNight && sc.hasNight ? 'night' : sc.hasDay ? 'day' : 'night'
                return (
                  <div key={sc.id} className={`orbit-vn-scene-card${isActive ? ' is-active' : ''}${locked ? ' is-locked' : ''}`}>
                    <button type="button" className="orbit-vn-scene-thumb" onClick={() => selectScene(sc.id, sc.label)}>
                      <img src={`./vn-scenes/${folder}/${sc.id}.webp`} alt={sc.label} loading="lazy" />
                      {locked && <span className="orbit-vn-lock-badge">Warmth {minW}</span>}
                    </button>
                    <div className="orbit-vn-expr-foot">
                      <span className="orbit-vn-expr-lbl">{sc.label}</span>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={minW}
                        title="Warmth threshold"
                        onChange={(e) => setLock(sc.id, Number(e.target.value) || 0)}
                      />
                    </div>
                  </div>
                )
              })}
            </div>
          </>
        ) : (
          <div className="orbit-vn-bgm-pane">
            <div className="orbit-vn-outfit-bar">
              {VN_MOODS.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  className={`orbit-vn-pill${bgmMood === m.id ? ' is-on' : ''}`}
                  onClick={() => setBgmMood(m.id)}
                >
                  {m.label}
                  {rpgState.bgmTracks?.[m.id]?.title ? ' · ●' : ''}
                </button>
              ))}
            </div>
            <div className="orbit-vn-modal-bar">
              <div className="orbit-vn-inline-add is-grow">
                <input
                  value={bgmQuery}
                  onChange={(e) => setBgmQuery(e.target.value)}
                  placeholder={`Search SoundCloud / MusicMania for "${bgmMood}" mood…`}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void searchMusic()
                  }}
                />
                <button type="button" className="orbit-vn-action-btn" onClick={() => void searchMusic()} disabled={bgmSearching}>
                  {bgmSearching ? 'Searching…' : 'Search'}
                </button>
              </div>
            </div>
            {rpgState.bgmTracks?.[bgmMood] && (
              <div className="orbit-vn-bgm-assigned">
                <span>
                  Active for <strong>{bgmMood}</strong>: {rpgState.bgmTracks[bgmMood]!.title}
                </span>
                <button
                  type="button"
                  className="orbit-vn-pill"
                  onClick={() => {
                    const next = { ...(rpgState.bgmTracks || {}) }
                    delete next[bgmMood]
                    onUpdateState({ ...rpgState, bgmTracks: next })
                  }}
                >
                  Clear
                </button>
              </div>
            )}
            <div className="orbit-vn-bgm-list">
              {bgmResults.map((r, i) => (
                <button
                  key={i}
                  type="button"
                  className="orbit-vn-bgm-row"
                  onClick={() =>
                    onUpdateState({
                      ...rpgState,
                      bgmTracks: { ...(rpgState.bgmTracks || {}), [bgmMood]: { title: r.title, url: r.url } },
                    })
                  }
                >
                  <span>{r.title}</span>
                  <span className="orbit-vn-hint">{r.artist}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// 3. CG Gallery Modal (Warmth & Flag Gated)
// ---------------------------------------------------------------------------

export function OrbitVnGalleryModal({
  rpgState,
  onUpdateState,
  onClose,
}: {
  rpgState: OrbitRpgState
  onUpdateState: (next: OrbitRpgState) => void
  onClose: () => void
}) {
  const [title, setTitle] = useState('')
  const [minWarmth, setMinWarmth] = useState(50)
  const [lightbox, setLightbox] = useState<OrbitVnCgEntry | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const primaryNpc = Object.values(rpgState.actors || {}).find((a) => !a.isUser)
  const warmth = computeWarmth(primaryNpc?.bond, primaryNpc?.trust ?? 0)
  const flags = rpgState.storyFlags || []
  const entries = rpgState.cgGallery || []

  const addCg = async (file: File | null) => {
    if (!file) return
    const url = await fileToSavedUrl(file)
    const entry: OrbitVnCgEntry = {
      id: `cg_${Date.now().toString(36)}`,
      title: title.trim() || file.name.replace(/\.[^.]+$/, ''),
      url,
      minWarmth,
      unlocked: warmth >= minWarmth,
    }
    onUpdateState({ ...rpgState, cgGallery: [...entries, entry] })
    setTitle('')
  }

  return (
    <div className="orbit-vn-modal-backdrop" onClick={onClose}>
      <div className="orbit-vn-modal is-wide" onClick={(e) => e.stopPropagation()}>
        <div className="orbit-vn-modal-head">
          <div>
            <div className="orbit-vn-modal-kicker">MEMORY ARCHIVE · WARMTH {warmth}/100</div>
            <h3 className="orbit-vn-modal-title">CG Gallery</h3>
          </div>
          <button type="button" className="orbit-vn-modal-close" onClick={onClose} aria-label="Close">
            <IconClose />
          </button>
        </div>

        <div className="orbit-vn-modal-bar">
          <div className="orbit-vn-inline-add is-grow">
            <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="CG title (e.g. Rain at the Gate)…" />
            <label className="orbit-vn-check-inline">
              Warmth
              <input
                type="number"
                min={0}
                max={100}
                value={minWarmth}
                onChange={(e) => setMinWarmth(Number(e.target.value) || 0)}
                style={{ width: 52 }}
              />
            </label>
            <button type="button" className="orbit-vn-action-btn" onClick={() => fileRef.current?.click()}>
              + Add CG
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              hidden
              onChange={(e) => {
                void addCg(e.target.files?.[0] || null)
                e.target.value = ''
              }}
            />
          </div>
        </div>

        {entries.length === 0 ? (
          <div className="orbit-vn-cg-empty">
            {[1, 2, 3].map((n) => (
              <div key={n} className="orbit-vn-cg-placeholder">
                <span>0{n} / LOCKED · ADD MILESTONE ART</span>
              </div>
            ))}
          </div>
        ) : (
          <div className="orbit-vn-scene-grid">
            {entries.map((cg, idx) => {
              const isUnlocked =
                cg.unlocked ||
                (cg.minWarmth !== undefined && warmth >= cg.minWarmth) ||
                Boolean(cg.requiredFlag && flags.includes(cg.requiredFlag))
              return (
                <div key={cg.id} className={`orbit-vn-scene-card${isUnlocked ? '' : ' is-locked'}`}>
                  <button
                    type="button"
                    className="orbit-vn-scene-thumb"
                    onClick={() => isUnlocked && setLightbox(cg)}
                  >
                    {isUnlocked ? (
                      <img src={cg.url} alt={cg.title} />
                    ) : (
                      <div className="orbit-vn-cg-locked-box">
                        <span>0{idx + 1} / LOCKED</span>
                        <small>Warmth {cg.minWarmth ?? 50}</small>
                      </div>
                    )}
                  </button>
                  <div className="orbit-vn-expr-foot">
                    <span className="orbit-vn-expr-lbl">{isUnlocked ? cg.title : 'Locked Milestone'}</span>
                    <button
                      type="button"
                      className="orbit-vn-expr-del"
                      onClick={() => onUpdateState({ ...rpgState, cgGallery: entries.filter((x) => x.id !== cg.id) })}
                    >
                      ×
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        )}

        {lightbox && (
          <div className="orbit-vn-lightbox" onClick={() => setLightbox(null)}>
            <img src={lightbox.url} alt={lightbox.title} />
            <div className="orbit-vn-lightbox-cap">{lightbox.title}</div>
          </div>
        )}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// 4. Prompt Inspector Modal (Verify Selective Loading & Token Breakdown)
// ---------------------------------------------------------------------------

export function OrbitPromptInspectorModal({
  sessionId,
  onClose,
}: {
  sessionId: string
  onClose: () => void
}) {
  const [data, setData] = useState<{
    baseSystem?: string
    rpgPrompt?: string
    scriptsCount?: number
    turnsCount?: number
    tokens?: { base: number; rpg: number; history: number; total: number }
    error?: string
  } | null>(null)

  useEffect(() => {
    void (desk.call('orbit:vn:inspectPrompt', sessionId) as Promise<typeof data>)
      .then((res) => setData(res))
      .catch((e) => setData({ error: e instanceof Error ? e.message : 'Failed to inspect prompt' }))
  }, [sessionId])

  return (
    <div className="orbit-vn-modal-backdrop" onClick={onClose}>
      <div className="orbit-vn-modal is-wide" onClick={(e) => e.stopPropagation()}>
        <div className="orbit-vn-modal-head">
          <div>
            <div className="orbit-vn-modal-kicker">PROMPT INSPECTOR · SELECTIVE LOADING VERIFICATION</div>
            <h3 className="orbit-vn-modal-title">Assembled Prompt & Token Budget</h3>
          </div>
          <button type="button" className="orbit-vn-modal-close" onClick={onClose} aria-label="Close">
            <IconClose />
          </button>
        </div>

        {!data ? (
          <div className="orbit-vn-hint" style={{ padding: 20 }}>Inspecting prompt…</div>
        ) : data.error ? (
          <div className="orbit-vn-hint" style={{ padding: 20 }}>{data.error}</div>
        ) : (
          <div className="orbit-vn-inspector-body">
            <div className="orbit-vn-token-row">
              <span>Base Card & Lorebooks ({data.scriptsCount ?? 0}): <strong>~{data.tokens?.base ?? 0} tok</strong></span>
              <span>VN / RPG / Anti-Slop: <strong>~{data.tokens?.rpg ?? 0} tok</strong></span>
              <span>History ({data.turnsCount ?? 0} turns): <strong>~{data.tokens?.history ?? 0} tok</strong></span>
              <span>Total: <strong>~{data.tokens?.total ?? 0} tok</strong></span>
            </div>
            <label className="orbit-vn-inspector-lbl">VN / RPG Director, Bond, Facts & Anti-Slop Addendum</label>
            <pre className="orbit-vn-inspector-pre">{data.rpgPrompt || '(0 tokens — no active RPG/VN modules)'}</pre>
            <label className="orbit-vn-inspector-lbl">Base System Prompt (Card + Persona + Executed JanitorAI Lorebooks & Scripts)</label>
            <pre className="orbit-vn-inspector-pre">{data.baseSystem || ''}</pre>
          </div>
        )}
      </div>
    </div>
  )
}
