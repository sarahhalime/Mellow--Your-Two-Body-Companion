// Body telemetry adapter (CONTRACTS.md Contract 2, upstream): turns the UNO Q's
// sensor lines into presence + physical button actions. Everything here is
// optional garnish — a body that never sends telemetry changes nothing.
import { onTelemetry } from './picoSerial.js';
import { ingestBody } from './sensorIngest.js';
import * as sessionLog from './sessionLog.js';
import { log } from './log.js';

const PRESENCE_CM = 100; // closer than this = someone is at the desk

export function start(stateMachine) {
  const prev = { b1: 0, b2: 0, b3: 0 };
  let overrideOn = false;

  onTelemetry((t) => {
    // distance -> presence (camera sources outrank inside ingestBody)
    if (typeof t.dist === 'number' && t.dist >= 0) {
      ingestBody(t.dist < PRESENCE_CM);
    }

    const pressed = (k) => t[k] === 1 && prev[k] === 0;

    if (pressed('b1')) {
      const active = stateMachine.snapshot().session?.active;
      if (active) stateMachine.endSession();
      else stateMachine.startSession();
      log('body', `button 1 → ${active ? 'end' : 'start'} session`);
      sessionLog.add({ type: 'button', btn: 1 });
    }
    if (pressed('b2')) {
      const breathing = stateMachine.snapshot().state === 'BREATHE';
      stateMachine.setBreathing(!breathing);
      log('body', `button 2 → breathe ${breathing ? 'stop' : 'start'}`);
      sessionLog.add({ type: 'button', btn: 2 });
    }
    if (pressed('b3')) {
      overrideOn = !overrideOn;
      stateMachine.setOverride(overrideOn ? 'RAMPAGE' : null);
      log('body', `button 3 → rampage override ${overrideOn ? 'ON' : 'off'}`);
      sessionLog.add({ type: 'button', btn: 3 });
    }

    for (const k of ['b1', 'b2', 'b3']) {
      if (typeof t[k] === 'number') prev[k] = t[k];
    }
  });
}
