import { useEffect, useRef, useState, useCallback } from 'react'

// Reconnecting WebSocket hook for the backend UI channel (/ws/ui).
// Connects via location.host so the Vite dev proxy (or any same-origin
// deployment) handles routing. Exposes:
//   connected  — socket is open right now
//   data       — latest {"type":"state", ...} payload (null until first one)
//   reflection — latest {"type":"reflection", ...} payload (null until one arrives)
//   nag        — latest {"type":"nag", ...} focus-guard callout (null until one arrives)
//   say        — latest {"type":"say", ...} line to speak aloud (LCD mirror, break cues)
//   send(obj)  — JSON-stringify and send; no-op with a console.warn when closed
export function useMellowSocket() {
  const [connected, setConnected] = useState(false)
  const [data, setData] = useState(null)
  const [reflection, setReflection] = useState(null)
  const [nag, setNag] = useState(null)
  const [shake, setShake] = useState(null)
  const [say, setSay] = useState(null)
  const wsRef = useRef(null)
  const attemptsRef = useRef(0)

  useEffect(() => {
    // `closed` is per-effect-instance (NOT a shared ref): under StrictMode's
    // double mount, the first instance's socket must not resurrect itself after
    // the second instance resets state — each closure owns its own flag.
    let closed = false
    let retryTimer = null

    function connect() {
      const proto = location.protocol === 'https:' ? 'wss' : 'ws'
      const ws = new WebSocket(`${proto}://${location.host}/ws/ui`)
      wsRef.current = ws

      ws.onopen = () => {
        attemptsRef.current = 0
        setConnected(true)
      }

      ws.onmessage = (ev) => {
        let msg
        try {
          msg = JSON.parse(ev.data)
        } catch {
          console.warn('[ws] non-JSON message ignored:', ev.data)
          return
        }
        if (msg.type === 'state') setData(msg)
        else if (msg.type === 'reflection') setReflection({ ...msg, receivedAt: Date.now() })
        // Focus guard callout — new object every time so repeats still re-fire.
        else if (msg.type === 'nag') setNag({ ...msg, receivedAt: Date.now() })
        // Someone shook/picked up the physical blob — new object per event.
        else if (msg.type === 'shake') setShake({ ...msg, receivedAt: Date.now() })
        // Anything Mellow put on the LCD, mirrored to voice — new object per event.
        else if (msg.type === 'say') setSay({ ...msg, receivedAt: Date.now() })
      }

      ws.onclose = () => {
        setConnected(false)
        if (closed) return
        // exponential-ish backoff: 0.5s, 1s, 2s, 4s, then every 5s
        const delay = Math.min(500 * 2 ** attemptsRef.current, 5000)
        attemptsRef.current += 1
        retryTimer = setTimeout(connect, delay)
      }

      ws.onerror = () => ws.close()
    }

    connect()
    return () => {
      closed = true
      clearTimeout(retryTimer)
      wsRef.current?.close()
    }
  }, [])

  const send = useCallback((obj) => {
    const ws = wsRef.current
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(obj))
    } else {
      console.warn('[ws] not connected, dropped message:', obj)
    }
  }, [])

  return { connected, data, reflection, nag, shake, say, send }
}
