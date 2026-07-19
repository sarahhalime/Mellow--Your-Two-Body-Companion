# MELLOW — Sponsor Playbook

What to redeem, what to read, what to skip — decided once so nobody re-litigates it at 2 AM.

> **This repo is PUBLIC. Never commit a promo/coupon code here.** Every code below lives in the event Discord — go get it there.

## USING

### Presage — Mellow's actual heartbeat (Best Use of Presage track)
- **Why:** the LED heartbeat and the dashboard's bpm/breathing/HRV are Mellow's
  entire emotional core — this is not a bolted-on feature, it's what makes
  "calms you back down with its own heartbeat" literally true instead of a
  simulation.
- **Do:** free key at <https://physiology.presagetech.com/>, put it in `.env`
  as `PRESAGE_API_KEY`, set `VITALS_PROVIDER=presage`, then run
  `hardware/presage-vitals/presage_sender.py` alongside `npm run dev`. See
  that folder's README for the full setup.
- **How it's wired:** laptop webcam → rolling clips → Presage Physiology API
  (`presage_technologies` REST client, `hr`/`rr`/`hrv` metrics) →
  `POST /api/vitals/presage` → `backend/src/vitals.js` → state machine → Pico
  heartbeat + dashboard cards. Full contract: `docs/CONTRACTS.md` Contract 4.
- **Owner:** lane B.

### ElevenLabs — the voice of the breathing coach
- **Why:** the "breathe with me" coach speaks with an ElevenLabs voice; keyless fallback is the browser's `speechSynthesis` (works, but flat).
- **Do:** redeem the free credits via the **ElevenLabs Discord `#coupon-codes` redemption flow** (code is in the event Discord). Put the key in `.env` as `ELEVENLABS_API_KEY` (see `.env.example`). Optional `ELEVENLABS_VOICE_ID` picks the voice.
- **Owner:** lane C.

### QNX — the sensing brain (and a prize track)
- **Why:** person + phone detection runs on the QNX Raspberry Pi 5, at the edge.
- **Do:** read **<https://devblog.qnx.com/ht6/> BEFORE touching the Pi** — the camera setup steps are there. Then follow `docs/HARDWARE_GUIDE.md` section 5, mentor-led.
- **Prize eligibility = edge detection running on the Pi.** Even person-only detection counts; don't burn hours forcing phone-class detection onto it (see the reality check in the hardware guide).
- **Owner:** lane A1.

## OPTIONAL (grab if free, use if needed)

### Backboard — hosted LLM credits
- [backboard.io/hackathons](https://backboard.io/hackathons). If we want hosted reflections without an Anthropic key, this is the route. Our keyless heuristic fallback already works, so this is a nice-to-have.

### Warp — terminal
- Free month; code in the event Discord. Quality-of-life only.

### Qualcomm Arduino Uno Q — backup brain
- Only matters **if the Pico dies**. The workshop checklist PDF is in the Discord. Don't open the box otherwise.

## NOT USING (and why, honestly)

- **Base44** — no-code app builder; we're building custom (the app *is* the project).
- **Stay22** — hotel/booking API; no desk creature needs a hotel.
- **Freesolo Flash** — model post-training; a separate track and a big time sink we can't afford.
- **Unifold** — the SDK doesn't fit what we're building.
- **MLH categories** — not building for them, **but opt in on Devpost anyway**: it's free prize eligibility. <https://mlh.link/hackthe6ix>
