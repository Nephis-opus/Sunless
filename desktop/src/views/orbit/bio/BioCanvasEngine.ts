import type { BioFillLayer, BioGuide, BioNode, BioNodeType, BioPage, BioStrokeLayer } from '../../../../shared/orbit'
import { bioUid } from './bioTemplates'
import { applyTextCase } from './bioFonts'
import { applyAutoLayout, applyConstraintsOnResize } from './bioLayoutEngine'

export type BioTool =
  | 'select'
  | 'hand'
  | 'scale'
  | 'frame'
  | 'section'
  | 'slice'
  | 'rect'
  | 'ellipse'
  | 'line'
  | 'arrow'
  | 'polygon'
  | 'star'
  | 'pen'
  | 'pencil'
  | 'text'
  | 'image'
  | 'comment'
  | 'eyedropper'

export interface BioEngineCallbacks {
  onSelectionChange: (selectedIds: string[]) => void
  onNodesCommit: (nodes: BioNode[], pushHistory?: boolean) => void
  onZoomChange: (zoom: number) => void
  onToolChange: (tool: BioTool) => void
  onEditText: (node: BioNode, screenRect: { x: number; y: number; w: number; h: number; zoom: number }) => void
  onRequestImage: (worldPos: { x: number; y: number; parentId: string | null }) => void
  onContextMenu?: (clientX: number, clientY: number, hitNodeId: string | null) => void
  onPickColor?: (hex: string) => void
  onGuidesChange?: (guides: BioGuide[]) => void
}

type HandleKind = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'radius' | 'rotate'

type SnapGuide = { axis: 'x' | 'y'; pos: number; from: number; to: number }

const ACCENT = '#E4E4E7'
const SNAP_COLOR = '#FF3B8B'
const DIST_COLOR = '#FF3B30'
const GUIDE_COLOR = '#00D1FF'
const RULER_SIZE = 20
const HANDLE_SIZE = 7
const SNAP_THRESHOLD_PX = 6

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '').trim()
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16)
    const g = parseInt(clean[1] + clean[1], 16)
    const b = parseInt(clean[2] + clean[2], 16)
    return `rgba(${r},${g},${b},${alpha})`
  }
  if (clean.length === 6) {
    const r = parseInt(clean.slice(0, 2), 16)
    const g = parseInt(clean.slice(2, 4), 16)
    const b = parseInt(clean.slice(4, 6), 16)
    return `rgba(${r},${g},${b},${alpha})`
  }
  return hex
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  corners?: [number, number, number, number],
) {
  const maxR = Math.min(w, h) / 2
  const tl = Math.max(0, Math.min(corners ? corners[0] : r, maxR))
  const tr = Math.max(0, Math.min(corners ? corners[1] : r, maxR))
  const br = Math.max(0, Math.min(corners ? corners[2] : r, maxR))
  const bl = Math.max(0, Math.min(corners ? corners[3] : r, maxR))
  ctx.beginPath()
  if (tl <= 0.1 && tr <= 0.1 && br <= 0.1 && bl <= 0.1) {
    ctx.rect(x, y, w, h)
    return
  }
  ctx.moveTo(x + tl, y)
  ctx.lineTo(x + w - tr, y)
  if (tr > 0) ctx.quadraticCurveTo(x + w, y, x + w, y + tr)
  ctx.lineTo(x + w, y + h - br)
  if (br > 0) ctx.quadraticCurveTo(x + w, y + h, x + w - br, y + h)
  ctx.lineTo(x + bl, y + h)
  if (bl > 0) ctx.quadraticCurveTo(x, y + h, x, y + h - bl)
  ctx.lineTo(x, y + tl)
  if (tl > 0) ctx.quadraticCurveTo(x, y, x + tl, y)
  ctx.closePath()
}

function wrapTextLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const paragraphs = text.split('\n')
  const out: string[] = []
  const safeMax = Math.max(16, maxWidth)
  for (const para of paragraphs) {
    if (!para) {
      out.push('')
      continue
    }
    const words = para.split(' ')
    let line = words[0] ?? ''
    for (let i = 1; i < words.length; i++) {
      const test = `${line} ${words[i]}`
      if (ctx.measureText(test).width <= safeMax) {
        line = test
      } else {
        out.push(line)
        line = words[i]
      }
    }
    out.push(line)
  }
  return out
}

export class BioCanvasEngine {
  private canvas: HTMLCanvasElement
  private ctx: CanvasRenderingContext2D
  private cb: BioEngineCallbacks
  private rafId = 0
  private dirty = true
  private dpr = Math.min(2, window.devicePixelRatio || 1)
  private width = 1
  private height = 1

  // Camera
  panX = 0
  panY = 0
  zoom = 1

  // State
  private page: BioPage = { id: 'empty', name: 'Page 1', bg: '#000000', bgOpacity: 100, nodes: [] }
  private selectedIds: string[] = []
  private hoveredId: string | null = null
  private tool: BioTool = 'select'
  private spaceDown = false
  private altDown = false
  private editingTextId: string | null = null
  private showRulers = false
  private vectorEditNodeId: string | null = null
  private selectedVertexIdx = -1
  private draggingVertex: { idx: number; kind: 'anchor' | 'in' | 'out' } | null = null
  private draggingGuideId: string | null = null
  private cursorScreen: { sx: number; sy: number } | null = null
  private eyedropperHex = '#FFFFFF'

  // Cached images & compiled Path2D vector paths
  private imageCache = new Map<string, HTMLImageElement>()
  private path2dCache = new Map<string, Path2D>()

  // Pointer interaction state (strictly imperative — zero React renders!)
  private mode: 'idle' | 'pan' | 'move' | 'resize' | 'rotate' | 'radius' | 'draw' | 'freehand' | 'marquee' | 'guide' | 'vertex' = 'idle'
  private freehandPoints: { x: number; y: number }[] = []
  private penPoints: { x: number; y: number }[] = []
  private penCursorWorld: { x: number; y: number } | null = null
  private startClientX = 0
  private startClientY = 0
  private startWorldX = 0
  private startWorldY = 0
  private startPanX = 0
  private startPanY = 0
  private activeHandle: HandleKind | null = null
  private dragInitialNodes = new Map<string, { x: number; y: number; w: number; h: number; radius: number; rotation: number }>()
  private multiResizeBox: { x: number; y: number; w: number; h: number } | null = null
  private rotateCenterWorld: { x: number; y: number } | null = null
  private rotateStartAngle = 0
  private draftNode: BioNode | null = null
  private marqueeRect: { x: number; y: number; w: number; h: number } | null = null
  private snapGuides: SnapGuide[] = []
  private didMutateDrag = false
  private ro: ResizeObserver

  constructor(canvas: HTMLCanvasElement, cb: BioEngineCallbacks) {
    this.canvas = canvas
    const ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: true })
    if (!ctx) throw new Error('Could not acquire 2D canvas context')
    this.ctx = ctx
    this.cb = cb

    this.resize()
    this.ro = new ResizeObserver(() => this.resize())
    if (canvas.parentElement) this.ro.observe(canvas.parentElement)

    canvas.addEventListener('pointerdown', this.onPointerDown)
    window.addEventListener('pointermove', this.onPointerMove)
    window.addEventListener('pointerup', this.onPointerUp)
    canvas.addEventListener('wheel', this.onWheel, { passive: false })
    canvas.addEventListener('dblclick', this.onDoubleClick)
    canvas.addEventListener('contextmenu', this.onContextMenu)
    window.addEventListener('keydown', this.onKeyDown)
    window.addEventListener('keyup', this.onKeyUp)

    this.invalidate()
  }

  destroy() {
    if (this.rafId) {
      cancelAnimationFrame(this.rafId)
      this.rafId = 0
    }
    this.ro.disconnect()
    this.canvas.removeEventListener('pointerdown', this.onPointerDown)
    window.removeEventListener('pointermove', this.onPointerMove)
    window.removeEventListener('pointerup', this.onPointerUp)
    this.canvas.removeEventListener('wheel', this.onWheel)
    this.canvas.removeEventListener('dblclick', this.onDoubleClick)
    this.canvas.removeEventListener('contextmenu', this.onContextMenu)
    window.removeEventListener('keydown', this.onKeyDown)
    window.removeEventListener('keyup', this.onKeyUp)
    this.imageCache.clear()
  }

  setShowRulers(show: boolean) {
    this.showRulers = show
    this.invalidate()
  }

  getShowRulers(): boolean {
    return this.showRulers
  }

  exitVectorEdit() {
    if (this.vectorEditNodeId) {
      this.vectorEditNodeId = null
      this.selectedVertexIdx = -1
      this.draggingVertex = null
      this.invalidate()
    }
  }

  isVectorEditing(): boolean {
    return Boolean(this.vectorEditNodeId)
  }

  private resize() {
    const parent = this.canvas.parentElement
    if (!parent) return
    const rect = parent.getBoundingClientRect()
    this.dpr = Math.min(2, window.devicePixelRatio || 1)
    this.width = Math.max(1, Math.floor(rect.width))
    this.height = Math.max(1, Math.floor(rect.height))
    this.canvas.width = Math.floor(this.width * this.dpr)
    this.canvas.height = Math.floor(this.height * this.dpr)
    this.canvas.style.width = `${this.width}px`
    this.canvas.style.height = `${this.height}px`
    this.invalidate()
  }

  invalidate() {
    this.dirty = true
    if (!this.rafId) {
      this.rafId = requestAnimationFrame(this.loop)
    }
  }

  setPage(page: BioPage, preserveCamera = true) {
    this.page = page
    const validIds = new Set(page.nodes.map((n) => n.id))
    this.selectedIds = this.selectedIds.filter((id) => validIds.has(id))
    if (!preserveCamera) {
      this.zoomToFit(true)
    }
    this.invalidate()
  }

  setSelectedIds(ids: string[]) {
    this.selectedIds = [...ids]
    this.invalidate()
  }

  setTool(tool: BioTool) {
    if (this.tool === 'pen' && tool !== 'pen' && this.penPoints.length >= 2) {
      this.commitPenPath()
    } else if (tool !== 'pen') {
      this.penPoints = []
      this.penCursorWorld = null
    }
    this.tool = tool
    this.updateCursor()
    this.invalidate()
  }

  private commitPenPath(closed = false) {
    const pts = this.penPoints
    this.penPoints = []
    this.penCursorWorld = null
    if (pts.length < 2) {
      this.invalidate()
      return
    }
    const minX = Math.min(...pts.map((p) => p.x))
    const minY = Math.min(...pts.map((p) => p.y))
    const maxX = Math.max(...pts.map((p) => p.x))
    const maxY = Math.max(...pts.map((p) => p.y))
    const w = Math.max(4, maxX - minX)
    const h = Math.max(4, maxY - minY)
    const parentFrame = this.findContainingFrame((minX + maxX) / 2, (minY + maxY) / 2)
    const ox = parentFrame ? parentFrame.x : 0
    const oy = parentFrame ? parentFrame.y : 0
    const normalized = pts.map((p) => ({ x: (p.x - minX) / w, y: (p.y - minY) / h }))
    const count = this.page.nodes.filter((n) => n.type === 'path').length + 1
    const node: BioNode = {
      id: bioUid('path'),
      type: 'path',
      name: `Vector ${count}`,
      parentId: parentFrame?.id ?? null,
      x: Math.round(minX - ox),
      y: Math.round(minY - oy),
      w: Math.round(w),
      h: Math.round(h),
      opacity: 100,
      radius: 0,
      visible: true,
      fill: '#D4D4D8',
      fillEnabled: closed,
      fillOpacity: 100,
      stroke: '#F4F4F5',
      strokeEnabled: true,
      strokeWidth: 2,
      points: normalized,
      closedPath: closed,
    }
    const next = [...this.page.nodes, node]
    this.page = { ...this.page, nodes: next }
    this.selectedIds = [node.id]
    this.cb.onNodesCommit(next, true)
    this.cb.onSelectionChange([node.id])
    this.invalidate()
  }

  setEditingTextId(id: string | null) {
    this.editingTextId = id
    this.invalidate()
  }

  openInlineEdit(nodeId: string) {
    const node = this.page.nodes.find((n) => n.id === nodeId)
    if (!node || node.locked) return
    if (node.type !== 'text' && node.type !== 'comment' && node.type !== 'path') return
    this.selectedIds = [node.id]
    this.cb.onSelectionChange([node.id])
    const box = this.getWorldRect(node)
    const tl = this.worldToScreen(box.x, box.y)
    this.editingTextId = node.id
    this.cb.onEditText(node, {
      x: tl.x,
      y: tl.y,
      w: box.w * this.zoom,
      h: box.h * this.zoom,
      zoom: this.zoom,
    })
    this.invalidate()
  }

  setZoom(nextZoom: number, anchorScreenX?: number, anchorScreenY?: number) {
    const clamped = Math.max(0.05, Math.min(16, nextZoom))
    const ax = anchorScreenX ?? this.width / 2
    const ay = anchorScreenY ?? this.height / 2
    const wx = (ax - this.panX) / this.zoom
    const wy = (ay - this.panY) / this.zoom
    this.zoom = clamped
    this.panX = ax - wx * this.zoom
    this.panY = ay - wy * this.zoom
    this.cb.onZoomChange(this.zoom)
    this.invalidate()
  }

  zoomToFit(instant = false) {
    const visible = this.page.nodes.filter((n) => n.visible)
    if (visible.length === 0) {
      this.zoom = 1
      this.panX = Math.round(this.width / 2 - 340)
      this.panY = Math.round(this.height / 2 - 320)
      if (!instant) this.cb.onZoomChange(this.zoom)
      this.invalidate()
      return
    }
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (const n of visible) {
      const box = this.getWorldRect(n)
      if (box.x < minX) minX = box.x
      if (box.y < minY) minY = box.y
      if (box.x + box.w > maxX) maxX = box.x + box.w
      if (box.y + box.h > maxY) maxY = box.y + box.h
    }
    const bw = Math.max(100, maxX - minX)
    const bh = Math.max(100, maxY - minY)
    const pad = 96
    const scale = Math.min((this.width - pad * 2) / bw, (this.height - pad * 2) / bh, 1.25)
    this.zoom = Math.max(0.05, Math.min(4, scale))
    this.panX = (this.width - bw * this.zoom) / 2 - minX * this.zoom
    this.panY = (this.height - bh * this.zoom) / 2 - minY * this.zoom
    this.cb.onZoomChange(this.zoom)
    this.invalidate()
  }

  getWorldRect(node: BioNode): { x: number; y: number; w: number; h: number } {
    let x = node.x
    let y = node.y
    let curr = node.parentId
    let guard = 0
    while (curr && guard++ < 16) {
      const parent = this.page.nodes.find((n) => n.id === curr)
      if (!parent) break
      x += parent.x
      y += parent.y
      curr = parent.parentId
    }
    return { x, y, w: node.w, h: node.h }
  }

  screenToWorld(sx: number, sy: number): { x: number; y: number } {
    return {
      x: (sx - this.panX) / this.zoom,
      y: (sy - this.panY) / this.zoom,
    }
  }

  worldToScreen(wx: number, wy: number): { x: number; y: number } {
    return {
      x: wx * this.zoom + this.panX,
      y: wy * this.zoom + this.panY,
    }
  }

  getViewportCenterWorld(): { x: number; y: number } {
    return this.screenToWorld(this.width / 2, this.height / 2)
  }

  getDropTargetAtClient(clientX: number, clientY: number): { x: number; y: number; parentId: string | null } {
    const rect = this.canvas.getBoundingClientRect()
    const sx = clientX - rect.left
    const sy = clientY - rect.top
    const { x: wx, y: wy } = this.screenToWorld(sx, sy)
    const parentFrame = this.findContainingFrame(wx, wy)
    if (parentFrame) {
      return { x: Math.round(wx - parentFrame.x), y: Math.round(wy - parentFrame.y), parentId: parentFrame.id }
    }
    return { x: Math.round(wx), y: Math.round(wy), parentId: null }
  }

  private getCanvasPoint(e: PointerEvent | WheelEvent | MouseEvent): { sx: number; sy: number } {
    const rect = this.canvas.getBoundingClientRect()
    return { sx: e.clientX - rect.left, sy: e.clientY - rect.top }
  }

  private getSelectionWorldBounds(): { x: number; y: number; w: number; h: number } | null {
    const sel = this.page.nodes.filter((n) => this.selectedIds.includes(n.id) && n.visible)
    if (sel.length === 0) return null
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (const n of sel) {
      const b = this.getWorldRect(n)
      minX = Math.min(minX, b.x)
      minY = Math.min(minY, b.y)
      maxX = Math.max(maxX, b.x + b.w)
      maxY = Math.max(maxY, b.y + b.h)
    }
    return { x: minX, y: minY, w: Math.max(1, maxX - minX), h: Math.max(1, maxY - minY) }
  }

  private hitTestGuide(sx: number, sy: number): BioGuide | null {
    if (!this.showRulers) return null
    const guides = this.page.guides ?? []
    for (const g of guides) {
      if (g.axis === 'h') {
        const gy = this.worldToScreen(0, g.pos).y
        if (Math.abs(sy - gy) <= 5) return g
      } else {
        const gx = this.worldToScreen(g.pos, 0).x
        if (Math.abs(sx - gx) <= 5) return g
      }
    }
    return null
  }

  private hitTestHandle(sx: number, sy: number): { node: BioNode | null; handle: HandleKind } | null {
    if (this.selectedIds.length === 0) return null
    const singleNode =
      this.selectedIds.length === 1 ? this.page.nodes.find((n) => n.id === this.selectedIds[0]) ?? null : null
    if (singleNode && (!singleNode.visible || singleNode.locked)) return null
    const box = singleNode ? this.getWorldRect(singleNode) : this.getSelectionWorldBounds()
    if (!box) return null
    const tl = this.worldToScreen(box.x, box.y)
    const br = this.worldToScreen(box.x + box.w, box.y + box.h)
    const cx = (tl.x + br.x) / 2
    const cy = (tl.y + br.y) / 2
    const r = 8

    const pts: [HandleKind, number, number][] = [
      ['nw', tl.x, tl.y],
      ['n', cx, tl.y],
      ['ne', br.x, tl.y],
      ['e', br.x, cy],
      ['se', br.x, br.y],
      ['s', cx, br.y],
      ['sw', tl.x, br.y],
      ['w', tl.x, cy],
    ]
    for (const [kind, hx, hy] of pts) {
      if (Math.abs(sx - hx) <= r && Math.abs(sy - hy) <= r) {
        return { node: singleNode, handle: kind }
      }
    }

    // Rotation zone: 8–22px outside any of the 4 corners (single node)
    if (singleNode) {
      const corners: [number, number, number, number][] = [
        [tl.x, tl.y, -1, -1],
        [br.x, tl.y, 1, -1],
        [br.x, br.y, 1, 1],
        [tl.x, br.y, -1, 1],
      ]
      for (const [hx, hy, ox, oy] of corners) {
        const dx = sx - hx
        const dy = sy - hy
        const dist = Math.hypot(dx, dy)
        if (dist > 8 && dist <= 22 && dx * ox >= -4 && dy * oy >= -4) {
          return { node: singleNode, handle: 'rotate' }
        }
      }
    }

    // Corner-radius handle (inset inside top-left corner when box is large enough)
    if (
      singleNode &&
      (singleNode.type === 'rect' || singleNode.type === 'frame' || singleNode.type === 'image') &&
      br.x - tl.x >= 44 &&
      br.y - tl.y >= 44
    ) {
      const inset = Math.max(12, Math.min(36, singleNode.radius * this.zoom + 12))
      const rx = tl.x + inset
      const ry = tl.y + inset
      if (Math.hypot(sx - rx, sy - ry) <= 7) {
        return { node: singleNode, handle: 'radius' }
      }
    }
    return null
  }

  private hitTestNode(wx: number, wy: number, deepSelect = false): BioNode | null {
    const nonContainers = this.page.nodes.filter((n) => n.visible && n.type !== 'frame' && n.type !== 'group')
    for (let i = nonContainers.length - 1; i >= 0; i--) {
      const n = nonContainers[i]
      const b = this.getWorldRect(n)
      const pad = n.type === 'line' ? Math.max(6 / this.zoom, 4) : 0
      if (wx >= b.x - pad && wx <= b.x + b.w + pad && wy >= b.y - pad && wy <= b.y + b.h + pad) {
        if (!deepSelect && n.parentId) {
          let curr: BioNode | undefined = n
          while (curr?.parentId) {
            const p = this.page.nodes.find((item) => item.id === curr!.parentId)
            if (p?.type === 'group') curr = p
            else break
          }
          if (curr && curr.id !== n.id && curr.type === 'group') return curr
        }
        return n
      }
    }
    const frames = this.page.nodes.filter((n) => n.visible && (n.type === 'frame' || n.type === 'group'))
    for (let i = frames.length - 1; i >= 0; i--) {
      const f = frames[i]
      const b = this.getWorldRect(f)
      const labelH = 18 / this.zoom
      const inLabel = f.type === 'frame' && wx >= b.x && wx <= b.x + Math.max(80 / this.zoom, b.w) && wy >= b.y - labelH && wy <= b.y
      const inBody = wx >= b.x && wx <= b.x + b.w && wy >= b.y && wy <= b.y + b.h
      if (inLabel || inBody) return f
    }
    return null
  }

  private findContainingFrame(wx: number, wy: number, excludeIds?: Set<string>): BioNode | null {
    const frames = this.page.nodes.filter((n) => n.visible && n.type === 'frame' && !excludeIds?.has(n.id))
    for (let i = frames.length - 1; i >= 0; i--) {
      const f = frames[i]
      const b = this.getWorldRect(f)
      if (wx >= b.x && wx <= b.x + b.w && wy >= b.y && wy <= b.y + b.h) {
        return f
      }
    }
    return null
  }

  private updateCursor(sx?: number, sy?: number) {
    if (this.mode === 'pan' || this.spaceDown || this.tool === 'hand') {
      this.canvas.style.cursor = this.mode === 'pan' ? 'grabbing' : 'grab'
      return
    }
    if (this.tool === 'eyedropper') {
      this.canvas.style.cursor = 'crosshair'
      return
    }
    if (this.tool !== 'select' && this.tool !== 'scale') {
      this.canvas.style.cursor = 'crosshair'
      return
    }
    if (sx !== undefined && sy !== undefined) {
      if (this.showRulers && (sx < RULER_SIZE || sy < RULER_SIZE)) {
        this.canvas.style.cursor = sy < RULER_SIZE ? 'ns-resize' : 'ew-resize'
        return
      }
      const gHit = this.hitTestGuide(sx, sy)
      if (gHit) {
        this.canvas.style.cursor = gHit.axis === 'h' ? 'ns-resize' : 'ew-resize'
        return
      }
      const hit = this.hitTestHandle(sx, sy)
      if (hit) {
        const map: Record<HandleKind, string> = {
          nw: 'nwse-resize',
          se: 'nwse-resize',
          ne: 'nesw-resize',
          sw: 'nesw-resize',
          n: 'ns-resize',
          s: 'ns-resize',
          e: 'ew-resize',
          w: 'ew-resize',
          radius: 'pointer',
          rotate: 'grab',
        }
        this.canvas.style.cursor = map[hit.handle]
        return
      }
    }
    this.canvas.style.cursor = 'default'
  }

  private onKeyDown = (e: KeyboardEvent) => {
    const target = e.target as HTMLElement | null
    const tag = target?.tagName
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) return
    if (e.code === 'Space' && !this.spaceDown) {
      this.spaceDown = true
      this.updateCursor()
    }
    if (e.key === 'Alt' && !this.altDown) {
      this.altDown = true
      this.invalidate()
    }
    if (this.vectorEditNodeId) {
      if (e.key === 'Escape' || e.key === 'Enter') {
        e.preventDefault()
        this.exitVectorEdit()
        return
      }
      if ((e.key === 'Backspace' || e.key === 'Delete') && this.selectedVertexIdx >= 0) {
        const vn = this.page.nodes.find((n) => n.id === this.vectorEditNodeId)
        if (vn?.points && vn.points.length > 2) {
          e.preventDefault()
          e.stopPropagation()
          vn.points = vn.points.filter((_, idx) => idx !== this.selectedVertexIdx)
          this.selectedVertexIdx = Math.min(this.selectedVertexIdx, vn.points.length - 1)
          this.cb.onNodesCommit([...this.page.nodes], true)
          this.invalidate()
        }
        return
      }
    }
    if (this.tool === 'pen' && this.penPoints.length >= 2) {
      if (e.key === 'Enter') {
        e.preventDefault()
        this.commitPenPath(false)
      } else if (e.key === 'Escape') {
        this.commitPenPath(false)
      }
    }
  }

  private onKeyUp = (e: KeyboardEvent) => {
    if (e.code === 'Space') {
      this.spaceDown = false
      this.updateCursor()
    }
    if (e.key === 'Alt') {
      this.altDown = false
      this.invalidate()
    }
  }

  private onContextMenu = (e: MouseEvent) => {
    e.preventDefault()
    const { sx, sy } = this.getCanvasPoint(e)
    const { x: wx, y: wy } = this.screenToWorld(sx, sy)
    const hit = this.hitTestNode(wx, wy, e.ctrlKey || e.metaKey)
    if (hit && !this.selectedIds.includes(hit.id)) {
      this.selectedIds = [hit.id]
      this.cb.onSelectionChange(this.selectedIds)
      this.invalidate()
    }
    this.cb.onContextMenu?.(e.clientX, e.clientY, hit?.id ?? null)
  }

  private onWheel = (e: WheelEvent) => {
    e.preventDefault()
    const { sx, sy } = this.getCanvasPoint(e)
    if (e.ctrlKey || e.metaKey) {
      const factor = Math.exp(-e.deltaY * 0.0028)
      this.setZoom(this.zoom * factor, sx, sy)
    } else {
      this.panX -= e.deltaX
      this.panY -= e.deltaY
      this.invalidate()
    }
  }

  private onDoubleClick = (e: MouseEvent) => {
    if (this.tool === 'pen' && this.penPoints.length >= 2) {
      this.commitPenPath(false)
      return
    }
    const { sx, sy } = this.getCanvasPoint(e)
    const { x: wx, y: wy } = this.screenToWorld(sx, sy)
    const hit = this.hitTestNode(wx, wy, true)
    if (hit && !hit.locked) {
      // Pen/Pencil vector path with editable points -> enter Vector Point Edit Mode!
      if (hit.type === 'path' && hit.points && hit.points.length >= 2 && !hit.svgPath) {
        this.vectorEditNodeId = hit.id
        this.selectedVertexIdx = 0
        this.selectedIds = [hit.id]
        this.cb.onSelectionChange([hit.id])
        this.invalidate()
        return
      }
      if (hit.type === 'text' || hit.type === 'comment' || hit.type === 'path') {
        this.openInlineEdit(hit.id)
      }
    }
  }

  private sampleCanvasHex(sx: number, sy: number): string {
    try {
      const px = Math.max(0, Math.min(this.canvas.width - 1, Math.round(sx * this.dpr)))
      const py = Math.max(0, Math.min(this.canvas.height - 1, Math.round(sy * this.dpr)))
      const data = this.ctx.getImageData(px, py, 1, 1).data
      const toHex = (n: number) => n.toString(16).padStart(2, '0')
      return `#${toHex(data[0])}${toHex(data[1])}${toHex(data[2])}`.toUpperCase()
    } catch {
      return '#FFFFFF'
    }
  }

  private onPointerDown = (e: PointerEvent) => {
    if (e.button === 1 || this.spaceDown || this.tool === 'hand') {
      this.mode = 'pan'
      this.startClientX = e.clientX
      this.startClientY = e.clientY
      this.startPanX = this.panX
      this.startPanY = this.panY
      this.canvas.setPointerCapture(e.pointerId)
      this.updateCursor()
      return
    }
    if (e.button !== 0) return

    const { sx, sy } = this.getCanvasPoint(e)
    const { x: wx, y: wy } = this.screenToWorld(sx, sy)
    this.startClientX = e.clientX
    this.startClientY = e.clientY
    this.startWorldX = wx
    this.startWorldY = wy
    this.didMutateDrag = false
    this.snapGuides = []

    // Eyedropper tool: sample pixel color & emit
    if (this.tool === 'eyedropper') {
      const hex = this.sampleCanvasHex(sx, sy)
      this.eyedropperHex = hex
      this.cb.onPickColor?.(hex)
      this.tool = 'select'
      this.cb.onToolChange('select')
      this.updateCursor()
      this.invalidate()
      return
    }

    // Rulers: drag out a new horizontal or vertical guide, or drag an existing guide
    if (this.showRulers && (this.tool === 'select' || this.tool === 'scale')) {
      if (sy < RULER_SIZE && sx >= RULER_SIZE) {
        const ng: BioGuide = { id: bioUid('guide'), axis: 'h', pos: Math.round(wy) }
        const nextGuides = [...(this.page.guides ?? []), ng]
        this.page = { ...this.page, guides: nextGuides }
        this.draggingGuideId = ng.id
        this.mode = 'guide'
        this.canvas.setPointerCapture(e.pointerId)
        this.invalidate()
        return
      }
      if (sx < RULER_SIZE && sy >= RULER_SIZE) {
        const ng: BioGuide = { id: bioUid('guide'), axis: 'v', pos: Math.round(wx) }
        const nextGuides = [...(this.page.guides ?? []), ng]
        this.page = { ...this.page, guides: nextGuides }
        this.draggingGuideId = ng.id
        this.mode = 'guide'
        this.canvas.setPointerCapture(e.pointerId)
        this.invalidate()
        return
      }
      const existingGuide = this.hitTestGuide(sx, sy)
      if (existingGuide) {
        this.draggingGuideId = existingGuide.id
        this.mode = 'guide'
        this.canvas.setPointerCapture(e.pointerId)
        this.invalidate()
        return
      }
    }

    // Vector Point Edit Mode: hit test vertices, Bezier handles, or insert point on segment
    if (this.vectorEditNodeId) {
      const vn = this.page.nodes.find((n) => n.id === this.vectorEditNodeId)
      if (vn?.points && vn.points.length >= 2) {
        const box = this.getWorldRect(vn)
        for (let i = 0; i < vn.points.length; i++) {
          const pt = vn.points[i]
          const as = this.worldToScreen(box.x + pt.x * box.w, box.y + pt.y * box.h)
          if (Math.hypot(sx - as.x, sy - as.y) <= 8) {
            this.selectedVertexIdx = i
            this.draggingVertex = { idx: i, kind: 'anchor' }
            this.mode = 'vertex'
            this.canvas.setPointerCapture(e.pointerId)
            this.invalidate()
            return
          }
          if (pt.inX !== undefined && pt.inY !== undefined) {
            const hs = this.worldToScreen(box.x + pt.inX * box.w, box.y + pt.inY * box.h)
            if (Math.hypot(sx - hs.x, sy - hs.y) <= 7) {
              this.selectedVertexIdx = i
              this.draggingVertex = { idx: i, kind: 'in' }
              this.mode = 'vertex'
              this.canvas.setPointerCapture(e.pointerId)
              this.invalidate()
              return
            }
          }
          if (pt.outX !== undefined && pt.outY !== undefined) {
            const hs = this.worldToScreen(box.x + pt.outX * box.w, box.y + pt.outY * box.h)
            if (Math.hypot(sx - hs.x, sy - hs.y) <= 7) {
              this.selectedVertexIdx = i
              this.draggingVertex = { idx: i, kind: 'out' }
              this.mode = 'vertex'
              this.canvas.setPointerCapture(e.pointerId)
              this.invalidate()
              return
            }
          }
        }
        // Check click on segment to insert a new vertex
        for (let i = 0; i < vn.points.length - 1; i++) {
          const p0 = this.worldToScreen(box.x + vn.points[i].x * box.w, box.y + vn.points[i].y * box.h)
          const p1 = this.worldToScreen(box.x + vn.points[i + 1].x * box.w, box.y + vn.points[i + 1].y * box.h)
          const l2 = (p1.x - p0.x) ** 2 + (p1.y - p0.y) ** 2
          if (l2 > 1) {
            const t = Math.max(0.08, Math.min(0.92, ((sx - p0.x) * (p1.x - p0.x) + (sy - p0.y) * (p1.y - p0.y)) / l2))
            const projX = p0.x + t * (p1.x - p0.x)
            const projY = p0.y + t * (p1.y - p0.y)
            if (Math.hypot(sx - projX, sy - projY) <= 6) {
              const nx = (wx - box.x) / Math.max(1, box.w)
              const ny = (wy - box.y) / Math.max(1, box.h)
              vn.points.splice(i + 1, 0, { x: nx, y: ny })
              this.selectedVertexIdx = i + 1
              this.draggingVertex = { idx: i + 1, kind: 'anchor' }
              this.mode = 'vertex'
              this.didMutateDrag = true
              this.canvas.setPointerCapture(e.pointerId)
              this.invalidate()
              return
            }
          }
        }
      }
      // Clicked outside vector edit -> exit vector edit mode
      this.exitVectorEdit()
    }

    if (this.tool === 'image') {
      const parentFrame = this.findContainingFrame(wx, wy)
      const relX = parentFrame ? wx - parentFrame.x : wx
      const relY = parentFrame ? wy - parentFrame.y : wy
      this.cb.onRequestImage({ x: Math.round(relX), y: Math.round(relY), parentId: parentFrame?.id ?? null })
      return
    }

    if (this.tool === 'text') {
      const parentFrame = this.findContainingFrame(wx, wy)
      const relX = parentFrame ? wx - parentFrame.x : wx
      const relY = parentFrame ? wy - parentFrame.y : wy
      const node: BioNode = {
        id: bioUid('text'),
        type: 'text',
        name: 'Text',
        parentId: parentFrame?.id ?? null,
        x: Math.round(relX),
        y: Math.round(relY),
        w: 220,
        h: 36,
        opacity: 100,
        radius: 0,
        visible: true,
        fill: '#F4F4F5',
        fillEnabled: true,
        fillOpacity: 100,
        stroke: '#3F3F46',
        strokeEnabled: false,
        strokeWidth: 1,
        text: 'Type something…',
        fontFamily: 'Inter, sans-serif',
        fontSize: 16,
        fontWeight: 500,
        lineHeight: 1.4,
        textAlign: 'left',
      }
      const next = [...this.page.nodes, node]
      this.page = { ...this.page, nodes: next }
      this.selectedIds = [node.id]
      this.cb.onNodesCommit(next, true)
      this.cb.onSelectionChange([node.id])
      this.tool = 'select'
      this.cb.onToolChange('select')
      const box = this.getWorldRect(node)
      const tl = this.worldToScreen(box.x, box.y)
      this.editingTextId = node.id
      this.cb.onEditText(node, { x: tl.x, y: tl.y, w: box.w * this.zoom, h: box.h * this.zoom, zoom: this.zoom })
      this.invalidate()
      return
    }

    if (this.tool === 'comment') {
      const parentFrame = this.findContainingFrame(wx, wy)
      const relX = parentFrame ? wx - parentFrame.x : wx
      const relY = parentFrame ? wy - parentFrame.y : wy
      const count = this.page.nodes.filter((n) => n.type === 'comment').length + 1
      const node: BioNode = {
        id: bioUid('comment'),
        type: 'comment',
        name: `Comment ${count}`,
        parentId: parentFrame?.id ?? null,
        x: Math.round(relX - 14),
        y: Math.round(relY - 14),
        w: 28,
        h: 28,
        opacity: 100,
        radius: 999,
        visible: true,
        fill: '#E4E4E7',
        fillEnabled: true,
        fillOpacity: 100,
        stroke: '#FFFFFF',
        strokeEnabled: true,
        strokeWidth: 2,
        commentText: 'Add a note…',
      }
      const next = [...this.page.nodes, node]
      this.page = { ...this.page, nodes: next }
      this.selectedIds = [node.id]
      this.cb.onNodesCommit(next, true)
      this.cb.onSelectionChange([node.id])
      this.tool = 'select'
      this.cb.onToolChange('select')
      this.invalidate()
      return
    }

    if (this.tool === 'pen') {
      if (this.penPoints.length >= 3) {
        const first = this.penPoints[0]
        if (Math.hypot((wx - first.x) * this.zoom, (wy - first.y) * this.zoom) <= 10) {
          this.commitPenPath(true)
          return
        }
      }
      this.penPoints.push({ x: wx, y: wy })
      this.penCursorWorld = { x: wx, y: wy }
      this.invalidate()
      return
    }

    if (this.tool === 'pencil') {
      this.mode = 'freehand'
      this.freehandPoints = [{ x: wx, y: wy }]
      this.canvas.setPointerCapture(e.pointerId)
      this.invalidate()
      return
    }

    if (
      this.tool === 'frame' ||
      this.tool === 'section' ||
      this.tool === 'slice' ||
      this.tool === 'rect' ||
      this.tool === 'ellipse' ||
      this.tool === 'line' ||
      this.tool === 'arrow' ||
      this.tool === 'polygon' ||
      this.tool === 'star'
    ) {
      const drawType: BioNodeType = this.tool
      const parentFrame =
        drawType === 'frame' || drawType === 'section' || drawType === 'slice'
          ? null
          : this.findContainingFrame(wx, wy)
      const relX = parentFrame ? wx - parentFrame.x : wx
      const relY = parentFrame ? wy - parentFrame.y : wy
      const existingCount = this.page.nodes.filter((n) => n.type === drawType).length + 1
      const labelMap: Record<string, string> = {
        frame: 'Frame',
        section: 'Section',
        slice: 'Slice',
        rect: 'Rectangle',
        ellipse: 'Ellipse',
        line: 'Line',
        arrow: 'Arrow',
        polygon: 'Polygon',
        star: 'Star',
      }
      const isLineLike = drawType === 'line' || drawType === 'arrow'
      this.draftNode = {
        id: bioUid(drawType),
        type: drawType,
        name: `${labelMap[drawType]} ${existingCount}`,
        parentId: parentFrame?.id ?? null,
        x: Math.round(relX),
        y: Math.round(relY),
        w: 1,
        h: drawType === 'line' ? 2 : 1,
        opacity: 100,
        radius: drawType === 'ellipse' ? 999 : drawType === 'section' ? 8 : 0,
        visible: true,
        clipContent: drawType === 'frame',
        showGrid: drawType === 'frame',
        gridSize: 10,
        fill:
          drawType === 'frame'
            ? '#FFFFFF'
            : drawType === 'section'
              ? '#18181D'
              : drawType === 'slice'
                ? '#F59E0B'
                : '#D4D4D8',
        fillEnabled: !isLineLike && drawType !== 'slice',
        fillOpacity: drawType === 'section' ? 70 : 100,
        stroke: drawType === 'slice' ? '#F59E0B' : drawType === 'section' ? '#3F3F46' : isLineLike ? '#E4E4E7' : '#3F3F46',
        strokeEnabled: isLineLike || drawType === 'section' || drawType === 'slice',
        strokeWidth: isLineLike ? 2 : 1,
      }
      this.mode = 'draw'
      this.canvas.setPointerCapture(e.pointerId)
      this.invalidate()
      return
    }

    // Select / Scale mode: check handles first (single or multi-selection + rotation)
    const handleHit = this.hitTestHandle(sx, sy)
    if (handleHit) {
      this.activeHandle = handleHit.handle
      this.dragInitialNodes.clear()
      if (handleHit.handle === 'rotate' && handleHit.node) {
        const n = handleHit.node
        const box = this.getWorldRect(n)
        this.rotateCenterWorld = { x: box.x + box.w / 2, y: box.y + box.h / 2 }
        this.rotateStartAngle = Math.atan2(wy - this.rotateCenterWorld.y, wx - this.rotateCenterWorld.x)
        this.dragInitialNodes.set(n.id, { x: n.x, y: n.y, w: n.w, h: n.h, radius: n.radius, rotation: n.rotation ?? 0 })
        this.mode = 'rotate'
      } else if (handleHit.handle === 'radius' && handleHit.node) {
        const n = handleHit.node
        this.dragInitialNodes.set(n.id, { x: n.x, y: n.y, w: n.w, h: n.h, radius: n.radius, rotation: n.rotation ?? 0 })
        this.mode = 'radius'
      } else {
        this.mode = 'resize'
        this.multiResizeBox = this.selectedIds.length > 1 ? this.getSelectionWorldBounds() : null
        for (const id of this.selectedIds) {
          const n = this.page.nodes.find((item) => item.id === id)
          if (n && !n.locked) {
            this.dragInitialNodes.set(n.id, { x: n.x, y: n.y, w: n.w, h: n.h, radius: n.radius, rotation: n.rotation ?? 0 })
          }
        }
      }
      this.canvas.setPointerCapture(e.pointerId)
      return
    }

    // Hit test nodes (Ctrl/Cmd+Click deep-selects inside groups)
    const hit = this.hitTestNode(wx, wy, e.ctrlKey || e.metaKey)
    if (hit) {
      if (e.shiftKey) {
        if (this.selectedIds.includes(hit.id)) {
          this.selectedIds = this.selectedIds.filter((id) => id !== hit.id)
        } else {
          this.selectedIds = [...this.selectedIds, hit.id]
        }
      } else if (!this.selectedIds.includes(hit.id)) {
        this.selectedIds = [hit.id]
      }
      this.cb.onSelectionChange(this.selectedIds)

      if (!hit.locked) {
        // Alt+Drag Duplicate: clone selected nodes (+ their descendants) immediately and drag the clones!
        if (e.altKey) {
          const idMap = new Map<string, string>()
          const collectIds = new Set<string>(this.selectedIds)
          let grew = true
          while (grew) {
            grew = false
            for (const n of this.page.nodes) {
              if (n.parentId && collectIds.has(n.parentId) && !collectIds.has(n.id)) {
                collectIds.add(n.id)
                grew = true
              }
            }
          }
          const toClone = this.page.nodes.filter((n) => collectIds.has(n.id))
          for (const n of toClone) idMap.set(n.id, bioUid(n.type))
          const clones: BioNode[] = toClone.map((n) => ({
            ...n,
            id: idMap.get(n.id)!,
            parentId: n.parentId && idMap.has(n.parentId) ? idMap.get(n.parentId)! : n.parentId,
            name: this.selectedIds.includes(n.id) ? `${n.name} copy` : n.name,
          }))
          const nextNodes = [...this.page.nodes, ...clones]
          this.page = { ...this.page, nodes: nextNodes }
          this.selectedIds = this.selectedIds.map((id) => idMap.get(id) ?? id)
          this.cb.onSelectionChange(this.selectedIds)
          this.didMutateDrag = true
        }

        this.mode = 'move'
        this.dragInitialNodes.clear()
        for (const id of this.selectedIds) {
          const n = this.page.nodes.find((item) => item.id === id)
          if (n && !n.locked) {
            this.dragInitialNodes.set(n.id, { x: n.x, y: n.y, w: n.w, h: n.h, radius: n.radius, rotation: n.rotation ?? 0 })
          }
        }
        this.canvas.setPointerCapture(e.pointerId)
      }
      this.invalidate()
      return
    }

    // Empty canvas click -> clear selection & start marquee
    if (!e.shiftKey && this.selectedIds.length > 0) {
      this.selectedIds = []
      this.cb.onSelectionChange([])
    }
    this.mode = 'marquee'
    this.marqueeRect = { x: wx, y: wy, w: 0, h: 0 }
    this.canvas.setPointerCapture(e.pointerId)
    this.invalidate()
  }

  private computeSnap(movingId: string, candidateWorldX: number, candidateWorldY: number, w: number, h: number): { dx: number; dy: number; guides: SnapGuide[] } {
    const tol = SNAP_THRESHOLD_PX / this.zoom
    let bestDx = 0
    let bestDy = 0
    let minAbsX = tol + 1
    let minAbsY = tol + 1
    const guides: SnapGuide[] = []
    let xGuide: SnapGuide | null = null
    let yGuide: SnapGuide | null = null

    const movingSet = new Set(this.selectedIds)
    const targets = this.page.nodes.filter((n) => n.visible && !movingSet.has(n.id) && n.id !== movingId)

    const srcX = [candidateWorldX, candidateWorldX + w / 2, candidateWorldX + w]
    const srcY = [candidateWorldY, candidateWorldY + h / 2, candidateWorldY + h]

    for (const t of targets) {
      const tb = this.getWorldRect(t)
      const tgtX = [tb.x, tb.x + tb.w / 2, tb.x + tb.w]
      const tgtY = [tb.y, tb.y + tb.h / 2, tb.y + tb.h]

      for (const sx of srcX) {
        for (const tx of tgtX) {
          const diff = tx - sx
          if (Math.abs(diff) < minAbsX) {
            minAbsX = Math.abs(diff)
            bestDx = diff
            xGuide = {
              axis: 'x',
              pos: tx,
              from: Math.min(candidateWorldY, tb.y) - 16 / this.zoom,
              to: Math.max(candidateWorldY + h, tb.y + tb.h) + 16 / this.zoom,
            }
          }
        }
      }
      for (const sy of srcY) {
        for (const ty of tgtY) {
          const diff = ty - sy
          if (Math.abs(diff) < minAbsY) {
            minAbsY = Math.abs(diff)
            bestDy = diff
            yGuide = {
              axis: 'y',
              pos: ty,
              from: Math.min(candidateWorldX, tb.x) - 16 / this.zoom,
              to: Math.max(candidateWorldX + w, tb.x + tb.w) + 16 / this.zoom,
            }
          }
        }
      }
    }

    // Also snap to custom ruler guides
    if (this.showRulers && this.page.guides?.length) {
      for (const g of this.page.guides) {
        if (g.axis === 'v') {
          for (const sx of srcX) {
            const diff = g.pos - sx
            if (Math.abs(diff) < minAbsX) {
              minAbsX = Math.abs(diff)
              bestDx = diff
              xGuide = { axis: 'x', pos: g.pos, from: candidateWorldY - 40 / this.zoom, to: candidateWorldY + h + 40 / this.zoom }
            }
          }
        } else {
          for (const sy of srcY) {
            const diff = g.pos - sy
            if (Math.abs(diff) < minAbsY) {
              minAbsY = Math.abs(diff)
              bestDy = diff
              yGuide = { axis: 'y', pos: g.pos, from: candidateWorldX - 40 / this.zoom, to: candidateWorldX + w + 40 / this.zoom }
            }
          }
        }
      }
    }

    if (xGuide && minAbsX <= tol) guides.push(xGuide)
    else bestDx = 0
    if (yGuide && minAbsY <= tol) guides.push(yGuide)
    else bestDy = 0

    return { dx: bestDx, dy: bestDy, guides }
  }

  private onPointerMove = (e: PointerEvent) => {
    const { sx, sy } = this.getCanvasPoint(e)
    const { x: wx, y: wy } = this.screenToWorld(sx, sy)
    this.cursorScreen = { sx, sy }

    if (this.mode === 'idle') {
      if (this.tool === 'eyedropper') {
        this.eyedropperHex = this.sampleCanvasHex(sx, sy)
        this.invalidate()
        return
      }
      if (this.tool === 'pen' && this.penPoints.length > 0) {
        this.penCursorWorld = { x: wx, y: wy }
        this.invalidate()
      }
      const hit = this.hitTestNode(wx, wy, e.ctrlKey || e.metaKey)
      const nextHover = hit?.id ?? null
      if (nextHover !== this.hoveredId) {
        this.hoveredId = nextHover
        this.invalidate()
      }
      this.updateCursor(sx, sy)
      return
    }

    if (this.mode === 'guide' && this.draggingGuideId) {
      const guides = (this.page.guides ?? []).map((g) =>
        g.id === this.draggingGuideId ? { ...g, pos: Math.round(g.axis === 'h' ? wy : wx) } : g,
      )
      this.page = { ...this.page, guides }
      this.didMutateDrag = true
      this.invalidate()
      return
    }

    if (this.mode === 'vertex' && this.vectorEditNodeId && this.draggingVertex) {
      const vn = this.page.nodes.find((n) => n.id === this.vectorEditNodeId)
      if (vn?.points && vn.points[this.draggingVertex.idx]) {
        const box = this.getWorldRect(vn)
        const nx = (wx - box.x) / Math.max(1, box.w)
        const ny = (wy - box.y) / Math.max(1, box.h)
        const pt = vn.points[this.draggingVertex.idx]
        if (this.draggingVertex.kind === 'anchor') {
          if (e.altKey) {
            // Alt-drag pulls symmetric Bezier handles out of the anchor
            pt.outX = nx
            pt.outY = ny
            pt.inX = pt.x - (nx - pt.x)
            pt.inY = pt.y - (ny - pt.y)
          } else {
            const dx = nx - pt.x
            const dy = ny - pt.y
            pt.x = nx
            pt.y = ny
            if (pt.inX !== undefined) pt.inX += dx
            if (pt.inY !== undefined) pt.inY += dy
            if (pt.outX !== undefined) pt.outX += dx
            if (pt.outY !== undefined) pt.outY += dy
          }
        } else if (this.draggingVertex.kind === 'in') {
          pt.inX = nx
          pt.inY = ny
        } else {
          pt.outX = nx
          pt.outY = ny
        }
        this.didMutateDrag = true
        this.invalidate()
      }
      return
    }

    if (this.mode === 'rotate' && this.rotateCenterWorld && this.selectedIds.length === 1) {
      const id = this.selectedIds[0]
      const init = this.dragInitialNodes.get(id)
      const node = this.page.nodes.find((n) => n.id === id)
      if (init && node) {
        const curAng = Math.atan2(wy - this.rotateCenterWorld.y, wx - this.rotateCenterWorld.x)
        let deg = init.rotation + ((curAng - this.rotateStartAngle) * 180) / Math.PI
        if (e.shiftKey) deg = Math.round(deg / 15) * 15
        else deg = Math.round(deg)
        deg = ((deg % 360) + 360) % 360
        if (deg > 180) deg -= 360
        node.rotation = deg
        this.didMutateDrag = true
        this.invalidate()
      }
      return
    }

    if (this.mode === 'freehand') {
      const last = this.freehandPoints[this.freehandPoints.length - 1]
      if (!last || Math.hypot((wx - last.x) * this.zoom, (wy - last.y) * this.zoom) >= 3) {
        this.freehandPoints.push({ x: wx, y: wy })
        this.invalidate()
      }
      return
    }

    if (this.mode === 'pan') {
      this.panX = this.startPanX + (e.clientX - this.startClientX)
      this.panY = this.startPanY + (e.clientY - this.startClientY)
      this.invalidate()
      return
    }

    if (this.mode === 'draw' && this.draftNode) {
      const parent = this.draftNode.parentId ? this.page.nodes.find((n) => n.id === this.draftNode!.parentId) : null
      const ox = parent ? parent.x : 0
      const oy = parent ? parent.y : 0
      const sx0 = this.startWorldX - ox
      const sy0 = this.startWorldY - oy
      const curX = wx - ox
      const curY = wy - oy
      let dx = curX - sx0
      let dy = curY - sy0
      if (e.shiftKey && this.draftNode.type !== 'line') {
        const side = Math.max(Math.abs(dx), Math.abs(dy))
        dx = Math.sign(dx || 1) * side
        dy = Math.sign(dy || 1) * side
      }
      this.draftNode.x = Math.round(Math.min(sx0, sx0 + dx))
      this.draftNode.y = Math.round(Math.min(sy0, sy0 + dy))
      this.draftNode.w = Math.max(2, Math.round(Math.abs(dx)))
      this.draftNode.h = this.draftNode.type === 'line' ? 2 : Math.max(2, Math.round(Math.abs(dy)))
      this.invalidate()
      return
    }

    if (this.mode === 'marquee' && this.marqueeRect) {
      this.marqueeRect = {
        x: Math.min(this.startWorldX, wx),
        y: Math.min(this.startWorldY, wy),
        w: Math.abs(wx - this.startWorldX),
        h: Math.abs(wy - this.startWorldY),
      }
      const r = this.marqueeRect
      const hits: string[] = []
      for (const n of this.page.nodes) {
        if (!n.visible || n.locked) continue
        const b = this.getWorldRect(n)
        if (b.x < r.x + r.w && b.x + b.w > r.x && b.y < r.y + r.h && b.y + b.h > r.y) {
          hits.push(n.id)
        }
      }
      this.selectedIds = hits
      this.invalidate()
      return
    }

    if (this.mode === 'move') {
      const rawDx = wx - this.startWorldX
      const rawDy = wy - this.startWorldY
      let snapDx = 0
      let snapDy = 0
      this.snapGuides = []

      if (this.selectedIds.length === 1 && !e.altKey) {
        const id = this.selectedIds[0]
        const init = this.dragInitialNodes.get(id)
        const node = this.page.nodes.find((n) => n.id === id)
        if (init && node) {
          const parent = node.parentId ? this.page.nodes.find((p) => p.id === node.parentId) : null
          const candWorldX = (parent?.x ?? 0) + init.x + rawDx
          const candWorldY = (parent?.y ?? 0) + init.y + rawDy
          const snap = this.computeSnap(id, candWorldX, candWorldY, init.w, init.h)
          snapDx = snap.dx
          snapDy = snap.dy
          this.snapGuides = snap.guides
        }
      }

      const finalDx = Math.round(rawDx + snapDx)
      const finalDy = Math.round(rawDy + snapDy)
      if (finalDx !== 0 || finalDy !== 0) this.didMutateDrag = true

      for (const [id, init] of this.dragInitialNodes) {
        const node = this.page.nodes.find((n) => n.id === id)
        if (!node) continue
        node.x = init.x + finalDx
        node.y = init.y + finalDy
      }
      this.invalidate()
      return
    }

    if (this.mode === 'resize' && this.activeHandle && this.selectedIds.length === 1) {
      const id = this.selectedIds[0]
      const init = this.dragInitialNodes.get(id)
      const node = this.page.nodes.find((n) => n.id === id)
      if (!init || !node) return
      const dx = wx - this.startWorldX
      const dy = wy - this.startWorldY
      let x = init.x
      let y = init.y
      let w = init.w
      let h = init.h
      const hnd = this.activeHandle
      if (hnd.includes('e')) w = Math.max(4, init.w + dx)
      if (hnd.includes('s')) h = Math.max(4, init.h + dy)
      if (hnd.includes('w')) {
        const nw = Math.max(4, init.w - dx)
        x = init.x + (init.w - nw)
        w = nw
      }
      if (hnd.includes('n')) {
        const nh = Math.max(4, init.h - dy)
        y = init.y + (init.h - nh)
        h = nh
      }
      if (e.shiftKey && init.w > 0 && init.h > 0 && (hnd === 'nw' || hnd === 'ne' || hnd === 'sw' || hnd === 'se')) {
        const ratio = init.w / init.h
        h = Math.max(4, w / ratio)
      }
      const prevW = node.w
      const prevH = node.h
      node.x = Math.round(x)
      node.y = Math.round(y)
      node.w = Math.round(w)
      node.h = Math.round(h)
      if ((node.type === 'frame' || node.type === 'group') && (prevW !== node.w || prevH !== node.h)) {
        this.page = {
          ...this.page,
          nodes: applyConstraintsOnResize(this.page.nodes, node.id, prevW, prevH, node.w, node.h),
        }
      }
      this.didMutateDrag = true
      this.invalidate()
      return
    }

    // Multi-selection proportional resize
    if (this.mode === 'resize' && this.activeHandle && this.selectedIds.length > 1 && this.multiResizeBox) {
      const mb = this.multiResizeBox
      const dx = wx - this.startWorldX
      const dy = wy - this.startWorldY
      let nx = mb.x
      let ny = mb.y
      let nw = mb.w
      let nh = mb.h
      const hnd = this.activeHandle
      if (hnd.includes('e')) nw = Math.max(8, mb.w + dx)
      if (hnd.includes('s')) nh = Math.max(8, mb.h + dy)
      if (hnd.includes('w')) {
        nw = Math.max(8, mb.w - dx)
        nx = mb.x + (mb.w - nw)
      }
      if (hnd.includes('n')) {
        nh = Math.max(8, mb.h - dy)
        ny = mb.y + (mb.h - nh)
      }
      const sxRatio = nw / Math.max(1, mb.w)
      const syRatio = nh / Math.max(1, mb.h)
      for (const [id, init] of this.dragInitialNodes) {
        const node = this.page.nodes.find((item) => item.id === id)
        if (!node) continue
        const parent = node.parentId ? this.page.nodes.find((p) => p.id === node.parentId) : null
        const px = parent ? parent.x : 0
        const py = parent ? parent.y : 0
        const initWx = px + init.x
        const initWy = py + init.y
        node.x = Math.round(nx + (initWx - mb.x) * sxRatio - px)
        node.y = Math.round(ny + (initWy - mb.y) * syRatio - py)
        node.w = Math.max(4, Math.round(init.w * sxRatio))
        node.h = Math.max(4, Math.round(init.h * syRatio))
      }
      this.didMutateDrag = true
      this.invalidate()
      return
    }

    if (this.mode === 'radius' && this.selectedIds.length === 1) {
      const id = this.selectedIds[0]
      const init = this.dragInitialNodes.get(id)
      const node = this.page.nodes.find((n) => n.id === id)
      if (!init || !node) return
      const delta = ((wx - this.startWorldX) + (wy - this.startWorldY)) * 0.5
      const maxR = Math.floor(Math.min(node.w, node.h) / 2)
      node.radius = Math.max(0, Math.min(maxR, Math.round(init.radius + delta)))
      this.didMutateDrag = true
      this.invalidate()
    }
  }

  private onPointerUp = (e: PointerEvent) => {
    if (this.mode === 'idle') return
    try {
      this.canvas.releasePointerCapture(e.pointerId)
    } catch {}

    const prevMode = this.mode
    this.mode = 'idle'
    this.activeHandle = null
    this.snapGuides = []

    if (prevMode === 'freehand') {
      const pts = this.freehandPoints
      this.freehandPoints = []
      if (pts.length >= 2) {
        const minX = Math.min(...pts.map((p) => p.x))
        const minY = Math.min(...pts.map((p) => p.y))
        const maxX = Math.max(...pts.map((p) => p.x))
        const maxY = Math.max(...pts.map((p) => p.y))
        const w = Math.max(4, maxX - minX)
        const h = Math.max(4, maxY - minY)
        const parentFrame = this.findContainingFrame((minX + maxX) / 2, (minY + maxY) / 2)
        const ox = parentFrame ? parentFrame.x : 0
        const oy = parentFrame ? parentFrame.y : 0
        const normalized = pts.map((p) => ({ x: (p.x - minX) / w, y: (p.y - minY) / h }))
        const count = this.page.nodes.filter((n) => n.type === 'path').length + 1
        const node: BioNode = {
          id: bioUid('path'),
          type: 'path',
          name: `Stroke ${count}`,
          parentId: parentFrame?.id ?? null,
          x: Math.round(minX - ox),
          y: Math.round(minY - oy),
          w: Math.round(w),
          h: Math.round(h),
          opacity: 100,
          radius: 0,
          visible: true,
          fill: '#D4D4D8',
          fillEnabled: false,
          fillOpacity: 100,
          stroke: '#F4F4F5',
          strokeEnabled: true,
          strokeWidth: 2,
          points: normalized,
          closedPath: false,
        }
        const next = [...this.page.nodes, node]
        this.page = { ...this.page, nodes: next }
        this.selectedIds = [node.id]
        this.cb.onNodesCommit(next, true)
        this.cb.onSelectionChange([node.id])
      }
    } else if (prevMode === 'draw' && this.draftNode) {
      const node = this.draftNode
      this.draftNode = null
      if (node.w < 4 && node.h < 4) {
        node.w = node.type === 'frame' ? 400 : 120
        node.h = node.type === 'frame' ? 300 : node.type === 'line' ? 2 : 80
      }
      const next = [...this.page.nodes, node]
      this.page = { ...this.page, nodes: next }
      this.selectedIds = [node.id]
      this.tool = 'select'
      this.cb.onToolChange('select')
      this.cb.onNodesCommit(next, true)
      this.cb.onSelectionChange([node.id])
    } else if (prevMode === 'guide' && this.draggingGuideId) {
      const { sx, sy } = this.getCanvasPoint(e)
      const g = (this.page.guides ?? []).find((item) => item.id === this.draggingGuideId)
      let nextGuides = this.page.guides ?? []
      // Dragging guide back onto ruler deletes it (exact Figma behavior!)
      if (g && ((g.axis === 'h' && sy < RULER_SIZE) || (g.axis === 'v' && sx < RULER_SIZE))) {
        nextGuides = nextGuides.filter((item) => item.id !== g.id)
      }
      this.draggingGuideId = null
      this.page = { ...this.page, guides: nextGuides }
      this.cb.onGuidesChange?.(nextGuides)
    } else if (prevMode === 'vertex') {
      this.draggingVertex = null
      if (this.didMutateDrag) this.cb.onNodesCommit([...this.page.nodes], true)
    } else if (prevMode === 'marquee') {
      this.marqueeRect = null
      this.cb.onSelectionChange(this.selectedIds)
    } else if ((prevMode === 'move' || prevMode === 'resize' || prevMode === 'rotate' || prevMode === 'radius') && this.didMutateDrag) {
      // Re-apply Auto Layout on any parent frame whose child was moved/resized
      let nextNodes = [...this.page.nodes]
      const touchedParents = new Set<string>()
      for (const id of this.selectedIds) {
        const n = nextNodes.find((item) => item.id === id)
        if (n?.parentId) touchedParents.add(n.parentId)
      }
      for (const pid of touchedParents) {
        nextNodes = applyAutoLayout(nextNodes, pid)
      }
      this.page = { ...this.page, nodes: nextNodes }
      this.cb.onNodesCommit(nextNodes, true)
    }

    this.multiResizeBox = null
    this.rotateCenterWorld = null

    this.dragInitialNodes.clear()
    this.updateCursor()
    this.invalidate()
  }

  private loop = () => {
    this.rafId = 0
    if (this.dirty) {
      this.dirty = false
      this.render()
    }
  }

  private getImage(src: string): HTMLImageElement | null {
    const cached = this.imageCache.get(src)
    if (cached) return cached.complete && cached.naturalWidth > 0 ? cached : null
    if (this.imageCache.size >= 200) {
      const oldest = this.imageCache.keys().next().value
      if (oldest) this.imageCache.delete(oldest)
    }
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => this.invalidate()
    img.onerror = () => {
      // Drop broken entry? Keep completed failed img only in current session so we don't spam requests
      this.invalidate()
    }
    img.src = src
    this.imageCache.set(src, img)
    return null
  }

  /** Preload and wait for all visible node images (and image fills) on the current page before exporting. */
  async waitForImages(timeoutMs = 2500): Promise<void> {
    const srcs = new Set<string>()
    for (const n of this.page.nodes) {
      if (!n.visible) continue
      if (n.imageSrc) srcs.add(n.imageSrc)
      if (n.fills) {
        for (const f of n.fills) {
          if (f.enabled && f.type === 'image' && f.imageSrc) srcs.add(f.imageSrc)
        }
      }
    }
    if (srcs.size === 0) return
    const tasks = Array.from(srcs).map((src) => {
      const cached = this.imageCache.get(src)
      if (cached?.complete) return Promise.resolve()
      return new Promise<void>((resolve) => {
        const img = cached ?? new Image()
        if (!cached) {
          if (this.imageCache.size >= 200) {
            const oldest = this.imageCache.keys().next().value
            if (oldest) this.imageCache.delete(oldest)
          }
          img.crossOrigin = 'anonymous'
          this.imageCache.set(src, img)
        }
        const done = () => resolve()
        img.addEventListener('load', () => { this.invalidate(); done() }, { once: true })
        img.addEventListener('error', done, { once: true })
        if (!cached) img.src = src
      })
    })
    await Promise.race([
      Promise.all(tasks),
      new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
    ])
  }

  private resolveFillStyle(
    ctx: CanvasRenderingContext2D,
    layer: BioFillLayer,
    wx: number,
    wy: number,
    w: number,
    h: number,
  ): string | CanvasGradient | CanvasPattern | null {
    const op = Math.max(0, Math.min(1, (layer.opacity ?? 100) / 100))
    if (layer.type === 'linear' && layer.stops?.length) {
      const rad = ((layer.angle ?? 90) - 90) * (Math.PI / 180)
      const cx = wx + w / 2
      const cy = wy + h / 2
      const halfDiag = Math.hypot(w, h) / 2
      const x0 = cx - Math.cos(rad) * halfDiag
      const y0 = cy - Math.sin(rad) * halfDiag
      const x1 = cx + Math.cos(rad) * halfDiag
      const y1 = cy + Math.sin(rad) * halfDiag
      const grad = ctx.createLinearGradient(x0, y0, x1, y1)
      for (const st of layer.stops) {
        grad.addColorStop(Math.max(0, Math.min(1, st.offset)), hexToRgba(st.color, ((st.opacity ?? 100) / 100) * op))
      }
      return grad
    }
    if (layer.type === 'radial' && layer.stops?.length) {
      const cx = wx + w / 2
      const cy = wy + h / 2
      const r = Math.max(1, Math.max(w, h) / 2)
      const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, r)
      for (const st of layer.stops) {
        grad.addColorStop(Math.max(0, Math.min(1, st.offset)), hexToRgba(st.color, ((st.opacity ?? 100) / 100) * op))
      }
      return grad
    }
    if (layer.type === 'angular' && layer.stops?.length && typeof ctx.createConicGradient === 'function') {
      const cx = wx + w / 2
      const cy = wy + h / 2
      const grad = ctx.createConicGradient(((layer.angle ?? 0) * Math.PI) / 180, cx, cy)
      for (const st of layer.stops) {
        grad.addColorStop(Math.max(0, Math.min(1, st.offset)), hexToRgba(st.color, ((st.opacity ?? 100) / 100) * op))
      }
      return grad
    }
    return hexToRgba(layer.color || '#FFFFFF', op)
  }

  private getEffectiveFills(node: BioNode): BioFillLayer[] {
    if (node.fills && node.fills.length > 0) return node.fills.filter((f) => f.enabled)
    if (!node.fillEnabled) return []
    return [{ id: 'primary', enabled: true, type: 'solid', color: node.fill, opacity: node.fillOpacity ?? 100 }]
  }

  private getEffectiveStrokes(node: BioNode): BioStrokeLayer[] {
    if (node.strokes && node.strokes.length > 0) return node.strokes.filter((s) => s.enabled && s.width > 0)
    if (!node.strokeEnabled || node.strokeWidth <= 0) return []
    return [{ id: 'primary', enabled: true, color: node.stroke, width: node.strokeWidth, opacity: 100, align: 'center' }]
  }

  private paintShapeFills(
    ctx: CanvasRenderingContext2D,
    node: BioNode,
    wx: number,
    wy: number,
    tracePath: () => void,
    fillRule?: CanvasFillRule,
  ) {
    const fills = this.getEffectiveFills(node)
    for (const f of fills) {
      tracePath()
      if (f.type === 'image' && f.imageSrc) {
        const img = this.getImage(f.imageSrc)
        if (img) {
          ctx.save()
          ctx.clip(fillRule ?? 'nonzero')
          ctx.globalAlpha *= Math.max(0, Math.min(1, (f.opacity ?? 100) / 100))
          if (f.imageFit === 'tile') {
            const pat = ctx.createPattern(img, 'repeat')
            if (pat) {
              ctx.fillStyle = pat
              ctx.fillRect(wx, wy, node.w, node.h)
            }
          } else {
            const fit = f.imageFit ?? 'cover'
            const ir = img.naturalWidth / Math.max(1, img.naturalHeight)
            const br = node.w / Math.max(1, node.h)
            let dw = node.w
            let dh = node.h
            let dx = wx
            let dy = wy
            if (fit === 'fill') {
              // stretch to fill
            } else if ((fit === 'cover' && ir > br) || (fit === 'contain' && ir < br)) {
              dw = node.h * ir
              dx = wx - (dw - node.w) / 2
            } else {
              dh = node.w / ir
              dy = wy - (dh - node.h) / 2
            }
            ctx.drawImage(img, dx, dy, dw, dh)
          }
          ctx.restore()
        }
        continue
      }
      const style = this.resolveFillStyle(ctx, f, wx, wy, node.w, node.h)
      if (style) {
        ctx.fillStyle = style
        if (fillRule) ctx.fill(fillRule)
        else ctx.fill()
      }
    }
  }

  private paintShapeStrokes(
    ctx: CanvasRenderingContext2D,
    node: BioNode,
    tracePath: () => void,
  ) {
    const strokes = this.getEffectiveStrokes(node)
    for (const s of strokes) {
      ctx.save()
      ctx.strokeStyle = hexToRgba(s.color, (s.opacity ?? 100) / 100)
      if (s.dashed) ctx.setLineDash(s.dashPattern?.length ? s.dashPattern : [Math.max(4, s.width * 3), Math.max(3, s.width * 2)])
      if (s.align === 'inside') {
        tracePath()
        ctx.clip()
        tracePath()
        ctx.lineWidth = s.width * 2
        ctx.stroke()
      } else if (s.align === 'outside') {
        tracePath()
        ctx.lineWidth = s.width * 2
        ctx.stroke()
      } else {
        tracePath()
        ctx.lineWidth = s.width
        ctx.stroke()
      }
      ctx.restore()
    }
  }

  measureTextNode(node: BioNode): { w: number; h: number } {
    const ctx = this.ctx
    ctx.save()
    const fs = node.fontSize ?? 14
    const fw = node.fontWeight ?? 400
    const fi = node.fontStyle === 'italic' ? 'italic ' : ''
    const ff = node.fontFamily || 'Inter, system-ui, sans-serif'
    const lh = fs * (node.lineHeight ?? 1.45)
    ctx.font = `${fi}${fw} ${fs}px ${ff}`
    const raw = applyTextCase(node.text ?? '', node.textCase)
    if (node.textAutoResize === 'auto-width') {
      const lines = raw.split('\n')
      let maxW = 24
      for (const l of lines) maxW = Math.max(maxW, ctx.measureText(l).width + 8)
      ctx.restore()
      return { w: Math.ceil(maxW), h: Math.max(Math.ceil(lh), Math.ceil(lines.length * lh)) }
    }
    const lines = wrapTextLines(ctx, raw, Math.max(24, node.w))
    ctx.restore()
    return { w: node.w, h: Math.max(Math.ceil(lh), Math.ceil(lines.length * lh)) }
  }

  private drawNode(ctx: CanvasRenderingContext2D, node: BioNode, worldX: number, worldY: number, isExport = false) {
    if (!node.visible || node.type === 'group') return
    ctx.save()
    ctx.globalAlpha = Math.max(0, Math.min(1, node.opacity / 100))
    if (node.blendMode && node.blendMode !== 'source-over') {
      ctx.globalCompositeOperation = node.blendMode
    }

    if (node.rotation || node.flipX || node.flipY) {
      const cx = worldX + node.w / 2
      const cy = worldY + node.h / 2
      ctx.translate(cx, cy)
      if (node.rotation) ctx.rotate((node.rotation * Math.PI) / 180)
      if (node.flipX || node.flipY) ctx.scale(node.flipX ? -1 : 1, node.flipY ? -1 : 1)
      ctx.translate(-cx, -cy)
    }

    // Apply effects (multi-effects array or legacy single shadow)
    const activeEffects = node.effects?.length
      ? node.effects.filter((ef) => ef.enabled)
      : node.shadow?.enabled
        ? [node.shadow]
        : []
    const blurEffect = activeEffects.find((ef) => ef.type === 'layer-blur' || ef.type === 'background-blur')
    if (blurEffect) {
      ctx.filter = `blur(${Math.max(0, blurEffect.blur)}px)`
    }
    const dropEffect = activeEffects.find((ef) => !ef.type || ef.type === 'drop-shadow')
    if (dropEffect) {
      ctx.shadowColor = dropEffect.color || 'rgba(0,0,0,0.45)'
      ctx.shadowBlur = dropEffect.blur
      ctx.shadowOffsetX = dropEffect.x
      ctx.shadowOffsetY = dropEffect.y
    }

    if (node.type === 'ellipse') {
      const trace = () => {
        ctx.beginPath()
        ctx.ellipse(worldX + node.w / 2, worldY + node.h / 2, Math.max(1, node.w / 2), Math.max(1, node.h / 2), 0, 0, Math.PI * 2)
      }
      this.paintShapeFills(ctx, node, worldX, worldY, trace)
      ctx.shadowColor = 'transparent'
      this.paintShapeStrokes(ctx, node, trace)
    } else if (node.type === 'polygon') {
      const trace = () => {
        ctx.beginPath()
        ctx.moveTo(worldX + node.w / 2, worldY)
        ctx.lineTo(worldX + node.w, worldY + node.h)
        ctx.lineTo(worldX, worldY + node.h)
        ctx.closePath()
      }
      this.paintShapeFills(ctx, node, worldX, worldY, trace)
      ctx.shadowColor = 'transparent'
      this.paintShapeStrokes(ctx, node, trace)
    } else if (node.type === 'star') {
      const cx = worldX + node.w / 2
      const cy = worldY + node.h / 2
      const rx = node.w / 2
      const ry = node.h / 2
      const trace = () => {
        ctx.beginPath()
        for (let i = 0; i < 10; i++) {
          const ang = -Math.PI / 2 + (i * Math.PI) / 5
          const mult = i % 2 === 0 ? 1 : 0.42
          const px = cx + Math.cos(ang) * rx * mult
          const py = cy + Math.sin(ang) * ry * mult
          if (i === 0) ctx.moveTo(px, py)
          else ctx.lineTo(px, py)
        }
        ctx.closePath()
      }
      this.paintShapeFills(ctx, node, worldX, worldY, trace)
      ctx.shadowColor = 'transparent'
      this.paintShapeStrokes(ctx, node, trace)
    } else if (node.type === 'arrow') {
      const yMid = worldY + node.h / 2
      const head = Math.min(18, Math.max(8, node.w * 0.18))
      ctx.beginPath()
      ctx.moveTo(worldX, yMid)
      ctx.lineTo(worldX + node.w, yMid)
      ctx.moveTo(worldX + node.w - head, yMid - head * 0.65)
      ctx.lineTo(worldX + node.w, yMid)
      ctx.lineTo(worldX + node.w - head, yMid + head * 0.65)
      ctx.strokeStyle = node.strokeEnabled ? node.stroke : '#E4E4E7'
      ctx.lineWidth = Math.max(1.5, node.strokeWidth)
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      ctx.stroke()
    } else if (node.type === 'path' && node.svgPath) {
      let p2d = this.path2dCache.get(node.svgPath)
      if (!p2d) {
        p2d = new Path2D(node.svgPath)
        this.path2dCache.set(node.svgPath, p2d)
      }
      const sb = node.svgPathBounds ?? { x: 0, y: 0, w: Math.max(1, node.w), h: Math.max(1, node.h) }
      ctx.save()
      ctx.translate(worldX, worldY)
      ctx.scale(node.w / Math.max(0.001, sb.w), node.h / Math.max(0.001, sb.h))
      ctx.translate(-sb.x, -sb.y)
      const fills = this.getEffectiveFills(node)
      for (const f of fills) {
        const st = this.resolveFillStyle(ctx, f, sb.x, sb.y, sb.w, sb.h)
        if (st) {
          ctx.fillStyle = st
          ctx.fill(p2d, node.fillRule ?? 'nonzero')
        }
      }
      ctx.shadowColor = 'transparent'
      const strokes = this.getEffectiveStrokes(node)
      for (const s of strokes) {
        ctx.strokeStyle = hexToRgba(s.color, (s.opacity ?? 100) / 100)
        ctx.lineWidth = s.width
        if (s.dashed) ctx.setLineDash(s.dashPattern?.length ? s.dashPattern : [s.width * 3, s.width * 2])
        ctx.stroke(p2d)
      }
      ctx.restore()
    } else if (node.type === 'path' && node.points && node.points.length >= 2) {
      const pts = node.points
      const trace = () => {
        ctx.beginPath()
        ctx.moveTo(worldX + pts[0].x * node.w, worldY + pts[0].y * node.h)
        for (let i = 1; i < pts.length; i++) {
          const p0 = pts[i - 1]
          const p1 = pts[i]
          if (p0.outX !== undefined || p1.inX !== undefined) {
            ctx.bezierCurveTo(
              worldX + (p0.outX ?? p0.x) * node.w,
              worldY + (p0.outY ?? p0.y) * node.h,
              worldX + (p1.inX ?? p1.x) * node.w,
              worldY + (p1.inY ?? p1.y) * node.h,
              worldX + p1.x * node.w,
              worldY + p1.y * node.h,
            )
          } else {
            ctx.lineTo(worldX + p1.x * node.w, worldY + p1.y * node.h)
          }
        }
        if (node.closedPath) ctx.closePath()
      }
      if (node.closedPath) this.paintShapeFills(ctx, node, worldX, worldY, trace)
      ctx.shadowColor = 'transparent'
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      this.paintShapeStrokes(ctx, node, trace)
    } else if (node.type === 'comment') {
      if (!isExport) {
        const cx = worldX + node.w / 2
        const cy = worldY + node.h / 2
        const r = Math.min(node.w, node.h) / 2
        ctx.beginPath()
        ctx.arc(cx, cy, r, 0, Math.PI * 2)
        ctx.fillStyle = node.fill || '#E4E4E7'
        ctx.fill()
        ctx.strokeStyle = '#FFFFFF'
        ctx.lineWidth = 2
        ctx.stroke()
        ctx.fillStyle = '#FFFFFF'
        ctx.font = '700 11px Inter, sans-serif'
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText('!', cx, cy + 0.5)
      }
    } else if (node.type === 'slice') {
      if (!isExport) {
        ctx.save()
        ctx.setLineDash([5 / this.zoom, 4 / this.zoom])
        ctx.strokeStyle = '#F59E0B'
        ctx.lineWidth = 1.25 / this.zoom
        ctx.strokeRect(worldX, worldY, node.w, node.h)
        ctx.restore()
      }
    } else if (node.type === 'line') {
      ctx.beginPath()
      ctx.moveTo(worldX, worldY + node.h / 2)
      ctx.lineTo(worldX + node.w, worldY + node.h / 2)
      ctx.strokeStyle = node.strokeEnabled ? node.stroke : '#3F3F46'
      ctx.lineWidth = Math.max(1, node.strokeWidth)
      ctx.stroke()
    } else if (node.type === 'text') {
      if (!isExport && node.id === this.editingTextId) {
        ctx.restore()
        return
      }
      const fs = node.fontSize ?? 14
      const fw = node.fontWeight ?? 400
      const fi = node.fontStyle === 'italic' ? 'italic ' : ''
      const ff = node.fontFamily || 'Inter, system-ui, sans-serif'
      const lh = fs * (node.lineHeight ?? 1.45)
      const pGap = node.paragraphSpacing ?? 0
      ctx.font = `${fi}${fw} ${fs}px ${ff}`
      if ('letterSpacing' in ctx && typeof node.letterSpacing === 'number') {
        ;(ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = `${node.letterSpacing}px`
      }
      const primaryFills = this.getEffectiveFills(node)
      const baseFill =
        primaryFills.length > 0
          ? this.resolveFillStyle(ctx, primaryFills[0], worldX, worldY, node.w, node.h) ?? '#F4F4F5'
          : '#F4F4F5'
      ctx.fillStyle = baseFill
      ctx.textBaseline = 'top'
      const align = node.textAlign === 'justify' ? 'left' : (node.textAlign ?? 'left')
      ctx.textAlign = align
      const displayRaw = applyTextCase(node.text ?? '', node.textCase)
      const lines = wrapTextLines(ctx, displayRaw, node.w)
      const totalH = lines.length * lh + Math.max(0, lines.filter((l) => l === '').length) * pGap
      const vAlign = node.textAlignVertical ?? 'top'
      const offsetY = vAlign === 'middle' ? Math.max(0, (node.h - totalH) / 2) : vAlign === 'bottom' ? Math.max(0, node.h - totalH) : 0
      const drawX = align === 'center' ? worldX + node.w / 2 : align === 'right' ? worldX + node.w : worldX
      let curY = worldY + offsetY

      const hasRich = Boolean(node.richSpans && node.richSpans.length > 0)
      let charCursor = 0
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i]
        if (!hasRich) {
          ctx.fillText(line, drawX, curY)
          if (node.textDecoration && node.textDecoration !== 'none' && line.length > 0) {
            const lw = ctx.measureText(line).width
            const lx = align === 'center' ? drawX - lw / 2 : align === 'right' ? drawX - lw : drawX
            const ly = node.textDecoration === 'underline' ? curY + fs * 1.08 : curY + fs * 0.55
            ctx.save()
            ctx.strokeStyle = typeof baseFill === 'string' ? baseFill : node.fill
            ctx.lineWidth = Math.max(1, fs * 0.06)
            ctx.beginPath()
            ctx.moveTo(lx, ly)
            ctx.lineTo(lx + lw, ly)
            ctx.stroke()
            ctx.restore()
          }
        } else {
          // Rich text spans rendering
          ctx.textAlign = 'left'
          let lineW = 0
          const segs: { ch: string; w: number; bold: boolean; italic: boolean; underline: boolean; strike: boolean; color?: string }[] = []
          for (let ci = 0; ci < line.length; ci++) {
            const gIdx = charCursor + ci
            const span = node.richSpans!.find((sp) => gIdx >= sp.start && gIdx < sp.end)
            const bold = span?.bold ?? fw >= 600
            const italic = span?.italic ?? node.fontStyle === 'italic'
            ctx.font = `${italic ? 'italic ' : ''}${bold ? 700 : fw} ${fs}px ${ff}`
            const ch = line[ci]
            const cw = ctx.measureText(ch).width
            lineW += cw
            segs.push({
              ch,
              w: cw,
              bold,
              italic,
              underline: span?.underline ?? node.textDecoration === 'underline',
              strike: span?.strike ?? node.textDecoration === 'line-through',
              color: span?.color,
            })
          }
          let sx = align === 'center' ? worldX + (node.w - lineW) / 2 : align === 'right' ? worldX + node.w - lineW : worldX
          for (const sg of segs) {
            ctx.font = `${sg.italic ? 'italic ' : ''}${sg.bold ? 700 : fw} ${fs}px ${ff}`
            ctx.fillStyle = sg.color || baseFill
            ctx.fillText(sg.ch, sx, curY)
            if (sg.underline || sg.strike) {
              ctx.save()
              ctx.strokeStyle = sg.color || (typeof baseFill === 'string' ? baseFill : node.fill)
              ctx.lineWidth = Math.max(1, fs * 0.06)
              const ly = sg.underline ? curY + fs * 1.08 : curY + fs * 0.55
              ctx.beginPath()
              ctx.moveTo(sx, ly)
              ctx.lineTo(sx + sg.w, ly)
              ctx.stroke()
              ctx.restore()
            }
            sx += sg.w
          }
          ctx.font = `${fi}${fw} ${fs}px ${ff}`
          ctx.fillStyle = baseFill
          ctx.textAlign = align
        }
        charCursor += line.length + 1
        curY += lh + (line === '' ? pGap : 0)
      }
    } else if (node.type === 'image') {
      drawRoundedRectPath(ctx, worldX, worldY, node.w, node.h, node.radius, node.cornerRadii)
      ctx.save()
      ctx.clip()
      const img = node.imageSrc ? this.getImage(node.imageSrc) : null
      if (img) {
        const fit = node.imageFit ?? 'cover'
        if (fit === 'tile') {
          const pat = ctx.createPattern(img, 'repeat')
          if (pat) {
            ctx.fillStyle = pat
            ctx.fillRect(worldX, worldY, node.w, node.h)
          }
        } else {
          const ir = img.naturalWidth / Math.max(1, img.naturalHeight)
          const br = node.w / Math.max(1, node.h)
          let dw = node.w
          let dh = node.h
          let dx = worldX
          let dy = worldY
          if (fit !== 'fill') {
            if ((fit === 'cover' && ir > br) || (fit === 'contain' && ir < br)) {
              dw = node.h * ir
              dx = worldX - (dw - node.w) / 2
            } else {
              dh = node.w / ir
              dy = worldY - (dh - node.h) / 2
            }
          }
          ctx.drawImage(img, dx, dy, dw, dh)
        }
      } else {
        ctx.fillStyle = '#18181B'
        ctx.fillRect(worldX, worldY, node.w, node.h)
      }
      ctx.restore()
      ctx.shadowColor = 'transparent'
      this.paintShapeStrokes(ctx, node, () => drawRoundedRectPath(ctx, worldX, worldY, node.w, node.h, node.radius, node.cornerRadii))
    } else {
      // Frame, Section, or Rect
      const trace = () => drawRoundedRectPath(ctx, worldX, worldY, node.w, node.h, node.radius, node.cornerRadii)
      this.paintShapeFills(ctx, node, worldX, worldY, trace)
      ctx.shadowColor = 'transparent'

      // Inner shadow support
      const innerEffect = activeEffects.find((ef) => ef.type === 'inner-shadow')
      if (innerEffect) {
        ctx.save()
        trace()
        ctx.clip()
        ctx.shadowColor = innerEffect.color || 'rgba(0,0,0,0.55)'
        ctx.shadowBlur = innerEffect.blur
        ctx.shadowOffsetX = innerEffect.x
        ctx.shadowOffsetY = innerEffect.y
        ctx.strokeStyle = innerEffect.color || 'rgba(0,0,0,0.55)'
        ctx.lineWidth = Math.max(2, innerEffect.blur * 0.6)
        trace()
        ctx.stroke()
        ctx.restore()
      }

      // Layout grid inside Frame (exact FigCraft look!)
      if (!isExport && node.type === 'frame' && node.showGrid) {
        ctx.save()
        trace()
        ctx.clip()
        const step = Math.max(4, node.gridSize || 10)
        ctx.strokeStyle = 'rgba(255, 72, 92, 0.14)'
        ctx.lineWidth = 1 / this.zoom
        ctx.beginPath()
        for (let gx = step; gx < node.w; gx += step) {
          ctx.moveTo(worldX + gx, worldY)
          ctx.lineTo(worldX + gx, worldY + node.h)
        }
        for (let gy = step; gy < node.h; gy += step) {
          ctx.moveTo(worldX, worldY + gy)
          ctx.lineTo(worldX + node.w, worldY + gy)
        }
        ctx.stroke()
        ctx.restore()
      }

      this.paintShapeStrokes(ctx, node, trace)
    }

    ctx.restore()
  }

  private renderSubtree(ctx: CanvasRenderingContext2D, allNodes: BioNode[], node: BioNode, worldX: number, worldY: number, isExport = false) {
    if (!node.visible) return
    this.drawNode(ctx, node, worldX, worldY, isExport)
    if (node.type === 'frame' || node.type === 'group') {
      const children = allNodes.filter((c) => c.parentId === node.id && c.visible)
      if (children.length > 0) {
        ctx.save()
        if (node.type === 'frame' && node.clipContent) {
          drawRoundedRectPath(ctx, worldX, worldY, node.w, node.h, node.radius, node.cornerRadii)
          ctx.clip()
        }
        for (const child of children) {
          this.renderSubtree(ctx, allNodes, child, worldX + child.x, worldY + child.y, isExport)
        }
        ctx.restore()
      }
    }
  }

  private render() {
    const ctx = this.ctx
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0)

    // Page background
    ctx.fillStyle = this.page.bg || '#000000'
    ctx.fillRect(0, 0, this.width, this.height)

    // World space pass
    ctx.save()
    ctx.translate(this.panX, this.panY)
    ctx.scale(this.zoom, this.zoom)

    const allNodes = this.draftNode ? [...this.page.nodes, this.draftNode] : this.page.nodes
    const topLevel = allNodes.filter((n) => !n.parentId)

    for (const node of topLevel) {
      this.renderSubtree(ctx, allNodes, node, node.x, node.y, false)
    }

    // Live Pencil freehand stroke preview
    if (this.freehandPoints.length >= 2) {
      ctx.save()
      ctx.strokeStyle = '#F4F4F5'
      ctx.lineWidth = 2 / this.zoom
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      ctx.beginPath()
      ctx.moveTo(this.freehandPoints[0].x, this.freehandPoints[0].y)
      for (let i = 1; i < this.freehandPoints.length; i++) {
        ctx.lineTo(this.freehandPoints[i].x, this.freehandPoints[i].y)
      }
      ctx.stroke()
      ctx.restore()
    }

    // Live Pen vector path preview
    if (this.penPoints.length > 0) {
      ctx.save()
      ctx.strokeStyle = ACCENT
      ctx.lineWidth = 1.5 / this.zoom
      ctx.beginPath()
      ctx.moveTo(this.penPoints[0].x, this.penPoints[0].y)
      for (let i = 1; i < this.penPoints.length; i++) {
        ctx.lineTo(this.penPoints[i].x, this.penPoints[i].y)
      }
      if (this.penCursorWorld) {
        ctx.lineTo(this.penCursorWorld.x, this.penCursorWorld.y)
      }
      ctx.stroke()
      for (const pt of this.penPoints) {
        ctx.beginPath()
        ctx.arc(pt.x, pt.y, 3.5 / this.zoom, 0, Math.PI * 2)
        ctx.fillStyle = '#FFFFFF'
        ctx.fill()
        ctx.strokeStyle = ACCENT
        ctx.lineWidth = 1.5 / this.zoom
        ctx.stroke()
      }
      ctx.restore()
    }

    // Smart snap guides
    if (this.snapGuides.length > 0) {
      ctx.save()
      ctx.strokeStyle = SNAP_COLOR
      ctx.lineWidth = 1 / this.zoom
      ctx.beginPath()
      for (const g of this.snapGuides) {
        if (g.axis === 'x') {
          ctx.moveTo(g.pos, g.from)
          ctx.lineTo(g.pos, g.to)
        } else {
          ctx.moveTo(g.from, g.pos)
          ctx.lineTo(g.to, g.pos)
        }
      }
      ctx.stroke()
      ctx.restore()
    }

    ctx.restore()

    // Screen-space UI overlays (crisp 1px regardless of zoom!)
    // 1) Frame labels
    ctx.save()
    ctx.font = '500 11px Inter, system-ui, sans-serif'
    ctx.textBaseline = 'bottom'
    for (const node of topLevel) {
      if (node.type !== 'frame' || !node.visible) continue
      const tl = this.worldToScreen(node.x, node.y)
      const isSel = this.selectedIds.includes(node.id)
      ctx.fillStyle = isSel ? ACCENT : '#71717A'
      ctx.fillText(node.name, tl.x, tl.y - 6)
    }
    ctx.restore()

    // 2) Hover outline
    if (this.hoveredId && !this.selectedIds.includes(this.hoveredId) && this.mode === 'idle') {
      const hNode = this.page.nodes.find((n) => n.id === this.hoveredId)
      if (hNode && hNode.visible) {
        const b = this.getWorldRect(hNode)
        const tl = this.worldToScreen(b.x, b.y)
        const br = this.worldToScreen(b.x + b.w, b.y + b.h)
        ctx.save()
        ctx.strokeStyle = 'rgba(228, 228, 231, 0.55)'
        ctx.lineWidth = 1
        ctx.strokeRect(tl.x + 0.5, tl.y + 0.5, br.x - tl.x, br.y - tl.y)
        ctx.restore()
      }
    }

    // 3) Selection box, 8 resize handles, corner-radius dots & dimension pill
    if (this.selectedIds.length > 0) {
      for (const id of this.selectedIds) {
        const n = this.page.nodes.find((item) => item.id === id)
        if (!n || !n.visible) continue
        const b = this.getWorldRect(n)
        const tl = this.worldToScreen(b.x, b.y)
        const br = this.worldToScreen(b.x + b.w, b.y + b.h)
        const sw = br.x - tl.x
        const sh = br.y - tl.y

        ctx.save()
        ctx.strokeStyle = ACCENT
        ctx.lineWidth = 1.5
        ctx.strokeRect(tl.x, tl.y, sw, sh)

        if (this.selectedIds.length === 1 && !n.locked) {
          const cx = tl.x + sw / 2
          const cy = tl.y + sh / 2
          const handles: [number, number][] = [
            [tl.x, tl.y],
            [cx, tl.y],
            [br.x, tl.y],
            [br.x, cy],
            [br.x, br.y],
            [cx, br.y],
            [tl.x, br.y],
            [tl.x, cy],
          ]
          ctx.fillStyle = '#FFFFFF'
          ctx.strokeStyle = ACCENT
          ctx.lineWidth = 1.5
          for (const [hx, hy] of handles) {
            ctx.fillRect(hx - HANDLE_SIZE / 2, hy - HANDLE_SIZE / 2, HANDLE_SIZE, HANDLE_SIZE)
            ctx.strokeRect(hx - HANDLE_SIZE / 2, hy - HANDLE_SIZE / 2, HANDLE_SIZE, HANDLE_SIZE)
          }

          // Corner-radius circular handle (matching FigCraft screenshot #3!)
          if ((n.type === 'rect' || n.type === 'frame' || n.type === 'image') && sw >= 44 && sh >= 44) {
            const inset = Math.max(12, Math.min(36, n.radius * this.zoom + 12))
            ctx.beginPath()
            ctx.arc(tl.x + inset, tl.y + inset, 3.8, 0, Math.PI * 2)
            ctx.fillStyle = '#FFFFFF'
            ctx.fill()
            ctx.strokeStyle = ACCENT
            ctx.lineWidth = 1.4
            ctx.stroke()
          }

          // Blue W × H (or rotation angle) dimension badge below selection
          const label =
            this.mode === 'rotate'
              ? `${Math.round(n.rotation ?? 0)}°`
              : `${Math.round(n.w)} × ${Math.round(n.h)}`
          ctx.font = '600 10.5px JetBrains Mono, monospace'
          const tw = ctx.measureText(label).width
          const pillW = tw + 12
          const pillH = 18
          const px = cx - pillW / 2
          const py = br.y + 8
          drawRoundedRectPath(ctx, px, py, pillW, pillH, 4)
          ctx.fillStyle = ACCENT
          ctx.fill()
          ctx.fillStyle = '#FFFFFF'
          ctx.textAlign = 'center'
          ctx.textBaseline = 'middle'
          ctx.fillText(label, cx, py + pillH / 2 + 0.5)
        }
        ctx.restore()
      }

      // Unified multi-selection bounding box + 8 handles + W × H pill
      if (this.selectedIds.length > 1) {
        const mb = this.getSelectionWorldBounds()
        if (mb) {
          const tl = this.worldToScreen(mb.x, mb.y)
          const br = this.worldToScreen(mb.x + mb.w, mb.y + mb.h)
          const sw = br.x - tl.x
          const sh = br.y - tl.y
          const cx = tl.x + sw / 2
          const cy = tl.y + sh / 2
          ctx.save()
          ctx.strokeStyle = ACCENT
          ctx.lineWidth = 1.5
          ctx.strokeRect(tl.x, tl.y, sw, sh)
          const handles: [number, number][] = [
            [tl.x, tl.y], [cx, tl.y], [br.x, tl.y], [br.x, cy],
            [br.x, br.y], [cx, br.y], [tl.x, br.y], [tl.x, cy],
          ]
          ctx.fillStyle = '#FFFFFF'
          for (const [hx, hy] of handles) {
            ctx.fillRect(hx - HANDLE_SIZE / 2, hy - HANDLE_SIZE / 2, HANDLE_SIZE, HANDLE_SIZE)
            ctx.strokeRect(hx - HANDLE_SIZE / 2, hy - HANDLE_SIZE / 2, HANDLE_SIZE, HANDLE_SIZE)
          }
          const label = `${Math.round(mb.w)} × ${Math.round(mb.h)}`
          ctx.font = '600 10.5px JetBrains Mono, monospace'
          const tw = ctx.measureText(label).width
          const pillW = tw + 12
          drawRoundedRectPath(ctx, cx - pillW / 2, br.y + 8, pillW, 18, 4)
          ctx.fillStyle = ACCENT
          ctx.fill()
          ctx.fillStyle = '#FFFFFF'
          ctx.textAlign = 'center'
          ctx.textBaseline = 'middle'
          ctx.fillText(label, cx, br.y + 17.5)
          ctx.restore()
        }
      }
    }

    // 3b) Vector Point Edit Mode overlay (anchors + Bezier tangent handles)
    if (this.vectorEditNodeId) {
      const vn = this.page.nodes.find((n) => n.id === this.vectorEditNodeId)
      if (vn?.points && vn.points.length >= 2) {
        const box = this.getWorldRect(vn)
        ctx.save()
        for (let i = 0; i < vn.points.length; i++) {
          const pt = vn.points[i]
          const as = this.worldToScreen(box.x + pt.x * box.w, box.y + pt.y * box.h)
          if (pt.inX !== undefined && pt.inY !== undefined) {
            const hs = this.worldToScreen(box.x + pt.inX * box.w, box.y + pt.inY * box.h)
            ctx.strokeStyle = ACCENT
            ctx.lineWidth = 1
            ctx.beginPath()
            ctx.moveTo(as.x, as.y)
            ctx.lineTo(hs.x, hs.y)
            ctx.stroke()
            ctx.beginPath()
            ctx.arc(hs.x, hs.y, 3.5, 0, Math.PI * 2)
            ctx.fillStyle = '#FFFFFF'
            ctx.fill()
            ctx.stroke()
          }
          if (pt.outX !== undefined && pt.outY !== undefined) {
            const hs = this.worldToScreen(box.x + pt.outX * box.w, box.y + pt.outY * box.h)
            ctx.strokeStyle = ACCENT
            ctx.lineWidth = 1
            ctx.beginPath()
            ctx.moveTo(as.x, as.y)
            ctx.lineTo(hs.x, hs.y)
            ctx.stroke()
            ctx.beginPath()
            ctx.arc(hs.x, hs.y, 3.5, 0, Math.PI * 2)
            ctx.fillStyle = '#FFFFFF'
            ctx.fill()
            ctx.stroke()
          }
          const isSelV = i === this.selectedVertexIdx
          ctx.fillStyle = isSelV ? ACCENT : '#FFFFFF'
          ctx.strokeStyle = isSelV ? '#FFFFFF' : ACCENT
          ctx.lineWidth = 1.5
          ctx.fillRect(as.x - 4, as.y - 4, 8, 8)
          ctx.strokeRect(as.x - 4, as.y - 4, 8, 8)
        }
        ctx.restore()
      }
    }

    // 3c) Alt Hover Red Distance Measurement Guides (exact Figma Alt-measure!)
    if (this.altDown && this.selectedIds.length >= 1 && this.mode === 'idle') {
      const selBox = this.getSelectionWorldBounds()
      const hovNode = this.hoveredId && !this.selectedIds.includes(this.hoveredId)
        ? this.page.nodes.find((n) => n.id === this.hoveredId && n.visible)
        : null
      const selFirst = this.page.nodes.find((n) => n.id === this.selectedIds[0])
      const targetNode = hovNode ?? (selFirst?.parentId ? this.page.nodes.find((n) => n.id === selFirst.parentId) : null)
      if (selBox && targetNode) {
        const tb = this.getWorldRect(targetNode)
        const drawDistLine = (x1: number, y1: number, x2: number, y2: number, val: number) => {
          const dist = Math.round(Math.abs(val))
          if (dist <= 0) return
          const p1 = this.worldToScreen(x1, y1)
          const p2 = this.worldToScreen(x2, y2)
          ctx.save()
          ctx.strokeStyle = DIST_COLOR
          ctx.lineWidth = 1
          ctx.beginPath()
          ctx.moveTo(p1.x, p1.y)
          ctx.lineTo(p2.x, p2.y)
          ctx.stroke()
          const mx = (p1.x + p2.x) / 2
          const my = (p1.y + p2.y) / 2
          const lbl = `${dist}`
          ctx.font = '600 10px JetBrains Mono, monospace'
          const tw = ctx.measureText(lbl).width + 8
          drawRoundedRectPath(ctx, mx - tw / 2, my - 8, tw, 16, 3)
          ctx.fillStyle = DIST_COLOR
          ctx.fill()
          ctx.fillStyle = '#FFFFFF'
          ctx.textAlign = 'center'
          ctx.textBaseline = 'middle'
          ctx.fillText(lbl, mx, my + 0.5)
          ctx.restore()
        }
        const midX = selBox.x + selBox.w / 2
        const midY = selBox.y + selBox.h / 2
        // Inside target (e.g. parent frame) vs outside target
        const inside =
          selBox.x >= tb.x && selBox.y >= tb.y && selBox.x + selBox.w <= tb.x + tb.w && selBox.y + selBox.h <= tb.y + tb.h
        if (inside) {
          drawDistLine(tb.x, midY, selBox.x, midY, selBox.x - tb.x)
          drawDistLine(selBox.x + selBox.w, midY, tb.x + tb.w, midY, tb.x + tb.w - (selBox.x + selBox.w))
          drawDistLine(midX, tb.y, midX, selBox.y, selBox.y - tb.y)
          drawDistLine(midX, selBox.y + selBox.h, midX, tb.y + tb.h, tb.y + tb.h - (selBox.y + selBox.h))
        } else {
          if (selBox.x + selBox.w < tb.x) drawDistLine(selBox.x + selBox.w, midY, tb.x, midY, tb.x - (selBox.x + selBox.w))
          else if (tb.x + tb.w < selBox.x) drawDistLine(tb.x + tb.w, midY, selBox.x, midY, selBox.x - (tb.x + tb.w))
          if (selBox.y + selBox.h < tb.y) drawDistLine(midX, selBox.y + selBox.h, midX, tb.y, tb.y - (selBox.y + selBox.h))
          else if (tb.y + tb.h < selBox.y) drawDistLine(midX, tb.y + tb.h, midX, selBox.y, selBox.y - (tb.y + tb.h))
        }
      }
    }

    // 4) Marquee rectangle
    if (this.marqueeRect) {
      const tl = this.worldToScreen(this.marqueeRect.x, this.marqueeRect.y)
      const br = this.worldToScreen(this.marqueeRect.x + this.marqueeRect.w, this.marqueeRect.y + this.marqueeRect.h)
      ctx.save()
      ctx.fillStyle = 'rgba(255, 255, 255, 0.08)'
      ctx.strokeStyle = ACCENT
      ctx.lineWidth = 1
      ctx.fillRect(tl.x, tl.y, br.x - tl.x, br.y - tl.y)
      ctx.strokeRect(tl.x + 0.5, tl.y + 0.5, br.x - tl.x, br.y - tl.y)
      ctx.restore()
    }

    // 5) Rulers & Custom Cyan Guides (Shift+R)
    if (this.showRulers) {
      const guides = this.page.guides ?? []
      ctx.save()
      ctx.strokeStyle = GUIDE_COLOR
      ctx.lineWidth = 1
      for (const g of guides) {
        ctx.beginPath()
        if (g.axis === 'h') {
          const gy = Math.round(this.worldToScreen(0, g.pos).y) + 0.5
          ctx.moveTo(RULER_SIZE, gy)
          ctx.lineTo(this.width, gy)
        } else {
          const gx = Math.round(this.worldToScreen(g.pos, 0).x) + 0.5
          ctx.moveTo(gx, RULER_SIZE)
          ctx.lineTo(gx, this.height)
        }
        ctx.stroke()
      }

      // Ruler bars
      ctx.fillStyle = '#0B0B0E'
      ctx.fillRect(0, 0, this.width, RULER_SIZE)
      ctx.fillRect(0, 0, RULER_SIZE, this.height)
      ctx.strokeStyle = '#222228'
      ctx.beginPath()
      ctx.moveTo(0, RULER_SIZE - 0.5)
      ctx.lineTo(this.width, RULER_SIZE - 0.5)
      ctx.moveTo(RULER_SIZE - 0.5, 0)
      ctx.lineTo(RULER_SIZE - 0.5, this.height)
      ctx.stroke()

      // Adaptive tick step
      const rawStep = 80 / this.zoom
      const steps = [10, 25, 50, 100, 250, 500, 1000, 2500]
      const step = steps.find((s) => s >= rawStep) ?? 2500
      ctx.fillStyle = '#71717A'
      ctx.strokeStyle = '#32323A'
      ctx.font = '500 9px JetBrains Mono, monospace'
      ctx.textBaseline = 'top'
      ctx.textAlign = 'left'

      const startWX = Math.floor(this.screenToWorld(RULER_SIZE, 0).x / step) * step
      const endWX = this.screenToWorld(this.width, 0).x
      for (let wx = startWX; wx <= endWX; wx += step) {
        const sx = Math.round(this.worldToScreen(wx, 0).x) + 0.5
        if (sx < RULER_SIZE) continue
        ctx.beginPath()
        ctx.moveTo(sx, RULER_SIZE - 6)
        ctx.lineTo(sx, RULER_SIZE)
        ctx.stroke()
        ctx.fillText(String(Math.round(wx)), sx + 3, 4)
      }

      const startWY = Math.floor(this.screenToWorld(0, RULER_SIZE).y / step) * step
      const endWY = this.screenToWorld(0, this.height).y
      ctx.textBaseline = 'bottom'
      for (let wy = startWY; wy <= endWY; wy += step) {
        const sy = Math.round(this.worldToScreen(0, wy).y) + 0.5
        if (sy < RULER_SIZE) continue
        ctx.beginPath()
        ctx.moveTo(RULER_SIZE - 6, sy)
        ctx.lineTo(RULER_SIZE, sy)
        ctx.stroke()
        ctx.save()
        ctx.translate(3, sy + 3)
        ctx.rotate(Math.PI / 2)
        ctx.fillText(String(Math.round(wy)), 0, 0)
        ctx.restore()
      }

      // Corner cap so scrolling numbers never overlap the ruler intersection
      ctx.fillStyle = '#0B0B0E'
      ctx.fillRect(0, 0, RULER_SIZE, RULER_SIZE)
      ctx.strokeStyle = '#222228'
      ctx.beginPath()
      ctx.moveTo(0, RULER_SIZE - 0.5)
      ctx.lineTo(RULER_SIZE, RULER_SIZE - 0.5)
      ctx.moveTo(RULER_SIZE - 0.5, 0)
      ctx.lineTo(RULER_SIZE - 0.5, RULER_SIZE)
      ctx.stroke()
      ctx.restore()
    }

    // 6) Eyedropper Loupe Ring
    if (this.tool === 'eyedropper' && this.cursorScreen) {
      const { sx, sy } = this.cursorScreen
      ctx.save()
      ctx.beginPath()
      ctx.arc(sx, sy, 18, 0, Math.PI * 2)
      ctx.strokeStyle = this.eyedropperHex
      ctx.lineWidth = 6
      ctx.stroke()
      ctx.beginPath()
      ctx.arc(sx, sy, 21, 0, Math.PI * 2)
      ctx.strokeStyle = '#FFFFFF'
      ctx.lineWidth = 1.5
      ctx.stroke()
      drawRoundedRectPath(ctx, sx - 28, sy + 26, 56, 18, 4)
      ctx.fillStyle = '#0B0B0E'
      ctx.fill()
      ctx.strokeStyle = '#2E2E36'
      ctx.lineWidth = 1
      ctx.stroke()
      ctx.fillStyle = '#F4F4F5'
      ctx.font = '600 10px JetBrains Mono, monospace'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(this.eyedropperHex, sx, sy + 35.5)
      ctx.restore()
    }
  }

  /** Export a specific Frame (or the entire page bounds) as a crisp 1x/2x PNG data URL. */
  exportPng(
    targetNodeId?: string | null,
    scale = 2,
    mimeType: 'image/png' | 'image/webp' = 'image/png',
    quality = 0.92,
  ): string | null {
    const target = targetNodeId ? this.page.nodes.find((n) => n.id === targetNodeId) : null
    const off = document.createElement('canvas')
    const ctx = off.getContext('2d')
    if (!ctx) return null

    if (target) {
      const w = Math.max(1, Math.round(target.w))
      const h = Math.max(1, Math.round(target.h))
      off.width = Math.round(w * scale)
      off.height = Math.round(h * scale)
      ctx.scale(scale, scale)
      this.renderSubtree(ctx, this.page.nodes, target, 0, 0, true)
      return mimeType === 'image/webp' ? off.toDataURL('image/webp', quality) : off.toDataURL('image/png')
    }

    const visible = this.page.nodes.filter((n) => n.visible)
    if (visible.length === 0) return null
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (const n of visible) {
      const b = this.getWorldRect(n)
      if (b.x < minX) minX = b.x
      if (b.y < minY) minY = b.y
      if (b.x + b.w > maxX) maxX = b.x + b.w
      if (b.y + b.h > maxY) maxY = b.y + b.h
    }
    const w = Math.max(1, Math.round(maxX - minX))
    const h = Math.max(1, Math.round(maxY - minY))
    off.width = Math.round(w * scale)
    off.height = Math.round(h * scale)
    ctx.scale(scale, scale)
    ctx.fillStyle = this.page.bg || '#000000'
    ctx.fillRect(0, 0, w, h)
    for (const n of visible.filter((x) => !x.parentId)) {
      this.renderSubtree(ctx, visible, n, n.x - minX, n.y - minY, true)
    }
    return mimeType === 'image/webp' ? off.toDataURL('image/webp', quality) : off.toDataURL('image/png')
  }
}
