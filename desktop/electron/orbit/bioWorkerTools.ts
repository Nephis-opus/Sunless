import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { basename, extname, isAbsolute, join, resolve, sep } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { Tool } from '../hands'
import type {
  BioAutoLayout,
  BioBlendMode,
  BioConstraintH,
  BioConstraintV,
  BioDropShadow,
  BioFillLayer,
  BioGuide,
  BioNode,
  BioNodeType,
  BioPage,
  BioRichSpan,
  BioStrokeLayer,
  BioVariable,
  OrbitBioProject,
} from '../../shared/orbit'
import type { CreatorWorkerHost } from './workerTools'
import { replaceNodeTextPreservingStyle } from '../../shared/bioTextMetrics'

export interface CreatorWorkerBioHost {
  listProjects(): OrbitBioProject[]
  saveProject(project: OrbitBioProject): OrbitBioProject
  deleteProject(id: string): boolean
  saveAsset(opts: { filePath?: string; name?: string; mime?: string; base64?: string }): {
    ok: boolean
    url?: string
    name?: string
    error?: string
  }
  uploadMediaFile(opts: {
    base64: string
    filename: string
    mimeType: string
    folderId?: string | null
  }): Promise<{ ok: boolean; mediaId?: string; mediaUrl?: string; queued?: boolean; step?: string; status?: number; error?: string }>
  listJanitorMedia(folderId?: string | null): Promise<{
    ok: boolean
    folders: { id: string; name: string; parentId: string | null }[]
    files: { id: string; name: string; url: string; folderId: string | null; createdAt?: string }[]
    error?: string
  }>
  createJanitorMediaFolder(
    name: string,
    parentId?: string | null,
  ): Promise<{ ok: boolean; folder?: { id: string; name: string; parentId: string | null }; status?: number; error?: string }>
  emitLive(payload: { project?: OrbitBioProject; deletedId?: string; openProjectId?: string; activePageId?: string }): void
  runCommand(action: string, payload?: Record<string, unknown>): Promise<Record<string, unknown>>
}

const BIO_ALLOWED_IMAGE_EXTS = new Set(['.svg', '.png', '.jpg', '.jpeg', '.webp', '.gif'])
const BIO_MAX_IMAGE_BYTES = 20 * 1024 * 1024
const BIO_MAX_SVG_BYTES = 5 * 1024 * 1024

function isInsideWorkspace(targetPath: string, workspaceDir: string): boolean {
  if (!workspaceDir) return false
  const root = resolve(workspaceDir)
  const resolved = resolve(targetPath)
  return resolved === root || resolved.startsWith(root + sep)
}

function escapeHtmlAttr(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

const CONTAINER_TYPES = new Set<BioNodeType>(['frame', 'group', 'section'])

function hasParentCycle(nodes: BioNode[], nodeId: string, candidateParentId: string): boolean {
  const byId = new Map(nodes.map((n) => [n.id, n]))
  let cur: string | null = candidateParentId
  const seen = new Set<string>([nodeId])
  while (cur) {
    if (seen.has(cur)) return true
    seen.add(cur)
    cur = byId.get(cur)?.parentId ?? null
  }
  return false
}

const json = (v: unknown) => JSON.stringify(v, null, 2)
const uid = (prefix = 'n') => `${prefix}_${randomUUID().slice(0, 8)}`

const VALID_NODE_TYPES = new Set<BioNodeType>([
  'frame', 'group', 'section', 'slice', 'rect', 'ellipse', 'line', 'arrow', 'polygon', 'star', 'path', 'text', 'image', 'comment',
])

function resolveProject(bio: CreatorWorkerBioHost, projectId?: string): OrbitBioProject | null {
  const list = bio.listProjects()
  if (list.length === 0) return null
  if (projectId && projectId.trim()) {
    return list.find((p) => p.id === projectId.trim()) ?? null
  }
  return list[0]
}

function resolvePage(project: OrbitBioProject, pageId?: string): BioPage | null {
  if (!project.pages.length) return null
  if (pageId && pageId.trim()) {
    return project.pages.find((p) => p.id === pageId.trim()) ?? null
  }
  return project.pages.find((p) => p.id === project.activePageId) ?? project.pages[0]
}

function commitProject(bio: CreatorWorkerBioHost, project: OrbitBioProject, open = false): OrbitBioProject {
  const saved = bio.saveProject({ ...project, updatedAt: Date.now() })
  bio.emitLive({
    project: saved,
    ...(open ? { openProjectId: saved.id, activePageId: saved.activePageId } : {}),
  })
  return saved
}

function defaultNodeFromInput(raw: Record<string, unknown>, fallbackParentId: string | null): BioNode {
  const rawType = String(raw.type || 'rect') as BioNodeType
  const type: BioNodeType = VALID_NODE_TYPES.has(rawType) ? rawType : 'rect'
  const isText = type === 'text'
  const isFrame = type === 'frame' || type === 'section'
  const isGroup = type === 'group'
  const fill = typeof raw.fill === 'string' ? raw.fill : isText ? '#f2f0ea' : isFrame ? '#111110' : isGroup ? 'transparent' : '#262624'
  const fillEnabled = typeof raw.fillEnabled === 'boolean' ? raw.fillEnabled : !isGroup

  const node: BioNode = {
    id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : uid('node'),
    type,
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : `${type[0].toUpperCase()}${type.slice(1)}`,
    parentId: raw.parentId === undefined ? fallbackParentId : (raw.parentId ? String(raw.parentId) : null),
    x: Number(raw.x ?? 0) || 0,
    y: Number(raw.y ?? 0) || 0,
    w: Math.max(1, Number(raw.w ?? (isText ? 260 : isFrame ? 800 : 160)) || 100),
    h: Math.max(1, Number(raw.h ?? (isText ? 40 : isFrame ? 450 : 100)) || 40),
    opacity: typeof raw.opacity === 'number' ? raw.opacity : 100,
    radius: Number(raw.radius ?? (isFrame ? 12 : 0)) || 0,
    visible: typeof raw.visible === 'boolean' ? raw.visible : true,
    fill,
    fillEnabled,
    fillOpacity: typeof raw.fillOpacity === 'number' ? raw.fillOpacity : 100,
    stroke: typeof raw.stroke === 'string' ? raw.stroke : '#333330',
    strokeEnabled: typeof raw.strokeEnabled === 'boolean' ? raw.strokeEnabled : false,
    strokeWidth: Number(raw.strokeWidth ?? 1) || 1,
  }

  // Optional rich properties
  if (typeof raw.rotation === 'number') node.rotation = raw.rotation
  if (typeof raw.flipX === 'boolean') node.flipX = raw.flipX
  if (typeof raw.flipY === 'boolean') node.flipY = raw.flipY
  if (typeof raw.locked === 'boolean') node.locked = raw.locked
  if (typeof raw.clipContent === 'boolean') node.clipContent = raw.clipContent
  else if (isFrame) node.clipContent = true
  if (typeof raw.blendMode === 'string') node.blendMode = raw.blendMode as BioBlendMode
  if (Array.isArray(raw.cornerRadii) && raw.cornerRadii.length === 4) {
    node.cornerRadii = raw.cornerRadii.map((n) => Number(n) || 0) as [number, number, number, number]
  }
  if (Array.isArray(raw.fills)) node.fills = raw.fills as BioFillLayer[]
  if (Array.isArray(raw.strokes)) node.strokes = raw.strokes as BioStrokeLayer[]
  if (Array.isArray(raw.effects)) node.effects = raw.effects as BioDropShadow[]
  if (raw.shadow && typeof raw.shadow === 'object') node.shadow = raw.shadow as BioDropShadow
  if (typeof raw.constraintH === 'string') node.constraintH = raw.constraintH as BioConstraintH
  if (typeof raw.constraintV === 'string') node.constraintV = raw.constraintV as BioConstraintV
  if (raw.autoLayout && typeof raw.autoLayout === 'object') node.autoLayout = raw.autoLayout as BioAutoLayout
  if (typeof raw.layoutSizingH === 'string') node.layoutSizingH = raw.layoutSizingH as 'fixed' | 'hug' | 'fill'
  if (typeof raw.layoutSizingV === 'string') node.layoutSizingV = raw.layoutSizingV as 'fixed' | 'hug' | 'fill'
  if (typeof raw.svgPath === 'string') node.svgPath = raw.svgPath
  if (typeof raw.fillRule === 'string') node.fillRule = raw.fillRule as 'nonzero' | 'evenodd'
  if (typeof raw.text === 'string') node.text = raw.text
  if (typeof raw.fontFamily === 'string') node.fontFamily = raw.fontFamily
  if (typeof raw.fontSize === 'number') node.fontSize = raw.fontSize
  if (typeof raw.fontWeight === 'number') node.fontWeight = raw.fontWeight
  if (typeof raw.fontStyle === 'string') node.fontStyle = raw.fontStyle as 'normal' | 'italic'
  if (typeof raw.lineHeight === 'number') node.lineHeight = raw.lineHeight
  if (typeof raw.letterSpacing === 'number') node.letterSpacing = raw.letterSpacing
  if (typeof raw.paragraphSpacing === 'number') node.paragraphSpacing = raw.paragraphSpacing
  if (typeof raw.textAlign === 'string') node.textAlign = raw.textAlign as 'left' | 'center' | 'right' | 'justify'
  if (typeof raw.textAlignVertical === 'string') node.textAlignVertical = raw.textAlignVertical as 'top' | 'middle' | 'bottom'
  if (typeof raw.textAutoResize === 'string') node.textAutoResize = raw.textAutoResize as 'auto-width' | 'auto-height' | 'fixed'
  if (typeof raw.textCase === 'string') node.textCase = raw.textCase as 'none' | 'upper' | 'lower' | 'title'
  if (typeof raw.textDecoration === 'string') node.textDecoration = raw.textDecoration as 'none' | 'underline' | 'line-through'
  if (Array.isArray(raw.richSpans)) node.richSpans = raw.richSpans as BioRichSpan[]
  if (typeof raw.imageSrc === 'string') node.imageSrc = raw.imageSrc
  if (typeof raw.imageFit === 'string') node.imageFit = raw.imageFit as 'cover' | 'contain' | 'fill' | 'tile'
  if (typeof raw.commentText === 'string') node.commentText = raw.commentText

  return node
}

function summarizeNode(n: BioNode) {
  return {
    id: n.id,
    type: n.type,
    name: n.name,
    parentId: n.parentId,
    x: n.x,
    y: n.y,
    w: n.w,
    h: n.h,
    visible: n.visible,
    fill: n.fillEnabled ? n.fill : 'none',
    ...(n.text !== undefined ? { text: n.text.slice(0, 140), fontFamily: n.fontFamily, fontSize: n.fontSize } : {}),
    ...(n.imageSrc ? { imageSrc: n.imageSrc.slice(0, 80) } : {}),
    ...(n.autoLayout?.enabled ? { autoLayout: n.autoLayout.direction, gap: n.autoLayout.gap } : {}),
  }
}

export function buildBioWorkerTools(h: CreatorWorkerHost, bio: CreatorWorkerBioHost): Tool[] {
  return [
    {
      name: 'bio_list_projects',
      description: 'List all saved Bio Studio projects with id, name, category, page counts, and timestamps.',
      input: {},
      run: async () => {
        const list = bio.listProjects().map((p) => ({
          id: p.id,
          name: p.name,
          category: p.category || '',
          activePageId: p.activePageId,
          pages: p.pages.map((pg) => ({ id: pg.id, name: pg.name, nodeCount: pg.nodes.length })),
          updatedAt: p.updatedAt,
        }))
        return json({ ok: true, count: list.length, projects: list })
      },
    },

    {
      name: 'bio_get_project',
      description: 'Inspect a Bio Studio project (defaults to most recently updated). Set summaryOnly=true for a compact layer hierarchy.',
      input: {
          projectId: { type: 'string', description: 'Project ID (optional; defaults to active/latest)' },
          pageId: { type: 'string', description: 'Optional page ID to filter to one page' },
          summaryOnly: { type: 'boolean', description: 'Return compact node summaries instead of full raw node payloads' },
      },
      run: async (args) => {
        const proj = resolveProject(bio, typeof args.projectId === 'string' ? args.projectId : undefined)
        if (!proj) return json({ ok: false, error: 'No Bio Studio project found.' })
        const summary = Boolean(args.summaryOnly)
        const targetPages = typeof args.pageId === 'string' && args.pageId.trim()
          ? proj.pages.filter((p) => p.id === args.pageId)
          : proj.pages
        return json({
          ok: true,
          project: {
            id: proj.id,
            name: proj.name,
            category: proj.category || '',
            activePageId: proj.activePageId,
            variables: proj.variables,
            pages: targetPages.map((pg) => ({
              id: pg.id,
              name: pg.name,
              bg: pg.bg,
              bgOpacity: pg.bgOpacity,
              guides: pg.guides || [],
              nodes: summary ? pg.nodes.map(summarizeNode) : pg.nodes,
            })),
          },
        })
      },
    },

    {
      name: 'bio_create_project',
      description: 'Create a new Bio Studio project (optionally from a preset artboard) and open it live in the Bio Studio.',
      input: {
          name: { type: 'string', description: 'Project name' },
          category: { type: 'string', description: 'Optional category label' },
          preset: {
            type: 'string',
            enum: ['blank', 'banner', 'card', 'mobile', 'avatar'],
            description: 'Artboard preset: banner (1200x400), card (800x450), mobile (390x600), avatar (512x512), or blank',
          },
          bg: { type: 'string', description: 'Canvas page background hex (default #0b0b0a)' },
          openInEditor: { type: 'boolean', description: 'Switch to Bio Studio tab and open the new project (default true)' },
      },
      required: ['name'],
      run: async (args) => {
        const name = String(args.name || 'Untitled Bio').trim() || 'Untitled Bio'
        const preset = String(args.preset || 'card')
        const pageId = uid('page')
        const dims: Record<string, [number, number, string]> = {
          banner: [1200, 400, 'Profile Banner'],
          card: [800, 450, 'Bio Card'],
          mobile: [390, 600, 'Mobile Bio Card'],
          avatar: [512, 512, 'Avatar Frame'],
        }
        const nodes: BioNode[] = []
        if (dims[preset]) {
          const [w, hVal, label] = dims[preset]
          nodes.push(
            defaultNodeFromInput(
              {
                id: uid('frame'),
                type: 'frame',
                name: label,
                x: 80,
                y: 80,
                w,
                h: hVal,
                fill: '#111110',
                radius: 16,
                clipContent: true,
              },
              null,
            ),
          )
        }
        const now = Date.now()
        const project: OrbitBioProject = {
          id: uid('bio'),
          name,
          category: typeof args.category === 'string' ? args.category.trim() : undefined,
          pages: [{ id: pageId, name: 'Page 1', bg: typeof args.bg === 'string' ? args.bg : '#0b0b0a', bgOpacity: 100, nodes, guides: [] }],
          activePageId: pageId,
          variables: [],
          createdAt: now,
          updatedAt: now,
        }
        const open = args.openInEditor !== false
        if (open) h.emitTab('bio-editor')
        const saved = commitProject(bio, project, open)
        return json({ ok: true, projectId: saved.id, pageId, rootFrameId: nodes[0]?.id ?? null })
      },
    },

    {
      name: 'bio_rename_project',
      description: 'Rename or recategorize a Bio Studio project.',
      input: {
          projectId: { type: 'string' },
          name: { type: 'string' },
          category: { type: 'string' },
      },
      required: ['name'],
      run: async (args) => {
        const proj = resolveProject(bio, typeof args.projectId === 'string' ? args.projectId : undefined)
        if (!proj) return json({ ok: false, error: 'Project not found.' })
        const saved = commitProject(bio, {
          ...proj,
          name: String(args.name).trim() || proj.name,
          ...(typeof args.category === 'string' ? { category: args.category.trim() } : {}),
        })
        return json({ ok: true, projectId: saved.id, name: saved.name })
      },
    },

    {
      name: 'bio_delete_project',
      description: 'Delete a Bio Studio project by ID.',
      input: {
          projectId: { type: 'string', description: 'Project ID to delete' },
      },
      required: ['projectId'],
      run: async (args) => {
        const id = String(args.projectId || '').trim()
        const ok = bio.deleteProject(id)
        if (ok) bio.emitLive({ deletedId: id })
        return json({ ok, deletedId: id })
      },
    },

    {
      name: 'bio_open_project',
      description: 'Switch Creator Hub to the Bio Studio tab, open a project/page, and optionally focus/zoom to a node.',
      input: {
          projectId: { type: 'string' },
          pageId: { type: 'string' },
          focusNodeId: { type: 'string', description: 'Optional node/frame ID to select and zoom into view' },
      },
      run: async (args) => {
        const proj = resolveProject(bio, typeof args.projectId === 'string' ? args.projectId : undefined)
        if (!proj) return json({ ok: false, error: 'Project not found.' })
        h.emitTab('bio-editor')
        bio.emitLive({
          project: proj,
          openProjectId: proj.id,
          activePageId: typeof args.pageId === 'string' && args.pageId.trim() ? args.pageId.trim() : proj.activePageId,
        })
        if (typeof args.focusNodeId === 'string' && args.focusNodeId.trim()) {
          await bio.runCommand('focus_node', { projectId: proj.id, nodeId: args.focusNodeId.trim() }).catch(() => null)
        }
        return json({ ok: true, projectId: proj.id, name: proj.name })
      },
    },

    {
      name: 'bio_manage_pages',
      description: 'Add, rename, duplicate, delete, switch, or change background of pages in a Bio Studio project.',
      input: {
          projectId: { type: 'string' },
          action: { type: 'string', enum: ['add', 'rename', 'duplicate', 'delete', 'switch', 'set_bg'] },
          pageId: { type: 'string' },
          name: { type: 'string' },
          bg: { type: 'string' },
          bgOpacity: { type: 'number' },
      },
      required: ['action'],
      run: async (args) => {
        const proj = resolveProject(bio, typeof args.projectId === 'string' ? args.projectId : undefined)
        if (!proj) return json({ ok: false, error: 'Project not found.' })
        const action = String(args.action)
        let pages = [...proj.pages]
        let activePageId = proj.activePageId
        const targetId = typeof args.pageId === 'string' && args.pageId.trim() ? args.pageId.trim() : activePageId

        if (action === 'add') {
          const id = uid('page')
          pages.push({
            id,
            name: String(args.name || `Page ${pages.length + 1}`).trim(),
            bg: typeof args.bg === 'string' ? args.bg : '#0b0b0a',
            bgOpacity: typeof args.bgOpacity === 'number' ? args.bgOpacity : 100,
            nodes: [],
            guides: [],
          })
          activePageId = id
        } else if (action === 'rename') {
          pages = pages.map((p) => (p.id === targetId ? { ...p, name: String(args.name || p.name).trim() } : p))
        } else if (action === 'duplicate') {
          const src = pages.find((p) => p.id === targetId)
          if (!src) return json({ ok: false, error: 'Source page not found.' })
          const id = uid('page')
          const idMap = new Map<string, string>()
          for (const n of src.nodes) idMap.set(n.id, uid('node'))
          const clonedNodes = src.nodes.map((n) => ({
            ...structuredClone(n),
            id: idMap.get(n.id)!,
            parentId: n.parentId ? (idMap.get(n.parentId) ?? null) : null,
          }))
          pages.push({
            ...src,
            id,
            name: String(args.name || `${src.name} Copy`),
            guides: src.guides ? src.guides.map((g) => ({ ...g, id: uid('g') })) : [],
            nodes: clonedNodes,
          })
          activePageId = id
        } else if (action === 'delete') {
          if (pages.length <= 1) return json({ ok: false, error: 'Cannot delete the last page.' })
          pages = pages.filter((p) => p.id !== targetId)
          if (activePageId === targetId) activePageId = pages[0].id
        } else if (action === 'switch') {
          if (!pages.some((p) => p.id === targetId)) {
            return json({ ok: false, error: `Page not found: ${targetId}` })
          }
          activePageId = targetId
        } else if (action === 'set_bg') {
          pages = pages.map((p) =>
            p.id === targetId
              ? {
                  ...p,
                  ...(typeof args.bg === 'string' ? { bg: args.bg } : {}),
                  ...(typeof args.bgOpacity === 'number' ? { bgOpacity: args.bgOpacity } : {}),
                }
              : p,
          )
        } else {
          return json({ ok: false, error: `Unknown page action: ${action}` })
        }
        const saved = commitProject(bio, { ...proj, pages, activePageId })
        return json({ ok: true, activePageId: saved.activePageId, pages: saved.pages.map((p) => ({ id: p.id, name: p.name, nodeCount: p.nodes.length })) })
      },
    },

    {
      name: 'bio_manage_variables',
      description: 'Create, update, or delete design variables (color, number, string) on a Bio Studio project.',
      input: {
          projectId: { type: 'string' },
          action: { type: 'string', enum: ['upsert', 'delete'] },
          id: { type: 'string' },
          name: { type: 'string' },
          kind: { type: 'string', enum: ['color', 'number', 'string'] },
          value: { type: 'string' },
      },
      required: ['action'],
      run: async (args) => {
        const proj = resolveProject(bio, typeof args.projectId === 'string' ? args.projectId : undefined)
        if (!proj) return json({ ok: false, error: 'Project not found.' })
        let vars: BioVariable[] = [...(proj.variables || [])]
        if (args.action === 'delete') {
          const target = String(args.id || args.name || '')
          vars = vars.filter((v) => v.id !== target && v.name !== target)
        } else {
          const name = String(args.name || '').trim()
          if (!name) return json({ ok: false, error: 'Variable name is required.' })
          const idx = vars.findIndex((v) => (args.id && v.id === args.id) || v.name === name)
          const entry: BioVariable = {
            id: idx >= 0 ? vars[idx].id : uid('var'),
            name,
            kind: (args.kind as BioVariable['kind']) || 'color',
            value: String(args.value ?? ''),
          }
          if (idx >= 0) vars[idx] = entry
          else vars.push(entry)
        }
        const saved = commitProject(bio, { ...proj, variables: vars })
        return json({ ok: true, variables: saved.variables })
      },
    },

    {
      name: 'bio_manage_guides',
      description: 'Add, remove, or clear horizontal/vertical alignment guides on a Bio Studio page.',
      input: {
          projectId: { type: 'string' },
          pageId: { type: 'string' },
          action: { type: 'string', enum: ['add', 'remove', 'clear'] },
          axis: { type: 'string', enum: ['h', 'v'] },
          pos: { type: 'number' },
          guideId: { type: 'string' },
      },
      required: ['action'],
      run: async (args) => {
        const proj = resolveProject(bio, typeof args.projectId === 'string' ? args.projectId : undefined)
        const page = proj ? resolvePage(proj, typeof args.pageId === 'string' ? args.pageId : undefined) : null
        if (!proj || !page) return json({ ok: false, error: 'Project or page not found.' })
        let guides: BioGuide[] = [...(page.guides || [])]
        if (args.action === 'clear') guides = []
        else if (args.action === 'remove') guides = guides.filter((g) => g.id !== String(args.guideId || ''))
        else if (args.action === 'add') {
          guides.push({ id: uid('g'), axis: args.axis === 'v' ? 'v' : 'h', pos: Number(args.pos ?? 0) || 0 })
        } else {
          return json({ ok: false, error: `Unknown guide action: ${String(args.action)}` })
        }
        const pages = proj.pages.map((p) => (p.id === page.id ? { ...p, guides } : p))
        commitProject(bio, { ...proj, pages })
        return json({ ok: true, guides })
      },
    },

    {
      name: 'bio_add_nodes',
      description:
        'Batch-add one or many BioNode layers (frame, group, rect, ellipse, line, arrow, polygon, star, path, text, image, comment) with full styling (fills[], strokes[], effects[], blendMode, cornerRadii, typography, richSpans, autoLayout, constraints). Supports tempId + parentId references within the same batch.',
      input: {
          projectId: { type: 'string' },
          pageId: { type: 'string' },
          parentId: { type: 'string', description: 'Default parentId for added nodes (optional)' },
          nodes: {
            type: 'array',
            description: 'Array of BioNode definitions to add',
            items: { type: 'object' },
          },
      },
      required: ['nodes'],
      run: async (args) => {
        const proj = resolveProject(bio, typeof args.projectId === 'string' ? args.projectId : undefined)
        const page = proj ? resolvePage(proj, typeof args.pageId === 'string' ? args.pageId : undefined) : null
        if (!proj || !page) return json({ ok: false, error: 'Project or page not found.' })
        const rawList = Array.isArray(args.nodes) ? (args.nodes as Record<string, unknown>[]) : []
        if (!rawList.length) return json({ ok: false, error: 'nodes array is empty.' })

        const defaultParent = typeof args.parentId === 'string' && args.parentId.trim() ? args.parentId.trim() : null
        const tempMap = new Map<string, string>()
        const created: BioNode[] = []

        for (const raw of rawList) {
          const tempId = typeof raw.tempId === 'string' ? raw.tempId : null
          const resolvedParent =
            raw.parentId && typeof raw.parentId === 'string' && tempMap.has(raw.parentId)
              ? tempMap.get(raw.parentId)!
              : raw.parentId === undefined
                ? defaultParent
                : (raw.parentId ? String(raw.parentId) : null)
          const node = defaultNodeFromInput({ ...raw, parentId: resolvedParent }, defaultParent)
          if (tempId) tempMap.set(tempId, node.id)
          created.push(node)
        }

        const pages = proj.pages.map((p) => (p.id === page.id ? { ...p, nodes: [...p.nodes, ...created] } : p))
        commitProject(bio, { ...proj, pages })
        return json({ ok: true, count: created.length, created: created.map(summarizeNode) })
      },
    },

    {
      name: 'bio_update_nodes',
      description: 'Batch-update properties (position, size, fills, strokes, effects, text, typography, richSpans, autoLayout, constraints, visibility, lock, opacity, rotation) on one or more existing BioNodes.',
      input: {
          projectId: { type: 'string' },
          pageId: { type: 'string' },
          updates: {
            type: 'array',
            description: 'Array of { id, patch } objects',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                patch: { type: 'object' },
              },
              required: ['id', 'patch'],
            },
          },
      },
      required: ['updates'],
      run: async (args) => {
        const proj = resolveProject(bio, typeof args.projectId === 'string' ? args.projectId : undefined)
        const page = proj ? resolvePage(proj, typeof args.pageId === 'string' ? args.pageId : undefined) : null
        if (!proj || !page) return json({ ok: false, error: 'Project or page not found.' })
        const updates = Array.isArray(args.updates) ? (args.updates as { id: string; patch: Record<string, unknown> }[]) : []
        const patchById = new Map<string, Record<string, unknown>>()
        for (const u of updates) {
          if (u?.id && u.patch && typeof u.patch === 'object') patchById.set(String(u.id), u.patch)
        }
        let touched = 0
        const rejected: { id: string; error: string }[] = []
        const nextNodes = page.nodes.map((n) => {
          const patch = patchById.get(n.id)
          if (!patch) return n
          const { id: _ignoreId, type: _ignoreType, ...safePatch } = patch
          if (safePatch.parentId !== undefined) {
            const nextParent = safePatch.parentId ? String(safePatch.parentId) : null
            if (nextParent) {
              const parentNode = page.nodes.find((p) => p.id === nextParent)
              if (!parentNode || !CONTAINER_TYPES.has(parentNode.type)) {
                rejected.push({ id: n.id, error: `Invalid parentId: ${nextParent}` })
                return n
              }
              if (hasParentCycle(page.nodes, n.id, nextParent)) {
                rejected.push({ id: n.id, error: `parentId would create a cycle: ${nextParent}` })
                return n
              }
            }
            safePatch.parentId = nextParent
          }
          if (safePatch.w !== undefined) {
            const w = Number(safePatch.w)
            if (!Number.isFinite(w)) delete safePatch.w
            else safePatch.w = Math.max(1, w)
          }
          if (safePatch.h !== undefined) {
            const hVal = Number(safePatch.h)
            if (!Number.isFinite(hVal)) delete safePatch.h
            else safePatch.h = Math.max(1, hVal)
          }
          for (const key of ['x', 'y', 'rotation'] as const) {
            if (safePatch[key] !== undefined && !Number.isFinite(Number(safePatch[key]))) delete safePatch[key]
          }
          for (const key of ['opacity', 'fillOpacity'] as const) {
            if (safePatch[key] !== undefined) {
              const v = Number(safePatch[key])
              if (!Number.isFinite(v)) delete safePatch[key]
              else safePatch[key] = Math.max(0, Math.min(100, v))
            }
          }
          touched++
          return { ...n, ...safePatch } as BioNode
        })
        const pages = proj.pages.map((p) => (p.id === page.id ? { ...p, nodes: nextNodes } : p))
        commitProject(bio, { ...proj, pages })
        return json({ ok: true, updatedCount: touched, ...(rejected.length ? { rejected } : {}) })
      },
    },

    {
      name: 'bio_replace_text',
      description:
        'Replace text on one or more existing text nodes OR convert outlined SVG vector `<path>` text layers into editable text IN-PLACE while preserving 100% of their original color, gradients (fills), shadow/effects, stroke, opacity, position, size, and typography. ALWAYS prefer bio_replace_text over bio_delete_nodes + bio_add_nodes when changing text in imported SVGs or templates. For outlined SVG `<path>` vectors (which have no font metadata in the SVG), call bio_render_preview FIRST to visually identify the original font family/weight (e.g. "Fredoka", "Nunito", "Quicksand", "Poppins", "Playfair Display", "Cinzel") and pass fontFamily so the replacement matches the original look.',
      input: {
          projectId: { type: 'string' },
          pageId: { type: 'string' },
          replacements: {
            type: 'array',
            description: 'Array of { id, text, fontFamily?, fontSize?, fontWeight?, fontStyle?, lineHeight?, letterSpacing?, textAlign?, name? } objects',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string', description: 'Node ID of the text or outlined vector path layer to replace in-place' },
                text: { type: 'string', description: 'New text content' },
                fontFamily: { type: 'string', description: 'Optional font override (ONLY pass for outlined vector paths after visually matching via bio_render_preview, or when user explicitly asks to change font; omit on existing text nodes to keep original font)' },
                fontSize: { type: 'number', description: 'Optional fontSize override (omit to preserve original or auto-measured vector size)' },
                fontWeight: { type: 'number', description: 'Optional fontWeight override (omit to preserve original or auto-measured vector weight)' },
                fontStyle: { type: 'string', enum: ['normal', 'italic'], description: 'Optional fontStyle override' },
                lineHeight: { type: 'number', description: 'Optional lineHeight override' },
                letterSpacing: { type: 'number', description: 'Optional letterSpacing override' },
                textAlign: { type: 'string', enum: ['left', 'center', 'right', 'justify'], description: 'Optional textAlign override' },
                name: { type: 'string', description: 'Optional new layer name' },
              },
              required: ['id', 'text'],
            },
          },
      },
      required: ['replacements'],
      run: async (args) => {
        const proj = resolveProject(bio, typeof args.projectId === 'string' ? args.projectId : undefined)
        const page = proj ? resolvePage(proj, typeof args.pageId === 'string' ? args.pageId : undefined) : null
        if (!proj || !page) return json({ ok: false, error: 'Project or page not found.' })
        const reps = Array.isArray(args.replacements)
          ? (args.replacements as {
              id: string
              text: string
              fontFamily?: string
              fontSize?: number
              fontWeight?: number
              fontStyle?: 'normal' | 'italic'
              lineHeight?: number
              letterSpacing?: number
              textAlign?: 'left' | 'center' | 'right' | 'justify'
              name?: string
            }[])
          : []
        if (!reps.length) return json({ ok: false, error: 'replacements array is empty.' })

        const repMap = new Map(reps.filter((r) => r?.id && typeof r.text === 'string').map((r) => [String(r.id), r]))
        const updated: Record<string, unknown>[] = []
        const nextNodes = page.nodes.map((n) => {
          const rep = repMap.get(n.id)
          if (!rep) return n
          const next = replaceNodeTextPreservingStyle(n, rep.text, page.nodes, {
            fontFamily: typeof rep.fontFamily === 'string' && rep.fontFamily.trim() ? rep.fontFamily.trim() : undefined,
            fontSize: typeof rep.fontSize === 'number' ? rep.fontSize : undefined,
            fontWeight: typeof rep.fontWeight === 'number' ? rep.fontWeight : undefined,
            fontStyle: rep.fontStyle === 'italic' || rep.fontStyle === 'normal' ? rep.fontStyle : undefined,
            lineHeight: typeof rep.lineHeight === 'number' ? rep.lineHeight : undefined,
            letterSpacing: typeof rep.letterSpacing === 'number' ? rep.letterSpacing : undefined,
            textAlign: rep.textAlign,
            name: typeof rep.name === 'string' && rep.name.trim() ? rep.name.trim() : undefined,
          })
          updated.push({
            id: next.id,
            name: next.name,
            wasType: n.type,
            fontFamily: next.fontFamily,
            fontSize: next.fontSize,
            fontWeight: next.fontWeight,
            lineHeight: next.lineHeight,
            fill: next.fill,
            textAlign: next.textAlign,
          })
          return next
        })

        const pages = proj.pages.map((p) => (p.id === page.id ? { ...p, nodes: nextNodes } : p))
        commitProject(bio, { ...proj, pages })
        return json({ ok: true, count: updated.length, updated })
      },
    },

    {
      name: 'bio_delete_nodes',
      description: 'Delete one or more BioNodes (and all their nested descendants) from a page.',
      input: {
          projectId: { type: 'string' },
          pageId: { type: 'string' },
          nodeIds: { type: 'array', items: { type: 'string' } },
      },
      required: ['nodeIds'],
      run: async (args) => {
        const proj = resolveProject(bio, typeof args.projectId === 'string' ? args.projectId : undefined)
        const page = proj ? resolvePage(proj, typeof args.pageId === 'string' ? args.pageId : undefined) : null
        if (!proj || !page) return json({ ok: false, error: 'Project or page not found.' })
        const toDelete = new Set((Array.isArray(args.nodeIds) ? args.nodeIds : []).map(String))
        // Cascade delete children
        let grew = true
        while (grew) {
          grew = false
          for (const n of page.nodes) {
            if (n.parentId && toDelete.has(n.parentId) && !toDelete.has(n.id)) {
              toDelete.add(n.id)
              grew = true
            }
          }
        }
        const nextNodes = page.nodes.filter((n) => !toDelete.has(n.id))
        const pages = proj.pages.map((p) => (p.id === page.id ? { ...p, nodes: nextNodes } : p))
        commitProject(bio, { ...proj, pages })
        return json({ ok: true, deletedCount: page.nodes.length - nextNodes.length })
      },
    },

    {
      name: 'bio_duplicate_nodes',
      description: 'Duplicate one or more BioNodes (with their descendants) with optional x/y offset.',
      input: {
          projectId: { type: 'string' },
          pageId: { type: 'string' },
          nodeIds: { type: 'array', items: { type: 'string' } },
          offsetX: { type: 'number', description: 'Horizontal offset (default 24)' },
          offsetY: { type: 'number', description: 'Vertical offset (default 24)' },
      },
      required: ['nodeIds'],
      run: async (args) => {
        const proj = resolveProject(bio, typeof args.projectId === 'string' ? args.projectId : undefined)
        const page = proj ? resolvePage(proj, typeof args.pageId === 'string' ? args.pageId : undefined) : null
        if (!proj || !page) return json({ ok: false, error: 'Project or page not found.' })
        const roots = new Set((Array.isArray(args.nodeIds) ? args.nodeIds : []).map(String))
        const dx = Number(args.offsetX ?? 24) || 0
        const dy = Number(args.offsetY ?? 24) || 0

        const subtree = new Set(roots)
        let grew = true
        while (grew) {
          grew = false
          for (const n of page.nodes) {
            if (n.parentId && subtree.has(n.parentId) && !subtree.has(n.id)) {
              subtree.add(n.id)
              grew = true
            }
          }
        }
        const idMap = new Map<string, string>()
        for (const id of subtree) idMap.set(id, uid('node'))
        const clones: BioNode[] = page.nodes
          .filter((n) => subtree.has(n.id))
          .map((n) => ({
            ...n,
            id: idMap.get(n.id)!,
            name: roots.has(n.id) ? `${n.name} Copy` : n.name,
            parentId: n.parentId && idMap.has(n.parentId) ? idMap.get(n.parentId)! : n.parentId,
            x: roots.has(n.id) ? n.x + dx : n.x,
            y: roots.has(n.id) ? n.y + dy : n.y,
          }))
        const pages = proj.pages.map((p) => (p.id === page.id ? { ...p, nodes: [...p.nodes, ...clones] } : p))
        commitProject(bio, { ...proj, pages })
        return json({ ok: true, clones: clones.map(summarizeNode) })
      },
    },

    {
      name: 'bio_reorder_reparent',
      description: 'Change z-order (front, back, forward, backward, index) or reparent a BioNode into another frame/group (or null for root).',
      input: {
          projectId: { type: 'string' },
          pageId: { type: 'string' },
          nodeId: { type: 'string' },
          parentId: { type: 'string', description: 'New parentId (empty string = root canvas)' },
          order: { type: 'string', enum: ['front', 'back', 'forward', 'backward'] },
          index: { type: 'number', description: 'Explicit array index in page.nodes' },
      },
      required: ['nodeId'],
      run: async (args) => {
        const proj = resolveProject(bio, typeof args.projectId === 'string' ? args.projectId : undefined)
        const page = proj ? resolvePage(proj, typeof args.pageId === 'string' ? args.pageId : undefined) : null
        if (!proj || !page) return json({ ok: false, error: 'Project or page not found.' })
        const nodeId = String(args.nodeId)
        const idx = page.nodes.findIndex((n) => n.id === nodeId)
        if (idx < 0) return json({ ok: false, error: 'Node not found.' })
        const list = [...page.nodes]
        let [item] = list.splice(idx, 1)
        if (args.parentId !== undefined) {
          const nextParent = args.parentId ? String(args.parentId) : null
          if (nextParent) {
            const parentNode = page.nodes.find((p) => p.id === nextParent)
            if (!parentNode || !CONTAINER_TYPES.has(parentNode.type)) {
              return json({ ok: false, error: `Invalid parentId (must be an existing frame, group, or section): ${nextParent}` })
            }
            if (hasParentCycle(page.nodes, nodeId, nextParent)) {
              return json({ ok: false, error: `Cannot reparent ${nodeId} into itself or a descendant.` })
            }
          }
          item = { ...item, parentId: nextParent }
        }
        let nextIdx = idx
        if (typeof args.index === 'number') nextIdx = Math.max(0, Math.min(list.length, Math.floor(args.index)))
        else if (args.order === 'front') nextIdx = list.length
        else if (args.order === 'back') nextIdx = 0
        else if (args.order === 'forward') nextIdx = Math.min(list.length, idx + 1)
        else if (args.order === 'backward') nextIdx = Math.max(0, idx - 1)
        list.splice(nextIdx, 0, item)
        const pages = proj.pages.map((p) => (p.id === page.id ? { ...p, nodes: list } : p))
        commitProject(bio, { ...proj, pages })
        return json({ ok: true, nodeId, index: nextIdx, parentId: item.parentId })
      },
    },

    {
      name: 'bio_group_ungroup',
      description: 'Group multiple nodes into a new group/frame or ungroup an existing group.',
      input: {
          projectId: { type: 'string' },
          pageId: { type: 'string' },
          action: { type: 'string', enum: ['group', 'ungroup'] },
          nodeIds: { type: 'array', items: { type: 'string' }, description: 'Node IDs to group (for group) or group ID (for ungroup)' },
          name: { type: 'string', description: 'Optional group name' },
      },
      required: ['action', 'nodeIds'],
      run: async (args) => {
        const proj = resolveProject(bio, typeof args.projectId === 'string' ? args.projectId : undefined)
        const page = proj ? resolvePage(proj, typeof args.pageId === 'string' ? args.pageId : undefined) : null
        if (!proj || !page) return json({ ok: false, error: 'Project or page not found.' })
        const ids = (Array.isArray(args.nodeIds) ? args.nodeIds : []).map(String)
        if (args.action === 'group') {
          const targets = page.nodes.filter((n) => ids.includes(n.id))
          if (targets.length < 1) return json({ ok: false, error: 'No matching nodes to group.' })
          const sharedParent = targets[0].parentId
          if (targets.some((n) => n.parentId !== sharedParent)) {
            return json({ ok: false, error: 'All nodes being grouped must share the same parentId.' })
          }
          const minX = Math.min(...targets.map((n) => n.x))
          const minY = Math.min(...targets.map((n) => n.y))
          const maxX = Math.max(...targets.map((n) => n.x + n.w))
          const maxY = Math.max(...targets.map((n) => n.y + n.h))
          const grpId = uid('grp')
          const grp = defaultNodeFromInput(
            {
              id: grpId,
              type: 'group',
              name: String(args.name || 'Group'),
              parentId: sharedParent,
              x: minX,
              y: minY,
              w: Math.max(1, maxX - minX),
              h: Math.max(1, maxY - minY),
            },
            sharedParent,
          )
          const firstIdx = page.nodes.findIndex((n) => ids.includes(n.id))
          const remapped = page.nodes.map((n) => (ids.includes(n.id) ? { ...n, parentId: grpId, x: n.x - minX, y: n.y - minY } : n))
          const nextNodes = [
            ...remapped.slice(0, firstIdx),
            grp,
            ...remapped.slice(firstIdx),
          ]
          commitProject(bio, { ...proj, pages: proj.pages.map((p) => (p.id === page.id ? { ...p, nodes: nextNodes } : p)) })
          return json({ ok: true, groupId: grpId })
        } else {
          const gid = ids[0]
          const grp = page.nodes.find((n) => n.id === gid)
          if (!grp) return json({ ok: false, error: 'Group not found.' })
          if (!CONTAINER_TYPES.has(grp.type)) {
            return json({ ok: false, error: `Cannot ungroup node of type "${grp.type}" (must be group, frame, or section).` })
          }
          const nextNodes = page.nodes
            .filter((n) => n.id !== gid)
            .map((n) => (n.parentId === gid ? { ...n, parentId: grp.parentId, x: n.x + grp.x, y: n.y + grp.y } : n))
          commitProject(bio, { ...proj, pages: proj.pages.map((p) => (p.id === page.id ? { ...p, nodes: nextNodes } : p)) })
          return json({ ok: true, ungroupedId: gid })
        }
      },
    },

    {
      name: 'bio_align_distribute',
      description: 'Align or evenly distribute a set of BioNodes.',
      input: {
          projectId: { type: 'string' },
          pageId: { type: 'string' },
          nodeIds: { type: 'array', items: { type: 'string' } },
          mode: { type: 'string', enum: ['left', 'center-h', 'right', 'top', 'center-v', 'bottom', 'distribute-h', 'distribute-v'] },
      },
      required: ['nodeIds', 'mode'],
      run: async (args) => {
        const proj = resolveProject(bio, typeof args.projectId === 'string' ? args.projectId : undefined)
        const page = proj ? resolvePage(proj, typeof args.pageId === 'string' ? args.pageId : undefined) : null
        if (!proj || !page) return json({ ok: false, error: 'Project or page not found.' })
        const ids = new Set((Array.isArray(args.nodeIds) ? args.nodeIds : []).map(String))
        const targets = page.nodes.filter((n) => ids.has(n.id))
        if (targets.length < 2) return json({ ok: false, error: 'Need at least 2 nodes.' })
        const mode = String(args.mode)
        const minX = Math.min(...targets.map((n) => n.x))
        const maxX = Math.max(...targets.map((n) => n.x + n.w))
        const minY = Math.min(...targets.map((n) => n.y))
        const maxY = Math.max(...targets.map((n) => n.y + n.h))
        const cx = (minX + maxX) / 2
        const cy = (minY + maxY) / 2
        const posPatch = new Map<string, { x?: number; y?: number }>()

        if (mode === 'distribute-h' && targets.length >= 3) {
          const sorted = [...targets].sort((a, b) => a.x - b.x)
          const totalW = sorted.reduce((s, n) => s + n.w, 0)
          const gap = (maxX - minX - totalW) / (sorted.length - 1)
          let cur = minX
          for (const n of sorted) {
            posPatch.set(n.id, { x: Math.round(cur) })
            cur += n.w + gap
          }
        } else if (mode === 'distribute-v' && targets.length >= 3) {
          const sorted = [...targets].sort((a, b) => a.y - b.y)
          const totalH = sorted.reduce((s, n) => s + n.h, 0)
          const gap = (maxY - minY - totalH) / (sorted.length - 1)
          let cur = minY
          for (const n of sorted) {
            posPatch.set(n.id, { y: Math.round(cur) })
            cur += n.h + gap
          }
        } else {
          for (const n of targets) {
            if (mode === 'left') posPatch.set(n.id, { x: minX })
            else if (mode === 'center-h') posPatch.set(n.id, { x: Math.round(cx - n.w / 2) })
            else if (mode === 'right') posPatch.set(n.id, { x: maxX - n.w })
            else if (mode === 'top') posPatch.set(n.id, { y: minY })
            else if (mode === 'center-v') posPatch.set(n.id, { y: Math.round(cy - n.h / 2) })
            else if (mode === 'bottom') posPatch.set(n.id, { y: maxY - n.h })
          }
        }

        const nextNodes = page.nodes.map((n) => {
          const p = posPatch.get(n.id)
          return p ? { ...n, ...p } : n
        })
        commitProject(bio, { ...proj, pages: proj.pages.map((p) => (p.id === page.id ? { ...p, nodes: nextNodes } : p)) })
        return json({ ok: true, aligned: targets.length, mode })
      },
    },

    {
      name: 'bio_add_image',
      description: 'Import an image (from local filePath, remote url, or base64) into bio-asset:// storage and either create an image BioNode or set it as an image fill on an existing node.',
      input: {
          projectId: { type: 'string' },
          pageId: { type: 'string' },
          filePath: { type: 'string', description: 'Local file path (e.g. a Loregate Watch captured frame)' },
          url: { type: 'string', description: 'Remote image URL to download' },
          base64: { type: 'string', description: 'Base64 image data' },
          name: { type: 'string' },
          targetNodeId: { type: 'string', description: 'If set, applies image as imageSrc/image fill on this existing node instead of creating a new node' },
          parentId: { type: 'string' },
          x: { type: 'number' },
          y: { type: 'number' },
          w: { type: 'number' },
          h: { type: 'number' },
          radius: { type: 'number' },
          imageFit: { type: 'string', enum: ['cover', 'contain', 'fill', 'tile'] },
      },
      run: async (args) => {
        const proj = resolveProject(bio, typeof args.projectId === 'string' ? args.projectId : undefined)
        const page = proj ? resolvePage(proj, typeof args.pageId === 'string' ? args.pageId : undefined) : null
        if (!proj || !page) return json({ ok: false, error: 'Project or page not found.' })

        let assetUrl = ''
        let assetName = String(args.name || 'Image')
        if (typeof args.filePath === 'string' && args.filePath.trim()) {
          const rawPath = args.filePath.trim()
          const fp = isAbsolute(rawPath) ? resolve(rawPath) : resolve(h.workspace, rawPath)
          if (!isInsideWorkspace(fp, h.workspace)) {
            return json({ ok: false, error: 'filePath must be inside the active workspace.' })
          }
          if (!existsSync(fp)) return json({ ok: false, error: `File not found: ${fp}` })
          const ext = extname(fp).toLowerCase()
          if (!BIO_ALLOWED_IMAGE_EXTS.has(ext)) {
            return json({ ok: false, error: `Unsupported image extension: ${ext || 'none'}` })
          }
          const st = statSync(fp)
          if (!st.isFile()) return json({ ok: false, error: 'filePath must point to a regular file.' })
          if (st.size > BIO_MAX_IMAGE_BYTES) return json({ ok: false, error: 'Image exceeds 20 MB limit.' })
          const saved = bio.saveAsset({ filePath: fp, name: basename(fp) })
          if (!saved.ok || !saved.url) return json({ ok: false, error: saved.error || 'Failed to save asset.' })
          assetUrl = saved.url
          assetName = args.name ? String(args.name) : (saved.name || 'Image')
        } else if (typeof args.url === 'string' && /^https?:\/\//i.test(args.url.trim())) {
          const resp = await fetch(args.url.trim(), { signal: AbortSignal.timeout(15_000) })
          if (!resp.ok) return json({ ok: false, error: `Failed to download image: HTTP ${resp.status}` })
          const mime = resp.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() || ''
          if (!mime.startsWith('image/')) {
            return json({ ok: false, error: `URL did not return an image (got ${mime || 'unknown'}).` })
          }
          const contentLen = Number(resp.headers.get('content-length') || 0)
          if (contentLen > BIO_MAX_IMAGE_BYTES) {
            return json({ ok: false, error: 'Remote image exceeds 20 MB limit.' })
          }
          const buf = Buffer.from(await resp.arrayBuffer())
          if (buf.length === 0) return json({ ok: false, error: 'Remote image was empty.' })
          if (buf.length > BIO_MAX_IMAGE_BYTES) return json({ ok: false, error: 'Remote image exceeds 20 MB limit.' })
          const saved = bio.saveAsset({ base64: buf.toString('base64'), mime, name: assetName })
          if (!saved.ok || !saved.url) return json({ ok: false, error: saved.error || 'Failed to save downloaded asset.' })
          assetUrl = saved.url
        } else if (typeof args.base64 === 'string' && args.base64.trim()) {
          const saved = bio.saveAsset({ base64: args.base64.trim(), name: assetName })
          if (!saved.ok || !saved.url) return json({ ok: false, error: saved.error || 'Failed to save base64 asset.' })
          assetUrl = saved.url
        } else {
          return json({ ok: false, error: 'Provide filePath, url, or base64.' })
        }

        const fit = (typeof args.imageFit === 'string' ? args.imageFit : 'cover') as 'cover' | 'contain' | 'fill' | 'tile'
        if (typeof args.targetNodeId === 'string' && args.targetNodeId.trim()) {
          const tid = args.targetNodeId.trim()
          const nextNodes = page.nodes.map((n) =>
            n.id === tid ? { ...n, imageSrc: assetUrl, imageFit: fit } : n,
          )
          commitProject(bio, { ...proj, pages: proj.pages.map((p) => (p.id === page.id ? { ...p, nodes: nextNodes } : p)) })
          return json({ ok: true, nodeId: tid, assetUrl })
        }

        const node = defaultNodeFromInput(
          {
            type: 'image',
            name: assetName,
            parentId: typeof args.parentId === 'string' && args.parentId.trim() ? args.parentId.trim() : null,
            x: Number(args.x ?? 100) || 0,
            y: Number(args.y ?? 100) || 0,
            w: Number(args.w ?? 320) || 320,
            h: Number(args.h ?? 320) || 320,
            radius: Number(args.radius ?? 8) || 0,
            imageSrc: assetUrl,
            imageFit: fit,
          },
          null,
        )
        commitProject(bio, { ...proj, pages: proj.pages.map((p) => (p.id === page.id ? { ...p, nodes: [...p.nodes, node] } : p)) })
        return json({ ok: true, node: summarizeNode(node), assetUrl })
      },
    },

    {
      name: 'bio_import_svg',
      description: 'Import raw <svg>...</svg> markup or a local .svg file path into the live Bio Studio, decomposing it into individually editable frames, vectors, gradients, and text layers.',
      input: {
          projectId: { type: 'string' },
          svgText: { type: 'string', description: 'Raw SVG markup' },
          filePath: { type: 'string', description: 'Local .svg file path' },
          name: { type: 'string' },
      },
      run: async (args) => {
        let svgText = typeof args.svgText === 'string' ? args.svgText.trim() : ''
        let name = typeof args.name === 'string' && args.name.trim() ? args.name.trim() : 'Imported SVG'
        if (!svgText && typeof args.filePath === 'string' && args.filePath.trim()) {
          const rawPath = args.filePath.trim()
          const fp = isAbsolute(rawPath) ? resolve(rawPath) : resolve(h.workspace, rawPath)
          if (!isInsideWorkspace(fp, h.workspace)) {
            return json({ ok: false, error: 'SVG filePath must be inside the active workspace.' })
          }
          if (!existsSync(fp)) return json({ ok: false, error: `SVG file not found: ${fp}` })
          if (extname(fp).toLowerCase() !== '.svg') {
            return json({ ok: false, error: 'Only .svg files are supported by bio_import_svg.' })
          }
          const st = statSync(fp)
          if (!st.isFile()) return json({ ok: false, error: 'SVG path must point to a regular file.' })
          if (st.size > BIO_MAX_SVG_BYTES) return json({ ok: false, error: 'SVG file exceeds 5 MB limit.' })
          svgText = readFileSync(fp, 'utf8')
          if (!args.name) name = basename(fp, extname(fp))
        }
        if (!svgText) return json({ ok: false, error: 'Provide svgText or filePath.' })
        h.emitTab('bio-editor')
        const res = await bio.runCommand('import_svg', {
          projectId: typeof args.projectId === 'string' ? args.projectId : undefined,
          svgText,
          name,
        })
        return json(res)
      },
    },

    {
      name: 'bio_get_selection',
      description: 'Read the currently open project, active page, and selected node IDs in the live Bio Studio.',
      input: {},
      run: async () => {
        const res = await bio.runCommand('get_selection', {})
        return json(res)
      },
    },

    {
      name: 'bio_render_preview',
      description:
        'Render the active Bio Studio page or a specific frameId to a PNG image and save it under <workspace>/bio-previews/ so you can visually inspect layout, typography, spacing, and contrast.',
      input: {
          projectId: { type: 'string' },
          frameId: { type: 'string', description: 'Optional specific frame/node ID to render (defaults to first top-level frame or full page)' },
          scale: { type: 'number', description: 'Pixel scale (1 or 2, default 1)' },
      },
      run: async (args) => {
        h.emitTab('bio-editor')
        const res = await bio.runCommand('render_preview', {
          projectId: typeof args.projectId === 'string' ? args.projectId : undefined,
          frameId: typeof args.frameId === 'string' ? args.frameId : undefined,
          scale: Number(args.scale ?? 1) || 1,
        })
        if (!res.ok || typeof res.dataUrl !== 'string') return json(res)
        const b64 = res.dataUrl.includes(',') ? res.dataUrl.slice(res.dataUrl.indexOf(',') + 1) : res.dataUrl
        const dir = join(h.workspace, 'bio-previews')
        mkdirSync(dir, { recursive: true })
        const file = join(dir, `bio-${Date.now()}.png`)
        writeFileSync(file, Buffer.from(b64, 'base64'))
        return {
          text: json({
            ok: true,
            filePath: file,
            width: res.width,
            height: res.height,
            note: 'Preview PNG rendered and attached. Inspect layout/typography/contrast and refine with bio_update_nodes if needed.',
          }),
          images: [{ data: b64, mime: 'image/png' }],
        }
      },
    },

    {
      name: 'bio_list_janitor_media',
      description:
        'List folders and uploaded media files in the user’s JanitorAI Media Library (ella.janitorai.com/media-approved/...). Use this to inspect existing media folders before organizing or uploading bio graphics.',
      input: {
          folderId: { type: 'string', description: 'Optional JanitorAI media folder ID to list files inside (omit for root)' },
      },
      run: async (args) => {
        const folderId = typeof args.folderId === 'string' && args.folderId.trim() ? args.folderId.trim() : null
        const res = await bio.listJanitorMedia(folderId)
        return json(res)
      },
    },

    {
      name: 'bio_create_janitor_media_folder',
      description:
        'Create a new folder (or nested subfolder) in the user’s JanitorAI Media Library so exported bio banners/dividers can be neatly organized.',
      input: {
          name: { type: 'string', description: 'Folder name to create in JanitorAI Media Library' },
          parentId: { type: 'string', description: 'Optional parent folder ID for nested folders' },
      },
      required: ['name'],
      run: async (args) => {
        const name = String(args.name || '').trim()
        if (!name) return json({ ok: false, error: 'Folder name is required.' })
        const parentId = typeof args.parentId === 'string' && args.parentId.trim() ? args.parentId.trim() : null
        const res = await bio.createJanitorMediaFolder(name, parentId)
        return json(res)
      },
    },

    {
      name: 'bio_export_and_apply',
      description:
        'Export a Bio Studio frame/page as WebP, PNG, or SVG to disk, OR upload directly to the user’s JanitorAI Media Library (ella.janitorai.com/media-approved/..., optionally into a folderId) and apply it to the Create Character draft (bio_append, bio_replace, upload_only) or upload as bot avatar. All JanitorAI uploads ALWAYS encode and upload as WebP (image/webp) for optimal size & compatibility. Never silently falls back on upload errors—returns the exact upstream error step and HTTP status.',
      input: {
          projectId: { type: 'string' },
          frameId: { type: 'string' },
          format: { type: 'string', enum: ['webp', 'png', 'svg'], description: 'Export format (default webp; JanitorAI uploads always use webp)' },
          scale: { type: 'number', description: 'Raster scale multiplier (1, 2, or 3; default 2)' },
          filename: { type: 'string' },
          folderId: { type: 'string', description: 'Optional JanitorAI Media Library folder ID for bio_append / bio_replace / upload_only' },
          applyToDraft: {
            type: 'string',
            enum: ['none', 'upload_only', 'bio_append', 'bio_replace', 'avatar'],
            description: 'upload_only/bio_append/bio_replace uploads strictly to JanitorAI Media Library as WebP; avatar uploads to bot avatar endpoint as WebP',
          },
      },
      run: async (args) => {
        h.emitTab('bio-editor')
        const applyMode = String(args.applyToDraft || 'none')
        const isJanitorUpload = applyMode !== 'none'
        const fmt: 'svg' | 'png' | 'webp' =
          !isJanitorUpload && args.format === 'svg'
            ? 'svg'
            : !isJanitorUpload && args.format === 'png'
              ? 'png'
              : 'webp'
        const name = String(args.filename || 'bio-export')
          .replace(/\.(png|webp|svg|jpe?g)$/i, '')
          .replace(/[^a-zA-Z0-9._-]+/g, '-')
        const dir = join(h.workspace, 'bio-exports')
        mkdirSync(dir, { recursive: true })

        if (fmt === 'svg') {
          const res = await bio.runCommand('export_svg', {
            projectId: typeof args.projectId === 'string' ? args.projectId : undefined,
            frameId: typeof args.frameId === 'string' ? args.frameId : undefined,
          })
          if (!res.ok || typeof res.svg !== 'string') return json(res)
          const outPath = join(dir, `${name}.svg`)
          writeFileSync(outPath, res.svg, 'utf8')
          return json({ ok: true, format: 'svg', filePath: outPath, bytes: res.svg.length })
        }

        const mimeType = fmt === 'webp' ? 'image/webp' : 'image/png'
        const ext = fmt === 'webp' ? 'webp' : 'png'
        const res = await bio.runCommand('render_preview', {
          projectId: typeof args.projectId === 'string' ? args.projectId : undefined,
          frameId: typeof args.frameId === 'string' ? args.frameId : undefined,
          scale: Number(args.scale ?? 2) || 2,
          mimeType,
          quality: 0.92,
        })
        if (!res.ok || typeof res.dataUrl !== 'string') return json(res)
        const b64 = res.dataUrl.includes(',') ? res.dataUrl.slice(res.dataUrl.indexOf(',') + 1) : res.dataUrl
        const outPath = join(dir, `${name}.${ext}`)
        writeFileSync(outPath, Buffer.from(b64, 'base64'))

        if (applyMode === 'none') {
          return json({ ok: true, format: ext, mimeType, filePath: outPath, width: res.width, height: res.height })
        }

        if (applyMode === 'avatar') {
          const uploaded = await h.uploadBotImage({ base64: b64, filename: `${name}.webp`, mimeType: 'image/webp' })
          if (!uploaded.ok) {
            return json({ ok: false, filePath: outPath, step: 'avatar_upload', error: uploaded.error || 'Bot avatar upload failed.' })
          }
          const imgUrl = uploaded.avatarUrl || uploaded.url || ''
          const draft = h.getDraft()
          if (draft && imgUrl) {
            const next = h.saveDraft({ ...draft, avatar: uploaded.filename || draft.avatar, avatarUrl: imgUrl })
            h.emitDraft(next)
          }
          return json({ ok: true, format: 'webp', mimeType: 'image/webp', filePath: outPath, uploadedUrl: imgUrl, appliedToDraft: applyMode })
        }

        // Strict JanitorAI Media Library upload as WebP (ella.janitorai.com/media-approved/...) — NO silent fallback
        const folderId = typeof args.folderId === 'string' && args.folderId.trim() ? args.folderId.trim() : null
        const mediaUpload = await bio.uploadMediaFile({
          base64: b64,
          filename: `${name}.webp`,
          mimeType: 'image/webp',
          folderId,
        })
        if (!mediaUpload.ok || !mediaUpload.mediaUrl) {
          return json({
            ok: false,
            filePath: outPath,
            step: mediaUpload.step || 'media_upload',
            status: mediaUpload.status,
            error: mediaUpload.error || (mediaUpload.queued
              ? `Image uploaded (id=${mediaUpload.mediaId}) and is still queued on JanitorAI. Retry reading Media Library shortly.`
              : 'JanitorAI Media Library upload failed.'),
          })
        }

        const imgUrl = mediaUpload.mediaUrl
        if (!/^https:\/\//i.test(imgUrl)) {
          return json({ ok: false, filePath: outPath, step: 'media_url_check', error: `Refusing non-HTTPS media URL: ${imgUrl}` })
        }
        const safeUrl = escapeHtmlAttr(imgUrl)
        const safeAlt = escapeHtmlAttr(name)
        const draft = h.getDraft()
        if (draft && (applyMode === 'bio_replace' || applyMode === 'bio_append')) {
          if (applyMode === 'bio_replace') {
            const html = `<p style="text-align:center;"><img src="${safeUrl}" alt="${safeAlt}" style="max-width:100%;border-radius:10px;" /></p>`
            const next = h.saveDraft({ ...draft, description: html })
            h.emitDraft(next)
          } else if (applyMode === 'bio_append') {
            const html = `\n<p style="text-align:center;"><img src="${safeUrl}" alt="${safeAlt}" style="max-width:100%;border-radius:10px;" /></p>`
            const next = h.saveDraft({ ...draft, description: `${draft.description || ''}${html}` })
            h.emitDraft(next)
          }
        }
        return json({
          ok: true,
          format: 'webp',
          mimeType: 'image/webp',
          filePath: outPath,
          mediaId: mediaUpload.mediaId,
          uploadedUrl: imgUrl,
          folderId,
          appliedToDraft: applyMode,
        })
      },
    },
  ]
}
