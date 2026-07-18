# sponsor integration seams

Optional modules behind env flags. Nothing here may ever block the core demo —
every one no-ops loudly (logged at startup) until its key/URI is set and the
TODO is filled in. Current live integrations elsewhere: ElevenLabs (voice.js),
Anthropic (reflect.js), Presage slot (vitals.js).

| Module | Env | What it will do |
|---|---|---|
| `gemini.js` | `GEMINI_API_KEY` | alternative reflection/roast + sentiment engine (drop into reflect.js) |
| `mongo.js` | `MONGODB_URI` | mirror session JSONL events to Atlas (sessions, vitals timeline, streaks) |
| `phoebe.js` | `PHOEBE_API_KEY` | fire end-of-session summaries to a productivity agent |

To wire one in: implement the marked TODO, then connect it at the single call
site noted at the top of each file. Keep the JSONL/local path as the fallback.
