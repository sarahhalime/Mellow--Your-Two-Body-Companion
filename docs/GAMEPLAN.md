# MELLOW — FINAL GAME PLAN + COMPLETE HARDWARE GUIDE (from zero)
### Hack the 6ix 2026 · Deadline Sunday ~9:30 AM · assumes NOBODY has done hardware before

> How to use: Part 1 is the schedule (unchanged from v1, condensed). Part 2 is the full beginner hardware walkthrough — follow it literally, in order. Feed Claude Code one block at a time.

---

# PART 1 — THE SCHEDULE (condensed)

**Golden path demo:** start session → blob meditates, LED calm → phone grab → QNX detects → rampage + hardware reacts + FAH → LED pulses with LIVE heartbeat (Presage) → stress → voice breathing coach → rate drops → memo + reflection.

**Lanes:** A1 = QNX Pi (person 1, own laptop). A2 = Pico body (person 2, own laptop). B = app/brain. C = vitals/voice/data. Contracts (write in README before splitting): Pi → demo laptop: JSON `{"person":true,"phone":false}` over WebSocket. Demo laptop → Pico: single chars `M/P/S/R/B` + `H<bpm>` over USB serial.

**Checkpoints:** Sat 1 PM QNX detections printing on laptop (kill-switch 3 PM → MediaPipe fallback) · Sat 4 PM minimum viable demo (phone grab → rampage → hardware reacts) · Sat 11 PM record demo video · Sun 8:30 AM submit.

**Cut list (top-down):** servo → LED-only · QNX → laptop MediaPipe · sentiment scoring → raw reflections · home screen · conversational check-in → one-way voice. Never cut: heartbeat LED, rampage, memo, backup video.

---

# PART 2 — HARDWARE FROM ZERO

## 2.0 Meet your parts (what each thing IS)

- **Raspberry Pi 5 (in QNX kit):** a full tiny computer. Runs QNX OS off its SD card. Its camera watches you; it does AI detection on-device and reports over Wi-Fi. You talk to it from a laptop, like a server.
- **Raspberry Pi Pico:** NOT a computer — a microcontroller. Runs one small program you write. It's the body's nervous system: laptop tells it a state, it drives lights/buzzer/servo. Powered by its USB cable.
- **Grove shield + modules:** the shield is a board the Pico plugs into; modules (LED, buzzer, button) clip in with keyed cables — impossible to plug in backwards, zero soldering. Ports are labeled (D16, D18, A0, I2C...).
- **Servo (if you found one):** a motor that rotates to an exact angle you command (0–180°). Three wires: brown/black = ground, red = power, orange/yellow = signal.
- **Jumper wires (Qualcomm kit):** connect any pin to any pin. Ends are male (pin) or female (socket).
- **Arduino Uno:** backup brain. Ignore it unless the Pico dies.

## 2.1 First blink — Pico + Grove (30–45 min, do this FIRST)

1. **Plug the Pico into the Grove shield.** The Pico's USB connector aligns with the USB label/outline printed on the shield. Press firmly into both pin rows. If unsure which direction, ask the desk — 5 seconds of embarrassment beats bent pins.
2. **Install Thonny** (thonny.org) on the body-owner's laptop. It's a beginner Python editor that handles everything Pico.
3. **Put MicroPython on the Pico:** hold down the white **BOOTSEL** button on the Pico while plugging in the USB cable → it appears as a USB drive → in Thonny: Tools → Options → Interpreter → "MicroPython (Raspberry Pi Pico)" → "Install or update MicroPython" → follow prompts. When done, the Thonny shell shows `>>>` — that's the Pico talking to you.
4. **Clip the Grove LED module** (the kit's "LED" or "WS2813 RGB LED" module) into port **D16** with a Grove cable.
5. **Blink it.** In Thonny, new file, paste, click Run (choose "Raspberry Pi Pico" as save target, name it `main.py`):

```python
from machine import Pin
import time
led = Pin(16, Pin.OUT)   # D16 port -> GPIO 16
while True:
    led.toggle()
    time.sleep(0.5)
```

If the module is the RGB (WS2813) type instead of a simple LED, use:

```python
import neopixel, time
from machine import Pin
np = neopixel.NeoPixel(Pin(16), 1)
while True:
    np[0] = (255, 40, 0); np.write(); time.sleep(0.5)   # warm orange
    np[0] = (0, 0, 0);    np.write(); time.sleep(0.5)
```

**It blinks = your entire body stack is proven.** Clip the buzzer into **D18** and beep it the same way (`Pin(18)`, or PWM for tones). Stop here on Friday night.

## 2.2 The body program — states + heartbeat (Saturday, 2–3h)

The Pico listens on USB serial for one-character commands and performs. Full program skeleton (adapt pins to your ports):

```python
import sys, select, time, neopixel
from machine import Pin, PWM

np = neopixel.NeoPixel(Pin(16), 1)        # RGB LED on D16
buzz = PWM(Pin(18)); buzz.duty_u16(0)     # buzzer on D18

state, bpm, last_beat = 'M', 70, time.ticks_ms()

def set_led(r, g, b):
    np[0] = (r, g, b); np.write()

def beep(freq, ms):
    buzz.freq(freq); buzz.duty_u16(20000)
    time.sleep_ms(ms); buzz.duty_u16(0)

poll = select.poll()
poll.register(sys.stdin, select.POLLIN)

while True:
    # read commands without blocking
    if poll.poll(0):
        cmd = sys.stdin.readline().strip()
        if cmd.startswith('H'):            # H72 = heartbeat at 72 bpm
            state = 'H'; bpm = int(cmd[1:] or 70)
        elif cmd in ('M','P','S','R','B'):
            state = cmd

    if state == 'M':                       # meditate: slow warm glow
        t = time.ticks_ms() // 40 % 100
        v = t if t < 50 else 100 - t
        set_led(2*v, v, 0); time.sleep_ms(30)
    elif state == 'P':                     # peek: dim white
        set_led(40, 40, 40); time.sleep_ms(50)
    elif state == 'S':                     # stare: sharp white + low hum
        set_led(255, 255, 255); beep(120, 60); time.sleep_ms(300)
    elif state == 'R':                     # rampage: red strobe + chaos
        set_led(255, 0, 0); beep(880, 40)
        time.sleep_ms(60); set_led(0, 0, 0); time.sleep_ms(40)
    elif state == 'B':                     # breathe: 4s in, 4s out
        for v in list(range(0,100)) + list(range(100,0,-1)):
            set_led(0, v//2, v); time.sleep_ms(40)
    elif state == 'H':                     # heartbeat: pulse at real BPM
        interval = 60000 // bpm
        if time.ticks_diff(time.ticks_ms(), last_beat) >= interval:
            last_beat = time.ticks_ms()
            set_led(255, 0, 30); time.sleep_ms(90)    # sharp attack
            set_led(60, 0, 8);  time.sleep_ms(110)    # soft decay
            set_led(8, 0, 1)
        time.sleep_ms(10)
```

**Test with zero other code:** in Thonny's shell (or any serial monitor at 115200 baud), type `R` + Enter → strobe. Type `H72` → your first heartbeat. When single letters perform the whole show, the body is DONE and integration is trivial.

## 2.3 Servo head (1–2h, only if you found one)

Grove servo → clip into a digital port, done. Bare SG90 servo → three jumper wires from its connector to the shield/Pico headers: brown→**GND**, red→**VBUS (5V)**, orange→a GPIO (e.g. **GP17**, shares D16 port's second pin — or any free digital port pin). One small servo on VBUS is fine; if it twitches or the Pico resets, that's power draw — drop the servo (LED choreography carries the demo).

```python
servo = PWM(Pin(17)); servo.freq(50)
def angle(a):                       # 0..180
    servo.duty_u16(int(1638 + (a/180) * 6553))
# stare: sweep slowly toward user; meditate: return
```
In state `S`: step from 0→90 in small increments with 20ms sleeps (slow = menacing). In `M`: snap back.

## 2.4 QNX Pi — the sensing brain (Saturday 9 AM, 4–8h, mentor-led)

Truth up front: QNX is unfamiliar to almost everyone, their docs are the source of truth, and the mentor table is the strategy — not a fallback. This is the exact order:

1. **Physical setup:** insert their pre-flashed SD, connect the camera ribbon (blue tab orientation per the kit's diagram — mentors will check it in 5 seconds), power via USB-C. It boots QNX.
2. **Get a terminal onto it:** typically SSH over the network, or serial. First question at the mentor table: "what's the intended way to connect, and what's the login?" Get the Pi and your laptop on the same network (venue Wi-Fi or a phone hotspot — hotspot is more reliable; use the SAME hotspot for the demo).
3. **Run their AI sample:** oss.qnx.com has open-source AI modules; the kit is built so a camera + detection demo runs near-out-of-box. Ask: "which sample detects people/objects from the camera, and how do I run it?" Goal: console on the Pi printing detections.
4. **Ship detections to the laptop:** smallest possible script on the Pi (Python if available on the image, else whatever the sample supports) that wraps detections into JSON and pushes them — WebSocket if easy, else UDP broadcast (dead simple), else write-to-HTTP-poll. Match the README contract: `{"person": true, "phone": false, "conf": 0.83}` a few times per second.
5. **Phone detection reality check:** if their model detects "cell phone" class, use it. If it only does person/face, that's still enough for QNX prize eligibility (presence detection at the edge) — phone detection then runs on the demo laptop's MediaPipe alongside it. Two detectors, honest architecture, both real.
6. **Log everything you did** — commands, gotchas, mentor names. This becomes your Devpost "challenges" section and your QNX-judge conversation. QNX judges LOVE hearing their stack's war stories.

**Hard rules:** 1 PM checkpoint = detections printing on the laptop. 3 PM = kill-switch to MediaPipe-on-laptop (2h known path, lose only the QNX prize). Set an actual phone alarm for 3 PM now.

## 2.5 Integration — everything meets the demo laptop (Sat 4–6 PM, 1–2h)

Topology: **demo laptop in the middle.** QNX Pi → Wi-Fi/hotspot → Electron app. Pico → USB cable → Electron app. Electron talks to the Pico with the `serialport` npm package:

```js
const { SerialPort } = require('serialport')
const port = new SerialPort({ path: '/dev/tty.usbmodem14201', baudRate: 115200 })
// find the path: ls /dev/tty.usbmodem*  (Mac) — it's the Pico
function body(cmd) { port.write(cmd + '\n') }
// state machine calls: body('R') on rampage, body('H' + bpm) each Presage update
```

Order of hookup: (1) state machine → `body()` calls — grab your phone, desk erupts. (2) Presage BPM → `body('H'+bpm)` — the heartbeat goes live. (3) Build the physical creature: cup/cardboard shell, LED as the heart, servo as the neck, googly eyes. Name it. Judges remember named creatures.

**Total honest hardware budget: 10–14h** (QNX 4–8, body 2–3, servo 1–2, integration 1–2) — two people in parallel makes it a comfortable Saturday.

## 2.6 When things break (they will) — 60-second fixes

- Pico invisible in Thonny → different USB cable (many are charge-only — this is the #1 beginner trap), then redo BOOTSEL flash.
- Grove module dead → try another port + update the pin number; try another cable. Modules are keyed, so it's never "backwards."
- Serial port busy/EACCES in Electron → close Thonny first (only one program can hold the port).
- Servo jitters/Pico resets → power draw; unplug servo, execute cut #1.
- Pi unreachable → same-network check first (hotspot fixes 90% of this), then mentor table.
- Everything mysteriously broken at once → unplug all, replug one at a time. Genuinely the professional move.

## 2.7 Sunday hardware logistics
- Demo runs off the hotspot you rehearsed on, not venue Wi-Fi.
- Bring the creature to judging assembled; carry the Pi powered if judging spot has an outlet (ask organizers Saturday).
- **Return ALL hardware after judging, before the 1:30 PM ceremony** (3 PM hard limit) — set the alarm now. Disassemble gently; you're getting an ID back.
