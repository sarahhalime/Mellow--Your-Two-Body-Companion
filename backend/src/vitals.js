// Live BPM source. Emits 'bpm' -> { bpm } about once per second.
// Providers: mock (demo-ready simulation), manual (UI slider), presage (real API).
import { EventEmitter } from 'node:events';
import { VITALS_PROVIDER, PRESAGE_API_KEY, PRESAGE_STALE_MS } from './config.js';
import { log } from './log.js';

class Vitals extends EventEmitter {
  constructor() {
    super();
    this.provider = VITALS_PROVIDER; // 'mock' | 'manual' | 'presage'
    this.bpm = 72;
    this.rr = null;                  // breathing rate (rpm) — presage only
    this.hrv = null;                 // HRV RMSSD (ms) — presage only
    this.state = 'MEDITATE';         // told to us by the state machine
    this.presageReceivedAt = 0;      // Date.now() of the last real presage reading
    this.lastStaleLogAt = 0;         // throttle the "no reading yet" log line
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
      log('vitals', 'presage provider selected — waiting for hardware/presage-vitals/ to POST /api/vitals/presage');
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
    // The golden-path arc: RAMPAGE pushes bpm up; HEARTBEAT then eases it back
    // DOWN toward calm over ~10s, so the creature auto-recovers to MEDITATE on
    // its own (breathing just gets there faster); BREATHE brings it down ~1
    // bpm/s; everything else drifts gently to baseline — no hard clamp cliffs.
    let next = this.bpm;
    if (this.state === 'BREATHE') {
      next += (66 - next) * 0.02 - 0.9;
    } else if (this.state === 'RAMPAGE') {
      next += (91 - next) * 0.18 + (Math.random() - 0.5);
    } else if (this.state === 'HEARTBEAT') {
      next += (66 - next) * 0.06 - 0.7; // settle below calm (< 75) in ~10s
    } else {
      next += (72 - next) * 0.04 + (Math.random() - 0.5) * 1.2;
    }
    this.bpm = Math.max(50, Math.min(130, next));
    this.emit('bpm', { bpm: Math.round(this.bpm) });
  }

  /**
   * hardware/presage-vitals/presage_sender.py posts here (via
   * POST /api/vitals/presage) once per recorded clip -- processing a clip
   * can take anywhere from tens of seconds to a few minutes:
   * a real contactless reading from the Presage Physiology API.
   */
  ingestPresage({ bpm, rr, hrv }) {
    if (!Number.isFinite(bpm)) {
      log('vitals', `ignored presage packet with non-numeric bpm: ${bpm}`);
      return;
    }
    this.bpm = Math.round(Math.max(30, Math.min(220, bpm)));
    if (Number.isFinite(rr)) this.rr = Math.round(rr);
    if (Number.isFinite(hrv)) this.hrv = Math.round(hrv * 10) / 10;
    this.presageReceivedAt = Date.now();
    log('vitals', `presage reading: bpm=${this.bpm}${this.rr != null ? ` rr=${this.rr}` : ''}${this.hrv != null ? ` hrv=${this.hrv}` : ''}`);
    if (this.provider === 'presage') this.emit('bpm', { bpm: this.bpm });
  }

  presageOnline() {
    return this.presageReceivedAt > 0 && Date.now() - this.presageReceivedAt < PRESAGE_STALE_MS;
  }

  presageTick() {
    // Real readings arrive out-of-band via ingestPresage() above and emit
    // immediately. This 1Hz tick just re-emits the last known bpm so the
    // state machine / Pico heartbeat keep a steady cadence between clips —
    // same "hold the value" shape as the manual provider. Never fabricate.
    if (!this.presageOnline()) {
      const now = Date.now();
      if (now - this.lastStaleLogAt > 5000) {
        this.lastStaleLogAt = now;
        log('vitals', 'presage: no reading yet (or gone stale) — holding last known bpm');
      }
    }
    this.emit('bpm', { bpm: this.bpm });
  }

  /** Everything the UI needs to render vitals honestly (CONTRACTS.md Contract 3). */
  snapshot() {
    return {
      provider: this.provider,
      bpm: this.bpm,
      rr: this.rr,
      hrv: this.hrv,
      online: this.provider === 'presage' ? this.presageOnline() : true,
      // presage: true until the FIRST real reading lands (~30s face warmup),
      // so the UI can say "measuring…" instead of showing the placeholder bpm.
      measuring: this.provider === 'presage' && this.presageReceivedAt === 0,
    };
  }
}

export const vitals = new Vitals();
