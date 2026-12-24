import { resolve } from 'node:path'
import type { Access, Act, Usage } from '../../shared/types'
import type { Tool, ToolImage } from '../hands'
import { workspaceSnapshot } from '../room/worktools'
import { buildPromptUserPrimer, extractPromptToolCalls } from './promptTools'
import { checkKimiAccounts, getKimiVault, streamKimiStep } from '../auth/kimi'
import { CODEX_BASE_URL, ensureValidCodexBundle, fetchCodexModelsAndUsage } from '../auth/codex'
import { streamCodexStep } from '../auth/stream'
import type { TurnImage } from './parse'

type Provider = { base: string; style: 'kimi' | 'codex-oauth'; prefer: RegExp }

export const PROVIDERS: Record<string, Provider> = {
  kimi: { base: 'https://www.kimi.ai', style: 'kimi', prefer: /^kimi-k3-agent-high$|^kimi-k3.*-high$|^kimi-/i },
  'codex-oauth': { base: CODEX_BASE_URL, style: 'codex-oauth', prefer: /^gpt-5\.4$/ },
}

export async function listModels(name: string, key: string, onKeyUpdate?: (v: string) => void): Promise<string[]> {
  if (name === 'codex-oauth') {
    if (!key) return []
    const bundle = await ensureValidCodexBundle(key, false, onKeyUpdate)
    return (await fetchCodexModelsAndUsage(bundle)).models
  }
  if (name !== 'kimi') return []
  const vault = getKimiVault()
  const creds = vault?.credentials('kimi') ?? []
  if (!creds.length) return []
  const check = await checkKimiAccounts(
    creds,
    (id, status, warning) => vault?.markStatus(id, status, warning),
    (id, nextToken) => vault?.updateToken(id, nextToken),
    (id, patch) => vault?.updateMeta?.(id, patch),
  )
  return check.models
}

async function pick(name: string, key: string, model: string, onKeyUpdate?: (v: string) => void): Promise<string> {
  if (model) return model
  if (name === 'codex-oauth') {
    const bundle = await ensureValidCodexBundle(key, false, onKeyUpdate)
    const m = (await fetchCodexModelsAndUsage(bundle)).models[0]
    if (!m) throw new Error('No model available from Codex. Check Codex in Cookies.')
    return m
  }
  if (name === 'kimi') {
    const vault = getKimiVault()
    const creds = vault?.credentials('kimi') ?? []
    if (!creds.length) throw new Error('No Kimi accounts stacked in Cookie stacker.')
    const check = await checkKimiAccounts(
      creds,
      (id, status, warning) => vault?.markStatus(id, status, warning),
      (id, nextToken) => vault?.updateToken(id, nextToken),
      (id, patch) => vault?.updateMeta?.(id, patch),
    )
    const list = check.models
    if (!list.length) throw new Error('No live Kimi models available. Check your Kimi account in Cookie stacker.')
    return list.find((id) => PROVIDERS.kimi.prefer.test(id)) ?? list[0]
  }
  throw new Error('No model available.')
}

export type ChatOptions = {
  tools?: Tool[]
  cwd?: string
  access?: Access
  onActs?: (acts: Act[]) => void
  onWorking?: (working: string) => void
  onKeyUpdate?: (value: string) => void
  shouldStopAfterTools?: () => boolean
  imagePrompt?: string
}

type PendingCall = { id: string; name: string; args: Record<string, unknown> }

const MAX_TOOL_OUTPUT = 24_000
const MAX_TOOL_STEPS = 24
const MAX_KIMI_WALL_MS = 3 * 60_000
const KIMI_KEEP_RECENT_TOOL_MSGS = 12
const KIMI_COMPACT_LEN = 1200
const KIMI_HISTORY_CHAR_BUDGET = 100_000
const WORK_ACT_TOOLS = new Set(['run_command', 'write_file', 'edit_file'])

export function dedupeCalls(calls: PendingCall[]): PendingCall[] {
  const seen = new Set<string>()
  const out: PendingCall[] = []
  for (const c of calls) {
    const key = `${c.name}::${JSON.stringify(c.args)}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push(c)
  }
  return out
}

export function compactKimiHistory(msgs: { role: 'user' | 'assistant'; content: string }[]) {
  let totalChars = msgs.reduce((sum, m) => sum + m.content.length, 0)
  if (totalChars <= KIMI_HISTORY_CHAR_BUDGET) return
  const toolIdx: number[] = []
  for (let i = 0; i < msgs.length; i++) {
    if (msgs[i].role === 'user' && msgs[i].content.startsWith('[Tool output · ')) toolIdx.push(i)
  }
  const cutoff = toolIdx.length - KIMI_KEEP_RECENT_TOOL_MSGS
  for (let k = 0; k < cutoff && totalChars > KIMI_HISTORY_CHAR_BUDGET; k++) {
    const idx = toolIdx[k]
    const cur = msgs[idx].content
    if (cur.length > KIMI_COMPACT_LEN + 80) {
      const head = cur.split('\n')[0] || '[Tool output]'
      const next = `${head}\n${cur.slice(head.length + 1, head.length + 1 + KIMI_COMPACT_LEN)}\n... [earlier output compacted]`
      totalChars -= cur.length - next.length
      msgs[idx] = { role: 'user', content: next }
    }
  }
}

function toolDetail(args: Record<string, unknown>): string {
  const picked =
    args.rel_path ??
    args.path ??
    args.title ??
    args.query ??
    args.command ??
    args.ask ??
    args.prompt ??
    Object.values(args).find((v) => typeof v === 'string' && v.length <= 160)
  if (typeof picked !== 'string') return ''
  let out = picked.replace(/\s+/g, ' ').trim().slice(0, 90)
  const start = Number(args.start_line ?? args.StartLine)
  const end = Number(args.end_line ?? args.EndLine)
  if (Number.isFinite(start) && start > 0 && (args.path || args.rel_path)) {
    out += Number.isFinite(end) && end >= start && end !== start ? `#L${start}-${end}` : `#L${start}`
  }
  return out
}

const ORPHAN_CLOSE_TAG_RE = /(?:^|\n)[ \t]*<\/(?:tool_call|sg_tool)>[ \t]*(?:\n+|$)/gi

export function createDeltaFilter(onVisible: (d: string) => void) {
  let buf = ''
  let activeCloseTag: string | null = null
  const emitClean = (s: string) => {
    const cleaned = s.replace(ORPHAN_CLOSE_TAG_RE, (m) => (m.startsWith('\n') && m.endsWith('\n') ? '\n' : ''))
    if (cleaned) onVisible(cleaned)
  }
  return {
    push(chunk: string) {
      if (!chunk) return
      buf += chunk
      while (buf.length) {
        if (!activeCloseTag) {
          const idx = buf.indexOf('<tool_call')
          if (idx === -1) {
            const lt = buf.lastIndexOf('<')
            if (lt !== -1 && ('<tool_call'.startsWith(buf.slice(lt)) || '</tool_call>'.startsWith(buf.slice(lt)))) {
              if (lt > 0) emitClean(buf.slice(0, lt))
              buf = buf.slice(lt)
              return
            }
            emitClean(buf)
            buf = ''
            return
          }
          if (idx > 0) emitClean(buf.slice(0, idx))
          activeCloseTag = '</tool_call>'
          buf = buf.slice(idx)
        } else {
          const close = buf.indexOf(activeCloseTag)
          if (close === -1) return
          buf = buf.slice(close + activeCloseTag.length)
          activeCloseTag = null
        }
      }
    },
    flush() {
      if (!activeCloseTag && buf) emitClean(buf)
      buf = ''
    },
  }
}

function canonicalReadKey(call: PendingCall, cwd?: string): string {
  if (call.name !== 'read_file') return ''
  const rawPath = String(call.args.path ?? '').trim()
  const normPath = cwd && rawPath ? resolve(cwd, rawPath) : rawPath
  return JSON.stringify([normPath, call.args.start_line ?? '', call.args.end_line ?? ''])
}

export function parseHistoryTurns(history: string[]): { role: 'user' | 'assistant'; content: string }[] {
  return history.map((entry) => {
    if (/^Kimi:\s/i.test(entry)) {
      return { role: 'assistant' as const, content: entry.replace(/^Kimi:\s*/i, '') }
    }
    return { role: 'user' as const, content: entry }
  })
}

async function executeTools(
  calls: PendingCall[],
  byName: Map<string, Tool>,
  opts: ChatOptions | undefined,
  allActs: Act[],
  seenReads?: Set<string>,
): Promise<{ id: string; name: string; output: string; ok: boolean; images?: ToolImage[] }[]> {
  const results: { id: string; name: string; output: string; ok: boolean; images?: ToolImage[] }[] = []
  for (const call of calls) {
    if (call.name === 'write_file' || call.name === 'edit_file' || call.name === 'run_command') {
      seenReads?.clear()
    }
    const readKey = canonicalReadKey(call, opts?.cwd)
    if (readKey && seenReads?.has(readKey)) {
      results.push({
        id: call.id,
        name: call.name,
        ok: true,
        output: `Already read ${String(call.args.path ?? 'this file')} with the exact same line range earlier in this turn (no edits since). Reuse that output or pass a different start_line/end_line.`,
      })
      continue
    }
    opts?.onWorking?.(`running ${call.name}`)
    const tool = byName.get(call.name)
    let output = ''
    let images: ToolImage[] | undefined
    let ok = true
    if (!tool) {
      ok = false
      output = `Unknown tool: ${call.name}`
    } else {
      try {
        const raw = await tool.run(call.args)
        if (typeof raw === 'string') {
          output = raw
        } else {
          output = raw.text
          if (raw.images?.length) images = raw.images
        }
        if (readKey) seenReads?.add(readKey)
      } catch (e) {
        ok = false
        output = `Error: ${e instanceof Error ? e.message : String(e)}`
      }
    }
    const clipped = output.length > MAX_TOOL_OUTPUT ? `${output.slice(0, MAX_TOOL_OUTPUT)}\n... [truncated]` : output
    if (!WORK_ACT_TOOLS.has(call.name) || !ok) {
      const act: Act = call.name === 'run_command'
        ? { t: 'cmd', command: String(call.args.command ?? ''), exit: ok ? 0 : 1, out: clipped.slice(0, 2000) }
        : { t: 'tool', name: call.name, detail: toolDetail(call.args), ok }
      allActs.push(act)
      opts?.onActs?.([act])
    }
    results.push({ id: call.id, name: call.name, output: clipped, ok, ...(images ? { images } : {}) })
  }
  return results
}

function stripEarlierCodexImages(codexInput: Record<string, unknown>[]) {
  for (const item of codexInput) {
    if (item.role !== 'user' || !Array.isArray(item.content)) continue
    item.content = item.content.map((c: Record<string, unknown>) =>
      c?.type === 'input_image' ? { type: 'input_text', text: '[earlier tool image omitted]' } : c,
    )
  }
}

async function chatCodex(
  key: string,
  model: string,
  system: string,
  prompt: string,
  signal: AbortSignal,
  onDelta: (d: string) => void,
  history: string[],
  opts?: ChatOptions,
): Promise<{ text: string; usage: Usage; acts: Act[] }> {
  const id = await pick('codex-oauth', key, model, opts?.onKeyUpdate)
  const usage: Usage = { input: 0, output: 0, cached: 0, cost: 0 }
  const tools = opts?.tools ?? []
  const byName = new Map(tools.map((t) => [t.name, t]))
  const allActs: Act[] = []
  const seenReads = new Set<string>()
  let totalVisible = ''
  const pushVisible = (d?: string) => {
    if (!d) return
    totalVisible += d
    onDelta(d)
  }

  const contextLines = history.filter(Boolean)
  const initialPrompt = contextLines.length ? `${contextLines.join('\n\n')}\n\n${prompt}` : prompt
  const codexInput: Record<string, unknown>[] = [{ role: 'user', content: initialPrompt }]

  for (let step = 0; step < MAX_TOOL_STEPS && !signal.aborted; step++) {
    let stepStarted = false
    const emitDelta = (d: string) => {
      if (!stepStarted && !d.trim()) return
      if (!stepStarted && totalVisible && !totalVisible.endsWith('\n')) pushVisible('\n\n')
      stepStarted = true
      pushVisible(d)
    }
    const calls = await streamCodexStep({
      rawKey: key,
      model: id,
      system,
      input: codexInput,
      tools,
      sendNative: tools.length > 0,
      signal,
      pushRaw: (d) => { if (d) emitDelta(d) },
      usage,
      onKeyUpdate: opts?.onKeyUpdate,
    })
    if (!calls.length || !tools.length || signal.aborted) break

    const results = await executeTools(calls, byName, opts, allActs, seenReads)
    if (opts?.shouldStopAfterTools?.()) break

    const callMap = new Map(calls.map((c) => [c.id, c]))
    const hasImages = results.some((r) => r.images?.length)
    if (hasImages) stripEarlierCodexImages(codexInput)
    for (const r of results) {
      const c = callMap.get(r.id)
      codexInput.push({
        type: 'function_call',
        call_id: r.id,
        name: r.name,
        arguments: c?.rawArgs ?? JSON.stringify(c?.args ?? {}),
      })
      codexInput.push({
        type: 'function_call_output',
        call_id: r.id,
        output: r.output,
      })
    }
    if (hasImages) {
      const content: Record<string, unknown>[] = [{ type: 'input_text', text: 'Visual output from the tool call(s) above:' }]
      for (const r of results) {
        for (const img of r.images ?? []) {
          content.push({ type: 'input_image', image_url: `data:${img.mime};base64,${img.data}` })
        }
      }
      codexInput.push({ role: 'user', content })
    }
  }

  return { text: totalVisible.replace(/\n{3,}/g, '\n\n').trim(), usage, acts: allActs }
}

export async function chat(
  name: string,
  key: string,
  model: string,
  system: string,
  prompt: string,
  signal: AbortSignal,
  onDelta: (d: string) => void,
  history: string[] = [],
  _cacheKey = '',
  opts?: ChatOptions,
): Promise<{ text: string; usage: Usage; acts: Act[]; images?: TurnImage[] }> {
  if (name === 'codex-oauth') {
    return chatCodex(key, model, system, prompt, signal, onDelta, history, opts)
  }
  const id = await pick(name, key, model, opts?.onKeyUpdate)
  const usage: Usage = { input: 0, output: 0, cached: 0, cost: 0 }
  const tools = opts?.tools ?? []
  const byName = new Map(tools.map((t) => [t.name, t]))
  const allowed = new Set(byName.keys())
  const allActs: Act[] = []
  const snap = opts?.cwd ? workspaceSnapshot(opts.cwd) : undefined
  const primer = tools.length ? buildPromptUserPrimer(tools, opts?.cwd, opts?.access, snap, 'tool_call') : ''
  const firstPrompt = primer ? `${primer}\n\n${prompt}` : prompt
  let totalVisible = ''
  let lastClean = ''

  const pushVisible = (d?: string) => {
    if (!d) return
    totalVisible += d
    onDelta(d)
  }

  const kimiMsgs: { role: 'user' | 'assistant'; content: string }[] = [
    ...parseHistoryTurns(history),
    { role: 'user', content: firstPrompt },
  ]
  const turnSessionId = `${1 + Math.floor(Math.random() * 8)}${Array.from({ length: 18 }, () => Math.floor(Math.random() * 10)).join('')}`

  const turnStart = Date.now()
  const recentSigs: string[] = []
  const seenReads = new Set<string>()
  let repeatSigCount = 0
  let consecutiveErrorSteps = 0

  for (let step = 0; step < MAX_TOOL_STEPS && !signal.aborted; step++) {
    compactKimiHistory(kimiMsgs)
    const wallExceeded = tools.length > 0 && step > 0 && Date.now() - turnStart >= MAX_KIMI_WALL_MS
    const isFinalWrapUp = tools.length > 0 && (step === MAX_TOOL_STEPS - 1 || wallExceeded)
    if (isFinalWrapUp) {
      kimiMsgs.push({
        role: 'user',
        content: 'Time/step limit reached. Do not call any more tools. Summarize your findings and answer directly now.',
      })
    }

    let rawStepText = ''
    let stepStartedVisible = false
    const emitDelta = (d: string) => {
      if (!stepStartedVisible && !d.trim()) return
      if (!stepStartedVisible && totalVisible && !totalVisible.endsWith('\n')) pushVisible('\n\n')
      stepStartedVisible = true
      pushVisible(d)
    }
    const filter = tools.length ? createDeltaFilter(emitDelta) : null
    const pushRaw = (d?: string) => {
      if (!d) return
      rawStepText += d
      if (filter) filter.push(d)
      else emitDelta(d)
    }

    const vault = getKimiVault()
    const creds = vault?.credentials('kimi') ?? []
    let thoughtBuf = ''
    let thoughtStart = 0
    let lastThoughtBeat = 0
    const flushThought = () => {
      const cleanThought = thoughtBuf.trim()
      if (!cleanThought) return
      const act: Act = {
        t: 'thought',
        text: cleanThought.slice(0, 6000),
        ms: Math.max(500, Date.now() - (thoughtStart || Date.now())),
      }
      allActs.push(act)
      opts?.onActs?.([act])
      thoughtBuf = ''
      thoughtStart = 0
      lastThoughtBeat = 0
    }

    try {
      await streamKimiStep({
        accounts: creds,
        model: id,
        system,
        turns: kimiMsgs,
        signal,
        pushRaw: (d) => {
          if (d) flushThought()
          pushRaw(d)
        },
        pushReasoning: (d) => {
          if (!thoughtStart) {
            thoughtStart = Date.now()
            opts?.onWorking?.('Thinking…')
          }
          thoughtBuf += d
          if (thoughtBuf.length - lastThoughtBeat >= 600) {
            lastThoughtBeat = thoughtBuf.length
            opts?.onWorking?.(`Thinking… (${(thoughtBuf.length / 1000).toFixed(1)}k)`)
          }
        },
        onThinkingReset: () => {
          thoughtBuf = ''
          thoughtStart = 0
          lastThoughtBeat = 0
          opts?.onWorking?.('Retrying with lower effort…')
        },
        onStatus: (label) => opts?.onWorking?.(label),
        preferChatScenario: tools.length > 0,
        sessionId: turnSessionId,
        usage,
        onAccountStatus: (accId, status, warning) => vault?.markStatus(accId, status, warning),
        onRefreshToken: (accId, nextToken) => vault?.updateToken(accId, nextToken),
      })
    } catch (err) {
      flushThought()
      filter?.flush()
      const toolCount = allActs.filter((a) => a.t !== 'thought').length
      if (signal.aborted || (!toolCount && !rawStepText.trim())) throw err
      const msg = err instanceof Error ? err.message : String(err)
      const note = toolCount > 0
        ? `\n\n*(Stopped early after ${toolCount} tool step(s): ${msg})*`
        : `\n\n*(Stopped early: ${msg})*`
      pushVisible(note)
      break
    }
    flushThought()
    filter?.flush()

    const promptParsed = tools.length ? extractPromptToolCalls(rawStepText, allowed) : { cleanText: rawStepText.trim(), toolCalls: [], malformed: [] }
    lastClean = promptParsed.cleanText
    const calls = dedupeCalls(promptParsed.toolCalls)
    if (!calls.length && promptParsed.malformed.length && tools.length && !isFinalWrapUp && !signal.aborted && consecutiveErrorSteps < 3) {
      consecutiveErrorSteps++
      kimiMsgs.push({ role: 'assistant', content: rawStepText })
      kimiMsgs.push({
        role: 'user',
        content: `[Tool output · parse_error]\n${promptParsed.malformed.join('\n')}\nFix the JSON syntax (escape quotes/newlines properly and use only valid tool names) and output <tool_call> again.`,
      })
      continue
    }
    if (!calls.length || !tools.length || isFinalWrapUp || signal.aborted) break

    const callSig = JSON.stringify(calls.map((c) => [c.name, c.args]))
    if (recentSigs.includes(callSig)) repeatSigCount++
    else repeatSigCount = 1
    recentSigs.push(callSig)
    if (recentSigs.length > 4) recentSigs.shift()

    let toolResults: { id: string; name: string; output: string; ok: boolean; images?: ToolImage[] }[]
    if (repeatSigCount >= 3 || consecutiveErrorSteps >= 4) {
      toolResults = calls.map((c) => ({
        id: c.id,
        name: c.name,
        ok: false,
        output: 'Circuit breaker triggered: repeated identical or failing tool calls detected. Stop retrying tools and explain the result directly.',
      }))
      if (repeatSigCount >= 4 || consecutiveErrorSteps >= 5) break
    } else {
      toolResults = await executeTools(calls, byName, opts, allActs, seenReads)
      if (toolResults.every((r) => !r.ok)) consecutiveErrorSteps++
      else consecutiveErrorSteps = 0
      if (opts?.shouldStopAfterTools?.()) break
    }

    kimiMsgs.push({ role: 'assistant', content: rawStepText })
    kimiMsgs.push({
      role: 'user',
      content: toolResults.map((r) => `[Tool output · ${r.name}]\n${r.output}`).join('\n\n'),
    })
  }

  const finalText = (totalVisible || lastClean).replace(/\n{3,}/g, '\n\n').trim()
  return { text: finalText, usage, acts: allActs }
}
