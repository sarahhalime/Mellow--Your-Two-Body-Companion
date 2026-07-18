// POST /api/tts {text} -> mp3 stream via ElevenLabs, or 204 when keyless
// (frontend then falls back to the browser's speechSynthesis).
import { Readable } from 'node:stream';
import { ELEVENLABS_API_KEY, ELEVENLABS_VOICE_ID, ELEVENLABS_MODEL_ID } from './config.js';
import { log } from './log.js';

export async function ttsHandler(req, res) {
  const text = String(req.body?.text || '').trim();
  if (!text) return res.status(400).json({ error: 'missing "text"' });

  if (!ELEVENLABS_API_KEY) {
    return res.status(204).end(); // no key: explicit signal, frontend speaks locally
  }

  try {
    const upstream = await fetch(
      `https://api.elevenlabs.io/v1/text-to-speech/${ELEVENLABS_VOICE_ID}`,
      {
        method: 'POST',
        headers: {
          'xi-api-key': ELEVENLABS_API_KEY,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ text, model_id: ELEVENLABS_MODEL_ID }),
      }
    );
    if (!upstream.ok) {
      const detail = (await upstream.text()).slice(0, 500);
      log('tts', `ElevenLabs ${upstream.status}: ${detail}`);
      return res.status(502).type('text/plain').send(`ElevenLabs error ${upstream.status}: ${detail}`);
    }
    res.set('Content-Type', 'audio/mpeg');
    Readable.fromWeb(upstream.body).pipe(res);
  } catch (err) {
    log('tts', `request failed: ${err.message}`);
    res.status(502).type('text/plain').send(`TTS upstream error: ${err.message}`);
  }
}
