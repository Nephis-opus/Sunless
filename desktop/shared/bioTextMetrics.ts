import type { BioNode } from './orbit'

export interface EstimatedVectorTextStyle {
  fontFamily: string
  fontSize: number
  fontWeight: number
  lineHeight: number
  textAlign: 'left' | 'center' | 'right'
  lineCount: number
}

/**
 * Parse an SVG path `d` string into per-subpath Y intervals [minY, maxY] so we can
 * accurately detect horizontal text lines, cap-height (fontSize), and line-height
 * on outlined SVG typography (e.g. Figma SVGs exported with "Outline text" enabled).
 */
function extractSubpathYIntervals(d: string): { minY: number; maxY: number }[] {
  const tokens = d.match(/[a-zA-Z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g)
  if (!tokens || tokens.length === 0) return []

  const intervals: { minY: number; maxY: number }[] = []
  let i = 0
  let cmd = ''
  let cx = 0
  let cy = 0
  let sx = 0
  let sy = 0
  let curMinY = Infinity
  let curMaxY = -Infinity

  const flushSubpath = () => {
    if (Number.isFinite(curMinY) && Number.isFinite(curMaxY) && curMaxY > curMinY) {
      intervals.push({ minY: curMinY, maxY: curMaxY })
    }
    curMinY = Infinity
    curMaxY = -Infinity
  }

  const touchY = (y: number) => {
    if (!Number.isFinite(y)) return
    if (y < curMinY) curMinY = y
    if (y > curMaxY) curMaxY = y
  }

  const nextNum = (): number => {
    if (i >= tokens.length) return NaN
    return Number(tokens[i++])
  }

  const isCmd = (t: string) => /^[a-zA-Z]$/.test(t)

  while (i < tokens.length) {
    if (isCmd(tokens[i])) {
      cmd = tokens[i++]
    } else if (!cmd) {
      i++
      continue
    }

    switch (cmd) {
      case 'M':
      case 'm': {
        flushSubpath()
        const x = nextNum()
        const y = nextNum()
        if (!Number.isFinite(x) || !Number.isFinite(y)) break
        cx = cmd === 'm' ? cx + x : x
        cy = cmd === 'm' ? cy + y : y
        sx = cx
        sy = cy
        touchY(cy)
        // Subsequent coordinate pairs after M/m are treated as implicit L/l
        cmd = cmd === 'm' ? 'l' : 'L'
        break
      }
      case 'L':
      case 'l':
      case 'T':
      case 't': {
        const x = nextNum()
        const y = nextNum()
        if (!Number.isFinite(x) || !Number.isFinite(y)) break
        cx = cmd === 'l' || cmd === 't' ? cx + x : x
        cy = cmd === 'l' || cmd === 't' ? cy + y : y
        touchY(cy)
        break
      }
      case 'H':
      case 'h': {
        const x = nextNum()
        if (!Number.isFinite(x)) break
        cx = cmd === 'h' ? cx + x : x
        touchY(cy)
        break
      }
      case 'V':
      case 'v': {
        const y = nextNum()
        if (!Number.isFinite(y)) break
        cy = cmd === 'v' ? cy + y : y
        touchY(cy)
        break
      }
      case 'C':
      case 'c': {
        nextNum() // x1
        const y1 = nextNum()
        nextNum() // x2
        const y2 = nextNum()
        const x = nextNum()
        const y = nextNum()
        if (!Number.isFinite(y)) break
        const rel = cmd === 'c'
        touchY(rel ? cy + y1 : y1)
        touchY(rel ? cy + y2 : y2)
        cx = rel ? cx + x : x
        cy = rel ? cy + y : y
        touchY(cy)
        break
      }
      case 'S':
      case 's':
      case 'Q':
      case 'q': {
        nextNum() // x1
        const y1 = nextNum()
        const x = nextNum()
        const y = nextNum()
        if (!Number.isFinite(y)) break
        const rel = cmd === 's' || cmd === 'q'
        touchY(rel ? cy + y1 : y1)
        cx = rel ? cx + x : x
        cy = rel ? cy + y : y
        touchY(cy)
        break
      }
      case 'A':
      case 'a': {
        nextNum() // rx
        nextNum() // ry
        nextNum() // x-axis-rotation
        nextNum() // large-arc-flag
        nextNum() // sweep-flag
        const x = nextNum()
        const y = nextNum()
        if (!Number.isFinite(y)) break
        cx = cmd === 'a' ? cx + x : x
        cy = cmd === 'a' ? cy + y : y
        touchY(cy)
        break
      }
      case 'Z':
      case 'z': {
        cx = sx
        cy = sy
        flushSubpath()
        cmd = ''
        break
      }
      default: {
        cmd = ''
        break
      }
    }
  }
  flushSubpath()
  return intervals
}

function median(values: number[]): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

/**
 * Find the best existing font family on the same frame (or page) so newly converted
 * outlined vectors inherit the template's typography instead of resetting to Inter.
 */
export function inferSiblingFontFamily(node: BioNode, allNodes: BioNode[]): string {
  if (node.fontFamily && node.fontFamily.trim()) return node.fontFamily.trim()
  const sameParentText = allNodes.find(
    (n) => n.id !== node.id && n.type === 'text' && n.parentId === node.parentId && n.fontFamily?.trim(),
  )
  if (sameParentText?.fontFamily) return sameParentText.fontFamily.trim()
  const anyPageText = allNodes.find((n) => n.id !== node.id && n.type === 'text' && n.fontFamily?.trim())
  if (anyPageText?.fontFamily) return anyPageText.fontFamily.trim()
  return 'Inter, sans-serif'
}

/**
 * Estimate typography metrics (fontFamily, fontSize, fontWeight, lineHeight, textAlign)
 * from an outlined SVG vector `<path>` node and its surrounding frame/siblings.
 */
export function estimateTextStyleFromVectorNode(node: BioNode, allNodes: BioNode[]): EstimatedVectorTextStyle {
  const fontFamily = inferSiblingFontFamily(node, allNodes)

  // Determine alignment relative to parent frame
  let textAlign: 'left' | 'center' | 'right' = 'center'
  const parent = node.parentId ? allNodes.find((n) => n.id === node.parentId) : null
  if (parent && parent.w > 0) {
    const centerOffset = Math.abs(node.x + node.w / 2 - parent.w / 2)
    const leftGap = node.x
    const rightGap = parent.w - (node.x + node.w)
    if (centerOffset <= Math.max(24, parent.w * 0.08)) {
      textAlign = 'center'
    } else if (rightGap < leftGap * 0.5 && rightGap < parent.w * 0.15) {
      textAlign = 'right'
    } else {
      textAlign = 'left'
    }
  }

  // Analyze glyph subpath Y-clusters to find exact line count, fontSize, and lineHeight
  let lineCount = 1
  let fontSize = Math.max(14, Math.min(120, Math.round(node.h * 0.78)))
  let lineHeight = 1.25

  if (node.svgPath) {
    const rawIntervals = extractSubpathYIntervals(node.svgPath)
    if (rawIntervals.length > 0) {
      const scaleY =
        node.svgPathBounds && node.svgPathBounds.h > 0 ? node.h / node.svgPathBounds.h : 1
      const scaled = rawIntervals
        .map((iv) => ({ minY: iv.minY * scaleY, maxY: iv.maxY * scaleY, h: (iv.maxY - iv.minY) * scaleY }))
        .filter((iv) => iv.h >= 2)
        .sort((a, b) => a.minY - b.minY)

      if (scaled.length > 0) {
        // Merge overlapping Y-intervals into horizontal text lines
        const lines: { minY: number; maxY: number }[] = []
        for (const iv of scaled) {
          const last = lines[lines.length - 1]
          if (!last || iv.minY > last.maxY + 2) {
            lines.push({ minY: iv.minY, maxY: iv.maxY })
          } else {
            if (iv.maxY > last.maxY) last.maxY = iv.maxY
          }
        }

        // Filter out tiny stray punctuation-only bands (e.g. standalone accent dots) if we have real lines
        const rawHeights = lines.map((l) => l.maxY - l.minY)
        const maxH = Math.max(...rawHeights)
        const realLines = lines.filter((l) => l.maxY - l.minY >= maxH * 0.35)
        const finalLines = realLines.length > 0 ? realLines : lines
        lineCount = finalLines.length

        const capHeight = median(finalLines.map((l) => l.maxY - l.minY))
        if (capHeight > 0) {
          // Typical cap+descender glyph height is ~0.78-0.88 of CSS font-size
          fontSize = Math.max(12, Math.min(140, Math.round(capHeight / 0.82)))
        }

        if (finalLines.length >= 2) {
          const gaps: number[] = []
          for (let k = 1; k < finalLines.length; k++) {
            const prevMid = (finalLines[k - 1].minY + finalLines[k - 1].maxY) / 2
            const curMid = (finalLines[k].minY + finalLines[k].maxY) / 2
            const gap = curMid - prevMid
            // Ignore big paragraph breaks (> 2.3x fontSize) when computing normal line-height
            if (gap > fontSize * 0.85 && gap < fontSize * 2.3) {
              gaps.push(gap)
            }
          }
          if (gaps.length > 0) {
            lineHeight = Math.round(Math.max(1.05, Math.min(2.0, median(gaps) / fontSize)) * 100) / 100
          }
        }
      }
    }
  } else if (node.h > 110) {
    // Fallback heuristic if no svgPath is present
    fontSize = Math.max(14, Math.min(56, Math.round(node.h * 0.16)))
  }

  const fontWeight = fontSize >= 28 || lineCount <= 2 ? 700 : 500
  return { fontFamily, fontSize, fontWeight, lineHeight, textAlign, lineCount }
}

export interface TextReplacementOverrides {
  fontFamily?: string
  fontSize?: number
  fontWeight?: number
  fontStyle?: 'normal' | 'italic'
  lineHeight?: number
  letterSpacing?: number
  textAlign?: 'left' | 'center' | 'right' | 'justify'
  name?: string
}

/**
 * Replace text on an existing `text` node OR convert an outlined SVG `path` node into
 * an editable `text` node IN-PLACE while preserving 100% of its visual styling:
 * fill, fills (gradients), fillOpacity, stroke, strokes, shadow, effects, opacity,
 * blendMode, rotation, bounds, and typography.
 */
export function replaceNodeTextPreservingStyle(
  node: BioNode,
  newText: string,
  allNodes: BioNode[],
  overrides?: TextReplacementOverrides,
): BioNode {
  if (node.type === 'text') {
    // Preserve every existing style & typography property; only apply explicit overrides
    const { richSpans: _staleSpans, ...rest } = node
    return {
      ...rest,
      text: newText,
      ...(overrides?.name ? { name: overrides.name } : {}),
      ...(overrides?.fontFamily ? { fontFamily: overrides.fontFamily } : {}),
      ...(typeof overrides?.fontSize === 'number' && overrides.fontSize > 0 ? { fontSize: overrides.fontSize } : {}),
      ...(typeof overrides?.fontWeight === 'number' && overrides.fontWeight > 0 ? { fontWeight: overrides.fontWeight } : {}),
      ...(overrides?.fontStyle ? { fontStyle: overrides.fontStyle } : {}),
      ...(typeof overrides?.lineHeight === 'number' && overrides.lineHeight > 0 ? { lineHeight: overrides.lineHeight } : {}),
      ...(typeof overrides?.letterSpacing === 'number' ? { letterSpacing: overrides.letterSpacing } : {}),
      ...(overrides?.textAlign ? { textAlign: overrides.textAlign } : {}),
    }
  }

  // Converting outlined vector (`path`) to live `text` in-place
  const est = estimateTextStyleFromVectorNode(node, allNodes)
  const {
    svgPath: _p,
    svgPathBounds: _b,
    fillRule: _fr,
    points: _pts,
    closedPath: _cp,
    booleanOp: _bo,
    ...rest
  } = node

  const trimmed = newText.trim()
  return {
    ...rest,
    type: 'text',
    name: overrides?.name || (trimmed ? trimmed.slice(0, 32) : node.name),
    text: newText,
    fontFamily: overrides?.fontFamily || est.fontFamily,
    fontSize:
      typeof overrides?.fontSize === 'number' && overrides.fontSize > 0 ? overrides.fontSize : est.fontSize,
    fontWeight:
      typeof overrides?.fontWeight === 'number' && overrides.fontWeight > 0 ? overrides.fontWeight : est.fontWeight,
    fontStyle: overrides?.fontStyle ?? node.fontStyle ?? 'normal',
    lineHeight:
      typeof overrides?.lineHeight === 'number' && overrides.lineHeight > 0 ? overrides.lineHeight : est.lineHeight,
    letterSpacing: typeof overrides?.letterSpacing === 'number' ? overrides.letterSpacing : (node.letterSpacing ?? 0),
    textAlign: overrides?.textAlign ?? est.textAlign,
    textAlignVertical: est.lineCount <= 2 ? 'middle' : 'top',
    textAutoResize: 'fixed',
    fillEnabled: node.fillEnabled || Boolean(node.fills?.length) || Boolean(node.fill),
  }
}
