import { useEffect, useRef } from 'react'
import Blob from './Blob.jsx'

// Desk mode: Mellow roams the whole screen inside the transparent Electron
// overlay. Outer div positions (translate3d, driven by rAF — no re-renders),
// inner div carries the rampage shake so the two transforms don't fight.

const SIZE = 220 // px square the blob lives in
const MARGIN = 30
const TOP = 44 // stay clear of the menu bar

export default function DeskStage({ state, bpm, breatheT0 }) {
  const wrapRef = useRef(null)
  const live = useRef({ state })
  live.current.state = state

  useEffect(() => {
    const el = wrapRef.current
    const pos = { x: window.innerWidth * 0.68, y: window.innerHeight * 0.3 }
    let target = { ...pos }
    let nextPick = 0
    let last = performance.now()
    let raf

    const pick = (now) => {
      const W = window.innerWidth
      const H = window.innerHeight
      const st = live.current.state
      const roamX = () => MARGIN + Math.random() * Math.max(1, W - SIZE - MARGIN * 2)
      const roamY = () => TOP + Math.random() * Math.max(1, H - SIZE - TOP - MARGIN)
      if (st === 'BREATHE' || st === 'HEARTBEAT') {
        // glide to center for the calm-down beats
        target = { x: (W - SIZE) / 2, y: (H - SIZE) / 2 }
        nextPick = now + 1000
      } else if (st === 'RAMPAGE') {
        // frantic darts all over the screen
        target = { x: roamX(), y: roamY() }
        nextPick = now + 420 + Math.random() * 320
      } else if (st === 'STARE') {
        target = { ...pos } // freeze mid-step and glare
        nextPick = now + 500
      } else {
        // meditate/peek: unhurried wander with long pauses
        target = { x: roamX(), y: roamY() }
        nextPick = now + 5000 + Math.random() * 7000
      }
    }

    const tick = (now) => {
      const dt = Math.min(now - last, 50)
      last = now
      if (now >= nextPick) pick(now)
      const rate = live.current.state === 'RAMPAGE' ? 10 : 0.8
      const k = 1 - Math.exp((-rate * dt) / 1000)
      pos.x += (target.x - pos.x) * k
      pos.y += (target.y - pos.y) * k
      el.style.transform = `translate3d(${pos.x.toFixed(1)}px, ${pos.y.toFixed(1)}px, 0)`
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)

    // tell the Electron shell where the blob is so only she is clickable
    const report = setInterval(() => {
      window.mellowDesk?.reportBlobRect({ x: pos.x, y: pos.y, w: SIZE, h: SIZE })
    }, 200)

    // global cursor (works even while click-through) → synthetic mousemove,
    // so the blob's existing eye tracking follows the cursor anywhere on screen
    window.mellowDesk?.onCursor((p) => {
      window.dispatchEvent(new MouseEvent('mousemove', { clientX: p.x, clientY: p.y }))
    })

    return () => {
      cancelAnimationFrame(raf)
      clearInterval(report)
    }
  }, [])

  const pet = () => {
    const el = wrapRef.current
    if (!el) return
    el.classList.remove('petted')
    void el.offsetWidth // restart the wiggle animation
    el.classList.add('petted')
  }

  return (
    <div ref={wrapRef} className="desk-blob" onClick={pet}>
      <div className={`desk-shaker ${state === 'RAMPAGE' ? 'shake' : ''}`}>
        <Blob state={state} bpm={bpm} breatheT0={breatheT0} />
      </div>
    </div>
  )
}
