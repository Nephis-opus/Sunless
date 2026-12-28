import DOMPurify from 'dompurify'
import { isAnimatedWebpBytes, isGifBytes, JANITOR_CDN_URL } from '../../../shared/orbit'

const SAFE_BIO_TAGS = [
  'div', 'span', 'p', 'br', 'hr',
  'strong', 'b', 'em', 'i', 'u', 's', 'del', 'mark', 'small', 'sub', 'sup',
  'code', 'pre', 'blockquote', 'q', 'cite', 'abbr',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'ul', 'ol', 'li', 'dl', 'dt', 'dd',
  'a', 'img', 'figure', 'figcaption',
  'details', 'summary',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td',
  'center', 'font',
]

const SAFE_BIO_ATTRS = [
  'style', 'class', 'id', 'title', 'align', 'dir', 'lang',
  'href', 'target', 'rel',
  'src', 'alt', 'width', 'height', 'loading',
  'open', 'colspan', 'rowspan', 'color', 'face', 'size',
]

const DANGEROUS_STYLE_RE = /(?:expression\s*\(|javascript\s*:|vbscript\s*:|-moz-binding\s*:|behavior\s*:)/i
let purifyHookInstalled = false

function sanitizeRenderedBioHtml(html: string): string {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return html
  }
  if (!purifyHookInstalled) {
    DOMPurify.addHook('afterSanitizeAttributes', (node) => {
      if (node.tagName === 'A') {
        const href = (node.getAttribute('href') || '').trim()
        if (!/^https?:\/\//i.test(href)) {
          node.removeAttribute('href')
        } else {
          node.setAttribute('target', '_blank')
          node.setAttribute('rel', 'noopener noreferrer')
        }
      }
      if (node.tagName === 'IMG') {
        const src = (node.getAttribute('src') || '').trim()
        const okSrc =
          /^https?:\/\//i.test(src) ||
          /^bio-asset:\/\//i.test(src) ||
          /^data:image\/(?:png|jpe?g|webp|gif|avif);base64,/i.test(src)
        if (!okSrc) node.removeAttribute('src')
        node.setAttribute('loading', 'lazy')
      }
      if (node.hasAttribute('style')) {
        const raw = node.getAttribute('style') || ''
        if (DANGEROUS_STYLE_RE.test(raw)) {
          node.setAttribute(
            'style',
            raw
              .replace(/expression\s*\(/gi, 'invalid(')
              .replace(/javascript\s*:/gi, 'invalid:')
              .replace(/vbscript\s*:/gi, 'invalid:')
              .replace(/-moz-binding\s*:/gi, 'invalid:')
              .replace(/behavior\s*:/gi, 'invalid:'),
          )
        }
      }
    })
    purifyHookInstalled = true
  }
  return DOMPurify.sanitize(html, {
    ALLOWED_TAGS: SAFE_BIO_TAGS,
    ALLOWED_ATTR: SAFE_BIO_ATTRS,
    FORBID_TAGS: [
      'script', 'style', 'iframe', 'object', 'embed', 'form', 'input',
      'button', 'textarea', 'select', 'option', 'link', 'meta', 'base',
      'svg', 'math', 'noscript', 'template', 'video', 'audio', 'source',
    ],
    FORBID_ATTR: ['srcdoc', 'formaction', 'xlink:href', 'action'],
    ALLOW_DATA_ATTR: false,
    ALLOW_UNKNOWN_PROTOCOLS: false,
  })
}

export const ORBIT_TAGS = [
  'All',
  'Original',
  'RPG',
  'Scenario',
  'Fantasy',
  'Sci-Fi',
  'Romance',
  'Angst',
  'Action',
  'Comedy',
  'Multiple',
  'Anime',
  'Male',
  'Female',
  'Non-binary',
] as const

export function sanitizeOrbitBio(raw?: string | null): string {
  if (!raw) return ''
  let s = String(raw)
  s = s.replace(/<style[\s\S]*?<\/style>/gi, '')
  s = s.replace(/<script[\s\S]*?<\/script>/gi, '')
  s = s.replace(/<iframe[\s\S]*?<\/iframe>/gi, '')
  s = s.replace(/<br\s*\/?>/gi, '\n')
  s = s.replace(/<\/(?:p|div|li|h[1-6]|tr)>/gi, '\n')
  s = s.replace(/<[^>]+>/g, '')
  s = s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
  return s.replace(/\n{3,}/g, '\n\n').trim()
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function resolveOrbitMediaUrl(url: string): string {
  const clean = url.trim()
  if (!clean) return ''
  if (/^https?:\/\//i.test(clean) || /^data:image\//i.test(clean)) return clean
  if (clean.startsWith('/media-approved/')) return `${JANITOR_CDN_URL}${clean}`
  if (clean.startsWith('media-approved/')) return `${JANITOR_CDN_URL}/${clean}`
  if (clean.startsWith('_')) return `${JANITOR_CDN_URL}/media-approved/${clean}`
  return clean
}

function sanitizeInlineStyle(raw: string): string {
  return String(raw ?? '')
    .replace(/expression\s*\(/gi, 'invalid(')
    .replace(/javascript\s*:/gi, 'invalid:')
    .replace(/vbscript\s*:/gi, 'invalid:')
    .replace(/-moz-binding\s*:/gi, 'invalid:')
    .replace(/behavior\s*:/gi, 'invalid:')
    .replace(/url\s*\([^)]*\)/gi, 'none')
    .replace(/[<>"]/g, '')
    .trim()
}

/**
 * Neutralizes CPU-heavy repeating SVG <feTurbulence> noise layers inside inline url(...)
 * tokens while preserving gradients, ritual circle SVGs, and multi-layer background indices.
 */
function stripHeavyNoiseSvgLayers(html: string): string {
  const lower = html.toLowerCase()
  if (!lower.includes('feturbulence')) return html
  let out = ''
  let i = 0
  while (i < html.length) {
    const idx = lower.indexOf('url(', i)
    if (idx === -1) {
      out += html.slice(i)
      break
    }
    out += html.slice(i, idx)
    let j = idx + 4
    while (j < html.length && /\s/.test(html[j])) j++
    let end = -1
    if (html[j] === "'" || html[j] === '"') {
      const q = html[j]
      let closeQ = j + 1
      while (closeQ < html.length) {
        if (html[closeQ] === q && html[closeQ - 1] !== '\\') {
          let after = closeQ + 1
          while (after < html.length && /\s/.test(html[after])) after++
          if (html[after] === ')') {
            end = after + 1
            break
          }
        }
        closeQ++
      }
    } else if (lower.startsWith('&quot;', j)) {
      const closeEnt = lower.indexOf('&quot;', j + 6)
      if (closeEnt !== -1) {
        let after = closeEnt + 6
        while (after < html.length && /\s/.test(html[after])) after++
        if (html[after] === ')') end = after + 1
      }
    } else {
      let depth = 1
      let k = j
      while (k < html.length && depth > 0) {
        if (html[k] === '(') depth++
        else if (html[k] === ')') depth--
        k++
      }
      if (depth === 0) end = k
    }
    if (end === -1) {
      out += html.slice(idx, idx + 4)
      i = idx + 4
      continue
    }
    const token = html.slice(idx, end)
    if (/data:image\/svg\+xml/i.test(token) && /feTurbulence/i.test(token)) {
      out += 'none'
    } else {
      out += token
    }
    i = end
  }
  return out
}

export function renderOrbitRichHtml(raw?: string | null): string {
  if (!raw) return ''
  let text = String(raw)
  text = text.replace(/\\"/g, '"').replace(/\\'/g, "'").replace(/\\r\\n/g, '\n').replace(/\\n/g, '\n')

  const tokens: string[] = []
  const saveToken = (content: string) => {
    const key = `\uE000OTOK${tokens.length}E\uE001`
    tokens.push(content)
    return key
  }

  // Strip unsafe tags, scripts, styles, iframes, SVG/MathML, and inline event handlers iteratively
  let prevText = ''
  for (let pass = 0; pass < 4 && prevText !== text; pass++) {
    prevText = text
    text = text
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/<style[\s\S]*?<\/style>/gi, '')
      .replace(/<iframe[\s\S]*?<\/iframe>/gi, '')
      .replace(/<object[\s\S]*?<\/object>/gi, '')
      .replace(/<embed[\s\S]*?<\/embed>/gi, '')
      .replace(/<form[\s\S]*?<\/form>/gi, '')
      .replace(/<svg[\s\S]*?<\/svg>/gi, '')
      .replace(/<math[\s\S]*?<\/math>/gi, '')
      .replace(/<link[^>]*>/gi, '')
      .replace(/<meta[^>]*>/gi, '')
      .replace(/\son\w+\s*=\s*["'][^"']*["']/gi, '')
      .replace(/\son\w+\s*=\s*[^>\s]+/gi, '')
      .replace(/javascript:/gi, '')
  }

  // Drop full-area SVG feTurbulence procedural noise layers that kill scroll framerate in Chromium
  text = stripHeavyNoiseSvgLayers(text)

  text = text.replace(/```[\w]*\n?([\s\S]*?)```/g, (_, code) => saveToken(`<pre class="orbit-rich-code"><code>${escapeHtml(code)}</code></pre>`))
  text = text.replace(/`([^`\n]+)`/g, (_, code) => saveToken(`<code>${escapeHtml(code)}</code>`))

  // Normalize HTML <img> tags safely (preserving sanitized inline style for borders/radius/sizing)
  text = text.replace(/<img\s+([^>]*?)>/gi, (_, attrs) => {
    const srcMatch = attrs.match(/\bsrc=(["'])([\s\S]*?)\1/i)
    const src = srcMatch ? resolveOrbitMediaUrl(srcMatch[2]) : ''
    if (!src) return ''
    const altMatch = attrs.match(/\balt=(["'])([\s\S]*?)\1/i)
    const alt = escapeHtml(altMatch ? altMatch[2] : '')
    const styleMatch = attrs.match(/\bstyle=(["'])([\s\S]*?)\1/i)
    const style = styleMatch ? sanitizeInlineStyle(styleMatch[2]) : ''
    const styleAttr = style ? ` style="${escapeHtml(style)}"` : ''
    return saveToken(`<img src="${escapeHtml(src)}" alt="${alt}"${styleAttr} loading="lazy" />`)
  })

  // Normalize HTML <a> tags safely (preserving sanitized inline style for styled CTA buttons)
  text = text.replace(/<a\s+([^>]*?)>([\s\S]*?)<\/a>/gi, (_, attrs, body) => {
    const hrefMatch = attrs.match(/\bhref=(["'])([\s\S]*?)\1/i)
    const cleanHref = hrefMatch ? String(hrefMatch[2] || '').trim() : ''
    if (!/^https?:\/\//i.test(cleanHref)) return body
    const styleMatch = attrs.match(/\bstyle=(["'])([\s\S]*?)\1/i)
    const style = styleMatch ? sanitizeInlineStyle(styleMatch[2]) : ''
    const styleAttr = style ? ` style="${escapeHtml(style)}"` : ''
    return saveToken(`<a href="${escapeHtml(cleanHref)}"${styleAttr} target="_blank" rel="noopener noreferrer">${body}</a>`)
  })

  const hasBlockHtml = /<(?:article|section|div|p|details|summary|table|ul|ol|h[1-6]|header|footer|aside|blockquote)\b/i.test(text)

  // Protect existing safe HTML tags while processing Markdown
  text = text.replace(/<[^>]+>/g, (tag) => saveToken(tag))

  // Markdown images & links
  text = text.replace(
    /!\[([^\]]*)\]\((https?:\/\/[^\s)]+|\/media-approved\/[^\s)]+|media-approved\/[^\s)]+|_[a-zA-Z0-9_-]+\.(?:webp|png|jpe?g|gif))\)/gi,
    (_, alt, url) => {
      const src = resolveOrbitMediaUrl(url)
      const cleanAlt = alt && alt !== 'image' ? escapeHtml(alt) : ''
      return saveToken(`<div class="orbit-rich-img-wrap"><img src="${escapeHtml(src)}" alt="${cleanAlt || 'Character visual'}" loading="lazy" /></div>`)
    },
  )

  text = text.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/gi, (_, label, url) =>
    saveToken(`<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${label}</a>`),
  )

  // Protect inline code spans before block/inline rules
  text = text.replace(/`([^`\n]+)`/g, (_, code) => saveToken(`<code>${escapeHtml(code)}</code>`))

  // Horizontal rules (---, ***, ___, or spaced variations) before emphasis rules
  const hrTokens = new Set<string>()
  text = text.replace(/^[ \t]*(?:(-[ \t]*){3,}|(\*[ \t]*){3,}|(_[ \t]*){3,})$/gm, () => {
    const tok = saveToken('<hr />')
    hrTokens.add(tok)
    return `\n\n${tok}\n\n`
  })

  // Markdown inline formatting
  text = text.replace(/\*\*\*(?=\S)(?:(?!\*\*\*|\n).)+?(?<=\S)\*\*\*/g, (m) => `<strong><em>${m.slice(3, -3)}</em></strong>`)
  text = text.replace(/\*\*(?:(?!\*\*|\n).)+?\*\*/g, (m) => `<strong>${m.slice(2, -2)}</strong>`)
  text = text.replace(/__(?=\S)(?:(?!__|\n).)+?(?<=\S)__/g, (m) => `<strong>${m.slice(2, -2)}</strong>`)
  text = text.replace(/\*(?=\S)[^\*\n]+?(?<=\S)\*/g, (m) => `<em>${m.slice(1, -1)}</em>`)
  text = text.replace(/(?<![\w])_(?=\S)[^_\n]+?(?<=\S)_(?![\w])/g, (m) => `<em>${m.slice(1, -1)}</em>`)
  text = text.replace(/~~(.+?)~~/g, '<del>$1</del>')
  text = text.replace(/\|\|([\s\S]+?)\|\|/g, '<span class="orbit-spoiler">$1</span>')

  // Headings & blockquotes
  text = text.replace(/^######\s+(.+)$/gm, '<h6>$1</h6>')
  text = text.replace(/^#####\s+(.+)$/gm, '<h5>$1</h5>')
  text = text.replace(/^####\s+(.+)$/gm, '<h4>$1</h4>')
  text = text.replace(/^###\s+(.+)$/gm, '<h3>$1</h3>')
  text = text.replace(/^##\s+(.+)$/gm, '<h2>$1</h2>')
  text = text.replace(/^#\s+(.+)$/gm, '<h1>$1</h1>')
  text = text.replace(/^>\s*(.+)$/gm, '<blockquote>$1</blockquote>')

  if (!hasBlockHtml) {
    text = text
      .split(/\n{2,}/)
      .map((para) => {
        const trimmed = para.trim()
        if (!trimmed) return ''
        if (hrTokens.has(trimmed)) return trimmed
        return `<p>${trimmed.replace(/\n/g, '<br />')}</p>`
      })
      .join('')
  }

  for (let pass = 0; pass < 6 && text.includes('\uE000OTOK'); pass++) {
    for (let i = tokens.length - 1; i >= 0; i--) {
      text = text.split(`\uE000OTOK${i}E\uE001`).join(tokens[i])
    }
  }

  const assembled = text.replace(/\uE000OTOK\d+E\uE001/g, '').trim()
  return sanitizeRenderedBioHtml(assembled)
}

export function buildStandaloneBioHtml(title: string, richHtml: string): string {
  const safeTitle = escapeHtml((title || 'Character Bio').trim() || 'Character Bio')
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${safeTitle} — Bio</title>
<style>
  *,*::before,*::after{box-sizing:border-box}
  html,body{margin:0;padding:0;background:#0a0a0b;color:#f4f4f5;font-family:system-ui,-apple-system,'Segoe UI',sans-serif;line-height:1.65}
  .bio-wrap{max-width:860px;margin:28px auto;padding:20px;border-radius:12px;background:#111113;border:1px solid rgba(255,255,255,.08)}
  .bio-wrap img{display:block;max-width:100%;height:auto}
  .bio-wrap a{color:inherit}
  @keyframes loading{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}
  @keyframes custom-light-off{0%{opacity:1}100%{opacity:0}}
  @keyframes custom-flicker{0%,19%,21%,23%,25%,54%,56%,100%{opacity:1}20%,24%,55%{opacity:.2}}
  @keyframes blink{0%,49%{opacity:1}50%,100%{opacity:0}}
  @keyframes stopgenerate{0%,100%{opacity:1}50%{opacity:.2}}
  @keyframes sonner-spin{0%{opacity:1}100%{opacity:.15}}
  @keyframes sonner-fade-in{0%{opacity:0;transform:scale(.8)}100%{opacity:1;transform:scale(1)}}
  @keyframes sonner-fade-out{0%{opacity:1;transform:scale(1)}100%{opacity:0;transform:scale(.8)}}
  @keyframes pulse{0%,100%{opacity:1}50%{opacity:.5}}
  @keyframes _pulse_ubrhm_65{0%,100%{opacity:1}50%{opacity:.5}}
  @keyframes _fadeIn_uv3v7_1{from{opacity:0}to{opacity:1}}
  @keyframes _iosShimmer_ajdre_1{0%{background-position:-200% 0}100%{background-position:200% 0}}
  @keyframes dot{0%,100%{opacity:.25;transform:translateY(0)}50%{opacity:1;transform:translateY(-2px)}}
  @keyframes jump{0%,100%{transform:translateY(0)}50%{transform:translateY(-6px)}}
  @keyframes shine{0%{background-position:-200% center}100%{background-position:200% center}}
  @keyframes glowing{0%,100%{opacity:.65}50%{opacity:1}}
  @keyframes glowinglogo{0%,100%{opacity:.7}50%{opacity:1}}
  @keyframes bdFlow{0%{background-position:0% 50%}100%{background-position:200% 50%}}
  @keyframes plus-shiny-username{0%{background-position:0% 50%}100%{background-position:200% 50%}}
  @keyframes stella-portrait-fade{from{opacity:0}to{opacity:1}}
  @keyframes warnFlicker{0%,18%,22%,62%,64%,70%,100%{opacity:1}20%,63%,68%{opacity:.35}}
  @keyframes warnLag{0%,92%,100%{transform:translateX(0)}93%{transform:translateX(-2px)}95%{transform:translateX(2px)}97%{transform:translateX(-1px)}}
  @keyframes warnSplit{0%,90%,100%{transform:translate(0,0);opacity:1}92%{transform:translate(2px,-1px);opacity:.75}94%{transform:translate(-2px,1px);opacity:.9}}
</style>
</head>
<body>
<div class="bio-wrap">
${richHtml}
</div>
</body>
</html>
`
}

export function compactCount(n?: number | null): string {
  const v = Number(n ?? 0)
  if (!Number.isFinite(v) || v <= 0) return '0'
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`
  if (v >= 1_000) return `${(v / 1_000).toFixed(1).replace(/\.0$/, '')}k`
  return String(Math.round(v))
}

export function formatOrbitDate(raw?: string | number | null): string {
  if (!raw) return ''
  const ms = typeof raw === 'number' ? raw : Date.parse(String(raw))
  if (!Number.isFinite(ms) || ms <= 0) return ''
  const diff = Math.max(0, Date.now() - ms)
  const mins = Math.floor(diff / 60_000)
  if (mins < 60) return `${Math.max(1, mins)}m`
  const hrs = Math.floor(mins / 60)
  if (hrs < 24) return `${hrs}h`
  const days = Math.floor(hrs / 24)
  if (days < 30) return `${days}d`
  return new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

function readFileAsDataUrl(file: File, label: string): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const fr = new FileReader()
    fr.onload = () => resolve(String(fr.result || ''))
    fr.onerror = () => reject(new Error(`Failed to read ${label}`))
    fr.readAsDataURL(file)
  })
}

function ensureUploadFilename(name: string, fallbackBase: string, ext: string): string {
  const base = (name || `${fallbackBase}.${ext}`).trim() || `${fallbackBase}.${ext}`
  return /\.[^/.]+$/.test(base) ? base.replace(/\.[^/.]+$/, `.${ext}`) : `${base}.${ext}`
}

export async function imageFileToUploadPayload(
  file: File,
  fallbackBase = 'upload',
): Promise<{ base64: string; filename: string; mimeType: string }> {
  const headerSlice = new Uint8Array(await file.slice(0, Math.min(file.size, 65_536)).arrayBuffer())
  const isGif = file.type.toLowerCase() === 'image/gif' || isGifBytes(headerSlice)
  const isAnimatedWebp = isAnimatedWebpBytes(headerSlice)
  if (isGif || isAnimatedWebp) {
    if (file.size > 10 * 1024 * 1024) {
      throw new Error('Animated image must be under 10 MB')
    }
    const ext = isGif ? 'gif' : 'webp'
    const mimeType = isGif ? 'image/gif' : 'image/webp'
    const dataUrl = await readFileAsDataUrl(file, isGif ? 'GIF' : 'animated WebP')
    return { base64: dataUrl, filename: ensureUploadFilename(file.name, fallbackBase, ext), mimeType }
  }

  const objectUrl = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = () => reject(new Error('Unsupported image format'))
      el.src = objectUrl
    })
    const maxDim = 1024
    const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round((img.width || 512) * scale))
    canvas.height = Math.max(1, Math.round((img.height || 512) * scale))
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Canvas unavailable')
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    const dataUrl = canvas.toDataURL('image/webp', 0.92)
    return {
      base64: dataUrl,
      filename: ensureUploadFilename(file.name, fallbackBase, 'webp'),
      mimeType: 'image/webp',
    }
  } finally {
    URL.revokeObjectURL(objectUrl)
  }
}
