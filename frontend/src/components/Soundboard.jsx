import { useEffect, useState } from 'react'

// Meme soundboard. Built-in sounds are synthesized with WebAudio (no files,
// no network). Extra sounds can be dropped into public/sfx/ + listed in
// manifest.json — see public/sfx/README.md.

let ctx = null
function ac() {
  if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)()
  if (ctx.state === 'suspended') ctx.resume()
  return ctx
}

// tiny helpers ---------------------------------------------------------------

function env(c, t0, peak, attack, decay) {
  const g = c.createGain()
  g.gain.setValueAtTime(0.0001, t0)
  g.gain.exponentialRampToValueAtTime(peak, t0 + attack)
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + attack + decay)
  g.connect(c.destination)
  return g
}

function noiseBuffer(c, seconds) {
  const buf = c.createBuffer(1, c.sampleRate * seconds, c.sampleRate)
  const data = buf.getChannelData(0)
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1
  return buf
}

// patches --------------------------------------------------------------------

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

function playBRUH() {
  // two detuned squares dropping an octave — deadpan "bruh"
  const c = ac()
  const t = c.currentTime
  const g = env(c, t, 0.35, 0.02, 0.3)
  for (const det of [0, -12]) {
    const o = c.createOscillator()
    o.type = 'square'
    o.frequency.setValueAtTime(190 * Math.pow(2, det / 1200), t)
    o.frequency.exponentialRampToValueAtTime(92, t + 0.28)
    const f = c.createBiquadFilter()
    f.type = 'lowpass'
    f.frequency.value = 900
    o.connect(f).connect(g)
    o.start(t)
    o.stop(t + 0.35)
  }
}

function playBOOM() {
  // low sine drop + a burst of filtered noise
  const c = ac()
  const t = c.currentTime
  const o = c.createOscillator()
  o.type = 'sine'
  o.frequency.setValueAtTime(130, t)
  o.frequency.exponentialRampToValueAtTime(38, t + 0.6)
  o.connect(env(c, t, 0.9, 0.01, 0.65))
  o.start(t)
  o.stop(t + 0.7)

  const n = c.createBufferSource()
  n.buffer = noiseBuffer(c, 0.4)
  const f = c.createBiquadFilter()
  f.type = 'lowpass'
  f.frequency.setValueAtTime(1600, t)
  f.frequency.exponentialRampToValueAtTime(120, t + 0.35)
  n.connect(f).connect(env(c, t, 0.5, 0.005, 0.35))
  n.start(t)
}

function playAIRHORN() {
  // detuned saw stack with a pitch rise, doot-doot-dooooot
  const c = ac()
  const t = c.currentTime
  const hits = [
    [0, 0.14],
    [0.2, 0.14],
    [0.4, 0.55],
  ]
  for (const [off, dur] of hits) {
    const g = env(c, t + off, 0.28, 0.01, dur)
    for (const det of [-15, 0, 15]) {
      const o = c.createOscillator()
      o.type = 'sawtooth'
      const base = 415 * Math.pow(2, det / 1200)
      o.frequency.setValueAtTime(base, t + off)
      o.frequency.linearRampToValueAtTime(base * 1.14, t + off + dur)
      o.connect(g)
      o.start(t + off)
      o.stop(t + off + dur + 0.05)
    }
  }
}

function playWOMP() {
  // descending square through a closing lowpass — sad dubstep womp
  const c = ac()
  const t = c.currentTime
  const o = c.createOscillator()
  o.type = 'square'
  o.frequency.setValueAtTime(220, t)
  o.frequency.exponentialRampToValueAtTime(55, t + 0.5)
  const f = c.createBiquadFilter()
  f.type = 'lowpass'
  f.Q.value = 8
  f.frequency.setValueAtTime(1400, t)
  f.frequency.exponentialRampToValueAtTime(120, t + 0.5)
  o.connect(f).connect(env(c, t, 0.4, 0.02, 0.52))
  o.start(t)
  o.stop(t + 0.6)
}

const BUILTIN = [
  { name: 'FAH', play: playFAH },
  { name: 'BRUH', play: playBRUH },
  { name: 'BOOM', play: playBOOM },
  { name: 'AIRHORN', play: playAIRHORN },
  { name: 'WOMP', play: playWOMP },
]

// component ------------------------------------------------------------------

export default function Soundboard({ open, onClose }) {
  const [extras, setExtras] = useState([])

  useEffect(() => {
    // optional drop-in sounds: public/sfx/manifest.json → [{name, file}]
    fetch('/sfx/manifest.json')
      .then((res) => (res.ok ? res.json() : []))
      .then((list) => {
        if (Array.isArray(list)) setExtras(list.filter((e) => e && e.name && e.file))
      })
      .catch(() => console.warn('[soundboard] no sfx manifest, built-ins only'))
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
        {BUILTIN.map((s) => (
          <button key={s.name} className="btn sound-btn" onClick={s.play}>
            {s.name}
          </button>
        ))}
        {extras.map((s) => (
          <button
            key={s.file}
            className="btn sound-btn"
            onClick={() => new Audio(`/sfx/${s.file}`).play().catch((e) => console.warn('[soundboard]', e))}
          >
            {s.name}
          </button>
        ))}
      </div>
    </div>
  )
}

// RAMPAGE auto-fires FAH (see App.jsx). Exported here so the sound lives with
// its siblings. Note: WebAudio unlocks on first user gesture — by demo time
// someone has clicked Start session, so the auto-fire is audible.
export { playFAH }
