import { useCallback, useEffect, useMemo, useState } from 'react'
import devBanner from '../assets/dev-banner.jpg'
import devPfp from '../assets/dev-pfp.jpg'
import bundledLog from '../data/devlog.json'
import { IconCoffee, IconReload } from '../ui/icons'

export const KOFI_URL = 'https://ko-fi.com/insomniaczero'
export const GITHUB_URL = 'https://github.com/Nephis-opus'
export const REPO_URL = 'https://github.com/Nephis-opus/Sunless'
const DEVLOG_URL = 'https://raw.githubusercontent.com/Nephis-opus/Sunless/main/devlog.json'

const GITHUB_PATH = 'M8 .2a8 8 0 0 0-2.53 15.59c.4.07.55-.17.55-.38v-1.33c-2.23.48-2.7-1.07-2.7-1.07-.36-.92-.89-1.17-.89-1.17-.73-.5.06-.49.06-.49.8.06 1.23.83 1.23.83.72 1.22 1.87.87 2.33.66.07-.52.28-.87.5-1.07-1.78-.2-3.65-.89-3.65-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.6 7.6 0 0 1 4 0c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.28.82 2.15 0 3.07-1.87 3.75-3.66 3.95.29.25.54.73.54 1.48v2.2c0 .21.15.46.55.38A8 8 0 0 0 8 .2'

export type DevLogTag = 'update' | 'devlog' | 'note'
export type DevLogEntry = {
  id: string
  date: string
  tag: DevLogTag
  version?: string
  title: string
  body: string
}

const TAG_LABEL: Record<DevLogTag, string> = {
  update: 'Update',
  devlog: 'Dev Log',
  note: 'Note',
}

function normalizeEntries(raw: unknown): DevLogEntry[] {
  if (!Array.isArray(raw)) return []
  const valid: DevLogEntry[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const e = item as Record<string, unknown>
    const id = typeof e.id === 'string' ? e.id.trim() : ''
    const date = typeof e.date === 'string' ? e.date.trim() : ''
    const title = typeof e.title === 'string' ? e.title.trim() : ''
    const body = typeof e.body === 'string' ? e.body.trim() : ''
    const tag: DevLogTag = e.tag === 'update' || e.tag === 'devlog' || e.tag === 'note' ? e.tag : 'note'
    const version = typeof e.version === 'string' && e.version.trim() ? e.version.trim() : undefined
    if (!id || !date || !title || !body) continue
    valid.push({ id, date, tag, version, title, body })
  }
  return valid.sort((a, b) => b.date.localeCompare(a.date))
}

function formatDate(iso: string): string {
  const parsed = Date.parse(iso.length === 10 ? `${iso}T00:00:00Z` : iso)
  if (!Number.isFinite(parsed)) return iso
  return new Date(parsed).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  })
}

const openSafe = (url: string) => {
  if (/^https:\/\//i.test(url)) window.open(url, '_blank', 'noopener,noreferrer')
}

export function SupportView({ say }: { say?: (t: string) => void }) {
  const fallbackEntries = useMemo(() => normalizeEntries(bundledLog), [])
  const [entries, setEntries] = useState<DevLogEntry[]>(fallbackEntries)
  const [filter, setFilter] = useState<'all' | DevLogTag>('all')
  const [loading, setLoading] = useState(false)
  const [source, setSource] = useState<'bundled' | 'live'>('bundled')

  const refresh = useCallback(async (manual = false) => {
    setLoading(true)
    const ctrl = new AbortController()
    const timer = window.setTimeout(() => ctrl.abort(), 7000)
    try {
      const res = await fetch(`${DEVLOG_URL}?t=${Math.floor(Date.now() / 60_000)}`, {
        cache: 'no-store',
        signal: ctrl.signal,
      })
      if (!res.ok) throw new Error('feed unavailable')
      const remote = normalizeEntries(await res.json())
      if (!remote.length) throw new Error('feed empty')
      setEntries(remote)
      setSource('live')
      if (manual) say?.('Dev logs updated')
    } catch {
      if (manual) say?.('Using built-in dev logs (GitHub feed not live yet)')
    } finally {
      window.clearTimeout(timer)
      setLoading(false)
    }
  }, [say])

  useEffect(() => {
    void refresh(false)
  }, [refresh])

  const shown = useMemo(
    () => (filter === 'all' ? entries : entries.filter((e) => e.tag === filter)),
    [entries, filter],
  )

  return (
    <div className="support-page">
      <div className="support-banner">
        <img src={devBanner} alt="" />
        <div className="support-banner-fade" aria-hidden="true" />
      </div>

      <header className="support-profile">
        <div className="support-identity">
          <div className="support-pfp">
            <img src={devPfp} alt="InsomniacZero" />
          </div>
          <div className="support-titles">
            <h1>InsomniacZero</h1>
            <p>
              Sunless is free and source-available. If it saves you time or makes your chats better,
              buying a coffee keeps the late-night builds going.
            </p>
          </div>
        </div>
        <div className="support-actions">
          <button type="button" className="btn small support-kofi" onClick={() => openSafe(KOFI_URL)}>
            <IconCoffee />
            <span>Support on Ko-fi</span>
          </button>
          <button type="button" className="btn small quiet" onClick={() => openSafe(GITHUB_URL)}>
            <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
              <path d={GITHUB_PATH} fill="currentColor" />
            </svg>
            <span>GitHub</span>
          </button>
          <button type="button" className="btn small quiet" onClick={() => openSafe(`${REPO_URL}/releases`)}>
            <span>Releases</span>
          </button>
        </div>
      </header>

      <section className="support-content">
        <div className="support-bar">
          <h2>
            Dev logs &amp; updates
            <small>{source === 'live' ? 'live' : 'local'}</small>
          </h2>
          <div className="support-bar-right">
            <div className="seg support-tabs" role="tablist" aria-label="Filter posts">
              {(['all', 'update', 'devlog', 'note'] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  role="tab"
                  aria-selected={filter === k}
                  className={filter === k ? 'on' : ''}
                  onClick={() => setFilter(k)}
                >
                  {k === 'all' ? 'All' : TAG_LABEL[k]}
                </button>
              ))}
            </div>
            <button
              type="button"
              className={`btn small quiet support-refresh${loading ? ' spin' : ''}`}
              disabled={loading}
              onClick={() => void refresh(true)}
              title="Check GitHub for newer dev logs"
            >
              <IconReload />
              <span>{loading ? 'Checking…' : 'Refresh'}</span>
            </button>
          </div>
        </div>

        <div className="support-feed">
          {shown.length === 0 ? (
            <div className="support-empty">No posts in this category yet.</div>
          ) : (
            shown.map((entry) => (
              <article key={entry.id} className="support-post">
                <div className="support-post-meta">
                  <span className={`support-tag tag-${entry.tag}`}>{TAG_LABEL[entry.tag]}</span>
                  {entry.version && <span className="support-ver mono">v{entry.version}</span>}
                  <time className="support-date">{formatDate(entry.date)}</time>
                </div>
                <h3>{entry.title}</h3>
                <p>{entry.body}</p>
              </article>
            ))
          )}
        </div>
      </section>
    </div>
  )
}
