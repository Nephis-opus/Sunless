import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  DEFAULT_ORBIT_CHAT_SETTINGS,
  ORBIT_EXTRACTION_SCRIPT,
  replaceMacros,
  type OrbitAccountStatus,
  type OrbitSavedAccountSummary,
  type OrbitCard,
  type OrbitCharacterDraft,
  type OrbitChatMessage,
  type OrbitChatSession,
  type OrbitCreator,
  type OrbitEditCharacterSession,
  type OrbitOfficialTag,
  type OrbitPersona,
  type OrbitPersonaGroup,
  type OrbitScript,
  type OrbitScriptEditorSection,
  type OrbitSearchResult,
  type OrbitSidebarCounts,
  type OrbitTab,
} from '../../shared/orbit'
import type { AccessStatus } from '../../shared/types'
import { desk } from '../lib/desk'
import { AsciiHeadline } from '../ui/AsciiHeadline'
import { Loader } from '../ui/bits'
import { IconBack, IconCheck, IconDownload, IconGoogle, IconPlus, IconReload, IconSearch } from '../ui/icons'
import { ChoiceSelect } from '../ui/Select'
import { JellyfishFlock, OrbitFlock } from './orbit/OrbitAscii'
import { OrbitBotDetail } from './orbit/OrbitBotDetail'
import { OrbitCardSkeletonGrid, OrbitCardTile } from './orbit/OrbitCardTile'
import { OrbitChatView } from './orbit/OrbitChatView'
import { OrbitChatsList } from './orbit/OrbitChatsList'
import { OrbitCreateCharacterView } from './orbit/OrbitCreateCharacterView'
import { OrbitCreatorView } from './orbit/OrbitCreatorView'
import { OrbitLeaderboardView } from './orbit/OrbitLeaderboardView'
import { OrbitLibraryView } from './orbit/OrbitLibraryView'
import { OrbitOptionsView } from './orbit/OrbitOptionsView'
import { GRID_PAGE_SIZE, OrbitPagination, scrollOrbitToTop } from './orbit/OrbitPagination'
import { OrbitBioEditorView } from './orbit/OrbitBioEditorView'
import { OrbitPersonaCardTile, OrbitPersonasView } from './orbit/OrbitPersonasView'
import { OrbitLoregateView } from './OrbitLoregateView'
import { OrbitScriptsView } from './OrbitScriptsView'
import { ORBIT_TAGS } from './orbit/utils'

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
  'bio-editor': {
    title: 'Bio Editor',
    subtitle: 'Design JanitorAI character bios, banners, and series headers on a GPU-smooth infinite canvas.',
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
  resetSeq,
  onCountsChange,
  say,
}: OrbitViewProps) {
  const [loregateMounted, setLoregateMounted] = useState(tab === 'loregate')
  useEffect(() => {
    if (tab === 'loregate') setLoregateMounted(true)
  }, [tab])

  const [routeStack, setRouteStack] = useState<SubRoute[]>([])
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
  const [gateCopiedScript, setGateCopiedScript] = useState(false)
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
  const [items, setItems] = useState<OrbitCard[]>([])
  const [hasMore, setHasMore] = useState(false)
  const [feedTotal, setFeedTotal] = useState(0)
  const [feedPageSize, setFeedPageSize] = useState(34)
  const [loadingFeed, setLoadingFeed] = useState(true)

  // Vault state (Library, Following, Personas, Chat Sessions)
  const [library, setLibrary] = useState<OrbitCard[]>([])
  const [loadingLibrary, setLoadingLibrary] = useState(true)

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
  const [personas, setPersonas] = useState<OrbitPersona[]>([])
  const [personaGroups, setPersonaGroups] = useState<OrbitPersonaGroup[]>([])
  const [activePersonaId, setActivePersonaId] = useState('default')
  const [sessions, setSessions] = useState<OrbitChatSession[]>([])
  const [pendingStart, setPendingStart] = useState<{ bot: OrbitCard; greetingIdx: number } | null>(null)
  const [pickedPersonaId, setPickedPersonaId] = useState('default')
  const [personaPickerQuery, setPersonaPickerQuery] = useState('')
  const [personaPickerGroup, setPersonaPickerGroup] = useState('all')
  const [startingChat, setStartingChat] = useState(false)
  const [pendingDeleteBot, setPendingDeleteBot] = useState<OrbitCard | null>(null)
  const [deletingBot, setDeletingBot] = useState(false)
  const [editSession, setEditSession] = useState<OrbitEditCharacterSession | null>(null)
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

  const savedSet = new Set(library.map((c) => c.id))
  const followingSet = new Set(followingIds)
  const activePersona = personas.find((p) => p.id === activePersonaId) ?? personas[0] ?? null
  const isAuthed = Boolean(account?.connected && !account?.expired)

  const [scriptsCount, setScriptsCount] = useState(0)
  const [pendingOpenScript, setPendingOpenScript] = useState<OrbitScript | null>(null)

  useEffect(() => {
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
    setPersonas([])
    setPersonaGroups([])
    setActivePersonaId('default')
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

  const tailscaleReady = Boolean(
    accessStatus?.provider === 'tailscale' && accessStatus.installed && accessStatus.loggedIn,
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
    return () => {
      active = false
      off?.()
    }
  }, [])

  // Poll Tailscale status while on the entry gate so the checkmark flips automatically
  // as soon as the user finishes installing or signing in via their browser.
  useEffect(() => {
    if (!accountChecked || !accessChecked || tailscaleReady) {
      if (tailscaleReady && tailscaleWaiting) setTailscaleWaiting(false)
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
  }, [accountChecked, accessChecked, tailscaleReady, tailscaleWaiting])

  // Auto-start the permanent Tailscale Access tunnel silently in the background once both checks pass.
  useEffect(() => {
    if (!tailscaleReady) {
      autoStartAttemptedRef.current = false
      return
    }
    if (!isAuthed || accessStatus?.state === 'online' || autoStartAttemptedRef.current) return
    autoStartAttemptedRef.current = true
    void (desk.call('orbit:access:ensure') as Promise<{ action: string; status: AccessStatus }>)
      .then((res) => {
        if (res?.status) setAccessStatus(res.status)
      })
      .catch(() => {})
  }, [isAuthed, tailscaleReady, accessStatus?.state])

  const handleSetupAccess = async () => {
    if (!accessStatus) return
    setAccessBusy(true)
    try {
      let next = accessStatus
      if (next.provider !== 'tailscale') {
        next = (await desk.call('access:provider', 'tailscale')) as AccessStatus
        setAccessStatus(next)
      }
      if (!next.installed) {
        next = (await desk.call('access:install')) as AccessStatus
        setAccessStatus(next)
        if (!next.installed) {
          if (next.authUrl) say('Finish installing Tailscale, then return here')
          return
        }
      }
      if (next.installed && !next.loggedIn) {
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

  // Authenticated refresh for the active Discover feed (single pass, no redundant limit jitter)
  const warmAuthenticatedFeed = async (onProgress?: (msg: string) => void) => {
    const targetSort = sort === 'trending' || sort === 'popular' || sort === 'latest' ? sort : 'trending24'
    onProgress?.('Refreshing feed…')
    try {
      const latest = (await desk.call('orbit:search', {
        q: '',
        sort: targetSort,
        tag: '',
        page: 1,
        limit: 24,
        unmaskedOnly: false,
        forceRefresh: true,
      })) as OrbitSearchResult
      if (latest?.items?.length) {
        setItems(latest.items)
        setHasMore(Boolean(latest.hasMore))
        setFeedTotal(Number(latest.total) || 0)
        if (latest.hasMore && latest.items.length > 0) setFeedPageSize(latest.items.length)
      }
    } catch {}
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
    if (!accountChecked || !isAuthed || syncOverlay || looksLikeBotRef(q)) return
    let alive = true
    setLoadingFeed(true)
    const timer = setTimeout(() => {
      ;(desk
        .call('orbit:search', {
          q: q.trim(),
          sort,
          tag: tag === 'All' ? '' : tag,
          page,
          limit: 24,
          forceRefresh: feedEpoch > 0 && page === 1,
        }) as Promise<OrbitSearchResult>)
        .then((res) => {
          if (!alive || !res) return
          setHasMore(Boolean(res.hasMore))
          setFeedTotal(Number(res.total) || 0)
          if (page === 1 && res.hasMore && res.items.length > 0) {
            setFeedPageSize(res.items.length)
          }
          setItems(res.items)
        })
        .catch(() => {})
        .finally(() => { if (alive) setLoadingFeed(false) })
    }, q ? 220 : 0)

    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [accountChecked, isAuthed, Boolean(syncOverlay), q, sort, tag, page, feedEpoch])

  // Reset following page cache when followed creator list changes
  const followingIdsKey = followingIds.join(',')
  useEffect(() => {
    setFollowingPages({})
    setFollowingPage(1)
    setFollowingTotal(0)
    setFollowingHasMore(false)
    setFollowingFetched(false)
  }, [followingIdsKey])

  // Load ONLY the active Following page (20 per page) when tab opens or page changes
  useEffect(() => {
    if (tab !== 'following' || followingIds.length === 0) {
      if (followingIds.length === 0) {
        setFollowingPages({})
        setFollowingTotal(0)
        setFollowingHasMore(false)
      }
      return
    }
    if (followingPages[followingPage] !== undefined) {
      setLoadingFollowing(false)
      setFollowingFetched(true)
      return
    }
    let alive = true
    setLoadingFollowing(true)
    ;(desk
      .call('orbit:following:feed', { page: followingPage, pageSize: GRID_PAGE_SIZE }) as Promise<{
        items: OrbitCard[]
        page?: number
        pageSize?: number
        total?: number
        hasMore?: boolean
      }>)
      .then((res) => {
        if (!alive || !res) return
        const rows = Array.isArray(res.items) ? res.items : []
        setFollowingPages((prev) => ({ ...prev, [followingPage]: rows }))
        if (typeof res.total === 'number' && res.total >= 0) {
          setFollowingTotal(res.total)
        }
        setFollowingHasMore(Boolean(res.hasMore))
      })
      .catch(() => {})
      .finally(() => {
        if (alive) {
          setLoadingFollowing(false)
          setFollowingFetched(true)
        }
      })
    return () => { alive = false }
  }, [tab, followingIdsKey, followingPage, followingPages])

  const pushRoute = (r: SubRoute) => setRouteStack((s) => [...s, r])
  const popRoute = () => setRouteStack((s) => s.slice(0, -1))
  const openBot = (card: OrbitCard) => pushRoute({ kind: 'bot', botId: card.id, card })
  const openBotId = (botId: string) => pushRoute({ kind: 'bot', botId })
  const openCreator = (creatorId: string) => pushRoute({ kind: 'creator', creatorId })

  useEffect(() => {
    const w = window as unknown as { __hsBack?: () => boolean }
    w.__hsBack = () => {
      if (routeStack.length > 0) {
        setRouteStack((s) => s.slice(0, -1))
        return true
      }
      return false
    }
    return () => { delete w.__hsBack }
  }, [routeStack.length])

  const looksLikeBotRef = (val: string) =>
    /(?:janitorai\.com|jani\.com)\/characters\/|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.test(val.trim())

  const handleResolve = async (override?: string) => {
    const clean = (override ?? jumpInput).trim()
    if (!clean) return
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

  const toggleSave = async (card: OrbitCard) => {
    if (savedSet.has(card.id)) {
      await desk.call('orbit:unsave', card.id)
      setLibrary((prev) => prev.filter((c) => c.id !== card.id))
      say(`Removed ${card.name} from Library`)
    } else {
      await desk.call('orbit:save', card.id, card)
      setLibrary((prev) => [card, ...prev.filter((c) => c.id !== card.id)])
      say(`Saved ${card.name} to Library`)
    }
  }

  const toggleFollow = async (creatorId: string, creator?: OrbitCreator) => {
    if (followingSet.has(creatorId)) {
      const next = (await desk.call('orbit:unfollow', creatorId)) as string[]
      setFollowingIds(next)
      setFollowingCreators((prev) => prev.filter((c) => c.id !== creatorId))
      say('Unfollowed creator')
    } else {
      const next = (await desk.call('orbit:follow', creatorId, creator)) as string[]
      setFollowingIds(next)
      await loadVaultState()
      say('Following creator')
    }
  }

  const openStartChatPrompt = (bot: OrbitCard, greetingIdx: number) => {
    const initialId = personas.some((p) => p.id === activePersonaId)
      ? activePersonaId
      : (personas[0]?.id || 'default')
    setPickedPersonaId(initialId)
    setPersonaPickerQuery('')
    setPersonaPickerGroup('all')
    setPendingStart({ bot, greetingIdx })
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
      const session: OrbitChatSession = {
        id: `chat_${bot.id}_${Date.now().toString(36)}`,
        botId: bot.id,
        botName: charName,
        botAvatar: bot.avatar,
        botDescription: bot.description,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        summary: '',
        messageCount: 1,
        greetingIdx,
        personaId: targetPersona?.id || 'default',
        personaName,
        personaAvatar: targetPersona?.avatar || '',
        creatorId: bot.creatorId || undefined,
        creatorName: bot.creatorName || undefined,
        settings: { ...DEFAULT_ORBIT_CHAT_SETTINGS },
      }
      const initMsg: OrbitChatMessage = {
        id: `msg_${Date.now().toString(36)}`,
        role: 'assistant',
        author: charName,
        avatar: bot.avatar,
        content: greetingText,
        timestamp: Date.now(),
      }
      const saved = (await desk.call('orbit:session:create', session, [initMsg])) as OrbitChatSession
      setSessions((prev) => [saved, ...prev.filter((s) => s.id !== saved.id)])
      setPendingStart(null)
      pushRoute({ kind: 'chat', sessionId: saved.id, botId: bot.id })
    } finally {
      setStartingChat(false)
    }
  }

  const handleDeleteSession = async (sessionId: string) => {
    await desk.call('orbit:session:delete', sessionId)
    setSessions((prev) => prev.filter((s) => s.id !== sessionId))
    say('Conversation deleted')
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
        dir?: string
        total: number
        saved: number
        failed: number
        totalIntros?: number
        errors?: Array<{ id: string; name: string; error: string }>
      } | null
      if (!res || res.canceled) return
      const introNote = typeof res.totalIntros === 'number' ? ` · ${res.totalIntros} intros` : ''
      if (res.failed > 0) {
        say(`Saved ${res.saved}/${res.total} ST cards${introNote} (${res.failed} failed)`)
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
    t === 'discover' || t === 'chats' || t === 'following' || t === 'library' || t === 'personas' || t === 'options' || t === 'characters' || t === 'leaderboard'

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
  }, [currentRoute.kind, tab, accountChecked, accessChecked, isAuthed, tailscaleReady])

  if (!accountChecked || !accessChecked) {
    const isCardGridTab = tab === 'discover' || tab === 'following' || tab === 'library' || tab === 'characters'
    return (
      <div className="page orbit-page">
        <div className="pagebody wide orbit-wide">
          {isCardGridTab ? (
            <>
              <header className="orbit-hero rise">
                <div className="orbit-hero-left">
                  <h1><AsciiHeadline text={SECTION_META[tab].title} /></h1>
                  <p>{SECTION_META[tab].subtitle}</p>
                </div>
              </header>
              <OrbitCardSkeletonGrid count={12} />
            </>
          ) : (
            <OrbitCardSkeletonGrid count={12} />
          )}
        </div>
      </div>
    )
  }

  if (!isAuthed || !tailscaleReady) {
    const tsInstalled = Boolean(accessStatus?.provider === 'tailscale' && accessStatus.installed)
    const gateHeadline = !isAuthed && !tailscaleReady
      ? 'Set up Orbit'
      : !isAuthed
        ? 'Sign in with JanitorAI'
        : 'Connect Tailscale'
    return (
      <>
        <div className="page orbit-page orbit-gate-page">
          {!syncOverlay && <OrbitFlock />}
          <div className="pagebody wide orbit-wide orbit-gate-wrap">
            <div className="orbit-gate rise">
              <h1><AsciiHeadline text={gateHeadline} /></h1>
              <p className="orbit-gate-sub">
                Connect both your JanitorAI account and Tailscale Access to enter Orbit. Your permanent tunnel starts automatically in the background.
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
                              <span>Sign in on janitorai.com in an incognito tab, run the script in DevTools Console (F12), close the tab, and paste below.</span>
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
                                type="password"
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
                    </>
                  )}
                </div>

                <div className="orbit-gate-divider" />

                {/* Step 2: Tailscale Access */}
                <div className={`orbit-gate-step${tailscaleReady ? ' done' : ''}`}>
                  <div className="orbit-gate-step-head">
                    <div className="orbit-gate-step-title">
                      <span className={`orbit-gate-check${tailscaleReady ? ' done' : ''}`} aria-hidden="true">
                        {tailscaleReady ? <IconCheck /> : '2'}
                      </span>
                      <div>
                        <h3>Tailscale Access</h3>
                        <p className="quiet">
                          {tailscaleReady
                            ? 'Signed in — your permanent tunnel starts automatically in the background.'
                            : !tsInstalled
                              ? 'Install Tailscale once to get a permanent HTTPS link for Orbit proxy routes.'
                              : 'Sign in to Tailscale once for your permanent HTTPS link. Checks off automatically.'}
                        </p>
                      </div>
                    </div>
                    {tailscaleReady && (
                      <span className="orbit-gate-pill done">
                        <IconCheck /> Ready
                      </span>
                    )}
                  </div>

                  {!tailscaleReady && (
                    <>
                      <button
                        type="button"
                        className="btn big"
                        style={{ width: '100%', justifyContent: 'center' }}
                        disabled={accessBusy}
                        onClick={() => void handleSetupAccess()}
                      >
                        {accessBusy ? (
                          <>
                            <Loader size={14} /> {!tsInstalled ? 'Installing Tailscale…' : 'Opening Tailscale sign-in…'}
                          </>
                        ) : tailscaleWaiting ? (
                          <>
                            <Loader size={14} /> Waiting for Tailscale sign-in…
                          </>
                        ) : !tsInstalled ? (
                          'Install Tailscale'
                        ) : (
                          'Sign in to Tailscale'
                        )}
                      </button>

                      {accessStatus?.error && (
                        <span className="quiet" style={{ font: '11.5px var(--mono)', textAlign: 'center', color: 'var(--amber)' }}>
                          {accessStatus.error}
                        </span>
                      )}
                      {tailscaleWaiting && !accessStatus?.error && (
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
                            {sa.avatar ? (
                              <img className="orbit-gate-saved-av" src={sa.avatar} alt="" />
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
    (currentRoute.kind === 'tab' && tab === 'discover' && loadingFeed) ||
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
        if (q.trim() || tag !== 'All') {
          setLoadingFeed(true)
          setPage(1)
          setFeedEpoch((e) => e + 1)
        } else {
          setLoadingFeed(true)
          try {
            await warmAuthenticatedFeed()
          } finally {
            setLoadingFeed(false)
          }
        }
      } else if (tab === 'chats') {
        const synced = (await desk.call('orbit:sessions:sync')) as OrbitChatSession[]
        if (Array.isArray(synced)) {
          setSessions(synced)
          say(`Synced ${synced.length} chat${synced.length === 1 ? '' : 's'} from JanitorAI`)
        }
      } else if (tab === 'following') {
        setLoadingFollowing(true)
        try {
          const fol = (await desk.call('orbit:following')) as { ids: string[]; creators: OrbitCreator[] }
          if (fol) {
            setFollowingIds(fol.ids || [])
            setFollowingCreators(fol.creators || [])
            if ((fol.ids || []).length > 0) {
              const res = (await desk.call('orbit:following:feed', {
                page: followingPage,
                pageSize: GRID_PAGE_SIZE,
                forceRefresh: true,
              })) as {
                items: OrbitCard[]
                total?: number
                hasMore?: boolean
              }
              if (res && Array.isArray(res.items)) {
                setFollowingPages((prev) => ({ ...prev, [followingPage]: res.items }))
                setFollowingTotal(Number(res.total ?? res.items.length) || 0)
                setFollowingHasMore(Boolean(res.hasMore))
                setFollowingFetched(true)
              }
            }
          }
        } finally {
          setLoadingFollowing(false)
        }
      } else if (tab === 'library') {
        setLoadingLibrary(true)
        try {
          const cards = (await desk.call('orbit:library:sync')) as OrbitCard[]
          if (Array.isArray(cards)) {
            setLibrary(cards)
            say(`Synced ${cards.length} favorite${cards.length === 1 ? '' : 's'} from JanitorAI`)
          }
        } finally {
          setLoadingLibrary(false)
        }
      } else if (tab === 'personas') {
        const per = (await desk.call('orbit:personas')) as {
          activeId: string
          items: OrbitPersona[]
          groups?: OrbitPersonaGroup[]
        }
        if (per) {
          setPersonas(per.items || [])
          setPersonaGroups(per.groups || [])
          if (per.activeId) setActivePersonaId(per.activeId)
        }
      } else if (tab === 'characters') {
        setLoadingMyCharacters(true)
        setSyncingMyCharacters(true)
        myCharLoadedPagesRef.current = new Set(['all:created::1'])
        setMyCharPage(1)
        setMyCharPageLoading(false)
        try {
          const cards = (await desk.call('orbit:characters:sync')) as OrbitCard[]
          if (Array.isArray(cards)) {
            setMyCharacters(cards)
            say(`Synced ${cards.length} created character${cards.length === 1 ? '' : 's'} from JanitorAI`)
          }
        } finally {
          setLoadingMyCharacters(false)
          setSyncingMyCharacters(false)
        }
      } else if (tab === 'options') {
        await loadVaultState()
      }
    } catch {
      say('Refresh failed')
    } finally {
      setTopbarRefreshing(false)
    }
  }

  return (
    <div className={`page orbit-page${currentRoute.kind === 'chat' ? ' in-chat' : ''}${tab === 'options' && currentRoute.kind === 'tab' ? ' in-options' : ''}${hasOrbitTopbar ? ' has-topbar' : ''}`}>
      {tab === 'options' && currentRoute.kind === 'tab' && <JellyfishFlock className="orbit-options-flock" />}
      {hasOrbitTopbar && (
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
                    if (!topbarIsCharacters && !topbarIsLeaderboard && e.key === 'Enter' && topbarVal.trim()) {
                      void handleResolve(topbarIsDiscover ? q : undefined)
                    }
                  }}
                  placeholder={
                    topbarIsDiscover
                      ? 'Search characters or Paste link'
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
                  {resolving ? <Loader size={12} /> : 'Open'}
                </button>
              )}
            </div>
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
      <div className="pagebody wide orbit-wide">
        {currentRoute.kind === 'chat' ? (
          <OrbitChatView
            sessionId={currentRoute.sessionId}
            personas={personas}
            activePersonaId={activePersonaId}
            onBack={popRoute}
            onOpenBotId={openBotId}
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
          <OrbitCreatorView
            creatorId={currentRoute.creatorId}
            savedIds={savedSet}
            following={followingSet.has(currentRoute.creatorId)}
            refreshSeq={creatorRefreshSeq}
            customMode={creatorCustomMode}
            onHasCustomChange={setCreatorHasCustom}
            onOpenBot={openBot}
            onOpenBotId={openBotId}
            onOpenCreator={openCreator}
            onToggleSave={toggleSave}
            onDownloadPng={handleDownloadPng}
            onToggleFollow={toggleFollow}
            say={say}
          />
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
            onEditorOpenChange={onScriptEditorOpenChange}
            initialScript={pendingOpenScript}
            onInitialScriptConsumed={() => setPendingOpenScript(null)}
            say={say}
            onCountChange={setScriptsCount}
          />
        ) : tab === 'bio-editor' ? (
          <OrbitBioEditorView say={say} />
        ) : tab === 'options' ? (
          <OrbitOptionsView
            onSwitchAccount={handleSwitchAccount}
            onAddOrReconnect={() => handleBrowserLogin({ freshAccount: true })}
            onConnectSession={handleConnectSession}
            onAccountsUpdated={(list) => setSavedAccounts(list)}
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

            {accessStatus && accessStatus.state !== 'online' && !accessBannerDismissed && (
              <div
                className="orbit-surface"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                  padding: '10px 14px',
                  marginBottom: 14,
                }}
              >
                <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                  <strong style={{ fontSize: 12.5 }}>
                    {!accessStatus.installed
                      ? 'Access tunnel is not installed'
                      : !accessStatus.loggedIn || accessStatus.state === 'needs_login'
                        ? 'Access tunnel needs sign-in'
                        : 'Access tunnel is offline'}
                  </strong>
                  <span className="quiet" style={{ fontSize: 11.5 }}>
                    {accessStatus.error || 'Start Tailscale Access so Orbit proxy routes stay live while Orbit is open.'}
                  </span>
                </div>
                <div className="row" style={{ gap: 8, flexShrink: 0 }}>
                  <button type="button" className="btn small" disabled={accessBusy} onClick={handleSetupAccess}>
                    {accessBusy ? (
                      <Loader size={12} />
                    ) : !accessStatus.installed ? (
                      'Install & Start Access'
                    ) : !accessStatus.loggedIn || accessStatus.state === 'needs_login' ? (
                      'Sign in to Access'
                    ) : (
                      'Start Access'
                    )}
                  </button>
                  <button
                    type="button"
                    className="btn small quiet"
                    onClick={() => setAccessBannerDismissed(true)}
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            )}

            {tab === 'discover' && (
              <>
                <div className="orbit-toolbar">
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
                </div>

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
                    <pre>{'  *  (   ·   )  *\nno matching signals'}</pre>
                    <b>No characters matched</b>
                    <span className="quiet" style={{ fontSize: 12.5 }}>Try another search term, tag, or turn off Unmasked only.</span>
                  </div>
                ) : (
                  <>
                    <div className="orbit-grid">
                      {items.map((c) => (
                        <OrbitCardTile
                          key={c.id}
                          card={c}
                          saved={savedSet.has(c.id)}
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

            {tab === 'chats' && (
              <OrbitChatsList
                sessions={sessions}
                onOpenSession={(s) => pushRoute({ kind: 'chat', sessionId: s.id, botId: s.botId })}
                onOpenBotId={openBotId}
                onOpenCreatorId={openCreator}
                onDeleteSession={handleDeleteSession}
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

                {loadingFollowing || (followingIds.length > 0 && currentFollowingItems === undefined) || (!followingFetched && followingIds.length > 0) ? (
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
                    <span className="quiet" style={{ fontSize: 12.5 }}>Follow creators from any character card or manage your session in Settings.</span>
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
                          saved={savedSet.has(c.id)}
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
                library={library}
                loadingLibrary={loadingLibrary}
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
                    <button type="button" className="btn small" onClick={() => setTab('create')}>
                      <IconPlus /> Create your first character
                    </button>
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
                          saved={savedSet.has(c.id)}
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
                personas={personas}
                groups={personaGroups}
                activeId={activePersonaId}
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
        {loregateMounted && (
          <OrbitLoregateView active={currentRoute.kind === 'tab' && tab === 'loregate'} />
        )}
      </div>

      {pendingStart && createPortal(
        <div
          className="orbit-modal-backdrop"
          onClick={() => { if (!startingChat) setPendingStart(null) }}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && !startingChat) setPendingStart(null)
          }}
        >
          <div className="orbit-modal" role="dialog" aria-modal="true" aria-label="Choose Persona for New Chat" onClick={(e) => e.stopPropagation()}>
            <div className="orbit-modal-head">
              <div>
                <h3>Choose Persona</h3>
                <p className="quiet">Starting a new chat with {pendingStart.bot.chatName || pendingStart.bot.name}</p>
              </div>
              <button type="button" className="iconbtn" disabled={startingChat} aria-label="Close" onClick={() => setPendingStart(null)}>
                ✕
              </button>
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
                {startingChat ? <Loader size={12} /> : `Start New Chat${(() => {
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
          onKeyDown={(e) => {
            if (e.key === 'Escape' && !deletingBot) setPendingDeleteBot(null)
          }}
        >
          <div className="orbit-modal orbit-confirm-modal" role="dialog" aria-modal="true" aria-label="Delete Character Confirmation" onClick={(e) => e.stopPropagation()}>
            <div className="orbit-modal-head">
              <div className="orbit-confirm-head-info">
                {pendingDeleteBot.avatar && (
                  <img className="orbit-confirm-thumb" src={pendingDeleteBot.avatar} alt="" />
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
