# sponsor integration seams

Optional modules behind env flags. Nothing here may ever block the core demo —
every one no-ops loudly (logged at startup) until its key/URI is set and the
TODO is filled in. Current live integrations elsewhere: ElevenLabs (voice.js),
Anthropic (reflect.js), Presage slot (vitals.js).

| Module | Env | Status |
|---|---|---|
| `gemini.js` | `GEMINI_API_KEY` (+ optional `GEMINI_MODEL`, default `gemini-flash-latest`) | **LIVE** — first rung of the reflect.js ladder (gemini → anthropic → heuristic) |
| `../chat.js` | `GEMINI_API_KEY` | **LIVE** — fully conversational Mellow with function-calling (`POST /api/chat`); no key → falls back to the one-shot local matcher in `commandIntent.js` |
| `mongo.js` | `MONGODB_URI` | **LIVE** — best-effort Atlas mirror of every session event (db `mellow`, collection `sessions`); JSONL stays source of truth |
| `phoebe.js` | `PHOEBE_API_KEY` | stub — fire end-of-session summaries to a productivity agent |

To wire one in: implement the marked TODO, then connect it at the single call
site noted at the top of each file. Keep the JSONL/local path as the fallback.
