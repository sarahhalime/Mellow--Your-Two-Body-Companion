// MELLOW body — Arduino UNO fallback (same serial contract as the Pico body).
// Reads one command per line over USB serial @115200: M P S R B H<bpm>
// (docs/CONTRACTS.md Contract 2). Unknown input is ignored. The backend
// auto-detects the port, so swapping Pico -> UNO needs zero laptop changes
// (if auto-detect misses it, set PICO_PORT=/dev/tty.usbmodem* in .env).
//
// Wiring (breadboard, e.g. from the Raspberry Pi Starter Kit Pro):
//   LED    -> pin 9 (PWM) through a 220-330 ohm resistor -> GND
//   buzzer -> pin 8 -> GND  (passive piezo; tone() drives it)
//   servo  -> signal pin 6, red 5V, brown GND (optional; set SERVO_ENABLED true)
//
// Upload with the Arduino IDE: board "Arduino Uno", any USB port, Upload.
// Test in the IDE Serial Monitor @115200, line ending "Newline": type R -> strobe.

#include <Arduino.h>

const bool SERVO_ENABLED = false; // flip true only with a servo wired to pin 6

const int LED_PIN = 9;
const int BUZZ_PIN = 8;
const int SERVO_PIN = 6;

#include <Servo.h>
Servo servo;

char state = 'M';
int bpm = 72;
unsigned long lastBeat = 0;
String line = "";

void setLed(int v) { analogWrite(LED_PIN, constrain(v, 0, 255)); }

void setup() {
  pinMode(LED_PIN, OUTPUT);
  pinMode(BUZZ_PIN, OUTPUT);
  Serial.begin(115200);
  if (SERVO_ENABLED) { servo.attach(SERVO_PIN); servo.write(0); }
  // startup self-test: quick triple blink + beep = flashing worked
  for (int i = 0; i < 3; i++) { setLed(255); delay(120); setLed(0); delay(80); }
  tone(BUZZ_PIN, 660, 120);
}

void applyCommand(String cmd) {
  cmd.trim();
  if (cmd.length() == 0) return;
  char c = cmd.charAt(0);
  if (c == 'H') {
    long v = cmd.substring(1).toInt();
    if (v >= 20 && v <= 220) { bpm = v; state = 'H'; }
  } else if (c == 'M' || c == 'P' || c == 'S' || c == 'R' || c == 'B') {
    state = c;
    noTone(BUZZ_PIN);
    if (SERVO_ENABLED) servo.write(c == 'S' ? 90 : 0);
  }
  // anything else: ignored (never crash the body)
}

void loop() {
  while (Serial.available()) {
    char ch = Serial.read();
    if (ch == '\n') { applyCommand(line); line = ""; }
    else if (line.length() < 24) line += ch;
  }

  unsigned long now = millis();

  if (state == 'M') {                 // meditate: slow ~6s breathing glow
    float t = (now % 6000) / 6000.0;
    setLed(30 + 120 * (0.5 - 0.5 * cos(t * 2 * PI)));
  } else if (state == 'P') {          // peek: dim steady
    setLed(40);
  } else if (state == 'S') {          // stare: full bright + low hum pulse every 2s
    setLed(255);
    if (now % 2000 < 60) tone(BUZZ_PIN, 120, 60);
  } else if (state == 'R') {          // rampage: strobe + chirps
    bool on = (now % 100) < 55;
    setLed(on ? 255 : 0);
    if (now % 400 < 40) tone(BUZZ_PIN, 880, 40);
  } else if (state == 'B') {          // breathe: 4s up / 4s down fade
    float t = (now % 8000) / 8000.0;
    float v = t < 0.5 ? (t * 2) : (2 - t * 2);
    setLed(10 + 200 * v);
  } else if (state == 'H') {          // heartbeat: sharp attack, soft decay
    unsigned long interval = 60000UL / bpm;
    unsigned long since = now - lastBeat;
    if (since >= interval) { lastBeat = now; since = 0; }
    if (since < 90) setLed(255);
    else if (since < 200) setLed(60);
    else setLed(8);
  }

  delay(5);
}
