import { useEffect, useMemo, useRef, useState } from 'react'
import type { OrbitCard, OrbitCreator, OrbitCreatorProfileResult, OrbitExclusiveCover } from '../../../shared/orbit'
import { desk } from '../../lib/desk'
import {
  buildCreatorProfileSrcDoc,
  hasCustomProfileHtml,
  parseCreatorProfileHtml,
} from './creatorProfileHtml'
import { OrbitCardSkeletonGrid, OrbitCardTile } from './OrbitCardTile'
import { GRID_PAGE_SIZE, OrbitPagination, scrollOrbitToTop } from './OrbitPagination'
import { compactCount, sanitizeOrbitBio } from './utils'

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
  const [sort, setSort] = useState<'latest' | 'popular'>('latest')
  const [filter, setFilter] = useState('')
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [retrySeq, setRetrySeq] = useState(0)
  const [blocked, setBlocked] = useState(false)
  const [blockBusy, setBlockBusy] = useState(false)
  const [frameHeight, setFrameHeight] = useState(520)
  const iframeRef = useRef<HTMLIFrameElement>(null)

  useEffect(() => {
    let alive = true
    setLoading(true)
    setLoadError('')
    setCreator(null)
    setBots([])
    setSort('latest')
    setFilter('')
    setPage(1)
    setBlocked(false)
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

  // Reset height when switching creators or profiles so stale tall frames don't linger
  useEffect(() => {
    if (!useCustom || !srcDoc) return
    setFrameHeight(520)
  }, [useCustom, srcDoc])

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

  useEffect(() => {
    setPage(1)
  }, [creatorId, sort, filter])

  const shownBots = bots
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

  if (!creator) {
    return (
      <div className="orbit-detail-shell">
        <div className="orbit-empty">
          <b>{loadError ? 'Could not load creator' : 'Creator not found'}</b>
          {loadError && <span className="quiet" style={{ fontSize: 12.5 }}>{loadError}</span>}
          {loadError && (
            <button type="button" className="btn small quiet" style={{ marginTop: 8 }} onClick={() => setRetrySeq((n) => n + 1)}>
              Retry
            </button>
          )}
        </div>
      </div>
    )
  }

  const botsSection = (
    <div className={`orbit-creator-bots-section${useCustom ? ' after-custom' : ''}`}>
      <div className="orbit-toolbar">
        <div className="seg">
          <button type="button" className={sort === 'latest' ? 'on' : ''} onClick={() => setSort('latest')}>Latest</button>
          <button type="button" className={sort === 'popular' ? 'on' : ''} onClick={() => setSort('popular')}>Popular</button>
        </div>
        <div className="orbit-toolbar-end">
          <input
            className="orbit-input orbit-creator-filter-input"
            placeholder="Filter creator's bots…"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
        </div>
      </div>

      {shownBots.length === 0 ? (
        <div className="orbit-empty"><span>No characters match this filter.</span></div>
      ) : (
        <>
          <div className="orbit-grid">
            {pagedBots.map((b) => (
              <OrbitCardTile
                key={b.id}
                card={b}
                saved={savedIds.has(b.id.toLowerCase())}
                exclusiveCoverUrl={showExclusiveCovers ? exclusiveCovers?.[b.id.toLowerCase()]?.url : undefined}
                onOpenBot={onOpenBot}
                onOpenCreator={() => {}}
                onToggleSave={onToggleSave}
                onDownloadPng={onDownloadPng}
              />
            ))}
          </div>
          <OrbitPagination
            page={safePage}
            totalPages={totalPages}
            totalItems={shownBots.length}
            pageSize={GRID_PAGE_SIZE}
            onChange={goToPage}
          />
        </>
      )}
    </div>
  )

  if (useCustom) {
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
        {creator.avatar && (
          <img className="orbit-creator-avatar" src={creator.avatar} alt={creator.displayName} onError={(e) => { e.currentTarget.style.display = 'none' }} />
        )}
        <div className="grow" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div className="row" style={{ flexWrap: 'wrap' }}>
            <h2 style={{ font: '500 22px/1.2 var(--serif)' }}>{creator.displayName || creator.username}</h2>
            <span style={{ font: '11.5px var(--mono)', color: 'var(--faint)' }}>
              {compactCount(creator.followers)} followers · {Math.max(creator.totalBots, bots.length)} bots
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
      </div>

      {botsSection}
    </div>
  )
}
