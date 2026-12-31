import vm from 'node:vm'
import {
  evaluateLorebookTriggers,
  type OrbitLorebookDebugHit,
  type OrbitScript,
  type OrbitScriptConsoleEntry,
  type OrbitScriptDebugResult,
  type OrbitScriptDiffLine,
  type OrbitScriptFieldDiff,
} from '../../shared/orbit'

function computeLineDiff(before: string, after: string): { lines: OrbitScriptDiffLine[]; added: number; removed: number; modified: number } {
  const a = before.split('\n')
  const b = after.split('\n')
  const lines: OrbitScriptDiffLine[] = []
  let added = 0
  let removed = 0
  let modified = 0

  // Fast prefix/suffix trim so unchanged leading context stays concise
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let endA = a.length - 1
  let endB = b.length - 1
  while (endA >= start && endB >= start && a[endA] === b[endB]) {
    endA--
    endB--
  }

  // Include up to 2 lines of surrounding context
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
const MAX_FIELD_CHARS = 200_000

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

export function checkScriptSyntax(code: string): { ok: boolean; error?: string; line?: number } {
  const src = String(code ?? '')
  if (!src.trim()) return { ok: true }
  try {
    new vm.Script(src, { filename: 'script.js' })
    return { ok: true }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    const stackMatch = err instanceof Error && err.stack ? err.stack.match(/script\.js:(\d+)/) : null
    return { ok: false, error: msg, line: stackMatch ? Number(stackMatch[1]) : undefined }
  }
}

export type ScriptDebugTurnInput = {
  scripts: OrbitScript[]
  character: {
    name: string
    personality: string
    scenario: string
    example_dialogs?: string
  }
  messages: { role: string; content: string }[]
  personaName?: string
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

/**
 * Executes assigned Lorebooks & Advanced JS Scripts in priority order inside a
 * hardened, timeout-protected sandbox (codeGeneration disabled, JSON-isolated
 * realm data, capped logs/field lengths) and returns BOTH structured debug
 * telemetry and the final mutated character fields for real prompt injection.
 */
export function executeScriptsForTurn(input: ScriptDebugTurnInput): ScriptTurnExecution {
  const results: OrbitScriptDebugResult[] = []
  const now = Date.now()
  const msgTexts = input.messages.map((m) => String(m.content ?? ''))
  const lastMsg = msgTexts.length ? msgTexts[msgTexts.length - 1] : ''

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

    const before = { ...charState }

    if (sc.kind === 'lorebook') {
      const list = sc.entries ?? []
      // Check for invalid RegEx keys to surface in Errors tab
      for (const e of list) {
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

      const evalCondition = (entry: (typeof list)[number]): boolean => {
        const src = String(entry.conditionScript ?? '').trim()
        if (!src) return true
        try {
          const sandbox = Object.create(null) as Record<string, unknown>
          sandbox.__initJson = JSON.stringify({
            character: charState,
            chat: {
              last_message: lastMsg,
              lastMessage: lastMsg,
              message_count: input.messages.length,
              messageCount: input.messages.length,
              messages: input.messages.map((m) => ({ role: m.role, content: m.content, message: m.content })),
            },
            user: { name: String(input.personaName || 'User') },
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

      const matches = evaluateLorebookTriggers(list, msgTexts, sc.depth ?? 3, input.messages.length, {
        conditionEvaluator: evalCondition,
      })
      for (const m of matches) {
        entriesHits.push({
          entryId: m.entry.id,
          entryName: m.entry.name,
          keywords: m.matchedKeys,
          tokens: m.tokens,
          content: m.entry.content,
          reason: m.reason,
        })
        const snippet = m.entry.content.trim()
        if (snippet) {
          const place = String(m.entry.placement ?? 'default').toLowerCase()
          const pos = String(m.entry.placementPosition ?? 'after').toLowerCase()
          const insertText = (base: string, before: boolean) => {
            if (!base) return snippet
            return before ? `${snippet}\n\n${base}` : `${base}\n\n${snippet}`
          }
          if (place === 'before_char' || place === 'after_char') {
            const before = place === 'before_char'
            charState.personality = clampField(insertText(charState.personality, before), charState.personality)
          } else if (place === 'before_scenario' || place === 'after_scenario') {
            const before = place === 'before_scenario'
            charState.scenario = clampField(insertText(charState.scenario, before), charState.scenario)
          } else {
            const before = pos === 'before'
            charState.scenario = clampField(insertText(charState.scenario, before), charState.scenario)
          }
        }
      }
    } else {
      const source = String(sc.code ?? '')
      if (source.trim()) {
        const pushLog = (level: OrbitScriptConsoleEntry['level'], args: unknown[]) => {
          if (consoleLogs.length >= MAX_CONSOLE_LOGS) {
            if (consoleLogs.length === MAX_CONSOLE_LOGS) {
              consoleLogs.push({ level: 'warn', text: `[log cap reached: ${MAX_CONSOLE_LOGS} entries]`, at: Date.now() })
            }
            return
          }
          consoleLogs.push({ level, text: args.map(formatArg).join(' '), at: Date.now() })
        }
        const initJson = JSON.stringify({
          character: charState,
          chat: {
            last_message: lastMsg,
            lastMessage: lastMsg,
            message_count: input.messages.length,
            messageCount: input.messages.length,
            messages: input.messages.map((m) => ({ role: m.role, content: m.content, message: m.content })),
          },
          user: {
            name: String(input.personaName || 'User'),
          },
        })
        const sandbox = Object.create(null) as Record<string, unknown>
        sandbox.__initJson = initJson
        sandbox.__log = (level: string, rawJson: string) => {
          try {
            const parsed = JSON.parse(rawJson)
            pushLog(level as OrbitScriptConsoleEntry['level'], Array.isArray(parsed) ? parsed : [parsed])
          } catch {
            pushLog(level as OrbitScriptConsoleEntry['level'], [rawJson])
          }
        }
        try {
          // Disable dynamic code generation (blocks Function/eval/constructor.constructor escapes)
          const vmCtx = vm.createContext(sandbox, {
            codeGeneration: { strings: false, wasm: false },
          })
          // Construct context & console strictly inside the VM realm so zero host prototypes leak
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
          vm.runInContext(source, vmCtx, { timeout: 250, filename: `${sc.name || sc.id}.js` })
          const outJson = vm.runInContext(
            'JSON.stringify({ personality: context.character.personality, scenario: context.character.scenario, example_dialogs: context.character.example_dialogs })',
            vmCtx,
            { timeout: 100 },
          )
          if (typeof outJson === 'string') {
            const mutated = JSON.parse(outJson) as Record<string, unknown>
            charState.personality = clampField(mutated.personality, charState.personality)
            charState.scenario = clampField(mutated.scenario, charState.scenario)
            charState.example_dialogs = clampField(mutated.example_dialogs, charState.example_dialogs)
          }
        } catch (err) {
          errors.push(err instanceof Error ? `${err.name}: ${err.message}` : String(err))
        }
      }
    }

    // Compute before/after prompt diffs for Changes tab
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
    })
  }

  return { results, character: charState }
}

export function runScriptDebugTurn(input: ScriptDebugTurnInput): OrbitScriptDebugResult[] {
  return executeScriptsForTurn(input).results
}
