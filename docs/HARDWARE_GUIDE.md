# MELLOW — Hardware From Zero

This is [GAMEPLAN.md Part 2](GAMEPLAN.md) adapted to this repo. It assumes **nobody has done hardware before**. Follow it literally, in order. Every interface here obeys [`CONTRACTS.md`](CONTRACTS.md) — check there for exact JSON shapes, serial commands, and ports.

## 1. Meet your parts (what each thing IS)

- **Raspberry Pi 5 (QNX kit):** a full tiny computer running QNX off its SD card. Its camera watches you; it does AI detection on-device and reports over Wi-Fi. You talk to it from a laptop, like a server.
- **Raspberry Pi Pico:** NOT a computer — a microcontroller. It runs one small program (`hardware/pico/main.py`) and is Mellow's nervous system: the backend tells it a state, it drives lights/buzzer/servo. Powered by its USB cable.
- **Grove shield + modules:** the shield is a board the Pico plugs into; modules (LED, buzzer, button) clip in with keyed cables — impossible to plug backwards, zero soldering. Ports are labeled (D16, D18, A0, I2C…).
- **Servo (if you found one):** a motor that rotates to an exact angle (0–180°). Three wires: brown/black = ground, red = power, orange/yellow = signal.
- **Jumper wires (Qualcomm kit):** connect any pin to any pin.
- **Arduino Uno:** backup brain. Ignore it unless the Pico dies (see `docs/SPONSORS.md`).

## 2. First blink — Pico + Grove (30–45 min, do this FIRST)

1. **Plug the Pico into the Grove shield.** The Pico's USB connector aligns with the USB outline printed on the shield. Press firmly into both pin rows. Unsure of direction? Ask the hardware desk — 5 seconds of embarrassment beats bent pins.
2. **Install Thonny** ([thonny.org](https://thonny.org)) on the body-owner's laptop.
3. **Put MicroPython on the Pico:** hold the white **BOOTSEL** button while plugging in USB → it appears as a USB drive → in Thonny: Tools → Options → Interpreter → "MicroPython (Raspberry Pi Pico)" → "Install or update MicroPython". When the Thonny shell shows `>>>`, the Pico is talking to you.
4. **Clip the Grove LED module into port D16** with a Grove cable.
5. **Blink it:** open **`hardware/pico/blink_test.py`** in Thonny and click Run. It covers both the simple-LED and RGB (WS2813) module variants — comments inside say which lines to use.

**It blinks = your entire body stack is proven.** Clip the buzzer into **D18** and run the beep section of the same test file. Stop here on Friday night.

## 3. The body program — states + heartbeat (Saturday, 2–3 h)

The Pico listens on USB serial for one-character commands (Contract 2 in [`CONTRACTS.md`](CONTRACTS.md)): `M` meditate, `P` peek, `S` stare, `R` rampage, `B` breathe, `H<bpm>` live heartbeat. Unknown lines are ignored — the body never crashes.

The full program is **`hardware/pico/main.py`**. Open it in Thonny, adjust the pin numbers at the top if your modules are in different ports, and save it *to the Pico* as `main.py` (so it auto-runs on power-up).

**Test with zero other code:** in Thonny's shell (or any serial monitor at 115200 baud), type `R` + Enter → red strobe. Type `H72` → your first heartbeat. When single letters perform the whole show, the body is DONE and integration is trivial.

## 4. Servo head (1–2 h, only if you found one)

Grove servo → clip into a digital port, done. Bare SG90 → three jumper wires: brown→**GND**, red→**VBUS (5 V)**, orange→a free GPIO (e.g. **GP17**). The servo code is already in `hardware/pico/main.py` — enable it per the comments there. One small servo on VBUS is fine; if it twitches or the Pico resets, that's power draw — **drop the servo** (cut #1; LED choreography carries the demo).

## 5. QNX Pi — the sensing brain (Saturday 9 AM, 4–8 h, mentor-led)

Truth up front: QNX is unfamiliar to almost everyone, and the mentor table is the strategy — not a fallback.

**Read <https://devblog.qnx.com/ht6/> BEFORE touching the Pi.** The camera setup steps live there, and reading it first is the difference between a 4-hour and an 8-hour morning.

Exact order:

1. **Physical setup:** insert the pre-flashed SD, connect the camera ribbon (blue-tab orientation per the kit's diagram — mentors will check it in 5 seconds), power via USB-C. It boots QNX.
2. **Get a terminal onto it:** typically SSH. First question at the mentor table: "what's the intended way to connect, and what's the login?" Get the Pi and your laptop on the same **phone hotspot** (more reliable than venue Wi-Fi — and it's what we demo on).
3. **Run their AI sample:** oss.qnx.com has the open-source AI modules; the kit runs a camera + detection demo near-out-of-box. Ask: "which sample detects people/objects, and how do I run it?" Goal: console on the Pi printing detections.
4. **Ship detections to the laptop:** that's **`hardware/qnx/qnx_sender.py`** — it wraps detections into the Contract 1 JSON (`{"person": true, "phone": false, "conf": 0.83, "source": "qnx"}`) and sends them ≥ 2×/second over UDP to port `5005` on the laptop (or WebSocket to `/ws/sensor`). See `hardware/qnx/` for the setup notes A1 keeps as they go.
5. **Phone detection reality check:** if the model detects the "cell phone" class, use it. If it only does person/face, that's still QNX-prize-eligible (presence detection at the edge) — phone detection then runs on the laptop's MediaPipe alongside it. Two detectors, honest architecture, both real.
6. **Log everything** — commands, gotchas, mentor names — into `hardware/qnx/`. This becomes the Devpost "challenges" section and your QNX-judge conversation.

**Hard rules:** Sat 1 PM checkpoint = detections printing on the laptop. **3 PM = kill-switch** to MediaPipe: run **`hardware/fallback-mediapipe/detect.py`** on the laptop — it speaks the exact same Contract 1 JSON, so nothing downstream changes (you lose only the QNX prize). Set an actual phone alarm for 3 PM now.

## 6. Integration — everything meets the demo laptop (Sat 4–6 PM, 1–2 h)

Topology: **demo laptop in the middle.** QNX Pi → hotspot → backend. Pico → USB → backend.

There is no serial code to write: **the backend auto-detects the Pico's serial port** (`/dev/tty.usbmodem*`, Raspberry Pi vendor ID) and speaks Contract 2 for you. Just plug the Pico in and run `npm run dev` — the UI's hardware pill shows whether it found the port. `PICO_PORT` in `.env` overrides auto-detect if needed; `MOCK_PICO=1` logs commands instead.

Order of hookup:

1. Sensor → backend: with the Pi (or `detect.py`) sending, grab your phone — the desk erupts.
2. Vitals → heartbeat: the backend streams `H<bpm>` automatically in the HEARTBEAT state.
3. Build the physical creature: cup/cardboard shell, LED as the heart, servo as the neck, googly eyes. Judges remember named creatures. Ours is named Mellow.

## 7. When things break (they will) — 60-second fixes

- **Pico invisible in Thonny** → different USB cable (many are charge-only — the #1 beginner trap), then redo the BOOTSEL flash.
- **Grove module dead** → try another port + update the pin number in `main.py`; try another cable. Modules are keyed, never "backwards."
- **Serial port busy / EACCES in the backend** → close Thonny first (only one program can hold the port).
- **Servo jitters / Pico resets** → power draw; unplug servo, execute cut #1.
- **Pi unreachable** → same-network check first (the hotspot fixes 90% of this), then mentor table.
- **Sensor pill red in the UI** → nothing has arrived for 3 s; check the sender is running and pointed at the laptop's hotspot IP.
- **Everything mysteriously broken at once** → unplug all, replug one at a time. Genuinely the professional move.

## 8. Sunday logistics

- Demo runs off the **hotspot you rehearsed on**, not venue Wi-Fi.
- Bring the creature to judging assembled; carry the Pi powered if the judging spot has an outlet (ask organizers Saturday).
- **Return ALL hardware after judging, before the 1:30 PM ceremony** (3 PM hard limit) — set the alarm now. Disassemble gently; you're getting an ID back.
