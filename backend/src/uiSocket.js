// /ws/ui — the frontend's live feed (CONTRACTS.md Contract 3).
// Broadcasts the state payload on every change AND every 500ms.
import { stateMachine } from './stateMachine.js';
import { vitals } from './vitals.js';
import { reflect } from './reflect.js';
import * as sessionLog from './sessionLog.js';
import { log } from './log.js';

const BROADCAST_MS = 500;
const clients = new Set();

function broadcast() {
  if (clients.size === 0) return;
  const payload = JSON.stringify(stateMachine.snapshot());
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

    case 'override':
      stateMachine.setOverride(msg.state ?? null);
      break;

    case 'breathe':
      if (msg.action === 'start') stateMachine.setBreathing(true);
      else if (msg.action === 'stop') stateMachine.setBreathing(false);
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
  ws.send(JSON.stringify(stateMachine.snapshot())); // immediate first frame
  ws.on('message', (raw) => {
    handleMessage(ws, raw).catch((err) => log('ui', `message handler error: ${err.message}`));
  });
  ws.on('close', () => clients.delete(ws));
  ws.on('error', (err) => {
    log('ui', `socket error: ${err.message}`);
    clients.delete(ws);
  });
}

export function startUiBroadcast() {
  stateMachine.on('change', broadcast);
  setInterval(broadcast, BROADCAST_MS);
}
