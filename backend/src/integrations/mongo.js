// MongoDB Atlas session mirror — live when MONGODB_URI is set.
// The local JSONL journal (sessionLog.js) stays the source of truth; Atlas is
// a best-effort mirror. Any failure logs once and never blocks the demo.
import { MongoClient } from 'mongodb';
import { MONGODB_URI } from '../config.js';
import { log } from '../log.js';

export const enabled = Boolean(MONGODB_URI);

let col = null;
let broken = false;

async function collection() {
  if (!enabled || broken) return null;
  if (!col) {
    try {
      const client = new MongoClient(MONGODB_URI, { serverSelectionTimeoutMS: 4000 });
      await client.connect();
      col = client.db('mellow').collection('sessions');
      log('mongo', 'connected to Atlas — mirroring session events');
    } catch (err) {
      broken = true;
      log('mongo', `Atlas connect failed (${err.message}) — JSONL only`);
      return null;
    }
  }
  return col;
}

/** Fire-and-forget: one doc per session, events $push-ed as they happen. */
export async function mirrorEvent(sessionId, event) {
  const c = await collection();
  if (!c) return;
  try {
    await c.updateOne(
      { _id: String(sessionId) },
      { $push: { events: event }, $setOnInsert: { startedAt: Number(sessionId) || sessionId } },
      { upsert: true }
    );
  } catch (err) {
    if (!broken) {
      broken = true;
      log('mongo', `Atlas write failed (${err.message}) — JSONL only`);
    }
  }
}
