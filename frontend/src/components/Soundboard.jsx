import { useEffect, useState } from 'react'

// Meme soundboard. Sounds are the real clips dropped into public/sfx/ and
// listed in manifest.json (see public/sfx/README.md). The one synthesized
// sound left is FAH — it's the "Beep" rampage mode + the fallback when no
// clips are available; it lives here so playFAH stays with its siblings.

let ctx = null
function ac() {
  if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)()
  if (ctx.state === 'suspended') ctx.resume()
  return ctx
}

function env(c, t0, peak, attack, decay) {
  const g = c.createGain()
  g.gain.setValueAtTime(0.0001, t0)
  g.gain.exponentialRampToValueAtTime(peak, t0 + attack)
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + attack + decay)
  g.connect(c.destination)
  return g
}

function playFAH() {
  // short pitch-bent sawtooth "fah" formant blip
  const c = ac()
  const t = c.currentTime
  const o = c.createOscillator()
  o.type = 'sawtooth'
  o.frequency.setValueAtTime(320, t)
  o.frequency.exponentialRampToValueAtTime(170, t + 0.22)
  const f = c.createBiquadFilter()
  f.type = 'bandpass'
  f.Q.value = 4
  f.frequency.setValueAtTime(1000, t)
  f.frequency.exponentialRampToValueAtTime(450, t + 0.22)
  o.connect(f).connect(env(c, t, 0.5, 0.015, 0.24))
  o.start(t)
  o.stop(t + 0.3)
}

// component ------------------------------------------------------------------

export default function Soundboard({ open, onClose }) {
  const [sounds, setSounds] = useState([])

  useEffect(() => {
    // clips from public/sfx/manifest.json → [{name, file}]
    fetch('/sfx/manifest.json')
      .then((res) => (res.ok ? res.json() : []))
      .then((list) => {
        if (Array.isArray(list)) setSounds(list.filter((e) => e && e.name && e.file))
      })
      .catch(() => console.warn('[soundboard] no sfx manifest'))
  }, [])

  if (!open) return null

  return (
    <div className="soundboard glass">
      <div className="panel-head">
        <span className="panel-title">soundboard</span>
        <button className="btn btn-ghost btn-tiny" onClick={onClose}>
          close
        </button>
      </div>
      <div className="sound-grid">
        {sounds.length === 0 ? (
          <p className="settings-sub settings-sub-dim">
            No clips — add .mp3 files to public/sfx/ and list them in manifest.json.
          </p>
        ) : (
          sounds.map((s) => (
            <button
              key={s.file}
              className="btn sound-btn"
              onClick={() => new Audio(`/sfx/${s.file}`).play().catch((e) => console.warn('[soundboard]', e))}
            >
              {s.name}
            </button>
          ))
        )}
      </div>
    </div>
  )
}

// RAMPAGE audio is chosen in Settings (see lib/rampageAudio.js). playFAH is the
// "Beep" mode + the no-clips fallback, exported here so it lives with its patch.
export { playFAH }
