// MongoDB Atlas session mirror — live when MONGODB_URI is set.
// The local JSONL journal (sessionLog.js) stays the source of truth; Atlas is
// a best-effort mirror. Any failure logs once and never blocks the demo.
//
// One document per session, shaped by sessionSummary.summarise(): the raw
// events are folded into a real schema (subject/goal, duration, bpm stats,
// reflections, memos, states) instead of being dumped as an opaque array.
import { MongoClient } from 'mongodb';
import { MONGODB_URI } from '../config.js';
import { log } from '../log.js';
import { summarise, subjectStats } from './sessionSummary.js';

export const enabled = Boolean(MONGODB_URI);

const WRITE_DEBOUNCE_MS = 1000; // coalesce bursts of events into one upsert

let col = null;
let broken = false;

// sessionId -> { events, timer, dirty }
const live = new Map();

async function collection() {
  if (!enabled || broken) return null;
  if (!col) {
    try {
      const client = new MongoClient(MONGODB_URI, { serverSelectionTimeoutMS: 4000 });
      await client.connect();
      col = client.db('mellow').collection('sessions');
      log('mongo', 'connected to Atlas — mirroring session documents');
    } catch (err) {
      broken = true;
      log('mongo', `Atlas connect failed (${err.message}) — JSONL only`);
      return null;
    }
  }
  return col;
}

async function flush(sessionId) {
  const entry = live.get(sessionId);
  if (!entry) return;
  entry.timer = null;
  const c = await collection();
  if (!c) return;
  try {
    const { _id, ...doc } = summarise(sessionId, entry.events);
    await c.updateOne({ _id }, { $set: doc }, { upsert: true });
  } catch (err) {
    if (!broken) {
      broken = true;
      log('mongo', `Atlas write failed (${err.message}) — JSONL only`);
    }
  }
}

/** Fire-and-forget: accumulate the session's events and upsert its document. */
export async function mirrorEvent(sessionId, event) {
  if (!enabled || broken) return;
  const key = String(sessionId);
  if (!live.has(key)) live.set(key, { events: [], timer: null });
  const entry = live.get(key);
  entry.events.push(event);

  const isEnd = event?.type === 'session' && event.action === 'end';
  if (isEnd) {
    if (entry.timer) clearTimeout(entry.timer);
    await flush(key);
    live.delete(key);
    return;
  }
  if (!entry.timer) {
    entry.timer = setTimeout(() => { flush(key); }, WRITE_DEBOUNCE_MS);
    if (entry.timer.unref) entry.timer.unref();
  }
}

/** Older docs were a raw {events:[...]} dump — normalise them on read. */
function normalise(doc) {
  if (doc && doc.subject) {
    const { events, ...rest } = doc;
    return rest;
  }
  return summarise(doc._id, Array.isArray(doc?.events) ? doc.events : []);
}

/** Recent sessions, newest first. Returns [] (never throws) when Atlas is out. */
export async function getHistory(limit = 25) {
  const c = await collection();
  if (!c) return null; // null = "no Atlas", caller falls back to JSONL
  try {
    const docs = await c.find({}).sort({ startedAt: -1 }).limit(Number(limit) || 25).toArray();
    return docs.map(normalise);
  } catch (err) {
    log('mongo', `Atlas read failed (${err.message}) — JSONL only`);
    return null;
  }
}

/** Per-subject aggregates over every stored session, sorted by stressScore. */
export async function getSubjectStats() {
  const docs = await getHistory(500);
  if (docs === null) return null;
  return subjectStats(docs);
}
