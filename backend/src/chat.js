// Conversational Gemini chat for Mellow — a real back-and-forth assistant on
// top of the same actions commandIntent.js exposes, so "start a session" can
// become an actual exchange ("what are you working on?" -> answer -> session
// starts with that goal) instead of one-shot intent classification.
//
// Offline-first, same rule as commandIntent.js: no GEMINI_API_KEY -> falls
// back to the single-turn local matcher pipeline, so the demo never depends
// on a key. Any Gemini failure mid-conversation falls back the same way for
// that turn only; the running history is untouched so the next turn can retry.
import { GEMINI_API_KEY, GEMINI_MODEL } from './config.js';
import { resolveCommand, statusSentence, STATES } from './commandIntent.js';
import { log } from './log.js';

export const geminiChatEnabled = Boolean(GEMINI_API_KEY);

const MAX_TURNS = 12; // user+model pairs kept per conversation, bounds tokens/latency
const sessions = new Map(); // key -> [{role:'user'|'model', parts:[{text}]}]

function historyFor(key) {
  if (!sessions.has(key)) sessions.set(key, []);
  return sessions.get(key);
}

/** Clears the running conversation (new chat, or user asked to start over). */
export function resetChat(key = 'default') {
  sessions.delete(key);
}

const SYSTEM_INSTRUCTION = `
You are Mellow, a small gentle desk creature that lives on the user's desk and
guards their focus. You are having a real spoken conversation, similar to
Siri: warm, calm, a little playful, short sentences (1-3 unless asked for
more detail). Never sound like a form or a command-line tool.

You can take exactly one action per turn by calling a function. If the user
is just chatting, thinking out loud, venting, or asking a question, do NOT
call a function — just reply in words.

Starting a session: if the user wants to start a focus session but hasn't
said what they're working on yet, do NOT call start_session yet — ask them
what they're working on in plain words first. Once they answer with a
task/goal, call start_session with that goal. If they clearly don't want to
share a goal ("just start it", "no goal", "doesn't matter"), call
start_session with an empty goal instead of asking again.
`.trim();

const FUNCTIONS = [
  {
    name: 'start_session',
    description: 'Start a focus session, optionally with a goal describing what the user is working on.',
    parameters: {
      type: 'OBJECT',
      properties: {
        goal: { type: 'STRING', description: "What the user is working on; empty string if they didn't give one" },
      },
    },
  },
  { name: 'end_session', description: 'End the current focus session.' },
  { name: 'start_breathe', description: 'Start a guided breathing exercise.' },
  { name: 'stop_breathe', description: 'Stop the current breathing exercise.' },
  {
    name: 'set_state',
    description: "Force Mellow into a specific visual/behavior state (a party trick / demo override, not a normal ask).",
    parameters: {
      type: 'OBJECT',
      properties: { state: { type: 'STRING', enum: STATES } },
      required: ['state'],
    },
  },
  {
    name: 'save_memo',
    description: 'Save a short end-of-session reflection/memo written or dictated by the user.',
    parameters: {
      type: 'OBJECT',
      properties: { text: { type: 'STRING' } },
      required: ['text'],
    },
  },
  { name: 'status_report', description: "Report the user's current session status (time in, phone grabs, heart rate, state)." },
];

const FUNCTION_NAMES = new Set(FUNCTIONS.map((f) => f.name));

function fallbackSay(intent, args) {
  switch (intent) {
    case 'start_session':
      return args.goal ? `Starting your session — focusing on ${args.goal}. I've got you.` : "Starting your session. I've got you.";
    case 'end_session': return 'Session ended. Nice work.';
    case 'start_breathe': return "Let's breathe together.";
    case 'stop_breathe': return 'Okay, easing out of it.';
    case 'save_memo': return 'Saved that for you.';
    case 'status_report': return statusSentence();
    case 'set_state':
      return args.state === 'RAMPAGE' ? 'Fine. Rampage.' : `Switching to ${String(args.state || '').toLowerCase()}.`;
    default: return '';
  }
}

async function callGemini(key, userText) {
  const history = historyFor(key);
  const contents = [...history, { role: 'user', parts: [{ text: userText }] }];

  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${GEMINI_API_KEY}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: SYSTEM_INSTRUCTION }] },
        contents,
        tools: [{ functionDeclarations: FUNCTIONS }],
        generationConfig: {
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
  const parts = data?.candidates?.[0]?.content?.parts ?? [];
  const textPart = parts.find((p) => typeof p.text === 'string')?.text?.trim() || '';
  const callPart = parts.find((p) => p.functionCall)?.functionCall;
  return { textPart, callPart };
}

/**
 * Full conversational pipeline. Never throws.
 * @returns {Promise<{reply:string, intent:string|null, args:object, source:string}>}
 */
export async function chat(rawText, key = 'default') {
  const text = String(rawText || '').trim();
  if (!text) return { reply: '', intent: null, args: {}, source: 'local' };

  if (!geminiChatEnabled) {
    // No key: degrade to the same one-shot local command pipeline as
    // /api/command — basic commands only, but never broken.
    const r = await resolveCommand(text);
    return { reply: r.say, intent: r.intent === 'unknown' ? null : r.intent, args: r.args, source: r.source };
  }

  try {
    const { textPart, callPart } = await callGemini(key, text);
    let intent = null;
    let args = {};
    let reply = textPart;

    if (callPart && FUNCTION_NAMES.has(callPart.name)) {
      args = callPart.args || {};
      if (callPart.name === 'set_state') {
        const state = String(args.state || '').toUpperCase();
        if (STATES.includes(state)) {
          intent = 'set_state';
          args = { state };
        } // else: hallucinated state — drop the call, keep any text reply
      } else if (callPart.name === 'save_memo') {
        const body = String(args.text || '').trim();
        if (body) { intent = 'save_memo'; args = { text: body }; }
      } else {
        intent = callPart.name;
        if (intent === 'start_session') args = { goal: String(args.goal || '').trim() };
        else args = {};
      }
      if (intent && !reply) reply = fallbackSay(intent, args);
    }
    if (!reply) reply = "Sorry, I didn't catch that.";

    // History stays plain text turns only — we never round-trip a
    // functionResponse back through the model, so storing a raw functionCall
    // part would leave a dangling call the next turn's contents can't satisfy.
    const history = historyFor(key);
    history.push({ role: 'user', parts: [{ text }] });
    history.push({ role: 'model', parts: [{ text: reply }] });
    if (history.length > MAX_TURNS * 2) history.splice(0, history.length - MAX_TURNS * 2);

    return { reply, intent, args, source: 'gemini' };
  } catch (err) {
    log('chat', `Gemini chat failed (${err.message}) — using local command for this turn`);
    const r = await resolveCommand(text);
    return { reply: r.say, intent: r.intent === 'unknown' ? null : r.intent, args: r.args, source: 'local-fallback' };
  }
}
