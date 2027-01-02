import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  computeCharacterTokenCounts,
  MAX_EXCLUSIVE_COVER_BYTES,
  replaceMacros,
  resolveCreatorAvatarUrl,
  type OrbitCard,
  type OrbitCharacterSettingsPatch,
  type OrbitCoverCreatorInfo,
  type OrbitExclusiveCover,
  type OrbitReview,
  type OrbitReviewGifItem,
  type OrbitReviewReply,
  type OrbitScript,
} from '../../../shared/orbit'
import { desk } from '../../lib/desk'
import { Loader, Toggle } from '../../ui/bits'
import { IconBack, IconCheck, IconCopy, IconDownload, IconPlay, IconShare } from '../../ui/icons'
import { OrbitCardFallbackAscii } from './OrbitAscii'
import { OrbitCardSkeletonGrid, OrbitCardTile } from './OrbitCardTile'
import { buildStandaloneBioHtml, compactCount, formatOrbitDate, renderOrbitRichHtml, sanitizeOrbitBio } from './utils'

type DetailTab = 'bio' | 'personality' | 'greetings' | 'scenario'

const klipyClientCache = new Map<string, OrbitReviewGifItem | null>()
const klipyClientInflight = new Map<string, Promise<OrbitReviewGifItem | null>>()

function fetchKlipyGif(contentType: string, slug: string): Promise<OrbitReviewGifItem | null> {
  const key = `${contentType}:${slug}`
  if (klipyClientCache.has(key)) return Promise.resolve(klipyClientCache.get(key) ?? null)
  const existing = klipyClientInflight.get(key)
  if (existing) return existing
  const p = (desk.call('orbit:review:gif', contentType, slug) as Promise<OrbitReviewGifItem | null>)
    .then((item) => {
      const normalized = item && (item.animatedUrl || item.previewUrl || item.stillUrl) ? item : null
      if (klipyClientCache.size > 400) {
        const oldest = klipyClientCache.keys().next().value
        if (oldest) klipyClientCache.delete(oldest)
      }
      klipyClientCache.set(key, normalized)
      return normalized
    })
    .catch(() => null)
    .finally(() => {
      klipyClientInflight.delete(key)
    })
  klipyClientInflight.set(key, p)
  return p
}

function humanizeKlipySlug(slug: string): string {
  return slug.replace(/--[^-]+$/, '').replace(/[-_]+/g, ' ').trim() || 'GIF'
}

function OrbitKlipyGif({ contentType, slug }: { contentType: string; slug: string }) {
  const key = `${contentType}:${slug}`
  const [item, setItem] = useState<OrbitReviewGifItem | null | undefined>(() =>
    klipyClientCache.has(key) ? klipyClientCache.get(key) ?? null : undefined,
  )
  const [imgSrcIdx, setImgSrcIdx] = useState(0)

  useEffect(() => {
    setImgSrcIdx(0)
    if (klipyClientCache.has(key)) {
      setItem(klipyClientCache.get(key) ?? null)
      return
    }
    setItem(undefined)
    let alive = true
    void fetchKlipyGif(contentType, slug).then((res) => {
      if (alive) setItem(res)
    })
    return () => { alive = false }
  }, [key, contentType, slug])

  if (item === undefined) {
    return <span className="orbit-review-gif-skel" aria-label="Loading GIF" />
  }

  const sources = item
    ? [item.animatedUrl, item.previewUrl, item.stillUrl].filter((u): u is string => Boolean(u))
    : []
  const activeSrc = sources[imgSrcIdx]

  if (!item || !activeSrc) {
    return (
      <span className="orbit-review-gif-fallback">
        GIF · {humanizeKlipySlug(slug)}
      </span>
    )
  }

  const ratio = item.width > 0 && item.height > 0 ? `${item.width} / ${item.height}` : undefined
  return (
    <span className="orbit-review-gif-wrap" style={ratio ? { aspectRatio: ratio } : undefined}>
      <img
        className="orbit-review-gif"
        src={activeSrc}
        alt={item.title || humanizeKlipySlug(slug)}
        loading="lazy"
        onError={() => {
          if (imgSrcIdx + 1 < sources.length) setImgSrcIdx((i) => i + 1)
        }}
      />
      <span className="orbit-review-gif-badge" aria-hidden="true">KLIPY</span>
    </span>
  )
}

type ReviewPart =
  | { kind: 'text'; text: string }
  | { kind: 'klipy'; contentType: string; slug: string }
  | { kind: 'image'; url: string; alt: string }

const REVIEW_MEDIA_RE =
  /\[\[(gif|sticker|clip|meme):klipy:([a-zA-Z0-9._-]+)\]\]|!\[([^\]]*)\]\((https:\/\/[^)\s]+)\)|(https:\/\/[^\s<>"]+\.(?:gif|webp|png|jpe?g)(?:\?[^\s<>"]*)?)/gi

function parseReviewContent(raw: string): ReviewPart[] {
  const parts: ReviewPart[] = []
  let last = 0
  REVIEW_MEDIA_RE.lastIndex = 0
  let m: RegExpExecArray | null
  while ((m = REVIEW_MEDIA_RE.exec(raw)) !== null) {
    if (m.index > last) {
      parts.push({ kind: 'text', text: raw.slice(last, m.index) })
    }
    if (m[1] && m[2]) {
      parts.push({ kind: 'klipy', contentType: m[1].toLowerCase(), slug: m[2] })
    } else if (m[4]) {
      parts.push({ kind: 'image', alt: m[3] || 'image', url: m[4] })
    } else if (m[5]) {
      parts.push({ kind: 'image', alt: 'image', url: m[5] })
    }
    last = m.index + m[0].length
  }
  if (last < raw.length) {
    parts.push({ kind: 'text', text: raw.slice(last) })
  }
  return parts
}

function OrbitReviewContent({ text, fontSize }: { text: string; fontSize: number }) {
  const parts = useMemo(() => parseReviewContent(text), [text])
  const hasMedia = parts.some((p) => p.kind !== 'text')
  if (!hasMedia) {
    return <div className="orbit-prose" style={{ fontSize }}>{text}</div>
  }
  return (
    <div className="orbit-prose orbit-review-content" style={{ fontSize }}>
      {parts.map((p, idx) => {
        if (p.kind === 'text') {
          const trimmed = p.text
          if (!trimmed.trim()) return null
          return <span key={idx}>{trimmed.replace(/^\n+|\n+$/g, '')}</span>
        }
        if (p.kind === 'klipy') {
          return <OrbitKlipyGif key={`${p.contentType}:${p.slug}:${idx}`} contentType={p.contentType} slug={p.slug} />
        }
        return (
          <img
            key={`${p.url}:${idx}`}
            className="orbit-review-gif"
            src={p.url}
            alt={p.alt}
            loading="lazy"
          />
        )
      })}
    </div>
  )
}

export function OrbitBotDetail({
  botId,
  initialBot,
  savedIds,
  followingIds,
  currentUserId,
  isOwned = false,
  exclusiveCover,
  exclusiveCovers,
  showExclusiveCovers = true,
  coverCreator,
  onCoverChanged,
  onRequestCovers,
  activePersonaName,
  activePersonaPronouns,
  onBack,
  onOpenBot,
  onOpenCreator,
  onToggleSave,
  onToggleFollow,
  onDownloadPng,
  onStartChat,
  onOpenScript,
  onBotUpdated,
  say,
}: {
  botId: string
  initialBot?: OrbitCard | null
  savedIds: Set<string>
  followingIds: Set<string>
  currentUserId?: string
  isOwned?: boolean
  exclusiveCover?: OrbitExclusiveCover | null
  exclusiveCovers?: Record<string, OrbitExclusiveCover>
  showExclusiveCovers?: boolean
  coverCreator?: OrbitCoverCreatorInfo | null
  onCoverChanged?: (botId: string, cover: OrbitExclusiveCover | null) => void
  onRequestCovers?: (ids: string[]) => void
  activePersonaName: string
  activePersonaPronouns?: string
  onBack: () => void
  onOpenBot: (bot: OrbitCard) => void
  onOpenCreator: (creatorId: string) => void
  onToggleSave: (bot: OrbitCard) => void
  onToggleFollow: (creatorId: string) => void
  onDownloadPng?: (bot: OrbitCard) => void
  onStartChat: (bot: OrbitCard, greetingIdx: number) => void
  onOpenScript?: (script: OrbitScript) => void
  onBotUpdated?: (bot: OrbitCard, characters?: OrbitCard[]) => void
  say: (t: string) => void
}) {
  const [bot, setBot] = useState<OrbitCard | null>(initialBot ?? null)
  const [loading, setLoading] = useState(!initialBot)
  const [loadError, setLoadError] = useState('')
  const [retrySeq, setRetrySeq] = useState(0)
  const [imgErr, setImgErr] = useState(false)
  const [altImgErr, setAltImgErr] = useState(false)
  const [useOriginalCover, setUseOriginalCover] = useState(false)
  const [coverBusy, setCoverBusy] = useState(false)
  const coverInputRef = useRef<HTMLInputElement>(null)
  const [creatorImgErr, setCreatorImgErr] = useState(false)
  const [detailTab, setDetailTab] = useState<DetailTab>('bio')
  const [greetingIdx, setGreetingIdx] = useState(0)
  const [copiedTab, setCopiedTab] = useState(false)
  const [copiedBioHtml, setCopiedBioHtml] = useState(false)

  // Definition / Unmask / Manual import
  const [unmasking, setUnmasking] = useState(false)
  const [unmaskNote, setUnmaskNote] = useState('')
  const [editingDef, setEditingDef] = useState(false)
  const [defPersonality, setDefPersonality] = useState('')
  const [defScenario, setDefScenario] = useState('')
  const [defFirstMsg, setDefFirstMsg] = useState('')
  const [updatingSettingKey, setUpdatingSettingKey] = useState<string | null>(null)
  const [settingError, setSettingError] = useState('')
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [scriptsModalOpen, setScriptsModalOpen] = useState(false)
  const [shareOpen, setShareOpen] = useState(false)
  const shareRef = useRef<HTMLDivElement>(null)

  // Attached Scripts & Lorebooks
  const [botScripts, setBotScripts] = useState<OrbitScript[]>([])
  const [loadingBotScripts, setLoadingBotScripts] = useState(true)

  // More by Creator
  const [moreBots, setMoreBots] = useState<OrbitCard[]>([])
  const [loadingMore, setLoadingMore] = useState(true)

  // Reviews + replies
  const [revSort, setRevSort] = useState<'likes' | 'latest' | 'oldest'>('likes')
  const [revPage, setRevPage] = useState(1)
  const [reviews, setReviews] = useState<OrbitReview[]>([])
  const [revCounts, setRevCounts] = useState({ likes: 0, dislikes: 0, total: 0 })
  const [revHasMore, setRevHasMore] = useState(false)
  const [revLoading, setRevLoading] = useState(true)
  const [repliesMap, setRepliesMap] = useState<Record<string, OrbitReviewReply[]>>({})
  const [loadingReplyId, setLoadingReplyId] = useState<string | null>(null)
  const [likingIds, setLikingIds] = useState<Record<string, boolean>>({})
  const [commentDraft, setCommentDraft] = useState('')
  const [postingComment, setPostingComment] = useState(false)
  const [replyingToId, setReplyingToId] = useState<string | null>(null)
  const [replyDraft, setReplyDraft] = useState('')
  const [postingReply, setPostingReply] = useState(false)

  useEffect(() => {
    if (!shareOpen) return
    const onDown = (e: MouseEvent) => {
      if (shareRef.current && !shareRef.current.contains(e.target as Node)) setShareOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShareOpen(false)
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [shareOpen])

  const isDatacatCard = botId.toLowerCase().startsWith('datacat:') || bot?.source === 'datacat'
  const resolvedIsOwner = Boolean(!isDatacatCard && (isOwned || (currentUserId && bot?.creatorId && currentUserId === bot.creatorId)))

  useEffect(() => {
    const scroller = document.querySelector('.orbit-page')
    if (scroller) scroller.scrollTop = 0
    let alive = true
    setLoading(!initialBot)
    setDetailTab('bio')
    setGreetingIdx(0)
    setUnmaskNote('')
    setEditingDef(false)
    setImgErr(false)
    setAltImgErr(false)
    setUseOriginalCover(false)
    setCreatorImgErr(false)
    setCommentDraft('')
    setReplyingToId(null)
    setReplyDraft('')
    setSettingsOpen(false)
    setShareOpen(false)
    setSettingError('')
    setLoadError('')
    ;(desk
      .call('orbit:bot', botId) as Promise<OrbitCard | null>)
      .then((res) => {
        if (!alive) return
        if (res) {
          setBot(res)
          setDefPersonality(res.personality || '')
          setDefScenario(res.scenario || '')
          setDefFirstMsg(res.firstMessage || '')
        } else if (initialBot) {
          setBot(initialBot)
        } else {
          setLoadError('Character could not be loaded.')
        }
      })
      .catch((e) => {
        if (!alive) return
        if (initialBot) {
          setBot(initialBot)
        } else {
          setLoadError(e instanceof Error ? e.message : 'Could not load character.')
        }
      })
      .finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [botId, retrySeq])

  useEffect(() => {
    if (isDatacatCard) {
      setBotScripts([])
      setLoadingBotScripts(false)
      return
    }
    let alive = true
    setBotScripts([])
    setLoadingBotScripts(true)
    const timer = setTimeout(() => {
      ;(desk.call('orbit:bot:scripts', botId, resolvedIsOwner) as Promise<OrbitScript[]>)
        .then((rows) => {
          if (alive) setBotScripts(Array.isArray(rows) ? rows : [])
        })
        .catch(() => {
          if (alive) setBotScripts([])
        })
        .finally(() => {
          if (alive) setLoadingBotScripts(false)
        })
    }, 90)
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [botId, resolvedIsOwner])

  useEffect(() => {
    if (!settingsOpen && !scriptsModalOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSettingsOpen(false)
        setScriptsModalOpen(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [settingsOpen, scriptsModalOpen])

  useEffect(() => {
    const cid = bot?.creatorId?.trim()
    if (!cid) {
      setMoreBots([])
      setLoadingMore(false)
      return
    }
    let alive = true
    setMoreBots([])
    setLoadingMore(true)
    const timer = setTimeout(() => {
      ;(desk.call('orbit:creator:bots', cid, 1, 8, 'popular') as Promise<{ bots?: OrbitCard[] }>)
        .then((res) => {
          if (!alive) return
          const others = (res?.bots || []).filter((b) => b.id !== botId).slice(0, 4)
          setMoreBots(others)
          if (others.length > 0) onRequestCovers?.(others.map((b) => b.id))
        })
        .catch(() => { if (alive) setMoreBots([]) })
        .finally(() => { if (alive) setLoadingMore(false) })
    }, 80)
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [bot?.creatorId, botId])

  useEffect(() => {
    if (isDatacatCard) {
      setRevLoading(false)
      setReviews([])
      setRevHasMore(false)
      return
    }
    let alive = true
    setRevLoading(true)
    const timer = setTimeout(() => {
      ;(desk
        .call(
          'orbit:bot:reviews',
          botId,
          revPage,
          10,
          revSort,
        ) as Promise<{ ok: boolean; reviews: OrbitReview[]; counts: { likes: number; dislikes: number; total: number }; hasMore: boolean }>)
        .then((res) => {
          if (!alive || !res?.ok) return
          setRevCounts(res.counts)
          setRevHasMore(res.hasMore)
          setReviews((prev) => (revPage === 1 ? res.reviews : [...prev, ...res.reviews]))
        })
        .catch(() => {})
        .finally(() => { if (alive) setRevLoading(false) })
    }, revPage === 1 ? 110 : 0)
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [botId, revSort, revPage])

  const loadReplies = async (reviewId: string) => {
    if (repliesMap[reviewId]) {
      setRepliesMap((prev) => {
        const next = { ...prev }
        delete next[reviewId]
        return next
      })
      return
    }
    setLoadingReplyId(reviewId)
    try {
      const res = (await desk.call('orbit:review:replies', reviewId)) as { ok: boolean; replies: OrbitReviewReply[] }
      if (res?.ok) setRepliesMap((prev) => ({ ...prev, [reviewId]: res.replies }))
    } finally {
      setLoadingReplyId(null)
    }
  }

  const handlePostComment = async () => {
    if (!bot || postingComment) return
    const clean = commentDraft.trim()
    if (!clean) return
    setPostingComment(true)
    try {
      const res = (await desk.call('orbit:review:create', bot.id, clean)) as { ok: boolean; review?: OrbitReview; error?: string }
      if (!res?.ok || !res.review) {
        say(res?.error || 'Failed to post comment')
        return
      }
      setReviews((prev) => [res.review!, ...prev])
      setRevCounts((prev) => ({ ...prev, total: (prev.total || reviews.length) + 1 }))
      setCommentDraft('')
      say('Comment posted')
    } catch (e) {
      say(e instanceof Error ? e.message : 'Failed to post comment')
    } finally {
      setPostingComment(false)
    }
  }

  const handlePostReply = async (reviewId: string) => {
    if (!reviewId || postingReply) return
    const clean = replyDraft.trim()
    if (!clean) return
    setPostingReply(true)
    try {
      const res = (await desk.call('orbit:review:reply', reviewId, clean)) as { ok: boolean; reply?: OrbitReviewReply; error?: string }
      if (!res?.ok || !res.reply) {
        say(res?.error || 'Failed to post reply')
        return
      }
      const existingList = repliesMap[reviewId]
      let baseList = existingList
      if (!baseList) {
        const fetched = (await desk.call('orbit:review:replies', reviewId)) as { ok: boolean; replies: OrbitReviewReply[] }
        baseList = fetched?.ok ? fetched.replies : []
      }
      const deduped = baseList.some((r) => r.id === res.reply!.id) ? baseList : [...baseList, res.reply!]
      setRepliesMap((prev) => ({ ...prev, [reviewId]: deduped }))
      setReviews((prev) => prev.map((r) => (r.id === reviewId ? { ...r, commentCount: Math.max(deduped.length, r.commentCount + 1) } : r)))
      setReplyDraft('')
      setReplyingToId(null)
      say('Reply posted')
    } catch (e) {
      say(e instanceof Error ? e.message : 'Failed to post reply')
    } finally {
      setPostingReply(false)
    }
  }

  const handleToggleLike = async (kind: 'review' | 'comment', id: string, parentReviewId?: string) => {
    if (!id || likingIds[id]) return
    setLikingIds((prev) => ({ ...prev, [id]: true }))
    try {
      const res = (await desk.call('orbit:review:like', kind, id)) as { ok: boolean; liked?: boolean; error?: string }
      if (!res?.ok) {
        if (res?.error) say(res.error)
        return
      }
      const applyLike = <T extends { id: string; isLikedByUser?: boolean; likeCount: number }>(item: T): T => {
        if (item.id !== id) return item
        const nextLiked = typeof res.liked === 'boolean' ? res.liked : !item.isLikedByUser
        if (Boolean(item.isLikedByUser) === nextLiked) return item
        return {
          ...item,
          isLikedByUser: nextLiked,
          likeCount: Math.max(0, item.likeCount + (nextLiked ? 1 : -1)),
        }
      }
      if (kind === 'review') {
        setReviews((prev) => prev.map(applyLike))
      } else if (parentReviewId) {
        setRepliesMap((prev) => ({
          ...prev,
          [parentReviewId]: (prev[parentReviewId] ?? []).map(applyLike),
        }))
      }
    } catch (e) {
      say(e instanceof Error ? e.message : 'Failed to update like')
    } finally {
      setLikingIds((prev) => {
        const next = { ...prev }
        delete next[id]
        return next
      })
    }
  }

  const handleUnmask = async () => {
    if (!bot) return
    setUnmasking(true)
    try {
      if (isDatacatCard) {
        const res = (await desk.call('orbit:datacat:pullCard', bot.id, {
          namespace: bot.id.toLowerCase().startsWith('datacat:'),
          preview: {
            name: bot.name,
            creatorId: bot.creatorId,
            creatorName: bot.creatorName,
            description: bot.description,
            avatar: bot.avatar,
            totalTokens: bot.tokens,
            chats: bot.chats,
            messages: bot.messages,
            isNsfw: bot.isNsfw,
            createdAt: bot.createdAt,
          },
        })) as { ok: boolean; bot?: OrbitCard; intros?: number; error?: string }
        if (!res?.ok || !res.bot) {
          setUnmaskNote(res?.error || 'Could not pull card from Archive.')
          say(res?.error || 'Could not pull card from Archive.')
          return
        }
        setBot(res.bot)
        setDefPersonality(res.bot.personality || '')
        setDefScenario(res.bot.scenario || '')
        setDefFirstMsg(res.bot.firstMessage || '')
        const msg = `Pulled from Archive (${res.intros ?? res.bot.greetings.length} intros)`
        setUnmaskNote(msg)
        say(msg)
        return
      }
      const res = (await desk.call('orbit:bot:unmask', bot.id)) as { ok: boolean; isUnmasked: boolean; status: string; data?: OrbitCard }
      setUnmaskNote(res.status)
      if (res.data) setBot(res.data)
      if (res.isUnmasked) say(res.status || 'Character definition unlocked')
      else if (res.status) say(res.status)
    } catch (e) {
      say(e instanceof Error ? e.message : isDatacatCard ? 'Pull failed' : 'Unmask failed')
    } finally {
      setUnmasking(false)
    }
  }

  const handleImportManual = async () => {
    if (!bot) return
    try {
      const updated = (await desk.call('orbit:bot:import', bot.id, {
        personality: defPersonality,
        scenario: defScenario,
        firstMessage: defFirstMsg,
      })) as OrbitCard
      setBot(updated)
      setEditingDef(false)
      say('Definition saved to Orbit vault')
    } catch (e) {
      say(e instanceof Error ? e.message : 'Failed to save definition')
    }
  }

  const handleExport = async (kind: 'png' | 'json') => {
    if (!bot) return
    try {
      const channel = kind === 'png' ? 'orbit:bot:exportPng' : 'orbit:bot:exportJson'
      const savedPath = (await desk.call(channel, bot.id)) as string | null
      if (savedPath) say(`Exported ${kind.toUpperCase()} card`)
    } catch (e) {
      say(e instanceof Error ? e.message : 'Export failed')
    }
  }

  const richBioHtml = useMemo(() => renderOrbitRichHtml(bot?.description), [bot?.description])
  const sanitizedBio = useMemo(() => sanitizeOrbitBio(bot?.description), [bot?.description])
  const computedTokens = useMemo(() => {
    if (!bot) return { total: 0, permanent: 0 }
    const hasDef = Boolean(bot.personality || bot.scenario || bot.exampleDialogs)
    const calc = hasDef
      ? computeCharacterTokenCounts({
          personality: bot.personality || '',
          scenario: bot.scenario || '',
          example_dialogs: bot.exampleDialogs || '',
          first_messages: bot.greetings.length ? bot.greetings.map((g) => g.text) : bot.firstMessage ? [bot.firstMessage] : [],
        })
      : null
    const permanent = bot.permanentTokens || calc?.permanent_tokens || 0
    const total = bot.tokens || calc?.total_tokens || permanent
    return { total, permanent }
  }, [bot])

  if (loading && !bot) {
    return (
      <div className="orbit-detail-shell orbit-bot-detail" aria-busy="true" aria-label="Loading character">
        <div className="orbit-crumb" aria-hidden="true">
          <div className="orbit-crumb-left">
            <span className="orbit-skel-bar orbit-detail-skel-crumb" />
          </div>
          <div className="row">
            <span className="orbit-skel-bar orbit-detail-skel-btn" />
          </div>
        </div>
        <div className="orbit-detail-grid" aria-hidden="true">
          <aside className="orbit-poster-col">
            <div className="orbit-poster orbit-card-skeleton">
              <div className="orbit-skel-shimmer" />
            </div>
          </aside>
          <div className="orbit-detail-skel-body">
            <span className="orbit-skel-bar orbit-detail-skel-title" />
            <span className="orbit-skel-bar orbit-detail-skel-sub" />
            <div className="orbit-detail-skel-chips">
              <span className="orbit-skel-bar orbit-detail-skel-chip" />
              <span className="orbit-skel-bar orbit-detail-skel-chip" />
              <span className="orbit-skel-bar orbit-detail-skel-chip" />
            </div>
            <div className="orbit-detail-skel-panel">
              <span className="orbit-skel-bar line" />
              <span className="orbit-skel-bar line" />
              <span className="orbit-skel-bar line short" />
            </div>
          </div>
        </div>
      </div>
    )
  }

  if (!bot) {
    return (
      <div className="orbit-empty">
        <b>{loadError ? 'Could not load character' : 'Character not found'}</b>
        {loadError && <span className="quiet" style={{ fontSize: 12.5 }}>{loadError}</span>}
        <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
          {loadError && (
            <button type="button" className="btn small" onClick={() => setRetrySeq((n) => n + 1)}>
              Retry
            </button>
          )}
          <button type="button" className="btn quiet" onClick={onBack}><IconBack /> Back to Discover</button>
        </div>
      </div>
    )
  }

  const saved = savedIds.has(bot.id.toLowerCase())
  const isOwner = Boolean(isOwned || (currentUserId && bot.creatorId && currentUserId === bot.creatorId))
  const following = Boolean(bot.creatorId && followingIds.has(bot.creatorId))
  const hasExclusiveCover = Boolean(exclusiveCover?.url && !altImgErr)
  const showingExclusiveCover = hasExclusiveCover && showExclusiveCovers && !useOriginalCover
  const canManageCover = Boolean(coverCreator?.ok && isOwner && !isDatacatCard)

  const handleUploadCoverFile = async (file: File) => {
    if (!bot || coverBusy) return
    const mime = (file.type || '').toLowerCase()
    if (!['image/webp', 'image/png', 'image/jpeg', 'image/gif'].includes(mime)) {
      say('Only WebP, PNG, JPEG, or GIF images are allowed')
      return
    }
    if (file.size > MAX_EXCLUSIVE_COVER_BYTES) {
      say('Image must be 6 MB or smaller')
      return
    }
    setCoverBusy(true)
    try {
      const buf = new Uint8Array(await file.arrayBuffer())
      const res = (await desk.call('orbit:covers:upload', {
        botId: bot.id,
        bytes: buf,
        mimeType: mime,
      })) as { ok: boolean; cover?: OrbitExclusiveCover; error?: string }
      if (!res?.ok || !res.cover) {
        say(res?.error || 'Could not upload Orbit cover')
        return
      }
      setAltImgErr(false)
      setUseOriginalCover(false)
      onCoverChanged?.(bot.id, res.cover)
      say('Orbit exclusive cover updated')
    } catch (e) {
      say(e instanceof Error ? e.message : 'Could not upload Orbit cover')
    } finally {
      setCoverBusy(false)
    }
  }

  const handleRemoveCover = async () => {
    if (!bot || coverBusy) return
    setCoverBusy(true)
    try {
      const res = (await desk.call('orbit:covers:delete', bot.id)) as { ok: boolean; error?: string }
      if (!res?.ok) {
        say(res?.error || 'Could not remove Orbit cover')
        return
      }
      onCoverChanged?.(bot.id, null)
      say('Orbit exclusive cover removed')
    } catch (e) {
      say(e instanceof Error ? e.message : 'Could not remove Orbit cover')
    } finally {
      setCoverBusy(false)
    }
  }

  const handleToggleSetting = async (key: string, patch: OrbitCharacterSettingsPatch, label: string) => {
    if (updatingSettingKey) return
    setUpdatingSettingKey(key)
    setSettingError('')
    try {
      const res = (await desk.call('orbit:character:settings', bot.id, patch)) as {
        ok: boolean
        bot?: OrbitCard
        characters?: OrbitCard[]
        error?: string
      }
      if (!res?.ok) {
        const msg = res?.error || `Failed to update ${label}`
        setSettingError(msg)
        say(msg)
        return
      }
      if (res.bot) {
        setBot(res.bot)
        onBotUpdated?.(res.bot, res.characters)
      }
      say(`${label} updated`)
    } catch (e) {
      const msg = e instanceof Error ? e.message : `Failed to update ${label}`
      setSettingError(msg)
      say(msg)
    } finally {
      setUpdatingSettingKey(null)
    }
  }
  const creatorAvatar = resolveCreatorAvatarUrl(bot.creatorAvatar)
  const greetings = bot.greetings.length > 0
    ? bot.greetings
    : bot.firstMessage
      ? [{ title: 'Greeting 1', text: bot.firstMessage }]
      : []
  const currentGreeting = greetings[Math.min(greetingIdx, Math.max(0, greetings.length - 1))]
  const resolvedGreetingText = currentGreeting
    ? replaceMacros(currentGreeting.text || '', bot.chatName || bot.name, activePersonaName, activePersonaPronouns)
    : ''

  const panelMeta: Record<DetailTab, { heading: string; copyLabel: string; copyText: string }> = {
    bio: {
      heading: 'Creator Notes & Character Bio',
      copyLabel: 'Copy Bio',
      copyText: sanitizedBio,
    },
    personality: {
      heading: 'Character Personality & Directives',
      copyLabel: 'Copy Personality',
      copyText: [bot.personality, bot.exampleDialogs ? `[EXAMPLES]\n${bot.exampleDialogs}` : ''].filter(Boolean).join('\n\n'),
    },
    greetings: {
      heading: 'First Message & Alternate Greetings',
      copyLabel: 'Copy Greeting',
      copyText: resolvedGreetingText,
    },
    scenario: {
      heading: 'World Scenario & Context',
      copyLabel: 'Copy Scenario',
      copyText: bot.scenario || '',
    },
  }
  const activeMeta = panelMeta[detailTab]

  const copyActiveSection = () => {
    const text = activeMeta.copyText.trim()
    if (!text) return
    navigator.clipboard.writeText(text).then(() => {
      setCopiedTab(true)
      say('Copied to clipboard')
      setTimeout(() => setCopiedTab(false), 1600)
    })
  }

  const copyBioHtml = () => {
    const html = richBioHtml.trim()
    if (!html) return
    navigator.clipboard.writeText(html).then(() => {
      setCopiedBioHtml(true)
      say('Bio HTML copied')
      setTimeout(() => setCopiedBioHtml(false), 1600)
    })
  }

  const downloadBioHtml = () => {
    const html = richBioHtml.trim()
    if (!html) return
    const standalone = buildStandaloneBioHtml(bot.name, html)
    const slug = (bot.name || 'character')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 64) || 'character'
    const blob = new Blob([standalone], { type: 'text/html;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${slug}-bio.html`
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    say(`Downloaded ${slug}-bio.html`)
  }

  return (
    <div className="orbit-detail-shell orbit-bot-detail">
      <div className="orbit-crumb">
        <div className="orbit-crumb-left">
          <button type="button" className="ghostbtn" onClick={onBack}>
            <IconBack /> Back to Discover
          </button>
          {(computedTokens.total > 0 || computedTokens.permanent > 0) && (
            <span className="orbit-crumb-tokens">
              · {computedTokens.total.toLocaleString()} Total Tokens
              {computedTokens.permanent > 0 ? `, ${computedTokens.permanent.toLocaleString()} Permanent Tokens` : ''}
            </span>
          )}
        </div>
        <div className="row">
          {bot.creatorId && (
            <>
              <button type="button" className="ghostbtn mono" onClick={() => onOpenCreator(bot.creatorId)}>
                @{bot.creatorName}
              </button>
              <button
                type="button"
                className={`btn small${following ? ' chosen' : ' quiet'}`}
                onClick={() => onToggleFollow(bot.creatorId)}
              >
                {following ? 'Following' : 'Follow'}
              </button>
            </>
          )}
        </div>
      </div>

      <div className="orbit-detail-grid">
        <aside className="orbit-poster-col">
          <div className="orbit-poster">
            {(showingExclusiveCover ? exclusiveCover?.url : bot.avatar) && !(showingExclusiveCover ? altImgErr : imgErr) ? (
              <img
                src={showingExclusiveCover ? exclusiveCover!.url : bot.avatar}
                alt={bot.name}
                onError={() => {
                  if (showingExclusiveCover) setAltImgErr(true)
                  else setImgErr(true)
                }}
              />
            ) : (
              <OrbitCardFallbackAscii name={bot.name} />
            )}
            {hasExclusiveCover && showExclusiveCovers && (
              <button
                type="button"
                className={`orbit-poster-cover-toggle${showingExclusiveCover ? ' is-exclusive' : ''}`}
                title={showingExclusiveCover ? 'Showing Orbit exclusive cover — click for original' : 'Showing original JanitorAI cover — click for Orbit cover'}
                onClick={() => setUseOriginalCover((v) => !v)}
              >
                {showingExclusiveCover ? 'Orbit cover' : 'Original'}
              </button>
            )}
            <div className="orbit-card-stats-pill orbit-poster-quick-pill">
              {isOwner && (
                <>
                  <button
                    type="button"
                    className="orbit-poster-pill-btn"
                    title="Character Settings"
                    aria-label="Character Settings"
                    onClick={() => setSettingsOpen(true)}
                  >
                    <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <circle cx="12" cy="12" r="3" />
                      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
                    </svg>
                  </button>
                  <span className="orbit-poster-pill-sep" aria-hidden="true" />
                </>
              )}
              <button
                type="button"
                className={`orbit-poster-pill-btn${saved ? ' is-saved' : ''}`}
                title={saved ? 'Saved to Library' : 'Save to Library'}
                aria-label={saved ? 'Remove from Library' : 'Save to Library'}
                onClick={() => onToggleSave(bot)}
              >
                <svg viewBox="0 0 24 24" width="13" height="13" fill={saved ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" />
                </svg>
              </button>
            </div>
            <div className="orbit-card-stats-pill orbit-poster-stats">
              {(bot.tags || []).some((t) => /^musicmania\d*$/i.test(t.trim())) && (
                <span className="orbit-card-stat-item is-music" title="Music Mania Track">
                  ♪
                </span>
              )}
              <span className="orbit-card-stat-item" title="Total Chats">
                <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                  <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
                </svg>
                <span>{compactCount(bot.chats || (bot.messages > 100 ? Math.round(bot.messages / 18) : bot.messages))}</span>
              </span>
              <span className="orbit-card-stat-item" title="Total Messages">
                <svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                  <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
                  <line x1="8" y1="9" x2="16" y2="9" />
                  <line x1="8" y1="13" x2="14" y2="13" />
                </svg>
                <span>{compactCount(bot.messages || (bot.chats > 0 ? bot.chats * 18 : 0))}</span>
              </span>
            </div>
          </div>

          <div className="orbit-action-stack">
            {isDatacatCard && !bot.personality?.trim() && !bot.firstMessage?.trim() ? (
              <button type="button" className="btn big" disabled={unmasking} onClick={handleUnmask}>
                {unmasking ? <><Loader size={13} /> Pulling…</> : 'Pull from Archive'}
              </button>
            ) : (
              <button type="button" className="btn big" onClick={() => onStartChat(bot, greetingIdx)}>
                <IconPlay /> Start RP Chat
              </button>
            )}

            <div className="orbit-action-pair">
              <button type="button" className="btn quiet small" onClick={() => handleExport('png')}>
                <IconDownload /> ST PNG
              </button>
              <button type="button" className="btn quiet small" disabled={unmasking} onClick={handleUnmask}>
                {unmasking ? <Loader size={12} /> : isDatacatCard ? (bot.personality?.trim() ? 'Re-pull' : 'Pull Card') : 'Unmask'}
              </button>
            </div>
            <div ref={shareRef} style={{ position: 'relative', width: '100%' }}>
              <button
                type="button"
                className="btn quiet small"
                style={{ width: '100%', justifyContent: 'center' }}
                aria-haspopup="menu"
                aria-expanded={shareOpen}
                onClick={() => setShareOpen((v) => !v)}
              >
                <IconShare /> Share
              </button>
              {shareOpen && (() => {
                const rawCharId = bot.id.replace(/^datacat:/i, '').trim()
                const janitorUrl = `https://janitorai.com/characters/${encodeURIComponent(rawCharId)}`
                const sunlessUrl = `sunless://bot/${encodeURIComponent(bot.id)}`
                const copyShare = (url: string, label: string) => {
                  setShareOpen(false)
                  void navigator.clipboard?.writeText(url).then(
                    () => say(`${label} copied`),
                    () => say('Could not copy link'),
                  )
                }
                return (
                  <div
                    className="my-chats-select-menu"
                    role="menu"
                    style={{ left: 0, right: 0, top: 'calc(100% + 6px)', zIndex: 40 }}
                  >
                    <button
                      type="button"
                      className="my-chats-select-opt"
                      role="menuitem"
                      onClick={() => copyShare(janitorUrl, 'JanitorAI link')}
                    >
                      <span>Copy JanitorAI link</span>
                    </button>
                    <button
                      type="button"
                      className="my-chats-select-opt"
                      role="menuitem"
                      onClick={() => copyShare(sunlessUrl, 'Sunless link')}
                    >
                      <span>Copy Sunless link</span>
                    </button>
                    <button
                      type="button"
                      className="my-chats-select-opt"
                      role="menuitem"
                      onClick={() => {
                        setShareOpen(false)
                        window.open(janitorUrl, '_blank', 'noopener,noreferrer')
                      }}
                    >
                      <span>Open on JanitorAI ↗</span>
                    </button>
                  </div>
                )
              })()}
            </div>
            {(loadingBotScripts || botScripts.length > 0 || isOwner) && (
              <button type="button" className="btn quiet small" onClick={() => setScriptsModalOpen(true)}>
                {loadingBotScripts ? (
                  <>
                    <Loader size={12} /> Scripts & Lorebooks
                  </>
                ) : (
                  `Scripts & Lorebooks${botScripts.length > 0 ? ` (${botScripts.length})` : ''}`
                )}
              </button>
            )}
            {canManageCover && (
              <div className={hasExclusiveCover ? 'orbit-action-pair' : ''}>
                <input
                  ref={coverInputRef}
                  type="file"
                  accept="image/webp,image/png,image/jpeg,image/gif"
                  hidden
                  onChange={(e) => {
                    const f = e.target.files?.[0]
                    e.target.value = ''
                    if (f) void handleUploadCoverFile(f)
                  }}
                />
                <button
                  type="button"
                  className="btn quiet small"
                  style={hasExclusiveCover ? undefined : { width: '100%' }}
                  disabled={coverBusy}
                  onClick={() => coverInputRef.current?.click()}
                >
                  {coverBusy ? <><Loader size={12} /> Uploading…</> : hasExclusiveCover ? 'Change cover' : 'Set Orbit cover'}
                </button>
                {hasExclusiveCover && (
                  <button
                    type="button"
                    className="btn quiet small"
                    disabled={coverBusy}
                    onClick={() => void handleRemoveCover()}
                  >
                    Remove
                  </button>
                )}
              </div>
            )}
            {unmaskNote && <p style={{ font: '11px var(--mono)', color: 'var(--dim)' }}>{unmaskNote}</p>}
          </div>
        </aside>

        <section className="orbit-main-col">
          <div>
            <h2 style={{ font: '500 24px/1.2 var(--serif)', letterSpacing: '-0.02em' }}>{bot.name}</h2>
            {bot.creatorId && (
              <div>
                <button type="button" className="orbit-detail-creator-row" onClick={() => onOpenCreator(bot.creatorId)}>
                  {creatorAvatar && !creatorImgErr && (
                    <img src={creatorAvatar} alt="" onError={() => setCreatorImgErr(true)} />
                  )}
                  <span>{bot.creatorName || `@${bot.creatorId.slice(0, 8)}`}</span>
                </button>
              </div>
            )}
            {(bot.tags.length > 0 || bot.isPublic !== undefined) && (
              <div className="orbit-card-tags" style={{ marginTop: 10 }}>
                {bot.isPublic !== undefined && (
                  <span className={`orbit-pill ${bot.isPublic === false ? 'private' : 'public'}`}>
                    {bot.isPublic === false ? 'Private' : 'Public'}
                  </span>
                )}
                {bot.tags.map((t) => <span key={t} className="orbit-micro-tag">{t}</span>)}
              </div>
            )}
          </div>

          <div className="orbit-detail-tabs" role="tablist" aria-label="Character details">
            {([
              { id: 'bio', label: 'Bio' },
              { id: 'personality', label: 'Personality' },
              { id: 'greetings', label: greetings.length > 1 ? `Greetings (${greetings.length})` : 'Greetings' },
              { id: 'scenario', label: 'Scenario' },
            ] as const).map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={detailTab === t.id}
                className={`orbit-detail-tab${detailTab === t.id ? ' on' : ''}`}
                onClick={() => {
                  setDetailTab(t.id)
                  setEditingDef(false)
                }}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="orbit-surface">
            <div className="orbit-surface-head">
              <div className="row" style={{ gap: 8 }}>
                <h3>{activeMeta.heading}</h3>
                {detailTab === 'bio' && bot.createdAt && (
                  <span className="quiet" style={{ font: '11px var(--mono)' }}>{formatOrbitDate(bot.createdAt)}</span>
                )}
              </div>
              <div className="row" style={{ gap: 6 }}>
                {(detailTab === 'personality' || detailTab === 'scenario') && (
                  <button type="button" className="btn small quiet" onClick={() => setEditingDef((v) => !v)}>
                    {editingDef ? 'Cancel' : 'Edit / Paste'}
                  </button>
                )}
                {detailTab === 'bio' && richBioHtml && (
                  <>
                    <button type="button" className="btn small quiet" onClick={downloadBioHtml}>
                      <IconDownload /> Download Bio
                    </button>
                    <button type="button" className="btn small quiet" onClick={copyBioHtml}>
                      {copiedBioHtml ? <IconCheck /> : <IconCopy />} {copiedBioHtml ? 'Copied HTML' : 'Copy HTML'}
                    </button>
                  </>
                )}
                {activeMeta.copyText.trim() && (
                  <button type="button" className="btn small quiet" onClick={copyActiveSection}>
                    {copiedTab ? <IconCheck /> : <IconCopy />} {copiedTab ? 'Copied' : detailTab === 'bio' ? 'Copy Text' : activeMeta.copyLabel}
                  </button>
                )}
              </div>
            </div>

            {detailTab === 'bio' && (
              richBioHtml ? (
                <div className="orbit-rich-prose" dangerouslySetInnerHTML={{ __html: richBioHtml }} />
              ) : (
                <p className="quiet" style={{ fontSize: 13 }}>No creator notes or character bio provided.</p>
              )
            )}

            {detailTab === 'personality' && (
              editingDef ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <label style={{ font: '11px var(--mono)', color: 'var(--dim)' }}>
                    Personality / System Prompt
                    <textarea className="orbit-textarea" value={defPersonality} onChange={(e) => setDefPersonality(e.target.value)} />
                  </label>
                  <label style={{ font: '11px var(--mono)', color: 'var(--dim)' }}>
                    Scenario
                    <textarea className="orbit-textarea" style={{ minHeight: 68 }} value={defScenario} onChange={(e) => setDefScenario(e.target.value)} />
                  </label>
                  <label style={{ font: '11px var(--mono)', color: 'var(--dim)' }}>
                    First Message Override
                    <textarea className="orbit-textarea" style={{ minHeight: 68 }} value={defFirstMsg} onChange={(e) => setDefFirstMsg(e.target.value)} />
                  </label>
                  <div className="row">
                    <button type="button" className="btn small" onClick={handleImportManual}>Save Definition</button>
                  </div>
                </div>
              ) : bot.personality?.trim() ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <div className="orbit-prose">{bot.personality}</div>
                  {bot.exampleDialogs?.trim() && (
                    <pre className="orbit-def-pre">{`[EXAMPLES]\n${bot.exampleDialogs}`}</pre>
                  )}
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <p className="quiet" style={{ fontSize: 13 }}>
                    {isDatacatCard
                      ? 'This archived card has not been pulled yet. Pull it from Datacat to unlock its personality, scenario, greetings, and RP chat (saved separately from JanitorAI).'
                      : 'Character personality directives are private on upstream. Run Unmask to check available sources, or paste a definition manually.'}
                  </p>
                  <div className="row">
                    <button type="button" className="btn small" disabled={unmasking} onClick={handleUnmask}>
                      {unmasking ? <Loader size={12} /> : isDatacatCard ? 'Pull from Archive' : 'Unmask Definition'}
                    </button>
                    <button type="button" className="btn small quiet" onClick={() => setEditingDef(true)}>
                      Paste Definition
                    </button>
                  </div>
                </div>
              )
            )}

            {detailTab === 'greetings' && (
              greetings.length > 0 ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  {greetings.length > 1 && (
                    <div className="orbit-greeting-pills">
                      {greetings.map((g, idx) => (
                        <button
                          key={idx}
                          type="button"
                          className={`orbit-greeting-pill${idx === greetingIdx ? ' on' : ''}`}
                          onClick={() => setGreetingIdx(idx)}
                        >
                          {g.title || `Greeting ${idx + 1}`}
                        </button>
                      ))}
                    </div>
                  )}
                  <div className="orbit-prose orbit-greeting-quote">{resolvedGreetingText}</div>
                </div>
              ) : (
                <p className="quiet" style={{ fontSize: 13 }}>No greeting message provided.</p>
              )
            )}

            {detailTab === 'scenario' && (
              editingDef ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <label style={{ font: '11px var(--mono)', color: 'var(--dim)' }}>
                    Scenario
                    <textarea className="orbit-textarea" style={{ minHeight: 110 }} value={defScenario} onChange={(e) => setDefScenario(e.target.value)} />
                  </label>
                  <div className="row">
                    <button type="button" className="btn small" onClick={handleImportManual}>Save Definition</button>
                  </div>
                </div>
              ) : bot.scenario?.trim() ? (
                <div className="orbit-prose">{bot.scenario}</div>
              ) : (
                <p className="quiet" style={{ fontSize: 13 }}>No specific scenario context specified.</p>
              )
            )}
          </div>

          {bot.creatorId && (loadingMore || moreBots.length > 0) && (
            <div className="orbit-more-section">
              <div className="orbit-surface-head">
                <h3 style={{ font: '500 13px var(--sans)', textTransform: 'none', letterSpacing: 0, color: 'var(--ink)' }}>
                  More by {bot.creatorName || 'creator'}
                </h3>
                <button type="button" className="ghostbtn mono" onClick={() => onOpenCreator(bot.creatorId)}>
                  View all
                </button>
              </div>
              {loadingMore && moreBots.length === 0 ? (
                <OrbitCardSkeletonGrid count={4} className="orbit-more-grid" />
              ) : (
                <div className="orbit-more-grid">
                  {moreBots.map((c) => (
                    <OrbitCardTile
                      key={c.id}
                      card={c}
                      saved={savedIds.has(c.id.toLowerCase())}
                      exclusiveCoverUrl={showExclusiveCovers ? exclusiveCovers?.[c.id.toLowerCase()]?.url : undefined}
                      onOpenBot={onOpenBot}
                      onOpenCreator={onOpenCreator}
                      onToggleSave={onToggleSave}
                      onDownloadPng={onDownloadPng}
                    />
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="orbit-comments-section">
            <div className="orbit-surface-head">
              <h3>Comments ({compactCount(revCounts.total || reviews.length)})</h3>
              <div className="seg">
                {(['likes', 'latest', 'oldest'] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    className={revSort === s ? 'on' : ''}
                    onClick={() => {
                      if (revSort === s) return
                      setReviews([])
                      setRevSort(s)
                      setRevPage(1)
                    }}
                  >
                    {s === 'likes' ? 'Top' : s === 'latest' ? 'Latest' : 'Oldest'}
                  </button>
                ))}
              </div>
            </div>

            <div className="orbit-comment-compose">
              <textarea
                className="orbit-comment-input"
                rows={2}
                value={commentDraft}
                onChange={(e) => setCommentDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                    e.preventDefault()
                    void handlePostComment()
                  }
                }}
                placeholder="Write a comment…"
              />
              <button
                type="button"
                className="btn small"
                disabled={postingComment || !commentDraft.trim()}
                onClick={handlePostComment}
              >
                {postingComment ? <Loader size={12} /> : 'Comment'}
              </button>
            </div>

            {revLoading && reviews.length === 0 ? (
              <div className="orbit-review-skel-list" aria-busy="true" aria-label="Loading comments">
                {[0, 1, 2, 3].map((i) => (
                  <div key={i} className="orbit-review orbit-review-skel" aria-hidden="true">
                    <div className="orbit-review-meta">
                      <span className="orbit-skel-circle" />
                      <span className="orbit-skel-bar name" />
                      <span className="spacer" />
                      <span className="orbit-skel-bar date" />
                    </div>
                    <span className="orbit-skel-bar line" />
                    <span className="orbit-skel-bar line short" />
                  </div>
                ))}
              </div>
            ) : reviews.length === 0 ? (
              <p className="quiet" style={{ fontSize: 12.5 }}>No comments yet.</p>
            ) : (
              <div className="orbit-review-list">
                {reviews.map((rev) => (
                  <div key={rev.id} className={`orbit-review${rev.isPinned ? ' is-pinned' : ''}`}>
                    <div className="orbit-review-meta">
                      {rev.user.avatar && <img src={rev.user.avatar} alt="" onError={(e) => { e.currentTarget.style.display = 'none' }} />}
                      <b style={{ color: 'var(--ink)' }}>{rev.user.name}</b>
                      {rev.isPinned && <span className="orbit-pin-badge">Pinned</span>}
                      <span className="spacer" />
                      <span>{formatOrbitDate(rev.createdAt)}</span>
                    </div>
                    <OrbitReviewContent text={rev.content} fontSize={12.5} />
                    <div className="orbit-review-actions">
                      <button
                        type="button"
                        className={`orbit-review-like-btn${rev.isLikedByUser ? ' is-liked' : ''}`}
                        disabled={Boolean(likingIds[rev.id])}
                        title={rev.isLikedByUser ? 'Unlike comment' : 'Like comment'}
                        onClick={() => handleToggleLike('review', rev.id)}
                      >
                        <svg viewBox="0 0 24 24" width="13" height="13" fill={rev.isLikedByUser ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2.1" aria-hidden="true">
                          <path d="M14 9V5a3 3 0 0 0-3-3l-4 9v11h11.28a2 2 0 0 0 2-1.7l1.38-9a2 2 0 0 0-2-2.3zM7 22H4a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h3" />
                        </svg>
                        <span>{compactCount(rev.likeCount)}</span>
                      </button>
                      <button
                        type="button"
                        className="orbit-review-reply-btn"
                        onClick={() => {
                          if (replyingToId === rev.id) {
                            setReplyingToId(null)
                            setReplyDraft('')
                          } else {
                            setReplyingToId(rev.id)
                            setReplyDraft('')
                          }
                        }}
                      >
                        Reply
                      </button>
                      {rev.commentCount > 0 && (
                        <button type="button" className={`orbit-review-reply-btn${repliesMap[rev.id] ? ' is-open' : ''}`} onClick={() => loadReplies(rev.id)}>
                          <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
                            <polyline points="6 9 12 15 18 9" />
                          </svg>
                          {loadingReplyId === rev.id
                            ? 'Loading replies…'
                            : repliesMap[rev.id]
                              ? 'Hide replies'
                              : `${rev.commentCount} ${rev.commentCount === 1 ? 'reply' : 'replies'}`}
                        </button>
                      )}
                    </div>
                    {replyingToId === rev.id && (
                      <div className="orbit-reply-compose">
                        <input
                          type="text"
                          className="orbit-input"
                          value={replyDraft}
                          onChange={(e) => setReplyDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault()
                              void handlePostReply(rev.id)
                            } else if (e.key === 'Escape') {
                              setReplyingToId(null)
                              setReplyDraft('')
                            }
                          }}
                          placeholder={`Reply to ${rev.user.name}…`}
                          autoFocus
                        />
                        <button
                          type="button"
                          className="btn small"
                          disabled={postingReply || !replyDraft.trim()}
                          onClick={() => handlePostReply(rev.id)}
                        >
                          {postingReply ? <Loader size={12} /> : 'Reply'}
                        </button>
                      </div>
                    )}
                    {repliesMap[rev.id] && (
                      <div className="orbit-replies">
                        {repliesMap[rev.id].map((rep) => (
                          <div key={rep.id} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                            <div className="orbit-review-meta">
                              {rep.user.avatar && <img src={rep.user.avatar} alt="" onError={(e) => { e.currentTarget.style.display = 'none' }} />}
                              <b style={{ color: 'var(--ink)' }}>{rep.user.name}</b>
                              <span className="spacer" />
                              <span>{formatOrbitDate(rep.createdAt)}</span>
                            </div>
                            <OrbitReviewContent text={rep.content} fontSize={12} />
                            <div className="orbit-review-actions">
                              <button
                                type="button"
                                className={`orbit-review-like-btn${rep.isLikedByUser ? ' is-liked' : ''}`}
                                disabled={Boolean(likingIds[rep.id])}
                                title={rep.isLikedByUser ? 'Unlike reply' : 'Like reply'}
                                onClick={() => handleToggleLike('comment', rep.id, rev.id)}
                              >
                                <svg viewBox="0 0 24 24" width="12" height="12" fill={rep.isLikedByUser ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2.1" aria-hidden="true">
                                  <path d="M14 9V5a3 3 0 0 0-3-3l-4 9v11h11.28a2 2 0 0 0 2-1.7l1.38-9a2 2 0 0 0-2-2.3zM7 22H4a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h3" />
                                </svg>
                                <span>{compactCount(rep.likeCount)}</span>
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
                {revHasMore && (
                  <button type="button" className="btn quiet small" disabled={revLoading} onClick={() => setRevPage((p) => p + 1)}>
                    {revLoading ? 'Loading…' : 'Load more comments'}
                  </button>
                )}
              </div>
            )}
          </div>
        </section>
      </div>

      {scriptsModalOpen && createPortal(
        <div
          className="orbit-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Scripts & Lorebooks"
          onClick={() => setScriptsModalOpen(false)}
        >
          <div className="orbit-modal orbit-scripts-modal" onClick={(e) => e.stopPropagation()}>
            <div className="orbit-modal-head">
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <h3>Scripts & Lorebooks</h3>
                {!loadingBotScripts && botScripts.length > 0 && (
                  <span className="orbit-micro-tag">{botScripts.length}</span>
                )}
              </div>
              <button type="button" className="iconbtn" aria-label="Close" onClick={() => setScriptsModalOpen(false)}>
                ✕
              </button>
            </div>

            <div className="orbit-scripts-modal-body">
              {loadingBotScripts ? (
                <div className="orbit-bot-scripts-list" aria-busy="true" aria-label="Loading scripts and lorebooks">
                  {[0, 1].map((i) => (
                    <div key={i} className="orbit-bot-script-card orbit-bot-script-skel" aria-hidden="true">
                      <div className="orbit-bot-script-top">
                        <span className="orbit-skel-bar title" />
                        <span className="orbit-skel-inline-pill" />
                      </div>
                      <span className="orbit-skel-bar line" />
                      <span className="orbit-skel-bar sub" />
                    </div>
                  ))}
                </div>
              ) : botScripts.length === 0 ? (
                <p className="quiet" style={{ fontSize: 13, margin: 0 }}>
                  No scripts or lorebooks attached to this character.
                </p>
              ) : (
                <div className="orbit-bot-scripts-list">
                  {botScripts.map((sc) => {
                    const isLorebook = sc.kind === 'lorebook'
                    const updatedLabel = sc.updatedAt ? formatOrbitDate(sc.updatedAt) : ''
                    const msgLabel = sc.messageCount > 0 ? `${sc.messageCount.toLocaleString()} messages` : ''
                    const metaLine = [updatedLabel, msgLabel].filter(Boolean).join(' · ')
                    const canOpen = Boolean(onOpenScript && !sc.id.startsWith('readonly:') && (isOwner || sc.isPublic))
                    return (
                      <div
                        key={sc.id}
                        className="orbit-bot-script-card"
                        role={canOpen ? 'button' : undefined}
                        tabIndex={canOpen ? 0 : undefined}
                        title={canOpen ? `Open ${sc.name} in Scripts & Lorebooks editor` : undefined}
                        onClick={() => {
                          if (!canOpen) return
                          setScriptsModalOpen(false)
                          onOpenScript?.(sc)
                        }}
                        onKeyDown={(e) => {
                          if (canOpen && (e.key === 'Enter' || e.key === ' ')) {
                            e.preventDefault()
                            setScriptsModalOpen(false)
                            onOpenScript?.(sc)
                          }
                        }}
                      >
                        <div className="orbit-bot-script-top">
                          <strong className="orbit-bot-script-name">{sc.name}</strong>
                          <span className={`orbit-bot-script-badge ${isLorebook ? 'lorebook' : 'script'}`}>
                            {isLorebook ? (
                              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z" />
                                <path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z" />
                              </svg>
                            ) : (
                              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                <polyline points="16 18 22 12 16 6" />
                                <polyline points="8 6 2 12 8 18" />
                              </svg>
                            )}
                            {isLorebook ? 'Lorebook' : 'Script'}
                          </span>
                        </div>
                        {sc.description && (
                          <p className="orbit-bot-script-desc">{sc.description}</p>
                        )}
                        {metaLine && (
                          <div className="orbit-bot-script-meta">{metaLine}</div>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          </div>
        </div>,
        document.body,
      )}

      {isOwner && settingsOpen && createPortal(
        <div
          className="orbit-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Creator Settings"
          onClick={() => setSettingsOpen(false)}
        >
          <div className="orbit-modal orbit-settings-modal" onClick={(e) => e.stopPropagation()}>
            <div className="orbit-modal-head">
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <h3>Creator Settings</h3>
                {loading ? (
                  <span className="orbit-skel-inline-pill" aria-hidden="true" />
                ) : (
                  <span className="orbit-micro-tag">{bot.isPublic ? 'Public' : 'Private'}</span>
                )}
              </div>
              <button type="button" className="iconbtn" aria-label="Close" onClick={() => setSettingsOpen(false)}>
                ✕
              </button>
            </div>

            <div className="orbit-settings-modal-body">
              {loading ? (
                <div className="orbit-owner-toggle-list" aria-busy="true" aria-label="Loading creator settings">
                  {[0, 1, 2, 3].map((i) => (
                    <div key={i} className="orbit-owner-toggle-row orbit-owner-skel-row" aria-hidden="true">
                      <div className="orbit-owner-skel-text">
                        <span className="orbit-skel-bar title" />
                        <span className="orbit-skel-bar sub" />
                      </div>
                      <span className="orbit-skel-toggle" />
                    </div>
                  ))}
                </div>
              ) : (
                <div className="orbit-owner-toggle-list">
                  <label className="orbit-owner-toggle-row">
                    <div>
                      <b>Public Visibility</b>
                      <span>{bot.isPublic ? 'Listed on your public JanitorAI profile' : 'Hidden in Private drafts'}</span>
                    </div>
                    <Toggle
                      on={Boolean(bot.isPublic)}
                      label="Public Visibility"
                      set={(val) => void handleToggleSetting('visibility', { isPublic: val }, val ? 'Published Public' : 'Set to Private')}
                    />
                  </label>

                  <label className="orbit-owner-toggle-row">
                    <div>
                      <b>Show Definition</b>
                      <span>Allow users to read Personality & Scenario</span>
                    </div>
                    <Toggle
                      on={bot.showDefinition !== undefined ? Boolean(bot.showDefinition) : !bot.definitionPrivate}
                      label="Show Definition"
                      set={(val) => void handleToggleSetting('showDefinition', { showDefinition: val }, 'Definition visibility')}
                    />
                  </label>

                  <label className="orbit-owner-toggle-row">
                    <div>
                      <b>Allow Proxy</b>
                      <span>Permit third-party API / Orbit proxy routing</span>
                    </div>
                    <Toggle
                      on={Boolean(bot.allowProxy)}
                      label="Allow Proxy"
                      set={(val) => void handleToggleSetting('allowProxy', { allowProxy: val }, 'Proxy setting')}
                    />
                  </label>

                  <label className="orbit-owner-toggle-row">
                    <div>
                      <b>Published Chats</b>
                      <span>Allow users to publish public chat replays</span>
                    </div>
                    <Toggle
                      on={Boolean(bot.allowPublishedChats)}
                      label="Published Chats"
                      set={(val) => void handleToggleSetting('allowPublishedChats', { allowPublishedChats: val }, 'Published chats setting')}
                    />
                  </label>
                </div>
              )}

              {settingError && (
                <p style={{ font: '11.5px/1.4 var(--sans)', color: 'var(--bad)', margin: '8px 0 0' }}>{settingError}</p>
              )}
            </div>

            <div className="orbit-modal-foot" style={{ justifyContent: 'space-between' }}>
              <button type="button" className="btn small quiet" onClick={() => void handleExport('json')}>
                Export V2 JSON
              </button>
              <button type="button" className="btn small" onClick={() => setSettingsOpen(false)}>
                Done
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </div>
  )
}
