// Bottom-center glass dock: session control, breathe, memo, sounds.
// State overrides (demo insurance, contract 3) live in the Settings panel.

// Panel tabs — the dock doubles as the tab bar for the single docked drawer.
// Memo sits first: the golden path goes breathe → check-in, so it's the tab you
// reach for right after the exercise.
const TABS = [
  { key: 'memo', label: 'Memo' },
  { key: 'focus', label: 'Focus' },
  { key: 'stats', label: 'Stats' },
  { key: 'history', label: 'History' },
  { key: 'sounds', label: 'Sounds' },
  { key: 'settings', label: 'Settings' },
]

export default function Dock({ state, session, dock, send, panel, onTogglePanel }) {
  const sessionActive = !!session?.active
  const breathing = state === 'BREATHE'
  // Phone-stand gating: the backend refuses starts while the phone is off the
  // stand — reflect that so the button explains itself instead of "not working".
  const needsPhone = !sessionActive && dock?.enabled && dock?.docked === false

  return (
    <div className="dock-wrap">

      <div className="dock glass">
        <button
          className={`btn btn-primary ${sessionActive ? 'btn-danger-soft' : ''} ${needsPhone ? 'btn-needs-phone' : ''}`}
          onClick={() => send({ type: 'session', action: sessionActive ? 'end' : 'start' })}
          title={needsPhone ? "Mellow's stand is empty — park your phone to begin" : undefined}
        >
          {sessionActive ? 'End session' : needsPhone ? 'Park phone to start' : 'Start session'}
        </button>

        {/* Start-only, deliberately not a toggle: an exercise ends via its own
            "I'm calm now" button or by switching to Focus, so a stray second
            click on Breathe can't cut the session short mid-demo. */}
        <button
          className={`btn ${breathing ? 'btn-active' : ''}`}
          onClick={() => { if (!breathing) send({ type: 'breathe', action: 'start' }) }}
          title={breathing ? 'Breathing — finish with "I\'m calm now"' : 'Start a breathing exercise'}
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

        {sessionActive && (
          <span className="dock-stat" title="phone grabs this session">
            {session.phoneGrabs ?? 0} phone {(session.phoneGrabs ?? 0) === 1 ? 'grab' : 'grabs'}
          </span>
        )}
      </div>
    </div>
  )
}
