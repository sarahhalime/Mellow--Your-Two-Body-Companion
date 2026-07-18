#!/usr/bin/env node
// Demo rehearsal gold: sends contract-JSON UDP packets to localhost:5005,
// pretending to be the QNX Pi. No dependencies — plain node.
//
//   node scripts/fake-sensor.js idle       person in frame, no phone (forever)
//   node scripts/fake-sensor.js grab       person 3s -> phone 6s -> phone gone
//                                          (drives peek -> stare -> rampage -> heartbeat)
//   node scripts/fake-sensor.js storyline  full golden-path timing, then exits
//   node scripts/fake-sensor.js off        sends NOTHING (tests sensor-offline pill)
//
// Default mode: grab.
import dgram from 'node:dgram';

const HOST = '127.0.0.1';
const PORT = Number(process.env.UDP_PORT) || 5005;
const SEND_EVERY_MS = 300; // contract says >= 2x/second

const mode = process.argv[2] || 'grab';
const socket = dgram.createSocket('udp4');

function send(person, phone) {
  const packet = { person, phone, conf: 0.9, source: 'fake', ts: Date.now() };
  const json = JSON.stringify(packet);
  socket.send(json, PORT, HOST);
  console.log(`-> ${HOST}:${PORT} ${json}`);
}

/** Run [ [label, seconds, person, phone], ... ] then call done(). */
function runPhases(phases, done) {
  let i = 0;
  let phaseEndsAt = 0;
  const timer = setInterval(() => {
    const now = Date.now();
    if (now >= phaseEndsAt) {
      if (i >= phases.length) {
        clearInterval(timer);
        done();
        return;
      }
      const [label, seconds] = phases[i];
      console.log(`\n=== phase: ${label} (${seconds}s) ===`);
      phaseEndsAt = now + seconds * 1000;
      i += 1;
    }
    const [, , person, phone] = phases[i - 1];
    send(person, phone);
  }, SEND_EVERY_MS);
}

function exit(msg) {
  console.log(`\n${msg}`);
  socket.close();
  process.exit(0);
}

console.log(`fake-sensor mode: ${mode}`);

if (mode === 'idle') {
  console.log('sending person=true phone=false forever (ctrl-C to stop)');
  setInterval(() => send(true, false), SEND_EVERY_MS);
} else if (mode === 'grab') {
  runPhases(
    [
      ['person at desk, no phone', 3, true, false],
      ['PHONE GRABBED (peek -> stare -> rampage)', 6, true, true],
      ['phone put down (rampage min -> heartbeat)', 15, true, false],
    ],
    () => exit('grab sequence done — backend should now be in HEARTBEAT.')
  );
} else if (mode === 'storyline') {
  runPhases(
    [
      ['session warm-up: meditating', 5, true, false],
      ['PHONE GRABBED (peek -> stare -> rampage)', 7, true, true],
      ['phone down: heartbeat + stress climb (start breathe in the UI!)', 45, true, false],
    ],
    () => exit('storyline done — heartbeat/stress/breathe window is over.')
  );
} else if (mode === 'off') {
  console.log(`sending NOTHING for 15s — backend should flag the sensor offline after 3s`);
  setTimeout(() => exit('off test done.'), 15000);
} else {
  console.error(`unknown mode "${mode}" — use: idle | grab | storyline | off`);
  process.exit(1);
}
