import type { OrbitCharacterDraft, OrbitLorebookEntry, OrbitScript } from './orbit'

export type CollabKind = 'character' | 'script' | 'watch'
export type CollabRole = 'owner' | 'guest'

export type CollabConnectionStatus = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'error' | 'closed'

export type CollabLocation = {
  space: 'sunless' | 'orbit' | 'creator' | 'lounge'
  tab: string
  sub?: string
  label: string
  targetId?: string
  at: number
}

export type CollabPeer = {
  id: string
  name: string
  avatar: string
  role: CollabRole
  editingField: string
  location?: CollabLocation
  lastSeen: number
}

export type CollabChatReaction = {
  emoji: string
  userIds: string[]
}

export type CollabChatReplyRef = {
  id: string
  senderId: string
  senderName: string
  senderAvatar: string
  text: string
}

export type CollabChatSystemAction = {
  label: string
  location?: CollabLocation
}

export type CollabChatMessage = {
  id: string
  roomKey: string
  senderId: string
  senderName: string
  senderAvatar: string
  senderRole: CollabRole
  text: string
  replyTo?: CollabChatReplyRef
  reactions: CollabChatReaction[]
  at: number
  deleted?: boolean
  system?: boolean
  systemAction?: CollabChatSystemAction
}

export type CollabChatThreadSummary = {
  roomKey: string
  title: string
  kind: CollabKind | null
  code: string
  pinned?: boolean
  memberCount?: number
  memberAvatars?: string[]
  lastMessageAt: number
  lastMessageText: string
  lastSenderName: string
  messageCount: number
  updatedAt: number
}

export type CollabChatEvent =
  | { type: 'message'; roomKey: string; message: CollabChatMessage; isRemote: boolean; thread: CollabChatThreadSummary }
  | { type: 'activity'; roomKey: string; peerId: string; peerName: string; text: string; location?: CollabLocation; at: number }
  | { type: 'reaction'; roomKey: string; messageId: string; reactions: CollabChatReaction[] }
  | { type: 'delete'; roomKey: string; messageId: string }
  | { type: 'history'; roomKey: string; messages: CollabChatMessage[]; thread: CollabChatThreadSummary }
  | { type: 'typing'; roomKey: string; peerId: string; name: string; typing: boolean }

export type CollabSafetySnapshot = {
  id: string
  kind: CollabKind
  targetId: string
  label: string
  savedAt: number
}

export type CollabSessionState = {
  active: boolean
  status: CollabConnectionStatus
  kind: CollabKind | null
  targetId: string
  targetName: string
  role: CollabRole | null
  code: string
  roomKey: string
  link: string
  relayUrl: string
  relayConfigured: boolean
  selfId: string
  selfName: string
  selfAvatar: string
  peers: CollabPeer[]
  snapshot: CollabSafetySnapshot | null
  error: string
  discordConnected: boolean
  updatedAt: number
}

export type CollabSharedScriptPayload = {
  id: string
  name: string
  kind: OrbitScript['kind']
  description: string
  color?: string
  depth?: number
  entries?: OrbitLorebookEntry[]
  code?: string
  updatedAt: string
}

export type CollabWatchState = {
  animeId: string
  animeTitle: string
  poster: string
  epNo: string
  epTitle?: string
  mode: 'sub' | 'dub'
  quality?: string
  currentTime: number
  paused: boolean
  updatedAt: number
}

export type CollabPatchMessage =
  | {
      type: 'character'
      draft: OrbitCharacterDraft
      fields?: string[]
      targetId: string
      at: number
    }
  | {
      type: 'script'
      script: CollabSharedScriptPayload
      fields?: string[]
      targetId: string
      at: number
    }
  | {
      type: 'watch'
      watch: CollabWatchState
      targetId: string
      at: number
    }

export type CollabRoomEvent = {
  event: 'published' | 'updated'
  kind: CollabKind
  targetName: string
  botId?: string
  by: string
  at: number
}

export type CollabInnerMessage =
  | { t: 'hello'; peer: CollabPeer; kind: CollabKind; targetId: string; targetName: string }
  | { t: 'presence'; peerId: string; name: string; avatar: string; role: CollabRole; editingField: string; location?: CollabLocation; at: number }
  | { t: 'snapshot'; kind: CollabKind; targetId: string; targetName: string; role: CollabRole; payload: CollabPatchMessage; at: number }
  | { t: 'patch'; role: CollabRole; payload: CollabPatchMessage; at: number }
  | { t: 'event'; event: 'published' | 'updated'; kind: CollabKind; targetName: string; botId?: string; by: string; at: number }
  | { t: 'chat_msg'; message: CollabChatMessage; roomTitle?: string; at: number }
  | { t: 'chat_react'; messageId: string; emoji: string; userId: string; add: boolean; at: number }
  | { t: 'chat_delete'; messageId: string; userId: string; at: number }
  | { t: 'chat_typing'; peerId: string; name: string; typing: boolean; at: number }
  | { t: 'chat_history'; messages: CollabChatMessage[]; roomTitle?: string; at: number }
  | { t: 'leave'; peerId: string; at: number }
  | { t: 'close'; reason: string; at: number }

export type CollabWireEnvelope = {
  seq: number
  at: number
  sender: string
  kind: string
  data: string
}

// Built-in public defaults (no setup required for users).
// The relay only routes opaque encrypted packets and never sees keys or plaintext.
export const DEFAULT_COLLAB_RELAY_URL = 'wss://sunless-relay.insomniaczero.workers.dev'
export const DEFAULT_DISCORD_APP_ID = '1586201921063227435'

// Readable 31-char alphabet without lookalikes (no 0, O, 1, I, L).
const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'
const CODE_LENGTH = 16

export function normalizeRelayUrl(raw?: string): string {
  const s = String(raw || '').trim()
  if (!s) return ''
  let candidate = s
  if (candidate.startsWith('https://')) candidate = `wss://${candidate.slice('https://'.length)}`
  else if (candidate.startsWith('http://')) candidate = `ws://${candidate.slice('http://'.length)}`
  else if (!candidate.startsWith('wss://') && !candidate.startsWith('ws://')) {
    candidate = candidate.startsWith('127.0.0.1') || candidate.startsWith('localhost')
      ? `ws://${candidate}`
      : `wss://${candidate}`
  }
  try {
    const u = new URL(candidate)
    if (u.protocol !== 'wss:' && u.protocol !== 'ws:') return ''
    return u.origin + (u.pathname === '/' ? '' : u.pathname.replace(/\/+$/, ''))
  } catch {
    return ''
  }
}

export function formatInviteCode(raw: string): string {
  const clean = raw.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, CODE_LENGTH)
  const parts: string[] = []
  for (let i = 0; i < clean.length; i += 4) {
    parts.push(clean.slice(i, i + 4))
  }
  return parts.join('-')
}

export function generateInviteCode(randomBytes?: Uint8Array): string {
  const bytes = randomBytes && randomBytes.length >= CODE_LENGTH
    ? randomBytes
    : (() => {
        const buf = new Uint8Array(CODE_LENGTH)
        if (typeof globalThis.crypto?.getRandomValues === 'function') {
          globalThis.crypto.getRandomValues(buf)
        } else {
          for (let i = 0; i < CODE_LENGTH; i++) buf[i] = Math.floor(Math.random() * 256)
        }
        return buf
      })()
  let out = ''
  for (let i = 0; i < CODE_LENGTH; i++) {
    out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length]
  }
  return formatInviteCode(out)
}

export function makeInviteLink(code: string): string {
  return `sunless://join/${formatInviteCode(code)}`
}

export function makeHttpsInviteLink(relayUrl: string | undefined, code: string): string {
  const cleanCode = formatInviteCode(code)
  if (!isValidCodeBody(cleanCode.replace(/-/g, ''))) return ''
  const norm = normalizeRelayUrl(relayUrl || DEFAULT_COLLAB_RELAY_URL)
  if (!norm.startsWith('wss://')) return ''
  return `${norm.replace(/^wss:\/\//i, 'https://')}/join/${encodeURIComponent(cleanCode)}`
}

const VALID_CHAR_SET = new Set(CODE_ALPHABET.split(''))

function isValidCodeBody(body: string): boolean {
  if (body.length !== CODE_LENGTH) return false
  for (let i = 0; i < body.length; i++) {
    if (!VALID_CHAR_SET.has(body[i])) return false
  }
  return true
}

/**
 * Forgiving parser for invite codes pasted by users:
 * - full links: sunless://join/ABCD-EFGH-JKLM-NPQR or https://.../join/ABCD-EFGH-JKLM-NPQR
 * - lowercase / spaces / no dashes / surrounded by chat text
 */
export function parseInviteCode(input: string): string | null {
  const raw = String(input || '').trim()
  if (!raw) return null

  const urlMatch = raw.match(/(?:sunless:\/\/|https?:\/\/[^/\s]+)\/join\/([A-Za-z0-9%+\s-]{16,40})/i)
  if (urlMatch) {
    let part = urlMatch[1]
    try { part = decodeURIComponent(part) } catch {}
    const cleaned = part.replace(/[^A-Za-z0-9]/g, '').toUpperCase()
    if (isValidCodeBody(cleaned)) return formatInviteCode(cleaned)
  }

  const grouped = raw.match(/\b([2-9A-HJ-NP-Z]{4})[\s-]+([2-9A-HJ-NP-Z]{4})[\s-]+([2-9A-HJ-NP-Z]{4})[\s-]+([2-9A-HJ-NP-Z]{4})\b/i)
  if (grouped) {
    const joined = (grouped[1] + grouped[2] + grouped[3] + grouped[4]).toUpperCase()
    if (isValidCodeBody(joined)) return formatInviteCode(joined)
  }

  // Exact compact 16-char code with optional spaces/hyphens and nothing else unexpected.
  const compact = raw.replace(/[\s-]+/g, '').toUpperCase()
  if (/^[2-9A-HJ-NP-Z]{16}$/.test(compact) && isValidCodeBody(compact)) {
    return formatInviteCode(compact)
  }

  return null
}

export function looksLikeInviteCode(input: string): boolean {
  return parseInviteCode(input) !== null
}

// Strict safe URL check so shared avatars/images never carry javascript: or local file:// paths.
function sanitizeSharedUrl(raw: unknown): string {
  const s = typeof raw === 'string' ? raw.trim() : ''
  if (!s) return ''
  if (s.startsWith('https://') || s.startsWith('http://')) return s
  if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(s) && s.length <= 350_000) return s
  return ''
}

function sanitizeString(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return ''
  return raw.slice(0, maxLen)
}

function sanitizeStringArray(raw: unknown, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(raw)) return []
  return raw
    .slice(0, maxItems)
    .map((v) => sanitizeString(v, maxLen))
}

function sanitizeNumberArray(raw: unknown, maxItems: number): number[] {
  if (!Array.isArray(raw)) return []
  return raw
    .slice(0, maxItems)
    .map((v) => Number(v))
    .filter((n) => Number.isFinite(n) && n >= 0)
    .map((n) => Math.floor(n))
}

/**
 * Strict privacy whitelist for shared character drafts.
 * Only safe creative fields are ever serialized and sent to friends — never cookies,
 * API keys, OAuth tokens, local filesystem paths, MCP secrets, or arbitrary metadata.
 */
export function sanitizeSharedCharacterDraft(raw: unknown): OrbitCharacterDraft {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const firstMessages = sanitizeStringArray(obj.first_messages, 10, 50_000)
  return {
    avatar: sanitizeSharedUrl(obj.avatar),
    avatarUrl: sanitizeSharedUrl(obj.avatarUrl),
    name: sanitizeString(obj.name, 1000),
    chat_name: sanitizeString(obj.chat_name, 1000),
    description: sanitizeString(obj.description, 200_000),
    personality: sanitizeString(obj.personality, 100_000),
    scenario: sanitizeString(obj.scenario, 100_000),
    first_messages: firstMessages.length > 0 ? firstMessages : [''],
    example_dialogs: sanitizeString(obj.example_dialogs, 100_000),
    is_nsfw: Boolean(obj.is_nsfw),
    tag_ids: sanitizeNumberArray(obj.tag_ids, 20),
    custom_tags: sanitizeStringArray(obj.custom_tags, 20, 80),
    soundcloud_track_id: sanitizeString(obj.soundcloud_track_id, 128),
    updatedAt: typeof obj.updatedAt === 'number' && Number.isFinite(obj.updatedAt) ? obj.updatedAt : Date.now(),
  }
}

function sanitizeLorebookEntry(raw: unknown): OrbitLorebookEntry | null {
  if (!raw || typeof raw !== 'object') return null
  const o = raw as Record<string, unknown>
  const id = sanitizeString(o.id, 120)
  if (!id) return null
  return {
    id,
    name: sanitizeString(o.name, 200),
    comment: sanitizeString(o.comment, 1000),
    category: sanitizeString(o.category, 120),
    tags: sanitizeStringArray(o.tags, 20, 60),
    content: sanitizeString(o.content, 100_000),
    keys: sanitizeStringArray(o.keys, 60, 120),
    keysRaw: sanitizeString(o.keysRaw, 4000),
    secondaryKeys: sanitizeStringArray(o.secondaryKeys, 40, 120),
    enabled: o.enabled !== false,
    constant: Boolean(o.constant),
    selective: Boolean(o.selective),
    selectiveLogic: typeof o.selectiveLogic === 'number' && Number.isFinite(o.selectiveLogic) ? o.selectiveLogic : undefined,
    priority: typeof o.priority === 'number' && Number.isFinite(o.priority) ? o.priority : 10,
    probability: typeof o.probability === 'number' && Number.isFinite(o.probability) ? o.probability : 100,
    minMessages: typeof o.minMessages === 'number' && Number.isFinite(o.minMessages) ? o.minMessages : 0,
    insertionOrder: typeof o.insertionOrder === 'number' && Number.isFinite(o.insertionOrder) ? o.insertionOrder : 0,
    caseSensitive: Boolean(o.caseSensitive),
    matchWholeWords: o.matchWholeWords === undefined ? undefined : Boolean(o.matchWholeWords),
    placement: sanitizeString(o.placement, 60) || undefined,
    placementPosition: sanitizeString(o.placementPosition, 60) || undefined,
    depth: typeof o.depth === 'number' && Number.isFinite(o.depth) ? o.depth : null,
    activationMode: o.activationMode === 'advanced' ? 'advanced' : 'standard',
    conditionScript: sanitizeString(o.conditionScript, 20_000) || undefined,
    groupLabels: sanitizeStringArray(o.groupLabels, 10, 80),
    groupWeight: typeof o.groupWeight === 'number' && Number.isFinite(o.groupWeight) ? o.groupWeight : undefined,
    useOrderInsteadOfWeight: o.useOrderInsteadOfWeight === undefined ? undefined : Boolean(o.useOrderInsteadOfWeight),
    prioritizeInclusion: o.prioritizeInclusion === undefined ? undefined : Boolean(o.prioritizeInclusion),
  }
}

/**
 * Strict privacy whitelist for shared scripts and lorebooks.
 */
export function sanitizeSharedScript(raw: unknown): CollabSharedScriptPayload {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const entries = Array.isArray(o.entries)
    ? o.entries.slice(0, 300).map(sanitizeLorebookEntry).filter((e): e is OrbitLorebookEntry => e !== null)
    : undefined
  return {
    id: sanitizeString(o.id, 120) || 'shared-script',
    name: sanitizeString(o.name, 200),
    kind: o.kind === 'script' ? 'script' : 'lorebook',
    description: sanitizeString(o.description, 10_000),
    color: sanitizeString(o.color, 40) || undefined,
    depth: typeof o.depth === 'number' && Number.isFinite(o.depth) ? o.depth : undefined,
    entries,
    code: typeof o.code === 'string' ? o.code.slice(0, 300_000) : undefined,
    updatedAt: sanitizeString(o.updatedAt, 64) || new Date().toISOString(),
  }
}

/**
 * Strict privacy whitelist for LoreGate watch parties.
 * Only anime metadata, episode number, playback mode, timestamp, and play/pause are shared.
 */
export function sanitizeSharedWatchState(raw: unknown): CollabWatchState {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const ct = typeof o.currentTime === 'number' && Number.isFinite(o.currentTime) ? Math.max(0, Math.min(86_400, o.currentTime)) : 0
  return {
    animeId: sanitizeString(o.animeId, 200),
    animeTitle: sanitizeString(o.animeTitle, 300),
    poster: sanitizeSharedUrl(o.poster),
    epNo: sanitizeString(o.epNo, 24) || '1',
    epTitle: sanitizeString(o.epTitle, 300) || undefined,
    mode: o.mode === 'dub' ? 'dub' : 'sub',
    quality: sanitizeString(o.quality, 40) || undefined,
    currentTime: ct,
    paused: Boolean(o.paused),
    updatedAt: typeof o.updatedAt === 'number' && Number.isFinite(o.updatedAt) ? o.updatedAt : Date.now(),
  }
}

// Owner-only lock helpers (plain rules: guests can write freely, only owner can publish,
// flip Limited/Limitless rating, or delete greetings/entries).
export function canPublish(role: CollabRole | null): boolean {
  return role === null || role === 'owner'
}

export function canChangeRating(role: CollabRole | null): boolean {
  return role === null || role === 'owner'
}

export function canDeleteEntry(role: CollabRole | null): boolean {
  return role === null || role === 'owner'
}

export function enforceCharacterOwnerLocks(
  prev: OrbitCharacterDraft,
  incoming: OrbitCharacterDraft,
  senderRole: CollabRole,
): OrbitCharacterDraft {
  if (senderRole === 'owner') return incoming
  // Preserve owner's Limited/Limitless rating and keep existing greetings from being deleted.
  const nextGreetings = [...incoming.first_messages]
  while (nextGreetings.length < prev.first_messages.length) {
    nextGreetings.push(prev.first_messages[nextGreetings.length])
  }
  return {
    ...incoming,
    is_nsfw: prev.is_nsfw,
    first_messages: nextGreetings.slice(0, 10),
  }
}

export function enforceScriptOwnerLocks(
  prev: CollabSharedScriptPayload,
  incoming: CollabSharedScriptPayload,
  senderRole: CollabRole,
): CollabSharedScriptPayload {
  if (senderRole === 'owner') return incoming
  if (prev.kind !== 'lorebook' || !Array.isArray(prev.entries)) return incoming
  const incomingEntries = Array.isArray(incoming.entries) ? incoming.entries : []
  const byId = new Map(incomingEntries.map((e) => [e.id, e]))
  // Keep every existing entry so guests can edit or add entries, never delete them.
  const merged: OrbitLorebookEntry[] = prev.entries.map((old) => byId.get(old.id) ?? old)
  const prevIds = new Set(prev.entries.map((e) => e.id))
  for (const e of incomingEntries) {
    if (!prevIds.has(e.id)) merged.push(e)
  }
  return {
    ...incoming,
    entries: merged,
  }
}

export function sanitizeCollabLocation(raw: unknown): CollabLocation | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const o = raw as Record<string, unknown>
  const space = o.space === 'orbit' ? 'orbit' : o.space === 'creator' ? 'creator' : o.space === 'sunless' ? 'sunless' : null
  if (!space) return undefined
  const tab = sanitizeString(o.tab, 48).trim()
  const label = sanitizeString(o.label, 80).trim()
  if (!tab || !label) return undefined
  const sub = sanitizeString(o.sub, 48).trim() || undefined
  const targetId = sanitizeString(o.targetId, 120).trim() || undefined
  const at = typeof o.at === 'number' && Number.isFinite(o.at) ? o.at : Date.now()
  return { space, tab, ...(sub ? { sub } : {}), label, ...(targetId ? { targetId } : {}), at }
}

function sanitizeChatAvatar(raw: unknown): string {
  const s = typeof raw === 'string' ? raw.trim() : ''
  if (!s) return ''
  if (s.startsWith('https://') || s.startsWith('http://')) return s.slice(0, 1000)
  if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(s) && s.length <= 350_000) return s
  return ''
}

export function sanitizeChatEmoji(raw: unknown): string {
  const s = typeof raw === 'string' ? raw.trim() : ''
  if (!s || s.length > 24) return ''
  return s
}

export function sanitizeChatReactions(raw: unknown): CollabChatReaction[] {
  if (!Array.isArray(raw)) return []
  const out: CollabChatReaction[] = []
  for (const item of raw.slice(0, 32)) {
    if (!item || typeof item !== 'object') continue
    const o = item as Record<string, unknown>
    const emoji = sanitizeChatEmoji(o.emoji)
    if (!emoji) continue
    const userIds = Array.isArray(o.userIds)
      ? Array.from(new Set(o.userIds.map((u) => sanitizeString(u, 64)).filter(Boolean))).slice(0, 50)
      : []
    if (userIds.length > 0) out.push({ emoji, userIds })
  }
  return out
}

export function sanitizeChatMessage(raw: unknown, fallbackRoomKey: string): CollabChatMessage | null {
  if (!raw || typeof raw !== 'object') return null
  const o = raw as Record<string, unknown>
  const id = sanitizeString(o.id, 80).trim()
  const senderId = sanitizeString(o.senderId, 80).trim()
  if (!id || !senderId) return null
  const roomKey = sanitizeString(o.roomKey, 80).trim() || fallbackRoomKey
  const deleted = Boolean(o.deleted)
  const text = deleted ? '' : sanitizeString(o.text, 4000)
  if (!deleted && !text.trim()) return null
  let replyTo: CollabChatReplyRef | undefined
  if (o.replyTo && typeof o.replyTo === 'object') {
    const r = o.replyTo as Record<string, unknown>
    const rid = sanitizeString(r.id, 80).trim()
    if (rid) {
      replyTo = {
        id: rid,
        senderId: sanitizeString(r.senderId, 80).trim(),
        senderName: sanitizeString(r.senderName, 48).trim() || 'Friend',
        senderAvatar: sanitizeChatAvatar(r.senderAvatar),
        text: sanitizeString(r.text, 240),
      }
    }
  }
  const system = Boolean(o.system) || senderId === 'system'
  let systemAction: CollabChatSystemAction | undefined
  if (system && o.systemAction && typeof o.systemAction === 'object') {
    const a = o.systemAction as Record<string, unknown>
    const label = sanitizeString(a.label, 64).trim()
    if (label) {
      const loc = sanitizeCollabLocation(a.location)
      systemAction = { label, ...(loc ? { location: loc } : {}) }
    }
  }
  return {
    id,
    roomKey,
    senderId,
    senderName: sanitizeString(o.senderName, 48).trim() || (system ? 'System' : 'Friend'),
    senderAvatar: system ? '' : sanitizeChatAvatar(o.senderAvatar),
    senderRole: o.senderRole === 'owner' ? 'owner' : 'guest',
    text,
    ...(replyTo ? { replyTo } : {}),
    reactions: system ? [] : sanitizeChatReactions(o.reactions),
    at: typeof o.at === 'number' && Number.isFinite(o.at) ? o.at : Date.now(),
    ...(deleted ? { deleted: true } : {}),
    ...(system ? { system: true } : {}),
    ...(systemAction ? { systemAction } : {}),
  }
}

export function emptyCollabState(relayUrl = '', discordConnected = false): CollabSessionState {
  const cleanRelay = normalizeRelayUrl(relayUrl || DEFAULT_COLLAB_RELAY_URL)
  return {
    active: false,
    status: 'idle',
    kind: null,
    targetId: '',
    targetName: '',
    role: null,
    code: '',
    roomKey: '',
    link: '',
    relayUrl: cleanRelay,
    relayConfigured: Boolean(cleanRelay),
    selfId: '',
    selfName: 'You',
    selfAvatar: '',
    peers: [],
    snapshot: null,
    error: '',
    discordConnected,
    updatedAt: Date.now(),
  }
}
