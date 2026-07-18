// Live BPM source. Emits 'bpm' -> { bpm } about once per second.
// Providers: mock (demo-ready simulation), manual (UI slider), presage (real API slot).
import { EventEmitter } from 'node:events';
import { VITALS_PROVIDER, PRESAGE_API_KEY } from './config.js';
import { log } from './log.js';

class Vitals extends EventEmitter {
  constructor() {
    super();
    this.provider = VITALS_PROVIDER; // 'mock' | 'manual' | 'presage'
    this.bpm = 72;
    this.state = 'MEDITATE';         // told to us by the state machine
  }

  /** State machine calls this on every state change so mock vitals can react. */
  setState(state) {
    this.state = state;
  }

  /** UI sent {"type":"vitals","action":"manual","bpm":N} — switch to manual. */
  setManual(bpm) {
    if (!Number.isFinite(bpm)) {
      log('vitals', `ignored non-numeric manual bpm: ${bpm}`);
      return;
    }
    if (this.provider !== 'manual') {
      this.provider = 'manual';
      log('vitals', 'switched to manual provider (UI override)');
    }
    // clamp to the range the Pico's heartbeat renderer accepts
    this.bpm = Math.round(Math.max(30, Math.min(220, bpm)));
    this.emit('bpm', { bpm: this.bpm });
  }

  /** UI sent {"type":"vitals","action":"auto"} — return to the configured provider. */
  setAuto() {
    const configured = VITALS_PROVIDER === 'manual' ? 'mock' : VITALS_PROVIDER;
    if (this.provider !== configured) {
      this.provider = configured;
      log('vitals', `back to ${configured} provider`);
    }
  }

  start() {
    if (this.provider === 'presage') {
      if (!PRESAGE_API_KEY) {
        // Loud exit: a silently-mocked "real" provider would lie during the demo.
        console.error(
          'VITALS_PROVIDER=presage but PRESAGE_API_KEY is not set.\n' +
          'Either add the key to the root .env or set VITALS_PROVIDER=mock.'
        );
        process.exit(1);
      }
      log('vitals', 'presage provider selected (API skeleton — no docs yet)');
    } else {
      log('vitals', `${this.provider} provider active`);
    }
    setInterval(() => this.tick(), 1000);
  }

  tick() {
    if (this.provider === 'manual') {
      this.emit('bpm', { bpm: this.bpm }); // hold whatever the UI set
      return;
    }
    if (this.provider === 'presage') {
      this.presageTick();
      return;
    }
    this.mockTick();
  }

  mockTick() {
    // The golden-path arc: rampage pushes bpm up; HEARTBEAT *holds* it high
    // (>= 85, so the stress prompt reliably fires) until breathing starts;
    // BREATHE brings it down ~1 bpm/s (calm < 75 in about two breath cycles);
    // everything else drifts gently back to baseline — no hard clamp cliffs.
    const stressed = this.state === 'RAMPAGE' || this.state === 'HEARTBEAT';

    let next = this.bpm;
    if (this.state === 'BREATHE') {
      next += (66 - next) * 0.02 - 0.9;
    } else if (stressed) {
      next += (91 - next) * 0.18 + (Math.random() - 0.5);
    } else {
      next += (72 - next) * 0.04 + (Math.random() - 0.5) * 1.2;
    }
    this.bpm = Math.max(50, Math.min(130, next));
    this.emit('bpm', { bpm: Math.round(this.bpm) });
  }

  async presageTick() {
    // TODO(presage): real Presage Technologies API call goes here once we have
    // their docs. Expected shape: fetch their vitals endpoint with
    // PRESAGE_API_KEY, parse a heart-rate value, then:
    //   this.bpm = parsedBpm; this.emit('bpm', { bpm: this.bpm });
    // Until then this provider errors loudly instead of pretending.
    log('vitals', 'presage: no API integration yet (waiting on docs) — no bpm emitted');
  }
}

export const vitals = new Vitals();
