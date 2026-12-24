import { useEffect, useRef } from 'react'
import { butterflies } from '../../lib/koi/butterflies'
import { jellyfish } from '../../lib/koi/jellyfish'
import { KoiEngine } from '../../lib/koi/engine'
import type { Theme } from '../../lib/koi/renderer'

function currentTheme(): Theme {
  return document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark'
}

/** Full-area animated ASCII Blue Morpho butterflies canvas from ascii-animals. */
export function OrbitFlock({ className = '' }: { className?: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const engine = new KoiEngine(canvas, { animal: butterflies, theme: currentTheme() })
    const obs = new MutationObserver(() => engine.setTheme(currentTheme()))
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    return () => {
      obs.disconnect()
      engine.destroy()
    }
  }, [])

  return <canvas ref={canvasRef} aria-hidden="true" className={`koipond orbit-flock ${className}`.trim()} />
}

/** Full-area animated ASCII Bioluminescent Jellyfish canvas for Orbit Settings. */
export function JellyfishFlock({ className = '' }: { className?: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const engine = new KoiEngine(canvas, { animal: jellyfish, theme: currentTheme() })
    const obs = new MutationObserver(() => engine.setTheme(currentTheme()))
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    return () => {
      obs.disconnect()
      engine.destroy()
    }
  }, [])

  return <canvas ref={canvasRef} aria-hidden="true" className={`koipond orbit-flock ${className}`.trim()} />
}

export function OrbitCardFallbackAscii({ name }: { name: string }) {
  const ch = (name || '?').trim().slice(0, 1).toUpperCase() || '?'
  return (
    <div className="orbit-fallback-ascii" aria-hidden="true">
      <pre>{`  \\   / \n   (${ch})  \n   / \\ `}</pre>
    </div>
  )
}
