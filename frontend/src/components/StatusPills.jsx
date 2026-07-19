// Top-right status cluster. Reads straight off the /ws/ui state payload —
// every mock/offline mode is visible here, never silent.

function Pill({ tone, label, value, title }) {
  return (
    <div className={`pill pill-${tone}`} title={title}>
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

  // /dev/tty.usbmodem27330749722 -> "749722". The full path is too wide for the
  // top bar next to the logout button; the tail is enough to tell two boards apart
  // and the whole path is still in the title tooltip.
  const shortPort = (() => {
    const dev = hw?.picoPort?.split('/').pop()
    if (!dev) return null
    const bare = dev.replace(/^(tty|cu)\./, '')
    return bare.length > 8 ? bare.slice(-6) : bare
  })()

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
        label="arduino"
        value={hw?.mock ? 'MOCK' : hw?.pico ? shortPort || 'connected' : 'offline'}
        title={hw?.picoPort || undefined}
      />
      <Pill
        tone={!vitals ? 'red' : vitals.provider === 'presage' && !vitals.online ? 'amber' : 'green'}
        label="vitals"
        value={vitals ? `${vitals.provider} · ${vitals.bpm ?? '—'}` : 'offline'}
      />
    </div>
  )
}
