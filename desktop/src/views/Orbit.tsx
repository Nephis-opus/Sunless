import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  DEFAULT_ORBIT_CHAT_SETTINGS,
  ORBIT_EXTRACTION_SCRIPT,
  ORBIT_RP_DEFAULTS_KEY,
  ORBIT_SAMPLING_DEFAULTS_KEY,
  normalizeCardPayload,
  replaceMacros,
  sanitizeOrbitGenerationPatch,
  sanitizeOrbitPromptDefaultsPatch,
  type OrbitAccountStatus,
  type OrbitSavedAccountSummary,
  type OrbitCard,
  type OrbitCharacterDraft,
  type OrbitChatMessage,
  type OrbitChatSession,
  type OrbitCoverCreatorInfo,
  type OrbitCreator,
  type OrbitCreatorCardHit,
  type OrbitCreatorSearchResult,
  type OrbitEditCharacterSession,
  type OrbitExclusiveCover,
  type OrbitOfficialTag,
  type OrbitPersona,
  type OrbitPersonaGroup,
  type OrbitRpgConfig,
  type OrbitRpgGenrePreset,
  type OrbitRpgModuleId,
  type OrbitScript,
  type OrbitScriptEditorSection,
  type OrbitSearchResult,
  type OrbitSidebarCounts,
  type OrbitTab,
} from '../../shared/orbit'
import {
  createDefaultRpgConfig,
  createInitialRpgState,
  RPG_MODULE_META,
  RPG_PRESET_META,
} from '../../shared/rpg'
import type { AccessProvider, AccessStatus } from '../../shared/types'
import { looksLikeInviteCode, parseInviteCode, type CollabKind } from '../../shared/collab'
import { desk } from '../lib/desk'
import { AsciiHeadline } from '../ui/AsciiHeadline'
import { AsciiWaves } from '../ui/AsciiWaves'
import { Loader } from '../ui/bits'
import { IconBack, IconCheck, IconDownload, IconGoogle, IconPlus, IconReload, IconSearch } from '../ui/icons'
import { ChoiceSelect } from '../ui/Select'
import { JellyfishFlock, OrbitFlock } from './orbit/OrbitAscii'
import { OrbitBotDetail } from './orbit/OrbitBotDetail'
import { OrbitCardSkeletonGrid, OrbitCardTile } from './orbit/OrbitCardTile'
import { OrbitNotifsButton } from './orbit/OrbitNotifsButton'
import { OrbitCollabButton, useCollabState } from './orbit/OrbitCollabButton'
import { OrbitMyChatsStrip, OrbitMyChatsStripSkeleton } from './orbit/OrbitMyChatsStrip'
import { OrbitArchiveView } from './orbit/OrbitArchiveView'
import { OrbitChatView } from './orbit/OrbitChatView'
import { OrbitChatsList } from './orbit/OrbitChatsList'
import { OrbitCreateCharacterView } from './orbit/OrbitCreateCharacterView'
import { OrbitCreatorView } from './orbit/OrbitCreatorView'
import { OrbitLeaderboardView } from './orbit/OrbitLeaderboardView'
import { OrbitLibraryView } from './orbit/OrbitLibraryView'
import { OrbitMediaLibraryView } from './orbit/OrbitMediaLibraryView'
import { OrbitOptionsView } from './orbit/OrbitOptionsView'
import { GRID_PAGE_SIZE, OrbitPagination, scrollOrbitToTop } from './orbit/OrbitPagination'
import { OrbitBioEditorView } from './orbit/OrbitBioEditorView'
import { OrbitPersonaCardTile, OrbitPersonasView } from './orbit/OrbitPersonasView'
import { OrbitLoregateView } from './OrbitLoregateView'
import { OrbitScriptsView } from './OrbitScriptsView'
import { compactCount, ORBIT_TAGS } from './orbit/utils'

type SubRoute =
  | { kind: 'tab' }
  | { kind: 'bot'; botId: string; card?: OrbitCard }
  | { kind: 'creator'; creatorId: string }
  | { kind: 'chat'; sessionId: string; botId: string }

interface OrbitViewProps {
  tab: OrbitTab
  setTab: (t: OrbitTab) => void
  createSection?: 'overview' | 'bio' | 'definition'
  onCreateSectionChange?: (s: 'overview' | 'bio' | 'definition') => void
  editSection?: 'overview' | 'bio' | 'definition'
  onEditSectionChange?: (s: 'overview' | 'bio' | 'definition') => void
  onEditingBotChange?: (bot: { id: string; name: string } | null) => void
  scriptSection?: OrbitScriptEditorSection
  onScriptSectionChange?: (s: OrbitScriptEditorSection) => void
  onScriptEditorOpenChange?: (open: boolean) => void
  forcedLoregateSection?: 'workspace' | 'exports'
  resetSeq: number
  onCountsChange?: (counts: OrbitSidebarCounts) => void
  say: (t: string) => void
}

const SECTION_META: Record<OrbitTab, { title: string; subtitle: string }> = {
  discover: {
    title: 'Discover',
    subtitle: 'Character cards, creator catalogs, SillyTavern exports, and dedicated roleplay.',
  },
  chats: {
    title: 'Chats',
    subtitle: 'Conversations synced end-to-end with your JanitorAI account.',
  },
  following: {
    title: 'Following',
    subtitle: 'Latest character releases from creators you follow.',
  },
  library: {
    title: 'Library',
    subtitle: 'Favorited and saved character cards in your vault.',
  },
  characters: {
    title: 'My Characters',
    subtitle: 'Bots you created on JanitorAI — public and private, synced end-to-end.',
  },
  scripts: {
    title: 'Scripts & Lorebooks',
    subtitle: 'Set conditions, triggers, events, and lorebooks — synced end-to-end with JanitorAI.',
  },
  loregate: {
    title: 'Loregate',
    subtitle: 'Canon workspace for building non-OC characters.',
  },
  leaderboard: {
    title: 'Leaderboard',
    subtitle: '',
  },
  media: {
    title: 'Media Library',
    subtitle: 'Manage your JanitorAI image folders and uploads.',
  },
  'bio-editor': {
    title: 'Bio Studio',
    subtitle: '',
  },
  create: {
    title: 'Create a Character',
    subtitle: 'Set up how your character looks, speaks, and behaves in chat.',
  },
  edit: {
    title: 'Updating Bot',
    subtitle: 'Edit your existing JanitorAI character — stays open until your update is confirmed.',
  },
  personas: {
    title: 'Personas',
    subtitle: 'Roleplay identities and groups synced with JanitorAI.',
  },
  options: {
    title: 'Settings',
    subtitle: 'Manage your JanitorAI session, background token renewal, and account sync.',
  },
}

function preloadPageAvatars(cards: OrbitCard[], maxWaitMs = 360, minWaitMs = 120): Promise<void> {
  const urls = cards.map((c) => c.avatar).filter((u): u is string => Boolean(u))
  const minDelay = new Promise<void>((resolve) => setTimeout(resolve, minWaitMs))
  if (urls.length === 0) return minDelay
  const imagesReady = Promise.all(
    urls.map(
      (url) =>
        new Promise<void>((resolve) => {
          const img = new Image()
          img.onload = () => resolve()
          img.onerror = () => resolve()
          img.src = url
        }),
    ),
  )
  const cap = new Promise<void>((resolve) => setTimeout(resolve, maxWaitMs))
  return Promise.all([minDelay, Promise.race([imagesReady, cap])]).then(() => undefined)
}

export function OrbitView({
  tab,
  setTab,
  createSection,
  onCreateSectionChange,
  editSection,
  onEditSectionChange,
  onEditingBotChange,
  scriptSection,
  onScriptSectionChange,
  onScriptEditorOpenChange,
  forcedLoregateSection,
  resetSeq,
  onCountsChange,
  say,
}: OrbitViewProps) {
  const [loregateMounted, setLoregateMounted] = useState(tab === 'loregate')
  useEffect(() => {
    if (tab === 'loregate' && !loregateMounted) setLoregateMounted(true)
  }, [tab, loregateMounted])
  const showLoregate = loregateMounted || tab === 'loregate'

  const [routeStack, setRouteStack] = useState<SubRoute[]>([])
  const forwardStackRef = useRef<SubRoute[]>([])
  const currentRoute: SubRoute = routeStack[routeStack.length - 1] ?? { kind: 'tab' }

  // Required Auth Gate state
  const [account, setAccount] = useState<OrbitAccountStatus | null>(null)
  const [savedAccounts, setSavedAccounts] = useState<OrbitSavedAccountSummary[]>([])
  const [accountChecked, setAccountChecked] = useState(false)
  const authEpochRef = useRef(0)
  const [gateBusy, setGateBusy] = useState(false)
  const [gateStep, setGateStep] = useState('')
  const [gatePasteOpen, setGatePasteOpen] = useState(false)
  const [gatePasteRaw, setGatePasteRaw] = useState('')
  const [gatePasteShow, setGatePasteShow] = useState(false)
  const [gateCopiedScript, setGateCopiedScript] = useState(false)
  const [gateBrokenAvatars, setGateBrokenAvatars] = useState<Record<string, boolean>>({})
  const [confirmThumbErr, setConfirmThumbErr] = useState(false)
  const [syncOverlay, setSyncOverlay] = useState<{
    label: string
    progress: number
    exiting?: boolean
  } | null>(null)
  const [accessStatus, setAccessStatus] = useState<AccessStatus | null>(null)
  const [accessChecked, setAccessChecked] = useState(false)
  const [accessBusy, setAccessBusy] = useState(false)
  const [tailscaleWaiting, setTailscaleWaiting] = useState(false)
  const [accessBannerDismissed, setAccessBannerDismissed] = useState(false)
  const autoStartAttemptedRef = useRef(false)
  const discoverSearchRef = useRef<HTMLInputElement>(null)
  const pendingFocusSearchRef = useRef(false)

  // Jump / Resolve URL or UUID
  const [jumpInput, setJumpInput] = useState('')
  const [resolving, setResolving] = useState(false)
  const [topbarRefreshing, setTopbarRefreshing] = useState(false)
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false)
  const pageBodyRef = useRef<HTMLDivElement>(null)
  const handleTopbarRefreshRef = useRef<() => Promise<void>>(async () => {})
  const [ptrPullPx, setPtrPullPx] = useState(0)
  const [ptrPhase, setPtrPhase] = useState<'idle' | 'pulling' | 'ready' | 'refreshing' | 'settling'>('idle')
  const ptrRefreshingRef = useRef(false)
  const [creatorRefreshSeq, setCreatorRefreshSeq] = useState(0)
  const [creatorHasCustom, setCreatorHasCustom] = useState(false)
  const [creatorCustomMode, setCreatorCustomMode] = useState(true)
  const [leaderboardFilter, setLeaderboardFilter] = useState('')
  const [leaderboardRefreshSeq, setLeaderboardRefreshSeq] = useState(0)
  const [loadingLeaderboard, setLoadingLeaderboard] = useState(false)

  // Discover state
  const [q, setQ] = useState('')
  const [sort, setSort] = useState<'trending24' | 'trending' | 'popular' | 'latest'>('trending24')
  const [tag, setTag] = useState('All')
  const [officialTags, setOfficialTags] = useState<OrbitOfficialTag[]>([])
  const [page, setPage] = useState(1)
  const [feedEpoch, setFeedEpoch] = useState(0)
  const forceRefreshRef = useRef(false)
  const [feedOffline, setFeedOffline] = useState(false)
  const [items, setItems] = useState<OrbitCard[]>([])
  const [hasMore, setHasMore] = useState(false)
  const [feedTotal, setFeedTotal] = useState(0)
  const [feedPageSize, setFeedPageSize] = useState(24)
  const [loadingFeed, setLoadingFeed] = useState(true)
  const [discoverMode, setDiscoverMode] = useState<'characters' | 'creators' | 'archive-characters' | 'archive-creators'>('characters')
  const [creatorItems, setCreatorItems] = useState<OrbitCreatorCardHit[]>([])
  const [creatorTotal, setCreatorTotal] = useState(0)
  const [creatorPageSize, setCreatorPageSize] = useState(10)
  const [loadingCreators, setLoadingCreators] = useState(false)
  const [creatorsOffline, setCreatorsOffline] = useState(false)

  // Vault state (Library, Following, Personas, Chat Sessions)
  const [library, setLibrary] = useState<OrbitCard[]>([])
  const [loadingLibrary, setLoadingLibrary] = useState(true)

  // Orbit Exclusive Covers (verified creators only)
  const [showExclusiveCovers, setShowExclusiveCovers] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('sl.orbit.exclusive-covers')
      return saved === null ? true : saved === '1'
    } catch {
      return true
    }
  })
  const [exclusiveCovers, setExclusiveCovers] = useState<Record<string, OrbitExclusiveCover>>({})
  const [coverCreator, setCoverCreator] = useState<OrbitCoverCreatorInfo | null>(null)
  const requestedCoverIdsRef = useRef<Set<string>>(new Set())

  const handleToggleExclusiveCovers = useCallback((next: boolean) => {
    setShowExclusiveCovers(next)
    try {
      localStorage.setItem('sl.orbit.exclusive-covers', next ? '1' : '0')
    } catch {
      /* ignore */
    }
  }, [])

  const requestCovers = useCallback((rawIds: string[]) => {
    const missing: string[] = []
    for (const raw of rawIds) {
      const id = String(raw || '').trim().toLowerCase()
      if (!id || id.startsWith('datacat:')) continue
      if (requestedCoverIdsRef.current.has(id)) continue
      requestedCoverIdsRef.current.add(id)
      missing.push(id)
    }
    if (missing.length === 0) return
    void (desk.call('orbit:covers:batch', missing) as Promise<Record<string, OrbitExclusiveCover>>)
      .then((res) => {
        if (!res || typeof res !== 'object') return
        const entries = Object.entries(res)
        if (entries.length === 0) return
        setExclusiveCovers((prev) => ({ ...prev, ...res }))
      })
      .catch(() => {
        for (const id of missing) requestedCoverIdsRef.current.delete(id)
      })
  }, [])

  const handleCoverChanged = useCallback((botId: string, cover: OrbitExclusiveCover | null) => {
    const id = String(botId || '').trim().toLowerCase()
    if (!id) return
    requestedCoverIdsRef.current.add(id)
    setExclusiveCovers((prev) => {
      if (cover) return { ...prev, [id]: cover }
      if (!(id in prev)) return prev
      const next = { ...prev }
      delete next[id]
      return next
    })
  }, [])

  useEffect(() => {
    let alive = true
    void (desk.call('orbit:covers:me') as Promise<OrbitCoverCreatorInfo>)
      .then((info) => {
        if (alive && info) setCoverCreator(info)
      })
      .catch(() => {})
    return () => { alive = false }
  }, [])

  const [myCharacters, setMyCharacters] = useState<OrbitCard[]>([])
  const [loadingMyCharacters, setLoadingMyCharacters] = useState(true)
  const [syncingMyCharacters, setSyncingMyCharacters] = useState(false)
  const [myCharFilter, setMyCharFilter] = useState('')
  const [myCharVisibility, setMyCharVisibility] = useState<'all' | 'public' | 'private'>('all')
  const [myCharSort, setMyCharSort] = useState<'created' | 'updated' | 'popular'>('created')
  const [myCharTag, setMyCharTag] = useState('all')
  const [myCharPage, setMyCharPage] = useState(1)
  const [myCharPageLoading, setMyCharPageLoading] = useState(false)
  const [exportingAllChars, setExportingAllChars] = useState(false)
  const [exportAllProgress, setExportAllProgress] = useState<{ done: number; total: number; currentName?: string } | null>(null)
  const myCharLoadedPagesRef = useRef<Set<string>>(new Set(['all:created:all::1']))
  const myCharTransitionSeqRef = useRef(0)

  const [followingIds, setFollowingIds] = useState<string[]>([])
  const [followingCreators, setFollowingCreators] = useState<OrbitCreator[]>([])
  const [followingPages, setFollowingPages] = useState<Record<number, OrbitCard[]>>({})
  const [followingPage, setFollowingPage] = useState(1)
  const [followingTotal, setFollowingTotal] = useState(0)
  const [followingHasMore, setFollowingHasMore] = useState(false)
  const [loadingFollowing, setLoadingFollowing] = useState(false)
  const [followingFetched, setFollowingFetched] = useState(false)
  const [followingError, setFollowingError] = useState('')
  const [followingOffline, setFollowingOffline] = useState(false)
  const [followingRetrySeq, setFollowingRetrySeq] = useState(0)
  const followingForceRefreshRef = useRef(false)
  const [personas, setPersonas] = useState<OrbitPersona[]>([])
  const [personaGroups, setPersonaGroups] = useState<OrbitPersonaGroup[]>([])
  const [activePersonaId, setActivePersonaId] = useState('')
  const [loadingPersonas, setLoadingPersonas] = useState(false)
  const [personasError, setPersonasError] = useState('')
  const personasAutoSyncedRef = useRef(false)
  const [optionsRefreshSeq, setOptionsRefreshSeq] = useState(0)
  const [sessions, setSessions] = useState<OrbitChatSession[]>([])
  const [pendingStart, setPendingStart] = useState<{ bot: OrbitCard; greetingIdx: number } | null>(null)
  const [startChatMode, setStartChatMode] = useState<'standard' | 'vn' | 'dating' | 'rpg'>('standard')
  const [startRpgConfig, setStartRpgConfig] = useState<OrbitRpgConfig>(() => createDefaultRpgConfig('romance', 'stage'))
  const [showStartModules, setShowStartModules] = useState(false)
  const [pickedPersonaId, setPickedPersonaId] = useState('default')
  const [personaPickerQuery, setPersonaPickerQuery] = useState('')
  const [personaPickerGroup, setPersonaPickerGroup] = useState('all')
  const [startingChat, setStartingChat] = useState(false)
  const [pendingDeleteBot, setPendingDeleteBot] = useState<OrbitCard | null>(null)
  const [deletingBot, setDeletingBot] = useState(false)
  const [editSession, setEditSession] = useState<OrbitEditCharacterSession | null>(null)
  const [editSessionLoaded, setEditSessionLoaded] = useState(false)
  const [loadingEditBotId, setLoadingEditBotId] = useState<string | null>(null)
  const [pendingSwitchEditBot, setPendingSwitchEditBot] = useState<OrbitCard | null>(null)

  // Restore any active Updating Bot session across reloads/restarts + sync live Worker updates
  useEffect(() => {
    void (desk.call('orbit:character:edit:get') as Promise<OrbitEditCharacterSession | null>)
      .then((sess) => {
        if (sess?.botId && sess.draft) {
          setEditSession(sess)
          onEditingBotChange?.({ id: sess.botId, name: sess.botName || sess.draft.name || 'Bot' })
        }
      })
      .catch(() => {})
      .finally(() => setEditSessionLoaded(true))

    const offSess = desk.on('orbit:edit-session', (raw: unknown) => {
      const sess = raw as OrbitEditCharacterSession | null
      if (sess?.botId && sess.draft) {
        setEditSession(sess)
        onEditingBotChange?.({ id: sess.botId, name: sess.botName || sess.draft.name || 'Bot' })
        setRouteStack([])
      } else {
        setEditSession(null)
        onEditingBotChange?.(null)
      }
    })

    const offUpdated = desk.on('orbit:bot-updated', (raw: unknown) => {
      const ev = raw as { bot?: OrbitCard; characters?: OrbitCard[] } | null
      if (!ev?.bot) return
      const updatedBot = ev.bot
      if (Array.isArray(ev.characters) && ev.characters.length > 0) setMyCharacters(ev.characters)
      else setMyCharacters((prev) => prev.map((c) => (c.id === updatedBot.id ? updatedBot : c)))
      setLibrary((prev) => prev.map((c) => (c.id === updatedBot.id ? updatedBot : c)))
      setItems((prev) => prev.map((c) => (c.id === updatedBot.id ? updatedBot : c)))
      setFollowingPages((prev) => {
        const next: Record<number, OrbitCard[]> = {}
        for (const [k, rows] of Object.entries(prev)) {
          next[Number(k)] = rows.map((c) => (c.id === updatedBot.id ? updatedBot : c))
        }
        return next
      })
      setEditSession(null)
      onEditingBotChange?.(null)
      setTab('characters')
    })

    const offExportProgress = desk.on('orbit:characters:exportProgress', (raw: unknown) => {
      const ev = raw as { done?: number; total?: number; currentName?: string } | null
      if (!ev || typeof ev.total !== 'number') return
      setExportAllProgress({ done: ev.done ?? 0, total: ev.total, currentName: ev.currentName })
    })

    return () => {
      offSess?.()
      offUpdated?.()
      offExportProgress?.()
    }
  }, [])

  useEffect(() => {
    if (editSessionLoaded && tab === 'edit' && !editSession) {
      setTab('characters')
    }
  }, [editSessionLoaded, tab, editSession, setTab])

  const savedSet = new Set(library.map((c) => c.id.toLowerCase()))
  const followingSet = new Set(followingIds)
  const activePersona = personas.find((p) => p.id === activePersonaId) ?? personas[0] ?? null
  const isAuthed = Boolean(account?.connected && !account?.expired)

  const [scriptsCount, setScriptsCount] = useState(0)
  const [pendingOpenScript, setPendingOpenScript] = useState<OrbitScript | null>(null)
  const [scriptEditorOpenLocal, setScriptEditorOpenLocal] = useState(false)

  useEffect(() => {
    forwardStackRef.current = []
    setRouteStack([])
  }, [resetSeq])

  useEffect(() => {
    onCountsChange?.({
      chats: sessions.length,
      following: followingIds.length,
      library: library.length,
      characters: myCharacters.length,
      scripts: scriptsCount,
      personas: personas.length,
    })
  }, [sessions.length, followingIds.length, library.length, myCharacters.length, scriptsCount, personas.length, onCountsChange])

  const clearAccountScopedUiState = () => {
    forwardStackRef.current = []
    setRouteStack([])
    setItems([])
    setHasMore(false)
    setFeedTotal(0)
    setLibrary([])
    setMyCharacters([])
    setFollowingIds([])
    setFollowingCreators([])
    setFollowingPages({})
    setFollowingPage(1)
    setFollowingTotal(0)
    setFollowingHasMore(false)
    setFollowingFetched(false)
    setFollowingError('')
    setFollowingOffline(false)
    setPersonas([])
    setPersonaGroups([])
    setActivePersonaId('')
    setPersonasError('')
    personasAutoSyncedRef.current = false
    setSessions([])
    setScriptsCount(0)
    setPendingOpenScript(null)
    myCharLoadedPagesRef.current.clear()
    setMyCharPage(1)
  }

  const loadVaultState = async () => {
    const [acct, accts, lib, myChars, cachedScripts, fol, per, sess] = await Promise.all([
      desk.call('orbit:account:status') as Promise<OrbitAccountStatus>,
      (desk.call('orbit:accounts:list') as Promise<OrbitSavedAccountSummary[]>).catch(() => []),
      desk.call('orbit:library', '') as Promise<OrbitCard[]>,
      desk.call('orbit:characters', '') as Promise<OrbitCard[]>,
      (desk.call('orbit:scripts:cached') as Promise<unknown[]>).catch(() => []),
      desk.call('orbit:following') as Promise<{ ids: string[]; creators: OrbitCreator[] }>,
      desk.call('orbit:personas') as Promise<{ activeId: string; items: OrbitPersona[]; groups?: OrbitPersonaGroup[] }>,
      desk.call('orbit:sessions') as Promise<OrbitChatSession[]>,
    ])
    setAccount(acct || { connected: false })
    setSavedAccounts(Array.isArray(accts) ? accts : [])
    setAccountChecked(true)
    setLibrary(lib || [])
    setMyCharacters(myChars || [])
    setScriptsCount(Array.isArray(cachedScripts) ? cachedScripts.length : 0)
    setFollowingIds(fol?.ids || [])
    setFollowingCreators(fol?.creators || [])
    setPersonas(per?.items || [])
    setPersonaGroups(per?.groups || [])
    if (per?.activeId) setActivePersonaId(per.activeId)
    setSessions(sess || [])
    return Boolean(acct?.connected && !acct?.expired)
  }

  const isAndroidShell =
    typeof window !== 'undefined' &&
    (((window as unknown as { hs?: { platform?: string } }).hs?.platform === 'android') ||
      document.documentElement.dataset.platform === 'android')
  const accessProvider: AccessProvider = isAndroidShell ? 'tailscale' : (accessStatus?.provider ?? 'tailscale')
  const isTailscaleProvider = accessProvider === 'tailscale'
  const accessReady = Boolean(
    accessStatus && accessStatus.installed && (!isTailscaleProvider || accessStatus.loggedIn),
  )

  useEffect(() => {
    let active = true
    void (desk.call('orbit:access:ensure') as Promise<{ action: string; status: AccessStatus }>)
      .then((res) => {
        if (active && res?.status) setAccessStatus(res.status)
      })
      .catch(() => {})
      .finally(() => {
        if (active) setAccessChecked(true)
      })
    const off = desk.on('access', (s) => {
      if (active && s) setAccessStatus(s as AccessStatus)
    })
    const resync = () => {
      if (document.visibilityState === 'hidden') return
      void (desk.call('access:status') as Promise<AccessStatus>)
        .then((st) => {
          if (active && st) setAccessStatus(st)
        })
        .catch(() => {})
    }
    window.addEventListener('focus', resync)
    document.addEventListener('visibilitychange', resync)
    return () => {
      active = false
      off?.()
      window.removeEventListener('focus', resync)
      document.removeEventListener('visibilitychange', resync)
    }
  }, [])

  // Poll Access status while on the entry gate so the checkmark flips automatically
  // as soon as the user finishes installing or signing in via their browser.
  useEffect(() => {
    if (!accountChecked || !accessChecked || accessReady) {
      if (accessReady && tailscaleWaiting) setTailscaleWaiting(false)
      return
    }
    let alive = true
    const timer = setInterval(() => {
      void (desk.call('access:status') as Promise<AccessStatus>)
        .then((st) => {
          if (alive && st) setAccessStatus(st)
        })
        .catch(() => {})
    }, tailscaleWaiting ? 1800 : 3500)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [accountChecked, accessChecked, accessReady, tailscaleWaiting])

  // Auto-start the active Access tunnel silently in the background once both checks pass.
  useEffect(() => {
    if (!accessReady) {
      autoStartAttemptedRef.current = false
      return
    }
    if (
      !isAuthed ||
      accessStatus?.state === 'online' ||
      accessStatus?.state === 'starting' ||
      autoStartAttemptedRef.current
    ) return
    autoStartAttemptedRef.current = true
    void (desk.call('orbit:access:ensure') as Promise<{ action: string; status: AccessStatus }>)
      .then((res) => {
        if (res?.status) setAccessStatus(res.status)
      })
      .catch(() => {})
  }, [isAuthed, accessReady, accessStatus?.state])

  const handleSwitchAccessProvider = async (nextProvider: AccessProvider) => {
    if (accessBusy || nextProvider === accessProvider) return
    setAccessBusy(true)
    setTailscaleWaiting(false)
    try {
      const next = (await desk.call('access:provider', nextProvider)) as AccessStatus
      setAccessStatus(next)
    } catch (e) {
      say(e instanceof Error ? e.message : 'Failed to switch tunnel provider')
    } finally {
      setAccessBusy(false)
    }
  }

  const handleSetupAccess = async () => {
    if (!accessStatus) return
    setAccessBusy(true)
    try {
      let next = accessStatus
      if (!next.installed) {
        next = (await desk.call('access:install')) as AccessStatus
        setAccessStatus(next)
        if (!next.installed) {
          if (next.provider === 'tailscale' && next.authUrl) {
            say('Finish installing Tailscale, then return here')
          }
          return
        }
      }
      if (next.provider === 'tailscale' && !next.loggedIn) {
        next = (await desk.call('access:login')) as AccessStatus
        setAccessStatus(next)
        setTailscaleWaiting(true)
        if (next.authUrl) say('Finish Tailscale sign-in in your browser — this will check off automatically')
        return
      }
      if (next.installed) {
        next = (await desk.call('access:start')) as AccessStatus
        setAccessStatus(next)
        if (next.state === 'online') say('Access tunnel started')
        else if (next.authUrl) say('Approve Access tunnel in your browser')
      }
    } catch (e) {
      say(e instanceof Error ? e.message : 'Failed to start Access tunnel')
    } finally {
      setAccessBusy(false)
    }
  }

  useEffect(() => {
    const epoch = authEpochRef.current
    void loadVaultState()
      .then((authed) => {
        if (!authed || authEpochRef.current !== epoch) return
        return (desk.call('orbit:account:sync') as Promise<{ ok?: boolean; status?: OrbitAccountStatus }>).then(async (syncRes) => {
          if (authEpochRef.current !== epoch || !syncRes?.ok || !syncRes?.status?.connected) return
          setAccount(syncRes.status)
          const [lib, myChars, fol, per, sess] = await Promise.all([
            desk.call('orbit:library', '') as Promise<OrbitCard[]>,
            desk.call('orbit:characters', '') as Promise<OrbitCard[]>,
            desk.call('orbit:following') as Promise<{ ids: string[]; creators: OrbitCreator[] }>,
            desk.call('orbit:personas') as Promise<{ activeId: string; items: OrbitPersona[]; groups?: OrbitPersonaGroup[] }>,
            desk.call('orbit:sessions') as Promise<OrbitChatSession[]>,
          ])
          if (authEpochRef.current !== epoch) return
          setLibrary(lib || [])
          setMyCharacters(myChars || [])
          setFollowingIds(fol?.ids || [])
          setFollowingCreators(fol?.creators || [])
          setPersonas(per?.items || [])
          setPersonaGroups(per?.groups || [])
          if (per?.activeId) setActivePersonaId(per.activeId)
          setSessions(sess || [])
        })
      })
      .catch(() => {})
      .finally(() => {
        setLoadingLibrary(false)
        setLoadingMyCharacters(false)
      })
  }, [])

  // Single-pass refresh trigger for the active Discover feed (no double-fetch)
  const warmAuthenticatedFeed = (onProgress?: (msg: string) => void) => {
    onProgress?.('Refreshing feed…')
    forceRefreshRef.current = true
    setPage(1)
    setFeedEpoch((e) => e + 1)
  }

  useEffect(() => {
    const off = desk.on('orbit:login:progress', (raw) => {
      const p = raw as { active?: boolean; reset?: boolean; label?: string; progress?: number } | null
      if (!p || !p.active) {
        setSyncOverlay(null)
        return
      }
      setSyncOverlay((prev) => ({
        label: p.label || prev?.label || 'Syncing Orbit…',
        progress:
          typeof p.progress === 'number'
            ? p.reset
              ? Math.max(4, Math.min(100, p.progress))
              : Math.max(prev?.progress ?? 0, Math.min(100, p.progress))
            : (prev?.progress ?? 10),
        exiting: false,
      }))
    })
    return () => { off?.() }
  }, [])

  const finishAccountTransition = async (nextStatus: OrbitAccountStatus, toastMessage?: string) => {
    authEpochRef.current += 1
    clearAccountScopedUiState()
    setSyncOverlay({ label: 'Preparing your Orbit workspace…', progress: 98, exiting: false })
    await loadVaultState()
    setAccount(nextStatus)
    setSyncOverlay({ label: 'Ready', progress: 100, exiting: false })
    await new Promise((r) => setTimeout(r, 220))
    setSyncOverlay({ label: 'Ready', progress: 100, exiting: true })
    await new Promise((r) => setTimeout(r, 300))
    setSyncOverlay(null)
    void warmAuthenticatedFeed()
    if (toastMessage) say(toastMessage)
  }

  const handleBrowserLogin = async (opts?: { freshAccount?: boolean }): Promise<boolean> => {
    setGateBusy(true)
    setGateStep('Sign in inside the JanitorAI window…')
    try {
      const res = (await desk.call('orbit:account:login', { freshAccount: opts?.freshAccount ?? true })) as {
        ok: boolean
        status: OrbitAccountStatus
        accounts?: OrbitSavedAccountSummary[]
        canceled?: boolean
        error?: string
      }
      if (Array.isArray(res.accounts)) setSavedAccounts(res.accounts)
      if (!res.ok) {
        setSyncOverlay(null)
        if (!res.canceled && res.error) say(res.error)
        return false
      }
      await finishAccountTransition(
        res.status,
        `Connected${res.status.username ? ` as @${res.status.username.replace(/^@/, '')}` : ''}`,
      )
      return true
    } catch (e) {
      setSyncOverlay(null)
      say(e instanceof Error ? e.message : 'Browser sign-in failed')
      return false
    } finally {
      setGateBusy(false)
      setGateStep('')
    }
  }

  const handleConnectSession = async (rawSession: string): Promise<boolean> => {
    const clean = rawSession.trim()
    if (!clean) {
      say('Paste your extracted JanitorAI session JSON first')
      return false
    }
    setGateBusy(true)
    try {
      const res = (await desk.call('orbit:account:connect', clean)) as {
        ok: boolean
        status: OrbitAccountStatus
        accounts?: OrbitSavedAccountSummary[]
        error?: string
      }
      if (Array.isArray(res.accounts)) setSavedAccounts(res.accounts)
      if (!res.ok) {
        setSyncOverlay(null)
        if (res.error) say(res.error)
        return false
      }
      setGatePasteOpen(false)
      setGatePasteRaw('')
      await finishAccountTransition(
        res.status,
        `Connected${res.status.username ? ` as @${res.status.username.replace(/^@/, '')}` : ''}`,
      )
      return true
    } catch (e) {
      setSyncOverlay(null)
      say(e instanceof Error ? e.message : 'Failed to connect session')
      return false
    } finally {
      setGateBusy(false)
    }
  }

  const handleSwitchAccount = async (userId: string): Promise<boolean> => {
    setGateBusy(true)
    try {
      const res = (await desk.call('orbit:account:switch', userId)) as {
        ok: boolean
        status: OrbitAccountStatus
        accounts?: OrbitSavedAccountSummary[]
        needsReconnect?: boolean
        error?: string
      }
      if (Array.isArray(res.accounts)) setSavedAccounts(res.accounts)
      if (!res.ok) {
        setSyncOverlay(null)
        if (res.status) setAccount(res.status)
        if (res.error) say(res.error)
        return false
      }
      await finishAccountTransition(
        res.status,
        `Switched to${res.status.username ? ` @${res.status.username.replace(/^@/, '')}` : ' account'}`,
      )
      return true
    } catch (e) {
      setSyncOverlay(null)
      say(e instanceof Error ? e.message : 'Failed to switch account')
      return false
    } finally {
      setGateBusy(false)
    }
  }

  // Fetch official Janitor default tags for the Discover dropdown
  useEffect(() => {
    if (!accountChecked || !isAuthed) return
    let alive = true
    void (desk.call('orbit:tags') as Promise<OrbitOfficialTag[]>)
      .then((tags) => {
        if (alive && Array.isArray(tags) && tags.length > 0) {
          setOfficialTags(tags)
        }
      })
      .catch(() => {})
    return () => { alive = false }
  }, [accountChecked, isAuthed])

  const tagOptions = useMemo(() => {
    const seen = new Set<string>(['all'])
    const out: { value: string; label: string }[] = [{ value: 'All', label: 'All tags' }]
    if (officialTags.length > 0) {
      for (const t of officialTags) {
        const val = (t.slug || t.name).trim()
        const key = val.toLowerCase()
        if (!val || seen.has(key)) continue
        seen.add(key)
        out.push({ value: val, label: t.name })
      }
    } else {
      for (const t of ORBIT_TAGS) {
        const key = t.toLowerCase()
        if (seen.has(key)) continue
        seen.add(key)
        out.push({ value: t, label: t })
      }
    }
    return out
  }, [officialTags])

  // Fetch Discover feed whenever query/sort/tag/page changes (only after auth gate & login sync finish)
  useEffect(() => {
    if (discoverMode !== 'characters' || !accountChecked || !isAuthed || syncOverlay || looksLikeBotRef(q)) return
    let alive = true
    const forceRefresh = forceRefreshRef.current
    forceRefreshRef.current = false
    setLoadingFeed(true)
    const timer = setTimeout(() => {
      ;(desk
        .call('orbit:search', {
          q: q.trim(),
          sort,
          tag: tag === 'All' ? '' : tag,
          page,
          limit: 24,
          forceRefresh,
        }) as Promise<OrbitSearchResult>)
        .then((res) => {
          if (!alive || !res) return
          setHasMore(Boolean(res.hasMore))
          setFeedTotal(Number(res.total) || 0)
          setFeedOffline(Boolean(res.offline))
          if (typeof res.pageSize === 'number' && res.pageSize > 0) {
            setFeedPageSize(res.pageSize)
          } else if (page === 1 && res.hasMore && res.items.length > 0) {
            setFeedPageSize(res.items.length)
          }
          setItems(res.items)
        })
        .catch(() => {
          if (alive) setFeedOffline(true)
        })
        .finally(() => { if (alive) setLoadingFeed(false) })
    }, q ? 220 : 0)

    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [discoverMode, accountChecked, isAuthed, Boolean(syncOverlay), q, sort, tag, page, feedEpoch])

  // Fetch Discover creators when switched to Creators mode
  useEffect(() => {
    if (discoverMode !== 'creators' || !accountChecked || !isAuthed || syncOverlay || looksLikeBotRef(q)) return
    let alive = true
    setLoadingCreators(true)
    const timer = setTimeout(() => {
      ;(desk
        .call('orbit:creators:search', {
          q: q.trim(),
          page,
          mode: 'foryou',
        }) as Promise<OrbitCreatorSearchResult>)
        .then((res) => {
          if (!alive || !res) return
          setCreatorsOffline(Boolean(res.offline))
          setCreatorTotal(Number(res.total) || 0)
          if (typeof res.pageSize === 'number' && res.pageSize > 0) setCreatorPageSize(res.pageSize)
          setCreatorItems(Array.isArray(res.items) ? res.items : [])
        })
        .catch(() => {
          if (alive) setCreatorsOffline(true)
        })
        .finally(() => { if (alive) setLoadingCreators(false) })
    }, q ? 220 : 0)

    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [discoverMode, accountChecked, isAuthed, Boolean(syncOverlay), q, page, feedEpoch])

  // Reset following page cache when followed creator list changes
  const followingIdsKey = followingIds.join(',')
  useEffect(() => {
    setFollowingPages({})
    setFollowingPage(1)
    setFollowingTotal(0)
    setFollowingHasMore(false)
    setFollowingFetched(false)
    setFollowingError('')
    setFollowingOffline(false)
  }, [followingIdsKey])

  // Load ONLY the active Following page (20 per page) when tab opens or page changes
  useEffect(() => {
    if (tab !== 'following' || followingIds.length === 0) {
      if (followingIds.length === 0) {
        setFollowingPages({})
        setFollowingTotal(0)
        setFollowingHasMore(false)
        setFollowingError('')
        setFollowingOffline(false)
      }
      return
    }
    const forceRefresh = followingForceRefreshRef.current
    followingForceRefreshRef.current = false
    if (!forceRefresh && followingPages[followingPage] !== undefined) {
      setLoadingFollowing(false)
      setFollowingFetched(true)
      setFollowingError('')
      return
    }
    let alive = true
    setLoadingFollowing(true)
    setFollowingError('')
    ;(desk
      .call('orbit:following:feed', {
        page: followingPage,
        pageSize: GRID_PAGE_SIZE,
        forceRefresh,
      }) as Promise<{
        items: OrbitCard[]
        page?: number
        pageSize?: number
        total?: number
        hasMore?: boolean
        source?: string
      }>)
      .then((res) => {
        if (!alive) return
        if (!res || !Array.isArray(res.items)) {
          setFollowingError('Could not load Following feed.')
          return
        }
        setFollowingPages((prev) => ({ ...prev, [followingPage]: res.items }))
        if (typeof res.total === 'number' && res.total >= 0) {
          setFollowingTotal(res.total)
        }
        setFollowingHasMore(Boolean(res.hasMore))
        setFollowingOffline(res.source === 'local_vault')
      })
      .catch((e) => {
        if (alive) setFollowingError(e instanceof Error ? e.message : 'Could not load Following feed.')
      })
      .finally(() => {
        if (alive) {
          setLoadingFollowing(false)
          setFollowingFetched(true)
        }
      })
    return () => { alive = false }
  }, [tab, followingIdsKey, followingPage, followingPages, followingRetrySeq])

  const pushRoute = (r: SubRoute) => {
    forwardStackRef.current = []
    setRouteStack((s) => [...s, r])
  }
  const replaceTopRoute = (r: SubRoute) => {
    forwardStackRef.current = []
    setRouteStack((s) => (s.length > 0 ? [...s.slice(0, -1), r] : [r]))
  }
  const popRoute = () => {
    setRouteStack((s) => {
      if (s.length === 0) return s
      const top = s[s.length - 1]
      forwardStackRef.current = [...forwardStackRef.current, top]
      return s.slice(0, -1)
    })
  }
  const openBot = (card: OrbitCard) => pushRoute({ kind: 'bot', botId: card.id, card })
  const openBotId = (botId: string) => pushRoute({ kind: 'bot', botId })
  const openCreator = (creatorId: string) => pushRoute({ kind: 'creator', creatorId })

  useEffect(() => {
    const consumePending = () => {
      try {
        const pending = sessionStorage.getItem('hs.orbit.pendingBot')?.trim()
        if (!pending) return
        sessionStorage.removeItem('hs.orbit.pendingBot')
        setRouteStack((s) => {
          const top = s[s.length - 1]
          if (top?.kind === 'bot' && top.botId === pending) return s
          return [...s, { kind: 'bot', botId: pending }]
        })
      } catch {}
    }
    consumePending()
    const onOpenBot = (ev: Event) => {
      const botId = (ev as CustomEvent<{ botId?: string }>).detail?.botId?.trim()
      if (!botId) { consumePending(); return }
      try { sessionStorage.removeItem('hs.orbit.pendingBot') } catch {}
      setRouteStack((s) => {
        const top = s[s.length - 1]
        if (top?.kind === 'bot' && top.botId === botId) return s
        return [...s, { kind: 'bot', botId }]
      })
    }
    window.addEventListener('orbit:open-bot', onOpenBot)
    return () => window.removeEventListener('orbit:open-bot', onOpenBot)
  }, [])

  useEffect(() => {
    const w = window as unknown as { __hsBack?: () => boolean }
    w.__hsBack = () => {
      if (routeStack.length > 0) {
        const top = routeStack[routeStack.length - 1]
        forwardStackRef.current = [...forwardStackRef.current, top]
        setRouteStack((s) => s.slice(0, -1))
        return true
      }
      return false
    }
    const onNav = (ev: Event) => {
      const dir = (ev as CustomEvent<{ dir?: 'back' | 'forward' }>).detail?.dir
      if (dir === 'back' && routeStack.length > 0) {
        ev.preventDefault()
        const top = routeStack[routeStack.length - 1]
        forwardStackRef.current = [...forwardStackRef.current, top]
        setRouteStack((s) => s.slice(0, -1))
      } else if (dir === 'forward' && forwardStackRef.current.length > 0) {
        ev.preventDefault()
        const next = forwardStackRef.current[forwardStackRef.current.length - 1]
        forwardStackRef.current = forwardStackRef.current.slice(0, -1)
        setRouteStack((s) => [...s, next])
      }
    }
    window.addEventListener('sunless:nav', onNav)
    return () => {
      delete w.__hsBack
      window.removeEventListener('sunless:nav', onNav)
    }
  }, [routeStack])

  const collab = useCollabState()

  useEffect(() => {
    const off = desk.on('collab:open', (payload: unknown) => {
      const info = payload as { kind?: CollabKind; targetId?: string; targetName?: string } | null
      if (!info?.kind) return
      setRouteStack([])
      if (info.kind === 'character') {
        setTab('create')
        say(`Joined ${info.targetName || "friend's character"}`)
      } else if (info.kind === 'watch') {
        setTab('loregate')
        say(`Joined watch party${info.targetName ? `: ${info.targetName}` : ''}`)
      } else if (info.kind === 'script') {
        void desk.call('orbit:scripts:cached').then((list) => {
          const arr = Array.isArray(list) ? (list as OrbitScript[]) : []
          const hit = arr.find((s) => s.id === info.targetId)
          if (hit) setPendingOpenScript(hit)
          setTab('scripts')
          say(`Joined ${info.targetName || "friend's lorebook"}`)
        }).catch(() => {
          setTab('scripts')
        })
      }
    })
    const offEvent = desk.on('collab:event', (payload: unknown) => {
      const evt = payload as { event?: 'published' | 'updated'; kind?: CollabKind; targetName?: string; by?: string } | null
      if (!evt?.event) return
      const who = evt.by?.trim() || 'Host'
      const what = evt.targetName?.trim() || (evt.kind === 'script' ? 'lorebook' : 'character')
      const verb = evt.event === 'published' ? 'published' : 'updated'
      say(`${who} ${verb} "${what}" on JanitorAI`)
    })
    return () => {
      off()
      offEvent()
    }
  }, [])

  // Live Discord Rich Presence across Orbit & Creator Hub (LoreGate updates finer-grained watching state itself).
  useEffect(() => {
    if (currentRoute.kind === 'tab' && tab === 'loregate') return
    let details = 'Browsing Orbit'
    let state = 'In Orbit'
    if (currentRoute.kind === 'chat') {
      const sess = sessions.find((s) => s.id === currentRoute.sessionId)
      details = sess?.botName ? `Chatting with ${sess.botName}` : 'In a character chat'
      state = 'In Orbit'
    } else if (currentRoute.kind === 'bot') {
      const name = currentRoute.card?.name?.trim()
      details = name ? `Viewing ${name}` : 'Viewing a character'
      state = 'In Orbit'
    } else if (currentRoute.kind === 'creator') {
      details = 'Viewing a creator profile'
      state = 'In Orbit'
    } else {
      switch (tab) {
        case 'discover':
          details =
            discoverMode === 'creators'
              ? 'Searching creators'
              : discoverMode === 'archive-characters'
                ? 'Browsing archived characters'
                : discoverMode === 'archive-creators'
                  ? 'Searching archived creators'
                  : 'Discovering characters'
          state = 'In Orbit'
          break
        case 'chats':
          details = 'Browsing chats'
          state = 'In Orbit'
          break
        case 'following':
          details = 'Checking following'
          state = 'In Orbit'
          break
        case 'library':
          details = 'Browsing library'
          state = 'In Orbit'
          break
        case 'personas':
          details = 'Managing personas'
          state = 'In Orbit'
          break
        case 'options':
          details = 'Configuring Orbit'
          state = 'In Orbit'
          break
        case 'characters':
          details = 'Managing my characters'
          state = 'In Creator Hub'
          break
        case 'scripts':
          details = pendingOpenScript?.name ? `Editing ${pendingOpenScript.name}` : 'Scripts & Lorebooks'
          state = 'In Creator Hub'
          break
        case 'leaderboard':
          details = 'Browsing leaderboard'
          state = 'In Creator Hub'
          break
        case 'bio-editor':
          details = 'Designing in Bio Studio'
          state = 'In Creator Hub'
          break
        case 'create':
          details = 'Creating a character'
          state = 'In Creator Hub'
          break
        case 'edit':
          details = editSession?.botName ? `Editing ${editSession.botName}` : 'Editing a character'
          state = 'In Creator Hub'
          break
      }
    }
    if (!isAndroidShell) {
      void desk.call('discord:presence', { details, state }).catch(() => {})
    }
  }, [isAndroidShell, currentRoute, tab, discoverMode, sessions, pendingOpenScript?.name, editSession?.botName])

  const looksLikeBotRef = (val: string) =>
    looksLikeInviteCode(val) ||
    /(?:janitorai\.com|jani\.com)\/characters\/|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.test(val.trim())

  const handleResolve = async (override?: string) => {
    const clean = (override ?? jumpInput).trim()
    if (!clean) return
    const inviteCode = parseInviteCode(clean)
    if (inviteCode) {
      setResolving(true)
      try {
        const res = (await desk.call('collab:join', inviteCode)) as { ok: boolean; error?: string }
        if (!res?.ok) {
          say(res?.error || 'Could not join that invite link.')
          return
        }
        if (override === undefined) setJumpInput('')
        else { setQ(''); setPage(1) }
        say("Joining friend's room…")
      } catch (e) {
        say(e instanceof Error ? e.message : 'Could not join invite link.')
      } finally {
        setResolving(false)
      }
      return
    }
    setResolving(true)
    try {
      const res = (await desk.call('orbit:resolve', clean)) as { ok: boolean; bot?: OrbitCard }
      if (res?.ok && res.bot) {
        if (override === undefined) setJumpInput('')
        else { setQ(''); setPage(1) }
        openBot(res.bot)
      } else {
        say('No character found for that URL or ID')
      }
    } catch (e) {
      say(e instanceof Error ? e.message : 'Resolve failed')
    } finally {
      setResolving(false)
    }
  }

  const syncPersonasFromUpstream = async (quiet = false) => {
    setLoadingPersonas(true)
    setPersonasError('')
    try {
      const res = (await desk.call('orbit:personas:sync')) as {
        ok: boolean
        activeId: string
        items: OrbitPersona[]
        groups?: OrbitPersonaGroup[]
        importedCount?: number
        error?: string
      }
      if (res) {
        if (Array.isArray(res.items)) setPersonas(res.items)
        if (Array.isArray(res.groups)) setPersonaGroups(res.groups)
        if (typeof res.activeId === 'string') setActivePersonaId(res.activeId)
        if (res.ok) {
          if (!quiet) {
            const count = res.items?.length ?? 0
            say(`Synced ${count} persona${count === 1 ? '' : 's'} from JanitorAI`)
          }
        } else {
          const msg = res.error || 'Could not sync personas from JanitorAI.'
          setPersonasError(msg)
          if (!quiet) say(msg)
        }
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Could not sync personas from JanitorAI.'
      setPersonasError(msg)
      if (!quiet) say(msg)
    } finally {
      setLoadingPersonas(false)
    }
  }

  useEffect(() => {
    if (tab !== 'personas' || !account?.connected || account?.expired) return
    if (personas.length === 0 && !loadingPersonas && !personasAutoSyncedRef.current) {
      personasAutoSyncedRef.current = true
      void syncPersonasFromUpstream(true)
    }
  }, [tab, account?.connected, account?.expired, account?.userId, personas.length, loadingPersonas])

  useEffect(() => {
    if (!pendingStart) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !startingChat) setPendingStart(null)
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [pendingStart, startingChat])

  useEffect(() => {
    if (!pendingDeleteBot) return
    setConfirmThumbErr(false)
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !deletingBot) setPendingDeleteBot(null)
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [pendingDeleteBot, deletingBot])

  const toggleSave = async (card: OrbitCard) => {
    const idLower = card.id.toLowerCase()
    try {
      if (savedSet.has(idLower)) {
        const res = (await desk.call('orbit:unsaveDetailed', card.id)) as {
          ok: boolean
          syncedUpstream?: boolean
          error?: string
        }
        setLibrary((prev) => prev.filter((c) => c.id.toLowerCase() !== idLower))
        say(res?.error || `Removed ${card.name} from Library`)
      } else {
        const res = (await desk.call('orbit:saveDetailed', card.id, card)) as {
          ok: boolean
          syncedUpstream?: boolean
          error?: string
        }
        setLibrary((prev) => [card, ...prev.filter((c) => c.id.toLowerCase() !== idLower)])
        say(res?.error || `Saved ${card.name} to Library`)
      }
    } catch (e) {
      say(e instanceof Error ? e.message : 'Could not update Library')
    }
  }

  const toggleFollow = async (creatorId: string, creator?: OrbitCreator) => {
    try {
      if (followingSet.has(creatorId)) {
        const next = (await desk.call('orbit:unfollow', creatorId)) as string[]
        setFollowingIds(next)
        setFollowingCreators((prev) => prev.filter((c) => c.id !== creatorId))
        say('Unfollowed creator')
      } else {
        const next = (await desk.call('orbit:follow', creatorId, creator)) as string[]
        setFollowingIds(next)
        void (desk.call('orbit:following') as Promise<{ ids: string[]; creators: OrbitCreator[] }>)
          .then((fol) => {
            if (fol) setFollowingCreators(fol.creators || [])
          })
          .catch(() => {})
        say('Following creator')
      }
    } catch (e) {
      say(e instanceof Error ? e.message : 'Could not update follow status')
    }
  }

  const openStartChatPrompt = (bot: OrbitCard, greetingIdx: number) => {
    const initialId = personas.some((p) => p.id === activePersonaId)
      ? activePersonaId
      : (personas[0]?.id || '')
    setPickedPersonaId(initialId)
    setPersonaPickerQuery('')
    setPersonaPickerGroup('all')
    setStartChatMode('standard')
    setShowStartModules(false)
    setPendingStart({ bot, greetingIdx })
  }

  const handleStartNewChatByBotId = async (botId: string, fallback?: OrbitChatSession) => {
    const cleanId = String(botId ?? '').trim().toLowerCase()
    if (!cleanId) return
    try {
      const fetched = (await desk.call('orbit:bot', cleanId)) as OrbitCard | null
      if (fetched) {
        openStartChatPrompt(fetched, 0)
        return
      }
    } catch {}
    if (fallback) {
      openStartChatPrompt(
        normalizeCardPayload(
          {
            id: cleanId,
            name: fallback.botName || 'Character',
            avatar: fallback.botAvatar || '',
            description: fallback.botDescription || '',
            creator_id: fallback.creatorId || '',
            creator_name: fallback.creatorName || 'Creator',
          },
          'local',
        ),
        0,
      )
    } else {
      say('Could not load character card.')
    }
  }

  const applyStartMode = (mode: 'standard' | 'vn' | 'dating' | 'rpg') => {
    setStartChatMode(mode)
    if (mode === 'vn') {
      const cfg = createDefaultRpgConfig('romance', 'stage')
      cfg.modules = { episodes: false, scene_psyche: true, memories: true, dice_stats: false, gear_status: false, phone_sim: false }
      setStartRpgConfig(cfg)
    } else if (mode === 'dating') {
      const cfg = createDefaultRpgConfig('romance', 'stage')
      cfg.modules = { episodes: true, scene_psyche: true, memories: true, dice_stats: false, gear_status: false, phone_sim: true }
      setStartRpgConfig(cfg)
    } else if (mode === 'rpg') {
      const cfg = createDefaultRpgConfig('fantasy', 'log')
      setStartRpgConfig(cfg)
    }
  }

  const handleStartChat = async (bot: OrbitCard, greetingIdx: number, chosenPersona?: OrbitPersona | null) => {
    if (startingChat) return
    setStartingChat(true)
    try {
      const targetPersona = chosenPersona ?? activePersona
      const personaName = targetPersona?.name || 'User'
      const charName = bot.chatName || bot.name
      const greetingText = replaceMacros(
        bot.greetings[greetingIdx]?.text || bot.firstMessage || `*${charName} greets you.*`,
        charName,
        personaName,
        targetPersona?.pronouns,
      )
      const useRpg = startChatMode !== 'standard'
      const rpgCfg: OrbitRpgConfig | undefined = useRpg ? { ...startRpgConfig, enabled: true } : undefined
      const initialRpgState = rpgCfg ? createInitialRpgState(charName, personaName, rpgCfg) : undefined
      const safeBotId = bot.id.replace(/[^a-zA-Z0-9._-]/g, '_')
      const session: OrbitChatSession = {
        id: `${useRpg ? 'rpg' : 'chat'}_${safeBotId}_${Date.now().toString(36)}`,
        ...(useRpg ? { localOnly: true, rpg: rpgCfg, rpgState: initialRpgState } : {}),
        botId: bot.id,
        botName: charName,
        botAvatar: bot.avatar,
        botDescription: bot.description,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        summary: '',
        messageCount: 1,
        greetingIdx,
        personaId: targetPersona?.id || '',
        personaName,
        personaAvatar: targetPersona?.avatar || '',
        creatorId: bot.creatorId || undefined,
        creatorName: bot.creatorName || undefined,
        settings: (() => {
          let savedDefaults: Record<string, unknown> = {}
          try {
            const rawSampling = localStorage.getItem(ORBIT_SAMPLING_DEFAULTS_KEY)
            if (rawSampling) savedDefaults = { ...savedDefaults, ...sanitizeOrbitGenerationPatch(JSON.parse(rawSampling)) }
          } catch {}
          try {
            const rawPrompt = localStorage.getItem(ORBIT_RP_DEFAULTS_KEY)
            if (rawPrompt) savedDefaults = { ...savedDefaults, ...sanitizeOrbitPromptDefaultsPatch(JSON.parse(rawPrompt)) }
          } catch {}
          return { ...DEFAULT_ORBIT_CHAT_SETTINGS, ...savedDefaults }
        })(),
      }
      const initMsg: OrbitChatMessage = {
        id: `msg_${Date.now().toString(36)}`,
        role: 'assistant',
        author: charName,
        avatar: bot.avatar,
        content: greetingText,
        ...(initialRpgState ? { rpgSnapshot: initialRpgState } : {}),
        timestamp: Date.now(),
      }
      const saved = (await desk.call('orbit:session:create', session, [initMsg])) as OrbitChatSession
      setSessions((prev) => [saved, ...prev.filter((s) => s.id !== saved.id)])
      setPendingStart(null)
      pushRoute({ kind: 'chat', sessionId: saved.id, botId: bot.id })
    } catch (e) {
      say(e instanceof Error ? e.message : 'Could not start chat')
    } finally {
      setStartingChat(false)
    }
  }

  const handleDeleteSession = async (sessionId: string) => {
    try {
      await desk.call('orbit:session:delete', sessionId)
      setSessions((prev) => prev.filter((s) => s.id !== sessionId))
      say('Conversation deleted')
    } catch (e) {
      say(e instanceof Error ? e.message : 'Could not delete conversation')
    }
  }

  const handleDownloadPng = async (card: OrbitCard) => {
    try {
      const savedPath = (await desk.call('orbit:bot:exportPng', card.id)) as string | null
      if (savedPath) say(`Exported ${card.name} PNG card`)
    } catch (e) {
      say(e instanceof Error ? e.message : 'PNG export failed')
    }
  }

  const handleExportAllMyCharacters = async () => {
    if (exportingAllChars || myCharacters.length === 0) return
    setExportingAllChars(true)
    setExportAllProgress({ done: 0, total: myCharacters.length })
    try {
      const res = (await desk.call('orbit:characters:exportAllPng')) as {
        ok: boolean
        canceled?: boolean
        aborted?: boolean
        dir?: string
        total: number
        saved: number
        failed: number
        totalIntros?: number
        errors?: Array<{ id: string; name: string; error: string }>
      } | null
      if (!res || res.canceled) return
      const introNote = typeof res.totalIntros === 'number' ? ` · ${res.totalIntros} intros` : ''
      if (res.aborted) {
        say(`Export stopped (account switched) — saved ${res.saved}/${res.total} ST cards${introNote}`)
      } else if (res.failed > 0) {
        const firstErr = res.errors?.[0]?.error ? ` — ${res.errors[0].error}` : ''
        say(`Saved ${res.saved}/${res.total} ST cards${introNote} (${res.failed} failed${firstErr})`)
      } else {
        say(`Saved ${res.saved}/${res.total} ST cards${introNote}`)
      }
    } catch (e) {
      say(e instanceof Error ? e.message : 'Bulk export failed')
    } finally {
      setExportingAllChars(false)
      setExportAllProgress(null)
    }
  }

  const handleConfirmDeleteBot = async () => {
    if (!pendingDeleteBot || deletingBot) return
    const target = pendingDeleteBot
    setDeletingBot(true)
    try {
      const res = (await desk.call('orbit:character:delete', target.id)) as {
        ok: boolean
        error?: string
        characters: OrbitCard[]
        saved: OrbitCard[]
      }
      if (!res?.ok) {
        say(res?.error || 'Failed to delete character')
        return
      }
      setMyCharacters(res.characters || [])
      setLibrary(res.saved || [])
      setItems((prev) => prev.filter((c) => c.id !== target.id))
      setFollowingPages((prev) => {
        const next: Record<number, OrbitCard[]> = {}
        for (const [k, rows] of Object.entries(prev)) {
          next[Number(k)] = rows.filter((c) => c.id !== target.id)
        }
        return next
      })
      setPendingDeleteBot(null)
      if (editSession?.botId === target.id.toLowerCase()) {
        void desk.call('orbit:character:edit:clear').catch(() => {})
        setEditSession(null)
        onEditingBotChange?.(null)
      }
      say(`Deleted ${target.name} from Orbit and JanitorAI`)
    } catch (e) {
      say(e instanceof Error ? e.message : 'Failed to delete character')
    } finally {
      setDeletingBot(false)
    }
  }

  const loadAndOpenEditBot = async (bot: OrbitCard) => {
    if (loadingEditBotId) return
    setLoadingEditBotId(bot.id)
    say(`Loading ${bot.name} for editing…`)
    try {
      const res = (await desk.call('orbit:character:edit:load', bot.id)) as {
        ok: boolean
        botId?: string
        botName?: string
        isPublic?: boolean
        draft?: OrbitCharacterDraft
        attachedScripts?: OrbitScript[]
        error?: string
      }
      if (!res?.ok || !res.draft || !res.botId) {
        say(res?.error || `Could not load ${bot.name} from JanitorAI`)
        return
      }
      const nextSess: OrbitEditCharacterSession = {
        botId: res.botId,
        botName: res.botName || bot.name,
        isPublic: Boolean(res.isPublic ?? bot.isPublic),
        draft: res.draft,
        initialScriptIds: (res.attachedScripts ?? []).map((s) => s.id),
        updatedAt: Date.now(),
      }
      await desk.call('orbit:character:edit:save', nextSess).catch(() => {})
      setEditSession(nextSess)
      onEditingBotChange?.({ id: nextSess.botId, name: nextSess.botName })
      onEditSectionChange?.('overview')
      setRouteStack([])
      setTab('edit')
    } catch (err) {
      say(err instanceof Error ? err.message : `Failed to load ${bot.name} for editing`)
    } finally {
      setLoadingEditBotId(null)
    }
  }

  const handleStartEditBot = (bot: OrbitCard) => {
    if (editSession && editSession.botId === bot.id.toLowerCase()) {
      setRouteStack([])
      setTab('edit')
      return
    }
    if (editSession && editSession.botId !== bot.id.toLowerCase()) {
      setPendingSwitchEditBot(bot)
      return
    }
    void loadAndOpenEditBot(bot)
  }

  const handleCancelEdit = () => {
    void desk.call('orbit:character:edit:clear').catch(() => {})
    setEditSession(null)
    onEditingBotChange?.(null)
    setTab('characters')
    say('Discarded bot edit session')
  }

  const myPublicCount = myCharacters.filter((c) => c.isPublic !== false).length
  const myPrivateCount = myCharacters.filter((c) => c.isPublic === false).length
  const myCharTagOptions = useMemo(() => {
    const counts = new Map<string, { label: string; count: number }>()
    for (const c of myCharacters) {
      const seen = new Set<string>()
      for (const raw of c.tags || []) {
        const label = String(raw || '').trim()
        const key = label.toLowerCase()
        if (!label || seen.has(key)) continue
        seen.add(key)
        const prev = counts.get(key)
        if (prev) prev.count += 1
        else counts.set(key, { label, count: 1 })
      }
    }
    const sorted = [...counts.entries()].sort((a, b) => b[1].count - a[1].count || a[1].label.localeCompare(b[1].label))
    return [
      { value: 'all', label: 'All tags' },
      ...sorted.map(([key, info]) => ({ value: key, label: `${info.label} (${info.count})` })),
    ]
  }, [myCharacters])
  const myCharQuery = myCharFilter.trim().toLowerCase()
  const filteredMyCharacters = myCharacters
    .filter((c) => {
      if (myCharVisibility === 'public' && c.isPublic === false) return false
      if (myCharVisibility === 'private' && c.isPublic !== false) return false
      if (myCharTag !== 'all' && !(c.tags || []).some((t) => String(t || '').trim().toLowerCase() === myCharTag)) {
        return false
      }
      if (!myCharQuery) return true
      return (
        c.name.toLowerCase().includes(myCharQuery) ||
        c.description.toLowerCase().includes(myCharQuery) ||
        c.tags.some((t) => t.toLowerCase().includes(myCharQuery))
      )
    })
    .sort((a, b) => {
      if (myCharSort === 'popular') {
        return (b.chats || 0) - (a.chats || 0) || (b.messages || 0) - (a.messages || 0)
      }
      if (myCharSort === 'updated') {
        const tb = Date.parse(b.upstreamUpdatedAt || b.createdAt || '') || b.updatedAt || 0
        const ta = Date.parse(a.upstreamUpdatedAt || a.createdAt || '') || a.updatedAt || 0
        return tb - ta
      }
      const tb = Date.parse(b.createdAt || '') || b.updatedAt || 0
      const ta = Date.parse(a.createdAt || '') || a.updatedAt || 0
      return tb - ta
    })

  // Reset to page 1 when filters/sorts change
  useEffect(() => {
    setMyCharPage(1)
    setMyCharPageLoading(false)
    myCharTransitionSeqRef.current += 1
  }, [myCharVisibility, myCharSort, myCharTag, myCharFilter])

  const myCharTotalPages = Math.max(1, Math.ceil(filteredMyCharacters.length / GRID_PAGE_SIZE))
  const safeMyCharPage = Math.min(myCharPage, myCharTotalPages)
  const pagedMyCharacters = filteredMyCharacters.slice(
    (safeMyCharPage - 1) * GRID_PAGE_SIZE,
    safeMyCharPage * GRID_PAGE_SIZE,
  )

  const creatorTotalPages = Math.max(1, creatorTotal > 0 ? Math.ceil(creatorTotal / creatorPageSize) : page)
  const goToCreatorsPage = (nextPage: number) => {
    const clamped = Math.max(1, Math.min(nextPage, creatorTotalPages))
    if (clamped === page) return
    scrollOrbitToTop()
    setLoadingCreators(true)
    setPage(clamped)
  }

  const discoverTotalPages = Math.max(
    1,
    feedTotal > 0
      ? Math.ceil(feedTotal / feedPageSize)
      : hasMore
        ? page + 1
        : page,
  )
  const discoverTotalItems = feedTotal > items.length ? feedTotal : undefined

  const goToDiscoverPage = (nextPage: number) => {
    const clamped = Math.max(1, Math.min(nextPage, discoverTotalPages))
    if (clamped === page) return
    scrollOrbitToTop()
    setLoadingFeed(true)
    setPage(clamped)
  }

  const currentFollowingItems = followingPages[followingPage]

  useEffect(() => {
    const ids: string[] = []
    if (tab === 'discover') {
      for (const c of items) ids.push(c.id)
    } else if (tab === 'following' && currentFollowingItems) {
      for (const c of currentFollowingItems) ids.push(c.id)
    } else if (tab === 'library') {
      for (const c of library) ids.push(c.id)
    } else if (tab === 'characters') {
      for (const c of pagedMyCharacters) ids.push(c.id)
    }
    if (currentRoute?.kind === 'bot' && currentRoute.botId) {
      ids.push(currentRoute.botId)
    }
    if (tab === 'edit' && editSession?.botId) {
      ids.push(editSession.botId)
    }
    if (ids.length > 0) requestCovers(ids)
  }, [tab, items, currentFollowingItems, library, pagedMyCharacters, currentRoute, editSession?.botId, requestCovers])
  const followingTotalPages = Math.max(
    1,
    followingTotal > 0
      ? Math.ceil(followingTotal / GRID_PAGE_SIZE)
      : followingHasMore
        ? followingPage + 1
        : followingPage,
  )

  const goToFollowingPage = (nextPage: number) => {
    const clamped = Math.max(1, Math.min(nextPage, followingTotalPages))
    if (clamped === followingPage) return
    scrollOrbitToTop()
    setFollowingPage(clamped)
  }

  const goToMyCharPage = (nextPage: number) => {
    const clamped = Math.max(1, Math.min(nextPage, myCharTotalPages))
    if (clamped === safeMyCharPage) return
    scrollOrbitToTop()
    const key = `${myCharVisibility}:${myCharSort}:${myCharTag}:${myCharFilter}:${clamped}`
    const seq = ++myCharTransitionSeqRef.current
    setMyCharPage(clamped)
    if (myCharLoadedPagesRef.current.has(key)) {
      setMyCharPageLoading(false)
      return
    }
    const nextSlice = filteredMyCharacters.slice(
      (clamped - 1) * GRID_PAGE_SIZE,
      clamped * GRID_PAGE_SIZE,
    )
    setMyCharPageLoading(true)
    void preloadPageAvatars(nextSlice).then(() => {
      if (myCharTransitionSeqRef.current !== seq) return
      myCharLoadedPagesRef.current.add(key)
      setMyCharPageLoading(false)
    })
  }

  const syncOverlayPortal = syncOverlay
    ? createPortal(
        <div className={`orbit-sync-overlay${syncOverlay.exiting ? ' is-exiting' : ''}`} role="status" aria-live="polite">
          <OrbitFlock className="orbit-sync-flock" />
          <div className="orbit-sync-card">
            <h2 className="orbit-sync-title">
              <AsciiHeadline text="Syncing Orbit" />
            </h2>
            <div className="orbit-sync-bar" aria-hidden="true">
              <div className="orbit-sync-bar-fill" style={{ width: `${Math.max(4, Math.min(100, syncOverlay.progress))}%` }} />
            </div>
            <div className="orbit-sync-meta">
              <span className="orbit-sync-label">{syncOverlay.label}</span>
              <span className="orbit-sync-pct">{Math.round(syncOverlay.progress)}%</span>
            </div>
          </div>
        </div>,
        document.body,
      )
    : null

  const isOrbitTabWithTopbar = (t: OrbitTab) =>
    t === 'discover' ||
    t === 'chats' ||
    t === 'following' ||
    t === 'library' ||
    t === 'personas' ||
    t === 'options' ||
    t === 'characters' ||
    t === 'leaderboard' ||
    t === 'media' ||
    (t === 'scripts' && !scriptEditorOpenLocal) ||
    t === 'create' ||
    t === 'edit'

  const isRouteWithTopbar = (kind: SubRoute['kind'], t: OrbitTab) =>
    (kind === 'tab' && isOrbitTabWithTopbar(t)) || kind === 'creator'

  useEffect(() => {
    const onFocusSearch = () => {
      if (isRouteWithTopbar(currentRoute.kind, tab) && discoverSearchRef.current) {
        discoverSearchRef.current.focus()
        discoverSearchRef.current.select()
      } else {
        pendingFocusSearchRef.current = true
      }
    }
    window.addEventListener('orbit:focus-search', onFocusSearch)
    return () => window.removeEventListener('orbit:focus-search', onFocusSearch)
  }, [currentRoute.kind, tab])

  useEffect(() => {
    if (isRouteWithTopbar(currentRoute.kind, tab) && pendingFocusSearchRef.current) {
      pendingFocusSearchRef.current = false
      requestAnimationFrame(() => {
        discoverSearchRef.current?.focus()
        discoverSearchRef.current?.select()
      })
    }
  }, [currentRoute.kind, tab, accountChecked, accessChecked, isAuthed, accessReady])

  // Native Android SectionTopBar hooks (Search icon & Notifications bell)
  useEffect(() => {
    if (!isAndroidShell) return
    const w = window as unknown as { __hsOrbitAction?: (action: string) => void }
    w.__hsOrbitAction = (action: string) => {
      if (action === 'search') {
        window.dispatchEvent(new CustomEvent('orbit:close-overlays'))
        setMobileSearchOpen((prev) => {
          const next = !prev
          if (next) {
            requestAnimationFrame(() => {
              discoverSearchRef.current?.focus()
              discoverSearchRef.current?.select()
            })
          }
          return next
        })
      } else if (action === 'notifs') {
        setMobileSearchOpen(false)
        window.dispatchEvent(new CustomEvent('orbit:toggle-notifs'))
      } else if (action === 'close-overlays') {
        setMobileSearchOpen(false)
        window.dispatchEvent(new CustomEvent('orbit:close-overlays'))
      }
    }
    return () => {
      delete w.__hsOrbitAction
    }
  }, [isAndroidShell])

  useEffect(() => {
    if (!isAndroidShell) return
    setMobileSearchOpen(false)
    window.dispatchEvent(new CustomEvent('orbit:close-overlays'))
  }, [isAndroidShell, tab, currentRoute.kind])

  // Chrome-mobile style Pull-to-Refresh with spring physics on Android Orbit scroll views
  useEffect(() => {
    if (!isAndroidShell || currentRoute.kind === 'chat') {
      setPtrPullPx(0)
      setPtrPhase('idle')
      return
    }
    const el = pageBodyRef.current
    if (!el) return

    let tracking = false
    let startX = 0
    let startY = 0
    let pulling = false
    let hapticFired = false
    let currentPull = 0
    let settleTimer: number | null = null

    const clearSettle = () => {
      if (settleTimer !== null) {
        window.clearTimeout(settleTimer)
        settleTimer = null
      }
    }

    const onTouchStart = (e: TouchEvent) => {
      if (ptrRefreshingRef.current || e.touches.length !== 1) return
      if (el.scrollTop > 1) return
      // Don't arm pull-to-refresh inside open modals or bottom sheets
      const target = e.target as HTMLElement | null
      if (target?.closest('.orbit-modal, .orbit-modal-backdrop, .orbit-notif-pop, .orbit-mychats-rail')) return
      const t = e.touches[0]
      startX = t.clientX
      startY = t.clientY
      tracking = true
      pulling = false
      hapticFired = false
      currentPull = 0
    }

    const onTouchMove = (e: TouchEvent) => {
      if (!tracking || ptrRefreshingRef.current || e.touches.length !== 1) return
      if (el.scrollTop > 1) {
        tracking = false
        if (pulling) {
          pulling = false
          setPtrPullPx(0)
          setPtrPhase('idle')
        }
        return
      }
      const t = e.touches[0]
      const dx = t.clientX - startX
      const dy = t.clientY - startY

      if (!pulling) {
        if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy)) {
          tracking = false
          return
        }
        if (dy < 10) return
        if (dy < Math.abs(dx) * 1.25) return
        pulling = true
        clearSettle()
      }

      if (dy <= 0) {
        currentPull = 0
        setPtrPullPx(0)
        setPtrPhase('idle')
        return
      }

      e.preventDefault()
      const damped = Math.min(98, Math.pow(dy, 0.84) * 1.48)
      currentPull = damped
      setPtrPullPx(damped)
      if (damped >= 60) {
        setPtrPhase('ready')
        if (!hapticFired) {
          hapticFired = true
          try {
            const bridge = (window as unknown as { __androidHs?: { haptic?: () => void } }).__androidHs
            if (bridge?.haptic) bridge.haptic()
            else navigator.vibrate?.(10)
          } catch {}
        }
      } else {
        setPtrPhase('pulling')
        hapticFired = false
      }
    }

    const onTouchEnd = () => {
      if (!tracking && !pulling) return
      tracking = false
      if (!pulling) return
      pulling = false

      if (currentPull >= 60) {
        ptrRefreshingRef.current = true
        setPtrPhase('refreshing')
        setPtrPullPx(54)
        void Promise.all([
          handleTopbarRefreshRef.current().catch(() => {}),
          new Promise<void>((resolve) => window.setTimeout(resolve, 560)),
        ]).finally(() => {
          ptrRefreshingRef.current = false
          setPtrPhase('settling')
          setPtrPullPx(0)
          clearSettle()
          settleTimer = window.setTimeout(() => setPtrPhase('idle'), 280)
        })
      } else {
        setPtrPhase('settling')
        setPtrPullPx(0)
        clearSettle()
        settleTimer = window.setTimeout(() => setPtrPhase('idle'), 260)
      }
    }

    el.addEventListener('touchstart', onTouchStart, { passive: true })
    el.addEventListener('touchmove', onTouchMove, { passive: false })
    el.addEventListener('touchend', onTouchEnd, { passive: true })
    el.addEventListener('touchcancel', onTouchEnd, { passive: true })
    return () => {
      clearSettle()
      el.removeEventListener('touchstart', onTouchStart)
      el.removeEventListener('touchmove', onTouchMove)
      el.removeEventListener('touchend', onTouchEnd)
      el.removeEventListener('touchcancel', onTouchEnd)
    }
  }, [isAndroidShell, currentRoute.kind, tab, accountChecked, accessChecked, isAuthed, accessReady])

  const needsAuthAndTunnel = !(currentRoute.kind === 'tab' && (tab === 'loregate' || tab === 'bio-editor' || tab === 'leaderboard'))

  if (needsAuthAndTunnel && (!accountChecked || !accessChecked)) {
    const showTopbarSkeleton = isRouteWithTopbar(currentRoute.kind, tab) && !isAndroidShell
    return (
      <div className={`page orbit-page${showTopbarSkeleton ? ' has-topbar' : ''}`}>
        {showTopbarSkeleton && (
          <header className="orbit-discover-topbar" aria-hidden="true">
            <div className="orbit-editor-topbar-center">
              {tab === 'scripts' || tab === 'create' || tab === 'edit' ? (
                <span className="orbit-topbar-page-title">
                  {tab === 'scripts' ? 'Scripts & Lorebooks' : tab === 'edit' ? 'Update character' : 'Create character'}
                </span>
              ) : (
                <div className="orbit-topbar-search-wrap">
                  <div className="loregate-search-box">
                    <IconSearch />
                    <input type="text" disabled value="" placeholder={tab === 'discover' ? 'Search characters or Paste link' : tab === 'characters' ? 'Filter your characters…' : tab === 'leaderboard' ? 'Search creators…' : 'Paste character URL or UUID…'} readOnly />
                  </div>
                </div>
              )}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }} aria-hidden="true">
              <span className="orbit-skel-bar" style={{ width: 32, height: 32, borderRadius: 8 }} />
              <span className="orbit-skel-bar" style={{ width: 32, height: 32, borderRadius: 8 }} />
              <button type="button" className="orbit-topbar-refresh-btn spinning" disabled aria-label="Loading">
                <IconReload />
              </button>
            </div>
          </header>
        )}
        <div className="pagebody wide orbit-wide">
          {tab === 'discover' ? (
            <>
              <OrbitMyChatsStripSkeleton />
              <div className="orbit-toolbar" aria-hidden="true">
                <span className="orbit-skel-bar" style={{ width: 392, height: 30, borderRadius: 8 }} />
                <span className="orbit-skel-bar" style={{ width: 196, height: 30, borderRadius: 8 }} />
                <span className="orbit-skel-bar" style={{ width: 108, height: 30, borderRadius: 8 }} />
                <div className="orbit-toolbar-end">
                  <span className="orbit-skel-bar" style={{ width: 112, height: 30, borderRadius: 8 }} />
                </div>
              </div>
              <OrbitCardSkeletonGrid count={12} />
            </>
          ) : tab === 'chats' ? (
            <div className="orbit-chats-shell" aria-busy="true" aria-label="Loading chats">
              <div className="orbit-chats-main" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 }}>
                  <span className="orbit-skel-bar" style={{ width: 180, height: 14, borderRadius: 5 }} />
                  <span className="orbit-skel-bar" style={{ width: 106, height: 32, borderRadius: 8 }} />
                </div>
                {Array.from({ length: 7 }, (_, idx) => (
                  <div
                    key={idx}
                    className="orbit-surface"
                    style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 14px', borderRadius: 11 }}
                  >
                    <span className="orbit-skel-bar" style={{ width: 44, height: 44, borderRadius: 8, flexShrink: 0 }} />
                    <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 7 }}>
                      <span className="orbit-skel-bar" style={{ width: idx % 2 === 0 ? '36%' : '52%', height: 13, borderRadius: 5 }} />
                      <span className="orbit-skel-bar" style={{ width: 64, height: 10, borderRadius: 4 }} />
                    </div>
                    <span className="orbit-skel-bar" style={{ width: 14, height: 14, borderRadius: 4, flexShrink: 0 }} />
                  </div>
                ))}
              </div>
              <aside className="orbit-scripts-rail orbit-chats-rail" aria-hidden="true">
                <span className="orbit-skel-bar" style={{ width: '100%', height: 36, borderRadius: 8 }} />
                <div className="orbit-chats-rail-nav" style={{ marginTop: 10 }}>
                  {[100, 92, 96, 84].map((w, i) => (
                    <span key={i} className="orbit-skel-bar" style={{ width: `${w}%`, height: 30, borderRadius: 7 }} />
                  ))}
                </div>
                <div className="orbit-chats-rail-divider" />
                <div className="orbit-chats-folders-head">
                  <span className="orbit-skel-bar" style={{ width: 62, height: 11, borderRadius: 4 }} />
                  <span className="orbit-skel-bar" style={{ width: 22, height: 22, borderRadius: 6 }} />
                </div>
                <span className="orbit-skel-bar" style={{ width: '100%', height: 28, borderRadius: 6, marginTop: 6 }} />
              </aside>
            </div>
          ) : tab === 'following' ? (
            <>
              <div className="orbit-follow-strip" aria-hidden="true" style={{ marginBottom: 14 }}>
                {Array.from({ length: 7 }, (_, idx) => (
                  <span
                    key={idx}
                    className="orbit-skel-bar"
                    style={{ width: 112 + (idx % 3) * 22, height: 34, borderRadius: 9, flexShrink: 0 }}
                  />
                ))}
              </div>
              <OrbitCardSkeletonGrid count={10} />
            </>
          ) : tab === 'library' ? (
            <div className="orbit-chats-shell" aria-busy="true" aria-label="Loading library">
              <div className="orbit-chats-main orbit-lib-main">
                <OrbitCardSkeletonGrid count={8} />
              </div>
              <aside className="orbit-scripts-rail orbit-chats-rail" aria-hidden="true">
                <span className="orbit-skel-bar" style={{ width: '100%', height: 36, borderRadius: 8 }} />
                <div className="orbit-chats-rail-nav" style={{ marginTop: 10 }}>
                  <span className="orbit-skel-bar" style={{ width: '100%', height: 30, borderRadius: 7 }} />
                  <span className="orbit-skel-bar" style={{ width: '92%', height: 30, borderRadius: 7 }} />
                </div>
                <div className="orbit-chats-rail-divider" />
                <div className="orbit-chats-folders-head">
                  <span className="orbit-skel-bar" style={{ width: 62, height: 11, borderRadius: 4 }} />
                  <span className="orbit-skel-bar" style={{ width: 22, height: 22, borderRadius: 6 }} />
                </div>
                <span className="orbit-skel-bar" style={{ width: '100%', height: 28, borderRadius: 6, marginTop: 6 }} />
              </aside>
            </div>
          ) : tab === 'personas' ? (
            <div className="orbit-chats-shell orbit-personas-shell" aria-busy="true" aria-label="Loading personas">
              <div className="orbit-chats-main orbit-personas-main">
                <OrbitCardSkeletonGrid count={8} />
              </div>
              <aside className="orbit-scripts-rail orbit-chats-rail" aria-hidden="true">
                <span className="orbit-skel-bar" style={{ width: '100%', height: 36, borderRadius: 8 }} />
                <span className="orbit-skel-bar" style={{ width: '100%', height: 34, borderRadius: 8, marginTop: 8 }} />
                <div className="orbit-chats-rail-divider" />
                <div className="orbit-chats-folders-head">
                  <span className="orbit-skel-bar" style={{ width: 58, height: 11, borderRadius: 4 }} />
                  <span className="orbit-skel-bar" style={{ width: 22, height: 22, borderRadius: 6 }} />
                </div>
                <div className="orbit-chats-rail-nav" style={{ marginTop: 6 }}>
                  {Array.from({ length: 4 }, (_, i) => (
                    <span key={i} className="orbit-skel-bar" style={{ width: '100%', height: 28, borderRadius: 6 }} />
                  ))}
                </div>
              </aside>
            </div>
          ) : (
            <OrbitCardSkeletonGrid count={12} />
          )}
        </div>
      </div>
    )
  }

  if (needsAuthAndTunnel && (!isAuthed || !accessReady)) {
    const providerLabel = isTailscaleProvider ? 'Tailscale' : 'Cloudflare'
    const accessInstalled = Boolean(accessStatus?.installed)
    const gateHeadline = !isAuthed && !accessReady
      ? 'Set up Orbit'
      : !isAuthed
        ? 'Sign in with JanitorAI'
        : isTailscaleProvider
          ? 'Connect Tailscale'
          : 'Set up Cloudflare Tunnel'
    return (
      <>
        <div className="page orbit-page orbit-gate-page">
          {!syncOverlay && <OrbitFlock />}
          <div className="pagebody wide orbit-wide orbit-gate-wrap">
            <div className="orbit-gate rise">
              <h1><AsciiHeadline text={gateHeadline} /></h1>
              <p className="orbit-gate-sub">
                Connect your JanitorAI account and pick a remote tunnel to enter Orbit. Your tunnel starts automatically in the background.
              </p>
              {account?.expired && (
                <div className="orbit-gate-warn">
                  Your previous JanitorAI session expired and could not auto-refresh. Sign in again below to continue.
                </div>
              )}

              <div className="orbit-surface orbit-gate-card orbit-gate-steps">
                {/* Step 1: JanitorAI */}
                <div className={`orbit-gate-step${isAuthed ? ' done' : ''}`}>
                  <div className="orbit-gate-step-head">
                    <div className="orbit-gate-step-title">
                      <span className={`orbit-gate-check${isAuthed ? ' done' : ''}`} aria-hidden="true">
                        {isAuthed ? <IconCheck /> : '1'}
                      </span>
                      <div>
                        <h3>JanitorAI Account</h3>
                        <p className="quiet">
                          {isAuthed
                            ? `Signed in${account?.username ? ` as @${account.username.replace(/^@/, '')}` : account?.email ? ` (${account.email})` : ''}`
                            : 'Sign in directly using Sunless’s isolated browser window. Auto-refresh stays enabled.'}
                        </p>
                      </div>
                    </div>
                    {isAuthed && (
                      <span className="orbit-gate-pill done">
                        <IconCheck /> Connected
                      </span>
                    )}
                  </div>

                  {!isAuthed && (
                    <>
                      <button
                        type="button"
                        className="btn big"
                        style={{ width: '100%', justifyContent: 'center' }}
                        disabled={gateBusy}
                        onClick={() => void handleBrowserLogin()}
                      >
                        {gateBusy ? (
                          <>
                            <Loader size={14} /> Waiting for sign-in…
                          </>
                        ) : (
                          <>
                            <IconGoogle /> Sign in with JanitorAI
                          </>
                        )}
                      </button>

                      {gateStep && (
                        <span className="quiet" style={{ font: '11.5px var(--mono)', textAlign: 'center' }}>
                          {gateStep}
                        </span>
                      )}

                      {!isAndroidShell && (
                      <div className="orbit-gate-paste-wrap">
                        <button
                          type="button"
                          className="lg-wiki-textbtn orbit-gate-paste-toggle"
                          disabled={gateBusy}
                          onClick={() => setGatePasteOpen((v) => !v)}
                        >
                          {gatePasteOpen ? 'Hide browser session import' : 'Using email/password? Import session from browser'}
                        </button>

                        {gatePasteOpen && (
                          <div className="orbit-gate-paste-body">
                            <div className="orbit-options-import-hint">
                              <span>Sign in on janitorai.com, run the script in DevTools Console (F12), close the tab, and paste below.</span>
                              <button
                                type="button"
                                className="lg-wiki-textbtn"
                                onClick={() => {
                                  void navigator.clipboard.writeText(ORBIT_EXTRACTION_SCRIPT)
                                  setGateCopiedScript(true)
                                  setTimeout(() => setGateCopiedScript(false), 1800)
                                }}
                              >
                                {gateCopiedScript ? 'Copied' : 'Copy Script'}
                              </button>
                            </div>
                            <div className="orbit-options-import-row">
                              <input
                                type={gatePasteShow ? 'text' : 'password'}
                                className="orbit-options-import-input"
                                placeholder="Paste extracted session JSON…"
                                value={gatePasteRaw}
                                disabled={gateBusy}
                                onChange={(e) => setGatePasteRaw(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' && gatePasteRaw.trim()) void handleConnectSession(gatePasteRaw)
                                }}
                              />
                              <button
                                type="button"
                                className="lg-wiki-textbtn"
                                disabled={gateBusy}
                                onClick={() => setGatePasteShow((v) => !v)}
                              >
                                {gatePasteShow ? 'Hide' : 'Show'}
                              </button>
                              <button
                                type="button"
                                className="btn small"
                                disabled={gateBusy || !gatePasteRaw.trim()}
                                onClick={() => void handleConnectSession(gatePasteRaw)}
                              >
                                Connect
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                      )}
                    </>
                  )}
                </div>

                <div className="orbit-gate-divider" />

                {/* Step 2: Remote Access (Cloudflare or Tailscale) */}
                <div className={`orbit-gate-step${accessReady ? ' done' : ''}`}>
                  <div className="orbit-gate-step-head">
                    <div className="orbit-gate-step-title">
                      <span className={`orbit-gate-check${accessReady ? ' done' : ''}`} aria-hidden="true">
                        {accessReady ? <IconCheck /> : '2'}
                      </span>
                      <div>
                        <h3>{isTailscaleProvider ? 'Tailscale Access' : 'Cloudflare Tunnel'}</h3>
                        <p className="quiet">
                          {accessReady
                            ? isTailscaleProvider
                              ? 'Signed in — your permanent tunnel starts automatically in the background.'
                              : 'Ready — starts automatically in the background with no account needed.'
                            : isTailscaleProvider
                              ? !accessInstalled
                                ? 'Install Tailscale once for a permanent HTTPS link for Orbit proxy routes.'
                                : 'Sign in to Tailscale once for your permanent HTTPS link. Checks off automatically.'
                              : 'No account needed — downloads cloudflared once and creates an HTTPS link (rotates on restart).'}
                        </p>
                      </div>
                    </div>
                    {accessReady && (
                      <span className="orbit-gate-pill done">
                        <IconCheck /> Ready
                      </span>
                    )}
                  </div>

                  {!accessReady && (
                    <>
                      {!isAndroidShell && (
                      <div className="seg" role="group" aria-label="Tunnel provider" style={{ alignSelf: 'flex-start' }}>
                        <button
                          type="button"
                          className={!isTailscaleProvider ? 'on' : ''}
                          disabled={accessBusy}
                          onClick={() => void handleSwitchAccessProvider('cloudflare')}
                        >
                          Cloudflare
                        </button>
                        <button
                          type="button"
                          className={isTailscaleProvider ? 'on' : ''}
                          disabled={accessBusy}
                          onClick={() => void handleSwitchAccessProvider('tailscale')}
                        >
                          Tailscale
                        </button>
                      </div>
                      )}

                      <button
                        type="button"
                        className="btn big"
                        style={{ width: '100%', justifyContent: 'center' }}
                        disabled={accessBusy}
                        onClick={() => void handleSetupAccess()}
                      >
                        {accessBusy ? (
                          <>
                            <Loader size={14} /> {!accessInstalled ? `Installing ${providerLabel}…` : isTailscaleProvider ? 'Opening Tailscale sign-in…' : 'Starting Cloudflare…'}
                          </>
                        ) : isTailscaleProvider && tailscaleWaiting ? (
                          <>
                            <Loader size={14} /> Waiting for Tailscale sign-in…
                          </>
                        ) : !accessInstalled ? (
                          `Install ${providerLabel}`
                        ) : isTailscaleProvider ? (
                          'Sign in to Tailscale'
                        ) : (
                          'Start Cloudflare'
                        )}
                      </button>

                      {accessStatus?.error && (
                        <span className="quiet" style={{ font: '11.5px var(--mono)', textAlign: 'center', color: 'var(--amber)' }}>
                          {accessStatus.error}
                        </span>
                      )}
                      {isTailscaleProvider && tailscaleWaiting && !accessStatus?.error && (
                        <span className="quiet" style={{ font: '11.5px var(--mono)', textAlign: 'center' }}>
                          Finish sign-in in your browser — Orbit will unlock automatically.
                        </span>
                      )}
                    </>
                  )}
                </div>
              </div>

              {!isAuthed && savedAccounts.length > 0 && (
                <div className="orbit-gate-saved">
                  <div className="orbit-gate-saved-kicker">Saved Accounts</div>
                  <div className="orbit-gate-saved-list">
                    {savedAccounts.map((sa) => {
                      const cleanHandle = (sa.username || sa.email || sa.userId).replace(/^@/, '')
                      const init = cleanHandle.trim().slice(0, 1).toUpperCase() || '?'
                      return (
                        <div key={sa.userId} className="orbit-gate-saved-row">
                          <div className="orbit-gate-saved-id">
                            {sa.avatar && !gateBrokenAvatars[`${sa.userId}:${sa.avatar}`] ? (
                              <img
                                className="orbit-gate-saved-av"
                                src={sa.avatar}
                                alt=""
                                onError={() => setGateBrokenAvatars((prev) => ({ ...prev, [`${sa.userId}:${sa.avatar}`]: true }))}
                              />
                            ) : (
                              <div className="orbit-gate-saved-av fallback" aria-hidden="true">{init}</div>
                            )}
                            <div className="orbit-gate-saved-meta">
                              <span className="orbit-gate-saved-handle">@{cleanHandle}</span>
                              <span className={`orbit-gate-saved-sub${sa.expired && !sa.canRefresh ? ' warn' : ''}`}>
                                {sa.expired && !sa.canRefresh ? 'Session expired' : 'Persistent session'}
                              </span>
                            </div>
                          </div>
                          <button
                            type="button"
                            className="btn small"
                            disabled={gateBusy}
                            onClick={() => void handleSwitchAccount(sa.userId)}
                          >
                            Switch
                          </button>
                        </div>
                      )
                    })}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
        {syncOverlayPortal}
      </>
    )
  }

  const hasOrbitTopbar = isRouteWithTopbar(currentRoute.kind, tab)
  const topbarIsDiscover = currentRoute.kind === 'tab' && tab === 'discover'
  const topbarIsCharacters = currentRoute.kind === 'tab' && tab === 'characters'
  const topbarIsLeaderboard = currentRoute.kind === 'tab' && tab === 'leaderboard'
  const topbarVal = topbarIsDiscover
    ? q
    : topbarIsCharacters
      ? myCharFilter
      : topbarIsLeaderboard
        ? leaderboardFilter
        : jumpInput
  const isTopbarBusy =
    topbarRefreshing ||
    (currentRoute.kind === 'tab' && tab === 'discover' && (discoverMode === 'creators' ? loadingCreators : loadingFeed)) ||
    (currentRoute.kind === 'tab' && tab === 'following' && loadingFollowing) ||
    (currentRoute.kind === 'tab' && tab === 'library' && loadingLibrary) ||
    (currentRoute.kind === 'tab' && tab === 'characters' && (loadingMyCharacters || syncingMyCharacters)) ||
    (currentRoute.kind === 'tab' && tab === 'leaderboard' && loadingLeaderboard)

  const handleTopbarRefresh = async () => {
    if (topbarRefreshing) return
    if (currentRoute.kind === 'creator') {
      setCreatorRefreshSeq((n) => n + 1)
      return
    }
    if (tab === 'leaderboard') {
      setLeaderboardRefreshSeq((n) => n + 1)
      return
    }
    setTopbarRefreshing(true)
    try {
      if (tab === 'discover') {
        forceRefreshRef.current = true
        setLoadingFeed(true)
        setPage(1)
        setFeedEpoch((e) => e + 1)
      } else if (tab === 'chats') {
        const synced = (await desk.call('orbit:sessions:sync')) as OrbitChatSession[]
        if (Array.isArray(synced)) {
          setSessions(synced)
          say(`Synced ${synced.length} chat${synced.length === 1 ? '' : 's'} from JanitorAI`)
        }
      } else if (tab === 'following') {
        setLoadingFollowing(true)
        setFollowingError('')
        try {
          const fol = (await desk.call('orbit:following:sync')) as {
            ok: boolean
            ids: string[]
            creators: OrbitCreator[]
            error?: string
          }
          if (fol) {
            setFollowingIds(fol.ids || [])
            setFollowingCreators(fol.creators || [])
            if (!fol.ok && fol.error) say(fol.error)
            if ((fol.ids || []).length > 0) {
              const res = (await desk.call('orbit:following:feed', {
                page: followingPage,
                pageSize: GRID_PAGE_SIZE,
                forceRefresh: true,
              })) as {
                items: OrbitCard[]
                total?: number
                hasMore?: boolean
                source?: string
              }
              if (res && Array.isArray(res.items)) {
                setFollowingPages((prev) => ({ ...prev, [followingPage]: res.items }))
                setFollowingTotal(Number(res.total ?? res.items.length) || 0)
                setFollowingHasMore(Boolean(res.hasMore))
                setFollowingOffline(res.source === 'local_vault')
                setFollowingFetched(true)
              } else {
                setFollowingError('Could not load Following feed.')
              }
            }
          }
        } catch (e) {
          setFollowingError(e instanceof Error ? e.message : 'Could not refresh Following feed.')
        } finally {
          setLoadingFollowing(false)
        }
      } else if (tab === 'library') {
        setLoadingLibrary(true)
        try {
          const res = (await desk.call('orbit:library:syncDetailed')) as {
            ok: boolean
            complete: boolean
            cards: OrbitCard[]
            error?: string
          }
          if (Array.isArray(res?.cards)) setLibrary(res.cards)
          if (res?.ok) {
            say(`Synced ${res.cards.length} favorite${res.cards.length === 1 ? '' : 's'} from JanitorAI`)
          } else {
            say(res?.error || 'Could not sync favorites from JanitorAI')
          }
        } catch (e) {
          say(e instanceof Error ? e.message : 'Could not sync favorites from JanitorAI')
        } finally {
          setLoadingLibrary(false)
        }
      } else if (tab === 'personas') {
        await syncPersonasFromUpstream(false)
      } else if (tab === 'characters') {
        setLoadingMyCharacters(true)
        setSyncingMyCharacters(true)
        myCharLoadedPagesRef.current = new Set()
        setMyCharPage(1)
        setMyCharPageLoading(false)
        try {
          const res = (await desk.call('orbit:characters:syncDetailed')) as {
            ok: boolean
            complete: boolean
            cards: OrbitCard[]
            error?: string
          }
          if (res && Array.isArray(res.cards)) {
            setMyCharacters(res.cards)
            if (res.ok) {
              say(`Synced ${res.cards.length} created character${res.cards.length === 1 ? '' : 's'} from JanitorAI`)
            } else {
              say(res.error || 'Could not sync all characters from JanitorAI')
            }
          }
        } finally {
          setLoadingMyCharacters(false)
          setSyncingMyCharacters(false)
        }
      } else if (tab === 'options') {
        setOptionsRefreshSeq((n) => n + 1)
        await loadVaultState()
      }
    } catch {
      say('Refresh failed')
    } finally {
      setTopbarRefreshing(false)
    }
  }
  handleTopbarRefreshRef.current = handleTopbarRefresh

  const ptrProgress = Math.min(1, ptrPullPx / 60)

  return (
    <div className={`page orbit-page${currentRoute.kind === 'chat' ? ' in-chat' : ''}${tab === 'options' && currentRoute.kind === 'tab' ? ' in-options' : ''}${tab === 'loregate' && currentRoute.kind === 'tab' ? ' in-loregate' : ''}${hasOrbitTopbar ? ' has-topbar' : ''}`}>
      {tab === 'options' && currentRoute.kind === 'tab' && <JellyfishFlock className="orbit-options-flock" />}
      {isAndroidShell && isAuthed && (
        <div className="orbit-android-notifs-host">
          <OrbitNotifsButton
            accountId={account?.userId}
            onOpenBotId={openBotId}
            onOpenCreator={openCreator}
          />
        </div>
      )}
      {isAndroidShell && hasOrbitTopbar && mobileSearchOpen && (
        <div className="orbit-mobile-search-bar">
          <div className="loregate-search-box">
            <IconSearch />
            <input
              ref={discoverSearchRef}
              type="text"
              value={topbarVal}
              onChange={(e) => {
                if (topbarIsDiscover) {
                  setQ(e.target.value)
                  setPage(1)
                } else if (topbarIsCharacters) {
                  setMyCharFilter(e.target.value)
                } else if (topbarIsLeaderboard) {
                  setLeaderboardFilter(e.target.value)
                } else {
                  setJumpInput(e.target.value)
                }
              }}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  setMobileSearchOpen(false)
                  return
                }
                if (topbarIsCharacters || topbarIsLeaderboard || e.key !== 'Enter' || !topbarVal.trim()) return
                if (topbarIsDiscover && !looksLikeBotRef(q)) return
                void handleResolve(topbarIsDiscover ? q : undefined)
              }}
              placeholder={
                topbarIsDiscover
                  ? discoverMode === 'creators'
                    ? 'Search creators or paste link'
                    : discoverMode === 'archive-characters'
                      ? 'Search archived characters…'
                      : discoverMode === 'archive-creators'
                        ? 'Search archived creators…'
                        : 'Search characters or paste link…'
                  : 'Paste character URL or UUID…'
              }
              aria-label="Search Orbit"
            />
            {topbarVal && (
              <button
                type="button"
                className="loregate-search-clear"
                onClick={() => {
                  if (topbarIsDiscover) {
                    setQ('')
                    setPage(1)
                  } else if (topbarIsCharacters) {
                    setMyCharFilter('')
                  } else if (topbarIsLeaderboard) {
                    setLeaderboardFilter('')
                  } else {
                    setJumpInput('')
                  }
                }}
                aria-label="Clear search"
              >
                ×
              </button>
            )}
          </div>
          {!topbarIsCharacters && !topbarIsLeaderboard && (topbarIsDiscover ? looksLikeBotRef(q) : Boolean(jumpInput.trim())) && (
            <button
              type="button"
              className="btn small"
              disabled={resolving}
              onClick={() => void handleResolve(topbarIsDiscover ? q : undefined)}
            >
              {resolving ? <Loader size={12} /> : 'Open'}
            </button>
          )}
          <button
            type="button"
            className="orbit-mobile-search-close"
            onClick={() => setMobileSearchOpen(false)}
            aria-label="Close search"
          >
            ×
          </button>
        </div>
      )}
      {isAndroidShell && currentRoute.kind !== 'chat' && ptrPhase !== 'idle' && (
        <div
          className={`orbit-ptr-wrap${ptrPhase === 'settling' || ptrPhase === 'refreshing' ? ' spring' : ''}`}
          style={{
            transform: `translate3d(-50%, ${ptrPhase === 'settling' ? -46 : Math.round(ptrPullPx - 36)}px, 0) scale(${ptrPhase === 'settling' ? 0.72 : 0.75 + ptrProgress * 0.25})`,
            opacity: ptrPhase === 'settling' ? 0 : Math.min(1, ptrProgress * 1.15),
          }}
          aria-hidden="true"
        >
          <div className={`orbit-ptr-pill${ptrPhase === 'refreshing' ? ' spinning' : ''}${ptrPhase === 'ready' ? ' ready' : ''}`}>
            <span
              className="orbit-ptr-icon"
              style={ptrPhase === 'refreshing' ? undefined : { transform: `rotate(${Math.round(ptrPullPx * 4.5)}deg)` }}
            >
              <IconReload />
            </span>
          </div>
        </div>
      )}
      {hasOrbitTopbar && !isAndroidShell && (
        <header className="orbit-discover-topbar">
          {currentRoute.kind === 'creator' && (
            <button
              type="button"
              className="orbit-topbar-back-btn"
              onClick={popRoute}
              title="Back"
              aria-label="Back"
            >
              <IconBack />
              <span>Back</span>
            </button>
          )}
          <div className="orbit-editor-topbar-center">
            {currentRoute.kind === 'tab' && (tab === 'scripts' || tab === 'create' || tab === 'edit') ? (
              <span className="orbit-topbar-page-title">
                {tab === 'scripts'
                  ? 'Scripts & Lorebooks'
                  : tab === 'edit'
                    ? (editSession?.botName ? `Update ${editSession.botName}` : 'Update character')
                    : 'Create character'}
              </span>
            ) : (
            <div className="orbit-topbar-search-wrap">
              <div className="loregate-search-box">
                <IconSearch />
                <input
                  ref={discoverSearchRef}
                  type="text"
                  value={topbarVal}
                  onChange={(e) => {
                    if (topbarIsDiscover) {
                      setQ(e.target.value)
                      setPage(1)
                    } else if (topbarIsCharacters) {
                      setMyCharFilter(e.target.value)
                    } else if (topbarIsLeaderboard) {
                      setLeaderboardFilter(e.target.value)
                    } else {
                      setJumpInput(e.target.value)
                    }
                  }}
                  onKeyDown={(e) => {
                    if (topbarIsCharacters || topbarIsLeaderboard || e.key !== 'Enter' || !topbarVal.trim()) return
                    if (topbarIsDiscover && !looksLikeBotRef(q)) return
                    void handleResolve(topbarIsDiscover ? q : undefined)
                  }}
                  placeholder={
                    topbarIsDiscover
                      ? discoverMode === 'creators'
                        ? 'Search creators or paste link'
                        : discoverMode === 'archive-characters'
                          ? 'Search archived characters (deleted & backed up bots)'
                          : discoverMode === 'archive-creators'
                            ? 'Search archived creators…'
                            : 'Search characters or Paste link'
                      : topbarIsCharacters
                        ? 'Filter your characters…'
                        : topbarIsLeaderboard
                          ? 'Search creators…'
                          : 'Paste character URL or UUID…'
                  }
                  aria-label={
                    topbarIsDiscover
                      ? 'Search characters or Paste link'
                      : topbarIsCharacters
                        ? 'Filter your characters'
                        : topbarIsLeaderboard
                          ? 'Search creators'
                          : 'Paste character URL or UUID'
                  }
                />
                {topbarVal && (
                  <button
                    type="button"
                    className="loregate-search-clear"
                    onClick={() => {
                      if (topbarIsDiscover) {
                        setQ('')
                        setPage(1)
                      } else if (topbarIsCharacters) {
                        setMyCharFilter('')
                      } else if (topbarIsLeaderboard) {
                        setLeaderboardFilter('')
                      } else {
                        setJumpInput('')
                      }
                    }}
                    aria-label="Clear search"
                  >
                    ×
                  </button>
                )}
              </div>
              {!topbarIsCharacters && !topbarIsLeaderboard && (topbarIsDiscover ? looksLikeBotRef(q) : Boolean(jumpInput.trim())) && (
                <button
                  type="button"
                  className="btn small"
                  disabled={resolving}
                  onClick={() => void handleResolve(topbarIsDiscover ? q : undefined)}
                >
                  {resolving ? (
                    <Loader size={12} />
                  ) : looksLikeInviteCode(topbarIsDiscover ? q : jumpInput) ? (
                    "Join friend's bot"
                  ) : (
                    'Open'
                  )}
                </button>
              )}
            </div>
            )}
          </div>

          {currentRoute.kind === 'creator' && creatorHasCustom && (
            <div className="seg orbit-topbar-mode-seg" aria-label="Profile view mode">
              <button
                type="button"
                className={creatorCustomMode ? 'on' : ''}
                onClick={() => setCreatorCustomMode(true)}
              >
                Custom
              </button>
              <button
                type="button"
                className={!creatorCustomMode ? 'on' : ''}
                onClick={() => setCreatorCustomMode(false)}
              >
                Default
              </button>
            </div>
          )}

          <OrbitCollabButton
            variant="icon"
            className="orbit-topbar-collab-btn"
            kind={tab === 'scripts' && pendingOpenScript ? 'script' : 'character'}
            targetId={tab === 'edit' && editSession ? editSession.botId : tab === 'scripts' && pendingOpenScript ? pendingOpenScript.id : 'draft'}
            targetName={tab === 'edit' && editSession ? editSession.botName : tab === 'scripts' && pendingOpenScript ? pendingOpenScript.name : 'Untitled character'}
            allowHost={tab === 'create' || tab === 'edit' || tab === 'characters' || tab === 'scripts'}
            collab={collab}
            onToast={say}
          />

          {isAuthed && (
            <OrbitNotifsButton
              accountId={account?.userId}
              onOpenBotId={openBotId}
              onOpenCreator={openCreator}
            />
          )}

          <button
            type="button"
            className={`orbit-topbar-refresh-btn${isTopbarBusy ? ' spinning' : ''}`}
            disabled={isTopbarBusy}
            onClick={() => void handleTopbarRefresh()}
            title="Refresh"
            aria-label="Refresh current page"
          >
            <IconReload />
          </button>
        </header>
      )}
      <div className="pagebody wide orbit-wide" ref={pageBodyRef}>
        {currentRoute.kind === 'chat' ? (
          <OrbitChatView
            sessionId={currentRoute.sessionId}
            personas={personas}
            activePersonaId={activePersonaId}
            allSessions={sessions}
            onBack={popRoute}
            onOpenBotId={openBotId}
            onOpenSession={(s) => replaceTopRoute({ kind: 'chat', sessionId: s.id, botId: s.botId })}
            onNewChat={(botId, fallback) => void handleStartNewChatByBotId(botId, fallback)}
            onSessionUpdated={() => { void desk.call('orbit:sessions').then((s) => setSessions((s as OrbitChatSession[]) || [])) }}
            say={say}
          />
        ) : currentRoute.kind === 'bot' ? (
          <OrbitBotDetail
            key={currentRoute.botId}
            botId={currentRoute.botId}
            initialBot={currentRoute.card}
            savedIds={savedSet}
            followingIds={followingSet}
            currentUserId={account?.userId}
            isOwned={myCharacters.some((c) => c.id === currentRoute.botId)}
            exclusiveCover={exclusiveCovers[currentRoute.botId.toLowerCase()] ?? null}
            exclusiveCovers={exclusiveCovers}
            showExclusiveCovers={showExclusiveCovers}
            coverCreator={coverCreator}
            onCoverChanged={handleCoverChanged}
            onRequestCovers={requestCovers}
            activePersonaName={activePersona?.name || 'User'}
            activePersonaPronouns={activePersona?.pronouns}
            onBack={popRoute}
            onOpenBot={openBot}
            onOpenCreator={openCreator}
            onToggleSave={toggleSave}
            onToggleFollow={(cid) => toggleFollow(cid)}
            onDownloadPng={handleDownloadPng}
            onStartChat={openStartChatPrompt}
            onOpenScript={(sc) => {
              setPendingOpenScript(sc)
              setRouteStack([])
              setTab('scripts')
            }}
            onBotUpdated={(updatedBot, charsList) => {
              if (Array.isArray(charsList)) setMyCharacters(charsList)
              else setMyCharacters((prev) => prev.map((c) => (c.id === updatedBot.id ? updatedBot : c)))
              setLibrary((prev) => prev.map((c) => (c.id === updatedBot.id ? updatedBot : c)))
              setItems((prev) => prev.map((c) => (c.id === updatedBot.id ? updatedBot : c)))
              setFollowingPages((prev) => {
                const next: Record<number, OrbitCard[]> = {}
                for (const [k, rows] of Object.entries(prev)) {
                  next[Number(k)] = rows.map((c) => (c.id === updatedBot.id ? updatedBot : c))
                }
                return next
              })
            }}
            say={say}
          />
        ) : currentRoute.kind === 'creator' ? (
          <>
            {isAndroidShell && (
              <div className="orbit-mobile-creator-bar">
                <button type="button" className="orbit-mobile-back-btn" onClick={popRoute}>
                  <IconBack />
                  <span>Back</span>
                </button>
                {creatorHasCustom && (
                  <div className="seg" aria-label="Profile view mode">
                    <button
                      type="button"
                      className={creatorCustomMode ? 'on' : ''}
                      onClick={() => setCreatorCustomMode(true)}
                    >
                      Custom
                    </button>
                    <button
                      type="button"
                      className={!creatorCustomMode ? 'on' : ''}
                      onClick={() => setCreatorCustomMode(false)}
                    >
                      Default
                    </button>
                  </div>
                )}
              </div>
            )}
            <OrbitCreatorView
            creatorId={currentRoute.creatorId}
            savedIds={savedSet}
            following={followingSet.has(currentRoute.creatorId)}
            refreshSeq={creatorRefreshSeq}
            customMode={creatorCustomMode}
            exclusiveCovers={exclusiveCovers}
            showExclusiveCovers={showExclusiveCovers}
            onRequestCovers={requestCovers}
            onHasCustomChange={setCreatorHasCustom}
            onOpenBot={openBot}
            onOpenBotId={openBotId}
            onOpenCreator={openCreator}
            onToggleSave={toggleSave}
            onDownloadPng={handleDownloadPng}
            onToggleFollow={toggleFollow}
            say={say}
          />
          </>
        ) : tab === 'create' ? (
          <OrbitCreateCharacterView
            account={account}
            fallbackCreatorName={
              myCharacters.find((c) => c.creatorName && c.creatorName !== 'Creator')?.creatorName
            }
            fallbackCreatorAvatar={myCharacters.find((c) => c.creatorAvatar)?.creatorAvatar}
            section={createSection}
            onSectionChange={onCreateSectionChange}
            activePersonaName={activePersona?.name || 'User'}
            activePersonaPronouns={activePersona?.pronouns}
            coverCreator={coverCreator}
            onCoverChanged={handleCoverChanged}
            onBack={() => setTab('characters')}
            onCreated={(bot, chars) => {
              setMyCharacters(chars.length > 0 ? chars : [bot, ...myCharacters])
              setTab('characters')
              pushRoute({ kind: 'bot', botId: bot.id, card: bot })
            }}
            say={say}
          />
        ) : tab === 'edit' && editSession ? (
          <OrbitCreateCharacterView
            key={`edit:${editSession.botId}`}
            mode="edit"
            editSession={editSession}
            account={account}
            fallbackCreatorName={
              myCharacters.find((c) => c.creatorName && c.creatorName !== 'Creator')?.creatorName
            }
            fallbackCreatorAvatar={myCharacters.find((c) => c.creatorAvatar)?.creatorAvatar}
            section={editSection}
            onSectionChange={onEditSectionChange}
            activePersonaName={activePersona?.name || 'User'}
            activePersonaPronouns={activePersona?.pronouns}
            exclusiveCover={exclusiveCovers[editSession.botId.toLowerCase()] ?? null}
            coverCreator={coverCreator}
            onCoverChanged={handleCoverChanged}
            onBack={() => setTab('characters')}
            onCancelEdit={handleCancelEdit}
            onCreated={() => {}}
            onUpdated={(updatedBot, chars) => {
              if (Array.isArray(chars) && chars.length > 0) setMyCharacters(chars)
              else setMyCharacters((prev) => prev.map((c) => (c.id === updatedBot.id ? updatedBot : c)))
              setLibrary((prev) => prev.map((c) => (c.id === updatedBot.id ? updatedBot : c)))
              setItems((prev) => prev.map((c) => (c.id === updatedBot.id ? updatedBot : c)))
              setFollowingPages((prev) => {
                const next: Record<number, OrbitCard[]> = {}
                for (const [k, rows] of Object.entries(prev)) {
                  next[Number(k)] = rows.map((c) => (c.id === updatedBot.id ? updatedBot : c))
                }
                return next
              })
              setEditSession(null)
              onEditingBotChange?.(null)
              setTab('characters')
              pushRoute({ kind: 'bot', botId: updatedBot.id, card: updatedBot })
            }}
            say={say}
          />
        ) : tab === 'scripts' ? (
          <OrbitScriptsView
            myCharacters={myCharacters}
            personas={personas}
            activePersonaId={activePersonaId}
            editorSection={scriptSection ?? 'entries'}
            onEditorSectionChange={onScriptSectionChange}
            onEditorOpenChange={(open) => {
              setScriptEditorOpenLocal(open)
              onScriptEditorOpenChange?.(open)
            }}
            initialScript={pendingOpenScript}
            onInitialScriptConsumed={() => setPendingOpenScript(null)}
            say={say}
            onCountChange={setScriptsCount}
          />
        ) : tab === 'media' ? (
          <OrbitMediaLibraryView say={say} />
        ) : tab === 'bio-editor' ? (
          <OrbitBioEditorView say={say} />
        ) : tab === 'options' ? (
          <OrbitOptionsView
            refreshSeq={optionsRefreshSeq}
            onSwitchAccount={handleSwitchAccount}
            onAddOrReconnect={() => handleBrowserLogin({ freshAccount: true })}
            onReconnect={() => handleBrowserLogin({ freshAccount: false })}
            onConnectSession={handleConnectSession}
            onAccountsUpdated={(list) => setSavedAccounts(list)}
            onOpenBotId={openBotId}
            onOpenCreator={openCreator}
            showExclusiveCovers={showExclusiveCovers}
            onToggleExclusiveCovers={handleToggleExclusiveCovers}
            coverCreator={coverCreator}
            onCoverCreatorChange={setCoverCreator}
            onAccountChange={(next) => {
              authEpochRef.current += 1
              setAccount(next)
              if (next.connected && !next.expired) {
                void loadVaultState().then(() => warmAuthenticatedFeed())
              } else {
                clearAccountScopedUiState()
                void (desk.call('orbit:accounts:list') as Promise<OrbitSavedAccountSummary[]>)
                  .then((list) => setSavedAccounts(Array.isArray(list) ? list : []))
                  .catch(() => {})
              }
            }}
            say={say}
          />
        ) : tab === 'loregate' ? null : (
          <>
            {!hasOrbitTopbar && (
            <header className="orbit-hero rise">
              <div className="orbit-hero-left">
                <h1><AsciiHeadline text={SECTION_META[tab].title} /></h1>
                <p>{SECTION_META[tab].subtitle}</p>
              </div>

              {tab === 'characters' ? (
                <div className="orbit-resolve-bar">
                  <label className="orbit-resolve-input">
                    <IconSearch />
                    <input
                      value={myCharFilter}
                      onChange={(e) => setMyCharFilter(e.target.value)}
                      placeholder="Filter your characters…"
                    />
                    {myCharFilter && (
                      <button
                        type="button"
                        className="iconbtn"
                        aria-label="Clear filter"
                        onClick={() => setMyCharFilter('')}
                        style={{ width: 20, height: 20, fontSize: 11 }}
                      >
                        ✕
                      </button>
                    )}
                  </label>
                </div>
              ) : (
                <div className="orbit-resolve-bar">
                  <label className="orbit-resolve-input">
                    <IconSearch />
                    <input
                      value={jumpInput}
                      onChange={(e) => setJumpInput(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter') void handleResolve() }}
                      placeholder="Paste character URL or UUID…"
                    />
                  </label>
                  <button type="button" className="btn small" disabled={resolving || !jumpInput.trim()} onClick={() => void handleResolve()}>
                    {resolving ? <Loader size={12} /> : 'Open'}
                  </button>
                </div>
              )}
            </header>
            )}

            {accessChecked &&
              accessStatus &&
              accessStatus.state !== 'online' &&
              accessStatus.state !== 'starting' &&
              (!isAndroidShell || !accessStatus.loggedIn || accessStatus.state === 'error') &&
              !accessBannerDismissed && (
              <div className="orbit-tunnel-strip" role="status">
                <span className="orbit-tunnel-dot" aria-hidden="true" />
                <span className="orbit-tunnel-title">
                  {!accessStatus.installed
                    ? `${isTailscaleProvider ? 'Tailscale' : 'Cloudflare'} not installed`
                    : isTailscaleProvider && (!accessStatus.loggedIn || accessStatus.state === 'needs_login')
                      ? 'Tailscale needs sign-in'
                      : `${isTailscaleProvider ? 'Tailscale' : 'Cloudflare'} offline`}
                </span>
                <span className="orbit-tunnel-msg">
                  {accessStatus.error || 'Proxy route paused'}
                </span>
                <div className="orbit-tunnel-actions">
                  {!isAndroidShell && !isTailscaleProvider && accessStatus.fallbackProvider === 'tailscale' && (
                    <button
                      type="button"
                      className="orbit-tunnel-btn is-primary"
                      disabled={accessBusy}
                      onClick={() => {
                        void (async () => {
                          setAccessBusy(true)
                          try {
                            await desk.call('access:provider', 'tailscale')
                            const next = (await desk.call('access:start')) as AccessStatus
                            setAccessStatus(next)
                            if (next.state === 'online') say('Switched to Tailscale')
                          } catch (e) {
                            say(e instanceof Error ? e.message : 'Failed to start Tailscale')
                          } finally {
                            setAccessBusy(false)
                          }
                        })()
                      }}
                    >
                      Use Tailscale
                    </button>
                  )}
                  <button
                    type="button"
                    className="orbit-tunnel-btn"
                    disabled={accessBusy}
                    onClick={handleSetupAccess}
                  >
                    {accessBusy ? (
                      <Loader size={11} />
                    ) : !accessStatus.installed ? (
                      'Install'
                    ) : isTailscaleProvider && (!accessStatus.loggedIn || accessStatus.state === 'needs_login') ? (
                      'Sign in'
                    ) : (
                      'Retry'
                    )}
                  </button>
                  <button
                    type="button"
                    className="orbit-tunnel-dismiss"
                    aria-label="Dismiss tunnel notice"
                    onClick={() => setAccessBannerDismissed(true)}
                  >
                    ×
                  </button>
                </div>
              </div>
            )}

            {tab === 'discover' && (
              <>
                {!q.trim() && discoverMode === 'characters' && sessions.length > 0 && (
                  <OrbitMyChatsStrip
                    sessions={sessions}
                    onOpenSession={(s) => pushRoute({ kind: 'chat', sessionId: s.id, botId: s.botId })}
                    onSeeAll={() => setTab('chats')}
                  />
                )}

                <div className="orbit-toolbar">
                  <div className="seg" role="group" aria-label="Search type">
                    <button
                      type="button"
                      className={discoverMode === 'characters' ? 'on' : ''}
                      onClick={() => {
                        if (discoverMode !== 'characters') {
                          setDiscoverMode('characters')
                          setPage(1)
                        }
                      }}
                    >
                      Characters
                    </button>
                    <button
                      type="button"
                      className={discoverMode === 'creators' ? 'on' : ''}
                      onClick={() => {
                        if (discoverMode !== 'creators') {
                          setDiscoverMode('creators')
                          setPage(1)
                        }
                      }}
                    >
                      Creators
                    </button>
                    <button
                      type="button"
                      className={discoverMode === 'archive-characters' ? 'on' : ''}
                      onClick={() => {
                        if (discoverMode !== 'archive-characters') {
                          setDiscoverMode('archive-characters')
                          setPage(1)
                        }
                      }}
                    >
                      Archived Characters
                    </button>
                    <button
                      type="button"
                      className={discoverMode === 'archive-creators' ? 'on' : ''}
                      onClick={() => {
                        if (discoverMode !== 'archive-creators') {
                          setDiscoverMode('archive-creators')
                          setPage(1)
                        }
                      }}
                    >
                      Archived Creators
                    </button>
                  </div>

                  {discoverMode === 'characters' && (
                    <>
                  <div className="seg">
                    <button
                      type="button"
                      className={sort === 'trending24' || sort === 'trending' ? 'on' : ''}
                      onClick={() => {
                        if (sort !== 'trending24' && sort !== 'trending') {
                          setSort('trending24')
                          setPage(1)
                        }
                      }}
                    >
                      Trending
                    </button>
                    {(['popular', 'latest'] as const).map((s) => (
                      <button
                        key={s}
                        type="button"
                        className={sort === s ? 'on' : ''}
                        onClick={() => { setSort(s); setPage(1) }}
                      >
                        {s === 'popular' ? 'Popular' : 'Latest'}
                      </button>
                    ))}
                  </div>

                  {(sort === 'trending24' || sort === 'trending') && (
                    <div className="seg" aria-label="Trending window">
                      <button
                        type="button"
                        className={sort === 'trending24' ? 'on' : ''}
                        onClick={() => { setSort('trending24'); setPage(1) }}
                      >
                        24h
                      </button>
                      <button
                        type="button"
                        className={sort === 'trending' ? 'on' : ''}
                        onClick={() => { setSort('trending'); setPage(1) }}
                      >
                        Weekly
                      </button>
                    </div>
                  )}

                  <div className="orbit-toolbar-end">
                    <ChoiceSelect
                      value={tag}
                      options={tagOptions}
                      onChange={(next) => { setTag(next); setPage(1) }}
                      placeholder="All tags"
                      ariaLabel="Filter by tag"
                      variant="compact"
                      minWidth={210}
                    />
                  </div>
                    </>
                  )}
                </div>

                {discoverMode === 'archive-characters' || discoverMode === 'archive-creators' ? (
                  <OrbitArchiveView
                    mode={discoverMode === 'archive-creators' ? 'creators' : 'characters'}
                    query={q}
                    refreshEpoch={feedEpoch}
                    savedIds={savedSet}
                    onOpenCard={(card) => pushRoute({ kind: 'bot', botId: card.id, card })}
                    onOpenCreator={openCreator}
                    onToggleSave={toggleSave}
                  />
                ) : discoverMode === 'creators' ? (
                  <>
                    {creatorsOffline && !loadingCreators && (
                      <div className="orbit-empty-note" role="status">
                        Could not reach JanitorAI creator search.
                      </div>
                    )}

                    {loadingCreators ? (
                      <div className="orbit-creator-search-grid" aria-hidden="true">
                        {Array.from({ length: 6 }).map((_, idx) => (
                          <div key={idx} className="orbit-creator-search-card">
                            <div className="orbit-creator-search-head">
                              <span className="orbit-skel-bar" style={{ width: 40, height: 40, borderRadius: 7 }} />
                              <div className="orbit-creator-search-meta" style={{ flex: 1 }}>
                                <span className="orbit-skel-bar" style={{ width: '48%', height: 12 }} />
                                <span className="orbit-skel-bar" style={{ width: '36%', height: 10, marginTop: 4 }} />
                              </div>
                              <span className="orbit-skel-bar" style={{ width: 64, height: 26, borderRadius: 6 }} />
                            </div>
                            <div className="orbit-creator-search-previews">
                              <span className="orbit-skel-bar orbit-creator-preview-tile" />
                              <span className="orbit-skel-bar orbit-creator-preview-tile" />
                              <span className="orbit-skel-bar orbit-creator-preview-tile" />
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : creatorItems.length === 0 ? (
                      <div className="orbit-empty">
                        <AsciiWaves className="orbit-empty-waves" />
                        <b>No creators matched</b>
                        <span className="quiet" style={{ fontSize: 12.5 }}>Try another creator username.</span>
                        {q.trim() && (
                          <button
                            type="button"
                            className="btn small quiet"
                            style={{ marginTop: 10 }}
                            onClick={() => {
                              setQ('')
                              setPage(1)
                            }}
                          >
                            Clear search
                          </button>
                        )}
                      </div>
                    ) : (
                      <>
                        <div className="orbit-creator-search-grid">
                          {creatorItems.map((cr) => {
                            const isFollowing = followingSet.has(cr.id)
                            const initial = (cr.username || '?').slice(0, 1).toUpperCase()
                            return (
                              <div key={cr.id} className="orbit-creator-search-card">
                                <div className="orbit-creator-search-head">
                                  <button
                                    type="button"
                                    className="orbit-creator-search-id"
                                    onClick={() => openCreator(cr.id)}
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
                                        <span>@{cr.username}</span>
                                        {(cr.isVerified || cr.plusBadge) && (
                                          <span className="orbit-creator-search-badge" title={cr.isVerified ? 'Verified creator' : 'Plus creator'}>
                                            <IconCheck />
                                          </span>
                                        )}
                                      </div>
                                      <div className="orbit-creator-search-stats">
                                        {compactCount(cr.followers)} followers · {cr.totalBots} {cr.totalBots === 1 ? 'bot' : 'bots'}
                                      </div>
                                    </div>
                                  </button>
                                  <button
                                    type="button"
                                    className={`btn small${isFollowing ? ' quiet' : ''}`}
                                    onClick={() =>
                                      void toggleFollow(cr.id, {
                                        id: cr.id,
                                        username: cr.username,
                                        displayName: cr.username,
                                        avatar: cr.avatar,
                                        bio: '',
                                        followers: cr.followers,
                                        totalBots: cr.totalBots,
                                        badges: [],
                                        updatedAt: Date.now(),
                                      })
                                    }
                                  >
                                    {isFollowing ? 'Following' : 'Follow'}
                                  </button>
                                </div>
                                <div className="orbit-creator-search-previews">
                                  {[0, 1, 2].map((slotIdx) => {
                                    const bot = cr.previews[slotIdx]
                                    if (!bot) {
                                      return <div key={slotIdx} className="orbit-creator-preview-tile empty" aria-hidden="true" />
                                    }
                                    return (
                                      <button
                                        key={bot.id}
                                        type="button"
                                        className="orbit-creator-preview-tile"
                                        title={bot.name || 'Open character'}
                                        onClick={() => openBotId(bot.id)}
                                      >
                                        {bot.avatar && <img src={bot.avatar} alt={bot.name || ''} loading="lazy" />}
                                        {bot.chatCount !== undefined && (
                                          <span className="orbit-creator-preview-count">{compactCount(bot.chatCount)}</span>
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
                        <OrbitPagination
                          page={page}
                          totalPages={creatorTotalPages}
                          totalItems={creatorTotal > creatorItems.length ? creatorTotal : undefined}
                          pageSize={creatorPageSize}
                          disabled={loadingCreators}
                          onChange={goToCreatorsPage}
                        />
                      </>
                    )}
                  </>
                ) : (
                  <>
                {feedOffline && !loadingFeed && (
                  <div className="orbit-empty-note" role="status">
                    Showing cached results — could not reach JanitorAI.
                  </div>
                )}

                {loadingFeed ? (
                  <>
                    <OrbitCardSkeletonGrid count={Math.min(feedPageSize, GRID_PAGE_SIZE)} />
                    <OrbitPagination
                      page={page}
                      totalPages={discoverTotalPages}
                      totalItems={discoverTotalItems}
                      pageSize={feedPageSize}
                      disabled={true}
                      onChange={goToDiscoverPage}
                    />
                  </>
                ) : items.length === 0 ? (
                  <div className="orbit-empty">
                    <AsciiWaves className="orbit-empty-waves" />
                    <b>No characters matched</b>
                    <span className="quiet" style={{ fontSize: 12.5 }}>Try another search term or tag.</span>
                    {(q.trim() || tag !== 'All') && (
                      <button
                        type="button"
                        className="btn small quiet"
                        style={{ marginTop: 10 }}
                        onClick={() => {
                          setQ('')
                          setTag('All')
                          setPage(1)
                        }}
                      >
                        Reset filters
                      </button>
                    )}
                  </div>
                ) : (
                  <>
                    <div className="orbit-grid">
                      {items.map((c) => (
                        <OrbitCardTile
                          key={c.id}
                          card={c}
                          saved={savedSet.has(c.id.toLowerCase())}
                          exclusiveCoverUrl={showExclusiveCovers ? exclusiveCovers[c.id.toLowerCase()]?.url : undefined}
                          onOpenBot={openBot}
                          onOpenCreator={openCreator}
                          onToggleSave={toggleSave}
                          onDownloadPng={handleDownloadPng}
                        />
                      ))}
                    </div>
                    <OrbitPagination
                      page={page}
                      totalPages={discoverTotalPages}
                      totalItems={discoverTotalItems}
                      pageSize={feedPageSize}
                      disabled={loadingFeed}
                      onChange={goToDiscoverPage}
                    />
                  </>
                )}
                  </>
                )}
              </>
            )}

            {tab === 'chats' && (
              <OrbitChatsList
                sessions={sessions}
                onOpenSession={(s) => pushRoute({ kind: 'chat', sessionId: s.id, botId: s.botId })}
                onOpenBotId={openBotId}
                onOpenCreatorId={openCreator}
                onDeleteSession={handleDeleteSession}
                onStartNewChat={(botId, fallback) => void handleStartNewChatByBotId(botId, fallback)}
                onImportedSession={(saved) => {
                  setSessions((prev) => [saved, ...prev.filter((x) => x.id !== saved.id)])
                  pushRoute({ kind: 'chat', sessionId: saved.id, botId: saved.botId })
                }}
                onOpenSettings={() => setTab('options')}
                say={say}
              />
            )}

            {tab === 'following' && (
              <>
                {followingCreators.length > 0 && (
                  <div className="orbit-follow-strip">
                    {followingCreators.map((cr) => (
                      <button key={cr.id} type="button" className="orbit-creator-pill" onClick={() => openCreator(cr.id)}>
                        {cr.avatar && <img src={cr.avatar} alt="" onError={(e) => { e.currentTarget.style.display = 'none' }} />}
                        <span>@{cr.displayName || cr.username}</span>
                      </button>
                    ))}
                  </div>
                )}

                {followingOffline && !loadingFollowing && !followingError && (
                  <div className="orbit-empty-note" role="status">
                    Showing cached results — could not reach JanitorAI.
                  </div>
                )}

                {followingError && !loadingFollowing ? (
                  <div className="orbit-empty">
                    <b>Could not load Following feed</b>
                    <span className="quiet" style={{ fontSize: 12.5 }}>{followingError}</span>
                    <button
                      type="button"
                      className="btn small quiet"
                      style={{ marginTop: 10 }}
                      onClick={() => {
                        followingForceRefreshRef.current = true
                        setFollowingRetrySeq((n) => n + 1)
                      }}
                    >
                      Retry
                    </button>
                  </div>
                ) : loadingFollowing || (followingIds.length > 0 && currentFollowingItems === undefined) || (!followingFetched && followingIds.length > 0) ? (
                  <>
                    <OrbitCardSkeletonGrid count={GRID_PAGE_SIZE} />
                    <OrbitPagination
                      page={followingPage}
                      totalPages={followingTotalPages}
                      totalItems={followingTotal}
                      disabled={true}
                      onChange={goToFollowingPage}
                    />
                  </>
                ) : followingIds.length === 0 ? (
                  <div className="orbit-empty">
                    <b>Not following any creators yet</b>
                    <span className="quiet" style={{ fontSize: 12.5 }}>Follow creators from a bot page or creator profile.</span>
                  </div>
                ) : !currentFollowingItems || currentFollowingItems.length === 0 ? (
                  <div className="orbit-empty">
                    <b>No recent releases</b>
                    <span className="quiet" style={{ fontSize: 12.5 }}>New characters from creators you follow will appear here.</span>
                  </div>
                ) : (
                  <>
                    <div className="orbit-grid">
                      {currentFollowingItems.map((c) => (
                        <OrbitCardTile
                          key={c.id}
                          card={c}
                          saved={savedSet.has(c.id.toLowerCase())}
                          exclusiveCoverUrl={showExclusiveCovers ? exclusiveCovers[c.id.toLowerCase()]?.url : undefined}
                          onOpenBot={openBot}
                          onOpenCreator={openCreator}
                          onToggleSave={toggleSave}
                          onDownloadPng={handleDownloadPng}
                        />
                      ))}
                    </div>
                    <OrbitPagination
                      page={followingPage}
                      totalPages={followingTotalPages}
                      totalItems={followingTotal}
                      disabled={loadingFollowing}
                      onChange={goToFollowingPage}
                    />
                  </>
                )}
              </>
            )}

            {tab === 'library' && (
              <OrbitLibraryView
                key={account?.userId || 'anon'}
                library={library}
                loadingLibrary={loadingLibrary}
                exclusiveCovers={exclusiveCovers}
                showExclusiveCovers={showExclusiveCovers}
                onOpenBot={openBot}
                onOpenCreator={openCreator}
                onToggleSave={toggleSave}
                onDownloadPng={handleDownloadPng}
                say={say}
              />
            )}

            {tab === 'characters' && (
              <div className="orbit-scripts-shell orbit-chars-shell">
                <aside className="orbit-scripts-rail orbit-chars-rail" aria-label="Character filters">
                  <div className="orbit-scripts-rail-group">
                    <span className="orbit-scripts-rail-label">SORT BY</span>
                    <ChoiceSelect
                      value={myCharSort}
                      options={[
                        { value: 'created', label: 'Created' },
                        { value: 'updated', label: 'Updated' },
                        { value: 'popular', label: 'Popular' },
                      ]}
                      onChange={(next) => setMyCharSort(next as 'created' | 'updated' | 'popular')}
                      ariaLabel="Sort characters"
                      variant="compact"
                    />
                  </div>

                  <div className="orbit-scripts-rail-group">
                    <span className="orbit-scripts-rail-label">PRIVACY</span>
                    <div className="orbit-scripts-radio-list" role="radiogroup" aria-label="Filter visibility">
                      {(
                        [
                          ['all', 'All', myCharacters.length],
                          ['public', 'Public', myPublicCount],
                          ['private', 'Private', myPrivateCount],
                        ] as const
                      ).map(([val, label, count]) => (
                        <button
                          key={val}
                          type="button"
                          role="radio"
                          aria-checked={myCharVisibility === val}
                          className={`orbit-scripts-radio${myCharVisibility === val ? ' on' : ''}`}
                          onClick={() => setMyCharVisibility(val)}
                        >
                          <span className="orbit-scripts-radio-dot" />
                          <span className="orbit-scripts-radio-text">{label}</span>
                          <small>{count}</small>
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="orbit-scripts-rail-group">
                    <span className="orbit-scripts-rail-label">TAGS</span>
                    <ChoiceSelect
                      value={myCharTag}
                      options={myCharTagOptions}
                      onChange={setMyCharTag}
                      ariaLabel="Filter by tag"
                      variant="compact"
                    />
                  </div>

                  <div className="orbit-scripts-rail-group">
                    <button
                      type="button"
                      className="orbit-chars-export-btn"
                      disabled={exportingAllChars || myCharacters.length === 0}
                      onClick={handleExportAllMyCharacters}
                      title="Download all your public and private bots as SillyTavern V2 PNG cards into a folder"
                    >
                      <IconDownload />
                      <span>
                        {exportingAllChars && exportAllProgress
                          ? `Exporting ${exportAllProgress.done}/${exportAllProgress.total}…`
                          : 'Download all cards'}
                      </span>
                    </button>
                  </div>
                </aside>

                <div className="orbit-chars-main">
                {(loadingMyCharacters && myCharacters.length === 0) || syncingMyCharacters || myCharPageLoading ? (
                  <>
                    <OrbitCardSkeletonGrid
                      count={myCharPageLoading ? Math.max(1, pagedMyCharacters.length) : GRID_PAGE_SIZE}
                    />
                    {filteredMyCharacters.length > GRID_PAGE_SIZE && (
                      <OrbitPagination
                        page={safeMyCharPage}
                        totalPages={myCharTotalPages}
                        totalItems={filteredMyCharacters.length}
                        disabled={syncingMyCharacters || myCharPageLoading}
                        onChange={goToMyCharPage}
                      />
                    )}
                  </>
                ) : myCharacters.length === 0 ? (
                  <div className="orbit-empty">
                    <b>No created characters synced yet</b>
                    <span className="quiet" style={{ fontSize: 12.5 }}>
                      Public and private bots created on your JanitorAI account will appear here.
                    </span>
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
                      <button type="button" className="btn small" onClick={() => setTab('create')}>
                        <IconPlus /> Create your first character
                      </button>
                      <button type="button" className="btn small quiet" disabled={topbarRefreshing || syncingMyCharacters} onClick={() => void handleTopbarRefresh()}>
                        Sync
                      </button>
                    </div>
                  </div>
                ) : filteredMyCharacters.length === 0 ? (
                  <div className="orbit-empty">
                    <b>No characters match this filter</b>
                    <span className="quiet" style={{ fontSize: 12.5 }}>
                      Try switching visibility, tag, or clearing your search query.
                    </span>
                    <button
                      type="button"
                      className="btn small quiet"
                      onClick={() => {
                        setMyCharVisibility('all')
                        setMyCharTag('all')
                        setMyCharFilter('')
                      }}
                    >
                      Reset filters
                    </button>
                  </div>
                ) : (
                  <>
                    <div className="orbit-grid">
                      {pagedMyCharacters.map((c) => (
                        <OrbitCardTile
                          key={c.id}
                          card={c}
                          saved={savedSet.has(c.id.toLowerCase())}
                          exclusiveCoverUrl={showExclusiveCovers ? exclusiveCovers[c.id.toLowerCase()]?.url : undefined}
                          showVisibility={true}
                          hideSaveButton={true}
                          onOpenBot={openBot}
                          onOpenCreator={openCreator}
                          onToggleSave={toggleSave}
                          onEditBot={(bot) => handleStartEditBot(bot)}
                          onDeleteBot={(bot) => setPendingDeleteBot(bot)}
                        />
                      ))}
                    </div>
                    <OrbitPagination
                      page={safeMyCharPage}
                      totalPages={myCharTotalPages}
                      totalItems={filteredMyCharacters.length}
                      onChange={goToMyCharPage}
                    />
                  </>
                )}
                </div>
              </div>
            )}

            {tab === 'leaderboard' && (
              <OrbitLeaderboardView
                filter={leaderboardFilter}
                refreshSeq={leaderboardRefreshSeq}
                onLoadingChange={setLoadingLeaderboard}
                onOpenCreator={openCreator}
              />
            )}

            {tab === 'personas' && (
              <OrbitPersonasView
                key={account?.userId || 'anon'}
                personas={personas}
                groups={personaGroups}
                activeId={activePersonaId}
                loading={loadingPersonas}
                error={personasError}
                onSync={() => void syncPersonasFromUpstream(false)}
                onChange={(next) => {
                  setPersonas(next.items)
                  if (next.groups) setPersonaGroups(next.groups)
                  setActivePersonaId(next.activeId)
                }}
                say={say}
              />
            )}
          </>
        )}
        {showLoregate && (
          <OrbitLoregateView
            active={currentRoute.kind === 'tab' && tab === 'loregate'}
            forcedSection={forcedLoregateSection}
          />
        )}
      </div>

      {pendingStart && createPortal(
        <div
          className="orbit-modal-backdrop"
          onClick={() => { if (!startingChat) setPendingStart(null) }}
        >
          <div className="orbit-modal" role="dialog" aria-modal="true" aria-label="Choose Persona for New Chat" onClick={(e) => e.stopPropagation()}>
            <div className="orbit-modal-head">
              <div>
                <h3>New Chat</h3>
                <p className="quiet">Starting with {pendingStart.bot.chatName || pendingStart.bot.name}</p>
              </div>
              <button type="button" className="iconbtn" disabled={startingChat} aria-label="Close" onClick={() => setPendingStart(null)}>
                ✕
              </button>
            </div>

            <div className="orbit-rpg-start-mode">
              <div className="seg orbit-vn-start-seg" role="group" aria-label="Chat mode">
                <button
                  type="button"
                  className={startChatMode === 'standard' ? 'on' : ''}
                  onClick={() => applyStartMode('standard')}
                >
                  Standard
                </button>
                <button
                  type="button"
                  className={startChatMode === 'vn' ? 'on' : ''}
                  onClick={() => applyStartMode('vn')}
                >
                  Visual Novel
                </button>
                <button
                  type="button"
                  className={startChatMode === 'dating' ? 'on' : ''}
                  onClick={() => applyStartMode('dating')}
                >
                  Dating Sim
                </button>
                <button
                  type="button"
                  className={startChatMode === 'rpg' ? 'on' : ''}
                  onClick={() => applyStartMode('rpg')}
                >
                  RPG Campaign
                </button>
              </div>
              {startChatMode !== 'standard' && (
                <div className="orbit-rpg-start-config">
                  <div className="orbit-vn-start-summary">
                    <span>
                      Local-only · {startRpgConfig.presentation === 'stage' ? 'Full-bleed VN Stage' : 'Editorial Log'} · Judge Pass + Anti-Slop
                    </span>
                    <button
                      type="button"
                      className="ghostbtn mono"
                      onClick={() => setShowStartModules((v) => !v)}
                    >
                      Customize ({Object.values(startRpgConfig.modules).filter(Boolean).length} active) {showStartModules ? '▴' : '▾'}
                    </button>
                  </div>
                  {showStartModules && (
                    <>
                      <div className="orbit-rpg-preset-row">
                        {(['romance', 'fantasy', 'mystery', 'custom'] as OrbitRpgGenrePreset[]).map((pr) => (
                          <button
                            key={pr}
                            type="button"
                            className={`orbit-tag-chip${startRpgConfig.preset === pr ? ' on' : ''}`}
                            onClick={() => setStartRpgConfig((cur) => ({
                              ...createDefaultRpgConfig(pr, cur.presentation ?? 'stage'),
                              showInnerThoughts: cur.showInnerThoughts,
                              showActionChips: cur.showActionChips,
                              enableSfx: cur.enableSfx,
                              syncWeatherToPond: cur.syncWeatherToPond,
                            }))}
                          >
                            {RPG_PRESET_META[pr].label}
                          </button>
                        ))}
                      </div>
                      <div className="orbit-rpg-mod-chips">
                        {RPG_MODULE_META.map((mod) => {
                          const on = Boolean(startRpgConfig.modules[mod.id])
                          return (
                            <button
                              key={mod.id}
                              type="button"
                              className={`orbit-rpg-mod-chip${on ? ' on' : ''}`}
                              title={mod.desc}
                              onClick={() => setStartRpgConfig((cur) => ({
                                ...cur,
                                preset: 'custom',
                                modules: { ...cur.modules, [mod.id]: !cur.modules[mod.id as OrbitRpgModuleId] },
                              }))}
                            >
                              {on ? '✓ ' : '+ '}{mod.short}
                            </button>
                          )
                        })}
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>

            {personas.length > 6 && (
              <label className="orbit-picker-search">
                <IconSearch />
                <input
                  value={personaPickerQuery}
                  onChange={(e) => setPersonaPickerQuery(e.target.value)}
                  placeholder="Search personas…"
                  autoFocus
                />
              </label>
            )}

            {personaGroups.length > 0 && (
              <div className="orbit-tags" style={{ flexShrink: 0 }}>
                <button
                  type="button"
                  className={`orbit-tag-chip${personaPickerGroup === 'all' ? ' on' : ''}`}
                  onClick={() => setPersonaPickerGroup('all')}
                >
                  All ({personas.length})
                </button>
                <button
                  type="button"
                  className={`orbit-tag-chip${personaPickerGroup === 'none' ? ' on' : ''}`}
                  onClick={() => setPersonaPickerGroup('none')}
                >
                  Ungrouped ({personas.filter((p) => !p.groupId).length})
                </button>
                {personaGroups.map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    className={`orbit-tag-chip${personaPickerGroup === g.id ? ' on' : ''}`}
                    onClick={() => setPersonaPickerGroup(g.id)}
                  >
                    {g.name} ({personas.filter((p) => p.groupId === g.id).length})
                  </button>
                ))}
              </div>
            )}

            <div className="orbit-picker-scroll">
              <div className="orbit-picker-grid">
                {personas
                  .filter((p) => {
                    if (personaPickerGroup === 'none' && p.groupId) return false
                    if (personaPickerGroup !== 'all' && personaPickerGroup !== 'none' && p.groupId !== personaPickerGroup) return false
                    const q = personaPickerQuery.trim().toLowerCase()
                    if (!q) return true
                    return (
                      p.name.toLowerCase().includes(q) ||
                      (p.groupName || '').toLowerCase().includes(q) ||
                      (p.description || '').toLowerCase().includes(q)
                    )
                  })
                  .map((p) => (
                    <OrbitPersonaCardTile
                      key={p.id}
                      persona={p}
                      isActive={p.id === pickedPersonaId}
                      canDelete={false}
                      compact={true}
                      activeLabel="Selected"
                      idleSubtitle="click to choose"
                      onActivate={() => setPickedPersonaId(p.id)}
                      onDoubleClick={() => void handleStartChat(pendingStart.bot, pendingStart.greetingIdx, p)}
                    />
                  ))}
              </div>
            </div>

            <div className="orbit-modal-foot">
              <button type="button" className="btn small quiet" disabled={startingChat} onClick={() => setPendingStart(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn small"
                disabled={startingChat}
                onClick={() => {
                  const chosen = personas.find((p) => p.id === pickedPersonaId) ?? activePersona
                  void handleStartChat(pendingStart.bot, pendingStart.greetingIdx, chosen)
                }}
              >
                {startingChat ? <Loader size={12} /> : `${startChatMode === 'vn' ? 'Start Visual Novel' : startChatMode === 'dating' ? 'Start Dating Sim' : startChatMode === 'rpg' ? 'Start RPG Chat' : 'Start New Chat'}${(() => {
                  const chosen = personas.find((p) => p.id === pickedPersonaId)
                  return chosen ? ` as ${chosen.name}` : ''
                })()}`}
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}

      {pendingSwitchEditBot && editSession && createPortal(
        <div className="orbit-modal-backdrop" onClick={() => setPendingSwitchEditBot(null)}>
          <div className="orbit-modal orbit-confirm-modal" role="dialog" aria-modal="true" aria-label="Switch Editing Character" onClick={(e) => e.stopPropagation()}>
            <div className="orbit-modal-head">
              <div>
                <h3>Switch character being updated?</h3>
                <p className="quiet">Currently editing {editSession.botName}</p>
              </div>
              <button type="button" className="iconbtn" aria-label="Close" onClick={() => setPendingSwitchEditBot(null)}>✕</button>
            </div>
            <div className="orbit-confirm-body">
              <p>
                You still have an open update session for <b>{editSession.botName}</b>. Switching to <b>{pendingSwitchEditBot.name}</b> will discard those unsaved edits.
              </p>
            </div>
            <div className="orbit-modal-foot">
              <button type="button" className="btn small quiet" onClick={() => setPendingSwitchEditBot(null)}>
                Keep Current
              </button>
              <button
                type="button"
                className="btn small danger"
                onClick={() => {
                  const target = pendingSwitchEditBot
                  setPendingSwitchEditBot(null)
                  void loadAndOpenEditBot(target)
                }}
              >
                Discard &amp; Switch
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}

      {pendingDeleteBot && createPortal(
        <div
          className="orbit-modal-backdrop"
          onClick={() => { if (!deletingBot) setPendingDeleteBot(null) }}
        >
          <div className="orbit-modal orbit-confirm-modal" role="dialog" aria-modal="true" aria-label="Delete Character Confirmation" onClick={(e) => e.stopPropagation()}>
            <div className="orbit-modal-head">
              <div className="orbit-confirm-head-info">
                {pendingDeleteBot.avatar && !confirmThumbErr && (
                  <img
                    className="orbit-confirm-thumb"
                    src={pendingDeleteBot.avatar}
                    alt=""
                    onError={() => setConfirmThumbErr(true)}
                  />
                )}
                <div>
                  <h3>Delete Character?</h3>
                  <p className="quiet">
                    {pendingDeleteBot.name} · {pendingDeleteBot.isPublic === false ? 'Private' : 'Public'}
                  </p>
                </div>
              </div>
              <button type="button" className="iconbtn" disabled={deletingBot} aria-label="Close" onClick={() => setPendingDeleteBot(null)}>
                ✕
              </button>
            </div>

            <div className="orbit-confirm-body">
              <p>
                This will permanently delete <strong>{pendingDeleteBot.name}</strong> from your JanitorAI account and remove it from Orbit.
              </p>
              <p className="quiet" style={{ fontSize: 12 }}>
                This action cannot be undone.
              </p>
            </div>

            <div className="orbit-modal-foot">
              <button type="button" className="btn small quiet" disabled={deletingBot} onClick={() => setPendingDeleteBot(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn small danger-fill"
                disabled={deletingBot}
                onClick={() => void handleConfirmDeleteBot()}
              >
                {deletingBot ? (
                  <>
                    <Loader size={12} /> Deleting…
                  </>
                ) : (
                  'Delete Character'
                )}
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}
      {syncOverlayPortal}
    </div>
  )
}
