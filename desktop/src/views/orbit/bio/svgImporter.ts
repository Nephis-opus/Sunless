import type { BioDropShadow, BioFillLayer, BioGradientStop, BioNode } from '../../../../shared/orbit'
import { bioUid } from './bioTemplates'
import { awaitGoogleFontsLoaded, normalizeFontFamily } from './bioFonts'

const NAMED_COLORS: Record<string, string> = {
  white: '#FFFFFF',
  black: '#000000',
  red: '#FF0000',
  blue: '#0000FF',
  green: '#008000',
  yellow: '#FFFF00',
  transparent: 'none',
}

let colorProbeCtx: CanvasRenderingContext2D | null = null

function normalizeSvgColor(raw?: string | null): string | null {
  const s = String(raw ?? '').trim()
  if (!s || s === 'none' || s === 'transparent') return null
  const lower = s.toLowerCase()
  if (NAMED_COLORS[lower]) return NAMED_COLORS[lower] === 'none' ? null : NAMED_COLORS[lower]
  if (/^#[0-9a-f]{6}$/i.test(s)) return s.toUpperCase()
  if (/^#[0-9a-f]{3}$/i.test(s)) {
    return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`.toUpperCase()
  }
  try {
    if (!colorProbeCtx) {
      const c = document.createElement('canvas')
      c.width = 1
      c.height = 1
      colorProbeCtx = c.getContext('2d')
    }
    if (colorProbeCtx) {
      colorProbeCtx.fillStyle = '#000000'
      colorProbeCtx.fillStyle = s
      const out = colorProbeCtx.fillStyle
      if (/^#[0-9a-f]{6}$/i.test(out)) return out.toUpperCase()
    }
  } catch {}
  return '#FFFFFF'
}

function extractUrlId(val?: string | null): string | null {
  if (!val) return null
  const m = val.match(/url\(\s*['"]?#([^'")\s]+)['"]?\s*\)/i)
  return m ? m[1] : null
}

function getHref(el: Element): string {
  return (
    el.getAttribute('href') ||
    el.getAttribute('xlink:href') ||
    el.getAttributeNS('http://www.w3.org/1999/xlink', 'href') ||
    ''
  )
}

function parseDropShadowFilter(filterEl: Element): BioDropShadow | undefined {
  const blurEl = filterEl.querySelector('feGaussianBlur')
  const offsetEl = filterEl.querySelector('feOffset')
  const blur = Number(blurEl?.getAttribute('stdDeviation')?.split(/[\s,]+/)[0] ?? 0) * 2
  const dx = Number(offsetEl?.getAttribute('dx') ?? 0) || 0
  const dy = Number(offsetEl?.getAttribute('dy') ?? 0) || 0
  if (!blur && !dx && !dy) return undefined

  let color = 'rgba(0,0,0,0.45)'
  const matrices = Array.from(filterEl.querySelectorAll('feColorMatrix'))
  for (const m of matrices) {
    const vals = (m.getAttribute('values') || '').trim().split(/[\s,]+/).map(Number)
    if (vals.length === 20 && vals.every(Number.isFinite)) {
      const r = Math.round(Math.max(0, Math.min(1, vals[4])) * 255)
      const g = Math.round(Math.max(0, Math.min(1, vals[9])) * 255)
      const b = Math.round(Math.max(0, Math.min(1, vals[14])) * 255)
      const a = Math.max(0.15, Math.min(1, vals[18] || 0.5))
      if (r + g + b > 0 || a > 0) {
        color = `rgba(${r},${g},${b},${a.toFixed(2)})`
      }
    }
  }
  return { enabled: true, type: 'drop-shadow', color, x: dx, y: dy, blur: Math.max(2, Math.round(blur)) }
}

export interface ParsedSvgImport {
  frame: BioNode
  nodes: BioNode[]
  width: number
  height: number
}

/**
 * Parses an SVG document into individual editable BioNodes (Frame, Rectangle, Image, Vector Path, Ellipse, Text)
 * matching FigCraft's editable SVG import behavior.
 */
export async function importSvgToBioNodes(
  svgText: string,
  baseName: string,
  origin: { x: number; y: number },
  saveEmbeddedImage: (dataUrl: string, name: string) => Promise<string>,
): Promise<ParsedSvgImport | null> {
  const parser = new DOMParser()
  let doc = parser.parseFromString(svgText, 'image/svg+xml')
  let svgEl: Element | null = doc.documentElement
  // Fallback to forgiving HTML5 SVG parser if strict XML parsing fails (e.g. unescaped '&' in Figma <text> layers)
  if (!svgEl || svgEl.tagName.toLowerCase() !== 'svg' || doc.querySelector('parsererror')) {
    const htmlDoc = parser.parseFromString(svgText, 'text/html')
    svgEl = htmlDoc.querySelector('svg')
  }
  if (!svgEl || svgEl.tagName.toLowerCase() !== 'svg') return null

  // Determine canvas dimensions from viewBox or width/height
  const vb = (svgEl.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number)
  let vbX = 0
  let vbY = 0
  let svgW = Number(svgEl.getAttribute('width')?.replace(/[^0-9.]/g, '')) || 0
  let svgH = Number(svgEl.getAttribute('height')?.replace(/[^0-9.]/g, '')) || 0
  if (vb.length === 4 && vb.every(Number.isFinite) && vb[2] > 0 && vb[3] > 0) {
    vbX = vb[0]
    vbY = vb[1]
    if (!svgW) svgW = vb[2]
    if (!svgH) svgH = vb[3]
  }
  if (!svgW) svgW = 800
  if (!svgH) svgH = 600

  // 1) Resolve <defs> embedded <image>, <pattern>, and <filter>
  const imageHrefById = new Map<string, string>()
  const defsImages = Array.from(svgEl.querySelectorAll('defs image, image[id]'))
  let imgCounter = 0
  for (const imgEl of defsImages) {
    const id = imgEl.getAttribute('id')
    const href = getHref(imgEl)
    if (!id || !href) continue
    if (href.startsWith('data:image/')) {
      const savedUrl = await saveEmbeddedImage(href, `${baseName}-img-${++imgCounter}`)
      imageHrefById.set(id, savedUrl || href)
    } else {
      imageHrefById.set(id, href)
    }
  }

  const patternImageById = new Map<string, string>()
  for (const patEl of Array.from(svgEl.querySelectorAll('defs pattern'))) {
    const pid = patEl.getAttribute('id')
    if (!pid) continue
    const useEl = patEl.querySelector('use')
    const directImg = patEl.querySelector('image')
    if (useEl) {
      const refId = getHref(useEl).replace(/^#/, '')
      const resolved = imageHrefById.get(refId)
      if (resolved) patternImageById.set(pid, resolved)
    } else if (directImg) {
      const href = getHref(directImg)
      if (href.startsWith('data:image/')) {
        const savedUrl = await saveEmbeddedImage(href, `${baseName}-pat-${++imgCounter}`)
        patternImageById.set(pid, savedUrl || href)
      } else if (href) {
        patternImageById.set(pid, href)
      }
    }
  }

  const filterShadowById = new Map<string, BioDropShadow>()
  for (const fltEl of Array.from(svgEl.querySelectorAll('defs filter'))) {
    const fid = fltEl.getAttribute('id')
    if (!fid) continue
    const sh = parseDropShadowFilter(fltEl)
    if (sh) filterShadowById.set(fid, sh)
  }

  const gradientById = new Map<string, BioFillLayer>()
  for (const gEl of Array.from(svgEl.querySelectorAll('defs linearGradient, defs radialGradient'))) {
    const gid = gEl.getAttribute('id')
    if (!gid) continue
    const isRadial = gEl.tagName.toLowerCase() === 'radialgradient'
    const stops: BioGradientStop[] = Array.from(gEl.querySelectorAll('stop')).map((st, idx, arr) => {
      const rawOff = st.getAttribute('offset') || ''
      let off = rawOff.endsWith('%') ? parseFloat(rawOff) / 100 : parseFloat(rawOff)
      if (!Number.isFinite(off)) off = arr.length > 1 ? idx / (arr.length - 1) : 0
      const stopColor =
        normalizeSvgColor(st.getAttribute('stop-color') || st.getAttribute('style')?.match(/stop-color:\s*([^;]+)/)?.[1]) || '#FFFFFF'
      const rawOp = st.getAttribute('stop-opacity') || st.getAttribute('style')?.match(/stop-opacity:\s*([^;]+)/)?.[1]
      const op = rawOp != null ? Math.round(Math.max(0, Math.min(1, parseFloat(rawOp) || 1)) * 100) : 100
      return { offset: Math.max(0, Math.min(1, off)), color: stopColor, opacity: op }
    })
    if (stops.length < 2) continue
    let angle = 90
    if (!isRadial) {
      const x1 = parseFloat(gEl.getAttribute('x1') || '0') || 0
      const y1 = parseFloat(gEl.getAttribute('y1') || '0') || 0
      const x2 = parseFloat(gEl.getAttribute('x2') || '100') || 100
      const y2 = parseFloat(gEl.getAttribute('y2') || '0') || 0
      angle = Math.round(((Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI + 90 + 360) % 360)
    }
    gradientById.set(gid, {
      id: bioUid('fill'),
      enabled: true,
      type: isRadial ? 'radial' : 'linear',
      color: stops[0].color,
      opacity: 100,
      angle,
      stops,
    })
  }

  // 1b) Preload any Google Fonts referenced by <text>/<tspan> BEFORE measuring getBBox() so text boxes match real font metrics
  const fontFamiliesToLoad: string[] = []
  for (const fontEl of Array.from(svgEl.querySelectorAll('[font-family], text, tspan, g'))) {
    const ffAttr = fontEl.getAttribute('font-family')
    if (ffAttr) fontFamiliesToLoad.push(ffAttr)
    const st = fontEl.getAttribute('style')
    const m = st?.match(/font-family\s*:\s*([^;]+)/i)
    if (m?.[1]) fontFamiliesToLoad.push(m[1])
  }
  if (fontFamiliesToLoad.length > 0) {
    await awaitGoogleFontsLoaded(fontFamiliesToLoad, 1800)
  }

  // 2) Mount offscreen live SVG so Chromium computes exact getBBox() for every path & group
  const host = document.createElement('div')
  host.style.cssText = 'position:fixed;left:-99999px;top:-99999px;width:0;height:0;overflow:hidden;visibility:hidden;pointer-events:none;'
  const liveSvg = document.importNode(svgEl, true) as unknown as SVGSVGElement
  liveSvg.setAttribute('width', String(svgW))
  liveSvg.setAttribute('height', String(svgH))
  host.appendChild(liveSvg)
  document.body.appendChild(host)

  const frame: BioNode = {
    id: bioUid('frame'),
    type: 'frame',
    name: baseName || 'Imported SVG',
    parentId: null,
    x: Math.round(origin.x),
    y: Math.round(origin.y),
    w: Math.round(svgW),
    h: Math.round(svgH),
    opacity: 100,
    radius: 0,
    visible: true,
    clipContent: true,
    showGrid: false,
    gridSize: 10,
    fill: '#000000',
    fillEnabled: false,
    fillOpacity: 100,
    stroke: '#3F3F46',
    strokeEnabled: false,
    strokeWidth: 1,
  }

  const out: BioNode[] = [frame]
  let rectIdx = 0
  let vecIdx = 0
  let imgIdx = 0
  let txtIdx = 0
  let ellIdx = 0

  const readAttrOrStyle = (el: Element, prop: string): string | null => {
    const inlineStyle = el.getAttribute('style')
    if (inlineStyle) {
      const m = inlineStyle.match(new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`, 'i'))
      if (m && m[1]?.trim()) return m[1].trim()
    }
    const attr = el.getAttribute(prop)
    return attr !== null && attr.trim() !== '' ? attr.trim() : null
  }

  const parseFontWeight = (raw?: string | null): number | undefined => {
    if (!raw) return undefined
    const s = raw.trim().toLowerCase()
    const num = Number(s)
    if (Number.isFinite(num) && num >= 100 && num <= 900) return Math.round(num / 100) * 100
    if (s === 'thin' || s === 'hairline') return 100
    if (s === 'extralight' || s === 'ultralight') return 200
    if (s === 'light') return 300
    if (s === 'normal' || s === 'regular') return 400
    if (s === 'medium') return 500
    if (s === 'semibold' || s === 'demibold') return 600
    if (s === 'bold') return 700
    if (s === 'extrabold' || s === 'ultrabold') return 800
    if (s === 'black' || s === 'heavy') return 900
    return undefined
  }

  type InheritedStyle = {
    fill?: string | null
    stroke?: string | null
    strokeWidth?: number
    opacity: number
    shadow?: BioDropShadow
    fontFamily?: string
    fontSize?: number
    fontWeight?: number
    fontStyle?: 'normal' | 'italic'
    letterSpacing?: number
    textAnchor?: string
    textDecoration?: string
  }

  const walk = async (el: Element, inherited: InheritedStyle) => {
    const tag = el.tagName.toLowerCase()
    if (tag === 'defs' || tag === 'clippath' || tag === 'mask' || tag === 'style' || tag === 'title' || tag === 'desc' || tag === 'metadata') {
      return
    }

    const ownOpacityRaw = readAttrOrStyle(el, 'opacity')
    const ownOpacity = ownOpacityRaw !== null ? Math.max(0, Math.min(1, Number(ownOpacityRaw) || 1)) : 1
    const effOpacity = inherited.opacity * ownOpacity
    const ownFilterId = extractUrlId(readAttrOrStyle(el, 'filter'))
    const effShadow = (ownFilterId ? filterShadowById.get(ownFilterId) : undefined) ?? inherited.shadow

    const rawFillAttr = readAttrOrStyle(el, 'fill')
    const rawStrokeAttr = readAttrOrStyle(el, 'stroke')
    const effFillRaw = rawFillAttr !== null ? rawFillAttr : inherited.fill
    const effStrokeRaw = rawStrokeAttr !== null ? rawStrokeAttr : inherited.stroke
    const rawStrokeW = readAttrOrStyle(el, 'stroke-width')
    const effStrokeW = rawStrokeW !== null ? Number(rawStrokeW.replace(/[^0-9.]/g, '')) || 1 : (inherited.strokeWidth ?? 1)
    const rawFillOp = readAttrOrStyle(el, 'fill-opacity')
    const fillOpAttr = rawFillOp !== null ? Math.round((Number(rawFillOp) || 1) * 100) : 100

    const ownFontFamily = readAttrOrStyle(el, 'font-family') ?? inherited.fontFamily
    const rawFontSize = readAttrOrStyle(el, 'font-size')
    const ownFontSize = rawFontSize ? Number(rawFontSize.replace(/[^0-9.]/g, '')) || inherited.fontSize : inherited.fontSize
    const ownFontWeight = parseFontWeight(readAttrOrStyle(el, 'font-weight')) ?? inherited.fontWeight
    const rawFontStyle = readAttrOrStyle(el, 'font-style')?.toLowerCase()
    const ownFontStyle: 'normal' | 'italic' | undefined =
      rawFontStyle === 'italic' || rawFontStyle === 'oblique'
        ? 'italic'
        : rawFontStyle === 'normal'
          ? 'normal'
          : inherited.fontStyle
    const rawLetterSpacing = readAttrOrStyle(el, 'letter-spacing')
    const ownLetterSpacing =
      rawLetterSpacing !== null && rawLetterSpacing !== 'normal'
        ? Number(rawLetterSpacing.replace(/[^0-9.-]/g, '')) || inherited.letterSpacing
        : inherited.letterSpacing
    const ownTextAnchor = readAttrOrStyle(el, 'text-anchor') ?? inherited.textAnchor
    const ownTextDeco = readAttrOrStyle(el, 'text-decoration') ?? inherited.textDecoration

    if (tag === 'g' || tag === 'svg' || tag === 'a' || tag === 'switch') {
      const nextInherited: InheritedStyle = {
        fill: effFillRaw,
        stroke: effStrokeRaw,
        strokeWidth: effStrokeW,
        opacity: effOpacity,
        shadow: effShadow,
        fontFamily: ownFontFamily,
        fontSize: ownFontSize,
        fontWeight: ownFontWeight,
        fontStyle: ownFontStyle,
        letterSpacing: ownLetterSpacing,
        textAnchor: ownTextAnchor,
        textDecoration: ownTextDeco,
      }
      for (const child of Array.from(el.children)) {
        await walk(child, nextInherited)
      }
      return
    }

    // Measure exact geometry in SVG coordinates (accounting for ancestor/element transforms via CTM)
    let bbox: DOMRect | null = null
    let worldBBox: { x: number; y: number; w: number; h: number } | null = null
    try {
      const gfx = el as unknown as SVGGraphicsElement
      if (typeof gfx.getBBox === 'function') {
        bbox = gfx.getBBox()
        const rootCtm = liveSvg.getCTM()
        const elCtm = gfx.getCTM()
        if (bbox && rootCtm && elCtm) {
          const rel = rootCtm.inverse().multiply(elCtm)
          const pts = [
            { x: bbox.x, y: bbox.y },
            { x: bbox.x + bbox.width, y: bbox.y },
            { x: bbox.x + bbox.width, y: bbox.y + bbox.height },
            { x: bbox.x, y: bbox.y + bbox.height },
          ].map((p) => ({
            x: rel.a * p.x + rel.c * p.y + rel.e,
            y: rel.b * p.x + rel.d * p.y + rel.f,
          }))
          const xs = pts.map((p) => p.x)
          const ys = pts.map((p) => p.y)
          const minX = Math.min(...xs)
          const minY = Math.min(...ys)
          const maxX = Math.max(...xs)
          const maxY = Math.max(...ys)
          worldBBox = { x: minX, y: minY, w: maxX - minX, h: maxY - minY }
        }
      }
    } catch {}

    const urlId = extractUrlId(effFillRaw)
    const patternImgUrl = urlId ? patternImageById.get(urlId) : undefined
    const gradFill = urlId ? gradientById.get(urlId) : undefined
    const fillHex = patternImgUrl ? null : gradFill ? gradFill.color : normalizeSvgColor(effFillRaw)
    const fillsArr = gradFill ? [{ ...gradFill, id: bioUid('fill') }] : undefined
    const strokeHex = normalizeSvgColor(effStrokeRaw)

    if (tag === 'rect') {
      const x = (Number(el.getAttribute('x') ?? bbox?.x ?? 0) || 0) - vbX
      const y = (Number(el.getAttribute('y') ?? bbox?.y ?? 0) || 0) - vbY
      const w = Number(el.getAttribute('width') ?? bbox?.width ?? 0) || 0
      const h = Number(el.getAttribute('height') ?? bbox?.height ?? 0) || 0
      const rx = Number(el.getAttribute('rx') ?? el.getAttribute('ry') ?? 0) || 0
      if (w <= 0 || h <= 0) return

      if (patternImgUrl) {
        out.push({
          id: bioUid('image'),
          type: 'image',
          name: el.getAttribute('id') || `Image ${++imgIdx}`,
          parentId: frame.id,
          x: Math.round(x * 100) / 100,
          y: Math.round(y * 100) / 100,
          w: Math.round(w * 100) / 100,
          h: Math.round(h * 100) / 100,
          opacity: Math.round(effOpacity * 100),
          radius: Math.round(rx),
          visible: true,
          fill: '#18181B',
          fillEnabled: false,
          fillOpacity: 100,
          stroke: strokeHex || '#3F3F46',
          strokeEnabled: Boolean(strokeHex),
          strokeWidth: effStrokeW,
          shadow: effShadow,
          imageSrc: patternImgUrl,
          imageFit: 'cover',
        })
        return
      }

      out.push({
        id: bioUid('rect'),
        type: 'rect',
        name: el.getAttribute('id') || `Rectangle${rectIdx++ > 0 ? ` ${rectIdx}` : ''}`,
        parentId: frame.id,
        x: Math.round(((worldBBox ? worldBBox.x : x + vbX) - vbX) * 100) / 100,
        y: Math.round(((worldBBox ? worldBBox.y : y + vbY) - vbY) * 100) / 100,
        w: Math.round((worldBBox ? worldBBox.w : w) * 100) / 100,
        h: Math.round((worldBBox ? worldBBox.h : h) * 100) / 100,
        opacity: Math.round(effOpacity * 100),
        radius: Math.round(rx),
        visible: true,
        fill: fillHex || '#FFFFFF',
        fillEnabled: Boolean(fillHex || fillsArr),
        fillOpacity: fillOpAttr,
        fills: fillsArr,
        stroke: strokeHex || '#3F3F46',
        strokeEnabled: Boolean(strokeHex),
        strokeWidth: effStrokeW,
        shadow: effShadow,
      })
      return
    }

    if (tag === 'image') {
      const href = getHref(el)
      if (!href) return
      const savedUrl = href.startsWith('data:image/')
        ? await saveEmbeddedImage(href, `${baseName}-img-${++imgCounter}`)
        : href
      const x = (Number(el.getAttribute('x') ?? bbox?.x ?? 0) || 0) - vbX
      const y = (Number(el.getAttribute('y') ?? bbox?.y ?? 0) || 0) - vbY
      const w = Number(el.getAttribute('width') ?? bbox?.width ?? 0) || 0
      const h = Number(el.getAttribute('height') ?? bbox?.height ?? 0) || 0
      if (w <= 0 || h <= 0) return
      out.push({
        id: bioUid('image'),
        type: 'image',
        name: el.getAttribute('id') || `Image ${++imgIdx}`,
        parentId: frame.id,
        x: Math.round(x * 100) / 100,
        y: Math.round(y * 100) / 100,
        w: Math.round(w * 100) / 100,
        h: Math.round(h * 100) / 100,
        opacity: Math.round(effOpacity * 100),
        radius: 0,
        visible: true,
        fill: '#18181B',
        fillEnabled: false,
        fillOpacity: 100,
        stroke: '#3F3F46',
        strokeEnabled: false,
        strokeWidth: 1,
        shadow: effShadow,
        imageSrc: savedUrl,
        imageFit: 'cover',
      })
      return
    }

    if (tag === 'circle' || tag === 'ellipse') {
      const cx = Number(el.getAttribute('cx') ?? 0) || 0
      const cy = Number(el.getAttribute('cy') ?? 0) || 0
      const rx = Number(el.getAttribute('r') ?? el.getAttribute('rx') ?? 0) || 0
      const ry = Number(el.getAttribute('r') ?? el.getAttribute('ry') ?? rx) || 0
      if (rx <= 0 || ry <= 0) return
      out.push({
        id: bioUid('ellipse'),
        type: 'ellipse',
        name: el.getAttribute('id') || `Ellipse ${++ellIdx}`,
        parentId: frame.id,
        x: Math.round((cx - rx - vbX) * 100) / 100,
        y: Math.round((cy - ry - vbY) * 100) / 100,
        w: Math.round(rx * 2 * 100) / 100,
        h: Math.round(ry * 2 * 100) / 100,
        opacity: Math.round(effOpacity * 100),
        radius: 999,
        visible: true,
        fill: fillHex || '#FFFFFF',
        fillEnabled: Boolean(fillHex),
        fillOpacity: fillOpAttr,
        stroke: strokeHex || '#3F3F46',
        strokeEnabled: Boolean(strokeHex),
        strokeWidth: effStrokeW,
        shadow: effShadow,
      })
      return
    }

    if (tag === 'path' || tag === 'polygon' || tag === 'polyline') {
      let d = el.getAttribute('d') || ''
      if (!d && (tag === 'polygon' || tag === 'polyline')) {
        const pts = (el.getAttribute('points') || '').trim().split(/[\s,]+/).map(Number)
        if (pts.length >= 4) {
          const segs: string[] = [`M${pts[0]} ${pts[1]}`]
          for (let i = 2; i + 1 < pts.length; i += 2) segs.push(`L${pts[i]} ${pts[i + 1]}`)
          if (tag === 'polygon') segs.push('Z')
          d = segs.join(' ')
        }
      }
      if (!d || !bbox || bbox.width <= 0 || bbox.height <= 0) return
      const fillRule = el.getAttribute('fill-rule') === 'evenodd' ? 'evenodd' : 'nonzero'
      out.push({
        id: bioUid('path'),
        type: 'path',
        name: el.getAttribute('id') || `Vector${vecIdx++ > 0 ? ` ${vecIdx}` : ''}`,
        parentId: frame.id,
        x: Math.round((bbox.x - vbX) * 100) / 100,
        y: Math.round((bbox.y - vbY) * 100) / 100,
        w: Math.round(bbox.width * 100) / 100,
        h: Math.round(bbox.height * 100) / 100,
        opacity: Math.round(effOpacity * 100),
        radius: 0,
        visible: true,
        fill: fillHex || '#FFFFFF',
        fillEnabled: Boolean(fillHex || fillsArr),
        fillOpacity: fillOpAttr,
        fills: fillsArr,
        stroke: strokeHex || '#3F3F46',
        strokeEnabled: Boolean(strokeHex),
        strokeWidth: effStrokeW,
        shadow: effShadow,
        svgPath: d,
        svgPathBounds: { x: bbox.x, y: bbox.y, w: bbox.width, h: bbox.height },
        fillRule,
      })
      return
    }

    if (tag === 'text') {
      const tspans = Array.from(el.querySelectorAll('tspan'))
      const firstSpan = tspans[0]
      const spanFillRaw = firstSpan ? readAttrOrStyle(firstSpan, 'fill') : null
      const spanFillHex = spanFillRaw ? normalizeSvgColor(spanFillRaw) : null
      const spanFontFamily = firstSpan ? readAttrOrStyle(firstSpan, 'font-family') : null
      const spanFontSizeRaw = firstSpan ? readAttrOrStyle(firstSpan, 'font-size') : null
      const spanFontSize = spanFontSizeRaw ? Number(spanFontSizeRaw.replace(/[^0-9.]/g, '')) || undefined : undefined
      const spanFontWeight = firstSpan ? parseFontWeight(readAttrOrStyle(firstSpan, 'font-weight')) : undefined
      const spanFontStyleRaw = firstSpan ? readAttrOrStyle(firstSpan, 'font-style')?.toLowerCase() : null
      const spanLetterSpacingRaw = firstSpan ? readAttrOrStyle(firstSpan, 'letter-spacing') : null
      const spanLetterSpacing =
        spanLetterSpacingRaw && spanLetterSpacingRaw !== 'normal'
          ? Number(spanLetterSpacingRaw.replace(/[^0-9.-]/g, '')) || undefined
          : undefined

      const box = worldBBox ?? (bbox ? { x: bbox.x, y: bbox.y, w: bbox.width, h: bbox.height } : null)
      const fs = spanFontSize ?? ownFontSize ?? 16
      const fw = spanFontWeight ?? ownFontWeight ?? 400
      const fStyle: 'normal' | 'italic' =
        spanFontStyleRaw === 'italic' || spanFontStyleRaw === 'oblique'
          ? 'italic'
          : (ownFontStyle ?? 'normal')
      const fontFamily = normalizeFontFamily(spanFontFamily || ownFontFamily || 'Inter, sans-serif')

      // Compute true lineHeight from the MINIMUM positive vertical delta across all <tspan> lines
      // (so a blank paragraph gap between tspan[0] and tspan[1] doesn't double the lineHeight!)
      const spanEntries = tspans.map((t) => ({
        el: t,
        text: (t.textContent || '').replace(/\r?\n/g, '').trimEnd(),
        x: Number(t.getAttribute('x')),
        y: Number(t.getAttribute('y')),
      }))
      const nonEmptySpans = spanEntries.filter((s) => s.text.trim().length > 0)

      let lineHeight = 1.25
      let minLineGap = fs * 1.25
      if (nonEmptySpans.length >= 2) {
        const deltas: number[] = []
        for (let k = 1; k < nonEmptySpans.length; k++) {
          const prevY = nonEmptySpans[k - 1].y
          const curY = nonEmptySpans[k].y
          if (Number.isFinite(prevY) && Number.isFinite(curY)) {
            const d = curY - prevY
            if (d > fs * 0.5) deltas.push(d)
          }
        }
        if (deltas.length > 0) {
          minLineGap = Math.min(...deltas)
          lineHeight = Math.round(Math.max(1.0, Math.min(2.0, minLineGap / fs)) * 100) / 100
        } else {
          const dy = Number(tspans[1]?.getAttribute('dy')?.replace(/[^0-9.]/g, ''))
          if (Number.isFinite(dy) && dy > 0 && fs > 0) {
            minLineGap = dy
            lineHeight = Math.round(Math.max(1.0, Math.min(2.0, dy / fs)) * 100) / 100
          }
        }
      }

      // Build text content, preserving paragraph gaps (when two consecutive non-empty tspans are separated by >1.65x line gap)
      let content = ''
      if (nonEmptySpans.length > 1) {
        const linesOut: string[] = []
        for (let k = 0; k < nonEmptySpans.length; k++) {
          if (k > 0) {
            const prevY = nonEmptySpans[k - 1].y
            const curY = nonEmptySpans[k].y
            if (Number.isFinite(prevY) && Number.isFinite(curY) && curY - prevY > minLineGap * 1.65) {
              const blankCount = Math.max(1, Math.round((curY - prevY) / minLineGap) - 1)
              for (let b = 0; b < Math.min(3, blankCount); b++) linesOut.push('')
            }
          }
          linesOut.push(nonEmptySpans[k].text)
        }
        content = linesOut.join('\n')
      } else if (nonEmptySpans.length === 1) {
        content = nonEmptySpans[0].text.trim()
      } else {
        content = (el.textContent || '').replace(/\r/g, '').trim()
      }
      if (!content.trim()) return

      const rawX = (box ? box.x : (Number(firstSpan?.getAttribute('x') ?? el.getAttribute('x') ?? 0) || 0)) - vbX
      const rawY = (box ? box.y : (Number(firstSpan?.getAttribute('y') ?? el.getAttribute('y') ?? 0) || 0) - fs) - vbY
      const rawW = Math.max(40, box?.w ?? content.length * fs * 0.58)
      const rawH = Math.max(18, box?.h ?? fs * lineHeight)

      // Detect alignment:
      // 1) Explicit text-anchor
      // 2) For multi-line <tspan>s: identical X -> left; varying X -> check right-edge alignment vs center
      // 3) For single-line text: centered in frame -> center, else left
      const anchor = (ownTextAnchor || '').toLowerCase()
      let textAlign: 'left' | 'center' | 'right' =
        anchor === 'middle' ? 'center' : anchor === 'end' ? 'right' : 'left'
      if (!anchor) {
        const validXs = nonEmptySpans.map((s) => s.x).filter((v) => Number.isFinite(v))
        if (validXs.length >= 2) {
          const xSpread = Math.max(...validXs) - Math.min(...validXs)
          if (xSpread <= 4) {
            textAlign = 'left'
          } else {
            textAlign = 'center'
          }
        } else {
          const centeredInFrame = Math.abs(rawX + rawW / 2 - svgW / 2) <= Math.max(24, svgW * 0.08)
          if (centeredInFrame) textAlign = 'center'
        }
      }

      // Add horizontal headroom so slight SVG vs Canvas2D kerning differences never cause unintended double-wrapping,
      // shifting X to keep centered/right-aligned text locked to the exact same visual center/edge.
      const widthPad = Math.ceil(fs * 0.8)
      const w = rawW + widthPad
      const x =
        textAlign === 'center' ? rawX - widthPad / 2 : textAlign === 'right' ? rawX - widthPad : rawX
      const y = rawY
      const h = rawH

      const decoRaw = (ownTextDeco || '').toLowerCase()
      const textDecoration: 'none' | 'underline' | 'line-through' = decoRaw.includes('underline')
        ? 'underline'
        : decoRaw.includes('line-through')
          ? 'line-through'
          : 'none'

      // Per SVG spec, omitted `fill` defaults to black; only explicit `fill="none"` disables fill
      const explicitNoneFill = (spanFillRaw ?? effFillRaw)?.toLowerCase() === 'none'
      const resolvedFill = spanFillHex || fillHex || (explicitNoneFill ? '#FFFFFF' : '#000000')

      out.push({
        id: bioUid('text'),
        type: 'text',
        name: el.getAttribute('id') || content.slice(0, 28) || `Text ${++txtIdx}`,
        parentId: frame.id,
        x: Math.round(x * 100) / 100,
        y: Math.round(y * 100) / 100,
        w: Math.round(w * 100) / 100,
        h: Math.round(h * 100) / 100,
        opacity: Math.round(effOpacity * 100),
        radius: 0,
        visible: true,
        fill: resolvedFill,
        fillEnabled: !explicitNoneFill || Boolean(fillsArr),
        fillOpacity: fillOpAttr,
        fills: fillsArr,
        stroke: strokeHex || '#3F3F46',
        strokeEnabled: Boolean(strokeHex),
        strokeWidth: effStrokeW,
        shadow: effShadow,
        text: content,
        fontFamily,
        fontSize: fs,
        fontWeight: fw,
        fontStyle: fStyle,
        lineHeight,
        letterSpacing: spanLetterSpacing ?? ownLetterSpacing ?? 0,
        textAlign,
        textDecoration,
      })
    }
  }

  try {
    await walk(liveSvg, { opacity: 1 })
  } finally {
    host.remove()
  }

  return {
    frame,
    nodes: out,
    width: svgW,
    height: svgH,
  }
}
