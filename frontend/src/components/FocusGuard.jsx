// Focus guard UI: declare what you're working on, then a live chip showing
// whether what's actually in front of you matches. When the backend sends a
// {"type":"nag"} callout, Mellow says it out loud (existing coach.js) and a
// toast shows the quip. Everything is position:fixed — never reflows the page.
import { useEffect, useRef, useState } from 'react'
import { speak } from '../lib/coach.js'
import './FocusGuard.css'

const TOAST_MS = 6000

export default function FocusGuard({ data, nag, send }) {
  const session = data?.session
  const focus = data?.focus
  const active = Boolean(session?.active)
  const goal = session?.goal ?? ''

  const [draft, setDraft] = useState('')
  const [editing, setEditing] = useState(false)
  const [toast, setToast] = useState(null)
  const lastNagAt = useRef(0)

  // Speak + show each callout exactly once (receivedAt makes repeats distinct).
  useEffect(() => {
    if (!nag?.receivedAt || nag.receivedAt === lastNagAt.current) return
    lastNagAt.current = nag.receivedAt
    if (nag.text) speak(nag.text)
    setToast(nag)
    const t = setTimeout(() => setToast(null), TOAST_MS)
    return () => clearTimeout(t)
  }, [nag])

  // A fresh session with no goal yet: ask for one.
  const asking = active && (!goal || editing)

  const submit = (e) => {
    e.preventDefault()
    const text = draft.trim()
    if (!text) return
    send({ type: 'goal', text })
    setDraft('')
    setEditing(false)
  }

  if (!active) return null

  const where = focus?.url ? hostOf(focus.url) : focus?.app
  const related = focus?.related !== false
  const dotClass = !focus?.watching ? 'idle' : related ? 'on' : 'off'

  return (
    <>
      {asking ? (
        <form className="fg-goal-ask glass" onSubmit={submit}>
          <span className="fg-label">what are you working on?</span>
          <input
            className="fg-input"
            autoFocus
            value={draft}
            placeholder="CSC207 assignment 3"
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') { setEditing(false); setDraft('') }
            }}
          />
          <button className="btn btn-primary btn-tiny" type="submit">set</button>
        </form>
      ) : (
        <div className={`fg-chip glass ${dotClass}`}>
          <span className="fg-dot" />
          <span className="fg-goal">{goal}</span>
          {focus?.watching && where && <span className="fg-app">· {where}</span>}
          <button
            className="fg-edit"
            title="change goal"
            onClick={() => { setDraft(goal); setEditing(true) }}
          >
            edit
          </button>
        </div>
      )}

      {toast && (
        <div className="fg-toast glass">
          {toast.text}
          {(toast.url || toast.app) && (
            <span className="fg-toast-where">
              {toast.url ? hostOf(toast.url) : toast.app}
            </span>
          )}
        </div>
      )}
    </>
  )
}

function hostOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}
