// MELLOW backend entry point: HTTP + two WebSocket paths + UDP sensor + Pico serial.
import http from 'node:http';
import express from 'express';
import { WebSocketServer } from 'ws';
import {
  PORT, UDP_PORT, MOCK_PICO, VITALS_PROVIDER,
  ELEVENLABS_API_KEY, ANTHROPIC_API_KEY, PRESAGE_API_KEY,
} from './config.js';
import { log } from './log.js';
import * as pico from './picoSerial.js';
import * as sensor from './sensorIngest.js';
import { vitals } from './vitals.js';
import { stateMachine } from './stateMachine.js';
import { addUiClient, startUiBroadcast, broadcastEvent, say } from './uiSocket.js';
import { reflect } from './reflect.js';
import { ttsHandler } from './voice.js';
import { resolveCommand } from './commandIntent.js';
import * as sessionLog from './sessionLog.js';
import * as history from './history.js';
import * as focusGuard from './focusGuard.js';
import * as bodyInput from './bodyInput.js';
import { pomodoro } from './pomodoro.js';
import { registerFrameServer } from './vision/qnxGemini.js';

// A flaky sensor packet or serial hiccup must never take down the demo.
process.on('uncaughtException', (err) => log('fatal', `uncaught: ${err.stack || err}`));
process.on('unhandledRejection', (err) => log('fatal', `unhandled rejection: ${err}`));

// ---- HTTP ----
const app = express();
app.use(express.json());

app.get('/api/status', (req, res) => {
  const snap = stateMachine.snapshot();
  res.json({
    state: snap.state,
    bpm: snap.bpm,
    hardware: snap.hardware,
    sensor: snap.detections,
    vitals: snap.vitals,
    session: snap.session,
    override: snap.override,
  });
});

app.post('/api/tts', ttsHandler);

app.post('/api/reflect', async (req, res) => {
  const text = String(req.body?.text || '').trim();
  if (!text) return res.status(400).json({ error: 'missing "text"' });
  res.json(await reflect(text));
});

// Voice/text command → intent. Offline-first: local matcher, Gemini only as a
// tiebreaker. Never throws into the demo — worst case it returns "unknown".
app.post('/api/command', async (req, res) => {
  const text = String(req.body?.text || '').trim();
  if (!text) return res.status(400).json({ error: 'missing "text"' });
  try {
    res.json({ ...(await resolveCommand(text)), heard: text });
  } catch (err) {
    log('command', `resolve failed: ${err.message}`);
    res.json({ intent: 'unknown', args: {}, say: "Sorry, I didn't catch that.", source: 'error', heard: text });
  }
});

app.get('/api/session/log', (req, res) => {
  res.json(sessionLog.getEvents());
});

// Contract 4 (CONTRACTS.md): hardware/presage-vitals/presage_sender.py posts
// a real contactless reading here once per recorded clip.
app.post('/api/vitals/presage', (req, res) => {
  const { bpm, rr, hrv } = req.body || {};
  vitals.ingestPresage({ bpm, rr, hrv });
  res.json({ ok: true });
});

// Cross-session memory (Atlas, JSONL fallback): /api/history, /api/history/subjects
history.mount(app);

// QNX → Gemini vision: the Pi POSTs desk clips to /frame, Gemini decides
// person/phone, verdict flows into the same sensor ingest as the UDP detectors.
// Gated on an active session so idle clips cost nothing.
registerFrameServer(app, { isActive: () => stateMachine.session.active });

// ---- one WebSocketServer, upgrade-routed by pathname ----
const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true });

server.on('upgrade', (req, socket, head) => {
  const { pathname } = new URL(req.url, 'http://localhost');
  if (pathname === '/ws/ui') {
    wss.handleUpgrade(req, socket, head, (ws) => addUiClient(ws));
  } else if (pathname === '/ws/sensor') {
    wss.handleUpgrade(req, socket, head, (ws) => {
      log('sensor', 'sensor connected over WebSocket');
      ws.on('message', (raw) => sensor.handleMessage(raw));
      ws.on('error', (err) => log('sensor', `ws error: ${err.message}`));
    });
  } else {
    socket.destroy();
  }
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`Port ${PORT} is already in use — is another backend running? (kill it or change PORT in .env)`);
    process.exit(1);
  }
  throw err;
});

// ---- boot ----
pico.start();
sensor.start();
bodyInput.start(stateMachine, {
  onShake: () => {
    broadcastEvent({ type: 'shake', ts: Date.now() });
    // The board draws its own startled face ("woah!! easy!!" in startledFace());
    // say it too, so the reaction lands without looking at the LCD.
    say('Woah!! Easy!!', 'lcd');
  },
});
vitals.start();
stateMachine.start();
// Focus guard reads session goal + pomodoro phase through this provider so the
// module stays free of imports back into the state machine.
focusGuard.setContextProvider(() => ({
  goal: stateMachine.session.goal || '',
  active: stateMachine.session.active,
  onBreak: pomodoro.getState?.()?.phase === 'break',
}));
focusGuard.start();
startUiBroadcast();

server.listen(PORT, () => {
  const key = (v) => (v ? 'set' : 'not set'); // never print key values
  log('boot', '--- MELLOW backend ---');
  log('boot', `http + ws        : http://localhost:${PORT}  (/ws/ui, /ws/sensor)`);
  log('boot', `sensor UDP       : ${UDP_PORT}`);
  log('boot', `pico             : ${JSON.stringify(pico.status())}${MOCK_PICO ? ' (MOCK_PICO)' : ''}`);
  log('boot', `vitals provider  : ${VITALS_PROVIDER}`);
  log('boot', `ELEVENLABS_API_KEY: ${key(ELEVENLABS_API_KEY)} | ANTHROPIC_API_KEY: ${key(ANTHROPIC_API_KEY)} | PRESAGE_API_KEY: ${key(PRESAGE_API_KEY)}`);
});
