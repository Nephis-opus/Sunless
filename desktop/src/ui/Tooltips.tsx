import { useEffect } from 'react'

export type RectLike = { left: number; top: number; right: number; bottom: number; width: number; height: number }

export type TooltipSafeBounds = {
  minX: number
  maxX: number
  minY: number
  maxY: number
  maxWidth: number
}

const DEFAULT_MAX_WIDTH = 280
const MARGIN_X = 10
const MARGIN_Y = 8
const HOLE_GAP = 8

/** Computes viewport bounds excluding an active native Electron WebContentsView so DOM tooltips never render behind it. */
export function computeTooltipSafeBounds(params: {
  vw: number
  vh: number
  targetRect: RectLike
  pointer: { x: number; y: number } | null
  holeRect: RectLike | null
}): TooltipSafeBounds {
  const { vw, vh, targetRect, pointer, holeRect } = params
  const base: TooltipSafeBounds = {
    minX: MARGIN_X,
    maxX: Math.max(MARGIN_X, vw - MARGIN_X),
    minY: MARGIN_Y,
    maxY: Math.max(MARGIN_Y, vh - MARGIN_Y),
    maxWidth: DEFAULT_MAX_WIDTH,
  }
  if (!holeRect || holeRect.width <= 0 || holeRect.height <= 0) return base

  const refX = pointer ? pointer.x : targetRect.left + targetRect.width / 2
  const refY = pointer ? pointer.y : targetRect.top + targetRect.height / 2

  if (targetRect.right <= holeRect.left + 2 || refX < holeRect.left) {
    const maxX = Math.max(MARGIN_X + 120, Math.min(base.maxX, holeRect.left - HOLE_GAP))
    return { ...base, maxX, maxWidth: Math.min(DEFAULT_MAX_WIDTH, Math.max(120, Math.floor(maxX - MARGIN_X))) }
  }
  if (targetRect.bottom <= holeRect.top + 2 || refY < holeRect.top) {
    const maxY = Math.max(MARGIN_Y, Math.min(base.maxY, holeRect.top - 6))
    return { ...base, maxY }
  }
  if (targetRect.left >= holeRect.right - 2 || refX > holeRect.right) {
    const minX = Math.min(base.maxX, Math.max(MARGIN_X, holeRect.right + HOLE_GAP))
    return { ...base, minX, maxWidth: Math.min(DEFAULT_MAX_WIDTH, Math.max(120, Math.floor(base.maxX - minX))) }
  }
  if (targetRect.top >= holeRect.bottom - 2 || refY > holeRect.bottom) {
    const minY = Math.min(base.maxY, Math.max(MARGIN_Y, holeRect.bottom + HOLE_GAP))
    return { ...base, minY }
  }
  return base
}

/** Places a floating tooltip inside `bounds` relative to cursor or target element. */
export function computeTooltipPosition(params: {
  tipW: number
  tipH: number
  targetRect: RectLike
  pointer: { x: number; y: number } | null
  bounds: TooltipSafeBounds
}): { left: number; top: number; placement: 'top' | 'bottom' } {
  const { tipW, tipH, targetRect, pointer, bounds } = params
  const clampX = (x: number) => Math.max(bounds.minX, Math.min(x, Math.max(bounds.minX, bounds.maxX - tipW)))
  const clampY = (y: number) => Math.max(bounds.minY, Math.min(y, Math.max(bounds.minY, bounds.maxY - tipH)))

  if (pointer) {
    const offsetX = 14
    const offsetY = 18

    let left = pointer.x + offsetX
    if (left + tipW > bounds.maxX) {
      left = pointer.x - tipW - offsetX
    }
    left = clampX(left)

    let top = pointer.y + offsetY
    let placement: 'top' | 'bottom' = 'bottom'
    if (top + tipH > bounds.maxY) {
      top = pointer.y - tipH - 12
      placement = 'top'
    }
    top = clampY(top)
    return { left: Math.round(left), top: Math.round(top), placement }
  }

  const gap = 8
  const left = clampX(targetRect.left + targetRect.width / 2 - tipW / 2)
  let top = targetRect.top - tipH - gap
  let placement: 'top' | 'bottom' = 'top'
  if (top < bounds.minY) {
    top = targetRect.bottom + gap
    placement = 'bottom'
  }
  if (top + tipH > bounds.maxY) {
    const above = targetRect.top - tipH - gap
    if (above >= bounds.minY) {
      top = above
      placement = 'top'
    } else {
      top = clampY(top)
    }
  }
  return { left: Math.round(left), top: Math.round(top), placement }
}

/** Global floating tooltip layer that promotes native [title] attributes into custom styled tooltips. */
export function Tooltips() {
  useEffect(() => {
    const existing = document.getElementById('singularity-tooltip')
    if (existing) existing.remove()

    const tip = document.createElement('div')
    tip.id = 'singularity-tooltip'
    tip.className = 'hs-tooltip'
    tip.setAttribute('role', 'tooltip')
    tip.setAttribute('aria-hidden', 'true')
    document.body.appendChild(tip)

    let currentTarget: HTMLElement | null = null
    let hoverTimer: number | null = null
    let warmResetTimer: number | null = null
    let isWarm = false
    let pointer: { x: number; y: number } | null = null
    let cachedW = 0
    let cachedH = 0
    let cachedText = ''
    let cachedMaxW = DEFAULT_MAX_WIDTH

    const convertTitles = (root: ParentNode = document) => {
      if (root instanceof Element && root.hasAttribute('title')) {
        upgradeElement(root)
      }
      const list = root.querySelectorAll?.('[title]')
      if (!list) return
      for (const el of list) upgradeElement(el)
    }

    const upgradeElement = (el: Element) => {
      if (el.tagName === 'IFRAME' || el.hasAttribute('data-no-tooltip')) return
      const text = el.getAttribute('title')
      if (text) {
        el.setAttribute('data-tooltip', text)
        el.removeAttribute('title')
      } else if (el.hasAttribute('title')) {
        el.removeAttribute('title')
      }
      if (currentTarget === el) {
        const nextText = el.getAttribute('data-tooltip')
        if (!nextText) {
          hide()
        } else if (tip.textContent !== nextText) {
          tip.textContent = nextText
          if (tip.classList.contains('visible')) position(el as HTMLElement)
        }
      }
    }

    const measure = (maxWidth: number) => {
      const text = tip.textContent || ''
      if (text !== cachedText || maxWidth !== cachedMaxW || cachedW === 0) {
        // Reset to origin and apply safe maxWidth before measuring so wrapping fits outside native views.
        tip.style.maxWidth = maxWidth < DEFAULT_MAX_WIDTH ? `${maxWidth}px` : ''
        tip.style.left = '0px'
        tip.style.top = '0px'
        cachedW = tip.offsetWidth
        cachedH = tip.offsetHeight
        cachedText = text
        cachedMaxW = maxWidth
      }
      return { w: cachedW, h: cachedH }
    }

    const getNativeHoleRect = (): RectLike | null => {
      const hole = document.querySelector<HTMLElement>('[data-native-hole="1"]')
      if (!hole) return null
      const r = hole.getBoundingClientRect()
      return r.width > 0 && r.height > 0 ? r : null
    }

    const position = (target: HTMLElement) => {
      const targetRect = target.getBoundingClientRect()
      if (!pointer && targetRect.width === 0 && targetRect.height === 0) return

      const bounds = computeTooltipSafeBounds({
        vw: window.innerWidth,
        vh: window.innerHeight,
        targetRect,
        pointer,
        holeRect: getNativeHoleRect(),
      })
      const { w: tipW, h: tipH } = measure(bounds.maxWidth)
      const placed = computeTooltipPosition({ tipW, tipH, targetRect, pointer, bounds })

      tip.dataset.placement = placed.placement
      tip.style.left = `${placed.left}px`
      tip.style.top = `${placed.top}px`
    }

    const show = (target: HTMLElement) => {
      const text = target.getAttribute('data-tooltip')
      if (!text) return
      tip.textContent = text
      tip.setAttribute('aria-hidden', 'false')
      position(target)
      tip.classList.add('visible')
      isWarm = true
      if (warmResetTimer !== null) {
        window.clearTimeout(warmResetTimer)
        warmResetTimer = null
      }
    }

    const hide = () => {
      if (hoverTimer !== null) {
        window.clearTimeout(hoverTimer)
        hoverTimer = null
      }
      currentTarget = null
      tip.classList.remove('visible')
      tip.setAttribute('aria-hidden', 'true')
      if (warmResetTimer !== null) window.clearTimeout(warmResetTimer)
      warmResetTimer = window.setTimeout(() => {
        isWarm = false
        warmResetTimer = null
      }, 250)
    }

    const activate = (target: HTMLElement, delayMs: number) => {
      if (hoverTimer !== null) {
        window.clearTimeout(hoverTimer)
        hoverTimer = null
      }
      if (warmResetTimer !== null) {
        window.clearTimeout(warmResetTimer)
        warmResetTimer = null
      }
      currentTarget = target
      if (isWarm || delayMs <= 0) {
        show(target)
      } else {
        hoverTimer = window.setTimeout(() => {
          hoverTimer = null
          if (currentTarget === target) show(target)
        }, delayMs)
      }
    }

    const findTarget = (raw: EventTarget | null): HTMLElement | null => {
      if (!(raw instanceof Element)) return null
      const candidate = raw.closest('[data-tooltip], [title]')
      if (!(candidate instanceof HTMLElement)) return null
      if (candidate.tagName === 'IFRAME' || candidate.hasAttribute('data-no-tooltip')) return null
      if (candidate.hasAttribute('title')) upgradeElement(candidate)
      return candidate.getAttribute('data-tooltip') ? candidate : null
    }

    const onMouseMove = (e: MouseEvent) => {
      pointer = { x: e.clientX, y: e.clientY }
      if (currentTarget && tip.classList.contains('visible')) {
        position(currentTarget)
      }
    }

    const onMouseOver = (e: MouseEvent) => {
      pointer = { x: e.clientX, y: e.clientY }
      const target = findTarget(e.target)
      if (!target) {
        if (currentTarget && e.target instanceof Element && !currentTarget.contains(e.target)) {
          hide()
        }
        return
      }
      if (target === currentTarget) return
      activate(target, 240)
    }

    const onMouseOut = (e: MouseEvent) => {
      if (!currentTarget) return
      const related = e.relatedTarget
      if (related instanceof Node && currentTarget.contains(related)) return
      const next = findTarget(related)
      if (next && next !== currentTarget) return
      hide()
    }

    const onFocusIn = (e: FocusEvent) => {
      const target = findTarget(e.target)
      if (!target) return
      // Keyboard focus gets tooltip only when navigating with focus-visible
      if (!target.matches(':focus-visible')) return
      pointer = null
      activate(target, 160)
    }

    const onFocusOut = () => {
      if (currentTarget) hide()
    }

    const onDismiss = () => {
      cachedW = 0
      cachedH = 0
      if (currentTarget || tip.classList.contains('visible')) hide()
    }

    convertTitles()

    const observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        if (m.type === 'attributes' && m.target instanceof Element) {
          if (m.attributeName === 'title') {
            upgradeElement(m.target)
          } else if (m.attributeName === 'data-tooltip' && currentTarget === m.target) {
            const nextText = m.target.getAttribute('data-tooltip')
            if (!nextText) hide()
            else {
              tip.textContent = nextText
              if (tip.classList.contains('visible')) position(m.target as HTMLElement)
            }
          }
        } else if (m.type === 'childList') {
          for (const node of m.addedNodes) {
            if (node instanceof Element) convertTitles(node)
          }
          if (currentTarget && !currentTarget.isConnected) {
            hide()
          }
        }
      }
    })

    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['title', 'data-tooltip'],
    })

    document.addEventListener('mousemove', onMouseMove, true)
    document.addEventListener('mouseover', onMouseOver, true)
    document.addEventListener('mouseout', onMouseOut, true)
    document.addEventListener('focusin', onFocusIn, true)
    document.addEventListener('focusout', onFocusOut, true)
    document.addEventListener('pointerdown', onDismiss, true)
    window.addEventListener('scroll', onDismiss, true)
    window.addEventListener('blur', onDismiss)
    window.addEventListener('resize', onDismiss)

    return () => {
      observer.disconnect()
      document.removeEventListener('mousemove', onMouseMove, true)
      document.removeEventListener('mouseover', onMouseOver, true)
      document.removeEventListener('mouseout', onMouseOut, true)
      document.removeEventListener('focusin', onFocusIn, true)
      document.removeEventListener('focusout', onFocusOut, true)
      document.removeEventListener('pointerdown', onDismiss, true)
      window.removeEventListener('scroll', onDismiss, true)
      window.removeEventListener('blur', onDismiss)
      window.removeEventListener('resize', onDismiss)
      if (hoverTimer !== null) window.clearTimeout(hoverTimer)
      if (warmResetTimer !== null) window.clearTimeout(warmResetTimer)
      tip.remove()
    }
  }, [])

  return null
}
