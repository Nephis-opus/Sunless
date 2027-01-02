import { Fragment, memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  parseOrbitRpInline,
  type OrbitRpSegment,
  type OrbitScriptV2Choice,
  type OrbitScriptV2Game,
  type OrbitScriptV2Roll,
  type OrbitScriptV2Title as OrbitScriptV2TitleData,
  type OrbitScriptV2Tracker,
} from '../../../shared/orbit'

function renderInlineSegments(segs: OrbitRpSegment[]): ReactNode {
  return segs.map((s, i) => {
    if (s.kind === 'bold') return <strong key={i}>{renderInlineSegments(s.children)}</strong>
    if (s.kind === 'italic') return <em key={i}>{renderInlineSegments(s.children)}</em>
    if (s.kind === 'dialogue') return <span key={i} className="rp-quote">{renderInlineSegments(s.children)}</span>
    if (s.kind === 'spaced') return <Fragment key={i}>{renderInlineSegments(s.children)}</Fragment>
    if (s.kind === 'text') return <Fragment key={i}>{s.text}</Fragment>
    return null
  })
}

const VIEW_STORAGE_PREFIX = 'sunless.sv2.view.'
const ALLOW_SEND_PREFIX = 'sunless.sv2.allow.'

let threePromise: Promise<string> | null = null
let threeCached = ''
function loadThreeRuntime(): Promise<string> {
  if (threeCached) return Promise.resolve(threeCached)
  if (!threePromise) {
    threePromise = fetch('bio-asset://three/three.iife.js')
      .then((r) => (r.ok ? r.text() : ''))
      .then((txt) => {
        if (txt) threeCached = txt
        return txt
      })
      .catch(() => {
        threePromise = null
        return ''
      })
  }
  return threePromise
}

function loadGameView(key: string): Record<string, boolean | number | string> {
  try {
    const raw = localStorage.getItem(VIEW_STORAGE_PREFIX + key)
    const parsed = raw ? JSON.parse(raw) : null
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

function saveGameView(key: string, view: Record<string, boolean | number | string>) {
  try {
    localStorage.setItem(VIEW_STORAGE_PREFIX + key, JSON.stringify(view))
  } catch {}
}

function isSendAllowed(gameName: string): boolean {
  try {
    return localStorage.getItem(ALLOW_SEND_PREFIX + gameName) === '1'
  } catch {
    return false
  }
}

function setSendAllowed(gameName: string, allowed: boolean) {
  try {
    if (allowed) localStorage.setItem(ALLOW_SEND_PREFIX + gameName, '1')
    else localStorage.removeItem(ALLOW_SEND_PREFIX + gameName)
  } catch {}
}

export const OrbitScriptV2Title = memo(function OrbitScriptV2Title({
  title,
  onNewChat,
}: {
  title: OrbitScriptV2TitleData
  onNewChat?: () => void
}) {
  return (
    <div className={`sv2-title${title.ending ? ' is-ending' : ''}`}>
      <div className="sv2-title-rule" />
      <div className="sv2-title-body">
        {title.ending && <span className="sv2-title-kicker mono">ENDING</span>}
        <h3 className="sv2-title-heading">{title.title}</h3>
        {title.subtitle && <div className="sv2-title-sub mono">{title.subtitle}</div>}
        {title.ending && onNewChat && (
          <button type="button" className="btn small sv2-ending-btn" onClick={onNewChat}>
            Start new chat
          </button>
        )}
      </div>
      <div className="sv2-title-rule" />
    </div>
  )
})

export const OrbitScriptV2Trackers = memo(function OrbitScriptV2Trackers({
  trackers,
}: {
  trackers: OrbitScriptV2Tracker[]
}) {
  if (!trackers.length) return null
  return (
    <div className="sv2-trackers" aria-label="Scene trackers">
      {trackers.map((t) => {
        const isNum = typeof t.value === 'number' && Number.isFinite(t.value)
        const hasMax = isNum && typeof t.max === 'number' && t.max > 0
        const pct = hasMax ? Math.max(0, Math.min(100, ((t.value as number) / t.max!) * 100)) : 0
        const delta =
          isNum && typeof t.prev === 'number' && Number.isFinite(t.prev)
            ? Math.round(((t.value as number) - t.prev) * 100) / 100
            : 0
        return (
          <div key={t.name} className="sv2-tracker">
            <div className="sv2-tracker-row">
              <span className="sv2-tracker-label mono">{t.label}</span>
              <span className="sv2-tracker-val mono">
                {String(t.value)}
                {hasMax ? <span className="sv2-tracker-max"> / {t.max}</span> : null}
                {delta !== 0 && (
                  <span className={`sv2-tracker-delta ${delta > 0 ? 'up' : 'down'}`}>
                    {delta > 0 ? `+${delta}` : delta}
                  </span>
                )}
              </span>
            </div>
            {hasMax && (
              <div className="sv2-tracker-bar">
                <span className="sv2-tracker-fill" style={{ width: `${pct}%` }} />
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
})

export const OrbitScriptV2Rolls = memo(function OrbitScriptV2Rolls({
  rolls,
}: {
  rolls: OrbitScriptV2Roll[]
}) {
  if (!rolls.length) return null
  return (
    <div className="sv2-rolls">
      {rolls.map((r) => {
        const sum = r.rolls.reduce((a, b) => a + b, 0)
        const bonus = r.bonus ?? 0
        const total = sum + bonus
        const hasTarget = typeof r.target === 'number' && Number.isFinite(r.target)
        const passed = hasTarget ? total >= r.target! : true
        return (
          <div key={r.name} className={`sv2-roll mono${hasTarget ? (passed ? ' pass' : ' fail') : ''}`}>
            <span className="sv2-roll-label">{r.label}</span>
            <span className="sv2-roll-dice">
              d{r.sides} [{r.rolls.join(', ')}]
              {bonus !== 0 ? ` ${bonus > 0 ? '+' : ''}${bonus}` : ''} = <b>{total}</b>
            </span>
            {hasTarget && (
              <span className="sv2-roll-verdict">
                DC {r.target} · {passed ? 'PASS' : 'FAIL'}
              </span>
            )}
          </div>
        )
      })}
    </div>
  )
})

export const OrbitScriptV2Choices = memo(function OrbitScriptV2Choices({
  choices,
  disabled,
  onPick,
}: {
  choices: OrbitScriptV2Choice[]
  disabled?: boolean
  onPick: (choice: OrbitScriptV2Choice) => void
}) {
  if (!choices.length) return null
  return (
    <div className="sv2-choices" role="group" aria-label="Story choices">
      {choices.map((c) => {
        const locked = Boolean(c.locked)
        return (
          <button
            key={c.name}
            type="button"
            className={`sv2-choice${locked ? ' is-locked' : ''}`}
            disabled={disabled || locked}
            onClick={() => onPick(c)}
          >
            <span className="sv2-choice-text">
              {locked && (
                <svg className="sv2-lock" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <rect x="4" y="11" width="16" height="10" rx="2" />
                  <path d="M8 11V7a4 4 0 0 1 8 0v4" />
                </svg>
              )}
              {c.text}
            </span>
            {(locked ? c.locked : c.hint) && (
              <span className="sv2-choice-hint mono">{locked ? c.locked : c.hint}</span>
            )}
          </button>
        )
      })}
    </div>
  )
})

function buildGameSrcDoc(
  game: OrbitScriptV2Game,
  nonce: string,
  initialView: Record<string, boolean | number | string>,
  threeRuntimeJs?: string,
): string {
  const reducedMotion =
    typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  const safeDataJson = JSON.stringify(game.data ?? {}).replace(/</g, '\\u003c')
  const safeViewJson = JSON.stringify(initialView).replace(/</g, '\\u003c')
  const safeHtmlJson = JSON.stringify(game.html ?? '').replace(/</g, '\\u003c')
  const safeCss = String(game.css ?? '').replace(/<\/style/gi, '<\\/style')
  const safeJs = String(game.js ?? '').replace(/<\/script/gi, '<\\/script')
  const safeThree = threeRuntimeJs ? threeRuntimeJs.replace(/<\/script/gi, '<\\/script') : ''
  const needsThree = game.engine === 'three'

  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data: blob:; font-src data:;" />
<style>
  html, body {
    margin: 0; padding: 0;
    background: transparent;
    color: #eceef2;
    font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    overflow: hidden;
    scrollbar-width: thin;
    scrollbar-color: rgba(255,255,255,0.14) transparent;
    color-scheme: dark;
  }
  ::-webkit-scrollbar { width: 5px; height: 5px; }
  ::-webkit-scrollbar-track { background: transparent; }
  ::-webkit-scrollbar-thumb { background: rgba(255,255,255,0.14); border-radius: 99px; }
  #__sv2_root { width: 100%; }
  .sv2-empty-three {
    padding: 20px; border: 1px dashed rgba(255,255,255,0.14); border-radius: 10px;
    background: rgba(12,12,16,0.9); color: rgba(244,244,245,0.72);
    font-size: 12px; line-height: 1.5; text-align: center;
  }
  ${safeCss}
</style>
</head>
<body>
<div id="__sv2_root"></div>
${needsThree && safeThree ? `<script>${safeThree}</script>` : ''}
<script>
(function () {
  var NONCE = ${JSON.stringify(nonce)};
  var root = document.getElementById('__sv2_root');
  var handlers = {};
  var currentView = ${safeViewJson};
  var lastHeight = 0;

  function post(type, payload) {
    try {
      parent.postMessage({ __sv2: 1, nonce: NONCE, type: type, payload: payload }, '*');
    } catch (e) {}
  }

  function reportHeight() {
    var h = Math.max(root.scrollHeight || 0, document.body.scrollHeight || 0);
    if (h > 0 && Math.abs(h - lastHeight) > 2) {
      lastHeight = h;
      post('resize', { height: Math.min(960, h) });
    }
  }

  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(reportHeight).observe(root);
  }

  function emitEvent(type, ev) {
    var list = handlers[type];
    if (!list) return;
    for (var i = 0; i < list.length; i++) {
      try { list[i](ev); } catch (err) { post('error', { message: String(err) }); }
    }
  }

  function closestAction(el) {
    var cur = el;
    while (cur && cur !== root && cur.nodeType === 1) {
      if (cur.dataset && cur.dataset.action) return cur;
      cur = cur.parentElement;
    }
    return null;
  }

  root.addEventListener('click', function (e) {
    var target = e.target;
    var actEl = closestAction(target);
    var data = {};
    if (actEl && actEl.dataset) {
      for (var k in actEl.dataset) data[k] = actEl.dataset[k];
    }
    emitEvent('click', {
      action: actEl ? actEl.dataset.action : null,
      data: data,
      id: target && target.id || '',
      name: target && target.name || '',
      value: target && target.value || '',
      checked: Boolean(target && target.checked),
      x: e.offsetX || 0,
      y: e.offsetY || 0,
      gameX: e.clientX || 0,
      gameY: e.clientY || 0,
    });
  });

  ['input', 'change'].forEach(function (t) {
    root.addEventListener(t, function (e) {
      var target = e.target;
      emitEvent(t, {
        id: target && target.id || '',
        name: target && target.name || '',
        value: target && target.value || '',
        checked: Boolean(target && target.checked),
      });
    });
  });

  ['pointerdown', 'pointermove', 'pointerup'].forEach(function (t) {
    root.addEventListener(t, function (e) {
      emitEvent(t, {
        x: e.offsetX || 0,
        y: e.offsetY || 0,
        gameX: e.clientX || 0,
        gameY: e.clientY || 0,
        cancelled: false,
      });
    });
  });

  window.addEventListener('keydown', function (e) { emitEvent('keydown', { key: e.key }); });
  window.addEventListener('keyup', function (e) { emitEvent('keyup', { key: e.key }); });

  var game = {
    data: ${safeDataJson},
    view: currentView,
    inputs: {},
    quality: 'high',
    reducedMotion: ${reducedMotion ? 'true' : 'false'},
    render: function (html, into) {
      if (into) {
        var el = document.getElementById(into);
        if (el) el.innerHTML = String(html || '');
      } else {
        root.innerHTML = String(html || '');
      }
      reportHeight();
    },
    on: function (type, fn) {
      if (typeof fn !== 'function') return;
      if (!handlers[type]) handlers[type] = [];
      handlers[type].push(fn);
    },
    setView: function (next) {
      if (!next || typeof next !== 'object') return;
      currentView = next;
      game.view = next;
      post('view', { view: next });
    },
    canvas: function (id) {
      var el = document.getElementById(id);
      if (!el) return Promise.resolve(null);
      if (typeof el.transferControlToOffscreen === 'function') {
        try { return Promise.resolve(el.transferControlToOffscreen()); } catch (e) {}
      }
      return Promise.resolve(el);
    },
    send: function (text) {
      var clean = String(text || '').trim().slice(0, 500);
      if (clean) post('send', { text: clean });
    },
    image: function () { return ''; },
    model: function () { return Promise.resolve(null); },
    play: function () {},
    stop: function () {},
  };

  var initHtml = ${safeHtmlJson};
  if (initHtml) game.render(initHtml);

  ${needsThree ? `
  if (typeof window.THREE === 'undefined') {
    root.innerHTML = '<div class="sv2-empty-three">Three.js runtime is not bundled inside Orbit\\'s offline sandbox yet. 2D mini-games and Story Phones run natively — or run this 3D widget on JanitorAI.</div>';
    reportHeight();
    return;
  }
  ` : ''}

  try {
    ${safeJs}
  } catch (err) {
    root.innerHTML = '<div class="sv2-empty-three">Script game error: ' + String(err) + '</div>';
  }
  setTimeout(reportHeight, 40);
})();
</script>
</body>
</html>`
}

export const OrbitScriptV2GameFrame = memo(function OrbitScriptV2GameFrame({
  messageId,
  game,
  busy,
  onSendText,
}: {
  messageId: string
  game: OrbitScriptV2Game
  busy?: boolean
  onSendText: (text: string) => void
}) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null)
  const [reloadSeq, setReloadSeq] = useState(0)
  const [height, setHeight] = useState(game.engine === 'three' ? 380 : 280)
  const [pendingSend, setPendingSend] = useState<string | null>(null)
  const [alwaysAllow, setAlwaysAllow] = useState(false)
  const [frameError, setFrameError] = useState<string | null>(null)
  const [threeCode, setThreeCode] = useState<string>(() => (game.engine === 'three' ? threeCached : ''))

  useEffect(() => {
    if (game.engine !== 'three' || threeCode) return
    let alive = true
    void loadThreeRuntime().then((txt) => {
      if (alive && txt) setThreeCode(txt)
    })
    return () => { alive = false }
  }, [game.engine, threeCode])

  const viewKey = `${messageId}:${game.name}`
  const nonce = useMemo(() => `${messageId}_${game.name}_${reloadSeq}`, [messageId, game.name, reloadSeq])
  const srcDoc = useMemo(
    () => (game.engine === 'three' && !threeCode ? '' : buildGameSrcDoc(game, nonce, loadGameView(viewKey), threeCode)),
    [game, nonce, viewKey, threeCode],
  )

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      const msg = e.data
      if (!msg || typeof msg !== 'object' || msg.__sv2 !== 1 || msg.nonce !== nonce) return
      if (e.source !== iframeRef.current?.contentWindow) return
      if (msg.type === 'resize') {
        const h = Number(msg.payload?.height)
        if (Number.isFinite(h) && h > 0) setHeight(Math.max(72, Math.min(620, Math.ceil(h) + 2)))
      } else if (msg.type === 'view' && msg.payload?.view) {
        saveGameView(viewKey, msg.payload.view)
      } else if (msg.type === 'error') {
        setFrameError(String(msg.payload?.message || 'Game error'))
      } else if (msg.type === 'send') {
        const text = String(msg.payload?.text || '').trim().slice(0, 500)
        if (!text) return
        if (isSendAllowed(game.name)) {
          onSendText(text)
        } else {
          setPendingSend(text)
        }
      }
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [nonce, viewKey, game.name, onSendText])

  return (
    <div className="sv2-game">
      <button
        type="button"
        className="sv2-game-reload"
        title={`Reload ${game.title || game.name}`}
        aria-label={`Reload ${game.title || game.name}`}
        onClick={() => {
          setFrameError(null)
          setPendingSend(null)
          setReloadSeq((n) => n + 1)
        }}
      >
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
          <path d="M3 3v5h5" />
        </svg>
      </button>
      {srcDoc ? (
        <iframe
          ref={iframeRef}
          key={`${nonce}_${threeCode ? '3d' : '2d'}`}
          className="sv2-game-iframe"
          title={game.title || game.name}
          sandbox="allow-scripts"
          srcDoc={srcDoc}
          style={{ height }}
        />
      ) : (
        <div className="sv2-game-loading mono">Loading Three.js…</div>
      )}
      {frameError && <div className="sv2-game-err mono">{frameError}</div>}
      {pendingSend && (
        <div className="sv2-send-confirm">
          <div className="sv2-send-meta mono">Send to chat</div>
          <div className="sv2-send-text">{renderInlineSegments(parseOrbitRpInline(pendingSend))}</div>
          <div className="sv2-send-actions">
            <label className="sv2-send-allow mono">
              <input
                type="checkbox"
                checked={alwaysAllow}
                onChange={(e) => setAlwaysAllow(e.target.checked)}
              />
              Always allow for {game.name}
            </label>
            <div className="row" style={{ gap: 6 }}>
              <button
                type="button"
                className="btn small quiet"
                onClick={() => setPendingSend(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn small"
                disabled={busy}
                onClick={() => {
                  const text = pendingSend
                  if (alwaysAllow) setSendAllowed(game.name, true)
                  setPendingSend(null)
                  onSendText(text)
                }}
              >
                Send
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
})
