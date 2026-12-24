import { isAnimatedWebpBytes, isGifBytes, JANITOR_CDN_URL } from '../../../shared/orbit'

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

  // Strip unsafe tags, scripts, styles, iframes, and inline event handlers
  text = text
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<iframe[\s\S]*?<\/iframe>/gi, '')
    .replace(/<object[\s\S]*?<\/object>/gi, '')
    .replace(/<embed[\s\S]*?<\/embed>/gi, '')
    .replace(/<form[\s\S]*?<\/form>/gi, '')
    .replace(/<link[^>]*>/gi, '')
    .replace(/<meta[^>]*>/gi, '')
    .replace(/\son\w+\s*=\s*["'][^"']*["']/gi, '')
    .replace(/\son\w+\s*=\s*[^>\s]+/gi, '')
    .replace(/javascript:/gi, '')

  text = text.replace(/```[\w]*\n?([\s\S]*?)```/g, (_, code) => saveToken(`<pre class="orbit-rich-code"><code>${escapeHtml(code)}</code></pre>`))
  text = text.replace(/`([^`\n]+)`/g, (_, code) => saveToken(`<code>${escapeHtml(code)}</code>`))

  // Normalize HTML <img> tags safely
  text = text.replace(/<img\s+([^>]*?)>/gi, (_, attrs) => {
    const srcMatch = attrs.match(/src=["']([^"']+)["']/i)
    const src = srcMatch ? resolveOrbitMediaUrl(srcMatch[1]) : ''
    if (!src) return ''
    const altMatch = attrs.match(/alt=["']([^"']*)["']/i)
    const alt = escapeHtml(altMatch ? altMatch[1] : '')
    return saveToken(`<img src="${escapeHtml(src)}" alt="${alt}" loading="lazy" />`)
  })

  // Normalize HTML <a> tags safely
  text = text.replace(/<a\s+([^>]*?)href=["']([^"']+)["']([^>]*?)>([\s\S]*?)<\/a>/gi, (_, _before, href, _after, body) => {
    const cleanHref = String(href || '').trim()
    if (!/^https?:\/\//i.test(cleanHref)) return body
    return saveToken(`<a href="${escapeHtml(cleanHref)}" target="_blank" rel="noopener noreferrer">${body}</a>`)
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

  return text.replace(/\uE000OTOK\d+E\uE001/g, '').trim()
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
