// Cross-session memory: GET /api/history and GET /api/history/subjects.
// Atlas first; if it is absent or unreachable we read the local JSONL journals,
// so the history view works with a dead network. Never 500s on missing data.
import fs from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { log } from './log.js';
import { getHistory, getSubjectStats } from './integrations/mongo.js';
import { summarise, subjectStats } from './integrations/sessionSummary.js';

const here = dirname(fileURLToPath(import.meta.url));
const SESSIONS_DIR = resolve(here, '../data/sessions');

/** Every local session journal, summarised, newest first. */
export function readLocalSessions(limit = 500) {
  let files;
  try {
    files = fs.readdirSync(SESSIONS_DIR).filter((f) => f.endsWith('.jsonl'));
  } catch {
    return []; // no data dir yet — empty history is a valid answer
  }
  const out = [];
  for (const f of files) {
    const id = f.replace(/\.jsonl$/, '');
    let events = [];
    try {
      events = fs
        .readFileSync(resolve(SESSIONS_DIR, f), 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((line) => {
          try { return JSON.parse(line); } catch { return null; }
        })
        .filter(Boolean);
    } catch (err) {
      log('history', `skipping ${f}: ${err.message}`);
      continue;
    }
    if (events.length) out.push(summarise(id, events));
  }
  return out.sort((a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0)).slice(0, Number(limit) || 500);
}

export function mount(app) {
  app.get('/api/history', async (req, res) => {
    const limit = Math.min(Number(req.query.limit) || 25, 200);
    let sessions = null;
    let source = 'atlas';
    try {
      sessions = await getHistory(limit);
    } catch (err) {
      log('history', `atlas history failed: ${err.message}`);
    }
    if (sessions === null) {
      source = 'local';
      sessions = readLocalSessions(limit);
    }
    res.json({ source, sessions: sessions ?? [] });
  });

  app.get('/api/history/subjects', async (req, res) => {
    let subjects = null;
    let source = 'atlas';
    try {
      subjects = await getSubjectStats();
    } catch (err) {
      log('history', `atlas subjects failed: ${err.message}`);
    }
    if (subjects === null) {
      source = 'local';
      subjects = subjectStats(readLocalSessions(500));
    }
    res.json({ source, subjects: subjects ?? [] });
  });
}
