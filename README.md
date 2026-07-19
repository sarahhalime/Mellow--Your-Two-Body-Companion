# MELLOW 🫠

**A physical desk creature that guards your focus — it meditates while you work, rampages when you grab your phone, and calms you back down with its own heartbeat.**

Built at [Hack the 6ix 2026](https://hackthe6ix.com).

## The demo in one paragraph

You start a session and Mellow settles into a slow amber meditation on your desk. The moment you grab your phone, the QNX-powered Raspberry Pi 5 camera sees it — Mellow peeks, then stares, then **rampages**: red strobe, chaos beeps, servo shaking, the whole desk erupts. You put the phone down and Mellow shifts to recovery mode, its LED heart pulsing with your **actual, contactless-measured heart rate** — read straight off your face, in real time, on-device, by [Presage](https://presagetechnologies.com/)'s SmartSpectra SDK running inside the desk-mode Electron shell, no wearable involved. If your BPM (or your Presage-measured breathing rate and HRV) stays high, Mellow offers to breathe with you — a voiced 4-in/4-out breathing coach with a blue fading glow — until your heart rate drops. Then it asks how you're feeling, and turns your memo into a reflection.

## Architecture

```mermaid
flowchart LR
    QNX["QNX Raspberry Pi 5<br/>camera + edge AI"] -- "UDP/WS JSON<br/>{person, phone, conf}" --> BE["Node backend<br/>state machine"]
    MP["MediaPipe fallback<br/>(laptop, same contract)"] -. "UDP/WS JSON" .-> BE
    PSDK["SmartSpectra SDK<br/>(Electron desk-mode renderer,<br/>on-device, real-time)"] -- "HTTP POST<br/>{bpm, rr, hrv}" --> BE
    BE -- "USB serial<br/>M/P/S/R/B/H&lt;bpm&gt;" --> BODY["Pico or Arduino UNO body<br/>LED heart · buzzer · servo"]
    BE <-- "/ws/ui" --> FE["React frontend<br/>Mellow's face"]
    BE -.-> EL["ElevenLabs TTS<br/>(optional → browser voice)"]
    BE -.-> AN["Anthropic reflections<br/>(optional → heuristic)"]
```

Live vitals only run inside desk mode (`npm run desk`) — that's where the Electron shell (and its camera-capable renderer) exists. The plain browser tab has no such window, so it just shows whatever `VITALS_PROVIDER` is configured (`mock` by default). A parked alternative — Presage's async cloud Physiology REST API via a Python sidecar — lives in `hardware/presage-vitals/` if the on-device path ever needs a fallback; see that folder's README for why it's not the primary path.

Every arrow above is specified in [`docs/CONTRACTS.md`](docs/CONTRACTS.md) — **the law**. When code and contracts disagree, contracts win.

## Quickstart

**You need:** Node 20+ and npm (that's it for the app). Python 3.11+ only if you
run the MediaPipe fallback detector or the Presage vitals sender
(`hardware/presage-vitals/`); Thonny (Pico) or `arduino-cli` (Arduino UNO) only
on the laptop that flashes whichever body board you're using. `npm run
install:all` pulls everything else, including Electron.

```bash
git clone <this-repo> && cd HackThe6ix
npm run install:all
cp .env.example .env    # optional — everything runs with ZERO keys
npm run dev
# open http://localhost:5173
```

## Desk mode — she roams your whole screen

The same frontend also runs inside a transparent, always-on-top Electron shell:
no browser chrome, no background — just Mellow wandering over whatever you're
working on, going feral when you grab your phone. Clicks pass through her window
everywhere except the blob itself (click her to pet her).

```bash
npm run dev     # keep the servers running
npm run desk    # in a second terminal — summons her onto your desktop
```

Quit with `Ctrl-C` in that terminal. Details + troubleshooting: [`desktop/README.md`](desktop/README.md).

**No hardware?** Rehearse the whole golden path on one laptop:

```bash
MOCK_PICO=1 npm run dev                      # serial commands log instead of needing a Pico
node backend/scripts/fake-sensor.js grab     # simulates: person → phone grab → phone gone
```

Mock modes are explicit and visible in the UI status pills — never silent.

## Repo map

| Path | What lives here | Lane |
|---|---|---|
| `backend/` | Node state machine, body serial, sensor ingest, vitals, TTS, reflections | B |
| `frontend/` | Vite + React — Mellow the blob, status pills, control dock, soundboard | B |
| `desktop/` | Electron shell: transparent overlay so Mellow roams the whole screen | B |
| `hardware/arduino-uno/` | **the body we're building** — firmware + one-command flasher | A2 |
| `hardware/pico/` | MicroPython body (needs a Pico with soldered headers — ours has none) | A2 |
| `hardware/qnx/` | Pi-side detection → JSON sender + setup guide | A1 |
| `hardware/fallback-mediapipe/` | 3 PM kill-switch: laptop detection, same contract | A1 |
| `hardware/presage-vitals/` | Real contactless BPM/breathing/HRV from the webcam (Presage Physiology API) | B |
| `docs/` | contracts, gameplan, hardware guide, demo script, sponsors | all |

## Docs

- 📜 [`docs/CONTRACTS.md`](docs/CONTRACTS.md) — every interface, the source of truth ("the law")
- 🎤 [`docs/DEMO_SCRIPT.md`](docs/DEMO_SCRIPT.md) — Sunday runbook, rehearsal mode, demo insurance
- 🔌 [`docs/HARDWARE_GUIDE.md`](docs/HARDWARE_GUIDE.md) — hardware from zero, in order, beginner-literal
- 🎁 [`docs/SPONSORS.md`](docs/SPONSORS.md) — what to redeem and read
- 🗺️ [`docs/GAMEPLAN.md`](docs/GAMEPLAN.md) — the full team plan

## Deployment (judge-facing hosted demo)

The physical demo (Pico/Arduino body, Pi camera, SmartSpectra webcam capture)
only ever runs locally, wired to real hardware — that part is never deployed.
What *is* deployable is the dashboard: the same backend serves the built
frontend from one origin (every frontend `fetch`/`WebSocket` call already uses
a relative URL, so no separate frontend host or CORS setup is needed), with
`MOCK_PICO=1` and `VITALS_PROVIDER=mock` standing in for the absent hardware.

Deploy via [`render.yaml`](render.yaml) (Render → New → Blueprint, point at
this repo). It builds the frontend, starts `backend/src/index.js` in
production mode (which then also serves `frontend/dist`), and mocks hardware
by default. Fill in the dashboard-only env vars it declares for real behavior:
`MONGODB_URI` (Atlas), `AUTH0_DOMAIN`/`AUTH0_AUDIENCE` +
`VITE_AUTH0_DOMAIN`/`VITE_AUTH0_CLIENT_ID`/`VITE_AUTH0_AUDIENCE`,
`ELEVENLABS_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`. Also add the
deployed URL to Auth0's Allowed Callback/Logout/Web Origins (pinned to
`localhost:5173` by default) and whitelist Render's IP (or `0.0.0.0/0`) in
Atlas's network access list.

## Checkpoints

**Sat 1 PM** QNX detections on the laptop · **Sat 3 PM** kill-switch decision (QNX → MediaPipe) · **Sat 4 PM** minimum viable demo (phone grab → rampage → hardware reacts) · **Sat 11 PM** backup demo video recorded · **Sun 8:30 AM** submit.

**Cut list (execute top-down when behind):** servo → LED-only · QNX → MediaPipe fallback · sentiment → raw reflections · home screen · check-in → one-way voice. **Never cut:** heartbeat LED, rampage, memo, backup video.
