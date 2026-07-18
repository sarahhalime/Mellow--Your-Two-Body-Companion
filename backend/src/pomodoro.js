// Pomodoro focus timer — backend-owned so it survives frontend reloads.
// Phases: 'idle' -> 'focus' -> 'break' -> 'idle'. During a break the creature
// relaxes (state machine holds MEDITATE and ignores the phone) — a break means
// phone use is ALLOWED, that is the whole point.
import { EventEmitter } from 'node:events';
import { stateMachine } from './stateMachine.js';
import * as sessionLog from './sessionLog.js';
import { log } from './log.js';

const TICK_MS = 250;
const MIN_MIN = 1;
const MAX_MIN = 120;

const clampMin = (v, fallback) =>
  typeof v === 'number' && Number.isFinite(v)
    ? Math.min(MAX_MIN, Math.max(MIN_MIN, Math.round(v)))
    : fallback;

class Pomodoro extends EventEmitter {
  constructor() {
    super();
    this.focusMin = 25;
    this.breakMin = 5;
    this.phase = 'idle';
    this.running = false;
    this.remainingMs = this.focusMin * 60_000;
    this.totalMs = this.remainingMs;
    this.completedPomodoros = 0;
    this.lastTickAt = 0;
    this.timer = null;
  }

  start() {
    // One interval for the lifetime of the process; it no-ops while paused.
    if (this.timer) return;
    this.timer = setInterval(() => this.tick(), TICK_MS);
    if (typeof this.timer.unref === 'function') this.timer.unref();
  }

  tick() {
    if (!this.running) return;
    const now = Date.now();
    const elapsed = now - this.lastTickAt;
    this.lastTickAt = now;
    this.remainingMs = Math.max(0, this.remainingMs - elapsed);
    // No emit on a plain tick: the 500ms UI broadcast already carries
    // remainingMs. Only phase changes need to push.
    if (this.remainingMs === 0) this.complete();
  }

  /** Current phase ran out — advance. */
  complete() {
    const done = this.phase;
    sessionLog.add({ type: 'pomodoro', phase: done, event: 'complete' });
    if (done === 'focus') {
      this.completedPomodoros += 1;
      this.enterBreak();
    } else {
      this.enterIdle();
    }
  }

  enterFocus() {
    this.phase = 'focus';
    this.totalMs = this.focusMin * 60_000;
    this.remainingMs = this.totalMs;
    this.running = true;
    this.lastTickAt = Date.now();
    stateMachine.setBreak(false);
    sessionLog.add({ type: 'pomodoro', phase: 'focus', event: 'start' });
    log('pomodoro', `focus started (${this.focusMin}m)`);
    this.emit('change');
  }

  enterBreak() {
    this.phase = 'break';
    this.totalMs = this.breakMin * 60_000;
    this.remainingMs = this.totalMs;
    this.running = true;
    this.lastTickAt = Date.now();
    stateMachine.setBreak(true);
    sessionLog.add({ type: 'pomodoro', phase: 'break', event: 'start' });
    log('pomodoro', `break started (${this.breakMin}m)`);
    this.emit('change');
  }

  enterIdle() {
    this.phase = 'idle';
    this.running = false;
    this.totalMs = this.focusMin * 60_000;
    this.remainingMs = this.totalMs;
    stateMachine.setBreak(false);
    log('pomodoro', 'idle — awaiting next start');
    this.emit('change');
  }

  // ---- frontend -> backend actions (wired by uiSocket) ----

  /** Start from idle, or resume a paused phase. */
  startTimer() {
    if (this.running) return;
    if (this.phase === 'idle') {
      this.enterFocus();
      return;
    }
    this.running = true;
    this.lastTickAt = Date.now();
    // Resuming a break re-asserts the relaxed hold (a reset may have cleared it).
    stateMachine.setBreak(this.phase === 'break');
    log('pomodoro', `${this.phase} resumed`);
    this.emit('change');
  }

  pause() {
    if (!this.running) return;
    this.tick();          // bank the elapsed time before stopping the clock
    this.running = false;
    log('pomodoro', `${this.phase} paused`);
    this.emit('change');
  }

  /** Back to a fresh idle focus block. Keeps the completed count. */
  reset() {
    this.enterIdle();
  }

  /** Jump to the end of the current phase (focus -> break, break -> idle). */
  skip() {
    if (this.phase === 'idle') return;
    this.remainingMs = 0;
    this.complete();
  }

  setConfig({ focusMin, breakMin }) {
    this.focusMin = clampMin(focusMin, this.focusMin);
    this.breakMin = clampMin(breakMin, this.breakMin);
    // Idle timers adopt the new length immediately; a running phase finishes first.
    if (this.phase === 'idle') {
      this.totalMs = this.focusMin * 60_000;
      this.remainingMs = this.totalMs;
    }
    log('pomodoro', `config -> focus ${this.focusMin}m, break ${this.breakMin}m`);
    this.emit('change');
  }

  getState() {
    return {
      phase: this.phase,
      remainingMs: Math.round(this.remainingMs),
      totalMs: this.totalMs,
      focusMin: this.focusMin,
      breakMin: this.breakMin,
      running: this.running,
      completedPomodoros: this.completedPomodoros,
    };
  }
}

export const pomodoro = new Pomodoro();
