# MELLOW body — Raspberry Pi Pico (NOT the board we're using)

> **Read this first.** Our Pico came with no header pins soldered on, and the
> hardware desk has no soldering iron — so nothing can physically connect to it.
> **The body we're actually building is `hardware/arduino-uno/`** (same serial
> contract, backend can't tell the difference). Come back here only if someone
> turns up a soldering station or a Pico H with headers already attached.

The Pico is MELLOW's body: an RGB LED heart, a buzzer voice, and (optionally) a
servo neck. The backend on the demo laptop sends it one-letter commands over the
USB cable (see `docs/CONTRACTS.md`, Contract 2) and the Pico performs.

**You have never done hardware. That is fine. Follow this top to bottom.**

## What you need

- Raspberry Pi Pico
- Grove shield for Pico + Grove cables
- WS2813 RGB LED module (or a plain LED module)
- Buzzer module
- A USB **data** cable (the #1 beginner trap is a charge-only cable — if in
  doubt, bring two different cables)
- Optional: one small servo (SG90-style) + 3 jumper wires

## Step 1 — Plug the Pico into the Grove shield

The Pico's USB connector aligns with the **USB label/outline printed on the
shield**. Press firmly into both pin rows. If you're unsure which direction,
ask at the hardware desk — 5 seconds of embarrassment beats bent pins.

## Step 2 — Install Thonny

Download from [thonny.org](https://thonny.org) and install it. Thonny is a
beginner Python editor that handles everything Pico-related for you.

## Step 3 — Put MicroPython on the Pico (one-time)

1. Unplug the Pico's USB cable.
2. **Hold down the white BOOTSEL button** on the Pico.
3. While still holding it, plug the USB cable into your laptop.
4. Let go. The Pico appears on your desktop as a USB drive called `RPI-RP2`.
5. In Thonny: **Tools → Options → Interpreter** → choose
   **"MicroPython (Raspberry Pi Pico)"** → click
   **"Install or update MicroPython"** → follow the prompts.
6. Done when Thonny's Shell pane shows `>>>` — that's the Pico talking to you.

## Step 4 — Clip in the modules (port map)

| Grove port | Module | GPIO it maps to |
|---|---|---|
| **D16** | WS2813 RGB LED (the heart) | GPIO 16 |
| **D18** | Buzzer (the voice) | GPIO 18 |

Grove cables are keyed — they physically cannot go in backwards.

**Servo (optional, skip on first pass).** Three jumper wires from the servo's
connector to the shield/Pico headers:

| Servo wire | Goes to |
|---|---|
| brown (or black) | **GND** |
| red | **VBUS** (5 V) |
| orange (or yellow) | **GPIO 17** |

Then set `SERVO_ENABLED = True` at the top of `main.py`. If the servo jitters
or the Pico randomly resets, that's power draw — unplug the servo and move on
(the LED carries the demo).

## Step 5 — First blink

Open `blink_test.py` in Thonny and click **Run**. The LED on D16 blinks every
half-second. **If it blinks, your entire body stack is proven.** If not, see
Troubleshooting below.

## Step 6 — Install the body program

1. Open `main.py` (this folder) in Thonny.
2. **File → Save as… → Raspberry Pi Pico → name it exactly `main.py`.**
   (A file named `main.py` on the Pico runs automatically on power-up — so at
   the demo it works from any USB power, no laptop-side setup.)
3. Click **Run**. You should immediately see a **1-second rainbow sweep and one
   short beep** — that's the startup self-test — then a slow warm amber glow
   (the default "meditate" state).

If your LED module is a plain single-color one, set `SIMPLE_LED = True` at the
top of `main.py` (states become on/off blink patterns instead of colors).

## THE TEST (do this before any integration)

Click into Thonny's **Shell** pane while `main.py` is running and type commands
followed by **Enter**:

| Type | You should see |
|---|---|
| `R` | red strobe + angry chirps (rampage) |
| `H72` | heartbeat pulse at 72 bpm — try `H180` for panic |
| `S` | sharp white + low hum every 2 s (stare) |
| `B` | blue fade, 4 s in / 4 s out (breathe) |
| `P` | dim white (peek) |
| `M` | calm amber glow (back to meditate) |
| `banana` | nothing — unknown input is ignored, never a crash |

When single letters run the whole show, **the body is DONE** and integration
with the backend is trivial (it just sends these same letters).

> Important: **close Thonny before starting the backend.** Only one program can
> hold the serial port at a time.

## Troubleshooting (60-second fixes)

| Symptom | Fix |
|---|---|
| Pico invisible in Thonny | Different USB cable — many are **charge-only** (the #1 beginner trap). Then redo the BOOTSEL flash (Step 3). |
| Serial port busy / EACCES when the backend connects | Close Thonny first — only one program can hold the port. |
| A Grove module seems dead | Try another port and update the pin number in the code; try another cable. Modules are keyed, so it's never "plugged in backwards." |
| Servo jitters / Pico resets | Power draw. Unplug the servo, set `SERVO_ENABLED = False` — execute cut #1 from the cut list. |
| Everything mysteriously broken at once | Unplug all, replug one at a time. Genuinely the professional move. |

## No Grove shield? The jumper-wire bypass

Our Grove kit is the *Raspberry Pi* version — its modules can't clip onto the
Pico directly. You don't need the shield: push male jumper wires (Qualcomm kit)
into the four holes of a Grove cable's connector, then wire module → Pico:

| Grove wire | LED module | Buzzer module |
|---|---|---|
| yellow (SIG) | GP16 | GP18 |
| red (VCC) | 3V3 (pin 36) | 3V3 |
| black (GND) | any GND | any GND |

`main.py` works unchanged. **If your Pico has no header pins soldered on** (flat
gold holes only), skip to `hardware/arduino-uno/` — the UNO's female headers
take jumpers directly, zero soldering.
