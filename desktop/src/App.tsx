import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from 'react'
import { flushSync } from 'react-dom'
import type { CollabChatEvent, CollabLocation } from '../shared/collab'
import type { OrbitScriptEditorSection, OrbitSidebarCounts, OrbitTab } from '../shared/orbit'
import type { AccessStatus, Hit, RoomSummary, Skill } from '../shared/types'
import { Loader, Sure } from './ui/bits'
import { Logo } from './ui/Logo'
import { IconAgents, IconBrowser, IconCharacters, IconChat, IconCoffee, IconForward, IconGlobe, IconInbox, IconLibrary, IconModels, IconOrbit, IconPin, IconPlus, IconSearch, IconSettings, IconStack, IconUser, IconUsers } from './ui/icons'
import { ZoomButton } from './ui/ZoomControl'
import { AppTour, type TourViewTarget } from './ui/AppTour'
import { Onboarding } from './views/Onboarding'
import { RoomView } from './views/Room'
import { NewRoom } from './views/NewRoom'
import { Settings } from './views/Settings'
import { SupportView } from './views/Support'
import { WaitingPage } from './views/Waiting'
import { ReportSheet } from './views/Report'
import { Notices } from './ui/Notices'
import { ReleaseNotice } from './ui/ReleaseNotice'
import { Tooltips } from './ui/Tooltips'
import { rove } from './ui/Access'
import { Guard } from './ui/Guard'
import { openReport, type ReportOpen } from './lib/report'
import { OrbitView } from './views/Orbit'
import { OrbitMangaView } from './views/orbit/OrbitMangaView'
import { OrbitNovelView } from './views/orbit/OrbitNovelView'
import { OrbitComicView } from './views/orbit/OrbitComicView'
import { CreatorWorkersSidebar } from './views/CreatorWorkersSidebar'
import { CollabChatPanel } from './views/CollabChatPanel'
import { setCollabChatUnread, useCollabChatUnread, useCollabState } from './views/orbit/OrbitCollabButton'
import { Browser, useBrowserDriver } from './views/Browser'
import { ModelsView } from './views/Models'
import { CookieStacker } from './views/CookieStacker'
import { AccessView } from './views/Access'
import { Palette, type Command } from './views/Palette'
import { ago, boot, desk, mod, reason, reload, useApp, type Access } from './lib/desk'

const alt = /Mac/.test(navigator.platform) ? '⌥' : 'Alt+'

export type View =
  | { name: 'room'; id: string; focus?: string }
  | { name: 'new'; skill?: Skill; pack?: string; text?: string }
  | { name: 'settings' }
  | { name: 'support' }
  | { name: 'orbit' }
  | { name: 'creator' }
  | { name: 'lounge' }
  | { name: 'browser' }
  | { name: 'models' }
  | { name: 'cookies' }
  | { name: 'access' }
  | { name: 'waiting' }

export type Look = 'sunless' | 'neyra'

const saved = <T,>(key: string, fallback: T): T => {
  try {
    const v = localStorage.getItem('sl.' + key)
    return v ? JSON.parse(v) : fallback
  } catch { return fallback }
}
const keep = (key: string, v: unknown) => { try { localStorage.setItem('sl.' + key, JSON.stringify(v)) } catch {} }
const calm = () => !document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches

export function flow(change: () => void, animate = true) {
  if (!animate || calm()) return change()
  document.startViewTransition(() => flushSync(change))
}

function reveal(change: () => void, at?: { x: number; y: number }) {
  if (calm()) return change()
  const x = at?.x ?? innerWidth - 120
  const y = at?.y ?? innerHeight - 60
  const r = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y))
  const root = document.documentElement
  root.classList.add('revealing')
  const t = document.startViewTransition(() => flushSync(change))
  t.ready.then(() => root.animate(
    { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${r}px at ${x}px ${y}px)`] },
    { duration: 620, easing: 'cubic-bezier(.65,0,.25,1)', pseudoElement: '::view-transition-new(root)' },
  ))
  t.finished.finally(() => root.classList.remove('revealing'))
}

const failure = (t: string) => /\b(fail(ed|s)?|error|could ?n[o']t|cannot|can't|not found|denied|refused|unable|timed out|crash)/i.test(t)

export function App() {
  const isAndroidShell =
    typeof window !== 'undefined' &&
    (((window as unknown as { hs?: { platform?: string } }).hs?.platform === 'android') ||
      document.documentElement.dataset.platform === 'android')
  const [theme, setThemeState] = useState<'dark' | 'light'>(() => {
    if (isAndroidShell) {
      const initTheme = (window as unknown as { __hsInitialTheme?: string }).__hsInitialTheme
      if (initTheme === 'light' || initTheme === 'dark') return initTheme
    }
    return saved('theme', 'dark')
  })
  const [zoom, setZoom] = useState({ level: 2.5, defaultLevel: 2.5 })
  const look: Look = 'sunless'
  const [ready, setReady] = useState<boolean>(() => isAndroidShell || saved('ready', false))
  const [tourOpen, setTourOpen] = useState(false)
  const [arriving, setArriving] = useState(false)
  const [view, setView] = useState<View>(() => {
    const initTab = (window as unknown as { __hsInitialTab?: string }).__hsInitialTab
    if (initTab?.startsWith('orbit:')) return { name: 'orbit' }
    if (initTab === 'loregate' || initTab?.startsWith('lounge:')) return { name: 'lounge' }
    if (initTab?.startsWith('creator:')) return { name: 'creator' }
    return { name: 'new' }
  })
  const [orbitTab, setOrbitTabState] = useState<OrbitTab>(() => {
    const initTab = (window as unknown as { __hsInitialTab?: string }).__hsInitialTab
    if (initTab?.startsWith('orbit:')) {
      const sub = initTab.slice(6)
      if (sub === 'discover' || sub === 'chats' || sub === 'following' || sub === 'library' || sub === 'personas' || sub === 'options') return sub
    }
    try {
      const raw = sessionStorage.getItem('hs.orbit.tab')
      return raw === 'chats' || raw === 'following' || raw === 'library' || raw === 'personas' || raw === 'options' ? raw : 'discover'
    } catch { return 'discover' }
  })
  const [creatorTab, setCreatorTabState] = useState<'characters' | 'scripts' | 'loregate' | 'leaderboard' | 'media' | 'bio-editor' | 'create' | 'edit'>(() => {
    const initTab = (window as unknown as { __hsInitialTab?: string }).__hsInitialTab
    if (initTab === 'loregate') return 'loregate'
    if (initTab?.startsWith('creator:')) {
      const sub = initTab.slice(8)
      if (sub === 'create' || sub === 'edit' || sub === 'scripts' || sub === 'loregate' || sub === 'leaderboard' || sub === 'media' || sub === 'bio-editor' || sub === 'characters') return sub
    }
    try {
      const raw = sessionStorage.getItem('hs.creator.tab')
      return raw === 'create' || raw === 'edit' || raw === 'scripts' || raw === 'loregate' || raw === 'leaderboard' || raw === 'media' || raw === 'bio-editor' ? raw : 'characters'
    } catch { return 'characters' }
  })
  const [createSection, setCreateSection] = useState<'overview' | 'bio' | 'definition'>('overview')
  const [editSection, setEditSection] = useState<'overview' | 'bio' | 'definition'>('overview')
  const [loregateSection, setLoregateSection] = useState<'home' | 'wiki'>('home')
  const [loungeSection, setLoungeSection] = useState<'anime' | 'manga' | 'novels' | 'comics'>(() => {
    try {
      const raw = sessionStorage.getItem('hs.lounge.tab')
      return raw === 'manga' || raw === 'novels' || raw === 'comics' ? raw : 'anime'
    } catch { return 'anime' }
  })
  const [mangaResetSeq, setMangaResetSeq] = useState(0)
  const [novelResetSeq, setNovelResetSeq] = useState(0)
  const [comicResetSeq, setComicResetSeq] = useState(0)
  useEffect(() => {
    const onSec = (e: Event) => {
      const detail = (e as CustomEvent<string>).detail
      if (detail === 'exports') setLoregateSection('wiki')
      else setLoregateSection('home')
    }
    window.addEventListener('loregate:section-changed', onSec)
    return () => window.removeEventListener('loregate:section-changed', onSec)
  }, [])
  const [editingBot, setEditingBot] = useState<{ id: string; name: string } | null>(null)
  const [scriptSection, setScriptSection] = useState<OrbitScriptEditorSection>('entries')
  const [scriptEditorOpen, setScriptEditorOpen] = useState(false)
  const [creatorSidebarMode, setCreatorSidebarMode] = useState<'nav' | 'workers'>('nav')
  const [workerRoomId, setWorkerRoomId] = useState<string | null>(null)
  const [collabChatOpen, setCollabChatOpen] = useState(false)
  const collabUnreadRef = useRef(0)
  const autoOpenedRoomRef = useRef('')
  const collabUnread = useCollabChatUnread()
  const collab = useCollabState()
  const clearCollabUnread = useCallback(() => {
    collabUnreadRef.current = 0
    setCollabChatUnread(0)
  }, [])
  const [orbitResetSeq, setOrbitResetSeq] = useState(0)
  const [orbitCounts, setOrbitCounts] = useState<OrbitSidebarCounts>({ chats: 0, following: 0, library: 0, characters: 0, scripts: 0, personas: 0 })
  type NavEntry = { view: View; orbitTab: OrbitTab; creatorTab: typeof creatorTab }
  const navRef = useRef<{ stack: NavEntry[]; idx: number }>({ stack: [], idx: -1 })
  const navRestoringRef = useRef(false)
  const lastNavAtRef = useRef(0)
  const [palette, setPalette] = useState(false)
  const [toast, setToast] = useState<{ text: string; id: number } | null>(null)
  const [report, setReport] = useState<ReportOpen | null>(null)

  useEffect(() => {
    const to = (e: Event) => go((e as CustomEvent<View>).detail)
    addEventListener('hs:go', to)
    return () => removeEventListener('hs:go', to)
  })
  useEffect(() => {
    const open = (e: Event) => setReport((e as CustomEvent<ReportOpen>).detail ?? {})
    addEventListener('hs:report', open)
    return () => removeEventListener('hs:report', open)
  }, [])

  const [access, setAccessState] = useState<Access>(saved('access', 'workspace'))
  const [workspace, setWorkspaceState] = useState<string>(saved('workspace', ''))
  const loaded = useApp((s) => s.loaded)
  const all = useApp((s) => s.rooms)
  const mainAll = all.filter((r) => r.pack !== 'creator-hub')
  const rooms = [...mainAll.filter((r) => r.pinned && !r.archived), ...mainAll.filter((r) => !r.pinned && !r.archived)]
  const archived = mainAll.filter((r) => r.archived)
  const [showArchived, setShowArchived] = useState(false)
  const [ctx, setCtx] = useState<{ room: RoomSummary; x: number; y: number; from: HTMLElement } | null>(null)
  const menuFor = (room: RoomSummary) => (e: MouseEvent<HTMLButtonElement>) => {
    e.preventDefault()
    const r = e.currentTarget.getBoundingClientRect()
    const atPointer = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom
    setCtx({ room, x: atPointer ? e.clientX : r.left + 16, y: atPointer ? e.clientY : r.bottom, from: e.currentTarget })
  }
  const needs = all.filter((r) => r.waiting).length
  const skills = useApp((s) => s.skills)
  const altTabShortcuts = useApp((s) => s.settings.altTabShortcuts !== false)
  const hasBrowserDriver = useBrowserDriver()
  const [accessOnline, setAccessOnline] = useState(false)
  const env = useApp((s) => s.env)

  useEffect(() => { boot() }, [])
  useEffect(() => {
    void desk.call('access:status').then((s) => setAccessOnline((s as AccessStatus).state === 'online')).catch(() => {})
    return desk.on('access', (s) => setAccessOnline((s as AccessStatus).state === 'online'))
  }, [])
  useEffect(() => { if (workspace && workspace === env.cwd) setWorkspaceState('') }, [env.cwd, workspace])
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme
    keep('theme', theme)
    desk.call('theme', theme === 'dark')
  }, [theme])
  useLayoutEffect(() => { document.documentElement.dataset.look = look; keep('look', look) }, [look])
  useLayoutEffect(() => {
    if (isAndroidShell) {
      document.documentElement.dataset.platform = 'android'
      return
    }
    document.documentElement.dataset.platform = /^Win/.test(navigator.platform) ? 'win32' : /Mac/.test(navigator.platform) ? 'darwin' : 'linux'
  }, [isAndroidShell])

  const searchButton = useRef<HTMLButtonElement>(null)
  const listed = useRef(new Set<string>())
  const first = useRef(true)
  useEffect(() => {
    if (!loaded) return
    const ids = new Set(all.map((r) => r.id))
    const gone = view.name === 'room' && !ids.has(view.id) && (first.current || listed.current.has(view.id))
    listed.current = ids
    first.current = false
    if (gone) setView({ name: 'new' })
  }, [loaded, all, view])

  const setTheme = (t: 'dark' | 'light', e?: MouseEvent) => { if (t !== theme) reveal(() => setThemeState(t), e && { x: e.clientX, y: e.clientY }) }
  const setAccess = (a: Access) => { setAccessState(a); keep('access', a) }
  const setWorkspace = (w: string) => { setWorkspaceState(w); keep('workspace', w) }
  const say = useCallback((text: string) => setToast({ text, id: Date.now() }), [])
  const applyZoomState = useCallback((v: unknown) => {
    const d = v as { level?: number; defaultLevel?: number } | null
    if (d && typeof d.level === 'number' && typeof d.defaultLevel === 'number') {
      setZoom({ level: d.level, defaultLevel: d.defaultLevel })
    }
  }, [])
  useEffect(() => {
    desk.call('zoom:get').then(applyZoomState).catch(() => {})
    return desk.on('zoom', applyZoomState)
  }, [applyZoomState])
  const zoomSet = useCallback((level: number) => {
    desk.call('zoom:set', level).then(applyZoomState).catch((e) => say(reason(e)))
  }, [applyZoomState, say])
  const zoomStep = useCallback((delta: number) => {
    desk.call('zoom:step', delta).then(applyZoomState).catch((e) => say(reason(e)))
  }, [applyZoomState, say])
  const zoomReset = useCallback(() => {
    desk.call('zoom:reset').then(applyZoomState).catch((e) => say(reason(e)))
  }, [applyZoomState, say])
  const zoomPct = Math.round(Math.pow(1.2, zoom.level - zoom.defaultLevel) * 100)
  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), toast && failure(toast.text) ? 7000 : 2800)
    return () => clearTimeout(t)
  }, [toast])

  const go = (v: View) => { setPalette(false); setView(v) }
  useEffect(() => {
    if (!ready) return
    if (navRestoringRef.current) {
      navRestoringRef.current = false
      return
    }
    const key = (e: NavEntry) =>
      `${e.view.name}:${e.view.name === 'room' ? e.view.id : e.view.name === 'orbit' ? e.orbitTab : e.view.name === 'creator' ? e.creatorTab : ''}`
    const cur: NavEntry = { view, orbitTab, creatorTab }
    const h = navRef.current
    if (h.idx >= 0 && key(h.stack[h.idx]) === key(cur)) return
    h.stack = h.stack.slice(0, h.idx + 1)
    h.stack.push(cur)
    if (h.stack.length > 60) h.stack.shift()
    h.idx = h.stack.length - 1
  }, [ready, view, orbitTab, creatorTab])

  const triggerNav = useCallback((dir: 'back' | 'forward') => {
    const now = performance.now()
    if (now - lastNavAtRef.current < 120) return
    lastNavAtRef.current = now
    if (!ready) return
    if (palette) {
      if (dir === 'back') openPalette(false)
      return
    }
    if (view.name === 'browser') {
      void desk.call('browser:nav', dir).catch(() => {})
      return
    }
    if (view.name === 'orbit' || view.name === 'creator') {
      const ev = new CustomEvent('sunless:nav', { detail: { dir }, cancelable: true })
      const notHandled = window.dispatchEvent(ev)
      if (!notHandled) return
    }
    const h = navRef.current
    const nextIdx = h.idx + (dir === 'back' ? -1 : 1)
    if (nextIdx < 0 || nextIdx >= h.stack.length) return
    const entry = h.stack[nextIdx]
    h.idx = nextIdx
    navRestoringRef.current = true
    setOrbitTabState(entry.orbitTab)
    try { sessionStorage.setItem('hs.orbit.tab', entry.orbitTab) } catch {}
    setCreatorTabState(entry.creatorTab)
    try { sessionStorage.setItem('hs.creator.tab', entry.creatorTab) } catch {}
    setView(entry.view)
  }, [ready, palette, view.name])

  useEffect(() => {
    const onMouseUp = (e: globalThis.MouseEvent) => {
      if (e.button !== 3 && e.button !== 4) return
      e.preventDefault()
      triggerNav(e.button === 3 ? 'back' : 'forward')
    }
    window.addEventListener('mouseup', onMouseUp, true)
    const off = desk.on('nav', (dir) => {
      if (dir === 'back' || dir === 'forward') triggerNav(dir)
    })
    return () => {
      window.removeEventListener('mouseup', onMouseUp, true)
      off?.()
    }
  }, [triggerNav])
  const setOrbitTab = (t: OrbitTab) => {
    if (t === 'characters' || t === 'scripts' || t === 'loregate' || t === 'leaderboard' || t === 'media' || t === 'bio-editor' || t === 'create' || t === 'edit') {
      setCreatorTabState(t)
      try { sessionStorage.setItem('hs.creator.tab', t) } catch {}
      setView({ name: 'creator' })
      return
    }
    setOrbitTabState(t)
    try { sessionStorage.setItem('hs.orbit.tab', t) } catch {}
    setView({ name: 'orbit' })
  }
  const goOrbitTab = (t: OrbitTab) => {
    setOrbitTabState(t)
    try { sessionStorage.setItem('hs.orbit.tab', t) } catch {}
    setOrbitResetSeq((n) => n + 1)
    go({ name: 'orbit' })
  }
  const goCreatorTab = (t: 'characters' | 'scripts' | 'loregate' | 'leaderboard' | 'media' | 'bio-editor' | 'create' | 'edit') => {
    setCreatorTabState(t)
    try { sessionStorage.setItem('hs.creator.tab', t) } catch {}
    setOrbitResetSeq((n) => n + 1)
    go({ name: 'creator' })
  }

  useEffect(() => {
    const win = window as unknown as {
      __hsNavigate?: (target: string) => void
      __hsBack?: () => boolean
      __hsSetTheme?: (t: 'dark' | 'light') => void
    }
    win.__hsNavigate = (target: string) => {
      const t = String(target || '').trim()
      if (!t) return
      setPalette(false)
      if (t === 'collab:chat') {
        setCollabChatOpen(true)
        clearCollabUnread()
        return
      }
      if (t === 'loregate' || t === 'lounge' || t === 'lounge:anime') {
        setLoungeSection('anime')
        try { sessionStorage.setItem('hs.lounge.tab', 'anime') } catch {}
        setLoregateSection('home')
        setOrbitResetSeq((n) => n + 1)
        setView({ name: 'lounge' })
        window.dispatchEvent(new CustomEvent('loregate:home'))
        return
      }
      if (t === 'lounge:manga') {
        setLoungeSection('manga')
        try { sessionStorage.setItem('hs.lounge.tab', 'manga') } catch {}
        setMangaResetSeq((n) => n + 1)
        setView({ name: 'lounge' })
        return
      }
      if (t === 'lounge:novels') {
        setLoungeSection('novels')
        try { sessionStorage.setItem('hs.lounge.tab', 'novels') } catch {}
        setNovelResetSeq((n) => n + 1)
        setView({ name: 'lounge' })
        return
      }
      if (t === 'lounge:comics') {
        setLoungeSection('comics')
        try { sessionStorage.setItem('hs.lounge.tab', 'comics') } catch {}
        setComicResetSeq((n) => n + 1)
        setView({ name: 'lounge' })
        return
      }
      if (t === 'creator:wiki') {
        setLoregateSection('wiki')
        setCreatorTabState('loregate')
        try { sessionStorage.setItem('hs.creator.tab', 'loregate') } catch {}
        setOrbitResetSeq((n) => n + 1)
        setView({ name: 'creator' })
        window.dispatchEvent(new CustomEvent('loregate:section', { detail: 'exports' }))
        return
      }
      if (t.startsWith('orbit:')) {
        const sub = t.slice('orbit:'.length) as OrbitTab
        setOrbitTabState(sub || 'discover')
        try { sessionStorage.setItem('hs.orbit.tab', sub || 'discover') } catch {}
        setOrbitResetSeq((n) => n + 1)
        setView({ name: 'orbit' })
        return
      }
      if (t === 'settings' || t === 'models' || t === 'cookies' || t === 'access' || t === 'new' || t === 'browser') {
        setView({ name: t } as View)
      }
    }
    win.__hsBack = () => {
      if (palette) {
        setPalette(false)
        return true
      }
      if (collabChatOpen) {
        setCollabChatOpen(false)
        return true
      }
      if (view.name === 'orbit' || view.name === 'creator') {
        const ev = new CustomEvent('sunless:nav', { detail: { dir: 'back' }, cancelable: true })
        const notHandled = window.dispatchEvent(ev)
        if (!notHandled) return true
      }
      return false
    }
    win.__hsSetTheme = (t: 'dark' | 'light') => {
      if (t === 'dark' || t === 'light') setThemeState(t)
    }
    return () => {
      delete win.__hsNavigate
      delete win.__hsBack
      delete win.__hsSetTheme
    }
  }, [clearCollabUnread, palette, collabChatOpen, view.name])

  useEffect(() => {
    if (!isAndroidShell) return
    void desk.call('orbit:counts', orbitCounts).catch(() => {})
  }, [isAndroidShell, orbitCounts])
  const lastSel = useRef<DOMRect | null>(null)
  const selRoomPos = view.name === 'room' ? `${rooms.findIndex((r) => r.id === view.id)}:${showArchived ? archived.findIndex((r) => r.id === view.id) : -1}` : ''
  const selKey = loaded && ready ? `${view.name}:${view.name === 'orbit' ? orbitTab : view.name === 'creator' ? creatorTab : view.name === 'room' ? view.id : ''}:${selRoomPos}:${needs > 0}:${showArchived}:${look}` : ''
  useLayoutEffect(() => {
    const el = document.querySelector<HTMLElement>('.sidebar .sbsel')
    const now = el?.getBoundingClientRect() ?? null
    const was = lastSel.current
    lastSel.current = now
    if (!el || !now || !was || calm() || Math.abs(was.top - now.top) < 1) return
    el.animate([{ transform: `translateY(${was.top - now.top}px)` }, { transform: 'none' }], { duration: 380, easing: 'cubic-bezier(.3,.9,.2,1)' })
  }, [selKey])
  const openPalette = (open: boolean) => setPalette(open)
  useEffect(() => desk.on('open-room', (id: string) => go({ name: 'room', id })), [])
  useEffect(() => {
    const onOpenWorker = (e: Event) => {
      const roomId = (e as CustomEvent<{ roomId?: string }>).detail?.roomId
      if (!roomId) return
      setWorkerRoomId(roomId)
      setCreatorSidebarMode('workers')
      if (view.name !== 'creator') setView({ name: 'creator' })
    }
    window.addEventListener('orbit:open-worker', onOpenWorker)
    const onQuoteToWorker = (ev: Event) => {
      const detail = (ev as CustomEvent<{ text: string; who?: string; from?: 'user' | 'assistant'; __replayed?: boolean }>).detail
      if (!detail?.text?.trim()) return
      if (creatorSidebarMode !== 'workers') {
        setCreatorSidebarMode('workers')
        if (!detail.__replayed) {
          setTimeout(() => {
            window.dispatchEvent(new CustomEvent('orbit:quote-to-worker', { detail: { ...detail, __replayed: true } }))
          }, 120)
        }
      }
    }
    window.addEventListener('orbit:quote-to-worker', onQuoteToWorker)
    return () => {
      window.removeEventListener('orbit:open-worker', onOpenWorker)
      window.removeEventListener('orbit:quote-to-worker', onQuoteToWorker)
    }
  }, [view.name, creatorSidebarMode])
  useEffect(() => {
    const offs = [
      desk.on('orbit:create-section', (sec: unknown) => {
        if (sec === 'overview' || sec === 'bio' || sec === 'definition') {
          setCreateSection(sec)
          setEditSection(sec)
        }
      }),
      desk.on('orbit:creator-tab', (t: unknown) => {
        if (t === 'characters' || t === 'scripts' || t === 'loregate' || t === 'leaderboard' || t === 'media' || t === 'bio-editor' || t === 'create' || t === 'edit') {
          setCreatorTabState(t)
          try { sessionStorage.setItem('hs.creator.tab', t) } catch {}
        }
      }),
      desk.on('orbit:open-bot', (botId: unknown) => {
        const clean = typeof botId === 'string' ? botId.trim() : ''
        if (!clean) return
        try { sessionStorage.setItem('hs.orbit.pendingBot', clean) } catch {}
        setOrbitTabState('discover')
        try { sessionStorage.setItem('hs.orbit.tab', 'discover') } catch {}
        setView({ name: 'orbit' })
        window.dispatchEvent(new CustomEvent('orbit:open-bot', { detail: { botId: clean } }))
      }),
    ]
    return () => offs.forEach((f) => f?.())
  }, [])

  useEffect(() => {
    if (!loaded || !ready) return
    void (desk.call('orbit:pending-bot') as Promise<string | null>).then((botId) => {
      const clean = typeof botId === 'string' ? botId.trim() : ''
      if (!clean) return
      try { sessionStorage.setItem('hs.orbit.pendingBot', clean) } catch {}
      setOrbitTabState('discover')
      try { sessionStorage.setItem('hs.orbit.tab', 'discover') } catch {}
      setView({ name: 'orbit' })
      window.dispatchEvent(new CustomEvent('orbit:open-bot', { detail: { botId: clean } }))
    }).catch(() => {})
  }, [loaded, ready])

  // Collaborator chat dock open/unread + live page presence broadcast & Jump-to-Owner navigation.
  useEffect(() => {
    const onOpenChat = () => {
      setCollabChatOpen(true)
      clearCollabUnread()
    }
    const onGotoLoc = (e: Event) => {
      const loc = (e as CustomEvent<CollabLocation>).detail
      if (!loc?.space || !loc.tab) return
      if (loc.space === 'orbit') {
        const t = loc.tab as OrbitTab
        setOrbitTabState(t)
        try { sessionStorage.setItem('hs.orbit.tab', t) } catch {}
        setOrbitResetSeq((n) => n + 1)
        go({ name: 'orbit' })
      } else if (loc.space === 'creator') {
        const t = loc.tab as 'characters' | 'scripts' | 'loregate' | 'leaderboard' | 'media' | 'bio-editor' | 'create' | 'edit'
        setCreatorTabState(t)
        try { sessionStorage.setItem('hs.creator.tab', t) } catch {}
        if (t === 'create' && (loc.sub === 'overview' || loc.sub === 'bio' || loc.sub === 'definition')) {
          setCreateSection(loc.sub)
        } else if (t === 'edit' && (loc.sub === 'overview' || loc.sub === 'bio' || loc.sub === 'definition')) {
          setEditSection(loc.sub)
        } else if (t === 'scripts' && loc.sub && ['entries', 'json', 'characters', 'test', 'configure', 'history'].includes(loc.sub)) {
          setScriptSection(loc.sub as OrbitScriptEditorSection)
        } else if (t === 'loregate' && (loc.sub === 'home' || loc.sub === 'wiki')) {
          setLoregateSection(loc.sub)
          window.dispatchEvent(new CustomEvent('loregate:section', { detail: loc.sub === 'wiki' ? 'exports' : 'workspace' }))
        }
        setOrbitResetSeq((n) => n + 1)
        go({ name: 'creator' })
      } else {
        const valid = ['new', 'settings', 'support', 'models', 'cookies', 'access', 'browser', 'waiting']
        if (valid.includes(loc.tab)) go({ name: loc.tab as Exclude<View['name'], 'room' | 'orbit' | 'creator'> })
      }
      say(`Jumped to ${loc.label}`)
    }
    window.addEventListener('collab:open-chat', onOpenChat)
    window.addEventListener('collab:goto-location', onGotoLoc)
    return () => {
      window.removeEventListener('collab:open-chat', onOpenChat)
      window.removeEventListener('collab:goto-location', onGotoLoc)
    }
  }, [clearCollabUnread])

  useEffect(() => {
    const off = desk.on('collab:chat', (raw) => {
      const evt = raw as CollabChatEvent | null
      if (!evt || evt.type !== 'message' || !evt.isRemote) return
      if (collabChatOpen) {
        clearCollabUnread()
      } else {
        collabUnreadRef.current += 1
        setCollabChatUnread(collabUnreadRef.current)
      }
    })
    return off
  }, [collabChatOpen, clearCollabUnread])

  // Auto-open floating Room chats once per new live room (stays closed if dismissed mid-session).
  useEffect(() => {
    if (!ready) return
    const activeKey = collab?.active ? (collab.roomKey || '') : ''
    if (!activeKey) {
      autoOpenedRoomRef.current = ''
      return
    }
    if (autoOpenedRoomRef.current !== activeKey) {
      autoOpenedRoomRef.current = activeKey
      setCollabChatOpen(true)
      clearCollabUnread()
    }
  }, [ready, collab?.active, collab?.roomKey, clearCollabUnread])

  useEffect(() => {
    if (!ready) return
    const cap = (s: string) => s ? s.slice(0, 1).toUpperCase() + s.slice(1) : s
    let loc: CollabLocation
    if (view.name === 'orbit') {
      const names: Record<string, string> = {
        discover: 'Discover',
        chats: 'Chats',
        following: 'Following',
        library: 'Library',
        personas: 'Personas',
        options: 'Orbit Settings',
      }
      loc = { space: 'orbit', tab: orbitTab, label: names[orbitTab] || cap(orbitTab), at: Date.now() }
    } else if (view.name === 'creator') {
      if (creatorTab === 'create') {
        loc = { space: 'creator', tab: 'create', sub: createSection, label: `Create · ${cap(createSection)}`, at: Date.now() }
      } else if (creatorTab === 'edit') {
        const prefix = editingBot?.name ? editingBot.name.slice(0, 18) : 'Updating Bot'
        loc = { space: 'creator', tab: 'edit', sub: editSection, label: `${prefix} · ${cap(editSection)}`, at: Date.now() }
      } else if (creatorTab === 'scripts') {
        loc = { space: 'creator', tab: 'scripts', sub: scriptEditorOpen ? scriptSection : undefined, label: scriptEditorOpen ? `Scripts · ${cap(scriptSection)}` : 'Scripts & Lorebooks', at: Date.now() }
      } else if (creatorTab === 'loregate') {
        loc = { space: 'creator', tab: 'loregate', sub: 'wiki', label: 'Wiki', at: Date.now() }
      } else if (creatorTab === 'bio-editor') {
        loc = { space: 'creator', tab: 'bio-editor', label: 'Bio Studio', at: Date.now() }
      } else if (creatorTab === 'leaderboard') {
        loc = { space: 'creator', tab: 'leaderboard', label: 'Leaderboard', at: Date.now() }
      } else if (creatorTab === 'media') {
        loc = { space: 'creator', tab: 'media', label: 'Media Library', at: Date.now() }
      } else {
        loc = { space: 'creator', tab: 'characters', label: 'My Characters', at: Date.now() }
      }
    } else if (view.name === 'lounge') {
      loc = { space: 'lounge', tab: 'anime', label: 'Lounge · Anime', at: Date.now() }
    } else {
      const names: Record<string, string> = {
        new: 'New room',
        room: 'Sunless room',
        models: 'Models',
        cookies: 'Cookies',
        access: 'Access',
        browser: 'Browser',
        waiting: 'Needs you',
        support: 'Support',
        settings: 'Settings',
      }
      loc = { space: 'sunless', tab: view.name, label: names[view.name] || cap(view.name), at: Date.now() }
    }
    void desk.call('collab:location', loc).catch(() => {})
  }, [ready, view.name, orbitTab, creatorTab, createSection, editSection, scriptSection, scriptEditorOpen, loregateSection, editingBot?.name, collab?.active])

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!ready) return
      // Ignore numpad digits so Windows Alt-codes (e.g. Alt+0151 for em dash) work even when enabled.
      const isNumpad = e.location === 3 || e.code.startsWith('Numpad')
      if (altTabShortcuts && !isNumpad && !e.repeat && e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
        if (e.key === '1') { e.preventDefault(); go({ name: 'new' }); return }
        if (e.key === '2') { e.preventDefault(); goOrbitTab('discover'); return }
        if (e.key === '3') { e.preventDefault(); goCreatorTab('characters'); return }
        if (e.key === '4') {
          e.preventDefault()
          goLounge()
          return
        }
      }
      if (!(e.metaKey || e.ctrlKey)) return
      const k = e.key.toLowerCase()
      if (k === 'k') {
        e.preventDefault()
        if (view.name === 'orbit' || (view.name === 'creator' && creatorTab === 'characters')) {
          window.dispatchEvent(new CustomEvent('orbit:focus-search'))
          return
        }
        if (!palette) openPalette(true)
      }
      if (k === 'n') { e.preventDefault(); go({ name: 'new' }) }
      if (k === ',') { e.preventDefault(); go({ name: 'settings' }) }
      if (e.shiftKey && k === 'b') { e.preventDefault(); go({ name: 'browser' }) }
      if (/^[1-9]$/.test(k) && rooms[Number(k) - 1]) { e.preventDefault(); go({ name: 'room', id: rooms[Number(k) - 1].id }) }
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  })

  const finish = (folder: string | null) => {
    if (folder) setWorkspace(folder)
    keep('ready', true)
    setReady(true)
    setArriving(true)
    setTimeout(() => setArriving(false), 1100)
  }

  // Auto-launch the interactive tour once after onboarding finishes (replayable from Settings or Ctrl+K).
  useEffect(() => {
    if (!loaded || !ready || isAndroidShell) return
    if (saved<boolean>('tour.v1', false)) return
    const t = setTimeout(() => setTourOpen(true), 420)
    return () => clearTimeout(t)
  }, [loaded, ready, isAndroidShell])

  const closeTour = useCallback(() => {
    keep('tour.v1', true)
    setTourOpen(false)
  }, [])

  const tourNavigate = useCallback((target: TourViewTarget) => {
    setPalette(false)
    if (target === 'new') setView({ name: 'new' })
    else if (target === 'cookies') setView({ name: 'cookies' })
    else if (target === 'models') setView({ name: 'models' })
    else if (target === 'access') setView({ name: 'access' })
  }, [])
  const goLounge = (sub?: 'anime' | 'manga' | 'novels' | 'comics') => {
    const target = sub ?? loungeSection
    setLoungeSection(target)
    try { sessionStorage.setItem('hs.lounge.tab', target) } catch {}
    if (target === 'anime') {
      setLoregateSection('home')
      if (view.name === 'lounge' && loungeSection === 'anime') {
        setOrbitResetSeq((n) => n + 1)
        window.dispatchEvent(new CustomEvent('loregate:home'))
      }
    } else if (target === 'manga' && view.name === 'lounge' && loungeSection === 'manga') {
      setMangaResetSeq((n) => n + 1)
    } else if (target === 'novels' && view.name === 'lounge' && loungeSection === 'novels') {
      setNovelResetSeq((n) => n + 1)
    } else if (target === 'comics' && view.name === 'lounge' && loungeSection === 'comics') {
      setComicResetSeq((n) => n + 1)
    }
    go({ name: 'lounge' })
  }

  const lastSpaceRef = useRef<'sunless' | 'orbit' | 'creator' | 'lounge'>('sunless')

  if (!loaded) return <div className="booting"><Loader size={14} /></div>
  if (!ready) return <Onboarding onDone={finish} workspace={workspace} setTheme={(t, e) => setTheme(t, e)} theme={theme} />

  const commands: Command[] = [
    { group: 'Actions', label: 'New room', hint: `${mod}N`, run: () => go({ name: 'new' }) },
    { group: 'Actions', label: 'Interactive app tour', hint: 'Walkthrough', run: () => { setPalette(false); setTourOpen(true) } },
    ...rooms.map((r) => ({ group: 'Rooms' as const, label: r.name, hint: r.waiting ? 'needs you' : r.busy ? 'working' : ago(r.updated), run: () => go({ name: 'room', id: r.id }) })),
    ...skills.map((s) => ({ group: 'Skills' as const, label: s.name, hint: `${s.steps.length} steps`, run: () => go({ name: 'new', skill: s }) })),
    { group: 'Go to', label: 'Orbit', hint: altTabShortcuts ? `${alt}2 · Discover characters` : 'Discover characters', run: () => goOrbitTab('discover') },
    { group: 'Go to', label: 'Orbit: Chats', hint: 'Active & recent RP chats', run: () => goOrbitTab('chats') },
    { group: 'Go to', label: 'Orbit: Following', hint: 'Followed creators feed', run: () => goOrbitTab('following') },
    { group: 'Go to', label: 'Orbit: Library', hint: 'Saved character vault', run: () => goOrbitTab('library') },
    { group: 'Go to', label: 'Orbit: Personas', hint: 'Roleplay personas', run: () => goOrbitTab('personas') },
    { group: 'Go to', label: 'Orbit: Settings', hint: 'Orbit account & preferences', run: () => goOrbitTab('options') },
    { group: 'Go to', label: 'Creator Hub', hint: altTabShortcuts ? `${alt}3 · My Characters` : 'My Characters', run: () => goCreatorTab('characters') },
    { group: 'Go to', label: 'Create Character', hint: 'Creator Hub', run: () => goCreatorTab('create') },
    { group: 'Go to', label: 'Scripts & Lorebooks', hint: 'Creator Hub scripts synced with JanitorAI', run: () => goCreatorTab('scripts') },
    { group: 'Go to', label: 'Bio Studio', hint: 'Creator Hub visual bio editor', run: () => goCreatorTab('bio-editor') },
    { group: 'Go to', label: 'Media Library', hint: 'JanitorAI folders & uploads', run: () => goCreatorTab('media') },
    { group: 'Go to', label: 'Leaderboard', hint: 'Creator Hub rankings', run: () => goCreatorTab('leaderboard') },
    { group: 'Go to', label: 'Wiki', hint: 'Creator Hub · Canon wiki vaults', run: () => goCreatorTab('loregate') },
    { group: 'Go to', label: 'Lounge', hint: altTabShortcuts ? `${alt}4 · Entertainment` : 'Entertainment', run: () => goLounge() },
    { group: 'Go to', label: 'Lounge: Anime', hint: 'Stream airing & trending anime', run: () => goLounge('anime') },
    { group: 'Go to', label: 'Lounge: Manga', hint: 'Read manga, manhwa & manhua', run: () => goLounge('manga') },
    { group: 'Go to', label: 'Lounge: Light Novels', hint: 'Read light novels & web novels', run: () => goLounge('novels') },
    { group: 'Go to', label: 'Lounge: Comics', hint: 'Read comics & local .cbz archives', run: () => goLounge('comics') },
    { group: 'Go to', label: 'Models', hint: 'Live Kimi & Codex models & effort', run: () => go({ name: 'models' }) },
    { group: 'Go to', label: 'Cookies', hint: 'Manage Kimi & Codex logins', run: () => go({ name: 'cookies' }) },
    { group: 'Go to', label: 'Access', hint: 'Tailscale & Cloudflare remote tunnel', run: () => go({ name: 'access' }) },
    { group: 'Go to', label: 'Browser', hint: `${mod}⇧B`, run: () => go({ name: 'browser' }) },
    { group: 'Go to', label: 'Support', hint: 'Dev logs, updates & Ko-fi', run: () => go({ name: 'support' }) },
    { group: 'Go to', label: 'Settings', hint: `${mod},`, run: () => go({ name: 'settings' }) },
    { group: 'Actions', label: theme === 'dark' ? 'Switch to light' : 'Switch to dark', hint: 'Appearance', run: () => setTheme(theme === 'dark' ? 'light' : 'dark') },
    { group: 'Actions', label: 'Zoom out', hint: `${mod}−`, run: () => zoomStep(-0.5) },
    { group: 'Actions', label: 'Zoom in', hint: `${mod}+`, run: () => zoomStep(0.5) },
    { group: 'Actions', label: 'Reset zoom', hint: `${mod}0 (${zoomPct}%)`, run: zoomReset },
    { group: 'Actions', label: 'Refresh Kimi status', hint: 'Kimi', run: async () => { await reload.agents(); say('Checked Kimi status') } },
    { group: 'Actions', label: 'Mode: Plan', hint: 'Read and plan only', run: () => setAccess('plan') },
    { group: 'Actions', label: 'Mode: Ask', hint: 'Changes wait for your OK', run: () => setAccess('ask') },
    { group: 'Actions', label: 'Mode: Auto', hint: 'Free inside the folder', run: () => setAccess('workspace') },
    { group: 'Actions', label: 'Mode: Full access', hint: 'Anything on this computer', run: () => setAccess('full') },
  ]
  const openHit = (h: Hit) => go({ name: 'room', id: h.room, focus: h.event })

  const on = (name: View['name'], id?: string) => view.name === name && (!id || (view.name === 'room' && view.id === id))
  const inOrbit = view.name === 'orbit'
  const inCreatorHub = view.name === 'creator'
  const inLounge = view.name === 'lounge'
  const inSpace = inOrbit || inCreatorHub || inLounge
  if (inOrbit) lastSpaceRef.current = 'orbit'
  else if (inCreatorHub) lastSpaceRef.current = 'creator'
  else if (inLounge) lastSpaceRef.current = 'lounge'
  else if (view.name !== 'settings' && view.name !== 'support') lastSpaceRef.current = 'sunless'
  const sidebarSpace = (view.name === 'settings' || view.name === 'support')
    ? lastSpaceRef.current
    : (inOrbit ? 'orbit' : inCreatorHub ? 'creator' : inLounge ? 'lounge' : 'sunless')
  const showOrbitSidebar = sidebarSpace === 'orbit'
  const showCreatorSidebar = sidebarSpace === 'creator'
  const showLoungeSidebar = sidebarSpace === 'lounge'
  const showSpaceSidebar = showOrbitSidebar || showCreatorSidebar || showLoungeSidebar
  const inWorkers = showCreatorSidebar && creatorSidebarMode === 'workers'
  const sel = <i className="sbsel" />

  return (
    <div className={`app${arriving ? ' arriving' : ''}${showCreatorSidebar ? ' creator-hub' : ''}${inWorkers ? ' creator-workers' : ''}`}>
      <aside className="sidebar">
        {inWorkers ? (
          <CreatorWorkersSidebar
            workspace={workspace || env.cwd}
            creatorTab={creatorTab}
            activeRoomId={workerRoomId}
            setActiveRoomId={setWorkerRoomId}
            onBack={() => setCreatorSidebarMode('nav')}
            onOpenFullRoom={(id) => go({ name: 'room', id })}
            say={say}
          />
        ) : (
          <>
            <div className="sbtop" />
            <div className="sbbrand">
              <div
                className={`sb-space-slider is-${sidebarSpace}`}
                role="tablist"
                aria-label="Workspace switcher"
              >
                <span className="sb-space-thumb" aria-hidden="true" />
                <button
                  type="button"
                  role="tab"
                  aria-selected={sidebarSpace === 'sunless'}
                  data-tour="nav-sunless"
                  className={sidebarSpace === 'sunless' ? 'on' : ''}
                  onClick={() => go({ name: 'new' })}
                  title="Sunless"
                >
                  <Logo size={18} />
                  <span>Sunless</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={sidebarSpace === 'orbit'}
                  data-tour="nav-orbit"
                  className={sidebarSpace === 'orbit' ? 'on' : ''}
                  onClick={() => goOrbitTab(inOrbit ? 'discover' : orbitTab)}
                  title={altTabShortcuts ? `Orbit (${alt}2)` : 'Orbit'}
                >
                  <IconOrbit size={20} />
                  <span>Orbit</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={sidebarSpace === 'creator'}
                  data-tour="nav-creator"
                  className={sidebarSpace === 'creator' ? 'on' : ''}
                  onClick={() => goCreatorTab(inCreatorHub ? 'characters' : (creatorTab === 'loregate' ? 'characters' : creatorTab))}
                  title={altTabShortcuts ? `Creator Hub (${alt}3)` : 'Creator Hub'}
                >
                  <IconCharacters size={18} />
                  <span>Creator</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={sidebarSpace === 'lounge'}
                  data-tour="nav-lounge"
                  className={sidebarSpace === 'lounge' ? 'on' : ''}
                  onClick={() => goLounge()}
                  title={altTabShortcuts ? `Lounge (${alt}4)` : 'Lounge'}
                >
                  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <rect x="2.5" y="4.5" width="19" height="14" rx="2.5" />
                    <path d="m10 9 5 2.5-5 2.5V9Z" fill="currentColor" stroke="none" />
                    <path d="M8 21h8" />
                  </svg>
                  <span>Lounge</span>
                </button>
              </div>
            </div>
            {!showSpaceSidebar && (
              <button data-tour="nav-new" className={`sbitem${on('new') ? ' on' : ''}`} onClick={() => go({ name: 'new' })} title={`Start a new room (${mod}N)`}>{on('new') && sel}<IconPlus />New room<kbd>{mod}N</kbd></button>
            )}
            {!showSpaceSidebar && (
              <button ref={searchButton} className={`sbitem${palette ? ' on' : ''}`} onClick={() => openPalette(true)} title={`Search (${mod}K)`}><IconSearch />Search<kbd>{mod}K</kbd></button>
            )}
            <div className="sbgap" />
            {!showSpaceSidebar ? (
              <>
                <div className="sblabel">Agents &amp; Gateway</div>
                <button data-tour="nav-models" className={`sbitem${on('models') ? ' on' : ''}`} onClick={() => go({ name: 'models' })} title="Live Kimi & Codex models and reasoning effort">{on('models') && sel}<IconModels />Models</button>
                <button data-tour="nav-cookies" className={`sbitem${on('cookies') ? ' on' : ''}`} onClick={() => go({ name: 'cookies' })} title="Manage your Kimi & Codex accounts">{on('cookies') && sel}<IconStack />Cookies</button>
                <button data-tour="nav-access" className={`sbitem${on('access') ? ' on' : ''}`} onClick={() => go({ name: 'access' })} title="Expose your gateway over a public HTTPS tunnel">{on('access') && sel}<IconGlobe />Access{accessOnline && <i className="livedot" title="Tunnel is online" />}</button>
                <button className={`sbitem${on('browser') ? ' on' : ''}`} onClick={() => go({ name: 'browser' })} title="Embedded browser">{on('browser') && sel}<IconBrowser />Browser{hasBrowserDriver && <i className="livedot" title="Active browser" />}</button>
                {needs > 0 && <button className={`sbitem needsyou${on('waiting') ? ' on' : ''}`} onClick={() => go({ name: 'waiting' })} title="Rooms waiting on your approval or reply">{on('waiting') && sel}<IconInbox />Needs you<small>{needs}</small></button>}
                <div className="sblabel">Rooms</div>
                <div className="sbrooms">
                  {rooms.map((r) => (
                    <button key={r.id} className={`sbroom${on('room', r.id) ? ' on' : ''}`} onClick={() => go({ name: 'room', id: r.id })} onContextMenu={menuFor(r)} title={r.name}>
                      {on('room', r.id) && sel}
                      {r.pinned && <span className="sbpin" title="Pinned"><IconPin /></span>}
                      <span className="grow">{r.name}</span>
                      {r.waiting ? <i className="waitdot" title="Needs you" /> : r.busy ? <Loader size={10} /> : <small>{ago(r.updated)}</small>}
                    </button>
                  ))}
                  {!rooms.length && <div className="sbempty">Rooms you start show up here.</div>}
                  {archived.length > 0 && <button className="sbarchived" onClick={() => setShowArchived(!showArchived)} aria-expanded={showArchived} title={showArchived ? 'Collapse archived rooms' : 'Show archived rooms'}>{showArchived ? 'Hide archived' : `Archived, ${archived.length}`}</button>}
                  {showArchived && archived.map((r) => (
                    <button key={r.id} className={`sbroom archived${on('room', r.id) ? ' on' : ''}`} onClick={() => go({ name: 'room', id: r.id })} onContextMenu={menuFor(r)} title={r.name}>
                      {on('room', r.id) && sel}
                      <span className="grow">{r.name}</span><small>{ago(r.updated)}</small>
                    </button>
                  ))}
                </div>
              </>
            ) : showCreatorSidebar ? (
              <>
                <button className={`sbitem${inCreatorHub && creatorTab === 'characters' ? ' on' : ''}`} onClick={() => goCreatorTab('characters')} title="Characters you created on JanitorAI (public and private)">{inCreatorHub && creatorTab === 'characters' && sel}<IconCharacters />My Characters<small>{orbitCounts.characters}</small></button>
                <button className={`sbitem${inCreatorHub && creatorTab === 'scripts' ? ' on' : ''}`} onClick={() => goCreatorTab('scripts')} title="Scripts and Lorebooks synced end-to-end with JanitorAI">{inCreatorHub && creatorTab === 'scripts' && sel}<IconLibrary />Scripts &amp; Lorebooks<small>{orbitCounts.scripts}</small></button>
                {creatorTab === 'scripts' && scriptEditorOpen && (
                  <div className="sbsub-tree" role="group" aria-label="Script Editor sections">
                    {(
                      [
                        ['entries', 'Entries'],
                        ['json', 'Raw JSON'],
                        ['characters', 'Characters'],
                        ['test', 'Test Chat'],
                        ['configure', 'Configure'],
                        ['history', 'History'],
                      ] as const
                    ).map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        className={`sbitem sbsub${scriptSection === id ? ' on' : ''}`}
                        onClick={() => setScriptSection(id)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                )}
                <button className={`sbitem${inCreatorHub && creatorTab === 'loregate' ? ' on' : ''}`} onClick={() => goCreatorTab('loregate')} title="Wiki Vaults — canon markdown vaults for your bots & workers">{inCreatorHub && creatorTab === 'loregate' && sel}<IconGlobe />Wiki</button>
                <button className={`sbitem${inCreatorHub && creatorTab === 'leaderboard' ? ' on' : ''}`} onClick={() => goCreatorTab('leaderboard')} title="Leaderboard">{inCreatorHub && creatorTab === 'leaderboard' && sel}<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6" /><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18" /><path d="M4 22h16" /><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22" /><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22" /><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z" /></svg>Leaderboard</button>
                <button className={`sbitem${inCreatorHub && creatorTab === 'bio-editor' ? ' on' : ''}`} onClick={() => goCreatorTab('bio-editor')} title="Bio Studio — visual canvas studio for JanitorAI bios & banners">{inCreatorHub && creatorTab === 'bio-editor' && sel}<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="3" /><path d="M9 3v18" /><path d="M9 12h12" /></svg>Bio Studio</button>
                <button className={`sbitem${inCreatorHub && creatorTab === 'media' ? ' on' : ''}`} onClick={() => goCreatorTab('media')} title="Media Library — JanitorAI folders, uploads & URL copy">{inCreatorHub && creatorTab === 'media' && sel}<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="14" rx="2.5" /><circle cx="8.5" cy="9.5" r="1.5" /><path d="m21 15-4.5-4.5L7 18" /></svg>Media Library</button>
                <button className={`sbitem${inCreatorHub && creatorTab === 'create' ? ' on' : ''}`} onClick={() => goCreatorTab('create')} title="Create a new JanitorAI character synced end-to-end">{inCreatorHub && creatorTab === 'create' && sel}<IconPlus />Create Character</button>
                {creatorTab === 'create' && (
                  <div className="sbsub-tree" role="group" aria-label="Create Character sections">
                    <button type="button" className={`sbitem sbsub${inCreatorHub && createSection === 'overview' ? ' on' : ''}`} onClick={() => { setCreateSection('overview'); goCreatorTab('create') }}>Overview</button>
                    <button type="button" className={`sbitem sbsub${inCreatorHub && createSection === 'bio' ? ' on' : ''}`} onClick={() => { setCreateSection('bio'); goCreatorTab('create') }}>Bio</button>
                    <button type="button" className={`sbitem sbsub${inCreatorHub && createSection === 'definition' ? ' on' : ''}`} onClick={() => { setCreateSection('definition'); goCreatorTab('create') }}>Definition</button>
                  </div>
                )}
                {editingBot && (
                  <>
                    <button
                      className={`sbitem${inCreatorHub && creatorTab === 'edit' ? ' on' : ''}`}
                      onClick={() => goCreatorTab('edit')}
                      title={`Updating ${editingBot.name} — stays open until saved on JanitorAI`}
                    >
                      {inCreatorHub && creatorTab === 'edit' && sel}
                      <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M12 20h9" />
                        <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
                      </svg>
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1, textAlign: 'left' }}>
                        Updating Bot
                      </span>
                    </button>
                    <div className="sbsub-tree" role="group" aria-label="Updating Bot sections">
                      <button type="button" className={`sbitem sbsub${creatorTab === 'edit' && editSection === 'overview' ? ' on' : ''}`} onClick={() => { setEditSection('overview'); goCreatorTab('edit') }}>Overview</button>
                      <button type="button" className={`sbitem sbsub${creatorTab === 'edit' && editSection === 'bio' ? ' on' : ''}`} onClick={() => { setEditSection('bio'); goCreatorTab('edit') }}>Bio</button>
                      <button type="button" className={`sbitem sbsub${creatorTab === 'edit' && editSection === 'definition' ? ' on' : ''}`} onClick={() => { setEditSection('definition'); goCreatorTab('edit') }}>Definition</button>
                    </div>
                  </>
                )}
                <div className="sbrooms" />
              </>
            ) : showLoungeSidebar ? (
              <>
                <button className={`sbitem${inLounge && loungeSection === 'anime' ? ' on' : ''}`} onClick={() => goLounge('anime')} title="Stream airing and trending anime">
                  {inLounge && loungeSection === 'anime' && sel}
                  <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <rect x="2.5" y="4.5" width="19" height="14" rx="2.5" />
                    <path d="m10 9 5 2.5-5 2.5V9Z" fill="currentColor" stroke="none" />
                    <path d="M8 21h8" />
                  </svg>
                  Anime
                </button>
                <button className={`sbitem${inLounge && loungeSection === 'manga' ? ' on' : ''}`} onClick={() => goLounge('manga')} title="Browse and read manga, manhwa, and manhua">
                  {inLounge && loungeSection === 'manga' && sel}
                  <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20" />
                  </svg>
                  Manga
                </button>
                <button className={`sbitem${inLounge && loungeSection === 'novels' ? ' on' : ''}`} onClick={() => goLounge('novels')} title="Browse and read light novels and web novels">
                  {inLounge && loungeSection === 'novels' && sel}
                  <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z" />
                    <path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z" />
                  </svg>
                  Light Novels
                </button>
                <button className={`sbitem${inLounge && loungeSection === 'comics' ? ' on' : ''}`} onClick={() => goLounge('comics')} title="Browse and read comics and local .cbz files">
                  {inLounge && loungeSection === 'comics' && sel}
                  <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <rect x="3" y="3" width="18" height="18" rx="2" />
                    <path d="M12 3v18" />
                    <path d="M3 11h9" />
                    <path d="M12 14h9" />
                  </svg>
                  Comics
                </button>
                <div className="sbrooms" />
              </>
            ) : (
              <>
                <button className={`sbitem${inOrbit && orbitTab === 'discover' ? ' on' : ''}`} onClick={() => goOrbitTab('discover')} title="Discover character cards and trending bots">{inOrbit && orbitTab === 'discover' && sel}<IconGlobe />Discover</button>
                <button className={`sbitem${inOrbit && orbitTab === 'chats' ? ' on' : ''}`} onClick={() => goOrbitTab('chats')} title="Your active and recent Orbit RP chats">{inOrbit && orbitTab === 'chats' && sel}<IconChat />Chats<small>{orbitCounts.chats}</small></button>
                <button className={`sbitem${inOrbit && orbitTab === 'following' ? ' on' : ''}`} onClick={() => goOrbitTab('following')} title="Creators you follow and their latest releases">{inOrbit && orbitTab === 'following' && sel}<IconUsers />Following<small>{orbitCounts.following}</small></button>
                <button className={`sbitem${inOrbit && orbitTab === 'library' ? ' on' : ''}`} onClick={() => goOrbitTab('library')} title="Saved character cards in your local vault">{inOrbit && orbitTab === 'library' && sel}<IconLibrary />Library<small>{orbitCounts.library}</small></button>
                <button className={`sbitem${inOrbit && orbitTab === 'personas' ? ' on' : ''}`} onClick={() => goOrbitTab('personas')} title="Manage your roleplay personas">{inOrbit && orbitTab === 'personas' && sel}<IconUser />Personas<small>{orbitCounts.personas}</small></button>
                <button className={`sbitem${inOrbit && orbitTab === 'options' ? ' on' : ''}`} onClick={() => goOrbitTab('options')} title="Orbit account session and preferences">{inOrbit && orbitTab === 'options' && sel}<IconSettings />Settings</button>
                <div className="sbrooms" />
              </>
            )}
            <div className="sbfoot">
              {showCreatorSidebar && (
                <button className="sbitem" onClick={() => setCreatorSidebarMode('workers')} title="Open Creator Hub Workers assistant"><IconAgents /><span style={{ flex: 1, textAlign: 'left' }}>Workers</span><IconForward /></button>
              )}
              <button
                type="button"
                className={`sbitem sb-chats-toggle${collabChatOpen ? ' on' : ''}`}
                onClick={() => {
                  setCollabChatOpen((v) => {
                    const next = !v
                    if (next) clearCollabUnread()
                    return next
                  })
                }}
                title="Open collaborator room chats"
              >
                <IconChat />
                <span style={{ flex: 1, textAlign: 'left' }}>Room chats</span>
                {collabUnread > 0 ? (
                  <small className="sb-chat-badge">{collabUnread > 9 ? '9+' : collabUnread}</small>
                ) : collab?.active ? (
                  <i className="livedot" title="Active room" />
                ) : null}
              </button>
              <div className="sbfoot-row" data-tour="sbfoot-row">
                <button className={`sbitem grow${on('support') ? ' on' : ''}`} onClick={() => go({ name: 'support' })} title="Dev logs, updates, and Ko-fi">{on('support') && sel}<IconCoffee />Support</button>
                <button className={`sbfoot-icon${on('settings') ? ' on' : ''}`} onClick={() => go({ name: 'settings' })} title="Appearance and app settings" aria-label="Settings"><IconSettings /></button>
                <ZoomButton level={zoom.level} defaultLevel={zoom.defaultLevel} zoomPct={zoomPct} onSet={zoomSet} onReset={zoomReset} />
              </div>
            </div>
          </>
        )}
      </aside>

      <main className="sheet">
        <Guard key={view.name === 'room' ? `room:${view.id}` : view.name === 'lounge' && loungeSection === 'manga' ? 'manga' : view.name === 'lounge' && loungeSection === 'novels' ? 'novels' : view.name === 'lounge' && loungeSection === 'comics' ? 'comics' : (view.name === 'creator' || view.name === 'lounge') ? 'orbit' : view.name}>
          {!['room', 'browser', 'new', 'cookies', 'orbit', 'creator', 'lounge'].includes(view.name) && <div className="sheetdrag" aria-hidden="true" />}
          {view.name === 'room' && <RoomView key={view.id} id={view.id} focus={view.focus} access={access} setAccess={setAccess} open={(id) => go({ name: 'room', id })} say={say} />}
          {view.name === 'new' && <NewRoom key={view.skill?.id ?? view.pack ?? 'new'} skill={view.skill} pack={view.pack} text={view.text} onCreated={(id) => go({ name: 'room', id })} go={go} say={say} access={access} setAccess={setAccess} workspace={workspace} setWorkspace={setWorkspace} />}
          {view.name === 'waiting' && <WaitingPage go={go} access={access} />}
          {inLounge && loungeSection === 'manga' && (
            <OrbitMangaView resetSeq={mangaResetSeq} say={say} />
          )}
          {inLounge && loungeSection === 'novels' && (
            <OrbitNovelView resetSeq={novelResetSeq} say={say} />
          )}
          {inLounge && loungeSection === 'comics' && (
            <OrbitComicView resetSeq={comicResetSeq} say={say} />
          )}
          {inSpace && !(inLounge && (loungeSection === 'manga' || loungeSection === 'novels' || loungeSection === 'comics')) && (
            <OrbitView
              tab={inLounge ? 'loregate' : inCreatorHub ? creatorTab : orbitTab}
              forcedLoregateSection={inLounge ? 'workspace' : (inCreatorHub && creatorTab === 'loregate') ? 'exports' : undefined}
              setTab={setOrbitTab}
              createSection={createSection}
              onCreateSectionChange={setCreateSection}
              editSection={editSection}
              onEditSectionChange={setEditSection}
              onEditingBotChange={setEditingBot}
              scriptSection={scriptSection}
              onScriptSectionChange={setScriptSection}
              onScriptEditorOpenChange={setScriptEditorOpen}
              resetSeq={orbitResetSeq}
              onCountsChange={setOrbitCounts}
              say={say}
            />
          )}
          {view.name === 'browser' && <Browser say={say} covered={palette} />}
          {view.name === 'models' && <ModelsView go={go} say={say} />}
          {view.name === 'cookies' && <CookieStacker say={say} />}
          {view.name === 'access' && <AccessView say={say} />}
          {view.name === 'support' && <SupportView say={say} />}
          {view.name === 'settings' && <Settings theme={theme} setTheme={setTheme} say={say} takeTour={() => { setView({ name: 'new' }); setTourOpen(true) }} restart={() => flow(() => { keep('ready', false); setReady(false) })} />}
        </Guard>
      </main>

      <CollabChatPanel
        open={collabChatOpen}
        collab={collab}
        onClose={() => setCollabChatOpen(false)}
        onClearUnread={clearCollabUnread}
        onToast={say}
      />

      <Notices />
      <ReleaseNotice
        active={ready && !tourOpen}
        onOpenLounge={() => {
          setLoungeSection('anime')
          try { sessionStorage.setItem('hs.lounge.tab', 'anime') } catch {}
          setLoregateSection('home')
          setOrbitResetSeq((n) => n + 1)
          setView({ name: 'lounge' })
          window.dispatchEvent(new CustomEvent('loregate:home'))
        }}
      />
      <Tooltips />
      <AppTour open={tourOpen} onClose={closeTour} onNavigate={tourNavigate} onOpenOrbit={() => goOrbitTab('discover')} />
      {ctx && <RoomContext key={ctx.room.id + ctx.x + ctx.y} {...ctx} close={() => setCtx(null)} say={say} />}
      {report && <ReportSheet open={report} close={() => setReport(null)} say={say} />}
      {palette && <Palette commands={commands} close={() => openPalette(false)} openHit={openHit} anchor={searchButton} />}
      {toast && (
        <div key={toast.id} className={`toast${failure(toast.text) ? ' long' : ''}`}>
          {toast.text}
          {failure(toast.text) && <button className="reportbtn" onClick={() => openReport({ context: toast.text })}>Report this</button>}
        </div>
      )}
    </div>
  )
}

function RoomContext({ room, x, y, from, close, say }: { room: RoomSummary; x: number; y: number; from: HTMLElement; close: () => void; say: (t: string) => void }) {
  const box = useRef<HTMLDivElement>(null)
  const done = (refocus: boolean) => { if (refocus) from.focus(); close() }
  useLayoutEffect(() => {
    const el = box.current!
    const r = el.getBoundingClientRect()
    el.style.left = `${Math.max(8, Math.min(x, innerWidth - r.width - 8))}px`
    el.style.top = `${Math.max(8, Math.min(y, innerHeight - r.height - 8))}px`
    el.querySelector('button')?.focus()
  }, [])
  useEffect(() => {
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) done(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(true) } }
    const leave = () => done(false)
    addEventListener('pointerdown', away)
    addEventListener('keydown', esc, true)
    addEventListener('blur', leave)
    return () => { removeEventListener('pointerdown', away); removeEventListener('keydown', esc, true); removeEventListener('blur', leave) }
  }, [])
  const archive = () => {
    desk.call('room:mark', room.id, { archived: !room.archived })
    say(room.archived ? 'Back in your rooms' : 'Archived. Find it under Archived in the sidebar.')
    done(true)
  }
  return (
    <div ref={box} className="menu ctx" role="menu" aria-label={room.name} style={{ left: x, top: y }}
      onKeyDown={(e) => rove(e, box.current)}
      onBlur={(e) => { if (e.relatedTarget && !box.current?.contains(e.relatedTarget as Node)) done(false) }}>
      <button className="item" onClick={archive}>
        <span className="grow"><b>{room.archived ? 'Unarchive' : 'Archive'}</b><span>{room.archived ? 'Bring it back to your rooms' : 'Out of the list, nothing deleted'}</span></span>
      </button>
      <div className="sep" />
      <Sure className="item danger" act={() => { desk.call('room:remove', room.id); done(false) }}>
        {(sure) => <span className="grow"><b>{sure ? 'Click again to delete' : 'Delete room'}</b><span>The folder and its files stay where they are</span></span>}
      </Sure>
    </div>
  )
}
