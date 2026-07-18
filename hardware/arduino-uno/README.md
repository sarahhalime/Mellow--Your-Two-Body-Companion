# arduino uno body — the backup brain

If the Pico (or its parts) can't be sorted, this is the same body on an Arduino
UNO. Identical serial contract (`M/P/S/R/B/H<bpm>` @115200, docs/CONTRACTS.md),
so the backend needs **zero changes** — worst case set `PICO_PORT` in `.env` if
auto-detect doesn't spot the UNO.

## Wiring (3 connections, breadboard from the Starter Kit)

| Part | Arduino pin | Note |
|---|---|---|
| LED (long leg) | 9, through a 220–330 Ω resistor | short leg → GND |
| Buzzer (+) | 8 | (−) → GND |
| Servo signal (optional) | 6 | red → 5V, brown → GND; set `SERVO_ENABLED = true` |

## Flash it

1. Install the Arduino IDE (arduino.cc), plug the UNO in over USB.
2. Open `mellow_body/mellow_body.ino` → Board: **Arduino Uno** → Upload.
3. Success = triple blink + beep on boot.
4. Test in the IDE's Serial Monitor (115200 baud, line ending **Newline**):
   type `R` → strobe; `H72` → heartbeat. **Close the Serial Monitor before
   starting the backend** — only one program can hold the port.

## Caveats

- Single-color LED only (no RGB): states differ by brightness pattern, not color.
- Untested-on-hardware as of writing (written as insurance before the board was
  in hand) — the first person to flash it should run the serial test above and
  fix anything weird. It's ~100 lines of plain Arduino C.

## Using the Grove kit's LED/buzzer with the UNO

Same jumper-into-Grove-cable trick as the Pico doc: module SIG → pin 9 (LED) /
pin 8 (buzzer), VCC → 5V, GND → GND. Grove modules are 3.3–5V tolerant. Check
the Qualcomm kit's "Port Adapter" first — it may connect Grove cables directly.
