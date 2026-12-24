export type Device = 'desktop' | 'tablet' | 'phone'
export type BrowserTab = { id: number; url: string; title: string; loading: boolean; driver?: string; action?: string }
export type BrowserState = { url: string; title: string; loading: boolean; back: boolean; forward: boolean; driver?: string; action?: string; device: Device; shown: boolean; activeTabId: number; tabs: BrowserTab[] }
export type Rect = { x: number; y: number; width: number; height: number }
export type Placement = Rect & { radius?: number }

// Converts renderer CSS coordinates into parent-view DIPs scaled by page zoom and clamped to
// the window content view so a zoomed UI or tight window never lets the page spill into chrome.
export function fitBounds(rect: Placement, zoom: number, container: Rect): { bounds: Rect; radius: number } {
  const z = Number.isFinite(zoom) && zoom > 0 ? zoom : 1
  const maxW = Math.max(0, Math.round(container.width))
  const maxH = Math.max(0, Math.round(container.height))
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
  const x1 = clamp(Math.round(rect.x * z), 0, maxW)
  const y1 = clamp(Math.round(rect.y * z), 0, maxH)
  const x2 = clamp(Math.round((rect.x + Math.max(0, rect.width)) * z), x1, maxW)
  const y2 = clamp(Math.round((rect.y + Math.max(0, rect.height)) * z), y1, maxH)
  const radius = Math.max(0, Math.round((rect.radius ?? 0) * z))
  return { bounds: { x: x1, y: y1, width: x2 - x1, height: y2 - y1 }, radius }
}
