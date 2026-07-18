# MELLOW fallback detector — MediaPipe on the demo laptop

**This is the kill-switch.** If it's **3 PM Saturday** and the QNX Pi is not
printing detections on the laptop, flip here. It uses the laptop's own webcam
and sends the exact same Contract-1 JSON the QNX Pi would send —
**the backend cannot tell the difference.** We lose only the QNX prize, never
the demo.

## Setup (one time, ~5 minutes, needs internet — do it BEFORE Saturday)

From this folder (`hardware/fallback-mediapipe/`):

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

> If `pip install` fails to find mediapipe, your `python3` is probably too new.
> Make the venv with an explicit version: `python3.12 -m venv .venv`
> (or `python3.11`).

Download the detection model (~4 MB, one time):

```bash
curl -L -o efficientdet_lite0.tflite \
  https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/int8/latest/efficientdet_lite0.tflite
```

(If you forget, `detect.py` refuses to start and prints this exact command.)

## Run

```bash
source .venv/bin/activate     # if not already active
python3 detect.py
```

You get:

- a **preview window** with labeled boxes — green = person, red = cell phone
  (point this at the projector during the demo, it looks great), and
- Contract-1 JSON flowing to the backend on `localhost:5005` at ~5 Hz with
  `"source": "mediapipe"` — the UI's sensor pill will honestly say
  "mediapipe" instead of "qnx".

Press **q** in the window to quit.

Useful flags (`python3 detect.py --help` for all):

| Flag | When |
|---|---|
| `--camera 1` | wrong camera opens (e.g. iPhone Continuity Camera grabbed index 0) |
| `--threshold 0.3` | phone not being detected — lower = more sensitive |
| `--host <ip>` | backend runs on a different machine than the webcam |

## Troubleshooting

- **Black window / "cannot open camera":** macOS camera permission — System
  Settings → Privacy & Security → Camera → allow your terminal app, then
  restart the terminal.
- **Phone not detected:** hold it screen-toward-camera, good lighting, try
  `--threshold 0.3`. The model's label is literally `cell phone`.
- **Backend not reacting:** is the backend running (`npm run dev`)? It listens
  for UDP on port 5005; check its sensor pill turns green.
