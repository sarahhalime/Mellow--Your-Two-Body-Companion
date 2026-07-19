import { useEffect, useRef, useState } from 'react'
import { authFetch } from '../lib/authFetch.js'

// Glass dashboard overlay: the demo failsafe surface. Everything the /ws/ui
// payload and GET /api/session/log know — session, vitals, hardware health,
// reflections, activity — projected big and legible. Absolutely positioned,
// never reflows the stage.

const MAX_SPARK = 60 // ~30s of samples at the 500ms broadcast cadence

function fmtDuration(ms) {
  if (ms == null || ms < 0) return '—'
  const s = Math.floor(ms / 1000)
  const m = Math.floor(s / 60)
  const h = Math.floor(m / 60)
  if (h > 0) return `${h}:${String(m % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
  return `${m}:${String(s % 60).padStart(2, '0')}`
}

function fmtAgo(ts, now) {
  const s = Math.max(0, Math.floor((now - ts) / 1000))
  if (s < 60) return `${s}s ago`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m ago`
  return `${Math.floor(m / 60)}h ago`
}

function Sparkline({ samples }) {
  const w = 120
  const h = 36
  if (samples.length < 2) return <svg className="dash-spark" width={w} height={h} />
  const min = Math.min(...samples)
  const max = Math.max(...samples)
  const span = Math.max(max - min, 1)
  const pts = samples
    .map((v, i) => {
      const x = (i / (samples.length - 1)) * (w - 4) + 2
      const y = h - 4 - ((v - min) / span) * (h - 8)
      return `${x.toFixed(1)},${y.toFixed(1)}`
    })
    .join(' ')
  return (
    <svg className="dash-spark" width={w} height={h} viewBox={`0 0 ${w} ${h}`}>
      <polyline points={pts} fill="none" stroke="var(--state-color)" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  )
}

function HealthRow({ tone, label, value }) {
  return (
    <div className="dash-health-row">
      <span className={`pill-dot dash-dot dash-dot-${tone}`} />
      <span className="dash-health-label">{label}</span>
      <span className={`dash-health-value dash-health-${tone}`}>{value}</span>
    </div>
  )
}

function SentimentBar({ sentiment }) {
  const s = Math.max(-1, Math.min(1, sentiment ?? 0))
  const color = s >= 0 ? 'var(--green)' : 'var(--red)'
  const half = Math.abs(s) * 50 // % of the bar on one side of center
  const left = s >= 0 ? 50 : 50 - half
  return (
    <span className="sentiment-bar" title={`sentiment ${s.toFixed(2)}`}>
      <span
        className="sentiment-fill"
        style={{ left: `${left}%`, width: `${half}%`, background: color }}
      />
    </span>
  )
}

export default function Dashboard({ open, onClose, data }) {
  const [now, setNow] = useState(Date.now())
  const [log, setLog] = useState([])
  const sparkRef = useRef([])

  const bpm = data?.bpm ?? data?.vitals?.bpm ?? null
  const session = data?.session
  // True session peak from the backend, not a max over the panel's short sample
  // window. Fall back to the live samples only if the backend hasn't sent one.
  const peakBpm = session?.peakBpm ?? (sparkRef.current.length ? Math.max(...sparkRef.current) : null)
  const det = data?.detections
  const hw = data?.hardware
  const vitals = data?.vitals

  // collect bpm samples client-side as the state payload streams in
  useEffect(() => {
    if (typeof bpm !== 'number') return
    const buf = sparkRef.current
    buf.push(bpm)
    if (buf.length > MAX_SPARK) buf.splice(0, buf.length - MAX_SPARK)
  }, [data, bpm])

  // 1s tick for live duration / streak / relative timestamps
  useEffect(() => {
    if (!open) return
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [open])

  // poll the session journal every 5s while open
  useEffect(() => {
    if (!open) return
    let cancelled = false
    const fetchLog = () => {
      authFetch('/api/session/log')
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
        .then((events) => {
          if (!cancelled && Array.isArray(events)) setLog(events)
        })
        .catch(() => {}) // backend down: keep the last snapshot, pills tell the story
    }
    fetchLog()
    const id = setInterval(fetchLog, 5000)
    return () => {
      cancelled = true
      clearInterval(id)
    }
  }, [open])

  if (!open) return null

  const sessionActive = !!session?.active
  const duration = sessionActive && session.startedAt ? now - session.startedAt : null

  // focus streak: time since the last phone grab (or session start if clean)
  const lastGrab = [...log].reverse().find((e) => e.type === 'phoneGrab')
  const streakSince = lastGrab?.ts ?? (sessionActive ? session.startedAt : null)
  const streak = streakSince ? now - streakSince : null

  const memos = log.filter((e) => e.type === 'memo' || e.type === 'reflection')
  const activity = log.filter((e) => e.type === 'state').slice(-8).reverse()
  // Same trim as the top-bar pill: /dev/tty.usbmodem27330749722 -> "749722".
  const shortPort = (() => {
    const dev = hw?.picoPort?.split('/').pop()
    if (!dev) return null
    const bare = dev.replace(/^(tty|cu)\./, '')
    return bare.length > 8 ? bare.slice(-6) : bare
  })()

  return (
    <aside className="dashboard glass">
      <div className="panel-head">
        <span className="panel-title">dashboard</span>
        <button className="btn btn-ghost btn-tiny" onClick={onClose}>
          close
        </button>
      </div>

      <div className="dash-grid">
        <section className="dash-section">
          <div className="dash-section-title">session</div>
          <div className="dash-stats">
            <div className="dash-stat">
              <span className="dash-stat-value">{sessionActive ? 'active' : 'inactive'}</span>
              <span className="dash-stat-label">status</span>
            </div>
            <div className="dash-stat">
              <span className="dash-stat-value">{fmtDuration(duration)}</span>
              <span className="dash-stat-label">duration</span>
            </div>
            <div className="dash-stat">
              <span className="dash-stat-value">{session?.phoneGrabs ?? 0}</span>
              <span className="dash-stat-label">phone grabs</span>
            </div>
            <div className="dash-stat">
              <span className="dash-stat-value">{fmtDuration(streak)}</span>
              <span className="dash-stat-label">focus streak</span>
            </div>
          </div>
        </section>

        <section className="dash-section">
          <div className="dash-section-title">vitals</div>
          <div className="dash-vitals">
            <div className="dash-bpm">
              {vitals?.measuring ? (
                <span className="dash-bpm-measuring">measuring…</span>
              ) : (
                <>
                  <span className="dash-bpm-number">{bpm ?? '—'}</span>
                  <span className="dash-bpm-unit">bpm</span>
                </>
              )}
            </div>
            <div className="dash-vitals-side">
              <span className="provider-tag">
                {vitals?.provider ?? 'offline'}
                {vitals?.measuring ? ' · warming up (~30s)' : ''}
              </span>
              <Sparkline samples={sparkRef.current} />
            </div>
          </div>
          {vitals?.provider === 'presage' && (
            <div className="dash-stats dash-stats-2">
              <div className="dash-stat">
                <span className="dash-stat-value">{peakBpm ?? '—'}</span>
                <span className="dash-stat-label">peak bpm</span>
              </div>
              <div className="dash-stat">
                <span className="dash-stat-value">{vitals.hrv ?? '—'}</span>
                <span className="dash-stat-label">hrv rmssd</span>
              </div>
            </div>
          )}
        </section>

        <section className="dash-section">
          <div className="dash-section-title">health</div>
          <HealthRow
            tone={det?.online ? 'green' : 'red'}
            label="sensor"
            value={det?.online ? det.source || 'online' : 'offline'}
          />
          <HealthRow
            tone={hw?.mock ? 'amber' : hw?.pico ? 'green' : 'red'}
            label="arduino"
            value={hw?.mock ? 'MOCK' : hw?.pico ? shortPort || 'connected' : 'offline'}
          />
          <HealthRow
            tone={
              !vitals ? 'red'
                : vitals.provider === 'mock' ? 'amber'
                : vitals.provider === 'presage' ? (vitals.online ? 'green' : 'amber')
                : 'green'
            }
            label="vitals"
            value={
              !vitals ? 'offline'
                : vitals.provider === 'presage' && !vitals.online ? 'presage (stale)'
                : vitals.provider
            }
          />
        </section>

        <section className="dash-section">
          <div className="dash-section-title">reflections</div>
          {memos.length === 0 && <div className="dash-empty">nothing yet</div>}
          <div className="dash-scroll">
            {memos.slice(-6).reverse().map((e, i) => (
              <div key={`${e.ts}-${i}`} className="dash-memo">
                <p className="dash-memo-text">
                  {e.type === 'reflection' ? `“${e.text}”` : e.text}
                </p>
                <div className="dash-memo-meta">
                  <span className="dash-memo-kind">{e.type}</span>
                  {e.type === 'reflection' && <SentimentBar sentiment={e.sentiment} />}
                  <span className="dash-time">{fmtAgo(e.ts, now)}</span>
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="dash-section dash-section-wide">
          <div className="dash-section-title">recent activity</div>
          {activity.length === 0 && <div className="dash-empty">no state changes yet</div>}
          <div className="dash-scroll">
            {activity.map((e, i) => (
              <div key={`${e.ts}-${i}`} className="dash-activity-row">
                <span className="dash-activity-states">
                  {e.from?.toLowerCase()} → <b>{e.to?.toLowerCase()}</b>
                </span>
                <span className="dash-time">{fmtAgo(e.ts, now)}</span>
              </div>
            ))}
          </div>
        </section>
      </div>
    </aside>
  )
}
