import { useState } from 'react'

// Bottom-center glass dock: session control, breathe, memo, sounds — and a
// discreet Demo popover with state overrides (demo insurance, contract 3).

const OVERRIDE_STATES = ['MEDITATE', 'PEEK', 'STARE', 'RAMPAGE', 'HEARTBEAT', 'BREATHE']

export default function Dock({ state, session, send, onToggleMemo, onToggleSounds, onToggleStats, onToggleSettings, onTogglePomo, onToggleHistory }) {
  const [demoOpen, setDemoOpen] = useState(false)
  const sessionActive = !!session?.active
  const breathing = state === 'BREATHE'

  return (
    <div className="dock-wrap">
      {demoOpen && (
        <div className="demo-popover glass">
          <div className="demo-title">state override</div>
          <div className="demo-grid">
            {OVERRIDE_STATES.map((s) => (
              <button
                key={s}
                className={`btn btn-tiny ${state === s ? 'btn-active' : ''}`}
                onClick={() => send({ type: 'override', state: s })}
              >
                {s.toLowerCase()}
              </button>
            ))}
          </div>
          <button
            className="btn btn-tiny btn-clear"
            onClick={() => send({ type: 'override', state: null })}
          >
            clear override
          </button>
        </div>
      )}

      <div className="dock glass">
        <button
          className={`btn btn-primary ${sessionActive ? 'btn-danger-soft' : ''}`}
          onClick={() => send({ type: 'session', action: sessionActive ? 'end' : 'start' })}
        >
          {sessionActive ? 'End session' : 'Start session'}
        </button>

        <button
          className={`btn ${breathing ? 'btn-active' : ''}`}
          onClick={() => send({ type: 'breathe', action: breathing ? 'stop' : 'start' })}
        >
          Breathe
        </button>

        <button className="btn" onClick={onTogglePomo}>
          Focus
        </button>

        <span className="dock-divider" />

        <button className="btn" onClick={onToggleMemo}>
          Memo
        </button>

        <button className="btn" onClick={onToggleStats}>
          Stats
        </button>

        <button className="btn" onClick={onToggleHistory}>
          History
        </button>

        <button className="btn" onClick={onToggleSounds}>
          Sounds
        </button>

        <button className="btn" onClick={onToggleSettings}>
          Settings
        </button>

        <button
          className={`btn btn-ghost ${demoOpen ? 'btn-active' : ''}`}
          onClick={() => setDemoOpen((v) => !v)}
          title="Demo overrides"
        >
          Demo
        </button>

        {sessionActive && (
          <span className="dock-stat" title="phone grabs this session">
            {session.phoneGrabs ?? 0} grabs
          </span>
        )}
      </div>
    </div>
  )
}
