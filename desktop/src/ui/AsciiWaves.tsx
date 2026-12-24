import { useEffect, useRef } from 'react'
import { AsciiWavesEngine, type Theme } from '../lib/waves/engine'

function currentTheme(): Theme {
  return document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark'
}

/** Ambient diagonal ASCII ocean waves background canvas for the Cookies page. */
export function AsciiWaves({ className = '' }: { className?: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const engine = new AsciiWavesEngine(canvas, { theme: currentTheme() })
    const obs = new MutationObserver(() => engine.setTheme(currentTheme()))
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    return () => {
      obs.disconnect()
      engine.destroy()
    }
  }, [])

  return <canvas ref={canvasRef} aria-hidden="true" className={`asciiwaves ${className}`.trim()} />
}
