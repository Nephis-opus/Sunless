import { createHash } from 'node:crypto'
import vm from 'node:vm'
import {
  evaluateLorebookTriggers,
  type OrbitLorebookDebugHit,
  type OrbitScript,
  type OrbitScriptConsoleEntry,
  type OrbitScriptDebugResult,
  type OrbitScriptDiffLine,
  type OrbitScriptFieldDiff,
  type OrbitScriptRunMode,
  type OrbitScriptV2Telemetry,
} from '../../shared/orbit'

function computeLineDiff(before: string, after: string): { lines: OrbitScriptDiffLine[]; added: number; removed: number; modified: number } {
  const a = before.split('\n')
  const b = after.split('\n')
  const lines: OrbitScriptDiffLine[] = []
  let added = 0
  let removed = 0
  let modified = 0

  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let endA = a.length - 1
  let endB = b.length - 1
  while (endA >= start && endB >= start && a[endA] === b[endB]) {
    endA--
    endB--
  }

  const ctxStart = Math.max(0, start - 2)
  for (let i = ctxStart; i < start; i++) {
    lines.push({ kind: 'same', text: a[i] })
  }

  const midA = a.slice(start, endA + 1)
  const midB = b.slice(start, endB + 1)

  if (midA.length === 0) {
    for (const line of midB) {
      lines.push({ kind: 'add', text: line })
      added++
    }
  } else if (midB.length === 0) {
    for (const line of midA) {
      lines.push({ kind: 'remove', text: line })
      removed++
    }
  } else {
    const shared = Math.min(midA.length, midB.length)
    for (let i = 0; i < shared; i++) {
      if (midA[i] === midB[i]) {
        lines.push({ kind: 'same', text: midA[i] })
      } else {
        lines.push({ kind: 'remove', text: midA[i] })
        lines.push({ kind: 'add', text: midB[i] })
        modified++
      }
    }
    for (let i = shared; i < midA.length; i++) {
      lines.push({ kind: 'remove', text: midA[i] })
      removed++
    }
    for (let i = shared; i < midB.length; i++) {
      lines.push({ kind: 'add', text: midB[i] })
      added++
    }
  }

  const ctxEnd = Math.min(a.length - 1, endA + 2)
  for (let i = endA + 1; i <= ctxEnd; i++) {
    lines.push({ kind: 'same', text: a[i] })
  }

  return { lines, added, removed, modified }
}

const MAX_CONSOLE_LOGS = 200
const MAX_ARG_CHARS = 2_000
const MAX_FIELD_CHARS = 100_000

const V2_STATE_LIMIT = 4_096
const V2_SAVE_LIMIT = 16_384
const V2_SCENE_RECORD_MAX_FIELDS = 12
const V2_SCENE_RECORD_LIMIT = 600
const V2_SCENE_ON_MAX_ITEMS = 16
const V2_SCENE_TOTAL_LIMIT = 4_096
const V2_GAME_LIMIT = 32_768
const V2_GAMES_MAX = 8
const V2_MEDIA_LIMIT = 16_384
const V2_MEDIA_MAX = 24
const V2_ENTRIES_PUSH_MAX = 500
const V2_NAME_RE = /^[a-z][a-z0-9_]{0,31}$/

function formatArg(val: unknown): string {
  let out: string
  if (typeof val === 'string') out = val
  else {
    try {
      out = JSON.stringify(val)
    } catch {
      out = String(val)
    }
  }
  return out.length > MAX_ARG_CHARS ? `${out.slice(0, MAX_ARG_CHARS)}…` : out
}

function byteLen(val: unknown): number {
  try {
    return Buffer.byteLength(JSON.stringify(val), 'utf8')
  } catch {
    return Number.POSITIVE_INFINITY
  }
}

export function checkScriptSyntax(code: string): { ok: boolean; error?: string; line?: number } {
  const src = String(code ?? '')
  if (!src.trim()) return { ok: true }
  try {
    // JanitorAI Scripts v2 runs code inside a function wrapper so top-level `return;` stops early.
    new vm.Script(`(function(){\n${src}\n})()`, { filename: 'script.js' })
    return { ok: true }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    const stackMatch = err instanceof Error && err.stack ? err.stack.match(/script\.js:(\d+)/) : null
    const rawLine = stackMatch ? Number(stackMatch[1]) : undefined
    return { ok: false, error: msg, line: rawLine !== undefined ? Math.max(1, rawLine - 1) : undefined }
  }
}

/** Deterministic static preflight matching JanitorAI Scripts v2 publish rules. */
export function lintScriptV2(code: string): string[] {
  const src = String(code ?? '')
  if (!src.trim()) return []
  const warnings: string[] = []
  const rules: [RegExp, string][] = [
    [/\beval\s*\(/, 'eval() is blocked by JanitorAI Scripts v2 and will refuse publish.'],
    [/\bnew\s+Proxy\b/, 'Proxy is blocked by JanitorAI Scripts v2 and will refuse publish.'],
    [/\bReflect\s*\./, 'Reflect is blocked by JanitorAI Scripts v2 and will refuse publish.'],
    [/\bglobalThis\s*\[/, 'globalThis[...] is blocked by JanitorAI Scripts v2 and will refuse publish.'],
    [/\bwhile\s*\(\s*true\s*\)/, 'while (true) is refused by JanitorAI Scripts v2 — give the loop a finite condition.'],
    [/\bfetch\s*\(/, 'fetch() does not exist in JanitorAI Scripts v2 (scripts have no network access).'],
    [/\b(?:setTimeout|setInterval)\s*\(/, 'Timers (setTimeout/setInterval) are not allowed in JanitorAI Scripts v2.'],
    [/\b(?:import|require)\s*[\s('"{]/, 'import/require are not allowed — everything must live in one script.'],
    [/\bMath\.random\s*\(/, 'Prefer context.chat.luck[0..5] over Math.random() so regenerating a reply does not re-roll dice.'],
  ]
  for (const [re, msg] of rules) {
    if (re.test(src)) warnings.push(msg)
  }
  return warnings
}

/** 6 deterministic floats in [0, 1) tied to message content + count (JanitorAI `context.chat.luck`). */
export function computeLuckRolls(lastUserMsg: string, messageCount: number): number[] {
  const hash = createHash('sha256').update(`${messageCount}::${lastUserMsg}`).digest()
  const rolls: number[] = []
  for (let i = 0; i < 6; i++) {
    const n = hash.readUInt32BE(i * 4)
    rolls.push(n / 0x1_0000_0000)
  }
  return rolls
}

export type ScriptDebugTurnInput = {
  scripts: OrbitScript[]
  character: {
    name: string
    personality: string
    scenario: string
    example_dialogs?: string
  }
  messages: { role: string; content: string; date?: string }[]
  personaName?: string
  mode?: OrbitScriptRunMode
  pickedChoice?: string | null
  heardCue?: string | null
  contextLength?: number
  /** Per-script initial state/save/board maps for multi-turn v2 testing. */
  states?: Record<string, Record<string, unknown>>
  saves?: Record<string, Record<string, unknown>>
  boards?: Record<string, { top: number[]; players: number; best: number | null; rank: number | null }>
  sceneRecord?: Record<string, boolean | number | string>
  /** Override behavior switches for quick simulation without saving settings first. */
  enableState?: boolean
  enableSave?: boolean
  enableBoard?: boolean
}

export type ScriptTurnExecution = {
  results: OrbitScriptDebugResult[]
  character: {
    name: string
    personality: string
    scenario: string
    example_dialogs: string
  }
}

function clampField(v: unknown, fallback: string): string {
  if (typeof v !== 'string') return fallback
  return v.length > MAX_FIELD_CHARS ? v.slice(0, MAX_FIELD_CHARS) : v
}

function sanitizeSceneRecord(
  base: Record<string, boolean | number | string>,
  patch: Record<string, unknown> | undefined,
  warnings: string[],
): Record<string, boolean | number | string> {
  const next: Record<string, boolean | number | string> = { ...base }
  if (!patch || typeof patch !== 'object') return next
  for (const [k, v] of Object.entries(patch)) {
    if (!V2_NAME_RE.test(k)) {
      warnings.push(`scene.set key "${k}" skipped (must match ${V2_NAME_RE.source}).`)
      continue
    }
    if (v === null) {
      delete next[k]
      continue
    }
    if (typeof v === 'boolean') {
      next[k] = v
    } else if (typeof v === 'number' && Number.isFinite(v)) {
      next[k] = Math.round(Math.max(-1_000_000_000, Math.min(1_000_000_000, v)) * 1000) / 1000
    } else if (typeof v === 'string' && V2_NAME_RE.test(v)) {
      next[k] = v
    } else {
      warnings.push(`scene.set.${k} skipped (value must be boolean, number, or lowercase snake_case word).`)
    }
  }
  if (Object.keys(next).length > V2_SCENE_RECORD_MAX_FIELDS) {
    warnings.push(`scene.record exceeds ${V2_SCENE_RECORD_MAX_FIELDS} fields.`)
  }
  if (byteLen(next) > V2_SCENE_RECORD_LIMIT) {
    warnings.push(`scene.record exceeds ${V2_SCENE_RECORD_LIMIT} bytes.`)
  }
  return next
}

/**
 * Executes assigned Lorebooks & Unified Scripts v2 (Code + Entries + Scene + State/Save/Board/Games/Media)
 * in priority order inside a hardened, timeout-protected sandbox (codeGeneration disabled, JSON-isolated
 * realm data, capped logs/field lengths) and returns structured telemetry plus mutated character fields.
 */
export function executeScriptsForTurn(input: ScriptDebugTurnInput): ScriptTurnExecution {
  const results: OrbitScriptDebugResult[] = []
  const now = Date.now()
  const msgTexts = input.messages.map((m) => String(m.content ?? ''))
  const lastMsg = msgTexts.length ? msgTexts[msgTexts.length - 1] : ''
  let lastUserMsg = ''
  let lastBotDate: string | undefined
  for (let i = input.messages.length - 1; i >= 0; i--) {
    const m = input.messages[i]
    if (!lastUserMsg && m.role === 'user') lastUserMsg = String(m.content ?? '')
    if (!lastBotDate && m.role === 'assistant' && m.date) lastBotDate = m.date
  }
  const firstMsgDate = input.messages.find((m) => m.date)?.date
  const mode: OrbitScriptRunMode = input.mode ?? 'new'
  const luck = computeLuckRolls(lastUserMsg, input.messages.length)
  const personaName = input.personaName?.trim() || null
  let sharedSceneRecord: Record<string, boolean | number | string> = { ...(input.sceneRecord ?? {}) }

  const charState = {
    name: String(input.character.name ?? 'Character'),
    personality: String(input.character.personality ?? ''),
    scenario: String(input.character.scenario ?? ''),
    example_dialogs: String(input.character.example_dialogs ?? ''),
  }

  for (const sc of input.scripts) {
    const entriesHits: OrbitLorebookDebugHit[] = []
    const changes: OrbitScriptFieldDiff[] = []
    const consoleLogs: OrbitScriptConsoleEntry[] = []
    const errors: string[] = []
    const warnings: string[] = []
    const v2: OrbitScriptV2Telemetry = { mode, luck }

    const before = { ...charState }
    const depth = Math.max(1, Math.min(10, Math.round(Number(sc.depth ?? 3) || 3)))
    const lastMessages = input.messages.slice(-depth).map((m) => ({
      is_bot: m.role === 'assistant',
      ...(m.date ? { date: m.date } : {}),
      message: String(m.content ?? ''),
    }))

    const stateOn = Boolean(sc.stateEnabled || input.enableState || input.states?.[sc.id])
    const saveOn = Boolean(sc.saveEnabled || input.enableSave || input.saves?.[sc.id])
    const boardOn = Boolean(sc.boardEnabled || input.enableBoard || input.boards?.[sc.id])

    const source = String(sc.code ?? '')
    const hasCode = sc.kind !== 'lorebook' && Boolean(source.trim())
    const entryList = sc.entries ?? []
    let codeFailed = false
    const forcedEntryOverrides = new Map<string, boolean>()

    if (hasCode) {
      warnings.push(...lintScriptV2(source))
      const pushLog = (level: OrbitScriptConsoleEntry['level'], args: unknown[]) => {
        if (consoleLogs.length >= MAX_CONSOLE_LOGS) {
          if (consoleLogs.length === MAX_CONSOLE_LOGS) {
            consoleLogs.push({ level: 'warn', text: `[log cap reached: ${MAX_CONSOLE_LOGS} entries]`, at: Date.now() })
          }
          return
        }
        consoleLogs.push({ level, text: args.map(formatArg).join(' '), at: Date.now() })
      }
      const initPayload: Record<string, unknown> = {
        character: charState,
        chat: {
          last_message: lastMsg,
          lastMessage: lastMsg,
          last_user_message: mode === 'arrive' ? '' : lastUserMsg,
          picked_choice: input.pickedChoice ?? null,
          heard_cue: input.heardCue ?? null,
          luck,
          last_messages: lastMessages,
          messages: input.messages.map((m) => ({ role: m.role, content: m.content, message: m.content, is_bot: m.role === 'assistant' })),
          mode,
          message_count: input.messages.length,
          messageCount: input.messages.length,
          ...(firstMsgDate ? { first_message_date: firstMsgDate } : {}),
          ...(lastBotDate ? { last_bot_message_date: lastBotDate } : {}),
          persona_name: personaName,
          user_name: personaName ?? 'Anon',
          profiles: personaName ? [{ name: personaName, type: 'persona' }] : [],
          contextLength: Math.max(2048, Number(input.contextLength) || 128_000),
        },
        user: { name: personaName ?? 'User' },
        ...(stateOn ? { state: input.states?.[sc.id] ?? {} } : {}),
        ...(saveOn ? { save: input.saves?.[sc.id] ?? {} } : {}),
        ...(boardOn ? { board: input.boards?.[sc.id] ?? { top: [], players: 0, best: null, rank: null } } : {}),
        scene: { record: { ...sharedSceneRecord } },
        games: [],
        media: [],
        entries: [],
      }

      const sandbox = Object.create(null) as Record<string, unknown>
      sandbox.__initJson = JSON.stringify(initPayload)
      sandbox.__log = (level: string, rawJson: string) => {
        try {
          const parsed = JSON.parse(rawJson)
          pushLog(level as OrbitScriptConsoleEntry['level'], Array.isArray(parsed) ? parsed : [parsed])
        } catch {
          pushLog(level as OrbitScriptConsoleEntry['level'], [rawJson])
        }
      }

      try {
        const vmCtx = vm.createContext(sandbox, {
          codeGeneration: { strings: false, wasm: false },
        })
        vm.runInContext(
          `
          var context = JSON.parse(__initJson);
          delete globalThis.__initJson;
          var console = {
            log: function() { var a = []; for (var i = 0; i < arguments.length; i++) a.push(arguments[i]); try { __log('log', JSON.stringify(a)); } catch (e) { __log('log', JSON.stringify([String(a)])); } },
            warn: function() { var a = []; for (var i = 0; i < arguments.length; i++) a.push(arguments[i]); try { __log('warn', JSON.stringify(a)); } catch (e) { __log('warn', JSON.stringify([String(a)])); } },
            info: function() { var a = []; for (var i = 0; i < arguments.length; i++) a.push(arguments[i]); try { __log('info', JSON.stringify(a)); } catch (e) { __log('info', JSON.stringify([String(a)])); } },
            error: function() { var a = []; for (var i = 0; i < arguments.length; i++) a.push(arguments[i]); try { __log('error', JSON.stringify(a)); } catch (e) { __log('error', JSON.stringify([String(a)])); } },
          };
          `,
          vmCtx,
          { timeout: 100 },
        )
        // Wrap in a function so JanitorAI Scripts v2 top-level `return;` exits early cleanly.
        vm.runInContext(`(function(){\n${source}\n})()`, vmCtx, { timeout: 250, filename: `${sc.name || sc.id}.js` })
        const outJson = vm.runInContext(
          `JSON.stringify({
            personality: context.character.personality,
            scenario: context.character.scenario,
            example_dialogs: context.character.example_dialogs,
            state: context.state,
            save: context.save,
            board: context.board,
            scene: context.scene,
            games: context.games,
            media: context.media,
            entries: context.entries,
          })`,
          vmCtx,
          { timeout: 100 },
        )
        if (typeof outJson === 'string') {
          const mutated = JSON.parse(outJson) as Record<string, unknown>
          if (mode !== 'arrive') {
            charState.personality = clampField(mutated.personality, charState.personality)
            charState.scenario = clampField(mutated.scenario, charState.scenario)
            charState.example_dialogs = clampField(mutated.example_dialogs, charState.example_dialogs)
          }

          if (stateOn && mutated.state !== undefined) {
            const bytes = byteLen(mutated.state)
            if (bytes > V2_STATE_LIMIT) {
              warnings.push(`context.state is ${bytes} bytes (limit ${V2_STATE_LIMIT}) — JanitorAI would drop this update.`)
            } else if (mutated.state && typeof mutated.state === 'object' && !Array.isArray(mutated.state)) {
              v2.state = mutated.state as Record<string, unknown>
            } else if (mutated.state === null) {
              v2.state = {}
            }
          }
          if (saveOn && mutated.save !== undefined) {
            const bytes = byteLen(mutated.save)
            if (bytes > V2_SAVE_LIMIT) {
              warnings.push(`context.save is ${bytes} bytes (limit ${V2_SAVE_LIMIT}) — JanitorAI would drop this update.`)
            } else if (mutated.save && typeof mutated.save === 'object' && !Array.isArray(mutated.save)) {
              v2.save = mutated.save as Record<string, unknown>
            } else if (mutated.save === null) {
              v2.save = {}
            }
          }
          if (boardOn && mutated.board && typeof mutated.board === 'object') {
            const b = mutated.board as { top?: number[]; players?: number; best?: number | null; rank?: number | null; score?: unknown }
            if (b.score !== undefined) {
              const s = Number(b.score)
              if (!Number.isInteger(s) || s < 0 || s > 1_000_000_000) {
                warnings.push(`context.board.score (${String(b.score)}) must be an integer from 0 to 1,000,000,000.`)
              }
            }
            v2.board = {
              top: Array.isArray(b.top) ? b.top.slice(0, 10) : [],
              players: Number(b.players) || 0,
              best: typeof b.best === 'number' ? b.best : null,
              rank: typeof b.rank === 'number' ? b.rank : null,
              ...(typeof b.score === 'number' ? { score: b.score } : {}),
            }
          }
          if (mutated.scene && typeof mutated.scene === 'object') {
            const scOut = mutated.scene as { set?: Record<string, unknown>; on?: unknown[] }
            const setBytes = scOut.set ? byteLen(scOut.set) : 0
            const onBytes = scOut.on ? byteLen(scOut.on) : 0
            if (setBytes + onBytes > V2_SCENE_TOTAL_LIMIT) {
              warnings.push(`context.scene (set + on) is ${setBytes + onBytes} bytes (limit ${V2_SCENE_TOTAL_LIMIT}) — JanitorAI would ignore both.`)
            }
            if (Array.isArray(scOut.on) && scOut.on.length > V2_SCENE_ON_MAX_ITEMS) {
              warnings.push(`context.scene.on has ${scOut.on.length} items (limit ${V2_SCENE_ON_MAX_ITEMS}).`)
            }
            if (Array.isArray(scOut.on)) {
              for (const item of scOut.on) {
                if (item && typeof item === 'object' && typeof (item as any).name === 'string' && !V2_NAME_RE.test((item as any).name)) {
                  warnings.push(`scene.on item name "${(item as any).name}" must be lowercase snake_case (${V2_NAME_RE.source}).`)
                }
              }
            }
            sharedSceneRecord = sanitizeSceneRecord(sharedSceneRecord, scOut.set, warnings)
            v2.scene = {
              record: { ...sharedSceneRecord },
              ...(scOut.set ? { set: scOut.set as Record<string, boolean | number | string | null> } : {}),
              ...(Array.isArray(scOut.on) && scOut.on.length ? { on: scOut.on } : {}),
            }
          }
          if (Array.isArray(mutated.games) && mutated.games.length > 0) {
            if (mutated.games.length > V2_GAMES_MAX) {
              warnings.push(`context.games has ${mutated.games.length} items (limit ${V2_GAMES_MAX}).`)
            }
            for (const g of mutated.games) {
              const gBytes = byteLen(g)
              if (gBytes > V2_GAME_LIMIT) {
                warnings.push(`game "${String((g as any)?.name || '?')}" is ${gBytes} bytes (limit ${V2_GAME_LIMIT}).`)
              }
              if (g && typeof g === 'object' && typeof (g as any).name === 'string' && !V2_NAME_RE.test((g as any).name)) {
                warnings.push(`game name "${(g as any).name}" must be lowercase snake_case.`)
              }
            }
            v2.games = mutated.games
          }
          if (Array.isArray(mutated.media) && mutated.media.length > 0) {
            if (mutated.media.length > V2_MEDIA_MAX) {
              warnings.push(`context.media has ${mutated.media.length} items (limit ${V2_MEDIA_MAX}).`)
            }
            const mBytes = byteLen(mutated.media)
            if (mBytes > V2_MEDIA_LIMIT) {
              warnings.push(`context.media is ${mBytes} bytes (limit ${V2_MEDIA_LIMIT}).`)
            }
            v2.media = mutated.media
          }
          if (Array.isArray(mutated.entries) && mutated.entries.length > 0) {
            if (mutated.entries.length > V2_ENTRIES_PUSH_MAX) {
              warnings.push(`context.entries pushed ${mutated.entries.length} items (limit ${V2_ENTRIES_PUSH_MAX}).`)
            }
            const validPushes: (string | { name: string; on?: boolean })[] = []
            for (const item of mutated.entries.slice(0, V2_ENTRIES_PUSH_MAX)) {
              if (typeof item === 'string' && item.trim()) {
                validPushes.push(item)
                forcedEntryOverrides.set(item.trim().toLowerCase(), true)
              } else if (item && typeof item === 'object' && typeof (item as any).name === 'string') {
                const nm = String((item as any).name).trim()
                const on = (item as any).on !== false
                if (nm) {
                  validPushes.push({ name: nm, on })
                  forcedEntryOverrides.set(nm.toLowerCase(), on)
                }
              }
            }
            if (validPushes.length) v2.pushedEntries = validPushes
          }
        }
      } catch (err) {
        codeFailed = true
        errors.push(err instanceof Error ? `${err.name}: ${err.message}` : String(err))
      }
    }

    // In Scripts v2, entries run after code (and are skipped if code threw an error).
    if (!codeFailed && (sc.kind === 'lorebook' || entryList.length > 0)) {
      for (const e of entryList) {
        if (!e.enabled) continue
        for (const k of e.keys) {
          const rm = k.trim().match(/^\/(.+)\/([gimsuy]*)$/)
          if (rm) {
            try {
              new RegExp(rm[1], rm[2])
            } catch (err) {
              errors.push(`Entry "${e.name}": invalid RegEx ${k} (${err instanceof Error ? err.message : String(err)})`)
            }
          }
        }
      }

      const evalCondition = (entry: (typeof entryList)[number]): boolean => {
        const src = String(entry.conditionScript ?? '').trim()
        if (!src) return true
        try {
          const sandbox = Object.create(null) as Record<string, unknown>
          sandbox.__initJson = JSON.stringify({
            character: charState,
            chat: {
              last_message: lastMsg,
              lastMessage: lastMsg,
              last_user_message: lastUserMsg,
              luck,
              mode,
              message_count: input.messages.length,
              messageCount: input.messages.length,
              messages: input.messages.map((m) => ({ role: m.role, content: m.content, message: m.content })),
            },
            user: { name: personaName ?? 'User' },
          })
          const vmCtx = vm.createContext(sandbox, { codeGeneration: { strings: false, wasm: false } })
          vm.runInContext('var context = JSON.parse(__initJson); delete globalThis.__initJson;', vmCtx, { timeout: 60 })
          const expr = /\breturn\b/.test(src) ? `(function(){ ${src} })()` : src
          return Boolean(vm.runInContext(expr, vmCtx, { timeout: 100 }))
        } catch (err) {
          errors.push(`Entry "${entry.name}": condition error (${err instanceof Error ? err.message : String(err)})`)
          return false
        }
      }

      const matches = evaluateLorebookTriggers(entryList, msgTexts, depth, input.messages.length, {
        conditionEvaluator: evalCondition,
      })
      const hitNames = new Set<string>()
      const injectSnippet = (snippet: string, placeRaw?: string, posRaw?: string) => {
        if (!snippet || mode === 'arrive') return
        const place = String(placeRaw ?? 'default').toLowerCase()
        const pos = String(posRaw ?? 'after').toLowerCase()
        const insertText = (base: string, isBefore: boolean) => {
          if (!base) return snippet
          return isBefore ? `${snippet}\n\n${base}` : `${base}\n\n${snippet}`
        }
        if (place === 'before_char' || place === 'after_char') {
          charState.personality = clampField(insertText(charState.personality, place === 'before_char'), charState.personality)
        } else if (place === 'before_scenario' || place === 'after_scenario') {
          charState.scenario = clampField(insertText(charState.scenario, place === 'before_scenario'), charState.scenario)
        } else {
          charState.scenario = clampField(insertText(charState.scenario, pos === 'before'), charState.scenario)
        }
      }

      for (const m of matches) {
        const override = forcedEntryOverrides.get(m.entry.name.trim().toLowerCase())
        if (override === false) continue
        hitNames.add(m.entry.name.trim().toLowerCase())
        entriesHits.push({
          entryId: m.entry.id,
          entryName: m.entry.name,
          keywords: m.matchedKeys,
          tokens: m.tokens,
          content: m.entry.content,
          reason: m.reason,
        })
        injectSnippet(m.entry.content.trim(), m.entry.placement, m.entry.placementPosition)
      }

      // Force-on entries pushed by code (even if disabled or keyword-less)
      for (const [lowerName, on] of forcedEntryOverrides) {
        if (!on || hitNames.has(lowerName)) continue
        const found = entryList.find((e) => e.name.trim().toLowerCase() === lowerName)
        if (!found) {
          warnings.push(`context.entries pushed "${lowerName}", which matches no entry in this script.`)
          continue
        }
        entriesHits.push({
          entryId: found.id,
          entryName: found.name,
          keywords: ['[code]'],
          tokens: Math.ceil((found.content?.length ?? 0) / 4),
          content: found.content,
          reason: 'constant',
        })
        injectSnippet(found.content.trim(), found.placement, found.placementPosition)
      }
    }

    const trackedFields: (keyof typeof charState)[] = ['personality', 'scenario', 'example_dialogs']
    for (const f of trackedFields) {
      if (before[f] !== charState[f]) {
        const diff = computeLineDiff(before[f], charState[f])
        changes.push({
          field: `character.${f}`,
          ...diff,
        })
      }
    }

    if (warnings.length) v2.warnings = warnings
    const totalTokens = entriesHits.reduce((sum, h) => sum + h.tokens, 0)
    results.push({
      scriptId: sc.id,
      scriptName: sc.name,
      kind: sc.kind,
      at: now,
      entries: entriesHits,
      changes,
      consoleLogs,
      errors,
      totalTokens,
      v2,
    })
  }

  return { results, character: charState }
}

export function runScriptDebugTurn(input: ScriptDebugTurnInput): OrbitScriptDebugResult[] {
  return executeScriptsForTurn(input).results
}
