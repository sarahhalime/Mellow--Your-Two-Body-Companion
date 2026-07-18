import { useEffect, useRef, useState } from 'react'
import './Pomodoro.css'

// Pomodoro focus timer. The backend owns the clock (survives reloads); this is
// three overlays that never reflow the stage:
//   <Pomodoro />      glass panel with the ring, controls and config
//   <PomodoroChip />  always-visible time chip when the panel is closed
//   <PomodoroBreak /> calm break reward + a tiny bubble-pop time filler

const RING = 52       // ring radius
const CIRC = 2 * Math.PI * RING

function fmt(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000))
  const m = Math.floor(total / 60)
  const s = total % 60
  return `${m}:${String(s).padStart(2, '0')}`
}

/** Smooth local countdown between the 500ms backend broadcasts. */
function useLiveRemaining(pom) {
  const [, force] = useState(0)
  const anchor = useRef({ at: Date.now(), ms: 0, running: false })

  useEffect(() => {
    anchor.current = {
      at: Date.now(),
      ms: pom?.remainingMs ?? 0,
      running: !!pom?.running,
    }
    force((n) => n + 1)
  }, [pom?.remainingMs, pom?.running, pom?.phase])

  useEffect(() => {
    if (!pom?.running) return
    const id = setInterval(() => force((n) => n + 1), 200)
    return () => clearInterval(id)
  }, [pom?.running])

  const a = anchor.current
  if (!a.running) return a.ms
  return Math.max(0, a.ms - (Date.now() - a.at))
}

// ---------------------------------------------------------------- panel

export default function Pomodoro({ open, onClose, data, send }) {
  const pom = data?.pomodoro
  const remaining = useLiveRemaining(pom)
  if (!open || !pom) return null

  const { phase, totalMs, running, completedPomodoros, focusMin, breakMin } = pom
  const progress = totalMs > 0 ? 1 - remaining / totalMs : 0
  const act = (action, extra) => send({ type: 'pomodoro', action, ...extra })

  return (
    <aside className="pomo glass">
      <div className="panel-head">
        <span className="panel-title">pomodoro</span>
        <button className="btn btn-ghost btn-tiny" onClick={onClose}>
          close
        </button>
      </div>

      <div className="pomo-clock">
        <svg className="pomo-ring" width="124" height="124" viewBox="0 0 124 124">
          <circle className="pomo-ring-track" cx="62" cy="62" r={RING} />
          <circle
            className="pomo-ring-fill"
            cx="62"
            cy="62"
            r={RING}
            strokeDasharray={CIRC}
            strokeDashoffset={CIRC * progress}
          />
        </svg>
        <div className="pomo-readout">
          <span className="pomo-time">{fmt(remaining)}</span>
          <span className="pomo-phase">{phase === 'idle' ? 'ready' : phase}</span>
        </div>
      </div>

      <div className="pomo-dots" title={`${completedPomodoros} completed`}>
        {Array.from({ length: Math.min(completedPomodoros, 8) }).map((_, i) => (
          <span key={i} className="pomo-dot" />
        ))}
        {completedPomodoros > 8 && <span className="pomo-dot-more">+{completedPomodoros - 8}</span>}
        {completedPomodoros === 0 && <span className="pomo-dot-empty">no pomodoros yet</span>}
      </div>

      <div className="pomo-controls">
        <button className="btn btn-primary" onClick={() => act(running ? 'pause' : 'start')}>
          {running ? 'Pause' : phase === 'idle' ? 'Start focus' : 'Resume'}
        </button>
        <button className="btn btn-tiny" onClick={() => act('skip')} disabled={phase === 'idle'}>
          skip
        </button>
        <button className="btn btn-tiny" onClick={() => act('reset')}>
          reset
        </button>
      </div>

      <div className="pomo-config">
        <label className="pomo-field">
          <span className="pomo-field-label">focus</span>
          <input
            type="number"
            min="1"
            max="120"
            value={focusMin}
            onChange={(e) => act('config', { focusMin: Number(e.target.value), breakMin })}
          />
          <span className="pomo-field-unit">min</span>
        </label>
        <label className="pomo-field">
          <span className="pomo-field-label">break</span>
          <input
            type="number"
            min="1"
            max="120"
            value={breakMin}
            onChange={(e) => act('config', { focusMin, breakMin: Number(e.target.value) })}
          />
          <span className="pomo-field-unit">min</span>
        </label>
      </div>
    </aside>
  )
}

// ---------------------------------------------------------------- chip

export function PomodoroChip({ data, hidden, onClick }) {
  const pom = data?.pomodoro
  const remaining = useLiveRemaining(pom)
  if (hidden || !pom || pom.phase === 'idle') return null

  return (
    <button
      className={`pomo-chip glass pomo-chip-${pom.phase}`}
      onClick={onClick}
      title="Open the pomodoro timer"
    >
      <span className="pomo-chip-dot" />
      <span className="pomo-chip-time">{fmt(remaining)}</span>
      <span className="pomo-chip-phase">{pom.phase}</span>
      {!pom.running && <span className="pomo-chip-paused">paused</span>}
    </button>
  )
}

// ---------------------------------------------------------------- break

// Tiny self-contained time-filler: drifting bubbles, click to pop. No images,
// no network, no dependencies. Cute > complex.
function BubblePop() {
  const [bubbles, setBubbles] = useState([])
  const [score, setScore] = useState(0)
  const [pops, setPops] = useState([])
  const nextId = useRef(1)

  useEffect(() => {
    const spawn = setInterval(() => {
      setBubbles((prev) => {
        if (prev.length >= 7) return prev
        const id = nextId.current++
        return [
          ...prev,
          {
            id,
            x: 8 + Math.random() * 84,     // % of the play area
            size: 26 + Math.random() * 26, // px
            dur: 7 + Math.random() * 5,    // s to float up
            drift: (Math.random() - 0.5) * 40,
            hue: Math.floor(Math.random() * 360),
          },
        ]
      })
    }, 700)
    return () => clearInterval(spawn)
  }, [])

  // retire bubbles that finished floating (their animation ends off the top)
  const retire = (id) => setBubbles((prev) => prev.filter((b) => b.id !== id))

  const pop = (b, e) => {
    e.stopPropagation()
    setScore((s) => s + 1)
    const rect = e.currentTarget.parentElement.getBoundingClientRect()
    const px = ((e.clientX - rect.left) / rect.width) * 100
    const py = ((e.clientY - rect.top) / rect.height) * 100
    const id = nextId.current++
    setPops((prev) => [...prev, { id, px, py }])
    setTimeout(() => setPops((prev) => prev.filter((p) => p.id !== id)), 500)
    retire(b.id)
  }

  return (
    <div className="pop-game">
      <div className="pop-field">
        {bubbles.map((b) => (
          <button
            key={b.id}
            className="pop-bubble"
            style={{
              left: `${b.x}%`,
              width: b.size,
              height: b.size,
              animationDuration: `${b.dur}s`,
              '--drift': `${b.drift}px`,
              '--hue': b.hue,
            }}
            onAnimationEnd={() => retire(b.id)}
            onClick={(e) => pop(b, e)}
            aria-label="pop"
          />
        ))}
        {pops.map((p) => (
          <span key={p.id} className="pop-burst" style={{ left: `${p.px}%`, top: `${p.py}%` }} />
        ))}
      </div>
      <div className="pop-score">
        <span className="pop-score-num">{score}</span>
        <span className="pop-score-label">popped</span>
      </div>
    </div>
  )
}

export function PomodoroBreak({ data, send }) {
  const pom = data?.pomodoro
  const remaining = useLiveRemaining(pom)
  const [dismissed, setDismissed] = useState(false)

  // a new break re-opens the overlay
  useEffect(() => {
    if (pom?.phase === 'break') setDismissed(false)
  }, [pom?.phase])

  if (!pom || pom.phase !== 'break' || dismissed) return null

  return (
    <div className="pomo-break">
      <div className="pomo-break-card glass">
        <div className="pomo-break-head">
          <span className="panel-title">break time</span>
          <button className="btn btn-ghost btn-tiny" onClick={() => setDismissed(true)}>
            close
          </button>
        </div>

        <div className="pomo-break-time">{fmt(remaining)}</div>
        <p className="pomo-break-sub">
          left — phone away? no. Mellow is off duty. Pop some bubbles.
        </p>

        <BubblePop />

        <div className="pomo-break-actions">
          <button
            className="btn btn-primary"
            onClick={() => send({ type: 'pomodoro', action: 'skip' })}
          >
            End break
          </button>
        </div>
      </div>
    </div>
  )
}
