// Focus guard — Mellow notices what you're actually doing.
//
// Polls the macOS frontmost app (and browser tab URL/title) via osascript, asks
// Gemini whether that is plausibly related to the session goal, and when you've
// been off-task for a sustained stretch emits a 'nag' with a one-line quip.
// The quip is spoken by the FRONTEND (existing coach.js -> /api/tts), never here.
//
// Degrades: no macOS -> disabled. No Automation permission -> disabled, one log
// line. No GEMINI_API_KEY -> local heuristic. Never crashes, never spams.
import { EventEmitter } from 'node:events';
import { execFile } from 'node:child_process';
import { GEMINI_API_KEY, GEMINI_MODEL } from './config.js';
import * as sessionLog from './sessionLog.js';
import { log } from './log.js';

// ---- tunables ----
// Tuned for the demo: a callout should land ~5s after you open the wrong tab.
// Two readings still required, so a tab you pass through on the way somewhere
// else doesn't trip it — but the window is now 2s+3s instead of 5s+8s.
const POLL_MS = 2000;            // how often we ask macOS what's in front
const OFFTASK_HOLD_MS = 3000;    // must be off-task this long before Mellow speaks
const OFFTASK_MIN_READINGS = 2;  // ...and across this many consecutive readings
const NAG_COOLDOWN_MS = 60000;   // at most one nag per minute
const OSASCRIPT_TIMEOUT_MS = 3000;

const BROWSERS = {
  'Google Chrome': 'chrome',
  'Google Chrome Canary': 'chrome',
  'Brave Browser': 'chrome',
  Arc: 'chrome',
  'Microsoft Edge': 'chrome',
  Safari: 'safari',
  'Safari Technology Preview': 'safari',
  firefox: 'none',
  Firefox: 'none',
};

const DISTRACTING = [
  'youtube.', 'instagram.', 'tiktok.', 'twitter.', 'x.com', 'reddit.',
  'netflix.', 'twitch.', 'facebook.', 'pinterest.', '9gag.', 'primevideo.',
  'hulu.', 'disneyplus.',
];

const STOPWORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'for', 'to', 'of', 'my', 'on', 'in', 'with',
  'work', 'working', 'do', 'doing', 'finish', 'assignment', 'project', 'app',
  'this', 'that', 'is', 'it', 'at', 'by', 'from', 'up', 'new', 'get',
]);

// ---- activity watcher ----

let watcherTimer = null;
let disabledReason = '';       // non-empty => osascript path is off
let loggedDisable = false;
let activity = { app: '', url: '', title: '', ok: false };

function osascript(script) {
  return new Promise((resolve, reject) => {
    execFile('osascript', ['-e', script], { timeout: OSASCRIPT_TIMEOUT_MS }, (err, stdout, stderr) => {
      if (err) return reject(new Error((stderr || err.message || '').trim().slice(0, 200)));
      resolve(stdout.trim());
    });
  });
}

function disable(reason) {
  disabledReason = reason;
  if (!loggedDisable) {
    loggedDisable = true;
    log('focus', `activity watching disabled: ${reason}`);
    if (process.platform === 'darwin') {
      // Almost always a denied/never-asked Automation prompt.
      log('focus', 'grant it in System Settings > Privacy & Security > Automation ' +
        '(allow your terminal/node to control "System Events" and your browser), then restart the backend.');
    }
    log('focus', 'Mellow keeps working without it — goal + everything else are unaffected.');
  }
  activity = { app: '', url: '', title: '', ok: false };
}

async function poll() {
  if (disabledReason) return;
  let app = '';
  try {
    app = await osascript(
      'tell application "System Events" to get name of first application process whose frontmost is true'
    );
  } catch (err) {
    disable(err.message || 'osascript failed');
    return;
  }
  if (!app) return;

  const kind = BROWSERS[app];
  let url = '';
  let title = '';
  if (kind === 'chrome' || kind === 'safari') {
    const tab = kind === 'chrome' ? 'active tab of front window' : 'current tab of front window';
    try {
      url = await osascript(`tell application "${app}" to get URL of ${tab}`);
    } catch { /* no window open, or per-app Automation denied — title only */ }
    try {
      title = await osascript(`tell application "${app}" to get name of ${tab}`);
    } catch { /* ignore */ }
  } else if (kind === 'none') {
    // Firefox exposes no AppleScript URL — window title is all we get.
    try {
      title = await osascript(
        `tell application "System Events" to tell process "${app}" to get name of front window`
      );
    } catch { /* ignore */ }
  }

  activity = { app, url, title, ok: true };
  onActivity(activity);
}

/** Latest frontmost-activity reading. `ok:false` means we have no visibility. */
export function current() {
  return { ...activity };
}

// ---- relevance classification ----

const cache = new Map(); // `${goal}|${app}|${origin}` -> {related, confidence, quip}

function origin(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

function keywords(text) {
  return String(text)
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 4 && !STOPWORDS.has(w));
}

/** Keyless fallback. Bias: when unsure, say related — a false accusation is worse. */
export function heuristicClassify(goal, act) {
  const host = origin(act.url);
  const hay = `${act.app} ${act.url} ${act.title}`.toLowerCase();
  if (host && DISTRACTING.some((d) => host.includes(d))) {
    return { related: false, confidence: 0.8, quip: `${host}? That is not the goal.`, provider: 'heuristic' };
  }
  if (!host && DISTRACTING.some((d) => hay.includes(d))) {
    return { related: false, confidence: 0.6, quip: 'That looks nothing like the plan.', provider: 'heuristic' };
  }
  const goalWords = keywords(goal);
  if (goalWords.some((w) => hay.includes(w))) {
    return { related: true, confidence: 0.7, quip: '', provider: 'heuristic' };
  }
  return { related: true, confidence: 0.3, quip: '', provider: 'heuristic' };
}

/** One JSON-mode Gemini call -> fence-stripped raw text. Throws on HTTP failure. */
async function callGemini(prompt) {
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${GEMINI_API_KEY}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          responseMimeType: 'application/json',
          maxOutputTokens: 300,
          // flash is a thinking model; without this it can burn the whole budget
          // thinking and return zero parts (finishReason MAX_TOKENS).
          thinkingConfig: { thinkingBudget: 0 },
        },
      }),
    }
  );
  if (!res.ok) throw new Error(`Gemini API ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data = await res.json();
  const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
  return raw.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
}

/** Just the callout line — used when the domain list has already ruled off-task. */
async function geminiQuip(goal, act) {
  const raw = await callGemini(
    'You are Mellow, a sassy desk creature guarding a focus session.\n' +
    `The user promised to work on: "${goal}"\n` +
    `Instead they are on "${origin(act.url) || act.app}"` +
    (act.title ? ` — page title "${act.title}"` : '') + '.\n' +
    'Call them out. Playful, never cruel.\n' +
    'Reply with STRICT JSON only, no code fences, exactly:\n' +
    '{"quip": "<one short sassy line, max 12 words>"}'
  );
  const m = raw.match(/"quip"\s*:\s*"([^"]*)"/);
  return m ? m[1].slice(0, 120) : '';
}

async function geminiClassify(goal, act) {
  const prompt =
    'You are Mellow, a sassy desk creature guarding a focus session.\n' +
    `The user's declared goal: "${goal}"\n` +
    `They are currently in app "${act.app}"` +
    (act.url ? `, URL "${act.url}"` : '') +
    (act.title ? `, page title "${act.title}"` : '') + '.\n' +
    'Is this plausibly related to the goal? Be generous — tools, docs, editors, ' +
    'search and reference sites count as related. Only say false if it is clearly ' +
    'leisure or unrelated browsing.\n' +
    'Reply with STRICT JSON only, no code fences, exactly:\n' +
    '{"related": true|false, "confidence": <number 0..1>, "quip": "<one short sassy line from Mellow, max 12 words>"}';

  const raw = await callGemini(prompt);
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    // JSON mode sometimes emits the object duplicated and/or unterminated —
    // salvage the fields instead of trusting the framing.
    const r = raw.match(/"related"\s*:\s*(true|false)/i);
    const c = raw.match(/"confidence"\s*:\s*(-?\d+(?:\.\d+)?)/);
    const q = raw.match(/"quip"\s*:\s*"([^"]*)"/);
    if (!r) throw new Error('unparseable model output');
    parsed = { related: r[1].toLowerCase() === 'true', confidence: c ? Number(c[1]) : 0.5, quip: q ? q[1] : '' };
  }
  if (typeof parsed.related !== 'boolean') throw new Error('missing "related" in model output');
  return {
    related: parsed.related,
    confidence: Math.max(0, Math.min(1, Number(parsed.confidence) || 0.5)),
    quip: String(parsed.quip || '').slice(0, 120),
    provider: 'gemini',
  };
}

/** Classify with cache -> Gemini -> heuristic. Never throws. */
export async function classify(goal, act) {
  const key = `${goal}|${act.app}|${origin(act.url)}`;
  const hit = cache.get(key);
  if (hit) return hit;

  const host = origin(act.url);
  const distracting = host && DISTRACTING.some((d) => host.includes(d));

  let result;
  if (distracting) {
    // Non-negotiable: Gemini is too generous here (it will happily bless a lofi
    // video as "focus music"). The domain list wins; the model only writes the line.
    result = { related: false, confidence: 0.9, quip: '', provider: 'heuristic' };
    if (GEMINI_API_KEY) {
      try {
        const q = await geminiQuip(goal, act);
        if (q) { result.quip = q; result.provider = 'gemini'; }
      } catch (err) {
        log('focus', `gemini quip failed (${err.message}) — using canned line`);
      }
    }
    if (!result.quip) result.quip = heuristicClassify(goal, act).quip;
  } else if (GEMINI_API_KEY) {
    try {
      result = await geminiClassify(goal, act);
    } catch (err) {
      log('focus', `gemini classify failed (${err.message}) — using heuristic`);
      result = heuristicClassify(goal, act);
    }
  } else {
    result = heuristicClassify(goal, act);
  }
  if (!result.quip) result.quip = quipFallback(act);
  cache.set(key, result);
  return result;
}

function quipFallback(act) {
  const where = origin(act.url) || act.app || 'that';
  return `${where}? That is not what we came here to do.`;
}

// ---- the callout ----

export const focusGuard = new EventEmitter(); // emits 'nag' {text, app, url}

let offtaskSince = null;
let offtaskReadings = 0;
let lastNagAt = 0;
let lastKey = '';
let pending = false;
// Injected by index.js so this module doesn't import the state machine
// (stateMachine imports sessionLog; keeping this one-way avoids a cycle).
let getContext = () => ({ goal: '', active: false, onBreak: false });

export function setContextProvider(fn) {
  if (typeof fn === 'function') getContext = fn;
}

let lastFocus = { goal: '', app: '', url: '', title: '', related: true, watching: false };

/** Additive snapshot field for the /ws/ui broadcast. */
export function focusStatus() {
  return { ...lastFocus, watching: !disabledReason && activity.ok };
}

function resetOfftask() {
  offtaskSince = null;
  offtaskReadings = 0;
}

/** Feed in one activity reading. Called by the poller; exported so the callout
 *  pipeline can be driven in tests (and by a non-macOS source later). */
export async function onActivity(act) {
  const ctx = getContext();
  lastFocus = { ...lastFocus, app: act.app, url: act.url, title: act.title, goal: ctx.goal };
  if (!ctx.active || !ctx.goal) {
    resetOfftask();
    lastFocus.related = true;
    return;
  }

  const key = `${act.app}|${origin(act.url)}`;
  if (key !== lastKey) {
    lastKey = key;
    resetOfftask(); // debounce: a change starts the clock over
  }

  if (pending) return;
  pending = true;
  let verdict;
  try {
    verdict = await classify(ctx.goal, act);
  } catch (err) {
    log('focus', `classify error: ${err.message}`);
    pending = false;
    return;
  }
  pending = false;

  lastFocus.related = verdict.related;
  if (verdict.related) {
    resetOfftask();
    return;
  }

  offtaskSince = offtaskSince ?? Date.now();
  offtaskReadings += 1;
  if (offtaskReadings < OFFTASK_MIN_READINGS) return;
  if (Date.now() - offtaskSince < OFFTASK_HOLD_MS) return;
  if (Date.now() - lastNagAt < NAG_COOLDOWN_MS) return;
  // Another agent may add a `pomodoro` field; a missing field means "not on break".
  if (ctx.onBreak) return;

  lastNagAt = Date.now();
  resetOfftask();
  const payload = { type: 'nag', text: verdict.quip, app: act.app, url: act.url };
  sessionLog.add({ type: 'offtask', app: act.app, url: act.url, related: false, quip: verdict.quip });
  log('focus', `off-task nag: ${verdict.quip}`);
  focusGuard.emit('nag', payload);
}

// ---- lifecycle ----

export function start() {
  if (process.platform !== 'darwin') {
    disable(`activity watching is macOS-only (this is ${process.platform})`);
    return;
  }
  if (watcherTimer) return;
  poll().catch((err) => log('focus', `poll error: ${err.message}`));
  watcherTimer = setInterval(() => {
    poll().catch((err) => log('focus', `poll error: ${err.message}`));
  }, POLL_MS);
  if (watcherTimer.unref) watcherTimer.unref();
  log('focus', `watching frontmost app every ${POLL_MS / 1000}s ` +
    `(${GEMINI_API_KEY ? 'gemini' : 'heuristic (keyless)'} relevance)`);
}

export function stop() {
  clearInterval(watcherTimer);
  watcherTimer = null;
}
