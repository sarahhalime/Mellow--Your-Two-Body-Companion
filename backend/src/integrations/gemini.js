// Gemini reflection engine — live when GEMINI_API_KEY is set.
// Called from reflect.js; same {text, sentiment, provider} shape as the others.
import { GEMINI_API_KEY, GEMINI_MODEL } from '../config.js';

export const enabled = Boolean(GEMINI_API_KEY);

export async function reflectWithGemini(text) {
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${GEMINI_API_KEY}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              {
                text:
                  'You are Mellow, a gentle desk creature that guards focus. The user just ' +
                  'wrote this end-of-session memo:\n\n"' + text + '"\n\n' +
                  'Reply with STRICT JSON only, no code fences, exactly:\n' +
                  '{"reflection": "<2 warm supportive sentences>", "sentiment": <number between -1 and 1>}',
              },
            ],
          },
        ],
        generationConfig: {
          responseMimeType: 'application/json',
          maxOutputTokens: 500,
          // flash-latest is a thinking model; without this it can spend the whole
          // token budget thinking and return zero parts (finishReason MAX_TOKENS)
          thinkingConfig: { thinkingBudget: 0 },
        },
      }),
    }
  );
  if (!res.ok) {
    throw new Error(`Gemini API ${res.status}: ${(await res.text()).slice(0, 200)}`);
  }
  const data = await res.json();
  let raw = data?.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
  raw = raw.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    // flash-latest in JSON mode sometimes emits the object duplicated and/or
    // unterminated — salvage the two fields instead of trusting the framing
    const r = raw.match(/"reflection"\s*:\s*"([^"]+)"/);
    const s = raw.match(/"sentiment"\s*:\s*(-?\d+(?:\.\d+)?)/);
    if (!r) throw new Error('unparseable model output');
    parsed = { reflection: r[1], sentiment: s ? Number(s[1]) : 0 };
  }
  if (typeof parsed.reflection !== 'string') throw new Error('missing "reflection" in model output');
  const sentiment = Math.max(-1, Math.min(1, Number(parsed.sentiment) || 0));
  return { text: parsed.reflection, sentiment, provider: 'gemini' };
}
