// Append-only session journal: JSONL on disk (data/ is gitignored) plus an
// in-memory copy of the current session for GET /api/session/log.
import fs from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { log } from './log.js';
import { mirrorEvent } from './integrations/mongo.js';

const here = dirname(fileURLToPath(import.meta.url));
const SESSIONS_DIR = resolve(here, '../data/sessions');

let filePath = null;   // current session's .jsonl, or null when no session
let sessionId = null;  // startTs of the current session (Atlas doc id)
let events = [];       // in-memory mirror of the current session

/** Record one event. No-op (with a memory-only skip) when no session is active. */
export function add(event) {
  const entry = { ts: Date.now(), ...event };
  if (!filePath) return; // events outside a session are not journaled
  events.push(entry);
  fs.appendFile(filePath, JSON.stringify(entry) + '\n', (err) => {
    if (err) log('session', `journal write failed: ${err.message}`);
  });
  mirrorEvent(sessionId, entry); // best-effort Atlas mirror, never blocks
}

export function startSession(startTs) {
  try {
    fs.mkdirSync(SESSIONS_DIR, { recursive: true });
  } catch (err) {
    log('session', `cannot create ${SESSIONS_DIR}: ${err.message}`);
  }
  filePath = resolve(SESSIONS_DIR, `${startTs}.jsonl`);
  sessionId = startTs;
  events = [];
  add({ type: 'session', action: 'start' });
  log('session', `journaling to ${filePath}`);
}

export function endSession() {
  add({ type: 'session', action: 'end' });
  filePath = null; // keep events in memory so the log stays readable after end
}

/** Current session's events (also served after the session ends, until the next start). */
export function getEvents() {
  return events;
}
