// Detection ingest (CONTRACTS.md Contract 1): UDP datagrams on UDP_PORT and
// text messages on the /ws/sensor WebSocket, same JSON shape either way.
import dgram from 'node:dgram';
import { UDP_PORT, SENSOR_STALE_MS } from './config.js';
import { log } from './log.js';

let latest = null;      // { person, phone, conf, source, ts }
let receivedAt = 0;

// Log malformed packets once per burst, not once per packet.
let lastBadLogAt = 0;
const BAD_LOG_EVERY_MS = 5000;

function logBadPacket(reason) {
  const now = Date.now();
  if (now - lastBadLogAt > BAD_LOG_EVERY_MS) {
    lastBadLogAt = now;
    log('sensor', `ignoring malformed packet(s): ${reason} (suppressing repeats for ${BAD_LOG_EVERY_MS / 1000}s)`);
  }
}

/** Handle one raw sensor payload (string or Buffer). Shared by UDP and WS. */
export function handleMessage(raw) {
  let data;
  try {
    data = JSON.parse(raw.toString());
  } catch {
    logBadPacket('not JSON');
    return;
  }
  if (typeof data?.person !== 'boolean' || typeof data?.phone !== 'boolean') {
    logBadPacket('missing person/phone booleans');
    return;
  }
  latest = {
    person: data.person,
    phone: data.phone,
    conf: typeof data.conf === 'number' ? data.conf : null,
    source: typeof data.source === 'string' ? data.source : null,
    ts: typeof data.ts === 'number' ? data.ts : null,
  };
  receivedAt = Date.now();
}

/**
 * Presence derived from the body's distance sensor (Contract 2 upstream).
 * Camera sources outrank it: while a camera packet is fresh, body presence is
 * ignored. The body never reports a phone.
 */
export function ingestBody(person) {
  const cameraFresh =
    receivedAt && Date.now() - receivedAt < SENSOR_STALE_MS && latest?.source !== 'body';
  if (cameraFresh) return;
  latest = { person, phone: false, conf: null, source: 'body', ts: Date.now() };
  receivedAt = Date.now();
}

/** Latest detection for the state machine and UI. online = fresh within 3s. */
export function current() {
  const ageMs = receivedAt ? Date.now() - receivedAt : null;
  return {
    person: latest ? latest.person : false,
    phone: latest ? latest.phone : false,
    conf: latest ? latest.conf : null,
    source: latest ? latest.source : null,
    ageMs,
    online: ageMs !== null && ageMs < SENSOR_STALE_MS,
  };
}

export function start() {
  const socket = dgram.createSocket('udp4');
  socket.on('message', (msg) => handleMessage(msg));
  socket.on('error', (err) => {
    // A dead UDP socket must not kill the demo — WS sensor path still works.
    log('sensor', `UDP socket error: ${err.message}`);
    try { socket.close(); } catch { /* already closed */ }
  });
  socket.bind(UDP_PORT, () => log('sensor', `UDP listening on ${UDP_PORT}`));
}
