import { Fragment, type CSSProperties, type ReactNode, forwardRef, memo, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  DEFAULT_ORBIT_CHAT_SETTINGS,
  ORBIT_RP_DEFAULTS_KEY,
  ORBIT_SAMPLING_DEFAULTS_KEY,
  deleteMessagesFrom,
  editActiveMessageSwipe,
  ensureMessageSwipes,
  extractOrbitEmbeddedImages,
  getOrbitPresetPrompt,
  isKimiModelId,
  parseOrbitRpInline,
  replaceMacros,
  resolveActiveSwipeIdx,
  resolveOrbitTimelineFamily,
  sanitizeOrbitGenerationPatch,
  sanitizeOrbitPromptDefaultsPatch,
  stripOrbitEmbeddedImages,
  stripWebSearchCitations,
  switchMessageSwipe,
  type OrbitCard,
  type OrbitChatBookmark,
  type OrbitChatMessage,
  type OrbitChatSession,
  type OrbitChatSettings,
  type OrbitGlobalPromptPreset,
  type OrbitPersona,
  type OrbitRpSegment,
  type OrbitRpgActorState,
  type OrbitRpgConfig,
  type OrbitRpgIntentId,
  type OrbitRpgPendingCheck,
  type OrbitRpgState,
  type OrbitScriptV2Choice,
} from '../../../shared/orbit'
import {
  OrbitScriptV2Choices,
  OrbitScriptV2GameFrame,
  OrbitScriptV2Rolls,
  OrbitScriptV2Title,
  OrbitScriptV2Trackers,
} from './OrbitScriptV2Widgets'
import {
  cloneRpgState,
  createInitialRpgState,
  formatMod,
  formatRollSystemTurn,
  resolveHeadRpgState,
  rollD20Check,
  statModifier,
  stripStreamingRpgTags,
} from '../../../shared/rpg'
import {
  buildAgentModelFamilies,
  extractEffortKey,
  getAgentThinkingState,
  pickThinkingOption,
  type ModelFamily,
} from '../../../shared/models'
import type { AgentInfo } from '../../../shared/types'
import { desk, useApp } from '../../lib/desk'
import { Menu } from '../../ui/Access'
import { ThinkAgentSlider, baseModelName } from '../../ui/ModelPicker'
import { ChoiceSelect } from '../../ui/Select'
import { Loader, Mark } from '../../ui/bits'
import { KoiPond } from '../../ui/KoiPond'
import {
  IconBack,
  IconCheck,
  IconClose,
  IconCopy,
  IconForward,
  IconReload,
  IconSettings,
  IconStop,
  IconThink,
  IconUp,
} from '../../ui/icons'
import { OrbitCardFallbackAscii } from './OrbitAscii'
import { OrbitCustomProxyModal } from './OrbitCustomProxyModal'
import { OrbitRpgDrawer, type RpgSubTab } from './OrbitRpgDrawer'
import { OrbitRpgPhone } from './OrbitRpgPhone'
import { OrbitVnStage } from './OrbitVnStage'
import {
  downloadCutoutModel,
  getCutoutModelStatus,
  subscribeCutoutProgress,
  type CutoutModelStatus,
} from './vnCutout'
import {
  OrbitPromptInspectorModal,
  OrbitVnGalleryModal,
  OrbitVnScenesModal,
  OrbitVnSpritesModal,
} from './OrbitVnModals'
import {
  IconRpgBag,
  IconRpgCompass,
  IconRpgD20,
  IconRpgEye,
  IconRpgPhone,
  RpgCheckCard,
  RpgEpisodeDivider,
  RpgThoughtsBlock,
} from './OrbitRpgWidgets'
import { playRpgDiceSfx, playRpgEpisodeSfx, playRpgPhoneSfx } from './rpgAudio'

type GatewayModel = { id: string; owned_by: string; name?: string; model?: string; providerLabel?: string }

function ownedByToAgentId(ownedBy: string): string {
  const o = String(ownedBy || '').trim().toLowerCase()
  if (o === 'codex') return 'codex-oauth'
  if (o === 'kimi') return 'kimi-cookie'
  if (o === 'proxy') return 'custom-proxy'
  return o || 'gateway'
}

function ownedByLabel(ownedBy: string, agentId: string): string {
  const o = String(ownedBy || '').trim().toLowerCase()
  if (o === 'codex' || agentId === 'codex-oauth') return 'Codex'
  if (o === 'kimi' || agentId === 'kimi-cookie') return 'Kimi'
  if (o === 'proxy' || agentId === 'custom-proxy') return 'Proxy'
  return o ? o.charAt(0).toUpperCase() + o.slice(1) : 'Gateway'
}

function brandMarkForProvider(agentId: string, ownedBy?: string): string {
  const id = String(agentId || '').trim().toLowerCase()
  const o = String(ownedBy || '').trim().toLowerCase()
  if (id === 'codex-oauth' || o === 'codex') return 'codex'
  if (id === 'kimi-cookie' || o === 'kimi') return 'kimi'
  if (o.includes('openai') || id.includes('openai')) return 'openai'
  if (o.includes('claude') || o.includes('anthropic') || id.includes('claude')) return 'claude'
  if (o.includes('gemini') || id.includes('gemini')) return 'gemini'
  if (o.includes('deepseek') || id.includes('deepseek')) return 'deepseek'
  if (o.includes('qwen') || id.includes('qwen')) return 'qwen'
  if (o.includes('grok') || id.includes('grok')) return 'grok'
  if (o.includes('mistral') || id.includes('mistral')) return 'mistral'
  return o || id || 'sunless'
}

type OrbitChatStreamEvent = {
  sessionId: string
  messageId: string
  clientMsgId?: string
  kind: 'delta' | 'done' | 'error' | 'user_synced'
  delta?: string
  content?: string
  reasoning?: string
  message?: OrbitChatMessage
  session?: OrbitChatSession
  model?: string
  error?: string
}

function safeCustomBgUrl(raw?: string): string {
  const clean = String(raw || '').trim()
  if (!clean) return ''
  if (!/^https?:\/\//i.test(clean) && !/^data:image\//i.test(clean)) return ''
  if (/[\r\n"'()\\]/.test(clean)) return ''
  return clean
}

function renderRpTextWithBreaks(text: string, keyPrefix: string) {
  const lines = text.split('\n')
  return lines.map((line, lIdx) => (
    <Fragment key={`${keyPrefix}-l-${lIdx}`}>
      {line}
      {lIdx < lines.length - 1 && <br />}
    </Fragment>
  ))
}

function renderRpSegments(segments: OrbitRpSegment[], keyPrefix: string): ReactNode {
  return segments.map((seg, i) => {
    const k = `${keyPrefix}-${i}`
    switch (seg.kind) {
      case 'text':
        return <Fragment key={k}>{renderRpTextWithBreaks(seg.text, k)}</Fragment>
      case 'bold':
        return <strong key={k} className="orbit-rp-bold">{renderRpSegments(seg.children, k)}</strong>
      case 'italic':
        return <em key={k} className="orbit-rp-narration">{renderRpSegments(seg.children, k)}</em>
      case 'dialogue':
        return <span key={k} className="orbit-rp-dialogue">{renderRpSegments(seg.children, k)}</span>
      case 'spaced':
        return <span key={k} className="orbit-rp-spaced">{renderRpSegments(seg.children, k)}</span>
      case 'image':
        return (
          <img
            key={k}
            className="orbit-rp-inline-img"
            src={seg.url}
            alt={seg.alt || 'Scene image'}
            loading="lazy"
          />
        )
    }
  })
}

const OrbitRpProse = memo(function OrbitRpProse({ text, stripImages = false }: { text: string; stripImages?: boolean }) {
  const rendered = useMemo(() => {
    const cleaned = stripWebSearchCitations(String(text || ''))
    const source = stripImages ? stripOrbitEmbeddedImages(cleaned) : cleaned
    const blocks = source.split(/\n{2,}/).filter((b) => b.trim().length > 0)
    return blocks.map((block, bIdx) => (
      <p key={bIdx}>{renderRpSegments(parseOrbitRpInline(block), `b-${bIdx}`)}</p>
    ))
  }, [text, stripImages])
  return <div className="orbit-rp-prose">{rendered}</div>
})

const THINK_FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏']

function renderReasoningLines(raw: string) {
  const lines = String(raw || '').split('\n')
  return lines.map((line, i) => {
    const trimmed = line.trim()
    const headingMatch = trimmed.match(/^\*\*(.+?)\*\*$/)
    if (headingMatch) {
      return (
        <div key={i} className="orbit-think-heading">
          <span className="orbit-think-sigil" aria-hidden="true">›</span>
          <span>{headingMatch[1]}</span>
        </div>
      )
    }
    if (!trimmed) return <div key={i} className="orbit-think-gap" />
    return <div key={i} className="orbit-think-line">{line}</div>
  })
}

const OrbitReasoningBlock = memo(function OrbitReasoningBlock({ text, live = false }: { text: string; live?: boolean }) {
  const [open, setOpen] = useState(live)
  const [frame, setFrame] = useState(0)
  const scrollRef = useRef<HTMLDivElement>(null)
  const userScrolledUpRef = useRef(false)
  const renderedLines = useMemo(() => renderReasoningLines(text), [text])

  useEffect(() => {
    if (!live) return
    setOpen(true)
    const id = window.setInterval(() => {
      setFrame((f) => (f + 1) % THINK_FRAMES.length)
    }, 85)
    return () => window.clearInterval(id)
  }, [live])

  useEffect(() => {
    if (!live || !open || userScrolledUpRef.current) return
    const el = scrollRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [text, live, open])

  const handleScroll = () => {
    const el = scrollRef.current
    if (!el) return
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 28
    userScrolledUpRef.current = !nearBottom
  }

  return (
    <details
      className={`orbit-reasoning${live ? ' is-live' : ''}`}
      open={open}
      onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}
    >
      <summary>
        <span className="orbit-think-prefix" aria-hidden="true">
          {live ? THINK_FRAMES[frame] : (open ? '┌─' : '··')}
        </span>
        <span className="orbit-think-label">{live ? 'thinking' : 'thought'}</span>
        <span className="orbit-think-meta">· {text.length}c</span>
        <span className="orbit-think-toggle" aria-hidden="true">{open ? '[−]' : '[+]'}</span>
      </summary>
      <div className="orbit-think-body">
        <div
          ref={scrollRef}
          className="orbit-think-scroll"
          onScroll={handleScroll}
        >
          {renderedLines}
        </div>
      </div>
    </details>
  )
})

interface OrbitComposerHandle {
  clear: () => void
  focus: () => void
}

const OrbitComposerTextarea = memo(
  forwardRef<
    OrbitComposerHandle,
    {
      resetKey?: string
      draftRef: { current: string }
      onHasDraftChange: (hasDraft: boolean) => void
      onSubmit: () => void
    }
  >(function OrbitComposerTextarea({ resetKey, draftRef, onHasDraftChange, onSubmit }, ref) {
    const storageKey = resetKey ? `sl.orbit.draft.${resetKey}` : ''
    const readSavedDraft = (key: string) => {
      if (!key) return ''
      try { return sessionStorage.getItem(key) || '' } catch { return '' }
    }
    const writeSavedDraft = (key: string, next: string) => {
      if (!key) return
      try {
        if (next) sessionStorage.setItem(key, next)
        else sessionStorage.removeItem(key)
      } catch {}
    }

    const [value, setValue] = useState(() => readSavedDraft(storageKey))
    const elRef = useRef<HTMLTextAreaElement>(null)
    const onSubmitRef = useRef(onSubmit)
    const onHasDraftRef = useRef(onHasDraftChange)
    onSubmitRef.current = onSubmit
    onHasDraftRef.current = onHasDraftChange

    useEffect(() => {
      const restored = readSavedDraft(storageKey)
      draftRef.current = restored
      setValue(restored)
      onHasDraftRef.current(restored.trim().length > 0)
    }, [storageKey, draftRef])

    useImperativeHandle(
      ref,
      () => ({
        clear: () => {
          draftRef.current = ''
          writeSavedDraft(storageKey, '')
          setValue('')
          onHasDraftRef.current(false)
        },
        focus: () => {
          elRef.current?.focus()
        },
      }),
      [draftRef, storageKey],
    )

    useLayoutEffect(() => {
      const el = elRef.current
      if (!el) return
      el.style.height = 'auto'
      const maxH = 240
      el.style.height = `${Math.min(el.scrollHeight, maxH)}px`
      el.style.overflowY = el.scrollHeight > maxH ? 'auto' : 'hidden'
    }, [value, resetKey])

    return (
      <textarea
        ref={elRef}
        rows={1}
        value={value}
        onChange={(e) => {
          const next = e.target.value
          const prevNonEmpty = draftRef.current.trim().length > 0
          const nextNonEmpty = next.trim().length > 0
          draftRef.current = next
          writeSavedDraft(storageKey, next)
          setValue(next)
          if (nextNonEmpty !== prevNonEmpty) {
            onHasDraftRef.current(nextNonEmpty)
          }
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault()
            onSubmitRef.current()
          }
        }}
        placeholder="Enter to send. Shift+Enter for linebreak."
      />
    )
  }),
)

const OrbitPersonaPicker = memo(function OrbitPersonaPicker({
  personas,
  activePersona,
  disabled,
  onSelect,
}: {
  personas: OrbitPersona[]
  activePersona?: OrbitPersona
  disabled?: boolean
  onSelect: (p: OrbitPersona) => void
}) {
  const [search, setSearch] = useState('')
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return personas
    return personas.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        (p.pronouns || '').toLowerCase().includes(q),
    )
  }, [personas, search])

  const label = activePersona?.name || 'Persona'
  return (
    <Menu
      label={`Persona: ${label}`}
      button={
        <>
          {activePersona?.avatar ? (
            <img className="orbit-persona-pill-ava" src={activePersona.avatar} alt="" />
          ) : (
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flexShrink: 0, opacity: 0.78 }}>
              <circle cx="12" cy="8" r="4" />
              <path d="M4.5 20a7.5 7.5 0 0 1 15 0" />
            </svg>
          )}
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 140 }}>
            {label}
          </span>
        </>
      }
    >
      {(close) => (
        <div className="modelset">
          {personas.length > 8 && (
            <input
              className="modelfind"
              placeholder={`Find among ${personas.length}`}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              autoFocus
            />
          )}
          <div className="modellist">
            {filtered.length === 0 ? (
              <div className="menunote">No matching personas.</div>
            ) : (
              filtered.map((p) => {
                const on = activePersona?.id === p.id
                return (
                  <button
                    key={p.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={on}
                    disabled={disabled}
                    className={`item modelrow${on ? ' on' : ''}`}
                    onClick={() => {
                      setSearch('')
                      close()
                      onSelect(p)
                    }}
                  >
                    {p.avatar ? (
                      <img className="orbit-persona-pill-ava" src={p.avatar} alt="" />
                    ) : (
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flexShrink: 0, opacity: 0.7 }}>
                        <circle cx="12" cy="8" r="4" />
                        <path d="M4.5 20a7.5 7.5 0 0 1 15 0" />
                      </svg>
                    )}
                    <span className="grow" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {p.name}
                    </span>
                    {(p.pronouns || p.isDefault) && (
                      <code>{p.pronouns || 'default'}</code>
                    )}
                  </button>
                )
              })
            )}
          </div>
        </div>
      )}
    </Menu>
  )
})

function StudioSlider({
  label,
  value,
  min,
  max,
  step,
  defaultValue,
  format,
  onChange,
}: {
  label: string
  value: number
  min: number
  max: number
  step: number
  defaultValue: number
  format?: (v: number) => string
  onChange: (next: number) => void
}) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const safeVal = Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : defaultValue
  const pct = max > min ? ((safeVal - min) / (max - min)) * 100 : 0
  const isModified = Math.abs(safeVal - defaultValue) > step * 0.01
  const decimals = step < 0.1 ? 2 : step < 1 ? 1 : 0
  const display = format ? format(safeVal) : safeVal.toFixed(decimals)

  const commitDraft = () => {
    setEditing(false)
    const n = Number(draft)
    if (!Number.isFinite(n)) return
    const clamped = Math.min(max, Math.max(min, n))
    const rounded = step >= 1 ? Math.round(clamped) : Math.round(clamped * 100) / 100
    onChange(rounded)
  }

  return (
    <div className={`orbit-gen-slider${isModified ? ' is-modified' : ''}`}>
      <div className="orbit-gen-slider-head">
        <span className="orbit-gen-slider-label">{label}</span>
        <div className="orbit-gen-slider-right">
          {isModified && (
            <button
              type="button"
              className="orbit-gen-reset-dot"
              title={`Reset ${label} to default`}
              aria-label={`Reset ${label}`}
              onClick={() => onChange(defaultValue)}
            >
              ↺
            </button>
          )}
          {editing ? (
            <input
              type="number"
              className="orbit-gen-num"
              min={min}
              max={max}
              step={step}
              autoFocus
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={commitDraft}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitDraft()
                else if (e.key === 'Escape') setEditing(false)
              }}
            />
          ) : (
            <button
              type="button"
              className="orbit-gen-val"
              title="Click to type an exact value"
              onClick={() => {
                setDraft(String(safeVal))
                setEditing(true)
              }}
            >
              {display}
            </button>
          )}
        </div>
      </div>
      <input
        type="range"
        className="orbit-gen-range"
        min={min}
        max={max}
        step={step}
        value={safeVal}
        style={{ '--pct': `${pct}%` } as CSSProperties}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </div>
  )
}

export function OrbitChatView({
  sessionId,
  personas,
  activePersonaId,
  allSessions,
  compact = false,
  onTurnSend,
  onBack,
  onOpenBotId,
  onOpenSession,
  onNewChat,
  onSessionUpdated,
  say,
}: {
  sessionId: string
  personas: OrbitPersona[]
  activePersonaId: string
  allSessions?: OrbitChatSession[]
  compact?: boolean
  onTurnSend?: (messages: OrbitChatMessage[], card: OrbitCard | null, personaName: string) => void
  onBack: () => void
  onOpenBotId: (botId: string) => void
  onOpenSession?: (session: OrbitChatSession) => void
  onNewChat?: (botId: string, fallback?: OrbitChatSession) => void
  onSessionUpdated: () => void
  say: (t: string) => void
}) {
  const [session, setSession] = useState<OrbitChatSession | null>(null)
  const [card, setCard] = useState<OrbitCard | null>(null)
  const [messages, setMessages] = useState<OrbitChatMessage[]>([])
  const [loading, setLoading] = useState(true)

  // Models & Composer
  const agents = useApp((s) => s.agents)
  const [models, setModels] = useState<GatewayModel[]>([])
  const [modelSearch, setModelSearch] = useState('')
  const [hasDraft, setHasDraft] = useState(false)
  const draftRef = useRef('')
  const composerRef = useRef<OrbitComposerHandle | null>(null)
  const [streaming, setStreaming] = useState(false)
  const [retryingId, setRetryingId] = useState<string | null>(null)
  const [liveMsg, setLiveMsg] = useState<{ id: string; content: string; reasoning: string } | null>(null)

  // Message editing & Settings Drawer
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null)
  const [editDraft, setEditDraft] = useState('')
  const [showSettings, setShowSettings] = useState(false)
  const [drawerTab, setDrawerTab] = useState<'rpg' | 'settings' | 'memory' | 'customize'>('settings')
  const [showPhone, setShowPhone] = useState(false)
  const [showQuickTray, setShowQuickTray] = useState<'dice' | 'gear' | null>(null)
  const [phoneToast, setPhoneToast] = useState<{ from: string; text: string } | null>(null)
  const [syncingRpgMsgId, setSyncingRpgMsgId] = useState<string | null>(null)
  const [activeIntent, setActiveIntent] = useState<OrbitRpgIntentId | null>(null)
  const [rpgSubTabHint, setRpgSubTabHint] = useState<RpgSubTab | undefined>(undefined)
  const [vnSpritesActor, setVnSpritesActor] = useState<OrbitRpgActorState | null>(null)
  const [showVnScenes, setShowVnScenes] = useState(false)
  const [showVnGallery, setShowVnGallery] = useState(false)
  const [showPromptInspector, setShowPromptInspector] = useState(false)
  const [exclusiveCoverUrl, setExclusiveCoverUrl] = useState<string | null>(null)
  const bgmAudioRef = useRef<HTMLAudioElement | null>(null)
  const bgmActiveUrlRef = useRef<string>('')
  const showPhoneRef = useRef(false)
  const sessionRef = useRef<OrbitChatSession | null>(null)
  const [showPresetMenu, setShowPresetMenu] = useState(false)
  const [showAdvSampling, setShowAdvSampling] = useState(false)
  const [showProxyModal, setShowProxyModal] = useState(false)
  const [forbiddenInput, setForbiddenInput] = useState('')
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [confirmDeleteMsgId, setConfirmDeleteMsgId] = useState<string | null>(null)
  const [branchDraft, setBranchDraft] = useState<{ msgId: string; turnNum: number; preview: string; name: string } | null>(null)
  const [branchBusy, setBranchBusy] = useState(false)
  const [renamingBranch, setRenamingBranch] = useState(false)
  const [branchRenameInput, setBranchRenameInput] = useState('')
  const [showTimelinesModal, setShowTimelinesModal] = useState(false)
  const [bookmarkDraft, setBookmarkDraft] = useState<{ msgId: string; turnNum: number; label: string } | null>(null)
  const [brokenAvatars, setBrokenAvatars] = useState<Record<string, boolean>>({})
  const [zoomAvatar, setZoomAvatar] = useState<{ url: string; label: string } | null>(null)
  const [bgDragOver, setBgDragOver] = useState(false)
  const [spriteDragSlot, setSpriteDragSlot] = useState<'bot' | 'persona' | null>(null)
  const [cutoutPreviews, setCutoutPreviews] = useState<Record<string, string>>({})
  const [cutoutBusyUrls, setCutoutBusyUrls] = useState<Record<string, boolean>>({})
  const botSpriteInputRef = useRef<HTMLInputElement>(null)
  const personaSpriteInputRef = useRef<HTMLInputElement>(null)
  const [cutoutModel, setCutoutModel] = useState<CutoutModelStatus | null>(null)
  const [cutoutDlBusy, setCutoutDlBusy] = useState(false)
  const [cutoutDlPct, setCutoutDlPct] = useState(0)
  const [summarizing, setSummarizing] = useState(false)
  const [summaryDraft, setSummaryDraft] = useState<string | null>(null)
  const [summaryTiming, setSummaryTiming] = useState<{
    totalMs: number
    ttftMs: number
    msgCount: number
    remainingCount?: number
    incremental: boolean
    upToDate?: boolean
  } | null>(null)

  const streamEndRef = useRef<HTMLDivElement>(null)
  const bgFileInputRef = useRef<HTMLInputElement>(null)
  const presetWrapRef = useRef<HTMLDivElement>(null)
  const settingsTimerRef = useRef<number | null>(null)
  const pendingSessionRef = useRef<OrbitChatSession | null>(null)

  useEffect(() => {
    let alive = true
    setLoading(true)
    setShowTimelinesModal(false)
    setBookmarkDraft(null)
    setBranchDraft(null)
    setBranchBusy(false)
    setRenamingBranch(false)
    setConfirmDeleteMsgId(null)
    setEditingMsgId(null)
    setSummaryDraft(null)
    setSummaryTiming(null)
    setLiveMsg(null)
    Promise.all([
      desk.call('orbit:session:get', sessionId) as Promise<{ session: OrbitChatSession; messages: OrbitChatMessage[] } | null>,
      desk.call('orbit:models') as Promise<GatewayModel[]>,
    ])
      .then(async ([sessData, modelList]) => {
        if (!alive) return
        setModels(Array.isArray(modelList) ? modelList : [])
        if (!sessData) return
        let loadedSession = sessData.session
        if (compact && activePersonaId && !loadedSession.personaId) {
          const forcedPersona = personas.find((p) => p.id === activePersonaId)
          if (forcedPersona) {
            loadedSession = {
              ...loadedSession,
              personaId: forcedPersona.id,
              personaName: forcedPersona.name,
              personaAvatar: forcedPersona.avatar || '',
            }
            void desk.call('orbit:session:save', loadedSession).catch(() => {})
          }
        }
        setSession(loadedSession)
        setMessages(sessData.messages || [])
        if (loadedSession.rpg?.enabled) setDrawerTab('rpg')
        setForbiddenInput((loadedSession.settings.forbiddenWords || []).join(', '))
        const bot = (await desk.call('orbit:bot', loadedSession.botId)) as OrbitCard | null
        if (alive && bot) setCard(bot)
        if (
          alive &&
          (sessData.messages || []).length === 1 &&
          sessData.messages[0].role === 'assistant' &&
          !sessData.messages[0].scriptV2
        ) {
          const arrived = (await desk.call('orbit:script:arrive', loadedSession.id).catch(() => null)) as
            | { session: OrbitChatSession; messages: OrbitChatMessage[] }
            | null
          if (alive && arrived) {
            setSession(arrived.session)
            setMessages(arrived.messages)
          }
        }
      })
      .finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [sessionId])

  useEffect(() => {
    showPhoneRef.current = showPhone
  }, [showPhone])

  useEffect(() => {
    if (!zoomAvatar) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        setZoomAvatar(null)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [zoomAvatar])

  // Track local ISNet-Anime cutout model status when RPG Customize panel is visible
  useEffect(() => {
    if (!session?.rpg?.enabled) return
    let alive = true
    void getCutoutModelStatus().then((st) => {
      if (!alive) return
      setCutoutModel(st)
      setCutoutDlBusy(st.downloading)
      setCutoutDlPct(st.progress)
    })
    const unsub = subscribeCutoutProgress((info) => {
      if (!alive) return
      setCutoutDlPct(info.progress)
      if (info.progress >= 100) {
        setCutoutDlBusy(false)
        void getCutoutModelStatus().then((st) => {
          if (alive) setCutoutModel(st)
        })
      }
    })
    return () => {
      alive = false
      unsub()
    }
  }, [session?.rpg?.enabled])

  // Fetch Orbit Exclusive Cover for Tier B VN Editorial Portrait Mat fallback
  useEffect(() => {
    const botId = session?.botId
    if (!botId || !session?.rpg?.enabled) {
      setExclusiveCoverUrl(null)
      return
    }
    let alive = true
    void (desk.call('orbit:covers:batch', [botId]) as Promise<Record<string, { url?: string; imageUrl?: string }> | null>)
      .then((map) => {
        if (!alive || !map) return
        const hit = map[botId]
        setExclusiveCoverUrl(hit?.url || hit?.imageUrl || null)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [session?.botId, session?.rpg?.enabled])

  // Opt-in Per-Mood Background Music (SoundCloud / MusicMania) with gentle fade
  useEffect(() => {
    const enabled = Boolean(session?.rpg?.enabled && session?.rpg?.enableBgm)
    const mood = session?.rpgState?.scene?.vnMood || 'calm'
    const track = session?.rpgState?.bgmTracks?.[mood]
    if (!enabled || !track?.url) {
      if (bgmAudioRef.current) {
        bgmAudioRef.current.pause()
        bgmAudioRef.current = null
        bgmActiveUrlRef.current = ''
      }
      return
    }
    if (bgmActiveUrlRef.current === track.url) return
    let alive = true
    void (desk.call('orbit:music:audio', track.url) as Promise<string | null>)
      .then((audioUrl) => {
        if (!alive || !audioUrl) return
        if (bgmAudioRef.current) bgmAudioRef.current.pause()
        const el = new Audio(audioUrl)
        el.loop = true
        el.volume = 0.22
        bgmAudioRef.current = el
        bgmActiveUrlRef.current = track.url
        void el.play().catch(() => {})
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [session?.rpg?.enabled, session?.rpg?.enableBgm, session?.rpgState?.scene?.vnMood, session?.rpgState?.bgmTracks])

  useEffect(() => () => {
    if (bgmAudioRef.current) {
      bgmAudioRef.current.pause()
      bgmAudioRef.current = null
    }
  }, [])

  useEffect(() => {
    sessionRef.current = session
  }, [session])

  useEffect(() => {
    const off = desk.on('orbit:chat', (ev: OrbitChatStreamEvent) => {
      if (!ev || ev.sessionId !== sessionId) return
      if (ev.kind === 'user_synced' && ev.message) {
        const matchId = ev.clientMsgId || ev.message.id
        setMessages((prev) =>
          prev.some((m) => m.id === matchId || m.id === ev.message!.id)
            ? prev.map((m) => (m.id === matchId || m.id === ev.message!.id ? ev.message! : m))
            : [...prev, ev.message!],
        )
      } else if (ev.kind === 'delta') {
        setStreaming(true)
        const curSess = sessionRef.current
        const cleanDeltaContent = curSess?.rpg?.enabled
          ? stripStreamingRpgTags(ev.content || '', false).visibleText
          : (ev.content || '')
        setLiveMsg({ id: ev.messageId, content: cleanDeltaContent, reasoning: ev.reasoning || '' })
      } else if (ev.kind === 'done') {
        setStreaming(false)
        setRetryingId(null)
        setLiveMsg(null)
        const prevUnread = sessionRef.current?.rpgState?.phone.unreadCount ?? 0
        const sfxOn = Boolean(sessionRef.current?.rpg?.enableSfx)
        if (ev.message) {
          if (ev.message.rpgEpisodeStart) playRpgEpisodeSfx(sfxOn)
          setMessages((prev) =>
            prev.some((m) => m.id === ev.message!.id)
              ? prev.map((m) => (m.id === ev.message!.id ? ev.message! : m))
              : [...prev, ev.message!],
          )
        }
        if (ev.session) {
          setSession(ev.session)
          const nextPhone = ev.session.rpgState?.phone
          if (nextPhone && nextPhone.unreadCount > prevUnread && !showPhoneRef.current) {
            const latestSms = nextPhone.messages[nextPhone.messages.length - 1]
            if (latestSms) {
              playRpgPhoneSfx(sfxOn)
              setPhoneToast({ from: latestSms.from, text: latestSms.text })
              window.setTimeout(() => setPhoneToast(null), 5500)
            }
          }
        } else if (ev.message?.rpgSnapshot) {
          setSession((prev) => (prev ? { ...prev, rpgState: ev.message!.rpgSnapshot } : prev))
        }
        onSessionUpdated()
      } else if (ev.kind === 'error') {
        setStreaming(false)
        setRetryingId(null)
        setLiveMsg(null)
        if (ev.error && ev.error !== 'Stopped') say(ev.error)
      }
    })
    return off
  }, [sessionId])

  useEffect(() => {
    const offProxy = desk.on('proxy:updated', () => {
      void (desk.call('orbit:models') as Promise<GatewayModel[]>)
        .then((list) => setModels(Array.isArray(list) ? list : []))
        .catch(() => {})
    })
    return offProxy
  }, [])

  useEffect(() => {
    if (session?.settings.enableAutoscroll !== false) {
      streamEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
    }
  }, [messages.length, liveMsg?.content, session?.settings.enableAutoscroll])

  const activePersona = useMemo(
    () =>
      compact
        ? personas.find((p) => p.id === activePersonaId) ??
          (session?.personaId ? personas.find((p) => p.id === session.personaId) : undefined) ??
          personas[0]
        : (session?.personaId ? personas.find((p) => p.id === session.personaId) : undefined) ??
          personas.find((p) => p.id === activePersonaId) ??
          personas[0],
    [compact, personas, session?.personaId, activePersonaId],
  )

  const persist = async (nextSession: OrbitChatSession, nextMsgs?: OrbitChatMessage[]) => {
    setSession(nextSession)
    if (nextMsgs) setMessages(nextMsgs)
    const saved = (await desk.call('orbit:session:save', nextSession, nextMsgs)) as OrbitChatSession
    setSession(saved)
    onSessionUpdated()
  }

  const updateSettings = async (patch: Partial<OrbitChatSettings>, opts?: { debounce?: boolean }) => {
    if (!session) return
    const next: OrbitChatSession = {
      ...session,
      settings: { ...DEFAULT_ORBIT_CHAT_SETTINGS, ...session.settings, ...patch },
    }
    if (opts?.debounce) {
      setSession(next)
      pendingSessionRef.current = next
      if (settingsTimerRef.current !== null) window.clearTimeout(settingsTimerRef.current)
      settingsTimerRef.current = window.setTimeout(() => {
        settingsTimerRef.current = null
        const pending = pendingSessionRef.current
        pendingSessionRef.current = null
        if (pending) {
          void persist(pending)
        }
      }, 320)
      return
    }
    if (settingsTimerRef.current !== null) {
      window.clearTimeout(settingsTimerRef.current)
      settingsTimerRef.current = null
    }
    pendingSessionRef.current = null
    await persist(next)
  }

  useEffect(() => {
    return () => {
      if (settingsTimerRef.current !== null) {
        window.clearTimeout(settingsTimerRef.current)
        settingsTimerRef.current = null
      }
      const pending = pendingSessionRef.current
      pendingSessionRef.current = null
      if (pending) {
        void desk.call('orbit:session:save', pending).catch(() => {})
      }
    }
  }, [sessionId])

  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (showPresetMenu && presetWrapRef.current && !presetWrapRef.current.contains(e.target as Node)) {
        setShowPresetMenu(false)
      }
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (showPresetMenu) {
        setShowPresetMenu(false)
      } else if (confirmDeleteMsgId) {
        setConfirmDeleteMsgId(null)
      } else if (editingMsgId) {
        setEditingMsgId(null)
      } else if (showSettings) {
        setShowSettings(false)
      }
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [showPresetMenu, confirmDeleteMsgId, editingMsgId, showSettings])

  const handleBgImageFile = async (file: File | undefined) => {
    if (!file || !file.type.startsWith('image/')) {
      say('Please select an image file.')
      return
    }
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result || ''))
        reader.onerror = () => reject(new Error('Failed to read image'))
        reader.readAsDataURL(file)
      })
      if (!dataUrl) return
      // Keep animated GIFs intact when reasonable; downscale large static images so session JSON stays lean.
      if (file.type === 'image/gif' && file.size <= 4 * 1024 * 1024) {
        await updateSettings({ customBg: dataUrl })
        return
      }
      const compressed = await new Promise<string>((resolve) => {
        const img = new Image()
        img.onload = () => {
          const maxEdge = 1600
          const scale = Math.min(1, maxEdge / Math.max(img.width, img.height))
          if (scale >= 1 && file.size <= 600 * 1024) {
            resolve(dataUrl)
            return
          }
          const canvas = document.createElement('canvas')
          canvas.width = Math.max(1, Math.round(img.width * scale))
          canvas.height = Math.max(1, Math.round(img.height * scale))
          const ctx = canvas.getContext('2d')
          if (!ctx) { resolve(dataUrl); return }
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
          resolve(canvas.toDataURL('image/webp', 0.86) || dataUrl)
        }
        img.onerror = () => resolve(dataUrl)
        img.src = dataUrl
      })
      await updateSettings({ customBg: compressed })
    } catch {
      say('Could not load background image.')
    }
  }

  const sendCustomTurn = async (rawText: string, intentOverride?: OrbitRpgIntentId | null, pickedChoice?: string | null) => {
    if (!session || streaming) return
    const text = rawText.trim()
    const usedIntent = intentOverride !== undefined ? intentOverride : activeIntent
    if (usedIntent) setActiveIntent(null)

    if (text) {
      const userMsg: OrbitChatMessage = {
        id: `msg_${Date.now().toString(36)}_u`,
        role: 'user',
        author: activePersona?.name || 'User',
        avatar: activePersona?.avatar || '',
        content: text,
        ...(usedIntent ? { intent: usedIntent } : {}),
        ...(pickedChoice ? { pickedChoice } : {}),
        timestamp: Date.now(),
      }
      const nextMsgs = [...messages, userMsg]
      setMessages(nextMsgs)
      onTurnSend?.(nextMsgs, card, activePersona?.name || session.personaName || 'User')
      setStreaming(true)
      setLiveMsg({ id: 'pending', content: '', reasoning: '' })
      try {
        await desk.call('orbit:chat:send', session.id, text, session.settings.model || models[0]?.id || undefined, userMsg.id, usedIntent || undefined, pickedChoice || undefined)
      } catch (e) {
        setStreaming(false)
        setLiveMsg(null)
        say(e instanceof Error ? e.message : 'Generation failed')
      }
      return
    }

    // Empty Enter in VN Stage => Continue the scene seamlessly
    setStreaming(true)
    setLiveMsg({ id: 'pending', content: '', reasoning: '' })
    try {
      await desk.call('orbit:chat:send', session.id, '', session.settings.model || models[0]?.id || undefined, undefined, usedIntent || undefined)
    } catch (e) {
      setStreaming(false)
      setLiveMsg(null)
      say(e instanceof Error ? e.message : 'Generation failed')
    }
  }

  const handleSend = async (explicitText?: string) => {
    if (!session || streaming) return
    const text = (explicitText !== undefined ? explicitText : draftRef.current).trim()
    if (!text && !(session.rpg?.enabled && (session.rpg.presentation ?? 'stage') === 'stage')) return
    if (explicitText === undefined) {
      draftRef.current = ''
      setHasDraft(false)
      composerRef.current?.clear()
    }
    setShowQuickTray(null)
    await sendCustomTurn(text)
  }

  const handleHasDraftChange = useCallback((next: boolean) => {
    setHasDraft(next)
  }, [])

  const handleSwitchPersona = useCallback(async (persona: OrbitPersona) => {
    const cur = sessionRef.current
    if (!cur || persona.id === cur.personaId) return
    const next: OrbitChatSession = {
      ...cur,
      personaId: persona.id,
      personaName: persona.name,
      personaAvatar: persona.avatar || '',
    }
    try {
      await persist(next)
      say(`Switched persona to ${persona.name}`)
    } catch (e) {
      say(e instanceof Error ? e.message : 'Failed to switch persona')
    }
  }, [say])

  const renderVnMessageProse = useCallback(
    (txt: string) => <OrbitRpProse text={txt} stripImages={true} />,
    [],
  )

  const handleRegenerate = async () => {
    if (!session || streaming) return
    const last = messages[messages.length - 1]
    const targetId = messages.length > 1 && last?.role === 'assistant' ? last.id : null
    setRetryingId(targetId)
    setStreaming(true)
    setLiveMsg({ id: targetId || 'pending', content: '', reasoning: '' })
    try {
      await desk.call('orbit:chat:regenerate', session.id, session.settings.model || models[0]?.id || undefined)
    } catch (e) {
      setStreaming(false)
      setRetryingId(null)
      setLiveMsg(null)
      say(e instanceof Error ? e.message : 'Regenerate failed')
    }
  }

  const handleStop = () => {
    if (!session) return
    void desk.call('orbit:chat:stop', session.id)
    setStreaming(false)
    setRetryingId(null)
  }

  const invalidateSummaryIfAffected = (sess: OrbitChatSession, mutatedMsgId: string): OrbitChatSession => {
    const markerId = sess.settings?.lastSummarizedMsgId
    if (!markerId) return sess
    const markerIdx = messages.findIndex((m) => m.id === markerId)
    const mutatedIdx = messages.findIndex((m) => m.id === mutatedMsgId)
    if (markerIdx < 0 || (mutatedIdx >= 0 && mutatedIdx <= markerIdx)) {
      return {
        ...sess,
        settings: {
          ...DEFAULT_ORBIT_CHAT_SETTINGS,
          ...sess.settings,
          lastSummarizedMsgId: '',
          lastSummarizedHash: '',
        },
      }
    }
    return sess
  }

  const handleSwitchSwipe = async (msgId: string, delta: number) => {
    if (!session || streaming) return
    const next = messages.map((m) => {
      if (m.id !== msgId) return m
      const idx = resolveActiveSwipeIdx(m)
      return switchMessageSwipe(m, idx + delta)
    })
    const withRpg: OrbitChatSession = session.rpg?.enabled
      ? { ...session, rpgState: resolveHeadRpgState(next, session.rpgState) ?? session.rpgState }
      : session
    await persist(invalidateSummaryIfAffected(withRpg, msgId), next)
  }

  const handleSwitchGreeting = async (delta: number) => {
    if (!session || !card || card.greetings.length <= 1 || messages.length > 1) return
    const nextIdx = Math.max(0, Math.min(card.greetings.length - 1, session.greetingIdx + delta))
    if (nextIdx === session.greetingIdx) return
    const rawText = card.greetings[nextIdx]?.text || ''
    const nextFirst: OrbitChatMessage = {
      ...(messages[0] ?? { id: `msg_${Date.now()}`, role: 'assistant', author: session.botName, timestamp: Date.now() }),
      content: replaceMacros(
        rawText,
        card.chatName || card.name,
        activePersona?.name || session.personaName || 'User',
        activePersona?.pronouns,
      ),
    }
    await persist({ ...session, greetingIdx: nextIdx }, [nextFirst])
  }

  const handleSaveEdit = async (msgId: string) => {
    if (!session) return
    const next = messages.map((m) => (m.id === msgId ? editActiveMessageSwipe(m, editDraft) : m))
    setEditingMsgId(null)
    await persist(invalidateSummaryIfAffected(session, msgId), next)
    say('Message updated')
  }

  const handleDeleteMsg = async (msgId: string) => {
    if (!session || streaming) return
    const { next } = deleteMessagesFrom(messages, msgId)
    const keptIds = new Set(next.map((m) => m.id))
    const nextBookmarks = Array.isArray(session.bookmarks)
      ? session.bookmarks.filter((b) => keptIds.has(b.msgId))
      : undefined
    const withRpg: OrbitChatSession = {
      ...session,
      ...(session.rpg?.enabled
        ? { rpgState: resolveHeadRpgState(next, session.rpgState) ?? session.rpgState }
        : {}),
      ...(nextBookmarks ? { bookmarks: nextBookmarks } : {}),
    }
    await persist(invalidateSummaryIfAffected(withRpg, msgId), next)
  }

  const bookmarks = useMemo(() => (Array.isArray(session?.bookmarks) ? session!.bookmarks! : []), [session?.bookmarks])
  const bookmarkByMsgId = useMemo(() => {
    const map = new Map<string, OrbitChatBookmark>()
    for (const b of bookmarks) map.set(b.msgId, b)
    return map
  }, [bookmarks])

  const saveBookmarks = async (nextBookmarks: OrbitChatBookmark[], toastMsg: string) => {
    if (!session) return
    const nextSession: OrbitChatSession = { ...session, bookmarks: nextBookmarks }
    setSession(nextSession)
    await desk.call('orbit:session:save', nextSession)
    onSessionUpdated()
    say(toastMsg)
  }

  const handleSaveBookmarkDraft = async () => {
    if (!session || !bookmarkDraft) return
    const label = bookmarkDraft.label.trim().slice(0, 64) || `Scene · Turn ${bookmarkDraft.turnNum}`
    const existing = bookmarkByMsgId.get(bookmarkDraft.msgId)
    const nextBookmarks = existing
      ? bookmarks.map((b) => (b.msgId === bookmarkDraft.msgId ? { ...b, label } : b))
      : [
          ...bookmarks,
          { id: `bm_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`, msgId: bookmarkDraft.msgId, label, createdAt: Date.now() },
        ]
    setBookmarkDraft(null)
    await saveBookmarks(nextBookmarks, existing ? 'Bookmark updated' : 'Scene bookmarked')
  }

  const handleRemoveBookmark = async (msgId: string) => {
    if (!session) return
    await saveBookmarks(bookmarks.filter((b) => b.msgId !== msgId), 'Bookmark removed')
  }

  const timelineFamily = useMemo(() => {
    if (!session) return { root: null as OrbitChatSession | null, timelines: [] as OrbitChatSession[] }
    const pool = Array.isArray(allSessions) ? allSessions : [session]
    const res = resolveOrbitTimelineFamily(session, pool)
    return { root: res.root, timelines: res.timelines }
  }, [session, allSessions])

  const openBranchModal = (msg: OrbitChatMessage) => {
    const idx = messages.findIndex((m) => m.id === msg.id)
    const turnNum = idx >= 0 ? idx + 1 : messages.length
    const clean = stripOrbitEmbeddedImages(msg.content || '').replace(/\s+/g, ' ').trim()
    setBranchDraft({
      msgId: msg.id,
      turnNum,
      preview: clean.slice(0, 220) || msg.author,
      name: `Branch · Turn ${turnNum}`,
    })
  }

  const handleConfirmBranch = async () => {
    if (!session || !branchDraft || branchBusy) return
    setBranchBusy(true)
    try {
      const res = (await desk.call(
        'orbit:session:branch',
        session.id,
        branchDraft.msgId,
        branchDraft.name.trim() || undefined,
      )) as { ok: boolean; session?: OrbitChatSession; error?: string }
      if (!res?.ok || !res.session) {
        say(res?.error || 'Could not create branch.')
        return
      }
      setBranchDraft(null)
      onSessionUpdated()
      if (onOpenSession) {
        onOpenSession(res.session)
        say(`Switched to "${res.session.branchName || 'branch'}"`)
      } else {
        say(`Saved branch "${res.session.branchName || 'branch'}" locally`)
      }
    } catch (err) {
      say(err instanceof Error ? err.message : 'Could not create branch.')
    } finally {
      setBranchBusy(false)
    }
  }

  const handleSaveBranchRename = async () => {
    if (!session) return
    const nextName = branchRenameInput.trim().slice(0, 80)
    setRenamingBranch(false)
    if (!nextName || nextName === (session.branchName || '')) return
    const nextSession: OrbitChatSession = { ...session, branchName: nextName, updatedAt: Date.now() }
    setSession(nextSession)
    await desk.call('orbit:session:save', nextSession)
    onSessionUpdated()
    say('Timeline renamed')
  }

  const isRpg = Boolean(session?.rpg?.enabled)
  const rpgConfig = session?.rpg
  const rpgState: OrbitRpgState | null = useMemo(() => {
    if (!session?.rpg?.enabled) return null
    return (
      session.rpgState ??
      resolveHeadRpgState(messages, null) ??
      createInitialRpgState(session.botName, activePersona?.name || session.personaName || 'User', session.rpg)
    )
  }, [session, messages, activePersona?.name])

  const pondWeatherOverride = useMemo<'calm' | 'rain' | 'petals' | null>(() => {
    if (!isRpg || !rpgConfig?.syncWeatherToPond || !rpgState) return null
    const w = rpgState.scene.weather
    if (w === 'rain' || w === 'storm') return 'rain'
    if (w === 'petals') return 'petals'
    return null
  }, [isRpg, rpgConfig?.syncWeatherToPond, rpgState?.scene.weather])

  const handleUpdateRpgConfig = async (patch: Partial<OrbitRpgConfig>) => {
    if (!session?.rpg) return
    const nextSess: OrbitChatSession = {
      ...session,
      rpg: { ...session.rpg, ...patch },
    }
    await persist(nextSess)
  }

  const handleUpdateRpgState = async (nextState: OrbitRpgState) => {
    if (!session) return
    // Sync manual edits onto the head assistant message's active swipe snapshot so swipes/reloads stay consistent
    let nextMsgs: OrbitChatMessage[] | undefined
    const lastBotIdx = (() => {
      for (let i = messages.length - 1; i >= 0; i--) {
        if (messages[i].role === 'assistant') return i
      }
      return -1
    })()
    if (lastBotIdx >= 0) {
      nextMsgs = messages.map((m, idx) => {
        if (idx !== lastBotIdx) return m
        const swIdx = resolveActiveSwipeIdx(m)
        const swipes = Array.isArray(m.swipes) && m.swipes.length > 0
          ? m.swipes.map((sw, sIdx) => (sIdx === swIdx ? { ...sw, rpgSnapshot: nextState } : sw))
          : m.swipes
        return { ...m, rpgSnapshot: nextState, swipes }
      })
    }
    await persist({ ...session, rpgState: nextState }, nextMsgs)
  }

  const handleRollPendingCheck = async (msgId: string, check: OrbitRpgPendingCheck) => {
    if (!session || !rpgState || streaming) return
    playRpgDiceSfx(session.rpg?.enableSfx)
    const rolled = rollD20Check(check.stat, check.dc, check.modifier ?? 0, check.reason, check.actor, check.id)
    const nextState = cloneRpgState(rpgState)
    nextState.pendingCheck = null
    const nextMsgs = messages.map((m) => {
      if (m.id !== msgId) return m
      const swIdx = resolveActiveSwipeIdx(m)
      const swipes = Array.isArray(m.swipes) && m.swipes.length > 0
        ? m.swipes.map((sw, sIdx) => (sIdx === swIdx ? { ...sw, rpgCheck: rolled, rpgSnapshot: nextState } : sw))
        : m.swipes
      return { ...m, rpgCheck: rolled, rpgSnapshot: nextState, swipes }
    })
    await persist({ ...session, rpgState: nextState }, nextMsgs)
    await sendCustomTurn(formatRollSystemTurn(rolled))
  }

  const handleManualRoll = async (stat: string, dc: number, mod: number, reason: string) => {
    if (!session || streaming) return
    playRpgDiceSfx(session.rpg?.enableSfx)
    const rolled = rollD20Check(stat, dc, mod, reason, activePersona?.name || session.personaName)
    setShowQuickTray(null)
    await sendCustomTurn(formatRollSystemTurn(rolled))
  }

  const handleSyncRpgTurn = async (msgId: string) => {
    if (!session || syncingRpgMsgId || streaming) return
    setSyncingRpgMsgId(msgId)
    try {
      const res = (await desk.call('orbit:rpg:syncTurn', session.id, msgId)) as {
        ok: boolean
        session?: OrbitChatSession
        message?: OrbitChatMessage
        deltas?: string[]
        error?: string
      }
      if (!res?.ok) {
        say(res?.error || 'Could not extract RPG state for this turn')
        return
      }
      if (res.message) {
        setMessages((prev) => prev.map((m) => (m.id === res.message!.id ? res.message! : m)))
      }
      if (res.session) setSession(res.session)
      say(res.deltas?.length ? `RPG synced · ${res.deltas.join(' · ')}` : 'RPG state synced')
    } catch (e) {
      say(e instanceof Error ? e.message : 'RPG sync failed')
    } finally {
      setSyncingRpgMsgId(null)
    }
  }

  const handleExportRpgCampaign = () => {
    if (!session) return
    const payload = JSON.stringify({ format: 'sunless-rpg-v1', session, messages, card }, null, 2)
    const blob = new Blob([payload], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `sunless_rpg_${session.botName.replace(/[^a-z0-9-_]+/gi, '_')}_${Date.now()}.json`
    a.click()
    URL.revokeObjectURL(url)
    say('RPG campaign exported')
  }

  useEffect(() => {
    if (!sessionId) return
    return desk.on('orbit:chat:summary', (raw: unknown) => {
      const ev = raw as { sessionId?: string; kind?: string; content?: string } | null
      if (!ev || ev.sessionId !== sessionId) return
      if (ev.kind === 'delta' && typeof ev.content === 'string') {
        setSummaryDraft(ev.content)
      }
    })
  }, [sessionId])

  const handleAutoSummary = async () => {
    if (!session || summarizing) return
    if (!messages.length) {
      say('No messages to summarize yet.')
      return
    }
    setSummarizing(true)
    setSummaryDraft('')
    try {
      const res = (await desk.call(
        'orbit:chat:summarize',
        session.id,
        session.settings.model || undefined,
        session.settings.summaryPreset || 'fast',
      )) as {
        ok: boolean
        summary?: string
        lastMsgId?: string
        lastMsgHash?: string
        remainingCount?: number
        upToDate?: boolean
        error?: string
        timing?: { totalMs: number; ttftMs: number; msgCount: number; remainingCount?: number; incremental: boolean }
      }
      if (!res?.ok || !res.summary) {
        setSummaryDraft(null)
        say(res?.error || 'Auto summary failed.')
        return
      }
      setSummaryDraft(null)
      if (res.timing) {
        setSummaryTiming({ ...res.timing, upToDate: res.upToDate })
      }
      if (res.upToDate) {
        say('Memory summary is already up to date.')
        return
      }
      // Update local state & unlock button immediately; persist/sync upstream in the background.
      const patch: Partial<OrbitChatSettings> = {
        memorySummary: res.summary,
        ...(res.lastMsgId ? { lastSummarizedMsgId: res.lastMsgId } : {}),
        ...(res.lastMsgHash !== undefined ? { lastSummarizedHash: res.lastMsgHash } : {}),
      }
      setSession((prev) =>
        prev
          ? { ...prev, settings: { ...DEFAULT_ORBIT_CHAT_SETTINGS, ...prev.settings, ...patch } }
          : prev,
      )
      setSummarizing(false)
      void updateSettings(patch)
      const left = res.remainingCount ?? res.timing?.remainingCount ?? 0
      say(left > 0 ? `Chat memory updated (${left} messages left — run again to continue).` : 'Chat memory updated.')
    } catch (err) {
      setSummaryDraft(null)
      say(err instanceof Error ? err.message : 'Auto summary failed.')
    } finally {
      setSummarizing(false)
    }
  }

  const handleExportChat = () => {
    if (!session) return
    const payload = JSON.stringify({ session, messages }, null, 2)
    const blob = new Blob([payload], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `orbit_${session.botName.replace(/[^a-z0-9-_]+/gi, '_')}_${Date.now()}.json`
    a.click()
    URL.revokeObjectURL(url)
    say('Chat log exported')
  }

  const { agentModelsMap, familyEntries, customProxyModels } = useMemo(() => {
    const byAgent = new Map<string, { ownedBy: string; ids: string[] }>()
    const proxies: GatewayModel[] = []
    for (const m of models) {
      if (m.owned_by === 'proxy' || m.id.startsWith('custom/')) {
        proxies.push(m)
        continue
      }
      const agentId = ownedByToAgentId(m.owned_by)
      let bucket = byAgent.get(agentId)
      if (!bucket) {
        bucket = { ownedBy: m.owned_by, ids: [] }
        byAgent.set(agentId, bucket)
      }
      bucket.ids.push(m.id)
    }
    const entries: { agentId: string; ownedBy: string; providerLabel: string; family: ModelFamily }[] = []
    for (const [agentId, bucket] of byAgent) {
      const fams = buildAgentModelFamilies(bucket.ids)
      const providerLabel = ownedByLabel(bucket.ownedBy, agentId)
      for (const family of fams) {
        entries.push({ agentId, ownedBy: bucket.ownedBy, providerLabel, family })
      }
    }
    const idMap = new Map<string, string[]>()
    for (const [agentId, bucket] of byAgent) idMap.set(agentId, bucket.ids)
    return { agentModelsMap: idMap, familyEntries: entries, customProxyModels: proxies }
  }, [models])

  if (loading && !session) {
    return (
      <div className="orbit-chat-studio">
        <KoiPond className="orbit-chat-koi" />
        <div className="orbit-chat-scrim" />
        <div className="orbit-chat-center">
          <Loader size={18} />
          <span className="quiet" style={{ fontSize: 13 }}>Opening Orbit RP Studio…</span>
        </div>
      </div>
    )
  }

  if (!session) {
    return (
      <div className="orbit-chat-studio">
        <KoiPond className="orbit-chat-koi" />
        <div className="orbit-chat-scrim" />
        <div className="orbit-chat-center">
          <b>Conversation not found</b>
          <button type="button" className="btn quiet" onClick={onBack}><IconBack /> Back</button>
        </div>
      </div>
    )
  }

  const settings = { ...DEFAULT_ORBIT_CHAT_SETTINGS, ...session.settings }

  const activeRawModel = settings.model || models[0]?.id || ''
  const activeGatewayEntry = models.find((m) => m.id === activeRawModel) ?? models[0]
  const isCustomProxyActive = Boolean(
    activeRawModel.startsWith('custom/') || activeGatewayEntry?.owned_by === 'proxy',
  )
  const activeProxyEntry = isCustomProxyActive
    ? customProxyModels.find((m) => m.id === activeRawModel) ?? null
    : null
  const activeAgentId = activeGatewayEntry
    ? ownedByToAgentId(activeGatewayEntry.owned_by)
    : ownedByToAgentId(activeRawModel.startsWith('gpt-') ? 'codex' : '')
  const activeAgentLiveIds = agentModelsMap.get(activeAgentId) ?? []
  const thinkingState = getAgentThinkingState(activeRawModel, undefined, activeAgentLiveIds)
  const activeAgentInfo =
    agents.find((a) => a.id === activeAgentId) ??
    ({ id: activeAgentId, short: ownedByLabel(activeGatewayEntry?.owned_by ?? '', activeAgentId), mark: brandMarkForProvider(activeAgentId, activeGatewayEntry?.owned_by) } as AgentInfo)
  const activeBrandMark = isCustomProxyActive
    ? brandMarkForProvider('custom-proxy', activeProxyEntry?.model || activeProxyEntry?.name || 'proxy')
    : (activeAgentInfo.mark || brandMarkForProvider(activeAgentId, activeGatewayEntry?.owned_by))
  const activeDisplayName = isCustomProxyActive
    ? (activeProxyEntry?.name || activeProxyEntry?.model || 'Custom Proxy')
    : (thinkingState.family?.title || (activeRawModel ? baseModelName(activeRawModel) : 'Select Model'))
  const selectedBaseId = activeRawModel ? extractEffortKey(activeRawModel).baseId.toLowerCase() : ''
  const adjustableThinking = !isCustomProxyActive && Boolean(thinkingState.family && thinkingState.family.options.length > 1 && thinkingState.activeIndex >= 0)
  const activeThinkOpt = adjustableThinking && thinkingState.family
    ? thinkingState.family.options[thinkingState.activeIndex]
    : null

  const filteredProxies = customProxyModels.filter((p) => {
    const q = modelSearch.trim().toLowerCase()
    if (!q) return true
    return (
      (p.name || '').toLowerCase().includes(q) ||
      (p.model || '').toLowerCase().includes(q) ||
      'proxy'.includes(q)
    )
  })
  const filteredFamilies = familyEntries.filter((e) => {
    const q = modelSearch.trim().toLowerCase()
    if (!q) return true
    return (
      e.family.title.toLowerCase().includes(q) ||
      e.family.baseId.toLowerCase().includes(q) ||
      e.providerLabel.toLowerCase().includes(q)
    )
  })
  const greetingCount = card?.greetings?.length ?? 0

  const drawerTabs = isRpg
    ? (['rpg', 'settings', 'memory', 'customize'] as const)
    : (['settings', 'memory', 'customize'] as const)
  const effectiveDrawerTab = isRpg ? drawerTab : (drawerTab === 'rpg' ? 'settings' : drawerTab)

  const studioPanelContent = (
    <>
      <div className="orbit-drawer-tabs" role="tablist" aria-label="RP Studio sections">
        {drawerTabs.map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={effectiveDrawerTab === t}
            className={`orbit-drawer-tab${effectiveDrawerTab === t ? ' on' : ''}`}
            onClick={() => {
              setDrawerTab(t)
              setShowPresetMenu(false)
            }}
          >
            {t === 'rpg' ? 'RPG' : t === 'settings' ? 'Settings' : t === 'memory' ? 'Memory' : 'Customize'}
          </button>
        ))}
      </div>

      {effectiveDrawerTab === 'rpg' && isRpg && rpgConfig && rpgState && (
        <OrbitRpgDrawer
          config={rpgConfig}
          state={rpgState}
          initialTab={rpgSubTabHint}
          models={models.map((m) => ({ id: m.id, label: m.name || m.id }))}
          onUpdateConfig={(patch) => void handleUpdateRpgConfig(patch)}
          onUpdateState={(next) => void handleUpdateRpgState(next)}
          onUseAbility={(name, cost) => {
            setShowSettings(false)
            void sendCustomTurn(`*I invoke ${name} (${cost}).*`)
          }}
          onUseItem={(name) => {
            setShowSettings(false)
            void sendCustomTurn(`*I use ${name} from my inventory.*`)
          }}
          onSendActionCue={(cue) => {
            setShowSettings(false)
            void sendCustomTurn(cue)
          }}
          onManualRoll={(stat, dc, mod, reason) => {
            setShowSettings(false)
            void handleManualRoll(stat, dc, mod, reason)
          }}
          onExportCampaign={handleExportRpgCampaign}
          onOpenSprites={(actor) => setVnSpritesActor(actor)}
          onOpenScenes={() => setShowVnScenes(true)}
          onOpenGallery={() => setShowVnGallery(true)}
          onOpenPromptInspector={() => setShowPromptInspector(true)}
        />
      )}

      {effectiveDrawerTab === 'settings' && (
        <>
          <div className="orbit-drawer-section">
            <div className="orbit-surface-head" style={{ marginBottom: 8 }}>
              <h3>Prompt</h3>
              <div className="row" style={{ gap: 8 }}>
                <button
                  type="button"
                  className="ghostbtn mono"
                  title="Save prompt preset, custom prompt, prefill, forbidden words, and web search for all new chats"
                  onClick={() => {
                    try {
                      const clean = sanitizeOrbitPromptDefaultsPatch({
                        globalPromptPreset: settings.globalPromptPreset,
                        customSystemPrompt: settings.customSystemPrompt,
                        prefill: settings.prefill,
                        forbiddenWords: forbiddenInput.split(',').map((s) => s.trim()).filter(Boolean),
                        webSearch: settings.webSearch,
                      })
                      localStorage.setItem(ORBIT_RP_DEFAULTS_KEY, JSON.stringify(clean))
                      say('Saved prompt defaults for new chats')
                    } catch {
                      say('Could not save prompt defaults')
                    }
                  }}
                >
                  Set default
                </button>
                <button
                  type="button"
                  className="ghostbtn mono"
                  title="Save as default and apply prompt, prefill, forbidden words, and web search to all existing chats"
                  onClick={async () => {
                    try {
                      const clean = sanitizeOrbitPromptDefaultsPatch({
                        globalPromptPreset: settings.globalPromptPreset,
                        customSystemPrompt: settings.customSystemPrompt,
                        prefill: settings.prefill,
                        forbiddenWords: forbiddenInput.split(',').map((s) => s.trim()).filter(Boolean),
                        webSearch: settings.webSearch,
                      })
                      localStorage.setItem(ORBIT_RP_DEFAULTS_KEY, JSON.stringify(clean))
                      const res = (await desk.call('orbit:sessions:applyDefaults', clean)) as { ok: boolean; updated?: number }
                      onSessionUpdated()
                      say(`Applied prompt settings to ${res?.updated ?? 0} chats`)
                    } catch {
                      say('Could not apply prompt defaults to all chats')
                    }
                  }}
                >
                  Apply to all
                </button>
              </div>
            </div>
            <div className="orbit-field">
              <span>Global Prompt Preset</span>
              <div style={{ position: 'relative' }} ref={presetWrapRef}>
                <button
                  type="button"
                  className="orbit-input orbit-model-trigger"
                  onClick={() => setShowPresetMenu((v) => !v)}
                >
                  <span className="grow" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textAlign: 'left', fontSize: 12.5 }}>
                    {settings.globalPromptPreset === 'Ultimate'
                      ? 'Ultimate RP Protocol (Literary)'
                      : settings.globalPromptPreset === 'Standard'
                        ? 'Standard RP Protocol'
                        : 'Custom System Prompt'}
                  </span>
                  <span style={{ opacity: 0.6, fontSize: 10 }}>▾</span>
                </button>

                {showPresetMenu && (
                  <div className="orbit-model-popover">
                    <div className="orbit-model-list">
                      {([
                        { id: 'Ultimate', label: 'Ultimate RP Protocol (Literary)' },
                        { id: 'Standard', label: 'Standard RP Protocol' },
                        { id: 'Custom', label: 'Custom System Prompt' },
                      ] as const).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          className={`orbit-model-opt${settings.globalPromptPreset === opt.id ? ' on' : ''}`}
                          onClick={() => {
                            void updateSettings({ globalPromptPreset: opt.id as OrbitGlobalPromptPreset })
                            setShowPresetMenu(false)
                          }}
                        >
                          <span className="grow" style={{ fontFamily: 'var(--sans)' }}>{opt.label}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>

            <label className="orbit-field">
              <span style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <span>{settings.globalPromptPreset === 'Custom' ? 'Custom System Directives' : 'System Directives'}</span>
                {settings.globalPromptPreset !== 'Custom' && (
                  <span className="mono" style={{ fontSize: 9.5, opacity: 0.45, letterSpacing: '0.06em', textTransform: 'uppercase' }}>
                    Edit to fork
                  </span>
                )}
              </span>
              <textarea
                className="orbit-textarea"
                style={{ minHeight: 140 }}
                value={
                  settings.globalPromptPreset === 'Custom'
                    ? settings.customSystemPrompt || ''
                    : getOrbitPresetPrompt(settings.globalPromptPreset)
                }
                onChange={(e) => {
                  const nextVal = e.target.value
                  if (settings.globalPromptPreset === 'Custom') {
                    void updateSettings({ customSystemPrompt: nextVal }, { debounce: true })
                  } else {
                    void updateSettings({ globalPromptPreset: 'Custom', customSystemPrompt: nextVal })
                  }
                }}
                placeholder="Write custom system instructions ({{char}} and {{user}} supported)…"
              />
            </label>

            <label className="orbit-field">
              <span>Assistant Prefill</span>
              <input
                className="orbit-input"
                value={settings.prefill}
                onChange={(e) => void updateSettings({ prefill: e.target.value }, { debounce: true })}
                placeholder="Optional starting phrase for bot replies"
              />
            </label>

            <label className="orbit-field">
              <span>Forbidden Words (comma separated)</span>
              <input
                className="orbit-input"
                value={forbiddenInput}
                onChange={(e) => {
                  setForbiddenInput(e.target.value)
                  const list = e.target.value.split(',').map((s) => s.trim()).filter(Boolean)
                  void updateSettings({ forbiddenWords: list }, { debounce: true })
                }}
                placeholder="e.g. smirk, ozone, shiver"
              />
            </label>

            <div className="orbit-field" style={{ display: 'flex', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
              <div style={{ minWidth: 0 }}>
                <span style={{ display: 'block' }}>Web Search</span>
                <small style={{ fontFamily: 'var(--mono)', fontSize: 10, color: 'rgba(244,244,245,0.48)' }}>
                  {isKimiModelId(activeRawModel)
                    ? 'Active for Kimi (appends -search)'
                    : 'Kimi models only — inactive on this provider'}
                </small>
              </div>
              <button
                type="button"
                className={`ghostbtn mono${settings.webSearch ? ' is-on' : ''}`}
                disabled={!isKimiModelId(activeRawModel) && !settings.webSearch}
                onClick={() => void updateSettings({ webSearch: !settings.webSearch })}
                style={settings.webSearch ? { borderColor: 'rgba(244,244,245,0.44)', color: '#f4f4f5' } : undefined}
              >
                {settings.webSearch ? 'ON' : 'OFF'}
              </button>
            </div>
          </div>

          <div className="orbit-drawer-section orbit-gen-section">
            <div className="orbit-surface-head">
              <div className="row" style={{ gap: 6, alignItems: 'center' }}>
                <h3>Generation</h3>
                {isCustomProxyActive && (
                  <span className="orbit-gen-live-tag" title="Sampling sliders are sent directly to your active custom proxy">
                    LIVE
                  </span>
                )}
              </div>
              <div className="row" style={{ gap: 8 }}>
                <button
                  type="button"
                  className="ghostbtn mono"
                  title="Use these values for every new RP chat"
                  onClick={() => {
                    try {
                      const clean = sanitizeOrbitGenerationPatch(settings)
                      const cleanPrompt = sanitizeOrbitPromptDefaultsPatch({
                        globalPromptPreset: settings.globalPromptPreset,
                        customSystemPrompt: settings.customSystemPrompt,
                        prefill: settings.prefill,
                        forbiddenWords: forbiddenInput.split(',').map((s) => s.trim()).filter(Boolean),
                        webSearch: settings.webSearch,
                      })
                      localStorage.setItem(ORBIT_SAMPLING_DEFAULTS_KEY, JSON.stringify(clean))
                      localStorage.setItem(ORBIT_RP_DEFAULTS_KEY, JSON.stringify(cleanPrompt))
                      say('Saved sampling & prompt defaults for new chats')
                    } catch {
                      say('Could not save defaults')
                    }
                  }}
                >
                  Set default
                </button>
                <button
                  type="button"
                  className="ghostbtn mono"
                  onClick={() =>
                    void updateSettings({
                      contextSize: DEFAULT_ORBIT_CHAT_SETTINGS.contextSize,
                      maxTokens: DEFAULT_ORBIT_CHAT_SETTINGS.maxTokens,
                      temperature: DEFAULT_ORBIT_CHAT_SETTINGS.temperature,
                      topP: DEFAULT_ORBIT_CHAT_SETTINGS.topP,
                      topK: DEFAULT_ORBIT_CHAT_SETTINGS.topK,
                      minP: DEFAULT_ORBIT_CHAT_SETTINGS.minP,
                      repPenalty: DEFAULT_ORBIT_CHAT_SETTINGS.repPenalty,
                      freqPenalty: DEFAULT_ORBIT_CHAT_SETTINGS.freqPenalty,
                      presPenalty: DEFAULT_ORBIT_CHAT_SETTINGS.presPenalty,
                    })
                  }
                >
                  Reset
                </button>
              </div>
            </div>

            <div className="orbit-gen-list">
              <StudioSlider
                label="Context Window"
                value={settings.contextSize}
                min={4096}
                max={settings.contextSize > 128000 ? 2_000_000 : 128000}
                step={settings.contextSize > 128000 ? 8192 : 2048}
                defaultValue={DEFAULT_ORBIT_CHAT_SETTINGS.contextSize}
                format={(v) => (v >= 1_000_000 ? `${(v / 1_000_000).toFixed(v % 1_000_000 === 0 ? 0 : 2)}M` : v.toLocaleString())}
                onChange={(v) => void updateSettings({ contextSize: v }, { debounce: true })}
              />
              <div className="thinkticks" style={{ marginTop: -2 }}>
                {([
                  { label: '128k', value: 128_000 },
                  { label: '256k', value: 256_000 },
                  { label: '500k', value: 500_000 },
                  { label: '1M', value: 1_000_000 },
                  { label: '2M', value: 2_000_000 },
                ] as const).map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    className={settings.contextSize === preset.value ? 'on' : ''}
                    title={`Set context window to ${preset.value.toLocaleString()} tokens`}
                    onClick={() => void updateSettings({ contextSize: preset.value })}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
              <StudioSlider
                label="Max Output"
                value={settings.maxTokens}
                min={0}
                max={8192}
                step={64}
                defaultValue={DEFAULT_ORBIT_CHAT_SETTINGS.maxTokens}
                format={(v) => (v === 0 ? 'Auto' : v.toLocaleString())}
                onChange={(v) => void updateSettings({ maxTokens: v }, { debounce: true })}
              />
              <StudioSlider
                label="Temperature"
                value={settings.temperature}
                min={0}
                max={2}
                step={0.05}
                defaultValue={DEFAULT_ORBIT_CHAT_SETTINGS.temperature}
                onChange={(v) => void updateSettings({ temperature: v }, { debounce: true })}
              />
              <StudioSlider
                label="Top P"
                value={settings.topP}
                min={0}
                max={1}
                step={0.01}
                defaultValue={DEFAULT_ORBIT_CHAT_SETTINGS.topP}
                format={(v) => (v === 0 ? 'Auto' : v.toFixed(2))}
                onChange={(v) => void updateSettings({ topP: v }, { debounce: true })}
              />
            </div>

            {(() => {
              const advCount = [
                settings.topK !== 0,
                settings.minP !== 0,
                settings.repPenalty !== 0,
                settings.freqPenalty !== 0,
                settings.presPenalty !== 0,
              ].filter(Boolean).length
              return (
                <>
                  <button
                    type="button"
                    className={`orbit-gen-adv-toggle${showAdvSampling ? ' open' : ''}`}
                    aria-expanded={showAdvSampling}
                    onClick={() => setShowAdvSampling((v) => !v)}
                  >
                    <span>Advanced sampling</span>
                    <span className="orbit-gen-adv-meta">
                      {advCount > 0 ? `${advCount} set` : ''}
                      <span className="orbit-gen-adv-chev" aria-hidden="true">▾</span>
                    </span>
                  </button>
                  {showAdvSampling && (
                    <div className="orbit-gen-list orbit-gen-adv-list">
                      <StudioSlider
                        label="Top K"
                        value={settings.topK}
                        min={0}
                        max={200}
                        step={1}
                        defaultValue={DEFAULT_ORBIT_CHAT_SETTINGS.topK}
                        format={(v) => (v === 0 ? 'Off' : String(v))}
                        onChange={(v) => void updateSettings({ topK: v }, { debounce: true })}
                      />
                      <StudioSlider
                        label="Min P"
                        value={settings.minP}
                        min={0}
                        max={1}
                        step={0.01}
                        defaultValue={DEFAULT_ORBIT_CHAT_SETTINGS.minP}
                        format={(v) => (v === 0 ? 'Off' : v.toFixed(2))}
                        onChange={(v) => void updateSettings({ minP: v }, { debounce: true })}
                      />
                      <StudioSlider
                        label="Repetition Penalty"
                        value={settings.repPenalty}
                        min={0}
                        max={2}
                        step={0.05}
                        defaultValue={DEFAULT_ORBIT_CHAT_SETTINGS.repPenalty}
                        format={(v) => (v === 0 ? 'Off' : v.toFixed(2))}
                        onChange={(v) => void updateSettings({ repPenalty: v }, { debounce: true })}
                      />
                      <StudioSlider
                        label="Frequency Penalty"
                        value={settings.freqPenalty}
                        min={-2}
                        max={2}
                        step={0.05}
                        defaultValue={DEFAULT_ORBIT_CHAT_SETTINGS.freqPenalty}
                        format={(v) => (v === 0 ? 'Off' : v.toFixed(2))}
                        onChange={(v) => void updateSettings({ freqPenalty: v }, { debounce: true })}
                      />
                      <StudioSlider
                        label="Presence Penalty"
                        value={settings.presPenalty}
                        min={-2}
                        max={2}
                        step={0.05}
                        defaultValue={DEFAULT_ORBIT_CHAT_SETTINGS.presPenalty}
                        format={(v) => (v === 0 ? 'Off' : v.toFixed(2))}
                        onChange={(v) => void updateSettings({ presPenalty: v }, { debounce: true })}
                      />
                    </div>
                  )}
                </>
              )
            })()}

            <p className="orbit-studio-note">
              {isCustomProxyActive ? (
                <>
                  All sliders apply to <b>{activeProxyEntry?.name || 'your custom proxy'}</b>.{' '}
                  <button type="button" className="orbit-studio-link" onClick={() => setShowProxyModal(true)}>
                    Manage proxies
                  </button>
                </>
              ) : (
                <>
                  Context applies live. Kimi &amp; Codex web ignore raw sampling.{' '}
                  <button type="button" className="orbit-studio-link" onClick={() => setShowProxyModal(true)}>
                    Use a proxy
                  </button>
                </>
              )}
            </p>
          </div>
        </>
      )}

      {effectiveDrawerTab === 'memory' && (
        <>
          <div className="orbit-drawer-section">
            <div className="orbit-surface-head">
              <h3>Chat Memory</h3>
              <div className="row" style={{ gap: 8 }}>
                <button
                  type="button"
                  className="ghostbtn mono"
                  disabled={summarizing || messages.length === 0}
                  onClick={() => void handleAutoSummary()}
                >
                  {summarizing ? 'Summarizing…' : 'Auto Summary'}
                </button>
                {settings.memorySummary && (
                  <button
                    type="button"
                    className="ghostbtn mono"
                    disabled={summarizing}
                    onClick={() => {
                      setSummaryTiming(null)
                      void updateSettings({ memorySummary: '', lastSummarizedMsgId: '', lastSummarizedHash: '' })
                    }}
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>
            <label className="orbit-field">
              <span>Memory Summary (&lt;chat_summary&gt;)</span>
              <textarea
                className="orbit-textarea"
                style={{ minHeight: 220 }}
                value={summaryDraft !== null ? summaryDraft : settings.memorySummary}
                readOnly={summarizing}
                onChange={(e) => void updateSettings({ memorySummary: e.target.value }, { debounce: true })}
                placeholder="Key events, relationship shifts, scene state, active threads..."
              />
            </label>
            {summaryTiming && (
              <div className="orbit-summary-timing">
                {summaryTiming.upToDate
                  ? 'Up to date · no new messages'
                  : `${(summaryTiming.totalMs / 1000).toFixed(2)}s · TTFT ${(summaryTiming.ttftMs / 1000).toFixed(2)}s · ${summaryTiming.incremental ? `${summaryTiming.msgCount} new` : `${summaryTiming.msgCount} msgs`}${summaryTiming.remainingCount ? ` · ${summaryTiming.remainingCount} left` : ''}`}
              </div>
            )}
            <div className="orbit-summary-model-row">
              <span>Summary Model</span>
              <ChoiceSelect
                value={settings.summaryPreset || 'fast'}
                options={[
                  { value: 'fast', label: 'Fast · Low effort' },
                  { value: 'balanced', label: 'Balanced · High effort' },
                  { value: 'best', label: 'Best · Max effort' },
                ]}
                onChange={(next) =>
                  void updateSettings({ summaryPreset: next as 'fast' | 'balanced' | 'best' })
                }
                variant="compact"
                minWidth={185}
              />
            </div>
          </div>

          <div className="orbit-drawer-section">
            <div className="orbit-surface-head">
              <h3>Archive</h3>
            </div>
            <div className="row">
              <button type="button" className="btn small quiet grow" onClick={handleExportChat}>Export Chat JSON</button>
            </div>
          </div>
        </>
      )}

      {effectiveDrawerTab === 'customize' && (
        <>
          {isRpg && rpgConfig && (() => {
            const introImgs: Array<{ url: string; label: string; isCurrentIntro: boolean }> = []
            const seen = new Set<string>()
            const pushImg = (url: string, label: string, isCurrentIntro: boolean) => {
              if (!url || seen.has(url)) return
              seen.add(url)
              introImgs.push({ url, label, isCurrentIntro })
            }
            const firstMsg = messages[0]
            if (firstMsg?.role === 'assistant') {
              extractOrbitEmbeddedImages(firstMsg.content).forEach((im, idx) => {
                pushImg(im.url, idx === 0 ? 'Active Intro' : `Active Intro #${idx + 1}`, true)
              })
            }
            ;(card?.greetings || []).forEach((g, gIdx) => {
              extractOrbitEmbeddedImages(g.text).forEach((im) => {
                pushImg(im.url, `Intro ${gIdx + 1}`, gIdx === session.greetingIdx)
              })
            })
            if (card?.firstMessage) {
              extractOrbitEmbeddedImages(card.firstMessage).forEach((im) => {
                pushImg(im.url, 'Intro 1', session.greetingIdx === 0)
              })
            }
            const curChoice = (rpgConfig.vnCharacterImage || '').trim()
            const autoCutoutOn = rpgConfig.autoCutout !== false
            const bypassMap = rpgConfig.vnCutoutBypass || {}
            const defaultAvatarUrl = exclusiveCoverUrl || session.botAvatar || card?.avatar || ''
            const activeStageUrl =
              curChoice === 'avatar'
                ? defaultAvatarUrl
                : curChoice
                  ? curChoice
                  : introImgs.find((x) => x.isCurrentIntro)?.url || defaultAvatarUrl
            const activePersonaStageUrl = (rpgConfig.vnPersonaImage || '').trim() || activePersona?.avatar || session.personaAvatar || ''
            const setBypassForUrl = (url: string, bypass: boolean) => {
              if (!url) return
              const next = { ...bypassMap }
              if (bypass) next[url] = true
              else delete next[url]
              void handleUpdateRpgConfig({ vnCutoutBypass: next })
            }
            const botIsRaw = Boolean(activeStageUrl && (!autoCutoutOn || bypassMap[activeStageUrl]))
            const personaIsRaw = Boolean(activePersonaStageUrl && (!autoCutoutOn || bypassMap[activePersonaStageUrl]))
            const botPreviewUrl = !botIsRaw && activeStageUrl ? (cutoutPreviews[activeStageUrl] || activeStageUrl) : activeStageUrl
            const personaPreviewUrl = !personaIsRaw && activePersonaStageUrl ? (cutoutPreviews[activePersonaStageUrl] || activePersonaStageUrl) : activePersonaStageUrl
            const botIsCutting = Boolean(activeStageUrl && !botIsRaw && cutoutBusyUrls[activeStageUrl])
            const personaIsCutting = Boolean(activePersonaStageUrl && !personaIsRaw && cutoutBusyUrls[activePersonaStageUrl])
            const botHasOverride = Boolean(curChoice)
            const personaHasOverride = Boolean((rpgConfig.vnPersonaImage || '').trim())
            const galleryItems: Array<{ url: string; title: string }> = []
            const seenGallery = new Set<string>()
            if (defaultAvatarUrl) {
              seenGallery.add(defaultAvatarUrl)
              galleryItems.push({ url: defaultAvatarUrl, title: 'Default avatar' })
            }
            for (const im of introImgs) {
              if (!im.url || seenGallery.has(im.url)) continue
              seenGallery.add(im.url)
              galleryItems.push({ url: im.url, title: im.label })
            }
            const handleDownloadModel = async () => {
              if (cutoutDlBusy) return
              setCutoutDlBusy(true)
              setCutoutDlPct(0)
              const res = await downloadCutoutModel((pct) => setCutoutDlPct(pct))
              setCutoutDlBusy(false)
              if (res.ok) {
                setCutoutModel(await getCutoutModelStatus())
                say('Cutout model ready')
              } else {
                say(res.error || 'Model download failed')
              }
            }
            const uploadCustomSpriteFile = async (file: File | undefined, slot: 'bot' | 'persona') => {
              if (!file || !file.type.startsWith('image/')) {
                say('Pick a PNG, WebP, JPG, or GIF image.')
                return
              }
              try {
                const dataUrl = await new Promise<string>((resolve, reject) => {
                  const reader = new FileReader()
                  reader.onload = () => resolve(String(reader.result || ''))
                  reader.onerror = () => reject(new Error('Could not read file'))
                  reader.readAsDataURL(file)
                })
                const saved = (await desk.call('orbit:vn:saveAsset', {
                  dataUrl,
                  filename: `${slot}_${file.name}`,
                })) as { ok?: boolean; url?: string; error?: string } | null
                if (!saved?.ok || !saved.url) {
                  say(saved?.error || 'Could not save sprite')
                  return
                }
                if (slot === 'bot') {
                  void handleUpdateRpgConfig({ vnCharacterImage: saved.url })
                  say('Custom bot sprite saved')
                } else {
                  void handleUpdateRpgConfig({ vnPersonaImage: saved.url })
                  say('Custom persona sprite saved')
                }
              } catch (err) {
                say(err instanceof Error ? err.message : 'Could not save sprite')
              }
            }
            const primaryNpcActor = rpgState
              ? Object.values(rpgState.actors).find((a) => !a.isUser) ?? Object.values(rpgState.actors)[0]
              : undefined
            return (
              <div className="orbit-drawer-section orbit-bg-card">
                <div className="orbit-surface-head">
                  <h3>Stage</h3>
                  {primaryNpcActor && (
                    <button
                      type="button"
                      className="ghostbtn mono"
                      onClick={() => setVnSpritesActor(primaryNpcActor)}
                      title="Manage expression sprites"
                    >
                      Expressions
                    </button>
                  )}
                </div>

                {cutoutModel && !cutoutModel.ready && (
                  <button
                    type="button"
                    className="orbit-vn-model-bar"
                    disabled={cutoutDlBusy}
                    onClick={() => void handleDownloadModel()}
                  >
                    <span>{cutoutDlBusy ? `Downloading cutout model… ${cutoutDlPct}%` : 'Download background remover (176 MB)'}</span>
                  </button>
                )}

                {/* Two live stage slots: Left (Bot) | Right (You) */}
                <div className="orbit-vn-slots-grid">
                  {([
                    {
                      slot: 'bot' as const,
                      label: 'Bot',
                      rawUrl: activeStageUrl,
                      previewUrl: botPreviewUrl,
                      isRaw: botIsRaw,
                      isCutting: botIsCutting,
                      hasOverride: botHasOverride,
                      inputRef: botSpriteInputRef,
                      reset: () => void handleUpdateRpgConfig({ vnCharacterImage: '' }),
                    },
                    {
                      slot: 'persona' as const,
                      label: 'You',
                      rawUrl: activePersonaStageUrl,
                      previewUrl: personaPreviewUrl,
                      isRaw: personaIsRaw,
                      isCutting: personaIsCutting,
                      hasOverride: personaHasOverride,
                      inputRef: personaSpriteInputRef,
                      reset: () => void handleUpdateRpgConfig({ vnPersonaImage: '' }),
                    },
                  ]).map((st) => (
                    <div key={st.slot} className="orbit-vn-live-slot-card">
                      <div
                        role="button"
                        tabIndex={0}
                        className={`orbit-vn-live-slot${spriteDragSlot === st.slot ? ' is-drag' : ''}${!st.isRaw && st.previewUrl !== st.rawUrl ? ' is-cutout' : ''}`}
                        onClick={() => st.inputRef.current?.click()}
                        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') st.inputRef.current?.click() }}
                        onDragOver={(e) => { e.preventDefault(); setSpriteDragSlot(st.slot) }}
                        onDragLeave={() => setSpriteDragSlot(null)}
                        onDrop={(e) => {
                          e.preventDefault()
                          setSpriteDragSlot(null)
                          void uploadCustomSpriteFile(e.dataTransfer.files?.[0], st.slot)
                        }}
                        title={`Click or drop image to replace ${st.label}`}
                      >
                        {st.previewUrl ? (
                          <img src={st.previewUrl} alt={st.label} />
                        ) : (
                          <span className="orbit-vn-live-slot-empty">+ Drop art</span>
                        )}
                        {st.isCutting && (
                          <span className="orbit-vn-live-slot-busy">Cutting…</span>
                        )}
                        {st.hasOverride && (
                          <button
                            type="button"
                            className="orbit-vn-live-slot-reset"
                            title={`Reset ${st.label} to default`}
                            onClick={(e) => {
                              e.stopPropagation()
                              st.reset()
                            }}
                          >
                            ×
                          </button>
                        )}
                      </div>
                      <div className="orbit-vn-live-slot-foot">
                        <span className="orbit-vn-live-slot-name">{st.label}</span>
                        {st.rawUrl && (
                          <button
                            type="button"
                            className={`orbit-vn-live-slot-cut${!st.isRaw ? ' is-on' : ''}`}
                            onClick={() => {
                              if (!autoCutoutOn) {
                                void handleUpdateRpgConfig({ autoCutout: true })
                                setBypassForUrl(st.rawUrl, false)
                              } else {
                                setBypassForUrl(st.rawUrl, !st.isRaw)
                              }
                            }}
                            title={st.isRaw ? 'Remove background' : 'Show original image'}
                          >
                            {st.isRaw ? 'Raw' : 'Cut'}
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                  <input
                    ref={botSpriteInputRef}
                    type="file"
                    accept="image/*"
                    style={{ display: 'none' }}
                    onChange={(e) => {
                      void uploadCustomSpriteFile(e.target.files?.[0], 'bot')
                      e.target.value = ''
                    }}
                  />
                  <input
                    ref={personaSpriteInputRef}
                    type="file"
                    accept="image/*"
                    style={{ display: 'none' }}
                    onChange={(e) => {
                      void uploadCustomSpriteFile(e.target.files?.[0], 'persona')
                      e.target.value = ''
                    }}
                  />
                </div>

                {/* Clean visual thumbnail picker (no button clutter) */}
                {galleryItems.length > 1 && (
                  <div className="orbit-vn-gallery-strip">
                    {galleryItems.map((im) => {
                      const isSelected = activeStageUrl === im.url
                      return (
                        <div key={im.url} className={`orbit-vn-gallery-tile${isSelected ? ' is-on' : ''}`}>
                          <button
                            type="button"
                            className="orbit-vn-gallery-tile-hit"
                            onClick={() => {
                              if (im.url === defaultAvatarUrl) {
                                void handleUpdateRpgConfig({ vnCharacterImage: 'avatar' })
                              } else {
                                void handleUpdateRpgConfig({ vnCharacterImage: im.url })
                              }
                            }}
                            title={im.title}
                          >
                            <img src={im.url} alt={im.title} loading="lazy" />
                          </button>
                          <button
                            type="button"
                            className="orbit-vn-gallery-bg-chip"
                            onClick={(e) => {
                              e.stopPropagation()
                              void updateSettings({ customBg: im.url, bgOpacity: 100, bgBlur: 0 })
                              say('Background updated')
                            }}
                            title="Use as background"
                          >
                            BG
                          </button>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            )
          })()}

        <div className="orbit-drawer-section orbit-bg-card">
          <div className="orbit-surface-head">
            <h3>Background image</h3>
            <div className="row" style={{ gap: 6 }}>
              {settings.customBg && (
                <button type="button" className="ghostbtn mono" onClick={() => void updateSettings({ customBg: '' })}>
                  Clear
                </button>
              )}
              {card?.avatar && (
                <button type="button" className="ghostbtn mono" onClick={() => void updateSettings({ customBg: card.avatar, bgOpacity: 28, bgBlur: 8 })}>
                  Use Card Art
                </button>
              )}
            </div>
          </div>

          <input
            ref={bgFileInputRef}
            type="file"
            accept="image/*"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0]
              e.target.value = ''
              void handleBgImageFile(f)
            }}
          />

          <button
            type="button"
            className={`orbit-bg-dropzone${bgDragOver ? ' is-over' : ''}${settings.customBg ? ' has-img' : ''}`}
            onClick={() => bgFileInputRef.current?.click()}
            onDragOver={(e) => {
              e.preventDefault()
              setBgDragOver(true)
            }}
            onDragLeave={() => setBgDragOver(false)}
            onDrop={(e) => {
              e.preventDefault()
              setBgDragOver(false)
              const f = e.dataTransfer.files?.[0]
              void handleBgImageFile(f)
            }}
          >
            {settings.customBg ? (
              <>
                <img className="orbit-bg-preview" src={settings.customBg} alt="Background preview" />
                <span className="orbit-bg-drop-overlay">Click or drop to replace</span>
              </>
            ) : (
              <>
                <svg className="orbit-bg-drop-icon" viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z" />
                  <circle cx="12" cy="13" r="3" />
                </svg>
                <span className="orbit-bg-drop-text">Drag &amp; drop an image here, or click to select</span>
              </>
            )}
          </button>

          <input
            className="orbit-input orbit-bg-url-input"
            placeholder="Or paste image URL…"
            value={settings.customBg.startsWith('data:') ? '' : settings.customBg}
            onChange={(e) => void updateSettings({ customBg: e.target.value }, { debounce: true })}
          />

          <div className="orbit-bg-sliders">
            <div className="orbit-bg-slider-row">
              <span className="orbit-bg-slider-label">Background opacity</span>
              <input
                type="range"
                min="5"
                max="100"
                step="5"
                value={settings.bgOpacity}
                onChange={(e) => void updateSettings({ bgOpacity: Number(e.target.value) }, { debounce: true })}
              />
              <span className="orbit-bg-slider-val">{settings.bgOpacity}%</span>
            </div>
            <div className="orbit-bg-slider-row">
              <span className="orbit-bg-slider-label">Background blur</span>
              <input
                type="range"
                min="0"
                max="24"
                step="1"
                value={settings.bgBlur}
                onChange={(e) => void updateSettings({ bgBlur: Number(e.target.value) }, { debounce: true })}
              />
              <span className="orbit-bg-slider-val">{settings.bgBlur}px</span>
            </div>
          </div>
        </div>
        </>
      )}
    </>
  )

  const showVnStage = Boolean(isRpg && !compact && rpgState && (rpgConfig?.presentation ?? 'stage') === 'stage')

  return (
    <div className={`orbit-chat-studio${compact ? ' compact' : ''}${showSettings && !compact ? ' with-panel' : ''}${showVnStage ? ' is-vn-mode' : ''}`}>
      <div
        className="orbit-chat-main"
        data-v2-mood={[...messages].reverse().find((x) => x.role === 'assistant' && x.scriptV2?.mood)?.scriptV2?.mood || undefined}
      >
      {showVnStage && rpgState ? (
        <OrbitVnStage
          session={session}
          card={card}
          exclusiveCoverUrl={exclusiveCoverUrl}
          personaAvatar={activePersona?.avatar || session.personaAvatar || ''}
          personaName={activePersona?.name || session.personaName || 'You'}
          messages={messages}
          liveMsg={liveMsg}
          streaming={streaming}
          rpgState={rpgState}
          activeIntent={activeIntent}
          setActiveIntent={setActiveIntent}
          onSend={(txt) => void handleSend(txt)}
          onStop={handleStop}
          onBack={onBack}
          onSwitchToLog={() => void handleUpdateRpgConfig({ presentation: 'log' })}
          onOpenInspector={(tab) => {
            setDrawerTab('rpg')
            if (tab) setRpgSubTabHint(tab as RpgSubTab)
            setShowSettings((v) => (tab ? true : !v))
          }}
          onOpenPhone={() => {
            setPhoneToast(null)
            setShowPhone((v) => !v)
          }}
          onOpenQuickPopover={(kind) => {
            setDrawerTab('rpg')
            setRpgSubTabHint(kind === 'dice' ? 'sheet' : 'gear')
            setShowSettings(true)
          }}
          onSwipe={(msg, delta) => void handleSwitchSwipe(msg.id, delta)}
          onRetry={() => void handleRegenerate()}
          onCopy={(txt) => {
            void navigator.clipboard.writeText(txt).catch(() => {})
            say('Copied')
          }}
          onBranch={(msg) => openBranchModal(msg)}
          onSyncTurn={(msgId) => void handleSyncRpgTurn(msgId)}
          onCutoutStateChange={(map, busy) => {
            setCutoutPreviews(map)
            setCutoutBusyUrls(busy)
          }}
          syncingTurnId={syncingRpgMsgId}
          onRollCheck={(msgId, check) => void handleRollPendingCheck(msgId, check)}
          renderMessageProse={renderVnMessageProse}
        />
      ) : (
      <>
      {!compact && !safeCustomBgUrl(settings.customBg) && (
        <KoiPond className="orbit-chat-koi" weatherOverride={pondWeatherOverride} />
      )}
      {!compact && safeCustomBgUrl(settings.customBg) && (
        <div
          className="orbit-chat-bg"
          style={{
            backgroundImage: `url("${safeCustomBgUrl(settings.customBg)}")`,
            opacity: (settings.bgOpacity ?? 100) / 100,
            filter: `blur(${settings.bgBlur ?? 0}px)`,
          }}
        />
      )}
      {!compact && <div className="orbit-chat-scrim" />}

      {/* Top Studio Header */}
      <header className="orbit-chat-header">
        {!compact && (
          <button type="button" className="ghostbtn orbit-chat-back" onClick={onBack}>
            <IconBack /> Chats
          </button>
        )}

        {compact ? (
          <span className="orbit-chat-compact-title" title={session.botName}>
            {session.botName}
          </span>
        ) : (
          <div className="orbit-chat-title-stack">
            <button
              type="button"
              className="orbit-chat-ident"
              onClick={() => onOpenBotId(session.botId)}
              title="View Character Card & Definition"
            >
              <b>{session.botName}</b>
            </button>
            {isRpg && rpgState && (
              <button
                type="button"
                className="orbit-rpg-whisper-bar"
                onClick={() => {
                  setDrawerTab('rpg')
                  setShowSettings(true)
                }}
                title="Open RPG Panel"
              >
                {rpgConfig?.modules.episodes && (
                  <>
                    <span>EP. {String(rpgState.currentEpisode).padStart(2, '0')}</span>
                    <i>·</i>
                  </>
                )}
                <span>{rpgState.scene.location}</span>
                <i>·</i>
                <span>{rpgState.scene.clock}</span>
                {rpgState.scene.weather && rpgState.scene.weather !== 'clear' && (
                  <>
                    <i>·</i>
                    <span>{rpgState.scene.weather}</span>
                  </>
                )}
              </button>
            )}
          </div>
        )}

        <div className="orbit-chat-controls">
          {!compact && (timelineFamily.timelines.length > 1 || Boolean(session.parentSessionId)) && (
            <button
              type="button"
              className="orbit-chat-timeline-pill"
              onClick={() => setShowTimelinesModal(true)}
              title="Switch or rename alternate RP timeline"
            >
              {timelineFamily.timelines.length > 1
                ? `${timelineFamily.timelines.length} timelines`
                : (session.branchName || 'Branch')}
            </button>
          )}
          {isRpg && !compact && (
            <div className="orbit-vn-mode-seg" role="tablist" aria-label="Presentation mode">
              <button
                type="button"
                className="orbit-vn-seg-btn"
                onClick={() => void handleUpdateRpgConfig({ presentation: 'stage' })}
              >
                Stage
              </button>
              <button type="button" className="orbit-vn-seg-btn is-on">
                Log
              </button>
            </div>
          )}
          {isRpg && rpgConfig?.modules.scene_psyche && (
            <button
              type="button"
              className={`iconbtn${rpgConfig.showInnerThoughts ? ' on' : ''}`}
              onClick={() => void handleUpdateRpgConfig({ showInnerThoughts: !rpgConfig.showInnerThoughts })}
              title={rpgConfig.showInnerThoughts ? 'Hide Inner Thoughts' : 'Show Inner Thoughts'}
              aria-label="Toggle Inner Thoughts"
            >
              <IconRpgEye open={rpgConfig.showInnerThoughts} />
            </button>
          )}
          {isRpg && (
            <button
              type="button"
              className={`iconbtn${showSettings && effectiveDrawerTab === 'rpg' ? ' on' : ''}`}
              onClick={() => {
                if (showSettings && effectiveDrawerTab === 'rpg') {
                  setShowSettings(false)
                } else {
                  setDrawerTab('rpg')
                  setShowSettings(true)
                }
              }}
              title="Orbit RPG Sheet"
              aria-label="Orbit RPG Sheet"
            >
              <IconRpgCompass />
            </button>
          )}
          {compact ? (
            <button
              type="button"
              className={`iconbtn${showSettings && effectiveDrawerTab !== 'rpg' ? ' on' : ''}`}
              onClick={() => {
                if (showSettings && effectiveDrawerTab !== 'rpg') {
                  setShowSettings(false)
                } else {
                  setDrawerTab('settings')
                  setShowSettings(true)
                }
              }}
              title="RP Studio Settings"
              aria-label="RP Studio Settings"
            >
              <IconSettings />
            </button>
          ) : (
            <Menu
              bare
              className="right"
              label="Chat menu"
              button={
                <span className={`iconbtn${showSettings && effectiveDrawerTab !== 'rpg' ? ' on' : ''}`} style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                    <line x1="4" y1="7" x2="20" y2="7" />
                    <line x1="4" y1="12" x2="20" y2="12" />
                    <line x1="4" y1="17" x2="20" y2="17" />
                  </svg>
                </span>
              }
            >
              {(close) => (
                <>
                  <button
                    type="button"
                    className="item"
                    onClick={() => {
                      close()
                      setDrawerTab('settings')
                      setShowSettings(true)
                    }}
                  >
                    <IconSettings />
                    <span className="grow"><b>Settings</b></span>
                  </button>
                  <button
                    type="button"
                    className="item"
                    onClick={() => {
                      close()
                      setDrawerTab('memory')
                      setShowSettings(true)
                    }}
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z" />
                      <polyline points="17 21 17 13 7 13 7 21" />
                      <polyline points="7 3 7 8 15 8" />
                    </svg>
                    <span className="grow"><b>Chat Memory</b></span>
                  </button>
                  <button
                    type="button"
                    className="item"
                    onClick={() => {
                      close()
                      setDrawerTab('customize')
                      setShowSettings(true)
                    }}
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                      <circle cx="13.5" cy="6.5" r=".5" fill="currentColor" />
                      <circle cx="17.5" cy="10.5" r=".5" fill="currentColor" />
                      <circle cx="8.5" cy="7.5" r=".5" fill="currentColor" />
                      <circle cx="6.5" cy="12.5" r=".5" fill="currentColor" />
                      <path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 12 2z" />
                    </svg>
                    <span className="grow"><b>Customize</b></span>
                  </button>
                  <div className="sep" />
                  {onNewChat && (
                    <button
                      type="button"
                      className="item"
                      onClick={() => {
                        close()
                        onNewChat(session.botId, session)
                      }}
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
                      </svg>
                      <span className="grow"><b>New Chat</b></span>
                    </button>
                  )}
                  <button
                    type="button"
                    className="item"
                    onClick={() => {
                      close()
                      onBack()
                    }}
                  >
                    <IconBack />
                    <span className="grow"><b>All Chats</b></span>
                  </button>
                </>
              )}
            </Menu>
          )}
        </div>
      </header>

      {/* Main Chat Transcript */}
      <div className="orbit-chat-body">
        <div className="orbit-chat-stream">
          {messages.map((m, idx) => {
            const isBot = m.role === 'assistant'
            const isLast = idx === messages.length - 1
            const isInlineStreaming = streaming && retryingId === m.id && liveMsg !== null
            const swipes = isBot ? ensureMessageSwipes(m) : []
            const activeSwipeIdx = isBot ? resolveActiveSwipeIdx(m) : 0
            const epStarted = isRpg && m.rpgEpisodeStart && rpgState
              ? rpgState.episodes.find((e) => e.number === m.rpgEpisodeStart)
              : null
            const lastBotV2 = [...messages].reverse().find((x) => x.role === 'assistant' && x.scriptV2)?.scriptV2
            return (
              <Fragment key={m.id}>
                {epStarted && (
                  <RpgEpisodeDivider number={epStarted.number} title={epStarted.title} />
                )}
                {isBot && (swipes[activeSwipeIdx]?.scriptV2 ?? m.scriptV2)?.title && !(swipes[activeSwipeIdx]?.scriptV2 ?? m.scriptV2)?.title?.ending && (
                  <OrbitScriptV2Title title={(swipes[activeSwipeIdx]?.scriptV2 ?? m.scriptV2)!.title!} />
                )}
                <div
                  data-msg-id={m.id}
                  data-sv2-waiting={isInlineStreaming && lastBotV2?.waiting ? lastBotV2.waiting : undefined}
                  className={`orbit-msg-row ${isBot ? 'bot' : 'user'}`}
                >
                <div className="orbit-msg-ava">
                  {m.avatar && !brokenAvatars[m.avatar] ? (
                    <img
                      className="is-zoomable"
                      src={m.avatar}
                      alt={m.author}
                      title={`View ${m.author}'s image`}
                      onClick={() => setZoomAvatar({ url: m.avatar!, label: m.author })}
                      onError={() => setBrokenAvatars((prev) => (prev[m.avatar!] ? prev : { ...prev, [m.avatar!]: true }))}
                    />
                  ) : (
                    <OrbitCardFallbackAscii name={m.author} />
                  )}
                </div>

                <div className="orbit-msg-col">
                  <div className="orbit-msg-head">
                    <b>{m.author}</b>
                    {bookmarkByMsgId.get(m.id) && (
                      <span className="orbit-msg-bookmark-tag">{bookmarkByMsgId.get(m.id)!.label}</span>
                    )}
                    {isInlineStreaming && <code>· Generating…</code>}
                  </div>

                  {isInlineStreaming ? (
                    <>
                      {liveMsg.reasoning && (
                        <OrbitReasoningBlock text={liveMsg.reasoning} live />
                      )}
                      {liveMsg.content ? (
                        <OrbitRpProse
                          text={`${replaceMacros(
                            liveMsg.content,
                            card?.chatName || card?.name || session.botName,
                            activePersona?.name || session.personaName || 'User',
                            activePersona?.pronouns,
                          )} ▍`}
                        />
                      ) : (
                        <div className="orbit-prose">{lastBotV2?.waiting || 'Streaming…'}</div>
                      )}
                    </>
                  ) : (
                    <>
                      {m.reasoning && (
                        <OrbitReasoningBlock text={m.reasoning} />
                      )}

                      {editingMsgId === m.id ? (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                          <textarea
                            className="orbit-textarea"
                            style={{ minHeight: 110 }}
                            value={editDraft}
                            onChange={(e) => setEditDraft(e.target.value)}
                            onKeyDown={(e) => {
                              if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                                e.preventDefault()
                                void handleSaveEdit(m.id)
                              } else if (e.key === 'Escape') {
                                e.preventDefault()
                                setEditingMsgId(null)
                              }
                            }}
                            autoFocus
                          />
                          <div className="row">
                            <button type="button" className="btn small" onClick={() => void handleSaveEdit(m.id)}>Save</button>
                            <button type="button" className="btn small quiet" onClick={() => setEditingMsgId(null)}>Cancel</button>
                          </div>
                        </div>
                      ) : (
                        <OrbitRpProse
                          text={replaceMacros(
                            m.content,
                            card?.chatName || card?.name || session.botName,
                            activePersona?.name || session.personaName || 'User',
                            activePersona?.pronouns,
                          )}
                        />
                      )}

                      {isRpg && isBot && rpgConfig?.showInnerThoughts && m.innerThoughts && m.innerThoughts.length > 0 && (
                        <RpgThoughtsBlock thoughts={m.innerThoughts} />
                      )}

                      {isRpg && isBot && m.rpgCheck && (
                        <RpgCheckCard
                          check={m.rpgCheck}
                          busy={streaming}
                          onRoll={m.rpgCheck.rolled ? undefined : () => void handleRollPendingCheck(m.id, m.rpgCheck!)}
                        />
                      )}

                      {isBot && (() => {
                        const v2 = swipes[activeSwipeIdx]?.scriptV2 ?? m.scriptV2
                        if (!v2) return null
                        return (
                          <div className="sv2-block">
                            {v2.rolls && v2.rolls.length > 0 && <OrbitScriptV2Rolls rolls={v2.rolls} />}
                            {v2.games && v2.games.length > 0 && (
                              <OrbitScriptV2GameFrame
                                messageId={m.id}
                                game={v2.games[0]}
                                busy={streaming}
                                onSendText={(txt) => void sendCustomTurn(txt)}
                              />
                            )}
                            {isLast && v2.trackers && v2.trackers.length > 0 && (
                              <OrbitScriptV2Trackers trackers={v2.trackers} />
                            )}
                            {isLast && v2.choices && v2.choices.length > 0 && (
                              <OrbitScriptV2Choices
                                choices={v2.choices}
                                disabled={streaming}
                                onPick={(choice: OrbitScriptV2Choice) => void sendCustomTurn(choice.text, undefined, choice.name)}
                              />
                            )}
                            {v2.title?.ending && (
                              <OrbitScriptV2Title title={v2.title} onNewChat={onBack} />
                            )}
                          </div>
                        )
                      })()}

                      <div className="orbit-msg-actions">
                        <button
                          type="button"
                          className="ghostbtn mono"
                          onClick={() => {
                            void navigator.clipboard.writeText(
                              replaceMacros(
                                m.content,
                                card?.chatName || card?.name || session.botName,
                                activePersona?.name || session.personaName || 'User',
                                activePersona?.pronouns,
                              ),
                            )
                            setCopiedId(m.id)
                            setTimeout(() => setCopiedId((c) => (c === m.id ? null : c)), 1400)
                          }}
                        >
                          {copiedId === m.id ? <IconCheck /> : <IconCopy />}
                          <span>{copiedId === m.id ? 'Copied' : 'Copy'}</span>
                        </button>
                        <button
                          type="button"
                          className="ghostbtn mono"
                          disabled={streaming}
                          onClick={() => {
                            setConfirmDeleteMsgId(null)
                            setEditingMsgId(m.id)
                            setEditDraft(m.content)
                          }}
                        >
                          Edit
                        </button>
                        {!compact && isRpg && (
                          <button
                            type="button"
                            className="ghostbtn mono"
                            disabled={streaming}
                            onClick={() => openBranchModal(m)}
                            title="Fork a local alternate timeline from this message"
                          >
                            Branch
                          </button>
                        )}
                        {!compact && isRpg && (
                          <button
                            type="button"
                            className="ghostbtn mono"
                            disabled={streaming}
                            onClick={() => {
                              const existing = bookmarkByMsgId.get(m.id)
                              setBookmarkDraft({
                                msgId: m.id,
                                turnNum: idx + 1,
                                label: existing?.label || `Scene · Turn ${idx + 1}`,
                              })
                            }}
                            title={bookmarkByMsgId.has(m.id) ? 'Edit scene bookmark' : 'Bookmark this scene'}
                          >
                            {bookmarkByMsgId.has(m.id) ? 'Saved' : 'Bookmark'}
                          </button>
                        )}
                        {idx > 0 && (
                          confirmDeleteMsgId === m.id ? (
                            <button
                              type="button"
                              className="ghostbtn mono is-confirm-del"
                              disabled={streaming}
                              onClick={() => {
                                setConfirmDeleteMsgId(null)
                                void handleDeleteMsg(m.id)
                              }}
                              title="Deletes this message and all replies after it"
                            >
                              Delete?
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="ghostbtn mono"
                              disabled={streaming}
                              onClick={() => setConfirmDeleteMsgId(m.id)}
                            >
                              Delete
                            </button>
                          )
                        )}
                        {isBot && isLast && !streaming && (
                          <button type="button" className="ghostbtn mono" onClick={() => void handleRegenerate()}>
                            <IconReload /> Retry
                          </button>
                        )}
                        {!isBot && isLast && !streaming && (
                          <button
                            type="button"
                            className="ghostbtn mono"
                            onClick={() => void sendCustomTurn('')}
                            title="Generate a reply for this message"
                          >
                            <IconReload /> Resend
                          </button>
                        )}
                        {isRpg && isBot && idx > 0 && m.rpgDelta && m.rpgDelta.length > 0 && (
                          <button
                            type="button"
                            className="orbit-rpg-marginalia"
                            onClick={() => {
                              setDrawerTab('rpg')
                              setShowSettings(true)
                            }}
                            title="State shifts on this turn"
                          >
                            {m.rpgDelta.join(' · ')}
                          </button>
                        )}
                        {isRpg && isBot && isLast && idx > 0 && !streaming && (!m.rpgDelta || m.rpgDelta.length === 0) && (
                          <button
                            type="button"
                            className="ghostbtn mono orbit-rpg-sync-btn"
                            disabled={syncingRpgMsgId === m.id}
                            onClick={() => void handleSyncRpgTurn(m.id)}
                            title="Extract RPG state from this turn"
                          >
                            {syncingRpgMsgId === m.id ? 'Syncing…' : 'Sync RPG'}
                          </button>
                        )}
                        {idx > 0 && isBot && isLast && !streaming && swipes.length > 1 && (
                          <div className="row" style={{ marginLeft: 'auto', gap: 4, font: '11.5px var(--mono)', color: 'var(--dim)' }}>
                            <button type="button" className="iconbtn" style={{ width: 22, height: 22 }} disabled={activeSwipeIdx <= 0} onClick={() => void handleSwitchSwipe(m.id, -1)}><IconBack /></button>
                            <span>{activeSwipeIdx + 1}/{swipes.length}</span>
                            <button type="button" className="iconbtn" style={{ width: 22, height: 22 }} disabled={activeSwipeIdx >= swipes.length - 1} onClick={() => void handleSwitchSwipe(m.id, 1)}><IconForward /></button>
                          </div>
                        )}
                        {idx === 0 && isBot && greetingCount > 1 && messages.length === 1 && (
                          <div className="row" style={{ marginLeft: 'auto', gap: 4, font: '11.5px var(--mono)', color: 'var(--dim)' }}>
                            <button type="button" className="iconbtn" style={{ width: 22, height: 22 }} disabled={session.greetingIdx <= 0} onClick={() => void handleSwitchGreeting(-1)}><IconBack /></button>
                            <span>{session.greetingIdx + 1}/{greetingCount}</span>
                            <button type="button" className="iconbtn" style={{ width: 22, height: 22 }} disabled={session.greetingIdx >= greetingCount - 1} onClick={() => void handleSwitchGreeting(1)}><IconForward /></button>
                          </div>
                        )}
                      </div>
                    </>
                  )}
                </div>
              </div>
              </Fragment>
            )
          })}

          {streaming && liveMsg && !retryingId && (
            <div className="orbit-msg-row bot">
              <div className="orbit-msg-ava">
                {session.botAvatar && !brokenAvatars[session.botAvatar] ? (
                  <img
                    className="is-zoomable"
                    src={session.botAvatar}
                    alt={session.botName}
                    title={`View ${session.botName}'s image`}
                    onClick={() => setZoomAvatar({ url: session.botAvatar!, label: session.botName })}
                    onError={() => setBrokenAvatars((prev) => (prev[session.botAvatar!] ? prev : { ...prev, [session.botAvatar!]: true }))}
                  />
                ) : (
                  <OrbitCardFallbackAscii name={session.botName} />
                )}
              </div>
              <div className="orbit-msg-col">
                <div className="orbit-msg-head">
                  <b>{session.botName}</b>
                  <code>· Generating…</code>
                </div>
                {liveMsg.reasoning && (
                  <OrbitReasoningBlock text={liveMsg.reasoning} live />
                )}
                {liveMsg.content ? (
                  <OrbitRpProse
                    text={`${replaceMacros(
                      liveMsg.content,
                      card?.chatName || card?.name || session.botName,
                      activePersona?.name || session.personaName || 'User',
                      activePersona?.pronouns,
                    )}▍`}
                  />
                ) : (
                  <p className="quiet" style={{ font: '12px var(--mono)' }}>Generating…</p>
                )}
              </div>
            </div>
          )}

          <div ref={streamEndRef} />
        </div>
      </div>

      {/* Bottom Docked RP Composer */}
      <footer className="orbit-chat-dock">
        {isRpg && rpgConfig?.showActionChips && rpgState && rpgState.choices.length > 0 && !hasDraft && !streaming && (
          <div className="orbit-rpg-chips" aria-label="Suggested actions">
            {rpgState.choices.map((ch, i) => (
              <button
                key={i}
                type="button"
                className="orbit-rpg-chip"
                onClick={() => void sendCustomTurn(ch)}
              >
                {ch}
              </button>
            ))}
          </div>
        )}

        {isRpg && rpgState && showQuickTray === 'dice' && (
          <div className="orbit-rpg-quick-pop">
            <div className="orbit-rpg-head-row">
              <span className="orbit-rpg-kicker">QUICK d20 ROLL</span>
              <button type="button" className="orbit-rpg-x" onClick={() => setShowQuickTray(null)}>×</button>
            </div>
            <div className="orbit-rpg-quick-grid">
              {Object.entries(Object.values(rpgState.actors).find((a) => a.isUser)?.stats ?? { Luck: 10 }).map(([k, v]) => (
                <button
                  key={k}
                  type="button"
                  className="orbit-rpg-quick-btn"
                  onClick={() => void handleManualRoll(k, 12, statModifier(v), `${k} check`)}
                >
                  <span>{k}</span>
                  <small>{formatMod(statModifier(v))}</small>
                </button>
              ))}
            </div>
          </div>
        )}

        {isRpg && rpgState && showQuickTray === 'gear' && (
          <div className="orbit-rpg-quick-pop">
            <div className="orbit-rpg-head-row">
              <span className="orbit-rpg-kicker">QUICK USE · ITEMS &amp; ABILITIES</span>
              <button type="button" className="orbit-rpg-x" onClick={() => setShowQuickTray(null)}>×</button>
            </div>
            {rpgState.abilities.length === 0 && rpgState.inventory.length === 0 ? (
              <p className="orbit-rpg-caption">Add items or abilities in the RPG drawer to quick-use them here.</p>
            ) : (
              <div className="orbit-rpg-quick-grid">
                {rpgState.abilities.slice(0, 6).map((ab) => (
                  <button
                    key={ab.id}
                    type="button"
                    className="orbit-rpg-quick-btn"
                    onClick={() => {
                      setShowQuickTray(null)
                      void sendCustomTurn(`*I invoke ${ab.name} (${ab.cost}).*`)
                    }}
                  >
                    <span>{ab.name}</span>
                    <small>{ab.cost}</small>
                  </button>
                ))}
                {rpgState.inventory.slice(0, 6).map((it) => (
                  <button
                    key={it.id}
                    type="button"
                    className="orbit-rpg-quick-btn"
                    onClick={() => {
                      setShowQuickTray(null)
                      void sendCustomTurn(`*I use ${it.name}.*`)
                    }}
                  >
                    <span>{it.name}</span>
                    <small>{it.equipped ? 'EQ' : `×${it.qty}`}</small>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        <div className="composer orbit-rp-composer">
          <OrbitComposerTextarea
            ref={composerRef}
            resetKey={session.id}
            draftRef={draftRef}
            onHasDraftChange={handleHasDraftChange}
            onSubmit={() => void handleSend()}
          />
          <div className="cbar">
            <Menu
              label={`Model: ${activeDisplayName}`}
              button={
                <>
                  <Mark seed={activeBrandMark} size={13} />
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 220 }}>{activeDisplayName}</span>
                </>
              }
            >
              {(close) => (
                <div className="modelset">
                  {(familyEntries.length + customProxyModels.length) > 8 && (
                    <input
                      className="modelfind"
                      placeholder={`Find among ${familyEntries.length + customProxyModels.length}`}
                      value={modelSearch}
                      onChange={(e) => setModelSearch(e.target.value)}
                      autoFocus
                    />
                  )}
                  <div className="modellist">
                    {filteredProxies.length > 0 && (
                      <>
                        {filteredProxies.map((p) => {
                          const on = activeRawModel === p.id
                          return (
                            <button
                              key={p.id}
                              role="menuitemradio"
                              aria-checked={on}
                              className={`item modelrow${on ? ' on' : ''}`}
                              onClick={() => {
                                void updateSettings({ model: p.id })
                                setModelSearch('')
                                close()
                              }}
                            >
                              <Mark seed={brandMarkForProvider('custom-proxy', p.model || p.name || 'proxy')} size={13} />
                              <span className="grow">{p.name || p.model}</span>
                              <code>Proxy</code>
                            </button>
                          )
                        })}
                        {filteredFamilies.length > 0 && <div className="orbit-model-sep" />}
                      </>
                    )}
                    {filteredFamilies.length === 0 && filteredProxies.length === 0 ? (
                      <div className="menunote">No matching connected models.</div>
                    ) : (
                      filteredFamilies.slice(0, 80).map((entry) => {
                        const on =
                          !isCustomProxyActive &&
                          entry.agentId === activeAgentId &&
                          entry.family.baseId.toLowerCase() === selectedBaseId
                        const rowMark =
                          agents.find((a) => a.id === entry.agentId)?.mark ||
                          brandMarkForProvider(entry.agentId, entry.providerLabel)
                        return (
                          <button
                            key={`${entry.agentId}:${entry.family.baseId}`}
                            role="menuitemradio"
                            aria-checked={on}
                            className={`item modelrow${on ? ' on' : ''}`}
                            onClick={() => {
                              const targetId = pickThinkingOption(
                                entry.family,
                                thinkingState.activeEffort,
                                entry.agentId === 'codex-oauth' ? 'medium' : 'high',
                              )
                              void updateSettings({ model: targetId })
                              setModelSearch('')
                              close()
                            }}
                          >
                            <Mark seed={rowMark} size={13} />
                            <span className="grow">{entry.family.title}</span>
                            <code>{entry.providerLabel}</code>
                          </button>
                        )
                      })
                    )}
                  </div>
                  <div className="orbit-model-foot">
                    <button
                      type="button"
                      className="item orbit-model-manage-btn"
                      onClick={() => {
                        close()
                        setShowProxyModal(true)
                      }}
                    >
                      <span className="grow">Manage custom proxies…</span>
                      <code>OpenAI API</code>
                    </button>
                  </div>
                </div>
              )}
            </Menu>

            {!compact && personas.length > 0 && (
              <OrbitPersonaPicker
                personas={personas}
                activePersona={activePersona}
                disabled={streaming}
                onSelect={(p) => void handleSwitchPersona(p)}
              />
            )}

            {isRpg && rpgConfig?.modules.dice_stats && (
              <button
                type="button"
                className={`iconbtn orbit-rpg-cbar-btn${showQuickTray === 'dice' ? ' on' : ''}`}
                onClick={() => setShowQuickTray((cur) => (cur === 'dice' ? null : 'dice'))}
                title="Quick d20 Roll"
                aria-label="Quick d20 Roll"
              >
                <IconRpgD20 />
              </button>
            )}

            {isRpg && rpgConfig?.modules.gear_status && (
              <button
                type="button"
                className={`iconbtn orbit-rpg-cbar-btn${showQuickTray === 'gear' ? ' on' : ''}`}
                onClick={() => setShowQuickTray((cur) => (cur === 'gear' ? null : 'gear'))}
                title="Quick-Use Items & Abilities"
                aria-label="Quick-Use Items and Abilities"
              >
                <IconRpgBag />
              </button>
            )}

            {isRpg && rpgConfig?.modules.phone_sim && (
              <button
                type="button"
                className={`iconbtn orbit-rpg-cbar-btn${showPhone ? ' on' : ''}`}
                onClick={() => {
                  setShowQuickTray(null)
                  setPhoneToast(null)
                  setShowPhone((v) => !v)
                }}
                title="Open In-Story Phone"
                aria-label="Open In-Story Phone"
              >
                <IconRpgPhone />
                {(rpgState?.phone.unreadCount ?? 0) > 0 && <i className="orbit-rpg-unread-dot" aria-hidden="true" />}
              </button>
            )}

            <div className="spacer" />

            {adjustableThinking && thinkingState.family && activeThinkOpt && (
              <Menu
                label={`Thinking depth (${activeThinkOpt.shortLabel})`}
                button={<><IconThink /><span className="pilltext">{activeThinkOpt.shortLabel}</span></>}
              >
                {() => (
                  <div className="thinklist">
                    <ThinkAgentSlider
                      key={`${activeAgentId}::${thinkingState.family!.baseId}`}
                      agent={activeAgentInfo}
                      family={thinkingState.family!}
                      activeIndex={thinkingState.activeIndex}
                      activeModelId={thinkingState.activeModelId}
                      onSelect={(nextModelId) => void updateSettings({ model: nextModelId })}
                    />
                  </div>
                )}
              </Menu>
            )}

            {streaming ? (
              <button type="button" className="send stop" onClick={handleStop} aria-label="Stop" title="Stop">
                <IconStop />
              </button>
            ) : (
              <button type="button" className="send" disabled={!hasDraft} onClick={() => void handleSend()} aria-label="Send">
                <IconUp /><span>Send</span>
              </button>
            )}
          </div>
        </div>
      </footer>
      </>
      )}
      </div>

      {showSettings && (compact ? (
        <div
          className="orbit-drawer-modal-backdrop"
          onClick={() => setShowSettings(false)}
        >
          <aside
            className="orbit-drawer orbit-drawer-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="orbit-surface-head">
              <h3>RP Studio</h3>
              <button type="button" className="iconbtn" onClick={() => setShowSettings(false)}><IconClose /></button>
            </div>
            {studioPanelContent}
          </aside>
        </div>
      ) : (
        <aside className="panel orbit-studio-panel" aria-label="RP Studio settings">
          <div className="panelhead orbit-studio-panelhead">
            <IconSettings />
            <span className="grow">RP Studio</span>
            <button type="button" className="iconbtn" onClick={() => setShowSettings(false)} aria-label="Close RP Studio">
              <IconClose />
            </button>
          </div>
          <div className="orbit-studio-panel-body">
            {studioPanelContent}
          </div>
        </aside>
      ))}

      {phoneToast && !showPhone && (
        <button
          type="button"
          className="orbit-rpg-phone-toast"
          onClick={() => {
            setPhoneToast(null)
            setShowPhone(true)
          }}
        >
          <span className="orbit-rpg-kicker">{phoneToast.from} · TEXT</span>
          <span>{phoneToast.text}</span>
        </button>
      )}

      {isRpg && rpgConfig?.modules.phone_sim && rpgState && showPhone && (
        <OrbitRpgPhone
          state={rpgState}
          personaName={activePersona?.name || session.personaName || 'User'}
          onClose={() => setShowPhone(false)}
          onUpdateState={(next) => void handleUpdateRpgState(next)}
          onSendStoryText={(contactName, text) => {
            void sendCustomTurn(`*[Text to ${contactName}]:* "${text}"`)
          }}
          onPostStoryFeed={(text) => {
            void sendCustomTurn(`*[Posted on Pulse timeline]:* "${text}"`)
          }}
        />
      )}

      {showProxyModal && (
        <OrbitCustomProxyModal
          activeModelId={activeRawModel}
          onClose={() => setShowProxyModal(false)}
          onUsePreset={(gatewayModelId) => void updateSettings({ model: gatewayModelId })}
          say={say}
        />
      )}

      {/* Compact Timelines Switcher for normal/Log chat mode */}
      {!showVnStage && showTimelinesModal && (
        <div className="orbit-vn-modal-backdrop" onClick={() => setShowTimelinesModal(false)}>
          <div className="orbit-vn-branch-modal" onClick={(e) => e.stopPropagation()}>
            <div className="orbit-vn-modal-head">
              <div>
                <div className="orbit-vn-modal-kicker">TIMELINES · {timelineFamily.timelines.length}</div>
                <h3 className="orbit-vn-modal-title">{session.botName}</h3>
              </div>
              <button type="button" className="orbit-vn-modal-close" onClick={() => setShowTimelinesModal(false)}>
                <IconClose />
              </button>
            </div>
            <div className="orbit-vn-timelines" style={{ borderBottom: 0 }}>
              <div className="orbit-vn-timelines-head">
                <span className="orbit-vn-timelines-kicker">Switch timeline</span>
                {session.parentSessionId && !renamingBranch && (
                  <button
                    type="button"
                    className="ghostbtn mono"
                    onClick={() => {
                      setBranchRenameInput(session.branchName || '')
                      setRenamingBranch(true)
                    }}
                  >
                    Rename
                  </button>
                )}
              </div>
              {renamingBranch ? (
                <div className="orbit-vn-timeline-rename-row">
                  <input
                    type="text"
                    value={branchRenameInput}
                    maxLength={80}
                    autoFocus
                    placeholder="Timeline name..."
                    onChange={(e) => setBranchRenameInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void handleSaveBranchRename()
                      if (e.key === 'Escape') setRenamingBranch(false)
                    }}
                  />
                  <button type="button" className="ghostbtn mono" onClick={() => void handleSaveBranchRename()}>
                    Save
                  </button>
                  <button type="button" className="ghostbtn mono" onClick={() => setRenamingBranch(false)}>
                    Cancel
                  </button>
                </div>
              ) : (
                <div className="orbit-vn-timelines-list">
                  {timelineFamily.timelines.map((tl) => {
                    const active = tl.id === session.id
                    const label = tl.id === timelineFamily.root?.id && !tl.branchName
                      ? 'Original'
                      : (tl.branchName || 'Branch')
                    return (
                      <button
                        key={tl.id}
                        type="button"
                        className={`orbit-vn-timeline-item${active ? ' is-active' : ''}`}
                        disabled={active || streaming}
                        onClick={() => {
                          if (active || !onOpenSession) return
                          setShowTimelinesModal(false)
                          onOpenSession(tl)
                        }}
                      >
                        <span className="orbit-vn-timeline-dot" aria-hidden="true" />
                        <span>{label}</span>
                        <span className="orbit-vn-timeline-meta">{active ? messages.length : tl.messageCount}</span>
                      </button>
                    )
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {bookmarkDraft && (
        <div className="orbit-vn-modal-backdrop" onClick={() => setBookmarkDraft(null)}>
          <div className="orbit-vn-branch-modal" onClick={(e) => e.stopPropagation()}>
            <div className="orbit-vn-modal-head">
              <div>
                <div className="orbit-vn-modal-kicker">SCENE BOOKMARK · TURN {bookmarkDraft.turnNum}</div>
                <h3 className="orbit-vn-modal-title">{bookmarkByMsgId.has(bookmarkDraft.msgId) ? 'Edit bookmark' : 'Pin scene'}</h3>
              </div>
              <button type="button" className="orbit-vn-modal-close" onClick={() => setBookmarkDraft(null)}>
                <IconClose />
              </button>
            </div>
            <div className="orbit-vn-branch-body">
              <label className="orbit-field">
                <span>Bookmark label</span>
                <input
                  type="text"
                  className="orbit-input"
                  value={bookmarkDraft.label}
                  maxLength={64}
                  autoFocus
                  placeholder="e.g. Rooftop confession"
                  onChange={(e) => setBookmarkDraft((prev) => (prev ? { ...prev, label: e.target.value } : prev))}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleSaveBookmarkDraft()
                    if (e.key === 'Escape') setBookmarkDraft(null)
                  }}
                />
              </label>
              <div className="orbit-vn-branch-actions">
                {bookmarkByMsgId.has(bookmarkDraft.msgId) && (
                  <button
                    type="button"
                    className="ghostbtn mono"
                    style={{ marginRight: 'auto' }}
                    onClick={() => {
                      const id = bookmarkDraft.msgId
                      setBookmarkDraft(null)
                      void handleRemoveBookmark(id)
                    }}
                  >
                    Remove
                  </button>
                )}
                <button type="button" className="ghostbtn mono" onClick={() => setBookmarkDraft(null)}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="ghostbtn mono"
                  style={{ borderColor: 'rgba(244,244,245,0.42)', color: '#f4f4f5' }}
                  onClick={() => void handleSaveBookmarkDraft()}
                >
                  Save Bookmark
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {branchDraft && (
        <div className="orbit-vn-modal-backdrop" onClick={() => !branchBusy && setBranchDraft(null)}>
          <div className="orbit-vn-branch-modal" onClick={(e) => e.stopPropagation()}>
            <div className="orbit-vn-modal-head">
              <div>
                <div className="orbit-vn-modal-kicker">ALTERNATE TIMELINE · TURN {branchDraft.turnNum}</div>
                <h3 className="orbit-vn-modal-title">Branch locally</h3>
              </div>
              <button
                type="button"
                className="orbit-vn-modal-close"
                disabled={branchBusy}
                onClick={() => setBranchDraft(null)}
              >
                <IconClose />
              </button>
            </div>
            <div className="orbit-vn-branch-body">
              <div className="orbit-vn-branch-preview">{branchDraft.preview}</div>
              <label className="orbit-field">
                <span>Timeline name</span>
                <input
                  type="text"
                  className="orbit-input"
                  value={branchDraft.name}
                  maxLength={80}
                  autoFocus
                  placeholder="e.g. Forgive her"
                  onChange={(e) => setBranchDraft((prev) => (prev ? { ...prev, name: e.target.value } : prev))}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleConfirmBranch()
                    if (e.key === 'Escape' && !branchBusy) setBranchDraft(null)
                  }}
                />
              </label>
              <div className="orbit-vn-branch-actions">
                <button
                  type="button"
                  className="ghostbtn mono"
                  disabled={branchBusy}
                  onClick={() => setBranchDraft(null)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="ghostbtn mono"
                  style={{ borderColor: 'rgba(244,244,245,0.42)', color: '#f4f4f5' }}
                  disabled={branchBusy}
                  onClick={() => void handleConfirmBranch()}
                >
                  {branchBusy ? 'Creating…' : 'Create Branch'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {vnSpritesActor && rpgState && (
        <OrbitVnSpritesModal
          actor={rpgState.actors[vnSpritesActor.name] ?? vnSpritesActor}
          onSaveActor={(nextActor) => {
            const nextState = cloneRpgState(rpgState)
            nextState.actors[nextActor.name] = nextActor
            void handleUpdateRpgState(nextState)
          }}
          onClose={() => setVnSpritesActor(null)}
        />
      )}

      {showVnScenes && rpgState && (
        <OrbitVnScenesModal
          rpgState={rpgState}
          onUpdateState={(next) => void handleUpdateRpgState(next)}
          onClose={() => setShowVnScenes(false)}
        />
      )}

      {showVnGallery && rpgState && (
        <OrbitVnGalleryModal
          rpgState={rpgState}
          onUpdateState={(next) => void handleUpdateRpgState(next)}
          onClose={() => setShowVnGallery(false)}
        />
      )}

      {showPromptInspector && (
        <OrbitPromptInspectorModal
          sessionId={session.id}
          onClose={() => setShowPromptInspector(false)}
        />
      )}

      {zoomAvatar && (
        <div
          className="orbit-vn-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label={zoomAvatar.label}
          onClick={() => setZoomAvatar(null)}
        >
          <img src={zoomAvatar.url} alt={zoomAvatar.label} />
          <div className="orbit-vn-lightbox-cap">{zoomAvatar.label}</div>
        </div>
      )}
    </div>
  )
}
