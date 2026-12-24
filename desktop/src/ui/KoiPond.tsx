import { useEffect, useRef } from 'react'
import { KoiEngine } from '../lib/koi/engine'
import type { Theme } from '../lib/koi/renderer'

function currentTheme(): Theme {
  return document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark'
}

/** Full-area animated ASCII koi pond canvas for the new-room background. */
export function KoiPond({ className = '' }: { className?: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const engineRef = useRef<KoiEngine | null>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const engine = new KoiEngine(canvas, { theme: currentTheme() })
    engineRef.current = engine
    const obs = new MutationObserver(() => engine.setTheme(currentTheme()))
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    return () => {
      obs.disconnect()
      engine.destroy()
      engineRef.current = null
    }
  }, [])

  return <canvas ref={canvasRef} aria-hidden="true" className={`koipond ${className}`.trim()} />
}
