# arduino uno body — MELLOW's body (primary)

**This is the body we're building.** Our Pico shipped with no header pins
soldered on, so nothing can connect to it without a soldering iron. The UNO has
female headers built in — jumper wires push straight in, zero soldering.

Identical serial contract to the Pico (`M/P/S/R/B/H<bpm>` @115200,
docs/CONTRACTS.md), so the backend treats them the same. Serial auto-detect
knows Arduino vendor ids; if it ever misses, set `PICO_PORT=/dev/tty.usbmodem…`
in the root `.env`.

## Wiring (3 connections)

| Part | Arduino pin | Note |
|---|---|---|
| LED (long leg) | **5**, through a 220–330 Ω resistor | short leg → GND |
| Buzzer (+) | **8** | (−) → GND |
| Servo signal (optional) | **9** | red → 5V, brown → GND; set `SERVO_ENABLED = true` |

Pins are deliberate: `tone()` owns Timer2 (no PWM on 3/11) and the Servo library
owns Timer1 (no PWM on 9/10), so the LED sits on pin 5 where nothing can dim it.

**Using the Grove kit's modules instead of loose parts:** push male jumper wires
into the four holes of a Grove cable's connector, then module SIG → pin 5 (LED)
or pin 8 (buzzer), VCC → 5V, GND → GND. Grove modules are 3.3–5V tolerant.
Check the Qualcomm kit's "Port Adapter" first — it may take Grove cables directly.

## Flash it — one command (no IDE)

```bash
brew install arduino-cli && arduino-cli core install arduino:avr   # first time only
bash hardware/arduino-uno/flash.sh                                 # compile + upload
```

It finds the board itself; pass the port explicitly if it can't
(`bash hardware/arduino-uno/flash.sh /dev/tty.usbmodem14101`).

**Or with the Arduino IDE:** open `mellow_body/mellow_body.ino` → Board:
**Arduino Uno** → Upload.

## Test it (30 seconds, do this before wiring anything else)

Success on boot = **triple blink + beep**. Then:

```bash
arduino-cli monitor -p /dev/tty.usbmodem14101 -c baudrate=115200
```

Type `R` → red strobe + chirps · `H72` → heartbeat pulse · `M` → slow glow.
(IDE equivalent: Serial Monitor at 115200, line ending **Newline**.)

**Close the monitor before starting the backend** — only one program can hold
the port. That single mistake is the #1 integration bug.

## Notes

- Single-color LED (no RGB): states differ by brightness/rhythm, not color. The
  screen carries the color story; the body carries the pulse.
- The UNO reboots each time the backend opens the port (normal Arduino
  auto-reset). The backend waits ~2.2s, then replays the current state, so the
  body always catches up to what the screen is doing.
- Both builds are compile-verified (`arduino:avr:uno`): servo off = 23% flash,
  servo on = 26%. Not yet run on a physical board — the first person to flash it
  should do the serial test above.

## Two firmwares — pick the one matching your wiring

| Sketch | Hardware | Flash it |
|---|---|---|
| `mellow_body/` | one LED (pin 5) + buzzer (pin 8) | `bash hardware/arduino-uno/flash.sh` |
| `mellow_traffic/` | **traffic light module** (red 3, yellow 5, green 6) + buzzer (8) + optional vibro (4) | `bash hardware/arduino-uno/flash.sh <port> mellow_traffic` |

Both speak the identical serial contract, so the backend cannot tell them apart.

### Traffic light state mapping

| State | Lamps | Extra |
|---|---|---|
| MEDITATE | steady **green** | — |
| PEEK | green + **yellow** blink | — |
| STARE | solid **yellow** | low 120 Hz hum every 2 s |
| RAMPAGE | **red** strobe | 880 Hz chirps + vibro pulses |
| BREATHE | **green** slow in/out | 4 s each way |
| HEARTBEAT | **red** lub-dub at live bpm | — |

Lamps are driven with `digitalWrite`, not PWM, on purpose: `tone()` owns Timer2
and would break PWM on pin 3 (red). Traffic lights are binary anyway, and sharp
transitions read better than fades from across a room.

Set `VIBRO_ENABLED 1` at the top of the sketch once the vibro module is wired to
pin 4. `BUZZER_ENABLED 0` if the buzzer isn't attached.

**Not yet run on hardware** — compile-verified only (19% flash). First person to
flash it: the boot self-test sweeps red → yellow → green + one beep, then rests
on green. Then `R` in a serial monitor should strobe red.
