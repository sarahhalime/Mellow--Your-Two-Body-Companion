// USB serial bridge to the Pico body (CONTRACTS.md Contract 2).
// Never throws, never crashes the process: no Pico -> visible mock mode + retry.
import { EventEmitter } from 'node:events';
import { SerialPort } from 'serialport';
import { MOCK_PICO, PICO_PORT } from './config.js';
import { log } from './log.js';

// Emits 'lcd' {text} for every Contract 2 `L<text>`. uiSocket mirrors these to
// voice so a line nobody is looking at still gets heard.
export const picoEvents = new EventEmitter();

const BAUD = 115200;
const RECONNECT_MS = 3000;
const H_RATE_LIMIT_MS = 1000; // send H<bpm> at most once per second
// An Arduino auto-resets when the port opens and spends ~2s in its bootloader;
// anything written before that is lost. The Pico doesn't reset, so this delay
// only costs it a slightly later pose replay.
const SETTLE_MS = 2200;

// Boards that can run the body (CONTRACTS.md Contract 2 is board-agnostic).
const BOARD_VENDORS = {
  '2e8a': 'Raspberry Pi Pico',
  '2341': 'Arduino',
  '2a03': 'Arduino',
  '1a86': 'Arduino clone (CH340)',
  '0403': 'FTDI serial board',
};

let port = null;            // open SerialPort instance, or null
let portPath = null;
let connecting = false;

let lastStateChar = null;   // dedupe consecutive identical M/P/S/R/B
let lastBpm = null;         // H resends only when the value changes
let lastHSentAt = 0;

// ---- upstream telemetry (Contract 2, body -> backend, optional) ----
// Lines like  T:{"dist":57,"b1":0,...}  — anything else (boot logs, partial
// lines, garbage) is silently ignored.
let telemetryCb = null;
let rxBuf = '';

export function onTelemetry(cb) {
  telemetryCb = cb;
}

function handleIncoming(chunk) {
  rxBuf += chunk.toString('utf8');
  if (rxBuf.length > 4096) rxBuf = rxBuf.slice(-1024); // runaway-noise guard
  let nl;
  while ((nl = rxBuf.indexOf('\n')) >= 0) {
    const line = rxBuf.slice(0, nl).trim();
    rxBuf = rxBuf.slice(nl + 1);
    if (line.startsWith('T:')) {
      try {
        const t = JSON.parse(line.slice(2));
        if (t && typeof t === 'object' && telemetryCb) telemetryCb(t);
      } catch { /* garbled line — ignore per contract */ }
      continue;
    }
    // Teammate sketch format (UNO Q, pre-contract): "Distance: 170.00 mm |
    // Close: NO | Light: 2805.00 | Bright: YES" — accept it as telemetry too,
    // so the board is useful without reflashing anyone's work.
    const m = line.match(/Distance:\s*([\d.]+)\s*mm/i);
    if (m && telemetryCb) {
      const lm = line.match(/Light:\s*([\d.]+)/i);
      telemetryCb({
        dist: Math.round(Number(m[1]) / 10),
        light: lm ? Math.round(Number(lm[1])) : -1,
      });
    }
  }
}

// The true current pose, independent of the dedupe caches above — this is what
// gets replayed to the Pico after a reconnect so the body doesn't sit in its
// boot-default meditate.
let currentState = null;
let currentBpm = null;

async function findPicoPath() {
  if (PICO_PORT) return PICO_PORT;
  const ports = await SerialPort.list();
  // Prefer a known board vendor id (Pico or Arduino), else anything that looks
  // like a USB serial device. Bluetooth/debug ports are never candidates.
  const byVendor = ports.find((p) => BOARD_VENDORS[(p.vendorId || '').toLowerCase()]);
  if (byVendor) {
    log('pico', `found ${BOARD_VENDORS[byVendor.vendorId.toLowerCase()]} at ${byVendor.path}`);
    return byVendor.path;
  }
  const byPath = ports.find((p) => /usbmodem|usbserial|wchusbserial|ttyACM|ttyUSB/i.test(p.path));
  return byPath ? byPath.path : null;
}

async function tryConnect() {
  if (MOCK_PICO || port || connecting) return;
  connecting = true;
  try {
    const path = await findPicoPath();
    if (!path) return; // stay in mock mode, retry later
    const candidate = new SerialPort({ path, baudRate: BAUD });
    candidate.on('open', () => {
      port = candidate;
      portPath = path;
      lastStateChar = null;
      lastBpm = null;
      rxBuf = '';
      candidate.on('data', handleIncoming);
      log('pico', `connected on ${path} @ ${BAUD} (settling ${SETTLE_MS}ms)`);
      // Replay the current pose once the board is past any reset, so the body
      // snaps to reality instead of sitting in its boot-default state.
      setTimeout(() => {
        if (port !== candidate) return; // disconnected while settling
        try {
          if (currentState) {
            port.write(currentState + '\n');
            lastStateChar = currentState;
          }
          if (currentBpm != null) {
            port.write(`H${currentBpm}\n`);
            lastBpm = currentBpm;
            lastHSentAt = Date.now();
          }
          log('pico', 'body ready — pose replayed');
        } catch (err) {
          log('pico', `pose replay failed: ${err.message}`);
        }
      }, SETTLE_MS);
    });
    candidate.on('error', (err) => {
      log('pico', `serial error: ${err.message} (retrying every ${RECONNECT_MS / 1000}s)`);
      dropPort();
    });
    candidate.on('close', () => {
      log('pico', 'port closed, falling back to mock until reconnect');
      dropPort();
    });
  } catch (err) {
    log('pico', `connect attempt failed: ${err.message}`);
  } finally {
    connecting = false;
  }
}

function dropPort() {
  if (port) {
    try { port.destroy(); } catch { /* already dead */ }
  }
  port = null;
  portPath = null;
}

/** Send one command line to the Pico (or log it in mock mode). Never throws. */
export function send(cmd) {
  if (typeof cmd !== 'string' || cmd.length === 0) return;

  // One-shot cues (Contract 2 `L<text>`, `A1`, `A2`) are transient: they must not
  // become `currentState`, or a reconnect would replay an LCD line as Mellow's
  // pose. They also skip the dedupe, so the same message can be shown twice.
  if (cmd[0] === 'L' || cmd[0] === 'A') {
    if (cmd[0] === 'L') picoEvents.emit('lcd', cmd.slice(1));
    if (!port) {
      log('pico', `[mock] ${cmd}`);
      return;
    }
    try {
      port.write(cmd + '\n');
    } catch (err) {
      log('pico', `write failed: ${err.message}`);
      dropPort();
    }
    return;
  }

  if (cmd[0] === 'H') {
    // Heartbeat: resend only when bpm changes, max 1/second.
    const bpm = cmd.slice(1);
    currentBpm = bpm; // record desired pose even if this send is rate-limited
    const now = Date.now();
    if (bpm === lastBpm || now - lastHSentAt < H_RATE_LIMIT_MS) return;
    lastBpm = bpm;
    lastHSentAt = now;
    lastStateChar = null; // an H interrupts the last state char sequence
  } else {
    currentState = cmd;
    currentBpm = null; // a state char ends heartbeat mode
    if (cmd === lastStateChar) return; // dedupe consecutive identical states
    lastStateChar = cmd;
    lastBpm = null;
    // The board draws a caption for this state on its LCD. Announce the char so
    // uiSocket can speak the matching line — past the dedupe above, so only a
    // genuine state change narrates.
    picoEvents.emit('face', cmd);
  }

  if (!port) {
    log('pico', `[mock] ${cmd}`);
    return;
  }
  try {
    port.write(cmd + '\n');
  } catch (err) {
    log('pico', `write failed: ${err.message}`);
    dropPort();
  }
}

/** For /api/status and the UI "hardware" field. */
export function status() {
  return {
    pico: !!port,
    picoPort: portPath,
    mock: !port, // no live port == commands are being mocked (forced or fallback)
  };
}

export function start() {
  if (MOCK_PICO) {
    log('pico', 'MOCK_PICO set — serial disabled, commands will be logged');
    return;
  }
  tryConnect();
  setInterval(tryConnect, RECONNECT_MS);
}
