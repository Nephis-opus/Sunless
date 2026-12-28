import { useEffect, useRef } from 'react'
import { KoiEngine } from '../lib/koi/engine'
import { getLivingEnabled, POND_EVENT, POND_FEED_EVENT } from '../lib/koi/living'
import type { Theme } from '../lib/koi/renderer'

function currentTheme(): Theme {
  return document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark'
}

/** Full-area animated ASCII koi pond canvas for the new-room & Orbit chat backgrounds. */
export function KoiPond({ className = '' }: { className?: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const engineRef = useRef<KoiEngine | null>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const engine = new KoiEngine(canvas, {
      theme: currentTheme(),
      tuning: { living: getLivingEnabled() },
    })
    engineRef.current = engine
    const obs = new MutationObserver(() => engine.setTheme(currentTheme()))
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })

    const onPondChange = () => {
      engine.setLiving(getLivingEnabled())
      engine.syncLiving()
    }
    const onFeed = () => engine.feedNow()
    window.addEventListener(POND_EVENT, onPondChange)
    window.addEventListener(POND_FEED_EVENT, onFeed)

    return () => {
      obs.disconnect()
      window.removeEventListener(POND_EVENT, onPondChange)
      window.removeEventListener(POND_FEED_EVENT, onFeed)
      engine.destroy()
      engineRef.current = null
    }
  }, [])

  return <canvas ref={canvasRef} aria-hidden="true" className={`koipond ${className}`.trim()} />
}
