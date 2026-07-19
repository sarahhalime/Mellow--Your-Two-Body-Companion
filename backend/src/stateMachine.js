// The brain (CONTRACTS.md "State machine"). Owns the creature state, ticks at
// 10Hz, drives the Pico, and emits 'change' whenever the UI should hear about it.
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  TICK_MS, PEEK_MS, STARE_MS, RAMPAGE_MIN_MS,
  STRESS_BPM, STRESS_HOLD_MS, CALM_BPM,
} from './config.js';
import { current as sensorCurrent } from './sensorIngest.js';
import * as pico from './picoSerial.js';
import { vitals } from './vitals.js';
import * as sessionLog from './sessionLog.js';
import { focusStatus } from './focusGuard.js';
import { log } from './log.js';

export const STATES = ['MEDITATE', 'PEEK', 'STARE', 'RAMPAGE', 'HEARTBEAT', 'BREATHE'];

// ---- prefs persistence (data/ is gitignored) --------------------------------
const PREFS_PATH = resolve(dirname(fileURLToPath(import.meta.url)), '../data/prefs.json');

function loadPrefs() {
  try {
    return JSON.parse(fs.readFileSync(PREFS_PATH, 'utf8'));
  } catch {
    return {}; // first boot or unreadable — defaults apply
  }
}

function savePrefs(prefs) {
  try {
    fs.mkdirSync(dirname(PREFS_PATH), { recursive: true });
    fs.writeFileSync(PREFS_PATH, JSON.stringify(prefs, null, 2));
  } catch (err) {
    log('state', `could not persist prefs: ${err.message}`);
  }
}
const STATE_CHAR = { MEDITATE: 'M', PEEK: 'P', STARE: 'S', RAMPAGE: 'R', BREATHE: 'B' };

class StateMachine extends EventEmitter {
  constructor() {
    super();
    this.state = 'MEDITATE';
    this.bpm = 72;
    this.override = null;                                    // manual state or null
    // `goal` (additive): what the user declared they're working on this session.
    this.session = { active: false, startedAt: null, phoneGrabs: 0, goal: '' };
    this.breathing = false;   // user-started breathe (or accepted prompt)
    this.onBreak = false;     // pomodoro break: relax, phone use is allowed
    this.stress = false;      // "breathe with me" prompt condition met
    this.phoneSince = null;   // when the phone became continuously visible
    this.rampageStartedAt = 0;
    this.stressSince = null;
    // UI/desk preferences, synced to every connected window via the broadcast.
    // blobSize: 0.5 (small) .. 1 (medium). calmMode: how the desk overlay behaves
    // while you're focused (MEDITATE) — 'corner' companion or 'hidden' until needed.
    // phoneStand: the 3D-printed dock with the ToF behind it — sessions gate on
    // the phone being parked, and removing it mid-session is a distraction.
    // Prefs persist to disk: a backend restart must never silently flip
    // demo-critical toggles (this bit us three times in one test session).
    this.prefs = { blobSize: 1, calmMode: 'corner', phoneStand: false, ...loadPrefs() };
    this.docked = null;        // true/false from the stand's ToF, null = unknown
    this.absentSince = null;   // camera says nobody at the desk since when
    this.startBlockedAt = 0;   // last "place your phone first" refusal (for the UI)
  }

  start() {
    vitals.on('bpm', ({ bpm }) => this.onBpm(bpm));
    setInterval(() => this.tick(), TICK_MS);
    // Low-rate bpm sampling into the journal so cross-session history has real
    // vitals to aggregate (one line per 30s of session — negligible volume).
    setInterval(() => {
      if (this.session.active && typeof this.bpm === 'number') {
        sessionLog.add({ type: 'bpm', bpm: this.bpm });
      }
    }, 30000);
  }

  onBpm(bpm) {
    this.bpm = bpm;
    if (this.state === 'HEARTBEAT') {
      pico.send(`H${bpm}`); // picoSerial dedupes + rate-limits
      // Stress: bpm >= 85 held for 3s -> frontend shows the breathe prompt.
      if (bpm >= STRESS_BPM) {
        this.stressSince = this.stressSince ?? Date.now();
        if (!this.stress && Date.now() - this.stressSince >= STRESS_HOLD_MS) {
          this.stress = true;
          sessionLog.add({ type: 'stress', bpm });
          log('state', `stress detected (bpm ${bpm} >= ${STRESS_BPM} for ${STRESS_HOLD_MS / 1000}s)`);
          this.emit('change');
        }
      } else if (!this.stress) {
        this.stressSince = null;
      }
    }
    if (this.state === 'BREATHE' && bpm < CALM_BPM) {
      // Calmed down: back to MEDITATE (frontend shows the memo prompt on this transition).
      this.breathing = false;
      log('state', `calm reached (bpm ${bpm} < ${CALM_BPM}) — ending breathe`);
    }
  }

  tick() {
    const next = this.desiredState();
    if (next !== this.state) this.transition(next);
  }

  desiredState() {
    if (this.override) return this.override;         // demo insurance beats everything
    // Pomodoro break: hold MEDITATE and ignore detections entirely. Grabbing
    // your phone on a break is the point, so Mellow must not police it.
    if (this.onBreak) return 'MEDITATE';
    if (!this.session.active) return 'MEDITATE';
    if (this.breathing) return 'BREATHE';

    const sensor = sensorCurrent();
    const dockKnown = this.prefs.phoneStand && this.docked !== null;
    const undocked = this.prefs.phoneStand && this.docked === false;
    if (!sensor.online && !dockKnown) return this.state; // nothing sensing -> freeze

    // Walked away mid-session (camera says nobody's there, no phone in frame):
    // after 10s, rampage summons them back. Skips peek/stare — no audience.
    if (sensor.online && !sensor.person && !sensor.phone && !undocked) {
      this.absentSince = this.absentSince ?? Date.now();
      if (Date.now() - this.absentSince > 10000) return 'RAMPAGE';
    } else {
      this.absentSince = null;
    }

    // A phone in the camera frame OR lifted off the stand — same crime.
    if ((sensor.online && sensor.phone) || undocked) {
      this.phoneSince = this.phoneSince ?? Date.now();
      const held = Date.now() - this.phoneSince;
      // A rampage always lasts its minimum, even if detections flicker.
      if (this.state === 'RAMPAGE' && Date.now() - this.rampageStartedAt < RAMPAGE_MIN_MS) {
        return 'RAMPAGE';
      }
      if (held > STARE_MS) return 'RAMPAGE';
      if (held >= PEEK_MS) return 'STARE';
      return 'PEEK';
    }

    // No phone in frame.
    this.phoneSince = null;
    if (this.state === 'RAMPAGE') {
      if (Date.now() - this.rampageStartedAt < RAMPAGE_MIN_MS) return 'RAMPAGE';
      return 'HEARTBEAT';                            // phone gone after rampage
    }
    if (this.state === 'HEARTBEAT') return 'HEARTBEAT'; // hold until breathe / phone / session end
    return 'MEDITATE';
  }

  transition(next) {
    const prev = this.state;
    this.state = next;
    log('state', `${prev} -> ${next}`);

    if (next === 'RAMPAGE') {
      this.rampageStartedAt = Date.now();
      this.session.phoneGrabs += 1;
      sessionLog.add({ type: 'phoneGrab', count: this.session.phoneGrabs });
    }
    if (next !== 'HEARTBEAT') {
      this.stress = false;
      this.stressSince = null;
    }

    // Body performance: single char for most states, live H<bpm> for HEARTBEAT.
    if (next === 'HEARTBEAT') pico.send(`H${this.bpm}`);
    else pico.send(STATE_CHAR[next]);

    vitals.setState(next);
    sessionLog.add({ type: 'state', from: prev, to: next });
    this.emit('change');
  }

  // ---- frontend -> backend actions (wired by uiSocket) ----

  /** Phone-stand dock state from the body's ToF (true/false/null=unknown). */
  setDock(docked) {
    if (docked === this.docked) return;
    this.docked = docked;
    if (docked !== null) log('state', `phone stand: ${docked ? 'phone docked' : 'phone REMOVED'}`);
    this.tick();
    this.emit('change');
  }

  startSession() {
    if (this.session.active) return;
    // Phone-stand gating: the session literally cannot begin until the phone is
    // parked. Unknown dock (sensor missing) degrades to allowing the start.
    if (this.prefs.phoneStand && this.docked === false) {
      this.startBlockedAt = Date.now();
      log('state', 'session start blocked — place the phone on the stand first');
      this.emit('change');
      return;
    }
    this.session = { active: true, startedAt: Date.now(), phoneGrabs: 0, goal: '' };
    this.breathing = false;
    this.phoneSince = null;
    sessionLog.startSession(this.session.startedAt);
    log('state', 'session started');
    this.emit('change');
  }

  endSession() {
    if (!this.session.active) return;
    sessionLog.endSession();
    this.session = { ...this.session, active: false };
    this.breathing = false;
    log('state', 'session ended');
    this.tick(); // drop back to MEDITATE immediately
    this.emit('change');
  }

  /** Focus guard: what the user says they're working on this session. */
  setGoal(text) {
    const goal = String(text || '').trim().slice(0, 200);
    this.session = { ...this.session, goal };
    sessionLog.add({ type: 'goal', text: goal });
    log('state', goal ? `session goal set: "${goal}"` : 'session goal cleared');
    this.emit('change');
  }

  setOverride(state) {
    if (state !== null && !STATES.includes(state)) {
      log('state', `ignoring override to unknown state "${state}"`);
      return;
    }
    this.override = state;
    log('state', state ? `manual override -> ${state}` : 'manual override cleared');
    this.tick();
    this.emit('change');
  }

  setPrefs(partial) {
    if (!partial || typeof partial !== 'object') return;
    const next = { ...this.prefs };
    if (typeof partial.blobSize === 'number' && Number.isFinite(partial.blobSize)) {
      next.blobSize = Math.min(1, Math.max(0.5, partial.blobSize));
    }
    if (partial.calmMode === 'corner' || partial.calmMode === 'hidden') {
      next.calmMode = partial.calmMode;
    }
    if (typeof partial.phoneStand === 'boolean') {
      next.phoneStand = partial.phoneStand;
    }
    this.prefs = next;
    savePrefs(next);
    log('state', `prefs updated -> size ${next.blobSize.toFixed(2)}, calm ${next.calmMode}, stand ${next.phoneStand ? 'on' : 'off'}`);
    this.emit('change');
  }

  /** Pomodoro break on/off. Never fights a manual override (checked first). */
  setBreak(on) {
    const next = Boolean(on);
    if (next === this.onBreak) return;
    this.onBreak = next;
    if (next) {
      this.breathing = false;
      this.stress = false;
      this.stressSince = null;
    }
    this.phoneSince = null; // don't carry phone-hold time across the boundary
    log('state', next ? 'break started — detections ignored' : 'break ended');
    this.tick();
    this.emit('change');
  }

  setBreathing(on) {
    this.breathing = on;
    if (on) this.stress = false;
    log('state', on ? 'breathe started' : 'breathe stopped');
    this.tick();
    this.emit('change');
  }

  /** The exact CONTRACTS.md /ws/ui state payload (plus a `stress` extra). */
  snapshot() {
    return {
      type: 'state',
      state: this.state,
      bpm: this.bpm,
      detections: sensorCurrent(),
      hardware: pico.status(),
      vitals: { provider: vitals.provider, bpm: this.bpm },
      session: {
        active: this.session.active,
        startedAt: this.session.startedAt,
        phoneGrabs: this.session.phoneGrabs,
        // Extra (additive): the declared focus-guard goal, '' when unset.
        goal: this.session.goal ?? '',
      },
      override: this.override,
      // Extra: focus guard — what you're actually looking at right now.
      focus: focusStatus(),
      // Extra (not in the contract table): lets the UI show "breathe with me".
      stress: this.stress,
      // Extra: desk/blob preferences, synced across every connected window.
      prefs: this.prefs,
      // Extra: phone-stand dock state for the UI (docked null = ToF not reporting).
      dock: {
        enabled: this.prefs.phoneStand,
        docked: this.docked,
        blockedAt: this.startBlockedAt,
      },
    };
  }
}

export const stateMachine = new StateMachine();
