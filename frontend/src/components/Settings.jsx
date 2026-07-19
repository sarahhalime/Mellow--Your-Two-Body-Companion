// Glass side panel: tune Mellow's size and how the desk overlay behaves while
// you're focused. Changes go to the backend as {type:'prefs', prefs:{...}} and
// broadcast back to every window (this tab AND the desk overlay stay in sync).

import { useAuth0 } from '@auth0/auth0-react'

const SIZE_MIN = 0.5 // small
const SIZE_MAX = 1.0 // medium

// Demo insurance (CONTRACTS.md contract 3): force any state when a sensor dies
// mid-pitch. Lived in a dock popover until it moved in here.
const OVERRIDE_STATES = ['MEDITATE', 'PEEK', 'STARE', 'RAMPAGE', 'HEARTBEAT', 'BREATHE']

export default function Settings({ open, onClose, prefs, send, state }) {
  const { user } = useAuth0()

  if (!open) return null

  const blobSize = prefs?.blobSize ?? 1
  const calmMode = prefs?.calmMode ?? 'corner'
  const phoneStand = prefs?.phoneStand ?? false
  const pct = Math.round(((blobSize - SIZE_MIN) / (SIZE_MAX - SIZE_MIN)) * 100)

  const setSize = (v) => send({ type: 'prefs', prefs: { blobSize: Number(v) } })
  const setCalm = (mode) => send({ type: 'prefs', prefs: { calmMode: mode } })

  return (
    <aside className="settings-panel glass">
      <div className="panel-head">
        <span className="panel-title">settings</span>
        <button className="btn btn-ghost btn-tiny" onClick={onClose}>
          close
        </button>
      </div>

      {user && (
        <>
          <div className="settings-label settings-group-title">Account</div>
          {/* Logout itself lives in the top bar — this is just who you are. */}
          <p className="settings-sub">Signed in as {user.email}</p>
        </>
      )}

      <label className="settings-label settings-group-title" htmlFor="blob-size">
        Blob size
        <span className="settings-hint">{pct <= 20 ? 'small' : pct >= 80 ? 'medium' : `${pct}%`}</span>
      </label>
      <input
        id="blob-size"
        className="settings-slider"
        type="range"
        min={SIZE_MIN}
        max={SIZE_MAX}
        step="0.05"
        value={blobSize}
        onChange={(e) => setSize(e.target.value)}
      />
      <div className="settings-scale">
        <span>small</span>
        <span>medium</span>
      </div>

      <div className="settings-label settings-group-title">
        On your desktop, while you're focused
      </div>
      <div className="settings-choices">
        <button
          className={`btn btn-tiny ${calmMode === 'corner' ? 'btn-active' : ''}`}
          onClick={() => setCalm('corner')}
        >
          Corner companion
        </button>
        <button
          className={`btn btn-tiny ${calmMode === 'hidden' ? 'btn-active' : ''}`}
          onClick={() => setCalm('hidden')}
        >
          Hidden until needed
        </button>
      </div>
      <p className="settings-sub settings-sub-dim">
        {calmMode === 'corner'
          ? 'Rests small and dim in the bottom-right, gently dodging your cursor.'
          : 'Fades away while you work; reappears the moment a distraction hits.'}
      </p>

      <div className="settings-label settings-group-title">Phone stand</div>
      <p className="settings-sub">
        Park your phone on Mellow's stand to start a session. Lift it mid-session
        and she rampages until it's back (breaks excluded — breaks are yours).
      </p>
      <div className="settings-choices">
        <button
          className={`btn btn-tiny ${phoneStand ? 'btn-active' : ''}`}
          onClick={() => send({ type: 'prefs', prefs: { phoneStand: true } })}
        >
          Use phone stand
        </button>
        <button
          className={`btn btn-tiny ${!phoneStand ? 'btn-active' : ''}`}
          onClick={() => send({ type: 'prefs', prefs: { phoneStand: false } })}
        >
          Off
        </button>
      </div>

      <div className="settings-label settings-group-title">Demo overrides</div>
      <p className="settings-sub">
        Force a state if a sensor dies mid-demo. Overrides beat everything until cleared.
      </p>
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

    </aside>
  )
}
