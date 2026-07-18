// Top-right status cluster. Reads straight off the /ws/ui state payload —
// every mock/offline mode is visible here, never silent.

function Pill({ tone, label, value }) {
  return (
    <div className={`pill pill-${tone}`}>
      <span className="pill-dot" />
      <span className="pill-label">{label}</span>
      <span className="pill-value">{value}</span>
    </div>
  )
}

export default function StatusPills({ connected, data }) {
  const det = data?.detections
  const hw = data?.hardware
  const vitals = data?.vitals

  const shortPort = hw?.picoPort ? hw.picoPort.split('/').pop() : null

  return (
    <div className="status-pills">
      {!connected && <Pill tone="amber" label="backend" value="reconnecting…" />}
      <Pill
        tone={det?.online ? 'green' : 'red'}
        label="sensor"
        value={det?.online ? det.source || 'online' : 'offline'}
      />
      <Pill
        tone={hw?.mock ? 'amber' : hw?.pico ? 'green' : 'red'}
        label="pico"
        value={hw?.mock ? 'MOCK' : hw?.pico ? shortPort || 'connected' : 'offline'}
      />
      <Pill
        tone={!vitals ? 'red' : vitals.provider === 'presage' && !vitals.online ? 'amber' : 'green'}
        label="vitals"
        value={vitals ? `${vitals.provider} · ${vitals.bpm ?? '—'}` : 'offline'}
      />
    </div>
  )
}
