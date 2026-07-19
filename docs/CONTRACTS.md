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
| Body serial | USB, `115200` baud, auto-detected by vendor id — Pico `2e8a`, Arduino `2341`/`2a03`/`1a86`/`0403` — else first USB serial path. `PICO_PORT` overrides. |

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

## Contract 2 — Backend → body board (USB serial, 115200 baud)

Board-agnostic: `hardware/pico/main.py` (MicroPython) and
`hardware/arduino-uno/` (Arduino C) both implement it, and the backend cannot
tell them apart. One command per line (`\n`-terminated ASCII):

| Command | Meaning | Body performance |
|---|---|---|
| `I` | idle / awake | same calm glow as `M`, LCD reads "MELLOW is awake / ready to start?" — sent when no session is running |
| `M` | meditate | slow warm amber glow |
| `P` | peek | dim white |
| `S` | stare | sharp white + low buzzer hum (+ slow servo turn) |
| `R` | rampage | red strobe + chaos beeps (+ servo shake) |
| `B` | breathe | 4 s in / 4 s out blue fade |
| `H<bpm>` | live heartbeat | pulse LED at that BPM (e.g. `H72`) |
| `A1` | break-time alert | one-shot vibro+buzzer cue + LCD "break time!", then resume current state |
| `A2` | break-over alert | one-shot cue + LCD "break's over!" |
| `L<text>` | LCD message | show up to 16 chars on the LCD's second line for ~5 s (context lines) |

Unknown lines are ignored by the Pico (never crash the body).

### Body → backend (upstream, same serial port — OPTIONAL)

A body with sensors (the UNO Q + Modulino build) may emit telemetry lines
~2×/second; a silent body is fully valid, and the backend ignores any line that
isn't a well-formed `T:{...}` (boot logs, noise, partial lines — symmetry with
the body's own unknown-input rule):

```
T:{"dist":7,"b1":0,"b2":0,"b3":1,"shake":0}
```

- `dist` — cm from the ToF behind the **phone stand** to the nearest object,
  `-1` = no reading. When the phone-stand feature is ON (`prefs.phoneStand`),
  `dist < 12` means the phone is docked; during an active non-break session an
  undocked phone is treated exactly like a camera phone detection (→ rampage
  until re-docked). When the feature is OFF, `dist` is ignored.
  Physical presence ("did you leave the desk") comes from **Presage**
  (desk-mode SmartSpectra webcam, `session.away`), not this sensor — see
  Contract 3 and the state machine section below. The QNX/MediaPipe
  `person` flag above is not used for absence detection.
- `b1/b2/b3` — momentary button states (1 = held). Press edges:
  **b1** start session · **b2** break start/skip (pomodoro) · **b3** end
  session (requires ~1 s hold so a bump can't end a session).
- `shake` — 1 when the IMU felt a shake/pick-up this frame; the backend
  broadcasts it to the UI so the blob reacts, and journals it.
- (`light` was removed from the build; the backend tolerates unknown fields.)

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
    "active": true, "startedAt": 1721260000000, "phoneGrabs": 2, "goal": "",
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

`provider` ∈ `gemini | anthropic | heuristic` (the reflect ladder tries them in that
order; heuristic is the keyless fallback and is always labeled in the UI).

When the user drifts off-task (see focus guard below):

```json
{"type": "nag", "text": "<one-line quip>", "app": "Google Chrome", "url": "https://..."}
```

Anything Mellow puts on the **LCD** is mirrored to voice, so a line that nobody is
looking at still gets heard:

```json
{"type": "say", "text": "break's over", "reason": "lcd"}
```

`reason` ∈ `lcd | break-start | break-over` — why the line was spoken, for UI labeling
and logs. The frontend speaks it through the same `coach.js` → `/api/tts` path as
`nag` (ElevenLabs, browser `speechSynthesis` when keyless). The backend never does
TTS itself. Every `L<text>`, `A1`, and `A2` sent on Contract 2 emits one of these.

**`say` is unicast, not broadcast** — it goes to the oldest connected window only.
The desk overlay and a browser tab are separate origins and cannot agree on a
speaker between themselves, so two windows would talk over each other in two
different voices. Every other event type is still broadcast to all clients.

Additive fields on the `state` payload (never remove or rename existing ones):

```json
"stress": false,
"prefs": {"blobSize": 1, "calmMode": "corner"},
"pomodoro": {"phase": "idle", "remainingMs": 1500000, "totalMs": 1500000,
             "focusMin": 25, "breakMin": 5, "running": false, "completedPomodoros": 0},
"focus": {"goal": "", "app": "", "url": "", "title": "", "related": true, "watching": true}
```

`pomodoro.phase` ∈ `idle | focus | break`. `session.goal` carries the same goal string.

### Frontend → backend

```json
{"type": "session", "action": "start"}          // or "end"
{"type": "override", "state": "RAMPAGE"}        // force a state (demo insurance); {"state": null} clears
{"type": "breathe", "action": "start"}          // or "stop"
{"type": "vitals", "action": "manual", "bpm": 88}   // manual BPM override; {"action":"auto"} returns to provider
{"type": "memo", "text": "..."}                 // save memo → backend replies with "reflection"
{"type": "presence", "state": "away"}           // or "present" — debounced Presage face-presence (see below)
{"type": "prefs", "prefs": {"blobSize": 1.2, "calmMode": "hidden"}}
{"type": "goal", "text": "CSC207 assignment 3"} // what you're working on; "" clears
{"type": "pomodoro", "action": "start"}         // or "pause" | "reset" | "skip"
{"type": "pomodoro", "action": "config", "focusMin": 25, "breakMin": 5}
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
- during a Pomodoro **break** the machine holds `MEDITATE` and ignores phone
  detections — a break means phone use is allowed. An override still wins.

## Focus guard (backend-owned)

Polls the frontmost macOS app (and the active browser tab's URL via `osascript`)
every 5 s. Classifies it against the session `goal`: a hard-coded distracting-domain
list is authoritative, Gemini only writes the quip. After ~8 s and 2 consecutive
unrelated readings it emits one `nag` (60 s cooldown, suppressed during a break).
No macOS / no permission / no key → logs once, disables, never crashes.

## HTTP endpoints (backend)

- `GET /api/status` — health: state, pico, sensor, vitals provider
- `POST /api/tts` `{"text": "..."}` — ElevenLabs mp3 stream if `ELEVENLABS_API_KEY` set, else `204` (frontend falls back to browser `speechSynthesis`)
- `POST /api/reflect` `{"text": "..."}` — same engine the memo path uses
- `GET /api/session/log` — this session's events (JSONL-backed)
- `POST /api/vitals/presage` `{"bpm": 72, "rr": 14, "hrv": 45.2}` — Contract 4, real vitals ingest
- `GET /api/history?limit=25` — `{source: "atlas"|"local", sessions: [...]}`; falls back to reading local JSONL when Atlas is unreachable
- `GET /api/history/subjects` — per-subject aggregates sorted by `stressScore` desc
- `POST /api/command` `{"text": "..."}` — voice/text intent → `{intent, args, say, source}`; local matcher first, Gemini only as tiebreaker, never 5xx
- `POST /api/chat` `{"text": "...", "reset": false}` — multi-turn conversational Mellow (`backend/src/chat.js`) → `{reply, intent, args, source}`; `source` ∈ `gemini | local | local-fallback | error`. Gemini decides per turn whether to just reply (`intent: null`) or call one action (same intent set as `/api/command`, e.g. `start_session` can carry a `goal` the model asked for conversationally). `reset: true` clears the running conversation. No `GEMINI_API_KEY` → degrades to the same one-shot local matcher as `/api/command`; never 5xx
