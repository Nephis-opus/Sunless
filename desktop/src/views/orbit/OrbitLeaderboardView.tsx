import { useEffect, useMemo, useRef, useState } from 'react'
import type {
  DatacatCreatorRankResult,
  DatacatCreatorRow,
  DatacatRankingResult,
  DatacatSortBy,
  DatacatTagOption,
  OrbitOfficialTag,
} from '../../../shared/orbit'
import { desk } from '../../lib/desk'
import { ChoiceSelect } from '../../ui/Select'
import { OrbitPagination, scrollOrbitToTop } from './OrbitPagination'
import { compactCount } from './utils'

const PAGE_SIZE = 20

const SORT_OPTIONS: Array<{ value: DatacatSortBy; label: string }> = [
  { value: 'total_chats', label: 'Chats' },
  { value: 'total_messages', label: 'Messages' },
  { value: 'followers', label: 'Followers' },
]

function formatRelativeTime(iso: string): string {
  if (!iso) return ''
  const ts = Date.parse(iso)
  if (!Number.isFinite(ts)) return ''
  const diffSec = Math.max(0, Math.round((Date.now() - ts) / 1000))
  if (diffSec < 60) return 'just now'
  const diffMin = Math.round(diffSec / 60)
  if (diffMin < 60) return `${diffMin}m ago`
  const diffHr = Math.round(diffMin / 60)
  if (diffHr < 48) return `${diffHr}h ago`
  const diffDay = Math.round(diffHr / 24)
  return `${diffDay}d ago`
}

function LeaderboardAvatar({ src, name }: { src: string; name: string }) {
  const [broken, setBroken] = useState(false)
  useEffect(() => {
    setBroken(false)
  }, [src])
  const initial = (name || '?').replace(/^@/, '').charAt(0).toUpperCase() || '?'
  if (!src || broken) {
    return (
      <span className="orbit-lb-avatar is-fallback" aria-hidden="true">
        {initial}
      </span>
    )
  }
  return (
    <img
      className="orbit-lb-avatar"
      src={src}
      alt={name}
      loading="lazy"
      onError={() => setBroken(true)}
    />
  )
}

export function OrbitLeaderboardView({
  filter = '',
  refreshSeq = 0,
  onLoadingChange,
  onOpenCreator,
}: {
  filter?: string
  refreshSeq?: number
  onLoadingChange?: (loading: boolean) => void
  onOpenCreator: (creatorId: string) => void
}) {
  const [sortBy, setSortBy] = useState<DatacatSortBy>('total_chats')
  const [sortDir, setSortDir] = useState<'desc' | 'asc'>('desc')
  const [tag, setTag] = useState('all')
  const [page, setPage] = useState(1)
  const [debouncedSearch, setDebouncedSearch] = useState(() => filter.trim())
  const [rows, setRows] = useState<DatacatCreatorRow[]>([])
  const [tags, setTags] = useState<DatacatTagOption[]>([])
  const [officialTags, setOfficialTags] = useState<OrbitOfficialTag[]>([])
  const [total, setTotal] = useState(0)
  const [lastUpdatedAt, setLastUpdatedAt] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [retrySeq, setRetrySeq] = useState(0)
  const [resolvedRanks, setResolvedRanks] = useState<
    Record<string, { rank: number | null; total: number; busy?: boolean }>
  >({})
  const lastRefreshSeqRef = useRef(refreshSeq)
  const lastRetrySeqRef = useRef(retrySeq)

  const isSearching = Boolean(debouncedSearch)

  const getMetricValue = (row: DatacatCreatorRow): number => {
    switch (sortBy) {
      case 'total_messages':
        return row.totalMessages
      case 'followers':
        return row.followersCount
      case 'char_count':
        return row.charCount
      case 'avg_messages_per_chat':
        return row.avgMessagesPerChat
      case 'total_chats':
      default:
        return row.totalChats
    }
  }

  const resolveRankForRow = (row: DatacatCreatorRow) => {
    const key = `${sortBy}:${sortDir}:${tag}:${row.creatorId}`
    if (resolvedRanks[key]?.busy) return
    setResolvedRanks((prev) => ({
      ...prev,
      [key]: { rank: null, total: 0, busy: true },
    }))
    ;(desk.call('orbit:leaderboard:rank', {
      creatorId: row.creatorId,
      targetValue: getMetricValue(row),
      sortBy,
      sortDir,
      tag: tag === 'all' ? '' : tag,
    }) as Promise<DatacatCreatorRankResult>)
      .then((res) => {
        setResolvedRanks((prev) => ({
          ...prev,
          [key]: {
            rank: res?.ok ? res.rank : null,
            total: res?.total || 0,
            busy: false,
          },
        }))
      })
      .catch(() => {
        setResolvedRanks((prev) => ({
          ...prev,
          [key]: { rank: null, total: 0, busy: false },
        }))
      })
  }

  // Only auto-resolve rank when search narrows to a single creator, so broad queries don't trip Datacat's rate limit.
  useEffect(() => {
    if (!isSearching || loading || rows.length !== 1) return
    const only = rows[0]
    const key = `${sortBy}:${sortDir}:${tag}:${only.creatorId}`
    if (resolvedRanks[key]) return
    resolveRankForRow(only)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSearching, loading, rows, sortBy, sortDir, tag])

  useEffect(() => {
    const trimmed = filter.trim()
    if (trimmed === debouncedSearch) return
    const timer = window.setTimeout(() => {
      setPage(1)
      setDebouncedSearch(trimmed)
    }, trimmed ? 250 : 0)
    return () => window.clearTimeout(timer)
  }, [filter, debouncedSearch])

  useEffect(() => {
    let alive = true
    const forceRefresh = refreshSeq !== lastRefreshSeqRef.current || retrySeq !== lastRetrySeqRef.current
    lastRefreshSeqRef.current = refreshSeq
    lastRetrySeqRef.current = retrySeq
    setLoading(true)
    onLoadingChange?.(true)
    setError('')
    const offset = (page - 1) * PAGE_SIZE
    ;(desk.call('orbit:leaderboard', {
      limit: PAGE_SIZE,
      offset,
      sortBy,
      sortDir,
      tag: tag === 'all' ? '' : tag,
      search: debouncedSearch,
      forceRefresh,
    }) as Promise<DatacatRankingResult>)
      .then((res) => {
        if (!alive) return
        if (!res || !res.ok) {
          setError(res?.error || 'Failed to load creator leaderboard.')
          setRows([])
          setTotal(0)
          return
        }
        setRows(Array.isArray(res.list) ? res.list : [])
        setTotal(Number(res.total || 0))
        setLastUpdatedAt(res.lastUpdatedAt || '')
        if (Array.isArray(res.tags) && res.tags.length > 0) {
          setTags(res.tags)
        }
      })
      .catch((err) => {
        if (!alive) return
        setError(err instanceof Error ? err.message : 'Failed to load creator leaderboard.')
        setRows([])
        setTotal(0)
      })
      .finally(() => {
        if (!alive) return
        setLoading(false)
        onLoadingChange?.(false)
      })
    return () => {
      alive = false
    }
  }, [page, sortBy, sortDir, tag, debouncedSearch, refreshSeq, retrySeq, onLoadingChange])

  useEffect(() => {
    return () => {
      onLoadingChange?.(false)
    }
  }, [onLoadingChange])

  useEffect(() => {
    let alive = true
    void (desk.call('orbit:tags') as Promise<OrbitOfficialTag[]>)
      .then((list) => {
        if (alive && Array.isArray(list) && list.length > 0) setOfficialTags(list)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [])

  const tagEmojiMap = useMemo(() => {
    const map = new Map<string, string>()
    for (const t of officialTags) {
      const name = String(t.name ?? '').trim()
      if (!name) continue
      const slug = String(t.slug ?? '').trim().toLowerCase()
      const plain = name.replace(/[^\p{L}\p{N}\s-]/gu, '').trim().toLowerCase()
      if (slug) map.set(slug, name)
      if (plain) map.set(plain, name)
      if (plain) map.set(plain.replace(/\s+/g, '-'), name)
      if (plain) map.set(plain.replace(/\s+/g, ''), name)
    }
    return map
  }, [officialTags])

  const tagOptions = useMemo(() => {
    const opts = [{ value: 'all', label: 'All tags' }]
    for (const t of tags) {
      const slugKey = String(t.slug ?? '').trim().toLowerCase()
      const nameKey = String(t.name ?? '').trim().toLowerCase()
      const display =
        tagEmojiMap.get(slugKey) ||
        tagEmojiMap.get(nameKey) ||
        tagEmojiMap.get(nameKey.replace(/\s+/g, '-')) ||
        tagEmojiMap.get(nameKey.replace(/\s+/g, '')) ||
        t.name
      opts.push({
        value: t.slug,
        label: t.creatorCount > 0 ? `${display} (${compactCount(t.creatorCount)})` : display,
      })
    }
    return opts
  }, [tags, tagEmojiMap])

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const safePage = Math.min(page, totalPages)
  const relUpdated = formatRelativeTime(lastUpdatedAt)

  const handleSortClick = (next: DatacatSortBy) => {
    if (next === sortBy) {
      setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'))
    } else {
      setSortBy(next)
      setSortDir('desc')
    }
    setPage(1)
  }

  const goToPage = (nextPage: number) => {
    const clamped = Math.max(1, Math.min(nextPage, totalPages))
    if (clamped === safePage) return
    scrollOrbitToTop()
    setPage(clamped)
  }

  return (
    <div className="orbit-lb">
      <div className="orbit-toolbar">
        <div className="seg">
          {SORT_OPTIONS.map((opt) => {
            const active = sortBy === opt.value
            return (
              <button
                key={opt.value}
                type="button"
                className={active ? 'on' : ''}
                onClick={() => handleSortClick(opt.value)}
              >
                {opt.label}
                {active ? (sortDir === 'desc' ? ' ↓' : ' ↑') : ''}
              </button>
            )
          })}
        </div>

        <div className="orbit-toolbar-end">
          {total > 0 && (
            <span className="orbit-lb-meta">
              {total.toLocaleString()} creators{relUpdated ? ` · ${relUpdated}` : ''}
            </span>
          )}
          <ChoiceSelect
            value={tag}
            options={tagOptions}
            onChange={(next) => {
              setTag(next)
              setPage(1)
            }}
            variant="compact"
            minWidth={210}
            align="right"
          />
        </div>
      </div>

      {loading && rows.length === 0 ? (
        <div className="orbit-lb-table" aria-busy="true" aria-label="Loading creator rankings">
          <div className="orbit-lb-head">
            <span className="orbit-lb-col-rank">#</span>
            <span className="orbit-lb-col-creator">Creator</span>
            <span className={`orbit-lb-col-num${sortBy === 'total_chats' ? ' is-sort' : ''}`}>Chats</span>
            <span className={`orbit-lb-col-num${sortBy === 'total_messages' ? ' is-sort' : ''}`}>Messages</span>
            <span className={`orbit-lb-col-num${sortBy === 'followers' ? ' is-sort' : ''}`}>Followers</span>
            <span className="orbit-lb-col-num">Msg/Chat</span>
          </div>
          <div className="orbit-lb-body">
            {Array.from({ length: 12 }).map((_, i) => (
              <div key={i} className="orbit-lb-row is-skel" aria-hidden="true">
                <span className="orbit-lb-col-rank">
                  <span className="orbit-skel-bar orbit-lb-skel-rank" />
                </span>
                <span className="orbit-lb-col-creator">
                  <span className="orbit-skel-circle orbit-lb-skel-ava" />
                  <span className="orbit-lb-creator-meta">
                    <span className="orbit-skel-bar orbit-lb-skel-name" />
                    <span className="orbit-skel-bar orbit-lb-skel-tags" />
                  </span>
                </span>
                <span className="orbit-lb-col-num"><span className="orbit-skel-bar orbit-lb-skel-num" /></span>
                <span className="orbit-lb-col-num"><span className="orbit-skel-bar orbit-lb-skel-num" /></span>
                <span className="orbit-lb-col-num"><span className="orbit-skel-bar orbit-lb-skel-num" /></span>
                <span className="orbit-lb-col-num"><span className="orbit-skel-bar orbit-lb-skel-avg" /></span>
              </div>
            ))}
          </div>
        </div>
      ) : error ? (
        <div className="orbit-empty">
          <b>Could not load leaderboard</b>
          <span>{error}</span>
          <button
            type="button"
            className="btn small"
            onClick={() => setRetrySeq((n) => n + 1)}
          >
            Retry
          </button>
        </div>
      ) : rows.length === 0 ? (
        <div className="orbit-empty">
          <span>{debouncedSearch ? `No creators found for "${debouncedSearch}".` : 'No creators match this filter.'}</span>
        </div>
      ) : (
        <>
          <div className={`orbit-lb-table${loading ? ' is-loading' : ''}`}>
            <div className="orbit-lb-head">
              <span className="orbit-lb-col-rank">#</span>
              <span className="orbit-lb-col-creator">Creator</span>
              <button
                type="button"
                className={`orbit-lb-col-num orbit-lb-sort-hdr${sortBy === 'total_chats' ? ' is-sort' : ''}`}
                onClick={() => handleSortClick('total_chats')}
              >
                Chats{sortBy === 'total_chats' ? (sortDir === 'desc' ? ' ↓' : ' ↑') : ''}
              </button>
              <button
                type="button"
                className={`orbit-lb-col-num orbit-lb-sort-hdr${sortBy === 'total_messages' ? ' is-sort' : ''}`}
                onClick={() => handleSortClick('total_messages')}
              >
                Messages{sortBy === 'total_messages' ? (sortDir === 'desc' ? ' ↓' : ' ↑') : ''}
              </button>
              <button
                type="button"
                className={`orbit-lb-col-num orbit-lb-sort-hdr${sortBy === 'followers' ? ' is-sort' : ''}`}
                onClick={() => handleSortClick('followers')}
              >
                Followers{sortBy === 'followers' ? (sortDir === 'desc' ? ' ↓' : ' ↑') : ''}
              </button>
              <span className="orbit-lb-col-num" title="Average messages per chat">Msg/Chat</span>
            </div>

            <div className="orbit-lb-body">
              {rows.map((row, idx) => {
                const rankKey = `${sortBy}:${sortDir}:${tag}:${row.creatorId}`
                const resolved = isSearching ? resolvedRanks[rankKey] : undefined
                const overallRank = isSearching ? resolved?.rank ?? null : (safePage - 1) * PAGE_SIZE + idx + 1
                const rankClass = overallRank !== null && overallRank <= 3 ? ` is-top is-rank-${overallRank}` : ''
                const tagLabel = tag === 'all' ? 'All tags' : tag.charAt(0).toUpperCase() + tag.slice(1)
                const rankTitle = isSearching
                  ? resolved?.busy
                    ? `Checking rank in ${tagLabel}…`
                    : overallRank !== null
                      ? `#${overallRank.toLocaleString()} in ${tagLabel}${resolved?.total ? ` of ${resolved.total.toLocaleString()}` : ''}`
                      : `Rank not indexed yet — browse ${tagLabel} pages to index`
                  : undefined
                return (
                  <button
                    key={row.creatorId}
                    type="button"
                    className={`orbit-lb-row${rankClass}`}
                    onClick={() => onOpenCreator(row.creatorId)}
                  >
                    {isSearching ? (
                      <span
                        className={`orbit-lb-col-rank is-lookup${overallRank === null && !resolved?.busy ? ' is-idle' : ''}`}
                        title={rankTitle}
                        onClick={(e) => {
                          e.stopPropagation()
                          if (!resolved?.busy && overallRank === null) resolveRankForRow(row)
                        }}
                      >
                        {resolved?.busy ? '…' : overallRank !== null ? overallRank.toLocaleString() : '—'}
                      </span>
                    ) : (
                      <span className="orbit-lb-col-rank">{overallRank}</span>
                    )}
                    <span className="orbit-lb-col-creator">
                      <LeaderboardAvatar src={row.avatar} name={row.userName} />
                      <span className="orbit-lb-creator-meta">
                        <span className="orbit-lb-name">@{row.userName.replace(/^@+/, '')}</span>
                        {row.topTags.length > 0 && (
                          <span className="orbit-lb-tags">
                            {row.topTags.slice(0, 3).map((t) => (
                              <span key={t.slug} className="orbit-lb-tag">
                                {t.name}
                              </span>
                            ))}
                          </span>
                        )}
                      </span>
                    </span>
                    <span className={`orbit-lb-col-num${sortBy === 'total_chats' ? ' is-sort' : ''}`}>
                      {compactCount(row.totalChats)}
                    </span>
                    <span className={`orbit-lb-col-num${sortBy === 'total_messages' ? ' is-sort' : ''}`}>
                      {compactCount(row.totalMessages)}
                    </span>
                    <span className={`orbit-lb-col-num${sortBy === 'followers' ? ' is-sort' : ''}`}>
                      {compactCount(row.followersCount)}
                    </span>
                    <span className="orbit-lb-col-num">
                      {row.avgMessagesPerChat > 0 ? row.avgMessagesPerChat.toFixed(1) : '—'}
                    </span>
                  </button>
                )
              })}
            </div>
          </div>

          <OrbitPagination
            page={safePage}
            totalPages={totalPages}
            totalItems={total}
            pageSize={PAGE_SIZE}
            onChange={goToPage}
          />
        </>
      )}
    </div>
  )
}
