import { useEffect, useLayoutEffect, useRef, useState, type ChangeEvent, type ClipboardEvent, type DragEvent, type MouseEvent as ReactMouseEvent } from 'react'
import { createPortal } from 'react-dom'
import { ChoiceSelect } from '../../ui/Select'
import {
  computeCharacterTokenCounts,
  MAX_EXCLUSIVE_COVER_BYTES,
  replaceMacros,
  resolveOrbitEventTheme,
  type OrbitAccountStatus,
  type OrbitCard,
  type OrbitCharacterDraft,
  type OrbitCoverCreatorInfo,
  type OrbitEditCharacterSession,
  type OrbitEventTheme,
  type OrbitExclusiveCover,
  type OrbitOfficialTag,
  type OrbitScript,
  type OrbitSoundCloudTrack,
} from '../../../shared/orbit'
import { desk } from '../../lib/desk'
import { Loader } from '../../ui/bits'
import { IconDown, IconPlus } from '../../ui/icons'
import { OrbitCardTile } from './OrbitCardTile'
import { CollabFieldBadge, useCollabState } from './OrbitCollabButton'
import { OrbitMusicManiaModal } from './OrbitMusicManiaModal'
import { OrbitStripMakerModal } from './OrbitStripMakerModal'
import { OrbitWebpConverterModal } from './OrbitWebpConverterModal'
import { imageFileToUploadPayload, renderOrbitRichHtml, sanitizeOrbitBio } from './utils'

type SectionId = 'overview' | 'bio' | 'definition'
type FieldKey = 'avatar' | 'name' | 'chat_name' | 'description' | 'tags' | 'personality' | 'first_messages'

interface ParsedPngData {
  name: string
  chat_name?: string
  description: string
  personality: string
  scenario: string
  first_message: string
  alternate_greetings: string[]
  example_dialogs: string
  tags: string[]
}

const PRONOUN_MACROS = [
  { code: '{{subj}}', desc: 'subjective (he/she/they)' },
  { code: '{{obj}}', desc: 'objective (him/her/them)' },
  { code: '{{poss}}', desc: 'possessive (his/her/their)' },
  { code: '{{poss_p}}', desc: 'possessive pronoun (his/hers/theirs)' },
  { code: '{{ref}}', desc: 'reflexive (himself/herself/themselves)' },
  { code: '{{char}}', desc: 'character chat name / title' },
  { code: '{{user}}', desc: 'your active persona name' },
]

const EVENT_THEME_OPTIONS: Array<{
  theme: OrbitEventTheme | null
  slug: string
  label: string
  subtitle: string
  swatch: string
}> = [
  { theme: null, slug: '', label: 'Default', subtitle: 'Obsidian standard', swatch: '#52525b' },
  { theme: 'xmas', slug: 'xmas', label: '#xmas', subtitle: 'Winter crimson', swatch: '#ef4444' },
  { theme: 'ny2025', slug: '2025', label: '#2025', subtitle: 'Matrix neon', swatch: '#22c55e' },
  { theme: 'kinktober', slug: 'kinktober', label: '#KinkTober', subtitle: 'Amber ember', swatch: '#f97316' },
  { theme: 'valentine', slug: 'thevalentine', label: '#TheValentine', subtitle: 'Velvet rose', swatch: '#fb7185' },
  { theme: 'passport', slug: 'passporttopages', label: '#passporttopages', subtitle: 'Coastal teal', swatch: '#2dd4bf' },
  { theme: 'spring', slug: 'springfever', label: '#Springfever', subtitle: 'Sakura mauve', swatch: '#f9a8d4' },
]

function makeBlankDraft(): OrbitCharacterDraft {
  return {
    avatar: '',
    avatarUrl: '',
    name: '',
    chat_name: '',
    description: '',
    personality: '',
    scenario: '',
    first_messages: [''],
    example_dialogs: '',
    is_nsfw: true,
    tag_ids: [],
    custom_tags: [],
    soundcloud_track_id: '',
    updatedAt: 0,
  }
}

function syncTextareaHeight(el: HTMLTextAreaElement | null) {
  if (!el) return
  el.style.height = 'auto'
  el.style.height = `${Math.max(el.scrollHeight, 160)}px`
}

function hasDraftContent(d: OrbitCharacterDraft): boolean {
  return Boolean(
    d.avatar ||
      d.name.trim() ||
      d.chat_name.trim() ||
      sanitizeOrbitBio(d.description) ||
      /<img\b/i.test(d.description || '') ||
      d.personality.trim() ||
      d.scenario.trim() ||
      d.example_dialogs.trim() ||
      d.first_messages.some((m) => m.trim()) ||
      d.tag_ids.length > 0 ||
      d.custom_tags.length > 0 ||
      d.soundcloud_track_id?.trim(),
  )
}

function fileToBase64DataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const fr = new FileReader()
    fr.onload = () => resolve(String(fr.result || ''))
    fr.onerror = () => reject(new Error('Failed to read file'))
    fr.readAsDataURL(file)
  })
}

export function OrbitCreateCharacterView({
  mode = 'create',
  editSession = null,
  account,
  fallbackCreatorName,
  fallbackCreatorAvatar,
  section,
  onSectionChange,
  activePersonaName,
  activePersonaPronouns,
  onBack,
  onCancelEdit,
  onCreated,
  onUpdated,
  exclusiveCover,
  coverCreator,
  onCoverChanged,
  say,
}: {
  mode?: 'create' | 'edit'
  editSession?: OrbitEditCharacterSession | null
  account: OrbitAccountStatus | null
  fallbackCreatorName?: string
  fallbackCreatorAvatar?: string
  section?: SectionId
  onSectionChange?: (s: SectionId) => void
  activePersonaName: string
  activePersonaPronouns?: string
  onBack: () => void
  onCancelEdit?: () => void
  onCreated: (bot: OrbitCard, characters: OrbitCard[]) => void
  onUpdated?: (bot: OrbitCard, characters: OrbitCard[]) => void
  exclusiveCover?: OrbitExclusiveCover | null
  coverCreator?: OrbitCoverCreatorInfo | null
  onCoverChanged?: (botId: string, cover: OrbitExclusiveCover | null) => void
  say: (t: string) => void
}) {
  const isEdit = mode === 'edit' && Boolean(editSession?.botId)
  const [avatarTarget, setAvatarTarget] = useState<'janitor' | 'orbit'>('janitor')
  const [pendingOrbitCoverFile, setPendingOrbitCoverFile] = useState<File | null>(null)
  const [orbitCoverPreviewUrl, setOrbitCoverPreviewUrl] = useState('')
  const [uploadingOrbitCover, setUploadingOrbitCover] = useState(false)
  const canSetOrbitCover = Boolean(coverCreator?.ok)
  const activeOrbitCoverUrl = orbitCoverPreviewUrl || exclusiveCover?.url || ''
  const [draft, setDraft] = useState<OrbitCharacterDraft>(() =>
    isEdit && editSession?.draft
      ? {
          ...makeBlankDraft(),
          ...editSession.draft,
          first_messages:
            Array.isArray(editSession.draft.first_messages) && editSession.draft.first_messages.length > 0
              ? editSession.draft.first_messages
              : [''],
        }
      : makeBlankDraft(),
  )
  const [restoredFromAutosave, setRestoredFromAutosave] = useState(false)
  const [draftReady, setDraftReady] = useState(false)
  const [notifyFollowers, setNotifyFollowers] = useState(false)
  const [allScripts, setAllScripts] = useState<OrbitScript[]>([])
  const [attachedScriptIds, setAttachedScriptIds] = useState<string[]>(() => editSession?.initialScriptIds ?? [])
  const [scriptDropdownOpen, setScriptDropdownOpen] = useState(false)
  const [scriptSearch, setScriptSearch] = useState('')
  const scriptPickerRef = useRef<HTMLDivElement>(null)
  const [internalSection, setInternalSection] = useState<SectionId>('overview')
  const activeSection = section ?? internalSection
  const setSection = (s: SectionId) => {
    setInternalSection(s)
    onSectionChange?.(s)
  }

  // Avatar upload & PNG import
  const [localPreviewUrl, setLocalPreviewUrl] = useState('')
  const [uploadingAvatar, setUploadingAvatar] = useState(false)
  const [dragOver, setDragOver] = useState(false)
  const [pendingPngImport, setPendingPngImport] = useState<ParsedPngData | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  // Bio editor visual/HTML mode & image resizer
  const [bioHtmlMode, setBioHtmlMode] = useState(false)
  const [bioRenderEpoch, setBioRenderEpoch] = useState(0)
  const [bioInsertPop, setBioInsertPop] = useState<'link' | 'image' | null>(null)
  const [bioInsertUrl, setBioInsertUrl] = useState('')
  const bioInsertInputRef = useRef<HTMLInputElement>(null)
  const bioEditableRef = useRef<HTMLDivElement>(null)
  const bioStageRef = useRef<HTMLDivElement>(null)
  const [selectedBioImg, setSelectedBioImg] = useState<HTMLImageElement | null>(null)
  const [bioImgBox, setBioImgBox] = useState<{ left: number; top: number; width: number; height: number } | null>(null)

  // Tags & Music Mania
  const [officialTags, setOfficialTags] = useState<OrbitOfficialTag[]>([])
  const [tagInput, setTagInput] = useState('')
  const [tagDropdownOpen, setTagDropdownOpen] = useState(false)
  const [suggestedCustomTags, setSuggestedCustomTags] = useState<string[]>([])
  const [musicModalOpen, setMusicModalOpen] = useState(false)
  const [webpModalOpen, setWebpModalOpen] = useState(false)
  const [stripModalOpen, setStripModalOpen] = useState(false)
  const [resolvedMusicTrack, setResolvedMusicTrack] = useState<OrbitSoundCloudTrack | null>(null)
  const [themeMenuOpen, setThemeMenuOpen] = useState(false)
  const tagPickerRef = useRef<HTMLDivElement>(null)
  const previewWrapRef = useRef<HTMLDivElement>(null)
  const defSectionRef = useRef<HTMLElement>(null)
  const mainAreaRef = useRef<HTMLDivElement>(null)
  const [quotePop, setQuotePop] = useState<{ x: number; y: number; text: string; who: string } | null>(null)

  // Definition helpers & Initial messages tabs
  const [definitionTab, setDefinitionTab] = useState<'personality' | 'scenario' | 'greetings' | 'examples'>('personality')
  const [macrosOpen, setMacrosOpen] = useState(false)
  const [activeGreetingIdx, setActiveGreetingIdx] = useState(0)
  const [greetingMode, setGreetingMode] = useState<'write' | 'preview'>('write')
  const [pendingDeleteGreetingIdx, setPendingDeleteGreetingIdx] = useState<number | null>(null)

  // Submission & validation
  const [errors, setErrors] = useState<Partial<Record<FieldKey, string>>>({})
  const [submitting, setSubmitting] = useState(false)

  // Load saved draft (create mode) OR hydrate edit session + scripts (edit mode) + official tags
  useEffect(() => {
    let alive = true
    setDraftReady(false)
    setNotifyFollowers(false)
    if (isEdit && editSession) {
      setDraft({
        ...makeBlankDraft(),
        ...editSession.draft,
        first_messages:
          Array.isArray(editSession.draft.first_messages) && editSession.draft.first_messages.length > 0
            ? editSession.draft.first_messages
            : [''],
      })
      setAttachedScriptIds(Array.isArray(editSession.initialScriptIds) ? editSession.initialScriptIds : [])
      setLocalPreviewUrl('')
      setBioRenderEpoch((n) => n + 1)
      void (desk.call('orbit:tags') as Promise<OrbitOfficialTag[]>)
        .then((tags) => {
          if (alive && Array.isArray(tags)) setOfficialTags(tags)
        })
        .catch(() => {})
      void (desk.call('orbit:scripts:cached') as Promise<OrbitScript[]>)
        .then(async (cached) => {
          if (!alive) return
          const list = Array.isArray(cached) ? cached : []
          if (list.length > 0) setAllScripts(list)
          // Also sync fresh scripts if cache is empty or missing any attached script IDs
          const missingAttached = (editSession.initialScriptIds ?? []).some(
            (id) => !list.some((s) => s.id === id),
          )
          if (list.length === 0 || missingAttached) {
            const synced = (await desk.call('orbit:scripts:sync').catch(() => null)) as {
              ok?: boolean
              scripts?: OrbitScript[]
            } | null
            if (alive && synced?.ok && Array.isArray(synced.scripts)) {
              setAllScripts(synced.scripts)
            }
          }
        })
        .catch(() => {})
        .finally(() => {
          if (alive) setDraftReady(true)
        })
      return () => {
        alive = false
      }
    }

    void Promise.all([
      desk.call('orbit:character:draft:get') as Promise<OrbitCharacterDraft | null>,
      desk.call('orbit:tags') as Promise<OrbitOfficialTag[]>,
    ])
      .then(([saved, tags]) => {
        if (!alive) return
        if (Array.isArray(tags)) setOfficialTags(tags)
        if (saved && hasDraftContent(saved)) {
          setDraft({
            ...makeBlankDraft(),
            ...saved,
            first_messages: Array.isArray(saved.first_messages) && saved.first_messages.length > 0 ? saved.first_messages : [''],
          })
          setRestoredFromAutosave(true)
          setBioRenderEpoch((n) => n + 1)
        }
      })
      .catch(() => {})
      .finally(() => {
        if (alive) setDraftReady(true)
      })
    return () => {
      alive = false
    }
  }, [isEdit, editSession?.botId])

  // Subscribe to live updates pushed from Creator Hub Workers + live scripts sync
  const collab = useCollabState()
  const isCollabChar = Boolean(collab?.active && collab.kind === 'character')
  const isCollabGuest = isCollabChar && collab?.role === 'guest'
  const collabPeers = isCollabChar ? (collab?.peers ?? []) : []
  const skipNextAutoSaveRef = useRef(false)
  const skipNextCollabPushRef = useRef(false)
  const lastCollabSentRef = useRef<OrbitCharacterDraft | null>(null)
  const lastLocalFieldAtRef = useRef<Record<string, number>>({})
  const [collabPublishedBanner, setCollabPublishedBanner] = useState<{
    event: 'published' | 'updated'
    targetName: string
    by: string
    botId?: string
  } | null>(null)
  const notifyCollabField = (field: string) => {
    if (!isCollabChar) return
    void desk.call('collab:field', field).catch(() => {})
  }
  useEffect(() => {
    const channel = isEdit ? 'orbit:edit-draft' : 'orbit:draft'
    const off = desk.on(channel, (incoming: unknown) => {
      if (!incoming || typeof incoming !== 'object') return
      const nextRaw = incoming as OrbitCharacterDraft
      const normalized: OrbitCharacterDraft = {
        ...makeBlankDraft(),
        ...nextRaw,
        first_messages: Array.isArray(nextRaw.first_messages) && nextRaw.first_messages.length > 0 ? nextRaw.first_messages : [''],
      }
      const now = Date.now()
      let descriptionChanged = false
      let anyChanged = false
      skipNextAutoSaveRef.current = true
      skipNextCollabPushRef.current = true
      setDraft((prev) => {
        const merged: Record<string, unknown> = { ...(prev as unknown as Record<string, unknown>) }
        const inc = normalized as unknown as Record<string, unknown>
        for (const key of Object.keys(inc)) {
          if (key === 'updatedAt') continue
          const prevJson = JSON.stringify(merged[key])
          const nextJson = JSON.stringify(inc[key])
          if (prevJson === nextJson) continue
          // Don't snap back a field the local user literally typed in within the last 1.1s.
          if (isCollabChar && now - (lastLocalFieldAtRef.current[key] ?? 0) < 1100) {
            continue
          }
          merged[key] = inc[key]
          anyChanged = true
          if (key === 'description') descriptionChanged = true
        }
        if (!anyChanged) return prev
        merged.updatedAt = Math.max(Number(prev.updatedAt) || 0, Number(normalized.updatedAt) || now)
        const result = merged as unknown as OrbitCharacterDraft
        lastCollabSentRef.current = result
        return result
      })
      if (anyChanged && normalized.avatar !== lastCollabSentRef.current?.avatar) {
        setLocalPreviewUrl('')
      }
      if (descriptionChanged) {
        setBioRenderEpoch((n) => n + 1)
      }
    })
    const offCollabEvt = desk.on('collab:event', (payload: unknown) => {
      const evt = payload as { event?: 'published' | 'updated'; kind?: string; targetName?: string; by?: string; botId?: string } | null
      if (!evt?.event || (evt.kind && evt.kind !== 'character')) return
      setCollabPublishedBanner({
        event: evt.event === 'published' ? 'published' : 'updated',
        targetName: evt.targetName || draft.name || 'Character',
        by: evt.by || 'Host',
        botId: evt.botId,
      })
    })
    const offScripts = isEdit
      ? desk.on('orbit:scripts', (list: unknown) => {
          if (Array.isArray(list)) setAllScripts(list as OrbitScript[])
        })
      : undefined
    return () => {
      off?.()
      offCollabEvt?.()
      offScripts?.()
    }
  }, [isEdit, isCollabChar])

  useEffect(() => {
    if (!scriptDropdownOpen) return
    const onDocDown = (e: MouseEvent) => {
      if (scriptPickerRef.current && !scriptPickerRef.current.contains(e.target as Node)) {
        setScriptDropdownOpen(false)
      }
    }
    document.addEventListener('mousedown', onDocDown)
    return () => document.removeEventListener('mousedown', onDocDown)
  }, [scriptDropdownOpen])

  // Debounced auto-save draft (120ms so Workers always read up-to-date edits, flushed on unmount)
  const pendingDraftSaveRef = useRef<(() => void) | null>(null)
  useEffect(() => {
    if (!draftReady) return
    if (skipNextAutoSaveRef.current) {
      skipNextAutoSaveRef.current = false
      return
    }
    const flushNow = () => {
      pendingDraftSaveRef.current = null
      if (isEdit && editSession) {
        const nextSess: OrbitEditCharacterSession = {
          ...editSession,
          botName: draft.name.trim() || editSession.botName,
          draft: { ...draft, updatedAt: Date.now() },
          updatedAt: Date.now(),
        }
        void desk.call('orbit:character:edit:save', nextSess).catch(() => {})
      } else if (hasDraftContent(draft)) {
        void desk.call('orbit:character:draft:save', draft).catch(() => {})
      } else {
        void desk.call('orbit:character:draft:clear').catch(() => {})
      }
    }
    pendingDraftSaveRef.current = flushNow
    const timer = setTimeout(flushNow, 120)
    return () => {
      clearTimeout(timer)
      if (pendingDraftSaveRef.current === flushNow) flushNow()
    }
  }, [draft, draftReady, isEdit, editSession?.botId])

  // Broadcast only changed fields to co-writing room (fast 90ms debounce, echo-guarded)
  useEffect(() => {
    if (!draftReady || !isCollabChar) return
    if (skipNextCollabPushRef.current) {
      skipNextCollabPushRef.current = false
      lastCollabSentRef.current = draft
      return
    }
    const prev = lastCollabSentRef.current
    const changedKeys: string[] = []
    if (prev) {
      const a = prev as unknown as Record<string, unknown>
      const b = draft as unknown as Record<string, unknown>
      const now = Date.now()
      for (const key of Object.keys(b)) {
        if (key === 'updatedAt') continue
        if (JSON.stringify(a[key]) !== JSON.stringify(b[key])) {
          changedKeys.push(key)
          lastLocalFieldAtRef.current[key] = now
        }
      }
      if (changedKeys.length === 0) return
    }
    const timer = setTimeout(() => {
      const payload = { ...draft, updatedAt: Date.now() }
      lastCollabSentRef.current = payload
      void desk.call('collab:pushCharacter', payload, changedKeys.length > 0 ? changedKeys : undefined).catch(() => {})
    }, 90)
    return () => clearTimeout(timer)
  }, [draft, draftReady, isCollabChar])

  useEffect(() => {
    if (!localPreviewUrl.startsWith('blob:')) return
    return () => {
      URL.revokeObjectURL(localPreviewUrl)
    }
  }, [localPreviewUrl])

  useEffect(() => {
    if (bioInsertPop) {
      requestAnimationFrame(() => bioInsertInputRef.current?.focus())
    }
  }, [bioInsertPop])

  useEffect(() => {
    if (!pendingPngImport && pendingDeleteGreetingIdx === null && !bioInsertPop && !scriptDropdownOpen && !tagDropdownOpen && !themeMenuOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (bioInsertPop) {
        setBioInsertPop(null)
        setBioInsertUrl('')
      } else if (pendingDeleteGreetingIdx !== null) {
        setPendingDeleteGreetingIdx(null)
      } else if (pendingPngImport) {
        setPendingPngImport(null)
      } else if (scriptDropdownOpen) {
        setScriptDropdownOpen(false)
      } else if (tagDropdownOpen) {
        setTagDropdownOpen(false)
      } else if (themeMenuOpen) {
        setThemeMenuOpen(false)
      }
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [pendingPngImport, pendingDeleteGreetingIdx, bioInsertPop, scriptDropdownOpen, tagDropdownOpen, themeMenuOpen])

  // Selection-to-Worker Quote popover across Bio & Definition (supports both rendered preview/RTE and textareas)
  useEffect(() => {
    const resolveQuoteSource = (el: HTMLElement | null): string => {
      if (!el) return activeSection === 'bio' ? 'Bio' : 'Definition'
      const id = el.id || el.closest('[id]')?.id || ''
      if (id === 'orbit-char-personality' || el.closest('#orbit-create-field-personality')) return 'Personality'
      if (id === 'orbit-char-scenario') return 'Scenario'
      if (id === 'orbit-char-examples') return 'Example dialogs'
      if (
        id === 'orbit-char-greeting' ||
        el.closest('.orbit-greeting-preview-box') ||
        el.closest('#orbit-create-field-first_messages')
      ) {
        return `Message ${activeGreetingIdx + 1}`
      }
      if (activeSection === 'bio' || el.closest('.orbit-rte-box') || el.closest('#orbit-create-field-description')) {
        return bioHtmlMode ? 'Bio (HTML)' : 'Bio'
      }
      if (definitionTab === 'personality') return 'Personality'
      if (definitionTab === 'scenario') return 'Scenario'
      if (definitionTab === 'greetings') return `Message ${activeGreetingIdx + 1}`
      if (definitionTab === 'examples') return 'Example dialogs'
      return 'Character'
    }

    const updateSelectionPop = (mouseEv?: MouseEvent) => {
      const root = mainAreaRef.current
      if (!root || (activeSection !== 'bio' && activeSection !== 'definition')) {
        setQuotePop(null)
        return
      }

      // 1. Check active <textarea> selection (Personality, Scenario, Greeting Write, Example Dialogs, Bio HTML)
      const activeEl = document.activeElement
      if (activeEl instanceof HTMLTextAreaElement && root.contains(activeEl)) {
        const start = activeEl.selectionStart ?? 0
        const end = activeEl.selectionEnd ?? 0
        const selected = end > start ? activeEl.value.slice(start, end).trim() : ''
        if (selected.length >= 2) {
          const rect = activeEl.getBoundingClientRect()
          const x = mouseEv
            ? Math.max(80, Math.min(window.innerWidth - 80, mouseEv.clientX))
            : Math.max(80, Math.min(window.innerWidth - 80, rect.left + rect.width / 2))
          const y = mouseEv
            ? Math.max(44, mouseEv.clientY - 12)
            : Math.max(44, rect.top + 8)
          setQuotePop({ x, y, text: selected.slice(0, 1200), who: resolveQuoteSource(activeEl) })
          return
        }
      }

      // 2. Check DOM Range selection (Greeting Preview, Bio Visual contentEditable, etc.)
      const sel = window.getSelection()
      const selected = sel && !sel.isCollapsed ? sel.toString().trim() : ''
      if (!sel || selected.length < 2 || sel.rangeCount === 0) {
        setQuotePop(null)
        return
      }
      const range = sel.getRangeAt(0)
      const container =
        range.commonAncestorContainer.nodeType === Node.ELEMENT_NODE
          ? (range.commonAncestorContainer as HTMLElement)
          : range.commonAncestorContainer.parentElement
      if (!container || !root.contains(container)) {
        setQuotePop(null)
        return
      }
      const rect = range.getBoundingClientRect()
      if (!rect || (rect.width === 0 && rect.height === 0)) {
        setQuotePop(null)
        return
      }
      const x = Math.max(80, Math.min(window.innerWidth - 80, rect.left + rect.width / 2))
      const y = Math.max(44, rect.top - 8)
      setQuotePop({ x, y, text: selected.slice(0, 1200), who: resolveQuoteSource(container) })
    }

    const onMouseUp = (e: MouseEvent) => {
      if ((e.target as HTMLElement | null)?.closest('.quote-pop')) return
      setTimeout(() => updateSelectionPop(e), 0)
    }
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setQuotePop(null)
        return
      }
      if (e.shiftKey || e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'ArrowUp' || e.key === 'ArrowDown' || (e.ctrlKey && e.key.toLowerCase() === 'a')) {
        updateSelectionPop()
      }
    }
    const onMouseDown = (e: MouseEvent) => {
      if ((e.target as HTMLElement | null)?.closest('.quote-pop')) return
      setQuotePop(null)
    }
    const onScroll = () => setQuotePop(null)

    document.addEventListener('mouseup', onMouseUp)
    document.addEventListener('keyup', onKeyUp)
    document.addEventListener('mousedown', onMouseDown)
    window.addEventListener('scroll', onScroll, true)
    return () => {
      document.removeEventListener('mouseup', onMouseUp)
      document.removeEventListener('keyup', onKeyUp)
      document.removeEventListener('mousedown', onMouseDown)
      window.removeEventListener('scroll', onScroll, true)
    }
  }, [activeSection, definitionTab, activeGreetingIdx, bioHtmlMode])

  // Keep Definition textareas expanded to fit content across tab switches and Worker updates
  useLayoutEffect(() => {
    if (activeSection !== 'definition') return
    defSectionRef.current?.querySelectorAll<HTMLTextAreaElement>('.orbit-create-autogrow').forEach(syncTextareaHeight)
  }, [activeSection, definitionTab, activeGreetingIdx, greetingMode, draft.personality, draft.scenario, draft.example_dialogs, draft.first_messages])

  // Sync contentEditable visual HTML when draft is replaced/reset or returning to Bio
  useEffect(() => {
    if (bioHtmlMode || activeSection !== 'bio') {
      setSelectedBioImg(null)
      setBioImgBox(null)
      return
    }
    const el = bioEditableRef.current
    if (el && el.innerHTML !== draft.description) {
      el.innerHTML = draft.description || ''
    }
  }, [bioRenderEpoch, bioHtmlMode, activeSection])

  // Keep selected Bio image resize overlay aligned on scroll / window resize / outside clicks
  const syncBioImgOverlay = () => {
    const img = selectedBioImg
    const stage = bioStageRef.current
    const editor = bioEditableRef.current
    if (!img || !stage || !editor || !editor.contains(img)) {
      setBioImgBox(null)
      return
    }
    const sRect = stage.getBoundingClientRect()
    const iRect = img.getBoundingClientRect()
    if (iRect.width <= 0 || iRect.height <= 0) {
      setBioImgBox(null)
      return
    }
    setBioImgBox({
      left: iRect.left - sRect.left,
      top: iRect.top - sRect.top,
      width: iRect.width,
      height: iRect.height,
    })
  }

  useEffect(() => {
    if (!selectedBioImg || bioHtmlMode || activeSection !== 'bio') {
      setBioImgBox(null)
      return
    }
    syncBioImgOverlay()
    const editor = bioEditableRef.current
    const onScrollOrResize = () => syncBioImgOverlay()
    const onDocDown = (e: MouseEvent) => {
      const target = e.target as Node
      if (target === selectedBioImg) return
      if (bioStageRef.current?.contains(target) && (target as HTMLElement).closest?.('.orbit-rte-img-overlay')) return
      setSelectedBioImg(null)
    }
    editor?.addEventListener('scroll', onScrollOrResize)
    window.addEventListener('resize', onScrollOrResize)
    document.addEventListener('mousedown', onDocDown)
    return () => {
      editor?.removeEventListener('scroll', onScrollOrResize)
      window.removeEventListener('resize', onScrollOrResize)
      document.removeEventListener('mousedown', onDocDown)
    }
  }, [selectedBioImg, bioHtmlMode, activeSection])

  // Close tag dropdown & preview theme menu on outside click
  useEffect(() => {
    if (!tagDropdownOpen && !themeMenuOpen) return
    const onDown = (e: MouseEvent) => {
      if (tagDropdownOpen && tagPickerRef.current && !tagPickerRef.current.contains(e.target as Node)) {
        setTagDropdownOpen(false)
      }
      if (themeMenuOpen && previewWrapRef.current && !previewWrapRef.current.contains(e.target as Node)) {
        setThemeMenuOpen(false)
      }
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [tagDropdownOpen, themeMenuOpen])

  // Debounced custom tag suggestions (>=3 chars)
  useEffect(() => {
    const clean = tagInput.trim().toLowerCase().replace(/[^a-z0-9]/g, '')
    if (clean.length < 3) {
      setSuggestedCustomTags([])
      return
    }
    const timer = setTimeout(() => {
      void (desk.call('orbit:tags:suggest', clean) as Promise<string[]>)
        .then((res) => setSuggestedCustomTags(Array.isArray(res) ? res : []))
        .catch(() => setSuggestedCustomTags([]))
    }, 280)
    return () => clearTimeout(timer)
  }, [tagInput])

  const updateField = <K extends keyof OrbitCharacterDraft>(key: K, val: OrbitCharacterDraft[K]) => {
    setDraft((prev) => ({ ...prev, [key]: val }))
    if (key in errors) {
      setErrors((prev) => {
        const next = { ...prev }
        delete next[key as FieldKey]
        return next
      })
    }
  }

  const handleClearDraft = () => {
    setDraft(makeBlankDraft())
    setLocalPreviewUrl('')
    setRestoredFromAutosave(false)
    setActiveGreetingIdx(0)
    setErrors({})
    setBioRenderEpoch((n) => n + 1)
    void desk.call('orbit:character:draft:clear').catch(() => {})
    say('Draft cleared')
  }

  const handleOrbitCoverFile = async (file?: File | null) => {
    if (!file || uploadingOrbitCover) return
    if (!canSetOrbitCover) {
      say('Verify your creator key in Orbit → Settings to set an exclusive cover')
      return
    }
    const mime = (file.type || '').toLowerCase()
    if (!['image/webp', 'image/png', 'image/jpeg', 'image/gif'].includes(mime)) {
      say('Orbit covers must be WebP, PNG, JPEG, or GIF')
      return
    }
    if (file.size > MAX_EXCLUSIVE_COVER_BYTES) {
      say('Orbit cover must be 6 MB or smaller')
      return
    }

    const prevUrl = orbitCoverPreviewUrl
    const nextUrl = URL.createObjectURL(file)
    setOrbitCoverPreviewUrl(nextUrl)
    if (prevUrl) URL.revokeObjectURL(prevUrl)

    if (isEdit && editSession?.botId) {
      setUploadingOrbitCover(true)
      try {
        const bytes = new Uint8Array(await file.arrayBuffer())
        const res = (await desk.call('orbit:covers:upload', {
          botId: editSession.botId,
          bytes,
          mimeType: mime,
        })) as { ok: boolean; cover?: OrbitExclusiveCover; error?: string }
        if (!res?.ok || !res.cover) {
          say(res?.error || 'Could not upload Orbit cover')
          setOrbitCoverPreviewUrl('')
          URL.revokeObjectURL(nextUrl)
          return
        }
        onCoverChanged?.(editSession.botId, res.cover)
        setPendingOrbitCoverFile(null)
        say('Orbit exclusive cover updated')
      } catch (e) {
        say(e instanceof Error ? e.message : 'Could not upload Orbit cover')
        setOrbitCoverPreviewUrl('')
        URL.revokeObjectURL(nextUrl)
      } finally {
        setUploadingOrbitCover(false)
      }
      return
    }

    setPendingOrbitCoverFile(file)
    say('Orbit cover staged — it will upload when you create this bot')
  }

  const handleRemoveOrbitCover = async () => {
    if (uploadingOrbitCover) return
    if (pendingOrbitCoverFile && !isEdit) {
      if (orbitCoverPreviewUrl) URL.revokeObjectURL(orbitCoverPreviewUrl)
      setOrbitCoverPreviewUrl('')
      setPendingOrbitCoverFile(null)
      say('Staged Orbit cover cleared')
      return
    }
    if (isEdit && editSession?.botId && exclusiveCover) {
      setUploadingOrbitCover(true)
      try {
        const res = (await desk.call('orbit:covers:delete', editSession.botId)) as { ok: boolean; error?: string }
        if (!res?.ok) {
          say(res?.error || 'Could not remove Orbit cover')
          return
        }
        if (orbitCoverPreviewUrl) URL.revokeObjectURL(orbitCoverPreviewUrl)
        setOrbitCoverPreviewUrl('')
        setPendingOrbitCoverFile(null)
        onCoverChanged?.(editSession.botId, null)
        say('Orbit exclusive cover removed')
      } catch (e) {
        say(e instanceof Error ? e.message : 'Could not remove Orbit cover')
      } finally {
        setUploadingOrbitCover(false)
      }
    }
  }

  const handleImageFile = async (file?: File | null) => {
    if (avatarTarget === 'orbit') {
      await handleOrbitCoverFile(file)
      return
    }
    if (!file || uploadingAvatar) return
    if (!file.type.startsWith('image/') && !/\.(png|jpe?g|gif|webp|bmp|avif)$/i.test(file.name)) {
      say('Please select a valid image file (PNG, JPG, GIF, WebP, BMP, AVIF)')
      return
    }
    if (file.size > 10 * 1024 * 1024) {
      say('Image must be under 10 MB')
      return
    }

    const previewUrl = URL.createObjectURL(file)
    setLocalPreviewUrl(previewUrl)
    setUploadingAvatar(true)

    try {
      // Check Tavern PNG metadata in parallel if PNG
      if (file.type === 'image/png' || file.name.toLowerCase().endsWith('.png')) {
        void fileToBase64DataUrl(file)
          .then((rawB64) => desk.call('orbit:character:parsePng', rawB64) as Promise<ParsedPngData | null>)
          .then((parsed) => {
            if (parsed) setPendingPngImport(parsed)
          })
          .catch((e) => {
            say(e instanceof Error ? `Could not read PNG metadata: ${e.message}` : 'Could not read PNG metadata')
          })
      }

      const payload = await imageFileToUploadPayload(file, 'character')
      const res = (await desk.call('orbit:character:uploadImage', payload)) as {
        ok: boolean
        filename?: string
        avatarUrl?: string
        error?: string
      }
      if (!res?.ok || !res.filename) {
        say(res?.error || 'Failed to upload character image')
        setLocalPreviewUrl('')
        return
      }
      setDraft((prev) => ({
        ...prev,
        avatar: res.filename!,
        avatarUrl: res.avatarUrl || '',
      }))
      setErrors((prev) => {
        const next = { ...prev }
        delete next.avatar
        return next
      })
      say('Character image uploaded to JanitorAI')
    } catch (err) {
      say(err instanceof Error ? err.message : 'Image upload failed')
      setLocalPreviewUrl('')
    } finally {
      setUploadingAvatar(false)
    }
  }

  const applyPngImport = () => {
    if (!pendingPngImport) return
    const p = pendingPngImport
    const greetings = [p.first_message, ...p.alternate_greetings].filter((g) => g.trim()).slice(0, 10)
    const matchedIds: number[] = []
    const unmatchedCustom: string[] = []
    for (const rawTag of p.tags) {
      if (matchedIds.length + unmatchedCustom.length >= 10) break
      const lower = rawTag.trim().toLowerCase()
      const official = officialTags.find((t) => t.slug === lower || t.name.toLowerCase() === lower)
      if (official) {
        if (!matchedIds.includes(official.id)) matchedIds.push(official.id)
      } else if (/^[a-z0-9]{3,21}$/i.test(lower) && !unmatchedCustom.includes(lower)) {
        unmatchedCustom.push(lower)
      }
    }

    setDraft((prev) => {
      const keepMusic = prev.custom_tags.includes('musicmania2')
      const nextCustom = unmatchedCustom.length > 0
        ? (keepMusic && !unmatchedCustom.includes('musicmania2') ? [...unmatchedCustom, 'musicmania2'] : unmatchedCustom)
        : prev.custom_tags
      return {
        ...prev,
        name: p.name || prev.name,
        chat_name: p.chat_name !== undefined ? p.chat_name : prev.chat_name,
        description: p.description || prev.description,
        personality: p.personality || prev.personality,
        scenario: p.scenario || prev.scenario,
        first_messages: greetings.length > 0 ? greetings : prev.first_messages,
        example_dialogs: p.example_dialogs || prev.example_dialogs,
        tag_ids: matchedIds.length > 0 ? matchedIds : prev.tag_ids,
        custom_tags: nextCustom,
      }
    })
    setActiveGreetingIdx(0)
    setBioRenderEpoch((n) => n + 1)
    setErrors({})
    setPendingPngImport(null)
    say('Imported character card details from PNG')
  }

  const execBioCmd = (cmd: string, value?: string) => {
    if (bioHtmlMode) return
    const el = bioEditableRef.current
    if (!el) return
    el.focus()
    try {
      document.execCommand(cmd, false, value)
      updateField('description', el.innerHTML)
    } catch {}
  }

  const resetBioImageSize = () => {
    const img = selectedBioImg
    const editor = bioEditableRef.current
    if (!img || !editor || !editor.contains(img)) return
    img.removeAttribute('width')
    img.removeAttribute('height')
    img.style.removeProperty('width')
    img.style.removeProperty('height')
    img.style.removeProperty('max-width')
    updateField('description', editor.innerHTML)
    requestAnimationFrame(syncBioImgOverlay)
  }

  const startBioImageDragResize = (ev: ReactMouseEvent<HTMLButtonElement>) => {
    ev.preventDefault()
    ev.stopPropagation()
    const img = selectedBioImg
    const editor = bioEditableRef.current
    if (!img || !editor || !editor.contains(img)) return
    const startX = ev.clientX
    const startW = img.getBoundingClientRect().width
    const maxW = Math.max(80, editor.clientWidth - 30)

    const onMove = (moveEv: MouseEvent) => {
      const nextW = Math.round(Math.max(48, Math.min(maxW, startW + (moveEv.clientX - startX))))
      img.removeAttribute('width')
      img.removeAttribute('height')
      img.style.width = `${nextW}px`
      img.style.height = 'auto'
      img.style.maxWidth = '100%'
      syncBioImgOverlay()
    }
    const onUp = () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
      if (bioEditableRef.current) {
        updateField('description', bioEditableRef.current.innerHTML)
      }
      syncBioImgOverlay()
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  const totalTagsCount = draft.tag_ids.length + draft.custom_tags.filter((t) => t !== 'musicmania2').length
  const musicManiaActive = draft.custom_tags.includes('musicmania2')

  const addOfficialTag = (tagId: number) => {
    if (draft.tag_ids.includes(tagId)) return
    if (totalTagsCount >= 10) {
      say('Maximum 10 total tags allowed')
      return
    }
    updateField('tag_ids', [...draft.tag_ids, tagId])
    setTagInput('')
  }

  const addCustomTag = (raw: string) => {
    const clean = raw.trim().toLowerCase().replace(/^#/, '')
    if (!clean) return
    if (!/^[a-z0-9]{3,21}$/.test(clean)) {
      say('Custom tags must be 3–21 characters long (letters and numbers only)')
      return
    }
    if (draft.custom_tags.includes(clean)) return
    if (clean !== 'musicmania2' && totalTagsCount >= 10) {
      say('Maximum 10 total tags allowed')
      return
    }
    updateField('custom_tags', [...draft.custom_tags, clean])
    setTagInput('')
  }

  const toggleMusicMania = () => {
    if (musicManiaActive) {
      updateField('custom_tags', draft.custom_tags.filter((t) => t !== 'musicmania2'))
      updateField('soundcloud_track_id', '')
      setResolvedMusicTrack(null)
      setMusicModalOpen(false)
    } else {
      updateField('custom_tags', [...draft.custom_tags, 'musicmania2'])
      setMusicModalOpen(true)
    }
  }

  // Initial messages management
  const safeGreetingIdx = Math.min(activeGreetingIdx, Math.max(0, draft.first_messages.length - 1))
  const currentGreeting = draft.first_messages[safeGreetingIdx] ?? ''

  const setGreetingText = (idx: number, val: string) => {
    const next = [...draft.first_messages]
    next[idx] = val
    updateField('first_messages', next)
  }

  const addGreetingTab = () => {
    if (draft.first_messages.length >= 10) {
      say('Maximum 10 initial messages reached')
      return
    }
    const next = [...draft.first_messages, '']
    updateField('first_messages', next)
    setActiveGreetingIdx(next.length - 1)
    setGreetingMode('write')
  }

  const moveGreeting = (idx: number, delta: -1 | 1) => {
    const target = idx + delta
    if (target < 0 || target >= draft.first_messages.length) return
    const next = [...draft.first_messages]
    const [moved] = next.splice(idx, 1)
    next.splice(target, 0, moved)
    updateField('first_messages', next)
    setActiveGreetingIdx(target)
  }

  const confirmDeleteGreeting = () => {
    if (pendingDeleteGreetingIdx === null || draft.first_messages.length <= 1) {
      setPendingDeleteGreetingIdx(null)
      return
    }
    const next = draft.first_messages.filter((_, i) => i !== pendingDeleteGreetingIdx)
    updateField('first_messages', next)
    setActiveGreetingIdx((prev) => Math.min(prev, next.length - 1))
    setPendingDeleteGreetingIdx(null)
  }

  const tokenCounts = computeCharacterTokenCounts(draft)

  const validateAndFocus = (): boolean => {
    const nextErr: Partial<Record<FieldKey, string>> = {}
    if (!draft.avatar.trim()) nextErr.avatar = 'Character avatar image is required.'
    if (!draft.name.trim()) nextErr.name = 'Title is required.'
    else if (draft.name.trim().length > 1000) nextErr.name = 'Title cannot exceed 1,000 characters.'
    if (draft.chat_name.trim().length > 1000) nextErr.chat_name = 'Chat name cannot exceed 1,000 characters.'

    const bioText = sanitizeOrbitBio(draft.description)
    if (!bioText && !/<img\b/i.test(draft.description)) {
      nextErr.description = 'Bio is required.'
    }
    if (!draft.personality.trim()) nextErr.personality = 'Personality is required.'
    if (!draft.first_messages.some((m) => m.trim().length > 0)) {
      nextErr.first_messages = 'At least one non-empty initial message is required.'
    }
    if (totalTagsCount > 10) nextErr.tags = 'Maximum 10 tags total allowed.'

    setErrors(nextErr)
    const firstKey = Object.keys(nextErr)[0] as FieldKey | undefined
    if (firstKey) {
      const targetSection: SectionId =
        firstKey === 'description'
          ? 'bio'
          : firstKey === 'personality' || firstKey === 'first_messages'
            ? 'definition'
            : 'overview'
      if (firstKey !== 'avatar') setSection(targetSection)
      if (firstKey === 'personality') setDefinitionTab('personality')
      if (firstKey === 'first_messages') setDefinitionTab('greetings')
      const targetId = 'orbit-create-field-' + firstKey
      requestAnimationFrame(() => {
        document.getElementById(targetId)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      })
      say(nextErr[firstKey] || 'Please fill in the required fields')
      return false
    }
    return true
  }

  const handleCreate = async () => {
    if (submitting || uploadingAvatar) return
    if (!validateAndFocus()) return

    setSubmitting(true)
    try {
      const payload = {
        avatar: draft.avatar,
        avatarUrl: draft.avatarUrl,
        name: draft.name.trim(),
        chat_name: draft.chat_name.trim(),
        description: draft.description,
        personality: draft.personality,
        scenario: draft.scenario,
        first_messages: draft.first_messages,
        example_dialogs: draft.example_dialogs,
        is_nsfw: draft.is_nsfw,
        tag_ids: draft.tag_ids,
        custom_tags: draft.custom_tags,
        soundcloud_track_id: musicManiaActive ? draft.soundcloud_track_id?.trim() : '',
      }

      if (isEdit && editSession) {
        const res = (await desk.call(
          'orbit:character:update',
          editSession.botId,
          payload,
          Boolean(notifyFollowers && editSession.isPublic),
        )) as {
          ok: boolean
          bot?: OrbitCard
          characters?: OrbitCard[]
          error?: string
        }

        if (!res?.ok || !res.bot) {
          say(res?.error || 'Failed to update character on JanitorAI')
          return
        }

        // Apply diffed script attach / detach changes
        const prevSet = new Set(editSession.initialScriptIds ?? [])
        const nextSet = new Set(attachedScriptIds)
        const scriptErrors: string[] = []
        for (const sid of nextSet) {
          if (!prevSet.has(sid)) {
            const ar = (await desk.call('orbit:script:attach', sid, editSession.botId).catch(() => null)) as { ok?: boolean; error?: string } | null
            if (!ar?.ok) scriptErrors.push(ar?.error || `Failed to attach script ${sid}`)
          }
        }
        for (const sid of prevSet) {
          if (!nextSet.has(sid)) {
            const dr = (await desk.call('orbit:script:detach', sid, editSession.botId).catch(() => null)) as { ok?: boolean; error?: string } | null
            if (!dr?.ok) scriptErrors.push(dr?.error || `Failed to detach script ${sid}`)
          }
        }

        if (scriptErrors.length > 0) {
          say(`Updated ${res.bot.name}, but script sync had an error: ${scriptErrors[0]}`)
        } else {
          say(`Updated ${res.bot.name} on JanitorAI`)
        }
        if (isCollabChar) {
          void desk.call('collab:notifyEvent', { event: 'updated', targetName: res.bot.name, botId: res.bot.id }).catch(() => {})
        }
        onUpdated?.(res.bot, res.characters || [])
        return
      }

      const res = (await desk.call('orbit:character:create', payload)) as {
        ok: boolean
        bot?: OrbitCard
        characters?: OrbitCard[]
        error?: string
      }

      if (!res?.ok || !res.bot) {
        say(res?.error || 'Failed to create character on JanitorAI')
        return
      }
      if (pendingOrbitCoverFile && canSetOrbitCover) {
        try {
          const bytes = new Uint8Array(await pendingOrbitCoverFile.arrayBuffer())
          const mime = (pendingOrbitCoverFile.type || 'image/webp').toLowerCase()
          const coverRes = (await desk.call('orbit:covers:upload', {
            botId: res.bot.id,
            bytes,
            mimeType: mime,
          })) as { ok: boolean; cover?: OrbitExclusiveCover; error?: string }
          if (coverRes?.ok && coverRes.cover) {
            onCoverChanged?.(res.bot.id, coverRes.cover)
            setPendingOrbitCoverFile(null)
            say(`Created ${res.bot.name} with Orbit exclusive cover`)
          } else {
            say(`Created ${res.bot.name} (Orbit cover failed: ${coverRes?.error || 'upload error'})`)
          }
        } catch (e) {
          say(`Created ${res.bot.name} (Orbit cover failed: ${e instanceof Error ? e.message : 'upload error'})`)
        }
      } else {
        say(`Created ${res.bot.name} on JanitorAI`)
      }
      if (isCollabChar) {
        void desk.call('collab:notifyEvent', { event: 'published', targetName: res.bot.name, botId: res.bot.id }).catch(() => {})
      }
      onCreated(res.bot, res.characters || [])
    } catch (err) {
      say(err instanceof Error ? err.message : isEdit ? 'Failed to update character' : 'Failed to create character')
    } finally {
      setSubmitting(false)
    }
  }

  const previewTags = [
    ...draft.tag_ids.map((id) => officialTags.find((t) => t.id === id)?.name || `#${id}`),
    ...draft.custom_tags.map((c) => `#${c}`),
  ]

  const previewCard: OrbitCard = {
    id: 'new-character-preview',
    name: draft.name.trim() || 'preview',
    chatName: draft.chat_name.trim() || undefined,
    avatar: avatarTarget === 'orbit' ? activeOrbitCoverUrl : localPreviewUrl || draft.avatarUrl || '',
    creatorId: account?.userId || '',
    creatorName: fallbackCreatorName || account?.username || 'You',
    creatorAvatar: account?.avatar || fallbackCreatorAvatar || '',
    category: previewTags[0] || 'Character',
    tags: previewTags,
    tokens: tokenCounts.total_tokens,
    chats: 0,
    messages: 0,
    description: draft.description,
    personality: draft.personality,
    scenario: draft.scenario,
    firstMessage: currentGreeting,
    greetings: [],
    isUnmasked: true,
    definitionPrivate: false,
    isNsfw: draft.is_nsfw,
    source: 'preview',
    createdAt: new Date().toISOString(),
    updatedAt: Date.now(),
  }

  const tagTerm = tagInput.trim().toLowerCase()
  const filteredOfficialTags = officialTags.filter(
    (t) =>
      !draft.tag_ids.includes(t.id) &&
      (!tagTerm || t.name.toLowerCase().includes(tagTerm) || t.slug.includes(tagTerm)),
  )

  const activePreviewTheme = resolveOrbitEventTheme(previewTags)

  const selectPreviewEventTheme = (slug: string) => {
    const cleanedCustom = draft.custom_tags.filter((ct) => !resolveOrbitEventTheme([ct]))
    if (!slug) {
      updateField('custom_tags', cleanedCustom)
      setThemeMenuOpen(false)
      return
    }
    const nonEventCount =
      draft.tag_ids.length + cleanedCustom.filter((ct) => ct !== 'musicmania2').length
    if (nonEventCount >= 10) {
      say('Maximum 10 total tags allowed')
      return
    }
    updateField('custom_tags', [...cleanedCustom, slug])
    setThemeMenuOpen(false)
  }

  const previewRenderedGreeting = renderOrbitRichHtml(
    replaceMacros(
      currentGreeting,
      draft.chat_name.trim() || draft.name.trim() || 'Character',
      activePersonaName || 'User',
      activePersonaPronouns,
    ),
  )

  return (
    <div className="orbit-create-shell">
      {/* Left Persistent Live Card Preview Rail */}
      <aside className="orbit-create-rail">
        {isEdit && onCancelEdit && (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 8 }}>
            <button
              type="button"
              className="ghostbtn"
              style={{ fontSize: 12, color: 'var(--bad)' }}
              title="Discard changes and close Updating Bot"
              onClick={onCancelEdit}
            >
              Discard Edit
            </button>
          </div>
        )}

        <div id="orbit-create-field-avatar" className="orbit-create-preview-block">
          <div className="orbit-field-label-row">
            <span className="orbit-create-preview-label">Preview</span>
            <span className="orbit-token-note">Avatar <span className="orbit-req">*</span></span>
          </div>
          <div
            ref={previewWrapRef}
            className={`orbit-create-preview-card-wrap orbit-preview-uploader${dragOver ? ' is-drag' : ''}${errors.avatar ? ' is-invalid' : ''}${uploadingAvatar ? ' is-uploading' : ''}${themeMenuOpen ? ' is-menu-open' : ''}`}
            role="button"
            tabIndex={0}
            title="Click, drag & drop, or paste image (including Tavern PNG)"
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                fileInputRef.current?.click()
              }
            }}
            onDragOver={(e: DragEvent<HTMLDivElement>) => {
              e.preventDefault()
              setDragOver(true)
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e: DragEvent<HTMLDivElement>) => {
              e.preventDefault()
              setDragOver(false)
              void handleImageFile(e.dataTransfer.files?.[0])
            }}
            onPaste={(e: ClipboardEvent<HTMLDivElement>) => {
              const imgItem = Array.from(e.clipboardData?.items || []).find((i) => i.type.startsWith('image/'))
              if (imgItem) {
                e.preventDefault()
                void handleImageFile(imgItem.getAsFile())
              }
            }}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept={avatarTarget === 'orbit' ? 'image/webp,image/png,image/jpeg,image/gif' : 'image/png,image/jpeg,image/webp,image/gif,image/bmp,image/avif'}
              style={{ display: 'none' }}
              onChange={(e: ChangeEvent<HTMLInputElement>) => {
                const file = e.target.files?.[0]
                e.target.value = ''
                void handleImageFile(file)
              }}
            />
            <OrbitCardTile
              card={previewCard}
              saved={false}
              showVisibility={false}
              hideSaveButton
              topLeftSlot={
                <button
                  type="button"
                  className={`orbit-card-action-btn orbit-preview-theme-btn${themeMenuOpen ? ' open' : ''}`}
                  title="Card event theme"
                  aria-label="Select card event theme"
                  aria-expanded={themeMenuOpen}
                  onClick={(e) => {
                    e.stopPropagation()
                    setThemeMenuOpen((v) => !v)
                  }}
                >
                  <IconDown />
                </button>
              }
              exclusiveCoverUrl={avatarTarget === 'orbit' && activeOrbitCoverUrl ? activeOrbitCoverUrl : undefined}
              onOpenBot={() => fileInputRef.current?.click()}
              onOpenCreator={() => fileInputRef.current?.click()}
              onToggleSave={() => {}}
            />
            {themeMenuOpen && (
              <div
                className="orbit-preview-theme-menu"
                role="menu"
                aria-label="Event card themes"
                onClick={(e) => e.stopPropagation()}
              >
                {EVENT_THEME_OPTIONS.map((opt) => {
                  const selected = activePreviewTheme === opt.theme
                  return (
                    <button
                      key={opt.label}
                      type="button"
                      role="menuitemradio"
                      aria-checked={selected}
                      className={`orbit-preview-theme-opt${selected ? ' on' : ''}`}
                      onClick={() => selectPreviewEventTheme(opt.slug)}
                    >
                      <span className="orbit-preview-theme-dot" style={{ background: opt.swatch }} />
                      <span className="orbit-preview-theme-copy">
                        <b>{opt.label}</b>
                        <small>{opt.subtitle}</small>
                      </span>
                    </button>
                  )
                })}
              </div>
            )}
            {((avatarTarget === 'orbit' ? uploadingOrbitCover || !activeOrbitCoverUrl : uploadingAvatar || (!localPreviewUrl && !draft.avatarUrl))) && (
              <div
                className={`orbit-preview-upload-badge${(avatarTarget === 'orbit' ? !activeOrbitCoverUrl : !localPreviewUrl && !draft.avatarUrl) ? ' is-empty' : ''}`}
                onClick={() => fileInputRef.current?.click()}
              >
                {(avatarTarget === 'orbit' ? uploadingOrbitCover : uploadingAvatar) ? (
                  <>
                    <Loader size={12} /> Uploading…
                  </>
                ) : avatarTarget === 'orbit' ? (
                  <span>Click or drop Orbit cover</span>
                ) : (
                  <span>Click or drop image *</span>
                )}
              </div>
            )}
            {avatarTarget === 'orbit' && activeOrbitCoverUrl && !uploadingOrbitCover && (
              <button
                type="button"
                className="orbit-preview-clear-orbit"
                title="Remove Orbit exclusive cover"
                aria-label="Remove Orbit exclusive cover"
                onClick={(e) => {
                  e.stopPropagation()
                  void handleRemoveOrbitCover()
                }}
              >
                ×
              </button>
            )}
          </div>
          {errors.avatar && <p className="orbit-field-error">{errors.avatar}</p>}
          <div className="orbit-avatar-dock">
            <button
              type="button"
              className="orbit-dock-squircle"
              onClick={() => setStripModalOpen(true)}
              title="Strip Maker — stack multiple images or split squares (≤ 10 MB)"
              aria-label="Strip Maker"
            >
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="4" y="3" width="16" height="7" rx="1.8" />
                <rect x="4" y="14" width="16" height="7" rx="1.8" />
              </svg>
            </button>
            <button
              type="button"
              className="orbit-dock-squircle"
              onClick={() => setWebpModalOpen(true)}
              title="Convert to WebP — video to optimized animated WebP (≤ 10 MB)"
              aria-label="Convert to WebP"
            >
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="3" y="5" width="18" height="14" rx="2.5" />
                <polygon points="10,9 15.5,12 10,15" fill="currentColor" stroke="none" />
              </svg>
            </button>
            <div
              className={`orbit-avatar-slider${avatarTarget === 'orbit' ? ' is-orbit' : ''}${!canSetOrbitCover ? ' is-locked' : ''}`}
              role="tablist"
              aria-label="Avatar target"
            >
              <span className="orbit-avatar-slider-thumb" aria-hidden="true" />
              <button
                type="button"
                role="tab"
                aria-selected={avatarTarget === 'janitor'}
                className={avatarTarget === 'janitor' ? 'on' : ''}
                onClick={() => setAvatarTarget('janitor')}
              >
                Janitor
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={avatarTarget === 'orbit'}
                className={avatarTarget === 'orbit' ? 'on' : ''}
                title={canSetOrbitCover ? 'Set Orbit-exclusive cover (Sunless only)' : 'Verified creators only — add key in Orbit Settings'}
                onClick={() => {
                  if (!canSetOrbitCover) {
                    say('Verify your creator key in Orbit → Settings to set an exclusive cover')
                    return
                  }
                  setAvatarTarget('orbit')
                }}
              >
                Orbit
                {Boolean(activeOrbitCoverUrl) && <span className="orbit-avatar-slider-dot" aria-hidden="true" />}
              </button>
            </div>
          </div>
        </div>
      </aside>

      {/* Main Editor Column */}
      <div ref={mainAreaRef} className="orbit-create-main">
        {/* Section 1: Overview */}
        {activeSection === 'overview' && (
        <section id="orbit-create-general" className="orbit-create-section">
          <header
            className="orbit-create-section-head"
            style={{
              display: 'flex',
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              flexWrap: 'wrap',
            }}
          >
            <h2>{isEdit ? 'Update character' : 'Create a character'}</h2>
            {restoredFromAutosave && (
              <div
                role="status"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 10,
                  fontSize: 12,
                  color: 'var(--dim)',
                }}
              >
                <span>This form was restored from auto-save.</span>
                <button type="button" className="btn small quiet" onClick={handleClearDraft}>
                  Clear
                </button>
              </div>
            )}
          </header>

          {/* Title * */}
          <div id="orbit-create-field-name" className="orbit-field">
            <div className="orbit-field-label-row">
              <label className="orbit-field-label" htmlFor="orbit-char-title">
                Title <span className="orbit-req">*</span>
              </label>
              <CollabFieldBadge peers={collabPeers} field="Title" />
            </div>
            <input
              id="orbit-char-title"
              className={`orbit-input${errors.name ? ' is-invalid' : ''}`}
              value={draft.name}
              maxLength={1000}
              placeholder="A unique title for your character"
              onFocus={() => notifyCollabField('Title')}
              onChange={(e) => updateField('name', e.target.value)}
            />
            {errors.name && <p className="orbit-field-error">{errors.name}</p>}
          </div>

          {/* Chat name */}
          <div id="orbit-create-field-chat_name" className="orbit-field">
            <div className="orbit-field-label-row">
              <label className="orbit-field-label" htmlFor="orbit-char-chatname">
                Chat name
              </label>
              <CollabFieldBadge peers={collabPeers} field="Chat name" />
            </div>
            <input
              id="orbit-char-chatname"
              className={`orbit-input${errors.chat_name ? ' is-invalid' : ''}`}
              value={draft.chat_name}
              maxLength={1000}
              placeholder="Shown in chat"
              onFocus={() => notifyCollabField('Chat name')}
              onChange={(e) => updateField('chat_name', e.target.value)}
            />
            {errors.chat_name && <p className="orbit-field-error">{errors.chat_name}</p>}
          </div>

          {/* Tags */}
          <div id="orbit-create-field-tags" className="orbit-field" ref={tagPickerRef}>
            <div className="orbit-field-label-row">
              <label className="orbit-field-label">Tags</label>
              <span className="orbit-tag-count">{totalTagsCount} / 10</span>
            </div>

            <div className="orbit-tag-control">
              <div className={`orbit-tagbox${totalTagsCount > 0 ? ' has-tags' : ''}${errors.tags ? ' is-invalid' : ''}`} onClick={() => setTagDropdownOpen(true)}>
                <div className="orbit-tagbox-inner">
                  {draft.tag_ids.map((id) => {
                    const tagObj = officialTags.find((t) => t.id === id)
                    return (
                      <span key={`official-${id}`} className="orbit-tag-chip on orbit-picked-tag">
                        {tagObj?.name || `Tag #${id}`}
                        <button
                          type="button"
                          aria-label={`Remove ${tagObj?.name || id}`}
                          onClick={(e) => {
                            e.stopPropagation()
                            updateField('tag_ids', draft.tag_ids.filter((x) => x !== id))
                          }}
                        >
                          ×
                        </button>
                      </span>
                    )
                  })}
                  {draft.custom_tags.map((ct) => (
                    <span key={`custom-${ct}`} className="orbit-tag-chip on orbit-picked-tag">
                      #{ct}
                      <button
                        type="button"
                        aria-label={`Remove #${ct}`}
                        onClick={(e) => {
                          e.stopPropagation()
                          updateField('custom_tags', draft.custom_tags.filter((x) => x !== ct))
                        }}
                      >
                        ×
                      </button>
                    </span>
                  ))}

                  <input
                    className="orbit-tagbox-input"
                    value={tagInput}
                    placeholder={totalTagsCount > 0 ? '' : 'Pick from suggestions or type custom tag and press Enter…'}
                    disabled={totalTagsCount >= 10}
                    onFocus={() => setTagDropdownOpen(true)}
                    onChange={(e) => {
                      setTagInput(e.target.value)
                      setTagDropdownOpen(true)
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ',') {
                        e.preventDefault()
                        addCustomTag(tagInput)
                      }
                    }}
                  />
                </div>
                <button
                  type="button"
                  className={`orbit-tagbox-toggle${tagDropdownOpen ? ' open' : ''}`}
                  aria-label={tagDropdownOpen ? 'Close tag suggestions' : 'Open tag suggestions'}
                  aria-expanded={tagDropdownOpen}
                  onClick={(e) => {
                    e.stopPropagation()
                    setTagDropdownOpen((v) => !v)
                  }}
                >
                  <IconDown />
                </button>
              </div>

              {tagDropdownOpen && (filteredOfficialTags.length > 0 || suggestedCustomTags.length > 0 || tagTerm.length >= 3) && (
                <div className="orbit-tag-dropdown">
                  {tagTerm.length >= 3 && /^[a-z0-9]{3,21}$/.test(tagTerm) && !draft.custom_tags.includes(tagTerm) && (
                    <button type="button" className="orbit-tag-opt custom" onClick={() => addCustomTag(tagTerm)}>
                      Create custom tag <b>#{tagTerm}</b>
                    </button>
                  )}
                  {suggestedCustomTags
                    .filter((s) => !draft.custom_tags.includes(s))
                    .slice(0, 6)
                    .map((s) => (
                      <button key={`sug-${s}`} type="button" className="orbit-tag-opt" onClick={() => addCustomTag(s)}>
                        #{s} <span className="quiet">suggested</span>
                      </button>
                    ))}
                  {filteredOfficialTags.slice(0, 18).map((t) => (
                    <button key={t.id} type="button" className="orbit-tag-opt" onClick={() => addOfficialTag(t.id)}>
                      <span>{t.name}</span>
                      {t.description && <small className="quiet">{t.description}</small>}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <span className="orbit-field-hint">
              Type any word and press Enter to make your own tag — letters and numbers only, 3–21 characters. Up to 10 tags total.
            </span>
            {errors.tags && <p className="orbit-field-error">{errors.tags}</p>}
          </div>

          {/* Content Rating + Music Mania Vinyl Switch */}
          <div className="orbit-field">
            <label className="orbit-field-label">Content Rating</label>
            <div className="orbit-rating-row" role="radiogroup" aria-label="Content Rating">
              <button
                type="button"
                role="radio"
                aria-checked={!draft.is_nsfw}
                className={`orbit-rating-pill${!draft.is_nsfw ? ' on' : ''}`}
                disabled={isCollabGuest}
                title={isCollabGuest ? 'Only the owner can change the rating' : undefined}
                onClick={() => updateField('is_nsfw', false)}
              >
                <i className="orbit-radio-dot" /> Limited (SFW)
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={draft.is_nsfw}
                className={`orbit-rating-pill${draft.is_nsfw ? ' on' : ''}`}
                disabled={isCollabGuest}
                title={isCollabGuest ? 'Only the owner can change the rating' : undefined}
                onClick={() => updateField('is_nsfw', true)}
              >
                <i className="orbit-radio-dot" /> Limitless (NSFW Allowed)
              </button>

              <div className="orbit-music-switch-group">
                {musicManiaActive && (
                  <button
                    type="button"
                    className="orbit-music-track-trigger"
                    onClick={() => setMusicModalOpen(true)}
                    title={resolvedMusicTrack ? `${resolvedMusicTrack.title} — ${resolvedMusicTrack.artist}` : 'Configure SoundCloud track'}
                  >
                    <span className="orbit-music-note">♪</span>
                    <span className="orbit-music-track-name">
                      {resolvedMusicTrack ? resolvedMusicTrack.title : draft.soundcloud_track_id ? 'Track linked' : 'Add track'}
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  role="switch"
                  aria-checked={musicManiaActive}
                  aria-label="Music Mania"
                  className={`orbit-vinyl-slider${musicManiaActive ? ' on' : ''}`}
                  title={musicManiaActive ? 'Click to turn off Music Mania' : 'Turn on Music Mania & attach a SoundCloud track'}
                  onClick={toggleMusicMania}
                >
                  <span className="orbit-vinyl-track-label">Music</span>
                  <span className="orbit-vinyl-knob" aria-hidden="true">
                    <span className="orbit-vinyl-grooves" />
                    <span className="orbit-vinyl-label-ring" />
                    <span className="orbit-vinyl-spindle" />
                  </span>
                </button>
              </div>
            </div>
          </div>
        </section>
        )}

        {/* Section 2: Bio */}
        {activeSection === 'bio' && (
        <section id="orbit-create-bio" className="orbit-create-section">
          <header className="orbit-create-section-head">
            <h2>Character Bio <span className="orbit-req">*</span></h2>
            <p>Public profile presentation, formatting, and visuals shown on your character page. Does not consume chat prompt tokens.</p>
            <CollabFieldBadge peers={collabPeers} field="Bio" />
          </header>

          <div id="orbit-create-field-description" className="orbit-field">
            <div className={`orbit-rte-box${errors.description ? ' is-invalid' : ''}`}>
              <div className="orbit-rte-toolbar">
                <ChoiceSelect
                  value="p"
                  displayValue="Paragraph"
                  ariaLabel="Paragraph style"
                  minWidth={150}
                  disabled={bioHtmlMode}
                  options={[
                    { value: 'p', label: 'Paragraph' },
                    { value: 'h1', label: 'Heading 1' },
                    { value: 'h2', label: 'Heading 2' },
                    { value: 'h3', label: 'Heading 3' },
                    { value: 'blockquote', label: 'Quote' },
                  ]}
                  onChange={(v) => execBioCmd('formatBlock', v)}
                />

                <button type="button" className="orbit-rte-btn" disabled={bioHtmlMode} title="Bold" onClick={() => execBioCmd('bold')}><b>B</b></button>
                <button type="button" className="orbit-rte-btn" disabled={bioHtmlMode} title="Italic" onClick={() => execBioCmd('italic')}><i>I</i></button>
                <button type="button" className="orbit-rte-btn" disabled={bioHtmlMode} title="Underline" onClick={() => execBioCmd('underline')}><u>U</u></button>
                <button
                  type="button"
                  className="orbit-rte-btn"
                  disabled={bioHtmlMode}
                  title="Accent Color"
                  onClick={() => execBioCmd('foreColor', '#fbbf24')}
                >
                  A
                </button>
                <button type="button" className="orbit-rte-btn" disabled={bioHtmlMode} title="Align Left" onClick={() => execBioCmd('justifyLeft')}>≡</button>
                <button type="button" className="orbit-rte-btn" disabled={bioHtmlMode} title="Align Center" onClick={() => execBioCmd('justifyCenter')}>≣</button>
                <button type="button" className="orbit-rte-btn" disabled={bioHtmlMode} title="Align Right" onClick={() => execBioCmd('justifyRight')}>⫸</button>
                <button
                  type="button"
                  className={`orbit-rte-btn${bioInsertPop === 'link' ? ' on' : ''}`}
                  disabled={bioHtmlMode}
                  title="Insert Link"
                  onClick={() => {
                    setBioInsertUrl('')
                    setBioInsertPop((cur) => (cur === 'link' ? null : 'link'))
                  }}
                >
                  🔗
                </button>
                <button
                  type="button"
                  className={`orbit-rte-btn${bioInsertPop === 'image' ? ' on' : ''}`}
                  disabled={bioHtmlMode}
                  title="Insert Image URL"
                  onClick={() => {
                    setBioInsertUrl('')
                    setBioInsertPop((cur) => (cur === 'image' ? null : 'image'))
                  }}
                >
                  🖼
                </button>
                <button
                  type="button"
                  className={`orbit-rte-btn${bioHtmlMode ? ' on' : ''}`}
                  title="Toggle raw HTML editor"
                  onClick={() => {
                    setBioInsertPop(null)
                    setBioHtmlMode((prev) => !prev)
                    setBioRenderEpoch((n) => n + 1)
                  }}
                >
                  &lt;/&gt;
                </button>
              </div>

              {bioInsertPop && !bioHtmlMode && (
                <form
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    padding: '8px 10px',
                    borderBottom: '1px solid var(--line)',
                    background: 'var(--well)',
                  }}
                  onSubmit={(e) => {
                    e.preventDefault()
                    const clean = bioInsertUrl.trim()
                    if (!/^https?:\/\//i.test(clean)) {
                      say('Enter a valid http:// or https:// URL')
                      return
                    }
                    execBioCmd(bioInsertPop === 'link' ? 'createLink' : 'insertImage', clean)
                    setBioInsertPop(null)
                    setBioInsertUrl('')
                  }}
                >
                  <input
                    ref={bioInsertInputRef}
                    className="orbit-input"
                    style={{ flex: 1, height: 30, fontSize: 12.5 }}
                    placeholder={bioInsertPop === 'link' ? 'https://example.com' : 'https://example.com/image.png'}
                    value={bioInsertUrl}
                    onChange={(e) => setBioInsertUrl(e.target.value)}
                  />
                  <button type="submit" className="btn small" disabled={!bioInsertUrl.trim()}>
                    {bioInsertPop === 'link' ? 'Insert link' : 'Insert image'}
                  </button>
                  <button
                    type="button"
                    className="btn small quiet"
                    onClick={() => {
                      setBioInsertPop(null)
                      setBioInsertUrl('')
                    }}
                  >
                    Cancel
                  </button>
                </form>
              )}

              {bioHtmlMode ? (
                <textarea
                  className="orbit-rte-raw"
                  value={draft.description}
                  placeholder="<p>Write character bio or HTML profile card...</p>"
                  onChange={(e) => updateField('description', e.target.value)}
                />
              ) : (
                <div className="orbit-rte-stage" ref={bioStageRef}>
                  <div
                    ref={bioEditableRef}
                    className="orbit-rte-surface"
                    contentEditable
                    data-placeholder="Start writing..."
                    suppressContentEditableWarning
                    onClick={(e) => {
                      const target = e.target as HTMLElement | null
                      if (target && target.tagName === 'IMG') {
                        setSelectedBioImg(target as HTMLImageElement)
                      } else {
                        setSelectedBioImg(null)
                      }
                    }}
                    onInput={(e) => {
                      updateField('description', (e.currentTarget as HTMLDivElement).innerHTML)
                      requestAnimationFrame(syncBioImgOverlay)
                    }}
                    onBlur={(e) => updateField('description', (e.currentTarget as HTMLDivElement).innerHTML)}
                  />
                  {selectedBioImg && bioImgBox && (
                    <div
                      className="orbit-rte-img-overlay"
                      style={{
                        left: bioImgBox.left,
                        top: bioImgBox.top,
                        width: bioImgBox.width,
                        height: bioImgBox.height,
                      }}
                    >
                      <div
                        className="orbit-rte-img-toolbar"
                        onMouseDown={(e) => e.preventDefault()}
                      >
                        <span className="orbit-rte-img-size">{Math.round(bioImgBox.width)}px</span>
                        <button
                          type="button"
                          className="orbit-rte-img-btn"
                          title="Reset to original size"
                          onClick={resetBioImageSize}
                        >
                          Reset
                        </button>
                      </div>
                      <button
                        type="button"
                        className="orbit-rte-img-handle"
                        aria-label="Drag to resize image"
                        title="Drag to resize image"
                        onMouseDown={startBioImageDragResize}
                      />
                    </div>
                  )}
                </div>
              )}
            </div>
            {errors.description && <p className="orbit-field-error">{errors.description}</p>}
          </div>
        </section>
        )}

        {/* Section 3: Definition */}
        {activeSection === 'definition' && (
        <section id="orbit-create-definition" ref={defSectionRef} className="orbit-create-section">
          <header className="orbit-create-section-head">
            <h2>Definition</h2>
            <p>The heart of your character — how they speak, behave, and what they know.</p>
          </header>

          {/* Collapsible Pronoun Macros Card */}
          <div className="orbit-macros-card">
            <button
              type="button"
              className="orbit-macros-summary"
              aria-expanded={macrosOpen}
              onClick={() => setMacrosOpen((v) => !v)}
            >
              <span>Pronoun Macros</span>
              <span className="quiet" style={{ fontSize: 12 }}>{macrosOpen ? 'Hide ▲' : 'Show ▼'}</span>
            </button>
            {macrosOpen && (
              <div className="orbit-macros-body">
                <p className="quiet" style={{ fontSize: 12, marginBottom: 8 }}>
                  Use these macros to dynamically insert the user&apos;s persona pronouns and names:
                </p>
                <div className="orbit-macro-list">
                  {PRONOUN_MACROS.map((m) => (
                    <div key={m.code} className="orbit-macro-row">
                      <code>{m.code}</code>
                      <span>{m.desc}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="orbit-detail-tabs" role="tablist" aria-label="Definition sections">
            {([
              { id: 'personality', label: 'Personality' },
              { id: 'scenario', label: 'Scenario' },
              { id: 'greetings', label: draft.first_messages.length > 1 ? `Greetings (${draft.first_messages.length})` : 'Greetings' },
              { id: 'examples', label: 'Examples' },
            ] as const).map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={definitionTab === t.id}
                className={`orbit-detail-tab${definitionTab === t.id ? ' on' : ''}`}
                onClick={() => setDefinitionTab(t.id)}
              >
                {t.label}
              </button>
            ))}
          </div>

          {/* Personality * */}
          {definitionTab === 'personality' && (
          <div id="orbit-create-field-personality" className="orbit-field">
            <div className="orbit-field-label-row">
              <label className="orbit-field-label" htmlFor="orbit-char-personality">
                Personality <span className="orbit-req">*</span>
              </label>
              <CollabFieldBadge peers={collabPeers} field="Personality" />
            </div>
            <span className="orbit-field-hint">Describe the character&apos;s persona here.</span>
            <textarea
              id="orbit-char-personality"
              ref={syncTextareaHeight}
              className={`orbit-textarea orbit-create-autogrow${errors.personality ? ' is-invalid' : ''}`}
              value={draft.personality}
              placeholder="Describe your character's persona. This will help define how the character interacts with others."
              onFocus={() => notifyCollabField('Personality')}
              onChange={(e) => { updateField('personality', e.target.value); syncTextareaHeight(e.currentTarget) }}
            />
            <div className="orbit-field-foot-meta">
              <span className="orbit-token-note">{tokenCounts.personality_tokens} tokens (Permanent)</span>
              {errors.personality && <p className="orbit-field-error">{errors.personality}</p>}
            </div>
          </div>
          )}

          {/* Scenario */}
          {definitionTab === 'scenario' && (
          <div className="orbit-field">
            <div className="orbit-field-label-row">
              <label className="orbit-field-label" htmlFor="orbit-char-scenario">
                Scenario
              </label>
              <CollabFieldBadge peers={collabPeers} field="Scenario" />
            </div>
            <span className="orbit-field-hint">The current circumstances and context of the conversation and the characters.</span>
            <textarea
              id="orbit-char-scenario"
              ref={syncTextareaHeight}
              className="orbit-textarea orbit-create-autogrow"
              value={draft.scenario}
              placeholder="Outline the context and setting for your character's conversations."
              onFocus={() => notifyCollabField('Scenario')}
              onChange={(e) => { updateField('scenario', e.target.value); syncTextareaHeight(e.currentTarget) }}
            />
            <div className="orbit-field-foot-meta">
              <span className="orbit-token-note">{tokenCounts.scenario_tokens} tokens (Permanent)</span>
            </div>
          </div>
          )}

          {/* Initial messages (first messages) * */}
          {definitionTab === 'greetings' && (
          <div id="orbit-create-field-first_messages" className="orbit-field">
            <div className="orbit-field-label-row">
              <label className="orbit-field-label">
                Initial messages (first messages) <span className="orbit-req">*</span>{' '}
                <span className="quiet" style={{ fontWeight: 400 }}>({draft.first_messages.length}/10)</span>
              </label>
              <CollabFieldBadge peers={collabPeers} field="Initial messages" />
            </div>
            <ul className="orbit-field-bullets" style={{ marginBottom: 6 }}>
              <li>First message from your character. Provide a lengthy greeting to encourage longer responses.</li>
              <li>Create alternate opening scenarios with the + button so users can choose how a chat begins.</li>
              <li>Use the reorder arrows below to arrange greeting order.</li>
            </ul>

            <div className="orbit-greeting-tabs">
              {draft.first_messages.map((_, idx) => (
                <button
                  key={idx}
                  type="button"
                  className={`orbit-greeting-tab${safeGreetingIdx === idx ? ' on' : ''}`}
                  onClick={() => setActiveGreetingIdx(idx)}
                >
                  Message {idx + 1}
                </button>
              ))}
              {draft.first_messages.length < 10 && (
                <button type="button" className="orbit-greeting-add" title="Add another opening message" onClick={addGreetingTab}>
                  <IconPlus />
                </button>
              )}
            </div>

            <div className="orbit-greeting-mode-row">
              <div className="seg small">
                <button type="button" className={greetingMode === 'write' ? 'on' : ''} onClick={() => setGreetingMode('write')}>
                  Write
                </button>
                <button type="button" className={greetingMode === 'preview' ? 'on' : ''} onClick={() => setGreetingMode('preview')}>
                  Preview
                </button>
              </div>
              <span className="quiet" style={{ fontSize: 11.5 }}>
                Markdown supported — *italic*, **bold**, `code`
              </span>
            </div>

            {greetingMode === 'write' ? (
              <textarea
                ref={syncTextareaHeight}
                className={`orbit-textarea orbit-create-autogrow${errors.first_messages ? ' is-invalid' : ''}`}
                value={currentGreeting}
                placeholder="The first message from your character. Make it engaging to encourage longer interactions."
                onFocus={() => notifyCollabField('Initial messages')}
                onChange={(e) => { setGreetingText(safeGreetingIdx, e.target.value); syncTextareaHeight(e.currentTarget) }}
              />
            ) : (
              <div
                className="orbit-greeting-preview-box orbit-rich-bio"
                dangerouslySetInnerHTML={{
                  __html: previewRenderedGreeting || '<p class="quiet">Nothing to preview yet.</p>',
                }}
              />
            )}

            <div className="orbit-field-foot-meta">
              <span className="orbit-token-note">
                {tokenCounts.first_messages_tokens[safeGreetingIdx] || 0} tokens
              </span>
              {draft.first_messages.length > 1 && (
                <div className="orbit-greeting-actions">
                  <button
                    type="button"
                    className="btn small quiet"
                    disabled={safeGreetingIdx === 0}
                    onClick={() => moveGreeting(safeGreetingIdx, -1)}
                    title="Move earlier"
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    className="btn small quiet"
                    disabled={safeGreetingIdx >= draft.first_messages.length - 1}
                    onClick={() => moveGreeting(safeGreetingIdx, 1)}
                    title="Move later"
                  >
                    ↓
                  </button>
                  <button
                    type="button"
                    className="btn small danger"
                    disabled={isCollabGuest}
                    title={isCollabGuest ? 'Only the owner can delete greetings' : undefined}
                    onClick={() => setPendingDeleteGreetingIdx(safeGreetingIdx)}
                  >
                    Delete
                  </button>
                </div>
              )}
            </div>
            {errors.first_messages && <p className="orbit-field-error">{errors.first_messages}</p>}
          </div>
          )}

          {/* Example dialogs */}
          {definitionTab === 'examples' && (
          <div className="orbit-field">
            <label className="orbit-field-label" htmlFor="orbit-char-examples">
              Example dialogs
            </label>
            <span className="orbit-field-hint">
              Example chat between you and the character. This section is very important for teaching your character how they should speak.
            </span>
            <textarea
              id="orbit-char-examples"
              ref={syncTextareaHeight}
              className="orbit-textarea orbit-create-autogrow"
              value={draft.example_dialogs}
              placeholder="Provide example conversations to guide your character's responses."
              onChange={(e) => { updateField('example_dialogs', e.target.value); syncTextareaHeight(e.currentTarget) }}
            />
            <div className="orbit-field-foot-meta">
              <span className="orbit-token-note">{tokenCounts.example_dialog_tokens} tokens (Permanent)</span>
            </div>
          </div>
          )}
        </section>
        )}

        {isEdit && (
          <section className="orbit-create-edit-extras" style={{ display: 'flex', flexDirection: 'column', gap: 14, marginTop: 18 }}>
            {/* Attached Scripts & Lorebooks */}
            <div style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.08)', borderRadius: 12, padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <span className="orbit-field-label" style={{ margin: 0 }}>Attached Scripts &amp; Lorebooks</span>
                <span className="orbit-token-note">{attachedScriptIds.length} attached</span>
              </div>
              {attachedScriptIds.length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {attachedScriptIds.map((sid, idx) => {
                    const sc = allScripts.find((s) => s.id === sid)
                    return (
                      <div
                        key={sid}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 10,
                          padding: '8px 12px',
                          borderRadius: 8,
                          background: 'rgba(255,255,255,0.035)',
                          border: '1px solid rgba(255,255,255,0.08)',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                          <span className="mono quiet" style={{ fontSize: 11 }}>#{idx + 1}</span>
                          <span style={{ fontSize: 13, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {sc?.name || sid}
                          </span>
                          {sc?.kind && (
                            <span className="quiet" style={{ fontSize: 11, textTransform: 'capitalize' }}>
                              {sc.kind}
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          className="iconbtn"
                          title="Detach script"
                          aria-label="Detach script"
                          onClick={() => setAttachedScriptIds((prev) => prev.filter((id) => id !== sid))}
                        >
                          ✕
                        </button>
                      </div>
                    )
                  })}
                </div>
              )}
              <div ref={scriptPickerRef} style={{ position: 'relative' }}>
                <button
                  type="button"
                  className="orbit-input"
                  style={{
                    width: '100%',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    textAlign: 'left',
                    cursor: 'pointer',
                    color: 'var(--fg-muted, #a1a1aa)',
                  }}
                  onClick={() => setScriptDropdownOpen((o) => !o)}
                >
                  <span>Choose a script or lorebook to attach…</span>
                  <IconDown />
                </button>

                {scriptDropdownOpen && (() => {
                  const qScript = scriptSearch.trim().toLowerCase()
                  const available = allScripts.filter(
                    (s) =>
                      !attachedScriptIds.includes(s.id) &&
                      (!qScript ||
                        s.name.toLowerCase().includes(qScript) ||
                        (s.kind || '').toLowerCase().includes(qScript)),
                  )
                  return (
                    <div
                      style={{
                        position: 'absolute',
                        left: 0,
                        right: 0,
                        top: 'calc(100% + 6px)',
                        zIndex: 40,
                        background: 'var(--sheet)',
                        border: '1px solid var(--line2)',
                        borderRadius: 7,
                        boxShadow: '0 14px 36px rgba(0,0,0,0.55)',
                        padding: 8,
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 6,
                      }}
                    >
                      <input
                        type="text"
                        autoFocus
                        className="orbit-input"
                        placeholder="Search your scripts & lorebooks…"
                        value={scriptSearch}
                        onChange={(e) => setScriptSearch(e.target.value)}
                        style={{ padding: '7px 10px', fontSize: 12.5 }}
                      />
                      <div style={{ maxHeight: 220, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 2 }}>
                        {available.length === 0 ? (
                          <div className="quiet" style={{ padding: '10px 8px', fontSize: 12, textAlign: 'center' }}>
                            {allScripts.length === 0
                              ? 'No scripts or lorebooks synced yet.'
                              : 'No matching unattached scripts.'}
                          </div>
                        ) : (
                          available.map((s) => (
                            <button
                              key={s.id}
                              type="button"
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                gap: 10,
                                width: '100%',
                                padding: '8px 10px',
                                borderRadius: 7,
                                border: 'none',
                                background: 'transparent',
                                color: 'var(--ink)',
                                cursor: 'pointer',
                                textAlign: 'left',
                                fontSize: 13,
                              }}
                              onMouseEnter={(e) => {
                                e.currentTarget.style.background = 'var(--hover)'
                              }}
                              onMouseLeave={(e) => {
                                e.currentTarget.style.background = 'transparent'
                              }}
                              onClick={() => {
                                setAttachedScriptIds((prev) => (prev.includes(s.id) ? prev : [...prev, s.id]))
                                setScriptSearch('')
                                setScriptDropdownOpen(false)
                              }}
                            >
                              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: 500 }}>
                                {s.name}
                              </span>
                              <span
                                style={{
                                  fontSize: 10.5,
                                  textTransform: 'uppercase',
                                  letterSpacing: '0.04em',
                                  padding: '2px 7px',
                                  borderRadius: 7,
                                  border: '1px solid var(--line)',
                                  background: s.kind === 'lorebook' ? 'rgba(167,139,250,0.14)' : 'rgba(56,189,248,0.12)',
                                  color: s.kind === 'lorebook' ? '#c4b5fd' : '#7dd3fc',
                                  flexShrink: 0,
                                }}
                              >
                                {s.kind || 'script'}
                              </span>
                            </button>
                          ))
                        )}
                      </div>
                    </div>
                  )
                })()}
              </div>
            </div>

            {/* Notify Followers Checkbox (Strictly OFF by default) */}
            <label
              style={{
                display: 'flex',
                alignItems: 'flex-start',
                gap: 12,
                padding: 16,
                borderRadius: 12,
                background: 'rgba(255,255,255,0.03)',
                border: '1px solid rgba(255,255,255,0.08)',
                cursor: editSession?.isPublic ? 'pointer' : 'not-allowed',
                opacity: editSession?.isPublic ? 1 : 0.6,
              }}
            >
              <input
                type="checkbox"
                checked={Boolean(notifyFollowers && editSession?.isPublic)}
                disabled={!editSession?.isPublic}
                onChange={(e) => setNotifyFollowers(e.target.checked)}
                style={{ width: 16, height: 16, marginTop: 2, accentColor: 'var(--accent, #a78bfa)' }}
              />
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span style={{ fontSize: 13.5, fontWeight: 600 }}>Notify my followers about this update</span>
                <span className="quiet" style={{ fontSize: 12, lineHeight: 1.45 }}>
                  {editSession?.isPublic
                    ? "If checked, all your followers will receive a notification that you've updated this character. Use this for significant updates that your followers would want to know about."
                    : 'This character is currently Private — follower notifications only apply to Public characters.'}
                </span>
              </div>
            </label>

            <div
              className="quiet"
              style={{
                padding: '12px 16px',
                borderRadius: 12,
                background: 'rgba(255,255,255,0.025)',
                border: '1px solid rgba(255,255,255,0.06)',
                fontSize: 12,
              }}
            >
              Public/Private, Definition visibility, Proxy, and Published chats settings are on the character page.
            </div>
          </section>
        )}

        {collabPublishedBanner && (
          <div
            role="status"
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              padding: '10px 14px',
              marginBottom: 12,
              borderRadius: 7,
              background: 'var(--well)',
              border: '1px solid var(--line2)',
              fontSize: 12.5,
              color: 'var(--ink)',
            }}
          >
            <span>
              <b>{collabPublishedBanner.by}</b>{' '}
              {collabPublishedBanner.event === 'published' ? 'published' : 'updated'}{' '}
              <b>{collabPublishedBanner.targetName}</b> on JanitorAI.
            </span>
            <button
              type="button"
              className="btn small quiet"
              onClick={() => setCollabPublishedBanner(null)}
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Bottom Token & Submit Bar (Always shown across Overview and Definition) */}
        <footer className="orbit-create-footer">
          <div className="orbit-create-footer-tokens">
            Total: <b>{tokenCounts.total_tokens}</b> tokens. Permanent: <b>{tokenCounts.permanent_tokens}</b> tokens.
          </div>
          <button
            type="button"
            className="btn big"
            disabled={submitting || uploadingAvatar || isCollabGuest}
            title={isCollabGuest ? 'Only the owner can publish this character' : undefined}
            onClick={() => void handleCreate()}
          >
            {submitting ? (
              <>
                <Loader size={14} /> {isEdit ? 'Updating…' : 'Creating…'}
              </>
            ) : isCollabGuest ? (
              'Owner publishes'
            ) : isEdit ? (
              'Update character'
            ) : (
              'Create character'
            )}
          </button>
        </footer>
      </div>

      {/* Floating Quote-to-Worker pill on text selection in Bio & Definition */}
      {quotePop && createPortal(
        <div
          className="quote-pop"
          style={{ left: quotePop.x, top: quotePop.y }}
          onMouseDown={(e) => {
            e.preventDefault()
            window.dispatchEvent(
              new CustomEvent('orbit:quote-to-worker', {
                detail: { text: quotePop.text, who: quotePop.who, from: 'user' },
              }),
            )
            window.getSelection()?.removeAllRanges()
            setQuotePop(null)
          }}
        >
          <span aria-hidden="true">“</span> Quote to Worker
        </div>,
        document.body,
      )}

      {/* Tavern PNG Card Import Prompt Modal */}
      {pendingPngImport && createPortal(
        <div className="orbit-modal-backdrop" onClick={() => setPendingPngImport(null)}>
          <div className="orbit-modal orbit-confirm-modal" role="dialog" aria-modal="true" aria-label="Import Tavern PNG Card" onClick={(e) => e.stopPropagation()}>
            <div className="orbit-modal-head">
              <div>
                <h3>Character information detected</h3>
                <p className="quiet">{pendingPngImport.name || 'SillyTavern PNG Card'}</p>
              </div>
              <button type="button" className="iconbtn" aria-label="Close" onClick={() => setPendingPngImport(null)}>✕</button>
            </div>
            <div className="orbit-confirm-body">
              <p>Would you like to import this image&apos;s embedded character information into the form?</p>
              <p className="quiet" style={{ fontSize: 12 }}>This will replace Title, Bio, Personality, Scenario, Initial messages, and Example dialogs.</p>
            </div>
            <div className="orbit-modal-foot">
              <button type="button" className="btn small quiet" onClick={() => setPendingPngImport(null)}>
                No
              </button>
              <button type="button" className="btn small" onClick={applyPngImport}>
                Yes, Import Fields
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}

      {/* Delete Initial Message Confirmation Modal */}
      {pendingDeleteGreetingIdx !== null && createPortal(
        <div className="orbit-modal-backdrop" onClick={() => setPendingDeleteGreetingIdx(null)}>
          <div className="orbit-modal orbit-confirm-modal" role="dialog" aria-modal="true" aria-label="Delete Initial Message" onClick={(e) => e.stopPropagation()}>
            <div className="orbit-modal-head">
              <div>
                <h3>Delete Initial Message</h3>
                <p className="quiet">Message {pendingDeleteGreetingIdx + 1}</p>
              </div>
              <button type="button" className="iconbtn" aria-label="Close" onClick={() => setPendingDeleteGreetingIdx(null)}>✕</button>
            </div>
            <div className="orbit-confirm-body">
              <p>Are you sure you want to delete this initial message?</p>
            </div>
            <div className="orbit-modal-foot">
              <button type="button" className="btn small quiet" onClick={() => setPendingDeleteGreetingIdx(null)}>
                Cancel
              </button>
              <button type="button" className="btn small danger-fill" onClick={confirmDeleteGreeting}>
                Delete
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}

      {/* Music Mania SoundCloud Popup Modal */}
      <OrbitMusicManiaModal
        open={musicModalOpen}
        initialValue={draft.soundcloud_track_id || ''}
        resolvedTrack={resolvedMusicTrack}
        onTrackResolved={(track, rawValue) => {
          setResolvedMusicTrack(track)
          updateField('soundcloud_track_id', track?.trackId || rawValue)
        }}
        onClose={() => setMusicModalOpen(false)}
        onDisable={() => {
          updateField('custom_tags', draft.custom_tags.filter((t) => t !== 'musicmania2'))
          updateField('soundcloud_track_id', '')
          setResolvedMusicTrack(null)
          setMusicModalOpen(false)
        }}
        say={say}
      />

      {/* Video -> Animated WebP Converter Modal */}
      <OrbitWebpConverterModal
        open={webpModalOpen}
        onClose={() => setWebpModalOpen(false)}
        onApplyAvatar={(file) => void handleImageFile(file)}
        say={say}
      />

      {/* Vertical Image Strip Maker Modal */}
      <OrbitStripMakerModal
        open={stripModalOpen}
        onClose={() => setStripModalOpen(false)}
        onApplyAvatar={(file) => void handleImageFile(file)}
        onInsertBioImage={(url, alt) => {
          const safeUrl = url.replace(/"/g, '&quot;')
          const safeAlt = alt.replace(/"/g, '&quot;')
          const snippet = `<p style="text-align:center;"><img src="${safeUrl}" alt="${safeAlt}" style="max-width:100%;border-radius:10px;" /></p>`
          setDraft((prev) => ({
            ...prev,
            description: prev.description?.trim() ? `${prev.description}\n${snippet}` : snippet,
          }))
          setBioRenderEpoch((n) => n + 1)
          setSection('bio')
          say('Strip uploaded & added to Bio')
        }}
        say={say}
      />
    </div>
  )
}
