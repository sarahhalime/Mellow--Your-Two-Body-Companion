# MELLOW sensing brain — QNX Raspberry Pi 5 (lane A1)

The QNX Pi watches the desk with its camera, runs AI detection on-device, and
this folder's `qnx_sender.py` ships the detections to the demo laptop as
Contract-1 JSON over UDP (see `docs/CONTRACTS.md`).

**Truth up front:** QNX is unfamiliar to almost everyone here. Their docs are
the source of truth and **the mentor table is the strategy, not a fallback.**
Do these steps in order.

## Hard deadlines — set these phone alarms NOW

- **Sat 1 PM checkpoint:** QNX detections printing on the demo laptop.
- **Sat 3 PM kill-switch:** if it's not working, STOP and switch to
  `hardware/fallback-mediapipe/` on the laptop (a known 2-hour path — we only
  lose the QNX prize, not the demo). Set an actual alarm for 3 PM. Right now.

## Step 0 — Read the official event guide FIRST

**https://devblog.qnx.com/ht6/** — the camera setup steps live there and it is
newer than anything in this README. If that page and this README disagree, the
QNX page wins.

## Step 1 — Physical setup

1. Insert their **pre-flashed SD card** into the Pi 5.
2. Connect the **camera ribbon** — blue tab orientation per the kit's diagram.
   Mentors will sanity-check it in 5 seconds; just ask.
3. Power via **USB-C**. It boots QNX. No monitor needed — you'll talk to it
   over the network.

## Step 2 — Get a terminal onto the Pi (mentor table)

Walk to the QNX mentor table and ask these two questions **verbatim**:

> **"What's the intended way to connect to the Pi, and what's the login?"**

> **"Which sample detects people/objects from the camera, and how do I run it?"**

It's typically SSH over the network (or serial). Get the Pi and your laptop on
the **same phone hotspot as the demo laptop** — the venue Wi-Fi is unreliable
and we demo on the hotspot, so rehearse on the hotspot from minute one.

## Step 3 — Run their AI sample

oss.qnx.com has open-source AI modules; the kit is built so a camera +
detection demo runs near-out-of-box. **Goal: a console on the Pi printing
detections** (lines mentioning "person", etc.). Don't optimize anything —
printing detections is the whole milestone.

## Step 4 — Ship detections to the laptop

1. On the **Mac (demo laptop)**, while on the demo hotspot, find its IP:

   ```bash
   ipconfig getifaddr en0
   ```

   (If that prints nothing, try `en1`.) Say it's `192.168.1.42` below.

2. Copy `qnx_sender.py` onto the Pi. If `scp` works from your laptop:

   ```bash
   scp hardware/qnx/qnx_sender.py <user>@<pi-ip>:/tmp/qnx_sender.py
   ```

   If not: in your Pi terminal run `cat > /tmp/qnx_sender.py`, paste the whole
   file, then press **Ctrl-D**. (Ask a mentor if the image has python3:
   `python3 --version`.)

3. **Prove the network path first, before the AI sample is even working:**

   ```bash
   python3 /tmp/qnx_sender.py --test --verbose --host 192.168.1.42
   ```

   On the laptop, the backend's sensor pill should go green and cycle
   person/phone states. If it doesn't: same-hotspot check first (fixes 90% of
   it), then firewall, then mentor table.

4. **The real pipeline** — pipe the AI sample's output into the sender:

   ```bash
   <their-sample-command> | python3 /tmp/qnx_sender.py --host 192.168.1.42
   ```

   Add `--verbose` to watch every packet. If their sample's labels aren't
   literally "person"/"cell phone", override the match words:

   ```bash
   <sample> | python3 /tmp/qnx_sender.py --host 192.168.1.42 \
       --person-words "person,pedestrian" --phone-words "cellphone,mobile"
   ```

   `python3 qnx_sender.py --help` documents everything.

## Phone detection reality check

If their model detects a "cell phone" class — use it. If it only does
person/face, that's **still enough for QNX prize eligibility** (presence
detection at the edge); phone detection then runs on the demo laptop's
MediaPipe alongside it. Two detectors, honest architecture, both real.

## War-story log (fill this in AS YOU GO — it becomes the Devpost "challenges" section, and QNX judges love hearing their stack's war stories)

| Time | What we tried | What happened | Mentor who helped |
|---|---|---|---|
|  |  |  |  |
|  |  |  |  |
|  |  |  |  |

Commands that actually worked (paste them here so Sunday-morning-you can rerun them):

```bash
# ...
```

## Live demo procedure (as of Sat night — the working flow)

The Pi doesn't emit detection labels; it POSTs short desk clips to the backend's
`/frame` endpoint and **Gemini judges phone usage** (backend/src/vision/qnxGemini.js).

1. Put the demo laptop on **Sudrisha's hotspot** (same network as the Pi — its
   demo IP there is `172.20.10.14`).
2. SSH to the Pi: `ssh qnxuser@172.20.10.14` (password: `qnxuser` — the QNX
   image default).
3. On the Pi: `./sender.sh` (posts clips to the laptop's `/frame`).
4. On the laptop: `npm run dev` (and `npm run desk` if you want the overlay).
5. **Start a session** — clips are dropped without an active session (cost
   guard), so the camera only "sees" once you're in a focus session.

If the laptop's hotspot IP changes, update the target inside the Pi's
`sender.sh` (`ipconfig getifaddr en0` on the Mac tells you the new one).
