import type { BioNode, BioPage, OrbitBioProject } from '../../../../shared/orbit'

export function bioUid(prefix = 'n'): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`
}

export function createBlankBioProject(name = 'Untitled'): OrbitBioProject {
  const pageId = bioUid('page')
  const now = Date.now()
  return {
    id: bioUid('bio'),
    name,
    category: 'Drafts',
    activePageId: pageId,
    pages: [
      {
        id: pageId,
        name: 'Page 1',
        bg: '#000000',
        bgOpacity: 100,
        nodes: [],
      },
    ],
    variables: [
      { id: bioUid('var'), name: 'Accent', kind: 'color', value: '#0D99FF' },
      { id: bioUid('var'), name: 'Surface', kind: 'color', value: '#141416' },
      { id: bioUid('var'), name: 'Text Primary', kind: 'color', value: '#F4F4F5' },
      { id: bioUid('var'), name: 'Card Radius', kind: 'number', value: '14' },
    ],
    createdAt: now,
    updatedAt: now,
  }
}

export interface BioTemplatePreset {
  id: string
  name: string
  description: string
  category: 'Character Bios' | 'Banners' | 'Series' | 'Minimal'
  sizeLabel: string
  accent: string
  previewBg: string
  build: () => OrbitBioProject
}

function makeNode(partial: Partial<BioNode> & Pick<BioNode, 'type' | 'name' | 'x' | 'y' | 'w' | 'h'>): BioNode {
  return {
    id: bioUid(partial.type),
    parentId: null,
    rotation: 0,
    opacity: 100,
    radius: partial.type === 'ellipse' ? 999 : 0,
    visible: true,
    locked: false,
    clipContent: partial.type === 'frame',
    showGrid: false,
    gridSize: 10,
    fill: partial.type === 'text' ? '#F4F4F5' : partial.type === 'frame' ? '#111113' : '#26262B',
    fillEnabled: partial.type !== 'line',
    fillOpacity: 100,
    stroke: '#3F3F46',
    strokeEnabled: partial.type === 'line',
    strokeWidth: 1,
    ...partial,
  }
}

export const BIO_TEMPLATE_PRESETS: BioTemplatePreset[] = [
  {
    id: 'romcom-bio',
    name: 'Rom-Com Character Bio',
    description: 'Editorial character header, synopsis card, vibe tags, and scenario divider.',
    category: 'Character Bios',
    sizeLabel: 'Bio · 680 × 760',
    accent: '#F472B6',
    previewBg: 'linear-gradient(135deg, #1b1118 0%, #0d0d10 100%)',
    build: () => {
      const proj = createBlankBioProject('Rom-Com Character Bio')
      const frame = makeNode({
        type: 'frame',
        name: 'Bio Canvas',
        x: 160,
        y: 80,
        w: 680,
        h: 760,
        radius: 16,
        fill: '#0E0D11',
        stroke: '#27242E',
        strokeEnabled: true,
        strokeWidth: 1,
      })
      const nodes: BioNode[] = [
        frame,
        makeNode({
          type: 'rect',
          name: 'Hero Banner',
          parentId: frame.id,
          x: 24,
          y: 24,
          w: 632,
          h: 210,
          radius: 14,
          fill: '#1D1420',
          stroke: '#F472B6',
          strokeEnabled: true,
          strokeWidth: 1,
        }),
        makeNode({
          type: 'text',
          name: 'Series Kicker',
          parentId: frame.id,
          x: 48,
          y: 52,
          w: 360,
          h: 22,
          text: 'ROM-COM SERIES · CHAPTER 01',
          fill: '#F472B6',
          fontFamily: 'JetBrains Mono, monospace',
          fontSize: 11,
          fontWeight: 600,
          letterSpacing: 2,
        }),
        makeNode({
          type: 'text',
          name: 'Character Title',
          parentId: frame.id,
          x: 48,
          y: 82,
          w: 580,
          h: 56,
          text: 'Are You Ready, Sensei?',
          fill: '#FAFAFA',
          fontFamily: 'Georgia, serif',
          fontSize: 38,
          fontWeight: 600,
        }),
        makeNode({
          type: 'text',
          name: 'Subtitle Quote',
          parentId: frame.id,
          x: 48,
          y: 146,
          w: 560,
          h: 48,
          text: '“Five impossible schedules, one quiet rooftop, and zero chance of passing without you.”',
          fill: '#C4B5C9',
          fontFamily: 'Inter, sans-serif',
          fontSize: 14,
          fontWeight: 400,
          lineHeight: 1.5,
        }),
        makeNode({
          type: 'rect',
          name: 'Tag Pill 1',
          parentId: frame.id,
          x: 24,
          y: 254,
          w: 112,
          h: 30,
          radius: 99,
          fill: '#1E1622',
          stroke: '#3B2840',
          strokeEnabled: true,
        }),
        makeNode({
          type: 'text',
          name: 'Tag Text 1',
          parentId: frame.id,
          x: 24,
          y: 261,
          w: 112,
          h: 18,
          text: 'SLOWBURN',
          fill: '#F9A8D4',
          fontFamily: 'JetBrains Mono, monospace',
          fontSize: 10,
          fontWeight: 600,
          textAlign: 'center',
        }),
        makeNode({
          type: 'rect',
          name: 'Tag Pill 2',
          parentId: frame.id,
          x: 148,
          y: 254,
          w: 104,
          h: 30,
          radius: 99,
          fill: '#1E1622',
          stroke: '#3B2840',
          strokeEnabled: true,
        }),
        makeNode({
          type: 'text',
          name: 'Tag Text 2',
          parentId: frame.id,
          x: 148,
          y: 261,
          w: 104,
          h: 18,
          text: 'ANYPOV',
          fill: '#E4E4E7',
          fontFamily: 'JetBrains Mono, monospace',
          fontSize: 10,
          fontWeight: 600,
          textAlign: 'center',
        }),
        makeNode({
          type: 'rect',
          name: 'Synopsis Panel',
          parentId: frame.id,
          x: 24,
          y: 306,
          w: 632,
          h: 220,
          radius: 14,
          fill: '#141318',
          stroke: '#25232D',
          strokeEnabled: true,
        }),
        makeNode({
          type: 'text',
          name: 'Synopsis Heading',
          parentId: frame.id,
          x: 48,
          y: 330,
          w: 240,
          h: 22,
          text: 'CREATOR NOTES & PREMISE',
          fill: '#A1A1AA',
          fontFamily: 'JetBrains Mono, monospace',
          fontSize: 11,
          fontWeight: 600,
          letterSpacing: 1.5,
        }),
        makeNode({
          type: 'text',
          name: 'Synopsis Body',
          parentId: frame.id,
          x: 48,
          y: 364,
          w: 584,
          h: 140,
          text: 'Write your character premise, dynamic overview, and recommended proxy settings here. Double-click any text block on the canvas to edit live.',
          fill: '#E4E4E7',
          fontFamily: 'Inter, sans-serif',
          fontSize: 14,
          lineHeight: 1.65,
        }),
        makeNode({
          type: 'rect',
          name: 'Greetings Card',
          parentId: frame.id,
          x: 24,
          y: 546,
          w: 632,
          h: 188,
          radius: 14,
          fill: '#141318',
          stroke: '#25232D',
          strokeEnabled: true,
        }),
        makeNode({
          type: 'text',
          name: 'Greetings Heading',
          parentId: frame.id,
          x: 48,
          y: 570,
          w: 300,
          h: 22,
          text: 'ALTERNATE GREETINGS',
          fill: '#F472B6',
          fontFamily: 'JetBrains Mono, monospace',
          fontSize: 11,
          fontWeight: 600,
          letterSpacing: 1.5,
        }),
        makeNode({
          type: 'text',
          name: 'Greetings List',
          parentId: frame.id,
          x: 48,
          y: 604,
          w: 584,
          h: 110,
          text: '01 · Study Session on the Roof\n02 · Late-Night Convenience Store Run\n03 · Festival Fireworks Interlude',
          fill: '#D4D4D8',
          fontFamily: 'Inter, sans-serif',
          fontSize: 13.5,
          lineHeight: 1.85,
        }),
      ]
      proj.pages[0].nodes = nodes
      proj.category = 'Character Bios'
      return proj
    },
  },
  {
    id: 'dark-dossier',
    name: 'Dark Fantasy Dossier',
    description: 'High-contrast lore dossier with crimson accent bar, stats grid, and warnings.',
    category: 'Character Bios',
    sizeLabel: 'Bio · 680 × 700',
    accent: '#EF4444',
    previewBg: 'linear-gradient(135deg, #1a0d0f 0%, #09090b 100%)',
    build: () => {
      const proj = createBlankBioProject('Dark Fantasy Dossier')
      const frame = makeNode({
        type: 'frame',
        name: 'Dossier Frame',
        x: 160,
        y: 80,
        w: 680,
        h: 700,
        radius: 14,
        fill: '#0A0A0C',
        stroke: '#27272A',
        strokeEnabled: true,
      })
      proj.pages[0].nodes = [
        frame,
        makeNode({
          type: 'rect',
          name: 'Accent Bar',
          parentId: frame.id,
          x: 28,
          y: 32,
          w: 4,
          h: 96,
          radius: 2,
          fill: '#EF4444',
        }),
        makeNode({
          type: 'text',
          name: 'Archive Code',
          parentId: frame.id,
          x: 48,
          y: 34,
          w: 320,
          h: 18,
          text: 'ARCHIVE // CLASSIFIED RECORD',
          fill: '#EF4444',
          fontFamily: 'JetBrains Mono, monospace',
          fontSize: 11,
          fontWeight: 600,
          letterSpacing: 2,
        }),
        makeNode({
          type: 'text',
          name: 'Character Name',
          parentId: frame.id,
          x: 48,
          y: 60,
          w: 580,
          h: 52,
          text: 'Kaelen of the Ash Spire',
          fill: '#FAFAFA',
          fontFamily: 'Georgia, serif',
          fontSize: 36,
          fontWeight: 600,
        }),
        makeNode({
          type: 'rect',
          name: 'Stat Box Left',
          parentId: frame.id,
          x: 28,
          y: 160,
          w: 300,
          h: 120,
          radius: 10,
          fill: '#121216',
          stroke: '#242429',
          strokeEnabled: true,
        }),
        makeNode({
          type: 'text',
          name: 'Stat Left Text',
          parentId: frame.id,
          x: 46,
          y: 182,
          w: 264,
          h: 84,
          text: 'ALLEGIANCE\nOathbreaker Vanguard\n\nSTATUS · Active',
          fill: '#E4E4E7',
          fontFamily: 'JetBrains Mono, monospace',
          fontSize: 12,
          lineHeight: 1.5,
        }),
        makeNode({
          type: 'rect',
          name: 'Stat Box Right',
          parentId: frame.id,
          x: 352,
          y: 160,
          w: 300,
          h: 120,
          radius: 10,
          fill: '#121216',
          stroke: '#242429',
          strokeEnabled: true,
        }),
        makeNode({
          type: 'text',
          name: 'Stat Right Text',
          parentId: frame.id,
          x: 370,
          y: 182,
          w: 264,
          h: 84,
          text: 'WORLD / ERA\nThird Shattering · 914 AC\n\nPOV · AnyPOV',
          fill: '#E4E4E7',
          fontFamily: 'JetBrains Mono, monospace',
          fontSize: 12,
          lineHeight: 1.5,
        }),
        makeNode({
          type: 'rect',
          name: 'Lore Block',
          parentId: frame.id,
          x: 28,
          y: 304,
          w: 624,
          h: 364,
          radius: 12,
          fill: '#111115',
          stroke: '#222228',
          strokeEnabled: true,
        }),
        makeNode({
          type: 'text',
          name: 'Lore Copy',
          parentId: frame.id,
          x: 52,
          y: 332,
          w: 576,
          h: 300,
          text: 'THE ASH SPIRE BURNED FOR SEVEN NIGHTS.\n\nWhen the bells finally fell silent, only one knight walked back through the obsidian gates. Use this canvas to arrange your lore notes, content warnings, and art credits.',
          fill: '#D4D4D8',
          fontFamily: 'Inter, sans-serif',
          fontSize: 14,
          lineHeight: 1.7,
        }),
      ]
      proj.category = 'Character Bios'
      return proj
    },
  },
  {
    id: 'hero-banner',
    name: 'Hero Bio Banner',
    description: 'Wide 800 × 260 graphic banner ready for 2x Retina PNG export into JanitorAI bios.',
    category: 'Banners',
    sizeLabel: 'Banner · 800 × 260',
    accent: '#38BDF8',
    previewBg: 'linear-gradient(135deg, #0b1926 0%, #090b10 100%)',
    build: () => {
      const proj = createBlankBioProject('Hero Bio Banner')
      const frame = makeNode({
        type: 'frame',
        name: 'Banner 800x260',
        x: 120,
        y: 180,
        w: 800,
        h: 260,
        radius: 16,
        fill: '#0A0F18',
        stroke: '#1E293B',
        strokeEnabled: true,
        showGrid: true,
        gridSize: 20,
      })
      proj.pages[0].nodes = [
        frame,
        makeNode({
          type: 'ellipse',
          name: 'Ambient Glow',
          parentId: frame.id,
          x: 540,
          y: -40,
          w: 320,
          h: 320,
          fill: '#38BDF8',
          fillOpacity: 16,
        }),
        makeNode({
          type: 'text',
          name: 'Banner Kicker',
          parentId: frame.id,
          x: 48,
          y: 62,
          w: 400,
          h: 20,
          text: 'CREATOR SPOTLIGHT · SINGULARITY STUDIO',
          fill: '#38BDF8',
          fontFamily: 'JetBrains Mono, monospace',
          fontSize: 11,
          fontWeight: 600,
          letterSpacing: 2,
        }),
        makeNode({
          type: 'text',
          name: 'Banner Title',
          parentId: frame.id,
          x: 48,
          y: 94,
          w: 640,
          h: 64,
          text: 'Midnight Sonata',
          fill: '#F8FAFC',
          fontFamily: 'Georgia, serif',
          fontSize: 48,
          fontWeight: 600,
        }),
        makeNode({
          type: 'text',
          name: 'Banner Sub',
          parentId: frame.id,
          x: 48,
          y: 170,
          w: 580,
          h: 36,
          text: 'Drop your character art here, adjust typography, and click Export PNG (2x).',
          fill: '#94A3B8',
          fontFamily: 'Inter, sans-serif',
          fontSize: 14,
        }),
      ]
      proj.category = 'Banners'
      return proj
    },
  },
  {
    id: 'series-hub',
    name: 'Series / Cast Hub',
    description: 'Multi-character showcase grid for series bios and creator profile cards.',
    category: 'Series',
    sizeLabel: 'Series · 720 × 560',
    accent: '#A78BFA',
    previewBg: 'linear-gradient(135deg, #171226 0%, #0b0a0f 100%)',
    build: () => {
      const proj = createBlankBioProject('Series Cast Hub')
      const frame = makeNode({
        type: 'frame',
        name: 'Series Cast Frame',
        x: 140,
        y: 100,
        w: 720,
        h: 560,
        radius: 16,
        fill: '#0D0C12',
        stroke: '#262335',
        strokeEnabled: true,
      })
      proj.pages[0].nodes = [
        frame,
        makeNode({
          type: 'text',
          name: 'Series Title',
          parentId: frame.id,
          x: 32,
          y: 30,
          w: 656,
          h: 44,
          text: 'The Velvet Nocturne · Cast Index',
          fill: '#FAFAFA',
          fontFamily: 'Georgia, serif',
          fontSize: 30,
          fontWeight: 600,
          textAlign: 'center',
        }),
        makeNode({
          type: 'rect',
          name: 'Slot 1',
          parentId: frame.id,
          x: 32,
          y: 102,
          w: 204,
          h: 280,
          radius: 12,
          fill: '#161421',
          stroke: '#2E2A42',
          strokeEnabled: true,
        }),
        makeNode({
          type: 'text',
          name: 'Slot 1 Label',
          parentId: frame.id,
          x: 44,
          y: 332,
          w: 180,
          h: 36,
          text: '01 · Character One',
          fill: '#E4E4E7',
          fontFamily: 'Inter, sans-serif',
          fontSize: 13,
          fontWeight: 600,
          textAlign: 'center',
        }),
        makeNode({
          type: 'rect',
          name: 'Slot 2',
          parentId: frame.id,
          x: 258,
          y: 102,
          w: 204,
          h: 280,
          radius: 12,
          fill: '#161421',
          stroke: '#A78BFA',
          strokeEnabled: true,
        }),
        makeNode({
          type: 'text',
          name: 'Slot 2 Label',
          parentId: frame.id,
          x: 270,
          y: 332,
          w: 180,
          h: 36,
          text: '02 · Character Two',
          fill: '#DDD6FE',
          fontFamily: 'Inter, sans-serif',
          fontSize: 13,
          fontWeight: 600,
          textAlign: 'center',
        }),
        makeNode({
          type: 'rect',
          name: 'Slot 3',
          parentId: frame.id,
          x: 484,
          y: 102,
          w: 204,
          h: 280,
          radius: 12,
          fill: '#161421',
          stroke: '#2E2A42',
          strokeEnabled: true,
        }),
        makeNode({
          type: 'text',
          name: 'Slot 3 Label',
          parentId: frame.id,
          x: 496,
          y: 332,
          w: 180,
          h: 36,
          text: '03 · Character Three',
          fill: '#E4E4E7',
          fontFamily: 'Inter, sans-serif',
          fontSize: 13,
          fontWeight: 600,
          textAlign: 'center',
        }),
        makeNode({
          type: 'rect',
          name: 'Footer Strip',
          parentId: frame.id,
          x: 32,
          y: 412,
          w: 656,
          h: 112,
          radius: 12,
          fill: '#14131C',
          stroke: '#252236',
          strokeEnabled: true,
        }),
        makeNode({
          type: 'text',
          name: 'Footer Text',
          parentId: frame.id,
          x: 56,
          y: 444,
          w: 608,
          h: 52,
          text: 'All bots share one connected lorebook timeline. Recommended temperature: 0.85 · Proxy enabled.',
          fill: '#A1A1AA',
          fontFamily: 'Inter, sans-serif',
          fontSize: 13.5,
          textAlign: 'center',
          lineHeight: 1.5,
        }),
      ]
      proj.category = 'Series'
      return proj
    },
  },
  {
    id: 'minimal-editorial',
    name: 'Minimal Editorial Bio',
    description: 'Clean monochrome typography, hairline rules, and zero visual clutter.',
    category: 'Minimal',
    sizeLabel: 'Minimal · 640 × 480',
    accent: '#E4E4E7',
    previewBg: 'linear-gradient(135deg, #161616 0%, #090909 100%)',
    build: () => {
      const proj = createBlankBioProject('Minimal Editorial Bio')
      const frame = makeNode({
        type: 'frame',
        name: 'Editorial Card',
        x: 180,
        y: 120,
        w: 640,
        h: 480,
        radius: 12,
        fill: '#0A0A0A',
        stroke: '#262626',
        strokeEnabled: true,
      })
      proj.pages[0].nodes = [
        frame,
        makeNode({
          type: 'text',
          name: 'Headline',
          parentId: frame.id,
          x: 44,
          y: 48,
          w: 552,
          h: 48,
          text: 'Character Notes',
          fill: '#FAFAFA',
          fontFamily: 'Georgia, serif',
          fontSize: 34,
          fontWeight: 500,
        }),
        makeNode({
          type: 'line',
          name: 'Divider',
          parentId: frame.id,
          x: 44,
          y: 112,
          w: 552,
          h: 2,
          stroke: '#2A2A2A',
          strokeEnabled: true,
          strokeWidth: 1,
        }),
        makeNode({
          type: 'text',
          name: 'Body Copy',
          parentId: frame.id,
          x: 44,
          y: 140,
          w: 552,
          h: 280,
          text: 'Quiet, grounded prose with generous negative space.\n\nUse this layout for clean creator notes, content advisories, and greeting indexes without heavy gradients.',
          fill: '#A1A1AA',
          fontFamily: 'Inter, sans-serif',
          fontSize: 15,
          lineHeight: 1.75,
        }),
      ]
      proj.category = 'Minimal'
      return proj
    },
  },
]

export interface BioAssetBlock {
  id: string
  name: string
  subtitle: string
  build: (parentId: string | null, x: number, y: number) => BioNode[]
}

export const BIO_ASSET_BLOCKS: BioAssetBlock[] = [
  {
    id: 'asset-banner',
    name: 'Hero Header Banner',
    subtitle: '600 × 160 · Title + accent frame',
    build: (parentId, x, y) => [
      makeNode({ type: 'rect', name: 'Hero Banner', parentId, x, y, w: 600, h: 160, radius: 14, fill: '#16161C', stroke: '#3F3F46', strokeEnabled: true }),
      makeNode({ type: 'text', name: 'Banner Title', parentId, x: x + 28, y: y + 48, w: 544, h: 48, text: 'Character Title', fill: '#FAFAFA', fontFamily: 'Georgia, serif', fontSize: 32, fontWeight: 600 }),
      makeNode({ type: 'text', name: 'Banner Subtitle', parentId, x: x + 28, y: y + 102, w: 544, h: 28, text: 'Short atmospheric tagline or series credit.', fill: '#A1A1AA', fontFamily: 'Inter, sans-serif', fontSize: 13 }),
    ],
  },
  {
    id: 'asset-quote',
    name: 'Quote Callout',
    subtitle: '560 × 96 · Left accent bar + quote',
    build: (parentId, x, y) => [
      makeNode({ type: 'rect', name: 'Quote Card', parentId, x, y, w: 560, h: 96, radius: 10, fill: '#141418', stroke: '#27272A', strokeEnabled: true }),
      makeNode({ type: 'rect', name: 'Quote Accent', parentId, x: x + 16, y: y + 18, w: 3, h: 60, radius: 2, fill: '#0D99FF' }),
      makeNode({ type: 'text', name: 'Quote Text', parentId, x: x + 34, y: y + 24, w: 504, h: 52, text: '“Write an iconic character line or teaser quote here.”', fill: '#E4E4E7', fontFamily: 'Georgia, serif', fontSize: 15, lineHeight: 1.5 }),
    ],
  },
  {
    id: 'asset-tag',
    name: 'Tag Pill',
    subtitle: '120 × 30 · Rounded badge',
    build: (parentId, x, y) => [
      makeNode({ type: 'rect', name: 'Tag Pill', parentId, x, y, w: 120, h: 30, radius: 99, fill: '#1B1B22', stroke: '#3F3F46', strokeEnabled: true }),
      makeNode({ type: 'text', name: 'Tag Label', parentId, x, y: y + 7, w: 120, h: 16, text: 'ANYPOV', fill: '#F4F4F5', fontFamily: 'JetBrains Mono, monospace', fontSize: 10.5, fontWeight: 600, textAlign: 'center' }),
    ],
  },
  {
    id: 'asset-divider',
    name: 'Hairline Divider',
    subtitle: '560 × 2 · Clean section rule',
    build: (parentId, x, y) => [
      makeNode({ type: 'line', name: 'Divider', parentId, x, y, w: 560, h: 2, stroke: '#2E2E36', strokeEnabled: true, strokeWidth: 1 }),
    ],
  },
  {
    id: 'asset-note',
    name: 'Creator Note Box',
    subtitle: '560 × 150 · Info panel',
    build: (parentId, x, y) => [
      makeNode({ type: 'rect', name: 'Note Box', parentId, x, y, w: 560, h: 150, radius: 12, fill: '#131317', stroke: '#27272A', strokeEnabled: true }),
      makeNode({ type: 'text', name: 'Note Heading', parentId, x: x + 22, y: y + 20, w: 300, h: 20, text: 'CREATOR NOTES', fill: '#A1A1AA', fontFamily: 'JetBrains Mono, monospace', fontSize: 11, fontWeight: 600, letterSpacing: 1.5 }),
      makeNode({ type: 'text', name: 'Note Body', parentId, x: x + 22, y: y + 50, w: 516, h: 84, text: 'Add warnings, proxy tips, or lore context for players.', fill: '#D4D4D8', fontFamily: 'Inter, sans-serif', fontSize: 13.5, lineHeight: 1.6 }),
    ],
  },
]

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/**
 * Compiles a BioPage (or selected Frame) into clean, self-contained JanitorAI-friendly HTML/CSS.
 */
export function compileBioPageToHtml(page: BioPage, focusFrameId?: string | null): string {
  const frames = page.nodes.filter((n) => n.type === 'frame' && n.visible)
  const targetFrame =
    (focusFrameId ? page.nodes.find((n) => n.id === focusFrameId && n.type === 'frame') : null) ??
    frames[0] ??
    null

  if (!targetFrame) {
    if (page.nodes.length === 0) {
      return '<!-- Add a Frame (F) or elements on the canvas to generate JanitorAI Bio HTML -->'
    }
    const visible = page.nodes.filter((n) => n.visible)
    const minX = Math.min(...visible.map((n) => n.x))
    const minY = Math.min(...visible.map((n) => n.y))
    const maxX = Math.max(...visible.map((n) => n.x + n.w))
    const maxY = Math.max(...visible.map((n) => n.y + n.h))
    const w = Math.max(200, Math.round(maxX - minX))
    const h = Math.max(120, Math.round(maxY - minY))
    const inner = visible.map((n) => renderNodeHtml(n, n.x - minX, n.y - minY)).join('\n')
    return `<div style="position:relative;width:100%;max-width:${w}px;min-height:${h}px;margin:0 auto;background:${page.bg};overflow:hidden;">\n${inner}\n</div>`
  }

  const children = page.nodes.filter((n) => n.parentId === targetFrame.id && n.visible)
  const bgStyle = targetFrame.fillEnabled ? `background:${targetFrame.fill};` : ''
  const borderStyle = targetFrame.strokeEnabled
    ? `border:${targetFrame.strokeWidth}px solid ${targetFrame.stroke};`
    : ''
  const shadowStyle = targetFrame.shadow?.enabled
    ? `box-shadow:${targetFrame.shadow.x}px ${targetFrame.shadow.y}px ${targetFrame.shadow.blur}px ${targetFrame.shadow.color};`
    : ''
  const inner = children.map((n) => renderNodeHtml(n, n.x, n.y)).join('\n')

  return `<div style="position:relative;width:100%;max-width:${Math.round(targetFrame.w)}px;height:${Math.round(targetFrame.h)}px;margin:0 auto;${bgStyle}${borderStyle}border-radius:${Math.round(targetFrame.radius)}px;opacity:${(targetFrame.opacity / 100).toFixed(2)};overflow:${targetFrame.clipContent ? 'hidden' : 'visible'};${shadowStyle}box-sizing:border-box;">\n${inner}\n</div>`
}

function renderNodeHtml(n: BioNode, relX: number, relY: number): string {
  const base = `position:absolute;left:${Math.round(relX)}px;top:${Math.round(relY)}px;width:${Math.round(n.w)}px;height:${Math.round(n.h)}px;opacity:${(n.opacity / 100).toFixed(2)};box-sizing:border-box;`
  const rot = n.rotation ? `transform:rotate(${n.rotation}deg);` : ''
  const shadow = n.shadow?.enabled
    ? `box-shadow:${n.shadow.x}px ${n.shadow.y}px ${n.shadow.blur}px ${n.shadow.color};`
    : ''

  if (n.type === 'text') {
    const color = n.fillEnabled ? `color:${n.fill};` : ''
    const ff = n.fontFamily ? `font-family:${n.fontFamily};` : ''
    const fs = `font-size:${n.fontSize ?? 14}px;`
    const fw = `font-weight:${n.fontWeight ?? 400};`
    const lh = `line-height:${n.lineHeight ?? 1.45};`
    const ls = n.letterSpacing ? `letter-spacing:${n.letterSpacing}px;` : ''
    const ta = `text-align:${n.textAlign ?? 'left'};`
    const content = escapeHtml(n.text ?? '').replace(/\n/g, '<br/>')
    return `  <div style="${base}${rot}${color}${ff}${fs}${fw}${lh}${ls}${ta}white-space:pre-wrap;word-break:break-word;">${content}</div>`
  }

  if (n.type === 'image') {
    const rad = n.radius ? `border-radius:${Math.round(n.radius)}px;` : ''
    const fit = n.imageFit ?? 'cover'
    if (n.imageSrc) {
      return `  <img src="${escapeHtml(n.imageSrc)}" alt="${escapeHtml(n.name)}" style="${base}${rot}${rad}${shadow}object-fit:${fit};display:block;" />`
    }
    return `  <div style="${base}${rot}${rad}background:#1f1f24;border:1px dashed #3f3f46;"></div>`
  }

  if (n.type === 'line') {
    const col = n.strokeEnabled ? n.stroke : '#3f3f46'
    return `  <div style="position:absolute;left:${Math.round(relX)}px;top:${Math.round(relY)}px;width:${Math.round(n.w)}px;height:${Math.max(1, n.strokeWidth)}px;background:${col};opacity:${(n.opacity / 100).toFixed(2)};${rot}"></div>`
  }

  const bg = n.fillEnabled ? `background:${n.fill};` : ''
  const border = n.strokeEnabled ? `border:${n.strokeWidth}px solid ${n.stroke};` : ''
  const rad = n.type === 'ellipse' ? 'border-radius:50%;' : n.radius ? `border-radius:${Math.round(n.radius)}px;` : ''
  return `  <div style="${base}${rot}${bg}${border}${rad}${shadow}"></div>`
}
