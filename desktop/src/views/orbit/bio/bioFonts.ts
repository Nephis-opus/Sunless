// Curated Google Fonts + System Fonts loader for Bio Editor

export interface BioFontOption {
  label: string
  family: string // CSS font-family value
  googleName?: string // Google Fonts family name if loaded via stylesheet
  category: 'Sans' | 'Serif' | 'Display' | 'Script' | 'Mono'
}

export const BIO_FONT_CATALOG: BioFontOption[] = [
  // Sans
  { label: 'Inter', family: "'Inter', sans-serif", googleName: 'Inter', category: 'Sans' },
  { label: 'Plus Jakarta Sans', family: "'Plus Jakarta Sans', sans-serif", googleName: 'Plus Jakarta Sans', category: 'Sans' },
  { label: 'Space Grotesk', family: "'Space Grotesk', sans-serif", googleName: 'Space Grotesk', category: 'Sans' },
  { label: 'Outfit', family: "'Outfit', sans-serif", googleName: 'Outfit', category: 'Sans' },
  { label: 'Poppins', family: "'Poppins', sans-serif", googleName: 'Poppins', category: 'Sans' },
  { label: 'Montserrat', family: "'Montserrat', sans-serif", googleName: 'Montserrat', category: 'Sans' },
  { label: 'DM Sans', family: "'DM Sans', sans-serif", googleName: 'DM Sans', category: 'Sans' },
  { label: 'Manrope', family: "'Manrope', sans-serif", googleName: 'Manrope', category: 'Sans' },
  { label: 'Rubik', family: "'Rubik', sans-serif", googleName: 'Rubik', category: 'Sans' },
  { label: 'Nunito', family: "'Nunito', sans-serif", googleName: 'Nunito', category: 'Sans' },
  { label: 'Quicksand', family: "'Quicksand', sans-serif", googleName: 'Quicksand', category: 'Sans' },
  { label: 'System UI', family: 'system-ui, sans-serif', category: 'Sans' },
  // Serif
  { label: 'Playfair Display', family: "'Playfair Display', serif", googleName: 'Playfair Display', category: 'Serif' },
  { label: 'Cinzel', family: "'Cinzel', serif", googleName: 'Cinzel', category: 'Serif' },
  { label: 'Cormorant Garamond', family: "'Cormorant Garamond', serif", googleName: 'Cormorant Garamond', category: 'Serif' },
  { label: 'Lora', family: "'Lora', serif", googleName: 'Lora', category: 'Serif' },
  { label: 'Merriweather', family: "'Merriweather', serif", googleName: 'Merriweather', category: 'Serif' },
  { label: 'Crimson Pro', family: "'Crimson Pro', serif", googleName: 'Crimson Pro', category: 'Serif' },
  { label: 'EB Garamond', family: "'EB Garamond', serif", googleName: 'EB Garamond', category: 'Serif' },
  { label: 'Georgia Serif', family: 'Georgia, serif', category: 'Serif' },
  // Display / Anime / Stylized
  { label: 'Bebas Neue', family: "'Bebas Neue', sans-serif", googleName: 'Bebas Neue', category: 'Display' },
  { label: 'Oswald', family: "'Oswald', sans-serif", googleName: 'Oswald', category: 'Display' },
  { label: 'Syne', family: "'Syne', sans-serif", googleName: 'Syne', category: 'Display' },
  { label: 'Unbounded', family: "'Unbounded', sans-serif", googleName: 'Unbounded', category: 'Display' },
  { label: 'Orbitron', family: "'Orbitron', sans-serif", googleName: 'Orbitron', category: 'Display' },
  { label: 'Bangers', family: "'Bangers', cursive", googleName: 'Bangers', category: 'Display' },
  { label: 'Fredoka', family: "'Fredoka', sans-serif", googleName: 'Fredoka', category: 'Display' },
  { label: 'Righteous', family: "'Righteous', cursive", googleName: 'Righteous', category: 'Display' },
  { label: 'Abril Fatface', family: "'Abril Fatface', serif", googleName: 'Abril Fatface', category: 'Display' },
  { label: 'Press Start 2P', family: "'Press Start 2P', monospace", googleName: 'Press Start 2P', category: 'Display' },
  { label: 'Cinzel Decorative', family: "'Cinzel Decorative', serif", googleName: 'Cinzel Decorative', category: 'Display' },
  // Script / Handwriting
  { label: 'Pacifico', family: "'Pacifico', cursive", googleName: 'Pacifico', category: 'Script' },
  { label: 'Dancing Script', family: "'Dancing Script', cursive", googleName: 'Dancing Script', category: 'Script' },
  { label: 'Caveat', family: "'Caveat', cursive", googleName: 'Caveat', category: 'Script' },
  { label: 'Permanent Marker', family: "'Permanent Marker', cursive", googleName: 'Permanent Marker', category: 'Script' },
  { label: 'Great Vibes', family: "'Great Vibes', cursive", googleName: 'Great Vibes', category: 'Script' },
  { label: 'Satisfy', family: "'Satisfy', cursive", googleName: 'Satisfy', category: 'Script' },
  { label: 'Sacramento', family: "'Sacramento', cursive", googleName: 'Sacramento', category: 'Script' },
  // Mono
  { label: 'JetBrains Mono', family: "'JetBrains Mono', monospace", googleName: 'JetBrains Mono', category: 'Mono' },
  { label: 'Fira Code', family: "'Fira Code', monospace", googleName: 'Fira Code', category: 'Mono' },
  { label: 'Space Mono', family: "'Space Mono', monospace", googleName: 'Space Mono', category: 'Mono' },
  { label: 'IBM Plex Mono', family: "'IBM Plex Mono', monospace", googleName: 'IBM Plex Mono', category: 'Mono' },
]

const loadedGoogleFonts = new Set<string>()
const SYSTEM_FONTS = new Set([
  'system-ui',
  'sans-serif',
  'serif',
  'monospace',
  'cursive',
  'fantasy',
  'ui-sans-serif',
  'ui-serif',
  'ui-monospace',
  'arial',
  'helvetica',
  'helvetica neue',
  'georgia',
  'times new roman',
  'times',
  'courier new',
  'courier',
  'verdana',
  'tahoma',
  'trebuchet ms',
  'segoe ui',
  'sf pro',
  'sf pro display',
  'sf pro text',
  '-apple-system',
  'blinkmacsystemfont',
])

/**
 * Normalize a raw font-family string (e.g. from Figma SVG `font-family="Baloo 2"`)
 * into a valid Canvas2D / CSS font-family stack with proper quoting.
 */
export function normalizeFontFamily(raw?: string | null): string {
  const s = String(raw || '').trim()
  if (!s) return "'Inter', sans-serif"
  const parts = s.split(',').map((p) => p.trim()).filter(Boolean)
  const primary = parts[0].replace(/^['"]|['"]$/g, '').trim()
  if (!primary) return "'Inter', sans-serif"
  const lower = primary.toLowerCase()
  const catalogMatch = BIO_FONT_CATALOG.find(
    (f) => f.label.toLowerCase() === lower || f.googleName?.toLowerCase() === lower,
  )
  if (catalogMatch) return catalogMatch.family
  if (SYSTEM_FONTS.has(lower)) return parts.length > 1 ? s : `${primary}, sans-serif`
  const fallback = parts.slice(1).join(', ') || 'sans-serif'
  return `'${primary.replace(/'/g, '')}', ${fallback}`
}

export function ensureGoogleFontLoaded(familyOrLabel: string, onLoaded?: () => void) {
  const rawPrimary = familyOrLabel.split(',')[0].replace(/['"]/g, '').trim()
  if (!rawPrimary) return
  const clean = rawPrimary.toLowerCase()
  if (SYSTEM_FONTS.has(clean)) {
    if (onLoaded) void document.fonts?.ready.then(() => onLoaded())
    return
  }
  const match = BIO_FONT_CATALOG.find(
    (f) => f.label.toLowerCase() === clean || f.googleName?.toLowerCase() === clean,
  )
  // Support BOTH curated catalog fonts AND any arbitrary Google Font used in an imported Figma SVG!
  const gName = match?.googleName ?? rawPrimary
  const cacheKey = gName.toLowerCase()
  if (loadedGoogleFonts.has(cacheKey)) {
    if (onLoaded) {
      void document.fonts?.ready.then(() => onLoaded())
    }
    return
  }
  loadedGoogleFonts.add(cacheKey)
  const href = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(gName)}:ital,wght@0,300;0,400;0,500;0,600;0,700;0,800;0,900;1,400;1,700&display=swap`
  const link = document.createElement('link')
  link.rel = 'stylesheet'
  link.href = href
  link.onload = () => {
    if (onLoaded) {
      void document.fonts?.ready.then(() => onLoaded())
    }
  }
  link.onerror = () => {
    // Fallback without italic/weight axis for display fonts that only ship regular 400 (e.g. Bebas Neue, Pacifico)
    const fallbackLink = document.createElement('link')
    fallbackLink.rel = 'stylesheet'
    fallbackLink.href = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(gName)}&display=swap`
    fallbackLink.onload = () => {
      if (onLoaded) {
        void document.fonts?.ready.then(() => onLoaded())
      }
    }
    document.head.appendChild(fallbackLink)
  }
  document.head.appendChild(link)
}

export function applyTextCase(text: string, textCase?: 'none' | 'upper' | 'lower' | 'title'): string {
  if (!textCase || textCase === 'none') return text
  if (textCase === 'upper') return text.toUpperCase()
  if (textCase === 'lower') return text.toLowerCase()
  return text.replace(/\b\w/g, (ch) => ch.toUpperCase())
}

/**
 * Trigger loading of multiple Google Font families and resolve once their stylesheets
 * & font faces are ready (or after timeoutMs so offline/missing fonts never hang import).
 */
export async function awaitGoogleFontsLoaded(families: string[], timeoutMs = 1800): Promise<void> {
  const unique = Array.from(new Set(families.map((f) => f.trim()).filter(Boolean)))
  if (unique.length === 0) return
  await Promise.race([
    Promise.all(
      unique.map(
        (fam) =>
          new Promise<void>((resolve) => {
            ensureGoogleFontLoaded(fam, () => resolve())
          }),
      ),
    ),
    new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
  ])
}
