import { Fragment, type CSSProperties, type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  DEFAULT_ORBIT_CHAT_SETTINGS,
  ORBIT_SAMPLING_DEFAULTS_KEY,
  deleteMessagesFrom,
  editActiveMessageSwipe,
  ensureMessageSwipes,
  parseOrbitRpInline,
  replaceMacros,
  resolveActiveSwipeIdx,
  sanitizeOrbitGenerationPatch,
  switchMessageSwipe,
  type OrbitCard,
  type OrbitChatMessage,
  type OrbitChatSession,
  type OrbitChatSettings,
  type OrbitGlobalPromptPreset,
  type OrbitPersona,
  type OrbitRpSegment,
} from '../../../shared/orbit'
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
    }
  })
}

function OrbitRpProse({ text }: { text: string }) {
  const blocks = String(text || '').split(/\n{2,}/)
  return (
    <div className="orbit-rp-prose">
      {blocks.map((block, bIdx) => (
        <p key={bIdx}>{renderRpSegments(parseOrbitRpInline(block), `b-${bIdx}`)}</p>
      ))}
    </div>
  )
}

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

function OrbitReasoningBlock({ text, live = false }: { text: string; live?: boolean }) {
  const [open, setOpen] = useState(live)
  const [frame, setFrame] = useState(0)
  const scrollRef = useRef<HTMLDivElement>(null)
  const userScrolledUpRef = useRef(false)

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
          {renderReasoningLines(text)}
        </div>
      </div>
    </details>
  )
}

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
  compact = false,
  onTurnSend,
  onBack,
  onOpenBotId,
  onSessionUpdated,
  say,
}: {
  sessionId: string
  personas: OrbitPersona[]
  activePersonaId: string
  compact?: boolean
  onTurnSend?: (messages: OrbitChatMessage[], card: OrbitCard | null, personaName: string) => void
  onBack: () => void
  onOpenBotId: (botId: string) => void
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
  const [input, setInput] = useState('')
  const [streaming, setStreaming] = useState(false)
  const [retryingId, setRetryingId] = useState<string | null>(null)
  const [liveMsg, setLiveMsg] = useState<{ id: string; content: string; reasoning: string } | null>(null)

  // Message editing & Settings Drawer
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null)
  const [editDraft, setEditDraft] = useState('')
  const [showSettings, setShowSettings] = useState(false)
  const [drawerTab, setDrawerTab] = useState<'settings' | 'memory' | 'customize'>('settings')
  const [showPresetMenu, setShowPresetMenu] = useState(false)
  const [showAdvSampling, setShowAdvSampling] = useState(false)
  const [showProxyModal, setShowProxyModal] = useState(false)
  const [forbiddenInput, setForbiddenInput] = useState('')
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [confirmDeleteMsgId, setConfirmDeleteMsgId] = useState<string | null>(null)
  const [brokenAvatars, setBrokenAvatars] = useState<Record<string, boolean>>({})
  const [bgDragOver, setBgDragOver] = useState(false)
  const [summarizing, setSummarizing] = useState(false)
  const [summaryDraft, setSummaryDraft] = useState<string | null>(null)
  const [summaryTiming, setSummaryTiming] = useState<{
    totalMs: number
    ttftMs: number
    msgCount: number
    incremental: boolean
    upToDate?: boolean
  } | null>(null)

  const streamEndRef = useRef<HTMLDivElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const bgFileInputRef = useRef<HTMLInputElement>(null)
  const presetWrapRef = useRef<HTMLDivElement>(null)
  const settingsTimerRef = useRef<number | null>(null)
  const pendingSessionRef = useRef<OrbitChatSession | null>(null)

  useEffect(() => {
    let alive = true
    setLoading(true)
    Promise.all([
      desk.call('orbit:session:get', sessionId) as Promise<{ session: OrbitChatSession; messages: OrbitChatMessage[] } | null>,
      desk.call('orbit:models') as Promise<GatewayModel[]>,
    ])
      .then(async ([sessData, modelList]) => {
        if (!alive) return
        setModels(Array.isArray(modelList) ? modelList : [])
        if (!sessData) return
        let loadedSession = sessData.session
        if (compact && activePersonaId) {
          const forcedPersona = personas.find((p) => p.id === activePersonaId)
          if (forcedPersona && loadedSession.personaId !== forcedPersona.id) {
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
        setForbiddenInput((loadedSession.settings.forbiddenWords || []).join(', '))
        const bot = (await desk.call('orbit:bot', loadedSession.botId)) as OrbitCard | null
        if (alive && bot) setCard(bot)
      })
      .finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [sessionId])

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
        setLiveMsg({ id: ev.messageId, content: ev.content || '', reasoning: ev.reasoning || '' })
      } else if (ev.kind === 'done') {
        setStreaming(false)
        setRetryingId(null)
        setLiveMsg(null)
        if (ev.message) {
          setMessages((prev) =>
            prev.some((m) => m.id === ev.message!.id)
              ? prev.map((m) => (m.id === ev.message!.id ? ev.message! : m))
              : [...prev, ev.message!],
          )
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

  useLayoutEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    const maxH = 240
    el.style.height = `${Math.min(el.scrollHeight, maxH)}px`
    el.style.overflowY = el.scrollHeight > maxH ? 'auto' : 'hidden'
  }, [input, loading, session?.id])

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

  const handleSend = async () => {
    if (!session || streaming) return
    const text = input.trim()
    if (!text) return

    const userMsg: OrbitChatMessage = {
      id: `msg_${Date.now().toString(36)}_u`,
      role: 'user',
      author: activePersona?.name || 'User',
      avatar: activePersona?.avatar || '',
      content: text,
      timestamp: Date.now(),
    }
    const nextMsgs = [...messages, userMsg]
    setMessages(nextMsgs)
    setInput('')
    onTurnSend?.(nextMsgs, card, activePersona?.name || session.personaName || 'User')

    setStreaming(true)
    setLiveMsg({ id: 'pending', content: '', reasoning: '' })
    try {
      await desk.call('orbit:chat:send', session.id, text, session.settings.model || undefined, userMsg.id)
    } catch (e) {
      setStreaming(false)
      setLiveMsg(null)
      say(e instanceof Error ? e.message : 'Generation failed')
    }
  }

  const handleRegenerate = async () => {
    if (!session || streaming) return
    const last = messages[messages.length - 1]
    const targetId = messages.length > 1 && last?.role === 'assistant' ? last.id : null
    setRetryingId(targetId)
    setStreaming(true)
    setLiveMsg({ id: targetId || 'pending', content: '', reasoning: '' })
    try {
      await desk.call('orbit:chat:regenerate', session.id, session.settings.model || undefined)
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

  const handleSwitchSwipe = async (msgId: string, delta: number) => {
    if (!session || streaming) return
    const next = messages.map((m) => {
      if (m.id !== msgId) return m
      const idx = resolveActiveSwipeIdx(m)
      return switchMessageSwipe(m, idx + delta)
    })
    await persist(session, next)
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
    await persist(session, next)
    say('Message updated')
  }

  const handleDeleteMsg = async (msgId: string) => {
    if (!session || streaming) return
    const { next } = deleteMessagesFrom(messages, msgId)
    await persist(session, next)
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
        upToDate?: boolean
        error?: string
        timing?: { totalMs: number; ttftMs: number; msgCount: number; incremental: boolean }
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
      }
      setSession((prev) =>
        prev
          ? { ...prev, settings: { ...DEFAULT_ORBIT_CHAT_SETTINGS, ...prev.settings, ...patch } }
          : prev,
      )
      setSummarizing(false)
      void updateSettings(patch)
      say('Chat memory updated.')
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

  const studioPanelContent = (
    <>
      <div className="orbit-drawer-tabs" role="tablist" aria-label="RP Studio sections">
        {(['settings', 'memory', 'customize'] as const).map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={drawerTab === t}
            className={`orbit-drawer-tab${drawerTab === t ? ' on' : ''}`}
            onClick={() => {
              setDrawerTab(t)
              setShowPresetMenu(false)
            }}
          >
            {t === 'settings' ? 'Settings' : t === 'memory' ? 'Memory' : 'Customize'}
          </button>
        ))}
      </div>

      {drawerTab === 'settings' && (
        <>
          <div className="orbit-drawer-section">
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

            {settings.globalPromptPreset === 'Custom' && (
              <label className="orbit-field">
                <span>Custom System Directives</span>
                <textarea
                  className="orbit-textarea"
                  value={settings.customSystemPrompt || ''}
                  onChange={(e) => void updateSettings({ customSystemPrompt: e.target.value }, { debounce: true })}
                />
              </label>
            )}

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
                      localStorage.setItem(ORBIT_SAMPLING_DEFAULTS_KEY, JSON.stringify(clean))
                      say('Saved as default for new chats')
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
                max={128000}
                step={2048}
                defaultValue={DEFAULT_ORBIT_CHAT_SETTINGS.contextSize}
                format={(v) => v.toLocaleString()}
                onChange={(v) => void updateSettings({ contextSize: v }, { debounce: true })}
              />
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

      {drawerTab === 'memory' && (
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
                      void updateSettings({ memorySummary: '', lastSummarizedMsgId: '' })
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
                  : `${(summaryTiming.totalMs / 1000).toFixed(2)}s · TTFT ${(summaryTiming.ttftMs / 1000).toFixed(2)}s · ${summaryTiming.incremental ? `${summaryTiming.msgCount} new` : `${summaryTiming.msgCount} msgs`}`}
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

      {drawerTab === 'customize' && (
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
      )}
    </>
  )

  return (
    <div className={`orbit-chat-studio${compact ? ' compact' : ''}${showSettings && !compact ? ' with-panel' : ''}`}>
      <div className="orbit-chat-main">
      {!compact && !safeCustomBgUrl(settings.customBg) && <KoiPond className="orbit-chat-koi" />}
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
          <button
            type="button"
            className="orbit-chat-ident"
            onClick={() => onOpenBotId(session.botId)}
            title="View Character Card & Definition"
          >
            <b>{session.botName}</b>
          </button>
        )}

        <div className="orbit-chat-controls">
          <button
            type="button"
            className={`iconbtn${showSettings ? ' on' : ''}`}
            onClick={() => setShowSettings((v) => !v)}
            title="RP Studio Settings"
            aria-label="RP Studio Settings"
          >
            <IconSettings />
          </button>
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
            return (
              <div key={m.id} className={`orbit-msg-row ${isBot ? 'bot' : 'user'}`}>
                <div className="orbit-msg-ava">
                  {m.avatar && !brokenAvatars[m.avatar] ? (
                    <img
                      src={m.avatar}
                      alt=""
                      onError={() => setBrokenAvatars((prev) => (prev[m.avatar!] ? prev : { ...prev, [m.avatar!]: true }))}
                    />
                  ) : (
                    <OrbitCardFallbackAscii name={m.author} />
                  )}
                </div>

                <div className="orbit-msg-col">
                  <div className="orbit-msg-head">
                    <b>{m.author}</b>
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
                        <div className="orbit-prose">Streaming…</div>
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
            )
          })}

          {streaming && liveMsg && !retryingId && (
            <div className="orbit-msg-row bot">
              <div className="orbit-msg-ava">
                {session.botAvatar && !brokenAvatars[session.botAvatar] ? (
                  <img
                    src={session.botAvatar}
                    alt=""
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
        <div className="composer orbit-rp-composer">
          <textarea
            ref={textareaRef}
            rows={1}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                void handleSend()
              }
            }}
            placeholder="Enter to send. Shift+Enter for linebreak."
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
              <button type="button" className="send" disabled={!input.trim()} onClick={() => void handleSend()} aria-label="Send">
                <IconUp /><span>Send</span>
              </button>
            )}
          </div>
        </div>
      </footer>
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

      {showProxyModal && (
        <OrbitCustomProxyModal
          activeModelId={activeRawModel}
          onClose={() => setShowProxyModal(false)}
          onUsePreset={(gatewayModelId) => void updateSettings({ model: gatewayModelId })}
          say={say}
        />
      )}
    </div>
  )
}
