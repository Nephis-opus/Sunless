import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type {
  DatacatArchiveItem,
  DatacatArchiveResult,
  DatacatCreatorInfoResult,
  OrbitCard,
  OrbitCreator,
  OrbitCreatorProfileResult,
  OrbitExclusiveCover,
} from '../../../shared/orbit'
import { desk } from '../../lib/desk'
import {
  buildCreatorProfileSrcDoc,
  hasCustomProfileHtml,
  parseCreatorProfileHtml,
} from './creatorProfileHtml'
import { OrbitCardSkeletonGrid, OrbitCardTile } from './OrbitCardTile'
import { GRID_PAGE_SIZE, OrbitPagination, scrollOrbitToTop } from './OrbitPagination'
import { compactCount, sanitizeOrbitBio } from './utils'

function archiveItemToCard(item: DatacatArchiveItem): OrbitCard {
  return {
    id: item.id,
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

export function OrbitCreatorView({
  creatorId,
  savedIds,
  following,
  refreshSeq = 0,
  customMode = true,
  onHasCustomChange,
  onOpenBot,
  onOpenBotId,
  onOpenCreator,
  onToggleSave,
  onDownloadPng,
  onToggleFollow,
  exclusiveCovers,
  showExclusiveCovers = true,
  onRequestCovers,
  say,
}: {
  creatorId: string
  savedIds: Set<string>
  following: boolean
  refreshSeq?: number
  customMode?: boolean
  exclusiveCovers?: Record<string, OrbitExclusiveCover>
  showExclusiveCovers?: boolean
  onRequestCovers?: (ids: string[]) => void
  onHasCustomChange?: (hasCustom: boolean) => void
  onOpenBot: (bot: OrbitCard) => void
  onOpenBotId?: (botId: string) => void
  onOpenCreator?: (creatorId: string) => void
  onToggleSave: (bot: OrbitCard) => void
  onDownloadPng?: (bot: OrbitCard) => void
  onToggleFollow: (creatorId: string, creator?: OrbitCreator) => void
  say?: (text: string) => void
}) {
  const [creator, setCreator] = useState<OrbitCreator | null>(null)
  const [bots, setBots] = useState<OrbitCard[]>([])
  const [botTab, setBotTab] = useState<'live' | 'deleted'>('live')
  const [sort, setSort] = useState<'latest' | 'popular'>('popular')
  const [filter, setFilter] = useState('')
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [retrySeq, setRetrySeq] = useState(0)
  const [blocked, setBlocked] = useState(false)
  const [blockBusy, setBlockBusy] = useState(false)
  const [frameHeight, setFrameHeight] = useState(520)
  const [archInfo, setArchInfo] = useState<DatacatCreatorInfoResult | null>(null)
  const [archItems, setArchItems] = useState<DatacatArchiveItem[]>([])
  const [archLoaded, setArchLoaded] = useState(false)
  const [archLoading, setArchLoading] = useState(false)
  const [archError, setArchError] = useState('')
  const [archOffset, setArchOffset] = useState(0)
  const [archHasMore, setArchHasMore] = useState(false)
  const iframeRef = useRef<HTMLIFrameElement>(null)
  const archSeqRef = useRef(0)

  useEffect(() => {
    let alive = true
    archSeqRef.current += 1
    setLoading(true)
    setLoadError('')
    setCreator(null)
    setBots([])
    setBotTab('live')
    setSort('popular')
    setFilter('')
    setPage(1)
    setBlocked(false)
    setArchInfo(null)
    setArchItems([])
    setArchLoaded(false)
    setArchLoading(false)
    setArchError('')
    setArchOffset(0)
    setArchHasMore(false)
    ;(desk
      .call('orbit:archive:creatorInfo', creatorId) as Promise<DatacatCreatorInfoResult | null>)
      .then((info) => {
        if (alive && info?.ok) setArchInfo(info)
      })
      .catch(() => {})
    ;(desk
      .call('orbit:creator', creatorId) as Promise<OrbitCreatorProfileResult | null>)
      .then((res) => {
        if (!alive) return
        if (!res) {
          setLoadError('Creator could not be loaded.')
          return
        }
        setCreator(res.creator)
        setBots(res.bots)
        if (res.bots.length > 0) onRequestCovers?.(res.bots.map((b) => b.id))
      })
      .catch((e) => {
        if (!alive) return
        setLoadError(e instanceof Error ? e.message : 'Could not load creator profile.')
      })
      .finally(() => { if (alive) setLoading(false) })
    void (desk
      .call('orbit:block:status', creatorId) as Promise<{ ok: boolean; blocked: boolean }>)
      .then((st) => {
        if (alive && st?.ok) setBlocked(Boolean(st.blocked))
      })
      .catch(() => {})
    return () => { alive = false }
  }, [creatorId, refreshSeq, retrySeq])

  const handleToggleBlock = async () => {
    if (blockBusy || !creatorId) return
    setBlockBusy(true)
    const nextWant = !blocked
    try {
      const res = (await desk.call('orbit:block:set', creatorId, nextWant)) as {
        ok: boolean
        blocked: boolean
        error?: string
      }
      if (res?.ok) {
        setBlocked(Boolean(res.blocked))
        say?.(res.blocked ? 'Creator has been blocked' : 'Creator has been unblocked')
      } else {
        say?.(res?.error || 'Failed to update block status')
      }
    } catch (e) {
      say?.(e instanceof Error ? e.message : 'Failed to update block status')
    } finally {
      setBlockBusy(false)
    }
  }

  const parsedProfile = useMemo(
    () => parseCreatorProfileHtml(creator?.bio),
    [creator?.bio],
  )
  const hasCustom = Boolean(creator && hasCustomProfileHtml(creator.bio) && parsedProfile.isCustom)

  useEffect(() => {
    onHasCustomChange?.(hasCustom)
  }, [hasCustom, onHasCustomChange])

  useEffect(() => {
    return () => {
      onHasCustomChange?.(false)
    }
  }, [onHasCustomChange])

  const useCustom = hasCustom && customMode

  // Custom iframe only renders the creator's top profile HTML/CSS; Follow/Block/Sort/Filter/Bots never reload it
  const initialFollowingRef = useRef(following)
  const initialBlockedRef = useRef(blocked)
  useEffect(() => {
    initialFollowingRef.current = following
    initialBlockedRef.current = blocked
  }, [creatorId, parsedProfile.css, parsedProfile.html])

  const measureViewportHeight = () => {
    const scroller = iframeRef.current?.closest('.pagebody') as HTMLElement | null
    const raw = scroller?.clientHeight || Math.max(420, window.innerHeight - 76)
    return Math.max(360, Math.min(2400, Math.round(raw)))
  }

  const srcDoc = useMemo(() => {
    if (!useCustom || !creator) return ''
    return buildCreatorProfileSrcDoc({
      creator,
      following: initialFollowingRef.current,
      blocked: initialBlockedRef.current,
      parsed: parsedProfile,
      viewportHeight: measureViewportHeight(),
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [useCustom, creator?.id, creator?.displayName, creator?.username, creator?.avatar, creator?.followers, creator?.style, parsedProfile])

  // Keep --orbit-vh inside the iframe synced to the real visible viewport height on window resize
  useEffect(() => {
    if (!useCustom) return
    const syncVh = () => {
      const win = iframeRef.current?.contentWindow
      if (!win) return
      win.postMessage({ type: 'orbit:profile:viewport', vh: measureViewportHeight() }, '*')
    }
    window.addEventListener('resize', syncVh)
    const t = window.setTimeout(syncVh, 100)
    return () => {
      window.removeEventListener('resize', syncVh)
      window.clearTimeout(t)
    }
  }, [useCustom, srcDoc])

  // Reset height only when switching to a different creator (not when live metadata refreshes the same profile)
  const lastHeightCreatorRef = useRef<string>('')
  useEffect(() => {
    if (!useCustom || !srcDoc) return
    if (lastHeightCreatorRef.current !== creatorId) {
      lastHeightCreatorRef.current = creatorId
      setFrameHeight(520)
    }
  }, [useCustom, srcDoc, creatorId])

  // Sync Follow & Block button state into the live iframe without reloading it
  useEffect(() => {
    if (!useCustom || !iframeRef.current?.contentWindow) return
    iframeRef.current.contentWindow.postMessage(
      { type: 'orbit:profile:set-following', following },
      '*',
    )
  }, [useCustom, following])

  useEffect(() => {
    if (!useCustom || !iframeRef.current?.contentWindow) return
    iframeRef.current.contentWindow.postMessage(
      { type: 'orbit:profile:set-blocked', blocked },
      '*',
    )
  }, [useCustom, blocked])

  // Handle safe postMessage navigation/actions/height strictly from our own iframe
  useEffect(() => {
    if (!useCustom) return
    const onMessage = (ev: MessageEvent) => {
      if (ev.source !== iframeRef.current?.contentWindow) return
      const data = ev.data as { type?: string; botId?: string; creatorId?: string; url?: string; height?: number } | null
      if (!data || typeof data !== 'object') return
      if (data.type === 'orbit:profile:height' && typeof data.height === 'number' && Number.isFinite(data.height)) {
        const nextH = Math.max(240, Math.min(20000, Math.ceil(data.height)))
        setFrameHeight((prev) => (Math.abs(nextH - prev) >= 2 ? nextH : prev))
      } else if (data.type === 'orbit:profile:open-bot' && typeof data.botId === 'string') {
        const hit = bots.find((b) => b.id === data.botId)
        if (hit) onOpenBot(hit)
        else onOpenBotId?.(data.botId)
      } else if (data.type === 'orbit:profile:open-creator' && typeof data.creatorId === 'string') {
        if (data.creatorId !== creatorId) onOpenCreator?.(data.creatorId)
      } else if (data.type === 'orbit:profile:toggle-follow' && creator) {
        onToggleFollow(creator.id, creator)
      } else if (data.type === 'orbit:profile:toggle-block') {
        void handleToggleBlock()
      } else if (data.type === 'orbit:profile:open-url' && typeof data.url === 'string') {
        if (/^https?:\/\//i.test(data.url)) {
          window.open(data.url, '_blank', 'noopener,noreferrer')
        }
      } else if (data.type === 'orbit:profile:copy-url' && typeof data.url === 'string') {
        void navigator.clipboard?.writeText(data.url).catch(() => {})
        say?.('Profile link copied')
      }
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [useCustom, bots, creator, creatorId, blocked, blockBusy, onOpenBot, onOpenBotId, onOpenCreator, onToggleFollow, say])

  const loadCreatorArchive = useCallback(async (startOffset: number, reset = false) => {
    const seq = ++archSeqRef.current
    setArchLoading(true)
    setArchError('')
    try {
      const acc: DatacatArchiveItem[] = []
      const seen = new Set<string>(reset ? [] : archItems.map((i) => i.rawId))
      let curOffset = startOffset
      let more = false
      const maxPages = reset ? 5 : 3
      for (let i = 0; i < maxPages; i++) {
        const res = (await desk.call('orbit:archive:byCreator', {
          creatorId,
          limit: 48,
          offset: curOffset,
          sortBy: 'chat_count',
          availability: 'all',
        })) as DatacatArchiveResult
        if (seq !== archSeqRef.current) return
        if (!res?.ok) {
          if (i === 0) {
            setArchError(res?.error || 'Could not load archived bots.')
            if (reset) setArchItems([])
            setArchHasMore(false)
            return
          }
          more = false
          break
        }
        const incoming = Array.isArray(res.items) ? res.items : []
        for (const item of incoming) {
          if (!seen.has(item.rawId)) {
            seen.add(item.rawId)
            acc.push(item)
          }
        }
        curOffset += incoming.length
        more = Boolean(res.hasMore && incoming.length > 0)
        if (!more) break
      }
      if (seq !== archSeqRef.current) return
      setArchItems((prev) => (reset ? acc : [...prev, ...acc]))
      setArchOffset(curOffset)
      setArchHasMore(more)
      setArchLoaded(true)
    } catch (e) {
      if (seq !== archSeqRef.current) return
      setArchError(e instanceof Error ? e.message : 'Could not load archived bots.')
      setArchHasMore(false)
    } finally {
      if (seq === archSeqRef.current) setArchLoading(false)
    }
  }, [creatorId, archItems])

  useEffect(() => {
    if (botTab === 'deleted' && !archLoaded && !archLoading && !archError) {
      void loadCreatorArchive(0, true)
    }
  }, [botTab, archLoaded, archLoading, archError, loadCreatorArchive])

  useEffect(() => {
    setPage(1)
  }, [creatorId, botTab, sort, filter])

  const liveBotIds = useMemo(() => new Set(bots.map((b) => b.id.toLowerCase())), [bots])
  const deletedItems = useMemo(
    () => archItems.filter((item) => !liveBotIds.has(item.rawId.toLowerCase())),
    [archItems, liveBotIds],
  )
  const deletedMetaById = useMemo(() => {
    const m = new Map<string, DatacatArchiveItem>()
    for (const item of deletedItems) m.set(item.id.toLowerCase(), item)
    return m
  }, [deletedItems])

  const activeList = useMemo(
    () => (botTab === 'deleted' ? deletedItems.map(archiveItemToCard) : bots),
    [botTab, deletedItems, bots],
  )
  const shownBots = activeList
    .filter((b) => !filter.trim() || b.name.toLowerCase().includes(filter.trim().toLowerCase()))
    .sort((a, b) => (sort === 'popular' ? b.chats - a.chats : String(b.createdAt).localeCompare(String(a.createdAt))))
  const totalPages = Math.max(1, Math.ceil(shownBots.length / GRID_PAGE_SIZE))
  const safePage = Math.min(page, totalPages)
  const pagedBots = shownBots.slice((safePage - 1) * GRID_PAGE_SIZE, safePage * GRID_PAGE_SIZE)

  const goToPage = (nextPage: number) => {
    const clamped = Math.max(1, Math.min(nextPage, totalPages))
    if (clamped === safePage) return
    scrollOrbitToTop()
    setPage(clamped)
  }

  if (loading && !creator) {
    return (
      <div className="orbit-detail-shell" aria-busy="true" aria-label="Loading creator profile">
        <div className="orbit-creator-header orbit-creator-skel-header" aria-hidden="true">
          <span className="orbit-skel-circle orbit-creator-skel-ava" />
          <div className="grow orbit-creator-skel-meta">
            <span className="orbit-skel-bar orbit-creator-skel-name" />
            <span className="orbit-skel-bar orbit-creator-skel-line" />
            <span className="orbit-skel-bar orbit-creator-skel-line short" />
          </div>
          <div className="orbit-creator-skel-actions">
            <span className="orbit-skel-bar orbit-creator-skel-btn" />
          </div>
        </div>
        <OrbitCardSkeletonGrid count={GRID_PAGE_SIZE} />
      </div>
    )
  }

  if (!creator && botTab !== 'deleted') {
    return (
      <div className="orbit-detail-shell">
        <div className="orbit-empty">
          <b>{loadError ? 'Could not load creator' : 'Creator not found'}</b>
          {loadError && <span className="quiet" style={{ fontSize: 12.5 }}>{loadError}</span>}
          <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
            {loadError && (
              <button type="button" className="btn small quiet" onClick={() => setRetrySeq((n) => n + 1)}>
                Retry
              </button>
            )}
            <button type="button" className="btn small" onClick={() => setBotTab('deleted')}>
              View Archived Bots
            </button>
          </div>
        </div>
      </div>
    )
  }

  const botsSection = (
    <div className={`orbit-creator-bots-section${useCustom ? ' after-custom' : ''}`}>
      <div className="orbit-toolbar">
        <div className="seg" role="tablist" aria-label="Creator bots">
          <button type="button" role="tab" aria-selected={botTab === 'live'} className={botTab === 'live' ? 'on' : ''} onClick={() => setBotTab('live')}>
            Live{creator ? ` (${bots.length})` : ''}
          </button>
          <button type="button" role="tab" aria-selected={botTab === 'deleted'} className={botTab === 'deleted' ? 'on' : ''} onClick={() => setBotTab('deleted')}>
            Archive{archLoaded ? ` (${deletedItems.length})` : archInfo?.charCount ? ` (${archInfo.charCount})` : ''}
          </button>
        </div>
        <div className="seg">
          <button type="button" className={sort === 'latest' ? 'on' : ''} onClick={() => setSort('latest')}>Latest</button>
          <button type="button" className={sort === 'popular' ? 'on' : ''} onClick={() => setSort('popular')}>Popular</button>
        </div>
        <div className="orbit-toolbar-end">
          <input
            className="orbit-input orbit-creator-filter-input"
            placeholder={botTab === 'deleted' ? 'Filter archived bots…' : "Filter creator's bots…"}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
        </div>
      </div>

      {botTab === 'deleted' && archError && (
        <div className="orbit-empty-note" role="alert">
          <b>Archive unavailable</b>
          <span>{archError}</span>
          <button type="button" className="btn small" onClick={() => void loadCreatorArchive(0, true)}>Retry</button>
        </div>
      )}

      {botTab === 'deleted' && archLoading && archItems.length === 0 ? (
        <OrbitCardSkeletonGrid count={GRID_PAGE_SIZE} />
      ) : shownBots.length === 0 && !(botTab === 'deleted' && archError) ? (
        <div className="orbit-empty">
          <span>
            {botTab === 'deleted'
              ? filter.trim()
                ? 'No archived bots match this filter.'
                : 'No archived bots found in Datacat for this creator.'
              : 'No characters match this filter.'}
          </span>
          {botTab === 'deleted' && archHasMore && (
            <button
              type="button"
              className="btn small quiet"
              style={{ marginTop: 8 }}
              disabled={archLoading}
              onClick={() => void loadCreatorArchive(archOffset, false)}
            >
              {archLoading ? 'Scanning…' : 'Scan more archive pages'}
            </button>
          )}
        </div>
      ) : (
        <>
          <div className="orbit-grid">
            {pagedBots.map((b) => {
              const archMeta = botTab === 'deleted' ? deletedMetaById.get(b.id.toLowerCase()) : undefined
              return (
                <OrbitCardTile
                  key={b.id}
                  card={b}
                  saved={savedIds.has(b.id.toLowerCase())}
                  exclusiveCoverUrl={botTab === 'live' && showExclusiveCovers ? exclusiveCovers?.[b.id.toLowerCase()]?.url : undefined}
                  topLeftSlot={
                    archMeta ? (
                      <span className="orbit-arch-badge">
                        {archMeta.ultraRecovered ? 'RECOVERED' : 'ARCHIVE'}
                      </span>
                    ) : undefined
                  }
                  onOpenBot={onOpenBot}
                  onOpenCreator={() => {}}
                  onToggleSave={onToggleSave}
                  onDownloadPng={botTab === 'live' ? onDownloadPng : undefined}
                />
              )
            })}
          </div>
          <OrbitPagination
            page={safePage}
            totalPages={totalPages}
            totalItems={shownBots.length}
            pageSize={GRID_PAGE_SIZE}
            onChange={goToPage}
          />
          {botTab === 'deleted' && archHasMore && (
            <div className="orbit-arch-pager">
              <button
                type="button"
                className="btn small quiet"
                disabled={archLoading}
                onClick={() => void loadCreatorArchive(archOffset, false)}
              >
                {archLoading ? 'Loading…' : 'Load more archived'}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  )

  if (useCustom && creator) {
    return (
      <div className="orbit-creator-hybrid">
        {srcDoc && (
          <iframe
            ref={iframeRef}
            className="orbit-creator-custom-frame"
            style={{ height: frameHeight }}
            title={`${creator.displayName || creator.username} profile`}
            sandbox="allow-scripts allow-popups"
            srcDoc={srcDoc}
          />
        )}
        {botsSection}
      </div>
    )
  }

  return (
    <div className="orbit-detail-shell">
      <div className="orbit-creator-header">
        {creator ? (
          (() => {
            const avatarUrl = creator.avatar || archInfo?.avatar || ''
            const displayFollowers = creator.followers > 0 ? creator.followers : (archInfo?.followersCount ?? 0)
            const displayBots = Math.max(creator.totalBots, bots.length, archInfo?.charCount ?? 0)
            const displayChats = archInfo?.totalChats || bots.reduce((s, b) => s + (b.chats || 0), 0)
            const displayMsgs = archInfo?.totalMessages || bots.reduce((s, b) => s + (b.messages || 0), 0)
            return (
              <>
                {avatarUrl && (
                  <img className="orbit-creator-avatar" src={avatarUrl} alt={creator.displayName} onError={(e) => { e.currentTarget.style.display = 'none' }} />
                )}
                <div className="grow" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div className="row" style={{ flexWrap: 'wrap' }}>
                    <h2 style={{ font: '500 22px/1.2 var(--serif)' }}>{creator.displayName || creator.username}</h2>
                    <span style={{ font: '11.5px var(--mono)', fontVariantNumeric: 'tabular-nums', color: 'var(--faint)' }}>
                      {compactCount(displayFollowers)} followers · {displayBots} bots
                      {displayChats > 0 ? ` · ${compactCount(displayChats)} chats` : ''}
                      {displayMsgs > 0 ? ` · ${compactCount(displayMsgs)} msgs` : ''}
                    </span>
                  </div>
                  {creator.bio && (
                    <p className="orbit-prose" style={{ fontSize: 12.5, color: 'var(--dim)', maxHeight: 120, overflow: 'auto' }}>
                      {sanitizeOrbitBio(creator.bio)}
                    </p>
                  )}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <button
                    type="button"
                    className={`btn${following ? ' chosen' : ''}`}
                    onClick={() => onToggleFollow(creator.id, creator)}
                  >
                    {following ? 'Following' : 'Follow'}
                  </button>
                  <button
                    type="button"
                    className="btn quiet"
                    disabled={blockBusy}
                    onClick={() => void handleToggleBlock()}
                  >
                    {blocked ? 'Unblock' : 'Block'}
                  </button>
                </div>
              </>
            )
          })()
        ) : (
          <>
            {archInfo?.avatar && (
              <img
                className="orbit-creator-avatar"
                src={archInfo.avatar}
                alt={archInfo.userName || 'Archived creator'}
                onError={(e) => { e.currentTarget.style.display = 'none' }}
              />
            )}
            <div className="grow" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <h2 style={{ font: '500 22px/1.2 var(--serif)' }}>
                {archInfo?.userName || archItems[0]?.creatorName || 'Archived creator'}
              </h2>
              <span style={{ font: '11.5px var(--mono)', fontVariantNumeric: 'tabular-nums', color: 'var(--faint)' }}>
                {archInfo
                  ? `${compactCount(archInfo.followersCount)} followers · ${archInfo.charCount} bots · ${compactCount(archInfo.totalChats)} chats · ${compactCount(archInfo.totalMessages)} msgs`
                  : 'Live JanitorAI profile unavailable · showing Datacat archive'}
              </span>
            </div>
          </>
        )}
      </div>

      {botsSection}
    </div>
  )
}
