# MELLOW — Interface Contracts (SOURCE OF TRUTH)

> If you change anything in this file, you MUST update every side of that contract
> (backend, frontend, `hardware/pico`, `hardware/qnx`, `hardware/fallback-mediapipe`,
> `hardware/presage-vitals`) in the same commit. When code and this file disagree,
> this file wins.

## Ports & addresses

| Thing | Where |
|---|---|
| Backend HTTP + WebSockets | `http://localhost:3001` |
| UI WebSocket | `ws://localhost:3001/ws/ui` |
| Sensor WebSocket (QNX Pi option A) | `ws://<laptop-ip>:3001/ws/sensor` |
| Sensor UDP (QNX Pi option B — dead simple) | UDP port `5005` on the laptop |
| Frontend dev server | `http://localhost:5173` (proxies `/api` and `/ws` → 3001) |
| Pico serial | USB, `115200` baud, auto-detected (`/dev/tty.usbmodem*`, Raspberry Pi VID `2e8a`) |

The demo runs on a **phone hotspot** — the Pi and the demo laptop must be on the same
network. Rehearse on the hotspot, demo on the hotspot.

## Contract 1 — Sensor → backend (QNX Pi, or MediaPipe fallback)

JSON, sent **≥ 2×/second**, over UDP datagram to port `5005` OR as a WebSocket text
message to `/ws/sensor`. Same shape either way:

```json
{"person": true, "phone": false, "conf": 0.83, "source": "qnx", "ts": 1721260000000}
```

- `person` (bool, required) — a person is in frame
- `phone` (bool, required) — a cell phone is in frame
- `conf` (float 0–1, optional) — confidence of the strongest detection
- `source` (string, optional) — `"qnx"` or `"mediapipe"`
- `ts` (ms epoch, optional)

Backend marks the sensor **offline** if nothing has arrived for 3 s (state freezes,
UI shows the red pill — the demo does not crash).

## Contract 2 — Backend → Pico (USB serial, 115200 baud)

One command per line (`\n`-terminated ASCII):

| Command | Meaning | Body performance |
|---|---|---|
| `M` | meditate | slow warm amber glow |
| `P` | peek | dim white |
| `S` | stare | sharp white + low buzzer hum (+ slow servo turn) |
| `R` | rampage | red strobe + chaos beeps (+ servo shake) |
| `B` | breathe | 4 s in / 4 s out blue fade |
| `H<bpm>` | live heartbeat | pulse LED at that BPM (e.g. `H72`) |

Unknown lines are ignored by the Pico (never crash the body).

## Contract 3 — Backend ⇄ frontend (`/ws/ui`)

### Backend → frontend

Broadcast on every change **and** every 500 ms:

```json
{
  "type": "state",
  "state": "MEDITATE",
  "bpm": 72,
  "detections": {"person": true, "phone": false, "conf": 0.83, "source": "qnx", "ageMs": 120, "online": true},
  "hardware": {"pico": true, "picoPort": "/dev/tty.usbmodem14201", "mock": false},
  "vitals": {"provider": "mock", "bpm": 72, "rr": null, "hrv": null, "online": true},
  "session": {
    "active": true, "startedAt": 1721260000000, "phoneGrabs": 2,
    "away": false, "awaySeconds": 0, "awayCount": 0
  },
  "override": null
}
```

`session.away`/`awaySeconds`/`awayCount` — Presage face-presence accountability
(desk-mode SmartSpectra webcam, not the QNX sensor above). `away` is the
current debounced state; `awaySeconds`/`awayCount` accumulate across the
session, finalized when the user returns or the session ends.

`state` ∈ `MEDITATE | PEEK | STARE | RAMPAGE | HEARTBEAT | BREATHE`.

`vitals.rr` (breathing rate, rpm) and `vitals.hrv` (RMSSD, ms) are `null` until
a `presage` reading arrives. `vitals.online` is always `true` for `mock`/`manual`;
for `presage` it's `true` only while a reading has landed within
`PRESAGE_STALE_MS` (`backend/src/config.js`) — the UI shows "presage (stale)"
otherwise, same honesty rule as the sensor pill.

After a memo is saved:

```json
{"type": "reflection", "text": "...", "sentiment": 0.4, "provider": "anthropic"}
```

`provider` ∈ `anthropic | heuristic` (heuristic = keyless fallback, clearly labeled).

### Frontend → backend

```json
{"type": "session", "action": "start"}          // or "end"
{"type": "override", "state": "RAMPAGE"}        // force a state (demo insurance); {"state": null} clears
{"type": "breathe", "action": "start"}          // or "stop"
{"type": "vitals", "action": "manual", "bpm": 88}   // manual BPM override; {"action":"auto"} returns to provider
{"type": "memo", "text": "..."}                 // save memo → backend replies with "reflection"
{"type": "presence", "state": "away"}           // or "present" — debounced Presage face-presence (see below)
```

**Face-presence debounce contract** (`frontend/src/lib/presageDeskVitals.js`):
the desk-mode SmartSpectra hook watches `validationStatus` — only code `1`
(`kNoFaceFound`) means absence; every other code (including
`kChestNotVisible`, `kFaceNotCentered`, etc.) still means a face is present,
just under imperfect conditions. `kNoFaceFound` held continuously for 10s →
sends `{"type":"presence","state":"away"}`; any other code held continuously
for 3s while away → sends `{"state":"present"}`. The backend then adds a
short (2s, `AWAY_RAMPAGE_MS`) confirm before summoning the user back with
`RAMPAGE` — see the state machine section below.

## Contract 4 — Presage vitals sender → backend (HTTP POST)

`hardware/presage-vitals/presage_sender.py` owns the laptop webcam, records
rolling clips, sends each to the Presage Physiology API
(`presage_technologies` Python client), and posts the parsed result here once
per clip (**not** a fixed Hz — one clip length, plus however long that clip
takes Presage to process, which live testing showed can be a few minutes,
not seconds):

```
POST http://localhost:3001/api/vitals/presage
{"bpm": 72, "rr": 14, "hrv": 45.2}
```

- `bpm` (number, required) — pulse rate; packet is dropped (logged, not fatal)
  if missing/non-numeric
- `rr` (number, optional) — breathing rate, rpm
- `hrv` (number, optional) — HRV RMSSD, ms

Only consumed when `VITALS_PROVIDER=presage`. Backend never fabricates a
reading: `vitals.js` holds the last real value between clips and marks
`vitals.online = false` once `PRESAGE_STALE_MS` has passed with nothing new.

## State machine (backend-owned, thresholds in `backend/src/config.js`)

- session inactive → `MEDITATE` (calm idle)
- `person && !phone` → `MEDITATE`
- `session.away` (Presage face-presence, debounced ~10s in the frontend hook)
  → after a short confirm (`AWAY_RAMPAGE_MS`) → `RAMPAGE`, independent of the
  QNX sensor; does not increment `phoneGrabs` (tracked separately as
  `awayCount`/`awaySeconds` so the two causes stay distinguishable)
- phone visible < 1.5 s → `PEEK`
- phone visible 1.5–4 s → `STARE`
- phone visible > 4 s → `RAMPAGE` (min 3 s, increments `phoneGrabs`)
- phone gone after rampage → `HEARTBEAT` (live `H<bpm>` streams to the Pico)
- in `HEARTBEAT`, bpm ≥ 85 for 3 s → frontend shows "breathe with me" prompt
- `BREATHE` (user-started or accepted prompt) → sends `B`; bpm < 75 or user stop → `MEDITATE` + memo prompt
- manual `override` beats everything until cleared

## HTTP endpoints (backend)

- `GET /api/status` — health: state, pico, sensor, vitals provider
- `POST /api/tts` `{"text": "..."}` — ElevenLabs mp3 stream if `ELEVENLABS_API_KEY` set, else `204` (frontend falls back to browser `speechSynthesis`)
- `POST /api/reflect` `{"text": "..."}` — same engine the memo path uses
- `GET /api/session/log` — this session's events (JSONL-backed)
- `POST /api/vitals/presage` `{"bpm": 72, "rr": 14, "hrv": 45.2}` — Contract 4, real vitals ingest
