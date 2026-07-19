import { useEffect, useMemo, useRef } from 'react'
import { breatheWave } from '../lib/breath.js'

// Mellow himself. One SVG, animated imperatively in a single rAF loop
// (no React re-renders per frame). ~10 control points on a circle, each
// radius wobbled by 3 summed sines with per-point phase offsets, joined
// into a smooth closed Catmull-Rom path.

const N_POINTS = 10
const CX = 200
const CY = 200

// Per-state animation targets. Everything numeric is lerped smoothly,
// colors are lerped in RGB — so state changes glide (~600ms), never snap.
const STATE_PARAMS = {
  MEDITATE: { amp: 9, speed: 0.55, r: 108, eyeL: 0.72, eyeR: 0.72, track: 0.5, lean: 0, color: '#ffb454' },
  PEEK: { amp: 6, speed: 0.5, r: 103, eyeL: 0.1, eyeR: 0.55, track: 0.85, lean: 9, color: '#c9cfdb' },
  STARE: { amp: 1.2, speed: 0.1, r: 107, eyeL: 1, eyeR: 1, track: 0, lean: 0, color: '#ffffff' },
  RAMPAGE: { amp: 20, speed: 5.5, r: 112, eyeL: 0.8, eyeR: 0.8, track: 0.2, lean: 0, color: '#ff2d3e' },
  // eyes shut for the exercise. A bare vertical squash reads as a squint, so the
  // lid arcs below fade in as they close — set eyeL/eyeR to 0.72 to match MEDITATE
  // instead if the open-eyed version reads better.
  BREATHE: { amp: 5, speed: 0.4, r: 108, eyeL: 0.04, eyeR: 0.04, track: 0, lean: 0, color: '#4fc3f7' },
  HEARTBEAT: { amp: 7, speed: 0.8, r: 106, eyeL: 0.68, eyeR: 0.68, track: 0.5, lean: 0, color: '#ff4d6d' },
}

function hexToRgb(hex) {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
}
function rgbCss([r, g, b]) {
  return `rgb(${r | 0},${g | 0},${b | 0})`
}
function lerp(a, b, t) {
  return a + (b - a) * t
}

// Closed Catmull-Rom spline through pts → cubic bezier path string.
function smoothClosedPath(pts) {
  const n = pts.length
  let d = `M ${pts[0][0].toFixed(2)} ${pts[0][1].toFixed(2)}`
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n]
    const p1 = pts[i]
    const p2 = pts[(i + 1) % n]
    const p3 = pts[(i + 2) % n]
    const c1x = p1[0] + (p2[0] - p0[0]) / 6
    const c1y = p1[1] + (p2[1] - p0[1]) / 6
    const c2x = p2[0] - (p3[0] - p1[0]) / 6
    const c2y = p2[1] - (p3[1] - p1[1]) / 6
    d += ` C ${c1x.toFixed(2)} ${c1y.toFixed(2)} ${c2x.toFixed(2)} ${c2y.toFixed(2)} ${p2[0].toFixed(2)} ${p2[1].toFixed(2)}`
  }
  return d + ' Z'
}

export default function Blob({ state, bpm, breatheT0 }) {
  const svgRef = useRef(null)
  const bodyRef = useRef(null) // scales with breath / heartbeat
  const pathRef = useRef(null)
  const stopInnerRef = useRef(null)
  const stopOuterRef = useRef(null)
  const eyeLRef = useRef(null)
  const eyeRRef = useRef(null)
  const lidLRef = useRef(null)
  const lidRRef = useRef(null)
  const pupilLRef = useRef(null)
  const pupilRRef = useRef(null)
  const browsRef = useRef(null)
  const rippleRefs = useRef([])
  const sparkRefs = useRef([])
  const bpmRef = useRef(null)

  // live values readable inside the rAF loop without re-subscribing
  const liveRef = useRef({ state, bpm, breatheT0 })
  liveRef.current = { state, bpm, breatheT0 }

  // random per-point phase offsets, fixed for the life of the component
  const phases = useMemo(
    () =>
      Array.from({ length: N_POINTS }, () => [
        Math.random() * Math.PI * 2,
        Math.random() * Math.PI * 2,
        Math.random() * Math.PI * 2,
      ]),
    []
  )

  useEffect(() => {
    // mutable animation state
    const cur = { ...STATE_PARAMS.MEDITATE, rgb: hexToRgb(STATE_PARAMS.MEDITATE.color) }
    let wob = Math.random() * 100 // wobble phase, advanced by cur.speed
    let scale = 1
    let pulse = 0 // heartbeat kick, decays fast
    let lastBeat = 0
    let rampageW = 0 // 0..1 how "rampage" we currently are (brows, sparks)
    let heartW = 0 // 0..1 how "heartbeat" we are (bpm readout, ripples)
    let blinkStart = -1
    let nextBlink = performance.now() + 1500 + Math.random() * 3000
    let mouse = { x: 0, y: 0 } // -1..1
    let last = performance.now()

    const ripples = rippleRefs.current.map(() => ({ t0: -1 }))
    const sparks = sparkRefs.current.map(() => ({ x: 0, y: 0, vx: 0, vy: 0, life: 0 }))

    const onMouse = (e) => {
      mouse = {
        x: (e.clientX / window.innerWidth) * 2 - 1,
        y: (e.clientY / window.innerHeight) * 2 - 1,
      }
    }
    window.addEventListener('mousemove', onMouse)

    let raf
    const tick = (now) => {
      const dt = Math.min(now - last, 50)
      last = now
      const { state: st, bpm: liveBpm, breatheT0: bT0 } = liveRef.current
      const target = STATE_PARAMS[st] || STATE_PARAMS.MEDITATE
      const targetRgb = hexToRgb(target.color)

      // ~600ms glide toward the target state
      const k = 1 - Math.exp(-dt / 180)
      for (const key of ['amp', 'speed', 'r', 'eyeL', 'eyeR', 'track', 'lean']) {
        cur[key] = lerp(cur[key], target[key], k)
      }
      cur.rgb = cur.rgb.map((c, i) => lerp(c, targetRgb[i], k))

      // ---- body scale: per-state breathing / pulsing ----
      let rawScale = 1
      if (st === 'MEDITATE') {
        rawScale = 1 + 0.035 * Math.sin((now / 6000) * Math.PI * 2) // slow 6s breath
      } else if (st === 'BREATHE') {
        rawScale = 0.84 + 0.24 * breatheWave(now, bT0 ?? 0) // 4s in / 4s out, synced with guide
      } else if (st === 'HEARTBEAT') {
        const interval = 60000 / Math.max(30, Math.min(220, liveBpm || 72))
        if (now - lastBeat >= interval) {
          lastBeat = now
          pulse = 1
          const slot = ripples.findIndex((rp) => rp.t0 < 0)
          if (slot >= 0) ripples[slot].t0 = now
        }
      }
      pulse *= Math.exp(-dt / 130)
      rawScale += 0.09 * pulse
      scale = lerp(scale, rawScale, 1 - Math.exp(-dt / 80))

      rampageW = lerp(rampageW, st === 'RAMPAGE' ? 1 : 0, k)
      heartW = lerp(heartW, st === 'HEARTBEAT' ? 1 : 0, k)

      // ---- wobbly outline ----
      wob += (cur.speed * dt) / 1000
      const pts = []
      for (let i = 0; i < N_POINTS; i++) {
        const a = (i / N_POINTS) * Math.PI * 2
        const [p1, p2, p3] = phases[i]
        const w =
          Math.sin(wob * 2.1 + p1) +
          0.6 * Math.sin(wob * 3.7 + p2) +
          0.35 * Math.sin(wob * 5.3 + p3)
        const r = cur.r + cur.amp * w
        pts.push([CX + Math.cos(a) * r, CY + Math.sin(a) * r])
      }
      pathRef.current.setAttribute('d', smoothClosedPath(pts))

      // ---- colors + glow ----
      const body = rgbCss(cur.rgb)
      const inner = rgbCss(cur.rgb.map((c) => Math.min(255, c + 70)))
      stopInnerRef.current.setAttribute('stop-color', inner)
      stopOuterRef.current.setAttribute('stop-color', body)
      const glowA = 0.55 + 0.25 * pulse
      svgRef.current.style.filter = `drop-shadow(0 0 26px rgba(${cur.rgb[0] | 0},${cur.rgb[1] | 0},${cur.rgb[2] | 0},${glowA})) drop-shadow(0 0 80px rgba(${cur.rgb[0] | 0},${cur.rgb[1] | 0},${cur.rgb[2] | 0},${0.35 + 0.2 * pulse}))`

      // ---- whole-body transform (lean + breath/pulse scale) ----
      bodyRef.current.setAttribute(
        'transform',
        `rotate(${cur.lean.toFixed(2)} ${CX} ${CY}) translate(${CX} ${CY}) scale(${scale.toFixed(4)}) translate(${-CX} ${-CY})`
      )

      // ---- blinking ----
      if (blinkStart < 0 && now >= nextBlink) blinkStart = now
      let blink = 0 // 0 open → 1 fully closed
      if (blinkStart >= 0) {
        const bt = (now - blinkStart) / 220
        if (bt >= 1) {
          blinkStart = -1
          nextBlink = now + 1800 + Math.random() * 4200
        } else {
          blink = Math.sin(bt * Math.PI)
        }
      }
      const openL = Math.max(0.045, cur.eyeL * (1 - blink))
      const openR = Math.max(0.045, cur.eyeR * (1 - blink))
      const EYE_Y = -18
      eyeLRef.current.setAttribute(
        'transform',
        `translate(${CX - 36} ${CY + EYE_Y}) scale(1 ${openL.toFixed(3)})`
      )
      eyeRRef.current.setAttribute(
        'transform',
        `translate(${CX + 36} ${CY + EYE_Y}) scale(1 ${openR.toFixed(3)})`
      )

      // Closed lids: fade in over the last stretch of the close so "asleep" never
      // looks like "squinting". Keyed off the interpolated target, so a blink in
      // an open-eyed state doesn't flash them.
      const lid = Math.min(1, Math.max(0, (0.3 - cur.eyeL) / 0.22))
      if (lidLRef.current) lidLRef.current.setAttribute('opacity', lid.toFixed(3))
      if (lidRRef.current) lidRRef.current.setAttribute('opacity', lid.toFixed(3))
      // ...and fade the eyes themselves out underneath, or the squashed sclera
      // shows as a pale smear behind the lid line.
      const eyeAlpha = (1 - lid).toFixed(3)
      eyeLRef.current.setAttribute('opacity', eyeAlpha)
      eyeRRef.current.setAttribute('opacity', eyeAlpha)

      // ---- pupils: subtle mouse tracking + slow drift ----
      const drift = 2.2 * Math.sin(now / 2600)
      const px = cur.track * (7 * mouse.x + drift)
      const py = cur.track * (5 * mouse.y + 1.2 * Math.cos(now / 3100))
      pupilLRef.current.setAttribute('cx', px.toFixed(2))
      pupilLRef.current.setAttribute('cy', py.toFixed(2))
      pupilRRef.current.setAttribute('cx', px.toFixed(2))
      pupilRRef.current.setAttribute('cy', py.toFixed(2))

      // ---- angry brows (rampage only) ----
      browsRef.current.setAttribute('opacity', rampageW.toFixed(3))

      // ---- heartbeat ripples ----
      ripples.forEach((rp, i) => {
        const el = rippleRefs.current[i]
        if (!el) return
        if (rp.t0 < 0) {
          el.setAttribute('opacity', '0')
          return
        }
        const t = (now - rp.t0) / 900
        if (t >= 1) {
          rp.t0 = -1
          el.setAttribute('opacity', '0')
          return
        }
        el.setAttribute('r', (cur.r * scale + t * 120).toFixed(1))
        el.setAttribute('opacity', (0.45 * (1 - t) * heartW).toFixed(3))
        el.setAttribute('stroke', body)
      })

      // ---- rampage sparks ----
      sparks.forEach((sp, i) => {
        const el = sparkRefs.current[i]
        if (!el) return
        if (rampageW < 0.05) {
          el.setAttribute('opacity', '0')
          sp.life = 0
          return
        }
        if (sp.life <= 0) {
          const a = Math.random() * Math.PI * 2
          const v = 90 + Math.random() * 160
          sp.x = CX
          sp.y = CY
          sp.vx = Math.cos(a) * v
          sp.vy = Math.sin(a) * v
          sp.life = 0.5 + Math.random() * 0.6
        }
        sp.life -= dt / 1000
        sp.x += (sp.vx * dt) / 1000
        sp.y += (sp.vy * dt) / 1000
        el.setAttribute('cx', sp.x.toFixed(1))
        el.setAttribute('cy', sp.y.toFixed(1))
        el.setAttribute('opacity', (Math.max(0, sp.life) * rampageW).toFixed(3))
      })

      // ---- live BPM readout ----
      if (bpmRef.current) {
        bpmRef.current.style.opacity = heartW.toFixed(3)
        bpmRef.current.style.transform = `scale(${(1 + 0.07 * pulse).toFixed(4)})`
      }

      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)

    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('mousemove', onMouse)
    }
  }, [phases])

  return (
    <div className="blob-stage">
      <svg ref={svgRef} viewBox="0 0 400 400" className="blob-svg" aria-label="Mellow">
        <defs>
          <radialGradient id="blob-fill" cx="50%" cy="42%" r="65%">
            <stop ref={stopInnerRef} offset="0%" stopColor="#ffd9a0" />
            <stop ref={stopOuterRef} offset="100%" stopColor="#ffb454" />
          </radialGradient>
        </defs>

        {/* heartbeat ripple rings (behind the body, unscaled) */}
        {[0, 1, 2].map((i) => (
          <circle
            key={i}
            ref={(el) => (rippleRefs.current[i] = el)}
            cx={CX}
            cy={CY}
            r="0"
            fill="none"
            strokeWidth="2.5"
            opacity="0"
          />
        ))}

        <g ref={bodyRef}>
          <path ref={pathRef} d="" fill="url(#blob-fill)" />

          {/* eyes: sclera + pupil; eyelids = vertical squash of the group */}
          <g ref={eyeLRef}>
            <ellipse rx="17" ry="24" fill="#f5f7fc" opacity="0.96" />
            <circle ref={pupilLRef} r="9" fill="#161a28" />
          </g>
          <g ref={eyeRRef}>
            <ellipse rx="17" ry="24" fill="#f5f7fc" opacity="0.96" />
            <circle ref={pupilRRef} r="9" fill="#161a28" />
          </g>

          {/* closed eyelids — a gentle downward curve, only visible once the
              eyes are actually shut (BREATHE). Unscaled, so they keep their
              shape while the eye group squashes to nothing underneath. */}
          <g stroke="#2a3550" strokeWidth="6" strokeLinecap="round" fill="none">
            <path
              ref={lidLRef}
              opacity="0"
              d={`M ${CX - 54} ${CY - 20} Q ${CX - 36} ${CY - 6} ${CX - 18} ${CY - 20}`}
            />
            <path
              ref={lidRRef}
              opacity="0"
              d={`M ${CX + 18} ${CY - 20} Q ${CX + 36} ${CY - 6} ${CX + 54} ${CY - 20}`}
            />
          </g>

          {/* angry brows, only visible in RAMPAGE */}
          <g ref={browsRef} opacity="0" stroke="#33060d" strokeWidth="8" strokeLinecap="round">
            <line x1={CX - 56} y1={CY - 62} x2={CX - 18} y2={CY - 44} />
            <line x1={CX + 56} y1={CY - 62} x2={CX + 18} y2={CY - 44} />
          </g>
        </g>

        {/* rampage sparks (on top, world-space) */}
        {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
          <circle
            key={i}
            ref={(el) => (sparkRefs.current[i] = el)}
            r="3"
            fill="#ffd166"
            opacity="0"
          />
        ))}
      </svg>

      {/* live BPM readout — visible during HEARTBEAT, pulses with the beat */}
      <div ref={bpmRef} className="bpm-readout" style={{ opacity: 0 }}>
        <span className="bpm-number">{bpm ?? '—'}</span>
        <span className="bpm-label">bpm</span>
      </div>
    </div>
  )
}
