import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type FormEvent } from 'react'
import type { BrowserState as State, BrowserTab, Device, Placement } from '../../shared/browser'
import { Loader, Mark, Strip } from '../ui/bits'
import { IconBack, IconCamera, IconClose, IconCode, IconForward, IconHome, IconPlus, IconReload, IconStop } from '../ui/icons'
import { agentOf, desk, reason, useApp } from '../lib/desk'

const WIDTH: Record<Device, number> = { desktop: 0, tablet: 820, phone: 390 }
const EMPTY: State = { url: '', title: '', loading: false, back: false, forward: false, device: 'desktop', shown: false, activeTabId: 0, tabs: [] }

function tabLabel(t: BrowserTab) {
  if (t.title) return t.title
  if (t.url) {
    try { return new URL(t.url).host } catch { return t.url }
  }
  return 'New Tab'
}

let current: State = EMPTY
const listeners = new Set<() => void>()
let unsub: (() => void) | null = null
const ensureSub = () => {
  if (unsub) return
  let fresh = true
  unsub = desk.on('browser', (s: State) => { fresh = false; current = s; listeners.forEach((f) => f()) })
  desk.call('browser').then((s: State | null) => { if (fresh && s) { current = s; listeners.forEach((f) => f()) } })
}
const subscribe = (f: () => void) => {
  ensureSub()
  listeners.add(f)
  return () => { listeners.delete(f) }
}

export function useBrowser() {
  return useSyncExternalStore(subscribe, () => current)
}

export function useBrowserDriver() {
  return useSyncExternalStore(subscribe, () => !!current.driver)
}

// The native view is drawn above the whole window, so a dialog or sheet opened over the page would
// sit behind it. The view steps aside while one is up. Toasts and the update banner do not count:
// they come and go on their own, and the page blinking out for each would be worse than missing one.
const OVER = '.scrim, [role=dialog]'
function useOverlaid() {
  const [over, setOver] = useState(() => !!document.querySelector(OVER))
  useEffect(() => {
    const mo = new MutationObserver(() => setOver(!!document.querySelector(OVER)))
    mo.observe(document.body, { childList: true, subtree: true })
    return () => mo.disconnect()
  }, [])
  return over
}

// The page is a native view drawn into the hole this frame leaves. The frame tells the main
// process where the hole is whenever it moves, and takes the page away when it unmounts.
export function Browser({ say, covered }: { say: (t: string) => void; covered: boolean }) {
  const s = useBrowser()
  const hole = useRef<HTMLDivElement>(null)
  const last = useRef<Placement | null>(null)
  const prevDevice = useRef(s.device)
  const [typed, setTyped] = useState<string | null>(null)
  const [local, setLocal] = useState<{ port: number; title: string }[] | null>(null)
  const agents = useApp((x) => x.agents)
  const open = !!s.url
  const driver = s.driver ? agentOf(s.driver, agents) : null
  const hidden = useOverlaid() || covered

  useEffect(() => { if (!open) desk.call('browser:local').then(setLocal) }, [open])

  useLayoutEffect(() => {
    const el = hole.current
    const hide = () => {
      if (last.current !== null) {
        last.current = null
        desk.call('browser:place', null)
      }
    }
    if (!el || !open || hidden) {
      hide()
      return
    }
    const device = el.closest('.bdevice')
    const deviceChanged = prevDevice.current !== s.device
    prevDevice.current = s.device

    let raf = 0
    let timer: ReturnType<typeof setTimeout> | 0 = 0
    let lastTime = 0
    let transitioning = deviceChanged

    const send = () => {
      const r = el.getBoundingClientRect()
      const vv = visualViewport
      const scale = vv?.scale ?? 1
      const ox = vv?.offsetLeft ?? 0
      const oy = vv?.offsetTop ?? 0
      const radius = parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0
      const next: Placement = {
        x: (r.left - ox) * scale,
        y: (r.top - oy) * scale,
        width: r.width * scale,
        height: r.height * scale,
        radius: radius * scale,
      }
      const prev = last.current
      if (prev && Math.abs(prev.x - next.x) < 0.05 && Math.abs(prev.y - next.y) < 0.05 && Math.abs(prev.width - next.width) < 0.05 && Math.abs(prev.height - next.height) < 0.05 && Math.abs((prev.radius ?? 0) - (next.radius ?? 0)) < 0.05) return
      last.current = next
      desk.call('browser:place', next)
    }

    const flush = () => {
      if (timer) { clearTimeout(timer); timer = 0 }
      if (raf) cancelAnimationFrame(raf)
      raf = requestAnimationFrame(() => { raf = 0; send() })
    }

    const schedule = () => {
      if (transitioning) {
        if (timer) return
        timer = setTimeout(() => {
          timer = 0
          if (raf) cancelAnimationFrame(raf)
          raf = requestAnimationFrame(() => { raf = 0; send() })
        }, 120)
        return
      }

      const now = performance.now()
      if (now - lastTime < 50) {
        if (!timer) {
          timer = setTimeout(() => {
            timer = 0
            lastTime = performance.now()
            if (raf) cancelAnimationFrame(raf)
            raf = requestAnimationFrame(() => { raf = 0; send() })
          }, 50)
        }
        return
      }
      lastTime = now
      if (raf) return
      raf = requestAnimationFrame(() => { raf = 0; send() })
    }

    send()

    const onTransitionStart = (e: Event) => {
      if (e.target === device) transitioning = true
    }
    const onTransitionEnd = (e: Event) => {
      if (e.target === device) {
        transitioning = false
        flush()
      }
    }

    const safety = setTimeout(() => {
      transitioning = false
      flush()
    }, 450)

    const ro = new ResizeObserver(schedule)
    ro.observe(el)
    const stage = el.closest('.bstage')
    const shell = el.closest('.browser')
    if (stage) ro.observe(stage)
    if (shell) ro.observe(shell)
    ro.observe(document.documentElement)

    device?.addEventListener('transitionstart', onTransitionStart)
    device?.addEventListener('transitionend', onTransitionEnd)
    device?.addEventListener('transitioncancel', onTransitionEnd)
    document.addEventListener('animationend', schedule)
    addEventListener('resize', schedule)
    visualViewport?.addEventListener('resize', schedule)
    visualViewport?.addEventListener('scroll', schedule)

    return () => {
      clearTimeout(safety)
      if (timer) clearTimeout(timer)
      if (raf) cancelAnimationFrame(raf)
      ro.disconnect()
      device?.removeEventListener('transitionstart', onTransitionStart)
      device?.removeEventListener('transitionend', onTransitionEnd)
      device?.removeEventListener('transitioncancel', onTransitionEnd)
      document.removeEventListener('animationend', schedule)
      removeEventListener('resize', schedule)
      visualViewport?.removeEventListener('resize', schedule)
      visualViewport?.removeEventListener('scroll', schedule)
    }
  }, [open, hidden, s.device])
  useEffect(() => () => {
    last.current = null
    desk.call('browser:place', null)
  }, [])
  useEffect(() => { setTyped(null) }, [s.activeTabId])

  const go = async (e?: FormEvent, url = typed ?? '') => {
    e?.preventDefault()
    if (!url.trim()) return
    setTyped(null)
    try { await desk.call('browser:open', url.trim()) } catch (err) { say(reason(err)) }
  }
  const shot = async () => { try { await desk.call('browser:shot'); say('Screenshot saved to Downloads') } catch (e) { say(reason(e)) } }
  const openNewTab = () => { setTyped(null); desk.call('browser:tab:new').catch((err) => say(reason(err))) }
  const switchTab = (id: number) => { setTyped(null); desk.call('browser:tab:switch', id).catch((err) => say(reason(err))) }
  const closeTab = (id: number) => { setTyped(null); desk.call('browser:tab:close', id).catch((err) => say(reason(err))) }

  let host = '', rest = ''
  try { const u = new URL(s.url); host = u.host; rest = u.pathname + u.search === '/' ? '' : u.pathname + u.search } catch { host = s.url }
  const secure = s.url.startsWith('https://')
  const width = WIDTH[s.device]

  return (
    <div className={`browser${driver ? ' driven' : ''}`}>
      <div className="btabs" role="tablist" aria-label="Browser tabs">
        {s.tabs.map((t) => {
          const active = t.id === s.activeTabId
          return (
            <div
              key={t.id}
              role="tab"
              aria-selected={active}
              tabIndex={0}
              className={`btab${active ? ' on' : ''}${t.driver ? ' driven' : ''}`}
              title={t.url || 'New Tab'}
              onClick={() => switchTab(t.id)}
              onAuxClick={(e) => { if (e.button === 1) { e.preventDefault(); closeTab(t.id) } }}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); switchTab(t.id) } }}
            >
              {t.loading ? <Loader size={10} /> : t.driver ? <i className="btabdot" aria-hidden="true" /> : null}
              <span className="btabtitle">{tabLabel(t)}</span>
              <button
                type="button"
                className="btabx"
                aria-label={`Close ${tabLabel(t)}`}
                onClick={(e) => { e.stopPropagation(); closeTab(t.id) }}
              ><IconClose /></button>
            </div>
          )
        })}
        <button type="button" className="iconbtn btabadd" onClick={openNewTab} aria-label="New tab" title="New tab"><IconPlus /></button>
      </div>
      <div className="bbar">
        <span className="bnav">
          <button className="iconbtn" disabled={!s.back} onClick={() => desk.call('browser:nav', 'back')} aria-label="Back" title="Back"><IconBack /></button>
          <button className="iconbtn" disabled={!s.forward} onClick={() => desk.call('browser:nav', 'forward')} aria-label="Forward" title="Forward"><IconForward /></button>
          <button className="iconbtn" disabled={!open} onClick={() => desk.call('browser:nav', s.loading ? 'stop' : 'reload')} aria-label={s.loading ? 'Stop' : 'Reload'} title={s.loading ? 'Stop' : 'Reload'}>{s.loading ? <IconStop /> : <IconReload />}</button>
          <button className="iconbtn" onClick={() => { setTyped(null); desk.call('browser:nav', 'home').catch((err) => say(reason(err))) }} aria-label="Home" title="DuckDuckGo Home"><IconHome /></button>
        </span>
        <form className={`address${typed !== null ? ' editing' : ''}`} onSubmit={go}>
          <i className={`bprogress${s.loading ? ' on' : ''}`} aria-hidden="true" />
          {typed === null && open ? (
            <button type="button" className="addr" onClick={() => setTyped(s.url)} title={s.url}>
              <span className={`lock${secure ? '' : ' open'}`}>{secure ? 'https' : 'http'}</span>
              <b>{host}</b><span className="path">{rest}</span>
            </button>
          ) : (
            <input autoFocus={typed !== null} value={typed ?? ''} onChange={(e) => setTyped(e.target.value)} onBlur={() => open && setTyped(null)} onKeyDown={(e) => e.key === 'Escape' && setTyped(null)} placeholder="Search or type a URL, localhost works" spellCheck={false} />
          )}
        </form>
        <span className="seg small">
          {(['desktop', 'tablet', 'phone'] as Device[]).map((d) => <button key={d} className={s.device === d ? 'on' : ''} onClick={() => desk.call('browser:device', d)}>{d[0].toUpperCase() + d.slice(1)}</button>)}
        </span>
        <button className="iconbtn" disabled={!open} onClick={shot} aria-label="Screenshot" title="Screenshot"><IconCamera /></button>
        <button className="iconbtn" disabled={!open} onClick={() => desk.call('browser:devtools')} aria-label="Developer tools" title="Developer tools"><IconCode /></button>
      </div>

      <div className="bstage">
        {open ? (
          <div className={`bdevice ${s.device}`} style={width ? ({ '--w': `${width}px` } as CSSProperties) : undefined}>
            <div ref={hole} className="bhole" data-native-hole={open && !hidden ? '1' : undefined}>{covered && <span className="quiet">The page is behind this window</span>}</div>
          </div>
        ) : (
          <div className="bstart">
            <pre className="bart" aria-hidden="true">{ART}</pre>
            <h2>A browser your agents can use</h2>
            <p>Open anything here, or let the crew do it: they read pages, click, type and take screenshots while you watch. Try asking a room to check the site you are building.</p>
            <form className="bstartform" onSubmit={go}>
              <input autoFocus value={typed ?? ''} onChange={(e) => setTyped(e.target.value)} placeholder="Search or type a URL" spellCheck={false} />
            </form>
            <div className="bquick">
              {local === null && <span className="quiet row"><Loader size={10} />Looking for local servers</span>}
              {local?.map((l) => (
                <button key={l.port} className="chip" onClick={() => go(undefined, `localhost:${l.port}`)}><i className="livedot" />localhost:{l.port}{l.title && <small>{l.title}</small>}</button>
              ))}
              {local?.length === 0 && <span className="quiet">No dev server running on the usual ports.</span>}
            </div>
          </div>
        )}
        {driver && (
          <div className="bdriver" key={s.action}>
            <Mark seed={driver.mark} size={14} active />
            <b>{driver.short}</b>
            <span>{s.action ?? 'is using the browser'}</span>
            <Strip alphabet={driver.alphabet} length={10} />
          </div>
        )}
      </div>
    </div>
  )
}

const ART = String.raw`
 .-----------------------------------.
 |  o o o   ( ..................  )  |
 |-----------------------------------|
 |   ##########     :::::::::::::    |
 |   ##########     :::::::::        |
 |   ##########     :::::::::::      |
 |                                   |
 |   [ ===== ]   [ ===== ]   [ === ] |
 '-----------------------------------'`
