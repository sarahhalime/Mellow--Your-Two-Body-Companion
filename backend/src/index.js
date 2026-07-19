// MELLOW backend entry point: HTTP + two WebSocket paths + UDP sensor + Pico serial.
import http from 'node:http';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { WebSocketServer } from 'ws';
import {
  PORT, UDP_PORT, MOCK_PICO, VITALS_PROVIDER,
  ELEVENLABS_API_KEY, ANTHROPIC_API_KEY, PRESAGE_API_KEY, GEMINI_API_KEY,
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
import { chat, resetChat } from './chat.js';
import * as sessionLog from './sessionLog.js';
import * as history from './history.js';
import * as focusGuard from './focusGuard.js';
import * as bodyInput from './bodyInput.js';
import { pomodoro } from './pomodoro.js';
import { registerFrameServer } from './vision/qnxGemini.js';
import { requireAuth, authErrorHandler, enabled as authEnabled } from './auth.js';
import { launchDesk, deskLaunchEnabled } from './deskLauncher.js';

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

// Stateless interaction routes — never auth-gated. Desk mode's App.jsx fires
// speak() (-> /api/tts) for greet/farewell/coach lines even though DeskStage
// renders no chat/command UI itself, and it has no browser chrome to run an
// Auth0 login flow through, so gating these would silently break desk mode
// voice whenever AUTH0_DOMAIN/AUTH0_AUDIENCE are configured. Same reasoning
// as /ws/ui, /ws/sensor, /frame, and /api/vitals/presage staying open (see
// auth.js). Only /api/session/log and /api/history* stay behind requireAuth
// below, since those are genuinely per-user data.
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

// Conversational Gemini chat: multi-turn, can ask a follow-up ("what are you
// working on?") before acting instead of guessing — the model decides per
// turn whether to just reply or call one action. No key -> degrades to the
// same one-shot local matcher as /api/command. Never throws into the demo.
app.post('/api/chat', async (req, res) => {
  if (req.body?.reset) resetChat();
  const text = String(req.body?.text || '').trim();
  if (!text) return res.json({ reply: '', intent: null, args: {}, source: 'local' });
  try {
    res.json(await chat(text));
  } catch (err) {
    log('chat', `chat failed: ${err.message}`);
    res.json({ reply: "Sorry, I didn't catch that.", intent: null, args: {}, source: 'error' });
  }
});

app.get('/api/session/log', requireAuth, (req, res) => {
  res.json(sessionLog.getEvents());
});

// Local-dev-only: (re)launches the Electron desk-mode overlay. Also fired
// automatically on session start (stateMachine.js). Double-gated: disabled
// whenever NODE_ENV=production (the hosted Render deploy has no display or
// webcam to launch a window on) AND restricted to loopback callers, since
// the backend also listens on the demo hotspot where other devices on the
// same network could otherwise reach it.
app.post('/api/desk/launch', (req, res) => {
  if (!deskLaunchEnabled) return res.status(403).json({ error: 'disabled in production' });
  const ip = req.ip || '';
  const isLoopback = ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
  if (!isLoopback) return res.status(403).json({ error: 'loopback only' });
  res.json(launchDesk());
});

// Contract 4 (CONTRACTS.md): hardware/presage-vitals/presage_sender.py posts
// a real contactless reading here once per recorded clip.
app.post('/api/vitals/presage', (req, res) => {
  const { bpm, rr, hrv } = req.body || {};
  vitals.ingestPresage({ bpm, rr, hrv });
  res.json({ ok: true });
});

// Cross-session memory (Atlas, JSONL fallback): /api/history, /api/history/subjects
app.use('/api/history', requireAuth);
history.mount(app);

// Catches requireAuth's UnauthorizedError as clean 401 JSON instead of
// Express's default HTML error page. Must come after every requireAuth use.
app.use(authErrorHandler);

// QNX → Gemini vision: the Pi POSTs desk clips to /frame, Gemini decides
// person/phone, verdict flows into the same sensor ingest as the UDP detectors.
// Gated on an active session so idle clips cost nothing.
registerFrameServer(app, { isActive: () => stateMachine.session.active });

// ---- production static hosting ----
// In dev, Vite serves the frontend and proxies /api + /ws here (vite.config.js).
// In production (Render etc.) this same process serves the built frontend too,
// since every frontend fetch()/WebSocket call uses a relative same-origin URL.
if (process.env.NODE_ENV === 'production') {
  const distDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../frontend/dist');
  app.use(express.static(distDir));
  app.get(/^(?!\/api|\/ws|\/frame).*/, (req, res) => res.sendFile(resolve(distDir, 'index.html')));
}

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
  log('boot', `ELEVENLABS_API_KEY: ${key(ELEVENLABS_API_KEY)} | ANTHROPIC_API_KEY: ${key(ANTHROPIC_API_KEY)} | PRESAGE_API_KEY: ${key(PRESAGE_API_KEY)} | GEMINI_API_KEY: ${key(GEMINI_API_KEY)}`);
  log('boot', `chat (Gemini)    : ${GEMINI_API_KEY ? 'fully conversational (/api/chat)' : 'basic commands only (no GEMINI_API_KEY) — set one for a Siri-style chat'}`);
  log('boot', `auth (JWT)       : ${authEnabled ? 'REQUIRED on /api/session/log, /api/history*' : 'off (no AUTH0_DOMAIN/AUTH0_AUDIENCE)'}`);
});
