# MELLOW Presage vitals sender — real contactless BPM, breathing rate, HRV

> **Status: parked, not the active integration.** The primary Presage
> integration is now the on-device `@smartspectra/node-sdk`, wired directly
> into the Electron desk-mode shell (`desktop/main.js`, `desktop/preload.js`,
> `frontend/src/lib/presageDeskVitals.js`) — see the root README's
> architecture section. That path processes on-device in real time and
> doesn't depend on Presage's async cloud queue at all.
>
> This folder talks to Presage's **Physiology REST API** instead (upload a
> clip, poll for a result). It's fully implemented and was verified live
> against the real API — auth, upload, and completion all work — but every
> video we sent through it (a synthetic clip and a real face) got stuck
> indefinitely at `retrieve-data` → `201 "Video not yet processed"`, even
> after 10+ minutes with zero progress. That looks like an account/backend
> issue on Presage's side, not a client bug (see the "Troubleshooting" and
> the git history on this file for the full investigation). Kept here in
> case that gets resolved, or as a reference for the real (undocumented in
> the official pip package) `/v2/upload-url` → `/v2/complete` →
> `retrieve-data` flow.

This was originally meant to turn `VITALS_PROVIDER=presage` from a stub into
Mellow's actual heartbeat via the laptop's own webcam, with **no wearable, no
Pico sensor** — just a camera on your face.

It's the vitals equivalent of `hardware/fallback-mediapipe/` — a small Python
script that owns a piece of hardware (here: the webcam) and talks to the
backend over the contract in `docs/CONTRACTS.md` (Contract 4), same spirit as
every other hardware lane in this repo. Both this and the Electron path POST
to the same `/api/vitals/presage` endpoint — `backend/src/vitals.js` doesn't
care which one sent a reading.

## How it works

1. Warms up the camera (discards the first ~25 frames — some backends, MSMF
   on Windows in particular, hand back black frames for a moment right after
   opening), then records a rolling clip (`--clip-seconds`, default 15s).
2. As soon as one clip finishes, the **next clip starts recording
   immediately** while the finished one is handed to a single background
   worker for upload + processing — no camera gap. If the worker is still
   busy with the previous clip, the new one is dropped (logged) rather than
   piling up concurrent uploads.
3. Talks to the Presage Physiology API directly over REST (`requests`, not
   the `presage_technologies` pip package — see the comment at the top of
   `presage_sender.py` for why): uploads the clip via presigned S3 URLs, then
   polls `retrieve-data` until it's ready, and takes the most recent sample
   of `hr`/`rr`/`hrv`.
4. `POST`s `{"bpm": ..., "rr": ..., "hrv": ...}` to the backend at
   `/api/vitals/presage`.
5. Deletes the temp clip. Nothing is written into the repo or kept on disk.

**Real-world cadence, from live testing against the actual API:** a clip
finishing doesn't mean a reading is close — processing time varied from
tens of seconds to several minutes in our testing, not the fixed ~15-20s a
first read of Presage's docs suggests. `--result-timeout` defaults to 300s
to match. Expect the dashboard to update every few minutes, not every clip.

`backend/src/vitals.js` holds the last real bpm between readings (like the
`manual` provider holds a slider value) and flags `vitals.online = false` if
nothing arrives for `PRESAGE_STALE_MS` (6 minutes, generous on purpose) — the
UI's vitals pill will honestly say **"presage (stale)"** instead of silently
freezing.

## Setup (one time, ~5 minutes)

From this folder (`hardware/presage-vitals/`):

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

Get a free API key at <https://physiology.presagetech.com/> and put it in the
**root** `.env` (not this folder — same file the backend reads):

```
VITALS_PROVIDER=presage
PRESAGE_API_KEY=your-key-here
```

## Run

Start the backend as usual, then in a second terminal:

```bash
source .venv/bin/activate     # if not already active
python3 presage_sender.py
```

You get a preview window (face + upper chest in frame, good lighting, hold
still) showing the recording countdown, and readings flowing into the
dashboard's `vitals` section — bpm big number, plus breathing rate and HRV
cards once `VITALS_PROVIDER=presage` is picked up.

Press **q** in the window to quit.

Useful flags (`python3 presage_sender.py --help` for all):

| Flag | When |
|---|---|
| `--camera 1` | wrong camera opens (e.g. iPhone Continuity Camera grabbed index 0) |
| `--host <ip>` | backend runs on a different machine than the webcam |
| `--clip-seconds 20` | noisier signal — a longer clip gives Presage more to work with, at the cost of a slower refresh |
| `--no-preview` | headless run, no window |

## Troubleshooting

- **"PRESAGE_API_KEY is not set"**: add it to the root `.env`, not this
  folder's shell environment (unless you pass `--api-key` directly).
- **`SSLCertVerificationError` / `CERTIFICATE_VERIFY_FAILED`**: your antivirus
  or corporate network is intercepting HTTPS (Norton, Zscaler, a corporate
  proxy, etc. — common on managed laptops). Point `requests` at that
  interceptor's root cert:
  `REQUESTS_CA_BUNDLE="C:\path\to\your\av\root.pem" python3 presage_sender.py`
  (the same fix Node already applies automatically via `NODE_EXTRA_CA_CERTS`,
  if you've noticed the rest of this app doesn't need this flag).
- **Clip after clip says "no result within Ns"**: this means Presage never
  finished processing that clip in time — almost always because there's
  nothing to lock onto in the frame. The script already discards the first
  ~25 frames after opening the camera (Windows' MSMF backend hands back
  black/garbage frames for a moment right after `VideoCapture` opens — we
  hit this ourselves: cover off, good lighting, and the very first read was
  still solid black at brightness 23/255 until warming up, after which it
  jumped to 145/255 with a normal frame). If it's still timing out after
  that: wrong `--camera` index (try `--camera 1`), something else holding
  the device, or truly bad lighting/framing. If framing looks right and it's
  still timing out, raise `--result-timeout` (first-request cold starts can
  be slow) before assuming something's broken.
- **Black window / "cannot open camera"**: macOS camera permission — System
  Settings → Privacy & Security → Camera → allow your terminal app, then
  restart the terminal.
- **Vitals pill stuck on "presage (stale)"**: this script isn't running, or
  clips are timing out — check this terminal's output; a `retrieve_result
  error` line means the network call itself is failing (check the key), a
  `no result within timeout` line means Presage never finished processing a
  clip in time (try a shorter `--clip-seconds` or check your connection).
- **Readings look wrong / flat**: face and upper chest need to be visible and
  reasonably still — this is the same "good lighting, minimal motion"
  guidance Presage's own quickstarts give for any platform.
