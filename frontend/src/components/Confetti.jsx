import { useEffect, useRef } from 'react'

// Celebration burst on session end. Self-contained canvas confetti — no deps.
// `trigger` is a timestamp; each new value fires a fresh burst.

const COLORS = ['#ffb454', '#4fc3f7', '#ff6bd6', '#7ee787', '#ffd93d', '#a78bfa', '#ff2d3e']

export default function Confetti({ trigger }) {
  const canvasRef = useRef(null)

  useEffect(() => {
    if (!trigger) return
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    const dpr = window.devicePixelRatio || 1
    const W = window.innerWidth
    const H = window.innerHeight
    canvas.width = W * dpr
    canvas.height = H * dpr
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

    // Three launch points (center + two sides) shooting up like fireworks.
    const origins = [W * 0.5, W * 0.25, W * 0.75]
    const parts = []
    for (const ox of origins) {
      for (let i = 0; i < 70; i++) {
        const angle = -Math.PI / 2 + (Math.random() - 0.5) * (Math.PI * 0.85)
        const speed = 7 + Math.random() * 10
        parts.push({
          x: ox + (Math.random() - 0.5) * 40,
          y: H * 0.72,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          size: 5 + Math.random() * 7,
          color: COLORS[(Math.random() * COLORS.length) | 0],
          rot: Math.random() * Math.PI,
          vr: (Math.random() - 0.5) * 0.35,
        })
      }
    }

    const DURATION = 2800
    let raf
    let start = null
    const tick = (now) => {
      if (start === null) start = now
      const t = now - start
      const alpha = Math.max(0, 1 - t / DURATION)
      ctx.clearRect(0, 0, W, H)
      for (const p of parts) {
        p.vy += 0.3 // gravity
        p.vx *= 0.99
        p.x += p.vx
        p.y += p.vy
        p.rot += p.vr
        ctx.save()
        ctx.globalAlpha = alpha
        ctx.translate(p.x, p.y)
        ctx.rotate(p.rot)
        ctx.fillStyle = p.color
        ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.6)
        ctx.restore()
      }
      if (t < DURATION) raf = requestAnimationFrame(tick)
      else ctx.clearRect(0, 0, W, H)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [trigger])

  return <canvas ref={canvasRef} className="confetti-canvas" aria-hidden="true" />
}
