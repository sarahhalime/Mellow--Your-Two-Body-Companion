// Shared breathing clock so the blob and the fullscreen guide stay in sync.
// One cycle = 4s in + 4s out, anchored at t0 (when BREATHE started).

export const BREATH_CYCLE_MS = 8000

// 0 → fully exhaled, 1 → fully inhaled. Smooth cosine ease both ways.
export function breatheWave(now, t0) {
  const p = (((now - t0) % BREATH_CYCLE_MS) + BREATH_CYCLE_MS) / BREATH_CYCLE_MS % 1
  return 0.5 - 0.5 * Math.cos(2 * Math.PI * p)
}

// true during the first 4s of the cycle (inhale)
export function isInhale(now, t0) {
  const p = (((now - t0) % BREATH_CYCLE_MS) + BREATH_CYCLE_MS) % BREATH_CYCLE_MS
  return p < BREATH_CYCLE_MS / 2
}
