import { useEffect, useRef, useState } from 'react'
import { useMellowSocket } from './lib/ws.js'
import Blob from './components/Blob.jsx'
import DeskStage from './components/DeskStage.jsx'
import StatusPills from './components/StatusPills.jsx'
import Dock from './components/Dock.jsx'
import BreathingGuide from './components/BreathingGuide.jsx'
import MemoPanel from './components/MemoPanel.jsx'
import Soundboard from './components/Soundboard.jsx'

// Desk mode: the same app inside the transparent Electron overlay —
// no chrome, no background, just Mellow roaming the screen.
const IS_DESK = new URLSearchParams(window.location.search).has('desktop')

// Page-wide tint color per state (blob has its own smooth color engine).
const STATE_COLORS = {
  MEDITATE: '#ffb454',
  PEEK: '#c9cfdb',
  STARE: '#ffffff',
  RAMPAGE: '#ff2d3e',
  BREATHE: '#4fc3f7',
  HEARTBEAT: '#ff4d6d',
}

export default function App() {
  const { connected, data, reflection, send } = useMellowSocket()
  const state = data?.state ?? 'MEDITATE'
  const bpm = data?.bpm ?? data?.vitals?.bpm ?? null

  const [memoOpen, setMemoOpen] = useState(false)
  const [soundsOpen, setSoundsOpen] = useState(false)
  const [breathePrompt, setBreathePrompt] = useState(false)

  // anchor for the shared 8s breathing clock (blob + guide stay in sync)
  const breatheT0 = useRef(0)
  const prevState = useRef(state)

  useEffect(() => {
    const prev = prevState.current
    if (state === 'BREATHE' && prev !== 'BREATHE') {
      breatheT0.current = performance.now()
      setBreathePrompt(false)
    }
    // a breathe session just ended → auto-open the memo panel once
    if (prev === 'BREATHE' && state === 'MEDITATE') setMemoOpen(true)
    prevState.current = state
  }, [state])

  // desk mode: page + body must be transparent for the Electron overlay
  useEffect(() => {
    if (IS_DESK) document.documentElement.classList.add('desk-mode')
  }, [])

  // contract: in HEARTBEAT, bpm ≥ 85 sustained for 3s → "breathe with me" prompt
  useEffect(() => {
    if (state === 'HEARTBEAT' && bpm != null && bpm >= 85) {
      const t = setTimeout(() => setBreathePrompt(true), 3000)
      return () => clearTimeout(t)
    }
    setBreathePrompt(false)
  }, [state, bpm])

  if (IS_DESK) {
    return (
      <div
        className="app desk"
        style={{ '--state-color': STATE_COLORS[state] ?? STATE_COLORS.MEDITATE }}
      >
        <DeskStage state={state} bpm={bpm} breatheT0={breatheT0.current} />
      </div>
    )
  }

  return (
    <div
      className={`app ${state === 'RAMPAGE' ? 'shake' : ''}`}
      style={{ '--state-color': STATE_COLORS[state] ?? STATE_COLORS.MEDITATE }}
    >
      <div className="ambient-glow" />
      <div className="state-tint" />

      <header className="top-bar">
        <div className="wordmark">
          MELLOW
          <span className="wordmark-state">{state.toLowerCase()}</span>
        </div>
        <StatusPills connected={connected} data={data} />
      </header>

      <main className="stage">
        <Blob state={state} bpm={bpm} breatheT0={breatheT0.current} />
      </main>

      {state === 'BREATHE' && <BreathingGuide breatheT0={breatheT0.current} />}

      {breathePrompt && state === 'HEARTBEAT' && (
        <div className="breathe-prompt glass">
          <span>Your heart is racing. Breathe with me?</span>
          <button
            className="btn btn-primary"
            onClick={() => send({ type: 'breathe', action: 'start' })}
          >
            Breathe
          </button>
        </div>
      )}

      <MemoPanel
        open={memoOpen}
        onClose={() => setMemoOpen(false)}
        reflection={reflection}
        send={send}
      />
      <Soundboard open={soundsOpen} onClose={() => setSoundsOpen(false)} />

      <Dock
        state={state}
        session={data?.session}
        send={send}
        onToggleMemo={() => setMemoOpen((v) => !v)}
        onToggleSounds={() => setSoundsOpen((v) => !v)}
      />
    </div>
  )
}
