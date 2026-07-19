// All tunables in one place. Thresholds come from docs/CONTRACTS.md — if you
// change one here, update CONTRACTS.md (and every other side) in the same commit.
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

// .env lives at the REPO ROOT, not in backend/.
const here = dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: resolve(here, '../../.env') });

// ---- ports ----
export const PORT = Number(process.env.PORT) || 3001;
export const UDP_PORT = Number(process.env.UDP_PORT) || 5005;

// ---- state machine thresholds (CONTRACTS.md "State machine" section) ----
export const TICK_MS = 100;             // state machine tick interval
export const PEEK_MS = 800;             // phone visible < 0.8s  -> PEEK
export const STARE_MS = 2000;           // phone visible 0.8-2s  -> STARE, beyond -> RAMPAGE
export const RAMPAGE_MIN_MS = 2000;     // rampage lasts at least 2s (so it can drop soon after phone-down)
export const STRESS_BPM = 85;           // in HEARTBEAT, bpm >= this...
export const STRESS_HOLD_MS = 3000;     // ...held this long -> "breathe with me" prompt
export const CALM_BPM = 75;             // in BREATHE, bpm < this -> back to MEDITATE
export const SENSOR_STALE_MS = 3000;    // no sensor packet for 3s -> sensor offline, state freezes
// Presage face-presence ("did you leave the desk") -- the frontend's
// SmartSpectra hook already debounces kNoFaceFound over ~4s before it ever
// sends {type:'presence', state:'away'}, so this is just a short backend-side
// confirm (absorbs WS message reordering), not a second full wait.
export const AWAY_RAMPAGE_MS = 1000;
// HEARTBEAT recovery never sticks longer than this — even if real HR stays high
// or goes unread — before easing back to MEDITATE.
export const HEARTBEAT_MAX_MS = 30000;
// Breathing always runs at least this long (≈2 cycles) before auto-ending on a
// calm bpm — so pressing Breathe while already calm still does the exercise.
// Unused since breathing stopped auto-ending — kept only if that ever returns.
export const MIN_BREATHE_MS = 16000;

// ---- hardware ----
export const MOCK_PICO = !!process.env.MOCK_PICO;
export const PICO_PORT = process.env.PICO_PORT || '';

// ---- vitals ----
export const VITALS_PROVIDER = process.env.VITALS_PROVIDER || 'mock'; // mock | manual | presage
export const PRESAGE_API_KEY = process.env.PRESAGE_API_KEY || '';
// hardware/presage-vitals/ posts a reading once per clip, but processing a
// clip through the Presage API can genuinely take a few minutes (confirmed
// live, not just cold-start) -- no reading within this window -> vitals
// pill shows "presage (stale)". Kept generous so a normal gap between
// readings doesn't flap the UI between online/stale.
export const PRESAGE_STALE_MS = 6 * 60 * 1000;

// ---- voice (ElevenLabs TTS) ----
export const ELEVENLABS_API_KEY = process.env.ELEVENLABS_API_KEY || '';
export const ELEVENLABS_VOICE_ID = process.env.ELEVENLABS_VOICE_ID || '21m00Tcm4TlvDq8ikWAM'; // calm stock voice ("Rachel")
export const ELEVENLABS_MODEL_ID = process.env.ELEVENLABS_MODEL_ID || 'eleven_turbo_v2_5';

// ---- reflections (Anthropic) ----
export const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY || '';
export const ANTHROPIC_MODEL = process.env.ANTHROPIC_MODEL || 'claude-haiku-4-5-20251001';

// ---- sponsor integrations (all optional; dormant without keys) ----
export const GEMINI_API_KEY = process.env.GEMINI_API_KEY || '';
// 'latest' alias stays valid as Google rotates models (avoids 404s when a
// pinned id is retired). 'lite' has far higher free-tier limits than plain
// flash — important for the ~1 clip/few-seconds vision polling, which otherwise
// hits 429 quota errors fast. Override with GEMINI_MODEL in .env if needed.
export const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-flash-lite-latest';
// Vision (QNX clip → phone detection) needs a STRONGER model than the cheap text
// tasks — 'lite' misses a small phone in a short low-res clip and returns false.
// Full flash resolves it far better; the clip polling is throttled/session-gated
// so the extra cost is bounded. Override with GEMINI_VISION_MODEL in .env.
export const GEMINI_VISION_MODEL = process.env.GEMINI_VISION_MODEL || 'gemini-flash-latest';
export const MONGODB_URI = process.env.MONGODB_URI || '';

// ---- auth (backend JWT verification, see auth.js) ----
export const AUTH0_DOMAIN = process.env.AUTH0_DOMAIN || '';
export const AUTH0_AUDIENCE = process.env.AUTH0_AUDIENCE || '';
