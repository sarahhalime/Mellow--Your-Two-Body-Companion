import { useEffect, useState } from 'react'

// Glass side panel: write a memo, backend replies with a warm reflection
// over the websocket ({"type":"reflection", ...}). Provider tag shows
// whether it came from Claude or the keyless heuristic fallback.

export default function MemoPanel({ open, onClose, reflection, send }) {
  const [text, setText] = useState('')
  const [waiting, setWaiting] = useState(false)

  // a new reflection arriving means our save round-tripped
  useEffect(() => {
    if (reflection) setWaiting(false)
  }, [reflection])

  if (!open) return null

  const save = () => {
    const trimmed = text.trim()
    if (!trimmed) return
    send({ type: 'memo', text: trimmed })
    setWaiting(true)
    setText('')
  }

  return (
    <aside className="memo-panel glass">
      <div className="panel-head">
        <span className="panel-title">check-in</span>
        <button className="btn btn-ghost btn-tiny" onClick={onClose}>
          close
        </button>
      </div>

      <label className="memo-question" htmlFor="memo-text">
        How are you feeling?
      </label>
      <textarea
        id="memo-text"
        className="memo-input"
        rows={4}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="a sentence or two…"
      />
      <button className="btn btn-primary memo-save" onClick={save} disabled={waiting}>
        {waiting ? 'Mellow is thinking…' : 'Save'}
      </button>

      {reflection && (
        <blockquote className="reflection">
          <p>“{reflection.text}”</p>
          <footer>
            <span className="provider-tag">{reflection.provider}</span>
          </footer>
        </blockquote>
      )}
    </aside>
  )
}
