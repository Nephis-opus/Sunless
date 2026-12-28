import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type {
  CollabChatEvent,
  CollabChatMessage,
  CollabChatThreadSummary,
  CollabSessionState,
} from '../../shared/collab'
import { desk } from '../lib/desk'
import { IconBack, IconCheck, IconClose, IconCopy, IconForward, IconPin, IconTrash } from '../ui/icons'
import { EMOJI_GROUPS, emojiShortcode, isEmojiOnly, replaceShortcodes, searchEmojis, type EmojiEntry } from './collabEmojis'
import { gotoCollabLocation } from './orbit/OrbitCollabButton'

const QUICK_KEY = 'sl.collab.quick-emojis.v1'
const RECT_KEY = 'sl.collab.chat-rect.v1'
const DEFAULT_QUICK = ['😭', '✅', '🔥']

type PanelRect = { x: number; y: number; w: number; h: number }
const MIN_W = 280
const MIN_H = 260
const EDGE_PAD = 10

function defaultRect(): PanelRect {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280
  const vh = typeof window !== 'undefined' ? window.innerHeight : 720
  const w = Math.max(MIN_W, Math.min(390, vw - EDGE_PAD * 2))
  const h = Math.max(MIN_H, Math.min(Math.round(vh * 0.52), vh - 48))
  return { x: Math.max(EDGE_PAD, vw - w - 12), y: Math.max(EDGE_PAD, vh - h - 12), w, h }
}

function clampRect(r: PanelRect): PanelRect {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280
  const vh = typeof window !== 'undefined' ? window.innerHeight : 720
  const maxW = Math.max(MIN_W, vw - EDGE_PAD * 2)
  const maxH = Math.max(MIN_H, vh - EDGE_PAD * 2)
  const w = Math.max(MIN_W, Math.min(maxW, Math.round(r.w)))
  const h = Math.max(MIN_H, Math.min(maxH, Math.round(r.h)))
  const x = Math.max(EDGE_PAD, Math.min(vw - w - EDGE_PAD, Math.round(r.x)))
  const y = Math.max(EDGE_PAD, Math.min(vh - h - EDGE_PAD, Math.round(r.y)))
  return { x, y, w, h }
}

function loadRect(): PanelRect {
  try {
    const raw = JSON.parse(localStorage.getItem(RECT_KEY) || 'null')
    if (
      raw &&
      typeof raw.x === 'number' &&
      typeof raw.y === 'number' &&
      typeof raw.w === 'number' &&
      typeof raw.h === 'number'
    ) {
      return clampRect(raw)
    }
  } catch {}
  return defaultRect()
}

function saveRect(r: PanelRect) {
  try { localStorage.setItem(RECT_KEY, JSON.stringify(r)) } catch {}
}

const AVATAR_TONES = ['#3b4252', '#4c3f5c', '#2e4a47', '#4f3a3a', '#35485c', '#4a4532', '#3f3d56', '#334d3e']

function avatarTone(seed: string): string {
  let h = 0
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) | 0
  return AVATAR_TONES[Math.abs(h) % AVATAR_TONES.length]
}

function loadQuickEmojis(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(QUICK_KEY) || 'null')
    if (Array.isArray(raw) && raw.length === 3 && raw.every((x) => typeof x === 'string' && x.length > 0)) {
      return raw
    }
  } catch {}
  return DEFAULT_QUICK
}

function saveQuickEmoji(emoji: string, current: string[]): string[] {
  const next = [emoji, ...current.filter((e) => e !== emoji)].slice(0, 3)
  try { localStorage.setItem(QUICK_KEY, JSON.stringify(next)) } catch {}
  return next
}

function formatTime12(ts: number): string {
  const d = new Date(ts)
  let h = d.getHours()
  const m = String(d.getMinutes()).padStart(2, '0')
  const ampm = h >= 12 ? 'pm' : 'am'
  h = h % 12
  if (h === 0) h = 12
  return `${String(h).padStart(2, '0')}:${m} ${ampm}`
}

function formatDayLabel(ts: number): string {
  const d = new Date(ts)
  const now = new Date()
  const startOf = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const diffDays = Math.round((startOf(now) - startOf(d)) / 86_400_000)
  if (diffDays === 0) return 'Today'
  if (diffDays === 1) return 'Yesterday'
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: d.getFullYear() !== now.getFullYear() ? 'numeric' : undefined })
}

function sameDay(a: number, b: number): boolean {
  const da = new Date(a)
  const db = new Date(b)
  return da.getFullYear() === db.getFullYear() && da.getMonth() === db.getMonth() && da.getDate() === db.getDate()
}

function Avatar({ src, name, seed, size = 36 }: { src?: string; name: string; seed: string; size?: number }) {
  const [broken, setBroken] = useState(false)
  useEffect(() => { setBroken(false) }, [src])
  if (src && !broken) {
    return (
      <img
        src={src}
        alt=""
        width={size}
        height={size}
        className="cc-avatar-img"
        style={{ width: size, height: size }}
        onError={() => setBroken(true)}
      />
    )
  }
  return (
    <div
      className="cc-avatar-fallback"
      style={{ width: size, height: size, fontSize: Math.max(9, Math.round(size * 0.42)), background: avatarTone(seed || name) }}
      aria-hidden="true"
    >
      {(name || 'F').trim().slice(0, 1).toUpperCase()}
    </div>
  )
}

function EmojiPicker({
  onPick,
  onClose,
}: {
  onPick: (emoji: string) => void
  onClose: () => void
}) {
  const [query, setQuery] = useState('')
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); onClose() }
    }
    window.addEventListener('mousedown', onDown, true)
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('mousedown', onDown, true)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [onClose])

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return EMOJI_GROUPS
    return EMOJI_GROUPS
      .map((g) => ({
        label: g.label,
        entries: g.entries.filter((e) =>
          e.name.toLowerCase().includes(q) ||
          (e.aliases ?? []).some((a) => a.toLowerCase().includes(q)),
        ),
      }))
      .filter((g) => g.entries.length > 0)
  }, [query])

  return (
    <div ref={ref} className="cc-emoji-pop" role="dialog" aria-label="Pick an emoji">
      <input
        type="text"
        className="cc-emoji-search"
        placeholder="Search emoji…"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        autoFocus
      />
      <div className="cc-emoji-scroll">
        {groups.map((g) => (
          <div key={g.label} className="cc-emoji-group">
            <div className="cc-emoji-cat">{g.label}</div>
            <div className="cc-emoji-grid">
              {g.entries.map((entry) => (
                <button
                  key={`${g.label}-${entry.name}`}
                  type="button"
                  className="cc-emoji-cell"
                  onClick={() => onPick(entry.emoji)}
                  title={`:${entry.name}:`}
                >
                  {entry.emoji}
                </button>
              ))}
            </div>
          </div>
        ))}
        {!groups.length && <div className="cc-emoji-empty">No matching emoji</div>}
      </div>
    </div>
  )
}

function formatNameList(names: string[]): string {
  if (names.length === 0) return 'Someone'
  if (names.length === 1) return names[0]
  if (names.length === 2) return `${names[0]} and ${names[1]}`
  if (names.length === 3) return `${names[0]}, ${names[1]}, and ${names[2]}`
  return `${names[0]}, ${names[1]}, ${names[2]}, and ${names.length - 3} more`
}

export function CollabChatPanel({
  open,
  collab,
  onClose,
  onClearUnread,
  onToast,
}: {
  open: boolean
  collab: CollabSessionState | null
  onClose: () => void
  onClearUnread: () => void
  onToast?: (msg: string) => void
}) {
  const [threads, setThreads] = useState<CollabChatThreadSummary[]>([])
  const [selectedRoomKey, setSelectedRoomKey] = useState<string>('')
  const [messages, setMessages] = useState<CollabChatMessage[]>([])
  const [draft, setDraft] = useState('')
  const [replyTo, setReplyTo] = useState<CollabChatMessage | null>(null)
  const [panelMode, setPanelMode] = useState<'chat' | 'list'>('chat')
  const [pickerFor, setPickerFor] = useState<string | null>(null) // messageId | 'composer' | null
  const [quickEmojis, setQuickEmojis] = useState<string[]>(loadQuickEmojis)
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [flashId, setFlashId] = useState<string | null>(null)
  const [typingMap, setTypingMap] = useState<Record<string, { name: string; until: number }>>({})
  const [confirmDelThread, setConfirmDelThread] = useState<string | null>(null)
  const [hoveredReact, setHoveredReact] = useState<{
    emoji: string
    userIds: string[]
    left: number
    top: number
  } | null>(null)
  const [emojiAc, setEmojiAc] = useState<{
    query: string
    start: number
    end: number
    items: EmojiEntry[]
    idx: number
  } | null>(null)
  const [rect, setRect] = useState<PanelRect>(loadRect)
  const [interacting, setInteracting] = useState(false)
  const rectRef = useRef<PanelRect>(rect)
  useEffect(() => { rectRef.current = rect }, [rect])

  // Keep panel inside viewport if window shrinks/resizes.
  useEffect(() => {
    const onResize = () => setRect((cur) => clampRect(cur))
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  const startDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    if ((e.target as HTMLElement).closest('button')) return
    e.preventDefault()
    const startX = e.clientX
    const startY = e.clientY
    const origin = rectRef.current
    setInteracting(true)
    const onMove = (ev: PointerEvent) => {
      const next = clampRect({
        ...origin,
        x: origin.x + (ev.clientX - startX),
        y: origin.y + (ev.clientY - startY),
      })
      setRect(next)
    }
    const onUp = () => {
      setInteracting(false)
      saveRect(rectRef.current)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  const startResize = (dir: 'n' | 's' | 'e' | 'w' | 'nw' | 'ne' | 'sw' | 'se') => (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    const startX = e.clientX
    const startY = e.clientY
    const origin = rectRef.current
    const vw = window.innerWidth
    const vh = window.innerHeight
    setInteracting(true)
    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX
      const dy = ev.clientY - startY
      let { x, y, w, h } = origin
      if (dir.includes('e')) {
        w = Math.max(MIN_W, Math.min(vw - x - EDGE_PAD, origin.w + dx))
      }
      if (dir.includes('s')) {
        h = Math.max(MIN_H, Math.min(vh - y - EDGE_PAD, origin.h + dy))
      }
      if (dir.includes('w')) {
        const right = origin.x + origin.w
        const nextX = Math.max(EDGE_PAD, Math.min(right - MIN_W, origin.x + dx))
        x = nextX
        w = right - nextX
      }
      if (dir.includes('n')) {
        const bottom = origin.y + origin.h
        const nextY = Math.max(EDGE_PAD, Math.min(bottom - MIN_H, origin.y + dy))
        y = nextY
        h = bottom - nextY
      }
      setRect({ x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) })
    }
    const onUp = () => {
      setInteracting(false)
      saveRect(rectRef.current)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  const resetPanelRect = () => {
    const next = defaultRect()
    setRect(next)
    saveRect(next)
  }

  const listRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const lastTypingSentRef = useRef(0)
  const typingClearTimerRef = useRef<number | null>(null)
  const stickToBottomRef = useRef(true)

  const liveRoomKey = collab?.active ? (collab.roomKey || '') : ''
  const activeRoomKey = selectedRoomKey || liveRoomKey || threads[0]?.roomKey || ''
  const isViewingLive = Boolean(liveRoomKey && activeRoomKey === liveRoomKey)
  const selfId = collab?.selfId || ''

  // Build live lookup maps for names & avatars so reaction tooltips and older saved messages stay accurate.
  const { nameById, avatarById } = useMemo(() => {
    const names = new Map<string, string>()
    const avatars = new Map<string, string>()
    for (const m of messages) {
      if (m.senderId && m.senderName) names.set(m.senderId, m.senderName)
      if (m.senderId && m.senderAvatar) avatars.set(m.senderId, m.senderAvatar)
    }
    for (const p of collab?.peers ?? []) {
      if (p.id && p.name) names.set(p.id, p.name)
      if (p.id && p.avatar) avatars.set(p.id, p.avatar)
    }
    if (selfId) {
      if (collab?.selfName) names.set(selfId, collab.selfName)
      if (collab?.selfAvatar) avatars.set(selfId, collab.selfAvatar)
    }
    return { nameById: names, avatarById: avatars }
  }, [messages, collab?.peers, collab?.selfName, collab?.selfAvatar, selfId])

  const resolveAvatar = (senderId: string, stored?: string) =>
    stored || avatarById.get(senderId) || ''

  const activeThread = useMemo(
    () => threads.find((t) => t.roomKey === activeRoomKey) ?? null,
    [threads, activeRoomKey],
  )

  const headerTitle = isViewingLive
    ? (collab?.targetName || activeThread?.title || 'Shared room')
    : (activeThread?.title || 'Room chat')

  const refreshThreads = useCallback(async () => {
    try {
      const list = (await desk.call('collab:chat:threads')) as CollabChatThreadSummary[]
      setThreads(Array.isArray(list) ? list : [])
    } catch {}
  }, [])

  const loadMessages = useCallback(async (roomKey: string) => {
    if (!roomKey) {
      setMessages([])
      return
    }
    try {
      const list = (await desk.call('collab:chat:messages', roomKey)) as CollabChatMessage[]
      setMessages(Array.isArray(list) ? list : [])
    } catch {}
  }, [])

  // Auto-switch to live room when opening or starting a new collab session.
  useEffect(() => {
    if (open) {
      onClearUnread()
      void refreshThreads()
      if (liveRoomKey) {
        setSelectedRoomKey(liveRoomKey)
        setPanelMode('chat')
      }
    }
  }, [open, liveRoomKey, onClearUnread, refreshThreads])

  useEffect(() => {
    if (!open) return
    void loadMessages(activeRoomKey)
    setReplyTo(null)
    setPickerFor(null)
    stickToBottomRef.current = true
  }, [open, activeRoomKey, loadMessages])

  // Subscribe to live chat events.
  useEffect(() => {
    const off = desk.on('collab:chat', (raw) => {
      const evt = raw as CollabChatEvent | null
      if (!evt) return
      if (evt.type === 'message') {
        setThreads((prev) => {
          const rest = prev.filter((t) => t.roomKey !== evt.roomKey)
          return [evt.thread, ...rest].sort((a, b) => (b.lastMessageAt || b.updatedAt) - (a.lastMessageAt || a.updatedAt))
        })
        if (evt.roomKey === activeRoomKey) {
          setMessages((prev) => {
            const idx = prev.findIndex((m) => m.id === evt.message.id)
            if (idx >= 0) {
              const next = [...prev]
              next[idx] = evt.message
              return next
            }
            return [...prev, evt.message].sort((a, b) => a.at - b.at)
          })
          // Clear typing badge for sender.
          setTypingMap((prev) => {
            if (!prev[evt.message.senderId]) return prev
            const next = { ...prev }
            delete next[evt.message.senderId]
            return next
          })
          if (open) onClearUnread()
        }
        return
      }
      if (evt.type === 'reaction') {
        if (evt.roomKey === activeRoomKey) {
          setMessages((prev) => prev.map((m) => (m.id === evt.messageId ? { ...m, reactions: evt.reactions } : m)))
        }
        return
      }
      if (evt.type === 'delete') {
        if (evt.roomKey === activeRoomKey) {
          setMessages((prev) => prev.map((m) => (m.id === evt.messageId ? { ...m, deleted: true, text: '' } : m)))
        }
        return
      }
      if (evt.type === 'history') {
        setThreads((prev) => {
          const rest = prev.filter((t) => t.roomKey !== evt.roomKey)
          return [evt.thread, ...rest].sort((a, b) => (b.lastMessageAt || b.updatedAt) - (a.lastMessageAt || a.updatedAt))
        })
        if (evt.roomKey === activeRoomKey) {
          setMessages(evt.messages)
        }
        return
      }
      if (evt.type === 'typing' && evt.roomKey === activeRoomKey) {
        setTypingMap((prev) => {
          const next = { ...prev }
          if (evt.typing) {
            next[evt.peerId] = { name: evt.name, until: Date.now() + 5000 }
          } else {
            delete next[evt.peerId]
          }
          return next
        })
        return
      }
      if (evt.type === 'activity' && evt.roomKey === activeRoomKey) {
        const actId = `act-${evt.peerId}`
        const actMsg: CollabChatMessage = {
          id: actId,
          roomKey: evt.roomKey,
          senderId: 'system',
          senderName: 'System',
          senderAvatar: '',
          senderRole: 'guest',
          text: evt.text,
          reactions: [],
          at: evt.at,
          system: true,
          ...(evt.location ? { systemAction: { label: `Go to ${evt.location.label}`, location: evt.location } } : {}),
        }
        setMessages((prev) => {
          // Coalesce per-peer page switches in place so rapid tab clicking stays tidy.
          const rest = prev.filter((m) => m.id !== actId)
          return [...rest, actMsg].sort((a, b) => a.at - b.at)
        })
      }
    })
    return off
  }, [activeRoomKey, open, onClearUnread])

  // Expire stale typing indicators.
  useEffect(() => {
    const t = window.setInterval(() => {
      const now = Date.now()
      setTypingMap((prev) => {
        let changed = false
        const next: typeof prev = {}
        for (const [k, v] of Object.entries(prev)) {
          if (v.until > now) next[k] = v
          else changed = true
        }
        return changed ? next : prev
      })
    }, 1000)
    return () => window.clearInterval(t)
  }, [])

  const handleTogglePin = async (roomKey: string) => {
    try {
      const updated = (await desk.call('collab:chat:pinThread', roomKey)) as CollabChatThreadSummary | null
      if (!updated) return
      setThreads((prev) =>
        [...prev.map((t) => (t.roomKey === roomKey ? updated : t))].sort((a, b) => {
          if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1
          return (b.lastMessageAt || b.updatedAt) - (a.lastMessageAt || a.updatedAt)
        }),
      )
    } catch {}
  }

  // Escape closes drawer when no inner popover/reply/autocomplete is active.
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      if (pickerFor || emojiAc || replyTo) return
      onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, pickerFor, emojiAc, replyTo, onClose])

  // Keep scrolled to bottom when new messages arrive and user is near bottom.
  useEffect(() => {
    if (!open || !listRef.current) return
    if (stickToBottomRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight
    }
  }, [messages.length, open, activeRoomKey])

  const onScroll = () => {
    const el = listRef.current
    if (!el) return
    stickToBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 90
    if (hoveredReact) setHoveredReact(null)
  }

  const sendTypingPulse = (isTyping: boolean) => {
    if (!isViewingLive) return
    if (isTyping) {
      const now = Date.now()
      if (now - lastTypingSentRef.current >= 2200) {
        lastTypingSentRef.current = now
        void desk.call('collab:chat:typing', true).catch(() => {})
      }
      if (typingClearTimerRef.current) window.clearTimeout(typingClearTimerRef.current)
      typingClearTimerRef.current = window.setTimeout(() => {
        lastTypingSentRef.current = 0
        void desk.call('collab:chat:typing', false).catch(() => {})
      }, 3200)
    } else {
      lastTypingSentRef.current = 0
      if (typingClearTimerRef.current) {
        window.clearTimeout(typingClearTimerRef.current)
        typingClearTimerRef.current = null
      }
      void desk.call('collab:chat:typing', false).catch(() => {})
    }
  }

  const updateEmojiAutocomplete = (value: string, cursor: number | null) => {
    const pos = typeof cursor === 'number' ? cursor : value.length
    const before = value.slice(0, pos)
    const m = before.match(/(?:^|[\s(]):([a-z0-9_+-]{1,32})$/i)
    if (!m) {
      setEmojiAc(null)
      return
    }
    const query = m[1]
    const items = searchEmojis(query, 8)
    if (!items.length) {
      setEmojiAc(null)
      return
    }
    const start = pos - query.length - 1
    setEmojiAc((prev) => ({
      query,
      start,
      end: pos,
      items,
      idx: prev && prev.query === query ? Math.min(prev.idx, items.length - 1) : 0,
    }))
  }

  const applyEmojiAutocomplete = (entry: EmojiEntry) => {
    if (!emojiAc) return
    const next = draft.slice(0, emojiAc.start) + entry.emoji + draft.slice(emojiAc.end)
    const nextCursor = emojiAc.start + entry.emoji.length
    setDraft(next)
    setEmojiAc(null)
    requestAnimationFrame(() => {
      if (inputRef.current) {
        inputRef.current.focus()
        inputRef.current.setSelectionRange(nextCursor, nextCursor)
      }
    })
  }

  const handleSend = async () => {
    const raw = draft.trim()
    if (!raw || !activeRoomKey) return
    const text = replaceShortcodes(raw)
    setDraft('')
    setEmojiAc(null)
    const rep = replyTo
    setReplyTo(null)
    sendTypingPulse(false)
    stickToBottomRef.current = true
    try {
      const res = (await desk.call('collab:chat:send', {
        text,
        replyToId: rep?.id,
        roomKey: activeRoomKey,
      })) as { ok: boolean; error?: string }
      if (!res?.ok) {
        setDraft(raw)
        if (rep) setReplyTo(rep)
        onToast?.(res?.error || 'Could not send message')
      }
    } catch {
      setDraft(raw)
      if (rep) setReplyTo(rep)
      onToast?.('Could not send message')
    }
    inputRef.current?.focus()
  }

  const handleReact = async (messageId: string, emoji: string) => {
    if (!activeRoomKey) return
    setHoveredReact(null)
    setQuickEmojis((cur) => saveQuickEmoji(emoji, cur))
    setPickerFor(null)
    await desk.call('collab:chat:react', { messageId, emoji, roomKey: activeRoomKey }).catch(() => {})
  }

  const handleDelete = async (messageId: string) => {
    if (!activeRoomKey) return
    await desk.call('collab:chat:delete', { messageId, roomKey: activeRoomKey }).catch(() => {})
  }

  const handleCopy = async (m: CollabChatMessage) => {
    try {
      await navigator.clipboard.writeText(m.text)
      setCopiedId(m.id)
      setTimeout(() => setCopiedId((id) => (id === m.id ? null : id)), 1500)
    } catch {}
  }

  const jumpToMessage = (messageId: string) => {
    const el = listRef.current?.querySelector<HTMLElement>(`[data-msg-id="${CSS.escape(messageId)}"]`)
    if (!el) return
    el.scrollIntoView({ behavior: 'smooth', block: 'center' })
    setFlashId(messageId)
    window.setTimeout(() => setFlashId((cur) => (cur === messageId ? null : cur)), 1300)
  }

  const handleDeleteThread = async (roomKey: string) => {
    if (confirmDelThread !== roomKey) {
      setConfirmDelThread(roomKey)
      return
    }
    await desk.call('collab:chat:deleteThread', roomKey).catch(() => {})
    setConfirmDelThread(null)
    const remaining = threads.filter((t) => t.roomKey !== roomKey)
    setThreads(remaining)
    if (selectedRoomKey === roomKey) {
      setSelectedRoomKey(liveRoomKey || remaining[0]?.roomKey || '')
    }
  }

  const typingNames = Object.values(typingMap).map((v) => v.name)
  const typingLabel = typingNames.length === 1
    ? `${typingNames[0]} is typing…`
    : typingNames.length === 2
      ? `${typingNames[0]} and ${typingNames[1]} are typing…`
      : typingNames.length > 2
        ? 'Several people are typing…'
        : ''

  if (!open) return null

  const sortedThreads = [...threads].sort((a, b) => {
    if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1
    return (b.lastMessageAt || b.updatedAt) - (a.lastMessageAt || a.updatedAt)
  })

  return (
    <aside
      className={`collab-chat-dock${interacting ? ' is-interacting' : ''}`}
      style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h }}
      aria-label="Collaborator chat"
    >
      {/* 8-way resize handles */}
      <div className="cc-rz cc-rz-n" onPointerDown={startResize('n')} aria-hidden="true" />
      <div className="cc-rz cc-rz-s" onPointerDown={startResize('s')} aria-hidden="true" />
      <div className="cc-rz cc-rz-e" onPointerDown={startResize('e')} aria-hidden="true" />
      <div className="cc-rz cc-rz-w" onPointerDown={startResize('w')} aria-hidden="true" />
      <div className="cc-rz cc-rz-nw" onPointerDown={startResize('nw')} aria-hidden="true" />
      <div className="cc-rz cc-rz-ne" onPointerDown={startResize('ne')} aria-hidden="true" />
      <div className="cc-rz cc-rz-sw" onPointerDown={startResize('sw')} aria-hidden="true" />
      <div className="cc-rz cc-rz-se" onPointerDown={startResize('se')} aria-hidden="true" />

      <div
        className="cc-head is-draggable"
        onPointerDown={startDrag}
        onDoubleClick={(e) => {
          if (!(e.target as HTMLElement).closest('button')) resetPanelRect()
        }}
        title="Drag to move · Double-click to reset position"
      >
        <div className="cc-head-left">
          {panelMode === 'chat' ? (
            <div className="cc-head-bar">
              <button
                type="button"
                className="cc-icon-btn"
                onClick={() => { setPanelMode('list'); setConfirmDelThread(null); void refreshThreads() }}
                title="All room chats"
                aria-label="All room chats"
              >
                <IconBack />
              </button>
              <button
                type="button"
                className="cc-channel-btn"
                onClick={() => { setPanelMode('list'); setConfirmDelThread(null); void refreshThreads() }}
                title="Switch between saved room chats"
              >
                <span className={`cc-live-dot${isViewingLive ? ' on' : ''}`} aria-hidden="true" />
                <span className="cc-channel-name">{headerTitle}</span>
              </button>
            </div>
          ) : (
            <div className="cc-head-bar">
              <span className="cc-list-title">Room Chats</span>
              <span className="cc-list-count">{sortedThreads.length}</span>
            </div>
          )}
        </div>

        <div className="cc-head-right">
          {panelMode === 'chat' && isViewingLive && (
            <span className="cc-peer-count" title="People currently in this room">
              {(collab?.peers.length ?? 0) + 1} live
            </span>
          )}
          <button
            type="button"
            className="cc-icon-btn"
            onClick={onClose}
            title="Close chat panel"
            aria-label="Close chat panel"
          >
            <IconClose />
          </button>
        </div>
      </div>

      {panelMode === 'list' ? (
        <div className="cc-thread-list" role="list" aria-label="Saved room chats">
          {liveRoomKey && !sortedThreads.some((t) => t.roomKey === liveRoomKey) && (
            <div className={`cc-dm-row${activeRoomKey === liveRoomKey ? ' on' : ''}`}>
              <button
                type="button"
                className="cc-dm-main"
                onClick={() => { setSelectedRoomKey(liveRoomKey); setPanelMode('chat') }}
              >
                <div className="cc-dm-avatar-wrap">
                  <Avatar src={collab?.selfAvatar} name={collab?.targetName || 'Room'} seed={liveRoomKey} size={36} />
                  <i className="cc-dm-presence on" aria-hidden="true" />
                </div>
                <div className="cc-dm-meta">
                  <b>{collab?.targetName || 'Active room'}</b>
                  <span>{(collab?.peers.length ?? 0) + 1} Members · Live</span>
                </div>
              </button>
            </div>
          )}

          {sortedThreads.map((t) => {
            const live = t.roomKey === liveRoomKey
            const avs = t.memberAvatars && t.memberAvatars.length > 0 ? t.memberAvatars : []
            const count = live ? Math.max(t.memberCount || 0, (collab?.peers.length ?? 0) + 1) : (t.memberCount || 0)
            const sub = live
              ? `${count} Members · Live`
              : count >= 2
                ? `${count} Members`
                : t.lastMessageText
                  ? t.lastMessageText
                  : `${t.messageCount} messages`

            return (
              <div
                key={t.roomKey}
                role="listitem"
                className={`cc-dm-row${activeRoomKey === t.roomKey ? ' on' : ''}${t.pinned ? ' is-pinned' : ''}`}
              >
                <button
                  type="button"
                  className="cc-dm-main"
                  onClick={() => { setSelectedRoomKey(t.roomKey); setPanelMode('chat'); setConfirmDelThread(null) }}
                >
                  <div className="cc-dm-avatar-wrap">
                    {avs.length >= 2 ? (
                      <div className="cc-dm-stack" aria-hidden="true">
                        <Avatar src={avs[1]} name={t.title} seed={`${t.roomKey}-b`} size={24} />
                        <Avatar src={avs[0]} name={t.lastSenderName || t.title} seed={`${t.roomKey}-a`} size={24} />
                      </div>
                    ) : (
                      <Avatar src={avs[0]} name={t.title} seed={t.roomKey} size={36} />
                    )}
                    {live && <i className="cc-dm-presence on" aria-hidden="true" />}
                  </div>
                  <div className="cc-dm-meta">
                    <b>{t.title}</b>
                    <span>{sub}</span>
                  </div>
                </button>
                <div className="cc-dm-actions">
                  <button
                    type="button"
                    className={`cc-dm-act pin${t.pinned ? ' on' : ''}`}
                    onClick={(e) => { e.stopPropagation(); void handleTogglePin(t.roomKey) }}
                    title={t.pinned ? 'Unpin chat' : 'Pin chat'}
                    aria-label={t.pinned ? 'Unpin chat' : 'Pin chat'}
                  >
                    <IconPin />
                  </button>
                  {!live && (
                    <button
                      type="button"
                      className={`cc-dm-act del${confirmDelThread === t.roomKey ? ' sure' : ''}`}
                      onClick={(e) => { e.stopPropagation(); void handleDeleteThread(t.roomKey) }}
                      title={confirmDelThread === t.roomKey ? 'Click again to delete chat' : 'Remove saved chat'}
                      aria-label={confirmDelThread === t.roomKey ? 'Confirm delete chat' : 'Remove saved chat'}
                    >
                      <IconClose />
                    </button>
                  )}
                </div>
              </div>
            )
          })}

          {!liveRoomKey && sortedThreads.length === 0 && (
            <div className="cc-empty">
              <b>No saved chats yet</b>
              <span>Join or start a co-writing room or watch party and your conversations will stay saved here.</span>
            </div>
          )}
        </div>
      ) : (
      <>
      <div className="cc-messages" ref={listRef} onScroll={onScroll}>
        {!activeRoomKey ? (
          <div className="cc-empty">
            <b>No active room</b>
            <span>Start or join a co-writing room or watch party to chat live. Past chats stay saved here automatically.</span>
          </div>
        ) : messages.length === 0 ? (
          <div className="cc-empty">
            <b>Chat is saved automatically</b>
            <span>{isViewingLive ? 'Say hi to your collaborators. Reply, react with emojis, and come back to this log anytime.' : 'No messages saved in this room yet.'}</span>
          </div>
        ) : (
          messages.map((m, idx) => {
            const prev = idx > 0 ? messages[idx - 1] : null
            const showDay = !prev || !sameDay(prev.at, m.at)
            const isSystem = Boolean(m.system || m.senderId === 'system')
            if (isSystem) {
              return (
                <div key={m.id}>
                  {showDay && (
                    <div className="cc-day-sep">
                      <span>{formatDayLabel(m.at)}</span>
                    </div>
                  )}
                  <div className="cc-sys-row">
                    <div className="cc-sys-pill">
                      <span className="cc-sys-text">{m.text}</span>
                      {m.systemAction?.location && (
                        <button
                          type="button"
                          className="cc-sys-go-btn"
                          onClick={() => gotoCollabLocation(m.systemAction!.location!)}
                          title={m.systemAction.label}
                        >
                          <span>{m.systemAction.label}</span>
                          <IconForward />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )
            }
            const grouped = Boolean(
              !showDay &&
              prev &&
              !prev.system &&
              prev.senderId !== 'system' &&
              !m.replyTo &&
              !prev.deleted &&
              !m.deleted &&
              prev.senderId === m.senderId &&
              m.at - prev.at < 5 * 60_000,
            )
            const isMine = m.senderId === selfId
            const hasPicker = pickerFor === m.id

            return (
              <div key={m.id}>
                {showDay && (
                  <div className="cc-day-sep">
                    <span>{formatDayLabel(m.at)}</span>
                  </div>
                )}

                <div
                  data-msg-id={m.id}
                  className={`cc-msg${grouped ? ' is-grouped' : ''}${m.replyTo ? ' has-reply' : ''}${flashId === m.id ? ' is-flash' : ''}${hasPicker ? ' has-picker' : ''}`}
                >
                  {m.replyTo && (
                    <button
                      type="button"
                      className="cc-reply-ref"
                      onClick={() => jumpToMessage(m.replyTo!.id)}
                      title="Jump to replied message"
                    >
                      <span className="cc-reply-spine" aria-hidden="true" />
                      <Avatar src={resolveAvatar(m.replyTo.senderId, m.replyTo.senderAvatar)} name={m.replyTo.senderName} seed={m.replyTo.senderId} size={15} />
                      <span className="cc-reply-author">@{m.replyTo.senderName}</span>
                      <span className="cc-reply-text">{m.replyTo.text}</span>
                    </button>
                  )}

                  {!m.deleted && (
                    <div className="cc-hover-bar" role="toolbar" aria-label="Message actions">
                      {quickEmojis.map((em) => (
                        <button
                          key={em}
                          type="button"
                          className="cc-hb-btn cc-hb-emoji"
                          onClick={() => void handleReact(m.id, em)}
                          title={`React ${em}`}
                        >
                          {em}
                        </button>
                      ))}
                      <span className="cc-hb-sep" aria-hidden="true" />
                      <button
                        type="button"
                        className="cc-hb-btn"
                        onClick={() => setPickerFor((cur) => (cur === m.id ? null : m.id))}
                        title="Add reaction"
                        aria-label="Add reaction"
                      >
                        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <circle cx="12" cy="12" r="9.5" />
                          <path d="M8.5 14.5s1.3 2 3.5 2 3.5-2 3.5-2" />
                          <circle cx="9.2" cy="10" r="1" fill="currentColor" stroke="none" />
                          <circle cx="14.8" cy="10" r="1" fill="currentColor" stroke="none" />
                        </svg>
                      </button>
                      <button
                        type="button"
                        className="cc-hb-btn"
                        onClick={() => { setReplyTo(m); inputRef.current?.focus() }}
                        title="Reply"
                        aria-label="Reply"
                      >
                        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <path d="M9 17l-5-5 5-5" />
                          <path d="M20 18v-2a4 4 0 0 0-4-4H4" />
                        </svg>
                      </button>
                      <button
                        type="button"
                        className="cc-hb-btn"
                        onClick={() => void handleCopy(m)}
                        title="Copy text"
                        aria-label="Copy text"
                      >
                        {copiedId === m.id ? <IconCheck /> : <IconCopy />}
                      </button>
                      {isMine && (
                        <button
                          type="button"
                          className="cc-hb-btn danger"
                          onClick={() => void handleDelete(m.id)}
                          title="Delete message"
                          aria-label="Delete message"
                        >
                          <IconTrash />
                        </button>
                      )}
                    </div>
                  )}

                  {hasPicker && (
                    <div className="cc-msg-picker-wrap">
                      <EmojiPicker
                        onPick={(em) => void handleReact(m.id, em)}
                        onClose={() => setPickerFor(null)}
                      />
                    </div>
                  )}

                  <div className="cc-msg-row">
                    <div className="cc-msg-gutter">
                      {grouped ? (
                        <span className="cc-msg-hover-time">{formatTime12(m.at).replace(/\s*(am|pm)$/i, '')}</span>
                      ) : (
                        <Avatar src={resolveAvatar(m.senderId, m.senderAvatar)} name={m.senderName} seed={m.senderId} size={36} />
                      )}
                    </div>

                    <div className="cc-msg-body">
                      {!grouped && (
                        <div className="cc-msg-head">
                          <span className="cc-msg-author">{m.senderName}</span>
                          {m.senderRole === 'owner' && <span className="cc-role-tag">OWNER</span>}
                          <span className="cc-msg-time">{formatTime12(m.at)}</span>
                        </div>
                      )}

                      {m.deleted ? (
                        <p className="cc-msg-deleted">Message deleted</p>
                      ) : (
                        <p className={`cc-msg-text${isEmojiOnly(m.text) ? ' is-jumbo' : ''}`}>{m.text}</p>
                      )}

                      {!m.deleted && m.reactions.length > 0 && (
                        <div className="cc-reactions">
                          {m.reactions.map((r) => {
                            const reacted = Boolean(selfId && r.userIds.includes(selfId))
                            return (
                              <button
                                key={r.emoji}
                                type="button"
                                className={`cc-react-chip${reacted ? ' on' : ''}`}
                                onClick={() => void handleReact(m.id, r.emoji)}
                                onMouseEnter={(e) => {
                                  const rect = e.currentTarget.getBoundingClientRect()
                                  setHoveredReact({
                                    emoji: r.emoji,
                                    userIds: r.userIds,
                                    left: Math.max(10, Math.min(rect.left + rect.width / 2, window.innerWidth - 150)),
                                    top: rect.top - 8,
                                  })
                                }}
                                onMouseLeave={() => setHoveredReact(null)}
                                aria-label={`${emojiShortcode(r.emoji)} reacted by ${formatNameList(r.userIds.map((id) => nameById.get(id) || (id === selfId ? 'You' : 'Friend')))}`}
                              >
                                <span className="cc-react-emoji">{r.emoji}</span>
                                <span className="cc-react-count">{r.userIds.length}</span>
                              </button>
                            )
                          })}
                          <button
                            type="button"
                            className="cc-react-add"
                            onClick={() => setPickerFor((cur) => (cur === m.id ? null : m.id))}
                            title="Add reaction"
                            aria-label="Add reaction"
                          >
                            <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                              <circle cx="12" cy="12" r="9.5" />
                              <path d="M8.5 14.5s1.3 2 3.5 2 3.5-2 3.5-2" />
                              <circle cx="9.2" cy="10" r="1" fill="currentColor" stroke="none" />
                              <circle cx="14.8" cy="10" r="1" fill="currentColor" stroke="none" />
                            </svg>
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )
          })
        )}
      </div>

      <div className="cc-footer">
        {typingLabel && (
          <div className="cc-typing" aria-live="polite">
            <span className="cc-typing-dots" aria-hidden="true">
              <i /><i /><i />
            </span>
            <span>{typingLabel}</span>
          </div>
        )}

        {replyTo && (
          <div className="cc-reply-bar">
            <span className="cc-reply-bar-text">
              Replying to <b>{replyTo.senderName}</b>
              <span className="cc-reply-bar-snippet"> · {replyTo.text.replace(/\s+/g, ' ').slice(0, 60)}</span>
            </span>
            <button type="button" className="cc-reply-bar-x" onClick={() => setReplyTo(null)} aria-label="Cancel reply">
              <IconClose />
            </button>
          </div>
        )}

        {pickerFor === 'composer' && (
          <div className="cc-composer-picker-wrap">
            <EmojiPicker
              onPick={(em) => {
                setDraft((d) => d + em)
                setPickerFor(null)
                inputRef.current?.focus()
              }}
              onClose={() => setPickerFor(null)}
            />
          </div>
        )}

        {emojiAc && (
          <div className="cc-emoji-ac" role="listbox" aria-label="Emoji suggestions">
            <div className="cc-emoji-ac-head">Emoji matching :{emojiAc.query}</div>
            {emojiAc.items.map((entry, idx) => (
              <button
                key={entry.name}
                type="button"
                role="option"
                aria-selected={idx === emojiAc.idx}
                className={`cc-emoji-ac-row${idx === emojiAc.idx ? ' on' : ''}`}
                onMouseEnter={() => setEmojiAc((cur) => (cur ? { ...cur, idx } : cur))}
                onMouseDown={(e) => {
                  e.preventDefault()
                  applyEmojiAutocomplete(entry)
                }}
              >
                <span className="cc-emoji-ac-glyph">{entry.emoji}</span>
                <span className="cc-emoji-ac-name">:{entry.name}:</span>
              </button>
            ))}
          </div>
        )}

        <div className={`cc-composer${!activeRoomKey ? ' disabled' : ''}`}>
          <textarea
            ref={inputRef}
            className="cc-input"
            rows={1}
            disabled={!activeRoomKey}
            placeholder={
              !activeRoomKey
                ? 'Join a room to chat…'
                : isViewingLive
                  ? `Message #${headerTitle.slice(0, 28)}`
                  : 'Leave a note in saved chat…'
            }
            value={draft}
            onChange={(e) => {
              const val = e.target.value
              setDraft(val)
              updateEmojiAutocomplete(val, e.target.selectionStart)
              sendTypingPulse(val.trim().length > 0)
            }}
            onClick={(e) => updateEmojiAutocomplete(e.currentTarget.value, e.currentTarget.selectionStart)}
            onKeyDown={(e) => {
              if (emojiAc && emojiAc.items.length > 0) {
                if (e.key === 'ArrowDown') {
                  e.preventDefault()
                  setEmojiAc((cur) => (cur ? { ...cur, idx: (cur.idx + 1) % cur.items.length } : cur))
                  return
                }
                if (e.key === 'ArrowUp') {
                  e.preventDefault()
                  setEmojiAc((cur) => (cur ? { ...cur, idx: (cur.idx - 1 + cur.items.length) % cur.items.length } : cur))
                  return
                }
                if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
                  e.preventDefault()
                  applyEmojiAutocomplete(emojiAc.items[emojiAc.idx])
                  return
                }
                if (e.key === 'Escape') {
                  e.preventDefault()
                  setEmojiAc(null)
                  return
                }
              }
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                void handleSend()
              } else if (e.key === 'Escape' && replyTo) {
                e.preventDefault()
                setReplyTo(null)
              }
            }}
          />
          <button
            type="button"
            className="cc-comp-btn"
            disabled={!activeRoomKey}
            onClick={() => setPickerFor((cur) => (cur === 'composer' ? null : 'composer'))}
            title="Insert emoji"
            aria-label="Insert emoji"
          >
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="9.5" />
              <path d="M8.5 14.5s1.3 2 3.5 2 3.5-2 3.5-2" />
              <circle cx="9.2" cy="10" r="1" fill="currentColor" stroke="none" />
              <circle cx="14.8" cy="10" r="1" fill="currentColor" stroke="none" />
            </svg>
          </button>
          <button
            type="button"
            className="cc-send-btn"
            disabled={!activeRoomKey || !draft.trim()}
            onClick={() => void handleSend()}
            title="Send message"
            aria-label="Send message"
          >
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M22 2L11 13" />
              <path d="M22 2l-7 20-4-9-9-4 20-7z" />
            </svg>
          </button>
        </div>
      </div>
      </>
      )}

      {hoveredReact && createPortal(
        <div
          className="cc-react-tooltip"
          style={{ left: hoveredReact.left, top: hoveredReact.top }}
          role="tooltip"
        >
          <span className="cc-react-tt-emoji">{hoveredReact.emoji}</span>
          <span className="cc-react-tt-copy">
            <b>{emojiShortcode(hoveredReact.emoji)}</b>{' '}
            <span className="cc-react-tt-muted">reacted by</span>{' '}
            <b>
              {formatNameList(
                hoveredReact.userIds.map((id) => nameById.get(id) || (id === selfId ? 'You' : 'Friend')),
              )}
            </b>
          </span>
        </div>,
        document.body,
      )}
    </aside>
  )
}
