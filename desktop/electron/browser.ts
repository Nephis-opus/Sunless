import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { BrowserWindow, nativeTheme, WebContentsView, type Rectangle, type WebContents } from 'electron'
import { fitBounds, type BrowserState, type BrowserTab, type Device, type Placement } from '../shared/browser'
import type { Tool } from './hands'

export type { BrowserState, BrowserTab, Device, Placement }

const mac = process.platform === 'darwin'

export function bindZoom(wc: WebContents, onZoom?: () => void, defaultZoom = 0, onChange?: (level: number) => void) {
  wc.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown' || input.alt) return
    const mod = mac ? input.meta && !input.control : input.control && !input.meta
    if (!mod) return
    const inc = input.key === '+' || input.key === '=' || input.code === 'NumpadAdd'
    const dec = input.key === '-' || input.key === '_' || input.code === 'NumpadSubtract'
    const rst = !input.shift && (input.key === '0' || input.code === 'Numpad0')
    if (!inc && !dec && !rst) return
    e.preventDefault()
    const cur = wc.getZoomLevel()
    const next = rst ? defaultZoom : Math.max(-4, Math.min(5, Math.round((cur + (inc ? 0.5 : -0.5)) * 2) / 2))
    if (next !== cur) {
      wc.setZoomLevel(next)
      onZoom?.()
      onChange?.(next)
    }
  })
}

const DEVICES: Record<Device, { ua?: string }> = {
  desktop: {},
  tablet: { ua: 'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' },
  phone: { ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' },
}

const HOME = 'about:blank'
const DDG_HOME = 'https://duckduckgo.com/'
const READ_LIMIT = 24000

// Runs in the page. Numbers every element a person could use, and returns the page as an outline
// an agent can read: headings, text, and [n] before each link, button and field.
const OUTLINE = `(() => {
  const entries = []; let n = 0; let total = 0
  document.querySelectorAll('[data-hs-ref]').forEach((e) => e.removeAttribute('data-hs-ref'))
  const usable = (e) => e.matches('a[href],button,input,select,textarea,summary,[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],[contenteditable=true],[onclick]')
  const visible = (e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' }
  const label = (e) => (e.getAttribute('aria-label') || e.innerText || e.value || e.placeholder || e.title || e.alt || e.name || '').replace(/\\s+/g, ' ').trim().slice(0, 120)
  const push = (line, el) => {
    const bottom = el ? el.getBoundingClientRect().bottom : 0
    entries.push({ line, bottom })
    total += line.length
  }
  const walk = (node, depth) => {
    for (const c of node.childNodes) {
      if (c.nodeType === 3) { const t = c.textContent.replace(/\\s+/g, ' ').trim(); if (t && t.length > 1) push(t, node); continue }
      if (c.nodeType !== 1 || ['SCRIPT','STYLE','NOSCRIPT','SVG','TEMPLATE'].includes(c.tagName)) continue
      if (!visible(c)) continue
      if (usable(c)) {
        const ref = ++n; c.setAttribute('data-hs-ref', ref)
        const kind = c.tagName === 'A' ? 'link' : c.tagName === 'INPUT' ? (c.type || 'text') + ' field' : c.tagName === 'TEXTAREA' ? 'text area' : c.tagName === 'SELECT' ? 'select' : 'button'
        push('[' + ref + '] ' + kind + ': ' + (label(c) || '(no label)') + (c.tagName === 'A' ? ' -> ' + c.getAttribute('href') : '') + (c.value && c.tagName !== 'BUTTON' ? ' = "' + String(c.value).slice(0, 80) + '"' : ''), c)
        if (c.tagName === 'A' || c.tagName === 'BUTTON') continue
      }
      if (/^H[1-6]$/.test(c.tagName)) { push('#'.repeat(+c.tagName[1]) + ' ' + label(c), c); continue }
      walk(c, depth + 1)
    }
  }
  walk(document.body || document.documentElement, 0)
  let start = 0
  if (total > ${READ_LIMIT} && window.scrollY > 40) {
    const idx = entries.findIndex((e) => e.bottom >= -200)
    if (idx > 0) start = idx
  }
  const out = []; let size = 0; let truncated = false
  for (let i = start; i < entries.length; i++) {
    const line = entries[i].line
    if (size + line.length > ${READ_LIMIT} && out.length) { truncated = true; break }
    out.push(line)
    size += line.length
  }
  return { title: document.title, url: location.href, text: out.join('\\n'), refs: n, truncated }
})()`

const scrollPage = (dir: string, amount?: number, ref?: number) => `(() => {
  const horiz = ${JSON.stringify(dir === 'left' || dir === 'right')}
  const canScroll = (el) => {
    if (!el || el === document.body || el === document.documentElement) return false
    const s = getComputedStyle(el)
    return horiz
      ? el.scrollWidth > el.clientWidth + 2 && /(auto|scroll|overlay)/.test(s.overflowX)
      : el.scrollHeight > el.clientHeight + 2 && /(auto|scroll|overlay)/.test(s.overflowY)
  }
  let target = null
  if (typeof ${ref ?? 'undefined'} === 'number') {
    let el = document.querySelector('[data-hs-ref="${ref ?? -1}"]')
    while (el) {
      if (canScroll(el)) { target = el; break }
      el = el.parentElement
    }
  }
  const docEl = document.scrollingElement || document.documentElement
  const isDoc = !target
  const el = target || docEl
  const vw = isDoc ? window.innerWidth : el.clientWidth
  const vh = isDoc ? window.innerHeight : el.clientHeight
  const stepY = ${amount && amount > 0 ? amount : 0} || Math.max(120, Math.round(vh * 0.75))
  const stepX = ${amount && amount > 0 ? amount : 0} || Math.max(120, Math.round(vw * 0.75))
  const curX = isDoc ? window.scrollX : el.scrollLeft
  const curY = isDoc ? window.scrollY : el.scrollTop
  const maxX = Math.max(0, el.scrollWidth - vw)
  const maxY = Math.max(0, el.scrollHeight - vh)
  let nextX = curX; let nextY = curY
  switch (${JSON.stringify(dir)}) {
    case 'down': nextY = Math.min(maxY, curY + stepY); break
    case 'up': nextY = Math.max(0, curY - stepY); break
    case 'right': nextX = Math.min(maxX, curX + stepX); break
    case 'left': nextX = Math.max(0, curX - stepX); break
    case 'top': nextY = 0; break
    case 'bottom': nextY = maxY; break
  }
  if (isDoc) window.scrollTo({ left: nextX, top: nextY, behavior: 'instant' })
  else el.scrollTo({ left: nextX, top: nextY, behavior: 'instant' })
  const x = Math.round(isDoc ? window.scrollX : el.scrollLeft)
  const y = Math.round(isDoc ? window.scrollY : el.scrollTop)
  return { x, y, maxX: Math.round(maxX), maxY: Math.round(maxY), scope: isDoc ? 'page' : el.tagName.toLowerCase() }
})()`

const pointAt = (ref: number) => `(() => {
  const e = document.querySelector('[data-hs-ref="${ref}"]')
  if (!e) return null
  e.scrollIntoView({ block: 'center', inline: 'center' })
  const r = e.getBoundingClientRect()
  return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), tag: e.tagName }
})()`

// A pulse where the agent is about to click, so a person watching can follow along.
const pulse = (x: number, y: number) => `(() => {
  const d = document.createElement('div')
  d.style.cssText = 'position:fixed;left:${x - 14}px;top:${y - 14}px;width:28px;height:28px;border-radius:50%;border:2px solid #f2f0ea;box-shadow:0 0 0 2px #0d0d0c;pointer-events:none;z-index:2147483647;transition:transform .5s cubic-bezier(.23,1,.32,1),opacity .5s'
  document.documentElement.appendChild(d)
  requestAnimationFrame(() => { d.style.transform = 'scale(1.8)'; d.style.opacity = '0' })
  setTimeout(() => d.remove(), 600)
})()`

type LogLevel = 'log' | 'warn' | 'error' | 'crash'
type LogEntry = { id: number; ts: number; level: LogLevel; source: string; text: string; url?: string; line?: number }
type NetEntry = { id: string; ts: number; method: string; url: string; type?: string; status?: number; error?: string; durationMs?: number; bodySnippet?: string }

const LOG_LIMIT = 200
const NET_LIMIT = 200

const LAYOUT_AUDIT = `(() => {
  const doc = document.documentElement
  const vw = window.innerWidth
  const overflowX = Math.round((doc ? doc.scrollWidth : 0) - vw)
  const brokenImages = []
  for (const img of document.querySelectorAll('img')) {
    if (img.complete && img.naturalWidth === 0) brokenImages.push((img.getAttribute('alt') || img.currentSrc || img.src || 'img').slice(0, 80))
    if (brokenImages.length >= 8) break
  }
  const clipped = []
  for (const el of document.querySelectorAll('a[href],button,input,select,textarea,[role=button]')) {
    const r = el.getBoundingClientRect()
    const s = getComputedStyle(el)
    if (r.width === 0 || r.height === 0 || s.visibility === 'hidden' || s.display === 'none') continue
    const offHoriz = r.right > vw + 2 || r.left < -2
    const trunc = el.scrollWidth > el.clientWidth + 6 && (s.overflowX === 'hidden' || s.overflow === 'hidden')
    if (offHoriz || trunc) {
      const label = (el.getAttribute('aria-label') || el.textContent || el.tagName).replace(/\\s+/g, ' ').trim().slice(0, 40)
      clipped.push(label + (offHoriz ? ' (offscreen)' : ' (clipped)'))
    }
    if (clipped.length >= 8) break
  }
  const parts = []
  if (overflowX > 2) parts.push('Horizontal overflow: +' + overflowX + 'px wider than viewport (' + vw + 'px)')
  if (brokenImages.length) parts.push('Broken images (' + brokenImages.length + '): ' + brokenImages.join(', '))
  if (clipped.length) parts.push('Clipped/offscreen controls (' + clipped.length + '): ' + clipped.join(', '))
  return parts.length ? 'Layout audit:\\n- ' + parts.join('\\n- ') : 'Layout audit: clean (no horizontal overflow, broken images, or clipped controls).'
})()`

const KEY_ALIASES: Record<string, { keyCode: string; char?: string }> = {
  enter: { keyCode: 'Enter', char: '\r' },
  return: { keyCode: 'Enter', char: '\r' },
  tab: { keyCode: 'Tab' },
  esc: { keyCode: 'Escape' },
  escape: { keyCode: 'Escape' },
  backspace: { keyCode: 'Backspace' },
  delete: { keyCode: 'Delete' },
  del: { keyCode: 'Delete' },
  space: { keyCode: 'Space', char: ' ' },
  arrowup: { keyCode: 'Up' },
  up: { keyCode: 'Up' },
  arrowdown: { keyCode: 'Down' },
  down: { keyCode: 'Down' },
  arrowleft: { keyCode: 'Left' },
  left: { keyCode: 'Left' },
  arrowright: { keyCode: 'Right' },
  right: { keyCode: 'Right' },
  home: { keyCode: 'Home' },
  end: { keyCode: 'End' },
  pageup: { keyCode: 'PageUp' },
  pagedown: { keyCode: 'PageDown' },
}

type KeyMod = 'shift' | 'control' | 'alt' | 'meta'

function parseKeyCombo(spec: string): { keyCode: string; char?: string; modifiers: KeyMod[] } {
  const parts = spec.split('+').map((p) => p.trim()).filter(Boolean)
  const rawKey = parts.pop() || 'Enter'
  const modifiers: KeyMod[] = []
  for (const m of parts) {
    const k = m.toLowerCase()
    if (k === 'shift') modifiers.push('shift')
    else if (k === 'alt' || k === 'option') modifiers.push('alt')
    else if (k === 'ctrl' || k === 'control') modifiers.push('control')
    else if (k === 'meta' || k === 'cmd' || k === 'command' || k === 'super') modifiers.push('meta')
    else if (k === 'mod' || k === 'cmdorctrl') modifiers.push(mac ? 'meta' : 'control')
  }
  const mapped = KEY_ALIASES[rawKey.toLowerCase()]
  if (mapped) return { ...mapped, modifiers }
  const keyCode = rawKey.length === 1 ? rawKey.toUpperCase() : rawKey
  const char = rawKey.length === 1 && !modifiers.some((m) => m !== 'shift') ? rawKey : undefined
  return { keyCode, char, modifiers }
}

type Tab = {
  id: number
  view: WebContentsView
  devtoolsWin: BrowserWindow | null
  loading: boolean
  stopTimer: ReturnType<typeof setTimeout> | null
  lastApplied: string
  driver?: string
  action?: string
  queue: Promise<unknown>
  logs: LogEntry[]
  nextLogId: number
  lastHintedLogId: number
  requests: NetEntry[]
  pendingReqs: Map<string, { ts: number; method: string; url: string; type?: string }>
  cdpAttached: boolean
}

export class Browser {
  private tabs = new Map<number, Tab>()
  private activeTabId = 0
  private nextTabId = 1
  private boundWin: BrowserWindow | null = null
  private bounds: Placement = { x: 0, y: 0, width: 0, height: 0, radius: 0 }
  private shown = false
  private lastState = ''
  private device: Device = 'desktop'
  private dark = nativeTheme.shouldUseDarkColors
  private cdpBound = new WeakSet<WebContents>()

  constructor(private win: () => BrowserWindow | null, private emit: (channel: string, payload: unknown) => void) {}

  private pushLog(tab: Tab, level: LogLevel, source: string, text: string, url?: string, line?: number) {
    const clean = text.replace(/\s+/g, ' ').trim().slice(0, 1200)
    if (!clean) return
    tab.logs.push({ id: tab.nextLogId++, ts: Date.now(), level, source, text: clean, url, line })
    if (tab.logs.length > LOG_LIMIT) tab.logs.splice(0, tab.logs.length - LOG_LIMIT)
  }

  private pushNet(tab: Tab, entry: NetEntry) {
    tab.requests.push(entry)
    if (tab.requests.length > NET_LIMIT) tab.requests.splice(0, tab.requests.length - NET_LIMIT)
  }

  private recentErrorsHint(tab: Tab) {
    const fresh = tab.logs.filter((l) => (l.level === 'error' || l.level === 'crash') && l.id > tab.lastHintedLogId)
    if (!fresh.length) return ''
    tab.lastHintedLogId = fresh[fresh.length - 1].id
    const preview = fresh.slice(-3).map((e) => `${e.source}: ${e.text.slice(0, 140)}`).join(' | ')
    return `\n\n[New console/runtime errors (${fresh.length}): ${preview}. Use browser_logs for details.]`
  }

  private attachCdp(tab: Tab) {
    const wc = tab.view.webContents
    if (wc.isDestroyed() || wc.isDevToolsOpened()) return
    try {
      if (!wc.debugger.isAttached()) wc.debugger.attach('1.3')
      if (!this.cdpBound.has(wc)) {
        this.cdpBound.add(wc)
        wc.debugger.on('detach', () => {
          tab.cdpAttached = false
          tab.pendingReqs.clear()
        })
        wc.debugger.on('message', (_e, method, params: any) => {
          if (method === 'Runtime.exceptionThrown') {
            const ex = params?.exceptionDetails
            const desc = ex?.exception?.description || ex?.exception?.value || ex?.text || 'Uncaught exception'
            this.pushLog(tab, 'error', 'exception', String(desc), ex?.url, typeof ex?.lineNumber === 'number' ? ex.lineNumber + 1 : undefined)
          } else if (method === 'Network.requestWillBeSent') {
            const id = String(params?.requestId ?? '')
            const url = String(params?.request?.url ?? '')
            if (!id || !url || url.startsWith('data:')) return
            tab.pendingReqs.set(id, { ts: Date.now(), method: String(params?.request?.method || 'GET'), url, type: params?.type })
            if (tab.pendingReqs.size > 400) {
              const first = tab.pendingReqs.keys().next().value
              if (first) tab.pendingReqs.delete(first)
            }
          } else if (method === 'Network.responseReceived') {
            const id = String(params?.requestId ?? '')
            const pending = tab.pendingReqs.get(id)
            tab.pendingReqs.delete(id)
            const url = String(params?.response?.url || pending?.url || '')
            if (!url || url.startsWith('data:')) return
            const status = Number(params?.response?.status ?? 0)
            const entry: NetEntry = {
              id,
              ts: pending?.ts ?? Date.now(),
              method: pending?.method ?? 'GET',
              url,
              type: pending?.type ?? params?.type,
              status,
              durationMs: pending ? Date.now() - pending.ts : undefined,
            }
            this.pushNet(tab, entry)
            if (status >= 400 && !wc.isDestroyed() && wc.debugger.isAttached()) {
              wc.debugger.sendCommand('Network.getResponseBody', { requestId: id })
                .then((res: any) => {
                  if (res?.body) entry.bodySnippet = String(res.body).replace(/\s+/g, ' ').slice(0, 300)
                })
                .catch(() => {})
            }
          } else if (method === 'Network.loadingFailed') {
            const id = String(params?.requestId ?? '')
            const pending = tab.pendingReqs.get(id)
            tab.pendingReqs.delete(id)
            if (!pending) return
            this.pushNet(tab, {
              id,
              ts: pending.ts,
              method: pending.method,
              url: pending.url,
              type: pending.type,
              error: String(params?.errorText || (params?.canceled ? 'canceled' : 'failed')),
              durationMs: Date.now() - pending.ts,
            })
          }
        })
      }
      if (!tab.cdpAttached) {
        tab.cdpAttached = true
        void wc.debugger.sendCommand('Runtime.enable').catch(() => {})
        void wc.debugger.sendCommand('Network.enable').catch(() => {})
      }
    } catch {
      tab.cdpAttached = false
    }
  }

  private attachObservers(tab: Tab) {
    const wc = tab.view.webContents
    wc.on('console-message', (...args: unknown[]) => {
      // Support both Electron >=35 object payload and legacy positional args.
      const first = args[0] as any
      let lvl: LogLevel = 'log'
      let text = ''
      let line: number | undefined
      let sourceId: string | undefined
      if (first && typeof first === 'object' && 'message' in first) {
        const l = String(first.level ?? '')
        lvl = l === 'error' ? 'error' : l === 'warning' ? 'warn' : 'log'
        text = String(first.message ?? '')
        line = typeof first.lineNumber === 'number' ? first.lineNumber : undefined
        sourceId = typeof first.sourceId === 'string' ? first.sourceId : undefined
      } else {
        const l = Number(args[1] ?? 0)
        lvl = l >= 3 ? 'error' : l === 2 ? 'warn' : 'log'
        text = String(args[2] ?? '')
        line = typeof args[3] === 'number' ? args[3] : undefined
        sourceId = typeof args[4] === 'string' ? args[4] : undefined
      }
      this.pushLog(tab, lvl, 'console', text, sourceId, line)
    })
    wc.on('did-fail-load', (_e, code, desc, url, isMainFrame) => {
      if (code === -3) return
      this.pushLog(tab, 'error', isMainFrame ? 'navigation' : 'subframe', `${desc} (${code})`, url)
    })
    wc.on('render-process-gone', (_e, details) => {
      this.pushLog(tab, 'crash', 'renderer', `Render process gone: ${details.reason} (exit ${details.exitCode})`, wc.getURL())
    })
    this.attachCdp(tab)
  }

  setDark(dark: boolean) {
    this.dark = dark
    for (const tab of this.tabs.values()) {
      if (tab.devtoolsWin && !tab.devtoolsWin.isDestroyed()) tab.devtoolsWin.setBackgroundColor(dark ? '#080807' : '#f4f3ef')
    }
  }

  private bindWindow(win: BrowserWindow) {
    if (this.boundWin === win) return
    this.boundWin = win
    win.webContents.on('zoom-changed', () => setTimeout(() => this.layout(), 0))
    win.on('resize', () => this.layout())
    win.on('closed', () => { if (this.boundWin === win) this.boundWin = null })
  }

  private activeTab(): Tab | undefined {
    const t = this.tabs.get(this.activeTabId)
    if (t && !t.view.webContents.isDestroyed()) return t
    for (const candidate of this.tabs.values()) {
      if (!candidate.view.webContents.isDestroyed()) {
        this.activeTabId = candidate.id
        return candidate
      }
    }
    return undefined
  }

  private createTab(home = true, background = false): Tab {
    const win = this.win()
    if (!win) throw new Error('The window is closed')
    this.bindWindow(win)
    const view = new WebContentsView({ webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, partition: 'persist:browser', backgroundThrottling: false } })
    view.setBackgroundColor('#00000000')
    const wc = view.webContents
    const id = this.nextTabId++
    const tab: Tab = {
      id,
      view,
      devtoolsWin: null,
      loading: false,
      stopTimer: null,
      lastApplied: '',
      queue: Promise.resolve(),
      logs: [],
      nextLogId: 1,
      lastHintedLogId: 0,
      requests: [],
      pendingReqs: new Map(),
      cdpAttached: false,
    }
    if (DEVICES[this.device].ua) wc.setUserAgent(DEVICES[this.device].ua!)
    bindZoom(wc)
    this.attachObservers(tab)
    // Pages open new windows in a new tab, and only on the web: never file:, app or
    // javascript: schemes, whether a person clicks or a page or an agent asks.
    const web = (u: string) => /^https?:\/\//i.test(u) && !/^https?:\/\/(169\.254\.|0\.0\.0\.0|\[?::\]?)/i.test(u)
    wc.setWindowOpenHandler(({ url }) => { if (web(url)) void this.newTab(url, false); return { action: 'deny' } })
    wc.on('will-navigate', (e, url) => { if (!web(url)) e.preventDefault() })
    wc.on('will-redirect', (e, url) => { if (!web(url)) e.preventDefault() })
    // Camera, microphone, location, notifications: no page in the agent browser gets them.
    wc.session.setPermissionRequestHandler((_w, _p, done) => done(false))
    wc.session.setPermissionCheckHandler(() => false)
    wc.on('did-start-loading', () => {
      if (tab.stopTimer) { clearTimeout(tab.stopTimer); tab.stopTimer = null }
      tab.loading = true
      this.attachCdp(tab)
      this.changed()
    })
    // Brief settle holds off brief dips between redirects and subframes so the bar stops once cleanly.
    wc.on('did-stop-loading', () => {
      if (wc.isDestroyed()) return
      if (wc.isLoading()) return
      if (tab.stopTimer) clearTimeout(tab.stopTimer)
      tab.stopTimer = setTimeout(() => {
        tab.stopTimer = null
        if (!wc.isDestroyed() && wc.isLoading()) return
        tab.loading = false
        this.changed()
      }, 180)
    })
    wc.on('destroyed', () => {
      if (tab.stopTimer) { clearTimeout(tab.stopTimer); tab.stopTimer = null }
      tab.loading = false
      tab.lastApplied = ''
      tab.cdpAttached = false
      tab.pendingReqs.clear()
      if (this.tabs.delete(tab.id)) {
        if (this.activeTabId === tab.id) {
          this.activeTabId = this.tabs.keys().next().value ?? 0
          this.layout()
        }
        this.changed()
      }
    })
    for (const e of ['did-navigate', 'did-navigate-in-page', 'page-title-updated'] as const) wc.on(e as 'did-navigate', () => this.changed())
    win.contentView.addChildView(view)
    this.tabs.set(id, tab)
    if (!background || !this.activeTabId || !this.tabs.has(this.activeTabId)) this.activeTabId = id
    this.layout()
    if (home) wc.loadURL(HOME)
    return tab
  }

  private ensureTab(tabId?: number, home = true): Tab {
    if (tabId !== undefined) {
      const target = this.tabs.get(tabId)
      if (!target || target.view.webContents.isDestroyed()) {
        throw new Error(`Tab ${tabId} is not open. Call browser_tabs to list open tabs.`)
      }
      return target
    }
    return this.activeTab() ?? this.createTab(home)
  }

  private ensure(home = true) {
    return this.ensureTab(undefined, home).view
  }

  private tabUrl(tab: Tab) {
    const wc = tab.view.webContents
    if (wc.isDestroyed()) return ''
    const u = wc.getURL()
    return u && u !== HOME ? u : ''
  }

  private summarizeTab(tab: Tab): BrowserTab {
    const wc = tab.view.webContents
    const alive = !wc.isDestroyed()
    return {
      id: tab.id,
      url: this.tabUrl(tab),
      title: alive ? wc.getTitle() : '',
      loading: alive ? tab.loading : false,
      ...(tab.driver ? { driver: tab.driver, action: tab.action } : {}),
    }
  }

  state(): BrowserState {
    const active = this.activeTab()
    const wc = active?.view.webContents
    const alive = !!(wc && !wc.isDestroyed())
    const tabs: BrowserTab[] = []
    for (const tab of this.tabs.values()) {
      if (!tab.view.webContents.isDestroyed()) tabs.push(this.summarizeTab(tab))
    }
    return {
      url: active ? this.tabUrl(active) : '',
      title: alive ? wc!.getTitle() : '',
      loading: alive ? active!.loading : false,
      back: alive ? wc!.navigationHistory.canGoBack() : false,
      forward: alive ? wc!.navigationHistory.canGoForward() : false,
      driver: active?.driver, action: active?.action, device: this.device, shown: this.shown,
      activeTabId: active?.id ?? 0,
      tabs,
    }
  }

  private changed() {
    const s = this.state()
    const key = JSON.stringify(s)
    if (key === this.lastState) return
    this.lastState = key
    this.emit('browser', s)
  }

  // The renderer owns the frame; the active tab is drawn into the hole it leaves, sized to the device.
  place(bounds: Placement | null) {
    this.shown = !!bounds
    if (bounds) this.bounds = bounds
    if (bounds && !this.activeTab()) this.ensure()
    this.layout()
    this.changed()
  }

  relayout() {
    setTimeout(() => this.layout(), 0)
  }

  private layout() {
    const win = this.win()
    if (!win || win.isDestroyed()) return
    const b = this.bounds
    const devW = this.device === 'phone' ? 390 : this.device === 'tablet' ? 820 : 1280
    let activeBounds: Rectangle = { x: 0, y: 0, width: devW, height: 800 }
    let activeRadius = 0
    if (b.width > 0 && b.height > 0) {
      const fitted = fitBounds(b, win.webContents.getZoomFactor(), win.contentView.getBounds())
      activeBounds = fitted.bounds
      activeRadius = fitted.radius
    }
    const bgBounds: Rectangle = { x: 0, y: 0, width: activeBounds.width || devW, height: activeBounds.height || 800 }
    for (const tab of this.tabs.values()) {
      if (tab.view.webContents.isDestroyed()) continue
      const isActive = tab.id === this.activeTabId
      const bounds = isActive ? activeBounds : bgBounds
      const radius = isActive ? activeRadius : 0
      const visible = isActive && this.shown && bounds.width > 0 && bounds.height > 0
      const applied = `${bounds.x},${bounds.y},${bounds.width},${bounds.height},${radius},${visible ? 1 : 0}`
      if (applied === tab.lastApplied) continue
      tab.lastApplied = applied
      tab.view.setBounds(bounds)
      if (typeof tab.view.setBorderRadius === 'function') tab.view.setBorderRadius(radius)
      tab.view.setVisible(visible)
    }
  }

  // Dev servers already running on this computer, for the start page.
  async local() {
    const ports = [3000, 3001, 4173, 4200, 4321, 5000, 5173, 5174, 8000, 8080, 8888]
    const alive = await Promise.all(ports.map(async (p) => {
      try {
        const r = await fetch(`http://127.0.0.1:${p}/`, { signal: AbortSignal.timeout(700), redirect: 'manual' })
        const html = r.headers.get('content-type')?.includes('html') ? await r.text() : ''
        return { port: p, title: html.match(/<title[^>]*>([^<]{1,80})/i)?.[1]?.trim() ?? '' }
      } catch { return null }
    }))
    return alive.filter((x): x is { port: number; title: string } => !!x)
  }

  async newTab(url?: string, background = false) {
    const hasUrl = typeof url === 'string' && url.trim().length > 0
    const tab = this.createTab(!hasUrl, background)
    this.changed()
    if (hasUrl) await this.open(url!.trim(), tab.id)
    return this.summarizeTab(tab)
  }

  switchTab(id: number) {
    const tab = this.tabs.get(id)
    if (!tab || tab.view.webContents.isDestroyed()) {
      throw new Error(`Tab ${id} is not open. Call browser_tabs to list open tabs.`)
    }
    this.activeTabId = id
    this.layout()
    this.changed()
    return this.summarizeTab(tab)
  }

  closeTab(id: number) {
    const tab = this.tabs.get(id)
    if (!tab) return
    if (tab.stopTimer) { clearTimeout(tab.stopTimer); tab.stopTimer = null }
    if (tab.devtoolsWin && !tab.devtoolsWin.isDestroyed()) {
      tab.devtoolsWin.destroy()
      tab.devtoolsWin = null
    }
    const keys = [...this.tabs.keys()]
    const idx = keys.indexOf(id)
    this.tabs.delete(id)
    if (!tab.view.webContents.isDestroyed()) tab.view.webContents.close()
    if (this.activeTabId === id) {
      const nextId = keys[idx + 1] ?? keys[idx - 1] ?? 0
      this.activeTabId = this.tabs.has(nextId) ? nextId : (this.tabs.keys().next().value ?? 0)
    }
    this.layout()
    this.changed()
  }

  setDevice(d: Device) {
    this.device = d
    const active = this.ensureTab()
    for (const tab of this.tabs.values()) {
      const wc = tab.view.webContents
      if (wc.isDestroyed()) continue
      wc.setUserAgent(DEVICES[d].ua ?? wc.session.getUserAgent())
      const u = wc.getURL()
      if (tab.id === active.id && u && u !== HOME) wc.reload()
    }
    this.layout()
    this.changed()
  }

  async open(url: string, tabId?: number) {
    const tab = this.ensureTab(tabId, false)
    const wc = tab.view.webContents
    const u = url.trim()
    // localhost:3000 looks like a scheme to a naive test, so a host and port is checked first.
    const target = /^(localhost|127\.\d+\.\d+\.\d+|\d+\.\d+\.\d+\.\d+)(:\d+)?(\/|$)/i.test(u) ? `http://${u}`
      : /^https?:\/\//i.test(u) ? u
      : /^[a-z][\w+.-]*:/i.test(u) && !/^[\w.-]+:\d+/.test(u) ? null
      : /\s/.test(u) || !u.includes('.') ? `https://duckduckgo.com/?q=${encodeURIComponent(u)}` : `https://${u}`
    // Only web pages: file:, javascript: and app schemes never load here.
    if (!target) return wc.getURL()
    await wc.loadURL(target).catch(() => {})
    this.changed()
    return wc.getURL()
  }

  nav(kind: 'back' | 'forward' | 'reload' | 'stop' | 'home', tabId?: number) {
    if (kind === 'home') {
      void this.open(DDG_HOME, tabId)
      return
    }
    const tab = tabId !== undefined ? this.tabs.get(tabId) : this.activeTab()
    const wc = tab?.view.webContents
    if (!tab || !wc || wc.isDestroyed()) return
    if (kind === 'back') wc.navigationHistory.goBack()
    if (kind === 'forward') wc.navigationHistory.goForward()
    if (kind === 'reload') wc.reload()
    if (kind === 'stop') {
      wc.stop()
      if (tab.stopTimer) { clearTimeout(tab.stopTimer); tab.stopTimer = null }
      tab.loading = false
      this.changed()
    }
  }

  devtools(tabId?: number) {
    const tab = tabId !== undefined ? this.tabs.get(tabId) : this.activeTab()
    const wc = tab?.view.webContents
    if (!tab || !wc || wc.isDestroyed()) return
    if (tab.devtoolsWin && !tab.devtoolsWin.isDestroyed()) {
      tab.devtoolsWin.focus()
      return
    }
    const win = this.win()
    const dt = new BrowserWindow({
      width: 1040,
      height: 720,
      backgroundColor: this.dark ? '#080807' : '#f4f3ef',
      title: 'Developer Tools',
      autoHideMenuBar: true,
      parent: win && !win.isDestroyed() ? win : undefined,
      icon: process.platform === 'darwin' ? undefined : join(__dirname, '../build/icon-1024.png'),
      ...(process.platform === 'linux' ? { hasShadow: false } : {}),
      webPreferences: { partition: 'persist:browser' },
    })
    if (process.platform !== 'darwin') dt.removeMenu()
    dt.on('closed', () => { tab.devtoolsWin = null })
    tab.devtoolsWin = dt
    wc.setDevToolsWebContents(dt.webContents)
    wc.openDevTools({ mode: 'detach' })
  }

  async screenshot(file: string, tabId?: number) {
    const tab = this.ensureTab(tabId)
    const wc = tab.view.webContents
    let png: Buffer
    try {
      this.attachCdp(tab)
      const r = await wc.debugger.sendCommand('Page.captureScreenshot', { format: 'png' })
      png = Buffer.from(r.data, 'base64')
    } catch {
      png = (await wc.capturePage()).toPNG()
    }
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, png)
    return { file, base64: png.toString('base64') }
  }

  // Agents take turns per tab: actions on different tabs run in parallel, same tab queues safely.
  private drive<T>(who: string, action: string, job: (tab: Tab) => Promise<T>, tabId?: number): Promise<T> {
    const target = this.ensureTab(tabId)
    const next = target.queue.then(async () => {
      target.driver = who
      target.action = action
      this.changed()
      try { return await job(target) } finally {
        target.action = undefined
        this.changed()
        setTimeout(() => { if (!target.action) { target.driver = undefined; this.changed() } }, 2500)
      }
    })
    target.queue = next.catch(() => {})
    return next
  }

  private async settle(wc: Electron.WebContents) {
    const t0 = Date.now()
    while (wc.isLoading() && Date.now() - t0 < 15000) await new Promise((r) => setTimeout(r, 120))
    await new Promise((r) => setTimeout(r, 250))
  }

  private async read(tab: Tab) {
    const wc = tab.view.webContents
    await this.settle(wc)
    const o = await wc.executeJavaScript(OUTLINE, true) as { title: string; url: string; text: string; refs: number; truncated: boolean }
    const tabNote = `[Tab ${tab.id}${tab.id === this.activeTabId ? ' active' : ''}${this.tabs.size > 1 ? ` · ${this.tabs.size} open` : ''}]`
    return `${tabNote} ${o.title}\n${o.url}\n\n${o.text}${o.truncated ? '\n\n(The page goes on; scroll or search with browser_find.)' : ''}${this.recentErrorsHint(tab)}`
  }

  private async click(wc: Electron.WebContents, ref: number) {
    const at = await wc.executeJavaScript(pointAt(ref), true) as { x: number; y: number } | null
    if (!at) throw new Error(`There is no [${ref}] on the page now. Read the page again to get fresh numbers.`)
    await wc.executeJavaScript(pulse(at.x, at.y), true).catch(() => {})
    await new Promise((r) => setTimeout(r, 160))
    wc.sendInputEvent({ type: 'mouseMove', x: at.x, y: at.y })
    wc.sendInputEvent({ type: 'mouseDown', x: at.x, y: at.y, button: 'left', clickCount: 1 })
    wc.sendInputEvent({ type: 'mouseUp', x: at.x, y: at.y, button: 'left', clickCount: 1 })
  }

  // The tools every agent in a room gets. Screenshots are saved inside the room's folder.
  tools(who: string, workspace: string): Tool[] {
    const tabIdArg = (a: Record<string, unknown>) =>
      typeof a.tab === 'number' && Number.isFinite(a.tab) ? Math.round(a.tab) : undefined
    const tabProp = { tab: { type: 'number', description: 'Optional tab ID (defaults to active tab). Use browser_tabs to list open tabs.' } }
    const inside = (p: string) => {
      const abs = resolve(workspace, p)
      if (!abs.startsWith(resolve(workspace) + sep)) throw new Error('Screenshots are saved inside the room\'s folder')
      return abs
    }
    return [
      {
        name: 'browser_tabs',
        description: 'List all open browser tabs with their ID, active status, title, and URL.',
        input: {},
        required: [],
        run: async () => {
          const s = this.state()
          if (!s.tabs.length) return 'No tabs open yet. Use browser_open or browser_tab_open.'
          return s.tabs.map((t) => `[Tab ${t.id}${t.id === s.activeTabId ? ' active' : ''}${t.loading ? ' loading' : ''}${t.driver ? ` driven:${t.driver}` : ''}] ${t.title || 'New Tab'} — ${t.url || 'about:blank'}`).join('\n')
        },
      },
      {
        name: 'browser_tab_open',
        description: 'Open a new browser tab (optionally loading a URL and/or staying in background so multiple agents can work in parallel). Returns the new tab ID and page.',
        input: {
          url: { type: 'string', description: 'Optional URL, localhost address, or search terms to open' },
          background: { type: 'boolean', description: 'Keep the currently visible tab active while opening this tab in background' },
        },
        required: [],
        run: async (a) => {
          const url = typeof a.url === 'string' && a.url.trim() ? a.url.trim() : undefined
          const bg = Boolean(a.background)
          const created = await this.newTab(undefined, bg)
          if (!url) return `Opened Tab ${created.id} (about:blank)`
          return this.drive(who, `Opening ${url.slice(0, 60)}`, async (tab) => {
            await this.open(url, tab.id)
            return this.read(tab)
          }, created.id)
        },
      },
      {
        name: 'browser_tab_switch',
        description: 'Switch the visible active browser tab to another open tab ID.',
        input: { tab: { type: 'number', description: 'The tab ID to switch to' } },
        required: ['tab'],
        run: async (a) => {
          const id = Math.round(Number(a.tab))
          if (!Number.isFinite(id)) throw new Error('tab must be a tab ID number')
          this.switchTab(id)
          return this.drive(who, `Switching to Tab ${id}`, (tab) => this.read(tab), id)
        },
      },
      {
        name: 'browser_tab_close',
        description: 'Close an open browser tab by its tab ID.',
        input: { tab: { type: 'number', description: 'The tab ID to close' } },
        required: ['tab'],
        run: async (a) => {
          const id = Math.round(Number(a.tab))
          if (!Number.isFinite(id)) throw new Error('tab must be a tab ID number')
          if (!this.tabs.has(id)) throw new Error(`Tab ${id} is not open.`)
          this.closeTab(id)
          const s = this.state()
          return `Closed Tab ${id}. ${s.tabs.length ? `Active tab is now Tab ${s.activeTabId}.` : 'No tabs remaining.'}`
        },
      },
      {
        name: 'browser_open',
        description: 'Open a URL in the Sunless browser, which the person can watch. Localhost works, so use it to check a site you are building. Returns the page as text with a number before every link, button and field.',
        input: { url: { type: 'string', description: 'A URL, a localhost address or words to search for' }, ...tabProp },
        required: ['url'],
        run: (a) => this.drive(who, `Opening ${String(a.url).slice(0, 60)}`, async (tab) => { await this.open(String(a.url), tab.id); return this.read(tab) }, tabIdArg(a)),
      },
      {
        name: 'browser_read',
        description: 'Read a browser tab as text with numbered links, buttons and fields.',
        input: { ...tabProp },
        required: [],
        run: (a) => this.drive(who, 'Reading the page', (tab) => this.read(tab), tabIdArg(a)),
      },
      {
        name: 'browser_click',
        description: 'Click a link, button or field by the number browser_read gave it. Returns the page afterwards.',
        input: { ref: { type: 'number', description: 'The number in square brackets' }, ...tabProp },
        required: ['ref'],
        run: (a) => this.drive(who, `Clicking [${a.ref}]`, async (tab) => { await this.click(tab.view.webContents, Number(a.ref)); await new Promise((r) => setTimeout(r, 400)); return this.read(tab) }, tabIdArg(a)),
      },
      {
        name: 'browser_type',
        description: 'Type into a field by its number. Set submit to press Enter afterwards.',
        input: { ref: { type: 'number', description: 'The field\'s number' }, text: { type: 'string', description: 'What to type' }, submit: { type: 'boolean', description: 'Press Enter after typing' }, ...tabProp },
        required: ['ref', 'text'],
        run: (a) => this.drive(who, `Typing into [${a.ref}]`, async (tab) => {
          const w = tab.view.webContents
          await this.click(w, Number(a.ref))
          await w.executeJavaScript(`(() => { const e = document.querySelector('[data-hs-ref="${Number(a.ref)}"]'); if (e && 'value' in e) { e.value = ''; e.dispatchEvent(new Event('input', { bubbles: true })) } })()`, true)
          w.insertText(String(a.text))
          if (a.submit) { w.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' }); w.sendInputEvent({ type: 'char', keyCode: '\r' }); w.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' }) }
          await new Promise((r) => setTimeout(r, 500))
          return this.read(tab)
        }, tabIdArg(a)),
      },
      {
        name: 'browser_find',
        description: 'Find text on the open page and scroll to it. Returns the lines around each match.',
        input: { text: { type: 'string', description: 'Words to look for' }, ...tabProp },
        required: ['text'],
        run: (a) => this.drive(who, `Looking for “${String(a.text).slice(0, 40)}”`, async (tab) => {
          const w = tab.view.webContents
          w.findInPage(String(a.text))
          const page = await this.read(tab)
          const needle = String(a.text).toLowerCase()
          const lines = page.split('\n')
          const hits = lines.flatMap((l, i) => (l.toLowerCase().includes(needle) ? [lines.slice(Math.max(0, i - 1), i + 2).join('\n')] : []))
          setTimeout(() => { if (!w.isDestroyed()) w.stopFindInPage('keepSelection') }, 1500)
          return hits.length ? hits.slice(0, 12).join('\n---\n') : 'Not on this page.'
        }, tabIdArg(a)),
      },
      {
        name: 'browser_scroll',
        description: 'Scroll the open page or a scrollable container vertically or horizontally, wait for lazy content, and return the updated scroll position and visible page text.',
        input: {
          direction: { type: 'string', description: 'One of: down, up, left, right, top, bottom' },
          amount: { type: 'number', description: 'Optional pixels to scroll (defaults to ~75% of the visible viewport)' },
          ref: { type: 'number', description: 'Optional element [ref] inside a scrollable container (e.g. horizontal table or sidebar)' },
          ...tabProp,
        },
        required: ['direction'],
        run: (a) => {
          const raw = String(a.direction ?? 'down').toLowerCase().trim()
          const dir = ['down', 'up', 'left', 'right', 'top', 'bottom'].includes(raw) ? raw : 'down'
          const amt = typeof a.amount === 'number' && Number.isFinite(a.amount) ? Math.round(a.amount) : undefined
          const ref = typeof a.ref === 'number' && Number.isFinite(a.ref) ? Math.round(a.ref) : undefined
          return this.drive(who, `Scrolling ${dir}`, async (tab) => {
            const pos = await tab.view.webContents.executeJavaScript(scrollPage(dir, amt, ref), true) as { x: number; y: number; maxX: number; maxY: number; scope: string }
            await new Promise((r) => setTimeout(r, 350))
            const page = await this.read(tab)
            const yPct = pos.maxY > 0 ? Math.round((pos.y / pos.maxY) * 100) : 100
            const xPct = pos.maxX > 0 ? Math.round((pos.x / pos.maxX) * 100) : 100
            const horizInfo = pos.maxX > 0 ? `, x ${pos.x}/${pos.maxX} (${xPct}%)` : ''
            return `Scrolled ${dir} (${pos.scope}: y ${pos.y}/${pos.maxY} (${yPct}%)${horizInfo})\n\n${page}`
          }, tabIdArg(a))
        },
      },
      {
        name: 'browser_screenshot',
        description: 'Capture a screenshot of the open page as a PNG inside the folder and attach the image for visual inspection, plus a DOM layout audit (horizontal overflow, broken images, clipped controls).',
        input: {
          file: { type: 'string', description: 'Path inside the folder, for example shots/home.png' },
          audit: { type: 'boolean', description: 'Run the DOM layout audit alongside the screenshot (default true)' },
          ...tabProp,
        },
        required: [],
        run: (a) => this.drive(who, 'Taking a screenshot', async (tab) => {
          const w = tab.view.webContents
          const file = inside(typeof a.file === 'string' && a.file ? a.file : `screenshots/${new Date().toISOString().replace(/[:.]/g, '-')}.png`)
          await this.settle(w)
          const shot = await this.screenshot(file, tab.id)
          const auditText = a.audit === false ? '' : `\n${await w.executeJavaScript(LAYOUT_AUDIT, true).catch(() => '')}`
          return {
            text: `Saved ${relative(workspace, shot.file)} (Tab ${tab.id})${auditText}${this.recentErrorsHint(tab)}`,
            images: [{ data: shot.base64, mime: 'image/png' }],
          }
        }, tabIdArg(a)),
      },
      {
        name: 'browser_logs',
        description: 'Inspect recent browser console logs, uncaught JS exceptions, failed loads, and renderer crashes for a tab.',
        input: {
          level: { type: 'string', description: 'Filter by severity: all (default), warn, or error' },
          limit: { type: 'number', description: 'Max entries to return (default 40)' },
          clear: { type: 'boolean', description: 'Clear stored logs after reading' },
          ...tabProp,
        },
        required: [],
        run: (a) => this.drive(who, 'Reading browser logs', async (tab) => {
          const lvl = String(a.level ?? 'all').toLowerCase()
          const limit = Math.max(1, Math.min(200, Number(a.limit) || 40))
          const filtered = tab.logs.filter((l) =>
            lvl === 'error' ? l.level === 'error' || l.level === 'crash'
            : lvl === 'warn' ? l.level !== 'log'
            : true,
          )
          const slice = filtered.slice(-limit)
          if (tab.logs.length) tab.lastHintedLogId = Math.max(tab.lastHintedLogId, tab.logs[tab.logs.length - 1].id)
          if (a.clear) tab.logs = []
          if (!slice.length) return `No browser logs captured for Tab ${tab.id}.`
          return slice.map((l) => {
            const loc = l.url ? ` (${l.url}${l.line ? `:${l.line}` : ''})` : ''
            return `[${l.level.toUpperCase()} ${l.source}] ${l.text}${loc}`
          }).join('\n')
        }, tabIdArg(a)),
      },
      {
        name: 'browser_network',
        description: 'Inspect recent network requests, HTTP status codes, failures, and error response bodies captured from a tab.',
        input: {
          failedOnly: { type: 'boolean', description: 'Only include failed requests and HTTP >= 400 responses' },
          filter: { type: 'string', description: 'Substring to match against the URL' },
          limit: { type: 'number', description: 'Max entries to return (default 30)' },
          clear: { type: 'boolean', description: 'Clear stored network entries after reading' },
          ...tabProp,
        },
        required: [],
        run: (a) => this.drive(who, 'Checking browser network', async (tab) => {
          const failedOnly = Boolean(a.failedOnly)
          const needle = typeof a.filter === 'string' ? a.filter.toLowerCase() : ''
          const limit = Math.max(1, Math.min(200, Number(a.limit) || 30))
          const filtered = tab.requests.filter((r) => {
            if (failedOnly && !r.error && (r.status === undefined || r.status < 400)) return false
            if (needle && !r.url.toLowerCase().includes(needle)) return false
            return true
          })
          const slice = filtered.slice(-limit)
          if (a.clear) tab.requests = []
          if (!slice.length) return failedOnly ? `No failed network requests captured for Tab ${tab.id}.` : `No network requests captured for Tab ${tab.id}.`
          return slice.map((r) => {
            const st = r.error ? `ERR:${r.error}` : String(r.status ?? '?')
            const ms = r.durationMs !== undefined ? ` ${r.durationMs}ms` : ''
            const kind = r.type ? ` ${r.type}` : ''
            const body = r.bodySnippet ? `\n  body: ${r.bodySnippet}` : ''
            return `${r.method} ${st}${kind}${ms} ${r.url}${body}`
          }).join('\n')
        }, tabIdArg(a)),
      },
      {
        name: 'browser_device',
        description: 'Switch the browser viewport and user-agent preset to test responsive layouts (desktop, tablet, or phone). Returns the refreshed page.',
        input: { device: { type: 'string', description: 'One of: desktop, tablet, phone' } },
        required: ['device'],
        run: (a) => {
          const raw = String(a.device ?? '').toLowerCase().trim()
          const dev: Device = raw === 'tablet' || raw === 'phone' ? raw : raw === 'desktop' ? 'desktop' : (() => { throw new Error('device must be desktop, tablet, or phone') })()
          return this.drive(who, `Switching to ${dev}`, async (tab) => {
            this.setDevice(dev)
            await new Promise((r) => setTimeout(r, 350))
            return `Device: ${dev}\n\n${await this.read(tab)}`
          })
        },
      },
      {
        name: 'browser_nav',
        description: 'Navigate browser history or control page loading (back, forward, reload, stop, or home for DuckDuckGo).',
        input: { action: { type: 'string', description: 'One of: back, forward, reload, stop, home' }, ...tabProp },
        required: ['action'],
        run: (a) => {
          const raw = String(a.action ?? '').toLowerCase().trim()
          if (raw !== 'back' && raw !== 'forward' && raw !== 'reload' && raw !== 'stop' && raw !== 'home') {
            throw new Error('action must be back, forward, reload, stop, or home')
          }
          return this.drive(who, `Browser ${raw}`, async (tab) => {
            const w = tab.view.webContents
            if (raw === 'home') {
              await this.open(DDG_HOME, tab.id)
              return this.read(tab)
            }
            this.nav(raw, tab.id)
            if (raw === 'stop') return `Stopped loading (${w.getURL() || HOME}).`
            await new Promise((r) => setTimeout(r, 300))
            return this.read(tab)
          }, tabIdArg(a))
        },
      },
      {
        name: 'browser_key',
        description: 'Send a keyboard key or shortcut to the page (e.g. Escape, Enter, Tab, ArrowDown, Backspace, Cmd+K, Ctrl+A). Optionally focus a [ref] first.',
        input: {
          key: { type: 'string', description: 'Key name or modifier+key combo' },
          ref: { type: 'number', description: 'Optional element [ref] to click/focus before sending the key' },
          ...tabProp,
        },
        required: ['key'],
        run: (a) => this.drive(who, `Pressing ${String(a.key)}`, async (tab) => {
          const w = tab.view.webContents
          if (typeof a.ref === 'number' && Number.isFinite(a.ref)) {
            await this.click(w, Math.round(a.ref))
            await new Promise((r) => setTimeout(r, 120))
          }
          const combo = parseKeyCombo(String(a.key))
          const modifiers = combo.modifiers
          w.sendInputEvent({ type: 'keyDown', keyCode: combo.keyCode, modifiers })
          if (combo.char) w.sendInputEvent({ type: 'char', keyCode: combo.char, modifiers })
          w.sendInputEvent({ type: 'keyUp', keyCode: combo.keyCode, modifiers })
          await new Promise((r) => setTimeout(r, 300))
          return this.read(tab)
        }, tabIdArg(a)),
      },
      {
        name: 'browser_select',
        description: 'Choose an option in a <select> dropdown by its [ref] number, matching either option value or visible label.',
        input: {
          ref: { type: 'number', description: 'The <select> element [ref]' },
          value: { type: 'string', description: 'Option value or visible option text' },
          ...tabProp,
        },
        required: ['ref', 'value'],
        run: (a) => this.drive(who, `Selecting in [${a.ref}]`, async (tab) => {
          const w = tab.view.webContents
          const ref = Number(a.ref)
          const wanted = String(a.value)
          const res = await w.executeJavaScript(`(() => {
            const el = document.querySelector('[data-hs-ref="${ref}"]')
            if (!el) return { error: 'No element [${ref}] on the page now. Read the page again.' }
            if (el.tagName !== 'SELECT') return { error: 'Element [${ref}] is <' + el.tagName.toLowerCase() + '>, not <select>.' }
            const want = ${JSON.stringify(wanted)}
            const wantLow = want.trim().toLowerCase()
            const opts = Array.from(el.options)
            const match = opts.find((o) => o.value === want)
              || opts.find((o) => (o.text || '').trim().toLowerCase() === wantLow || (o.label || '').trim().toLowerCase() === wantLow)
            if (!match) return { error: 'No matching option. Available: ' + opts.slice(0, 20).map((o) => o.text + ' (' + o.value + ')').join(', ') }
            el.value = match.value
            el.dispatchEvent(new Event('input', { bubbles: true }))
            el.dispatchEvent(new Event('change', { bubbles: true }))
            return { value: match.value, label: (match.text || match.value).trim() }
          })()`, true) as { error?: string; value?: string; label?: string }
          if (res.error) throw new Error(res.error)
          await new Promise((r) => setTimeout(r, 350))
          return `Selected "${res.label}" (${res.value})\n\n${await this.read(tab)}`
        }, tabIdArg(a)),
      },
      {
        name: 'browser_wait',
        description: 'Wait for text to appear, text to disappear (e.g. a spinner), or a CSS selector to become visible, then return the updated page.',
        input: {
          text: { type: 'string', description: 'Wait until this text appears anywhere on the page' },
          gone: { type: 'string', description: 'Wait until this text is no longer present on the page' },
          selector: { type: 'string', description: 'Wait until this CSS selector matches a visible element' },
          timeoutMs: { type: 'number', description: 'Max milliseconds to wait (default 10000, max 30000)' },
          ...tabProp,
        },
        required: [],
        run: (a) => {
          const text = typeof a.text === 'string' && a.text ? a.text : undefined
          const gone = typeof a.gone === 'string' && a.gone ? a.gone : undefined
          const selector = typeof a.selector === 'string' && a.selector ? a.selector : undefined
          if (!text && !gone && !selector) throw new Error('Provide at least one of text, gone, or selector')
          const timeoutMs = Math.max(500, Math.min(30000, Number(a.timeoutMs) || 10000))
          return this.drive(who, `Waiting for ${text || gone || selector}`, async (tab) => {
            const w = tab.view.webContents
            const deadline = Date.now() + timeoutMs
            while (Date.now() < deadline) {
              const ok = await w.executeJavaScript(`(() => {
                const bodyText = document.body ? document.body.innerText : ''
                ${text ? `if (!bodyText.includes(${JSON.stringify(text)})) return false` : ''}
                ${gone ? `if (bodyText.includes(${JSON.stringify(gone)})) return false` : ''}
                ${selector ? `const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; const r = el.getBoundingClientRect(); if (r.width === 0 || r.height === 0) return false;` : ''}
                return true
              })()`, true).catch(() => false)
              if (ok) return await this.read(tab)
              await new Promise((r) => setTimeout(r, 150))
            }
            return `Timed out after ${timeoutMs}ms.\n\n${await this.read(tab)}`
          }, tabIdArg(a))
        },
      },
      {
        name: 'browser_storage',
        description: 'Inspect or clear localStorage, sessionStorage, and cookies for the current page origin (or clear the whole browser partition).',
        input: {
          action: { type: 'string', description: 'read or clear' },
          scope: { type: 'string', description: 'origin (default, current origin) or all (clear entire partition)' },
          ...tabProp,
        },
        required: ['action'],
        run: (a) => {
          const action = String(a.action ?? '').toLowerCase().trim()
          if (action !== 'read' && action !== 'clear') throw new Error('action must be read or clear')
          const scope = String(a.scope ?? 'origin').toLowerCase().trim() === 'all' ? 'all' : 'origin'
          return this.drive(who, `${action === 'clear' ? 'Clearing' : 'Reading'} browser storage`, async (tab) => {
            const w = tab.view.webContents
            const url = w.getURL()
            let origin = ''
            try { const u = new URL(url); if (u.protocol === 'http:' || u.protocol === 'https:') origin = u.origin } catch {}
            if (action === 'clear') {
              await w.executeJavaScript(`(() => { try { localStorage.clear(); sessionStorage.clear() } catch {} })()`, true).catch(() => {})
              if (scope === 'all') await w.session.clearStorageData()
              else if (origin) await w.session.clearStorageData({ origin })
              return scope === 'all'
                ? 'Cleared localStorage, sessionStorage, and all storage/cookies across the browser partition.'
                : `Cleared localStorage, sessionStorage, and site storage for ${origin || 'the active page'}.`
            }
            const webStorage = await w.executeJavaScript(`(() => {
              const dump = (s) => {
                try {
                  const out = []
                  for (let i = 0; i < Math.min(s.length, 40); i++) {
                    const k = s.key(i)
                    if (!k) continue
                    const v = String(s.getItem(k) ?? '')
                    out.push(k + ' (' + v.length + ' chars): ' + v.replace(/\\s+/g, ' ').slice(0, 100))
                  }
                  if (s.length > 40) out.push('... +' + (s.length - 40) + ' more keys')
                  return out
                } catch (e) { return ['(unavailable: ' + e.message + ')'] }
              }
              return { local: dump(localStorage), session: dump(sessionStorage) }
            })()`, true) as { local: string[]; session: string[] }
            const cookies = await w.session.cookies.get(scope === 'all' || !origin ? {} : { url })
            const cookieLines = cookies.slice(0, 40).map((c) => `${c.name} (${c.domain}${c.httpOnly ? ', httpOnly' : ''}${c.secure ? ', secure' : ''}): ${String(c.value).slice(0, 60)}`)
            if (cookies.length > 40) cookieLines.push(`... +${cookies.length - 40} more cookies`)
            return [
              `Storage (${scope === 'all' ? 'all cookies + active origin web storage' : origin || 'none'}):`,
              `localStorage (${webStorage.local.length}):\n${webStorage.local.length ? webStorage.local.map((x) => `  ${x}`).join('\n') : '  (empty)'}`,
              `sessionStorage (${webStorage.session.length}):\n${webStorage.session.length ? webStorage.session.map((x) => `  ${x}`).join('\n') : '  (empty)'}`,
              `cookies (${cookies.length}):\n${cookieLines.length ? cookieLines.map((x) => `  ${x}`).join('\n') : '  (none)'}`,
            ].join('\n\n')
          }, tabIdArg(a))
        },
      },
      {
        name: 'browser_console',
        description: 'Run a JavaScript expression in the open page and return the result as JSON, for checking state or errors.',
        input: { expression: { type: 'string', description: 'For example document.querySelectorAll("img:not([alt])").length' }, ...tabProp },
        required: ['expression'],
        run: (a) => this.drive(who, 'Running a check in the page', async (tab) => {
          const r = await tab.view.webContents.executeJavaScript(`(async () => { try { const v = await (${String(a.expression)}); return JSON.stringify(v, null, 2) } catch (e) { return 'Error: ' + e.message } })()`, true)
          return String(r ?? 'undefined').slice(0, 8000)
        }, tabIdArg(a)),
      },
    ]
  }

  destroy() {
    for (const id of [...this.tabs.keys()]) this.closeTab(id)
  }
}

export const shotsDir = (workspace: string) => join(workspace, 'screenshots')
