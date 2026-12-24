import { app } from 'electron'
import { appendFileSync, mkdirSync, rmSync } from 'node:fs'
import { homedir, release } from 'node:os'
import { join } from 'node:path'
import type { AgentInfo, Report } from '../shared/types'

// Reports stay strictly on this machine: sanitized and appended locally to reports.jsonl.

type Logged = { at: number; where: 'main' | 'window'; message: string }
const errors: Logged[] = []

// Paths name the person, so the home folder is written as ~ in anything written to reports.
const SECRET = /\b(sk-[\w-]{12,}|sk-ant-[\w-]{12,}|gh[pousr]_\w{20,}|github_pat_\w{20,}|xai-\w{20,}|AIza[\w-]{30,}|\d{6,}:[\w-]{30,}|gsk_\w{20,}|hf_\w{20,}|xox[a-z]-[\w-]{10,}|A[KS]IA[0-9A-Z]{16}|eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,})|(bearer\s+)[\w.-]{16,}/gi
// The home folder as it is written, and as Windows paths turn up in stack traces and JSON: with
// forward slashes, inside a file: URL, and with doubled backslashes.
const homeForms = (dir: string) => {
  const slashed = dir.replace(/\\/g, '/')
  return [...new Set([dir, slashed, encodeURI(slashed), dir.replace(/\\/g, '\\\\')])].sort((a, b) => b.length - a.length)
}
const home = new RegExp(homeForms(homedir()).map((f) => f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'gi')
// Paths name the person and keys must never travel: the home folder becomes ~ and anything shaped
// like a key or token is replaced before saving a report.
// The keys this app holds are taken out by value as well, whatever they look like.
export const clean = (s: string, max = 2000, keys: string[] = []) =>
  [...new Set((Array.isArray(keys) ? keys : []).filter((k): k is string => typeof k === 'string' && k.length >= 8))].sort((a, b) => b.length - a.length).reduce((t, k) => t.split(k).join('[removed]'), s).replace(home, '~').replace(SECRET, (_m, _k, bearer) => `${bearer ?? ''}[removed]`).slice(0, max)

export function logError(where: Logged['where'], e: unknown) {
  const message = clean(e instanceof Error ? `${e.message}\n${e.stack ?? ''}` : String(e))
  errors.push({ at: Date.now(), where, message })
  if (errors.length > 30) errors.shift()
}

export function catchErrors() {
  process.on('uncaughtException', (e) => logError('main', e))
  process.on('unhandledRejection', (e) => logError('main', e))
}

export function diagnostics(agents: AgentInfo[]) {
  return [
    `Sunless ${app.getVersion()} on ${process.platform} ${release()} (${process.arch}), Electron ${process.versions.electron}, ${app.getLocale()}`,
    `Agents: ${agents.filter((a) => a.found).map((a) => `${a.short}${a.version ? ` ${a.version}` : ''}${a.ready ? '' : ' (not ready)'}`).join(', ') || 'none'}`,
    errors.length ? `Recent errors:\n${errors.slice(-8).map((e) => `[${new Date(e.at).toISOString()} ${e.where}] ${e.message}`).join('\n')}` : 'No errors recorded this session.',
  ].join('\n')
}

export async function send(r: Report, dir: string, secrets: string[] = []): Promise<{ ok: true; queued?: boolean }> {
  const report = {
    at: Date.now(),
    kind: (['bug', 'idea', 'question'] as const).includes(r?.kind) ? r.kind : 'bug',
    text: clean(String(r?.text ?? ''), 8000, secrets),
    contact: r?.contact ? clean(String(r.contact), 200, secrets) : undefined,
    context: r?.context ? clean(String(r.context), 4000, secrets) : undefined,
    diagnostics: r?.diagnostics ? clean(String(r.diagnostics), 6000, secrets) : undefined,
  }
  mkdirSync(dir, { recursive: true })
  appendFileSync(join(dir, 'reports.jsonl'), JSON.stringify(report) + '\n')
  return { ok: true }
}

// Legacy outbox cleanup: ensure any previously queued reports never leave the machine.
export async function flush(dir: string) {
  try {
    rmSync(join(dir, 'outbox.jsonl'), { force: true })
  } catch {}
}
