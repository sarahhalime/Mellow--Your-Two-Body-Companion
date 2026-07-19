// MELLOW body — Arduino UNO Q edition (the 3D-printed desk creature).
// Board: arduino:zephyr:unoq · flash: bash hardware/arduino-uno/flash.sh "" mellow_unoq
//
// Serial contract (docs/CONTRACTS.md Contract 2):
//   in : M P S R B H<bpm>  +  A1 (break-time cue)  A2 (break-over cue)
//        L<text> (show <=16 chars on LCD row 2 for ~5s)
//   out: T:{"dist":7,"b1":0,"b2":0,"b3":0,"shake":0}   ~2x/second
//
// Body plan (3D-printed blob):
//   ToF distance     behind the phone stand — phone docked = dist < ~12cm
//   Buttons x3       stick out of the shell: A start · B break · C end (hold)
//   Movement (IMU)   inside: shake/pick-up -> startled reaction + telemetry
//   Traffic light    red 3 · yellow 5 · green 6
//   Grove 16x2 LCD   Mellow's face + contextual messages
//   Vibro pin 4 + Modulino buzzer  rampage rumble + break cues
//
// Every module is optional and self-healing (10s watchdog): a reseated cable
// never needs a reboot. The body NEVER crashes on missing hardware.

#include <Arduino.h>
#include <Wire.h>
#include <Arduino_Modulino.h>
#include "rgb_lcd.h"

const int PIN_RED = 3, PIN_YELLOW = 5, PIN_GREEN = 6;
const unsigned long TELEMETRY_MS = 450;
const float SHAKE_G = 0.55;            // accel delta that counts as a shake
const unsigned long SHAKE_COOLDOWN_MS = 1500;

ModulinoDistance distance;
ModulinoButtons buttons;
ModulinoBuzzer buzzer;
ModulinoMovement movement;
ModulinoVibro vibro;
rgb_lcd lcd;

bool hasDistance = false, hasButtons = false, hasBuzzer = false,
     hasMovement = false, hasVibro = false, hasLcd = false;

// ---- state ------------------------------------------------------------------
char state = 'M';
int bpm = 72;
unsigned long lastBeat = 0;
unsigned long lastTelemetry = 0;
unsigned long lastDistOkAt = 0;
unsigned long lastRecoverAt = 0;
int lastDistCm = -1;
String line = "";

// shake detection
float prevMag = 1.0;
bool shakePending = false;             // reported in the next telemetry frame
unsigned long lastShakeAt = 0;

// one-shot alerts (A1/A2) — a small timeline played non-blocking
int alertType = 0;
unsigned long alertT0 = 0;

// LCD message line (L<text>) + face restore
unsigned long msgUntil = 0;
unsigned long lcdDynamicAt = 0;

void lamps(bool r, bool y, bool g) {
  digitalWrite(PIN_RED, r);
  digitalWrite(PIN_YELLOW, y);
  digitalWrite(PIN_GREEN, g);
  digitalWrite(LED_BUILTIN, r || y || g);
}

void beep(int freq, int ms) {
  if (hasBuzzer) buzzer.tone(freq, ms);
}

void rumble(int ms) {
  if (hasVibro) vibro.on(ms); // non-blocking; module times itself out
}

byte HEART_FULL[8]  = {0b00000,0b01010,0b11111,0b11111,0b01110,0b00100,0b00000,0b00000};
byte HEART_SMALL[8] = {0b00000,0b00000,0b01010,0b01110,0b00100,0b00000,0b00000,0b00000};

void drawFace(char st) {
  if (!hasLcd) return;
  lcd.clear();
  lcd.setCursor(0, 0);
  switch (st) {
    // 'I' is idle: awake, but no session running yet. Same calm body as 'M' —
    // only the caption differs, so the board reads as ready instead of claiming
    // you're focused when you haven't started.
    case 'I': lcd.print("Mellow is awake!"); lcd.setCursor(0, 1); lcd.print("Are you ready?  "); break;
    case 'M': lcd.print("  ( -  _ - ) zZ"); lcd.setCursor(0, 1); lcd.print("focused. good.");  break;
    case 'P': lcd.print("  ( o  _ - )?  "); lcd.setCursor(0, 1); lcd.print("whatcha doing?");  break;
    case 'S': lcd.print("  ( o  _ o )   "); lcd.setCursor(0, 1); lcd.print("i see you...");    break;
    case 'R': lcd.print("  ( >  _ < )!!!"); lcd.setCursor(0, 1); lcd.print("PUT IT DOWN !!");  break;
    case 'B': lcd.print("  ( -  _ - )   "); lcd.setCursor(0, 1); lcd.print("breathe in...");   break;
    case 'H': lcd.write((uint8_t)0); lcd.print(" listening..."); break;
  }
}

void showMessage(const String& txt) {
  if (!hasLcd) return;
  lcd.setCursor(0, 1);
  String padded = txt.substring(0, 16);
  while (padded.length() < 16) padded += ' ';
  lcd.print(padded);
  msgUntil = millis() + 5000;
}

void startledFace() {
  if (!hasLcd) return;
  lcd.clear();
  lcd.setCursor(0, 0);
  lcd.print("  ( O  o O )!  ");
  lcd.setCursor(0, 1);
  lcd.print("woah!! easy!!");
  msgUntil = millis() + 2000; // restores the state face afterwards
}

void drawDynamic(unsigned long now) {
  if (!hasLcd || now - lcdDynamicAt < 500) return;
  lcdDynamicAt = now;
  if (msgUntil) {
    if (now < msgUntil) return;      // a message owns the LCD right now
    msgUntil = 0;
    drawFace(state);                  // message expired -> restore the face
    return;
  }
  if (state == 'B') {
    lcd.setCursor(0, 1);
    lcd.print((now % 8000) < 4000 ? "breathe in...   " : "breathe out...  ");
  } else if (state == 'H') {
    lcd.setCursor(0, 0);
    unsigned long since = millis() - lastBeat;
    lcd.write((uint8_t)(since < 200 ? 0 : 1));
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
  pinMode(LED_BUILTIN, OUTPUT);
  Serial.begin(115200);

  Modulino.begin();
  hasDistance = distance.begin();
  hasButtons = buttons.begin();
  hasBuzzer = buzzer.begin();
  hasMovement = movement.begin();
  hasVibro = vibro.begin();

  lcd.begin(16, 2);
  lcd.createChar(0, HEART_FULL);
  lcd.createChar(1, HEART_SMALL);
  hasLcd = true;
  lcd.setCursor(0, 0);
  lcd.print("MELLOW is awake");

  lamps(1, 0, 0); delay(200);
  lamps(0, 1, 0); delay(200);
  lamps(0, 0, 1); delay(200);
  beep(660, 120);
  delay(600);
  state = 'I';     // awake, waiting for a session — not "focused" yet
  drawFace('I');
}

// ---- serial in --------------------------------------------------------------
void applyCommand(String cmd) {
  cmd.trim();
  if (cmd.length() == 0) return;
  char c = cmd.charAt(0);
  if (c == 'H') {
    long v = cmd.substring(1).toInt();
    if (v >= 20 && v <= 220) {
      bpm = v;
      if (state != 'H') { state = 'H'; msgUntil = 0; drawFace('H'); }
    }
  } else if (c == 'A') {
    long which = cmd.substring(1).toInt();
    if (which == 1 || which == 2) {
      alertType = which;
      alertT0 = millis();
      showMessage(which == 1 ? "break time! :)" : "break's over!");
    }
  } else if (c == 'L') {
    showMessage(cmd.substring(1));
  } else if (c == 'I' || c == 'M' || c == 'P' || c == 'S' || c == 'R' || c == 'B') {
    if (state != c) { msgUntil = 0; drawFace(c); }
    state = c;
    if (hasVibro) vibro.off();
  }
  // anything else: ignored — never crash the body
}

// ---- sensors ----------------------------------------------------------------
void pollDistance(unsigned long now) {
  if (hasDistance && distance.available()) {
    float mm = distance.get();
    if (mm >= 0) {
      lastDistCm = (int)(mm / 10.0f);
      lastDistOkAt = now;
    }
  }
  if (now - lastRecoverAt > 10000) {   // self-healing watchdog
    lastRecoverAt = now;
    if (!hasDistance || (now - lastDistOkAt > 10000)) {
      hasDistance = distance.begin();
      if (hasDistance) lastDistOkAt = now;
    }
    if (!hasButtons) hasButtons = buttons.begin();
    if (!hasBuzzer) hasBuzzer = buzzer.begin();
    if (!hasMovement) hasMovement = movement.begin();
    if (!hasVibro) hasVibro = vibro.begin();
  }
}

void pollMovement(unsigned long now) {
  if (!hasMovement) return;
  movement.update();
  float x = movement.getX(), y = movement.getY(), z = movement.getZ();
  float mag = sqrtf(x * x + y * y + z * z);
  float delta = fabsf(mag - prevMag);
  prevMag = mag;
  if (delta > SHAKE_G && now - lastShakeAt > SHAKE_COOLDOWN_MS) {
    lastShakeAt = now;
    shakePending = true;
    startledFace();                    // local reaction, instantly
    beep(1046, 80);
    beep(784, 80);
    rumble(120);
  }
}

// ---- alert timeline (non-blocking) ------------------------------------------
void playAlert(unsigned long now) {
  if (!alertType) return;
  unsigned long t = now - alertT0;
  if (alertType == 1) {                // break time: 3 rising chirps + pulses
    if (t < 900) {
      if (t < 20) { beep(523, 120); rumble(150); }
      else if (t >= 300 && t < 320) { beep(659, 120); rumble(150); }
      else if (t >= 600 && t < 620) { beep(784, 160); rumble(200); }
    } else { alertType = 0; }
  } else {                             // break over: two firm buzzes
    if (t < 1000) {
      if (t < 20) { beep(784, 200); rumble(260); }
      else if (t >= 500 && t < 520) { beep(523, 260); rumble(300); }
    } else { alertType = 0; }
  }
}

// ---- telemetry --------------------------------------------------------------
void sendTelemetry(unsigned long now) {
  if (now - lastTelemetry < TELEMETRY_MS) return;
  lastTelemetry = now;

  int distCm = (now - lastDistOkAt < 2000) ? lastDistCm : -1;
  int b1 = 0, b2 = 0, b3 = 0;
  if (hasButtons) {
    buttons.update();
    b1 = buttons.isPressed(0) ? 1 : 0;
    b2 = buttons.isPressed(1) ? 1 : 0;
    b3 = buttons.isPressed(2) ? 1 : 0;
  }

  char buf[96];
  snprintf(buf, sizeof(buf), "T:{\"dist\":%d,\"b1\":%d,\"b2\":%d,\"b3\":%d,\"shake\":%d}",
           distCm, b1, b2, b3, shakePending ? 1 : 0);
  shakePending = false;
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
  static unsigned long lastRumbleAt = 0;
  bool alertOwnsVibro = alertType != 0;

  if (state == 'M' || state == 'I') {
    lamps(0, 0, 1);   // idle and meditate share the same calm body
  } else if (state == 'P') {
    lamps(0, (now % 1400) < 160, 1);
  } else if (state == 'S') {
    lamps(0, 1, 0);
    if (now % 2000 < 60) beep(120, 60);
  } else if (state == 'R') {
    bool on = (now % 200) < 110;
    lamps(on, 0, 0);
    if (!alertOwnsVibro && now - lastRumbleAt > 400) {  // rampage rumble
      lastRumbleAt = now;
      rumble(220);
    }
    if (now % 400 < 40) beep(880, 40);
  } else if (state == 'B') {
    unsigned long t = now % 8000;
    bool on = t < 4000 ? (t % 1000) < (t / 4) : ((8000 - t) % 1000) < ((8000 - t) / 4);
    lamps(0, 0, on);
  } else if (state == 'H') {
    unsigned long interval = 60000UL / bpm;
    unsigned long since = now - lastBeat;
    if (since >= interval) { lastBeat = now; since = 0; }
    bool on = (since < 90) || (since > 170 && since < 240);
    lamps(on, 0, 0);
  }

  pollDistance(now);
  pollMovement(now);
  playAlert(now);
  drawDynamic(now);
  sendTelemetry(now);
  delay(5);
}
