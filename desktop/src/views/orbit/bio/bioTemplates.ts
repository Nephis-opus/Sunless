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
      { id: bioUid('var'), name: 'Accent', kind: 'color', value: '#E4E4E7' },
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
      makeNode({ type: 'rect', name: 'Quote Accent', parentId, x: x + 16, y: y + 18, w: 3, h: 60, radius: 2, fill: '#E4E4E7' }),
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
  {
    id: 'asset-section-banner',
    name: 'Section Banner (01.)',
    subtitle: '600 × 68 · Bold title + outline number (grid overlay)',
    build: (parentId, x, y) => [
      makeNode({ type: 'rect', name: 'Banner Bar', parentId, x, y, w: 600, h: 68, fill: '#2340FF', radius: 4 }),
      makeNode({ type: 'text', name: 'Section Title', parentId, x: x + 20, y: y + 16, w: 380, h: 36, text: 'PREMISE', fill: '#F4F4F0', fontFamily: "'Arial Black', Impact, sans-serif", fontSize: 30, fontWeight: 900, textCase: 'upper' }),
      makeNode({ type: 'text', name: 'Outline Number', parentId, x: x + 440, y: y + 2, w: 140, h: 64, text: '01.', fill: '#FFFFFF', fillEnabled: false, fillOpacity: 0, stroke: '#F4F4F0', strokeEnabled: true, strokeWidth: 2, opacity: 32, fontFamily: "'Arial Black', Impact, sans-serif", fontSize: 54, fontWeight: 900, textAlign: 'right' }),
    ],
  },
  {
    id: 'asset-accordion',
    name: 'Accordion Drawer',
    subtitle: '560 × 120 · Exports as native <details> / <summary>',
    build: (parentId, x, y) => {
      const frameId = bioUid('node')
      return [
        makeNode({ id: frameId, type: 'frame', name: 'Accordion: Section Title', parentId, x, y, w: 560, h: 120, radius: 6, fill: '#18181D', stroke: '#3F3F46', strokeEnabled: true }),
        makeNode({ type: 'text', name: 'Accordion Title', parentId: frameId, x: 18, y: 14, w: 524, h: 24, text: 'CAMPUS RIVALS — tap to expand', fill: '#FFE14D', fontFamily: "'Arial Black', Impact, sans-serif", fontSize: 15, fontWeight: 900, textCase: 'upper' }),
        makeNode({ type: 'text', name: 'Accordion Body', parentId: frameId, x: 18, y: 50, w: 524, h: 56, text: 'Put collapsible lore, warnings, or intro details here. Compiles to native JanitorAI <details> with zero JS.', fill: '#D4D4D8', fontFamily: "'Segoe UI', Arial, sans-serif", fontSize: 13.5, lineHeight: 1.55 }),
      ]
    },
  },
  {
    id: 'asset-cta-button',
    name: 'Bold CTA Button',
    subtitle: '320 × 54 · High-contrast Arial Black button',
    build: (parentId, x, y) => [
      makeNode({ type: 'rect', name: 'CTA Surface', parentId, x, y, w: 320, h: 54, radius: 6, fill: '#FF4F9A', stroke: '#111216', strokeEnabled: true, strokeWidth: 2 }),
      makeNode({ type: 'text', name: 'CTA Label', parentId, x, y: y + 15, w: 320, h: 24, text: 'FOLLOW ON J.AI', fill: '#111216', fontFamily: "'Arial Black', Impact, sans-serif", fontSize: 17, fontWeight: 900, textAlign: 'center', textCase: 'upper' }),
    ],
  },
]

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/** Strip characters/tokens that could break out of an inline CSS style declaration. */
function safeCssVal(raw: unknown, fallback = ''): string {
  const s = String(raw ?? '').trim()
  if (!s) return fallback
  if (/url\s*\(|expression\s*\(|javascript:|data:/i.test(s)) return fallback
  return s.replace(/[;<>{}"`\\]/g, '').replace(/\s+/g, ' ').trim() || fallback
}

function safeImageFit(raw?: string): 'cover' | 'contain' | 'fill' | 'none' {
  if (raw === 'contain' || raw === 'fill' || raw === 'cover') return raw
  return 'cover'
}

const SYSTEM_FONT_NAMES = new Set([
  'sans-serif',
  'serif',
  'monospace',
  'cursive',
  'fantasy',
  'system-ui',
  'ui-sans-serif',
  'ui-serif',
  'ui-monospace',
  'georgia',
  'palatino',
  'times',
  'times new roman',
  'arial',
  'arial black',
  'impact',
  'helvetica',
  'verdana',
  'tahoma',
  'trebuchet ms',
  'segoe ui',
  'consolas',
  'menlo',
  'courier',
  'courier new',
  'comic sans ms',
])

const GENERIC_FONT_FAMILIES = new Set([
  'sans-serif',
  'serif',
  'monospace',
  'cursive',
  'fantasy',
  'system-ui',
  'ui-sans-serif',
  'ui-serif',
  'ui-monospace',
])

const RICH_FALLBACK_BY_GENERIC: Record<string, string[]> = {
  'sans-serif': ["'Segoe UI'", 'Arial', 'sans-serif'],
  serif: ['Georgia', "'Times New Roman'", 'serif'],
  monospace: ['Consolas', 'Menlo', "'Courier New'", 'monospace'],
  cursive: ["'Comic Sans MS'", 'cursive'],
}

function formatFontFamilyCss(raw?: string): string {
  if (!raw) return ''
  const parts = raw
    .split(',')
    .map((p) => p.replace(/['"`\\;<>(){}]/g, '').replace(/[^a-zA-Z0-9\s\-_]/g, '').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
  if (parts.length === 0) return ''
  // Upgrade bare Google-Font + generic pairs (e.g. 'Fraunces', serif -> 'Fraunces', Georgia, 'Times New Roman', serif)
  if (parts.length === 2 && !SYSTEM_FONT_NAMES.has(parts[0].toLowerCase())) {
    const rich = RICH_FALLBACK_BY_GENERIC[parts[1].toLowerCase()]
    if (rich) return `'${parts[0]}', ${rich.join(', ')}`
  }
  return parts
    .map((p) => (GENERIC_FONT_FAMILIES.has(p.toLowerCase()) ? p.toLowerCase() : `'${p}'`))
    .join(', ')
}

function hexOpacityToCssColor(raw: unknown, opacityPct = 100, fallback = '#3f3f46'): string {
  const col = safeCssVal(raw, fallback)
  const op = Math.max(0, Math.min(100, Number(opacityPct)))
  if (op >= 99.5) return col
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(col)
  if (!m) return col
  let hex = m[1]
  if (hex.length === 3) hex = hex.split('').map((c) => c + c).join('')
  const r = parseInt(hex.slice(0, 2), 16)
  const g = parseInt(hex.slice(2, 4), 16)
  const b = parseInt(hex.slice(4, 6), 16)
  return `rgba(${r},${g},${b},${(op / 100).toFixed(2)})`
}

function getEffectiveStroke(n: BioNode): { color: string; width: number; opacity: number; dashed: boolean } | null {
  if (n.strokes && n.strokes.length > 0) {
    const active = n.strokes.find((s) => s.enabled && (Number(s.width) || 0) > 0)
    if (active) {
      return {
        color: safeCssVal(active.color, '#3f3f46'),
        width: Number(active.width) || 1,
        opacity: Number.isFinite(active.opacity) ? active.opacity : 100,
        dashed: Boolean(active.dashed),
      }
    }
    return null
  }
  if (n.strokeEnabled && (Number(n.strokeWidth) || 0) > 0) {
    return {
      color: safeCssVal(n.stroke, '#3f3f46'),
      width: Number(n.strokeWidth) || 1,
      opacity: 100,
      dashed: false,
    }
  }
  return null
}

function getEffectiveBorderCss(n: BioNode, scale: number): string {
  const s = getEffectiveStroke(n)
  if (!s) return ''
  const w = Math.max(1, Math.round(s.width * scale))
  const style = s.dashed ? 'dashed' : 'solid'
  const col = hexOpacityToCssColor(s.color, s.opacity, '#3f3f46')
  return `border:${w}px ${style} ${col};`
}

function getEffectiveShadowsCss(n: BioNode, scale: number, kind: 'box' | 'text'): string {
  const list = n.effects && n.effects.length > 0
    ? n.effects.filter((ef) => ef.enabled && (!ef.type || ef.type === 'drop-shadow' || (kind === 'box' && ef.type === 'inner-shadow')))
    : n.shadow?.enabled
      ? [n.shadow]
      : []
  if (list.length === 0) return ''
  const parts = list.map((ef) => {
    const x = Math.round((Number(ef.x) || 0) * scale)
    const y = Math.round((Number(ef.y) || 0) * scale)
    const blur = Math.max(0, Math.round((Number(ef.blur) || 0) * scale))
    const col = safeCssVal(ef.color, 'rgba(0,0,0,0.45)')
    if (kind === 'box') {
      const spread = Math.round((Number(ef.spread) || 0) * scale)
      const inset = ef.type === 'inner-shadow' ? 'inset ' : ''
      return `${inset}${x}px ${y}px ${blur}px${spread ? ` ${spread}px` : ''} ${col}`
    }
    return `${x}px ${y}px ${blur}px ${col}`
  })
  return `${kind === 'text' ? 'text-shadow' : 'box-shadow'}:${parts.join(',')};`
}

function getBorderRadiusCss(n: BioNode, scale: number): string {
  if (n.type === 'ellipse') return 'border-radius:50%;'
  if (n.cornerRadii && n.cornerRadii.length === 4) {
    const vals = n.cornerRadii.map((r) => Math.max(0, Math.round((Number(r) || 0) * scale)))
    if (vals.some((v) => v > 0)) {
      if (vals.every((v) => v === vals[0])) return `border-radius:${vals[0]}px;`
      return `border-radius:${vals.map((v) => `${v}px`).join(' ')};`
    }
  }
  const r = Math.max(0, Math.round((Number(n.radius) || 0) * scale))
  return r > 0 ? `border-radius:${r}px;` : ''
}

function renderTextContentHtml(n: BioNode): string {
  const text = n.text ?? ''
  if (!n.richSpans || n.richSpans.length === 0) {
    return escapeHtml(text).replace(/\n/g, '<br/>')
  }
  const styleKey = (sp?: { bold?: boolean; italic?: boolean; underline?: boolean; strike?: boolean; color?: string }) =>
    sp ? `${sp.bold ? 1 : 0}${sp.italic ? 1 : 0}${sp.underline ? 1 : 0}${sp.strike ? 1 : 0}|${sp.color ?? ''}` : ''
  const wrap = (raw: string, sp?: { bold?: boolean; italic?: boolean; underline?: boolean; strike?: boolean; color?: string }) => {
    let chunk = escapeHtml(raw).replace(/\n/g, '<br/>')
    if (!sp) return chunk
    if (sp.color) chunk = `<span style="color:${safeCssVal(sp.color, 'inherit')};">${chunk}</span>`
    if (sp.underline) chunk = `<u>${chunk}</u>`
    if (sp.strike) chunk = `<s>${chunk}</s>`
    if (sp.italic) chunk = `<em>${chunk}</em>`
    if (sp.bold) chunk = `<strong>${chunk}</strong>`
    return chunk
  }
  let out = ''
  let runStart = 0
  let curSpan = n.richSpans.find((sp) => 0 >= sp.start && 0 < sp.end)
  let curKey = styleKey(curSpan)
  for (let i = 1; i <= text.length; i++) {
    const nextSpan = i < text.length ? n.richSpans.find((sp) => i >= sp.start && i < sp.end) : undefined
    const nextKey = i < text.length ? styleKey(nextSpan) : '__END__'
    if (nextKey !== curKey) {
      out += wrap(text.slice(runStart, i), curSpan)
      runStart = i
      curSpan = nextSpan
      curKey = nextKey
    }
  }
  return out
}

export function listCustomGoogleFonts(page: BioPage, focusFrameId?: string | null): string[] {
  const targetFrame = resolveTargetFrame(page, focusFrameId)
  const nodes = targetFrame ? collectFrameDescendants(page, targetFrame.id) : page.nodes.filter((n) => n.visible)
  const found = new Set<string>()
  for (const n of nodes) {
    if (n.type !== 'text' || !n.fontFamily) continue
    const primary = n.fontFamily.split(',')[0]?.replace(/['"`]/g, '').trim()
    if (!primary) continue
    if (!SYSTEM_FONT_NAMES.has(primary.toLowerCase())) {
      found.add(primary)
    }
  }
  return Array.from(found)
}

export function countLocalBioAssetImages(page: BioPage, focusFrameId?: string | null): number {
  const frames = page.nodes.filter((n) => n.type === 'frame' && n.visible)
  const targetFrame =
    (focusFrameId ? page.nodes.find((n) => n.id === focusFrameId && n.type === 'frame') : null) ??
    frames[0] ??
    null
  const scope = targetFrame
    ? page.nodes.filter((n) => n.parentId === targetFrame.id && n.visible)
    : page.nodes.filter((n) => n.visible)
  return scope.filter((n) => n.type === 'image' && typeof n.imageSrc === 'string' && n.imageSrc.startsWith('bio-asset://')).length
}

function isAccordionFrame(n: BioNode): boolean {
  return n.type === 'frame' && /^(?:accordion|details|dropdown|spoiler|collapsible)\b/i.test((n.name || '').trim())
}

/**
 * Resolves the enclosing top-level Frame for a given node id (or falls back to the first visible frame).
 */
function resolveTargetFrame(page: BioPage, focusNodeId?: string | null): BioNode | null {
  const frames = page.nodes.filter((n) => n.type === 'frame' && n.visible)
  if (focusNodeId) {
    let cur = page.nodes.find((n) => n.id === focusNodeId) ?? null
    let fallback: BioNode | null = null
    const seen = new Set<string>()
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id)
      if (cur.type === 'frame') {
        if (!isAccordionFrame(cur)) return cur
        if (!fallback) fallback = cur
      }
      cur = cur.parentId ? page.nodes.find((n) => n.id === cur!.parentId) ?? null : null
    }
    if (fallback) return fallback
  }
  return frames.find((f) => !isAccordionFrame(f)) ?? frames[0] ?? null
}

/**
 * Checks whether a decorative rect fills nearly the entire frame so we can promote
 * its color/border onto the outer wrapper instead of emitting a giant child <div>
 * (JanitorAI strips position:absolute, so a child bg div pushes all content out of view).
 */
function isFullBleedBackdrop(n: BioNode, frameW: number, frameH: number): boolean {
  if (n.type !== 'rect' && n.type !== 'frame') return false
  if (isAccordionFrame(n)) return false
  if (!n.fillEnabled) return false
  const coversW = n.w >= frameW * 0.85
  const coversH = n.h >= frameH * 0.85
  return coversW && coversH
}

function collectFrameDescendants(page: BioPage, frameId: string): BioNode[] {
  const out: BioNode[] = []
  const byParent = new Map<string, BioNode[]>()
  for (const n of page.nodes) {
    if (!n.visible || !n.parentId) continue
    const list = byParent.get(n.parentId) ?? []
    list.push(n)
    byParent.set(n.parentId, list)
  }
  const walk = (parentId: string, offX: number, offY: number) => {
    for (const child of byParent.get(parentId) ?? []) {
      const absX = offX + child.x
      const absY = offY + child.y
      if (isAccordionFrame(child)) {
        out.push({ ...child, x: absX, y: absY })
      } else if (child.type === 'group' || child.type === 'section') {
        walk(child.id, absX, absY)
      } else {
        out.push({ ...child, x: absX, y: absY })
      }
    }
  }
  walk(frameId, 0, 0)
  return out
}

function estimateEffectiveHeight(n: BioNode): number {
  const boxH = Math.max(1, Number(n.h) || 1)
  if (n.type !== 'text') return boxH
  const fs = Math.max(8, Number(n.fontSize ?? 14) || 14)
  const lh = Math.max(1, Number(n.lineHeight ?? 1.45) || 1.45)
  const linePx = fs * lh
  const raw = n.text ?? ''
  if (!raw.trim()) return Math.min(boxH, linePx)
  const ls = Number(n.letterSpacing) || 0
  const avgCharW = Math.max(4, fs * 0.56 + ls)
  const charsPerLine = Math.max(4, Math.floor(Math.max(40, Number(n.w) || 40) / avgCharW))
  let totalLines = 0
  for (const para of raw.split('\n')) {
    if (!para) {
      totalLines += 1
      continue
    }
    const words = para.split(/\s+/)
    let lineLen = 0
    let lines = 1
    for (const w of words) {
      const wLen = w.length
      if (lineLen === 0) {
        lineLen = wLen
      } else if (lineLen + 1 + wLen <= charsPerLine) {
        lineLen += 1 + wLen
      } else {
        lines += 1
        lineLen = wLen
      }
      while (lineLen > charsPerLine) {
        lines += 1
        lineLen -= charsPerLine
      }
    }
    totalLines += lines
  }
  const est = totalLines * linePx + fs * 0.2
  return Math.max(linePx, Math.min(boxH, est))
}

function isMultiLineWideText(n: BioNode, frameW: number): boolean {
  if (n.type !== 'text' || n.w < frameW * 0.5) return false
  const fs = Math.max(8, Number(n.fontSize ?? 14) || 14)
  const lh = Math.max(1, Number(n.lineHeight ?? 1.45) || 1.45)
  return estimateEffectiveHeight(n) > fs * lh * 1.65
}

function isOverlayBaseType(t: BioNode['type']): boolean {
  return t === 'rect' || t === 'image' || t === 'ellipse'
}

function nodeInsideBounds(inner: BioNode, outer: BioNode, innerH: number): boolean {
  return (
    inner.x >= outer.x - 6 &&
    inner.x + inner.w <= outer.x + outer.w + 6 &&
    inner.y >= outer.y - 6 &&
    inner.y + innerH <= outer.y + outer.h + 6
  )
}

function rowHasGridOverlay(row: BioNode[]): boolean {
  if (row.length < 2) return false
  const bases = row.filter((n) => isOverlayBaseType(n.type))
  if (bases.length === 0) return false
  return bases.some((b) =>
    row.some((other) => {
      if (other.id === b.id) return false
      const ox = Math.min(b.x + b.w, other.x + other.w) - Math.max(b.x, other.x)
      const oy = Math.min(b.y + b.h, other.y + other.h) - Math.max(b.y, other.y)
      return ox > Math.min(b.w, other.w) * 0.25 && oy > Math.min(b.h, other.h) * 0.25
    }),
  )
}

function renderGridOverlayRowHtml(
  page: BioPage,
  row: BioNode[],
  scale: number,
  gapPx: number,
  frameW: number,
): string {
  // Base layer = largest visual rect/image/ellipse in the row; overlays stack on top via grid-area: 1 / 1.
  const baseCandidates = row.filter((n) => isOverlayBaseType(n.type))
  const base = baseCandidates.sort((a, b) => b.w * b.h - a.w * a.h)[0]
  const overlays = row.filter((n) => n.id !== base.id)
  const scaledW = Math.round(base.w * scale)
  const fillsWidth = base.w >= frameW * 0.72
  const widthStyle = fillsWidth ? 'width:100%;' : `width:100%;max-width:${scaledW}px;margin-left:auto;margin-right:auto;`
  const margin = gapPx > 0 ? `margin-top:${gapPx}px;` : ''
  const baseHtml = renderFlowNodeHtml(page, base, scale, 0, frameW, false, 'grid-area:1/1;min-width:0;width:100%;')
  const overlayHtml = overlays.map((ov) => {
    const ovH = estimateEffectiveHeight(ov)
    const cx = ov.x + ov.w / 2 - base.x
    const cy = ov.y + ovH / 2 - base.y
    const relX = cx / Math.max(1, base.w)
    const relY = cy / Math.max(1, base.h)
    const justify = relX < 0.36 ? 'start' : relX > 0.64 ? 'end' : 'center'
    const align = relY < 0.34 ? 'start' : relY > 0.66 ? 'end' : 'center'
    const padL = justify === 'start' ? Math.max(0, Math.round((ov.x - base.x) * scale)) : 0
    const padR = justify === 'end' ? Math.max(0, Math.round((base.x + base.w - (ov.x + ov.w)) * scale)) : 0
    const padT = align === 'start' ? Math.max(0, Math.round((ov.y - base.y) * scale)) : 0
    const padB = align === 'end' ? Math.max(0, Math.round((base.y + base.h - (ov.y + ovH)) * scale)) : 0
    const padCss = padT || padR || padB || padL ? `padding:${padT}px ${padR}px ${padB}px ${padL}px;` : ''
    const wrapStyle = `grid-area:1/1;align-self:${align};justify-self:${justify};${padCss}max-width:100%;box-sizing:border-box;`
    return `    <div style="${wrapStyle}">\n${renderFlowNodeHtml(page, ov, scale, 0, frameW, true)}\n    </div>`
  })
  return `  <div style="display:grid;${widthStyle}${margin}box-sizing:border-box;">\n${baseHtml}\n${overlayHtml.join('\n')}\n  </div>`
}

function renderAccordionNodeHtml(
  page: BioPage,
  acc: BioNode,
  scale: number,
  marginTop: number,
  frameW: number,
): string {
  const mt = marginTop > 0 ? `margin-top:${marginTop}px;` : ''
  const bg = acc.fillEnabled ? `background:${hexOpacityToCssColor(acc.fill, acc.fillOpacity ?? 100, '#18181d')};` : ''
  const border = getEffectiveBorderCss(acc, scale) || 'border:1px solid rgba(255,255,255,0.14);'
  const rad = getBorderRadiusCss(acc, scale) || 'border-radius:6px;'
  const scaledW = Math.round(acc.w * scale)
  const fillsWidth = acc.w >= frameW * 0.72
  const widthStyle = fillsWidth ? 'width:100%;' : `width:100%;max-width:${scaledW}px;margin-left:auto;margin-right:auto;`
  const kids = collectFrameDescendants(page, acc.id).sort((a, b) => a.y - b.y || a.x - b.x)
  const summaryNode = kids[0] ?? null
  const bodyNodes = kids.slice(1)
  const summaryText = summaryNode && summaryNode.type === 'text'
    ? renderTextContentHtml(summaryNode)
    : escapeHtml(acc.name.replace(/^(?:accordion|details|dropdown|spoiler|collapsible)\s*[:-]?\s*/i, '') || 'Details')
  const summaryColor = summaryNode?.fillEnabled ? `color:${hexOpacityToCssColor(summaryNode.fill, summaryNode.fillOpacity ?? 100, '#f4f4f5')};` : 'color:#f4f4f5;'
  const summaryFf = summaryNode?.fontFamily ? `font-family:${formatFontFamilyCss(summaryNode.fontFamily)};` : ''
  const summaryFs = `font-size:${Math.max(12, Math.round((Number(summaryNode?.fontSize ?? 14) || 14) * scale))}px;`
  const summaryFw = `font-weight:${Number(summaryNode?.fontWeight ?? 700) || 700};`
  const summaryTt = summaryNode?.textCase === 'upper' ? 'text-transform:uppercase;' : ''
  const bodyRows = bodyNodes.length > 0
    ? groupIntoFlowRows(bodyNodes, Math.max(120, acc.w)).map((r, i) =>
        r.length === 1
          ? renderFlowNodeHtml(page, r[0], scale, i === 0 ? 0 : 8, Math.max(120, acc.w))
          : `    <div style="display:flex;flex-wrap:wrap;align-items:center;gap:10px;${i > 0 ? 'margin-top:8px;' : ''}box-sizing:border-box;">\n${r.map((n) => renderFlowNodeHtml(page, n, scale, 0, Math.max(120, acc.w), true)).join('\n')}\n    </div>`,
      ).join('\n')
    : ''
  return `  <details style="${widthStyle}${mt}${bg}${border}${rad}box-sizing:border-box;">\n    <summary style="list-style:none;cursor:pointer;padding:10px 14px;${summaryColor}${summaryFf}${summaryFs}${summaryFw}${summaryTt}box-sizing:border-box;">${summaryText}</summary>\n    <div style="padding:0 14px 12px;box-sizing:border-box;">\n${bodyRows}\n    </div>\n  </details>`
}

function groupIntoFlowRows(nodes: BioNode[], frameW: number): BioNode[][] {
  const sorted = [...nodes].sort((a, b) => a.y - b.y || (a.x + a.w / 2) - (b.x + b.w / 2))
  const rows: BioNode[][] = []
  for (const node of sorted) {
    const nodeH = estimateEffectiveHeight(node)
    const nodeMid = node.y + nodeH / 2
    const last = rows[rows.length - 1]
    if (last) {
      const anchor = last[0]
      const anchorH = estimateEffectiveHeight(anchor)
      const insideOverlayBase = isOverlayBaseType(anchor.type) && !isOverlayBaseType(node.type) && nodeInsideBounds(node, anchor, nodeH)
      const anchorMid = anchor.y + anchorH / 2
      const overlap = Math.min(anchor.y + anchorH, node.y + nodeH) - Math.max(anchor.y, node.y)
      const minH = Math.min(anchorH, nodeH)
      const wideMultiBlock = isMultiLineWideText(anchor, frameW) || isMultiLineWideText(node, frameW)
      const topDelta = Math.abs(node.y - anchor.y)
      const fsRef = Math.max(12, Number(node.fontSize ?? anchor.fontSize ?? 16) || 16)
      const topsAligned = topDelta <= Math.max(18, fsRef * 0.9)
      const sameBand =
        insideOverlayBase ||
        (overlap >= minH * 0.45 &&
          Math.abs(nodeMid - anchorMid) <= Math.max(20, minH * 0.55) &&
          (!wideMultiBlock || topsAligned))
      if (sameBand) {
        last.push(node)
        continue
      }
    }
    rows.push([node])
  }
  for (const row of rows) {
    // Sort left-to-right by visual center so a left badge isn't pushed right of a wide centered heading box.
    row.sort((a, b) => (a.x + a.w / 2) - (b.x + b.w / 2))
  }
  return rows
}

/**
 * Compiles a BioPage (or selected Frame) into clean, responsive, JanitorAI-safe HTML/CSS.
 * Uses pure normal-flow / flex layout (ZERO position:absolute, ZERO fixed height clips)
 * so JanitorAI's bio sanitizer preserves every image, heading, and paragraph intact.
 */
export function compileBioPageToHtml(page: BioPage, focusFrameId?: string | null): string {
  const targetFrame = resolveTargetFrame(page, focusFrameId)
  let rawNodes: BioNode[]
  let frameW: number
  let frameH: number
  let bg = safeCssVal(page.bg, '#111113')
  let borderNode: BioNode | null = null
  let radiusCssNode: BioNode | null = null
  let opacity = 1
  let shadowStyle = ''

  if (!targetFrame) {
    const visible = page.nodes.filter((n) => n.visible)
    if (visible.length === 0) {
      return '<!-- Add a Frame (F) or elements on the canvas to generate JanitorAI Bio HTML -->'
    }
    const minX = Math.min(...visible.map((n) => n.x))
    const minY = Math.min(...visible.map((n) => n.y))
    const maxX = Math.max(...visible.map((n) => n.x + n.w))
    const maxY = Math.max(...visible.map((n) => n.y + n.h))
    frameW = Math.max(200, maxX - minX)
    frameH = Math.max(120, maxY - minY)
    rawNodes = visible.map((n) => ({ ...n, x: n.x - minX, y: n.y - minY }))
  } else {
    frameW = Math.max(200, targetFrame.w)
    frameH = Math.max(120, targetFrame.h)
    if (targetFrame.fillEnabled) bg = hexOpacityToCssColor(targetFrame.fill, targetFrame.fillOpacity ?? 100, '#111113')
    if (getEffectiveStroke(targetFrame)) borderNode = targetFrame
    if (targetFrame.radius || targetFrame.cornerRadii) radiusCssNode = targetFrame
    opacity = Math.max(0, Math.min(1, targetFrame.opacity / 100))
    if (targetFrame.shadow?.enabled) {
      shadowStyle = `box-shadow:${Math.round(Number(targetFrame.shadow.x) || 0)}px ${Math.round(Number(targetFrame.shadow.y) || 0)}px ${Math.max(0, Math.round(Number(targetFrame.shadow.blur) || 0))}px ${safeCssVal(targetFrame.shadow.color, 'rgba(0,0,0,0.45)')};`
    }
    rawNodes = collectFrameDescendants(page, targetFrame.id)
  }

  // Promote full-bleed background rectangles onto the wrapper so JanitorAI never renders them as a giant blocking div.
  const contentNodes: BioNode[] = []
  for (const n of rawNodes) {
    if (isFullBleedBackdrop(n, frameW, frameH)) {
      if (n.fillEnabled) bg = hexOpacityToCssColor(n.fill, n.fillOpacity ?? 100, bg)
      if (!borderNode && getEffectiveStroke(n)) borderNode = n
      if (!radiusCssNode && (n.radius || n.cornerRadii)) radiusCssNode = n
      continue
    }
    contentNodes.push(n)
  }

  // Scale oversized canvases (e.g. 1717px) cleanly down to a responsive JanitorAI-friendly max-width.
  const maxOutW = Math.min(820, Math.round(frameW))
  const scale = frameW > 820 ? 820 / frameW : 1
  const borderStyle = borderNode ? getEffectiveBorderCss(borderNode, scale) : ''
  const radStyle = radiusCssNode ? getBorderRadiusCss(radiusCssNode, scale) : ''

  if (contentNodes.length === 0) {
    return `<div style="width:100%;max-width:${maxOutW}px;margin:0 auto;padding:24px;background:${bg};${borderStyle}${radStyle}box-sizing:border-box;"></div>`
  }

  const rows = groupIntoFlowRows(contentNodes, frameW)
  const minLeft = Math.max(0, Math.min(...contentNodes.map((n) => n.x)))
  const maxRight = Math.max(0, Math.min(frameW, frameW - Math.max(...contentNodes.map((n) => n.x + n.w))))
  const padX = Math.max(14, Math.min(48, Math.round(((minLeft + maxRight) / 2) * scale) || 20))
  const firstTop = Math.max(0, rows[0].reduce((m, n) => Math.min(m, n.y), Infinity))
  const lastRow = rows[rows.length - 1]
  const lastBottom = Math.max(...lastRow.map((n) => n.y + estimateEffectiveHeight(n)))
  const padTop = Math.max(16, Math.min(56, Math.round(firstTop * scale) || 24))
  const padBottom = Math.max(18, Math.min(56, Math.round((frameH - lastBottom) * scale) || 24))

  const htmlRows: string[] = []
  let prevBottom = firstTop
  rows.forEach((row, idx) => {
    const rowTop = Math.min(...row.map((n) => n.y))
    const rowBottom = Math.max(...row.map((n) => n.y + estimateEffectiveHeight(n)))
    const gapPx = idx === 0 ? 0 : Math.max(8, Math.min(56, Math.round((rowTop - prevBottom) * scale)))
    prevBottom = Math.max(prevBottom, rowBottom)

    if (row.length === 1) {
      htmlRows.push(renderFlowNodeHtml(page, row[0], scale, gapPx, frameW))
    } else if (rowHasGridOverlay(row)) {
      htmlRows.push(renderGridOverlayRowHtml(page, row, scale, gapPx, frameW))
    } else {
      const innerRow = row.map((n) => renderFlowNodeHtml(page, n, scale, 0, frameW, true)).join('\n')
      const margin = gapPx > 0 ? `margin-top:${gapPx}px;` : ''
      const gapX = Math.max(10, Math.min(28, Math.round(18 * scale)))
      htmlRows.push(`  <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:${gapX}px;${margin}box-sizing:border-box;">\n${innerRow}\n  </div>`)
    }
  })

  const opStyle = opacity < 1 ? `opacity:${opacity.toFixed(2)};` : ''
  return `<div style="width:100%;max-width:${maxOutW}px;margin:0 auto;padding:${padTop}px ${padX}px ${padBottom}px;background:${bg};${borderStyle}${radStyle}${opStyle}${shadowStyle}box-sizing:border-box;">\n${htmlRows.join('\n')}\n</div>`
}

function renderFlowNodeHtml(
  page: BioPage,
  n: BioNode,
  scale: number,
  marginTop: number,
  frameW: number,
  inRow = false,
  extraStyle = '',
): string {
  if (isAccordionFrame(n)) {
    return renderAccordionNodeHtml(page, n, scale, marginTop, frameW)
  }
  const indent = inRow ? '    ' : '  '
  const mt = marginTop > 0 ? `margin-top:${marginTop}px;` : ''
  const op = n.opacity < 100 ? `opacity:${Math.max(0, Math.min(1, n.opacity / 100)).toFixed(2)};` : ''
  const rotVal = Number(n.rotation) || 0
  const rot = rotVal ? `transform:rotate(${rotVal}deg);` : ''
  const shadow = getEffectiveShadowsCss(n, scale, 'box')
  const scaledW = Math.round(n.w * scale)
  const fillsWidth = n.w >= frameW * 0.72
  const border = getEffectiveBorderCss(n, scale)
  const rad = getBorderRadiusCss(n, scale)

  if (n.type === 'text') {
    const strokeInfo = getEffectiveStroke(n)
    const isHollowOutline = Boolean(strokeInfo) && (!n.fillEnabled || (n.fillOpacity ?? 100) <= 0)
    const color = isHollowOutline
      ? 'color:transparent;'
      : n.fillEnabled
        ? `color:${hexOpacityToCssColor(n.fill, n.fillOpacity ?? 100, '#f4f4f5')};`
        : ''
    const textStroke = strokeInfo
      ? `-webkit-text-stroke:${Math.max(1, Math.round(strokeInfo.width * scale))}px ${hexOpacityToCssColor(strokeInfo.color, strokeInfo.opacity, '#f4f4f5')};`
      : ''
    const ffFormatted = formatFontFamilyCss(n.fontFamily)
    const ff = ffFormatted ? `font-family:${ffFormatted};` : ''
    const fsVal = Math.max(12, Math.round((Number(n.fontSize ?? 14) || 14) * scale))
    const fs = `font-size:${fsVal}px;`
    const fw = `font-weight:${Number(n.fontWeight ?? 400) || 400};`
    const fi = n.fontStyle === 'italic' ? 'font-style:italic;' : ''
    const td = n.textDecoration === 'underline' || n.textDecoration === 'line-through' ? `text-decoration:${n.textDecoration};` : ''
    const tt = n.textCase === 'upper' ? 'text-transform:uppercase;' : n.textCase === 'lower' ? 'text-transform:lowercase;' : n.textCase === 'title' ? 'text-transform:capitalize;' : ''
    const lh = `line-height:${Number(n.lineHeight ?? 1.45) || 1.45};`
    const lsVal = Number(n.letterSpacing) || 0
    const ls = lsVal ? `letter-spacing:${(lsVal * scale).toFixed(2)}px;` : ''
    const ta = `text-align:${['left', 'center', 'right', 'justify'].includes(n.textAlign ?? '') ? n.textAlign : 'left'};`
    const textShadow = getEffectiveShadowsCss(n, scale, 'text')
    const widthStyle = extraStyle
      ? extraStyle
      : inRow
        ? 'flex:0 1 auto;max-width:100%;'
        : fillsWidth
          ? 'width:100%;'
          : `width:100%;max-width:${scaledW}px;margin-left:auto;margin-right:auto;`
    const content = renderTextContentHtml(n)
    return `${indent}<div style="${widthStyle}${mt}${op}${rot}${color}${textStroke}${ff}${fs}${fw}${fi}${td}${tt}${lh}${ls}${ta}${textShadow}white-space:pre-wrap;word-break:break-word;box-sizing:border-box;">${content}</div>`
  }

  if (n.type === 'image') {
    const fit = safeImageFit(n.imageFit)
    const src = typeof n.imageSrc === 'string' ? n.imageSrc.trim() : ''
    const sizeStyle = extraStyle
      ? `${extraStyle}height:auto;`
      : inRow
        ? `width:${scaledW}px;max-width:100%;height:auto;`
        : `width:100%;max-width:${scaledW}px;height:auto;margin-left:auto;margin-right:auto;`
    if (src && /^https?:\/\//i.test(src)) {
      return `${indent}<img src="${escapeHtml(src)}" alt="${escapeHtml(n.name)}" style="${sizeStyle}${mt}${op}${rot}${rad}${border}${shadow}object-fit:${fit};display:block;box-sizing:border-box;" />`
    }
    const phBorder = border || 'border:1px dashed #3f3f46;'
    if (src.startsWith('bio-asset://')) {
      return `${indent}<!-- Local image "${escapeHtml(n.name)}" must be uploaded to JanitorAI before pasting -->\n${indent}<div style="${sizeStyle}min-height:${Math.max(80, Math.round(n.h * scale))}px;${mt}${op}${rot}${rad}background:#1f1f24;${phBorder}box-sizing:border-box;"></div>`
    }
    return `${indent}<div style="${sizeStyle}min-height:${Math.max(60, Math.round(n.h * scale))}px;${mt}${op}${rot}${rad}background:#1f1f24;${phBorder}box-sizing:border-box;"></div>`
  }

  if (n.type === 'line') {
    const s = getEffectiveStroke(n)
    const col = s ? hexOpacityToCssColor(s.color, s.opacity, '#3f3f46') : '#3f3f46'
    const h = Math.max(1, Math.round((s?.width || Number(n.strokeWidth) || 1) * scale))
    const linePaint = s?.dashed ? `border-top:${h}px dashed ${col};height:0;` : `height:${h}px;background:${col};`
    return `${indent}<div style="width:100%;max-width:${scaledW}px;${linePaint}${mt}${op}${rot}${extraStyle}margin-left:auto;margin-right:auto;box-sizing:border-box;"></div>`
  }

  const bg = n.fillEnabled ? `background:${hexOpacityToCssColor(n.fill, n.fillOpacity ?? 100, '#26262b')};` : ''
  const widthStyle = extraStyle ? extraStyle : inRow ? `width:${scaledW}px;max-width:100%;` : `width:100%;max-width:${scaledW}px;margin-left:auto;margin-right:auto;`
  return `${indent}<div style="${widthStyle}height:${Math.max(4, Math.round(n.h * scale))}px;${mt}${op}${rot}${bg}${border}${rad}${shadow}box-sizing:border-box;"></div>`
}
