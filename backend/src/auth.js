// Auth0 JWT verification for per-user REST routes (session/log, history*).
// Optional by design, same as the frontend's login gate (main.jsx) — unset
// AUTH0_DOMAIN/AUTH0_AUDIENCE and requireAuth is a no-op, so a dead venue
// Wi-Fi or an unconfigured Auth0 tenant never blocks the demo. Never applied
// to /ws/ui, /ws/sensor, /frame, /api/vitals/presage, or the stateless
// interaction routes (tts, command, chat, reflect): those are used by the
// unauthenticated Electron desk-mode overlay and physical sensors, which
// have no Auth0 session to present (see AuthGate.jsx's IS_DESK bypass).
import { auth } from 'express-oauth2-jwt-bearer';
import { AUTH0_DOMAIN, AUTH0_AUDIENCE } from './config.js';
import { log } from './log.js';

export const enabled = Boolean(AUTH0_DOMAIN && AUTH0_AUDIENCE);

const verify = enabled
  ? auth({ issuerBaseURL: `https://${AUTH0_DOMAIN}/`, audience: AUTH0_AUDIENCE })
  : null;

if (!enabled) {
  log('auth', 'requireAuth OFF (no AUTH0_DOMAIN/AUTH0_AUDIENCE) — routes are unauthenticated');
}

/** Verifies the Authorization: Bearer JWT when configured; pass-through otherwise. */
export function requireAuth(req, res, next) {
  if (!enabled) return next();
  return verify(req, res, next);
}

/** Mount once, after every route that uses requireAuth. */
export function authErrorHandler(err, req, res, next) {
  if (err && err.name === 'UnauthorizedError') {
    return res.status(err.status || 401).json({ error: err.message || 'unauthorized' });
  }
  next(err);
}
