// TODO(sponsor): Gemini reflection/roast engine.
// Call site when implemented: reflect.js → add a provider branch beside the
// Anthropic one (same {text, sentiment, provider} return shape).
import { log } from '../log.js';

export const enabled = Boolean(process.env.GEMINI_API_KEY);

export async function reflectWithGemini(_text) {
  // Implement with the Generative Language API (models/gemini-*, generateContent),
  // asking for strict JSON {"reflection": "...", "sentiment": -1..1}.
  throw new Error('gemini integration not implemented yet (see integrations/README.md)');
}

if (!enabled) log('gemini', 'no GEMINI_API_KEY — seam dormant (expected)');
