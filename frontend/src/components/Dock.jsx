import { useState } from 'react'

// Bottom-center glass dock: session control, breathe, memo, sounds — and a
// discreet Demo popover with state overrides (demo insurance, contract 3).

const OVERRIDE_STATES = ['MEDITATE', 'PEEK', 'STARE', 'RAMPAGE', 'HEARTBEAT', 'BREATHE']

// Panel tabs — the dock doubles as the tab bar for the single docked drawer.
const TABS = [
  { key: 'focus', label: 'Focus' },
  { key: 'memo', label: 'Memo' },
  { key: 'stats', label: 'Stats' },
  { key: 'history', label: 'History' },
  { key: 'sounds', label: 'Sounds' },
  { key: 'settings', label: 'Settings' },
]

export default function Dock({ state, session, dock, send, panel, onTogglePanel }) {
  const [demoOpen, setDemoOpen] = useState(false)
  const sessionActive = !!session?.active
  const breathing = state === 'BREATHE'
  // Phone-stand gating: the backend refuses starts while the phone is off the
  // stand — reflect that so the button explains itself instead of "not working".
  const needsPhone = !sessionActive && dock?.enabled && dock?.docked === false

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
          className={`btn btn-primary ${sessionActive ? 'btn-danger-soft' : ''} ${needsPhone ? 'btn-needs-phone' : ''}`}
          onClick={() => send({ type: 'session', action: sessionActive ? 'end' : 'start' })}
          title={needsPhone ? "Mellow's stand is empty — park your phone to begin" : undefined}
        >
          {sessionActive ? 'End session' : needsPhone ? '📱 Park phone to start' : 'Start session'}
        </button>

        <button
          className={`btn ${breathing ? 'btn-active' : ''}`}
          onClick={() => send({ type: 'breathe', action: breathing ? 'stop' : 'start' })}
        >
          Breathe
        </button>

        <span className="dock-divider" />

        {TABS.map((t) => (
          <button
            key={t.key}
            className={`btn ${panel === t.key ? 'btn-tab-active' : ''}`}
            onClick={() => onTogglePanel(t.key)}
          >
            {t.label}
          </button>
        ))}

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
