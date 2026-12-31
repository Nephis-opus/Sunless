import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type {
  BioBlendMode,
  BioConstraintH,
  BioConstraintV,
  BioDropShadow,
  BioFillLayer,
  BioNode,
  BioPage,
  BioStrokeLayer,
  BioVariable,
  OrbitBioProject,
} from '../../../shared/orbit'
import { desk } from '../../lib/desk'
import { BioCanvasEngine, type BioTool } from './bio/BioCanvasEngine'
import { OrbitCollabButton, useCollabState } from './OrbitCollabButton'
import {
  IconActions,
  IconAlignBottom,
  IconAlignCenterH,
  IconAlignCenterV,
  IconAlignLeft,
  IconAlignRight,
  IconAlignTop,
  IconAngle,
  IconArrow,
  IconAutoHeight,
  IconAutoWidth,
  IconCheck,
  IconChevronDown,
  IconCollapsePanel,
  IconComment,
  IconComponents,
  IconCornerRadius,
  IconCorners,
  IconDuplicate,
  IconEllipse,
  IconEye,
  IconEyeOff,
  IconFixedSize,
  IconFlipH,
  IconFlipV,
  IconFrame,
  IconGrid,
  IconHand,
  IconImage,
  IconLetterSpacing,
  IconLine,
  IconLineHeight,
  IconLink,
  IconLock,
  IconMove,
  IconOpacity,
  IconParagraphSpacing,
  IconPen,
  IconPencil,
  IconPolygon,
  IconRect,
  IconRotate90,
  IconScale,
  IconSearch,
  IconSection,
  IconSlice,
  IconStar,
  IconSunEffect,
  IconText,
  IconTextAlignCenter,
  IconTextAlignJustify,
  IconTextAlignLeft,
  IconTextAlignRight,
  IconTextVerticalBottom,
  IconTextVerticalMiddle,
  IconTextVerticalTop,
  IconTrash,
  IconUnlock,
  IconVariablesDots,
} from './bio/BioIcons'
import {
  BIO_ASSET_BLOCKS,
  BIO_TEMPLATE_PRESETS,
  bioUid,
  compileBioPageToHtml,
  countLocalBioAssetImages,
  createBlankBioProject,
  listCustomGoogleFonts,
} from './bio/bioTemplates'
import { importSvgToBioNodes } from './bio/svgImporter'
import { estimateTextStyleFromVectorNode, replaceNodeTextPreservingStyle } from '../../../shared/bioTextMetrics'
import { BioColorPicker, pushRecentColor } from './bio/BioColorPicker'
import { BIO_FONT_CATALOG, ensureGoogleFontLoaded } from './bio/bioFonts'
import {
  applyAutoLayout,
  applyConstraintsOnResize,
  computeBooleanNode,
  distributeNodes,
  exportBioPageToSvg,
} from './bio/bioLayoutEngine'

const BLEND_MODES: { label: string; value: BioBlendMode }[] = [
  { label: 'Pass through', value: 'source-over' },
  { label: 'Multiply', value: 'multiply' },
  { label: 'Screen', value: 'screen' },
  { label: 'Overlay', value: 'overlay' },
  { label: 'Darken', value: 'darken' },
  { label: 'Lighten', value: 'lighten' },
  { label: 'Color dodge', value: 'color-dodge' },
  { label: 'Color burn', value: 'color-burn' },
  { label: 'Hard light', value: 'hard-light' },
  { label: 'Soft light', value: 'soft-light' },
  { label: 'Difference', value: 'difference' },
  { label: 'Exclusion', value: 'exclusion' },
]

type RailTab = 'file' | 'assets'
type StudioMode = 'draw' | 'design' | 'code'
type DockMenu = null | 'move' | 'frame' | 'shape' | 'pen' | 'components'
type TemplateFilter = 'All' | 'Character Bios' | 'Banners' | 'Series' | 'Minimal'

const FONT_WEIGHTS = [
  { label: 'Thin', value: 100 },
  { label: 'Light', value: 300 },
  { label: 'Regular', value: 400 },
  { label: 'Medium', value: 500 },
  { label: 'Semi Bold', value: 600 },
  { label: 'Bold', value: 700 },
  { label: 'Extra Bold', value: 800 },
  { label: 'Black', value: 900 },
]

function renderNodeIcon(type: BioNode['type'], size = 13) {
  switch (type) {
    case 'frame': return <IconFrame size={size} />
    case 'group': return <IconComponents size={size} />
    case 'section': return <IconSection size={size} />
    case 'slice': return <IconSlice size={size} />
    case 'rect': return <IconRect size={size} />
    case 'ellipse': return <IconEllipse size={size} />
    case 'line': return <IconLine size={size} />
    case 'arrow': return <IconArrow size={size} />
    case 'polygon': return <IconPolygon size={size} />
    case 'star': return <IconStar size={size} />
    case 'path': return <IconPen size={size} />
    case 'text': return <IconText size={size} />
    case 'image': return <IconImage size={size} />
    case 'comment': return <IconComment size={size} />
  }
}

function BioSelect<T extends string | number>({
  value,
  options,
  onChange,
  style,
}: {
  value: T
  options: { label: string; value: T; fontFamily?: string }[]
  onChange: (next: T) => void
  style?: React.CSSProperties
}) {
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState<{ left: number; top: number; width: number; flipUp: boolean } | null>(null)
  const btnRef = useRef<HTMLButtonElement | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)

  const current = options.find((o) => o.value === value) ?? options[0]

  useEffect(() => {
    if (!open) return
    const updatePos = () => {
      const r = btnRef.current?.getBoundingClientRect()
      if (!r) return
      const estH = Math.min(260, options.length * 32 + 12)
      const spaceBelow = window.innerHeight - r.bottom - 12
      const flipUp = spaceBelow < estH && r.top > estH
      setPos({
        left: r.left,
        top: flipUp ? r.top - 4 : r.bottom + 4,
        width: Math.max(120, r.width),
        flipUp,
      })
    }
    updatePos()
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node
      if (btnRef.current?.contains(t) || menuRef.current?.contains(t)) return
      setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    window.addEventListener('resize', updatePos)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('resize', updatePos)
    }
  }, [open, options.length])

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        className={`bio-cselect-btn${open ? ' open' : ''}`}
        style={style}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="bio-cselect-val" style={current?.fontFamily ? { fontFamily: current.fontFamily } : undefined}>
          {current?.label ?? String(value)}
        </span>
        <IconChevronDown size={10} />
      </button>
      {open &&
        pos &&
        createPortal(
          <div
            ref={menuRef}
            className="bio-cselect-menu"
            style={{
              left: pos.left,
              top: pos.top,
              minWidth: pos.width,
              transform: pos.flipUp ? 'translateY(-100%)' : undefined,
            }}
          >
            {options.map((opt) => {
              const active = opt.value === value
              return (
                <button
                  key={String(opt.value)}
                  type="button"
                  className={active ? 'active' : ''}
                  onClick={() => {
                    onChange(opt.value)
                    setOpen(false)
                  }}
                >
                  <span className="bio-fly-chk">{active && <IconCheck size={12} />}</span>
                  <span className="bio-fly-lbl" style={opt.fontFamily ? { fontFamily: opt.fontFamily } : undefined}>
                    {opt.label}
                  </span>
                </button>
              )
            })}
          </div>,
          document.body,
        )}
    </>
  )
}

function ScrubNumber({
  prefix,
  suffix,
  value,
  min,
  max,
  step = 1,
  compact,
  style,
  onChange,
  onCommit,
}: {
  prefix: ReactNode
  suffix?: string
  value: number
  min?: number
  max?: number
  step?: number
  compact?: boolean
  style?: React.CSSProperties
  onChange: (next: number) => void
  onCommit?: (next: number) => void
}) {
  const clamp = (v: number) => {
    let out = v
    if (min !== undefined) out = Math.max(min, out)
    if (max !== undefined) out = Math.min(max, out)
    return out
  }

  const handleScrubDown = (e: React.PointerEvent<HTMLSpanElement>) => {
    if (e.button !== 0) return
    e.preventDefault()
    const el = e.currentTarget
    el.setPointerCapture(e.pointerId)
    const startX = e.clientX
    const startVal = value
    let lastVal = value

    const onMove = (ev: PointerEvent) => {
      const mult = ev.shiftKey ? 5 : 1
      const delta = Math.round((ev.clientX - startX) * 0.5 * mult) * step
      const next = clamp(startVal + delta)
      if (next !== lastVal) {
        lastVal = next
        onChange(next)
      }
    }

    const onUp = (ev: PointerEvent) => {
      try { el.releasePointerCapture(ev.pointerId) } catch {}
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      if (lastVal !== startVal) {
        onCommit?.(lastVal)
      }
    }

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  return (
    <label className={`bio-num${compact ? ' compact' : ''}`} style={style}>
      <span className="bio-scrub-handle" title="Drag left/right to adjust (Shift for faster)" onPointerDown={handleScrubDown}>
        {prefix}
      </span>
      <input
        type="number"
        min={min}
        max={max}
        step={step}
        value={Math.round(value)}
        onChange={(e) => {
          const parsed = Number(e.target.value)
          if (Number.isFinite(parsed)) onChange(clamp(parsed))
        }}
      />
      {suffix && <span className="bio-num-suf">{suffix}</span>}
    </label>
  )
}

function TemplatePreviewThumb({ tpl }: { tpl: (typeof BIO_TEMPLATE_PRESETS)[number] }) {
  const { frame, nodes } = useMemo(() => {
    const built = tpl.build()
    const pg = built.pages[0]
    const rootFrame = pg.nodes.find((n) => n.type === 'frame' && !n.parentId) ?? null
    return { frame: rootFrame, nodes: pg.nodes }
  }, [tpl])

  if (!frame) return null
  const children = nodes.filter((n) => n.parentId === frame.id && n.visible)
  return (
    <svg
      className="bio-template-svg"
      viewBox={`0 0 ${frame.w} ${frame.h}`}
      preserveAspectRatio="xMidYMid meet"
      aria-hidden="true"
    >
      <rect
        x={0}
        y={0}
        width={frame.w}
        height={frame.h}
        rx={frame.radius || 0}
        fill={frame.fillEnabled ? frame.fill : '#111113'}
        stroke={frame.strokeEnabled ? frame.stroke : 'none'}
        strokeWidth={frame.strokeEnabled ? Math.max(1, frame.strokeWidth) : 0}
      />
      {children.map((n) => {
        const op = Math.max(0, Math.min(1, n.opacity / 100))
        if (n.type === 'line') {
          return (
            <line
              key={n.id}
              x1={n.x}
              y1={n.y + n.h / 2}
              x2={n.x + n.w}
              y2={n.y + n.h / 2}
              stroke={n.strokeEnabled ? n.stroke : '#3f3f46'}
              strokeWidth={Math.max(1.5, n.strokeWidth)}
              opacity={op}
            />
          )
        }
        if (n.type === 'ellipse') {
          return (
            <ellipse
              key={n.id}
              cx={n.x + n.w / 2}
              cy={n.y + n.h / 2}
              rx={n.w / 2}
              ry={n.h / 2}
              fill={n.fillEnabled ? n.fill : 'none'}
              stroke={n.strokeEnabled ? n.stroke : 'none'}
              strokeWidth={n.strokeEnabled ? Math.max(1, n.strokeWidth) : 0}
              opacity={op}
            />
          )
        }
        if (n.type === 'text') {
          const fs = Math.max(10, n.fontSize ?? 14)
          const firstLine = (n.text ?? '').split('\n')[0].slice(0, 42)
          const tx = n.textAlign === 'center' ? n.x + n.w / 2 : n.textAlign === 'right' ? n.x + n.w : n.x
          const anchor = n.textAlign === 'center' ? 'middle' : n.textAlign === 'right' ? 'end' : 'start'
          return (
            <text
              key={n.id}
              x={tx}
              y={n.y + fs}
              fill={n.fillEnabled ? n.fill : '#f4f4f5'}
              fontSize={fs}
              fontWeight={n.fontWeight ?? 400}
              fontFamily={n.fontFamily || 'sans-serif'}
              textAnchor={anchor}
              opacity={op}
            >
              {firstLine}
            </text>
          )
        }
        return (
          <rect
            key={n.id}
            x={n.x}
            y={n.y}
            width={Math.max(1, n.w)}
            height={Math.max(1, n.h)}
            rx={n.radius || 0}
            fill={n.fillEnabled ? n.fill : 'none'}
            stroke={n.strokeEnabled ? n.stroke : 'none'}
            strokeWidth={n.strokeEnabled ? Math.max(1, n.strokeWidth) : 0}
            opacity={op}
          />
        )
      })}
    </svg>
  )
}

export function OrbitBioEditorView({
  say,
}: {
  say: (t: string) => void
}) {
  const [projects, setProjects] = useState<OrbitBioProject[]>([])
  const collab = useCollabState()
  const [openTabs, setOpenTabs] = useState<OrbitBioProject[]>([])
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null)
  const [view, setView] = useState<'home' | 'editor'>('home')
  const [templateFilter, setTemplateFilter] = useState<TemplateFilter>('All')
  const [templateSearch, setTemplateSearch] = useState('')
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  const confirmDeleteTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Studio UI state
  const [railTab, setRailTab] = useState<RailTab>('file')
  const [leftCollapsed, setLeftCollapsed] = useState(false)
  const [leftWidth, setLeftWidth] = useState(() => {
    try {
      const v = Number(localStorage.getItem('sunless:bio:left-width'))
      return Number.isFinite(v) && v >= 160 && v <= 420 ? v : 224
    } catch { return 224 }
  })
  const [rightWidth, setRightWidth] = useState(() => {
    try {
      const v = Number(localStorage.getItem('sunless:bio:right-width'))
      return Number.isFinite(v) && v >= 210 && v <= 460 ? v : 264
    } catch { return 264 }
  })
  const [resizingPanel, setResizingPanel] = useState<'left' | 'right' | null>(null)
  const startPanelResize = useCallback((side: 'left' | 'right', e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault()
    const startX = e.clientX
    const startW = side === 'left' ? leftWidth : rightWidth
    const minW = side === 'left' ? 160 : 210
    const maxW = side === 'left' ? 420 : 460
    let latest = startW
    setResizingPanel(side)
    const prevCursor = document.body.style.cursor
    const prevSelect = document.body.style.userSelect
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
    const onMove = (ev: PointerEvent) => {
      const delta = side === 'left' ? ev.clientX - startX : startX - ev.clientX
      latest = Math.max(minW, Math.min(maxW, Math.round(startW + delta)))
      if (side === 'left') setLeftWidth(latest)
      else setRightWidth(latest)
    }
    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      document.body.style.cursor = prevCursor
      document.body.style.userSelect = prevSelect
      setResizingPanel(null)
      try {
        localStorage.setItem(side === 'left' ? 'sunless:bio:left-width' : 'sunless:bio:right-width', String(latest))
      } catch {}
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }, [leftWidth, rightWidth])
  const [studioMode, setStudioMode] = useState<StudioMode>('design')
  const [variablesOpen, setVariablesOpen] = useState(false)
  const [actionsOpen, setActionsOpen] = useState(false)
  const [actionsQuery, setActionsQuery] = useState('')
  const [helpOpen, setHelpOpen] = useState(false)
  const [tool, setTool] = useState<BioTool>('select')
  const [openDockMenu, setOpenDockMenu] = useState<DockMenu>(null)
  const [zoomMenuOpen, setZoomMenuOpen] = useState(false)
  const [zoom, setZoom] = useState(1)
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [layerSearchOpen, setLayerSearchOpen] = useState(false)
  const [layerSearch, setLayerSearch] = useState('')
  const [independentCorners, setIndependentCorners] = useState(false)
  const [draggingFiles, setDraggingFiles] = useState(false)
  const [exportScale, setExportScale] = useState<1 | 2>(2)
  const [exportFormat, setExportFormat] = useState<'png' | 'webp' | 'svg' | 'html'>('png')
  const [uploadingToJanitor, setUploadingToJanitor] = useState(false)
  const [showRulers, setShowRulers] = useState(false)
  const [contextMenu, setContextMenu] = useState<{
    x: number
    y: number
    kind: 'canvas' | 'layer' | 'page'
    targetId: string | null
  } | null>(null)
  const [colorPicker, setColorPicker] = useState<{
    anchorRect: DOMRect
    target: 'page-bg' | 'fill' | 'stroke' | 'effect' | 'var'
    layerId?: string
    varId?: string
  } | null>(null)
  const [collapsedContainers, setCollapsedContainers] = useState<Set<string>>(() => new Set())
  const [dragLayerId, setDragLayerId] = useState<string | null>(null)
  const [dropLayerTarget, setDropLayerTarget] = useState<{ id: string; pos: 'before' | 'inside' | 'after' } | null>(null)
  const [renamingProject, setRenamingProject] = useState(false)
  const [renamingProjectVal, setRenamingProjectVal] = useState('')
  const [fontPickerOpen, setFontPickerOpen] = useState(false)
  const [fontSearch, setFontSearch] = useState('')
  const [textSelRange, setTextSelRange] = useState<{ start: number; end: number } | null>(null)
  const [richHighlightColor, setRichHighlightColor] = useState('#F472B6')
  const inspectorTextRef = useRef<HTMLTextAreaElement | null>(null)
  const fillImageInputRef = useRef<HTMLInputElement | null>(null)
  const fillImageTargetLayerRef = useRef<string | null>(null)
  const clipboardNodesRef = useRef<BioNode[]>([])
  const copiedStyleRef = useRef<Partial<BioNode> | null>(null)

  // Remember last picked tool per grouped dock slot
  const [lastMoveTool, setLastMoveTool] = useState<'select' | 'hand' | 'scale'>('select')
  const [lastFrameTool, setLastFrameTool] = useState<'frame' | 'section' | 'slice'>('frame')
  const [lastShapeTool, setLastShapeTool] = useState<'rect' | 'line' | 'arrow' | 'ellipse' | 'polygon' | 'star' | 'image'>('rect')
  const [lastPenTool, setLastPenTool] = useState<'pen' | 'pencil'>('pen')

  const pickTool = useCallback((t: BioTool) => {
    setTool(t)
    setOpenDockMenu(null)
    if (t === 'select' || t === 'hand' || t === 'scale') setLastMoveTool(t)
    else if (t === 'frame' || t === 'section' || t === 'slice') setLastFrameTool(t)
    else if (t === 'rect' || t === 'line' || t === 'arrow' || t === 'ellipse' || t === 'polygon' || t === 'star' || t === 'image') setLastShapeTool(t)
    else if (t === 'pen' || t === 'pencil') setLastPenTool(t)
  }, [])

  // Inline text editor overlay (also supports comments and converting outlined SVG vectors into live text)
  const [editingText, setEditingText] = useState<{
    nodeId: string
    x: number
    y: number
    w: number
    h: number
    zoom: number
    value: string
    mode: 'text' | 'comment' | 'vector-to-text'
    estFontFamily?: string
    estFontSize?: number
    estFontWeight?: number
    estLineHeight?: number
    estTextAlign?: 'left' | 'center' | 'right'
  } | null>(null)
  const [renamingLayerId, setRenamingLayerId] = useState<string | null>(null)
  const [renamingLayerVal, setRenamingLayerVal] = useState('')
  const [renamingPageId, setRenamingPageId] = useState<string | null>(null)
  const [renamingPageVal, setRenamingPageVal] = useState('')

  const pendingImagePosRef = useRef<{ x: number; y: number; parentId: string | null } | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const importProjectInputRef = useRef<HTMLInputElement | null>(null)
  const historyRef = useRef<Record<string, { past: BioNode[][]; future: BioNode[][] }>>({})
  const getPageHistory = useCallback((projectId: string, pageId: string) => {
    const key = `${projectId}:${pageId}`
    let bucket = historyRef.current[key]
    if (!bucket) {
      bucket = { past: [], future: [] }
      historyRef.current[key] = bucket
    }
    return bucket
  }, [])
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const engineRef = useRef<BioCanvasEngine | null>(null)
  const pendingSavesRef = useRef<Map<string, { proj: OrbitBioProject; timer: ReturnType<typeof setTimeout> }>>(new Map())

  const clearPendingSave = useCallback((projectId: string) => {
    const entry = pendingSavesRef.current.get(projectId)
    if (!entry) return
    clearTimeout(entry.timer)
    pendingSavesRef.current.delete(projectId)
  }, [])

  // Flush any pending debounced saves on unmount so edits are never lost when switching tabs
  useEffect(() => {
    const pendingMap = pendingSavesRef.current
    return () => {
      if (confirmDeleteTimerRef.current) clearTimeout(confirmDeleteTimerRef.current)
      for (const [, entry] of pendingMap) {
        clearTimeout(entry.timer)
        void (desk.call('orbit:bio:save', entry.proj) as Promise<OrbitBioProject>).catch(() => {})
      }
      pendingMap.clear()
    }
  }, [])

  useEffect(() => {
    void (desk.call('orbit:bio:list') as Promise<OrbitBioProject[]>)
      .then((list) => setProjects(Array.isArray(list) ? list : []))
      .catch(() => {})
  }, [])

  // Live Worker sync: instant canvas + Layers + openTabs updates when a Creator Hub Worker mutates a Bio project
  useEffect(() => {
    const off = desk.on('orbit:bio-live', (raw: unknown) => {
      const ev = raw as { project?: OrbitBioProject; deletedId?: string; openProjectId?: string; activePageId?: string } | null
      if (!ev) return
      if (ev.deletedId) {
        clearPendingSave(ev.deletedId)
        setProjects((prev) => prev.filter((p) => p.id !== ev.deletedId))
        setOpenTabs((prev) => {
          const next = prev.filter((p) => p.id !== ev.deletedId)
          setActiveProjectId((cur) => {
            if (cur !== ev.deletedId) return cur
            if (next.length > 0) return next[next.length - 1].id
            setView('home')
            return null
          })
          return next
        })
        return
      }
      if (ev.project) {
        clearPendingSave(ev.project.id)
        const incoming: OrbitBioProject = ev.activePageId
          ? { ...ev.project, activePageId: ev.activePageId }
          : ev.project
        setProjects((prev) => {
          const exists = prev.some((p) => p.id === incoming.id)
          return exists ? prev.map((p) => (p.id === incoming.id ? incoming : p)) : [incoming, ...prev]
        })
        setOpenTabs((prev) => {
          const inTabs = prev.some((p) => p.id === incoming.id)
          if (inTabs) return prev.map((p) => (p.id === incoming.id ? incoming : p))
          if (ev.openProjectId === incoming.id) return [...prev, incoming]
          return prev
        })
        if (ev.openProjectId) {
          setActiveProjectId(ev.openProjectId)
          setView('editor')
        }
        // Immediately push the new page to the live canvas engine if this project is currently active
        if (bioWorkerStateRef.current.activeProjectId === incoming.id || ev.openProjectId === incoming.id) {
          const pg = incoming.pages.find((p) => p.id === incoming.activePageId) ?? incoming.pages[0] ?? null
          if (pg && engineRef.current) {
            engineRef.current.setPage(pg, true)
          }
        }
      } else if (ev.openProjectId) {
        const target = bioWorkerStateRef.current.projects.find((p) => p.id === ev.openProjectId)
        if (target) {
          const nextProj = ev.activePageId ? { ...target, activePageId: ev.activePageId } : target
          setOpenTabs((prev) =>
            prev.some((p) => p.id === nextProj.id)
              ? prev.map((p) => (p.id === nextProj.id ? nextProj : p))
              : [...prev, nextProj],
          )
        }
        setActiveProjectId(ev.openProjectId)
        setView('editor')
      }
    })
    return () => { off?.() }
  }, [])

  // Live Worker RPC commands (selection read, SVG import, PNG preview render, SVG export, focus)
  const bioWorkerStateRef = useRef<{
    projects: OrbitBioProject[]
    openTabs: OrbitBioProject[]
    activeProjectId: string | null
    selectedIds: string[]
    view: 'home' | 'editor'
  }>({ projects: [], openTabs: [], activeProjectId: null, selectedIds: [], view: 'home' })
  bioWorkerStateRef.current = { projects, openTabs, activeProjectId, selectedIds, view }

  useEffect(() => {
    const off = desk.on('orbit:bio:worker-cmd', (raw: unknown) => {
      const cmd = raw as { reqId?: string; action?: string; payload?: Record<string, unknown> } | null
      if (!cmd?.reqId || !cmd.action) return
      const reqId = cmd.reqId
      const payload = cmd.payload ?? {}
      const reply = (res: Record<string, unknown>) => {
        void desk.call('orbit:bio:worker-cmd-reply', reqId, res).catch(() => {})
      }

      void (async () => {
        try {
          const st = bioWorkerStateRef.current
          const findProj = (id: string | null | undefined) =>
            id ? st.openTabs.find((p) => p.id === id) ?? st.projects.find((p) => p.id === id) ?? null : null
          const curActiveProj = findProj(st.activeProjectId)
          const curActivePage = curActiveProj?.pages.find((p) => p.id === curActiveProj.activePageId) ?? curActiveProj?.pages[0] ?? null
          const targetProj =
            (typeof payload.projectId === 'string' && payload.projectId ? findProj(payload.projectId) : null) ??
            curActiveProj ??
            st.openTabs[0] ??
            st.projects[0] ??
            null
          const targetPage =
            targetProj?.pages.find((p) => p.id === targetProj.activePageId) ?? targetProj?.pages[0] ?? null

          if (cmd.action === 'get_selection') {
            reply({
              ok: true,
              projectId: curActiveProj?.id ?? null,
              projectName: curActiveProj?.name ?? null,
              pageId: curActivePage?.id ?? null,
              selectedIds: st.selectedIds,
            })
            return
          }

          if (cmd.action === 'focus_node') {
            const nid = String(payload.nodeId || '')
            if (targetProj) {
              setOpenTabs((prev) =>
                prev.some((p) => p.id === targetProj.id) ? prev : [...prev, targetProj],
              )
              setActiveProjectId(targetProj.id)
              setView('editor')
            }
            if (nid) setSelectedIds([nid])
            reply({ ok: true, nodeId: nid })
            return
          }

          if (cmd.action === 'render_preview') {
            if (!targetProj || !targetPage) {
              reply({ ok: false, error: 'No active Bio Studio project/page.' })
              return
            }
            const needsOpen =
              st.view !== 'editor' ||
              curActiveProj?.id !== targetProj.id ||
              !st.openTabs.some((p) => p.id === targetProj.id) ||
              !engineRef.current
            if (needsOpen) {
              setOpenTabs((prev) =>
                prev.some((p) => p.id === targetProj.id)
                  ? prev.map((p) => (p.id === targetProj.id ? targetProj : p))
                  : [...prev, targetProj],
              )
              setActiveProjectId(targetProj.id)
              setView('editor')
              // Wait for canvas engine mount using setTimeout (never requestAnimationFrame, which stalls in background windows)
              const deadline = Date.now() + 2500
              while (!engineRef.current && Date.now() < deadline) {
                await new Promise((r) => setTimeout(r, 50))
              }
            }
            // Ensure engine holds the exact latest page state and all images finish loading before snapshotting
            if (engineRef.current) {
              engineRef.current.setPage(targetPage, true)
              await engineRef.current.waitForImages(2500)
              await new Promise((r) => setTimeout(r, 40))
            }
            const frameId =
              (typeof payload.frameId === 'string' && payload.frameId.trim()) ||
              targetPage.nodes.find((n) => n.type === 'frame' && !n.parentId)?.id ||
              null
            const scale = Math.max(1, Math.min(3, Number(payload.scale ?? 1) || 1))
            const mimeType: 'image/png' | 'image/webp' =
              payload.mimeType === 'image/webp' ? 'image/webp' : 'image/png'
            const quality =
              typeof payload.quality === 'number' && payload.quality > 0 && payload.quality <= 1
                ? payload.quality
                : 0.92
            const dataUrl = engineRef.current?.exportPng(frameId, scale, mimeType, quality)
            if (!dataUrl) {
              reply({ ok: false, error: 'Canvas is empty or not yet mounted.' })
              return
            }
            const frameNode = frameId ? targetPage.nodes.find((n) => n.id === frameId) : null
            reply({
              ok: true,
              dataUrl,
              frameId,
              width: frameNode ? Math.round(frameNode.w * scale) : null,
              height: frameNode ? Math.round(frameNode.h * scale) : null,
            })
            return
          }

          if (cmd.action === 'export_svg') {
            if (!targetPage) {
              reply({ ok: false, error: 'No active Bio Studio page.' })
              return
            }
            const frameId = typeof payload.frameId === 'string' && payload.frameId.trim() ? payload.frameId.trim() : null
            const svg = exportBioPageToSvg(targetPage, frameId)
            if (!svg) {
              reply({ ok: false, error: 'Nothing visible to export.' })
              return
            }
            reply({ ok: true, svg })
            return
          }

          if (cmd.action === 'import_svg') {
            const svgText = typeof payload.svgText === 'string' ? payload.svgText : ''
            const name = typeof payload.name === 'string' && payload.name.trim() ? payload.name.trim() : 'Imported SVG'
            if (!svgText.trim()) {
              reply({ ok: false, error: 'Empty svgText.' })
              return
            }
            const saveEmbedded = async (dataUrl: string, imgName: string) => {
              const r = (await desk.call('orbit:bio:save-asset', { base64: dataUrl, name: imgName })) as { ok: boolean; url?: string }
              return r?.ok && r.url ? r.url : dataUrl
            }
            const parsed = await importSvgToBioNodes(svgText, name, { x: 80, y: 80 }, saveEmbedded)
            if (!parsed || parsed.nodes.length === 0) {
              reply({ ok: false, error: 'Could not parse SVG into Bio layers.' })
              return
            }
            const proj = targetProj ?? createBlankBioProject(name)
            const pg = proj.pages.find((p) => p.id === proj.activePageId) ?? proj.pages[0]
            const updated: OrbitBioProject = {
              ...proj,
              pages: proj.pages.map((p) => (p.id === pg.id ? { ...p, nodes: [...p.nodes, ...parsed.nodes] } : p)),
              updatedAt: Date.now(),
            }
            const saved = (await desk.call('orbit:bio:save', updated)) as OrbitBioProject
            const rootNodeId = parsed.nodes[0]?.id ?? null
            setProjects((prev) => (prev.some((p) => p.id === saved.id) ? prev.map((p) => (p.id === saved.id ? saved : p)) : [saved, ...prev]))
            setOpenTabs((prev) => (prev.some((p) => p.id === saved.id) ? prev.map((p) => (p.id === saved.id ? saved : p)) : [...prev, saved]))
            setActiveProjectId(saved.id)
            setView('editor')
            if (rootNodeId) setSelectedIds([rootNodeId])
            reply({ ok: true, projectId: saved.id, rootId: rootNodeId, layerCount: parsed.nodes.length })
            return
          }

          reply({ ok: false, error: `Unknown bio worker command: ${cmd.action}` })
        } catch (err) {
          reply({ ok: false, error: err instanceof Error ? err.message : 'Bio worker command failed.' })
        }
      })()
    })
    void desk.call('orbit:bio:ready', true).catch(() => {})
    return () => {
      void desk.call('orbit:bio:ready', false).catch(() => {})
      off?.()
    }
  }, [])

  const activeProject = useMemo(
    () => openTabs.find((p) => p.id === activeProjectId) ?? null,
    [openTabs, activeProjectId],
  )

  const activePage = useMemo<BioPage | null>(() => {
    if (!activeProject) return null
    return activeProject.pages.find((pg) => pg.id === activeProject.activePageId) ?? activeProject.pages[0] ?? null
  }, [activeProject])

  const selectedNodes = useMemo<BioNode[]>(() => {
    if (!activePage || selectedIds.length === 0) return []
    const set = new Set(selectedIds)
    return activePage.nodes.filter((n) => set.has(n.id))
  }, [activePage, selectedIds])

  const selectedNode = useMemo<BioNode | null>(() => {
    if (!activePage || selectedIds.length !== 1) return null
    return activePage.nodes.find((n) => n.id === selectedIds[0]) ?? null
  }, [activePage, selectedIds])

  const documentColors = useMemo<string[]>(() => {
    if (!activePage) return []
    const seen = new Set<string>()
    for (const n of activePage.nodes) {
      if (n.fillEnabled && n.fill) seen.add(n.fill.toUpperCase())
      if (n.strokeEnabled && n.stroke) seen.add(n.stroke.toUpperCase())
      if (n.fills) {
        for (const f of n.fills) {
          if (f.color) seen.add(f.color.toUpperCase())
          if (f.stops) for (const st of f.stops) seen.add(st.color.toUpperCase())
        }
      }
    }
    return Array.from(seen).slice(0, 16)
  }, [activePage])

  // Preload Google Fonts used on the current page
  useEffect(() => {
    if (!activePage) return
    for (const n of activePage.nodes) {
      if (n.type === 'text' && n.fontFamily) {
        ensureGoogleFontLoaded(n.fontFamily, () => engineRef.current?.invalidate())
      }
    }
  }, [activePage])

  const persistProjectDebounced = useCallback((proj: OrbitBioProject) => {
    const existing = pendingSavesRef.current.get(proj.id)
    if (existing) clearTimeout(existing.timer)
    const timer = setTimeout(() => {
      pendingSavesRef.current.delete(proj.id)
      void (desk.call('orbit:bio:save', proj) as Promise<OrbitBioProject>)
        .then((saved) => {
          if (!saved?.id) return
          setProjects((prev) => [saved, ...prev.filter((p) => p.id !== saved.id)])
        })
        .catch(() => {})
    }, 350)
    pendingSavesRef.current.set(proj.id, { proj, timer })
  }, [])

  const mutateActiveProject = useCallback(
    (updater: (proj: OrbitBioProject) => OrbitBioProject) => {
      setOpenTabs((prev) =>
        prev.map((p) => {
          if (p.id !== activeProjectId) return p
          const next = updater({ ...p, updatedAt: Date.now() })
          persistProjectDebounced(next)
          return next
        }),
      )
    },
    [activeProjectId, persistProjectDebounced],
  )

  const commitPageNodes = useCallback(
    (nextNodes: BioNode[], pushHistory = true) => {
      if (pushHistory && activePage && activeProjectId) {
        const snapshot = typeof structuredClone === 'function'
          ? structuredClone(activePage.nodes)
          : (JSON.parse(JSON.stringify(activePage.nodes)) as BioNode[])
        const bucket = getPageHistory(activeProjectId, activePage.id)
        bucket.past.push(snapshot)
        if (bucket.past.length > 60) bucket.past.shift()
        bucket.future = []
      }
      mutateActiveProject((proj) => ({
        ...proj,
        pages: proj.pages.map((pg) => (pg.id === proj.activePageId ? { ...pg, nodes: nextNodes } : pg)),
      }))
    },
    [activePage, activeProjectId, getPageHistory, mutateActiveProject],
  )

  const updateSelectedNode = useCallback(
    (patch: Partial<BioNode>, pushHistory = false) => {
      if (!activePage || selectedIds.length === 0) return
      const selSet = new Set(selectedIds)
      const resizedFrames: { id: string; oldW: number; oldH: number; newW: number; newH: number }[] = []
      const autoLayoutFrames = new Set<string>()

      let nextNodes = activePage.nodes.map((n) => {
        if (!selSet.has(n.id)) return n
        let updated: BioNode = { ...n, ...patch }
        // Sync primary fill/stroke with fills[]/strokes[] if legacy props edited
        if (patch.fill !== undefined && updated.fills?.length) {
          updated.fills = updated.fills.map((f, i) => (i === 0 ? { ...f, color: patch.fill! } : f))
        }
        if (patch.fillOpacity !== undefined && updated.fills?.length) {
          updated.fills = updated.fills.map((f, i) => (i === 0 ? { ...f, opacity: patch.fillOpacity! } : f))
        }
        // Auto-Width / Auto-Height text sizing
        if (
          updated.type === 'text' &&
          (updated.textAutoResize === 'auto-width' || updated.textAutoResize === 'auto-height') &&
          engineRef.current &&
          (patch.text !== undefined || patch.fontSize !== undefined || patch.fontFamily !== undefined || patch.fontWeight !== undefined || patch.textAutoResize !== undefined || patch.textCase !== undefined)
        ) {
          const measured = engineRef.current.measureTextNode(updated)
          if (updated.textAutoResize === 'auto-width') {
            updated = { ...updated, w: measured.w, h: measured.h }
          } else {
            updated = { ...updated, h: measured.h }
          }
        }
        if ((updated.type === 'frame' || updated.type === 'group') && (updated.w !== n.w || updated.h !== n.h)) {
          resizedFrames.push({ id: updated.id, oldW: n.w, oldH: n.h, newW: updated.w, newH: updated.h })
        }
        if (updated.autoLayout?.enabled) autoLayoutFrames.add(updated.id)
        if (updated.parentId) autoLayoutFrames.add(updated.parentId)
        return updated
      })

      for (const rf of resizedFrames) {
        nextNodes = applyConstraintsOnResize(nextNodes, rf.id, rf.oldW, rf.oldH, rf.newW, rf.newH)
      }
      for (const fid of autoLayoutFrames) {
        nextNodes = applyAutoLayout(nextNodes, fid)
      }
      commitPageNodes(nextNodes, pushHistory)
    },
    [activePage, selectedIds, commitPageNodes],
  )

  const openProject = (proj: OrbitBioProject) => {
    setOpenTabs((prev) => (prev.some((p) => p.id === proj.id) ? prev : [...prev, proj]))
    setActiveProjectId(proj.id)
    setSelectedIds([])
    setEditingText(null)
    setStudioMode('design')
    setView('editor')
    persistProjectDebounced(proj)
  }

  const handleNewBlank = () => {
    openProject(createBlankBioProject('Untitled'))
  }

  const handleCopySavedProject = async (proj: OrbitBioProject) => {
    const now = Date.now()
    const cloned = JSON.parse(JSON.stringify(proj)) as OrbitBioProject
    const copy: OrbitBioProject = {
      ...cloned,
      id: `bio-${now.toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      name: `${proj.name} Copy`,
      createdAt: now,
      updatedAt: now,
    }
    const saved = (await desk.call('orbit:bio:save', copy).catch(() => copy)) as OrbitBioProject
    setProjects((prev) => [saved, ...prev.filter((p) => p.id !== saved.id)])
    say(`Copied "${proj.name}"`)
  }

  const handleExportSavedProject = (proj: OrbitBioProject) => {
    const payload = {
      format: 'bio-studio-project',
      version: 1,
      exportedAt: Date.now(),
      project: proj,
    }
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const slug = (proj.name || 'bio-project').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'bio-project'
    const a = document.createElement('a')
    a.href = url
    a.download = `${slug}.bio.json`
    document.body.appendChild(a)
    a.click()
    a.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    say(`Exported "${proj.name}"`)
  }

  const handleImportProjectFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    try {
      const text = await file.text()
      const parsed = JSON.parse(text) as { project?: OrbitBioProject } & Partial<OrbitBioProject>
      const raw = (parsed && typeof parsed === 'object' && parsed.project && typeof parsed.project === 'object')
        ? parsed.project
        : parsed
      if (!raw || !Array.isArray(raw.pages) || raw.pages.length === 0) {
        say('Invalid Bio Studio project file')
        return
      }
      const now = Date.now()
      const imported: OrbitBioProject = {
        ...(raw as OrbitBioProject),
        id: `bio-${now.toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
        name: (typeof raw.name === 'string' && raw.name.trim()) ? raw.name.trim() : file.name.replace(/(\.bio)?\.json$/i, ''),
        createdAt: now,
        updatedAt: now,
      }
      const saved = (await desk.call('orbit:bio:save', imported).catch(() => imported)) as OrbitBioProject
      setProjects((prev) => [saved, ...prev.filter((p) => p.id !== saved.id)])
      openProject(saved)
      say(`Imported "${saved.name}"`)
    } catch {
      say('Could not read project file')
    }
  }

  const handleDeleteSavedProject = async (id: string) => {
    clearPendingSave(id)
    await desk.call('orbit:bio:delete', id).catch(() => false)
    setProjects((prev) => prev.filter((p) => p.id !== id))
    setOpenTabs((prev) => prev.filter((p) => p.id !== id))
    if (activeProjectId === id) {
      setActiveProjectId(null)
      setView('home')
    }
    say('Bio project deleted')
  }

  const closeTab = (id: string) => {
    setOpenTabs((prev) => {
      const next = prev.filter((p) => p.id !== id)
      if (activeProjectId === id) {
        if (next.length > 0) setActiveProjectId(next[next.length - 1].id)
        else {
          setActiveProjectId(null)
          setView('home')
        }
      }
      return next
    })
  }

  const commitRef = useRef(commitPageNodes)
  commitRef.current = commitPageNodes
  const updateSelRef = useRef(updateSelectedNode)
  updateSelRef.current = updateSelectedNode
  const mutateProjRef = useRef(mutateActiveProject)
  mutateProjRef.current = mutateActiveProject

  useEffect(() => {
    if (view !== 'editor' || !canvasRef.current) return
    const engine = new BioCanvasEngine(canvasRef.current, {
      onSelectionChange: (ids) => {
        setSelectedIds(ids)
        setOpenDockMenu(null)
        setContextMenu(null)
      },
      onNodesCommit: (nodes, push) => commitRef.current(nodes, push),
      onZoomChange: (z) => setZoom(z),
      onToolChange: (t) => setTool(t),
      onEditText: (node, rect) => {
        if (node.type === 'comment') {
          setEditingText({
            nodeId: node.id,
            ...rect,
            w: Math.max(180, rect.w),
            h: Math.max(64, rect.h),
            value: node.commentText ?? '',
            mode: 'comment',
          })
          return
        }
        if (node.type === 'path') {
          const st = bioWorkerStateRef.current
          const curProj = st.activeProjectId
            ? st.openTabs.find((p) => p.id === st.activeProjectId) ?? st.projects.find((p) => p.id === st.activeProjectId)
            : null
          const curPage = curProj?.pages.find((p) => p.id === curProj.activePageId) ?? curProj?.pages[0]
          const est = estimateTextStyleFromVectorNode(node, curPage?.nodes ?? [node])
          setEditingText({
            nodeId: node.id,
            ...rect,
            value: '',
            mode: 'vector-to-text',
            estFontFamily: est.fontFamily,
            estFontSize: est.fontSize,
            estFontWeight: est.fontWeight,
            estLineHeight: est.lineHeight,
            estTextAlign: est.textAlign,
          })
          return
        }
        setEditingText({ nodeId: node.id, ...rect, value: node.text ?? '', mode: 'text' })
      },
      onRequestImage: (pos) => {
        pendingImagePosRef.current = pos
        fileInputRef.current?.click()
      },
      onContextMenu: (clientX, clientY, hitNodeId) => {
        setContextMenu({ x: clientX, y: clientY, kind: 'canvas', targetId: hitNodeId })
      },
      onPickColor: (hex) => {
        pushRecentColor(hex)
        updateSelRef.current({ fill: hex, fillEnabled: true }, true)
        say(`Sampled ${hex}`)
      },
      onGuidesChange: (guides) => {
        mutateProjRef.current((proj) => ({
          ...proj,
          pages: proj.pages.map((pg) => (pg.id === proj.activePageId ? { ...pg, guides } : pg)),
        }))
      },
    })
    engineRef.current = engine
    engine.setShowRulers(showRulers)
    if (activePage) engine.setPage(activePage, false)
    return () => {
      engine.destroy()
      engineRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, activeProjectId])

  useEffect(() => {
    engineRef.current?.setShowRulers(showRulers)
  }, [showRulers])

  useEffect(() => {
    if (engineRef.current && activePage) engineRef.current.setPage(activePage, true)
  }, [activePage])

  useEffect(() => {
    engineRef.current?.setTool(tool)
  }, [tool])

  useEffect(() => {
    engineRef.current?.setSelectedIds(selectedIds)
  }, [selectedIds])

  const handleUndo = useCallback(() => {
    if (!activePage || !activeProjectId) return
    const bucket = getPageHistory(activeProjectId, activePage.id)
    if (bucket.past.length === 0) return
    const prev = bucket.past.pop()!
    const snapshot = typeof structuredClone === 'function'
      ? structuredClone(activePage.nodes)
      : (JSON.parse(JSON.stringify(activePage.nodes)) as BioNode[])
    bucket.future.push(snapshot)
    commitPageNodes(prev, false)
  }, [activePage, activeProjectId, commitPageNodes, getPageHistory])

  const handleRedo = useCallback(() => {
    if (!activePage || !activeProjectId) return
    const bucket = getPageHistory(activeProjectId, activePage.id)
    if (bucket.future.length === 0) return
    const next = bucket.future.pop()!
    const snapshot = typeof structuredClone === 'function'
      ? structuredClone(activePage.nodes)
      : (JSON.parse(JSON.stringify(activePage.nodes)) as BioNode[])
    bucket.past.push(snapshot)
    commitPageNodes(next, false)
  }, [activePage, activeProjectId, commitPageNodes, getPageHistory])

  const handleDuplicateSelected = useCallback(() => {
    if (!activePage || selectedIds.length === 0) return
    const copies: BioNode[] = []
    for (const id of selectedIds) {
      const orig = activePage.nodes.find((n) => n.id === id)
      if (!orig) continue
      copies.push({
        ...orig,
        id: bioUid(orig.type),
        name: `${orig.name} copy`,
        x: orig.x + 16,
        y: orig.y + 16,
      })
    }
    if (copies.length === 0) return
    commitPageNodes([...activePage.nodes, ...copies], true)
    setSelectedIds(copies.map((c) => c.id))
  }, [activePage, selectedIds, commitPageNodes])

  const handleDeleteSelected = useCallback(() => {
    if (!activePage || selectedIds.length === 0) return
    const removeSet = new Set(selectedIds)
    for (const n of activePage.nodes) {
      if (n.parentId && removeSet.has(n.parentId)) removeSet.add(n.id)
    }
    commitPageNodes(
      activePage.nodes.filter((n) => !removeSet.has(n.id)),
      true,
    )
    setSelectedIds([])
  }, [activePage, selectedIds, commitPageNodes])

  const handleResizeFrameToFit = useCallback(() => {
    if (!activePage || !selectedNode || selectedNode.type !== 'frame') return
    const children = activePage.nodes.filter((n) => n.parentId === selectedNode.id && n.visible)
    if (children.length === 0) return
    const pad = 24
    const minX = Math.min(...children.map((c) => c.x))
    const minY = Math.min(...children.map((c) => c.y))
    const maxX = Math.max(...children.map((c) => c.x + c.w))
    const maxY = Math.max(...children.map((c) => c.y + c.h))
    const shiftX = pad - minX
    const shiftY = pad - minY
    const nextW = Math.max(40, Math.round(maxX - minX + pad * 2))
    const nextH = Math.max(40, Math.round(maxY - minY + pad * 2))
    const nextNodes = activePage.nodes.map((n) => {
      if (n.id === selectedNode.id) {
        return { ...n, x: Math.round(n.x - shiftX), y: Math.round(n.y - shiftY), w: nextW, h: nextH }
      }
      if (n.parentId === selectedNode.id) {
        return { ...n, x: Math.round(n.x + shiftX), y: Math.round(n.y + shiftY) }
      }
      return n
    })
    commitPageNodes(nextNodes, true)
    say(`Resized ${selectedNode.name} to ${nextW} × ${nextH}`)
  }, [activePage, selectedNode, commitPageNodes, say])

  // Z-Order: Bring to Front / Send to Back / Bring Forward / Send Backward
  const handleReorderZ = useCallback(
    (dir: 'front' | 'back' | 'forward' | 'backward') => {
      if (!activePage || selectedIds.length === 0) return
      const selSet = new Set(selectedIds)
      const list = [...activePage.nodes]
      if (dir === 'front') {
        const rest = list.filter((n) => !selSet.has(n.id))
        const moved = list.filter((n) => selSet.has(n.id))
        commitPageNodes([...rest, ...moved], true)
      } else if (dir === 'back') {
        const rest = list.filter((n) => !selSet.has(n.id))
        const moved = list.filter((n) => selSet.has(n.id))
        commitPageNodes([...moved, ...rest], true)
      } else if (dir === 'forward') {
        for (let i = list.length - 2; i >= 0; i--) {
          if (selSet.has(list[i].id) && !selSet.has(list[i + 1].id)) {
            ;[list[i], list[i + 1]] = [list[i + 1], list[i]]
          }
        }
        commitPageNodes(list, true)
      } else {
        for (let i = 1; i < list.length; i++) {
          if (selSet.has(list[i].id) && !selSet.has(list[i - 1].id)) {
            ;[list[i], list[i - 1]] = [list[i - 1], list[i]]
          }
        }
        commitPageNodes(list, true)
      }
    },
    [activePage, selectedIds, commitPageNodes],
  )

  // Group (Ctrl+G) / Frame Selection (Ctrl+Alt+G)
  const handleWrapSelection = useCallback(
    (containerType: 'group' | 'frame') => {
      if (!activePage || selectedIds.length === 0) return
      const sel = activePage.nodes.filter((n) => selectedIds.includes(n.id))
      if (sel.length === 0) return
      const sharedParentId = sel.every((n) => n.parentId === sel[0].parentId) ? sel[0].parentId : null
      const minX = Math.min(...sel.map((n) => n.x))
      const minY = Math.min(...sel.map((n) => n.y))
      const maxX = Math.max(...sel.map((n) => n.x + n.w))
      const maxY = Math.max(...sel.map((n) => n.y + n.h))
      const count = activePage.nodes.filter((n) => n.type === containerType).length + 1
      const container: BioNode = {
        id: bioUid(containerType),
        type: containerType,
        name: `${containerType === 'group' ? 'Group' : 'Frame'} ${count}`,
        parentId: sharedParentId,
        x: Math.round(minX),
        y: Math.round(minY),
        w: Math.max(16, Math.round(maxX - minX)),
        h: Math.max(16, Math.round(maxY - minY)),
        opacity: 100,
        radius: 0,
        visible: true,
        clipContent: containerType === 'frame',
        showGrid: false,
        gridSize: 10,
        fill: '#111114',
        fillEnabled: false,
        fillOpacity: 100,
        stroke: '#3F3F46',
        strokeEnabled: false,
        strokeWidth: 1,
      }
      const selSet = new Set(selectedIds)
      const nextNodes = [
        ...activePage.nodes.map((n) =>
          selSet.has(n.id)
            ? { ...n, parentId: container.id, x: Math.round(n.x - minX), y: Math.round(n.y - minY) }
            : n,
        ),
      ]
      // Insert container before its first child so parent paints first
      const firstChildIdx = nextNodes.findIndex((n) => selSet.has(n.id))
      if (firstChildIdx >= 0) nextNodes.splice(firstChildIdx, 0, container)
      else nextNodes.push(container)
      commitPageNodes(nextNodes, true)
      setSelectedIds([container.id])
      say(containerType === 'group' ? `Grouped ${sel.length} layers` : `Framed ${sel.length} layers`)
    },
    [activePage, selectedIds, commitPageNodes, say],
  )

  // Ungroup (Ctrl+Shift+G)
  const handleUngroupSelection = useCallback(() => {
    if (!activePage || selectedIds.length === 0) return
    const containers = activePage.nodes.filter(
      (n) => selectedIds.includes(n.id) && (n.type === 'group' || n.type === 'frame'),
    )
    if (containers.length === 0) return
    const removeIds = new Set(containers.map((c) => c.id))
    const byId = new Map(containers.map((c) => [c.id, c]))
    const releasedIds: string[] = []
    const nextNodes = activePage.nodes
      .filter((n) => !removeIds.has(n.id))
      .map((n) => {
        if (n.parentId && byId.has(n.parentId)) {
          const parent = byId.get(n.parentId)!
          releasedIds.push(n.id)
          return { ...n, parentId: parent.parentId, x: Math.round(n.x + parent.x), y: Math.round(n.y + parent.y) }
        }
        return n
      })
    commitPageNodes(nextNodes, true)
    setSelectedIds(releasedIds)
    say('Ungrouped selection')
  }, [activePage, selectedIds, commitPageNodes, say])

  // Clipboard Copy / Cut / Paste (Internal BioNodes)
  const handleCopyNodes = useCallback(() => {
    if (!activePage || selectedIds.length === 0) return
    const collect = new Set<string>(selectedIds)
    let grew = true
    while (grew) {
      grew = false
      for (const n of activePage.nodes) {
        if (n.parentId && collect.has(n.parentId) && !collect.has(n.id)) {
          collect.add(n.id)
          grew = true
        }
      }
    }
    clipboardNodesRef.current = activePage.nodes.filter((n) => collect.has(n.id)).map((n) => ({ ...n }))
    say(`Copied ${selectedIds.length} layer${selectedIds.length > 1 ? 's' : ''}`)
  }, [activePage, selectedIds, say])

  const handleCutNodes = useCallback(() => {
    handleCopyNodes()
    handleDeleteSelected()
  }, [handleCopyNodes, handleDeleteSelected])

  const handlePasteNodes = useCallback(() => {
    if (!activePage || clipboardNodesRef.current.length === 0) return
    const src = clipboardNodesRef.current
    const idMap = new Map<string, string>()
    for (const n of src) idMap.set(n.id, bioUid(n.type))
    const targetFrame = selectedNode?.type === 'frame' ? selectedNode.id : null
    const topIds: string[] = []
    const pasted: BioNode[] = src.map((n) => {
      const isRoot = !n.parentId || !idMap.has(n.parentId)
      const newId = idMap.get(n.id)!
      if (isRoot) topIds.push(newId)
      return {
        ...n,
        id: newId,
        parentId: isRoot ? (targetFrame ?? n.parentId) : idMap.get(n.parentId!)!,
        x: isRoot ? n.x + 20 : n.x,
        y: isRoot ? n.y + 20 : n.y,
      }
    })
    commitPageNodes([...activePage.nodes, ...pasted], true)
    setSelectedIds(topIds)
    say(`Pasted ${topIds.length} layer${topIds.length > 1 ? 's' : ''}`)
  }, [activePage, selectedNode, commitPageNodes, say])

  // Copy / Paste Properties (Ctrl+Alt+C / Ctrl+Alt+V)
  const handleCopyProperties = useCallback(() => {
    if (!selectedNode) return
    copiedStyleRef.current = {
      fill: selectedNode.fill,
      fillEnabled: selectedNode.fillEnabled,
      fillOpacity: selectedNode.fillOpacity,
      fills: selectedNode.fills ? selectedNode.fills.map((f) => ({ ...f })) : undefined,
      stroke: selectedNode.stroke,
      strokeEnabled: selectedNode.strokeEnabled,
      strokeWidth: selectedNode.strokeWidth,
      strokes: selectedNode.strokes ? selectedNode.strokes.map((s) => ({ ...s })) : undefined,
      shadow: selectedNode.shadow ? { ...selectedNode.shadow } : undefined,
      effects: selectedNode.effects ? selectedNode.effects.map((ef) => ({ ...ef })) : undefined,
      opacity: selectedNode.opacity,
      blendMode: selectedNode.blendMode,
      radius: selectedNode.radius,
      fontFamily: selectedNode.fontFamily,
      fontSize: selectedNode.fontSize,
      fontWeight: selectedNode.fontWeight,
    }
    say('Copied layer properties')
  }, [selectedNode, say])

  const handlePasteProperties = useCallback(() => {
    if (!copiedStyleRef.current || selectedIds.length === 0) return
    updateSelectedNode(copiedStyleRef.current, true)
    say('Pasted layer properties')
  }, [selectedIds.length, updateSelectedNode, say])

  // Auto Layout Toggle (Shift+A)
  const handleToggleAutoLayout = useCallback(() => {
    if (!activePage || selectedIds.length === 0) return
    if (selectedNode && selectedNode.type === 'frame') {
      const enabled = !selectedNode.autoLayout?.enabled
      const nextAl = enabled
        ? {
            enabled: true,
            direction: selectedNode.autoLayout?.direction ?? ('vertical' as const),
            gap: selectedNode.autoLayout?.gap ?? 12,
            padTop: selectedNode.autoLayout?.padTop ?? 16,
            padRight: selectedNode.autoLayout?.padRight ?? 16,
            padBottom: selectedNode.autoLayout?.padBottom ?? 16,
            padLeft: selectedNode.autoLayout?.padLeft ?? 16,
            alignX: selectedNode.autoLayout?.alignX ?? ('start' as const),
            alignY: selectedNode.autoLayout?.alignY ?? ('start' as const),
          }
        : { ...(selectedNode.autoLayout!), enabled: false }
      let nextNodes = activePage.nodes.map((n) => (n.id === selectedNode.id ? { ...n, autoLayout: nextAl } : n))
      if (enabled) nextNodes = applyAutoLayout(nextNodes, selectedNode.id)
      commitPageNodes(nextNodes, true)
      say(enabled ? 'Auto Layout enabled' : 'Auto Layout disabled')
      return
    }
    // Wrap selection in a new Auto Layout Frame
    const sel = activePage.nodes.filter((n) => selectedIds.includes(n.id))
    if (sel.length === 0) return
    const minX = Math.min(...sel.map((n) => n.x))
    const minY = Math.min(...sel.map((n) => n.y))
    const maxX = Math.max(...sel.map((n) => n.x + n.w))
    const maxY = Math.max(...sel.map((n) => n.y + n.h))
    const sharedParentId = sel.every((n) => n.parentId === sel[0].parentId) ? sel[0].parentId : null
    const frame: BioNode = {
      id: bioUid('frame'),
      type: 'frame',
      name: `Auto Frame ${activePage.nodes.filter((n) => n.type === 'frame').length + 1}`,
      parentId: sharedParentId,
      x: Math.round(minX - 16),
      y: Math.round(minY - 16),
      w: Math.max(60, Math.round(maxX - minX + 32)),
      h: Math.max(60, Math.round(maxY - minY + 32)),
      opacity: 100,
      radius: 8,
      visible: true,
      clipContent: false,
      showGrid: false,
      fill: '#141418',
      fillEnabled: false,
      fillOpacity: 100,
      stroke: '#3F3F46',
      strokeEnabled: false,
      strokeWidth: 1,
      layoutSizingH: 'hug',
      layoutSizingV: 'hug',
      autoLayout: {
        enabled: true,
        direction: 'vertical',
        gap: 12,
        padTop: 16,
        padRight: 16,
        padBottom: 16,
        padLeft: 16,
        alignX: 'start',
        alignY: 'start',
      },
    }
    const selSet = new Set(selectedIds)
    let nextNodes: BioNode[] = [
      ...activePage.nodes.map((n) =>
        selSet.has(n.id) ? { ...n, parentId: frame.id, x: n.x - frame.x, y: n.y - frame.y } : n,
      ),
    ]
    const idx = nextNodes.findIndex((n) => selSet.has(n.id))
    if (idx >= 0) nextNodes.splice(idx, 0, frame)
    else nextNodes.push(frame)
    nextNodes = applyAutoLayout(nextNodes, frame.id)
    commitPageNodes(nextNodes, true)
    setSelectedIds([frame.id])
    say('Wrapped selection in Auto Layout Frame')
  }, [activePage, selectedIds, selectedNode, commitPageNodes, say])

  // Boolean Operations (Union / Subtract / Intersect / Exclude)
  const handleBooleanOp = useCallback(
    (op: 'union' | 'subtract' | 'intersect' | 'exclude') => {
      if (!activePage || selectedNodes.length < 2) return
      const result = computeBooleanNode(op, selectedNodes, activePage.nodes)
      if (!result) {
        say('Selected shapes do not overlap for this boolean operation')
        return
      }
      const removeSet = new Set(selectedIds)
      const nextNodes = [...activePage.nodes.filter((n) => !removeSet.has(n.id)), result]
      commitPageNodes(nextNodes, true)
      setSelectedIds([result.id])
      say(`Applied Boolean ${result.name}`)
    },
    [activePage, selectedNodes, selectedIds, commitPageNodes, say],
  )

  // Layer Drag-and-Drop Reorder & Reparenting
  const handleLayerDrop = useCallback(
    (dragId: string, targetId: string, pos: 'before' | 'inside' | 'after') => {
      if (!activePage || dragId === targetId) return
      const list = [...activePage.nodes]
      const dragNode = list.find((n) => n.id === dragId)
      const targetNode = list.find((n) => n.id === targetId)
      if (!dragNode || !targetNode) return
      // Prevent dropping a parent into its own descendant
      let curr: BioNode | undefined = targetNode
      let guard = 0
      while (curr?.parentId && guard++ < 16) {
        if (curr.parentId === dragId) return
        curr = list.find((n) => n.id === curr!.parentId)
      }
      const nextParentId = pos === 'inside' && (targetNode.type === 'frame' || targetNode.type === 'group')
        ? targetNode.id
        : targetNode.parentId
      const without = list.filter((n) => n.id !== dragId)
      const updatedDrag: BioNode = { ...dragNode, parentId: nextParentId }
      const tIdx = without.findIndex((n) => n.id === targetId)
      if (pos === 'before') without.splice(Math.max(0, tIdx), 0, updatedDrag)
      else without.splice(tIdx + 1, 0, updatedDrag)
      let finalNodes = without
      if (nextParentId) finalNodes = applyAutoLayout(finalNodes, nextParentId)
      commitPageNodes(finalNodes, true)
    },
    [activePage, commitPageNodes],
  )

  // Export SVG
  const handleExportSvg = useCallback(
    (targetNodeId?: string | null) => {
      if (!activePage) return
      const svg = exportBioPageToSvg(activePage, targetNodeId)
      if (!svg) {
        say('Nothing visible to export')
        return
      }
      const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      const targetName =
        (targetNodeId ? activePage.nodes.find((n) => n.id === targetNodeId)?.name : null) ??
        activeProject?.name ??
        'bio-canvas'
      a.href = url
      a.download = `${targetName.replace(/[^a-z0-9-_]+/gi, '-').toLowerCase()}.svg`
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
      say('Exported standalone SVG')
    },
    [activePage, activeProject, say],
  )

  // OS Clipboard Paste (images / SVG markup pasted via Ctrl+V)
  useEffect(() => {
    if (view !== 'editor') return
    const onPaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null
      const tag = target?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) return
      const items = Array.from(e.clipboardData?.items ?? [])
      const imgItem = items.find((it) => it.type.startsWith('image/'))
      if (imgItem) {
        const f = imgItem.getAsFile()
        if (f) {
          e.preventDefault()
          void placeMediaFile(f)
          return
        }
      }
      const text = e.clipboardData?.getData('text/plain')?.trim() || ''
      if (text.startsWith('<svg') && text.includes('</svg>')) {
        e.preventDefault()
        const svgFile = new File([text], 'pasted.svg', { type: 'image/svg+xml' })
        void placeMediaFile(svgFile)
      }
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, activePage])

  // Keyboard shortcuts
  useEffect(() => {
    if (view !== 'editor') return
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      const tag = target?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) {
        if (e.key === 'Escape') {
          setActionsOpen(false)
          setVariablesOpen(false)
          setHelpOpen(false)
          setContextMenu(null)
          setColorPicker(null)
        }
        return
      }
      const mod = e.ctrlKey || e.metaKey
      const low = e.key.toLowerCase()

      if (mod && low === 'k') {
        e.preventDefault()
        setActionsOpen((v) => !v)
        setActionsQuery('')
        return
      }
      if (mod && e.shiftKey && low === 'k') {
        e.preventDefault()
        pendingImagePosRef.current = null
        fileInputRef.current?.click()
        return
      }
      if (mod && low === 'z') {
        e.preventDefault()
        if (e.shiftKey) handleRedo()
        else handleUndo()
        return
      }
      if (mod && low === 'd') {
        e.preventDefault()
        handleDuplicateSelected()
        return
      }
      if (mod && e.altKey && low === 'c') {
        e.preventDefault()
        handleCopyProperties()
        return
      }
      if (mod && e.altKey && low === 'v') {
        e.preventDefault()
        handlePasteProperties()
        return
      }
      if (mod && low === 'c') {
        e.preventDefault()
        handleCopyNodes()
        return
      }
      if (mod && low === 'x') {
        e.preventDefault()
        handleCutNodes()
        return
      }
      if (mod && low === 'v' && clipboardNodesRef.current.length > 0) {
        e.preventDefault()
        handlePasteNodes()
        return
      }
      if (mod && e.altKey && low === 'g') {
        e.preventDefault()
        handleWrapSelection('frame')
        return
      }
      if (mod && e.shiftKey && low === 'g') {
        e.preventDefault()
        handleUngroupSelection()
        return
      }
      if (mod && low === 'g') {
        e.preventDefault()
        handleWrapSelection('group')
        return
      }
      if (mod && e.shiftKey && low === 'l' && selectedIds.length > 0 && activePage) {
        e.preventDefault()
        const selSet = new Set(selectedIds)
        const anyUnlocked = activePage.nodes.some((n) => selSet.has(n.id) && !n.locked)
        commitPageNodes(activePage.nodes.map((n) => (selSet.has(n.id) ? { ...n, locked: anyUnlocked } : n)), true)
        return
      }
      if (mod && e.shiftKey && low === 'h' && selectedIds.length > 0 && activePage) {
        e.preventDefault()
        const selSet = new Set(selectedIds)
        const anyVisible = activePage.nodes.some((n) => selSet.has(n.id) && n.visible)
        commitPageNodes(activePage.nodes.map((n) => (selSet.has(n.id) ? { ...n, visible: !anyVisible } : n)), true)
        return
      }
      if (e.key === ']') {
        e.preventDefault()
        handleReorderZ(mod ? 'forward' : 'front')
        return
      }
      if (e.key === '[') {
        e.preventDefault()
        handleReorderZ(mod ? 'backward' : 'back')
        return
      }
      if (mod && low === 'r') {
        if (selectedIds.length === 1 && activePage) {
          const target = activePage.nodes.find((n) => n.id === selectedIds[0])
          if (target) {
            e.preventDefault()
            setRenamingLayerId(target.id)
            setRenamingLayerVal(target.name)
          }
        }
        return
      }
      if (e.key === 'F2' && selectedIds.length === 1 && activePage) {
        const target = activePage.nodes.find((n) => n.id === selectedIds[0])
        if (target) {
          e.preventDefault()
          setRenamingLayerId(target.id)
          setRenamingLayerVal(target.name)
        }
        return
      }
      if (e.key === 'Enter' && !mod && selectedIds.length === 1 && activePage) {
        const target = activePage.nodes.find((n) => n.id === selectedIds[0])
        if (target && !target.locked && (target.type === 'text' || target.type === 'comment' || target.type === 'path')) {
          e.preventDefault()
          engineRef.current?.openInlineEdit(target.id)
        }
        return
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (engineRef.current?.isVectorEditing()) return
        if (selectedIds.length > 0) {
          e.preventDefault()
          handleDeleteSelected()
        }
        return
      }
      if (e.shiftKey && !mod && low === 'a') {
        e.preventDefault()
        handleToggleAutoLayout()
        return
      }
      if (e.shiftKey && !mod && low === 'r') {
        e.preventDefault()
        setShowRulers((v) => !v)
        return
      }
      if (e.shiftKey && e.key === '!') {
        e.preventDefault()
        engineRef.current?.zoomToFit()
        return
      }
      if (e.shiftKey && e.key === ')') {
        e.preventDefault()
        engineRef.current?.setZoom(1)
        return
      }
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key) && selectedIds.length > 0 && activePage) {
        e.preventDefault()
        const step = e.shiftKey ? 10 : 1
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0
        const selSet = new Set(selectedIds)
        commitPageNodes(
          activePage.nodes.map((n) => (selSet.has(n.id) && !n.locked ? { ...n, x: n.x + dx, y: n.y + dy } : n)),
          true,
        )
        return
      }
      if (mod) return
      if (low === 'v') pickTool('select')
      else if (low === 'h') pickTool('hand')
      else if (low === 'k') pickTool('scale')
      else if (low === 'f') pickTool('frame')
      else if (e.shiftKey && low === 's') pickTool('section')
      else if (low === 's') pickTool('slice')
      else if (low === 'r') pickTool('rect')
      else if (e.shiftKey && low === 'l') pickTool('arrow')
      else if (low === 'l') pickTool('line')
      else if (low === 'o') pickTool('ellipse')
      else if (e.shiftKey && low === 'p') pickTool('pencil')
      else if (low === 'p') pickTool('pen')
      else if (low === 't') pickTool('text')
      else if (low === 'c') pickTool('comment')
      else if (low === 'i') pickTool('eyedropper')
      else if (low === 'escape') {
        pickTool('select')
        setOpenDockMenu(null)
        setZoomMenuOpen(false)
        setVariablesOpen(false)
        setActionsOpen(false)
        setHelpOpen(false)
        setContextMenu(null)
        setColorPicker(null)
        setFontPickerOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    view,
    selectedIds,
    activePage,
    pickTool,
    handleUndo,
    handleRedo,
    handleDuplicateSelected,
    handleDeleteSelected,
    handleCopyNodes,
    handleCutNodes,
    handlePasteNodes,
    handleCopyProperties,
    handlePasteProperties,
    handleWrapSelection,
    handleUngroupSelection,
    handleReorderZ,
    handleToggleAutoLayout,
    commitPageNodes,
  ])

  const isSupportedMediaFile = (file: File) => {
    const ext = file.name.toLowerCase()
    return (
      file.type.startsWith('image/') ||
      ext.endsWith('.svg') ||
      ext.endsWith('.png') ||
      ext.endsWith('.jpg') ||
      ext.endsWith('.jpeg') ||
      ext.endsWith('.webp') ||
      ext.endsWith('.gif')
    )
  }

  const placeMediaFile = async (
    file: File,
    dropPos?: { x: number; y: number; parentId: string | null } | null,
    targetProject?: OrbitBioProject | null,
  ) => {
    if (!isSupportedMediaFile(file)) {
      say(`Unsupported file: ${file.name}`)
      return
    }
    const isSvg = file.name.toLowerCase().endsWith('.svg') || file.type === 'image/svg+xml'
    let cleanName = file.name.replace(/\.[^.]+$/, '') || 'Image'

    // Editable SVG import: decompose vector/rect/image/text layers just like FigCraft
    if (isSvg) {
      try {
        const svgText = await file.text()
        const saveEmbeddedImage = async (dataUrl: string, name: string): Promise<string> => {
          const saved = (await desk.call('orbit:bio:save-asset', {
            name,
            base64: dataUrl,
          })) as { ok: boolean; url?: string }
          return saved?.ok && saved.url ? saved.url : dataUrl
        }
        let origin = { x: 160, y: 80 }
        if (!targetProject) {
          if (dropPos) {
            const parentFrame = dropPos.parentId
              ? activePage?.nodes.find((n) => n.id === dropPos.parentId) ?? null
              : null
            origin = {
              x: Math.round(dropPos.x + (parentFrame ? parentFrame.x : 0)),
              y: Math.round(dropPos.y + (parentFrame ? parentFrame.y : 0)),
            }
          } else {
            const c = engineRef.current?.getViewportCenterWorld()
            if (c) origin = { x: Math.round(c.x - 300), y: Math.round(c.y - 300) }
          }
        }
        const parsed = await importSvgToBioNodes(svgText, cleanName, origin, saveEmbeddedImage)
        if (parsed && parsed.nodes.length > 1) {
          const layerCount = parsed.nodes.length - 1
          if (targetProject) {
            const nextProj: OrbitBioProject = {
              ...targetProject,
              pages: targetProject.pages.map((pg, idx) => (idx === 0 ? { ...pg, nodes: parsed.nodes } : pg)),
            }
            openProject(nextProj)
            setSelectedIds([parsed.frame.id])
            say(`Imported ${cleanName} (${layerCount} editable layers)`)
            return
          }
          if (!activePage) return
          commitPageNodes([...activePage.nodes, ...parsed.nodes], true)
          setSelectedIds([parsed.frame.id])
          pickTool('select')
          setTimeout(() => engineRef.current?.zoomToFit(), 50)
          say(`Imported ${cleanName} (${layerCount} editable layers)`)
          return
        }
      } catch {
        // Editable SVG decomposition failed; fall back to placing as an image layer
      }
    }

    const nativePath = desk.pathOf?.(file) || ''
    let assetUrl = ''

    try {
      if (nativePath) {
        const saved = (await desk.call('orbit:bio:save-asset', {
          filePath: nativePath,
          name: file.name,
          mime: file.type,
        })) as { ok: boolean; url?: string; name?: string; error?: string }
        if (saved?.ok && saved.url) {
          assetUrl = saved.url
          if (saved.name) cleanName = saved.name
        }
      }
      if (!assetUrl) {
        const dataUrl = await new Promise<string>((resolve) => {
          const reader = new FileReader()
          reader.onload = () => resolve(String(reader.result || ''))
          reader.onerror = () => resolve('')
          reader.readAsDataURL(file)
        })
        if (!dataUrl) return
        const saved = (await desk.call('orbit:bio:save-asset', {
          name: file.name,
          mime: file.type,
          base64: dataUrl,
        })) as { ok: boolean; url?: string; name?: string }
        assetUrl = saved?.ok && saved.url ? saved.url : dataUrl
      }
    } catch {
      say('Failed to import image/SVG')
      return
    }

    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => {
      const natW = img.naturalWidth || 480
      const natH = img.naturalHeight || 360
      const ratio = natH / Math.max(1, natW)
      const isSvg = file.name.toLowerCase().endsWith('.svg') || file.type === 'image/svg+xml'

      if (targetProject) {
        const w = Math.min(isSvg ? 680 : 600, natW)
        const h = Math.max(24, Math.round(w * ratio))
        const node: BioNode = {
          id: bioUid('image'),
          type: 'image',
          name: cleanName,
          parentId: null,
          x: 160,
          y: 80,
          w: Math.round(w),
          h,
          opacity: 100,
          radius: 0,
          visible: true,
          fill: '#18181B',
          fillEnabled: false,
          fillOpacity: 100,
          stroke: '#3F3F46',
          strokeEnabled: false,
          strokeWidth: 1,
          imageSrc: assetUrl,
          imageFit: 'contain',
        }
        const nextProj: OrbitBioProject = {
          ...targetProject,
          pages: targetProject.pages.map((pg, idx) => (idx === 0 ? { ...pg, nodes: [node] } : pg)),
        }
        openProject(nextProj)
        setSelectedIds([node.id])
        say(`Imported ${cleanName} (${natW} × ${natH})`)
        return
      }

      if (!activePage) return
      const pos = dropPos ?? pendingImagePosRef.current ?? {
        ...(engineRef.current?.getViewportCenterWorld() ?? { x: 240, y: 180 }),
        parentId: activePage.nodes.find((n) => n.type === 'frame')?.id ?? null,
      }
      pendingImagePosRef.current = null
      const parentFrame = pos.parentId ? activePage.nodes.find((n) => n.id === pos.parentId) : null
      const maxW = parentFrame ? Math.max(120, Math.min(isSvg ? 640 : 420, parentFrame.w - 32)) : (isSvg ? 680 : 480)
      const w = Math.min(maxW, natW)
      const h = Math.max(24, Math.round(w * ratio))
      const node: BioNode = {
        id: bioUid('image'),
        type: 'image',
        name: cleanName,
        parentId: pos.parentId,
        x: Math.round(pos.x - w / 2),
        y: Math.round(pos.y - Math.min(h, 400) / 2),
        w: Math.round(w),
        h,
        opacity: 100,
        radius: isSvg ? 0 : 10,
        visible: true,
        fill: '#18181B',
        fillEnabled: false,
        fillOpacity: 100,
        stroke: '#3F3F46',
        strokeEnabled: false,
        strokeWidth: 1,
        imageSrc: assetUrl,
        imageFit: isSvg ? 'contain' : 'cover',
      }
      commitPageNodes([...activePage.nodes, node], true)
      setSelectedIds([node.id])
      pickTool('select')
      say(`Placed ${cleanName} (${natW} × ${natH})`)
    }
    img.onerror = () => say(`Could not decode ${file.name}`)
    img.src = assetUrl
  }

  const handleImageFilePicked = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? [])
    e.target.value = ''
    if (files.length === 0) return
    if (view === 'home' || !activeProject) {
      const file = files.find(isSupportedMediaFile)
      if (!file) {
        say(`Unsupported file: ${files[0].name}`)
        return
      }
      const proj = createBlankBioProject(file.name.replace(/\.[^.]+$/, '') || 'Imported Bio')
      void placeMediaFile(file, null, proj)
      return
    }
    for (const file of files) {
      void placeMediaFile(file)
    }
  }

  const handleStageDragOver = (e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes('Files')) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
    if (!draggingFiles) setDraggingFiles(true)
  }

  const handleStageDragLeave = (e: React.DragEvent) => {
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
    setDraggingFiles(false)
  }

  const handleStageDrop = (e: React.DragEvent) => {
    e.preventDefault()
    setDraggingFiles(false)
    const files = Array.from(e.dataTransfer.files ?? []).filter(isSupportedMediaFile)
    if (files.length === 0) return
    const dropPos = engineRef.current?.getDropTargetAtClient(e.clientX, e.clientY) ?? null
    files.forEach((f, idx) => {
      const offsetPos = dropPos ? { ...dropPos, x: dropPos.x + idx * 24, y: dropPos.y + idx * 24 } : null
      void placeMediaFile(f, offsetPos)
    })
  }

  const handleHomeDrop = (e: React.DragEvent) => {
    e.preventDefault()
    setDraggingFiles(false)
    const file = Array.from(e.dataTransfer.files ?? []).find(isSupportedMediaFile)
    if (!file) return
    const proj = createBlankBioProject(file.name.replace(/\.[^.]+$/, '') || 'Imported Bio')
    void placeMediaFile(file, null, proj)
  }

  const handleInsertAssetBlock = (blockId: string) => {
    if (!activePage) return
    const block = BIO_ASSET_BLOCKS.find((b) => b.id === blockId)
    if (!block) return
    const selFrame =
      (selectedNode?.type === 'frame' ? selectedNode : null) ??
      (selectedNode?.parentId ? activePage.nodes.find((n) => n.id === selectedNode.parentId) : null) ??
      activePage.nodes.find((n) => n.type === 'frame') ??
      null
    const x = selFrame ? 32 : Math.round((engineRef.current?.getViewportCenterWorld().x ?? 240) - 240)
    const y = selFrame ? 32 : Math.round((engineRef.current?.getViewportCenterWorld().y ?? 200) - 60)
    const inserted = block.build(selFrame?.id ?? null, x, y)
    commitPageNodes([...activePage.nodes, ...inserted], true)
    setSelectedIds([inserted[0].id])
    setOpenDockMenu(null)
    say(`Inserted ${block.name}`)
  }

  const compiledBioHtml = useMemo(() => {
    if (!activePage) return ''
    const focusFrameId =
      selectedNode?.type === 'frame'
        ? selectedNode.id
        : selectedNode?.parentId ?? null
    return compileBioPageToHtml(activePage, focusFrameId)
  }, [activePage, selectedNode])

  const customBioFonts = useMemo(() => {
    if (!activePage) return []
    const focusFrameId =
      selectedNode?.type === 'frame'
        ? selectedNode.id
        : selectedNode?.parentId ?? null
    return listCustomGoogleFonts(activePage, focusFrameId)
  }, [activePage, selectedNode])

  const handleCopyBioHtml = useCallback(() => {
    if (!compiledBioHtml || !activePage) return
    const focusFrameId =
      selectedNode?.type === 'frame'
        ? selectedNode.id
        : selectedNode?.parentId ?? null
    const localCount = countLocalBioAssetImages(activePage, focusFrameId)
    void navigator.clipboard.writeText(compiledBioHtml)
    if (localCount > 0) {
      say(`Copied HTML — ${localCount} local image${localCount === 1 ? '' : 's'} omitted (upload to JanitorAI first)`)
    } else {
      say('JanitorAI Bio HTML copied to clipboard')
    }
  }, [compiledBioHtml, activePage, selectedNode, say])

  const handleExportPng = useCallback(
    async (targetNodeId?: string | null, format: 'png' | 'webp' = 'png') => {
      await engineRef.current?.waitForImages(2500)
      const mimeType = format === 'webp' ? 'image/webp' : 'image/png'
      const dataUrl = engineRef.current?.exportPng(targetNodeId, exportScale, mimeType, 0.92)
      if (!dataUrl) {
        say('Nothing visible to export')
        return
      }
      const targetName =
        (targetNodeId ? activePage?.nodes.find((n) => n.id === targetNodeId)?.name : null) ??
        activeProject?.name ??
        'bio-canvas'
      const res = (await desk.call('orbit:bio:export-png', {
        filename: `${targetName}-${exportScale}x`,
        format,
        dataUrl,
      })) as { ok: boolean; filePath?: string; canceled?: boolean; error?: string }
      if (res?.ok) say(`Exported ${format.toUpperCase()} (${exportScale}x)`)
      else if (!res?.canceled && res?.error) say(res.error)
    },
    [activePage, activeProject, exportScale, say],
  )

  const handleUploadToJanitor = useCallback(
    async (targetNodeId?: string | null) => {
      if (uploadingToJanitor) return
      setUploadingToJanitor(true)
      try {
        await engineRef.current?.waitForImages(2500)
        const dataUrl = engineRef.current?.exportPng(targetNodeId, exportScale, 'image/webp', 0.92)
        if (!dataUrl) {
          say('Nothing visible to upload')
          return
        }
        const base64 = dataUrl.includes(',') ? dataUrl.slice(dataUrl.indexOf(',') + 1) : dataUrl
        const targetName = (
          (targetNodeId ? activePage?.nodes.find((n) => n.id === targetNodeId)?.name : null) ??
          activeProject?.name ??
          'bio-graphic'
        ).replace(/[^a-zA-Z0-9._-]+/g, '-')
        const res = (await desk.call('orbit:bio:uploadMedia', {
          base64,
          filename: `${targetName || 'bio-graphic'}.webp`,
          mimeType: 'image/webp',
        })) as { ok?: boolean; mediaUrl?: string; error?: string }
        if (!res?.ok || !res.mediaUrl) {
          say(res?.error || 'Upload to JanitorAI failed')
          return
        }
        await navigator.clipboard.writeText(res.mediaUrl).catch(() => {})
        say('Uploaded WebP to JanitorAI — URL copied')
      } catch (err) {
        say(err instanceof Error ? err.message : 'Upload to JanitorAI failed')
      } finally {
        setUploadingToJanitor(false)
      }
    },
    [activePage, activeProject, exportScale, say, uploadingToJanitor],
  )

  const handleAlignSelected = (mode: 'left' | 'centerH' | 'right' | 'top' | 'centerV' | 'bottom') => {
    if (!activePage || !selectedNode) return
    const parent = selectedNode.parentId ? activePage.nodes.find((n) => n.id === selectedNode.parentId) : null
    if (!parent) return
    const patch: Partial<BioNode> = {}
    if (mode === 'left') patch.x = 0
    if (mode === 'centerH') patch.x = Math.round((parent.w - selectedNode.w) / 2)
    if (mode === 'right') patch.x = Math.round(parent.w - selectedNode.w)
    if (mode === 'top') patch.y = 0
    if (mode === 'centerV') patch.y = Math.round((parent.h - selectedNode.h) / 2)
    if (mode === 'bottom') patch.y = Math.round(parent.h - selectedNode.h)
    updateSelectedNode(patch, true)
  }

  const commitInlineText = () => {
    if (!editingText || !activePage) return
    if (editingText.mode === 'vector-to-text') {
      const trimmed = editingText.value.trim()
      if (trimmed) {
        const nextNodes = activePage.nodes.map((n) => {
          if (n.id !== editingText.nodeId) return n
          return replaceNodeTextPreservingStyle(n, editingText.value, activePage.nodes, {
            fontFamily: editingText.estFontFamily,
            fontSize: editingText.estFontSize,
            fontWeight: editingText.estFontWeight,
            lineHeight: editingText.estLineHeight,
            textAlign: editingText.estTextAlign,
          })
        })
        commitPageNodes(nextNodes, true)
        say('Converted outlined vector to editable text (style preserved)')
      }
      engineRef.current?.setEditingTextId(null)
      setEditingText(null)
      return
    }
    const nextNodes = activePage.nodes.map((n) => {
      if (n.id !== editingText.nodeId) return n
      if (editingText.mode === 'comment') return { ...n, commentText: editingText.value }
      return replaceNodeTextPreservingStyle(n, editingText.value, activePage.nodes)
    })
    commitPageNodes(nextNodes, true)
    engineRef.current?.setEditingTextId(null)
    setEditingText(null)
  }

  const commitLayerRename = () => {
    if (!renamingLayerId || !activePage) {
      setRenamingLayerId(null)
      return
    }
    const trimmed = renamingLayerVal.trim()
    if (trimmed) {
      commitPageNodes(
        activePage.nodes.map((n) => (n.id === renamingLayerId ? { ...n, name: trimmed } : n)),
        true,
      )
    }
    setRenamingLayerId(null)
  }

  const commitPageRename = () => {
    if (!renamingPageId || !activeProject) {
      setRenamingPageId(null)
      return
    }
    const trimmed = renamingPageVal.trim()
    if (trimmed) {
      mutateActiveProject((p) => ({
        ...p,
        pages: p.pages.map((pg) => (pg.id === renamingPageId ? { ...pg, name: trimmed } : pg)),
      }))
    }
    setRenamingPageId(null)
  }

  const quickActions = useMemo(
    () => [
      { id: 'fit', label: 'Zoom to fit', kbd: 'Shift+1', run: () => engineRef.current?.zoomToFit() },
      { id: '100', label: 'Zoom to 100%', kbd: 'Shift+0', run: () => engineRef.current?.setZoom(1) },
      { id: 'copy-html', label: 'Copy JanitorAI Bio HTML', kbd: '', run: handleCopyBioHtml },
      { id: 'export-png', label: 'Export PNG (2x)', kbd: '', run: () => void handleExportPng(selectedNode?.id ?? null) },
      { id: 'place-img', label: 'Place image…', kbd: 'Ctrl+Shift+K', run: () => { pendingImagePosRef.current = null; fileInputRef.current?.click() } },
      { id: 'dup', label: 'Duplicate selection', kbd: 'Ctrl+D', run: handleDuplicateSelected },
      { id: 'vars', label: 'Open local variables', kbd: '', run: () => setVariablesOpen(true) },
      ...BIO_ASSET_BLOCKS.map((b) => ({
        id: b.id,
        label: `Insert ${b.name}`,
        kbd: '',
        run: () => handleInsertAssetBlock(b.id),
      })),
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [selectedNode, handleCopyBioHtml, handleExportPng, handleDuplicateSelected],
  )

  const filteredActions = useMemo(() => {
    const q = actionsQuery.trim().toLowerCase()
    if (!q) return quickActions
    return quickActions.filter((a) => a.label.toLowerCase().includes(q))
  }, [actionsQuery, quickActions])

  const filteredTemplates = useMemo(() => {
    const q = templateSearch.trim().toLowerCase()
    return BIO_TEMPLATE_PRESETS.filter((t) => {
      if (templateFilter !== 'All' && t.category !== templateFilter) return false
      if (q && !t.name.toLowerCase().includes(q) && !t.description.toLowerCase().includes(q)) return false
      return true
    })
  }, [templateFilter, templateSearch])

  const topLevelNodes = useMemo(
    () => (activePage ? activePage.nodes.filter((n) => !n.parentId) : []),
    [activePage],
  )

  const filteredLayers = useMemo(() => {
    if (!activePage) return null
    const q = layerSearch.trim().toLowerCase()
    if (!q) return null
    return activePage.nodes.filter((n) => n.name.toLowerCase().includes(q))
  }, [activePage, layerSearch])

  const isMoveGroupActive = tool === 'select' || tool === 'hand' || tool === 'scale'
  const isFrameGroupActive = tool === 'frame' || tool === 'section' || tool === 'slice'
  const isShapeGroupActive = tool === 'rect' || tool === 'line' || tool === 'arrow' || tool === 'ellipse' || tool === 'polygon' || tool === 'star' || tool === 'image'
  const isPenGroupActive = tool === 'pen' || tool === 'pencil'

  // ==================== HOME / LOBBY VIEW ====================
  if (view === 'home' || !activeProject || !activePage) {
    return (
      <div
        className={`bio-home-shell rise${draggingFiles ? ' is-dropping' : ''}`}
        onDragOver={handleStageDragOver}
        onDragLeave={handleStageDragLeave}
        onDrop={handleHomeDrop}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept="image/svg+xml,image/png,image/jpeg,image/webp,image/gif,.svg"
          style={{ display: 'none' }}
          onChange={handleImageFilePicked}
        />
        <input
          ref={importProjectInputRef}
          type="file"
          accept=".json,.bio.json,application/json"
          style={{ display: 'none' }}
          onChange={(e) => void handleImportProjectFile(e)}
        />

        <div className="bio-home-head">
          <h2 className="bio-home-title">Bio Studio</h2>
          {openTabs.length > 0 && (
            <button type="button" className="btn small" onClick={() => setView('editor')}>
              Return to Canvas ({openTabs.length})
            </button>
          )}
        </div>

        <div className="bio-home-actions">
          <button type="button" className="bio-home-action-card" onClick={handleNewBlank}>
            <span className="bio-home-action-icon primary">+</span>
            <span className="bio-home-action-meta">
              <strong>New canvas</strong>
            </span>
          </button>
          <button
            type="button"
            className="bio-home-action-card"
            onClick={() => openProject(BIO_TEMPLATE_PRESETS[0].build())}
          >
            <span className="bio-home-action-icon"><IconFrame size={16} /></span>
            <span className="bio-home-action-meta">
              <strong>Quick bio (680 × 760)</strong>
            </span>
          </button>
          <button
            type="button"
            className="bio-home-action-card"
            onClick={() => fileInputRef.current?.click()}
          >
            <span className="bio-home-action-icon"><IconImage size={16} /></span>
            <span className="bio-home-action-meta">
              <strong>Import SVG / Image</strong>
            </span>
          </button>
          <button
            type="button"
            className="bio-home-action-card"
            onClick={() => importProjectInputRef.current?.click()}
          >
            <span className="bio-home-action-icon">⤓</span>
            <span className="bio-home-action-meta">
              <strong>Import project (.bio.json)</strong>
            </span>
          </button>
        </div>

        {projects.length > 0 && (
          <section className="bio-home-section">
            <div className="bio-home-section-kicker">Recent Projects · {projects.length}</div>
            <div className="bio-recent-list">
              {projects.map((p) => (
                <div key={p.id} className="bio-recent-row" onClick={() => openProject(p)}>
                  <div className="bio-recent-left">
                    <span className="bio-recent-dot" aria-hidden="true"><IconFrame size={13} /></span>
                    <span className="bio-recent-name">{p.name}</span>
                    <span className="bio-recent-sub">
                      {p.pages.length} {p.pages.length === 1 ? 'page' : 'pages'} · {p.pages.reduce((s, pg) => s + pg.nodes.length, 0)} layers
                    </span>
                  </div>
                  <div className="bio-recent-actions">
                    <button
                      type="button"
                      className="lg-wiki-textbtn"
                      onClick={(e) => {
                        e.stopPropagation()
                        handleExportSavedProject(p)
                      }}
                    >
                      Export
                    </button>
                    <button
                      type="button"
                      className="lg-wiki-textbtn"
                      onClick={(e) => {
                        e.stopPropagation()
                        void handleCopySavedProject(p)
                      }}
                    >
                      Copy
                    </button>
                    <button
                      type="button"
                      className="lg-wiki-textbtn orbit-options-disconnect"
                      onClick={(e) => {
                        e.stopPropagation()
                        if (confirmDeleteId !== p.id) {
                          setConfirmDeleteId(p.id)
                          if (confirmDeleteTimerRef.current) clearTimeout(confirmDeleteTimerRef.current)
                          confirmDeleteTimerRef.current = setTimeout(() => {
                            setConfirmDeleteId((cur) => (cur === p.id ? null : cur))
                          }, 3500)
                          return
                        }
                        if (confirmDeleteTimerRef.current) clearTimeout(confirmDeleteTimerRef.current)
                        setConfirmDeleteId(null)
                        void handleDeleteSavedProject(p.id)
                      }}
                    >
                      {confirmDeleteId === p.id ? 'Confirm?' : 'Delete'}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        <section className="bio-home-section">
          <div className="bio-home-templates-head">
            <div className="bio-home-section-kicker">Start from a JanitorAI Template</div>
            <div className="bio-home-template-controls">
              <input
                type="text"
                className="bio-home-search"
                placeholder="Search templates…"
                value={templateSearch}
                onChange={(e) => setTemplateSearch(e.target.value)}
              />
              <div className="bio-home-tabs">
                {(['All', 'Character Bios', 'Banners', 'Series', 'Minimal'] as TemplateFilter[]).map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    className={`bio-home-tab${templateFilter === cat ? ' on' : ''}`}
                    onClick={() => setTemplateFilter(cat)}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {filteredTemplates.length === 0 ? (
            <div className="bio-template-empty">
              <span>No templates match{templateSearch.trim() ? ` “${templateSearch.trim()}”` : ''}.</span>
              <button
                type="button"
                className="lg-wiki-textbtn"
                onClick={() => {
                  setTemplateSearch('')
                  setTemplateFilter('All')
                }}
              >
                Reset
              </button>
            </div>
          ) : (
            <div className="bio-template-grid">
              {filteredTemplates.map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  className="bio-template-card"
                  onClick={() => openProject(tpl.build())}
                >
                  <div className="bio-template-thumb" style={{ background: tpl.previewBg }}>
                    <TemplatePreviewThumb tpl={tpl} />
                  </div>
                  <div className="bio-template-meta">
                    <strong>{tpl.name}</strong>
                    <span>{tpl.sizeLabel}</span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>
      </div>
    )
  }

  // ==================== FULL-BLEED FIGCRAFT STUDIO ====================
  return (
    <div className="bio-studio">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/svg+xml,image/png,image/jpeg,image/webp,image/gif,.svg"
        multiple
        style={{ display: 'none' }}
        onChange={handleImageFilePicked}
      />
      <input
        ref={fillImageInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml"
        style={{ display: 'none' }}
        onChange={async (e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (!f || !selectedNode) return
          const dataUrl = await new Promise<string>((resolve) => {
            const reader = new FileReader()
            reader.onload = () => resolve(String(reader.result || ''))
            reader.onerror = () => resolve('')
            reader.readAsDataURL(f)
          })
          if (!dataUrl) return
          const saved = (await desk.call('orbit:bio:save-asset', { name: f.name, mime: f.type, base64: dataUrl })) as { ok?: boolean; url?: string }
          const url = saved?.ok && saved.url ? saved.url : dataUrl
          const layerId = fillImageTargetLayerRef.current
          const existingFills: BioFillLayer[] = selectedNode.fills?.length
            ? selectedNode.fills
            : [{ id: 'primary', enabled: selectedNode.fillEnabled, type: 'solid', color: selectedNode.fill, opacity: selectedNode.fillOpacity ?? 100 }]
          const nextFills = existingFills.map((fl, i) =>
            (layerId ? fl.id === layerId : i === 0) ? { ...fl, type: 'image' as const, imageSrc: url, imageFit: fl.imageFit ?? 'cover', enabled: true } : fl,
          )
          updateSelectedNode({ fills: nextFills, fillEnabled: true }, true)
        }}
      />

      {/* Top Tab Bar */}
      <header className="bio-topbar">
        <div className="bio-topbar-left">
          <button
            type="button"
            className="bio-topbar-home"
            title="Bio Studio Home & Templates"
            onClick={() => setView('home')}
          >
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="M3 10.5L12 3l9 7.5" />
              <path d="M5 9.5V20h14V9.5" />
            </svg>
          </button>

          <div className="bio-tabs">
            {openTabs.map((t) => (
              <div
                key={t.id}
                className={`bio-tab${t.id === activeProject.id ? ' on' : ''}`}
                onClick={() => {
                  setActiveProjectId(t.id)
                  setSelectedIds([])
                }}
              >
                <span className="bio-tab-dot" />
                {renamingProject && t.id === activeProject.id ? (
                  <input
                    autoFocus
                    type="text"
                    className="bio-rename-inp"
                    style={{ width: 110, height: 20 }}
                    value={renamingProjectVal}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => setRenamingProjectVal(e.target.value)}
                    onBlur={() => {
                      const trimmed = renamingProjectVal.trim()
                      if (trimmed) mutateActiveProject((p) => ({ ...p, name: trimmed }))
                      setRenamingProject(false)
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        const trimmed = renamingProjectVal.trim()
                        if (trimmed) mutateActiveProject((p) => ({ ...p, name: trimmed }))
                        setRenamingProject(false)
                      } else if (e.key === 'Escape') {
                        setRenamingProject(false)
                      }
                    }}
                  />
                ) : (
                  <span
                    className="bio-tab-title"
                    onDoubleClick={(e) => {
                      if (t.id !== activeProject.id) return
                      e.stopPropagation()
                      setRenamingProject(true)
                      setRenamingProjectVal(t.name)
                    }}
                  >
                    {t.name}
                  </span>
                )}
                <button
                  type="button"
                  className="bio-tab-close"
                  aria-label="Close tab"
                  onClick={(e) => {
                    e.stopPropagation()
                    closeTab(t.id)
                  }}
                >
                  ×
                </button>
              </div>
            ))}
            <button type="button" className="bio-tab-add" title="New bio canvas" onClick={handleNewBlank}>
              +
            </button>
          </div>
        </div>

        <div className="bio-topbar-right">
          <OrbitCollabButton
            variant="default"
            allowHost={false}
            collab={collab}
            onToast={say}
          />
          <button
            type="button"
            className={`bio-topbar-btn${showRulers ? ' primary' : ''}`}
            title="Toggle Rulers & Guides (Shift+R)"
            onClick={() => setShowRulers((v) => !v)}
          >
            Rulers
          </button>
          <button type="button" className="bio-topbar-btn" onClick={handleCopyBioHtml}>
            Copy Bio HTML
          </button>
          <button
            type="button"
            className="bio-topbar-btn primary"
            onClick={() => void handleExportPng(selectedNode?.id ?? activePage.nodes.find((n) => n.type === 'frame')?.id ?? null)}
          >
            Export PNG
          </button>
        </div>
      </header>

      <div className="bio-workspace">
        {/* Far-Left Icon Rail */}
        <nav className="bio-rail" aria-label="Bio Studio panels">
          <button
            type="button"
            className={`bio-rail-btn${railTab === 'file' && !leftCollapsed ? ' on' : ''}`}
            onClick={() => {
              if (railTab === 'file' && !leftCollapsed) setLeftCollapsed(true)
              else { setRailTab('file'); setLeftCollapsed(false) }
            }}
          >
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.7">
              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
              <polyline points="14 2 14 8 20 8" />
            </svg>
            <span>File</span>
          </button>
          <button
            type="button"
            className={`bio-rail-btn${railTab === 'assets' && !leftCollapsed ? ' on' : ''}`}
            onClick={() => {
              if (railTab === 'assets' && !leftCollapsed) setLeftCollapsed(true)
              else { setRailTab('assets'); setLeftCollapsed(false) }
            }}
          >
            <IconComponents size={16} />
            <span>Assets</span>
          </button>
          <button
            type="button"
            className={`bio-rail-btn${variablesOpen ? ' on' : ''}`}
            onClick={() => setVariablesOpen((v) => !v)}
          >
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.7">
              <circle cx="8" cy="8" r="2.2" />
              <circle cx="16" cy="8" r="2.2" />
              <circle cx="8" cy="16" r="2.2" />
              <circle cx="16" cy="16" r="2.2" />
            </svg>
            <span>Variables</span>
          </button>
        </nav>

        {/* Left Sidebar */}
        {!leftCollapsed && (
          <>
          <aside className="bio-left" style={{ width: leftWidth }}>
            {railTab === 'file' ? (
              <>
                <div className="bio-left-doc">
                  <div className="bio-left-doc-top">
                    <input
                      type="text"
                      className="bio-doc-title"
                      value={activeProject.name}
                      onChange={(e) => mutateActiveProject((p) => ({ ...p, name: e.target.value }))}
                    />
                    <button
                      type="button"
                      className="bio-mini-iconbtn"
                      title="Collapse panel"
                      onClick={() => setLeftCollapsed(true)}
                    >
                      <IconCollapsePanel size={14} />
                    </button>
                  </div>
                  <span className="bio-doc-sub">{activeProject.category || 'Drafts'}</span>
                </div>

                <div className="bio-left-section">
                  <div className="bio-left-section-head">
                    <span>Pages</span>
                    <button
                      type="button"
                      className="bio-mini-iconbtn"
                      title="Add page"
                      onClick={() => {
                        const newPg: BioPage = {
                          id: bioUid('page'),
                          name: `Page ${activeProject.pages.length + 1}`,
                          bg: '#000000',
                          bgOpacity: 100,
                          nodes: [],
                        }
                        mutateActiveProject((p) => ({
                          ...p,
                          activePageId: newPg.id,
                          pages: [...p.pages, newPg],
                        }))
                        setSelectedIds([])
                      }}
                    >
                      +
                    </button>
                  </div>
                  <div className="bio-pages-list">
                    {activeProject.pages.map((pg) =>
                      renamingPageId === pg.id ? (
                        <input
                          key={pg.id}
                          autoFocus
                          type="text"
                          className="bio-rename-inp"
                          value={renamingPageVal}
                          onChange={(e) => setRenamingPageVal(e.target.value)}
                          onBlur={commitPageRename}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') commitPageRename()
                            else if (e.key === 'Escape') setRenamingPageId(null)
                          }}
                        />
                      ) : (
                        <button
                          key={pg.id}
                          type="button"
                          className={`bio-page-item${pg.id === activePage.id ? ' on' : ''}`}
                          onClick={() => {
                            mutateActiveProject((p) => ({ ...p, activePageId: pg.id }))
                            setSelectedIds([])
                          }}
                          onDoubleClick={() => {
                            setRenamingPageId(pg.id)
                            setRenamingPageVal(pg.name)
                          }}
                          onContextMenu={(e) => {
                            e.preventDefault()
                            setContextMenu({ x: e.clientX, y: e.clientY, kind: 'page', targetId: pg.id })
                          }}
                        >
                          {pg.name}
                        </button>
                      ),
                    )}
                  </div>
                </div>

                <div className="bio-left-section bio-layers-section">
                  <div className="bio-left-section-head">
                    <span>Layers</span>
                    <button
                      type="button"
                      className={`bio-mini-iconbtn${layerSearchOpen ? ' on' : ''}`}
                      title="Search layers"
                      onClick={() => {
                        setLayerSearchOpen((v) => !v)
                        if (layerSearchOpen) setLayerSearch('')
                      }}
                    >
                      <IconSearch size={13} />
                    </button>
                  </div>
                  {layerSearchOpen && (
                    <input
                      autoFocus
                      type="text"
                      className="bio-layer-search"
                      placeholder="Filter layers…"
                      value={layerSearch}
                      onChange={(e) => setLayerSearch(e.target.value)}
                    />
                  )}
                  <div className="bio-layers-tree">
                    {activePage.nodes.length === 0 ? (
                      <p className="bio-layers-empty">Add a frame (F) or a shape (R) to get started.</p>
                    ) : filteredLayers ? (
                      filteredLayers.map((n) => (
                        <div
                          key={n.id}
                          className={`bio-layer-row${selectedIds.includes(n.id) ? ' on' : ''}`}
                          onClick={() => setSelectedIds([n.id])}
                        >
                          <span className="bio-layer-ico">{renderNodeIcon(n.type, 13)}</span>
                          <span className="bio-layer-name">{n.name}</span>
                        </div>
                      ))
                    ) : (
                      (() => {
                        const renderTree = (item: BioNode, depth: number): ReactNode => {
                          const isContainer = item.type === 'frame' || item.type === 'group'
                          const children = isContainer ? activePage.nodes.filter((c) => c.parentId === item.id) : []
                          const isCollapsed = collapsedContainers.has(item.id)
                          const dropPos = dropLayerTarget?.id === item.id ? dropLayerTarget.pos : null
                          return (
                            <div key={item.id}>
                              <div
                                draggable={renamingLayerId !== item.id}
                                style={{ paddingLeft: `${8 + depth * 14}px` }}
                                className={`bio-layer-row${selectedIds.includes(item.id) ? ' on' : ''}${!item.visible ? ' muted' : ''}${dropPos ? ` drop-${dropPos}` : ''}`}
                                onClick={(e) => {
                                  if (e.shiftKey) {
                                    setSelectedIds((prev) =>
                                      prev.includes(item.id) ? prev.filter((x) => x !== item.id) : [...prev, item.id],
                                    )
                                  } else {
                                    setSelectedIds([item.id])
                                  }
                                }}
                                onDoubleClick={(e) => {
                                  e.stopPropagation()
                                  setRenamingLayerId(item.id)
                                  setRenamingLayerVal(item.name)
                                }}
                                onContextMenu={(e) => {
                                  e.preventDefault()
                                  if (!selectedIds.includes(item.id)) setSelectedIds([item.id])
                                  setContextMenu({ x: e.clientX, y: e.clientY, kind: 'layer', targetId: item.id })
                                }}
                                onDragStart={(e) => {
                                  setDragLayerId(item.id)
                                  e.dataTransfer.effectAllowed = 'move'
                                }}
                                onDragOver={(e) => {
                                  if (!dragLayerId || dragLayerId === item.id) return
                                  e.preventDefault()
                                  const rect = e.currentTarget.getBoundingClientRect()
                                  const relY = (e.clientY - rect.top) / Math.max(1, rect.height)
                                  const pos: 'before' | 'inside' | 'after' =
                                    isContainer && relY > 0.25 && relY < 0.75
                                      ? 'inside'
                                      : relY < 0.5
                                        ? 'before'
                                        : 'after'
                                  setDropLayerTarget({ id: item.id, pos })
                                }}
                                onDragLeave={() => {
                                  if (dropLayerTarget?.id === item.id) setDropLayerTarget(null)
                                }}
                                onDrop={(e) => {
                                  e.preventDefault()
                                  if (dragLayerId && dropLayerTarget) {
                                    handleLayerDrop(dragLayerId, dropLayerTarget.id, dropLayerTarget.pos)
                                  }
                                  setDragLayerId(null)
                                  setDropLayerTarget(null)
                                }}
                                onDragEnd={() => {
                                  setDragLayerId(null)
                                  setDropLayerTarget(null)
                                }}
                              >
                                {isContainer && children.length > 0 ? (
                                  <button
                                    type="button"
                                    className={`bio-layer-caret${isCollapsed ? ' collapsed' : ''}`}
                                    onClick={(e) => {
                                      e.stopPropagation()
                                      setCollapsedContainers((prev) => {
                                        const next = new Set(prev)
                                        if (next.has(item.id)) next.delete(item.id)
                                        else next.add(item.id)
                                        return next
                                      })
                                    }}
                                  >
                                    <IconChevronDown size={9} />
                                  </button>
                                ) : (
                                  <span className="bio-layer-caret-spacer" />
                                )}
                                <span className="bio-layer-ico">{renderNodeIcon(item.type, 13)}</span>
                                {renamingLayerId === item.id ? (
                                  <input
                                    autoFocus
                                    type="text"
                                    className="bio-rename-inp"
                                    value={renamingLayerVal}
                                    onClick={(e) => e.stopPropagation()}
                                    onChange={(e) => setRenamingLayerVal(e.target.value)}
                                    onBlur={commitLayerRename}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') commitLayerRename()
                                      else if (e.key === 'Escape') setRenamingLayerId(null)
                                    }}
                                  />
                                ) : (
                                  <span className="bio-layer-name">{item.name}</span>
                                )}
                                <div className="bio-layer-actions">
                                  <button
                                    type="button"
                                    className={`bio-layer-act${item.locked ? ' active' : ''}`}
                                    title={item.locked ? 'Unlock' : 'Lock'}
                                    onClick={(e) => {
                                      e.stopPropagation()
                                      commitPageNodes(
                                        activePage.nodes.map((x) => (x.id === item.id ? { ...x, locked: !x.locked } : x)),
                                        true,
                                      )
                                    }}
                                  >
                                    {item.locked ? <IconLock size={11} /> : <IconUnlock size={11} />}
                                  </button>
                                  <button
                                    type="button"
                                    className={`bio-layer-act${!item.visible ? ' active' : ''}`}
                                    title={item.visible ? 'Hide' : 'Show'}
                                    onClick={(e) => {
                                      e.stopPropagation()
                                      commitPageNodes(
                                        activePage.nodes.map((x) => (x.id === item.id ? { ...x, visible: !x.visible } : x)),
                                        true,
                                      )
                                    }}
                                  >
                                    {item.visible ? <IconEye size={12} /> : <IconEyeOff size={12} />}
                                  </button>
                                </div>
                              </div>
                              {isContainer && !isCollapsed && children.map((ch) => renderTree(ch, depth + 1))}
                            </div>
                          )
                        }
                        return topLevelNodes.map((n) => renderTree(n, 0))
                      })()
                    )}
                  </div>
                </div>
              </>
            ) : (
              <div className="bio-left-section bio-assets-section">
                <div className="bio-left-section-head">
                  <span>Bio Blocks &amp; Assets</span>
                  <button type="button" className="bio-mini-iconbtn" title="Collapse panel" onClick={() => setLeftCollapsed(true)}>
                    <IconCollapsePanel size={14} />
                  </button>
                </div>
                <p className="bio-layers-empty" style={{ marginBottom: 8 }}>
                  Click any block to drop it into your active frame.
                </p>
                <div className="bio-assets-list">
                  {BIO_ASSET_BLOCKS.map((blk) => (
                    <button
                      key={blk.id}
                      type="button"
                      className="bio-asset-card"
                      onClick={() => handleInsertAssetBlock(blk.id)}
                    >
                      <strong>{blk.name}</strong>
                      <span>{blk.subtitle}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </aside>
          <div
            className={`bio-resizer${resizingPanel === 'left' ? ' is-dragging' : ''}`}
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize left panel"
            title="Drag to resize · Double-click to reset"
            onPointerDown={(e) => startPanelResize('left', e)}
            onDoubleClick={() => {
              setLeftWidth(224)
              try { localStorage.setItem('sunless:bio:left-width', '224') } catch {}
            }}
          />
          </>
        )}

        {/* Center Infinite Canvas Stage */}
        <main
          className="bio-stage"
          onDragOver={handleStageDragOver}
          onDragLeave={handleStageDragLeave}
          onDrop={handleStageDrop}
        >
          <canvas ref={canvasRef} className="bio-canvas" />

          {draggingFiles && (
            <div className="bio-drop-overlay" aria-hidden="true">
              <div className="bio-drop-pill">Drop SVG or image onto canvas</div>
            </div>
          )}

          {/* Inline Text Editing Overlay (text, comment, or vector-to-text conversion) */}
          {editingText && (() => {
            const editNode = activePage.nodes.find((n) => n.id === editingText.nodeId)
            const fs =
              editingText.mode === 'comment'
                ? 13
                : editingText.mode === 'vector-to-text'
                  ? (editingText.estFontSize ?? 32) * editingText.zoom
                  : (editNode?.fontSize ?? 14) * editingText.zoom
            const fw =
              editingText.mode === 'vector-to-text'
                ? (editingText.estFontWeight ?? 700)
                : (editNode?.fontWeight ?? 400)
            const align =
              editingText.mode === 'vector-to-text'
                ? (editingText.estTextAlign ?? 'center')
                : (editNode?.textAlign ?? 'left')
            const ff =
              editingText.mode === 'vector-to-text'
                ? (editingText.estFontFamily || editNode?.fontFamily || 'Inter, sans-serif')
                : (editNode?.fontFamily || 'Inter, sans-serif')
            const lh =
              editingText.mode === 'vector-to-text'
                ? (editingText.estLineHeight ?? editNode?.lineHeight ?? 1.25)
                : (editNode?.lineHeight ?? 1.25)
            const txtColor =
              editingText.mode === 'comment'
                ? '#F4F4F5'
                : (editNode?.fills?.find((f) => f.enabled)?.stops?.[0]?.color || editNode?.fill || '#F4F4F5')
            const sh = editNode?.shadow?.enabled ? editNode.shadow : editNode?.effects?.find((e) => e.enabled && e.type === 'drop-shadow')
            const textShadow = sh
              ? `${Math.round(sh.x * editingText.zoom)}px ${Math.round(sh.y * editingText.zoom)}px ${Math.round(sh.blur * editingText.zoom)}px ${sh.color}`
              : undefined
            return (
              <textarea
                autoFocus
                className="bio-inline-text"
                placeholder={
                  editingText.mode === 'vector-to-text'
                    ? 'Type replacement text… (Esc keeps vector)'
                    : editingText.mode === 'comment'
                      ? 'Write a comment…'
                      : 'Type text…'
                }
                style={{
                  left: editingText.x,
                  top: editingText.y,
                  width: Math.max(120, editingText.w),
                  minHeight: Math.max(30, editingText.h),
                  fontSize: `${Math.max(11, fs)}px`,
                  fontWeight: fw,
                  fontStyle: editNode?.fontStyle ?? 'normal',
                  fontFamily: ff,
                  lineHeight: lh,
                  letterSpacing: editNode?.letterSpacing ? `${editNode.letterSpacing * editingText.zoom}px` : undefined,
                  textAlign: align,
                  color: txtColor,
                  textShadow,
                }}
                value={editingText.value}
                onChange={(e) => setEditingText({ ...editingText, value: e.target.value })}
                onBlur={commitInlineText}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    engineRef.current?.setEditingTextId(null)
                    setEditingText(null)
                  } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                    commitInlineText()
                  }
                }}
              />
            )
          })()}

          {/* Local Variables Modal */}
          {variablesOpen && (
            <div className="bio-vars-modal">
              <div className="bio-vars-head">
                <strong>Local variables</strong>
                <button type="button" className="bio-mini-iconbtn" onClick={() => setVariablesOpen(false)}>×</button>
              </div>
              <div className="bio-vars-body">
                {activeProject.variables.map((v) => (
                  <div key={v.id} className="bio-var-row">
                    <input
                      type="text"
                      className="bio-inp"
                      value={v.name}
                      onChange={(e) =>
                        mutateActiveProject((p) => ({
                          ...p,
                          variables: p.variables.map((item) => (item.id === v.id ? { ...item, name: e.target.value } : item)),
                        }))
                      }
                    />
                    {v.kind === 'color' ? (
                      <div className="bio-var-color">
                        <input
                          type="color"
                          value={v.value}
                          onChange={(e) =>
                            mutateActiveProject((p) => ({
                              ...p,
                              variables: p.variables.map((item) => (item.id === v.id ? { ...item, value: e.target.value } : item)),
                            }))
                          }
                        />
                        <span className="mono">{v.value.toUpperCase()}</span>
                        {selectedNode && (
                          <button
                            type="button"
                            className="bio-topbar-btn"
                            onClick={() => updateSelectedNode({ fill: v.value, fillEnabled: true }, true)}
                          >
                            Apply
                          </button>
                        )}
                      </div>
                    ) : (
                      <input
                        type="text"
                        className="bio-inp"
                        value={v.value}
                        onChange={(e) =>
                          mutateActiveProject((p) => ({
                            ...p,
                            variables: p.variables.map((item) => (item.id === v.id ? { ...item, value: e.target.value } : item)),
                          }))
                        }
                      />
                    )}
                  </div>
                ))}
                <button
                  type="button"
                  className="bio-topbar-btn primary"
                  style={{ alignSelf: 'flex-start', marginTop: 8 }}
                  onClick={() => {
                    const nv: BioVariable = { id: bioUid('var'), name: 'New Color', kind: 'color', value: '#F472B6' }
                    mutateActiveProject((p) => ({ ...p, variables: [...p.variables, nv] }))
                  }}
                >
                  + Add color variable
                </button>
              </div>
            </div>
          )}

          {/* Quick Actions Command Palette (⚡ / Ctrl+K) */}
          {actionsOpen && (
            <div className="bio-actions-modal">
              <div className="bio-actions-search-row">
                <IconActions size={14} />
                <input
                  autoFocus
                  type="text"
                  placeholder="Run an action or insert a bio block…"
                  value={actionsQuery}
                  onChange={(e) => setActionsQuery(e.target.value)}
                />
                <button type="button" className="bio-mini-iconbtn" onClick={() => setActionsOpen(false)}>×</button>
              </div>
              <div className="bio-actions-list">
                {filteredActions.map((act) => (
                  <button
                    key={act.id}
                    type="button"
                    className="bio-action-item"
                    onClick={() => {
                      setActionsOpen(false)
                      act.run()
                    }}
                  >
                    <span>{act.label}</span>
                    {act.kbd && <kbd>{act.kbd}</kbd>}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Help / Shortcuts Popover (?) */}
          {helpOpen && (
            <div className="bio-help-popover">
              <div className="bio-vars-head">
                <strong>Keyboard shortcuts</strong>
                <button type="button" className="bio-mini-iconbtn" onClick={() => setHelpOpen(false)}>×</button>
              </div>
              <div className="bio-help-grid">
                <div><span>Move / Hand / Scale</span><kbd>V / H / K</kbd></div>
                <div><span>Frame / Section / Slice</span><kbd>F / ⇧S / S</kbd></div>
                <div><span>Rect / Line / Arrow / Ellipse</span><kbd>R / L / ⇧L / O</kbd></div>
                <div><span>Pen / Pencil / Text / Comment</span><kbd>P / ⇧P / T / C</kbd></div>
                <div><span>Place Image</span><kbd>Ctrl+⇧K</kbd></div>
                <div><span>Quick Actions</span><kbd>Ctrl+K</kbd></div>
                <div><span>Pan / Zoom</span><kbd>Space / Ctrl+Wheel</kbd></div>
                <div><span>Zoom to Fit / 100%</span><kbd>⇧1 / ⇧0</kbd></div>
                <div><span>Undo / Redo / Duplicate</span><kbd>Ctrl+Z / ⇧Z / D</kbd></div>
              </div>
            </div>
          )}

          {/* Pixel-Accurate FigCraft Floating Bottom Tool Dock */}
          <div className="bio-dock" role="toolbar" aria-label="Canvas tools">
            {/* 1. Move / Hand / Scale */}
            <div className="bio-dock-split">
              <button
                type="button"
                className={`bio-dock-btn${isMoveGroupActive ? ' on' : ''}`}
                title="Move (V)"
                onClick={() => pickTool(lastMoveTool)}
              >
                {lastMoveTool === 'hand' ? <IconHand size={16} /> : lastMoveTool === 'scale' ? <IconScale size={16} /> : <IconMove size={16} />}
              </button>
              <button
                type="button"
                className={`bio-dock-chev${openDockMenu === 'move' ? ' open' : ''}`}
                aria-label="Move tools"
                onClick={() => setOpenDockMenu((m) => (m === 'move' ? null : 'move'))}
              >
                <IconChevronDown size={10} />
              </button>
              {openDockMenu === 'move' && (
                <div className="bio-dock-flyout">
                  <button type="button" className={tool === 'select' ? 'active' : ''} onClick={() => pickTool('select')}>
                    <span className="bio-fly-chk">{tool === 'select' && <IconCheck size={12} />}</span>
                    <span className="bio-fly-ico"><IconMove size={15} /></span>
                    <span className="bio-fly-lbl">Move</span>
                    <kbd>V</kbd>
                  </button>
                  <button type="button" className={tool === 'hand' ? 'active' : ''} onClick={() => pickTool('hand')}>
                    <span className="bio-fly-chk">{tool === 'hand' && <IconCheck size={12} />}</span>
                    <span className="bio-fly-ico"><IconHand size={15} /></span>
                    <span className="bio-fly-lbl">Hand tool</span>
                    <kbd>H</kbd>
                  </button>
                  <button type="button" className={tool === 'scale' ? 'active' : ''} onClick={() => pickTool('scale')}>
                    <span className="bio-fly-chk">{tool === 'scale' && <IconCheck size={12} />}</span>
                    <span className="bio-fly-ico"><IconScale size={15} /></span>
                    <span className="bio-fly-lbl">Scale</span>
                    <kbd>K</kbd>
                  </button>
                </div>
              )}
            </div>

            {/* 2. Frame / Section / Slice */}
            <div className="bio-dock-split">
              <button
                type="button"
                className={`bio-dock-btn${isFrameGroupActive ? ' on' : ''}`}
                title="Frame (F)"
                onClick={() => pickTool(lastFrameTool)}
              >
                {lastFrameTool === 'section' ? <IconSection size={16} /> : lastFrameTool === 'slice' ? <IconSlice size={16} /> : <IconFrame size={16} />}
              </button>
              <button
                type="button"
                className={`bio-dock-chev${openDockMenu === 'frame' ? ' open' : ''}`}
                aria-label="Region tools"
                onClick={() => setOpenDockMenu((m) => (m === 'frame' ? null : 'frame'))}
              >
                <IconChevronDown size={10} />
              </button>
              {openDockMenu === 'frame' && (
                <div className="bio-dock-flyout">
                  <button type="button" className={tool === 'frame' ? 'active' : ''} onClick={() => pickTool('frame')}>
                    <span className="bio-fly-chk">{tool === 'frame' && <IconCheck size={12} />}</span>
                    <span className="bio-fly-ico"><IconFrame size={15} /></span>
                    <span className="bio-fly-lbl">Frame</span>
                    <kbd>F</kbd>
                  </button>
                  <button type="button" className={tool === 'section' ? 'active' : ''} onClick={() => pickTool('section')}>
                    <span className="bio-fly-chk">{tool === 'section' && <IconCheck size={12} />}</span>
                    <span className="bio-fly-ico"><IconSection size={15} /></span>
                    <span className="bio-fly-lbl">Section</span>
                    <kbd>⇧S</kbd>
                  </button>
                  <button type="button" className={tool === 'slice' ? 'active' : ''} onClick={() => pickTool('slice')}>
                    <span className="bio-fly-chk">{tool === 'slice' && <IconCheck size={12} />}</span>
                    <span className="bio-fly-ico"><IconSlice size={15} /></span>
                    <span className="bio-fly-lbl">Slice</span>
                    <kbd>S</kbd>
                  </button>
                </div>
              )}
            </div>

            {/* 3. Shapes & Image */}
            <div className="bio-dock-split">
              <button
                type="button"
                className={`bio-dock-btn${isShapeGroupActive ? ' on' : ''}`}
                title="Shapes (R)"
                onClick={() => pickTool(lastShapeTool)}
              >
                {lastShapeTool === 'ellipse' ? <IconEllipse size={16} /> :
                  lastShapeTool === 'line' ? <IconLine size={16} /> :
                  lastShapeTool === 'arrow' ? <IconArrow size={16} /> :
                  lastShapeTool === 'polygon' ? <IconPolygon size={16} /> :
                  lastShapeTool === 'star' ? <IconStar size={16} /> :
                  lastShapeTool === 'image' ? <IconImage size={16} /> :
                  <IconRect size={16} />}
              </button>
              <button
                type="button"
                className={`bio-dock-chev${openDockMenu === 'shape' ? ' open' : ''}`}
                aria-label="Shape tools"
                onClick={() => setOpenDockMenu((m) => (m === 'shape' ? null : 'shape'))}
              >
                <IconChevronDown size={10} />
              </button>
              {openDockMenu === 'shape' && (
                <div className="bio-dock-flyout">
                  <button type="button" className={tool === 'rect' ? 'active' : ''} onClick={() => pickTool('rect')}>
                    <span className="bio-fly-chk">{tool === 'rect' && <IconCheck size={12} />}</span>
                    <span className="bio-fly-ico"><IconRect size={15} /></span>
                    <span className="bio-fly-lbl">Rectangle</span>
                    <kbd>R</kbd>
                  </button>
                  <button type="button" className={tool === 'line' ? 'active' : ''} onClick={() => pickTool('line')}>
                    <span className="bio-fly-chk">{tool === 'line' && <IconCheck size={12} />}</span>
                    <span className="bio-fly-ico"><IconLine size={15} /></span>
                    <span className="bio-fly-lbl">Line</span>
                    <kbd>L</kbd>
                  </button>
                  <button type="button" className={tool === 'arrow' ? 'active' : ''} onClick={() => pickTool('arrow')}>
                    <span className="bio-fly-chk">{tool === 'arrow' && <IconCheck size={12} />}</span>
                    <span className="bio-fly-ico"><IconArrow size={15} /></span>
                    <span className="bio-fly-lbl">Arrow</span>
                    <kbd>⇧L</kbd>
                  </button>
                  <button type="button" className={tool === 'ellipse' ? 'active' : ''} onClick={() => pickTool('ellipse')}>
                    <span className="bio-fly-chk">{tool === 'ellipse' && <IconCheck size={12} />}</span>
                    <span className="bio-fly-ico"><IconEllipse size={15} /></span>
                    <span className="bio-fly-lbl">Ellipse</span>
                    <kbd>O</kbd>
                  </button>
                  <button type="button" className={tool === 'polygon' ? 'active' : ''} onClick={() => pickTool('polygon')}>
                    <span className="bio-fly-chk">{tool === 'polygon' && <IconCheck size={12} />}</span>
                    <span className="bio-fly-ico"><IconPolygon size={15} /></span>
                    <span className="bio-fly-lbl">Polygon</span>
                    <kbd />
                  </button>
                  <button type="button" className={tool === 'star' ? 'active' : ''} onClick={() => pickTool('star')}>
                    <span className="bio-fly-chk">{tool === 'star' && <IconCheck size={12} />}</span>
                    <span className="bio-fly-ico"><IconStar size={15} /></span>
                    <span className="bio-fly-lbl">Star</span>
                    <kbd />
                  </button>
                  <div className="bio-fly-sep" />
                  <button
                    type="button"
                    onClick={() => {
                      setOpenDockMenu(null)
                      pendingImagePosRef.current = null
                      fileInputRef.current?.click()
                    }}
                  >
                    <span className="bio-fly-chk" />
                    <span className="bio-fly-ico"><IconImage size={15} /></span>
                    <span className="bio-fly-lbl">Place image…</span>
                    <kbd>Ctrl+⇧K</kbd>
                  </button>
                </div>
              )}
            </div>

            {/* 4. Pen / Pencil */}
            <div className="bio-dock-split">
              <button
                type="button"
                className={`bio-dock-btn${isPenGroupActive ? ' on' : ''}`}
                title="Pen (P)"
                onClick={() => pickTool(lastPenTool)}
              >
                {lastPenTool === 'pencil' ? <IconPencil size={16} /> : <IconPen size={16} />}
              </button>
              <button
                type="button"
                className={`bio-dock-chev${openDockMenu === 'pen' ? ' open' : ''}`}
                aria-label="Vector tools"
                onClick={() => setOpenDockMenu((m) => (m === 'pen' ? null : 'pen'))}
              >
                <IconChevronDown size={10} />
              </button>
              {openDockMenu === 'pen' && (
                <div className="bio-dock-flyout">
                  <button type="button" className={tool === 'pen' ? 'active' : ''} onClick={() => pickTool('pen')}>
                    <span className="bio-fly-chk">{tool === 'pen' && <IconCheck size={12} />}</span>
                    <span className="bio-fly-ico"><IconPen size={15} /></span>
                    <span className="bio-fly-lbl">Pen</span>
                    <kbd>P</kbd>
                  </button>
                  <button type="button" className={tool === 'pencil' ? 'active' : ''} onClick={() => pickTool('pencil')}>
                    <span className="bio-fly-chk">{tool === 'pencil' && <IconCheck size={12} />}</span>
                    <span className="bio-fly-ico"><IconPencil size={15} /></span>
                    <span className="bio-fly-lbl">Pencil</span>
                    <kbd>⇧P</kbd>
                  </button>
                </div>
              )}
            </div>

            {/* 5. Text */}
            <button
              type="button"
              className={`bio-dock-btn${tool === 'text' ? ' on' : ''}`}
              title="Text (T)"
              onClick={() => pickTool('text')}
            >
              <IconText size={16} />
            </button>

            {/* 6. Comment */}
            <button
              type="button"
              className={`bio-dock-btn${tool === 'comment' ? ' on' : ''}`}
              title="Comment (C)"
              onClick={() => pickTool('comment')}
            >
              <IconComment size={16} />
            </button>

            {/* 7. Components / Bio Blocks Quick-Picker */}
            <div className="bio-dock-split">
              <button
                type="button"
                className={`bio-dock-btn${openDockMenu === 'components' ? ' on' : ''}`}
                title="Bio Blocks & Components"
                onClick={() => setOpenDockMenu((m) => (m === 'components' ? null : 'components'))}
              >
                <IconComponents size={16} />
              </button>
              {openDockMenu === 'components' && (
                <div className="bio-dock-flyout bio-dock-flyout-wide">
                  <div className="bio-fly-head">Insert JanitorAI Bio Block</div>
                  {BIO_ASSET_BLOCKS.map((blk) => (
                    <button key={blk.id} type="button" onClick={() => handleInsertAssetBlock(blk.id)}>
                      <span className="bio-fly-ico"><IconComponents size={14} /></span>
                      <span className="bio-fly-lbl">{blk.name}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* 8. Quick Actions (⚡) */}
            <button
              type="button"
              className={`bio-dock-btn${actionsOpen ? ' on' : ''}`}
              title="Actions (Ctrl+K)"
              onClick={() => {
                setActionsOpen((v) => !v)
                setActionsQuery('')
                setOpenDockMenu(null)
              }}
            >
              <IconActions size={16} />
            </button>
          </div>

          {/* Bottom-Right Help (?) Circle Button */}
          <button
            type="button"
            className={`bio-help-btn${helpOpen ? ' on' : ''}`}
            title="Keyboard shortcuts"
            onClick={() => setHelpOpen((v) => !v)}
          >
            ?
          </button>
        </main>

        {/* Right Inspector Panel */}
        <div
          className={`bio-resizer${resizingPanel === 'right' ? ' is-dragging' : ''}`}
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize right panel"
          title="Drag to resize · Double-click to reset"
          onPointerDown={(e) => startPanelResize('right', e)}
          onDoubleClick={() => {
            setRightWidth(264)
            try { localStorage.setItem('sunless:bio:right-width', '264') } catch {}
          }}
        />
        <aside className="bio-right" style={{ width: rightWidth }}>
          <div className="bio-right-head">
            <div className="bio-right-tabs">
              <button
                type="button"
                className={`bio-right-tab${studioMode !== 'code' ? ' on' : ''}`}
                onClick={() => setStudioMode('design')}
              >
                Design
              </button>
              <button
                type="button"
                className={`bio-right-tab${studioMode === 'code' ? ' on' : ''}`}
                onClick={() => setStudioMode('code')}
              >
                Bio HTML
              </button>
            </div>
            <div className="bio-zoom-wrap">
              <button type="button" className="bio-zoom-btn" onClick={() => setZoomMenuOpen((v) => !v)}>
                <span>{Math.round(zoom * 100)}%</span>
                <IconChevronDown size={10} />
              </button>
              {zoomMenuOpen && (
                <div className="bio-zoom-menu">
                  <button type="button" onClick={() => { engineRef.current?.zoomToFit(); setZoomMenuOpen(false) }}>Zoom to fit</button>
                  <button type="button" onClick={() => { engineRef.current?.setZoom(0.5); setZoomMenuOpen(false) }}>50%</button>
                  <button type="button" onClick={() => { engineRef.current?.setZoom(1); setZoomMenuOpen(false) }}>100%</button>
                  <button type="button" onClick={() => { engineRef.current?.setZoom(2); setZoomMenuOpen(false) }}>200%</button>
                </div>
              )}
            </div>
          </div>

          <div className="bio-right-body">
            {studioMode === 'code' ? (
              <div className="bio-html-panel">
                <div className="bio-insp-sec">
                  <div className="bio-insp-title">JanitorAI Bio Output</div>
                  <p className="bio-insp-note">
                    Compiled inline HTML/CSS ready to paste directly into your JanitorAI character bio.
                  </p>
                  {customBioFonts.length > 0 && (
                    <p className="bio-insp-note" style={{ color: 'color-mix(in srgb, var(--ink) 62%, transparent)' }}>
                      Note: JanitorAI strips external font links, so {customBioFonts.join(', ')} will fall back unless installed on the viewer&apos;s device. Export as PNG for exact fonts.
                    </p>
                  )}
                  <textarea className="bio-html-code" readOnly value={compiledBioHtml} rows={16} />
                  <button type="button" className="bio-export-btn" onClick={handleCopyBioHtml}>
                    Copy JanitorAI Bio HTML
                  </button>
                </div>
              </div>
            ) : !selectedNode && selectedNodes.length > 1 ? (
              /* Multi-Selection Inspector (Mixed-value aware, Distribute, Boolean Ops) */
              <>
                <div className="bio-insp-sec">
                  <div className="bio-insp-head-row">
                    <span className="bio-insp-title">{selectedNodes.length} layers selected</span>
                    <div className="bio-insp-mini-actions">
                      <button type="button" className="bio-mini-iconbtn" title="Group (Ctrl+G)" onClick={() => handleWrapSelection('group')}>
                        <IconComponents size={13} />
                      </button>
                      <button type="button" className="bio-mini-iconbtn" title="Duplicate (Ctrl+D)" onClick={handleDuplicateSelected}>
                        <IconDuplicate size={13} />
                      </button>
                      <button type="button" className="bio-mini-iconbtn danger" title="Delete" onClick={handleDeleteSelected}>
                        <IconTrash size={13} />
                      </button>
                    </div>
                  </div>
                  <div className="bio-insp-subblock">
                    <span className="bio-insp-sub">Align &amp; Distribute</span>
                    <div className="bio-align-groups">
                      <div className="bio-seg-pill">
                        <button type="button" title="Align left" onClick={() => {
                          const minX = Math.min(...selectedNodes.map((n) => n.x))
                          updateSelectedNode({ x: minX }, true)
                        }}><IconAlignLeft size={14} /></button>
                        <button type="button" title="Align center H" onClick={() => {
                          const minX = Math.min(...selectedNodes.map((n) => n.x))
                          const maxX = Math.max(...selectedNodes.map((n) => n.x + n.w))
                          const cx = (minX + maxX) / 2
                          const selSet = new Set(selectedIds)
                          commitPageNodes(activePage.nodes.map((n) => (selSet.has(n.id) ? { ...n, x: Math.round(cx - n.w / 2) } : n)), true)
                        }}><IconAlignCenterH size={14} /></button>
                        <button type="button" title="Align right" onClick={() => {
                          const maxX = Math.max(...selectedNodes.map((n) => n.x + n.w))
                          const selSet = new Set(selectedIds)
                          commitPageNodes(activePage.nodes.map((n) => (selSet.has(n.id) ? { ...n, x: Math.round(maxX - n.w) } : n)), true)
                        }}><IconAlignRight size={14} /></button>
                      </div>
                      <div className="bio-seg-pill">
                        <button type="button" title="Align top" onClick={() => {
                          const minY = Math.min(...selectedNodes.map((n) => n.y))
                          updateSelectedNode({ y: minY }, true)
                        }}><IconAlignTop size={14} /></button>
                        <button type="button" title="Align center V" onClick={() => {
                          const minY = Math.min(...selectedNodes.map((n) => n.y))
                          const maxY = Math.max(...selectedNodes.map((n) => n.y + n.h))
                          const cy = (minY + maxY) / 2
                          const selSet = new Set(selectedIds)
                          commitPageNodes(activePage.nodes.map((n) => (selSet.has(n.id) ? { ...n, y: Math.round(cy - n.h / 2) } : n)), true)
                        }}><IconAlignCenterV size={14} /></button>
                        <button type="button" title="Align bottom" onClick={() => {
                          const maxY = Math.max(...selectedNodes.map((n) => n.y + n.h))
                          const selSet = new Set(selectedIds)
                          commitPageNodes(activePage.nodes.map((n) => (selSet.has(n.id) ? { ...n, y: Math.round(maxY - n.h) } : n)), true)
                        }}><IconAlignBottom size={14} /></button>
                      </div>
                    </div>
                    {selectedNodes.length >= 3 && (
                      <div className="bio-grid-2" style={{ marginTop: 4 }}>
                        <button type="button" className="bio-subtle-btn" onClick={() => commitPageNodes(distributeNodes(activePage.nodes, selectedIds, 'h'), true)}>
                          Distribute H
                        </button>
                        <button type="button" className="bio-subtle-btn" onClick={() => commitPageNodes(distributeNodes(activePage.nodes, selectedIds, 'v'), true)}>
                          Distribute V
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                <div className="bio-insp-sec">
                  <div className="bio-insp-title">Boolean Operations</div>
                  <div className="bio-grid-2">
                    <button type="button" className="bio-subtle-btn" onClick={() => handleBooleanOp('union')}>Union</button>
                    <button type="button" className="bio-subtle-btn" onClick={() => handleBooleanOp('subtract')}>Subtract</button>
                    <button type="button" className="bio-subtle-btn" onClick={() => handleBooleanOp('intersect')}>Intersect</button>
                    <button type="button" className="bio-subtle-btn" onClick={() => handleBooleanOp('exclude')}>Exclude</button>
                  </div>
                </div>

                <div className="bio-insp-sec">
                  <div className="bio-insp-title">Layout &amp; Appearance</div>
                  <div className="bio-grid-2">
                    <button type="button" className="bio-subtle-btn" onClick={handleToggleAutoLayout}>
                      + Auto Layout (⇧A)
                    </button>
                    <button type="button" className="bio-subtle-btn" onClick={() => handleWrapSelection('frame')}>
                      Frame Selection
                    </button>
                  </div>
                  <div className="bio-insp-subblock">
                    <span className="bio-insp-sub">
                      Opacity {new Set(selectedNodes.map((n) => n.opacity)).size > 1 ? '(Mixed)' : ''}
                    </span>
                    <ScrubNumber
                      prefix={<IconOpacity size={13} />}
                      suffix="%"
                      min={0}
                      max={100}
                      value={selectedNodes[0].opacity}
                      onChange={(opacity) => updateSelectedNode({ opacity })}
                      onCommit={(opacity) => updateSelectedNode({ opacity }, true)}
                    />
                  </div>
                  <div className="bio-insp-subblock">
                    <span className="bio-insp-sub">
                      Fill {new Set(selectedNodes.map((n) => n.fill)).size > 1 ? '(Mixed)' : ''}
                    </span>
                    <div className="bio-color-row">
                      <button
                        type="button"
                        className="bio-swatch-btn"
                        style={{ backgroundColor: selectedNodes[0].fill }}
                        onClick={(e) => setColorPicker({ anchorRect: e.currentTarget.getBoundingClientRect(), target: 'fill' })}
                      />
                      <span className="bio-inp mono" style={{ display: 'flex', alignItems: 'center' }}>
                        {new Set(selectedNodes.map((n) => n.fill)).size > 1
                          ? 'Mixed'
                          : selectedNodes[0].fill.replace('#', '').toUpperCase()}
                      </span>
                    </div>
                  </div>
                </div>
              </>
            ) : !selectedNode ? (
              <>
                <div className="bio-insp-sec">
                  <div className="bio-insp-title">Page</div>
                  <div className="bio-color-row">
                    <button
                      type="button"
                      className="bio-swatch-btn"
                      style={{ backgroundColor: activePage.bg }}
                      onClick={(e) => setColorPicker({ anchorRect: e.currentTarget.getBoundingClientRect(), target: 'page-bg' })}
                    />
                    <input
                      type="text"
                      className="bio-inp mono"
                      value={activePage.bg.replace('#', '').toUpperCase()}
                      onChange={(e) => {
                        const raw = e.target.value.replace(/[^0-9a-fA-F]/g, '').slice(0, 6)
                        if (raw.length === 6) {
                          mutateActiveProject((p) => ({
                            ...p,
                            pages: p.pages.map((pg) => (pg.id === activePage.id ? { ...pg, bg: `#${raw}` } : pg)),
                          }))
                        }
                      }}
                    />
                    <span className="bio-unit">100%</span>
                  </div>
                </div>

                <div className="bio-insp-sec">
                  <div className="bio-insp-title">Local variables</div>
                  <button type="button" className="bio-export-btn" onClick={() => setVariablesOpen(true)}>
                    Open variables ({activeProject.variables.length})
                  </button>
                </div>

                <div className="bio-insp-sec">
                  <div className="bio-insp-title">Export</div>
                  <div className="bio-grid-2">
                    <button type="button" className="bio-export-btn" onClick={() => void handleExportPng(null)}>
                      Export PNG
                    </button>
                    <button type="button" className="bio-export-btn" onClick={() => handleExportSvg(null)}>
                      Export SVG
                    </button>
                  </div>
                </div>
              </>
            ) : (
              <>
                <div className="bio-insp-sec">
                  <div className="bio-insp-head-row">
                    <input
                      type="text"
                      className="bio-node-name-inp"
                      value={selectedNode.name}
                      onChange={(e) => updateSelectedNode({ name: e.target.value })}
                    />
                    <div className="bio-insp-mini-actions">
                      <button type="button" className="bio-mini-iconbtn" title="Duplicate (Ctrl+D)" onClick={handleDuplicateSelected}>
                        <IconDuplicate size={13} />
                      </button>
                      <button type="button" className="bio-mini-iconbtn danger" title="Delete" onClick={handleDeleteSelected}>
                        <IconTrash size={13} />
                      </button>
                    </div>
                  </div>
                  {selectedNode.type === 'frame' && (
                    <button type="button" className="bio-subtle-btn" onClick={handleResizeFrameToFit}>
                      Resize to fit
                    </button>
                  )}
                </div>

                {selectedNode.type === 'comment' && (
                  <div className="bio-insp-sec">
                    <div className="bio-insp-title">Comment Note</div>
                    <textarea
                      className="bio-text-area"
                      rows={4}
                      value={selectedNode.commentText ?? ''}
                      onChange={(e) => updateSelectedNode({ commentText: e.target.value })}
                    />
                  </div>
                )}

                <div className="bio-insp-sec">
                  <div className="bio-insp-title">Position</div>
                  {selectedNode.parentId && (
                    <div className="bio-insp-subblock">
                      <span className="bio-insp-sub">Alignment</span>
                      <div className="bio-align-groups">
                        <div className="bio-seg-pill">
                          <button type="button" title="Align left" onClick={() => handleAlignSelected('left')}><IconAlignLeft size={14} /></button>
                          <button type="button" title="Align horizontal center" onClick={() => handleAlignSelected('centerH')}><IconAlignCenterH size={14} /></button>
                          <button type="button" title="Align right" onClick={() => handleAlignSelected('right')}><IconAlignRight size={14} /></button>
                        </div>
                        <div className="bio-seg-pill">
                          <button type="button" title="Align top" onClick={() => handleAlignSelected('top')}><IconAlignTop size={14} /></button>
                          <button type="button" title="Align vertical center" onClick={() => handleAlignSelected('centerV')}><IconAlignCenterV size={14} /></button>
                          <button type="button" title="Align bottom" onClick={() => handleAlignSelected('bottom')}><IconAlignBottom size={14} /></button>
                        </div>
                      </div>
                    </div>
                  )}
                  <div className="bio-insp-subblock">
                    <span className="bio-insp-sub">Position</span>
                    <div className="bio-grid-2">
                      <ScrubNumber
                        prefix="X"
                        value={selectedNode.x}
                        onChange={(x) => updateSelectedNode({ x })}
                        onCommit={(x) => updateSelectedNode({ x }, true)}
                      />
                      <ScrubNumber
                        prefix="Y"
                        value={selectedNode.y}
                        onChange={(y) => updateSelectedNode({ y })}
                        onCommit={(y) => updateSelectedNode({ y }, true)}
                      />
                    </div>
                  </div>
                  <div className="bio-insp-subblock">
                    <span className="bio-insp-sub">Rotation</span>
                    <div className="bio-grid-2">
                      <ScrubNumber
                        prefix={<IconAngle size={13} />}
                        suffix="°"
                        value={selectedNode.rotation ?? 0}
                        onChange={(rotation) => updateSelectedNode({ rotation })}
                        onCommit={(rotation) => updateSelectedNode({ rotation }, true)}
                      />
                      <div className="bio-seg-pill">
                        <button
                          type="button"
                          title="Rotate 90°"
                          onClick={() => updateSelectedNode({ rotation: ((selectedNode.rotation ?? 0) + 90) % 360 }, true)}
                        >
                          <IconRotate90 size={14} />
                        </button>
                        <button
                          type="button"
                          className={selectedNode.flipX ? 'on' : ''}
                          title="Flip horizontal"
                          onClick={() => updateSelectedNode({ flipX: !selectedNode.flipX }, true)}
                        >
                          <IconFlipH size={14} />
                        </button>
                        <button
                          type="button"
                          className={selectedNode.flipY ? 'on' : ''}
                          title="Flip vertical"
                          onClick={() => updateSelectedNode({ flipY: !selectedNode.flipY }, true)}
                        >
                          <IconFlipV size={14} />
                        </button>
                      </div>
                    </div>
                  </div>
                  {selectedNode.parentId && (
                    <div className="bio-insp-subblock">
                      <span className="bio-insp-sub">Constraints</span>
                      <div className="bio-grid-2">
                        <BioSelect<BioConstraintH>
                          value={selectedNode.constraintH ?? 'left'}
                          options={[
                            { label: 'Left', value: 'left' },
                            { label: 'Right', value: 'right' },
                            { label: 'Left & Right', value: 'left-right' },
                            { label: 'Center', value: 'center' },
                            { label: 'Scale', value: 'scale' },
                          ]}
                          onChange={(constraintH) => updateSelectedNode({ constraintH }, true)}
                        />
                        <BioSelect<BioConstraintV>
                          value={selectedNode.constraintV ?? 'top'}
                          options={[
                            { label: 'Top', value: 'top' },
                            { label: 'Bottom', value: 'bottom' },
                            { label: 'Top & Bottom', value: 'top-bottom' },
                            { label: 'Center', value: 'center' },
                            { label: 'Scale', value: 'scale' },
                          ]}
                          onChange={(constraintV) => updateSelectedNode({ constraintV }, true)}
                        />
                      </div>
                    </div>
                  )}
                </div>

                <div className="bio-insp-sec">
                  <div className="bio-insp-head-row">
                    <span className="bio-insp-title">Layout</span>
                    {selectedNode.type === 'frame' && (
                      <button
                        type="button"
                        className={`bio-mini-iconbtn${selectedNode.autoLayout?.enabled ? ' on' : ''}`}
                        title="Toggle Auto Layout (Shift+A)"
                        onClick={handleToggleAutoLayout}
                      >
                        {selectedNode.autoLayout?.enabled ? '−' : '+'}
                      </button>
                    )}
                  </div>
                  <div className="bio-insp-subblock">
                    <span className="bio-insp-sub">Dimensions</span>
                    <div className="bio-dim-row">
                      <ScrubNumber
                        prefix="W"
                        min={1}
                        value={selectedNode.w}
                        onChange={(nw) => {
                          if (selectedNode.aspectLocked && selectedNode.w > 0) {
                            const ratio = selectedNode.h / selectedNode.w
                            updateSelectedNode({ w: nw, h: Math.max(1, Math.round(nw * ratio)) })
                          } else {
                            updateSelectedNode({ w: nw })
                          }
                        }}
                        onCommit={(nw) => {
                          if (selectedNode.aspectLocked && selectedNode.w > 0) {
                            const ratio = selectedNode.h / selectedNode.w
                            updateSelectedNode({ w: nw, h: Math.max(1, Math.round(nw * ratio)) }, true)
                          } else {
                            updateSelectedNode({ w: nw }, true)
                          }
                        }}
                      />
                      <ScrubNumber
                        prefix="H"
                        min={1}
                        value={selectedNode.h}
                        onChange={(nh) => {
                          if (selectedNode.aspectLocked && selectedNode.h > 0) {
                            const ratio = selectedNode.w / selectedNode.h
                            updateSelectedNode({ h: nh, w: Math.max(1, Math.round(nh * ratio)) })
                          } else {
                            updateSelectedNode({ h: nh })
                          }
                        }}
                        onCommit={(nh) => {
                          if (selectedNode.aspectLocked && selectedNode.h > 0) {
                            const ratio = selectedNode.w / selectedNode.h
                            updateSelectedNode({ h: nh, w: Math.max(1, Math.round(nh * ratio)) }, true)
                          } else {
                            updateSelectedNode({ h: nh }, true)
                          }
                        }}
                      />
                      <button
                        type="button"
                        className={`bio-insp-iconbtn${selectedNode.aspectLocked ? ' on' : ''}`}
                        title="Constrain proportions"
                        onClick={() => updateSelectedNode({ aspectLocked: !selectedNode.aspectLocked }, true)}
                      >
                        <IconLink size={14} />
                      </button>
                    </div>
                  </div>
                  {/* Child Hug / Fill / Fixed sizing when inside an Auto Layout frame or when Frame has Auto Layout */}
                  {(selectedNode.autoLayout?.enabled ||
                    (selectedNode.parentId && activePage.nodes.find((p) => p.id === selectedNode.parentId)?.autoLayout?.enabled)) && (
                    <div className="bio-grid-2">
                      <BioSelect<'fixed' | 'hug' | 'fill'>
                        value={selectedNode.layoutSizingH ?? 'fixed'}
                        options={[
                          { label: 'W: Fixed', value: 'fixed' },
                          { label: 'W: Hug', value: 'hug' },
                          { label: 'W: Fill', value: 'fill' },
                        ]}
                        onChange={(layoutSizingH) => updateSelectedNode({ layoutSizingH }, true)}
                      />
                      <BioSelect<'fixed' | 'hug' | 'fill'>
                        value={selectedNode.layoutSizingV ?? 'fixed'}
                        options={[
                          { label: 'H: Fixed', value: 'fixed' },
                          { label: 'H: Hug', value: 'hug' },
                          { label: 'H: Fill', value: 'fill' },
                        ]}
                        onChange={(layoutSizingV) => updateSelectedNode({ layoutSizingV }, true)}
                      />
                    </div>
                  )}
                  {selectedNode.type === 'frame' && selectedNode.autoLayout?.enabled && (() => {
                    const al = selectedNode.autoLayout!
                    const patchAl = (p: Partial<typeof al>, commit = false) =>
                      updateSelectedNode({ autoLayout: { ...al, ...p } }, commit)
                    return (
                      <div className="bio-al-box">
                        <div className="bio-grid-2">
                          <div className="bio-seg-pill">
                            <button type="button" className={al.direction === 'horizontal' ? 'on' : ''} onClick={() => patchAl({ direction: 'horizontal' }, true)} title="Horizontal">→</button>
                            <button type="button" className={al.direction === 'vertical' ? 'on' : ''} onClick={() => patchAl({ direction: 'vertical' }, true)} title="Vertical">↓</button>
                          </div>
                          <ScrubNumber prefix="Gap" min={0} max={200} value={al.gap} onChange={(gap) => patchAl({ gap })} onCommit={(gap) => patchAl({ gap }, true)} />
                        </div>
                        <div className="bio-grid-2">
                          <ScrubNumber prefix="PX" min={0} max={200} value={al.padLeft} onChange={(v) => patchAl({ padLeft: v, padRight: v })} onCommit={(v) => patchAl({ padLeft: v, padRight: v }, true)} />
                          <ScrubNumber prefix="PY" min={0} max={200} value={al.padTop} onChange={(v) => patchAl({ padTop: v, padBottom: v })} onCommit={(v) => patchAl({ padTop: v, padBottom: v }, true)} />
                        </div>
                        <div className="bio-al-align-grid" title="9-point Auto Layout alignment">
                          {(['start', 'center', 'end'] as const).map((ay) =>
                            (['start', 'center', 'end'] as const).map((ax) => (
                              <button
                                key={`${ax}-${ay}`}
                                type="button"
                                className={al.alignX === ax && al.alignY === ay ? 'on' : ''}
                                onClick={() => patchAl({ alignX: ax, alignY: ay }, true)}
                              />
                            )),
                          )}
                        </div>
                      </div>
                    )
                  })()}
                  {selectedNode.type === 'frame' && (
                    <label className="bio-check-row">
                      <input
                        type="checkbox"
                        checked={Boolean(selectedNode.clipContent)}
                        onChange={(e) => updateSelectedNode({ clipContent: e.target.checked }, true)}
                      />
                      <span>Clip content</span>
                    </label>
                  )}
                </div>

                <div className="bio-insp-sec">
                  <div className="bio-insp-head-row">
                    <span className="bio-insp-title">Appearance</span>
                    <div className="bio-insp-mini-actions">
                      <BioSelect<BioBlendMode>
                        style={{ width: 108 }}
                        value={selectedNode.blendMode ?? 'source-over'}
                        options={BLEND_MODES}
                        onChange={(blendMode) => updateSelectedNode({ blendMode }, true)}
                      />
                      <button
                        type="button"
                        className="bio-mini-iconbtn"
                        title={selectedNode.visible ? 'Hide layer' : 'Show layer'}
                        onClick={() => updateSelectedNode({ visible: !selectedNode.visible }, true)}
                      >
                        {selectedNode.visible ? <IconEye size={14} /> : <IconEyeOff size={14} />}
                      </button>
                    </div>
                  </div>
                  {selectedNode.type === 'text' ? (
                    <div className="bio-insp-subblock">
                      <span className="bio-insp-sub">Opacity</span>
                      <div className="bio-grid-2">
                        <ScrubNumber
                          prefix={<IconOpacity size={13} />}
                          suffix="%"
                          min={0}
                          max={100}
                          value={selectedNode.opacity}
                          onChange={(opacity) => updateSelectedNode({ opacity })}
                          onCommit={(opacity) => updateSelectedNode({ opacity }, true)}
                        />
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="bio-dim-row-labels">
                        <span className="bio-insp-sub">Opacity</span>
                        <span className="bio-insp-sub">Corner radius</span>
                        <span style={{ width: 26 }} />
                      </div>
                      <div className="bio-dim-row">
                        <ScrubNumber
                          prefix={<IconOpacity size={13} />}
                          suffix="%"
                          min={0}
                          max={100}
                          value={selectedNode.opacity}
                          onChange={(opacity) => updateSelectedNode({ opacity })}
                          onCommit={(opacity) => updateSelectedNode({ opacity }, true)}
                        />
                        <ScrubNumber
                          prefix={<IconCornerRadius size={13} />}
                          min={0}
                          value={selectedNode.radius}
                          onChange={(radius) => updateSelectedNode({ radius, cornerRadii: undefined })}
                          onCommit={(radius) => updateSelectedNode({ radius, cornerRadii: undefined }, true)}
                        />
                        <button
                          type="button"
                          className={`bio-insp-iconbtn${independentCorners ? ' on' : ''}`}
                          title="Independent corners"
                          onClick={() => {
                            setIndependentCorners((v) => !v)
                            if (!selectedNode.cornerRadii) {
                              const r = selectedNode.radius
                              updateSelectedNode({ cornerRadii: [r, r, r, r] })
                            }
                          }}
                        >
                          <IconCorners size={14} />
                        </button>
                      </div>
                      {independentCorners && (
                        <div className="bio-grid-4">
                          {(['TL', 'TR', 'BR', 'BL'] as const).map((lbl, idx) => {
                            const arr = selectedNode.cornerRadii ?? [selectedNode.radius, selectedNode.radius, selectedNode.radius, selectedNode.radius]
                            return (
                              <ScrubNumber
                                key={lbl}
                                compact
                                prefix={lbl}
                                min={0}
                                value={arr[idx]}
                                onChange={(v) => {
                                  const next: [number, number, number, number] = [...arr]
                                  next[idx] = v
                                  updateSelectedNode({ cornerRadii: next })
                                }}
                                onCommit={(v) => {
                                  const next: [number, number, number, number] = [...arr]
                                  next[idx] = v
                                  updateSelectedNode({ cornerRadii: next }, true)
                                }}
                              />
                            )
                          })}
                        </div>
                      )}
                    </>
                  )}
                </div>

                {selectedNode.type === 'text' && (
                  <div className="bio-insp-sec">
                    <div className="bio-insp-head-row">
                      <span className="bio-insp-title">Typography</span>
                      <button type="button" className="bio-mini-iconbtn" title="Text styles & variables" onClick={() => setVariablesOpen(true)}>
                        <IconVariablesDots size={13} />
                      </button>
                    </div>
                    {/* Searchable Google Fonts & System Fonts Picker */}
                    <div className="bio-font-picker-wrap">
                      <button
                        type="button"
                        className="bio-select-trigger"
                        style={{ fontFamily: selectedNode.fontFamily || 'Inter, sans-serif' }}
                        onClick={() => {
                          setFontPickerOpen((v) => !v)
                          setFontSearch('')
                        }}
                      >
                        <span className="bio-select-val">
                          {(selectedNode.fontFamily || 'Inter').replace(/['"]/g, '').split(',')[0]}
                        </span>
                        <IconChevronDown size={10} />
                      </button>
                      {fontPickerOpen && (
                        <div className="bio-font-dropdown">
                          <input
                            autoFocus
                            type="text"
                            className="bio-layer-search"
                            placeholder="Search fonts (or type jai)…"
                            value={fontSearch}
                            onChange={(e) => setFontSearch(e.target.value)}
                          />
                          <div className="bio-font-list">
                            {BIO_FONT_CATALOG.filter((f) => {
                              const q = fontSearch.trim().toLowerCase()
                              if (!q) return true
                              if (q === 'jai' || q === 'j.ai' || q === 'safe' || q === 'system') return !f.googleName
                              return f.label.toLowerCase().includes(q) || f.category.toLowerCase().includes(q)
                            }).map((f) => (
                              <button
                                key={f.label}
                                type="button"
                                className={`bio-select-opt${(selectedNode.fontFamily || '').includes(f.label) ? ' on' : ''}`}
                                style={{ fontFamily: f.family }}
                                onMouseEnter={() => ensureGoogleFontLoaded(f.label)}
                                onClick={() => {
                                  ensureGoogleFontLoaded(f.label, () => engineRef.current?.invalidate())
                                  updateSelectedNode({ fontFamily: f.family }, true)
                                  setFontPickerOpen(false)
                                }}
                              >
                                <span className="bio-font-opt-name">{f.label}</span>
                                <span className="bio-font-opt-meta">
                                  {!f.googleName && (
                                    <span className="bio-font-jai-badge" title="System font — loads natively in JanitorAI HTML bios">
                                      J.AI
                                    </span>
                                  )}
                                  <span>{f.category}</span>
                                </span>
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                    <div className="bio-grid-2">
                      <BioSelect
                        value={selectedNode.fontWeight ?? 400}
                        options={FONT_WEIGHTS}
                        onChange={(fontWeight) => updateSelectedNode({ fontWeight }, true)}
                      />
                      <ScrubNumber
                        prefix="Sz"
                        min={8}
                        max={200}
                        value={selectedNode.fontSize ?? 14}
                        onChange={(fontSize) => updateSelectedNode({ fontSize })}
                        onCommit={(fontSize) => updateSelectedNode({ fontSize }, true)}
                      />
                    </div>
                    <div className="bio-grid-2">
                      <ScrubNumber
                        prefix={<IconLineHeight size={13} />}
                        suffix="%"
                        min={80}
                        max={300}
                        value={Math.round((selectedNode.lineHeight ?? 1.45) * 100)}
                        onChange={(pct) => updateSelectedNode({ lineHeight: Number((pct / 100).toFixed(2)) })}
                        onCommit={(pct) => updateSelectedNode({ lineHeight: Number((pct / 100).toFixed(2)) }, true)}
                      />
                      <ScrubNumber
                        prefix={<IconLetterSpacing size={13} />}
                        suffix="px"
                        min={-10}
                        max={40}
                        value={selectedNode.letterSpacing ?? 0}
                        onChange={(letterSpacing) => updateSelectedNode({ letterSpacing })}
                        onCommit={(letterSpacing) => updateSelectedNode({ letterSpacing }, true)}
                      />
                    </div>
                    <div className="bio-grid-2">
                      <ScrubNumber
                        prefix={<IconParagraphSpacing size={13} />}
                        min={0}
                        max={120}
                        value={selectedNode.paragraphSpacing ?? 0}
                        onChange={(paragraphSpacing) => updateSelectedNode({ paragraphSpacing })}
                        onCommit={(paragraphSpacing) => updateSelectedNode({ paragraphSpacing }, true)}
                      />
                      <div className="bio-seg-pill">
                        <button
                          type="button"
                          className={(selectedNode.textAutoResize ?? 'auto-height') === 'auto-width' ? 'on' : ''}
                          title="Auto width"
                          onClick={() => updateSelectedNode({ textAutoResize: 'auto-width' }, true)}
                        >
                          <IconAutoWidth size={13} />
                        </button>
                        <button
                          type="button"
                          className={(selectedNode.textAutoResize ?? 'auto-height') === 'auto-height' ? 'on' : ''}
                          title="Auto height"
                          onClick={() => updateSelectedNode({ textAutoResize: 'auto-height' }, true)}
                        >
                          <IconAutoHeight size={13} />
                        </button>
                        <button
                          type="button"
                          className={selectedNode.textAutoResize === 'fixed' ? 'on' : ''}
                          title="Fixed size"
                          onClick={() => updateSelectedNode({ textAutoResize: 'fixed' }, true)}
                        >
                          <IconFixedSize size={13} />
                        </button>
                      </div>
                    </div>
                    <div className="bio-grid-2">
                      <div className="bio-seg-pill">
                        <button type="button" className={(selectedNode.textAlign ?? 'left') === 'left' ? 'on' : ''} title="Align text left" onClick={() => updateSelectedNode({ textAlign: 'left' }, true)}><IconTextAlignLeft size={13} /></button>
                        <button type="button" className={selectedNode.textAlign === 'center' ? 'on' : ''} title="Align text center" onClick={() => updateSelectedNode({ textAlign: 'center' }, true)}><IconTextAlignCenter size={13} /></button>
                        <button type="button" className={selectedNode.textAlign === 'right' ? 'on' : ''} title="Align text right" onClick={() => updateSelectedNode({ textAlign: 'right' }, true)}><IconTextAlignRight size={13} /></button>
                        <button type="button" className={selectedNode.textAlign === 'justify' ? 'on' : ''} title="Justify text" onClick={() => updateSelectedNode({ textAlign: 'justify' }, true)}><IconTextAlignJustify size={13} /></button>
                      </div>
                      <div className="bio-seg-pill">
                        <button type="button" className={(selectedNode.textAlignVertical ?? 'top') === 'top' ? 'on' : ''} title="Align top" onClick={() => updateSelectedNode({ textAlignVertical: 'top' }, true)}><IconTextVerticalTop size={13} /></button>
                        <button type="button" className={selectedNode.textAlignVertical === 'middle' ? 'on' : ''} title="Align middle" onClick={() => updateSelectedNode({ textAlignVertical: 'middle' }, true)}><IconTextVerticalMiddle size={13} /></button>
                        <button type="button" className={selectedNode.textAlignVertical === 'bottom' ? 'on' : ''} title="Align bottom" onClick={() => updateSelectedNode({ textAlignVertical: 'bottom' }, true)}><IconTextVerticalBottom size={13} /></button>
                      </div>
                    </div>
                    {/* Text Case & Decoration */}
                    <div className="bio-grid-2">
                      <div className="bio-seg-pill">
                        <button type="button" className={(selectedNode.textCase ?? 'none') === 'none' ? 'on' : ''} title="As typed" onClick={() => updateSelectedNode({ textCase: 'none' }, true)}>–</button>
                        <button type="button" className={selectedNode.textCase === 'upper' ? 'on' : ''} title="UPPERCASE" onClick={() => updateSelectedNode({ textCase: 'upper' }, true)}>AA</button>
                        <button type="button" className={selectedNode.textCase === 'lower' ? 'on' : ''} title="lowercase" onClick={() => updateSelectedNode({ textCase: 'lower' }, true)}>aa</button>
                        <button type="button" className={selectedNode.textCase === 'title' ? 'on' : ''} title="Title Case" onClick={() => updateSelectedNode({ textCase: 'title' }, true)}>Aa</button>
                      </div>
                      <div className="bio-seg-pill">
                        <button type="button" className={selectedNode.fontStyle === 'italic' ? 'on' : ''} title="Italic" style={{ fontStyle: 'italic' }} onClick={() => updateSelectedNode({ fontStyle: selectedNode.fontStyle === 'italic' ? 'normal' : 'italic' }, true)}>I</button>
                        <button type="button" className={selectedNode.textDecoration === 'underline' ? 'on' : ''} title="Underline" style={{ textDecoration: 'underline' }} onClick={() => updateSelectedNode({ textDecoration: selectedNode.textDecoration === 'underline' ? 'none' : 'underline' }, true)}>U</button>
                        <button type="button" className={selectedNode.textDecoration === 'line-through' ? 'on' : ''} title="Strikethrough" style={{ textDecoration: 'line-through' }} onClick={() => updateSelectedNode({ textDecoration: selectedNode.textDecoration === 'line-through' ? 'none' : 'line-through' }, true)}>S</button>
                      </div>
                    </div>
                    {/* Rich Text Span Toolbar (select words in box below to style individual ranges) */}
                    <div className="bio-richtext-bar">
                      {(['bold', 'italic', 'underline', 'strike'] as const).map((flag) => (
                        <button
                          key={flag}
                          type="button"
                          title={`Apply ${flag} to selected text`}
                          onClick={() => {
                            const range = textSelRange
                            if (!range || range.end <= range.start) {
                              say('Select text in the box below first')
                              return
                            }
                            const nextSpans = [...(selectedNode.richSpans ?? []), { start: range.start, end: range.end, [flag]: true }]
                            updateSelectedNode({ richSpans: nextSpans }, true)
                          }}
                        >
                          {flag === 'bold' ? 'B' : flag === 'italic' ? 'I' : flag === 'underline' ? 'U' : 'S'}
                        </button>
                      ))}
                      <input
                        type="color"
                        className="bio-rt-color"
                        value={richHighlightColor}
                        title="Highlight color for selected range"
                        onChange={(e) => setRichHighlightColor(e.target.value)}
                      />
                      <button
                        type="button"
                        title="Apply color to selected text"
                        onClick={() => {
                          const range = textSelRange
                          if (!range || range.end <= range.start) {
                            say('Select text in the box below first')
                            return
                          }
                          const nextSpans = [...(selectedNode.richSpans ?? []), { start: range.start, end: range.end, color: richHighlightColor }]
                          updateSelectedNode({ richSpans: nextSpans }, true)
                        }}
                      >
                        Tint
                      </button>
                      {selectedNode.richSpans && selectedNode.richSpans.length > 0 && (
                        <button type="button" title="Clear inline formatting" onClick={() => updateSelectedNode({ richSpans: [] }, true)}>
                          ×
                        </button>
                      )}
                    </div>
                    <textarea
                      ref={inspectorTextRef}
                      className="bio-text-area"
                      rows={3}
                      value={selectedNode.text ?? ''}
                      onSelect={(e) => {
                        const el = e.currentTarget
                        setTextSelRange({ start: el.selectionStart, end: el.selectionEnd })
                      }}
                      onChange={(e) => updateSelectedNode({ text: e.target.value })}
                    />
                  </div>
                )}

                {/* Stacked Fills (Solid / Linear / Radial / Conic / Image) with Custom BioColorPicker */}
                <div className="bio-insp-sec">
                  <div className="bio-insp-head-row">
                    <span className="bio-insp-title">Fill</span>
                    <div className="bio-insp-mini-actions">
                      <button type="button" className="bio-mini-iconbtn" title="Variables" onClick={() => setVariablesOpen(true)}>
                        <IconVariablesDots size={13} />
                      </button>
                      <button
                        type="button"
                        className="bio-mini-iconbtn"
                        title="Add fill layer"
                        onClick={() => {
                          const existing: BioFillLayer[] = selectedNode.fills?.length
                            ? selectedNode.fills
                            : selectedNode.fillEnabled
                              ? [{ id: 'primary', enabled: true, type: 'solid', color: selectedNode.fill, opacity: selectedNode.fillOpacity ?? 100 }]
                              : []
                          const added: BioFillLayer = { id: bioUid('fill'), enabled: true, type: 'solid', color: existing.length ? '#E4E4E7' : selectedNode.fill, opacity: existing.length ? 40 : 100 }
                          updateSelectedNode({ fills: [...existing, added], fillEnabled: true }, true)
                        }}
                      >
                        +
                      </button>
                    </div>
                  </div>
                  {(() => {
                    const fillList: BioFillLayer[] = selectedNode.fills?.length
                      ? selectedNode.fills
                      : selectedNode.fillEnabled
                        ? [{ id: 'primary', enabled: true, type: 'solid', color: selectedNode.fill, opacity: selectedNode.fillOpacity ?? 100 }]
                        : []
                    return fillList.map((fl) => {
                      const swatchBg =
                        fl.type === 'linear' && fl.stops?.length
                          ? `linear-gradient(${fl.angle ?? 90}deg, ${fl.stops.map((s) => `${s.color} ${Math.round(s.offset * 100)}%`).join(', ')})`
                          : fl.type === 'radial' && fl.stops?.length
                            ? `radial-gradient(circle, ${fl.stops.map((s) => `${s.color} ${Math.round(s.offset * 100)}%`).join(', ')})`
                            : fl.type === 'image' && fl.imageSrc
                              ? `url(${fl.imageSrc}) center/cover`
                              : fl.color
                      const updateFillItem = (patch: Partial<BioFillLayer>, commit = false) => {
                        const next = fillList.map((item) => (item.id === fl.id ? { ...item, ...patch } : item))
                        const first = next[0]
                        updateSelectedNode(
                          {
                            fills: next,
                            fill: first?.color ?? selectedNode.fill,
                            fillOpacity: first?.opacity ?? 100,
                            fillEnabled: next.some((item) => item.enabled),
                          },
                          commit,
                        )
                      }
                      return (
                        <div key={fl.id} className="bio-prop-row">
                          <div className="bio-color-row">
                            <button
                              type="button"
                              className="bio-swatch-btn"
                              style={{ background: swatchBg }}
                              onClick={(e) =>
                                setColorPicker({ anchorRect: e.currentTarget.getBoundingClientRect(), target: 'fill', layerId: fl.id })
                              }
                            />
                            {fl.type === 'solid' ? (
                              <input
                                type="text"
                                className="bio-inp mono"
                                value={fl.color.replace('#', '').toUpperCase()}
                                onChange={(e) => {
                                  const raw = e.target.value.replace(/[^0-9a-fA-F]/g, '').slice(0, 6)
                                  if (raw.length === 6) updateFillItem({ color: `#${raw}` })
                                }}
                              />
                            ) : (
                              <span className="bio-inp" style={{ display: 'flex', alignItems: 'center', fontSize: 11, color: '#A1A1AA' }}>
                                {fl.type === 'linear' ? 'Linear' : fl.type === 'radial' ? 'Radial' : fl.type === 'angular' ? 'Conic' : 'Image'}
                              </span>
                            )}
                            <div className="bio-pct-box">
                              <input
                                type="number"
                                min={0}
                                max={100}
                                value={Math.round(fl.opacity ?? 100)}
                                onChange={(e) => updateFillItem({ opacity: Math.max(0, Math.min(100, Number(e.target.value) || 0)) })}
                              />
                              <span>%</span>
                            </div>
                          </div>
                          <button
                            type="button"
                            className="bio-mini-iconbtn"
                            title={fl.enabled ? 'Hide fill' : 'Show fill'}
                            onClick={() => updateFillItem({ enabled: !fl.enabled }, true)}
                          >
                            {fl.enabled ? <IconEye size={13} /> : <IconEyeOff size={13} />}
                          </button>
                          <button
                            type="button"
                            className="bio-mini-iconbtn"
                            title="Remove fill"
                            onClick={() => {
                              const next = fillList.filter((item) => item.id !== fl.id)
                              updateSelectedNode({ fills: next, fillEnabled: next.some((item) => item.enabled) }, true)
                            }}
                          >
                            −
                          </button>
                        </div>
                      )
                    })
                  })()}
                </div>

                {/* Stacked Strokes (Inside / Center / Outside + Dashed) with Custom BioColorPicker */}
                <div className="bio-insp-sec">
                  <div className="bio-insp-head-row">
                    <span className="bio-insp-title">Stroke</span>
                    <div className="bio-insp-mini-actions">
                      <button type="button" className="bio-mini-iconbtn" title="Variables" onClick={() => setVariablesOpen(true)}>
                        <IconVariablesDots size={13} />
                      </button>
                      <button
                        type="button"
                        className="bio-mini-iconbtn"
                        title="Add stroke layer"
                        onClick={() => {
                          const existing: BioStrokeLayer[] = selectedNode.strokes?.length
                            ? selectedNode.strokes
                            : selectedNode.strokeEnabled
                              ? [{ id: 'primary', enabled: true, color: selectedNode.stroke, width: selectedNode.strokeWidth, opacity: 100, align: 'center' }]
                              : []
                          const added: BioStrokeLayer = { id: bioUid('stroke'), enabled: true, color: selectedNode.stroke || '#FFFFFF', width: 1, opacity: 100, align: 'inside' }
                          updateSelectedNode({ strokes: [...existing, added], strokeEnabled: true }, true)
                        }}
                      >
                        +
                      </button>
                    </div>
                  </div>
                  {(() => {
                    const strokeList: BioStrokeLayer[] = selectedNode.strokes?.length
                      ? selectedNode.strokes
                      : selectedNode.strokeEnabled
                        ? [{ id: 'primary', enabled: true, color: selectedNode.stroke, width: selectedNode.strokeWidth, opacity: 100, align: 'center' }]
                        : []
                    return strokeList.map((st) => {
                      const updateStrokeItem = (patch: Partial<BioStrokeLayer>, commit = false) => {
                        const next = strokeList.map((item) => (item.id === st.id ? { ...item, ...patch } : item))
                        const first = next[0]
                        updateSelectedNode(
                          {
                            strokes: next,
                            stroke: first?.color ?? selectedNode.stroke,
                            strokeWidth: first?.width ?? 1,
                            strokeEnabled: next.some((item) => item.enabled),
                          },
                          commit,
                        )
                      }
                      return (
                        <div key={st.id} style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                          <div className="bio-prop-row">
                            <div className="bio-color-row">
                              <button
                                type="button"
                                className="bio-swatch-btn"
                                style={{ backgroundColor: st.color }}
                                onClick={(e) =>
                                  setColorPicker({ anchorRect: e.currentTarget.getBoundingClientRect(), target: 'stroke', layerId: st.id })
                                }
                              />
                              <input
                                type="text"
                                className="bio-inp mono"
                                value={st.color.replace('#', '').toUpperCase()}
                                onChange={(e) => {
                                  const raw = e.target.value.replace(/[^0-9a-fA-F]/g, '').slice(0, 6)
                                  if (raw.length === 6) updateStrokeItem({ color: `#${raw}` })
                                }}
                              />
                              <div className="bio-pct-box">
                                <input
                                  type="number"
                                  min={1}
                                  max={48}
                                  value={st.width}
                                  onChange={(e) => updateStrokeItem({ width: Math.max(1, Number(e.target.value) || 1) })}
                                />
                                <span>px</span>
                              </div>
                            </div>
                            <button type="button" className="bio-mini-iconbtn" title={st.enabled ? 'Hide stroke' : 'Show stroke'} onClick={() => updateStrokeItem({ enabled: !st.enabled }, true)}>
                              {st.enabled ? <IconEye size={13} /> : <IconEyeOff size={13} />}
                            </button>
                            <button
                              type="button"
                              className="bio-mini-iconbtn"
                              title="Remove stroke"
                              onClick={() => {
                                const next = strokeList.filter((item) => item.id !== st.id)
                                updateSelectedNode({ strokes: next, strokeEnabled: next.some((item) => item.enabled) }, true)
                              }}
                            >
                              −
                            </button>
                          </div>
                          <div className="bio-grid-2">
                            <BioSelect<'inside' | 'center' | 'outside'>
                              value={st.align ?? 'center'}
                              options={[
                                { label: 'Inside', value: 'inside' },
                                { label: 'Center', value: 'center' },
                                { label: 'Outside', value: 'outside' },
                              ]}
                              onChange={(align) => updateStrokeItem({ align }, true)}
                            />
                            <button
                              type="button"
                              className={`bio-subtle-btn${st.dashed ? ' on' : ''}`}
                              onClick={() => updateStrokeItem({ dashed: !st.dashed }, true)}
                            >
                              {st.dashed ? 'Dashed ✓' : 'Solid'}
                            </button>
                          </div>
                        </div>
                      )
                    })
                  })()}
                </div>

                {/* Stacked Effects (Drop Shadow / Inner Shadow / Layer Blur / Background Blur) */}
                <div className="bio-insp-sec">
                  <div className="bio-insp-head-row">
                    <span className="bio-insp-title">Effects</span>
                    <div className="bio-insp-mini-actions">
                      <button type="button" className="bio-mini-iconbtn" title="Variables" onClick={() => setVariablesOpen(true)}>
                        <IconVariablesDots size={13} />
                      </button>
                      <button
                        type="button"
                        className="bio-mini-iconbtn"
                        title="Add effect"
                        onClick={() => {
                          const existing: BioDropShadow[] = selectedNode.effects?.length
                            ? selectedNode.effects
                            : selectedNode.shadow?.enabled
                              ? [{ ...selectedNode.shadow, id: 'primary' }]
                              : []
                          const added: BioDropShadow = { id: bioUid('fx'), enabled: true, type: 'drop-shadow', color: 'rgba(0,0,0,0.45)', x: 0, y: 8, blur: 24 }
                          updateSelectedNode({ effects: [...existing, added], shadow: added }, true)
                        }}
                      >
                        +
                      </button>
                    </div>
                  </div>
                  {(() => {
                    const fxList: BioDropShadow[] = selectedNode.effects?.length
                      ? selectedNode.effects
                      : selectedNode.shadow?.enabled
                        ? [{ ...selectedNode.shadow, id: 'primary' }]
                        : []
                    return fxList.map((fx, idx) => {
                      const fxId = fx.id || `fx-${idx}`
                      const updateFx = (patch: Partial<BioDropShadow>, commit = false) => {
                        const next = fxList.map((item, i) => ((item.id || `fx-${i}`) === fxId ? { ...item, ...patch } : item))
                        updateSelectedNode({ effects: next, shadow: next[0] }, commit)
                      }
                      return (
                        <div key={fxId} style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                          <div className="bio-prop-row">
                            <span className="bio-row-lead-ico"><IconSunEffect size={14} /></span>
                            <BioSelect
                              style={{ flex: 1 }}
                              value={fx.type ?? 'drop-shadow'}
                              options={[
                                { label: 'Drop shadow', value: 'drop-shadow' as const },
                                { label: 'Inner shadow', value: 'inner-shadow' as const },
                                { label: 'Layer blur', value: 'layer-blur' as const },
                                { label: 'Background blur', value: 'background-blur' as const },
                              ]}
                              onChange={(type) => updateFx({ type }, true)}
                            />
                            <button type="button" className="bio-mini-iconbtn" title={fx.enabled ? 'Hide effect' : 'Show effect'} onClick={() => updateFx({ enabled: !fx.enabled }, true)}>
                              {fx.enabled ? <IconEye size={13} /> : <IconEyeOff size={13} />}
                            </button>
                            <button
                              type="button"
                              className="bio-mini-iconbtn"
                              title="Remove effect"
                              onClick={() => {
                                const next = fxList.filter((item, i) => (item.id || `fx-${i}`) !== fxId)
                                updateSelectedNode({ effects: next, shadow: next[0] }, true)
                              }}
                            >
                              −
                            </button>
                          </div>
                          {fx.enabled && (
                            <div className="bio-grid-2">
                              <ScrubNumber prefix="Blur" min={0} max={200} value={fx.blur} onChange={(blur) => updateFx({ blur })} onCommit={(blur) => updateFx({ blur }, true)} />
                              <ScrubNumber prefix="Y" min={-100} max={100} value={fx.y} onChange={(y) => updateFx({ y })} onCommit={(y) => updateFx({ y }, true)} />
                            </div>
                          )}
                        </div>
                      )
                    })
                  })()}
                </div>

                {selectedNode.type === 'frame' && (
                  <div className="bio-insp-sec">
                    <div className="bio-insp-head-row">
                      <span className="bio-insp-title">Layout grid</span>
                      <div className="bio-insp-mini-actions">
                        <button type="button" className="bio-mini-iconbtn" title="Variables" onClick={() => setVariablesOpen(true)}>
                          <IconVariablesDots size={13} />
                        </button>
                        <button
                          type="button"
                          className="bio-mini-iconbtn"
                          title="Add grid"
                          onClick={() => updateSelectedNode({ showGrid: true }, true)}
                        >
                          +
                        </button>
                      </div>
                    </div>
                    {selectedNode.showGrid && (
                      <div className="bio-prop-row">
                        <span className="bio-row-lead-ico"><IconGrid size={14} /></span>
                        <label className="bio-num" style={{ flex: 1 }}>
                          <span>Grid</span>
                          <input
                            type="number"
                            min={4}
                            max={100}
                            value={selectedNode.gridSize ?? 10}
                            onChange={(e) => updateSelectedNode({ gridSize: Math.max(4, Number(e.target.value) || 10) })}
                          />
                        </label>
                        <button
                          type="button"
                          className="bio-mini-iconbtn"
                          title="Hide grid"
                          onClick={() => updateSelectedNode({ showGrid: false }, true)}
                        >
                          −
                        </button>
                      </div>
                    )}
                  </div>
                )}

                <div className="bio-insp-sec">
                  <div className="bio-insp-title">Export</div>
                  <div className="bio-grid-2" style={{ marginBottom: 4 }}>
                    <BioSelect
                      value={exportScale}
                      options={[
                        { label: '1x', value: 1 as const },
                        { label: '2x', value: 2 as const },
                      ]}
                      onChange={(s) => setExportScale(s)}
                    />
                    <BioSelect
                      value={exportFormat}
                      options={[
                        { label: 'PNG', value: 'png' as const },
                        { label: 'WebP', value: 'webp' as const },
                        { label: 'SVG', value: 'svg' as const },
                        { label: 'Bio HTML', value: 'html' as const },
                      ]}
                      onChange={(f) => setExportFormat(f)}
                    />
                  </div>
                  <button
                    type="button"
                    className="bio-export-btn"
                    onClick={() => {
                      if (exportFormat === 'html') handleCopyBioHtml()
                      else if (exportFormat === 'svg') handleExportSvg(selectedNode.id)
                      else if (exportFormat === 'webp') void handleExportPng(selectedNode.id, 'webp')
                      else void handleExportPng(selectedNode.id, 'png')
                    }}
                  >
                    Export {selectedNode.name}
                  </button>
                  <button
                    type="button"
                    className="bio-export-btn"
                    style={{ marginTop: 6 }}
                    disabled={uploadingToJanitor}
                    onClick={() => void handleUploadToJanitor(selectedNode.id)}
                  >
                    {uploadingToJanitor ? 'Uploading WebP…' : 'Upload to JanitorAI'}
                  </button>
                </div>
              </>
            )}
          </div>
        </aside>
      </div>

      {/* Portaled Custom FigCraft-Style Color / Gradient / Image Fill Picker */}
      {colorPicker && (() => {
        if (colorPicker.target === 'page-bg') {
          return (
            <BioColorPicker
              anchorRect={colorPicker.anchorRect}
              color={activePage.bg}
              opacity={100}
              documentColors={documentColors}
              onChangeColor={(hex) =>
                mutateActiveProject((p) => ({
                  ...p,
                  pages: p.pages.map((pg) => (pg.id === activePage.id ? { ...pg, bg: hex } : pg)),
                }))
              }
              onStartEyedropper={() => pickTool('eyedropper')}
              onClose={() => setColorPicker(null)}
            />
          )
        }
        if (colorPicker.target === 'fill' && selectedNodes.length > 0) {
          const base = selectedNode ?? selectedNodes[0]
          const fillList: BioFillLayer[] = base.fills?.length
            ? base.fills
            : [{ id: 'primary', enabled: base.fillEnabled, type: 'solid', color: base.fill, opacity: base.fillOpacity ?? 100 }]
          const activeLayer = (colorPicker.layerId ? fillList.find((f) => f.id === colorPicker.layerId) : fillList[0]) ?? fillList[0]
          return (
            <BioColorPicker
              anchorRect={colorPicker.anchorRect}
              color={activeLayer.color}
              opacity={activeLayer.opacity ?? 100}
              fillLayer={activeLayer}
              allowFillModes={Boolean(selectedNode)}
              documentColors={documentColors}
              onChangeColor={(hex, op) => {
                if (!selectedNode) {
                  updateSelectedNode({ fill: hex, fillOpacity: op, fillEnabled: true })
                  return
                }
                const next = fillList.map((f) => (f.id === activeLayer.id ? { ...f, color: hex, opacity: op, enabled: true } : f))
                updateSelectedNode({ fills: next, fill: next[0].color, fillOpacity: next[0].opacity, fillEnabled: true })
              }}
              onChangeFillLayer={(patch) => {
                if (!selectedNode) return
                const next = fillList.map((f) => (f.id === activeLayer.id ? { ...f, ...patch, enabled: true } : f))
                updateSelectedNode({ fills: next, fill: next[0].color, fillOpacity: next[0].opacity, fillEnabled: true })
              }}
              onStartEyedropper={() => pickTool('eyedropper')}
              onPickImageFill={() => {
                fillImageTargetLayerRef.current = activeLayer.id
                fillImageInputRef.current?.click()
              }}
              onClose={() => setColorPicker(null)}
            />
          )
        }
        if (colorPicker.target === 'stroke' && selectedNode) {
          const strokeList: BioStrokeLayer[] = selectedNode.strokes?.length
            ? selectedNode.strokes
            : [{ id: 'primary', enabled: selectedNode.strokeEnabled, color: selectedNode.stroke, width: selectedNode.strokeWidth, opacity: 100, align: 'center' }]
          const activeSt = (colorPicker.layerId ? strokeList.find((s) => s.id === colorPicker.layerId) : strokeList[0]) ?? strokeList[0]
          return (
            <BioColorPicker
              anchorRect={colorPicker.anchorRect}
              color={activeSt.color}
              opacity={activeSt.opacity ?? 100}
              documentColors={documentColors}
              onChangeColor={(hex, op) => {
                const next = strokeList.map((s) => (s.id === activeSt.id ? { ...s, color: hex, opacity: op, enabled: true } : s))
                updateSelectedNode({ strokes: next, stroke: next[0].color, strokeEnabled: true })
              }}
              onStartEyedropper={() => pickTool('eyedropper')}
              onClose={() => setColorPicker(null)}
            />
          )
        }
        return null
      })()}

      {/* Portaled Figma Right-Click Context Menu (Canvas, Layers, Pages) */}
      {contextMenu &&
        createPortal(
          <div
            className="bio-ctx-backdrop"
            onMouseDown={() => setContextMenu(null)}
            onContextMenu={(e) => {
              e.preventDefault()
              setContextMenu(null)
            }}
          >
            <div
              className="bio-ctx-menu"
              style={{
                left: Math.min(contextMenu.x, window.innerWidth - 230),
                top: Math.min(contextMenu.y, window.innerHeight - 380),
              }}
              onMouseDown={(e) => e.stopPropagation()}
            >
              {contextMenu.kind === 'page' && contextMenu.targetId ? (() => {
                const pg = activeProject.pages.find((p) => p.id === contextMenu.targetId)
                if (!pg) return null
                const pgIdx = activeProject.pages.findIndex((p) => p.id === pg.id)
                return (
                  <>
                    <button type="button" onClick={() => { setRenamingPageId(pg.id); setRenamingPageVal(pg.name); setContextMenu(null) }}>
                      <span>Rename page</span>
                    </button>
                    <button type="button" onClick={() => {
                      const dup: BioPage = { ...pg, id: bioUid('page'), name: `${pg.name} copy`, nodes: pg.nodes.map((n) => ({ ...n })) }
                      mutateActiveProject((p) => ({ ...p, activePageId: dup.id, pages: [...p.pages, dup] }))
                      setContextMenu(null)
                    }}>
                      <span>Duplicate page</span>
                    </button>
                    {pgIdx > 0 && (
                      <button type="button" onClick={() => {
                        mutateActiveProject((p) => {
                          const next = [...p.pages]
                          ;[next[pgIdx - 1], next[pgIdx]] = [next[pgIdx], next[pgIdx - 1]]
                          return { ...p, pages: next }
                        })
                        setContextMenu(null)
                      }}>
                        <span>Move up</span>
                      </button>
                    )}
                    {pgIdx < activeProject.pages.length - 1 && (
                      <button type="button" onClick={() => {
                        mutateActiveProject((p) => {
                          const next = [...p.pages]
                          ;[next[pgIdx + 1], next[pgIdx]] = [next[pgIdx], next[pgIdx + 1]]
                          return { ...p, pages: next }
                        })
                        setContextMenu(null)
                      }}>
                        <span>Move down</span>
                      </button>
                    )}
                    {activeProject.pages.length > 1 && (
                      <>
                        <div className="bio-ctx-sep" />
                        <button type="button" className="danger" onClick={() => {
                          mutateActiveProject((p) => {
                            const next = p.pages.filter((x) => x.id !== pg.id)
                            return { ...p, pages: next, activePageId: p.activePageId === pg.id ? next[0].id : p.activePageId }
                          })
                          setContextMenu(null)
                        }}>
                          <span>Delete page</span>
                        </button>
                      </>
                    )}
                  </>
                )
              })() : (
                <>
                  {selectedIds.length > 0 && (
                    <>
                      <button type="button" onClick={() => { handleCopyNodes(); setContextMenu(null) }}><span>Copy</span><kbd>Ctrl+C</kbd></button>
                      <button type="button" onClick={() => { handleCutNodes(); setContextMenu(null) }}><span>Cut</span><kbd>Ctrl+X</kbd></button>
                    </>
                  )}
                  {clipboardNodesRef.current.length > 0 && (
                    <button type="button" onClick={() => { handlePasteNodes(); setContextMenu(null) }}><span>Paste here</span><kbd>Ctrl+V</kbd></button>
                  )}
                  {selectedIds.length > 0 && (
                    <>
                      <button type="button" onClick={() => { handleDuplicateSelected(); setContextMenu(null) }}><span>Duplicate</span><kbd>Ctrl+D</kbd></button>
                      <div className="bio-ctx-sep" />
                      <button type="button" onClick={() => { handleReorderZ('front'); setContextMenu(null) }}><span>Bring to front</span><kbd>]</kbd></button>
                      <button type="button" onClick={() => { handleReorderZ('forward'); setContextMenu(null) }}><span>Bring forward</span><kbd>Ctrl+]</kbd></button>
                      <button type="button" onClick={() => { handleReorderZ('backward'); setContextMenu(null) }}><span>Send backward</span><kbd>Ctrl+[</kbd></button>
                      <button type="button" onClick={() => { handleReorderZ('back'); setContextMenu(null) }}><span>Send to back</span><kbd>[</kbd></button>
                      <div className="bio-ctx-sep" />
                      <button type="button" onClick={() => { handleWrapSelection('group'); setContextMenu(null) }}><span>Group selection</span><kbd>Ctrl+G</kbd></button>
                      <button type="button" onClick={() => { handleWrapSelection('frame'); setContextMenu(null) }}><span>Frame selection</span><kbd>Ctrl+Alt+G</kbd></button>
                      {selectedNodes.some((n) => n.type === 'group' || n.type === 'frame') && (
                        <button type="button" onClick={() => { handleUngroupSelection(); setContextMenu(null) }}><span>Ungroup</span><kbd>Ctrl+⇧G</kbd></button>
                      )}
                      <button type="button" onClick={() => { handleToggleAutoLayout(); setContextMenu(null) }}><span>Toggle Auto Layout</span><kbd>⇧A</kbd></button>
                      <div className="bio-ctx-sep" />
                      {selectedNode && (
                        <button type="button" onClick={() => { handleCopyProperties(); setContextMenu(null) }}><span>Copy properties</span><kbd>Ctrl+Alt+C</kbd></button>
                      )}
                      {copiedStyleRef.current && (
                        <button type="button" onClick={() => { handlePasteProperties(); setContextMenu(null) }}><span>Paste properties</span><kbd>Ctrl+Alt+V</kbd></button>
                      )}
                      {selectedNode?.type === 'path' && (
                        <button type="button" onClick={() => { engineRef.current?.openInlineEdit(selectedNode.id); setContextMenu(null) }}><span>Convert to editable text</span><kbd>Enter</kbd></button>
                      )}
                      <button type="button" onClick={() => {
                        const selSet = new Set(selectedIds)
                        const anyUnlocked = activePage.nodes.some((n) => selSet.has(n.id) && !n.locked)
                        commitPageNodes(activePage.nodes.map((n) => (selSet.has(n.id) ? { ...n, locked: anyUnlocked } : n)), true)
                        setContextMenu(null)
                      }}><span>Lock / Unlock</span><kbd>Ctrl+⇧L</kbd></button>
                      <button type="button" onClick={() => {
                        const selSet = new Set(selectedIds)
                        const anyVisible = activePage.nodes.some((n) => selSet.has(n.id) && n.visible)
                        commitPageNodes(activePage.nodes.map((n) => (selSet.has(n.id) ? { ...n, visible: !anyVisible } : n)), true)
                        setContextMenu(null)
                      }}><span>Hide / Show</span><kbd>Ctrl+⇧H</kbd></button>
                      <div className="bio-ctx-sep" />
                      <button type="button" className="danger" onClick={() => { handleDeleteSelected(); setContextMenu(null) }}><span>Delete</span><kbd>Del</kbd></button>
                    </>
                  )}
                  {selectedIds.length === 0 && (
                    <>
                      <button type="button" onClick={() => { engineRef.current?.zoomToFit(); setContextMenu(null) }}><span>Zoom to fit</span><kbd>⇧1</kbd></button>
                      <button type="button" onClick={() => { setShowRulers((v) => !v); setContextMenu(null) }}><span>{showRulers ? 'Hide rulers' : 'Show rulers'}</span><kbd>⇧R</kbd></button>
                    </>
                  )}
                </>
              )}
            </div>
          </div>,
          document.body,
        )}
    </div>
  )
}
