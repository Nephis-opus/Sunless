import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type {
  DatacatArchiveItem,
  DatacatArchiveResult,
  DatacatArchiveSort,
  DatacatCreatorRow,
  DatacatRankingResult,
  OrbitCard,
} from '../../../shared/orbit'
import { desk } from '../../lib/desk'
import { OrbitCardSkeletonGrid, OrbitCardTile } from './OrbitCardTile'
import { compactCount } from './utils'

const PAGE_SIZE = 24
const CREATOR_PAGE_SIZE = 12

function toOrbitCard(item: DatacatArchiveItem): OrbitCard {
  return {
    id: item.id, // namespaced `datacat:<rawId>` — never collides with JanitorAI UUIDs
    name: item.name,
    chatName: item.chatName,
    avatar: item.avatar,
    creatorId: item.creatorId,
    creatorName: item.creatorName,
    creatorAvatar: '',
    category: 'Archive',
    tags: [],
    tokens: item.totalTokens,
    chats: item.chats,
    messages: item.messages,
    description: item.description,
    personality: '',
    scenario: '',
    firstMessage: '',
    greetings: [],
    isUnmasked: false,
    definitionPrivate: false,
    isNsfw: item.isNsfw,
    source: 'datacat',
    createdAt: item.createdAt || '',
    updatedAt: Date.now(),
  }
}

export function OrbitArchiveView({
  mode,
  query,
  refreshEpoch,
  savedIds,
  onOpenCard,
  onOpenCreator,
  onToggleSave,
}: {
  mode: 'characters' | 'creators'
  query: string
  refreshEpoch: number
  savedIds: Set<string>
  onOpenCard: (card: OrbitCard) => void
  onOpenCreator: (creatorId: string) => void
  onToggleSave: (card: OrbitCard) => void
}) {
  const byCreator = mode === 'creators'
  const [sort, setSort] = useState<DatacatArchiveSort>('chats')
  const [offset, setOffset] = useState(0)
  const [items, setItems] = useState<DatacatArchiveItem[]>([])
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  // Creator directory state (matches Discover -> Creators card layout)
  const [creatorRows, setCreatorRows] = useState<DatacatCreatorRow[]>([])
  const [creatorPreviews, setCreatorPreviews] = useState<Record<string, DatacatArchiveItem[]>>({})
  const [creatorLoading, setCreatorLoading] = useState(false)
  const [creatorError, setCreatorError] = useState('')
  const [creatorOffset, setCreatorOffset] = useState(0)
  const [creatorTotal, setCreatorTotal] = useState(0)
  const creatorSeqRef = useRef(0)

  useEffect(() => {
    setOffset(0)
    setCreatorOffset(0)
  }, [query, sort, byCreator])

  // Load matching creators when Archive -> Creator is active
  const loadCreators = useCallback(async (force = false) => {
    if (!byCreator) return
    const seq = ++creatorSeqRef.current
    setCreatorLoading(true)
    setCreatorError('')
    try {
      const res = (await desk.call('orbit:archive:creators', {
        search: query.trim() || undefined,
        limit: CREATOR_PAGE_SIZE,
        offset: creatorOffset,
        forceRefresh: force,
      })) as DatacatRankingResult
      if (seq !== creatorSeqRef.current) return
      if (!res?.ok) {
        setCreatorError(res?.error || 'Could not load archived creators.')
        setCreatorRows([])
        setCreatorTotal(0)
        return
      }
      const list = Array.isArray(res.list) ? res.list : []
      setCreatorRows(list)
      setCreatorTotal(Number(res.total ?? list.length) || list.length)

      // Fetch 3 preview thumbnails per visible creator with bounded concurrency (4)
      const queue = [...list]
      const worker = async () => {
        while (queue.length > 0 && seq === creatorSeqRef.current) {
          const row = queue.shift()
          if (!row) break
          try {
            const pRes = (await desk.call('orbit:archive:byCreator', {
              creatorId: row.creatorId,
              limit: 3,
              offset: 0,
              sortBy: 'chat_count',
              availability: 'all',
            })) as DatacatArchiveResult
            if (seq !== creatorSeqRef.current) return
            if (pRes?.ok) {
              setCreatorPreviews((prev) => ({
                ...prev,
                [row.creatorId]: Array.isArray(pRes.items) ? pRes.items.slice(0, 3) : [],
              }))
            }
          } catch {}
        }
      }
      void Promise.all(Array.from({ length: Math.min(4, queue.length) }, () => worker()))
    } catch (e) {
      if (seq !== creatorSeqRef.current) return
      setCreatorError(e instanceof Error ? e.message : 'Could not load archived creators.')
      setCreatorRows([])
      setCreatorTotal(0)
    } finally {
      if (seq === creatorSeqRef.current) setCreatorLoading(false)
    }
  }, [byCreator, query, creatorOffset])

  useEffect(() => {
    void loadCreators(refreshEpoch > 0)
  }, [loadCreators, refreshEpoch])

  const load = useCallback(async (force = false) => {
    if (byCreator) {
      setLoading(false)
      return
    }
    setLoading(true)
    setError('')
    try {
      const res = (await desk.call('orbit:archive:list', {
        limit: PAGE_SIZE,
        offset,
        sort,
        search: query.trim() || undefined,
        hideDegraded: true,
        forceRefresh: force,
      })) as DatacatArchiveResult
      if (!res?.ok) {
        setError(res?.error || 'Could not load Datacat archive.')
        setItems([])
        setHasMore(false)
        return
      }
      setItems(Array.isArray(res.items) ? res.items : [])
      setHasMore(Boolean(res.hasMore))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load Datacat archive.')
      setItems([])
      setHasMore(false)
    } finally {
      setLoading(false)
    }
  }, [offset, sort, query, byCreator])

  useEffect(() => {
    void load(refreshEpoch > 0)
  }, [load, refreshEpoch])

  const cards = useMemo(() => items.map((item) => ({ item, card: toOrbitCard(item) })), [items])
  const pageNum = Math.floor(offset / PAGE_SIZE) + 1
  const creatorPageNum = Math.floor(creatorOffset / CREATOR_PAGE_SIZE) + 1
  const creatorHasMore = creatorOffset + creatorRows.length < creatorTotal
  const showingCreatorList = byCreator

  return (
    <div className="orbit-archive">
      {!byCreator && (
        <div className="orbit-archive-bar">
          <div className="seg" role="group" aria-label="Archive sort">
            {([
              ['chats', 'Most Chats'],
              ['fresh', 'Fresh'],
            ] as const).map(([val, label]) => (
              <button
                key={val}
                type="button"
                className={sort === val ? 'on' : ''}
                onClick={() => setSort(val)}
              >
                {label}
              </button>
            ))}
          </div>
          <span className="orbit-arch-note">
            Isolated from JanitorAI
          </span>
        </div>
      )}

      {showingCreatorList ? (
        <>
          {creatorError && (
            <div className="orbit-empty-note" role="alert">
              <b>Archive unavailable</b>
              <span>{creatorError}</span>
              <button type="button" className="btn small" onClick={() => void loadCreators(true)}>Retry</button>
            </div>
          )}

          {creatorLoading ? (
            <div className="orbit-creator-search-grid" aria-hidden="true">
              {Array.from({ length: 6 }).map((_, idx) => (
                <div key={idx} className="orbit-creator-search-card">
                  <div className="orbit-creator-search-head">
                    <span className="orbit-skel-bar" style={{ width: 40, height: 40, borderRadius: 7 }} />
                    <div className="orbit-creator-search-meta" style={{ flex: 1 }}>
                      <span className="orbit-skel-bar" style={{ width: '48%', height: 12 }} />
                      <span className="orbit-skel-bar" style={{ width: '36%', height: 10, marginTop: 4 }} />
                    </div>
                    <span className="orbit-skel-bar" style={{ width: 52, height: 26, borderRadius: 6 }} />
                  </div>
                  <div className="orbit-creator-search-previews">
                    <span className="orbit-skel-bar orbit-creator-preview-tile" />
                    <span className="orbit-skel-bar orbit-creator-preview-tile" />
                    <span className="orbit-skel-bar orbit-creator-preview-tile" />
                  </div>
                </div>
              ))}
            </div>
          ) : creatorRows.length === 0 && !creatorError ? (
            <div className="orbit-empty-note">
              <b>No creators found</b>
              <span>{query.trim() ? `No archived creators matched "${query.trim()}".` : 'Try another creator name.'}</span>
            </div>
          ) : (
            <>
              <div className="orbit-creator-search-grid">
                {creatorRows.map((cr) => {
                  const initial = (cr.userName || '?').slice(0, 1).toUpperCase()
                  const previews = creatorPreviews[cr.creatorId] || []
                  const openProfile = () => onOpenCreator(cr.creatorId)
                  return (
                    <div key={cr.creatorId} className="orbit-creator-search-card">
                      <div className="orbit-creator-search-head">
                        <button
                          type="button"
                          className="orbit-creator-search-id"
                          onClick={openProfile}
                        >
                          {cr.avatar ? (
                            <img
                              className="orbit-creator-search-avatar"
                              src={cr.avatar}
                              alt=""
                              onError={(e) => {
                                e.currentTarget.style.display = 'none'
                              }}
                            />
                          ) : (
                            <span className="orbit-creator-search-avatar">{initial}</span>
                          )}
                          <div className="orbit-creator-search-meta">
                            <div className="orbit-creator-search-name">
                              <span>@{cr.userName}</span>
                            </div>
                            {cr.formerName && (
                              <div style={{ font: '10.5px var(--mono)', color: 'var(--faint)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                formerly @{cr.formerName}
                              </div>
                            )}
                            <div className="orbit-creator-search-stats">
                              {compactCount(cr.followersCount)} followers · {cr.charCount} {cr.charCount === 1 ? 'bot' : 'bots'}
                            </div>
                          </div>
                        </button>
                        <button type="button" className="btn small quiet" onClick={openProfile}>
                          View
                        </button>
                      </div>
                      <div className="orbit-creator-search-previews">
                        {[0, 1, 2].map((slotIdx) => {
                          const bot = previews[slotIdx]
                          if (!bot) {
                            return <div key={slotIdx} className="orbit-creator-preview-tile empty" aria-hidden="true" />
                          }
                          return (
                            <button
                              key={bot.id}
                              type="button"
                              className="orbit-creator-preview-tile"
                              title={bot.name || 'Open archived character'}
                              onClick={() => onOpenCard(toOrbitCard(bot))}
                            >
                              {bot.avatar && <img src={bot.avatar} alt={bot.name || ''} loading="lazy" />}
                              {bot.chats > 0 && (
                                <span className="orbit-creator-preview-count">{compactCount(bot.chats)}</span>
                              )}
                              {bot.name && <span className="orbit-creator-preview-title">{bot.name}</span>}
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  )
                })}
              </div>
              {(creatorOffset > 0 || creatorHasMore) && (
                <div className="orbit-arch-pager">
                  <button
                    type="button"
                    className="btn small quiet"
                    disabled={creatorOffset === 0}
                    onClick={() => setCreatorOffset((o) => Math.max(0, o - CREATOR_PAGE_SIZE))}
                  >
                    Previous
                  </button>
                  <span className="orbit-arch-page-lbl">Page {creatorPageNum}</span>
                  <button
                    type="button"
                    className="btn small quiet"
                    disabled={!creatorHasMore}
                    onClick={() => setCreatorOffset((o) => o + CREATOR_PAGE_SIZE)}
                  >
                    Next
                  </button>
                </div>
              )}
            </>
          )}
        </>
      ) : (
        <>
          {error && (
            <div className="orbit-empty-note" role="alert">
              <b>Archive unavailable</b>
              <span>{error}</span>
              <button type="button" className="btn small" onClick={() => void load(true)}>Retry</button>
            </div>
          )}

          {loading ? (
            <OrbitCardSkeletonGrid count={12} />
          ) : cards.length === 0 && !error ? (
            <div className="orbit-empty-note">
              <b>No archived bots found</b>
              <span>
                {query.trim()
                  ? `No matches for "${query.trim()}" in Datacat archive.`
                  : 'Try refreshing or changing filters.'}
              </span>
            </div>
          ) : (
            <div className="orbit-grid">
              {cards.map(({ item, card }) => (
                <OrbitCardTile
                  key={card.id}
                  card={card}
                  saved={savedIds.has(card.id.toLowerCase())}
                  topLeftSlot={
                    <span className="orbit-arch-badge">
                      {item.ultraRecovered ? 'RECOVERED' : 'ARCHIVE'}
                    </span>
                  }
                  onOpenBot={onOpenCard}
                  onOpenCreator={onOpenCreator}
                  onToggleSave={onToggleSave}
                />
              ))}
            </div>
          )}

          {!loading && (offset > 0 || hasMore) && (
            <div className="orbit-arch-pager">
              <button
                type="button"
                className="btn small quiet"
                disabled={offset === 0}
                onClick={() => setOffset((o) => Math.max(0, o - PAGE_SIZE))}
              >
                Previous
              </button>
              <span className="orbit-arch-page-lbl">Page {pageNum}</span>
              <button
                type="button"
                className="btn small quiet"
                disabled={!hasMore}
                onClick={() => setOffset((o) => o + PAGE_SIZE)}
              >
                Next
              </button>
            </div>
          )}
        </>
      )}
    </div>
  )
}
