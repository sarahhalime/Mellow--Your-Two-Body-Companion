// The brain (CONTRACTS.md "State machine"). Owns the creature state, ticks at
// 10Hz, drives the Pico, and emits 'change' whenever the UI should hear about it.
import { EventEmitter } from 'node:events';
import {
  TICK_MS, PEEK_MS, STARE_MS, RAMPAGE_MIN_MS,
  STRESS_BPM, STRESS_HOLD_MS, CALM_BPM, AWAY_RAMPAGE_MS,
} from './config.js';
import { current as sensorCurrent } from './sensorIngest.js';
import * as pico from './picoSerial.js';
import { vitals } from './vitals.js';
import * as sessionLog from './sessionLog.js';
import { log } from './log.js';

export const STATES = ['MEDITATE', 'PEEK', 'STARE', 'RAMPAGE', 'HEARTBEAT', 'BREATHE'];
const STATE_CHAR = { MEDITATE: 'M', PEEK: 'P', STARE: 'S', RAMPAGE: 'R', BREATHE: 'B' };

class StateMachine extends EventEmitter {
  constructor() {
    super();
    this.state = 'MEDITATE';
    this.bpm = 72;
    this.override = null;                                    // manual state or null
    this.session = {
      active: false, startedAt: null, phoneGrabs: 0,
      away: false, awaySeconds: 0, awayCount: 0,
    };
    this.breathing = false;   // user-started breathe (or accepted prompt)
    this.stress = false;      // "breathe with me" prompt condition met
    this.phoneSince = null;   // when the phone became continuously visible
    this.rampageStartedAt = 0;
    this.stressSince = null;
    this.awaySince = null;         // when the current away period started (for awaySeconds)
    this.awayRampageSince = null;  // short confirm timer before an away RAMPAGE
  }

  start() {
    vitals.on('bpm', ({ bpm }) => this.onBpm(bpm));
    setInterval(() => this.tick(), TICK_MS);
    // Low-rate vitals sampling into the journal so a session's history has
    // real bpm/rr/hrv to look back on (one line per 30s — negligible volume).
    setInterval(() => {
      if (!this.session.active) return;
      const v = vitals.snapshot();
      sessionLog.add({ type: 'vitals', bpm: this.bpm, rr: v.rr, hrv: v.hrv });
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
    if (!this.session.active) return 'MEDITATE';
    if (this.breathing) return 'BREATHE';

    // Left the desk (Presage face-presence — already debounced ~10s in the
    // frontend hook before session.away ever flips true). Independent of the
    // QNX phone sensor: give it a short confirm, then summon them back.
    if (this.session.away) {
      this.awayRampageSince = this.awayRampageSince ?? Date.now();
      if (this.state === 'RAMPAGE' && Date.now() - this.rampageStartedAt < RAMPAGE_MIN_MS) {
        return 'RAMPAGE';
      }
      if (Date.now() - this.awayRampageSince >= AWAY_RAMPAGE_MS) return 'RAMPAGE';
      return this.state;
    }
    this.awayRampageSince = null;

    const sensor = sensorCurrent();
    if (!sensor.online) return this.state;           // sensor offline -> freeze

    if (sensor.phone) {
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
      // Away-triggered rampage is a distinct cause from a phone grab — keep
      // the counters/journal separate so history can tell them apart later.
      if (this.session.away) {
        log('state', 'rampage: user is away from the desk');
      } else {
        this.session.phoneGrabs += 1;
        sessionLog.add({ type: 'phoneGrab', count: this.session.phoneGrabs });
      }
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

  startSession() {
    if (this.session.active) return;
    this.session = {
      active: true, startedAt: Date.now(), phoneGrabs: 0,
      away: false, awaySeconds: 0, awayCount: 0,
    };
    this.breathing = false;
    this.phoneSince = null;
    this.awaySince = null;
    this.awayRampageSince = null;
    sessionLog.startSession(this.session.startedAt);
    log('state', 'session started');
    this.emit('change');
  }

  endSession() {
    if (!this.session.active) return;
    // Close out an open away period so awaySeconds is final before it's logged.
    if (this.session.away && this.awaySince) {
      const seconds = Math.round((Date.now() - this.awaySince) / 1000);
      this.session.awaySeconds += seconds;
      sessionLog.add({ type: 'presence', state: 'present', awaySeconds: seconds });
    }
    sessionLog.endSession();
    this.session = { ...this.session, active: false, away: false };
    this.breathing = false;
    this.awaySince = null;
    this.awayRampageSince = null;
    log('state', 'session ended');
    this.tick(); // drop back to MEDITATE immediately
    this.emit('change');
  }

  /**
   * Debounced Presage face-presence signal from the desk-mode SmartSpectra
   * hook (kNoFaceFound, ~10s confirm on the frontend). Ignored outside an
   * active session and de-duped against redundant/repeated signals.
   */
  setPresence(away) {
    if (!this.session.active) return;
    if (away === this.session.away) return;
    if (away) {
      this.session.away = true;
      this.session.awayCount += 1;
      this.awaySince = Date.now();
      sessionLog.add({ type: 'presence', state: 'away' });
      log('state', 'presence: user left the desk');
    } else {
      const seconds = this.awaySince ? Math.round((Date.now() - this.awaySince) / 1000) : 0;
      this.session.away = false;
      this.session.awaySeconds += seconds;
      this.awaySince = null;
      this.awayRampageSince = null;
      sessionLog.add({ type: 'presence', state: 'present', awaySeconds: seconds });
      log('state', `presence: user returned (away ${seconds}s)`);
    }
    this.tick();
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
      vitals: vitals.snapshot(),
      session: {
        active: this.session.active,
        startedAt: this.session.startedAt,
        phoneGrabs: this.session.phoneGrabs,
        // Extra (additive): Presage face-presence accountability.
        away: this.session.away,
        awaySeconds: this.session.awaySeconds,
        awayCount: this.session.awayCount,
      },
      override: this.override,
      // Extra (not in the contract table): lets the UI show "breathe with me".
      stress: this.stress,
    };
  }
}

export const stateMachine = new StateMachine();
