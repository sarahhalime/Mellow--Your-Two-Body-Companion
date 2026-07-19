import { useEffect, useRef } from 'react'
import Blob from './Blob.jsx'

// Desk mode: Mellow roams the whole screen inside the transparent Electron
// overlay. Outer div positions (translate3d, driven by rAF — no re-renders),
// inner div carries the rampage shake so the two transforms don't fight.
//
// While you're focused (MEDITATE) she stays OUT OF THE WAY — either a dim
// corner companion that dodges your cursor, or fully hidden — and the Electron
// shell drops her behind your windows. The moment a distraction hits
// (PEEK/STARE/RAMPAGE) she snaps to full opacity and the shell floats her to
// the front. BREATHE/HEARTBEAT are the calm-down beats: centered, reachable.

const BASE_SIZE = 220 // px square at blobSize = 1
const MARGIN = 30
const TOP = 44 // stay clear of the menu bar
const DODGE_R = 150 // cursor within this (px, from blob center) → flee

// MEDITATE is the only "calm, get out of the way" state.
const isCalm = (s) => s === 'MEDITATE'

export default function DeskStage({ state, bpm, breatheT0, blobSize = 1, calmMode = 'corner' }) {
  const wrapRef = useRef(null)
  // live values read inside the rAF loop without re-subscribing the effect
  const live = useRef({ state, calmMode, size: BASE_SIZE * blobSize })
  live.current.state = state
  live.current.calmMode = calmMode
  live.current.size = BASE_SIZE * blobSize

  // tell the Electron shell to float/sink based on whether we're distracted
  // and, while focused, which calm mode is active (corner stays floating)
  useEffect(() => {
    window.mellowDesk?.reportState?.(state, calmMode)
  }, [state, calmMode])

  useEffect(() => {
    const el = wrapRef.current
    const cursor = { x: -1e5, y: -1e5, seen: false }
    const pos = { x: window.innerWidth * 0.68, y: window.innerHeight * 0.3 }
    let target = { ...pos }
    let opacity = 1
    let nextPick = 0
    let last = performance.now()
    let raf

    const cornerTarget = (W, H, SIZE) => ({
      x: W - SIZE - MARGIN,
      y: H - SIZE - MARGIN,
    })

    const pick = (now) => {
      const W = window.innerWidth
      const H = window.innerHeight
      const SIZE = live.current.size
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
      } else if (st === 'PEEK') {
        // curious drift
        target = { x: roamX(), y: roamY() }
        nextPick = now + 1500 + Math.random() * 1500
      } else {
        // MEDITATE — stay out of the way: rest in the corner (tiny drift)
        const c = cornerTarget(W, H, SIZE)
        target = { x: c.x - Math.random() * 40, y: c.y - Math.random() * 30 }
        nextPick = now + 4000 + Math.random() * 6000
      }
    }

    const tick = (now) => {
      const dt = Math.min(now - last, 50)
      last = now
      const st = live.current.state
      const mode = live.current.calmMode
      const SIZE = live.current.size
      const W = window.innerWidth
      const H = window.innerHeight
      const calm = isCalm(st)

      if (now >= nextPick) pick(now)

      // --- cursor dodge: only while calm (never block what you're doing) ---
      // In HEARTBEAT/BREATHE she's meant to be reachable, so no dodge there.
      let dodging = false
      if (calm && mode === 'corner' && cursor.seen) {
        const cx = pos.x + SIZE / 2
        const cy = pos.y + SIZE / 2
        const dx = cx - cursor.x
        const dy = cy - cursor.y
        const dist = Math.hypot(dx, dy)
        if (dist < DODGE_R) {
          dodging = true
          const push = (DODGE_R - dist) * 2.4
          const nx = dist < 1 ? 1 : dx / dist
          const ny = dist < 1 ? 0 : dy / dist
          target = {
            x: Math.min(W - SIZE - 4, Math.max(4, pos.x + nx * push)),
            y: Math.min(H - SIZE - 4, Math.max(TOP, pos.y + ny * push)),
          }
        }
      }

      // approach the target — snappy when rampaging or fleeing, else easy glide
      const rate = st === 'RAMPAGE' ? 10 : dodging ? 9 : 0.8
      const k = 1 - Math.exp((-rate * dt) / 1000)
      pos.x += (target.x - pos.x) * k
      pos.y += (target.y - pos.y) * k

      // --- visibility: dim corner companion, or hide entirely while focused ---
      let targetOpacity = 1
      if (calm) targetOpacity = mode === 'hidden' ? 0 : 0.55
      const ok = 1 - Math.exp((-6 * dt) / 1000)
      opacity += (targetOpacity - opacity) * ok

      el.style.transform = `translate3d(${pos.x.toFixed(1)}px, ${pos.y.toFixed(1)}px, 0)`
      el.style.opacity = opacity.toFixed(3)
      // scale the whole blob to the chosen size
      el.style.width = `${SIZE}px`
      el.style.height = `${SIZE}px`

      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)

    // tell the Electron shell where the blob is so only she is clickable —
    // when effectively invisible, report offscreen so clicks never snag on her
    const report = setInterval(() => {
      const SIZE = live.current.size
      const hidden = isCalm(live.current.state) && live.current.calmMode === 'hidden'
      if (hidden || opacity < 0.08) {
        window.mellowDesk?.reportBlobRect({ x: -1e5, y: -1e5, w: 0, h: 0 })
      } else {
        window.mellowDesk?.reportBlobRect({ x: pos.x, y: pos.y, w: SIZE, h: SIZE })
      }
    }, 150)

    // global cursor (works even while click-through) → drives eye tracking AND
    // the dodge above
    window.mellowDesk?.onCursor((p) => {
      cursor.x = p.x
      cursor.y = p.y
      cursor.seen = true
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
