// Body telemetry adapter (CONTRACTS.md Contract 2, upstream): turns the UNO Q's
// sensor lines into dock state, physical buttons, and shake reactions.
// Everything here is optional garnish — a silent body changes nothing.
import { onTelemetry } from './picoSerial.js';
import * as sessionLog from './sessionLog.js';
import { log } from './log.js';
import { pomodoro } from './pomodoro.js';
// uiSocket does not import this module, so this direction is cycle-free.
import { say } from './uiSocket.js';

// The ToF sits behind the 3D-printed phone stand: a docked phone reads a few cm.
// Hysteresis so a wobbly reading at the boundary can't flap dock/undock.
const DOCK_CM = 12;
const UNDOCK_CM = 18;

// b3 (end session) must be HELD ~1s — telemetry frames are ~450ms apart, so two
// consecutive pressed frames ≈ deliberate. Taps and bumps do nothing.
const B3_HOLD_FRAMES = 2;

export function start(stateMachine, { onShake } = {}) {
  const prev = { b1: 0, b2: 0, b3: 0 };
  let b3Held = 0;
  let b3Fired = false;
  let docked = null;
  let farStreak = 0;

  onTelemetry((t) => {
    // ---- phone stand (only meaningful when the pref is on; sent regardless) --
    if (typeof t.dist === 'number' && t.dist >= 0) {
      // A -1 (no reading) changes NOTHING: the ToF stalls and self-heals every
      // few seconds, and flapping dock -> unknown -> dock on every stall spammed
      // state changes. No reading = no new information; last state stands.
      //
      // UNDOCK is debounced (2 consecutive far frames ≈ 1s): the laser
      // occasionally misses glossy phone glass and reads far for one frame,
      // which flashed a false "phone REMOVED" peek while the phone sat parked.
      // DOCK is instant — putting the phone back should feel immediate.
      let next = docked;
      if (t.dist <= DOCK_CM) {
        farStreak = 0;
        next = true;
      } else if (t.dist >= UNDOCK_CM) {
        farStreak += 1;
        if (farStreak >= 2) next = false;
      }
      if (next !== docked) {
        docked = next;
        stateMachine.setDock(docked);
        sessionLog.add({ type: 'dock', docked });
      }
    }

    // ---- buttons: A start · B break · C end (hold) ---------------------------
    const pressed = (k) => t[k] === 1 && prev[k] === 0;

    if (pressed('b1')) {
      stateMachine.startSession();
      log('body', 'button A → start session');
      sessionLog.add({ type: 'button', btn: 'A' });
    }
    if (pressed('b2')) {
      // Break button: focus -> break now; break -> end the break early.
      const phase = pomodoro.getState().phase;
      if (phase === 'focus' || phase === 'break') {
        pomodoro.skip();
        log('body', `button B → ${phase === 'focus' ? 'break time' : 'break over'}`);
      } else {
        // idle: begin a focus block (startTimer, NOT start — start() only spins
        // the internal tick loop and visibly does nothing; hard-won knowledge)
        pomodoro.startTimer();
        // The break transitions already announce themselves (A1/A2 in uiSocket);
        // starting a block had no cue at all, so you couldn't tell the press
        // registered without looking at the screen.
        say('Starting pomodoro.', 'break-start');
        log('body', 'button B → pomodoro started');
      }
      sessionLog.add({ type: 'button', btn: 'B' });
    }
    if (t.b3 === 1) {
      b3Held += 1;
      if (b3Held >= B3_HOLD_FRAMES && !b3Fired) {
        b3Fired = true;
        stateMachine.endSession();
        log('body', 'button C held → end session');
        sessionLog.add({ type: 'button', btn: 'C' });
      }
    } else if (typeof t.b3 === 'number') {
      b3Held = 0;
      b3Fired = false;
    }

    // ---- shake / pick-up: the blob got startled ------------------------------
    if (t.shake === 1) {
      log('body', 'shaken! (easy there)');
      sessionLog.add({ type: 'shake' });
      if (onShake) onShake();
    }

    for (const k of ['b1', 'b2', 'b3']) {
      if (typeof t[k] === 'number') prev[k] = t[k];
    }
  });
}
