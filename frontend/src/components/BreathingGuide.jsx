import { useEffect, useRef, useState } from 'react'
import { breatheWave, isInhale } from '../lib/breath.js'
import { speak, stopSpeaking } from '../lib/coach.js'

// Fullscreen breathing overlay, shown while state === BREATHE.
// Ring expands 4s / contracts 4s on the same clock the blob uses (breatheT0),
// and the coach speaks a rotating calm line at each phase change.

const IN_LINES = ['Breathe in… slowly', 'In… through your nose', "You're okay. In…"]
const OUT_LINES = ['And out… let it go', 'Out… nice and slow', 'Release it… out']

export default function BreathingGuide({ breatheT0 }) {
  const ringRef = useRef(null)
  const [inhale, setInhale] = useState(true)
  const lineIdx = useRef(0)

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
    </div>
  )
}
