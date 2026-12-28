// Sunless Multiplayer session manager (zero npm deps).
// Uses built-in WebSocket + node:crypto AES-256-GCM so the relay never sees plaintext or keys.
// Automatically saves a local "Before sharing" snapshot with 1-click Revert.

import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import {
  DEFAULT_COLLAB_RELAY_URL,
  emptyCollabState,
  enforceCharacterOwnerLocks,
  enforceScriptOwnerLocks,
  generateInviteCode,
  makeInviteLink,
  normalizeRelayUrl,
  parseInviteCode,
  sanitizeChatEmoji,
  sanitizeChatMessage,
  sanitizeCollabLocation,
  sanitizeSharedCharacterDraft,
  sanitizeSharedScript,
  sanitizeSharedWatchState,
  type CollabChatEvent,
  type CollabChatMessage,
  type CollabChatThreadSummary,
  type CollabInnerMessage,
  type CollabKind,
  type CollabLocation,
  type CollabPatchMessage,
  type CollabPeer,
  type CollabRole,
  type CollabRoomEvent,
  type CollabSafetySnapshot,
  type CollabSessionState,
  type CollabSharedScriptPayload,
  type CollabWatchState,
  type CollabWireEnvelope,
} from '../../shared/collab'
import type { OrbitCharacterDraft } from '../../shared/orbit'
import { CollabChatStore } from './chatStore'
import { deriveRoomCredentials, openPayload, sealPayload } from './crypto'
import type { DiscordPresence } from './discord'

type StoredSnapshotRecord = CollabSafetySnapshot & {
  characterDraft?: OrbitCharacterDraft
  script?: CollabSharedScriptPayload
}

type CollabManagerCallbacks = {
  getRelayUrl: () => string
  getProfile: () => { name: string; avatar: string }
  getCharacterDraft: (targetId: string) => OrbitCharacterDraft | null
  applyCharacterDraft: (targetId: string, draft: OrbitCharacterDraft) => void
  getScriptPayload: (targetId: string) => CollabSharedScriptPayload | null
  applyScriptPayload: (targetId: string, script: CollabSharedScriptPayload) => void
  getWatchState?: (targetId: string) => CollabWatchState | null
  applyWatchState?: (targetId: string, watch: CollabWatchState) => void
  onState: (state: CollabSessionState) => void
  onRemoteJoinedTarget: (info: { kind: CollabKind; targetId: string; targetName: string }) => void
  onRoomEvent?: (evt: CollabRoomEvent) => void
  onChatEvent?: (evt: CollabChatEvent) => void
  discord?: DiscordPresence
}

function mergeCharacterFields(
  base: OrbitCharacterDraft,
  incoming: OrbitCharacterDraft,
  fields?: string[],
): OrbitCharacterDraft {
  if (!fields || fields.length === 0) return incoming
  const allowed = new Set(fields)
  const out: Record<string, unknown> = { ...(base as unknown as Record<string, unknown>) }
  const inc = incoming as unknown as Record<string, unknown>
  for (const key of allowed) {
    if (key in inc) out[key] = inc[key]
  }
  out.updatedAt = Math.max(Number(base.updatedAt) || 0, Number(incoming.updatedAt) || Date.now())
  return sanitizeSharedCharacterDraft(out as unknown as OrbitCharacterDraft)
}

function mergeScriptFields(
  base: CollabSharedScriptPayload,
  incoming: CollabSharedScriptPayload,
  fields?: string[],
): CollabSharedScriptPayload {
  if (!fields || fields.length === 0) return incoming
  const allowed = new Set(fields)
  const out: Record<string, unknown> = { ...(base as unknown as Record<string, unknown>) }
  const inc = incoming as unknown as Record<string, unknown>
  for (const key of allowed) {
    if (key in inc) out[key] = inc[key]
  }
  out.updatedAt = incoming.updatedAt || base.updatedAt
  return sanitizeSharedScript(out as unknown as CollabSharedScriptPayload)
}

const HEARTBEAT_MS = 20_000
const PEER_STALE_MS = 45_000
const MAX_RECONNECT_DELAY_MS = 15_000

export class CollabManager {
  private snapshotFile: string
  private chatStore: CollabChatStore
  private cb: CollabManagerCallbacks
  private state: CollabSessionState
  private selfId: string
  private ws: WebSocket | null = null
  private roomId = ''
  private roomKey: Buffer | null = null
  private editingField = ''
  private selfLocation: CollabLocation | undefined = undefined
  private reconnectTimer: NodeJS.Timeout | null = null
  private heartbeatTimer: NodeJS.Timeout | null = null
  private pruneTimer: NodeJS.Timeout | null = null
  private reconnectAttempt = 0
  private manualClose = false
  private lastAppliedChar: OrbitCharacterDraft | null = null
  private lastAppliedScript: CollabSharedScriptPayload | null = null
  private discordConnected = false
  private idlePresence: { details: string; state?: string } | null = null
  private welcomedRoomKey = ''
  private lastPeerLocEmit = new Map<string, { label: string; at: number }>()

  constructor(dataDir: string, cb: CollabManagerCallbacks) {
    this.snapshotFile = join(dataDir, 'orbit', 'collab-snapshots.json')
    this.chatStore = new CollabChatStore(dataDir)
    this.selfId = this.chatStore.getSelfId()
    this.cb = cb
    const prof = cb.getProfile()
    this.state = {
      ...emptyCollabState(cb.getRelayUrl() || DEFAULT_COLLAB_RELAY_URL, false),
      selfId: this.selfId,
      selfName: prof.name || 'You',
      selfAvatar: prof.avatar || '',
    }
  }

  getState(): CollabSessionState {
    const relayUrl = normalizeRelayUrl(this.cb.getRelayUrl() || DEFAULT_COLLAB_RELAY_URL)
    const prof = this.cb.getProfile()
    return {
      ...this.state,
      relayUrl,
      relayConfigured: Boolean(relayUrl),
      roomKey: this.roomId,
      selfId: this.selfId,
      selfName: prof.name || 'You',
      selfAvatar: prof.avatar || '',
      discordConnected: this.discordConnected,
      peers: [...this.state.peers],
    }
  }

  setDiscordConnected(connected: boolean) {
    if (this.discordConnected === connected) return
    this.discordConnected = connected
    this.emitState()
  }

  setIdlePresence(activity: { details: string; state?: string } | null) {
    this.idlePresence = activity && activity.details.trim()
      ? { details: activity.details.trim().slice(0, 128), state: activity.state?.trim().slice(0, 128) }
      : null
    this.syncDiscordPresence()
  }

  private emitState() {
    const relayUrl = normalizeRelayUrl(this.cb.getRelayUrl() || DEFAULT_COLLAB_RELAY_URL)
    const prof = this.cb.getProfile()
    this.state = {
      ...this.state,
      relayUrl,
      relayConfigured: Boolean(relayUrl),
      roomKey: this.roomId,
      discordConnected: this.discordConnected,
      selfId: this.selfId,
      selfName: prof.name || 'You',
      selfAvatar: prof.avatar || '',
      updatedAt: Date.now(),
    }
    this.cb.onState(this.getState())
    this.syncDiscordPresence()
  }

  private syncDiscordPresence() {
    if (!this.cb.discord) return
    if (!this.state.active || !this.state.kind) {
      if (this.idlePresence) {
        this.cb.discord.setActivity({
          details: this.idlePresence.details,
          state: this.idlePresence.state,
        })
      } else {
        this.cb.discord.setActivity(null)
      }
      return
    }
    const label = this.state.targetName.trim() || (this.state.kind === 'script' ? 'a lorebook' : this.state.kind === 'watch' ? 'anime' : 'a character')
    const peerCount = 1 + this.state.peers.length
    const isWatch = this.state.kind === 'watch'
    this.cb.discord.setActivity({
      details: isWatch ? `Watching ${label}` : `Editing ${label}`,
      state: isWatch
        ? (peerCount > 1 ? 'Watch party' : 'Watch party open')
        : (peerCount > 1 ? 'Co-writing' : 'Open for co-writing'),
      joinCode: this.state.code || undefined,
      partyId: this.roomId ? this.roomId.slice(0, 24) : undefined,
      partySize: peerCount,
      partyMax: 8,
    })
  }

  private readSnapshots(): Record<string, StoredSnapshotRecord> {
    try {
      if (!existsSync(this.snapshotFile)) return {}
      const parsed = JSON.parse(readFileSync(this.snapshotFile, 'utf8'))
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, StoredSnapshotRecord>) : {}
    } catch {
      return {}
    }
  }

  private writeSnapshots(map: Record<string, StoredSnapshotRecord>) {
    try {
      const dir = dirname(this.snapshotFile)
      if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
      writeFileSync(this.snapshotFile, JSON.stringify(map))
    } catch {}
  }

  private snapshotKey(kind: CollabKind, targetId: string) {
    return `${kind}:${targetId || 'default'}`
  }

  private saveBeforeSharingSnapshot(kind: CollabKind, targetId: string, label: string): CollabSafetySnapshot {
    const rec: StoredSnapshotRecord = {
      id: randomUUID(),
      kind,
      targetId,
      label: label || 'Before sharing',
      savedAt: Date.now(),
    }
    if (kind === 'character') {
      const draft = this.cb.getCharacterDraft(targetId)
      if (draft) rec.characterDraft = sanitizeSharedCharacterDraft(draft)
    } else {
      const script = this.cb.getScriptPayload(targetId)
      if (script) rec.script = sanitizeSharedScript(script)
    }
    const all = this.readSnapshots()
    all[this.snapshotKey(kind, targetId)] = rec
    this.writeSnapshots(all)
    return {
      id: rec.id,
      kind: rec.kind,
      targetId: rec.targetId,
      label: rec.label,
      savedAt: rec.savedAt,
    }
  }

  getLatestSnapshot(kind: CollabKind, targetId: string): CollabSafetySnapshot | null {
    const rec = this.readSnapshots()[this.snapshotKey(kind, targetId)]
    if (!rec) return null
    return { id: rec.id, kind: rec.kind, targetId: rec.targetId, label: rec.label, savedAt: rec.savedAt }
  }

  async hostSession(input: { kind: CollabKind; targetId: string; targetName: string }): Promise<{ ok: boolean; error?: string; state: CollabSessionState }> {
    const relayUrl = normalizeRelayUrl(this.cb.getRelayUrl() || DEFAULT_COLLAB_RELAY_URL)
    if (!relayUrl) {
      return {
        ok: false,
        error: 'No sharing server is set yet. Add one in Settings → Sharing & Discord.',
        state: this.getState(),
      }
    }

    this.disconnectSocketOnly()
    const code = generateInviteCode()
    const { roomId, key } = deriveRoomCredentials(code)
    this.roomId = roomId
    this.roomKey = key
    this.manualClose = false
    this.reconnectAttempt = 0
    this.editingField = ''

    const snap = input.kind === 'watch'
      ? null
      : this.saveBeforeSharingSnapshot(input.kind, input.targetId, 'Before sharing')

    if (input.kind === 'character') {
      const d = this.cb.getCharacterDraft(input.targetId)
      this.lastAppliedChar = d ? sanitizeSharedCharacterDraft(d) : null
      this.lastAppliedScript = null
    } else if (input.kind === 'script') {
      const s = this.cb.getScriptPayload(input.targetId)
      this.lastAppliedScript = s ? sanitizeSharedScript(s) : null
      this.lastAppliedChar = null
    } else {
      this.lastAppliedChar = null
      this.lastAppliedScript = null
    }

    const prof = this.cb.getProfile()
    this.chatStore.ensureThread(roomId, input.targetName || 'Shared room', input.kind, code)
    this.state = {
      active: true,
      status: 'connecting',
      kind: input.kind,
      targetId: input.targetId,
      targetName: input.targetName || (input.kind === 'script' ? 'Lorebook' : input.kind === 'watch' ? 'Watch party' : 'Character'),
      role: 'owner',
      code,
      roomKey: roomId,
      link: makeInviteLink(code),
      relayUrl,
      relayConfigured: true,
      selfId: this.selfId,
      selfName: prof.name || 'You',
      selfAvatar: prof.avatar || '',
      peers: [],
      snapshot: snap,
      error: '',
      discordConnected: this.discordConnected,
      updatedAt: Date.now(),
    }
    this.emitState()
    this.openWebSocket()
    this.welcomedRoomKey = roomId
    this.lastPeerLocEmit.clear()
    const welcomeText = input.kind === 'watch'
      ? `Watch party opened for "${this.state.targetName}" — playback and chat stay synced. Share the invite code or invite friends on Discord.`
      : input.kind === 'script'
        ? `Room opened for "${this.state.targetName}" — live edits, page jumps, and chat stay synced. Only you can delete lorebook entries.`
        : `Room opened for "${this.state.targetName}" — live edits, page jumps, and chat stay synced. Only you can publish, change rating, or delete greetings.`
    this.postSystemMessage(welcomeText)
    return { ok: true, state: this.getState() }
  }

  async joinSession(rawInput: string): Promise<{ ok: boolean; error?: string; state: CollabSessionState }> {
    const code = parseInviteCode(rawInput)
    if (!code) {
      return { ok: false, error: "That doesn't look like a valid invite code.", state: this.getState() }
    }
    const relayUrl = normalizeRelayUrl(this.cb.getRelayUrl() || DEFAULT_COLLAB_RELAY_URL)
    if (!relayUrl) {
      return {
        ok: false,
        error: 'No sharing server is set yet. Add one in Settings → Sharing & Discord.',
        state: this.getState(),
      }
    }

    this.disconnectSocketOnly()
    const { roomId, key } = deriveRoomCredentials(code)
    this.roomId = roomId
    this.roomKey = key
    this.manualClose = false
    this.reconnectAttempt = 0
    this.editingField = ''
    this.lastAppliedChar = null
    this.lastAppliedScript = null

    const prof = this.cb.getProfile()
    this.chatStore.ensureThread(roomId, 'Joining…', null, code)
    this.state = {
      active: true,
      status: 'connecting',
      kind: null,
      targetId: '',
      targetName: 'Joining…',
      role: 'guest',
      code,
      roomKey: roomId,
      link: makeInviteLink(code),
      relayUrl,
      relayConfigured: true,
      selfId: this.selfId,
      selfName: prof.name || 'You',
      selfAvatar: prof.avatar || '',
      peers: [],
      snapshot: null,
      error: '',
      discordConnected: this.discordConnected,
      updatedAt: Date.now(),
    }
    this.emitState()
    this.openWebSocket()
    this.welcomedRoomKey = ''
    this.lastPeerLocEmit.clear()
    return { ok: true, state: this.getState() }
  }

  async stopSession(closeForEveryone = true): Promise<CollabSessionState> {
    if (this.state.active && this.roomKey && this.ws && this.ws.readyState === WebSocket.OPEN) {
      if (this.state.role === 'owner' && closeForEveryone) {
        this.sendEncrypted('close', { t: 'close', reason: 'owner_stopped', at: Date.now() }, { close: true })
      } else {
        this.sendEncrypted('leave', { t: 'leave', peerId: this.selfId, at: Date.now() })
      }
    }
    this.manualClose = true
    this.disconnectSocketOnly()
    this.roomId = ''
    this.roomKey = null
    this.editingField = ''
    this.lastAppliedChar = null
    this.lastAppliedScript = null
    const snap = this.state.snapshot
    this.state = {
      ...emptyCollabState(this.cb.getRelayUrl() || DEFAULT_COLLAB_RELAY_URL, this.discordConnected),
      selfId: this.selfId,
      snapshot: snap,
    }
    this.emitState()
    return this.getState()
  }

  async revertToSnapshot(kind?: CollabKind, targetId?: string): Promise<{ ok: boolean; error?: string; state: CollabSessionState }> {
    const k = kind ?? this.state.kind
    const tId = targetId ?? this.state.targetId
    if (!k) return { ok: false, error: 'No safety copy saved yet.', state: this.getState() }
    const rec = this.readSnapshots()[this.snapshotKey(k, tId)]
    if (!rec) return { ok: false, error: 'No safety copy found for this item.', state: this.getState() }

    if (k === 'character' && rec.characterDraft) {
      const clean = sanitizeSharedCharacterDraft({ ...rec.characterDraft, updatedAt: Date.now() })
      this.lastAppliedChar = clean
      this.cb.applyCharacterDraft(tId, clean)
      if (this.state.active && this.state.kind === 'character') {
        this.pushCharacterPatch(clean)
      }
      return { ok: true, state: this.getState() }
    }
    if (k === 'script' && rec.script) {
      const clean = sanitizeSharedScript({ ...rec.script, updatedAt: new Date().toISOString() })
      this.lastAppliedScript = clean
      this.cb.applyScriptPayload(tId, clean)
      if (this.state.active && this.state.kind === 'script') {
        this.pushScriptPatch(clean)
      }
      return { ok: true, state: this.getState() }
    }
    return { ok: false, error: 'Safety copy is empty.', state: this.getState() }
  }

  private sendPresence() {
    if (!this.state.active || !this.roomKey || !this.ws || this.ws.readyState !== WebSocket.OPEN) return
    const prof = this.cb.getProfile()
    this.sendEncrypted('presence', {
      t: 'presence',
      peerId: this.selfId,
      name: prof.name,
      avatar: prof.avatar,
      role: this.state.role || 'guest',
      editingField: this.editingField,
      ...(this.selfLocation ? { location: this.selfLocation } : {}),
      at: Date.now(),
    })
  }

  setEditingField(field: string) {
    const next = String(field || '').slice(0, 60)
    if (next === this.editingField) return
    this.editingField = next
    this.sendPresence()
  }

  setLocation(raw: unknown) {
    const loc = sanitizeCollabLocation(raw)
    if (!loc) return
    const prev = this.selfLocation
    if (prev && prev.space === loc.space && prev.tab === loc.tab && prev.sub === loc.sub && prev.label === loc.label && prev.targetId === loc.targetId) {
      return
    }
    this.selfLocation = loc
    this.sendPresence()
  }

  // ---- Persistent Collaborator Chat ----

  listChatThreads(): CollabChatThreadSummary[] {
    return this.chatStore.listThreads()
  }

  getChatMessages(roomKey?: string): CollabChatMessage[] {
    const key = (roomKey || this.roomId || '').trim()
    if (!key) return []
    return this.chatStore.getMessages(key)
  }

  deleteChatThread(roomKey: string): boolean {
    return this.chatStore.deleteThread(String(roomKey || '').trim())
  }

  togglePinChatThread(roomKey: string): CollabChatThreadSummary | null {
    return this.chatStore.togglePinThread(String(roomKey || '').trim())
  }

  sendChatMessage(input: { text: string; replyToId?: string; roomKey?: string }): { ok: boolean; error?: string; message?: CollabChatMessage; thread?: CollabChatThreadSummary } {
    const targetRoom = (input.roomKey || this.roomId || '').trim()
    if (!targetRoom) return { ok: false, error: 'Join or start a room to chat.' }
    const text = String(input.text || '').trim().slice(0, 4000)
    if (!text) return { ok: false, error: 'Message cannot be empty.' }
    const prof = this.cb.getProfile()
    let replyTo: CollabChatMessage['replyTo'] | undefined
    if (input.replyToId) {
      const ref = this.chatStore.getMessage(targetRoom, input.replyToId)
      if (ref && !ref.deleted) {
        replyTo = {
          id: ref.id,
          senderId: ref.senderId,
          senderName: ref.senderName,
          senderAvatar: ref.senderAvatar,
          text: ref.text.replace(/\s+/g, ' ').trim().slice(0, 180),
        }
      }
    }
    const isLiveRoom = Boolean(this.state.active && this.roomId === targetRoom && this.roomKey)
    const msg: CollabChatMessage = {
      id: randomUUID(),
      roomKey: targetRoom,
      senderId: this.selfId,
      senderName: (prof.name || 'You').slice(0, 48),
      senderAvatar: prof.avatar || '',
      senderRole: isLiveRoom ? (this.state.role || 'guest') : 'guest',
      text,
      ...(replyTo ? { replyTo } : {}),
      reactions: [],
      at: Date.now(),
    }
    const saved = this.chatStore.upsertMessage(targetRoom, msg, {
      title: isLiveRoom ? this.state.targetName : undefined,
      kind: isLiveRoom ? this.state.kind : undefined,
      code: isLiveRoom ? this.state.code : undefined,
    })
    if (!saved) return { ok: false, error: 'Could not save message.' }
    if (isLiveRoom) {
      this.sendEncrypted('chat', {
        t: 'chat_msg',
        message: saved.message,
        roomTitle: this.state.targetName,
        at: saved.message.at,
      })
    }
    this.cb.onChatEvent?.({
      type: 'message',
      roomKey: targetRoom,
      message: saved.message,
      isRemote: false,
      thread: saved.thread,
    })
    return { ok: true, message: saved.message, thread: saved.thread }
  }

  toggleChatReaction(input: { messageId: string; emoji: string; roomKey?: string }): { ok: boolean } {
    const targetRoom = (input.roomKey || this.roomId || '').trim()
    const emoji = sanitizeChatEmoji(input.emoji)
    if (!targetRoom || !input.messageId || !emoji) return { ok: false }
    const res = this.chatStore.applyReaction(targetRoom, input.messageId, emoji, this.selfId)
    if (!res) return { ok: false }
    if (this.state.active && this.roomId === targetRoom && this.roomKey) {
      this.sendEncrypted('chat', {
        t: 'chat_react',
        messageId: input.messageId,
        emoji,
        userId: this.selfId,
        add: res.added,
        at: Date.now(),
      })
    }
    this.cb.onChatEvent?.({
      type: 'reaction',
      roomKey: targetRoom,
      messageId: input.messageId,
      reactions: res.reactions,
    })
    return { ok: true }
  }

  deleteChatMessage(input: { messageId: string; roomKey?: string }): { ok: boolean } {
    const targetRoom = (input.roomKey || this.roomId || '').trim()
    if (!targetRoom || !input.messageId) return { ok: false }
    const ok = this.chatStore.markDeleted(targetRoom, input.messageId, this.selfId)
    if (!ok) return { ok: false }
    if (this.state.active && this.roomId === targetRoom && this.roomKey) {
      this.sendEncrypted('chat', {
        t: 'chat_delete',
        messageId: input.messageId,
        userId: this.selfId,
        at: Date.now(),
      })
    }
    this.cb.onChatEvent?.({
      type: 'delete',
      roomKey: targetRoom,
      messageId: input.messageId,
    })
    return { ok: true }
  }

  sendTyping(typing: boolean) {
    if (!this.state.active || !this.roomId || !this.roomKey) return
    const prof = this.cb.getProfile()
    this.sendEncrypted('typing', {
      t: 'chat_typing',
      peerId: this.selfId,
      name: (prof.name || 'Friend').slice(0, 48),
      typing: Boolean(typing),
      at: Date.now(),
    })
  }

  private postSystemMessage(text: string, action?: CollabChatMessage['systemAction']) {
    if (!this.roomId) return
    const clean = String(text || '').trim().slice(0, 400)
    if (!clean) return
    const msg: CollabChatMessage = {
      id: `sys-${randomUUID()}`,
      roomKey: this.roomId,
      senderId: 'system',
      senderName: 'System',
      senderAvatar: '',
      senderRole: 'owner',
      text: clean,
      reactions: [],
      at: Date.now(),
      system: true,
      ...(action ? { systemAction: action } : {}),
    }
    const saved = this.chatStore.upsertMessage(this.roomId, msg, {
      title: this.state.targetName && this.state.targetName !== 'Joining…' ? this.state.targetName : undefined,
      kind: this.state.kind,
      code: this.state.code,
    })
    if (saved) {
      this.cb.onChatEvent?.({
        type: 'message',
        roomKey: this.roomId,
        message: saved.message,
        isRemote: false,
        thread: saved.thread,
      })
    }
  }

  private maybePostGuestWelcome(hostName?: string) {
    if (this.state.role !== 'guest' || !this.roomId || this.welcomedRoomKey === this.roomId) return
    this.welcomedRoomKey = this.roomId
    const owner = this.state.peers.find((p) => p.role === 'owner')
    const who = (hostName || owner?.name || 'the host').trim()
    const rule = this.state.kind === 'watch'
      ? 'Playback and chat stay synced.'
      : this.state.kind === 'script'
        ? 'Live edits, page jumps, and chat stay synced. Only the owner can delete lorebook entries.'
        : 'Live edits, page jumps, and chat stay synced. Only the owner can publish, change rating, or delete greetings.'
    this.postSystemMessage(
      `You joined ${who}'s room — ${rule}`,
      owner?.location ? { label: `Go to ${owner.location.label}`, location: owner.location } : undefined,
    )
  }

  pushCharacterPatch(draft: OrbitCharacterDraft, fields?: string[]) {
    if (!this.state.active || this.state.kind !== 'character' || !this.roomKey) return
    const cleanIncoming = sanitizeSharedCharacterDraft(draft)
    const clean = this.lastAppliedChar && fields && fields.length > 0
      ? mergeCharacterFields(this.lastAppliedChar, cleanIncoming, fields)
      : cleanIncoming
    const guarded = this.lastAppliedChar && this.state.role === 'guest'
      ? enforceCharacterOwnerLocks(this.lastAppliedChar, clean, 'guest')
      : clean
    this.lastAppliedChar = guarded
    if (guarded.name.trim() && guarded.name !== this.state.targetName) {
      this.state.targetName = guarded.name.trim()
      this.syncDiscordPresence()
    }
    const payload: CollabPatchMessage = {
      type: 'character',
      draft: guarded,
      ...(fields && fields.length > 0 ? { fields: fields.slice(0, 32) } : {}),
      targetId: this.state.targetId,
      at: Date.now(),
    }
    const msgKind = this.state.role === 'owner' ? 'snapshot' : 'patch'
    const msg: CollabInnerMessage =
      msgKind === 'snapshot'
        ? { t: 'snapshot', kind: 'character', targetId: this.state.targetId, targetName: this.state.targetName, role: 'owner', payload, at: Date.now() }
        : { t: 'patch', role: 'guest', payload, at: Date.now() }
    this.sendEncrypted(msgKind, msg)
  }

  pushScriptPatch(script: CollabSharedScriptPayload, fields?: string[]) {
    if (!this.state.active || this.state.kind !== 'script' || !this.roomKey) return
    const cleanIncoming = sanitizeSharedScript(script)
    const clean = this.lastAppliedScript && fields && fields.length > 0
      ? mergeScriptFields(this.lastAppliedScript, cleanIncoming, fields)
      : cleanIncoming
    const guarded = this.lastAppliedScript && this.state.role === 'guest'
      ? enforceScriptOwnerLocks(this.lastAppliedScript, clean, 'guest')
      : clean
    this.lastAppliedScript = guarded
    if (guarded.name.trim() && guarded.name !== this.state.targetName) {
      this.state.targetName = guarded.name.trim()
      this.syncDiscordPresence()
    }
    const payload: CollabPatchMessage = {
      type: 'script',
      script: guarded,
      ...(fields && fields.length > 0 ? { fields: fields.slice(0, 24) } : {}),
      targetId: this.state.targetId,
      at: Date.now(),
    }
    const msgKind = this.state.role === 'owner' ? 'snapshot' : 'patch'
    const msg: CollabInnerMessage =
      msgKind === 'snapshot'
        ? { t: 'snapshot', kind: 'script', targetId: this.state.targetId, targetName: this.state.targetName, role: 'owner', payload, at: Date.now() }
        : { t: 'patch', role: 'guest', payload, at: Date.now() }
    this.sendEncrypted(msgKind, msg)
  }

  notifyRoomEvent(input: { event: 'published' | 'updated'; targetName?: string; botId?: string }) {
    if (!this.state.active || !this.state.kind || !this.roomKey) return
    const prof = this.cb.getProfile()
    const cleanName = String(input.targetName || this.state.targetName || 'item').slice(0, 120)
    const botId = typeof input.botId === 'string' ? input.botId.slice(0, 80) : undefined
    const verb = input.event === 'published' ? 'published' : 'updated'
    const by = (prof.name || 'Host').slice(0, 48)
    this.sendEncrypted('event', {
      t: 'event',
      event: verb,
      kind: this.state.kind,
      targetName: cleanName,
      ...(botId ? { botId } : {}),
      by,
      at: Date.now(),
    })
    this.postSystemMessage(`${by} ${verb} "${cleanName}" on JanitorAI`)
  }

  pushWatchState(watch: CollabWatchState) {
    if (!this.state.active || this.state.kind !== 'watch' || !this.roomKey) return
    const clean = sanitizeSharedWatchState(watch)
    if (clean.animeTitle.trim()) {
      const label = clean.epNo ? `${clean.animeTitle.trim()} · Ep ${clean.epNo}` : clean.animeTitle.trim()
      if (label !== this.state.targetName) {
        this.state.targetName = label
        this.syncDiscordPresence()
      }
    }
    const payload: CollabPatchMessage = {
      type: 'watch',
      watch: clean,
      targetId: clean.animeId || this.state.targetId,
      at: Date.now(),
    }
    const msgKind = this.state.role === 'owner' ? 'snapshot' : 'patch'
    const msg: CollabInnerMessage =
      msgKind === 'snapshot'
        ? { t: 'snapshot', kind: 'watch', targetId: payload.targetId, targetName: this.state.targetName, role: 'owner', payload, at: Date.now() }
        : { t: 'patch', role: 'guest', payload, at: Date.now() }
    this.sendEncrypted(msgKind, msg)
  }

  private openWebSocket() {
    if (this.manualClose || !this.roomId || !this.roomKey) return
    const relayUrl = normalizeRelayUrl(this.cb.getRelayUrl() || DEFAULT_COLLAB_RELAY_URL)
    if (!relayUrl) {
      this.state.status = 'error'
      this.state.error = 'No sharing server is set yet.'
      this.emitState()
      return
    }
    const endpoint = `${relayUrl}/ws?room=${encodeURIComponent(this.roomId)}`
    let sock: WebSocket
    try {
      sock = new WebSocket(endpoint)
    } catch (e) {
      this.state.status = 'error'
      this.state.error = e instanceof Error ? e.message : 'Could not connect to sharing server.'
      this.emitState()
      this.scheduleReconnect()
      return
    }
    this.ws = sock

    sock.addEventListener('open', () => {
      if (this.ws !== sock) return
      this.reconnectAttempt = 0
      this.state.status = 'connected'
      this.state.error = ''
      this.emitState()
      this.startTimers()
      this.sendHelloAndInitialSnapshot()
    })

    sock.addEventListener('message', (evt) => {
      if (this.ws !== sock) return
      const raw = typeof evt.data === 'string' ? evt.data : ''
      if (!raw) return
      this.handleRelayMessage(raw)
    })

    sock.addEventListener('close', (evt) => {
      if (this.ws !== sock) return
      this.stopTimers()
      this.ws = null
      if (this.manualClose) return
      if (evt.code === 1000 && evt.reason === 'Room closed by owner') {
        this.state.status = 'closed'
        this.state.active = false
        this.state.error = 'The host stopped sharing this room.'
        this.emitState()
        return
      }
      this.state.status = 'reconnecting'
      this.emitState()
      this.scheduleReconnect()
    })

    sock.addEventListener('error', () => {
      if (this.ws !== sock) return
      if (this.state.status === 'connecting') {
        this.state.error = 'Could not reach the sharing server. Retrying…'
        this.emitState()
      }
    })
  }

  private sendHelloAndInitialSnapshot() {
    const prof = this.cb.getProfile()
    const peer: CollabPeer = {
      id: this.selfId,
      name: prof.name,
      avatar: prof.avatar,
      role: this.state.role || 'guest',
      editingField: this.editingField,
      ...(this.selfLocation ? { location: this.selfLocation } : {}),
      lastSeen: Date.now(),
    }
    this.sendEncrypted('hello', {
      t: 'hello',
      peer,
      kind: this.state.kind || 'character',
      targetId: this.state.targetId,
      targetName: this.state.targetName,
    })

    if (this.state.role === 'owner' && this.state.kind) {
      if (this.state.kind === 'character') {
        const draft = this.cb.getCharacterDraft(this.state.targetId)
        if (draft) {
          this.pushCharacterPatch(draft)
        }
      } else if (this.state.kind === 'script') {
        const script = this.cb.getScriptPayload(this.state.targetId)
        if (script) {
          this.pushScriptPatch(script)
        }
      } else if (this.state.kind === 'watch') {
        const watch = this.cb.getWatchState?.(this.state.targetId)
        if (watch) {
          this.pushWatchState(watch)
        }
      }
      this.sendChatHistory()
    }
  }

  private sendChatHistory() {
    if (!this.roomId || !this.roomKey) return
    const msgs = this.chatStore.getMessages(this.roomId).slice(-150)
    if (msgs.length === 0) return
    this.sendEncrypted('history', {
      t: 'chat_history',
      messages: msgs,
      roomTitle: this.state.targetName,
      at: Date.now(),
    })
  }

  private sendEncrypted(kind: string, msg: CollabInnerMessage, extra?: { close?: boolean }) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.roomKey) return
    try {
      const box = sealPayload(this.roomKey, msg, this.roomId)
      this.ws.send(JSON.stringify({
        t: 'env',
        sender: this.selfId,
        kind,
        data: JSON.stringify(box),
        ...(extra?.close ? { close: true } : {}),
      }))
    } catch {}
  }

  private handleRelayMessage(raw: string) {
    let parsed: { t?: string; env?: CollabWireEnvelope }
    try {
      parsed = JSON.parse(raw)
    } catch {
      return
    }
    if (parsed.t === 'pong' || parsed.t !== 'env' || !parsed.env || !this.roomKey) return
    const env = parsed.env
    if (env.sender === this.selfId) return

    let box: unknown
    try {
      box = JSON.parse(env.data)
    } catch {
      return
    }
    let inner: CollabInnerMessage
    try {
      inner = openPayload<CollabInnerMessage>(this.roomKey, box, this.roomId)
    } catch {
      // Wrong key or tampered packet — silently drop.
      return
    }

    this.handleInnerMessage(env.sender, inner)
  }

  private upsertPeer(peer: CollabPeer): { isNew: boolean; locChanged: CollabLocation | null } {
    if (!peer.id || peer.id === this.selfId) return { isNew: false, locChanged: null }
    const existing = this.state.peers.find((p) => p.id === peer.id)
    const incomingLoc = sanitizeCollabLocation(peer.location)
    const cleanLoc = incomingLoc ?? existing?.location
    const nextPeer: CollabPeer = {
      id: peer.id.slice(0, 64),
      name: (peer.name || 'Friend').slice(0, 48),
      avatar: typeof peer.avatar === 'string' && (peer.avatar.startsWith('http') || peer.avatar.startsWith('data:image/'))
        ? peer.avatar
        : (existing?.avatar || ''),
      role: peer.role === 'owner' ? 'owner' : 'guest',
      editingField: String(peer.editingField || '').slice(0, 60),
      ...(cleanLoc ? { location: cleanLoc } : {}),
      lastSeen: Date.now(),
    }
    const next = this.state.peers.filter((p) => p.id !== peer.id)
    next.push(nextPeer)
    this.state.peers = next

    let locChanged: CollabLocation | null = null
    if (existing && incomingLoc && existing.location?.label !== incomingLoc.label) {
      const prevEmit = this.lastPeerLocEmit.get(nextPeer.id)
      const now = Date.now()
      if (!prevEmit || (prevEmit.label !== incomingLoc.label && now - prevEmit.at > 4_000)) {
        this.lastPeerLocEmit.set(nextPeer.id, { label: incomingLoc.label, at: now })
        locChanged = incomingLoc
      }
    } else if (!existing && incomingLoc) {
      this.lastPeerLocEmit.set(nextPeer.id, { label: incomingLoc.label, at: Date.now() })
    }
    return { isNew: !existing, locChanged }
  }

  private handleInnerMessage(senderId: string, msg: CollabInnerMessage) {
    if (msg.t === 'hello') {
      const { isNew } = this.upsertPeer({ ...msg.peer, id: msg.peer?.id || senderId })
      const peerName = (msg.peer?.name || 'Friend').slice(0, 48)
      if (isNew && msg.peer?.role !== 'owner') {
        this.postSystemMessage(`${peerName} joined the room`)
      } else if (isNew && msg.peer?.role === 'owner' && this.state.role === 'guest') {
        this.maybePostGuestWelcome(peerName)
      }
      // Owner replies with fresh snapshot + saved chat history so late-joining guests stay in sync.
      if (this.state.role === 'owner' && this.state.kind) {
        if (this.state.kind === 'character') {
          const d = this.cb.getCharacterDraft(this.state.targetId)
          if (d) this.pushCharacterPatch(d)
        } else if (this.state.kind === 'script') {
          const s = this.cb.getScriptPayload(this.state.targetId)
          if (s) this.pushScriptPatch(s)
        } else if (this.state.kind === 'watch') {
          const w = this.cb.getWatchState?.(this.state.targetId)
          if (w) this.pushWatchState(w)
        }
        this.sendChatHistory()
      }
      this.emitState()
      return
    }

    if (msg.t === 'presence') {
      const peerId = msg.peerId || senderId
      const peerName = (msg.name || 'Friend').slice(0, 48)
      const { locChanged } = this.upsertPeer({
        id: peerId,
        name: peerName,
        avatar: msg.avatar,
        role: msg.role,
        editingField: msg.editingField,
        location: msg.location,
        lastSeen: Date.now(),
      })
      if (locChanged && this.roomId) {
        this.cb.onChatEvent?.({
          type: 'activity',
          roomKey: this.roomId,
          peerId,
          peerName,
          text: `${peerName} switched to ${locChanged.label}`,
          location: locChanged,
          at: Date.now(),
        })
      }
      this.emitState()
      return
    }

    if (msg.t === 'chat_msg') {
      if (!this.roomId) return
      const clean = sanitizeChatMessage(msg.message, this.roomId)
      if (!clean) return
      clean.roomKey = this.roomId
      const saved = this.chatStore.upsertMessage(this.roomId, clean, {
        title: msg.roomTitle || this.state.targetName,
        kind: this.state.kind,
        code: this.state.code,
      })
      if (saved) {
        this.cb.onChatEvent?.({
          type: 'message',
          roomKey: this.roomId,
          message: saved.message,
          isRemote: saved.inserted && saved.message.senderId !== this.selfId,
          thread: saved.thread,
        })
      }
      return
    }

    if (msg.t === 'chat_react') {
      if (!this.roomId || !msg.messageId || !msg.userId) return
      const res = this.chatStore.applyReaction(this.roomId, msg.messageId, msg.emoji, msg.userId, Boolean(msg.add))
      if (res) {
        this.cb.onChatEvent?.({
          type: 'reaction',
          roomKey: this.roomId,
          messageId: msg.messageId,
          reactions: res.reactions,
        })
      }
      return
    }

    if (msg.t === 'chat_delete') {
      if (!this.roomId || !msg.messageId || !msg.userId) return
      if (this.chatStore.markDeleted(this.roomId, msg.messageId, msg.userId)) {
        this.cb.onChatEvent?.({
          type: 'delete',
          roomKey: this.roomId,
          messageId: msg.messageId,
        })
      }
      return
    }

    if (msg.t === 'chat_history') {
      if (!this.roomId || !Array.isArray(msg.messages)) return
      const normalized = msg.messages.map((m) => ({ ...m, roomKey: this.roomId }))
      const merged = this.chatStore.mergeHistory(this.roomId, normalized, {
        title: msg.roomTitle || this.state.targetName,
        kind: this.state.kind,
        code: this.state.code,
      })
      this.cb.onChatEvent?.({
        type: 'history',
        roomKey: this.roomId,
        messages: merged.messages,
        thread: merged.thread,
      })
      return
    }

    if (msg.t === 'chat_typing') {
      if (!this.roomId) return
      const pid = String(msg.peerId || senderId).slice(0, 64)
      if (!pid || pid === this.selfId) return
      this.cb.onChatEvent?.({
        type: 'typing',
        roomKey: this.roomId,
        peerId: pid,
        name: String(msg.name || 'Friend').slice(0, 48),
        typing: Boolean(msg.typing),
      })
      return
    }

    if (msg.t === 'leave') {
      const targetId = msg.peerId || senderId
      const departing = this.state.peers.find((p) => p.id === targetId)
      this.state.peers = this.state.peers.filter((p) => p.id !== targetId)
      if (departing) {
        this.postSystemMessage(`${departing.name} left the room`)
      }
      this.emitState()
      return
    }

    if (msg.t === 'close') {
      this.manualClose = true
      this.disconnectSocketOnly()
      this.state.active = false
      this.state.status = 'closed'
      this.state.error = 'The host stopped sharing this room.'
      this.emitState()
      return
    }

    if (msg.t === 'event') {
      const verb = msg.event === 'published' ? 'published' : 'updated'
      const targetName = String(msg.targetName || this.state.targetName || '').slice(0, 120)
      const by = String(msg.by || 'Host').slice(0, 48)
      this.cb.onRoomEvent?.({
        event: verb,
        kind: msg.kind || this.state.kind || 'character',
        targetName,
        ...(typeof msg.botId === 'string' && msg.botId ? { botId: msg.botId.slice(0, 80) } : {}),
        by,
        at: typeof msg.at === 'number' ? msg.at : Date.now(),
      })
      this.postSystemMessage(`${by} ${verb} "${targetName}" on JanitorAI`)
      return
    }

    if (msg.t === 'snapshot' || msg.t === 'patch') {
      const payload = msg.payload
      if (!payload) return
      const senderRole: CollabRole = msg.t === 'snapshot' ? 'owner' : (msg.role === 'owner' ? 'owner' : 'guest')

      if (payload.type === 'character') {
        const wasUnbound = this.state.kind === null
        const targetId = this.state.role === 'guest' ? 'collab-draft' : (this.state.targetId || payload.targetId)
        if (wasUnbound) {
          this.state.kind = 'character'
          this.state.targetId = targetId
          this.state.snapshot = this.saveBeforeSharingSnapshot('character', targetId, 'Before joining')
        }
        const incomingRaw = sanitizeSharedCharacterDraft(payload.draft)
        const mergedIncoming = this.lastAppliedChar && payload.fields && payload.fields.length > 0
          ? mergeCharacterFields(this.lastAppliedChar, incomingRaw, payload.fields)
          : incomingRaw
        const applied = this.lastAppliedChar
          ? enforceCharacterOwnerLocks(this.lastAppliedChar, mergedIncoming, senderRole)
          : mergedIncoming
        this.lastAppliedChar = applied
        if (applied.name.trim()) this.state.targetName = applied.name.trim()
        this.cb.applyCharacterDraft(targetId, applied)
        if (wasUnbound) {
          this.cb.onRemoteJoinedTarget({ kind: 'character', targetId, targetName: this.state.targetName })
          this.maybePostGuestWelcome()
        }
        // If a guest tried a locked change (rating or greeting delete), owner broadcasts the authoritative state back.
        if (
          this.state.role === 'owner' &&
          (applied.is_nsfw !== mergedIncoming.is_nsfw || applied.first_messages.length !== mergedIncoming.first_messages.length)
        ) {
          this.pushCharacterPatch(applied)
        }
        this.emitState()
        return
      }

      if (payload.type === 'script') {
        const wasUnbound = this.state.kind === null
        const targetId = this.state.targetId || payload.targetId || payload.script.id
        if (wasUnbound) {
          this.state.kind = 'script'
          this.state.targetId = targetId
          this.state.snapshot = this.saveBeforeSharingSnapshot('script', targetId, 'Before joining')
        }
        const incomingRaw = sanitizeSharedScript(payload.script)
        const mergedIncoming = this.lastAppliedScript && payload.fields && payload.fields.length > 0
          ? mergeScriptFields(this.lastAppliedScript, incomingRaw, payload.fields)
          : incomingRaw
        const applied = this.lastAppliedScript
          ? enforceScriptOwnerLocks(this.lastAppliedScript, mergedIncoming, senderRole)
          : mergedIncoming
        this.lastAppliedScript = applied
        if (applied.name.trim()) this.state.targetName = applied.name.trim()
        this.cb.applyScriptPayload(targetId, applied)
        if (wasUnbound) {
          this.cb.onRemoteJoinedTarget({ kind: 'script', targetId, targetName: this.state.targetName })
          this.maybePostGuestWelcome()
        }
        if (
          this.state.role === 'owner' &&
          applied.kind === 'lorebook' &&
          Array.isArray(applied.entries) &&
          Array.isArray(mergedIncoming.entries) &&
          applied.entries.length !== mergedIncoming.entries.length
        ) {
          this.pushScriptPatch(applied)
        }
        this.emitState()
        return
      }

      if (payload.type === 'watch') {
        const wasUnbound = this.state.kind === null
        const clean = sanitizeSharedWatchState(payload.watch)
        const targetId = clean.animeId || this.state.targetId || payload.targetId
        if (wasUnbound) {
          this.state.kind = 'watch'
          this.state.targetId = targetId
        }
        if (clean.animeTitle.trim()) {
          this.state.targetName = clean.epNo ? `${clean.animeTitle.trim()} · Ep ${clean.epNo}` : clean.animeTitle.trim()
        }
        this.cb.applyWatchState?.(targetId, clean)
        if (wasUnbound) {
          this.cb.onRemoteJoinedTarget({ kind: 'watch', targetId, targetName: this.state.targetName })
          this.maybePostGuestWelcome()
        }
        this.emitState()
      }
    }
  }

  private startTimers() {
    this.stopTimers()
    this.heartbeatTimer = setInterval(() => {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        try { this.ws.send(JSON.stringify({ t: 'ping' })) } catch {}
        this.sendPresence()
      }
    }, HEARTBEAT_MS)
    this.pruneTimer = setInterval(() => {
      const cutoff = Date.now() - PEER_STALE_MS
      const kept = this.state.peers.filter((p) => p.lastSeen >= cutoff)
      if (kept.length !== this.state.peers.length) {
        this.state.peers = kept
        this.emitState()
      }
    }, 10_000)
  }

  private stopTimers() {
    if (this.heartbeatTimer) { clearInterval(this.heartbeatTimer); this.heartbeatTimer = null }
    if (this.pruneTimer) { clearInterval(this.pruneTimer); this.pruneTimer = null }
  }

  private scheduleReconnect() {
    if (this.reconnectTimer || this.manualClose) return
    const delay = Math.min(MAX_RECONNECT_DELAY_MS, 1000 * Math.pow(2, this.reconnectAttempt))
    this.reconnectAttempt += 1
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      this.openWebSocket()
    }, delay)
  }

  private disconnectSocketOnly() {
    this.stopTimers()
    if (this.reconnectTimer) { clearTimeout(this.reconnectTimer); this.reconnectTimer = null }
    if (this.ws) {
      const old = this.ws
      this.ws = null
      try { old.close(1000, 'closing') } catch {}
    }
  }

  dispose() {
    this.manualClose = true
    this.disconnectSocketOnly()
  }
}
