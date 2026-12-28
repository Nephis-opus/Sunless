import { useCallback, useEffect, useMemo, useState } from 'react'
import type {
  DatacatArchiveItem,
  DatacatArchiveResult,
  DatacatArchiveSort,
  OrbitCard,
} from '../../../shared/orbit'
import { desk } from '../../lib/desk'
import { OrbitCardSkeletonGrid, OrbitCardTile } from './OrbitCardTile'

const PAGE_SIZE = 24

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
  query,
  refreshEpoch,
  savedIds,
  onOpenCard,
  onOpenCreator,
  onToggleSave,
}: {
  query: string
  refreshEpoch: number
  savedIds: Set<string>
  onOpenCard: (card: OrbitCard) => void
  onOpenCreator: (creatorId: string) => void
  onToggleSave: (card: OrbitCard) => void
}) {
  const [sort, setSort] = useState<DatacatArchiveSort>('fresh')
  const [hideDegraded, setHideDegraded] = useState(true)
  const [offset, setOffset] = useState(0)
  const [items, setItems] = useState<DatacatArchiveItem[]>([])
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    setOffset(0)
  }, [query, sort, hideDegraded])

  const load = useCallback(async (force = false) => {
    setLoading(true)
    setError('')
    try {
      const res = (await desk.call('orbit:archive:list', {
        limit: PAGE_SIZE,
        offset,
        sort,
        search: query.trim() || undefined,
        hideDegraded,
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
  }, [offset, sort, query, hideDegraded])

  useEffect(() => {
    void load(refreshEpoch > 0)
  }, [load, refreshEpoch])

  const cards = useMemo(() => items.map((item) => ({ item, card: toOrbitCard(item) })), [items])
  const pageNum = Math.floor(offset / PAGE_SIZE) + 1

  return (
    <div className="orbit-archive">
      <div className="orbit-archive-bar">
        <div className="seg" role="group" aria-label="Archive sort">
          {([
            ['fresh', 'Fresh'],
            ['popular', 'Popular'],
            ['rating', 'Top'],
            ['chats', 'Most Chats'],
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

        <button
          type="button"
          className={`btn small quiet orbit-arch-toggle${hideDegraded ? ' on' : ''}`}
          onClick={() => setHideDegraded((v) => !v)}
          title="Hide low-quality / degraded archive entries"
        >
          {hideDegraded ? 'Hiding degraded' : 'Showing all'}
        </button>

        <span className="orbit-arch-note">
          Isolated from JanitorAI
        </span>
      </div>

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
          <span>{query.trim() ? `No matches for "${query.trim()}" in Datacat archive.` : 'Try refreshing or changing filters.'}</span>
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
    </div>
  )
}
