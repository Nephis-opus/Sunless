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

function formatArg(val: unknown): string {
  if (typeof val === 'string') return val
  try {
    return JSON.stringify(val)
  } catch {
    return String(val)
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

/**
 * Executes assigned Lorebooks & Advanced JS Scripts in priority order inside an
 * isolated, timeout-protected sandbox (zero Node/FS/network access) and returns
 * structured debug telemetry (Entries, Changes diff, Console logs, Errors).
 */
export function runScriptDebugTurn(input: ScriptDebugTurnInput): OrbitScriptDebugResult[] {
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

      const matches = evaluateLorebookTriggers(list, msgTexts, sc.depth ?? 3, input.messages.length)
      for (const m of matches) {
        entriesHits.push({
          entryId: m.entry.id,
          entryName: m.entry.name,
          keywords: m.matchedKeys,
          tokens: m.tokens,
          content: m.entry.content,
          reason: m.reason,
        })
        if (m.entry.content.trim()) {
          if (m.entry.placement === 'before_char' || m.entry.placement === 'after_char') {
            charState.personality = charState.personality
              ? `${charState.personality}\n\n${m.entry.content.trim()}`
              : m.entry.content.trim()
          } else {
            charState.scenario = charState.scenario
              ? `${charState.scenario}\n\n${m.entry.content.trim()}`
              : m.entry.content.trim()
          }
        }
      }
    } else {
      const source = String(sc.code ?? '')
      if (source.trim()) {
        const pushLog = (level: OrbitScriptConsoleEntry['level'], args: unknown[]) => {
          consoleLogs.push({ level, text: args.map(formatArg).join(' '), at: Date.now() })
        }
        const contextObj = {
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
        }
        const sandbox = {
          context: contextObj,
          console: {
            log: (...a: unknown[]) => pushLog('log', a),
            warn: (...a: unknown[]) => pushLog('warn', a),
            info: (...a: unknown[]) => pushLog('info', a),
            error: (...a: unknown[]) => pushLog('error', a),
          },
          Math,
          Date,
          JSON,
          RegExp,
          Array,
          Object,
          String,
          Number,
          Boolean,
        }
        try {
          const vmCtx = vm.createContext(sandbox)
          vm.runInContext(source, vmCtx, { timeout: 250, filename: `${sc.name || sc.id}.js` })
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

  return results
}
