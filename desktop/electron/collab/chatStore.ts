// Persistent local store for Sunless collaborator chats (zero npm deps).
// Keeps messages, replies, reactions, and a stable local peer ID in orbit/collab-chats.json.

import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import {
  sanitizeChatEmoji,
  sanitizeChatMessage,
  type CollabChatMessage,
  type CollabChatReaction,
  type CollabChatThreadSummary,
  type CollabKind,
} from '../../shared/collab'

type StoredThread = {
  meta: CollabChatThreadSummary
  messages: CollabChatMessage[]
}

type StoredChatFile = {
  version: 1
  selfId: string
  threads: Record<string, StoredThread>
}

const MAX_MESSAGES_PER_THREAD = 500
const MAX_THREADS = 120

export class CollabChatStore {
  private filePath: string
  private data: StoredChatFile

  constructor(dataDir: string) {
    this.filePath = join(dataDir, 'orbit', 'collab-chats.json')
    this.data = this.load()
  }

  private load(): StoredChatFile {
    try {
      if (existsSync(this.filePath)) {
        const parsed = JSON.parse(readFileSync(this.filePath, 'utf8')) as Partial<StoredChatFile>
        if (parsed && typeof parsed === 'object') {
          const selfId = typeof parsed.selfId === 'string' && parsed.selfId.trim()
            ? parsed.selfId.trim()
            : randomUUID()
          const rawThreads = parsed.threads && typeof parsed.threads === 'object' ? parsed.threads : {}
          const threads: Record<string, StoredThread> = {}
          for (const [key, val] of Object.entries(rawThreads)) {
            if (!val || typeof val !== 'object') continue
            const rec = val as Partial<StoredThread>
            const messages = Array.isArray(rec.messages)
              ? rec.messages
                  .map((m) => sanitizeChatMessage(m, key))
                  .filter((m): m is CollabChatMessage => m !== null)
                  .slice(-MAX_MESSAGES_PER_THREAD)
              : []
            const meta = rec.meta && typeof rec.meta === 'object'
              ? {
                  roomKey: key,
                  title: String(rec.meta.title || 'Shared room').slice(0, 120),
                  kind: rec.meta.kind === 'character' || rec.meta.kind === 'script' || rec.meta.kind === 'watch'
                    ? rec.meta.kind
                    : null,
                  code: String(rec.meta.code || '').slice(0, 32),
                  pinned: Boolean(rec.meta.pinned),
                  memberCount: this.countMembers(messages),
                  memberAvatars: this.pickAvatars(messages),
                  lastMessageAt: Number(rec.meta.lastMessageAt) || 0,
                  lastMessageText: String(rec.meta.lastMessageText || '').slice(0, 160),
                  lastSenderName: String(rec.meta.lastSenderName || '').slice(0, 48),
                  messageCount: messages.length,
                  updatedAt: Number(rec.meta.updatedAt) || Date.now(),
                }
              : this.buildMeta(key, 'Shared room', null, '', messages)
            threads[key] = { meta, messages }
          }
          return { version: 1, selfId, threads }
        }
      }
    } catch {}
    const fresh: StoredChatFile = { version: 1, selfId: randomUUID(), threads: {} }
    this.saveData(fresh)
    return fresh
  }

  private saveData(data: StoredChatFile) {
    try {
      const dir = dirname(this.filePath)
      if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
      writeFileSync(this.filePath, JSON.stringify(data))
    } catch {}
  }

  private save() {
    const keys = Object.keys(this.data.threads)
    if (keys.length > MAX_THREADS) {
      keys.sort((a, b) => (this.data.threads[b].meta.updatedAt || 0) - (this.data.threads[a].meta.updatedAt || 0))
      for (const stale of keys.slice(MAX_THREADS)) {
        delete this.data.threads[stale]
      }
    }
    this.saveData(this.data)
  }

  private countMembers(messages: CollabChatMessage[]): number {
    const ids = new Set<string>()
    for (const m of messages) if (m.senderId && !m.system && m.senderId !== 'system') ids.add(m.senderId)
    return ids.size
  }

  private pickAvatars(messages: CollabChatMessage[]): string[] {
    const seen = new Set<string>()
    const avatars: string[] = []
    for (let i = messages.length - 1; i >= 0 && avatars.length < 2; i--) {
      const m = messages[i]
      if (!m.senderId || m.system || m.senderId === 'system' || seen.has(m.senderId)) continue
      seen.add(m.senderId)
      if (m.senderAvatar) avatars.push(m.senderAvatar)
    }
    return avatars
  }

  private buildMeta(
    roomKey: string,
    title: string,
    kind: CollabKind | null,
    code: string,
    messages: CollabChatMessage[],
    prev?: CollabChatThreadSummary,
  ): CollabChatThreadSummary {
    const last = [...messages].reverse().find((m) => !m.deleted && !m.system) ?? [...messages].reverse().find((m) => !m.deleted)
    return {
      roomKey,
      title: (title || prev?.title || 'Shared room').slice(0, 120),
      kind: kind ?? prev?.kind ?? null,
      code: (code || prev?.code || '').slice(0, 32),
      pinned: prev?.pinned === true,
      memberCount: this.countMembers(messages),
      memberAvatars: this.pickAvatars(messages),
      lastMessageAt: last?.at ?? prev?.lastMessageAt ?? 0,
      lastMessageText: last ? last.text.replace(/\s+/g, ' ').trim().slice(0, 160) : (prev?.lastMessageText ?? ''),
      lastSenderName: last?.senderName ?? prev?.lastSenderName ?? '',
      messageCount: messages.length,
      updatedAt: Math.max(Date.now(), last?.at ?? 0, prev?.updatedAt ?? 0),
    }
  }

  getSelfId(): string {
    return this.data.selfId
  }

  listThreads(): CollabChatThreadSummary[] {
    return Object.values(this.data.threads)
      .filter((t) => t.messages.length > 0 || t.meta.lastMessageAt > 0 || t.meta.pinned)
      .map((t) => ({ ...t.meta }))
      .sort((a, b) => {
        if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1
        return (b.lastMessageAt || b.updatedAt) - (a.lastMessageAt || a.updatedAt)
      })
  }

  togglePinThread(roomKey: string): CollabChatThreadSummary | null {
    const existing = this.data.threads[roomKey]
    if (!existing) return null
    existing.meta = { ...existing.meta, pinned: !existing.meta.pinned }
    this.save()
    return { ...existing.meta }
  }

  getMessages(roomKey: string): CollabChatMessage[] {
    if (!roomKey) return []
    const t = this.data.threads[roomKey]
    return t ? t.messages.map((m) => ({ ...m, reactions: m.reactions.map((r) => ({ ...r, userIds: [...r.userIds] })) })) : []
  }

  getMessage(roomKey: string, messageId: string): CollabChatMessage | null {
    const t = this.data.threads[roomKey]
    if (!t) return null
    return t.messages.find((m) => m.id === messageId) ?? null
  }

  ensureThread(roomKey: string, title: string, kind: CollabKind | null, code = ''): CollabChatThreadSummary {
    const existing = this.data.threads[roomKey]
    if (!existing) {
      const meta = this.buildMeta(roomKey, title, kind, code, [])
      this.data.threads[roomKey] = { meta, messages: [] }
      return { ...meta }
    }
    const nextTitle = title && title !== 'Joining…' ? title.slice(0, 120) : existing.meta.title
    const nextKind = kind ?? existing.meta.kind
    const nextCode = code || existing.meta.code
    if (nextTitle !== existing.meta.title || nextKind !== existing.meta.kind || nextCode !== existing.meta.code) {
      existing.meta = { ...existing.meta, title: nextTitle, kind: nextKind, code: nextCode }
      if (existing.messages.length > 0) this.save()
    }
    return { ...existing.meta }
  }

  upsertMessage(
    roomKey: string,
    raw: CollabChatMessage,
    metaHint?: { title?: string; kind?: CollabKind | null; code?: string },
  ): { message: CollabChatMessage; thread: CollabChatThreadSummary; inserted: boolean } | null {
    const clean = sanitizeChatMessage(raw, roomKey)
    if (!clean) return null
    const existing = this.data.threads[roomKey] ?? {
      meta: this.buildMeta(roomKey, metaHint?.title || 'Shared room', metaHint?.kind ?? null, metaHint?.code || '', []),
      messages: [],
    }
    const idx = existing.messages.findIndex((m) => m.id === clean.id)
    let inserted = false
    if (idx >= 0) {
      const prev = existing.messages[idx]
      const mergedReactions = mergeReactions(prev.reactions, clean.reactions)
      existing.messages[idx] = {
        ...prev,
        ...clean,
        deleted: prev.deleted || clean.deleted || undefined,
        text: prev.deleted || clean.deleted ? '' : clean.text,
        reactions: mergedReactions,
      }
    } else {
      existing.messages.push(clean)
      existing.messages.sort((a, b) => a.at - b.at)
      if (existing.messages.length > MAX_MESSAGES_PER_THREAD) {
        existing.messages = existing.messages.slice(-MAX_MESSAGES_PER_THREAD)
      }
      inserted = true
    }
    existing.meta = this.buildMeta(
      roomKey,
      metaHint?.title || existing.meta.title,
      metaHint?.kind ?? existing.meta.kind,
      metaHint?.code || existing.meta.code,
      existing.messages,
      existing.meta,
    )
    this.data.threads[roomKey] = existing
    this.save()
    const finalMsg = existing.messages.find((m) => m.id === clean.id) || clean
    return { message: finalMsg, thread: { ...existing.meta }, inserted }
  }

  mergeHistory(
    roomKey: string,
    incoming: CollabChatMessage[],
    metaHint?: { title?: string; kind?: CollabKind | null; code?: string },
  ): { messages: CollabChatMessage[]; thread: CollabChatThreadSummary } {
    const existing = this.data.threads[roomKey] ?? {
      meta: this.buildMeta(roomKey, metaHint?.title || 'Shared room', metaHint?.kind ?? null, metaHint?.code || '', []),
      messages: [],
    }
    const byId = new Map<string, CollabChatMessage>()
    for (const m of existing.messages) byId.set(m.id, m)
    let changed = false
    for (const raw of incoming) {
      const clean = sanitizeChatMessage(raw, roomKey)
      if (!clean) continue
      const prev = byId.get(clean.id)
      if (!prev) {
        byId.set(clean.id, clean)
        changed = true
      } else {
        const mergedReactions = mergeReactions(prev.reactions, clean.reactions)
        const deleted = prev.deleted || clean.deleted || undefined
        if (deleted !== prev.deleted || JSON.stringify(mergedReactions) !== JSON.stringify(prev.reactions)) {
          byId.set(clean.id, { ...prev, deleted, text: deleted ? '' : prev.text, reactions: mergedReactions })
          changed = true
        }
      }
    }
    const merged = Array.from(byId.values())
      .sort((a, b) => a.at - b.at)
      .slice(-MAX_MESSAGES_PER_THREAD)
    existing.messages = merged
    existing.meta = this.buildMeta(
      roomKey,
      metaHint?.title || existing.meta.title,
      metaHint?.kind ?? existing.meta.kind,
      metaHint?.code || existing.meta.code,
      merged,
      existing.meta,
    )
    this.data.threads[roomKey] = existing
    if (changed) this.save()
    return { messages: this.getMessages(roomKey), thread: { ...existing.meta } }
  }

  applyReaction(
    roomKey: string,
    messageId: string,
    rawEmoji: string,
    userId: string,
    add?: boolean,
  ): { reactions: CollabChatReaction[]; added: boolean } | null {
    const emoji = sanitizeChatEmoji(rawEmoji)
    if (!emoji || !userId) return null
    const existing = this.data.threads[roomKey]
    if (!existing) return null
    const msg = existing.messages.find((m) => m.id === messageId)
    if (!msg) return null
    const reactions = msg.reactions.map((r) => ({ emoji: r.emoji, userIds: [...r.userIds] }))
    let bucket = reactions.find((r) => r.emoji === emoji)
    const has = bucket ? bucket.userIds.includes(userId) : false
    const shouldAdd = add === undefined ? !has : add
    if (shouldAdd && !has) {
      if (!bucket) {
        if (reactions.length >= 32) return null
        bucket = { emoji, userIds: [] }
        reactions.push(bucket)
      }
      bucket.userIds.push(userId)
    } else if (!shouldAdd && has && bucket) {
      bucket.userIds = bucket.userIds.filter((id) => id !== userId)
    }
    msg.reactions = reactions.filter((r) => r.userIds.length > 0)
    this.save()
    return { reactions: msg.reactions.map((r) => ({ emoji: r.emoji, userIds: [...r.userIds] })), added: shouldAdd }
  }

  markDeleted(roomKey: string, messageId: string, userId: string): boolean {
    const existing = this.data.threads[roomKey]
    if (!existing) return false
    const msg = existing.messages.find((m) => m.id === messageId)
    if (!msg) return false
    if (msg.senderId !== userId) return false
    if (msg.deleted) return true
    msg.deleted = true
    msg.text = ''
    existing.meta = this.buildMeta(roomKey, existing.meta.title, existing.meta.kind, existing.meta.code, existing.messages, existing.meta)
    this.save()
    return true
  }

  deleteThread(roomKey: string): boolean {
    if (!this.data.threads[roomKey]) return false
    delete this.data.threads[roomKey]
    this.save()
    return true
  }
}

function mergeReactions(a: CollabChatReaction[], b: CollabChatReaction[]): CollabChatReaction[] {
  const map = new Map<string, Set<string>>()
  for (const r of [...a, ...b]) {
    const emoji = sanitizeChatEmoji(r.emoji)
    if (!emoji) continue
    const set = map.get(emoji) ?? new Set<string>()
    for (const u of r.userIds) if (u) set.add(u)
    map.set(emoji, set)
  }
  const out: CollabChatReaction[] = []
  for (const [emoji, set] of map.entries()) {
    if (set.size > 0) out.push({ emoji, userIds: Array.from(set).slice(0, 50) })
  }
  return out.slice(0, 32)
}
