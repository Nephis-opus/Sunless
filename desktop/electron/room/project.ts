import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Block, RoomMeta } from '../../shared/types'

const START = '<!-- sunless:memory -->'
const END = '<!-- /sunless:memory -->'
const LEGACY_SPANS = [
  ['<!-- singularity:memory -->', '<!-- /singularity:memory -->'],
  ['<!-- hysails:memory -->', '<!-- /hysails:memory -->'],
  ['<!-- lunchbox:memory -->', '<!-- /lunchbox:memory -->'],
] as const
const FILES = ['AGENTS.md']
const KEEP = 1600

// Room text holding one of the markers would end the section early on the next merge and leave
// the rest of it behind in the file, so the markers are taken out of anything the room says.
const MARKER = /<!--\s*\/?\s*(?:sunless|singularity|hysails|lunchbox):memory\s*-->/gi
const clean = (text: string) => text.replace(MARKER, '')

const rank = (b: Block) => (b.id === 'brief' ? 0 : b.id === 'decisions' ? 1 : b.id.startsWith('pin-') || b.id.startsWith('note-') ? 2 : b.id === 'files' ? 4 : 3)

export function section(meta: RoomMeta) {
  const blocks = [...meta.blocks].sort((a, b) => rank(a) - rank(b) || b.at - a.at).slice(0, 12)
  const body = blocks.map((b) => {
    const all = clean(b.text)
    const text = all.length > KEEP ? all.slice(0, KEEP).replace(/\s+\S*$/, '') + ' …' : all
    return `### ${clean(b.title)}\n\n${text.trim()}`
  })
  return [
    START,
    `## What the Sunless room "${clean(meta.name)}" knows`,
    '',
    'Kept up to date by Sunless from the room\'s shared memory. Edit the room, not this section; it is rewritten on every change.',
    '',
    body.join('\n\n'),
    END,
  ].join('\n')
}

function span(text: string): [number, number] | null {
  for (const [s, e] of [[START, END], ...LEGACY_SPANS] as const) {
    const a = text.indexOf(s)
    const b = a >= 0 ? text.indexOf(e, a + s.length) : -1
    if (a >= 0 && b > a) return [a, b + e.length]
  }
  return null
}

// Replaces our section in place and removes any duplicate or legacy memory sections.
export function merge(existing: string, block: string) {
  const found = span(existing)
  if (found) {
    const head = existing.slice(0, found[0])
    const tail = existing.slice(found[1])
    if (!span(head) && !span(tail)) return head + block + tail
    const left = span(head) ? strip(head).replace(/\s*$/, '') : head
    const right = span(tail) ? strip(tail).replace(/^\s*/, '') : tail
    const before = span(head) ? (left ? left + '\n\n' : '') : left
    const after = span(tail) ? (right ? '\n\n' + right : '\n') : right
    return before + block + after
  }
  if (!existing.trim()) return block + '\n'
  return existing.replace(/\s*$/, '\n\n') + block + '\n'
}

export function strip(existing: string) {
  let cur = existing
  for (;;) {
    const found = span(cur)
    if (!found) return cur
    const head = cur.slice(0, found[0]).replace(/\s*$/, '')
    const tail = cur.slice(found[1]).replace(/^\s+|\s+$/g, '')
    const rest = [head, tail].filter(Boolean).join('\n\n')
    cur = rest ? rest + '\n' : ''
  }
}

// Mirror the room's shared memory into AGENTS.md.
export function writeMemory(meta: RoomMeta) {
  const block = section(meta)
  const written: string[] = []
  for (const name of FILES) {
    const file = join(meta.workspace, name)
    if (name !== 'AGENTS.md' && !existsSync(file)) continue
    const before = existsSync(file) ? readFileSync(file, 'utf8') : ''
    const after = merge(before, block)
    if (after !== before) writeFileSync(file, after)
    written.push(name)
  }
  return written
}

export function clearMemory(workspace: string) {
  for (const name of FILES) {
    const file = join(workspace, name)
    if (!existsSync(file)) continue
    const before = readFileSync(file, 'utf8')
    const after = strip(before)
    // A file that held nothing but the room's memory goes away with it.
    if (!after.trim()) rmSync(file, { force: true })
    else if (after !== before) writeFileSync(file, after)
  }
}
