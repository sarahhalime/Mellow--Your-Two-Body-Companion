// The brain (CONTRACTS.md "State machine"). Owns the creature state, ticks at
// 10Hz, drives the Pico, and emits 'change' whenever the UI should hear about it.
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  TICK_MS, PEEK_MS, STARE_MS, RAMPAGE_MIN_MS,
  STRESS_BPM, STRESS_HOLD_MS, CALM_BPM, AWAY_RAMPAGE_MS, HEARTBEAT_MAX_MS,
  MIN_BREATHE_MS,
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
    this.session = {
      active: false, startedAt: null, phoneGrabs: 0, goal: '',
      away: false, awaySeconds: 0, awayCount: 0,
    };
    this.breathing = false;   // user-started breathe (or accepted prompt)
    this.onBreak = false;     // pomodoro break: relax, phone use is allowed
    this.stress = false;      // "breathe with me" prompt condition met
    this.phoneSince = null;   // when the phone became continuously visible
    this.rampageStartedAt = 0;
    this.heartbeatStartedAt = 0;   // when HEARTBEAT began (for the recovery timeout)
    this.breathingStartedAt = 0;   // when BREATHE began (for the min-breathe guard)
    this.rampageCause = null;      // 'away' | 'phone' — which crime triggered the current RAMPAGE
    this.stressSince = null;
    this.awaySince = null;         // when the current away period started (for awaySeconds)
    this.awayRampageSince = null;  // short confirm timer before an away RAMPAGE
    // UI/desk preferences, synced to every connected window via the broadcast.
    // blobSize: 0.5 (small) .. 1 (medium). calmMode: how the desk overlay behaves
    // while you're focused (MEDITATE) — 'corner' companion or 'hidden' until needed.
    // phoneStand: the 3D-printed dock with the ToF behind it — sessions gate on
    // the phone being parked, and removing it mid-session is a distraction.
    // Prefs persist to disk: a backend restart must never silently flip
    // demo-critical toggles (this bit us three times in one test session).
    this.prefs = { blobSize: 1, calmMode: 'corner', phoneStand: false, ...loadPrefs() };
    this.docked = null;        // true/false from the stand's ToF, null = unknown
    this.startBlockedAt = 0;   // last "place your phone first" refusal (for the UI)
  }

  start() {
    vitals.on('bpm', ({ bpm }) => this.onBpm(bpm));
    setInterval(() => this.tick(), TICK_MS);
    // Low-rate vitals sampling into the journal so cross-session history has
    // real bpm/rr/hrv to aggregate (one line per 30s of session — negligible
    // volume). `type: 'bpm'` matches what sessionSummary.js already parses;
    // rr/hrv are additive fields it also picks up.
    setInterval(() => {
      if (!this.session.active || typeof this.bpm !== 'number') return;
      const v = vitals.snapshot();
      sessionLog.add({ type: 'bpm', bpm: this.bpm, rr: v.rr, hrv: v.hrv });
    }, 30000);
  }

  onBpm(bpm) {
    this.bpm = bpm;
    // Track the session's highest heart rate. Journal each NEW peak so history
    // stores the true max even between the periodic 30s bpm samples.
    if (this.session.active && typeof bpm === 'number' && bpm > (this.session.peakBpm ?? 0)) {
      this.session.peakBpm = bpm;
      sessionLog.add({ type: 'bpm', bpm });
    }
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
    // Auto-end only AFTER a minimum breathe (a couple of cycles) — otherwise
    // pressing Breathe while already calm (bpm already < CALM_BPM) would exit
    // instantly and the guide would never actually run. Manual Done/Escape can
    // still leave anytime.
    if (
      this.state === 'BREATHE' && bpm < CALM_BPM &&
      Date.now() - this.breathingStartedAt > MIN_BREATHE_MS
    ) {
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
    // Breathing is a calming exercise you can start ANY time — checked before the
    // session gate so the Breathe button works standalone (like the demo does).
    if (this.breathing) return 'BREATHE';
    if (!this.session.active) return 'MEDITATE';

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

    // Away-triggered RAMPAGE has no phone sensor to tell it "the crime is
    // over" — session.away clearing (setPresence(false), above) is itself
    // the all-clear, so resolve it here instead of falling into the
    // sensor-freeze guard below, which would hold RAMPAGE forever whenever
    // no phone sensor is connected (desk-mode SmartSpectra only reports
    // face-presence, not phone-in-frame).
    if (this.state === 'RAMPAGE' && this.rampageCause === 'away') {
      if (Date.now() - this.rampageStartedAt < RAMPAGE_MIN_MS) return 'RAMPAGE';
      // Walking away isn't a heart-rate event — go straight back to calm yellow,
      // not into the HEARTBEAT recovery flow (which is for phone-grab stress).
      return 'MEDITATE';
    }

    const sensor = sensorCurrent();
    const dockKnown = this.prefs.phoneStand && this.docked !== null;
    const undocked = this.prefs.phoneStand && this.docked === false;
    if (!sensor.online && !dockKnown) return this.state; // nothing sensing -> freeze

    // Note: "walked away" is no longer driven by the QNX sensor's `person`
    // flag — that's handled above by session.away (Presage face-presence,
    // desk webcam). QNX's sensor.phone below is still authoritative for
    // phone-in-frame detection.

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
    if (this.state === 'HEARTBEAT') {
      // Auto-recover: once the heart settles below calm, ease back to yellow on
      // our own — breathing just gets there faster. Stays in HEARTBEAT while the
      // rate is still elevated (so the "breathe with me" prompt can still fire).
      // Safety timeout: with real Presage HR (which may never dip below calm, or
      // go unread when the face is gone), never let HEARTBEAT stick forever.
      const settled = this.bpm < CALM_BPM;
      const timedOut = this.heartbeatStartedAt && Date.now() - this.heartbeatStartedAt > HEARTBEAT_MAX_MS;
      return settled || timedOut ? 'MEDITATE' : 'HEARTBEAT';
    }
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
      this.rampageCause = this.session.away ? 'away' : 'phone';
      if (this.session.away) {
        log('state', 'rampage: user is away from the desk');
      } else {
        this.session.phoneGrabs += 1;
        sessionLog.add({ type: 'phoneGrab', count: this.session.phoneGrabs });
      }
    }
    if (next === 'HEARTBEAT') this.heartbeatStartedAt = Date.now();
    if (next !== 'HEARTBEAT') {
      this.stress = false;
      this.stressSince = null;
    }

    // Body performance: single char for most states, live H<bpm> for HEARTBEAT.
    // MEDITATE covers both "idle, no session" and "working, focused" — the board
    // can't tell those apart on its own, so send `I` for the former (Contract 2)
    // and it shows "ready to start?" instead of claiming you're focused.
    if (next === 'HEARTBEAT') pico.send(`H${this.bpm}`);
    else if (next === 'MEDITATE' && !this.session.active) pico.send('I');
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
    this.session = {
      active: true, startedAt: Date.now(), phoneGrabs: 0, goal: '',
      away: false, awaySeconds: 0, awayCount: 0, peakBpm: 0,
    };
    this.breathing = false;
    this.phoneSince = null;
    this.awaySince = null;
    this.awayRampageSince = null;
    sessionLog.startSession(this.session.startedAt);
    log('state', 'session started');
    this.refreshIdleFace();
    this.emit('change');
  }

  /** MEDITATE maps to two different body chars depending on whether a session is
   *  running (`I` idle vs `M` focused), and starting/ending a session does not
   *  change the state itself — so nothing would be re-sent and the board would
   *  keep showing the wrong caption. Push the right one explicitly. */
  refreshIdleFace() {
    if (this.state !== 'MEDITATE') return;
    pico.send(this.session.active ? 'M' : 'I');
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
    this.refreshIdleFace(); // ...and back to the idle caption, not "focused"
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
    if (on) {
      this.stress = false;
      this.breathingStartedAt = Date.now();
    }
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
        // Extra (additive): highest heart rate reached this session (0 = none yet).
        peakBpm: this.session.peakBpm || null,
        // Extra (additive): the declared focus-guard goal, '' when unset.
        goal: this.session.goal ?? '',
        // Extra (additive): Presage face-presence accountability.
        away: this.session.away,
        awaySeconds: this.session.awaySeconds,
        awayCount: this.session.awayCount,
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
