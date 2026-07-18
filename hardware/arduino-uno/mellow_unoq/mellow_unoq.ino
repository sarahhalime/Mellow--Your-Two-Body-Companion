// MELLOW body — Arduino UNO Q edition (the full desk creature).
// Board: arduino:zephyr:unoq · flash: bash hardware/arduino-uno/flash.sh "" mellow_unoq
//
// Speaks the same serial contract as every other body (docs/CONTRACTS.md
// Contract 2): receives M P S R B H<bpm>, and (new, optional, upstream)
// emits telemetry lines the backend understands:
//   T:{"dist":57,"b1":0,"b2":0,"b3":1,"light":312}
//
// Hardware on this build:
//   Traffic light module  red pin 3 · yellow pin 5 · green pin 6  (digital)
//   Grove 16x2 LCD        I2C — Mellow's pixel face + status text
//   Modulino (Qwiic I2C)  Distance (presence) · Buttons x3 · Buzzer · Light
//   Vibro module          pin 4 (rampage rumble)
//
// Every module is optional: each .begin() failure just disables that feature
// and the rest keeps working. The body NEVER crashes on missing hardware.

#include <Arduino.h>
#include <Wire.h>
#include <Arduino_Modulino.h>
#include "rgb_lcd.h"

// ---- pins & flags -----------------------------------------------------------
const int PIN_RED = 3, PIN_YELLOW = 5, PIN_GREEN = 6, PIN_VIBRO = 4;
#define LCD_ENABLED 1

// telemetry cadence (contract: ~2x/second)
const unsigned long TELEMETRY_MS = 450;

// ---- modules ----------------------------------------------------------------
ModulinoDistance distance;
ModulinoButtons buttons;
ModulinoBuzzer buzzer;
ModulinoLight lightSensor;
rgb_lcd lcd;

bool hasDistance = false, hasButtons = false, hasBuzzer = false,
     hasLight = false, hasLcd = false;

// ---- state ------------------------------------------------------------------
char state = 'M';
int bpm = 72;
unsigned long lastBeat = 0;
unsigned long lastTelemetry = 0;
unsigned long lastDistOkAt = 0;   // last time the ToF produced a reading
unsigned long lastRecoverAt = 0;  // module re-init watchdog
String line = "";
char lcdState = 0;               // last state drawn, to avoid I2C spam
unsigned long lcdDynamicAt = 0;  // last dynamic-line refresh

// ---- little helpers ---------------------------------------------------------
void lamps(bool r, bool y, bool g) {
  digitalWrite(PIN_RED, r);
  digitalWrite(PIN_YELLOW, y);
  digitalWrite(PIN_GREEN, g);
  digitalWrite(LED_BUILTIN, r || y || g);
}

void beep(int freq, int ms) {
  if (hasBuzzer) buzzer.tone(freq, ms);
}

// custom LCD glyphs: two hearts (beat animation) + closed eye
byte HEART_FULL[8]  = {0b00000,0b01010,0b11111,0b11111,0b01110,0b00100,0b00000,0b00000};
byte HEART_SMALL[8] = {0b00000,0b00000,0b01010,0b01110,0b00100,0b00000,0b00000,0b00000};

// one face + one status line per state — the LCD is Mellow's desk face
void drawFace(char st) {
  if (!hasLcd) return;
  lcd.clear();
  lcd.setCursor(0, 0);
  switch (st) {
    case 'M': lcd.print("  ( -  _ - ) zZ"); lcd.setCursor(0, 1); lcd.print("focused. good.");  break;
    case 'P': lcd.print("  ( o  _ - )?  "); lcd.setCursor(0, 1); lcd.print("whatcha doing?");  break;
    case 'S': lcd.print("  ( o  _ o )   "); lcd.setCursor(0, 1); lcd.print("i see you...");    break;
    case 'R': lcd.print("  ( >  _ < )!!!"); lcd.setCursor(0, 1); lcd.print("PUT IT DOWN !!");  break;
    case 'B': lcd.print("  ( -  _ - )   "); lcd.setCursor(0, 1); lcd.print("breathe in...");   break;
    case 'H': lcd.write((uint8_t)0); lcd.print(" listening..."); break;
  }
}

// dynamic second lines (breathe in/out swap, live bpm) — refreshed sparingly
void drawDynamic(unsigned long now) {
  if (!hasLcd || now - lcdDynamicAt < 500) return;
  lcdDynamicAt = now;
  if (state == 'B') {
    lcd.setCursor(0, 1);
    lcd.print((now % 8000) < 4000 ? "breathe in...   " : "breathe out...  ");
  } else if (state == 'H') {
    lcd.setCursor(0, 0);
    unsigned long since = millis() - lastBeat;
    lcd.write((uint8_t)(since < 200 ? 0 : 1)); // heart swells on the beat
    lcd.print(" ");
    lcd.print(bpm);
    lcd.print(" bpm        ");
    lcd.setCursor(0, 1);
    lcd.print("your heart + me ");
  }
}

// ---- setup ------------------------------------------------------------------
void setup() {
  pinMode(PIN_RED, OUTPUT);
  pinMode(PIN_YELLOW, OUTPUT);
  pinMode(PIN_GREEN, OUTPUT);
  pinMode(PIN_VIBRO, OUTPUT);
  pinMode(LED_BUILTIN, OUTPUT);
  Serial.begin(115200);

  Modulino.begin();
  hasDistance = distance.begin();
  hasButtons = buttons.begin();
  hasBuzzer = buzzer.begin();
  hasLight = lightSensor.begin();

#if LCD_ENABLED
  lcd.begin(16, 2);
  lcd.createChar(0, HEART_FULL);
  lcd.createChar(1, HEART_SMALL);
  hasLcd = true;
  lcd.setCursor(0, 0);
  lcd.print("MELLOW is awake");
  lcd.setCursor(0, 1);
  lcd.print(hasDistance ? "sensors: ok" : "sensors: partial");
#endif

  // boot self-test: lamp sweep + chirp = flash worked, before any software
  lamps(1, 0, 0); delay(200);
  lamps(0, 1, 0); delay(200);
  lamps(0, 0, 1); delay(200);
  beep(660, 120);
  delay(600);
  drawFace('M');
}

// ---- serial contract in -----------------------------------------------------
void applyCommand(String cmd) {
  cmd.trim();
  if (cmd.length() == 0) return;
  char c = cmd.charAt(0);
  if (c == 'H') {
    long v = cmd.substring(1).toInt();
    if (v >= 20 && v <= 220) {
      bpm = v;
      if (state != 'H') { state = 'H'; drawFace('H'); }
    }
  } else if (c == 'M' || c == 'P' || c == 'S' || c == 'R' || c == 'B') {
    if (state != c) drawFace(c);
    state = c;
    digitalWrite(PIN_VIBRO, LOW);
  }
  // anything else: ignored — never crash the body
}

// ---- telemetry out ----------------------------------------------------------
void sendTelemetry(unsigned long now) {
  if (now - lastTelemetry < TELEMETRY_MS) return;
  lastTelemetry = now;

  int distCm = -1;
  if (hasDistance && distance.available()) {
    float mm = distance.get();
    if (mm >= 0) {
      distCm = (int)(mm / 10.0f);
      lastDistOkAt = now;
    }
  }

  // module watchdog: a reseated cable or a stalled ToF must not need a reboot.
  // Every 10s, re-init anything missing — and the distance sensor if it has
  // gone quiet for 10s while claiming to be present.
  if (now - lastRecoverAt > 10000) {
    lastRecoverAt = now;
    if (!hasDistance || (now - lastDistOkAt > 10000)) {
      hasDistance = distance.begin();
      if (hasDistance) lastDistOkAt = now; // give it a fresh grace window
    }
    if (!hasButtons) hasButtons = buttons.begin();
    if (!hasBuzzer) hasBuzzer = buzzer.begin();
    if (!hasLight) hasLight = lightSensor.begin();
  }
  int b1 = 0, b2 = 0, b3 = 0;
  if (hasButtons) {
    buttons.update();
    b1 = buttons.isPressed(0) ? 1 : 0;
    b2 = buttons.isPressed(1) ? 1 : 0;
    b3 = buttons.isPressed(2) ? 1 : 0;
  }
  int lux = -1;
  if (hasLight) {
    lightSensor.update();
    lux = lightSensor.getLux();
  }

  char buf[96];
  snprintf(buf, sizeof(buf), "T:{\"dist\":%d,\"b1\":%d,\"b2\":%d,\"b3\":%d,\"light\":%d}",
           distCm, b1, b2, b3, lux);
  Serial.println(buf);
}

// ---- main loop --------------------------------------------------------------
void loop() {
  while (Serial.available()) {
    char ch = Serial.read();
    if (ch == '\n') { applyCommand(line); line = ""; }
    else if (line.length() < 24) line += ch;
  }

  unsigned long now = millis();

  if (state == 'M') {                 // focused: steady green
    lamps(0, 0, 1);
    digitalWrite(PIN_VIBRO, LOW);
  } else if (state == 'P') {          // peeking: green + yellow blink
    lamps(0, (now % 1400) < 160, 1);
  } else if (state == 'S') {          // staring: solid yellow + low hum
    lamps(0, 1, 0);
    if (now % 2000 < 60) beep(120, 60);
  } else if (state == 'R') {          // rampage: red strobe + chirps + rumble
    bool on = (now % 200) < 110;
    lamps(on, 0, 0);
    digitalWrite(PIN_VIBRO, on);
    if (now % 400 < 40) beep(880, 40);
  } else if (state == 'B') {          // breathing: slow green swell
    unsigned long t = now % 8000;
    bool on = t < 4000 ? (t % 1000) < (t / 4) : ((8000 - t) % 1000) < ((8000 - t) / 4);
    lamps(0, 0, on);
  } else if (state == 'H') {          // heartbeat: red lub-dub at live bpm
    unsigned long interval = 60000UL / bpm;
    unsigned long since = now - lastBeat;
    if (since >= interval) { lastBeat = now; since = 0; }
    bool on = (since < 90) || (since > 170 && since < 240);
    lamps(on, 0, 0);
  }

  drawDynamic(now);
  sendTelemetry(now);
  delay(5);
}
