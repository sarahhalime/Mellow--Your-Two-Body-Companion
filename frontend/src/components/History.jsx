import { useEffect, useState } from 'react'
import { authFetch } from '../lib/authFetch.js'
import './History.css'

// Mellow's memory: cross-session history from /api/history (+ /api/history/subjects).
// Absolutely positioned overlay — never reflows the stage.

function fmtDuration(ms) {
  if (!ms || ms < 0) return '—'
  const m = Math.round(ms / 60000)
  if (m < 60) return `${m}m`
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`
}

function fmtDate(ts) {
  if (!ts) return '—'
  const d = new Date(ts)
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) +
    ' · ' + d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
}

function sentimentColor(s) {
  if (typeof s !== 'number') return 'var(--ink-dim)'
  return s >= 0.15 ? 'var(--green)' : s <= -0.15 ? 'var(--red)' : 'var(--amber)'
}

// heart-rate intensity as a 0..100 bar: 60bpm floor → 180bpm full
function bpmPct(bpm) {
  if (typeof bpm !== 'number') return 0
  return Math.max(2, Math.min(100, Math.round(((bpm - 60) / 120) * 100)))
}

function headline(subjects) {
  const top = subjects[0]
  if (!top) return null
  const bits = []
  bits.push(`${top.sessions} session${top.sessions === 1 ? '' : 's'}`)
  if (typeof top.avgBpm === 'number') bits.push(`${top.avgBpm} avg bpm`)
  if (top.phoneGrabs > 0) bits.push(`${top.phoneGrabs} phone grab${top.phoneGrabs === 1 ? '' : 's'}`)
  return { subject: top.subject, peak: top.maxBpm, detail: bits.join(' · ') }
}

export default function History({ open, onClose }) {
  const [sessions, setSessions] = useState([])
  const [subjects, setSubjects] = useState([])
  const [loading, setLoading] = useState(true)
  const [source, setSource] = useState(null)

  useEffect(() => {
    if (!open) return
    let cancelled = false
    setLoading(true)
    const json = (r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`)))
    Promise.all([
      authFetch('/api/history?limit=40').then(json).catch(() => ({ sessions: [] })),
      authFetch('/api/history/subjects').then(json).catch(() => ({ subjects: [] })),
    ]).then(([h, s]) => {
      if (cancelled) return
      setSessions(Array.isArray(h.sessions) ? h.sessions : [])
      setSubjects(Array.isArray(s.subjects) ? s.subjects : [])
      setSource(h.source ?? null)
      setLoading(false)
    })
    return () => { cancelled = true }
  }, [open])

  if (!open) return null

  // Rank subjects by highest heart rate reached (peak bpm), not stress score.
  const ranked = [...subjects].sort((a, b) => (b.maxBpm ?? -1) - (a.maxBpm ?? -1))
  const head = headline(ranked)
  const empty = !loading && sessions.length === 0

  return (
    <aside className="history glass">
      <div className="panel-head">
        <span className="panel-title">memory</span>
        <div className="hist-head-right">
          {source && <span className="hist-source">{source}</span>}
          <button className="btn btn-ghost btn-tiny" onClick={onClose}>close</button>
        </div>
      </div>

      <div className="hist-scroll">
        {loading && <div className="hist-empty">remembering…</div>}

        {empty && (
          <div className="hist-empty">
            no sessions yet — finish one and Mellow will start remembering
          </div>
        )}

        {!loading && head && (
          <section className="hist-section">
            <div className="hist-headline">
              Your heart races hardest doing <b>{head.subject}</b>
              <span className="hist-headline-detail">
                {typeof head.peak === 'number' ? `${head.peak} peak bpm · ` : ''}{head.detail}
              </span>
            </div>
          </section>
        )}

        {!loading && ranked.length > 0 && (
          <section className="hist-section">
            <div className="hist-section-title">by subject · peak heart rate</div>
            {ranked.map((s) => (
              <div key={s.subject} className="hist-subject">
                <div className="hist-subject-top">
                  <span className="hist-subject-name">{s.subject}</span>
                  <span className="hist-subject-score">
                    {typeof s.maxBpm === 'number' ? s.maxBpm : '—'}
                    <small className="hist-score-unit"> peak</small>
                  </span>
                </div>
                <span className="hist-bar">
                  <span className="hist-bar-fill" style={{ width: `${bpmPct(s.maxBpm)}%` }} />
                </span>
                <div className="hist-subject-meta">
                  <span>{s.sessions} session{s.sessions === 1 ? '' : 's'}</span>
                  <span>{fmtDuration(s.totalFocusMs)} focus</span>
                  {typeof s.avgBpm === 'number' && <span>{s.avgBpm} avg bpm</span>}
                  {typeof s.avgHrv === 'number' && <span>hrv {s.avgHrv}</span>}
                  <span>stress {s.stressScore}</span>
                  <span style={{ color: sentimentColor(s.avgSentiment) }}>
                    {typeof s.avgSentiment === 'number' ? `mood ${s.avgSentiment.toFixed(2)}` : 'no mood'}
                  </span>
                  {s.totalAwayCount > 0 && (
                    <span>{s.totalAwayCount}× away · {fmtDuration(s.totalAwaySeconds * 1000)}</span>
                  )}
                </div>
              </div>
            ))}
          </section>
        )}

        {!loading && sessions.length > 0 && (
          <section className="hist-section">
            <div className="hist-section-title">sessions</div>
            {sessions.map((s) => (
              <div key={s._id} className="hist-session">
                <div className="hist-session-top">
                  <span className="hist-session-subject">{s.subject}</span>
                  <span className="hist-session-date">{fmtDate(s.startedAt)}</span>
                </div>
                <div className="hist-session-meta">
                  <span>{fmtDuration(s.durationMs)}</span>
                  <span>{s.phoneGrabs} grab{s.phoneGrabs === 1 ? '' : 's'}</span>
                  {typeof s.bpm?.max === 'number' && <span>{s.bpm.max} peak bpm</span>}
                  {typeof s.bpm?.avg === 'number' && <span>{s.bpm.avg} avg</span>}
                  {typeof s.hrv?.avg === 'number' && <span>hrv {s.hrv.avg}</span>}
                  {s.stressEvents > 0 && <span className="hist-stress">{s.stressEvents} stress</span>}
                  {s.awayCount > 0 && (
                    <span>{s.awayCount}× away · {fmtDuration(s.awaySeconds * 1000)}</span>
                  )}
                </div>
                {(s.reflections || []).slice(-1).map((r, i) => (
                  <p
                    key={i}
                    className="hist-reflection"
                    style={{ borderLeftColor: sentimentColor(r.sentiment) }}
                  >
                    “{r.text}”
                  </p>
                ))}
              </div>
            ))}
          </section>
        )}
      </div>
    </aside>
  )
}
