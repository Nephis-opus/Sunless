import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, relative, resolve, dirname, extname } from 'node:path'
import type { Access, Act } from '../../shared/types'
import type { Tool } from '../hands'
import type { Ran } from '../shell'

const IMAGE_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
}

const IGNORE = new Set(['.git', 'node_modules', 'dist', 'out', 'build', 'target', '.next', '.turbo', '__pycache__'])
const MAX_READ_BYTES = 32_000
const MAX_LIST = 120
const MAX_SEARCH = 60

function inside(root: string, asked = '.'): { abs: string; rel: string } {
  const full = resolve(root, asked || '.')
  const rel = relative(root, full)
  if (rel.startsWith('..') || isAbsolute(rel)) throw new Error(`${asked} is outside the workspace folder`)
  return { abs: full, rel: rel || '.' }
}

function walkFiles(dir: string, root: string, depth: number, out: string[], limit: number) {
  if (depth < 0 || out.length >= limit || !existsSync(dir)) return
  let entries: import('node:fs').Dirent[]
  try { entries = readdirSync(dir, { withFileTypes: true }) } catch { return }
  entries.sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name))
  for (const e of entries) {
    if (out.length >= limit) break
    if (IGNORE.has(e.name)) continue
    const full = join(dir, e.name)
    const rel = relative(root, full).replace(/\\/g, '/')
    if (e.isDirectory()) {
      out.push(`${rel}/`)
      walkFiles(full, root, depth - 1, out, limit)
    } else if (e.isFile()) {
      out.push(rel)
    }
  }
}

export function workspaceSnapshot(workspace: string): string {
  const list: string[] = []
  walkFiles(workspace, workspace, 2, list, 60)
  return list.length ? list.join('\n') : '(empty folder)'
}

export type WorkToolHost = {
  workspace: string
  access: Access
  runShell(command: string, timeoutMs?: number): Promise<Ran>
  onAct(act: Act): void
}

export function workspaceTools(h: WorkToolHost): Tool[] {
  const tools: Tool[] = [
    {
      name: 'list_files',
      description: 'List files and folders inside the workspace.',
      input: { path: { type: 'string', description: 'Optional relative subfolder (defaults to workspace root)' } },
      run: async (a) => {
        const sub = typeof a.path === 'string' && a.path.trim() ? a.path.trim() : '.'
        const { abs } = inside(h.workspace, sub)
        if (!existsSync(abs)) return `Folder not found: ${sub}`
        const list: string[] = []
        walkFiles(abs, h.workspace, 3, list, MAX_LIST)
        return list.length ? list.join('\n') : '(empty folder)'
      },
    },
    {
      name: 'read_file',
      description: 'Read a text file inside the workspace (or visually inspect an image file like .png/.jpg/.webp).',
      input: {
        path: { type: 'string', description: 'Relative path inside the workspace' },
        start_line: { type: 'integer', description: 'Optional 1-based start line' },
        end_line: { type: 'integer', description: 'Optional inclusive end line' },
      },
      required: ['path'],
      run: async (a) => {
        const asked = typeof a.path === 'string' ? a.path.trim() : ''
        if (!asked) throw new Error('path is required')
        const { abs, rel } = inside(h.workspace, asked)
        if (!existsSync(abs)) return `File not found: ${rel}`
        const st = statSync(abs)
        if (!st.isFile()) return `Not a regular file: ${rel}`
        const imgMime = IMAGE_MIME[extname(abs).toLowerCase()]
        if (imgMime) {
          return { text: `Image file: ${rel} (${st.size} bytes, ${imgMime}). Visual inspection is not enabled in Sunless.` }
        }
        if (st.size > 512_000) return `File too large (${st.size} bytes); pass start_line/end_line or use run_command.`
        const raw = readFileSync(abs, 'utf8')
        const lines = raw.split('\n')
        const start = Math.max(1, Number(a.start_line) || 1)
        const end = Math.min(lines.length, Number(a.end_line) || Math.min(lines.length, start + 249))
        if (start > lines.length) return `start_line ${start} is past end of file (${lines.length} lines).`
        const slice = lines.slice(start - 1, end)
        let bytes = 0
        const kept: string[] = []
        let truncatedAt = 0
        for (let i = 0; i < slice.length; i++) {
          const formatted = `${start + i}: ${slice[i]}`
          const nextBytes = bytes + formatted.length + 1
          if (kept.length > 0 && nextBytes > MAX_READ_BYTES) {
            truncatedAt = start + i - 1
            break
          }
          kept.push(formatted)
          bytes = nextBytes
        }
        const shownEnd = truncatedAt || end
        const header = truncatedAt
          ? `[Lines ${start}-${shownEnd} of ${lines.length} — truncated at ${MAX_READ_BYTES} bytes, pass start_line: ${shownEnd + 1}]`
          : `[Lines ${start}-${shownEnd} of ${lines.length}]`
        return kept.length ? `${header}\n${kept.join('\n')}` : '(empty file)'
      },
    },
    {
      name: 'search_files',
      description: 'Search for text inside workspace files.',
      input: {
        query: { type: 'string', description: 'Substring or regex pattern to search for' },
        path: { type: 'string', description: 'Optional subfolder relative path' },
      },
      required: ['query'],
      run: async (a) => {
        const q = typeof a.query === 'string' ? a.query : ''
        if (!q) throw new Error('query is required')
        const sub = typeof a.path === 'string' && a.path.trim() ? a.path.trim() : '.'
        const { abs, rel: subRel } = inside(h.workspace, sub)
        if (!existsSync(abs)) return `Path not found: ${subRel}`
        const stSub = statSync(abs)
        const files: string[] = []
        if (stSub.isFile()) {
          files.push(subRel.replace(/\\/g, '/'))
        } else {
          walkFiles(abs, h.workspace, 4, files, 300)
        }
        const needle = q.toLowerCase()
        const hits: string[] = []
        for (const rel of files) {
          if (rel.endsWith('/')) continue
          const full = join(h.workspace, rel)
          try {
            const st = statSync(full)
            if (st.size > 256_000) continue
            const content = readFileSync(full, 'utf8')
            if (content.includes('\0')) continue
            const lines = content.split('\n')
            for (let i = 0; i < lines.length; i++) {
              if (lines[i].toLowerCase().includes(needle)) {
                hits.push(`${rel}:${i + 1}: ${lines[i].slice(0, 180)}`)
                if (hits.length >= MAX_SEARCH) return hits.join('\n')
              }
            }
          } catch {}
        }
        return hits.length ? hits.join('\n') : `No matches for "${q}"`
      },
    },
    {
      name: 'run_command',
      description: 'Run a finite shell command in the workspace folder and return exit code and output (default 90s timeout). Do not start long-running foreground servers.',
      input: {
        command: { type: 'string', description: 'The shell command to run' },
        timeout_seconds: { type: 'integer', description: 'Optional timeout in seconds (1-600, default 90)' },
      },
      required: ['command'],
      run: async (a) => {
        const command = typeof a.command === 'string' ? a.command.trim() : ''
        if (!command) throw new Error('command is required')
        const secs = Math.max(1, Math.min(600, Number(a.timeout_seconds) || 90))
        const ran = await h.runShell(command, secs * 1000)
        h.onAct({ t: 'cmd', command, exit: ran.code, out: ran.out.slice(-1500) })
        if (ran.code === null) return `Command ${ran.how}: ${ran.verdict.reason}`
        return `exit ${ran.code}${ran.out ? `\n${ran.out}` : ''}`
      },
    },
  ]

  if (h.access === 'workspace' || h.access === 'full') {
    tools.push(
      {
        name: 'edit_file',
        description: 'Replace exact text inside an existing file (preferred over write_file for modifying existing files).',
        input: {
          path: { type: 'string', description: 'Relative path inside the workspace' },
          target: { type: 'string', description: 'Exact existing text to replace (include surrounding lines if needed to make it unique)' },
          replacement: { type: 'string', description: 'Replacement text' },
          replace_all: { type: 'boolean', description: 'Replace every occurrence (default false)' },
        },
        required: ['path', 'target', 'replacement'],
        run: async (a) => {
          const asked = typeof a.path === 'string' ? a.path.trim() : ''
          if (!asked) throw new Error('path is required')
          if (typeof a.target !== 'string' || !a.target.length) throw new Error('target is required')
          if (typeof a.replacement !== 'string') throw new Error('replacement is required')
          const { abs, rel } = inside(h.workspace, asked)
          if (!existsSync(abs)) return `File not found: ${rel}`
          const st = statSync(abs)
          if (!st.isFile()) return `Not a regular file: ${rel}`
          const raw = readFileSync(abs, 'utf8')
          const replaceAll = Boolean(a.replace_all)
          const firstIdx = raw.indexOf(a.target)
          if (firstIdx === -1) {
            return `Target text not found in ${rel}. Re-read the exact lines with read_file and match whitespace verbatim.`
          }
          const secondIdx = raw.indexOf(a.target, firstIdx + a.target.length)
          if (secondIdx !== -1 && !replaceAll) {
            return `Target text matched multiple times in ${rel}. Include more surrounding lines or pass replace_all: true.`
          }
          const count = replaceAll ? raw.split(a.target).length - 1 : 1
          const next = replaceAll ? raw.split(a.target).join(a.replacement) : (raw.slice(0, firstIdx) + a.replacement + raw.slice(firstIdx + a.target.length))
          writeFileSync(abs, next, 'utf8')
          h.onAct({ t: 'edit', path: rel, change: 'update' })
          const delta = next.split('\n').length - raw.split('\n').length
          const sign = delta > 0 ? `+${delta}` : `${delta}`
          return `Edited ${rel} (${count} replacement${count === 1 ? '' : 's'}, ${sign} lines)`
        },
      },
      {
        name: 'write_file',
        description: 'Create a new file or overwrite an entire small file inside the workspace (use edit_file for modifying existing large files).',
        input: {
          path: { type: 'string', description: 'Relative path inside the workspace' },
          content: { type: 'string', description: 'Full file content' },
        },
        required: ['path', 'content'],
        run: async (a) => {
          const asked = typeof a.path === 'string' ? a.path.trim() : ''
          if (!asked) throw new Error('path is required')
          if (typeof a.content !== 'string') throw new Error('content is required')
          const { abs, rel } = inside(h.workspace, asked)
          const existed = existsSync(abs)
          mkdirSync(dirname(abs), { recursive: true })
          writeFileSync(abs, a.content, 'utf8')
          h.onAct({ t: 'edit', path: rel, change: existed ? 'update' : 'add' })
          return `Wrote ${rel} (${Buffer.byteLength(a.content, 'utf8')} bytes)`
        },
      },
    )
  }

  return tools
}
