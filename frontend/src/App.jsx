import { useEffect, useRef, useState } from 'react'
import { useAuth0 } from '@auth0/auth0-react'
import { useMellowSocket } from './lib/ws.js'
import { usePresageDeskVitals } from './lib/presageDeskVitals.js'
import { speak, clearQueue } from './lib/coach.js'
import Blob from './components/Blob.jsx'
import DeskStage from './components/DeskStage.jsx'
import StatusPills from './components/StatusPills.jsx'
import Dock from './components/Dock.jsx'
import BreathingGuide from './components/BreathingGuide.jsx'
import MemoPanel from './components/MemoPanel.jsx'
import Soundboard from './components/Soundboard.jsx'
import { playRampageSound } from './lib/rampageAudio.js'
import Dashboard from './components/Dashboard.jsx'
import Settings from './components/Settings.jsx'
import Pomodoro, { PomodoroChip, PomodoroBreak } from './components/Pomodoro.jsx'
import VoiceCommand from './components/VoiceCommand.jsx'
import History from './components/History.jsx'
import Confetti from './components/Confetti.jsx'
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

// Auth0's user.picture is a REMOTE url (Google/gravatar), and this app has to
// survive venue wifi — so the initials render first and the photo only replaces
// them once it has actually loaded. Offline you get a clean monogram, never a
// broken-image icon.
function Avatar({ user }) {
  const [loaded, setLoaded] = useState(false)
  const initial =
    (user?.given_name || user?.nickname || user?.name || user?.email || '?')
      .trim()
      .charAt(0)
      .toUpperCase()

  return (
    <span className="avatar" title={user?.email || undefined} aria-hidden="true">
      {!loaded && <span className="avatar-initial">{initial}</span>}
      {user?.picture && (
        <img
          className="avatar-img"
          src={user.picture}
          alt=""
          referrerPolicy="no-referrer"
          onLoad={() => setLoaded(true)}
          style={loaded ? undefined : { opacity: 0 }}
        />
      )}
    </span>
  )
}

export default function App() {
  const { connected, data, reflection, nag, shake, say, send } = useMellowSocket()
  const { user, logout, isAuthenticated } = useAuth0()
  // no-ops outside the Electron desk-mode window; forwards debounced
  // face-presence edges to the backend (CONTRACTS.md {type:'presence'}).
  usePresageDeskVitals((presence) => send({ type: 'presence', state: presence }))
  const state = data?.state ?? 'MEDITATE'
  const bpm = data?.bpm ?? data?.vitals?.bpm ?? null

  // One panel at a time, docked in the same slot — the dock is the tab bar.
  // Two panels open at once was unreadable on a projector.
  const [panel, setPanel] = useState(null)
  // Opening any drawer ends the breathing exercise — the full-screen ring covers
  // whatever you just opened, so continuing to breathe underneath it is never
  // what you wanted. Mirrors the "I'm calm now" exit (stop + clear override).
  const togglePanel = (name) => {
    // Side effects stay OUT of the setState updater — StrictMode runs updaters
    // twice, which would send each message twice.
    const opening = panel !== name
    if (opening && state === 'BREATHE') {
      send({ type: 'breathe', action: 'stop' })
      send({ type: 'override', state: null })
    }
    setPanel(opening ? name : null)
  }
  const closePanel = () => setPanel(null)
  // Synced preferences (blob size, desk calm behavior) — broadcast from backend.
  const prefs = data?.prefs ?? { blobSize: 1, calmMode: 'corner' }
  // "breathe with me" prompt: the backend's authoritative `stress` flag
  // (bpm >= 85 held 3s, computed in the state machine) — never re-derived here.
  const breathePrompt = Boolean(data?.stress)
  // RAMPAGE can be caused by a phone grab OR by walking away (Presage
  // face-presence) — same reaction, different reason, so the copy should
  // say which. Backend's authoritative `session.away` flag, not re-derived.
  const awayRampage = state === 'RAMPAGE' && Boolean(data?.session?.away)

  // physical blob got shaken -> the on-screen blob flinches too
  const [shaking, setShaking] = useState(false)
  useEffect(() => {
    if (!shake) return
    setShaking(true)
    const t = setTimeout(() => setShaking(false), 900)
    return () => clearTimeout(t)
  }, [shake])

  // Speak whatever Mellow just put on the LCD (Contract 3 `say`), so a line
  // nobody is looking at still lands. Same coach queue as the focus-guard nag,
  // so the two can never talk over each other.
  const lastSayAt = useRef(0)
  useEffect(() => {
    if (!say?.receivedAt || say.receivedAt === lastSayAt.current) return
    lastSayAt.current = say.receivedAt
    if (say.text) speak(say.text)
  }, [say])

  // anchor for the shared 8s breathing clock (blob + guide stay in sync)
  const breatheT0 = useRef(0)
  const prevState = useRef(state)
  const lastFahAt = useRef(0)

  // Confetti burst when a session ends (active → inactive).
  const sessionActive = !!data?.session?.active
  const prevSessionActive = useRef(sessionActive)
  const [confettiAt, setConfettiAt] = useState(0)
  useEffect(() => {
    if (prevSessionActive.current && !sessionActive) setConfettiAt(Date.now())
    prevSessionActive.current = sessionActive
  }, [sessionActive])

  useEffect(() => {
    const prev = prevState.current
    if (state === 'BREATHE' && prev !== 'BREATHE') {
      breatheT0.current = performance.now()
      // Drop anything still queued (e.g. the session's "Focused. Good.") so the
      // exercise doesn't open with a line about the state we just left. Queue
      // only — cancelling the engine here wedged Chrome's synth.
      clearQueue()
    }
    // entering RAMPAGE fires the chosen audio (beep or a shuffled brain-rot
    // clip). 15s cooldown so flapping can't spam it.
    if (state === 'RAMPAGE' && prev !== 'RAMPAGE') {
      const now = Date.now()
      if (now - lastFahAt.current > 15000) {
        lastFahAt.current = now
        playRampageSound()
      }
    }
    // a breathe session just ended → auto-open the memo panel once
    if (prev === 'BREATHE' && state === 'MEDITATE') setPanel('memo')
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
      className={`app ${state === 'RAMPAGE' || shaking ? 'shake' : ''}`}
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
        <div className="top-bar-right">
          <StatusPills connected={connected} data={data} />
          {isAuthenticated && (
            <div className="account-cluster">
              <button
                className="btn btn-tiny btn-danger-soft logout-btn"
                onClick={() => logout({ logoutParams: { returnTo: window.location.origin } })}
                title={user?.email ? `Signed in as ${user.email}` : 'Log out'}
              >
                Logout
              </button>
              <Avatar user={user} />
            </div>
          )}
        </div>
      </header>

      <main className="stage">
        <Blob state={state} bpm={bpm} breatheT0={breatheT0.current} />
      </main>

      {state === 'BREATHE' && <BreathingGuide breatheT0={breatheT0.current} send={send} />}

      <Confetti trigger={confettiAt} />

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

      {awayRampage && (
        <div className="away-prompt glass">
          <span>Mellow can&apos;t see you — come back to your desk.</span>
        </div>
      )}

      <MemoPanel
        open={panel === 'memo'}
        onClose={closePanel}
        reflection={reflection}
        send={send}
      />
      <Soundboard open={panel === 'sounds'} onClose={closePanel} />
      <Pomodoro open={panel === 'focus'} onClose={closePanel} data={data} send={send} />
      <PomodoroChip data={data} onClick={() => setPanel('focus')} />
      <PomodoroBreak data={data} send={send} />
      <VoiceCommand send={send} />
      <History open={panel === 'history'} onClose={closePanel} />
      <FocusGuard data={data} nag={nag} send={send} />
      <Dashboard open={panel === 'stats'} onClose={closePanel} data={data} />
      <Settings
        open={panel === 'settings'}
        onClose={closePanel}
        prefs={prefs}
        send={send}
        state={state}
      />

      <Dock
        state={state}
        session={data?.session}
        dock={data?.dock}
        send={send}
        panel={panel}
        onTogglePanel={togglePanel}
      />
    </div>
  )
}
