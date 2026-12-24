import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import type { Act, Live } from '../../shared/types'
import { run } from '../agents'
import { decodeCodexPool, encodeCodexPool, mergeCodexPoolUpdate, type CodexPoolAccount } from '../auth/codex'
import type { Tool } from '../hands'
import {
  fetchWikiPageMarkdown,
  listVaultFiles,
  readVaultFile,
  searchVaultFiles,
  searchWikiPages,
  type WikiPreset,
} from './loregateWiki'

export type WikiAiAccountStatus = {
  id: string
  email: string
  state: 'active' | 'cooldown' | 'drained'
  untilMs?: number
  batchesDone: number
}

export type WikiAiProgress = {
  jobId: string
  vaultPath: string
  workerRoomId?: string
  stage: 'schema' | 'normalize' | 'audit' | 'done' | 'stopped' | 'error'
  section: string
  done: number
  total: number
  skipped?: number
  failed?: number
  activeWorkers?: number
  totalWorkers?: number
  accountsActive?: number
  accountsTotal?: number
  accountStatuses?: WikiAiAccountStatus[]
  startedAt?: number
  etaSeconds?: number
  currentItem: string
  recentLog?: string
  error?: string
}

type ActiveAiJob = {
  jobId: string
  vaultPath: string
  workerRoomId?: string
  aborted: boolean
  activeStops: Set<() => void>
  lastProgress?: WikiAiProgress
  lastLive?: Live
  emitStopped?: () => void
  clearLive?: () => void
}

const activeAiJobs = new Map<string, ActiveAiJob>()

export function getActiveWikiAiJobs(): WikiAiProgress[] {
  const list: WikiAiProgress[] = []
  for (const j of activeAiJobs.values()) {
    if (j.lastProgress) list.push(j.lastProgress)
  }
  return list
}

export function getWikiAiLiveForRoom(roomId: string): Live | null {
  for (const j of activeAiJobs.values()) {
    if (j.workerRoomId === roomId && j.lastLive) return j.lastLive
  }
  return null
}

function abortJobEntry(job: ActiveAiJob) {
  job.aborted = true
  for (const stopFn of [...job.activeStops]) {
    try {
      stopFn()
    } catch {}
  }
  job.activeStops.clear()
  try {
    job.clearLive?.()
  } catch {}
  try {
    job.emitStopped?.()
  } catch {}
  activeAiJobs.delete(job.jobId)
}

export function stopWikiAiNormalization(jobId?: string): boolean {
  const clean = String(jobId || '').trim()
  if (clean && activeAiJobs.has(clean)) {
    abortJobEntry(activeAiJobs.get(clean)!)
    return true
  }
  // If jobId drifted or wasn't provided, stop all active AI cleanup jobs so Stop never silently fails
  if (activeAiJobs.size > 0) {
    for (const j of [...activeAiJobs.values()]) abortJobEntry(j)
    return true
  }
  return false
}

export function stopWikiAiByRoom(roomId: string): boolean {
  let stopped = false
  for (const j of [...activeAiJobs.values()]) {
    if (j.workerRoomId === roomId) {
      abortJobEntry(j)
      stopped = true
    }
  }
  return stopped
}

function safeVaultResolve(vaultPath: string, relPath: string): string | null {
  const base = resolve(vaultPath)
  const target = resolve(base, relPath)
  if (!target.startsWith(base + sep)) return null
  return target
}

function normRel(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\/+/, '').trim()
}

function isCompanionRel(rel: string): boolean {
  const n = normRel(rel)
  return /^(Novel|Manga|Subtitles|Images)(\/|$)/i.test(n)
}

function isWikiMarkdownRel(rel: string): boolean {
  const n = normRel(rel)
  return /^Wiki\/.+\.md$/i.test(n)
}

function syncManifestAfterFileOp(vaultPath: string, fromRel: string, toRel: string | null) {
  const manifestPath = join(vaultPath, 'manifest.json')
  if (!existsSync(manifestPath)) return
  try {
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
    if (!manifest?.pages || typeof manifest.pages !== 'object') return
    const fromNorm = normRel(fromRel)
    const toNorm = toRel ? normRel(toRel) : null
    let changed = false
    for (const [pid, entry] of Object.entries(manifest.pages as Record<string, any>)) {
      if (normRel(String(entry?.relPath || '')) === fromNorm) {
        if (toNorm === null) {
          delete manifest.pages[pid]
        } else {
          entry.relPath = toNorm
          const m = toNorm.match(/^Wiki\/([^/]+)\//i)
          if (m) entry.section = m[1]
        }
        changed = true
      }
    }
    if (changed) {
      manifest.updatedAt = Date.now()
      writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8')
    }
  } catch {}
}

function updateFrontmatterSectionIfMoved(absPath: string, toRel: string) {
  const m = normRel(toRel).match(/^Wiki\/([^/]+)\/.+\.md$/i)
  if (!m || !existsSync(absPath)) return
  const newSec = m[1]
  try {
    const text = readFileSync(absPath, 'utf8')
    if (!text.startsWith('---\n')) return
    const updated = text.replace(/^(---\n[\s\S]*?\nsection:\s*")([^"]*)(")/, `$1${newSec}$3`)
    if (updated !== text) writeFileSync(absPath, updated, 'utf8')
  } catch {}
}

function pruneEmptyParentDir(dirPath: string, stopAt: string) {
  try {
    const stop = resolve(stopAt)
    let cur = resolve(dirPath)
    while (cur.startsWith(stop + sep) && cur !== stop) {
      if (readdirSync(cur).length === 0) {
        rmdirSync(cur)
        cur = dirname(cur)
      } else {
        break
      }
    }
  } catch {}
}

async function simpleWebSearch(query: string): Promise<{ ok: boolean; results: { title: string; url: string; snippet: string }[] }> {
  try {
    const r = await fetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query.trim())}`, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      },
      signal: AbortSignal.timeout(10_000),
    })
    if (!r.ok) return { ok: false, results: [] }
    const html = await r.text()
    const results: { title: string; url: string; snippet: string }[] = []
    const blocks = html.split('<div class="result__body').slice(1, 7)
    for (const b of blocks) {
      const link = b.match(/<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i)
      const snip = b.match(/<a[^>]+class="result__snippet"[^>]*>([\s\S]*?)<\/a>/i)
      if (!link) continue
      const title = link[2].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()
      const snippet = (snip?.[1] || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()
      results.push({ title, url: link[1], snippet })
    }
    return { ok: true, results }
  } catch {
    return { ok: false, results: [] }
  }
}

export function buildWikiAiTools(opts: {
  vaultPath: string
  apiUrl?: string
  baseUrl?: string
  preset?: WikiPreset
  allowWebSearch?: boolean
  includeCompanionText?: boolean
  onMutation?: (note: string) => void
}): Tool[] {
  const json = (v: unknown) => JSON.stringify(v, null, 2)
  const allowCompanion = Boolean(opts.includeCompanionText)

  const performMove = (fromRelRaw: string, toRelRaw: string, overwrite = false) => {
    const fromRel = normRel(fromRelRaw)
    const toRel = normRel(toRelRaw)
    const fromAbs = safeVaultResolve(opts.vaultPath, fromRel)
    const toAbs = safeVaultResolve(opts.vaultPath, toRel)
    if (!fromAbs || !toAbs || !existsSync(fromAbs)) {
      return { ok: false, error: `Source file not found or invalid path: ${fromRel}` }
    }
    if (fromRel.toLowerCase() === 'manifest.json' || toRel.toLowerCase() === 'manifest.json') {
      return { ok: false, error: 'Cannot move or overwrite manifest.json.' }
    }
    if (existsSync(toAbs) && !overwrite) {
      return {
        ok: false,
        exists: true,
        error: `Destination already exists (${toRel}). Read both files, merge them via vault_write, then delete the duplicate with vault_delete (or pass overwrite=true).`,
      }
    }
    mkdirSync(dirname(toAbs), { recursive: true })
    renameSync(fromAbs, toAbs)
    updateFrontmatterSectionIfMoved(toAbs, toRel)
    syncManifestAfterFileOp(opts.vaultPath, fromRel, toRel)
    pruneEmptyParentDir(dirname(fromAbs), opts.vaultPath)
    opts.onMutation?.(`Moved/renamed: ${fromRel} -> ${toRel}`)
    return { ok: true, moved: `${fromRel} -> ${toRel}` }
  }

  const tools: Tool[] = [
    {
      name: 'vault_list_files',
      description: 'List sections and files currently inside this Loregate Canon Vault.',
      input: {
        section: { type: 'string', description: 'Optional section name to filter by (e.g. "Characters", "Enemies-and-Bosses")' },
      },
      required: [],
      run: async (args) => {
        let secs = listVaultFiles(opts.vaultPath)
        if (!allowCompanion) {
          secs = secs.filter((s) => !['Novel', 'Manga', 'Subtitles', 'Images'].includes(s.section))
        }
        const filter = typeof args.section === 'string' ? args.section.trim().toLowerCase() : ''
        const picked = filter ? secs.filter((s) => s.section.toLowerCase() === filter) : secs
        return json({
          ok: true,
          sections: picked.map((s) => ({
            section: s.section,
            count: s.files.length,
            files: s.files.slice(0, 150).map((f) => f.relPath),
          })),
        })
      },
    },
    {
      name: 'vault_read',
      description: allowCompanion
        ? 'Read the full text of a file inside this Loregate Vault (Wiki page, Novel chapter, or Subtitle transcript).'
        : 'Read the full text of a Wiki Markdown file inside this Loregate Vault.',
      input: {
        rel_path: { type: 'string', description: 'Relative path inside the vault (e.g. "Wiki/Characters/Sunny.md")' },
      },
      required: ['rel_path'],
      run: async (args) => {
        const rel = normRel(typeof args.rel_path === 'string' ? args.rel_path : '')
        if (!rel) return json({ ok: false, error: 'rel_path is required' })
        if (!allowCompanion && isCompanionRel(rel)) {
          return json({
            ok: false,
            error: 'Companion folders (Novel/Manga/Subtitles) are excluded from AI scope. Stick to Wiki/ files.',
          })
        }
        const res = readVaultFile(opts.vaultPath, rel)
        if (!res.ok) return json(res)
        const text = res.content || ''
        return json({
          ok: true,
          relPath: rel,
          content: text.length > 22_000 ? text.slice(0, 22_000) + '\n…(truncated)' : text,
        })
      },
    },
    {
      name: 'vault_search',
      description: allowCompanion
        ? 'Search across extracted Wiki pages, Novel chapters, and Subtitles inside this vault.'
        : 'Search across extracted Wiki pages inside this vault (Novel/Manga/Subtitles excluded).',
      input: {
        query: { type: 'string', description: 'Keyword or phrase to search' },
        limit: { type: 'integer', description: 'Max hits (default 15)' },
      },
      required: ['query'],
      run: async (args) => {
        const q = typeof args.query === 'string' ? args.query.trim() : ''
        const limit = Math.max(1, Math.min(30, Number(args.limit) || 15))
        let hits = searchVaultFiles(opts.vaultPath, q, allowCompanion ? limit : limit * 2)
        if (!allowCompanion) {
          hits = hits.filter((h) => !isCompanionRel(h.relPath)).slice(0, limit)
        }
        return json({ ok: true, hits })
      },
    },
    {
      name: 'vault_write',
      description: 'Write or overwrite a cleanly formatted Markdown file inside this Loregate Vault.',
      input: {
        rel_path: { type: 'string', description: 'Relative path inside the vault (e.g. "Wiki/Characters/Sunny.md")' },
        content: { type: 'string', description: 'Full clean Markdown content to write' },
      },
      required: ['rel_path', 'content'],
      run: async (args) => {
        const rel = normRel(typeof args.rel_path === 'string' ? args.rel_path : '')
        const content = typeof args.content === 'string' ? args.content : ''
        if (rel.toLowerCase() === 'manifest.json') {
          return json({ ok: false, error: 'Cannot overwrite manifest.json.' })
        }
        const abs = safeVaultResolve(opts.vaultPath, rel)
        if (!abs) return json({ ok: false, error: 'Invalid vault path.' })
        mkdirSync(dirname(abs), { recursive: true })
        writeFileSync(abs, content, 'utf8')
        return json({ ok: true, written: rel, bytes: content.length })
      },
    },
    {
      name: 'vault_move',
      description: 'Move or rename a file inside this Loregate Vault (e.g. moving a character out of Volumes/ into Characters/, or fixing a messy filename). Automatically updates YAML section and manifest.json.',
      input: {
        from_rel_path: { type: 'string', description: 'Current relative path (e.g. "Wiki/Volumes/Sunny.md")' },
        to_rel_path: { type: 'string', description: 'Destination relative path (e.g. "Wiki/Characters/Sunny.md")' },
        overwrite: { type: 'boolean', description: 'Set true only if intentionally replacing an existing file (default false)' },
      },
      required: ['from_rel_path', 'to_rel_path'],
      run: async (args) => json(performMove(String(args.from_rel_path || ''), String(args.to_rel_path || ''), Boolean(args.overwrite))),
    },
    {
      name: 'vault_move_batch',
      description: 'Move or rename up to 50 files in one call (ideal for fixing misclassified sections or cleaning messy filenames). Automatically syncs YAML section and manifest.json.',
      input: {
        moves: {
          type: 'array',
          description: 'Array of { from: string, to: string, overwrite?: boolean }',
          items: { type: 'object' },
        },
      },
      required: ['moves'],
      run: async (args) => {
        const list = Array.isArray(args.moves) ? args.moves.slice(0, 50) : []
        const results = list.map((m: any) =>
          performMove(String(m?.from || m?.from_rel_path || ''), String(m?.to || m?.to_rel_path || ''), Boolean(m?.overwrite)),
        )
        const succeeded = results.filter((r) => r.ok).length
        return json({ ok: succeeded > 0, succeeded, total: list.length, results })
      },
    },
    {
      name: 'vault_delete',
      description: 'Delete a junk, empty stub, redirect, or merged duplicate Markdown file inside Wiki/ (cannot delete manifest.json or Novel/Manga/Subtitles/Images).',
      input: {
        rel_path: { type: 'string', description: 'Relative path inside Wiki/ (e.g. "Wiki/Wiki-Meta/Stub.md")' },
        reason: { type: 'string', description: 'Brief reason for deletion (e.g. "duplicate merged into Sunny.md")' },
      },
      required: ['rel_path'],
      run: async (args) => {
        const rel = normRel(typeof args.rel_path === 'string' ? args.rel_path : '')
        if (!isWikiMarkdownRel(rel)) {
          return json({ ok: false, error: 'vault_delete is restricted to Markdown files inside Wiki/.' })
        }
        const abs = safeVaultResolve(opts.vaultPath, rel)
        if (!abs || !existsSync(abs)) {
          return json({ ok: false, error: `File not found: ${rel}` })
        }
        rmSync(abs, { force: true })
        syncManifestAfterFileOp(opts.vaultPath, rel, null)
        pruneEmptyParentDir(dirname(abs), opts.vaultPath)
        const why = typeof args.reason === 'string' && args.reason.trim() ? ` (${args.reason.trim()})` : ''
        opts.onMutation?.(`Deleted: ${rel}${why}`)
        return json({ ok: true, deleted: rel })
      },
    },
  ]

  if (opts.apiUrl) {
    tools.push(
      {
        name: 'wiki_search',
        description: 'Search the source MediaWiki directly for missing pages, subpages (e.g. /Abilities, /History), or exact page titles.',
        input: {
          query: { type: 'string', description: 'Search query on the source wiki' },
        },
        required: ['query'],
        run: async (args) => json(await searchWikiPages(opts.apiUrl!, String(args.query || ''), 10)),
      },
      {
        name: 'wiki_fetch_page',
        description: 'Fetch a full wiki page or subpage directly from the source MediaWiki API so you can fill missing canon details without guessing.',
        input: {
          title: { type: 'string', description: 'Exact wiki page title (e.g. "Sunny/Abilities")' },
        },
        required: ['title'],
        run: async (args) =>
          json(await fetchWikiPageMarkdown(opts.apiUrl!, opts.baseUrl || '', String(args.title || ''), opts.preset)),
      },
    )
  }

  if (opts.allowWebSearch) {
    tools.push({
      name: 'web_search',
      description: 'Search the web to verify genuinely missing canon details (never invent facts).',
      input: {
        query: { type: 'string', description: 'Web search query' },
      },
      required: ['query'],
      run: async (args) => json(await simpleWebSearch(String(args.query || ''))),
    })
  }

  return tools
}

const SYSTEM_RULES = [
  'You are the Loregate Canon Vault Normalizer.',
  'STRICT ZERO-FABRICATION RULE: Never invent, guess, or hallucinate any fact, stat, quote, date, relationship, or chapter number.',
  'Only structure and format information that exists in the provided raw extracted file OR that you explicitly verify using your tools (vault_search, vault_read, wiki_search, wiki_fetch_page, web_search).',
  'If a schema field is genuinely missing from all sources, write "Unknown" or omit that row — never make anything up.',
  'Strip all scraping artifacts (stray leading commas, raw HTML remnants, duplicate headings, stub notices, edit links).',
  'Always preserve valid YAML frontmatter (title, section, url, categories, revid) at the top of every Wiki Markdown file.',
].join('\n')

function hashSchema(content: string): string {
  return createHash('sha256').update(content.trim()).digest('hex').slice(0, 10)
}

function getFileSchemaHash(content: string): string {
  const m = content.match(/^---\n[\s\S]*?\nnormalized_schema:\s*"?([a-f0-9]+)"?/i)
  return m ? m[1] : ''
}

function stampSchemaHash(content: string, hash: string): string {
  if (!hash) return content
  if (content.startsWith('---\n')) {
    if (/\nnormalized_schema:\s*/i.test(content.slice(0, content.indexOf('\n---', 4) + 4))) {
      return content.replace(/(\nnormalized_schema:\s*)[^\n]+/i, `$1"${hash}"`)
    }
    return content.replace(/^(---\n[\s\S]*?)(\n---)/, `$1\nnormalized_schema: "${hash}"$2`)
  }
  return `---\nnormalized_schema: "${hash}"\n---\n\n${content}`
}

function buildVaultTitleIndex(vaultPath: string): string {
  const secs = listVaultFiles(vaultPath).filter(
    (s) => !['Images', 'Manga', 'Subtitles', 'Novel'].includes(s.section),
  )
  const lines: string[] = []
  for (const s of secs) {
    const names = s.files
      .filter((f) => f.name.endsWith('.md') && f.name !== '_schema.md')
      .map((f) => f.name.replace(/\.md$/i, ''))
    if (!names.length) continue
    lines.push(`- ${s.section}: ${names.slice(0, 80).join(', ')}${names.length > 80 ? ` (+${names.length - 80} more)` : ''}`)
  }
  return lines.join('\n').slice(0, 4000)
}

export function deterministicPreCleanMarkdown(raw: string): string {
  if (!raw) return raw
  const normalized = raw.replace(/\r\n/g, '\n')
  let frontmatter = ''
  let body = normalized
  if (normalized.startsWith('---\n')) {
    const closeIdx = normalized.indexOf('\n---', 4)
    if (closeIdx !== -1) {
      const endOfFm = closeIdx + 4
      frontmatter = normalized.slice(0, endOfFm)
      body = normalized.slice(endOfFm)
    }
  }
  const cleanedBody = body
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/(?:\\?\[edit(?:\s+source)?\\?\])/gi, '')
    .replace(/\|\s*,\s+/g, '| ')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{4,}/g, '\n\n')
  const out = frontmatter + cleanedBody
  return out === raw ? raw : out
}

export function packStage2Batches<T extends { relPath: string; content: string }>(
  items: T[],
  opts?: { maxFiles?: number; maxChars?: number; perFileCap?: number },
): T[][] {
  const maxFiles = Math.max(1, opts?.maxFiles ?? 12)
  const maxChars = Math.max(4000, opts?.maxChars ?? 22_000)
  const perFileCap = Math.max(1000, opts?.perFileCap ?? 5_500)
  const batches: T[][] = []
  let cur: T[] = []
  let curChars = 0
  for (const item of items) {
    const len = Math.min(item.content.length, perFileCap)
    if (cur.length > 0 && (cur.length >= maxFiles || curChars + len > maxChars)) {
      batches.push(cur)
      cur = []
      curChars = 0
    }
    cur.push(item)
    curChars += len
  }
  if (cur.length > 0) batches.push(cur)
  return batches
}

export function buildScopedCodexKeys(
  baseKeys: Record<string, string>,
  selectedAccountIds: string[] | undefined,
  primaryAccountId: string,
): Record<string, string> {
  const raw = baseKeys['codex-oauth']
  if (!raw) return baseKeys
  const pool = decodeCodexPool(raw)
  if (!pool.accounts.length) return baseKeys
  const wanted = new Set((selectedAccountIds ?? []).map((s) => s.trim().toLowerCase()).filter(Boolean))
  let scoped: CodexPoolAccount[] =
    wanted.size > 0
      ? pool.accounts.filter((a) => wanted.has(a.id.toLowerCase()) || wanted.has(a.email.trim().toLowerCase()))
      : pool.accounts
  if (!scoped.length) scoped = pool.accounts
  const primary = scoped.find(
    (a) =>
      a.id.toLowerCase() === primaryAccountId.toLowerCase() ||
      a.email.trim().toLowerCase() === primaryAccountId.toLowerCase(),
  )
  const activeId = primary ? primary.id : scoped[0].id
  return {
    ...baseKeys,
    'codex-oauth': encodeCodexPool({ version: 2, activeId, accounts: scoped }),
  }
}

export async function runWikiAiNormalization(
  params: {
    jobId: string
    vaultPath: string
    agentId: string
    model: string
    sections?: string[]
    accountIds?: string[]
    allowWebSearch?: boolean
    includeCompanionText?: boolean
    forceRerun?: boolean
    workerRoomId?: string
    onRoomLog?: (role: 'user' | 'assistant', text: string, acts?: Act[], ms?: number) => void
    onLive?: (live: Live) => void
    keys: Record<string, string>
    onKeyUpdate?: (k: string, v: string) => void
  },
  onProgress: (p: WikiAiProgress) => void,
): Promise<{ ok: boolean; normalized: number; skipped?: number; workerRoomId?: string; error?: string }> {
  const liveStarted = Date.now()
  const liveActs: Act[] = []
  let liveNow = 'Starting 3-stage AI normalization…'
  let liveText = ''
  let lastLivePush = 0

  const emitLiveState = (force = false) => {
    const nowTs = Date.now()
    if (!force && nowTs - lastLivePush < 120) return
    lastLivePush = nowTs
    const payload: Live = {
      turns: [
        {
          id: params.jobId,
          who: params.agentId,
          kind: 'say',
          text: liveText,
          acts: liveActs.slice(-80),
          started: liveStarted,
          now: liveNow,
        },
      ],
      runs: [],
      doing: liveNow,
      active: params.agentId,
      waiting: false,
    }
    state.lastLive = payload
    params.onLive?.(payload)
  }

  const clearLiveState = () => {
    state.lastLive = undefined
    params.onLive?.({
      turns: [],
      runs: [],
      doing: '',
      active: null,
      waiting: false,
    })
  }

  const state: ActiveAiJob = {
    jobId: params.jobId,
    vaultPath: params.vaultPath,
    workerRoomId: params.workerRoomId,
    aborted: false,
    activeStops: new Set(),
    clearLive: clearLiveState,
  }
  activeAiJobs.set(params.jobId, state)
  emitLiveState(true)

  const rawOnProgress = onProgress
  const reportProgress = (p: WikiAiProgress) => {
    state.lastProgress = { ...p, startedAt: liveStarted }
    rawOnProgress(state.lastProgress)
  }
  state.emitStopped = () => {
    const prev = state.lastProgress
    reportProgress({
      jobId: params.jobId,
      vaultPath: params.vaultPath,
      workerRoomId: params.workerRoomId,
      stage: 'stopped',
      section: prev?.section || '',
      done: prev?.done || 0,
      total: prev?.total || 0,
      skipped: prev?.skipped || 0,
      currentItem: 'AI cleanup stopped.',
    })
  }
  onProgress = reportProgress

  // Read manifest for source wiki API URL + preset
  let apiUrl = ''
  let baseUrl = ''
  let seriesName = params.vaultPath.split(/[\\/]/).pop() || 'Vault'
  let preset: WikiPreset = 'anime'
  const manifestPath = join(params.vaultPath, 'manifest.json')
  if (existsSync(manifestPath)) {
    try {
      const m = JSON.parse(readFileSync(manifestPath, 'utf8'))
      apiUrl = String(m.apiUrl || '')
      baseUrl = String(m.baseUrl || '')
      if (m.seriesName) seriesName = String(m.seriesName)
      if (m.preset === 'anime' || m.preset === 'manga' || m.preset === 'novel' || m.preset === 'game') {
        preset = m.preset
      }
    } catch {}
  }

  const mutations: string[] = []
  const designedSchemas: string[] = []
  const fullTools = buildWikiAiTools({
    vaultPath: params.vaultPath,
    apiUrl,
    baseUrl,
    preset,
    allowWebSearch: params.allowWebSearch,
    includeCompanionText: params.includeCompanionText,
    onMutation: (note) => mutations.push(note),
  })

  // Live key store + safe multi-account pool merger (prevents concurrent workers from clobbering accounts or activeId)
  const liveKeys: Record<string, string> = { ...params.keys }
  const safeOnKeyUpdate = (k: string, v: string) => {
    if (k === 'codex-oauth') {
      const merged = mergeCodexPoolUpdate(liveKeys['codex-oauth'] || '', v)
      liveKeys['codex-oauth'] = merged
      params.onKeyUpdate?.(k, merged)
      return
    }
    liveKeys[k] = v
    params.onKeyUpdate?.(k, v)
  }

  // Resolve user-selected Codex accounts for parallel round-robin sharding
  const isPooledProvider = params.agentId === 'codex-oauth'
  const selectedPoolAccounts: { id: string; email: string }[] = (() => {
    if (!isPooledProvider) return []
    const raw = liveKeys[params.agentId]
    if (!raw) return []
    const pool = decodeCodexPool(raw)
    const accounts: { id: string; email: string }[] = pool.accounts
    const activeId = pool.activeId
    if (!accounts.length) return []
    const wanted = new Set((params.accountIds ?? []).map((s) => s.trim().toLowerCase()).filter(Boolean))
    if (wanted.size > 0) {
      const matched = accounts.filter(
        (a) => wanted.has(a.id.toLowerCase()) || wanted.has(a.email.trim().toLowerCase()),
      )
      if (matched.length > 0) return matched
    }
    const active = accounts.find((a) => a.id === activeId) ?? accounts[0]
    return active ? [active] : []
  })()
  const selectedPoolIds = selectedPoolAccounts.map((a) => a.id)
  const accountBatchCounts = new Map<string, number>()

  const getAccountStatuses = (): WikiAiAccountStatus[] => {
    if (!isPooledProvider || !selectedPoolAccounts.length) return []
    const now = Date.now()
    const pool = decodeCodexPool(liveKeys['codex-oauth'] || '')
    const byId = new Map(pool.accounts.map((a) => [a.id, a]))
    return selectedPoolAccounts.map((sel) => {
      const live = byId.get(sel.id)
      const email = live?.email || sel.email || sel.id
      const batchesDone = accountBatchCounts.get(sel.id) ?? 0
      if (live?.drainedUntil && live.drainedUntil > now) {
        return { id: sel.id, email, state: 'drained', untilMs: live.drainedUntil, batchesDone }
      }
      if (live?.cooldownUntil && live.cooldownUntil > now) {
        return { id: sel.id, email, state: 'cooldown', untilMs: live.cooldownUntil, batchesDone }
      }
      return { id: sel.id, email, state: 'active', batchesDone }
    })
  }

  // Stage 2 per-batch toolset: strictly local formatting (vault_write / vault_move / vault_delete)
  // so bulk normalization never stalls on web searches and stops immediately once all files in the batch are handled.
  const buildStage2Tools = (schemaHash: string): { tools: Tool[]; handledPaths: Set<string> } => {
    const handledPaths = new Set<string>()
    const stage2Names = new Set(['vault_write', 'vault_move', 'vault_delete'])
    const tools = fullTools
      .filter((t) => stage2Names.has(t.name))
      .map((t) => {
        if (t.name === 'vault_write') {
          return {
            ...t,
            run: async (args: Record<string, unknown>) => {
              const rel = normRel(String(args.rel_path || ''))
              const content = typeof args.content === 'string' ? args.content : ''
              const stamped = isWikiMarkdownRel(rel) && !rel.endsWith('/_schema.md')
                ? stampSchemaHash(content, schemaHash)
                : content
              const out = await t.run({ ...args, content: stamped })
              if (rel) handledPaths.add(rel.toLowerCase())
              return out
            },
          }
        }
        if (t.name === 'vault_move') {
          return {
            ...t,
            run: async (args: Record<string, unknown>) => {
              const out = await t.run(args)
              const fromRel = normRel(String(args.from_rel_path || ''))
              const toRel = normRel(String(args.to_rel_path || ''))
              if (fromRel) handledPaths.add(fromRel.toLowerCase())
              if (toRel) handledPaths.add(toRel.toLowerCase())
              return out
            },
          }
        }
        if (t.name === 'vault_delete') {
          return {
            ...t,
            run: async (args: Record<string, unknown>) => {
              const out = await t.run(args)
              const rel = normRel(String(args.rel_path || ''))
              if (rel) handledPaths.add(rel.toLowerCase())
              return out
            },
          }
        }
        return t
      })
    return { tools, handledPaths }
  }

  const askModel = async (
    promptText: string,
    stepLabel?: string,
    toolOverride?: Tool[],
    modelOverride?: string,
    primaryAccountId?: string,
    shouldStopAfterTools?: () => boolean,
  ): Promise<{ ok: boolean; text: string; error?: string }> => {
    if (state.aborted) return { ok: false, text: '', error: 'Stopped' }
    if (stepLabel) {
      liveNow = stepLabel
      emitLiveState(true)
    }
    const callKeys =
      params.agentId === 'codex-oauth' && selectedPoolIds.length > 0
        ? buildScopedCodexKeys(liveKeys, selectedPoolIds, primaryAccountId || selectedPoolIds[0])
        : liveKeys
    const running = run(
      params.agentId,
      {
        prompt: promptText,
        system: SYSTEM_RULES,
        cwd: params.vaultPath,
        access: 'full',
        model: modelOverride || params.model,
        tools: toolOverride ?? fullTools,
        fresh: true,
        shouldStopAfterTools,
      },
      callKeys,
      (ev) => {
        if (state.aborted) return
        if (Array.isArray(ev.acts) && ev.acts.length) {
          liveActs.push(...ev.acts)
          const lastAct = ev.acts[ev.acts.length - 1]
          if (lastAct?.t === 'thought') {
            const secs = Math.max(1, Math.round((lastAct.ms ?? 1000) / 1000))
            liveNow = `${stepLabel ? `${stepLabel} · ` : ''}Thought for ${secs}s`
          } else if (lastAct?.t === 'tool') {
            liveNow = `${lastAct.name}${lastAct.detail ? ` ${lastAct.detail}` : ''}`
          }
          emitLiveState(true)
        }
        if (ev.working) {
          liveNow = stepLabel ? `${stepLabel} · ${ev.working}` : ev.working
          emitLiveState(true)
        }
      },
      safeOnKeyUpdate,
    )
    const stopHandle = () => running.stop()
    state.activeStops.add(stopHandle)
    try {
      const res = await running.done
      if (res.error) return { ok: false, text: res.text || '', error: res.error }
      return { ok: true, text: res.text || '' }
    } finally {
      state.activeStops.delete(stopHandle)
    }
  }

  try {
    const allSecs = listVaultFiles(params.vaultPath).filter(
      (s) => s.section !== 'Images' && s.section !== 'Manga' && s.section !== 'Subtitles' && s.section !== 'Novel',
    )
    const targetSecs = params.sections?.length
      ? allSecs.filter((s) => params.sections!.includes(s.section))
      : allSecs

    const totalEntries = targetSecs.reduce(
      (acc, s) => acc + s.files.filter((f) => f.name.endsWith('.md') && f.name !== '_schema.md').length,
      0,
    )
    let doneCount = 0
    let skippedCount = 0
    let processedCount = 0
    const stage2StartRef = { ts: 0 }

    const computeEta = () => {
      if (!stage2StartRef.ts || processedCount === 0) return undefined
      const remaining = Math.max(0, totalEntries - doneCount)
      if (remaining === 0) return 0
      const elapsedSec = Math.max(1, (Date.now() - stage2StartRef.ts) / 1000)
      const rate = processedCount / elapsedSec
      return Math.max(1, Math.round(remaining / rate))
    }

    const vaultTitleIndex = buildVaultTitleIndex(params.vaultPath)

    const stage2Model = params.model.replace(/-(?:xhigh|high|medium)$/i, '-low')
    const stage2Concurrency =
      selectedPoolIds.length >= 2 ? Math.min(8, selectedPoolIds.length * 2) : 3
    const acctNote =
      selectedPoolAccounts.length >= 2
        ? ` · ${selectedPoolAccounts.length} accounts (${stage2Concurrency} workers)`
        : selectedPoolAccounts.length === 1 && selectedPoolAccounts[0].email
          ? ` · ${selectedPoolAccounts[0].email}`
          : ''

    params.onRoomLog?.(
      'user',
      `Run 3-Stage AI Uniform Cleanup on **${seriesName}** (${targetSecs.map((s) => `${s.section}: ${s.files.length}`).join(', ')}). Scope: Wiki Markdown only${params.includeCompanionText ? ' + Novel/Subtitle cross-check' : ' (Novel/Manga/Subtitles excluded)'}${params.allowWebSearch ? ' + Web search (Stage 3 audit)' : ''}${params.forceRerun ? ' · Force re-run' : ' · Resumable'} · Stage 2: \`${stage2Model}\`${acctNote}.`,
    )

    // STAGE 1: Parallel Schema Design (up to 3 sections concurrently; reuse existing _schema.md unless forceRerun)
    const schemaBySec = new Map<string, { content: string; hash: string }>()
    const secsWithFiles = targetSecs.filter((s) => s.files.some((f) => f.name.endsWith('.md') && f.name !== '_schema.md'))
    let secCursor = 0
    const schemaWorker = async () => {
      while (!state.aborted) {
        const idx = secCursor++
        if (idx >= secsWithFiles.length) break
        const sec = secsWithFiles[idx]
        const mdFiles = sec.files.filter((f) => f.name.endsWith('.md') && f.name !== '_schema.md')
        const existingSchema = readVaultFile(params.vaultPath, `Wiki/${sec.section}/_schema.md`).content?.trim()
        if (existingSchema && !params.forceRerun) {
          schemaBySec.set(sec.section, { content: existingSchema, hash: hashSchema(existingSchema) })
          designedSchemas.push(`Wiki/${sec.section}/_schema.md (reused)`)
          continue
        }

        onProgress({
          jobId: params.jobId,
          vaultPath: params.vaultPath,
          workerRoomId: params.workerRoomId,
          stage: 'schema',
          section: sec.section,
          done: doneCount,
          total: totalEntries,
          skipped: skippedCount,
          currentItem: `Stage 1/3 · Designing uniform schema for ${sec.section} (${mdFiles.length} entries)…`,
        })

        const step = Math.max(1, Math.floor(mdFiles.length / 8))
        const samples = mdFiles.filter((_, i) => i % step === 0).slice(0, 8)
        const sampleText = samples
          .map((f) => {
            const r = readVaultFile(params.vaultPath, f.relPath)
            return `### FILE: ${f.relPath}\n${(r.content || '').slice(0, 1400)}`
          })
          .join('\n\n---\n\n')

        const schemaPrompt = [
          `Inspect these sample files from the "${sec.section}" section of this Loregate Vault.`,
          `Design ONE clean, uniform Markdown template for ALL entries in "${sec.section}" so every file shares the exact same Quick Facts keys and section heading order.`,
          `Save the schema immediately using vault_write to "Wiki/${sec.section}/_schema.md". Do not crawl other files.`,
          `Keep it concise, practical for roleplay/lorebook reference, and grounded strictly in the real fields present across these entries.`,
          '',
          sampleText,
        ].join('\n')

        let schemaWritten = false
        const schemaTools = fullTools
          .filter((t) => t.name === 'vault_write')
          .map((t) => ({
            ...t,
            run: async (args: Record<string, unknown>) => {
              const out = await t.run(args)
              schemaWritten = true
              return out
            },
          }))
        const schemaPrimary = selectedPoolIds.length > 0 ? selectedPoolIds[idx % selectedPoolIds.length] : undefined
        const schemaRes = await askModel(
          schemaPrompt,
          `Stage 1/3 · Schema (${sec.section})`,
          schemaTools,
          undefined,
          schemaPrimary,
          () => schemaWritten,
        )
        const schemaContent =
          readVaultFile(params.vaultPath, `Wiki/${sec.section}/_schema.md`).content ||
          schemaRes.text ||
          `# ${sec.section} Schema\n\n- Standard YAML frontmatter\n- ## Quick Facts table\n- ## Overview\n- ## Details`
        schemaBySec.set(sec.section, { content: schemaContent, hash: hashSchema(schemaContent) })
        designedSchemas.push(`Wiki/${sec.section}/_schema.md (${mdFiles.length} entries)`)
      }
    }
    await Promise.all(Array.from({ length: Math.min(3, Math.max(1, secsWithFiles.length)) }, () => schemaWorker()))

    // STAGE 2: Deterministic Pre-Clean + Adaptive Char-Budget Batched Parallel Normalization (-low thinking, 1-pass stop, staggered multi-account sharding)
    const batches: {
      section: string
      schemaContent: string
      schemaHash: string
      items: { relPath: string; content: string }[]
    }[] = []
    let preCleanedCount = 0

    for (const sec of secsWithFiles) {
      const sch = schemaBySec.get(sec.section)
      if (!sch) continue
      const pending: { relPath: string; content: string }[] = []
      for (const f of sec.files) {
        if (!f.name.endsWith('.md') || f.name === '_schema.md') continue
        const rawContent = readVaultFile(params.vaultPath, f.relPath).content || ''
        if (!params.forceRerun && getFileSchemaHash(rawContent) === sch.hash) {
          skippedCount++
          doneCount++
          continue
        }
        const preCleaned = deterministicPreCleanMarkdown(rawContent)
        if (preCleaned !== rawContent) {
          try {
            const abs = resolve(params.vaultPath, f.relPath)
            if (abs.startsWith(resolve(params.vaultPath) + sep)) {
              writeFileSync(abs, preCleaned, 'utf8')
              preCleanedCount++
            }
          } catch {}
        }
        pending.push({ relPath: f.relPath, content: preCleaned })
      }
      for (const packed of packStage2Batches(pending, { maxFiles: 10, maxChars: 40_000, perFileCap: 7_500 })) {
        batches.push({
          section: sec.section,
          schemaContent: sch.content,
          schemaHash: sch.hash,
          items: packed,
        })
      }
    }

    const totalWorkers = Math.min(stage2Concurrency, Math.max(1, batches.length))
    const accountsTotal = selectedPoolIds.length
    let inFlightWorkers = 0
    let failedCount = 0

    if (skippedCount > 0 || preCleanedCount > 0) {
      const statuses = getAccountStatuses()
      onProgress({
        jobId: params.jobId,
        vaultPath: params.vaultPath,
        workerRoomId: params.workerRoomId,
        stage: 'normalize',
        section: secsWithFiles[0]?.section || '',
        done: doneCount,
        total: totalEntries,
        skipped: skippedCount,
        failed: failedCount,
        activeWorkers: 0,
        totalWorkers,
        accountsActive: statuses.filter((s) => s.state === 'active').length,
        accountsTotal,
        accountStatuses: statuses,
        currentItem: [
          skippedCount > 0 ? `Skipped ${skippedCount} already-normalized` : '',
          preCleanedCount > 0 ? `Pre-cleaned ${preCleanedCount} files` : '',
        ].filter(Boolean).join(' · '),
      })
    }

    stage2StartRef.ts = Date.now()
    let bCursor = 0
    const batchWorker = async (workerIdx: number) => {
      if (workerIdx > 0 && !state.aborted) {
        await new Promise((r) => setTimeout(r, workerIdx * 450))
      }
      while (!state.aborted) {
        const idx = bCursor++
        if (idx >= batches.length) break
        const batch = batches[idx]
        const fileListLabel = batch.items.map((x) => x.relPath.split('/').pop()).join(', ')
        const rawBlocks = batch.items
          .map((x) => `### RAW FILE: ${x.relPath}\n${x.content.slice(0, 7500)}`)
          .join('\n\n---\n\n')

        const batchPrompt = [
          `Normalize ALL ${batch.items.length} files below from "${batch.section}" to match the uniform schema.`,
          `Rules:`,
          `1. For EACH file, preserve YAML frontmatter (title, section, url, categories, revid) and reformat into the exact Quick Facts table & heading order of the schema.`,
          `2. Emit ALL ${batch.items.length} vault_write calls together in ONE single pass (one vault_write per file) — keep all real canon facts intact and faithful to the source.`,
          `3. Use the Vault Title Index below for accurate cross-references.`,
          `4. If an entry belongs in a different folder or has a broken filename, call vault_move then vault_write to its clean path. If a file is a pure empty stub/redirect/duplicate, call vault_delete.`,
          `5. NEVER fabricate or guess canon facts — if a schema field is missing from the source, omit it or mark Unknown.`,
          '',
          `=== VAULT TITLE INDEX (for cross-linking) ===`,
          vaultTitleIndex,
          '',
          `=== SECTION SCHEMA (${batch.section}) ===`,
          batch.schemaContent.slice(0, 3000),
          '',
          `=== BATCH FILES (${batch.items.length}) ===`,
          rawBlocks,
        ].join('\n')

        inFlightWorkers++
        let batchOk = false
        let batchErr = ''
        let handledCount = 0
        let usedAccountId: string | undefined
        try {
          for (let attemptIdx = 0; attemptIdx < 2 && !state.aborted; attemptIdx++) {
            const { tools: stage2Tools, handledPaths } = buildStage2Tools(batch.schemaHash)
            const activePoolIds = getAccountStatuses().filter((s) => s.state === 'active').map((s) => s.id)
            const rrPool = activePoolIds.length > 0 ? activePoolIds : selectedPoolIds
            const batchPrimary =
              rrPool.length > 0
                ? rrPool[(idx + attemptIdx) % rrPool.length]
                : undefined
            const res = await askModel(
              batchPrompt,
              `Stage 2/3 · ${batch.section} (${fileListLabel.slice(0, 60)})`,
              stage2Tools,
              stage2Model,
              batchPrimary,
              () => handledPaths.size >= batch.items.length,
            )
            handledCount = Math.max(handledCount, handledPaths.size)
            if (res.ok || handledPaths.size > 0) {
              batchOk = true
              usedAccountId = batchPrimary
              break
            }
            batchErr = res.error || 'Batch failed'
            if (attemptIdx === 0 && !state.aborted) {
              await new Promise((r) => setTimeout(r, 3000))
            }
          }
        } finally {
          inFlightWorkers = Math.max(0, inFlightWorkers - 1)
        }

        if (batchOk) {
          processedCount += batch.items.length
          doneCount += batch.items.length
          if (usedAccountId) {
            accountBatchCounts.set(usedAccountId, (accountBatchCounts.get(usedAccountId) ?? 0) + 1)
          }
        } else if (!state.aborted) {
          failedCount += batch.items.length
        }

        const statuses = getAccountStatuses()
        onProgress({
          jobId: params.jobId,
          vaultPath: params.vaultPath,
          workerRoomId: params.workerRoomId,
          stage: 'normalize',
          section: batch.section,
          done: doneCount,
          total: totalEntries,
          skipped: skippedCount,
          failed: failedCount,
          activeWorkers: inFlightWorkers,
          totalWorkers,
          accountsActive: statuses.filter((s) => s.state === 'active').length,
          accountsTotal,
          accountStatuses: statuses,
          etaSeconds: computeEta(),
          currentItem: batchOk
            ? `Stage 2/3 · ${batch.section} (${batch.items[batch.items.length - 1].relPath})`
            : `⚠ ${batch.section} batch failed: ${batchErr.slice(0, 90)}`,
          recentLog: batchOk
            ? `✓ ${batch.items.map((x) => x.relPath).join(', ')}`
            : `⚠ Failed (${batchErr.slice(0, 80)}): ${fileListLabel}`,
        })
      }
    }
    await Promise.all(
      Array.from({ length: totalWorkers }, (_, wIdx) => batchWorker(wIdx)),
    )

    // STAGE 3: Whole-Project Index Audit (NEVER skips — always sees ALL files in the vault)
    let auditNotes = ''
    if (!state.aborted) {
      onProgress({
        jobId: params.jobId,
        vaultPath: params.vaultPath,
        workerRoomId: params.workerRoomId,
        stage: 'audit',
        section: 'INDEX',
        done: doneCount,
        total: totalEntries,
        skipped: skippedCount,
        etaSeconds: 15,
        currentItem: 'Stage 3/3 · Auditing entire project index & cross-references…',
      })

      const finalTree = listVaultFiles(params.vaultPath)
      const wikiOnly = finalTree.filter((s) => !['Images', 'Manga', 'Subtitles', 'Novel'].includes(s.section))
      const companionCounts = finalTree
        .filter((s) => ['Images', 'Manga', 'Subtitles', 'Novel'].includes(s.section))
        .map((s) => `${s.section}: ${s.files.length}`)
        .join(' · ')
      const treeSummary =
        wikiOnly
          .map((s) => `## ${s.section} (${s.files.length})\n${s.files.slice(0, 120).map((f) => `- ${f.relPath}`).join('\n')}`)
          .join('\n\n') +
        (companionCounts ? `\n\n## Companion Media (excluded from Wiki cleanup)\n${companionCounts}` : '')

      const auditPrompt = [
        `Perform a WHOLE-PROJECT INDEX AUDIT on this Loregate Canon Vault (covering ALL entries, both previously normalized and newly normalized).`,
        `Review the Wiki folder structure and filenames below:`,
        `1. If any entries are still misfiled in the wrong folder or have messy filenames, move/rename them cleanly with vault_move_batch or vault_move.`,
        `2. If any obvious junk stubs or duplicates remain inside Wiki/, remove them with vault_delete.`,
        `3. Write a clean master summary at "VAULT_SUMMARY.md" using vault_write summarizing the series, its main folders, key characters/factions/systems, and how each section is structured.`,
        `4. Never invent canon facts.`,
        '',
        treeSummary.slice(0, 24_000),
      ].join('\n')

      const auditRes = await askModel(auditPrompt, 'Stage 3/3 · Whole-Vault Index Audit', fullTools)
      auditNotes = auditRes.text || ''
    }

    const summaryContent = readVaultFile(params.vaultPath, 'VAULT_SUMMARY.md').content || ''
    const roomReport = [
      `### AI Cleanup ${state.aborted ? 'Stopped' : 'Complete'} — ${seriesName}`,
      `- **Entries processed:** ${processedCount} normalized · ${skippedCount} already up-to-date · ${doneCount} / ${totalEntries} total`,
      `- **Schemas:** ${designedSchemas.length ? designedSchemas.join(', ') : 'none'}`,
      `- **File moves / renames / deletes (${mutations.length}):**`,
      ...(mutations.length
        ? mutations.slice(0, 60).map((m) => `  - ${m}`)
        : ['  - None needed']),
      ...(mutations.length > 60 ? [`  - …and ${mutations.length - 60} more`] : []),
      '',
      summaryContent
        ? `### VAULT_SUMMARY.md\n${summaryContent.slice(0, 6000)}`
        : auditNotes
          ? `### Audit Notes\n${auditNotes.slice(0, 4000)}`
          : '',
      '',
      `_Vault path: \`${params.vaultPath}\`. You can ask me here anytime to inspect, edit, rename, move, merge, or pull missing pages for this vault._`,
    ]
      .filter((line) => line !== undefined)
      .join('\n')

    clearLiveState()
    params.onRoomLog?.('assistant', roomReport, liveActs.slice(-120), Date.now() - liveStarted)

    const finalStage = state.aborted ? 'stopped' : 'done'
    onProgress({
      jobId: params.jobId,
      vaultPath: params.vaultPath,
      workerRoomId: params.workerRoomId,
      stage: finalStage,
      section: '',
      done: doneCount,
      total: totalEntries,
      skipped: skippedCount,
      etaSeconds: 0,
      currentItem:
        finalStage === 'stopped'
          ? 'AI cleanup stopped.'
          : `AI cleanup complete (${processedCount} normalized${skippedCount ? `, ${skippedCount} unchanged` : ''}).`,
    })
    return { ok: true, normalized: doneCount, skipped: skippedCount, workerRoomId: params.workerRoomId }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    clearLiveState()
    onProgress({
      jobId: params.jobId,
      vaultPath: params.vaultPath,
      workerRoomId: params.workerRoomId,
      stage: 'error',
      section: '',
      done: 0,
      total: 0,
      currentItem: '',
      error: msg,
    })
    return { ok: false, normalized: 0, error: msg }
  } finally {
    clearLiveState()
    activeAiJobs.delete(params.jobId)
  }
}
