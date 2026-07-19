import { useCallback, useEffect, useRef, useState } from 'react'
import { speak, onSpeakingChange } from '../lib/coach.js'
import { authFetch } from '../lib/authFetch.js'
import './VoiceCommand.css'

// Talk to Mellow — a real back-and-forth chat (POST /api/chat, backend/src/chat.js),
// not one-shot command classification. Push-to-talk mic, "hey mellow" wake mode, or
// the text input all feed the same conversation; Gemini decides each turn whether to
// just reply (e.g. ask "what are you working on?") or act (same intents /api/command
// used to classify alone). No GEMINI_API_KEY -> the backend quietly degrades to the
// old local matcher, so this stays a "basic commands" panel rather than breaking.

const SR = typeof window !== 'undefined'
  ? (window.SpeechRecognition || window.webkitSpeechRecognition)
  : null

// Background wake-word mode listens to EVERYTHING in the room, so unlike the
// push-to-talk stripWake() on the backend (which tolerates a bare "mellow"
// because the user already deliberately pressed a button), this requires an
// actual wake prefix to reduce false triggers from ambient conversation.
const WAKE_RE = /\b(hey|hi|hello|ok|okay|yo)[,]?\s+(mellow|melo|mallow)\b[,.:]?\s*/i
const WAKE_ARM_MS = 8000 // how long "heard you" stays armed waiting for the command

// intent -> the EXISTING /ws/ui message(s) (CONTRACTS.md contract 3). No new types.
function wsMessagesFor(intent, args) {
  switch (intent) {
    case 'start_session': {
      const msgs = [{ type: 'session', action: 'start' }]
      if (args?.goal) msgs.push({ type: 'goal', text: args.goal })
      return msgs
    }
    case 'end_session': return [{ type: 'session', action: 'end' }]
    case 'start_breathe': return [{ type: 'breathe', action: 'start' }]
    case 'stop_breathe': return [{ type: 'breathe', action: 'stop' }]
    case 'set_state': return args?.state ? [{ type: 'override', state: args.state }] : []
    case 'save_memo': return args?.text ? [{ type: 'memo', text: args.text }] : []
    case 'status_report': return [] // spoken only; nothing to change
    default: return []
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
}

let nextId = 1

export default function VoiceCommand({ send }) {
  const [listening, setListening] = useState(false)
  const [transcript, setTranscript] = useState('')
  const [messages, setMessages] = useState([]) // [{id, role:'user'|'mellow', text, label?, source?}]
  const [error, setError] = useState(null)
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [wakeMode, setWakeMode] = useState(false) // opt-in: off by default, never a surprise hot mic
  const [wakeStatus, setWakeStatus] = useState('off') // 'listening' | 'armed' | 'processing' | 'off'
  const recRef = useRef(null)
  const aliveRef = useRef(true)
  const logRef = useRef(null)

  // wake-word plumbing
  const wakeRecRef = useRef(null)
  const wantWakeRef = useRef(false)       // user's toggle intent, survives async restarts
  const pausedForSpeechRef = useRef(false) // true while Mellow is talking (coach.js hook)
  const armedRef = useRef(false)
  const armTimeoutRef = useRef(null)
  const restartTimerRef = useRef(null)
  const processedRef = useRef(0)          // ev.results indices already handled this rec session
  const failRef = useRef(0)

  // Re-arm on every mount: StrictMode mounts -> cleans up -> remounts in dev, so
  // a cleanup-only effect would leave aliveRef stuck false and silently swallow
  // every reply.
  useEffect(() => {
    aliveRef.current = true
    return () => {
      aliveRef.current = false
      try { recRef.current?.abort?.() } catch { /* already gone */ }
      try { wakeRecRef.current?.abort?.() } catch { /* already gone */ }
      clearTimeout(armTimeoutRef.current)
      clearTimeout(restartTimerRef.current)
    }
  }, [])

  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight
  }, [messages])

  const run = useCallback(async (text) => {
    const t = String(text || '').trim()
    if (!t) return
    const userId = nextId++
    setMessages((prev) => [...prev, { id: userId, role: 'user', text: t }])
    setBusy(true)
    setError(null)
    try {
      const res = await authFetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: t }),
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = await res.json()
      if (!aliveRef.current) return
      const label = data.intent === 'set_state'
        ? `override → ${String(data.args?.state || '').toLowerCase()}`
        : data.intent ? (LABELS[data.intent] || data.intent) : null
      setMessages((prev) => [...prev, {
        id: nextId++, role: 'mellow', text: data.reply || "...", label, source: data.source,
      }])
      for (const msg of wsMessagesFor(data.intent, data.args)) {
        try { send(msg) } catch (err) { console.warn('[chat] send failed:', err) }
      }
      if (data.reply) {
        try { speak(data.reply) } catch (err) { console.warn('[chat] speak failed:', err) }
      }
    } catch (err) {
      console.warn('[chat] failed:', err)
      if (aliveRef.current) setError('backend unreachable')
    } finally {
      if (aliveRef.current) setBusy(false)
    }
  }, [send])

  const resetConversation = useCallback(async () => {
    setMessages([])
    setError(null)
    try {
      await authFetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reset: true }),
      })
    } catch (err) {
      console.warn('[chat] reset failed:', err)
    }
  }, [])

  // ---- push-to-talk (one utterance per press) --------------------------

  const stopListening = useCallback(() => {
    try { recRef.current?.stop?.() } catch { /* already stopped */ }
  }, [])

  const startListening = useCallback(() => {
    if (!SR || recRef.current || wantWakeRef.current) return
    let rec
    try {
      rec = new SR()
    } catch (err) {
      console.warn('[chat] recognition unavailable:', err)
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
      setTranscript('')
    }
    recRef.current = rec
    setTranscript('')
    setError(null)
    try {
      rec.start()
      setListening(true)
    } catch (err) {
      console.warn('[chat] start failed:', err)
      recRef.current = null
      setError('mic unavailable — type instead')
    }
  }, [run])

  // ---- "hey mellow" wake-word mode (opt-in, always-listening) ----------
  // Chrome finalizes each spoken phrase (ev.results[i].isFinal) even while a
  // continuous session keeps running, so each final phrase is treated as one
  // utterance boundary — the same role rec.onend played for push-to-talk.

  const handleWakeSegment = useCallback((segment) => {
    if (!armedRef.current) {
      const m = WAKE_RE.exec(segment)
      if (!m) return // not addressed to Mellow — dropped, never sent anywhere
      const after = segment.slice(m.index + m[0].length).trim()
      if (after) {
        setWakeStatus('processing')
        run(after).then(() => { if (wantWakeRef.current) setWakeStatus('listening') })
        return
      }
      armedRef.current = true
      setWakeStatus('armed')
      clearTimeout(armTimeoutRef.current)
      armTimeoutRef.current = setTimeout(() => {
        armedRef.current = false
        if (wantWakeRef.current) setWakeStatus('listening')
      }, WAKE_ARM_MS)
    } else {
      clearTimeout(armTimeoutRef.current)
      armedRef.current = false
      setWakeStatus('processing')
      run(segment).then(() => { if (wantWakeRef.current) setWakeStatus('listening') })
    }
  }, [run])

  const startWakeRec = useCallback(() => {
    if (!SR || wakeRecRef.current || pausedForSpeechRef.current || !wantWakeRef.current) return
    let rec
    try {
      rec = new SR()
    } catch (err) {
      console.warn('[wake] recognition unavailable:', err)
      setError('mic unavailable for wake mode')
      wantWakeRef.current = false
      setWakeMode(false)
      return
    }
    rec.lang = 'en-US'
    rec.continuous = true    // stays open across many utterances
    rec.interimResults = false // only finalized phrases matter for wake detection
    rec.maxAlternatives = 1
    processedRef.current = 0

    rec.onresult = (ev) => {
      for (let i = processedRef.current; i < ev.results.length; i += 1) {
        const res = ev.results[i]
        if (!res.isFinal) continue
        processedRef.current = i + 1
        const segment = (res[0]?.transcript || '').trim()
        if (segment) handleWakeSegment(segment)
      }
    }
    rec.onerror = (ev) => {
      if (ev?.error === 'no-speech') return // just quiet in the room — not fatal
      console.warn('[wake] recognition error:', ev?.error)
      if (ev?.error === 'not-allowed' || ev?.error === 'service-not-allowed') {
        setError('mic blocked — wake mode off')
        wantWakeRef.current = false
        setWakeMode(false)
        return
      }
      failRef.current += 1
      if (failRef.current > 5) {
        setError('mic kept failing — wake mode off')
        wantWakeRef.current = false
        setWakeMode(false)
      }
    }
    rec.onend = () => {
      wakeRecRef.current = null
      if (!wantWakeRef.current || pausedForSpeechRef.current) return
      // Some browsers end a "continuous" session on their own after a stretch
      // of silence — restart transparently so listening feels unbroken.
      restartTimerRef.current = setTimeout(() => { if (wantWakeRef.current) startWakeRec() }, 250)
    }
    try {
      rec.start()
      wakeRecRef.current = rec
      failRef.current = 0
    } catch (err) {
      console.warn('[wake] start failed:', err)
    }
  }, [handleWakeSegment])

  // Duck the wake mic while Mellow is talking so it never hears itself.
  useEffect(() => {
    return onSpeakingChange((isSpeaking) => {
      pausedForSpeechRef.current = isSpeaking
      if (isSpeaking) {
        try { wakeRecRef.current?.stop?.() } catch { /* already stopped */ }
      } else if (wantWakeRef.current) {
        startWakeRec()
      }
    })
  }, [startWakeRec])

  const toggleWakeMode = useCallback(() => {
    setWakeMode((v) => !v)
  }, [])

  useEffect(() => {
    wantWakeRef.current = wakeMode
    if (wakeMode) {
      if (!SR) {
        setWakeMode(false)
        setError('voice not supported in this browser')
        return
      }
      stopListening() // mutually exclusive with push-to-talk (one mic session at a time)
      setError(null)
      armedRef.current = false
      setWakeStatus('listening')
      startWakeRec()
    } else {
      clearTimeout(armTimeoutRef.current)
      clearTimeout(restartTimerRef.current)
      armedRef.current = false
      setWakeStatus('off')
      try { wakeRecRef.current?.stop?.() } catch { /* already stopped */ }
      wakeRecRef.current = null
    }
  }, [wakeMode, startWakeRec, stopListening])

  const onSubmit = (e) => {
    e.preventDefault()
    const t = typed.trim()
    if (!t) return
    setTyped('')
    run(t)
  }

  const wakeStatusText = wakeStatus === 'armed'
    ? 'heard you — go ahead'
    : wakeStatus === 'processing'
      ? 'thinking…'
      : "listening for “hey mellow”…"

  return (
    <div className="voicecmd glass">
      <div className="voicecmd-head">
        <span className="voicecmd-title">talk to mellow</span>
        <div className="voicecmd-head-right">
          {SR ? (
            <span className="voicecmd-hint">
              {wakeMode ? 'wake mode' : listening ? 'listening…' : 'hold to talk'}
            </span>
          ) : (
            <span className="voicecmd-hint">type a message</span>
          )}
          {messages.length > 0 && (
            <button type="button" className="voicecmd-reset" title="Start a new conversation" onClick={resetConversation}>
              reset
            </button>
          )}
        </div>
      </div>

      {SR && (
        <button
          type="button"
          className={`voicecmd-wake-toggle ${wakeMode ? 'is-on' : ''}`}
          onClick={toggleWakeMode}
          title={wakeMode ? 'Stop always-listening for "hey mellow"' : 'Always listen for "hey mellow" (mic stays on)'}
        >
          <span className="voicecmd-mic-dot" />
          {wakeMode ? '"hey mellow" is on' : 'say "hey mellow" — off'}
        </button>
      )}

      {SR && wakeMode && (
        <div className={`voicecmd-wake-status is-${wakeStatus}`}>
          <span className="voicecmd-mic-dot" />
          {wakeStatusText}
        </div>
      )}

      {SR && !wakeMode && (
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

      {transcript && <div className="voicecmd-transcript">“{transcript}”</div>}

      {messages.length > 0 && (
        <div className="voicecmd-log" ref={logRef}>
          {messages.map((m) => (
            <div key={m.id} className={`voicecmd-bubble voicecmd-bubble-${m.role}`}>
              <span className="voicecmd-bubble-text">{m.text}</span>
              {m.role === 'mellow' && (m.label || m.source) && (
                <span className="voicecmd-bubble-meta">
                  {m.label && <span className="voicecmd-label">{m.label}</span>}
                  {m.source && <span className="voicecmd-source">{m.source}</span>}
                </span>
              )}
            </div>
          ))}
          {busy && <div className="voicecmd-bubble voicecmd-bubble-mellow is-thinking">…</div>}
        </div>
      )}

      <form className="voicecmd-form" onSubmit={onSubmit}>
        <input
          className="voicecmd-input"
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          placeholder={messages.length ? 'reply to mellow…' : 'e.g. "start a session"'}
          aria-label="Message Mellow"
        />
        <button type="submit" className="btn btn-tiny" disabled={busy || !typed.trim()}>
          send
        </button>
      </form>

      {error && <div className="voicecmd-error">{error}</div>}
    </div>
  )
}
