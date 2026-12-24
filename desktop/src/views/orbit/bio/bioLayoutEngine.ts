import type { BioFillLayer, BioNode, BioPage } from '../../../../shared/orbit'
import { bioUid } from './bioTemplates'
import { applyTextCase } from './bioFonts'

/**
 * Computes Auto Layout child positions & container hug sizing for a frame with autoLayout.enabled.
 */
export function applyAutoLayout(nodes: BioNode[], frameId: string): BioNode[] {
  const frame = nodes.find((n) => n.id === frameId)
  if (!frame || !frame.autoLayout?.enabled) return nodes
  const al = frame.autoLayout
  const children = nodes.filter((n) => n.parentId === frameId && n.visible)
  if (children.length === 0) return nodes

  const isHoriz = al.direction === 'horizontal'
  const availW = Math.max(20, frame.w - al.padLeft - al.padRight)
  const availH = Math.max(20, frame.h - al.padTop - al.padBottom)

  // Compute fill sizing along primary axis
  const totalGap = al.gap * Math.max(0, children.length - 1)
  let fixedPrimary = 0
  let fillCount = 0
  for (const ch of children) {
    const primarySizing = isHoriz ? ch.layoutSizingH : ch.layoutSizingV
    if (primarySizing === 'fill') fillCount++
    else fixedPrimary += isHoriz ? ch.w : ch.h
  }
  const fillPrimarySize =
    fillCount > 0 ? Math.max(16, Math.round(((isHoriz ? availW : availH) - totalGap - fixedPrimary) / fillCount)) : 0

  const updates = new Map<string, Partial<BioNode>>()
  let cursor = isHoriz ? al.padLeft : al.padTop
  let maxCross = 0

  // First pass: calculate sizes
  const sizes = children.map((ch) => {
    let w = ch.w
    let h = ch.h
    if (isHoriz) {
      if (ch.layoutSizingH === 'fill') w = fillPrimarySize
      if (ch.layoutSizingV === 'fill') h = availH
    } else {
      if (ch.layoutSizingV === 'fill') h = fillPrimarySize
      if (ch.layoutSizingH === 'fill') w = availW
    }
    maxCross = Math.max(maxCross, isHoriz ? h : w)
    return { id: ch.id, w: Math.round(w), h: Math.round(h) }
  })

  const totalPrimary = sizes.reduce((acc, s) => acc + (isHoriz ? s.w : s.h), 0) + totalGap
  const innerPrimary = isHoriz ? availW : availH
  const innerCross = isHoriz ? availH : availW

  // Primary axis alignment offset
  let startOffset = isHoriz ? al.padLeft : al.padTop
  const primaryAlign = isHoriz ? al.alignX : al.alignY
  if (primaryAlign === 'center') startOffset += Math.round((innerPrimary - totalPrimary) / 2)
  else if (primaryAlign === 'end') startOffset += Math.round(innerPrimary - totalPrimary)

  cursor = startOffset
  const crossAlign = isHoriz ? al.alignY : al.alignX
  const crossPadStart = isHoriz ? al.padTop : al.padLeft

  for (const s of sizes) {
    const crossSize = isHoriz ? s.h : s.w
    let crossPos = crossPadStart
    if (crossAlign === 'center') crossPos += Math.round((innerCross - crossSize) / 2)
    else if (crossAlign === 'end') crossPos += Math.round(innerCross - crossSize)

    updates.set(s.id, {
      x: isHoriz ? Math.round(cursor) : Math.round(crossPos),
      y: isHoriz ? Math.round(crossPos) : Math.round(cursor),
      w: s.w,
      h: s.h,
    })
    cursor += (isHoriz ? s.w : s.h) + al.gap
  }

  // Hug sizing for the container itself
  const framePatch: Partial<BioNode> = {}
  if (frame.layoutSizingH === 'hug') {
    framePatch.w = Math.max(40, Math.round((isHoriz ? totalPrimary : maxCross) + al.padLeft + al.padRight))
  }
  if (frame.layoutSizingV === 'hug') {
    framePatch.h = Math.max(40, Math.round((isHoriz ? maxCross : totalPrimary) + al.padTop + al.padBottom))
  }
  if (Object.keys(framePatch).length > 0) updates.set(frameId, framePatch)

  return nodes.map((n) => {
    const patch = updates.get(n.id)
    return patch ? { ...n, ...patch } : n
  })
}

/**
 * Enforces Figma Horizontal & Vertical Constraints on children when their parent Frame/Group is resized.
 */
export function applyConstraintsOnResize(
  nodes: BioNode[],
  parentId: string,
  oldW: number,
  oldH: number,
  newW: number,
  newH: number,
): BioNode[] {
  const dw = newW - oldW
  const dh = newH - oldH
  if (dw === 0 && dh === 0) return nodes
  const parent = nodes.find((n) => n.id === parentId)
  if (parent?.autoLayout?.enabled) {
    return applyAutoLayout(nodes, parentId)
  }
  const scaleX = oldW > 0 ? newW / oldW : 1
  const scaleY = oldH > 0 ? newH / oldH : 1

  return nodes.map((n) => {
    if (n.parentId !== parentId) return n
    let { x, y, w, h } = n
    const ch = n.constraintH ?? 'left'
    const cv = n.constraintV ?? 'top'

    if (ch === 'right') x = Math.round(x + dw)
    else if (ch === 'left-right') w = Math.max(4, Math.round(w + dw))
    else if (ch === 'center') x = Math.round(x + dw / 2)
    else if (ch === 'scale') {
      x = Math.round(x * scaleX)
      w = Math.max(4, Math.round(w * scaleX))
    }

    if (cv === 'bottom') y = Math.round(y + dh)
    else if (cv === 'top-bottom') h = Math.max(4, Math.round(h + dh))
    else if (cv === 'center') y = Math.round(y + dh / 2)
    else if (cv === 'scale') {
      y = Math.round(y * scaleY)
      h = Math.max(4, Math.round(h * scaleY))
    }

    return { ...n, x, y, w, h }
  })
}

/**
 * Distribute 3+ selected nodes evenly horizontally or vertically.
 */
export function distributeNodes(nodes: BioNode[], selectedIds: string[], axis: 'h' | 'v'): BioNode[] {
  const selected = nodes.filter((n) => selectedIds.includes(n.id) && !n.locked)
  if (selected.length < 3) return nodes
  const sorted = [...selected].sort((a, b) => (axis === 'h' ? a.x - b.x : a.y - b.y))
  const first = sorted[0]
  const last = sorted[sorted.length - 1]
  const totalSpan = axis === 'h' ? last.x + last.w - first.x : last.y + last.h - first.y
  const sumSize = sorted.reduce((acc, n) => acc + (axis === 'h' ? n.w : n.h), 0)
  const gap = (totalSpan - sumSize) / (sorted.length - 1)

  const patches = new Map<string, Partial<BioNode>>()
  let cursor = axis === 'h' ? first.x : first.y
  for (const n of sorted) {
    patches.set(n.id, axis === 'h' ? { x: Math.round(cursor) } : { y: Math.round(cursor) })
    cursor += (axis === 'h' ? n.w : n.h) + gap
  }
  return nodes.map((n) => {
    const p = patches.get(n.id)
    return p ? { ...n, ...p } : n
  })
}

/**
 * Convert a BioNode primitive into an SVG path string in world coordinates (relative to origin ox, oy).
 */
export function nodeToSvgPathData(node: BioNode, wx: number, wy: number): string {
  const x = wx
  const y = wy
  const w = node.w
  const h = node.h
  if (node.type === 'ellipse') {
    const cx = x + w / 2
    const cy = y + h / 2
    const rx = w / 2
    const ry = h / 2
    return `M ${cx - rx} ${cy} A ${rx} ${ry} 0 1 0 ${cx + rx} ${cy} A ${rx} ${ry} 0 1 0 ${cx - rx} ${cy} Z`
  }
  if (node.type === 'polygon') {
    return `M ${x + w / 2} ${y} L ${x + w} ${y + h} L ${x} ${y + h} Z`
  }
  if (node.type === 'star') {
    const cx = x + w / 2
    const cy = y + h / 2
    const outerR = Math.min(w, h) / 2
    const innerR = outerR * 0.42
    const cmds: string[] = []
    for (let i = 0; i < 10; i++) {
      const r = i % 2 === 0 ? outerR : innerR
      const a = -Math.PI / 2 + (i * Math.PI) / 5
      cmds.push(`${i === 0 ? 'M' : 'L'} ${(cx + Math.cos(a) * r).toFixed(2)} ${(cy + Math.sin(a) * r).toFixed(2)}`)
    }
    cmds.push('Z')
    return cmds.join(' ')
  }
  if (node.type === 'path' && node.points && node.points.length >= 2) {
    const pts = node.points
    const cmds = [`M ${(x + pts[0].x * w).toFixed(2)} ${(y + pts[0].y * h).toFixed(2)}`]
    for (let i = 1; i < pts.length; i++) {
      const p0 = pts[i - 1]
      const p1 = pts[i]
      if (p0.outX !== undefined || p1.inX !== undefined) {
        const c1x = x + (p0.outX ?? p0.x) * w
        const c1y = y + (p0.outY ?? p0.y) * h
        const c2x = x + (p1.inX ?? p1.x) * w
        const c2y = y + (p1.inY ?? p1.y) * h
        cmds.push(`C ${c1x.toFixed(2)} ${c1y.toFixed(2)}, ${c2x.toFixed(2)} ${c2y.toFixed(2)}, ${(x + p1.x * w).toFixed(2)} ${(y + p1.y * h).toFixed(2)}`)
      } else {
        cmds.push(`L ${(x + p1.x * w).toFixed(2)} ${(y + p1.y * h).toFixed(2)}`)
      }
    }
    if (node.closedPath) cmds.push('Z')
    return cmds.join(' ')
  }
  // Default: rounded rectangle
  const r = Math.min(node.radius || 0, w / 2, h / 2)
  if (r <= 0) {
    return `M ${x} ${y} H ${x + w} V ${y + h} H ${x} Z`
  }
  return `M ${x + r} ${y} H ${x + w - r} Q ${x + w} ${y} ${x + w} ${y + r} V ${y + h - r} Q ${x + w} ${y + h} ${x + w - r} ${y + h} H ${x + r} Q ${x} ${y + h} ${x} ${y + h - r} V ${y + r} Q ${x} ${y} ${x + r} ${y} Z`
}

/**
 * Boolean Operation (Union / Subtract / Intersect / Exclude) on 2+ selected shapes.
 * Combines their vector paths into a single editable Path2D vector node with appropriate fillRule.
 */
export function computeBooleanNode(
  op: 'union' | 'subtract' | 'intersect' | 'exclude',
  selected: BioNode[],
  allNodes: BioNode[],
): BioNode | null {
  if (selected.length < 2) return null
  const getWorld = (n: BioNode) => {
    let x = n.x
    let y = n.y
    let curr = n.parentId
    let guard = 0
    while (curr && guard++ < 16) {
      const p = allNodes.find((item) => item.id === curr)
      if (!p) break
      x += p.x
      y += p.y
      curr = p.parentId
    }
    return { x, y }
  }

  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  const worldPos = selected.map((n) => {
    const pos = getWorld(n)
    minX = Math.min(minX, pos.x)
    minY = Math.min(minY, pos.y)
    maxX = Math.max(maxX, pos.x + n.w)
    maxY = Math.max(maxY, pos.y + n.h)
    return { node: n, ...pos }
  })

  if (op === 'intersect') {
    minX = Math.max(...worldPos.map((p) => p.x))
    minY = Math.max(...worldPos.map((p) => p.y))
    maxX = Math.min(...worldPos.map((p) => p.x + p.node.w))
    maxY = Math.min(...worldPos.map((p) => p.y + p.node.h))
    if (maxX <= minX || maxY <= minY) return null
  }

  const w = Math.max(2, Math.round(maxX - minX))
  const h = Math.max(2, Math.round(maxY - minY))
  const base = selected[0]
  const parent = base.parentId ? allNodes.find((n) => n.id === base.parentId) : null
  const parentPos = parent ? getWorld(parent) : { x: 0, y: 0 }

  let combinedD = ''
  if (op === 'intersect') {
    combinedD = `M 0 0 H ${w} V ${h} H 0 Z`
  } else {
    combinedD = worldPos
      .map((p) => nodeToSvgPathData(p.node, p.x - minX, p.y - minY))
      .join(' ')
  }

  const labels: Record<typeof op, string> = {
    union: 'Union',
    subtract: 'Subtract',
    intersect: 'Intersect',
    exclude: 'Exclude',
  }

  return {
    id: bioUid('path'),
    type: 'path',
    name: labels[op],
    parentId: base.parentId,
    x: Math.round(minX - parentPos.x),
    y: Math.round(minY - parentPos.y),
    w,
    h,
    opacity: base.opacity,
    blendMode: base.blendMode,
    radius: 0,
    visible: true,
    fill: base.fill,
    fillEnabled: base.fillEnabled,
    fillOpacity: base.fillOpacity,
    fills: base.fills ? base.fills.map((f) => ({ ...f })) : undefined,
    stroke: base.stroke,
    strokeEnabled: base.strokeEnabled,
    strokeWidth: base.strokeWidth,
    strokes: base.strokes ? base.strokes.map((s) => ({ ...s })) : undefined,
    shadow: base.shadow ? { ...base.shadow } : undefined,
    effects: base.effects ? base.effects.map((ef) => ({ ...ef })) : undefined,
    svgPath: combinedD,
    svgPathBounds: { x: 0, y: 0, w, h },
    fillRule: op === 'exclude' || op === 'subtract' ? 'evenodd' : 'nonzero',
    booleanOp: op,
  }
}

function escapeXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/**
 * Exports the current page or a specific frame/node as a standalone SVG string.
 */
export function exportBioPageToSvg(page: BioPage, targetNodeId?: string | null): string {
  const nodes = page.nodes.filter((n) => n.visible && n.type !== 'slice' && n.type !== 'comment')
  if (nodes.length === 0) return ''

  const getWorld = (n: BioNode) => {
    let x = n.x
    let y = n.y
    let curr = n.parentId
    let guard = 0
    while (curr && guard++ < 16) {
      const p = page.nodes.find((item) => item.id === curr)
      if (!p) break
      x += p.x
      y += p.y
      curr = p.parentId
    }
    return { x, y }
  }

  let scopeNodes = nodes
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity

  if (targetNodeId) {
    const target = page.nodes.find((n) => n.id === targetNodeId)
    if (target) {
      const ids = new Set<string>([target.id])
      let grew = true
      while (grew) {
        grew = false
        for (const n of nodes) {
          if (n.parentId && ids.has(n.parentId) && !ids.has(n.id)) {
            ids.add(n.id)
            grew = true
          }
        }
      }
      scopeNodes = nodes.filter((n) => ids.has(n.id))
      const wp = getWorld(target)
      minX = wp.x
      minY = wp.y
      maxX = wp.x + target.w
      maxY = wp.y + target.h
    }
  }

  if (!Number.isFinite(minX)) {
    for (const n of scopeNodes) {
      const wp = getWorld(n)
      minX = Math.min(minX, wp.x)
      minY = Math.min(minY, wp.y)
      maxX = Math.max(maxX, wp.x + n.w)
      maxY = Math.max(maxY, wp.y + n.h)
    }
  }

  const W = Math.max(1, Math.round(maxX - minX))
  const H = Math.max(1, Math.round(maxY - minY))
  const defs: string[] = []
  const body: string[] = []
  let defIdx = 0

  const resolveFillAttr = (node: BioNode): { fill: string; fillOp: number } => {
    const activeFill: BioFillLayer | undefined = node.fills?.find((f) => f.enabled)
    if (activeFill) {
      if (activeFill.type === 'linear' && activeFill.stops?.length) {
        const gid = `grad_${++defIdx}`
        const rad = ((activeFill.angle ?? 90) - 90) * (Math.PI / 180)
        const x1 = 50 - Math.cos(rad) * 50
        const y1 = 50 - Math.sin(rad) * 50
        const x2 = 50 + Math.cos(rad) * 50
        const y2 = 50 + Math.sin(rad) * 50
        const stopsXml = activeFill.stops
          .map((s) => `<stop offset="${Math.round(s.offset * 100)}%" stop-color="${s.color}" stop-opacity="${(s.opacity ?? 100) / 100}" />`)
          .join('')
        defs.push(`<linearGradient id="${gid}" x1="${x1.toFixed(1)}%" y1="${y1.toFixed(1)}%" x2="${x2.toFixed(1)}%" y2="${y2.toFixed(1)}%">${stopsXml}</linearGradient>`)
        return { fill: `url(#${gid})`, fillOp: activeFill.opacity / 100 }
      }
      if (activeFill.type === 'radial' && activeFill.stops?.length) {
        const gid = `grad_${++defIdx}`
        const stopsXml = activeFill.stops
          .map((s) => `<stop offset="${Math.round(s.offset * 100)}%" stop-color="${s.color}" stop-opacity="${(s.opacity ?? 100) / 100}" />`)
          .join('')
        defs.push(`<radialGradient id="${gid}" cx="50%" cy="50%" r="50%">${stopsXml}</radialGradient>`)
        return { fill: `url(#${gid})`, fillOp: activeFill.opacity / 100 }
      }
      return { fill: activeFill.color, fillOp: activeFill.opacity / 100 }
    }
    return {
      fill: node.fillEnabled ? node.fill : 'none',
      fillOp: (node.fillOpacity ?? 100) / 100,
    }
  }

  for (const n of scopeNodes) {
    if (n.type === 'group') continue
    const wp = getWorld(n)
    const x = wp.x - minX
    const y = wp.y - minY
    const op = Math.max(0, Math.min(1, n.opacity / 100))
    const { fill, fillOp } = resolveFillAttr(n)
    const stroke = n.strokeEnabled ? n.stroke : 'none'
    const sw = n.strokeEnabled ? n.strokeWidth : 0
    const transforms: string[] = []
    if (n.rotation) transforms.push(`rotate(${n.rotation} ${(x + n.w / 2).toFixed(1)} ${(y + n.h / 2).toFixed(1)})`)
    const tfAttr = transforms.length ? ` transform="${transforms.join(' ')}"` : ''

    if (n.type === 'image' && n.imageSrc) {
      body.push(`<image x="${x}" y="${y}" width="${n.w}" height="${n.h}" href="${escapeXml(n.imageSrc)}" preserveAspectRatio="${n.imageFit === 'contain' ? 'xMidYMid meet' : 'xMidYMid slice'}" opacity="${op}"${tfAttr} />`)
    } else if (n.type === 'text') {
      const fs = n.fontSize ?? 14
      const txt = applyTextCase(n.text ?? '', n.textCase)
      const lines = txt.split('\n')
      const lh = fs * (n.lineHeight ?? 1.4)
      const anchor = n.textAlign === 'center' ? 'middle' : n.textAlign === 'right' ? 'end' : 'start'
      const tx = n.textAlign === 'center' ? x + n.w / 2 : n.textAlign === 'right' ? x + n.w : x
      const tspans = lines
        .map((line, i) => `<tspan x="${tx}" dy="${i === 0 ? fs : lh}">${escapeXml(line)}</tspan>`)
        .join('')
      body.push(`<text x="${tx}" y="${y}" fill="${fill}" fill-opacity="${fillOp}" font-family="${escapeXml(n.fontFamily || 'Inter, sans-serif')}" font-size="${fs}" font-weight="${n.fontWeight ?? 400}" font-style="${n.fontStyle ?? 'normal'}" text-anchor="${anchor}" opacity="${op}"${tfAttr}>${tspans}</text>`)
    } else if (n.type === 'path' && n.svgPath) {
      const b = n.svgPathBounds
      let pathTf = tfAttr
      if (b && b.w > 0 && b.h > 0) {
        const sx = n.w / b.w
        const sy = n.h / b.h
        pathTf = ` transform="translate(${x.toFixed(2)} ${y.toFixed(2)}) scale(${sx.toFixed(4)} ${sy.toFixed(4)}) translate(${(-b.x).toFixed(2)} ${(-b.y).toFixed(2)})"`
      }
      body.push(`<path d="${escapeXml(n.svgPath)}" fill="${fill}" fill-opacity="${fillOp}" fill-rule="${n.fillRule ?? 'nonzero'}" stroke="${stroke}" stroke-width="${sw}" opacity="${op}"${pathTf} />`)
    } else if (n.type === 'ellipse') {
      body.push(`<ellipse cx="${x + n.w / 2}" cy="${y + n.h / 2}" rx="${n.w / 2}" ry="${n.h / 2}" fill="${fill}" fill-opacity="${fillOp}" stroke="${stroke}" stroke-width="${sw}" opacity="${op}"${tfAttr} />`)
    } else {
      body.push(`<rect x="${x}" y="${y}" width="${n.w}" height="${n.h}" rx="${n.radius || 0}" fill="${fill}" fill-opacity="${fillOp}" stroke="${stroke}" stroke-width="${sw}" opacity="${op}"${tfAttr} />`)
    }
  }

  return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">\n${defs.length ? `<defs>${defs.join('')}</defs>\n` : ''}${body.join('\n')}\n</svg>`
}
