import { appendFileSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { score } from '../shared/route'
import type { Category, Event, Ratings, RoomMeta, Settings, Skill, Spent } from '../shared/types'

export type Cipher = {
  seal(text: string): Promise<string>
  open(sealed: string): Promise<{ value: string; shouldReEncrypt?: boolean }>
}

// Logs read only for search are kept for this many rooms, so a search does not hold every log.
const COLD = 30
const RETRY = 5000

const DEFAULTS: Settings = { models: {}, disabled: [], notify: true, defaultCrew: [] }

export function readJson<T>(file: string, fallback: T): T {
  try { return JSON.parse(readFileSync(file, 'utf8')) as T } catch { return fallback }
}

export function writeJson(file: string, value: unknown) {
  writeText(file, JSON.stringify(value, null, 1))
}

function writeText(file: string, text: string) {
  const tmp = `${file}.${process.pid}.tmp`
  writeFileSync(tmp, text)
  // On Windows a virus scanner or the indexer can hold the target open for a moment.
  for (let i = 1; ; i++) {
    try {
      renameSync(tmp, file)
      return
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code
      if (i >= 5 || (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES')) {
        rmSync(tmp, { force: true })
        throw e
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 40 * i)
    }
  }
}

// The room list is the one file whose loss loses everything, so each good write is also kept as
// a backup. A file that does not parse is set aside before anything can overwrite it.
export function readRooms(dir: string): RoomMeta[] {
  const file = join(dir, 'rooms.json')
  if (!existsSync(file)) return readJson<RoomMeta[]>(`${file}.bak`, [])
  try {
    const list = JSON.parse(readFileSync(file, 'utf8'))
    if (Array.isArray(list)) return list
  } catch {}
  try { copyFileSync(file, join(dir, `rooms.json.unreadable-${Date.now()}`)) } catch {}
  return readJson<RoomMeta[]>(`${file}.bak`, [])
}

export class Store {
  private rooms = new Map<string, RoomMeta>()
  private logs = new Map<string, Event[]>()
  private cold = new Map<string, Event[]>()
  // Lines that could not be written yet, a full disk say, in order, per room or for the ledger.
  private pending = new Map<string, string>()
  private dirty = new Set<string>()
  private flushTimer: NodeJS.Timeout | null = null
  settings: Settings
  spent: Record<string, Spent>
  calib: Record<string, { at: number; pct: number; units: number; start: number }[]>
  health: Record<string, string>
  skills: Skill[]
  private arena: Record<string, number>
  ratings: Ratings

  constructor(readonly dir: string, private cipher: Cipher) {
    mkdirSync(join(dir, 'rooms'), { recursive: true })
    mkdirSync(join(dir, 'packs'), { recursive: true })
    for (const meta of readRooms(dir)) this.rooms.set(meta.id, meta)
    this.settings = { ...DEFAULTS, ...readJson<Partial<Settings>>(join(dir, 'settings.json'), {}) }
    const state = readJson<{ calib?: Record<string, { at: number; pct: number; units: number; start: number }[]>; spent?: Record<string, Spent>; health?: Record<string, string>; arena?: Record<string, number>; ratings?: Ratings }>(join(dir, 'state.json'), {})
    this.spent = state.spent ?? {}
    // Older builds stored a different shape here; only lists are kept.
    this.calib = Object.fromEntries(Object.entries(state.calib ?? {}).map(([k, v]) => [k, Array.isArray(v) ? v.filter((r) => r && 'start' in r) : []]))
    this.health = state.health ?? {}
    this.arena = state.arena ?? {}
    this.ratings = state.ratings ?? {}
    this.skills = readJson<Skill[]>(join(dir, 'skills.json'), [])
  }

  list() {
    return [...this.rooms.values()].sort((a, b) => b.updated - a.updated)
  }

  room(id: string) {
    return this.rooms.get(id)
  }

  events(id: string) {
    let log = this.logs.get(id)
    if (log) return log
    log = this.cold.get(id) ?? this.load(id)
    this.cold.delete(id)
    this.logs.set(id, log)
    return log
  }

  // The log for reading only, as search does: rooms nobody has open are not all kept in memory.
  peek(id: string) {
    const log = this.logs.get(id) ?? this.cold.get(id) ?? this.load(id)
    if (!this.logs.has(id)) {
      this.cold.delete(id)
      this.cold.set(id, log)
      if (this.cold.size > COLD) this.cold.delete(this.cold.keys().next().value!)
    }
    return log
  }

  private load(id: string) {
    const log: Event[] = []
    try {
      readFileSync(join(this.dir, 'rooms', `${id}.jsonl`), 'utf8').split('\n').forEach((line, i) => {
        if (!line) return
        // A line that does not parse keeps its place, since agents' heard marks count lines.
        try { log.push(JSON.parse(line)) } catch { log.push({ kind: 'note', id: `unreadable-${i}`, at: 0, text: 'A line of this room could not be read.', tone: 'warn' }) }
      })
    } catch {}
    return log
  }

  create(meta: RoomMeta, events: Event[] = []) {
    this.rooms.set(meta.id, meta)
    this.logs.set(meta.id, [...events])
    if (events.length) writeFileSync(join(this.dir, 'rooms', `${meta.id}.jsonl`), events.map((e) => JSON.stringify(e)).join('\n') + '\n')
    this.touch(meta.id)
  }

  append(id: string, event: Event) {
    // A turn still finishing in a deleted room must not bring its log back.
    const meta = this.rooms.get(id)
    if (!meta) return
    this.events(id).push(event)
    this.write(join(this.dir, 'rooms', `${id}.jsonl`), JSON.stringify(event) + '\n')
    meta.updated = event.at
    this.touch(id)
  }

  replaceEvents(id: string, nextEvents: Event[]) {
    const meta = this.rooms.get(id)
    if (!meta) return
    const copy = [...nextEvents]
    this.logs.set(id, copy)
    this.cold.delete(id)
    const file = join(this.dir, 'rooms', `${id}.jsonl`)
    this.pending.delete(file)
    try {
      const body = copy.length ? copy.map((e) => JSON.stringify(e)).join('\n') + '\n' : ''
      writeFileSync(file, body)
    } catch {}
    meta.updated = copy[copy.length - 1]?.at ?? meta.created
    this.touch(id)
  }

  // Appends a line, after any earlier lines for the same file that failed. A failure keeps the
  // line for the next try instead of throwing into whoever was adding an event.
  private write(file: string, line: string) {
    const text = (this.pending.get(file) ?? '') + line
    try {
      appendFileSync(file, text)
      this.pending.delete(file)
    } catch (e) {
      if (!existsSync(dirname(file))) return
      this.pending.set(file, text)
      console.error(`Could not write ${file}: ${(e as Error).message}`)
      this.flushTimer ??= setTimeout(() => this.flush(), RETRY)
    }
  }

  update(id: string, change: (meta: RoomMeta) => void) {
    const meta = this.rooms.get(id)
    if (!meta) return
    change(meta)
    this.touch(id)
  }

  remove(id: string) {
    this.rooms.delete(id)
    this.logs.delete(id)
    this.cold.delete(id)
    const file = join(this.dir, 'rooms', `${id}.jsonl`)
    this.pending.delete(file)
    rmSync(file, { force: true })
    this.touch(id)
  }

  private touch(id: string) {
    this.dirty.add(id)
    this.flushTimer ??= setTimeout(() => this.flush(), 250)
  }

  // Runs from a timer, so it never throws: what could not be written stays marked and is tried
  // again a little later.
  flush() {
    if (this.flushTimer) clearTimeout(this.flushTimer)
    this.flushTimer = null
    for (const [file, text] of [...this.pending]) {
      this.pending.delete(file)
      this.write(file, text)
    }
    if (!this.dirty.size) return
    const done = [...this.dirty]
    try {
      const text = JSON.stringify([...this.rooms.values()], null, 1)
      writeText(join(this.dir, 'rooms.json'), text)
      for (const id of done) this.dirty.delete(id)
      try { writeText(join(this.dir, 'rooms.json.bak'), text) } catch {}
    } catch (e) {
      console.error(`Could not save the room list: ${(e as Error).message}`)
      this.flushTimer ??= setTimeout(() => this.flush(), RETRY)
    }
  }

  saveSettings(patch: Partial<Settings>) {
    Object.assign(this.settings, patch)
    writeJson(join(this.dir, 'settings.json'), this.settings)
  }

  saveState() {
    writeJson(join(this.dir, 'state.json'), { spent: this.spent, health: this.health, arena: this.arena, ratings: this.ratings, calib: this.calib })
  }

  saveSkills() {
    writeJson(join(this.dir, 'skills.json'), this.skills)
  }

  private keyCache = new Map<string, string>()
  private keyWriteChain: Promise<void> = Promise.resolve()

  async initKeys() {
    const sealed = readJson<Record<string, string>>(join(this.dir, 'keys.json'), {})
    this.keyCache.clear()
    let needsReseal = false
    for (const [k, v] of Object.entries(sealed)) {
      try {
        const opened = await this.cipher.open(v)
        this.keyCache.set(k, opened.value)
        if (opened.shouldReEncrypt) needsReseal = true
      } catch {}
    }
    if (needsReseal) this.scheduleKeyFlush()
  }

  private scheduleKeyFlush() {
    const snapshot = [...this.keyCache.entries()]
    const next = this.keyWriteChain.then(async () => {
      const sealed: Record<string, string> = {}
      for (const [k, v] of snapshot) {
        if (v) sealed[k] = await this.cipher.seal(v)
      }
      writeJson(join(this.dir, 'keys.json'), sealed)
    }).catch(() => {})
    this.keyWriteChain = next
  }

  flushKeys(): Promise<void> {
    return this.keyWriteChain
  }

  keys(): Record<string, string> {
    return Object.fromEntries(this.keyCache.entries())
  }

  setKey(provider: string, key: string) {
    if (key) this.keyCache.set(provider, key)
    else this.keyCache.delete(provider)
    this.scheduleKeyFlush()
  }

  win(agent: string, cat: Category, losers: string[]) {
    this.arena[agent] = (this.arena[agent] ?? 0) + 1
    this.ratings = score(this.ratings, cat, agent, losers)
    this.saveState()
  }

  packFiles() {
    const dir = join(this.dir, 'packs')
    if (!existsSync(dir)) return []
    return readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => join(dir, f))
  }
}
