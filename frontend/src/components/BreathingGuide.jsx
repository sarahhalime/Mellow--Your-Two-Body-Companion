import { useEffect, useRef, useState } from 'react'
import { breatheWave, isInhale } from '../lib/breath.js'
import { speak, stopSpeaking } from '../lib/coach.js'

// Fullscreen breathing overlay, shown while state === BREATHE.
// Ring expands 4s / contracts 4s on the same clock the blob uses (breatheT0),
// and the coach calls the phase out loud on EVERY boundary, for as long as the
// exercise runs — only "I'm calm now" (or Escape) stops it. The wording rotates
// so it doesn't get grating over a long sit.
const IN_LINES = ['Breathe in', 'Breathe in… slowly', 'In… through your nose']
const OUT_LINES = ['Breathe out', 'And out… let it go', 'Out… nice and slow']

export default function BreathingGuide({ breatheT0, send }) {
  const ringRef = useRef(null)
  const [inhale, setInhale] = useState(true)
  const lineIdx = useRef(0)

  // Leave the breathing exercise: stop the breath flag AND clear any demo
  // override, so it always resolves back to the calm (MEDITATE) state. The
  // overlay then unmounts and the useEffect cleanup stops the coach voice.
  const exit = () => {
    send?.({ type: 'breathe', action: 'stop' })
    send?.({ type: 'override', state: null })
  }

  // Escape key also leaves the exercise.
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') exit() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  useEffect(() => {
    let raf
    let lastInhale = null
    const tick = (now) => {
      const w = breatheWave(now, breatheT0)
      if (ringRef.current) {
        ringRef.current.style.transform = `scale(${(0.55 + 0.45 * w).toFixed(4)})`
      }
      const inh = isInhale(now, breatheT0)
      if (inh !== lastInhale) {
        // speak on every phase boundary, including the first frame
        const lines = inh ? IN_LINES : OUT_LINES
        speak(lines[lineIdx.current % lines.length])
        if (!inh) lineIdx.current += 1 // advance after a full in+out pair
        lastInhale = inh
        setInhale(inh)
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(raf)
      stopSpeaking() // breathe ended — don't let calm lines leak into what's next
    }
  }, [breatheT0])

  return (
    <div className="breathing-overlay">
      <div ref={ringRef} className="breathing-ring" />
      <div className="breathing-text">
        <span className={inhale ? 'phase-label visible' : 'phase-label'}>Breathe in</span>
        <span className={!inhale ? 'phase-label visible' : 'phase-label'}>Breathe out</span>
      </div>
      <button className="breathing-done" onClick={exit}>
        I'm calm now
      </button>
    </div>
  )
}
