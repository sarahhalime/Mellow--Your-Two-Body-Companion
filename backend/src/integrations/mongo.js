// TODO(sponsor): MongoDB Atlas session sink.
// Call site when implemented: sessionLog.js → mirror every add() event; the
// local JSONL file stays the source of truth and the fallback.
import { log } from '../log.js';

export const enabled = Boolean(process.env.MONGODB_URI);

export async function mirrorEvent(_event) {
  // Implement with the official `mongodb` driver (add the dep only when wiring
  // this): one `sessions` collection, one doc per session, $push events.
  throw new Error('mongo integration not implemented yet (see integrations/README.md)');
}

if (!enabled) log('mongo', 'no MONGODB_URI — seam dormant (expected)');
