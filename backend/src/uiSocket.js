// /ws/ui — the frontend's live feed (CONTRACTS.md Contract 3).
// Broadcasts the state payload on every change AND every 500ms.
import { stateMachine } from './stateMachine.js';
import * as pico from './picoSerial.js';
import { picoEvents } from './picoSerial.js';
import { pomodoro } from './pomodoro.js';
import { focusGuard, focusStatus } from './focusGuard.js';
import { vitals } from './vitals.js';
import { reflect } from './reflect.js';
import * as sessionLog from './sessionLog.js';
import { log } from './log.js';

const BROADCAST_MS = 500;
const clients = new Set();

// Mirror of the LCD captions in hardware/arduino-uno/mellow_unoq/mellow_unoq.ino
// (drawFace). Spoken aloud so the line lands even when nobody looks at the board.
// `H` is deliberately absent: heartbeat re-sends on every bpm change and would
// narrate "listening..." forever.
// Deliberately no `I` entry: returning to idle only SHOWS the line on the LCD.
// It is spoken in exactly one place — greeting a UI that opens while idle.
// Ending a session gets its own farewell instead (SESSION_END_LINE).
const IDLE_GREETING = 'Mellow is awake! Are you ready?';
const SESSION_END_LINE = 'Good session! See you next time.';
const FACE_LINES = {
  M: 'Focused. Good.',
  P: 'Whatcha doing?',
  S: 'I see you...',
  R: 'Put it down!',
  // no `B`: the breathing guide narrates every in/out itself (BreathingGuide.jsx),
  // so announcing the caption here just said "Breathe in..." twice.
};
// A flat cooldown was wrong: the escalation PEEK -> STARE -> RAMPAGE happens in
// ~4s, so it swallowed "I see you..." and "Put it down!" — the two lines the demo
// is actually about. Instead: never repeat the SAME line within FACE_REPEAT_MS,
// and keep a short floor between any two lines so they can't pile up in the coach
// queue. Escalation narrates in full; flapping between two states does not.
const FACE_REPEAT_MS = 8000;   // same caption may not repeat inside this window
const FACE_MIN_GAP_MS = 1200;  // minimum spacing between two NON-escalating captions

// PEEK -> STARE can be as little as 1s in practice, so a flat gap dropped
// "I see you..." — the middle beat of the whole demo. Escalation (a rise in this
// ranking) ignores the gap and always speaks; only lateral moves and calming down
// are spaced out.
const FACE_SEVERITY = { I: 0, M: 0, B: 1, P: 2, S: 3, R: 4 };

// A page reload, StrictMode's double mount, or opening the desk window alongside
// the browser all land here within seconds — greet once, not once per socket.
const GREET_COOLDOWN_MS = 30000;
let lastGreetAt = 0;

/** The contract payload plus the additive `pomodoro` field. */
function snapshot() {
  return { ...stateMachine.snapshot(), pomodoro: pomodoro.getState() };
}

function broadcast() {
  if (clients.size === 0) return;
  const payload = JSON.stringify(snapshot());
  for (const ws of clients) {
    if (ws.readyState === ws.OPEN) ws.send(payload);
  }
}

async function handleMessage(ws, raw) {
  let msg;
  try {
    msg = JSON.parse(raw.toString());
  } catch {
    log('ui', 'ignoring non-JSON message');
    return;
  }

  switch (msg.type) {
    case 'session':
      if (msg.action === 'start') stateMachine.startSession();
      else if (msg.action === 'end') stateMachine.endSession();
      break;

    case 'presence':
      if (msg.state === 'away' || msg.state === 'present') {
        stateMachine.setPresence(msg.state === 'away');
      }
      break;

    case 'goal':
      stateMachine.setGoal(msg.text);
      break;

    case 'override':
      stateMachine.setOverride(msg.state ?? null);
      break;

    case 'breathe':
      if (msg.action === 'start') stateMachine.setBreathing(true);
      else if (msg.action === 'stop') stateMachine.setBreathing(false);
      break;

    case 'pomodoro':
      if (msg.action === 'start') pomodoro.startTimer();
      else if (msg.action === 'pause') pomodoro.pause();
      else if (msg.action === 'reset') pomodoro.reset();
      else if (msg.action === 'skip') pomodoro.skip();
      else if (msg.action === 'config') {
        pomodoro.setConfig({ focusMin: msg.focusMin, breakMin: msg.breakMin });
      } else log('ui', `ignoring unknown pomodoro action "${msg.action}"`);
      break;

    case 'prefs':
      stateMachine.setPrefs(msg.prefs);
      break;

    case 'vitals':
      if (msg.action === 'manual' && typeof msg.bpm === 'number') vitals.setManual(msg.bpm);
      else if (msg.action === 'auto') vitals.setAuto();
      break;

    case 'memo': {
      const text = String(msg.text || '');
      sessionLog.add({ type: 'memo', text });
      const result = await reflect(text);
      sessionLog.add({ type: 'reflection', ...result });
      if (ws.readyState === ws.OPEN) {
        ws.send(JSON.stringify({ type: 'reflection', ...result }));
      }
      break;
    }

    default:
      log('ui', `ignoring unknown message type "${msg.type}"`);
  }
}

/** Called by index.js for each new /ws/ui connection. */
export function addUiClient(ws) {
  clients.add(ws);
  log('ui', `frontend connected (${clients.size} client${clients.size === 1 ? '' : 's'})`);
  ws.send(JSON.stringify(snapshot())); // immediate first frame
  // Greet when the UI opens with no session running — the board is already showing
  // the idle face from its boot screen, but nothing had spoken it yet (there was
  // no window to speak into at boot). Guarded so a reload or a second window
  // doesn't re-greet.
  if (!stateMachine.session.active && Date.now() - lastGreetAt > GREET_COOLDOWN_MS) {
    lastGreetAt = Date.now();
    setTimeout(() => announce(IDLE_GREETING, 'lcd'), 400); // let the socket settle
  }
  ws.on('message', (raw) => {
    handleMessage(ws, raw).catch((err) => log('ui', `message handler error: ${err.message}`));
  });
  ws.on('close', () => clients.delete(ws));
  ws.on('error', (err) => {
    log('ui', `socket error: ${err.message}`);
    clients.delete(ws);
  });
}

/** Speak one line aloud, for callers outside this module (e.g. the shake handler
 *  in index.js, mirroring the board's own startled face). */
export function say(text, reason = 'lcd') {
  announce(text, reason);
}

/** Speak a line through the frontend (Contract 3 `say`).
 *
 *  Sent to exactly ONE window, never broadcast. The desk overlay and a browser
 *  tab are separate origins that cannot coordinate through storage, so if both
 *  got the event they would both speak — and land on different voices (one gets
 *  the ElevenLabs mp3, the other falls back to speechSynthesis), which sounds
 *  like two people talking over each other. `clients` is insertion-ordered, so
 *  the oldest live window is the speaker; it changes only when that one closes. */
function announce(text, reason) {
  const clean = String(text || '').trim();
  if (!clean) return;
  const speaker = [...clients].find((ws) => ws.readyState === ws.OPEN);
  if (!speaker) return; // nobody listening — the LCD still showed it
  log('say', `${reason}: ${clean}`);
  speaker.send(JSON.stringify({ type: 'say', text: clean, reason, ts: Date.now() }));
}

/** Break's over. If they wandered onto something unrelated while resting, say so
 *  instead of the neutral line — that nudge is the whole point of the break end. */
function breakOverLine() {
  const focus = focusStatus();
  if (focus.watching && focus.related === false) {
    const where = focus.app || 'that';
    return `Break's over — and you're still on ${where}. Back to it.`;
  }
  return "Break's over. Let's get back to it.";
}

/** Fan one non-state event (shake, etc.) out to every connected window. */
export function broadcastEvent(payload) {
  const json = JSON.stringify(payload);
  for (const ws of clients) {
    if (ws.readyState === ws.OPEN) ws.send(json);
  }
}

export function startUiBroadcast() {
  stateMachine.on('change', broadcast);
  pomodoro.on('change', broadcast);

  // Everything Mellow writes to the LCD is also spoken (Contract 3 `say`), so a
  // line nobody happens to be looking at still lands. The FRONTEND does the TTS
  // through coach.js -> /api/tts, same as `nag` — no TTS logic in the backend.
  picoEvents.on('lcd', (text) => announce(text, 'lcd'));

  // ...including the caption the board draws for each state. The strings live in
  // hardware/arduino-uno/mellow_unoq/mellow_unoq.ino (drawFace) — keep the two in
  // sync, this is a mirror of firmware text, not a second source of truth.
  let lastFaceAt = 0;
  let lastFaceChar = '';
  const spokenAt = new Map(); // caption -> when it was last said
  picoEvents.on('face', (char) => {
    const line = FACE_LINES[char];
    if (!line) return;
    const now = Date.now();
    // Same line again so soon = the state machine is flapping, not escalating.
    if (now - (spokenAt.get(char) ?? 0) < FACE_REPEAT_MS) return;
    // Escalating (peek -> stare -> rampage) always speaks, however fast it climbs.
    // Anything else waits for the floor, so the coach queue can't build a backlog
    // and narrate a state Mellow already left.
    const escalating = (FACE_SEVERITY[char] ?? 0) > (FACE_SEVERITY[lastFaceChar] ?? 0);
    if (!escalating && now - lastFaceAt < FACE_MIN_GAP_MS) return;
    spokenAt.set(char, now);
    lastFaceAt = now;
    lastFaceChar = char;
    announce(line, 'lcd');
  });

  // Session end speaks a farewell. Hooked off the state machine rather than the
  // dock handler so the body's button C and a voice command say it too.
  let prevSessionActive = stateMachine.session.active;
  stateMachine.on('change', () => {
    const active = stateMachine.session.active;
    if (prevSessionActive && !active) announce(SESSION_END_LINE, 'break-over');
    prevSessionActive = active;
  });

  // Body cues on break transitions (Contract 2: A1 break-time, A2 break-over) —
  // the vibro+buzzer tell you without looking at any screen.
  let prevPhase = pomodoro.getState().phase;
  pomodoro.on('change', () => {
    const phase = pomodoro.getState().phase;
    if (phase === prevPhase) return;
    if (phase === 'break') {
      pico.send('A1');
      announce('Break time. Step away from the desk.', 'break-start');
    } else if (prevPhase === 'break') {
      pico.send('A2');
      announce(breakOverLine(), 'break-over');
    }
    prevPhase = phase;
  });
  pomodoro.start();
  setInterval(broadcast, BROADCAST_MS);

  // Focus guard callouts. The FRONTEND speaks these through coach.js (/api/tts),
  // so no TTS logic is duplicated in the backend.
  focusGuard.on('nag', (payload) => {
    const json = JSON.stringify(payload);
    for (const ws of clients) {
      if (ws.readyState === ws.OPEN) ws.send(json);
    }
  });
}
