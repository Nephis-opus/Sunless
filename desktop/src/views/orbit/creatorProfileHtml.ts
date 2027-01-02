import { JANITOR_CDN_URL, type OrbitCreator } from '../../../shared/orbit'

export interface ParsedCreatorProfile {
  css: string
  html: string
  isCustom: boolean
}

const BLOCKED_TAGS = new Set([
  'script',
  'iframe',
  'object',
  'embed',
  'form',
  'input',
  'textarea',
  'select',
  'button',
  'meta',
  'base',
  'link',
  'noscript',
  'style',
  'applet',
  'frame',
  'frameset',
])

function escapeHtml(s: string): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function escapeAttr(s: string): string {
  return escapeHtml(s)
}

function resolveMediaUrl(url: string): string {
  const clean = String(url ?? '').trim()
  if (!clean) return ''
  if (/^https?:\/\//i.test(clean)) return clean
  if (/^data:image\/(?:png|jpe?g|webp|gif|avif|svg\+xml);base64,/i.test(clean)) return clean
  if (clean.startsWith('/media-approved/') || clean.startsWith('/badges/')) return `${JANITOR_CDN_URL}${clean}`
  if (clean.startsWith('media-approved/') || clean.startsWith('badges/')) return `${JANITOR_CDN_URL}/${clean}`
  if (clean.startsWith('_')) return `${JANITOR_CDN_URL}/media-approved/${clean}`
  return ''
}

function sanitizeHref(url: string): string {
  const clean = String(url ?? '').trim()
  if (!clean) return ''
  if (clean.startsWith('#')) return clean
  if (/^https?:\/\//i.test(clean)) return clean
  if (/^mailto:/i.test(clean)) return clean
  if (clean.startsWith('/characters/') || clean.startsWith('/profiles/')) {
    return `https://janitorai.com${clean}`
  }
  return ''
}

function rewriteViewportUnits(css: string): string {
  // Lock vh/svh/dvh/lvh units to --orbit-vh (the parent's visible viewport height)
  // so auto-resizing the iframe never triggers a 100vh <-> ResizeObserver feedback loop.
  return css.replace(
    /\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|url\(\s*[^)]*\)|(-?\d+(?:\.\d+)?)(?:s|d|l)?vh\b/gi,
    (match, num?: string) => {
      if (num === undefined) return match
      const n = Number(num)
      if (!Number.isFinite(n)) return match
      if (n === 0) return '0px'
      if (n === 100) return 'var(--orbit-vh)'
      return `calc(var(--orbit-vh) * ${Number((n / 100).toFixed(4))})`
    },
  )
}

function sanitizeCss(raw: string): string {
  return rewriteViewportUnits(
    String(raw ?? '')
      // Prevent premature </style> breakouts
      .replace(/<\/style/gi, '<\\/style')
      // Strip legacy CSS JS execution vectors
      .replace(/expression\s*\(/gi, 'invalid(')
      .replace(/javascript\s*:/gi, 'invalid:')
      .replace(/vbscript\s*:/gi, 'invalid:')
      .replace(/-moz-binding\s*:/gi, 'invalid:')
      .replace(/behavior\s*:/gi, 'invalid:')
      // Allow our sandboxed script to drive :target deterministically (even in opaque sandbox iframes)
      .replace(/:target\b/g, ':is(:target,.orbit-css-target)'),
  )
}

export function hasCustomProfileHtml(bio?: string | null): boolean {
  if (!bio) return false
  const s = String(bio)
  if (/<style\b/i.test(s)) return true
  if (/<(?:div|section|nav|article|aside|header|footer|main|img|details|summary|table|figure)\b[^>]*>/i.test(s)) {
    return true
  }
  if (/style\s*=\s*["'][^"']+["']/i.test(s)) return true
  return false
}

export function parseCreatorProfileHtml(raw?: string | null): ParsedCreatorProfile {
  if (!raw || typeof window === 'undefined' || typeof DOMParser === 'undefined') {
    return { css: '', html: '', isCustom: false }
  }
  const source = String(raw)
  const isCustom = hasCustomProfileHtml(source)
  if (!isCustom) {
    return { css: '', html: '', isCustom: false }
  }

  const doc = new DOMParser().parseFromString(source, 'text/html')

  // Extract all <style> blocks (from both <head> and <body> in case DOMParser hoisted them)
  const styleChunks: string[] = []
  doc.querySelectorAll('style').forEach((el) => {
    const txt = el.textContent || ''
    if (txt.trim()) styleChunks.push(sanitizeCss(txt))
    el.remove()
  })

  // Convert standalone Markdown thematic breaks (--- / ---- / ***) in text nodes to <hr>,
  // matching JanitorAI's Markdown-in-HTML profile bio pipeline.
  const convertMarkdownHrs = (root: Element | DocumentFragment) => {
    const nodes = Array.from(root.childNodes)
    for (const node of nodes) {
      if (node.nodeType === Node.TEXT_NODE) {
        const val = node.nodeValue || ''
        if (/(?:^|\r?\n)[ \t]*(?:-{3,}|\*{3,}|_{3,})[ \t]*(?=\r?\n|$)/.test(val)) {
          const frag = doc.createDocumentFragment()
          const lines = val.split(/\r?\n/)
          let buf: string[] = []
          const flushBuf = () => {
            if (!buf.length) return
            frag.appendChild(doc.createTextNode(buf.join('\n')))
            buf = []
          }
          for (const line of lines) {
            if (/^[ \t]*(?:-{3,}|\*{3,}|_{3,})[ \t]*$/.test(line)) {
              flushBuf()
              frag.appendChild(doc.createElement('hr'))
            } else {
              buf.push(line)
            }
          }
          flushBuf()
          node.replaceWith(frag)
        }
        continue
      }
      if (node.nodeType === Node.ELEMENT_NODE) {
        const el = node as Element
        const tag = el.tagName.toLowerCase()
        if (tag !== 'pre' && tag !== 'code' && tag !== 'style' && tag !== 'script') {
          convertMarkdownHrs(el)
        }
      }
    }
  }
  convertMarkdownHrs(doc.body)

  // Sanitize every remaining element inside <body>
  const walk = (root: Element | DocumentFragment) => {
    const children = Array.from(root.childNodes)
    for (const node of children) {
      if (node.nodeType === Node.COMMENT_NODE) {
        node.remove()
        continue
      }
      if (node.nodeType !== Node.ELEMENT_NODE) continue
      const el = node as Element
      const tag = el.tagName.toLowerCase()
      if (BLOCKED_TAGS.has(tag)) {
        el.remove()
        continue
      }
      for (const attr of Array.from(el.attributes)) {
        const name = attr.name.toLowerCase()
        const val = attr.value
        if (name.startsWith('on') || name === 'srcdoc' || name === 'formaction') {
          el.removeAttribute(attr.name)
          continue
        }
        if (name === 'href' || name === 'xlink:href') {
          const safe = sanitizeHref(val)
          if (safe) el.setAttribute(attr.name, safe)
          else el.removeAttribute(attr.name)
          continue
        }
        if (name === 'src' || name === 'poster') {
          const safe = resolveMediaUrl(val)
          if (safe) el.setAttribute(attr.name, safe)
          else el.removeAttribute(attr.name)
          continue
        }
        if (name === 'srcset') {
          el.removeAttribute(attr.name)
          continue
        }
        if (name === 'style') {
          el.setAttribute('style', sanitizeCss(val))
          continue
        }
      }
      if (tag === 'a' && el.hasAttribute('href')) {
        const href = el.getAttribute('href') || ''
        if (!href.startsWith('#')) {
          el.setAttribute('rel', 'noopener noreferrer')
        }
      }
      walk(el)
    }
  }
  walk(doc.body)

  // Avoid double-wrapping when the creator bio already opens with .pp-uc-about-me
  const firstEl = doc.body.firstElementChild
  const alreadyWrapped =
    doc.body.children.length === 1 &&
    firstEl?.classList.contains('pp-uc-about-me') === true

  const innerHtml = alreadyWrapped ? firstEl!.innerHTML : doc.body.innerHTML

  return {
    css: styleChunks.join('\n\n'),
    html: innerHtml,
    isCustom: styleChunks.length > 0 || innerHtml.trim().length > 0,
  }
}

function makeNonce(): string {
  try {
    const buf = new Uint8Array(16)
    crypto.getRandomValues(buf)
    return Array.from(buf, (b) => b.toString(16).padStart(2, '0')).join('')
  } catch {
    return `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`
  }
}

export function buildCreatorProfileSrcDoc({
  creator,
  following,
  blocked = false,
  parsed,
  viewportHeight = 720,
}: {
  creator: OrbitCreator
  following: boolean
  blocked?: boolean
  parsed: ParsedCreatorProfile
  viewportHeight?: number
}): string {
  const nonce = makeNonce()
  const safeVh = Math.max(360, Math.min(2400, Math.round(Number.isFinite(viewportHeight) ? viewportHeight : 720)))
  const displayName = creator.displayName || creator.username || 'Creator'
  const avatar = resolveMediaUrl(creator.avatar || '')
  const styleObj = (creator.style && typeof creator.style === 'object' ? creator.style : {}) as Record<string, any>
  const bgColor = typeof styleObj.background_color === 'string' && /^#[0-9a-f]{3,8}$/i.test(styleObj.background_color.trim())
    ? styleObj.background_color.trim()
    : '#000000'
  const bgImage = typeof styleObj.background_image === 'string' ? resolveMediaUrl(styleObj.background_image) : ''
  const bgOpacity = Number.isFinite(Number(styleObj.background_opacity))
    ? Math.max(0, Math.min(100, Number(styleObj.background_opacity))) / 100
    : 1
  const bgBlur = Number.isFinite(Number(styleObj.background_blur))
    ? Math.max(0, Math.min(40, Number(styleObj.background_blur)))
    : 0
  const customStyleCss = typeof styleObj.custom_style === 'string' ? sanitizeCss(styleObj.custom_style) : ''

  const rawBadges = Array.isArray(creator.badges) ? creator.badges : []
  const cleanBadges = rawBadges
    .map((b) => {
      if (typeof b === 'string') {
        const s = b.trim()
        if (!s || s === '[object Object]') return null
        return { name: s, image: '' }
      }
      if (!b || typeof b !== 'object') return null
      const name = String(b.name ?? '').trim()
      const desc = String(b.description ?? '').trim()
      const image = b.image ? resolveMediaUrl(String(b.image)) : ''
      if (!name && !image) return null
      return { name: name || desc, description: desc, image }
    })
    .filter((b): b is { name: string; description?: string; image: string } => Boolean(b))

  const badgesHtml = cleanBadges.length > 0
    ? `<div class="profile-badges"><div class="profile-badge-flex-outer">${cleanBadges
        .slice(0, 12)
        .map((b) => {
          const tip = escapeAttr([b.name, b.description].filter(Boolean).join(' — '))
          return b.image
            ? `<span class="profile-badge" title="${tip}"><img class="profile-badge-img" src="${escapeAttr(b.image)}" alt="${escapeAttr(b.name || 'Badge')}" /></span>`
            : `<span class="profile-badge" title="${tip}"><span class="profile-badge-label">${escapeHtml(b.name)}</span></span>`
        })
        .join('')}<span class="profile-badge-total-count">${cleanBadges.length} <span class="profile-badge-total-text">badge${cleanBadges.length === 1 ? '' : 's'}</span></span></div></div>`
    : ''

  const bgLayers = bgImage
    ? `<div class="profile-background-box-1" style="background-image:url('${escapeAttr(bgImage)}');opacity:${bgOpacity};filter:${bgBlur > 0 ? `blur(${bgBlur}px)` : 'none'}"></div>`
    : ''

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src https: http: data: blob:; font-src https: http: data:; style-src 'unsafe-inline' https: http:; script-src 'nonce-${nonce}'; connect-src 'none';" />
<title>${escapeHtml(displayName)}</title>
<style>
@layer orbit-base {
  :root { --orbit-vh: ${safeVh}px; }
  *, *::before, *::after { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    overflow-x: hidden;
    background: ${bgColor};
    color: #f1f0ea;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  }
  a { color: inherit; }
  img { max-width: 100%; }
  hr { border: 0; border-top: 1px solid rgba(255, 255, 255, 0.16); width: 100%; margin: 0; }
  .pp-page-background {
    position: relative;
    width: 100%;
    background: ${bgColor};
  }
  .profile-background-box-1 {
    position: fixed;
    inset: 0;
    z-index: 0;
    background-size: cover;
    background-position: center;
    pointer-events: none;
  }
  .profile-page-container {
    position: relative;
    z-index: 1;
    width: 100%;
    max-width: 1400px;
    margin: 0 auto;
    padding: 20px 20px 12px;
  }
  .pp-uc-background,
  .profile-info-wrapper-box {
    width: 100%;
    padding: 0;
    border: 0;
    border-radius: 0;
    background: transparent;
    box-shadow: none;
  }
  .profile-info-stack {
    position: relative;
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    grid-template-rows: auto auto auto;
    column-gap: 16px;
    row-gap: 6px;
    align-items: center;
    width: 100%;
  }
  .profile-info-hstack,
  .profile-info-stack-inner {
    display: contents;
  }
  .profile-info-stack-inner-flex {
    grid-column: 2;
    grid-row: 1;
    display: flex;
    flex-direction: row;
    align-items: center;
    gap: 10px;
    min-width: 0;
  }
  .pp-uc-avatar-container {
    grid-column: 1;
    grid-row: 1 / 3;
    flex: none;
    width: 80px;
    height: 80px;
    border-radius: 16px;
    overflow: hidden;
  }
  .pp-uc-avatar {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }
  .pp-uc-title {
    margin: 0;
    font-size: 28px;
    font-weight: 700;
    line-height: 1.15;
  }
  .profile-badges {
    display: inline-flex;
    align-items: center;
  }
  .profile-badge-flex-outer {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }
  .profile-badge {
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }
  .profile-badge-img {
    width: 22px;
    height: 22px;
    object-fit: contain;
    display: block;
  }
  .profile-badge-label {
    font-size: 11px;
    padding: 2px 6px;
    border-radius: 5px;
    background: rgba(255, 255, 255, 0.08);
    color: rgba(255, 255, 255, 0.8);
  }
  .profile-badge-total-count {
    font-size: 11.5px;
    color: rgba(255, 255, 255, 0.55);
  }
  .pp-uc-followers-count {
    grid-column: 2;
    grid-row: 2;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 13px;
    color: rgba(255, 255, 255, 0.72);
  }
  .profile-info-stack > div:last-child:not(.pp-uc-about-me) {
    grid-column: 3;
    grid-row: 1 / 3;
  }
  .profile-info-stack > div:last-child:not(.pp-uc-about-me) > div {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .pp-uc-follow-flex {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .pp-uc-follow-button {
    padding: 8px 16px;
    border-radius: 8px;
    border: 1px solid rgba(255, 255, 255, 0.16);
    background: ${following ? 'rgba(255,255,255,0.12)' : '#f1f0ea'};
    color: ${following ? '#f1f0ea' : '#0a0a0c'};
    font: 600 13px/1 inherit;
    cursor: pointer;
  }
  .pp-uc-options-menu {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    padding: 8px 14px;
    border-radius: 8px;
    border: 1px solid rgba(255, 255, 255, 0.14);
    background: rgba(255, 255, 255, 0.08);
    color: #f1f0ea;
    font: 500 13px/1 inherit;
    cursor: pointer;
  }
  .pp-uc-options-menu svg {
    width: 14px;
    height: 14px;
    display: block;
  }
  .orbit-options-pop {
    position: fixed;
    z-index: 2147483000;
    min-width: 180px;
    padding: 4px;
    border-radius: 10px;
    background: #1b1b1f;
    border: 1px solid rgba(255, 255, 255, 0.12);
    box-shadow: 0 12px 32px rgba(0, 0, 0, 0.6);
    display: none;
    flex-direction: column;
    gap: 2px;
  }
  .orbit-options-pop.open {
    display: flex;
  }
  .orbit-options-item {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    padding: 8px 10px;
    border: 0;
    border-radius: 7px;
    background: transparent;
    color: #f1f0ea;
    font: 500 13px/1.2 inherit;
    text-align: left;
    cursor: pointer;
  }
  .orbit-options-item:hover {
    background: rgba(255, 255, 255, 0.08);
  }
  .pp-uc-about-me {
    grid-column: 1 / -1;
    grid-row: 3;
    width: 100%;
  }
}
</style>
${customStyleCss ? `<style data-orbit-creator-style>\n${customStyleCss}\n</style>` : ''}
${parsed.css ? `<style data-orbit-creator-css>\n${parsed.css}\n</style>` : ''}
</head>
<body>
<div class="pp-page-background">
  ${bgLayers}
  <div class="profile-background-box-2"></div>
  <div class="profile-background-box-3"></div>
  <div class="profile-page-container" data-orbit-profile-root>
    <div class="pp-uc-background profile-info-wrapper-box">
      <div class="profile-info-stack">
        <div class="profile-info-hstack">
          <div class="pp-uc-avatar-container">
            ${avatar ? `<img class="pp-uc-avatar" src="${escapeAttr(avatar)}" alt="${escapeAttr(displayName)}" />` : ''}
          </div>
          <div class="profile-info-stack-inner">
            <div class="profile-info-stack-inner-flex">
              <h1 class="pp-uc-title">@${escapeHtml(displayName.replace(/^@+/, ''))}</h1>
              ${badgesHtml}
            </div>
            <div class="pp-uc-followers-count"><span>${Number(creator.followers || 0).toLocaleString()}</span> followers</div>
          </div>
        </div>
        <div class="pp-uc-about-me profile-about-me">
          ${parsed.html}
        </div>
        <div class="profile-info-actions">
          <div>
            <div class="pp-uc-follow-flex">
              <button type="button" class="Btn pp-uc-follow-button" data-orbit-follow>
                <span class="pp-uc-follow-text">${following ? 'Following' : 'Follow'}</span>
              </button>
            </div>
            <button type="button" class="pp-uc-options-menu" data-orbit-options aria-haspopup="menu" aria-expanded="false">
              <span>Options</span>
              <span aria-hidden="true"><svg viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="5" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="12" cy="19" r="2"/></svg></span>
            </button>
          </div>
        </div>
      </div>
    </div>
  </div>
</div>
<div class="orbit-options-pop" data-orbit-options-menu role="menu">
  <button type="button" class="orbit-options-item" role="menuitem" data-orbit-toggle-block>${blocked ? 'Unblock this creator' : 'Block this creator'}</button>
  <button type="button" class="orbit-options-item" role="menuitem" data-orbit-copy-link>Copy profile link</button>
  <button type="button" class="orbit-options-item" role="menuitem" data-orbit-open-external>Open on JanitorAI</button>
</div>
<script nonce="${nonce}">
(function () {
  var root = document.querySelector('[data-orbit-profile-root]');
  var followBtn = document.querySelector('[data-orbit-follow]');
  var followText = followBtn ? followBtn.querySelector('.pp-uc-follow-text') : null;
  var optionsBtn = document.querySelector('[data-orbit-options]');
  var optionsMenu = document.querySelector('[data-orbit-options-menu]');
  var blockBtn = document.querySelector('[data-orbit-toggle-block]');
  var copyBtn = document.querySelector('[data-orbit-copy-link]');
  var openExtBtn = document.querySelector('[data-orbit-open-external]');
  var lastReported = 0;

  function reportHeight() {
    if (!root) return;
    var rectH = root.getBoundingClientRect().height || 0;
    var scrollH = root.scrollHeight || 0;
    var bodyScrollH = document.body ? (document.body.scrollHeight || 0) : 0;
    var h = Math.max(240, Math.min(20000, Math.ceil(Math.max(rectH, scrollH, bodyScrollH))));
    if (Math.abs(h - lastReported) < 2) return;
    lastReported = h;
    window.parent.postMessage({ type: 'orbit:profile:height', height: h }, '*');
  }

  if (typeof ResizeObserver !== 'undefined') {
    var ro = new ResizeObserver(reportHeight);
    if (root) ro.observe(root);
    if (document.body) ro.observe(document.body);
  }
  function bindImageListeners() {
    var imgs = document.querySelectorAll('img');
    for (var i = 0; i < imgs.length; i++) {
      var img = imgs[i];
      if (img.dataset && img.dataset.orbitBoundH) continue;
      if (img.dataset) img.dataset.orbitBoundH = '1';
      if (!img.complete) {
        img.addEventListener('load', reportHeight, { once: true });
        img.addEventListener('error', reportHeight, { once: true });
      }
    }
  }
  bindImageListeners();
  if (typeof MutationObserver !== 'undefined' && root) {
    new MutationObserver(function () { bindImageListeners(); reportHeight(); }).observe(root, { childList: true, subtree: true });
  }
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(reportHeight).catch(function () {});
  }
  window.addEventListener('load', function () { bindImageListeners(); reportHeight(); });
  window.addEventListener('resize', reportHeight);
  setTimeout(reportHeight, 120);
  setTimeout(reportHeight, 500);
  setTimeout(reportHeight, 1200);
  setTimeout(reportHeight, 2500);

  if (followBtn) {
    followBtn.addEventListener('click', function () {
      window.parent.postMessage({ type: 'orbit:profile:toggle-follow' }, '*');
    });
  }

  function closeOptions() {
    if (optionsMenu) optionsMenu.classList.remove('open');
    if (optionsBtn) optionsBtn.setAttribute('aria-expanded', 'false');
  }
  if (optionsBtn && optionsMenu) {
    optionsBtn.addEventListener('click', function (ev) {
      ev.stopPropagation();
      var open = optionsMenu.classList.contains('open');
      if (open) { closeOptions(); return; }
      var r = optionsBtn.getBoundingClientRect();
      optionsMenu.style.top = Math.min(window.innerHeight - 130, r.bottom + 6) + 'px';
      optionsMenu.style.left = Math.max(8, Math.min(window.innerWidth - 196, r.left)) + 'px';
      optionsMenu.classList.add('open');
      optionsBtn.setAttribute('aria-expanded', 'true');
    });
    document.addEventListener('click', function (ev) {
      if (optionsMenu.classList.contains('open') && !optionsMenu.contains(ev.target) && !optionsBtn.contains(ev.target)) {
        closeOptions();
      }
    });
  }
  if (blockBtn) {
    blockBtn.addEventListener('click', function () {
      window.parent.postMessage({ type: 'orbit:profile:toggle-block' }, '*');
      closeOptions();
    });
  }
  if (copyBtn) {
    copyBtn.addEventListener('click', function () {
      window.parent.postMessage({ type: 'orbit:profile:copy-url', url: 'https://janitorai.com/profiles/${escapeAttr(creator.id)}' }, '*');
      closeOptions();
    });
  }
  if (openExtBtn) {
    openExtBtn.addEventListener('click', function () {
      window.parent.postMessage({ type: 'orbit:profile:open-url', url: 'https://janitorai.com/profiles/${escapeAttr(creator.id)}' }, '*');
      closeOptions();
    });
  }

  window.addEventListener('message', function (ev) {
    var d = ev && ev.data;
    if (!d || typeof d !== 'object') return;
    if (d.type === 'orbit:profile:set-following' && followText) {
      followText.textContent = d.following ? 'Following' : 'Follow';
      if (followBtn) followBtn.classList.toggle('is-following', Boolean(d.following));
    }
    if (d.type === 'orbit:profile:set-blocked' && blockBtn) {
      blockBtn.textContent = d.blocked ? 'Unblock this creator' : 'Block this creator';
    }
    if (d.type === 'orbit:profile:viewport' && typeof d.vh === 'number' && isFinite(d.vh)) {
      var nextVh = Math.max(360, Math.min(2400, Math.round(d.vh)));
      document.documentElement.style.setProperty('--orbit-vh', nextVh + 'px');
      setTimeout(reportHeight, 0);
    }
  });

  function setOrbitHashTarget(hash) {
    var id = String(hash || '').replace(/^#/, '');
    if (!id) {
      Array.prototype.slice.call(document.querySelectorAll('.orbit-css-target')).forEach(function (el) {
        el.classList.remove('orbit-css-target');
      });
      setTimeout(reportHeight, 60);
      return;
    }
    var targetEl = document.getElementById(id);
    if (!targetEl) return;
    Array.prototype.slice.call(document.querySelectorAll('.orbit-css-target')).forEach(function (el) {
      if (el !== targetEl) el.classList.remove('orbit-css-target');
    });
    targetEl.classList.add('orbit-css-target');
    try {
      if (window.location.hash !== '#' + id) {
        window.location.hash = '#' + id;
      }
    } catch (e) {}
    setTimeout(reportHeight, 60);
  }

  window.addEventListener('hashchange', function () {
    setOrbitHashTarget(window.location.hash);
  });

  document.addEventListener('click', function (ev) {
    var target = ev.target && ev.target.closest ? ev.target.closest('a[href]') : null;
    if (!target) return;
    var href = String(target.getAttribute('href') || '').trim();
    if (!href) return;
    if (href.charAt(0) === '#') {
      ev.preventDefault();
      setOrbitHashTarget(href);
      return;
    }
    var charMatch = href.match(new RegExp('janitorai\\\\.com/characters/([0-9a-f-]{8,36})', 'i'));
    if (charMatch) {
      ev.preventDefault();
      window.parent.postMessage({ type: 'orbit:profile:open-bot', botId: charMatch[1] }, '*');
      return;
    }
    var profMatch = href.match(new RegExp('janitorai\\\\.com/profiles/([0-9a-f-]{8,36})', 'i'));
    if (profMatch) {
      ev.preventDefault();
      window.parent.postMessage({ type: 'orbit:profile:open-creator', creatorId: profMatch[1] }, '*');
      return;
    }
    if (new RegExp('^https?://', 'i').test(href)) {
      ev.preventDefault();
      window.parent.postMessage({ type: 'orbit:profile:open-url', url: href }, '*');
    }
  });
})();
</script>
</body>
</html>`
}
