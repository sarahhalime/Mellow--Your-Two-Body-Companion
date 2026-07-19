// Glass side panel: tune Mellow's size and how the desk overlay behaves while
// you're focused. Changes go to the backend as {type:'prefs', prefs:{...}} and
// broadcast back to every window (this tab AND the desk overlay stay in sync).

import { useState, useEffect } from 'react'
import { useAuth0 } from '@auth0/auth0-react'
import {
  getAudioMode, setAudioMode, loadTracks,
  getEnabledSet, setEnabledSet, previewTrack,
} from '../lib/rampageAudio.js'

const SIZE_MIN = 0.5 // small
const SIZE_MAX = 1.0 // medium

// Demo insurance (CONTRACTS.md contract 3): force any state when a sensor dies
// mid-pitch. Lived in a dock popover until it moved in here.
const OVERRIDE_STATES = ['MEDITATE', 'PEEK', 'STARE', 'RAMPAGE', 'HEARTBEAT', 'BREATHE']

export default function Settings({ open, onClose, prefs, send, state }) {
  const { user } = useAuth0()

  // Rampage audio (local to this browser): beep vs shuffled brain-rot clips.
  const [audioMode, setMode] = useState(getAudioMode())
  const [tracks, setTracks] = useState([])
  const [enabled, setEnabled] = useState(() => getEnabledSet()) // null = all clips
  useEffect(() => { loadTracks().then(setTracks) }, [])

  const chooseMode = (m) => { setAudioMode(m); setMode(m) }
  const isOn = (file) => !enabled || enabled.has(file)
  const toggleTrack = (file) => {
    const next = new Set(enabled ?? tracks.map((t) => t.file))
    next.has(file) ? next.delete(file) : next.add(file)
    setEnabledSet(next)
    setEnabled(next)
  }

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

      <div className="settings-label settings-group-title">Rampage sound</div>
      <div className="settings-choices">
        <button
          className={`btn btn-tiny ${audioMode === 'beep' ? 'btn-active' : ''}`}
          onClick={() => chooseMode('beep')}
        >
          Beep
        </button>
        <button
          className={`btn btn-tiny ${audioMode === 'brainrot' ? 'btn-active' : ''}`}
          onClick={() => chooseMode('brainrot')}
        >
          Brain rot
        </button>
      </div>
      {audioMode === 'beep' ? (
        <p className="settings-sub settings-sub-dim">
          A synth beep on every rampage (the hardware buzzer beeps too).
        </p>
      ) : tracks.length === 0 ? (
        <p className="settings-sub settings-sub-dim">
          No clips yet — drop <code>.mp3</code> files in{' '}
          <code>frontend/public/sfx/</code>, list them in{' '}
          <code>manifest.json</code>, then reload.
        </p>
      ) : (
        <>
          <p className="settings-sub">Shuffles a random ticked clip each rampage:</p>
          <ul className="sfx-list">
            {tracks.map((t) => (
              <li key={t.file} className="sfx-row">
                <label className="sfx-check">
                  <input
                    type="checkbox"
                    checked={isOn(t.file)}
                    onChange={() => toggleTrack(t.file)}
                  />
                  <span>{t.name}</span>
                </label>
                <button
                  className="btn btn-ghost btn-tiny"
                  onClick={() => previewTrack(t.file)}
                  aria-label={`preview ${t.name}`}
                >
                  ▶
                </button>
              </li>
            ))}
          </ul>
        </>
      )}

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
