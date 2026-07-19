import { useCallback, useEffect, useRef, useState } from 'react'
import { speak } from '../lib/coach.js'
import { authFetch } from '../lib/authFetch.js'
import './VoiceCommand.css'

// Push-to-talk voice commands. Never always-listening: one utterance per press.
// SpeechRecognition needs network and is flaky, so the text input below is a
// first-class equal path — same POST /api/command, same dispatch, zero mic.

const SR = typeof window !== 'undefined'
  ? (window.SpeechRecognition || window.webkitSpeechRecognition)
  : null

// intent -> the EXISTING /ws/ui message (CONTRACTS.md contract 3). No new types.
function wsMessageFor(intent, args) {
  switch (intent) {
    case 'start_session': return { type: 'session', action: 'start' }
    case 'end_session': return { type: 'session', action: 'end' }
    case 'start_breathe': return { type: 'breathe', action: 'start' }
    case 'stop_breathe': return { type: 'breathe', action: 'stop' }
    case 'set_state': return args?.state ? { type: 'override', state: args.state } : null
    case 'save_memo': return args?.text ? { type: 'memo', text: args.text } : null
    case 'status_report': return null // spoken only; nothing to change
    default: return null
  }
}

const LABELS = {
  start_session: 'starting session',
  end_session: 'ending session',
  start_breathe: 'starting breathe',
  stop_breathe: 'stopping breathe',
  set_state: 'override',
  save_memo: 'saving memo',
  status_report: 'status report',
  unknown: 'not understood',
}

export default function VoiceCommand({ send }) {
  const [listening, setListening] = useState(false)
  const [transcript, setTranscript] = useState('')
  const [result, setResult] = useState(null) // {intent, label, say}
  const [error, setError] = useState(null)
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const recRef = useRef(null)
  const aliveRef = useRef(true)

  // Re-arm on every mount: StrictMode mounts -> cleans up -> remounts in dev, so
  // a cleanup-only effect would leave aliveRef stuck false and silently swallow
  // every command result.
  useEffect(() => {
    aliveRef.current = true
    return () => {
      aliveRef.current = false
      try { recRef.current?.abort?.() } catch { /* already gone */ }
    }
  }, [])

  const run = useCallback(async (text) => {
    const t = String(text || '').trim()
    if (!t) return
    setBusy(true)
    setError(null)
    try {
      const res = await authFetch('/api/command', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: t }),
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = await res.json()
      if (!aliveRef.current) return
      const label = data.intent === 'set_state'
        ? `override → ${String(data.args?.state || '').toLowerCase()}`
        : LABELS[data.intent] || data.intent
      setResult({ intent: data.intent, label, say: data.say, source: data.source })
      const msg = wsMessageFor(data.intent, data.args)
      if (msg) {
        try { send(msg) } catch (err) { console.warn('[voice] send failed:', err) }
      }
      if (data.say) {
        try { speak(data.say) } catch (err) { console.warn('[voice] speak failed:', err) }
      }
    } catch (err) {
      console.warn('[voice] command failed:', err)
      if (aliveRef.current) setError('backend unreachable')
    } finally {
      if (aliveRef.current) setBusy(false)
    }
  }, [send])

  const stopListening = useCallback(() => {
    try { recRef.current?.stop?.() } catch { /* already stopped */ }
  }, [])

  const startListening = useCallback(() => {
    if (!SR || recRef.current) return
    let rec
    try {
      rec = new SR()
    } catch (err) {
      console.warn('[voice] recognition unavailable:', err)
      setError('mic unavailable — type instead')
      return
    }
    rec.lang = 'en-US'
    rec.interimResults = true
    rec.continuous = false // one utterance, never a hot mic
    rec.maxAlternatives = 1

    let final = ''
    rec.onresult = (ev) => {
      let interim = ''
      for (let i = ev.resultIndex; i < ev.results.length; i += 1) {
        const chunk = ev.results[i][0].transcript
        if (ev.results[i].isFinal) final += chunk
        else interim += chunk
      }
      setTranscript((final + interim).trim())
    }
    rec.onerror = (ev) => {
      const kind = ev?.error === 'not-allowed' || ev?.error === 'service-not-allowed'
        ? 'mic blocked — type instead'
        : ev?.error === 'network'
          ? 'speech needs network — type instead'
          : `mic error (${ev?.error || 'unknown'}) — type instead`
      setError(kind)
    }
    rec.onend = () => {
      recRef.current = null
      setListening(false)
      const said = final.trim()
      if (said) run(said)
    }
    recRef.current = rec
    setTranscript('')
    setResult(null)
    setError(null)
    try {
      rec.start()
      setListening(true)
    } catch (err) {
      console.warn('[voice] start failed:', err)
      recRef.current = null
      setError('mic unavailable — type instead')
    }
  }, [run])

  const onSubmit = (e) => {
    e.preventDefault()
    const t = typed.trim()
    if (!t) return
    setTranscript(t)
    setResult(null)
    setTyped('')
    run(t)
  }

  return (
    <div className="voicecmd glass">
      <div className="voicecmd-head">
        <span className="voicecmd-title">talk to mellow</span>
        {SR ? (
          <span className="voicecmd-hint">{listening ? 'listening…' : 'hold to talk'}</span>
        ) : (
          <span className="voicecmd-hint">type a command</span>
        )}
      </div>

      {SR && (
        <button
          type="button"
          className={`voicecmd-mic ${listening ? 'is-live' : ''}`}
          onMouseDown={startListening}
          onMouseUp={stopListening}
          onMouseLeave={() => listening && stopListening()}
          onTouchStart={(e) => { e.preventDefault(); startListening() }}
          onTouchEnd={(e) => { e.preventDefault(); stopListening() }}
          onClick={() => { if (!listening && !recRef.current) startListening() }}
          title="Hold to talk, or click for one utterance"
        >
          <span className="voicecmd-mic-dot" />
          {listening ? 'Listening' : 'Hold to talk'}
        </button>
      )}

      <form className="voicecmd-form" onSubmit={onSubmit}>
        <input
          className="voicecmd-input"
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          placeholder='e.g. "start a session"'
          aria-label="Type a command for Mellow"
        />
        <button type="submit" className="btn btn-tiny" disabled={busy || !typed.trim()}>
          send
        </button>
      </form>

      {transcript && <div className="voicecmd-transcript">“{transcript}”</div>}

      {result && (
        <div className={`voicecmd-result ${result.intent === 'unknown' ? 'is-unknown' : ''}`}>
          <span className="voicecmd-arrow">→</span>
          <span className="voicecmd-label">{result.label}</span>
          {result.source && <span className="voicecmd-source">{result.source}</span>}
        </div>
      )}

      {result?.say && <div className="voicecmd-say">{result.say}</div>}
      {error && <div className="voicecmd-error">{error}</div>}
    </div>
  )
}
