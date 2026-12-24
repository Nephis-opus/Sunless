import { useEffect, useState } from 'react'
import { ASCII_DECODE_MS, computeAsciiDecodeFrame, type AsciiDecodeFrame } from '../lib/heroDialogues'

const GLYPH_STEP_MS = 34

/** Renders a left-to-right ASCII scramble-decode reveal whenever `text` changes. */
export function AsciiHeadline({ text, durationMs = ASCII_DECODE_MS }: { text: string; durationMs?: number }) {
  const [frame, setFrame] = useState<AsciiDecodeFrame>(() => computeAsciiDecodeFrame(text, 0, 0))

  useEffect(() => {
    let raf = 0
    const start = performance.now()
    const totalMs = Math.max(120, durationMs)

    const tick = (now: number) => {
      const elapsed = now - start
      const progress = Math.min(1, elapsed / totalMs)
      const step = Math.floor(elapsed / GLYPH_STEP_MS)
      const next = computeAsciiDecodeFrame(text, progress, step)
      setFrame(next)
      if (!next.done) {
        raf = requestAnimationFrame(tick)
      }
    }

    setFrame(computeAsciiDecodeFrame(text, 0, 0))
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [text, durationMs])

  return (
    <span className="newheadline-inner">
      {frame.settled}
      {frame.tail.map((ch, idx) =>
        ch === ' ' ? (
          <span key={idx} className="asciispace">
            {' '}
          </span>
        ) : (
          <span key={idx} className="asciiscramble" aria-hidden="true">
            {ch}
          </span>
        ),
      )}
      {!frame.done && <span className="asciicursor" aria-hidden="true" />}
    </span>
  )
}
