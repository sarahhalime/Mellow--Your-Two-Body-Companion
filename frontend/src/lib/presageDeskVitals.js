import { useEffect, useRef } from 'react'

// Real, on-device contactless vitals (bpm, breathing rate, HRV) inside the
// Electron desk-mode shell. Camera capture + SmartSpectra processing happen
// entirely in this renderer (@smartspectra/node-sdk/renderer); parsed
// readings are POSTed to the same Contract-4 endpoint the Python REST
// sidecar (hardware/presage-vitals/, parked pending a Presage-side fix —
// see its README) would also feed: backend/src/vitals.js doesn't care which
// sender it came from.
//
// window.mellowDesk (desktop/preload.js) only exists inside the Electron
// desk-mode window — a plain browser tab has no such bridge, so this hook
// silently no-ops there. Safe to call unconditionally (rules of hooks).
//
// `onPresenceChange('away' | 'present')` — debounced face-presence signal,
// derived from the SDK's own `validationStatus` code (kNoFaceFound = 1 is
// the ONLY code that means absence; every other code, including
// kChestNotVisible/kFaceNotCentered/etc, still means a face is present, just
// under imperfect conditions). Fires only on edge transitions, never per
// frame. Grace periods are intentionally asymmetric: slow (10s) to declare
// "left", quick (3s) to declare "back" — a stale "still away" reads far
// worse than a slightly-late "away".
const AWAY_GRACE_MS = 10000
const PRESENT_CONFIRM_MS = 3000

export function usePresageDeskVitals(onPresenceChange) {
  const onPresenceChangeRef = useRef(onPresenceChange)
  onPresenceChangeRef.current = onPresenceChange

  useEffect(() => {
    if (!window.mellowDesk?.getPresageApiKey) return
    let cancelled = false
    let sdk = null

    // Debounce state for the validationStatus -> away/present edge signal.
    let noFaceSince = null
    let presentSince = null
    let away = false

    async function start() {
      const apiKey = await window.mellowDesk.getPresageApiKey()
      if (cancelled) return
      if (!apiKey) {
        console.warn('[presage] no PRESAGE_API_KEY in .env -- desk-mode vitals disabled')
        return
      }

      // NOTE: breathingMetrics/cardioMetrics come from the SAME '/renderer'
      // entry point as SmartSpectraSDK here, not the bare '@smartspectra/
      // node-sdk' root import the docs show for Node main-process code --
      // the root package's index.js eagerly loads koffi (native bindings),
      // which breaks when Vite bundles it for this browser-side renderer.
      // '/renderer' and '/messages' both re-export from the same plain
      // constants/generated-proto modules, so they stay bundler-safe.
      const [{ SmartSpectraSDK, breathingMetrics, cardioMetrics }, { decodeMetrics }] = await Promise.all([
        import('@smartspectra/node-sdk/renderer'),
        import('@smartspectra/node-sdk/messages'),
      ])
      if (cancelled) return

      sdk = new SmartSpectraSDK({
        apiKey,
        requestedMetrics: [...breathingMetrics, ...cardioMetrics],
      })

      sdk.on('metrics', (buf) => {
        const m = decodeMetrics(buf)
        const bpm = m.cardio?.pulseRate?.at(-1)?.value
        const rr = m.breathing?.rate?.at(-1)?.value
        const hrv = m.cardio?.hrv?.at(-1)?.rmssd
        if (typeof bpm !== 'number') return

        fetch('/api/vitals/presage', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ bpm, rr, hrv }),
        }).catch(() => {}) // backend down: vitals.js just shows stale, never crash the overlay
      })

      sdk.on('validationStatus', (code, _ts, hint) => {
        if (hint) console.log('[presage]', hint)

        const now = Date.now()
        if (code === 1) { // kNoFaceFound -- the only code that means absence
          presentSince = null
          noFaceSince ??= now
        } else {
          noFaceSince = null
          presentSince ??= now
        }

        if (!away && noFaceSince && now - noFaceSince >= AWAY_GRACE_MS) {
          away = true
          onPresenceChangeRef.current?.('away')
        } else if (away && presentSince && now - presentSince >= PRESENT_CONFIRM_MS) {
          away = false
          onPresenceChangeRef.current?.('present')
        }
      })
      sdk.on('error', (code, message) => {
        console.error('[presage] error', code, message)
      })

      try {
        await sdk.start()
      } catch (err) {
        console.error('[presage] start failed:', err)
      }
    }

    start()

    return () => {
      cancelled = true
      sdk?.destroy()
    }
  }, [])
}
