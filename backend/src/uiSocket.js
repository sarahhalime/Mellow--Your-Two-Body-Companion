// /ws/ui — the frontend's live feed (CONTRACTS.md Contract 3).
// Broadcasts the state payload on every change AND every 500ms.
import { stateMachine } from './stateMachine.js';
import * as pico from './picoSerial.js';
import { pomodoro } from './pomodoro.js';
import { focusGuard } from './focusGuard.js';
import { vitals } from './vitals.js';
import { reflect } from './reflect.js';
import * as sessionLog from './sessionLog.js';
import { log } from './log.js';

const BROADCAST_MS = 500;
const clients = new Set();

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
  ws.on('message', (raw) => {
    handleMessage(ws, raw).catch((err) => log('ui', `message handler error: ${err.message}`));
  });
  ws.on('close', () => clients.delete(ws));
  ws.on('error', (err) => {
    log('ui', `socket error: ${err.message}`);
    clients.delete(ws);
  });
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
  // Body cues on break transitions (Contract 2: A1 break-time, A2 break-over) —
  // the vibro+buzzer tell you without looking at any screen.
  let prevPhase = pomodoro.getState().phase;
  pomodoro.on('change', () => {
    const phase = pomodoro.getState().phase;
    if (phase === prevPhase) return;
    if (phase === 'break') pico.send('A1');
    else if (prevPhase === 'break') pico.send('A2');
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
