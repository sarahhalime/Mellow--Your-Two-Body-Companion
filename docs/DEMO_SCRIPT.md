# MELLOW — Sunday Demo Runbook

Everything here obeys [`CONTRACTS.md`](CONTRACTS.md). Rehearse this script Saturday night against rehearsal mode (section 3), then once on real hardware.

## 1. Setup checklist (do in this order, ~5 min)

> **Sat night status: we are on the MediaPipe fallback** (cut-list item 2, executed).
> The QNX Pi never created `/dev/camera0` — the camera module isn't detected, after a
> ribbon reseat and a clean reboot, with nothing holding the device. That's a mentor
> question Sunday morning, not a blocker: the fallback speaks the same contract and
> the backend can't tell the difference. If mentors fix the Pi, swap step 5 back to
> `./sender.sh` on the Pi and everything else is unchanged.

- [ ] **Hotspot ON** — the same one you rehearsed on. Laptop joined.
- [ ] **Pico plugged in via USB** (Thonny CLOSED — it hogs the serial port).
- [ ] `npm run preflight` — checks node, serial ports, env, backend health. Fix anything red.
- [ ] `npm run dev` — backend on 3001, frontend on 5173.
- [ ] Open `http://localhost:5173`, log in, go **fullscreen**.
- [ ] **Click Start Session** — do this BEFORE starting the detector. With no active
      session the backend drops every frame (`{"skipped":"no active session"}`) and
      detection looks dead when it isn't.
- [ ] **Start the detector in its own terminal window** — it holds the laptop webcam
      and opens an OpenCV preview, so it can't live inside `npm run dev`:

      cd hardware/fallback-mediapipe
      .venv/bin/python detect.py

      Healthy output is `[mediapipe] webcam 0 -> udp://127.0.0.1:5005`. A
      `Failed to send to clearcut` line is harmless Google telemetry — ignore it.
      If it dies with `not authorized to capture video`, grant the terminal app
      camera access in System Settings → Privacy & Security → Camera, then rerun.
- [ ] Park that window **behind the browser** — clicking its preview and pressing `q`
      kills detection mid-pitch.
- [ ] Confirm pills green (pico, vitals) and the backend log shows state changes
      (`MEDITATE -> PEEK`) when you wave the phone at the laptop camera.
- [ ] Volume up. Phone (the prop) face-down next to the creature.

**Camera framing note:** detection now runs off the *laptop* webcam, not the Pi. The
phone has to be visible to the laptop, so sit where the built-in camera sees your
hands — rehearse the phone grab at the angle you'll actually demo from.

## 2. The golden path, click-by-click

| # | You do | Audience sees / hears |
|---|---|---|
| 1 | Click **Start Session** in the Dock | Mellow the blob settles in; LED heart glows slow warm amber (meditate). "Mellow guards my focus while I work." |
| 2 | Work at the desk, hands off phone | Nothing changes — that's the point. Calm face, calm LED. |
| 3 | **Pick up the phone**, hold it in frame | Within a beat: Mellow **peeks** (dim white)… |
| 4 | Keep holding it (~2 s) | …then **stares**: sharp white LED, low buzzer hum, servo turns toward you. Audience laughs here. |
| 5 | Keep holding it (past 4 s) | **RAMPAGE**: red strobe, chaos beeps, servo shake, screen face goes feral. **Hit FAH on the soundboard** — this is the moment of the pitch. |
| 6 | Put the phone down, out of frame | Rampage cools into **HEARTBEAT**: the LED now pulses at your **live BPM**, number on screen. "That's my actual heart rate, on the creature." |
| 7 | (BPM is elevated post-rampage) wait ~3 s | "Breathe with me" prompt appears. Accept it. |
| 8 | Breathe along | Blue 4-in/4-out fade on LED + screen; the **voice coach** talks you through it (ElevenLabs, or browser voice if keyless). BPM visibly drops. |
| 9 | BPM falls below 75 | Mellow returns to meditate and asks how you're feeling. |
| 10 | Type a one-line memo, save | The **reflection** appears (Anthropic, or clearly-labeled heuristic). Close: "Mellow doesn't just guard your focus — it helps you recover it." |

Total: under 3 minutes. Do NOT narrate the architecture during the path — save it for questions.

## 3. Rehearsal mode — the same path, zero hardware

Practice the narration against this until it's muscle memory:

```bash
MOCK_PICO=1 npm run dev                          # serial commands print to the backend log
node backend/scripts/fake-sensor.js storyline    # plays the whole golden path: person → grab → phone gone
```

Every beat above happens on schedule (mock vitals react to rampage and breathing too). The UI pills clearly show "mock" — in rehearsal that's fine; on Sunday they must be green and real.

## 4. Demo insurance — if a sensor dies mid-pitch

Open **Settings → Demo overrides** and force any state (`override` in Contract 3): MEDITATE / PEEK / STARE / RAMPAGE / HEARTBEAT / BREATHE. The override beats everything until cleared. The audience sees the same show; you keep narrating and never break stride.

⚠️ This is now **two clicks deep** (Settings, then the state) instead of one — it moved out of the dock popover. Practice reaching for it at least twice so it's not a fumble mid-pitch; if it feels slow when you rehearse, leave the Settings panel already open during the risky part of the demo.

If the sensor pill goes red (nothing received for 3 s), the state freezes — the demo does not crash. Force states and carry on.

## 5. Sat 11 PM — backup video shot list

Record on the best phone camera available, good light, one person operating, one filming:

1. **Each state close-up** (5–10 s each): meditate glow, peek, stare + servo turn, rampage strobe, heartbeat pulse, breathe fade.
2. **Full golden path in a single unbroken take** — creature + screen + phone grab in frame. This is the money shot; do it three times, keep the best.
3. **Hardware close-ups:** Pi + camera, Pico + Grove wiring, the creature's face, LED heart beating.

Upload it somewhere reachable offline (local copy on two laptops). This video is on the never-cut list.

## 6. Checkpoints, cut list, Sunday logistics

**Checkpoints:** Sat 1 PM QNX detections on the laptop · Sat 3 PM kill-switch decision (QNX → MediaPipe, alarm set) · Sat 4 PM minimum viable demo · Sat 11 PM backup video · Sun 8:30 AM submit.

**Cut list (execute top-down when behind):**
1. servo → LED-only
2. ~~QNX → MediaPipe fallback~~ **— DONE Sat ~11 PM.** Running on
   `hardware/fallback-mediapipe/detect.py`, same contract. See section 1.
3. sentiment scoring → raw reflections
4. home screen
5. conversational check-in → one-way voice

**Never cut:** heartbeat LED, rampage, memo, backup video.

**Sunday logistics:**
- Demo on the **hotspot**, never venue Wi-Fi.
- Creature arrives at judging assembled; Pi powered if there's an outlet.
- **Return ALL hardware after judging, BEFORE the 1:30 PM ceremony — 3 PM hard limit. Set alarms now** (12:45 PM "pack up hardware", 1:15 PM "return it").
