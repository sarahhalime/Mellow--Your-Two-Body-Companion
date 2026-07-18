// Memo reflections: warm 2-sentence response + sentiment in [-1, 1].
// Provider ladder: Gemini -> Anthropic -> keyless heuristic (any API error
// falls through to the next rung, loudly logged).
import { ANTHROPIC_API_KEY, ANTHROPIC_MODEL } from './config.js';
import { enabled as geminiEnabled, reflectWithGemini } from './integrations/gemini.js';
import { log } from './log.js';

const POSITIVE_WORDS = [
  'good', 'great', 'happy', 'calm', 'focused', 'proud', 'love', 'win', 'done',
  'finished', 'progress', 'better', 'nice', 'excited', 'grateful', 'relaxed', 'productive',
];
const NEGATIVE_WORDS = [
  'bad', 'sad', 'tired', 'stress', 'stressed', 'anxious', 'angry', 'stuck',
  'fail', 'failed', 'hate', 'worried', 'overwhelmed', 'frustrated', 'distracted', 'exhausted',
];

function heuristic(text) {
  const words = text.toLowerCase().match(/[a-z']+/g) || [];
  let score = 0;
  for (const w of words) {
    if (POSITIVE_WORDS.includes(w)) score += 1;
    if (NEGATIVE_WORDS.includes(w)) score -= 1;
  }
  const sentiment = Math.max(-1, Math.min(1, score / Math.max(3, Math.abs(score))));
  let reflection;
  if (sentiment > 0.1) {
    reflection = 'It sounds like things are going well — hold on to that feeling. Taking a moment to notice it, like you just did, is how good days compound.';
  } else if (sentiment < -0.1) {
    reflection = 'That sounds heavy, and it makes sense you needed to put it into words. Be gentle with yourself — one steady breath at a time is enough.';
  } else {
    reflection = 'Thanks for checking in with yourself — that small pause matters more than it feels. Whatever comes next, you get to meet it one step at a time.';
  }
  return { text: reflection, sentiment, provider: 'heuristic' };
}

async function anthropicReflect(text) {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': ANTHROPIC_API_KEY,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: ANTHROPIC_MODEL,
      max_tokens: 300,
      messages: [{
        role: 'user',
        content:
          'You are Mellow, a gentle desk creature that guards focus. The user just ' +
          'wrote this end-of-session memo:\n\n"' + text + '"\n\n' +
          'Reply with STRICT JSON only, no code fences, no extra text, exactly:\n' +
          '{"reflection": "<2 warm supportive sentences>", "sentiment": <number between -1 and 1>}',
      }],
    }),
  });
  if (!res.ok) {
    throw new Error(`Anthropic API ${res.status}: ${(await res.text()).slice(0, 200)}`);
  }
  const data = await res.json();
  let raw = data?.content?.find((b) => b.type === 'text')?.text ?? '';
  raw = raw.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  const parsed = JSON.parse(raw); // defensive: throws -> heuristic fallback
  if (typeof parsed.reflection !== 'string') throw new Error('missing "reflection" in model output');
  const sentiment = Math.max(-1, Math.min(1, Number(parsed.sentiment) || 0));
  return { text: parsed.reflection, sentiment, provider: 'anthropic' };
}

/** reflect("memo text") -> { text, sentiment, provider } — never throws. */
export async function reflect(text) {
  const memo = String(text || '').slice(0, 2000);
  if (geminiEnabled) {
    try {
      return await reflectWithGemini(memo);
    } catch (err) {
      log('reflect', `Gemini failed (${err.message}) — trying next provider`);
    }
  }
  if (ANTHROPIC_API_KEY) {
    try {
      return await anthropicReflect(memo);
    } catch (err) {
      log('reflect', `Anthropic failed (${err.message}) — falling back to heuristic`);
    }
  }
  return heuristic(memo);
}
