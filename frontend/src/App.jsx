import { useEffect, useRef, useState } from 'react'
import { useMellowSocket } from './lib/ws.js'
import Blob from './components/Blob.jsx'
import DeskStage from './components/DeskStage.jsx'
import StatusPills from './components/StatusPills.jsx'
import Dock from './components/Dock.jsx'
import BreathingGuide from './components/BreathingGuide.jsx'
import MemoPanel from './components/MemoPanel.jsx'
import Soundboard, { playFAH } from './components/Soundboard.jsx'
import Dashboard from './components/Dashboard.jsx'
import Settings from './components/Settings.jsx'
import Pomodoro, { PomodoroChip, PomodoroBreak } from './components/Pomodoro.jsx'
import VoiceCommand from './components/VoiceCommand.jsx'
import History from './components/History.jsx'
import FocusGuard from './components/FocusGuard.jsx'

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
  const { connected, data, reflection, nag, send } = useMellowSocket()
  const state = data?.state ?? 'MEDITATE'
  const bpm = data?.bpm ?? data?.vitals?.bpm ?? null

  const [memoOpen, setMemoOpen] = useState(false)
  const [soundsOpen, setSoundsOpen] = useState(false)
  const [statsOpen, setStatsOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [pomoOpen, setPomoOpen] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  // Synced preferences (blob size, desk calm behavior) — broadcast from backend.
  const prefs = data?.prefs ?? { blobSize: 1, calmMode: 'corner' }
  // "breathe with me" prompt: the backend's authoritative `stress` flag
  // (bpm >= 85 held 3s, computed in the state machine) — never re-derived here.
  const breathePrompt = Boolean(data?.stress)

  // anchor for the shared 8s breathing clock (blob + guide stay in sync)
  const breatheT0 = useRef(0)
  const prevState = useRef(state)
  const lastFahAt = useRef(0)

  useEffect(() => {
    const prev = prevState.current
    if (state === 'BREATHE' && prev !== 'BREATHE') {
      breatheT0.current = performance.now()
    }
    // entering RAMPAGE auto-fires FAH (15s cooldown so flapping can't spam it)
    if (state === 'RAMPAGE' && prev !== 'RAMPAGE') {
      const now = Date.now()
      if (now - lastFahAt.current > 15000) {
        lastFahAt.current = now
        playFAH()
      }
    }
    // a breathe session just ended → auto-open the memo panel once
    if (prev === 'BREATHE' && state === 'MEDITATE') setMemoOpen(true)
    prevState.current = state
  }, [state])

  // desk mode: page + body must be transparent for the Electron overlay
  useEffect(() => {
    if (IS_DESK) document.documentElement.classList.add('desk-mode')
  }, [])

  if (IS_DESK) {
    return (
      <div
        className="app desk"
        style={{ '--state-color': STATE_COLORS[state] ?? STATE_COLORS.MEDITATE }}
      >
        <DeskStage
          state={state}
          bpm={bpm}
          breatheT0={breatheT0.current}
          blobSize={prefs.blobSize}
          calmMode={prefs.calmMode}
        />
      </div>
    )
  }

  return (
    <div
      className={`app ${state === 'RAMPAGE' ? 'shake' : ''}`}
      style={{
        '--state-color': STATE_COLORS[state] ?? STATE_COLORS.MEDITATE,
        '--blob-scale': prefs.blobSize,
      }}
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
      <Pomodoro open={pomoOpen} onClose={() => setPomoOpen(false)} data={data} send={send} />
      <PomodoroChip data={data} hidden={pomoOpen} onClick={() => setPomoOpen(true)} />
      <PomodoroBreak data={data} send={send} />
      <VoiceCommand send={send} />
      <History open={historyOpen} onClose={() => setHistoryOpen(false)} />
      <FocusGuard data={data} nag={nag} send={send} />
      <Dashboard open={statsOpen} onClose={() => setStatsOpen(false)} data={data} />
      <Settings
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        prefs={prefs}
        send={send}
      />

      <Dock
        state={state}
        session={data?.session}
        send={send}
        onToggleMemo={() => setMemoOpen((v) => !v)}
        onToggleSounds={() => setSoundsOpen((v) => !v)}
        onToggleStats={() => setStatsOpen((v) => !v)}
        onToggleSettings={() => setSettingsOpen((v) => !v)}
        onTogglePomo={() => setPomoOpen((v) => !v)}
        onToggleHistory={() => setHistoryOpen((v) => !v)}
      />
    </div>
  )
}
