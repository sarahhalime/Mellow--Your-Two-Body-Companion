// MELLOW body — traffic light edition (Arduino UNO).
// Same serial contract as every other body: M P S R B H<bpm> @115200, one per
// line, unknown input ignored (docs/CONTRACTS.md Contract 2). The backend
// cannot tell which body board is plugged in.
//
// Why a traffic light: it reads across a room. Green = focused, yellow = she's
// suspicious, red = caught you. No explanation needed for a judge walking past.
//
// WIRING (matches the team's existing setup):
//   red    -> pin 3
//   yellow -> pin 5
//   green  -> pin 6
//   buzzer -> pin 8   (optional; set BUZZER_ENABLED 0 if unwired)
//   vibro  -> pin 4   (optional; Modulino vibro or any motor driver input)
//
// The lamps are driven with digitalWrite, NOT analogWrite, on purpose: tone()
// owns Timer2, which would break PWM fades on pin 3. Traffic lights are binary
// anyway, and sharp on/off looks better than a mushy fade at demo distance.

#include <Arduino.h>

#define BUZZER_ENABLED 1
#define VIBRO_ENABLED  0   // set 1 once the vibro module is wired to pin 4

const int RED = 3;
const int YELLOW = 5;
const int GREEN = 6;
const int BUZZ = 8;
const int VIBRO = 4;
const int BUILTIN_LED = 13; // mirrors the active lamp so the chain is visible unwired

char state = 'M';
int bpm = 72;
unsigned long lastBeat = 0;
String line = "";

void lamps(bool r, bool y, bool g) {
  digitalWrite(RED, r ? HIGH : LOW);
  digitalWrite(YELLOW, y ? HIGH : LOW);
  digitalWrite(GREEN, g ? HIGH : LOW);
  digitalWrite(BUILTIN_LED, (r || y || g) ? HIGH : LOW);
}

void beep(int freq, int ms) {
#if BUZZER_ENABLED
  tone(BUZZ, freq, ms);
#endif
}

void buzz(bool on) {
#if VIBRO_ENABLED
  digitalWrite(VIBRO, on ? HIGH : LOW);
#endif
}

void setup() {
  pinMode(RED, OUTPUT);
  pinMode(YELLOW, OUTPUT);
  pinMode(GREEN, OUTPUT);
  pinMode(BUILTIN_LED, OUTPUT);
#if BUZZER_ENABLED
  pinMode(BUZZ, OUTPUT);
#endif
#if VIBRO_ENABLED
  pinMode(VIBRO, OUTPUT);
#endif
  Serial.begin(115200);

  // startup self-test: sweep the lamps + one beep, so a teammate can see at a
  // glance that the flash worked before any software is running
  lamps(1, 0, 0); delay(220);
  lamps(0, 1, 0); delay(220);
  lamps(0, 0, 1); delay(220);
  beep(660, 120);
  lamps(0, 0, 1); // settle on green = calm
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
    noTone(BUZZ);
    buzz(false);
  }
  // anything else: ignored — never crash the body
}

void loop() {
  while (Serial.available()) {
    char ch = Serial.read();
    if (ch == '\n') { applyCommand(line); line = ""; }
    else if (line.length() < 24) line += ch;
  }

  unsigned long now = millis();

  if (state == 'M') {            // focused: steady green
    lamps(0, 0, 1);
    buzz(false);
  } else if (state == 'P') {     // peeking: green with a yellow blink
    bool blink = (now % 1400) < 160;
    lamps(0, blink, 1);
  } else if (state == 'S') {     // staring: solid yellow + low hum
    lamps(0, 1, 0);
    if (now % 2000 < 60) beep(120, 60);
  } else if (state == 'R') {     // rampage: red strobe, chirps, vibration
    bool on = (now % 200) < 110;
    lamps(on, 0, 0);
    if (now % 400 < 40) beep(880, 40);
    buzz(on);
  } else if (state == 'B') {     // breathing: slow green in/out (4s each way)
    unsigned long t = now % 8000;
    bool on = t < 4000 ? (t % 1000) < (t / 4)          // ramp in
                       : ((8000 - t) % 1000) < ((8000 - t) / 4); // ramp out
    lamps(0, 0, on);
  } else if (state == 'H') {     // heartbeat: red double-thump at the live bpm
    unsigned long interval = 60000UL / bpm;
    unsigned long since = now - lastBeat;
    if (since >= interval) { lastBeat = now; since = 0; }
    // lub (90ms) ... dub (70ms) — reads as a real heartbeat, not a blink
    bool on = (since < 90) || (since > 170 && since < 240);
    lamps(on, 0, 0);
  }

  delay(5);
}
