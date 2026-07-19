// QNX → Gemini vision detector.
//
// The QNX Pi can't emit detection LABELS (its camera path is video-only), so
// instead it POSTs short desk clips to POST /frame (see hardware/qnx/sender.sh).
// We hand each clip to Gemini, ask "is this person on their phone?", and feed
// the verdict into the SAME sensor-ingest path the UDP/WS detectors use — so
// the state machine drives PEEK → STARE → RAMPAGE with no special-casing.
//
// Enable by setting GEMINI_API_KEY (+ optional GEMINI_MODEL) in the repo .env.
import express from 'express';
import { GEMINI_API_KEY, GEMINI_VISION_MODEL as GEMINI_MODEL } from '../config.js';
import * as sensor from '../sensorIngest.js';
import { log } from '../log.js';

export const enabled = Boolean(GEMINI_API_KEY);

// Clips arrive every few seconds, but the state machine considers the sensor
// "offline" after 3s of silence (SENSOR_STALE_MS) and freezes. So between clips
// we re-inject the latest verdict at 1Hz to keep the sensor "online" and let
// escalation timers accumulate smoothly.
//
// But clips are sparse (~every few seconds) and can FAIL (429 quota, timeouts).
// If we clung to the last "phone:true" through those gaps, she'd keep raging
// after you put the phone down until a fresh "phone:false" clip finally landed.
// So we DECAY: phone:true is only re-asserted for PHONE_TTL_MS after the last
// real sighting; once clips stop or fail past that, we hold "person" (stay
// online) but drop phone to false so she calms down on her own. After
// ONLINE_HOLD_MS with no clip at all, we let the sensor go honestly offline.
// PHONE_TTL_MS must stay comfortably LONGER than the clip cadence (~a few s),
// or the decay fires right before each new clip and resets the escalation timer,
// causing a RAMPAGE→PEEK flicker. Real phone-downs still clear instantly via the
// next phone:false clip — this window only backstops genuine clip loss. If you
// speed up the Pi's sender.sh cadence, you can lower this to match.
const HOLD_MS = 1000;
const PHONE_TTL_MS = 6000;     // re-assert phone:true only this long after the last real sighting
const ONLINE_HOLD_MS = 9000;   // keep "person present" (sensor online) this long after the last clip

// Cost guard: only pay Gemini while a focus session is active, and never faster
// than this. The Pi's sender.sh can run 24/7 — clips arriving with no session
// are dropped BEFORE any API call, so idle cost is zero.
const MIN_ANALYZE_MS = 1500;

let latestVerdict = null;   // { person, phone, conf }
let lastClipAt = 0;
let lastAnalyzeAt = 0;
let analyzing = false;      // one Gemini call in flight at a time

function inject(v) {
  sensor.handleMessage(JSON.stringify({
    person: v.person,
    phone: v.phone,
    conf: v.conf,
    source: 'qnx-gemini',
    ts: Date.now(),
  }));
}

/** Ask Gemini to watch one short clip and decide person/phone. */
export async function analyzeClip(buffer) {
  const base64 = buffer.toString('base64'); // small clips (~a few hundred KB) fit inline
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${GEMINI_API_KEY}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              { inline_data: { mime_type: 'video/mp4', data: base64 } },
              {
                text:
                  'You are a focus monitor watching a short, low-resolution clip of someone ' +
                  'at their desk. Look closely at their hands and face. Answer two things: ' +
                  '(1) is a PERSON visible? (2) is that person holding, touching, looking at, ' +
                  'or using a PHONE — any smartphone or mobile device in their hand or raised ' +
                  'toward their face? If a phone-like device is clearly in their hand or being ' +
                  'looked at, answer phone:true even if the clip is small, blurry, or brief. ' +
                  'Only answer phone:false when there is plainly no phone in use (a phone lying ' +
                  'flat on the desk untouched also counts as false). ' +
                  'Reply with STRICT JSON only, no code fences, exactly:\n' +
                  '{"person": <true|false>, "phone": <true|false>, "conf": <number 0..1>}',
              },
            ],
          },
        ],
        generationConfig: {
          responseMimeType: 'application/json',
          maxOutputTokens: 200,
          // flash is a thinking model; without this it can burn the whole budget
          // thinking and return zero parts (finishReason MAX_TOKENS)
          thinkingConfig: { thinkingBudget: 0 },
        },
      }),
    }
  );
  if (!res.ok) {
    throw new Error(`Gemini API ${res.status}: ${(await res.text()).slice(0, 200)}`);
  }
  const data = await res.json();
  let raw = (data?.candidates?.[0]?.content?.parts?.[0]?.text ?? '').trim();
  raw = raw.replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    // salvage booleans if the framing is malformed
    const p = /"person"\s*:\s*(true|false)/i.exec(raw);
    const ph = /"phone"\s*:\s*(true|false)/i.exec(raw);
    if (!p && !ph) throw new Error(`unparseable model output: ${raw.slice(0, 120)}`);
    parsed = { person: p?.[1] === 'true', phone: ph?.[1] === 'true' };
  }
  const conf = Number(parsed.conf);
  return {
    person: Boolean(parsed.person),
    phone: Boolean(parsed.phone),
    conf: Number.isFinite(conf) ? Math.max(0, Math.min(1, conf)) : null,
  };
}

/**
 * Mount POST /frame on the existing Express app. The Pi's sender.sh posts an
 * mp4 as the raw request body; we analyze it and signal the state machine.
 */
export function registerFrameServer(app, { isActive = () => true } = {}) {
  if (!enabled) {
    log('vision', 'qnx-gemini OFF (no GEMINI_API_KEY) — POST /frame will 503');
  }

  // keepalive with phone-decay (see note above): bridge sparse clips, but don't
  // cling to a stale phone:true through gaps/failures.
  setInterval(() => {
    if (!latestVerdict) return;
    const age = Date.now() - lastClipAt;
    if (age > ONLINE_HOLD_MS) {
      latestVerdict = null; // Pi/analysis truly quiet → let the sensor go offline
      return;
    }
    inject({
      person: latestVerdict.person,
      phone: latestVerdict.phone && age <= PHONE_TTL_MS, // decay to false once sightings stop
      conf: latestVerdict.conf,
    });
  }, HOLD_MS);

  // route-level raw parser: captures the binary body only for /frame, so the
  // global express.json() is untouched
  app.post('/frame', express.raw({ type: '*/*', limit: '25mb' }), (req, res) => {
    if (!enabled) return res.status(503).json({ error: 'GEMINI_API_KEY not set' });
    const buf = req.body;
    if (!buf || !buf.length) return res.status(400).json({ error: 'empty body' });

    // COST GUARD — drop the clip (no Gemini call) unless we're in a session and
    // enough time has passed.
    if (!isActive()) return res.json({ skipped: 'no active session' });
    const now = Date.now();
    if (analyzing) return res.json({ skipped: 'busy' });        // one call in flight
    if (now - lastAnalyzeAt < MIN_ANALYZE_MS) return res.json({ skipped: 'throttled' });
    lastAnalyzeAt = now;
    analyzing = true;

    // Reply to the Pi IMMEDIATELY so its record→POST loop isn't blocked on
    // Gemini's latency — that's what stretched clips to ~6s apart. We analyze in
    // the background and update the verdict when it lands.
    res.json({ accepted: true });

    const size = (buf.length / 1024).toFixed(0);
    analyzeClip(buf)
      .then((v) => {
        latestVerdict = v;
        lastClipAt = Date.now();
        inject(v);
        log('vision', `clip ${size}KB -> person:${v.person} phone:${v.phone} conf:${v.conf ?? '—'}`);
      })
      .catch((e) => log('vision', `clip analysis failed: ${e.message}`))
      .finally(() => { analyzing = false; });
  });

  // The Pi's curl can drop mid-upload (its -m timeout, or the loop restarting a
  // POST). raw-body then throws 'request aborted' — swallow it quietly instead
  // of dumping a stack trace; one lost clip is harmless.
  app.use((err, req, res, next) => {
    if (err && (err.type === 'request.aborted' || err.code === 'ECONNABORTED')) {
      log('vision', 'clip upload aborted by client (ignored)');
      if (!res.headersSent) res.status(400).end();
      return;
    }
    next(err);
  });

  log('vision', `qnx-gemini frame server ready: POST /frame (model ${GEMINI_MODEL})`);
}
