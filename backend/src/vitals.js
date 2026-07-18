// Live BPM source. Emits 'bpm' -> { bpm } about once per second.
// Providers: mock (demo-ready simulation), manual (UI slider), presage (real API slot).
import { EventEmitter } from 'node:events';
import { VITALS_PROVIDER, PRESAGE_API_KEY } from './config.js';
import { log } from './log.js';

const RAMPAGE_AFTERGLOW_MS = 20000; // keep climbing for 20s after a rampage ends

class Vitals extends EventEmitter {
  constructor() {
    super();
    this.provider = VITALS_PROVIDER; // 'mock' | 'manual' | 'presage'
    this.bpm = 72;
    this.state = 'MEDITATE';         // told to us by the state machine
    this.rampageEndedAt = 0;
  }

  /** State machine calls this on every state change so mock vitals can react. */
  setState(state) {
    if (this.state === 'RAMPAGE' && state !== 'RAMPAGE') {
      this.rampageEndedAt = Date.now();
    }
    this.state = state;
  }

  /** UI sent {"type":"vitals","action":"manual","bpm":N} — switch to manual. */
  setManual(bpm) {
    if (this.provider !== 'manual') {
      this.provider = 'manual';
      log('vitals', 'switched to manual provider (UI override)');
    }
    this.bpm = Math.round(bpm);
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
    const now = Date.now();
    const stressed =
      this.state === 'RAMPAGE' || now - this.rampageEndedAt < RAMPAGE_AFTERGLOW_MS;

    let next = this.bpm;
    if (this.state === 'BREATHE') {
      next += (68 - next) * 0.007 - 0.5;          // decay ~0.5 bpm/s toward 68
    } else if (stressed) {
      next += (92 - next) * 0.15 + (Math.random() - 0.5); // climb toward ~92
    } else {
      // Smooth random walk pulled toward the 68-76 baseline.
      next += (72 - next) * 0.05 + (Math.random() - 0.5) * 1.5;
      next = Math.min(76, Math.max(68, next));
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
