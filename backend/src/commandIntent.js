// Voice/text command intent parsing for POST /api/command.
//
// Two-stage, offline-first:
//   1. localMatch()  — regex/keyword matcher. No network, no key. Primary path.
//   2. Gemini        — ONLY when the local matcher is unsure AND GEMINI_API_KEY
//                      is set. Any failure falls back to the local best guess.
//
// The intent set maps 1:1 onto messages the UI already sends over /ws/ui
// (CONTRACTS.md contract 3) — nothing here invents a new WS message type.
import { GEMINI_API_KEY, GEMINI_MODEL } from './config.js';
import { stateMachine } from './stateMachine.js';
import { log } from './log.js';

export const INTENTS = [
  'start_session',
  'end_session',
  'start_breathe',
  'stop_breathe',
  'set_state',
  'save_memo',
  'status_report',
  'unknown',
];

export const STATES = ['MEDITATE', 'PEEK', 'STARE', 'RAMPAGE', 'BREATHE', 'HEARTBEAT'];

const norm = (s) =>
  String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s']/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** Strip the wake word so "hey mellow start a session" matches "start a session". */
function stripWake(t) {
  return t.replace(/^(hey|hi|hello|ok|okay|yo)?\s*(mellow|melo|mallow)\s*/, '').trim();
}

// Ordered rules: first match wins, so specific patterns precede generic ones.
const RULES = [
  // --- stop breathe before start breathe (both contain "breath") ---
  { intent: 'stop_breathe', re: /\b(stop|end|quit|cancel|done with|finish)\s+(the\s+)?(breathing|breathe|breath)\b/ },
  { intent: 'stop_breathe', re: /\b(i'?m\s+)?(done|good)\s+breathing\b/ },

  { intent: 'start_breathe', re: /\b(take|need|want|let'?s have|give me)\s+(a|an|some)?\s*(break|breather|breath|moment|minute)\b/ },
  { intent: 'start_breathe', re: /\bbreathe?\s*(with me|now|please)?\b/ },
  { intent: 'start_breathe', re: /\b(breathing exercise|calm me|help me relax|i'?m stressed|i'?m anxious|slow me down)\b/ },

  // --- rampage / party trick ---
  { intent: 'set_state', state: 'RAMPAGE', re: /\b(rampage|go crazy|go nuts|go wild|freak out|lose it|panic|chaos|party trick)\b/ },
  { intent: 'set_state', state: 'MEDITATE', re: /\b(calm down|chill out|relax|settle down|meditate)\b/ },
  { intent: 'set_state', state: 'STARE', re: /\b(stare|watch me|judge me|eyes on me)\b/ },
  { intent: 'set_state', state: 'PEEK', re: /\bpeek\b/ },
  { intent: 'set_state', state: 'HEARTBEAT', re: /\b(heartbeat|heart beat|show my heart|pulse)\b/ },

  // --- session ---
  { intent: 'end_session', re: /\b(end|stop|finish|close|wrap up|quit)\s+(the\s+|my\s+|this\s+)?(session|focus|work|timer)\b/ },
  { intent: 'end_session', re: /\b(i'?m|im)\s+(done|finished|out|wrapping up)\b/ },
  { intent: 'end_session', re: /\b(that'?s it for (today|now)|call it a day|clock out)\b/ },

  { intent: 'start_session', re: /\b(start|begin|kick off|fire up|open|new)\s+(a\s+|the\s+|my\s+)?(session|focus session|work session|study session|timer|focus)\b/ },
  { intent: 'start_session', re: /\b(let'?s|lets|time to|i want to|help me|gonna|going to)\s+(focus|work|study|lock in|get started|grind)\b/ },
  { intent: 'start_session', re: /\b(focus mode|work mode|study mode|lock in|deep work)\b/ },

  // --- status ---
  { intent: 'status_report', re: /\b(how am i doing|how'?s it going|how am i going|status|status report|report|how'?s my (focus|session|heart)|give me (an? )?(update|rundown)|where am i at|what'?s my (bpm|heart rate|status))\b/ },
];

const MEMO_RE = /^(?:(?:save|write|make|take|log|note|record)\s+(?:a\s+|the\s+)?(?:memo|note|reflection)\s*(?:that|saying|about)?|memo|note to self)\s*[:,-]?\s*(.*)$/;

/**
 * Offline keyword/regex matcher.
 * @returns {{intent:string,args:object,confident:boolean}}
 */
export function localMatch(rawText) {
  const t = stripWake(norm(rawText));
  if (!t) return { intent: 'unknown', args: {}, confident: true };

  const memo = t.match(MEMO_RE);
  if (memo && memo[1] && memo[1].trim().length > 0) {
    // keep the ORIGINAL casing/punctuation for the memo body
    const idx = String(rawText).toLowerCase().indexOf(memo[1].slice(0, 12));
    const text = idx >= 0 ? String(rawText).slice(idx).trim() : memo[1].trim();
    return { intent: 'save_memo', args: { text }, confident: true };
  }

  // explicit "set state to X" / bare state name
  const explicit = t.match(/\b(?:set (?:the )?state (?:to|as)|switch to|go (?:to|into)|override to)\s+([a-z]+)\b/);
  if (explicit) {
    const s = explicit[1].toUpperCase();
    if (STATES.includes(s)) return { intent: 'set_state', args: { state: s }, confident: true };
  }

  for (const rule of RULES) {
    if (rule.re.test(t)) {
      return {
        intent: rule.intent,
        args: rule.state ? { state: rule.state } : {},
        confident: true,
      };
    }
  }

  return { intent: 'unknown', args: {}, confident: false };
}

// ---- status report ------------------------------------------------------

function fmtMinutes(ms) {
  const m = Math.floor(ms / 60000);
  if (m < 1) return 'less than a minute';
  return `${m} minute${m === 1 ? '' : 's'}`;
}

/** Short human sentence built from the live state machine snapshot. */
export function statusSentence() {
  let snap;
  try {
    snap = stateMachine.snapshot();
  } catch (err) {
    log('command', `status snapshot failed: ${err.message}`);
    return "I can't read my sensors right now.";
  }
  const parts = [];
  const session = snap.session || {};
  if (session.active && session.startedAt) {
    parts.push(`You're ${fmtMinutes(Date.now() - session.startedAt)} in`);
  } else {
    parts.push('No session running');
  }
  const grabs = session.phoneGrabs ?? 0;
  parts.push(`${grabs} phone grab${grabs === 1 ? '' : 's'}`);
  if (typeof snap.bpm === 'number' && snap.bpm > 0) parts.push(`heart rate ${Math.round(snap.bpm)}`);
  parts.push(`currently ${String(snap.state || 'meditate').toLowerCase()}`);
  return `${parts.join(', ')}.`;
}

// ---- spoken confirmations ----------------------------------------------

function sayFor(intent, args) {
  switch (intent) {
    case 'start_session': return "Starting your session. I've got you.";
    case 'end_session': return "Session ended. Nice work.";
    case 'start_breathe': return "Let's breathe together.";
    case 'stop_breathe': return "Okay, easing out of it.";
    case 'save_memo': return "Saved that for you.";
    case 'status_report': return statusSentence();
    case 'set_state':
      return args.state === 'RAMPAGE'
        ? "Fine. Rampage."
        : `Switching to ${String(args.state || '').toLowerCase()}.`;
    default: return "Sorry, I didn't catch that. Try: start a session, take a break, or how am I doing.";
  }
}

// ---- Gemini fallback ----------------------------------------------------

export const geminiEnabled = Boolean(GEMINI_API_KEY);

async function classifyWithGemini(text) {
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${GEMINI_API_KEY}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              {
                text:
                  'You classify a spoken command to Mellow, a desk focus creature.\n' +
                  'Command: "' + text + '"\n\n' +
                  'Choose exactly one intent from: ' + INTENTS.join(', ') + '.\n' +
                  'set_state requires a state from: ' + STATES.join(', ') + '.\n' +
                  'save_memo requires the memo body as text.\n' +
                  'If the command does not clearly match, use "unknown".\n' +
                  'Reply with STRICT JSON only, no code fences, exactly:\n' +
                  '{"intent": "<intent>", "state": "<state or empty>", "text": "<memo body or empty>"}',
              },
            ],
          },
        ],
        generationConfig: {
          responseMimeType: 'application/json',
          maxOutputTokens: 300,
          // flash-latest is a thinking model; without this it can spend the whole
          // token budget thinking and return zero parts (finishReason MAX_TOKENS)
          thinkingConfig: { thinkingBudget: 0 },
        },
      }),
    }
  );
  if (!res.ok) {
    throw new Error(`Gemini API ${res.status}: ${(await res.text()).slice(0, 200)}`);
  }
  const data = await res.json();
  let raw = data?.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
  raw = raw.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    // flash-latest in JSON mode sometimes emits the object duplicated and/or
    // unterminated — salvage the fields instead of trusting the framing
    const i = raw.match(/"intent"\s*:\s*"([^"]+)"/);
    if (!i) throw new Error('unparseable model output');
    const s = raw.match(/"state"\s*:\s*"([^"]*)"/);
    const x = raw.match(/"text"\s*:\s*"([^"]*)"/);
    parsed = { intent: i[1], state: s ? s[1] : '', text: x ? x[1] : '' };
  }
  const intent = INTENTS.includes(parsed.intent) ? parsed.intent : 'unknown';
  if (intent === 'set_state') {
    const state = String(parsed.state || '').toUpperCase();
    if (!STATES.includes(state)) return { intent: 'unknown', args: {} };
    return { intent, args: { state } };
  }
  if (intent === 'save_memo') {
    const body = String(parsed.text || '').trim();
    if (!body) return { intent: 'unknown', args: {} };
    return { intent, args: { text: body } };
  }
  return { intent, args: {} };
}

/**
 * Full pipeline. Never throws.
 * @returns {Promise<{intent:string,args:object,say:string,source:string}>}
 */
export async function resolveCommand(rawText) {
  const local = localMatch(rawText);
  if (local.confident && local.intent !== 'unknown') {
    return { intent: local.intent, args: local.args, say: sayFor(local.intent, local.args), source: 'local' };
  }
  if (geminiEnabled && String(rawText || '').trim()) {
    try {
      const g = await classifyWithGemini(rawText);
      return { intent: g.intent, args: g.args, say: sayFor(g.intent, g.args), source: 'gemini' };
    } catch (err) {
      log('command', `gemini classify failed, using local guess: ${err.message}`);
    }
  }
  // never execute anything destructive from a low-confidence guess
  return { intent: 'unknown', args: {}, say: sayFor('unknown', {}), source: 'local' };
}
