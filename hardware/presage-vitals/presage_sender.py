#!/usr/bin/env python3
"""presage_sender.py -- real contactless vitals, from the same laptop webcam
hardware/fallback-mediapipe/detect.py already knows how to open.

Records back-to-back rolling clips from the webcam, sends each clip straight
to the Presage Physiology API's REST endpoints, and POSTs the parsed pulse
rate / breathing rate / HRV to the MELLOW backend as soon as a result comes
back (CONTRACTS.md Contract 4):

    POST http://localhost:3001/api/vitals/presage
    {"bpm": 72, "rr": 14, "hrv": 45.2}

This talks to Presage directly with `requests` (upload-url -> S3 multipart
PUT -> complete -> poll retrieve-data) rather than the `presage_technologies`
pip package: as of this writing that package's queue_processing_* methods
call a stale /v1/upload-url path that 403s (AWS API Gateway "no matching
route"), and its newer versions (1.2.0+) pull in a `presage-physiology-
preprocessing` dependency pinned to mediapipe==0.9.1.0, which has no Python
3.12 wheel and, even when it does resolve, imports a mediapipe API that no
longer exists in current mediapipe. The endpoints below (v2/upload-url,
v2/complete, retrieve-data) were confirmed working directly against the live
API. If Presage ships a fixed client later, swapping it back in is a
contained change -- everything downstream of get_reading() doesn't care.

This is intentionally NOT a 1Hz stream -- Presage processes a clip, not a
frame, so expect one real reading roughly every --clip-seconds, plus however
long that clip takes to process. Live testing against the real API showed
that can be tens of seconds to a few minutes, not a fixed turnaround --
`--result-timeout` defaults generously (300s) to match. `backend/src/
vitals.js` holds the last known bpm between readings and marks vitals as
"stale" if none arrive for PRESAGE_STALE_MS -- same honesty rule as every
other sensor in this project.

Each finished clip is handed to a single background worker (upload -> poll ->
post -> delete) via a bounded queue, so the NEXT clip starts recording
immediately -- no camera gap while we wait on the network. The queue holds
only one pending clip: if the worker is still busy with the previous one
when a new clip finishes, the new clip is dropped (logged, not queued
forever) rather than piling up concurrent uploads that starve each other on
a slow connection.

Setup (see README.md): venv + pip install -r requirements.txt, put your key in
the root .env as PRESAGE_API_KEY (free key: physiology.presagetech.com), then:

    python3 presage_sender.py                        # camera 0 -> localhost:3001
    python3 presage_sender.py --camera 1 --host 192.168.1.42
"""
import argparse
import os
import queue
import sys
import tempfile
import threading
import time
from pathlib import Path

# .env lives at the REPO ROOT (same convention as backend/src/config.js).
try:
    from dotenv import load_dotenv
    load_dotenv(Path(__file__).resolve().parents[2] / '.env')
except ImportError:
    pass  # python-dotenv not installed -- fine if PRESAGE_API_KEY is already exported

WINDOW_NAME = "MELLOW presage vitals (press q to quit)"
API_BASE = "https://api.physiology.presagetech.com"
UPLOAD_CHUNK = 5 * 1024 * 1024  # Presage's S3 multipart part size


def parse_args():
    parser = argparse.ArgumentParser(
        description="MELLOW Presage sender: webcam -> Presage Physiology API -> Contract-4 HTTP POST.",
        formatter_class=argparse.ArgumentDefaultsHelpFormatter,
    )
    parser.add_argument("--camera", type=int, default=0,
                        help="webcam index (try 1 if 0 shows the wrong camera)")
    parser.add_argument("--host", default="127.0.0.1",
                        help="where the MELLOW backend is listening")
    parser.add_argument("--port", type=int, default=3001,
                        help="backend HTTP port (per CONTRACTS.md)")
    parser.add_argument("--clip-seconds", type=float, default=15.0,
                        help="length of each rolling clip sent to Presage")
    parser.add_argument("--poll-interval", type=float, default=5.0,
                        help="seconds between retrieve-data polls")
    parser.add_argument("--result-timeout", type=float, default=300.0,
                        help="give up on one clip's result after this long "
                             "(live testing showed processing can take several minutes, not seconds)")
    parser.add_argument("--api-key", default=None,
                        help="Presage API key (default: PRESAGE_API_KEY from the root .env)")
    parser.add_argument("--no-preview", action="store_true",
                        help="skip the cv2 preview window (headless)")
    return parser.parse_args()


def die_missing_key():
    print("=" * 72, file=sys.stderr)
    print("PRESAGE_API_KEY is not set.", file=sys.stderr)
    print("Add it to the root .env (see .env.example), e.g.:", file=sys.stderr)
    print("", file=sys.stderr)
    print("  PRESAGE_API_KEY=your-key-here", file=sys.stderr)
    print("", file=sys.stderr)
    print("Free key: https://physiology.presagetech.com/", file=sys.stderr)
    print("=" * 72, file=sys.stderr)
    sys.exit(1)


def latest_metric_value(value):
    """Presage per-metric results are typically {timestamp: reading, ...} --
    take the most recent sample. A few metrics may already be a bare number."""
    if isinstance(value, dict) and value:
        try:
            last_key = max(value.keys(), key=float)
        except (TypeError, ValueError):
            last_key = list(value.keys())[-1]
        return value[last_key]
    if isinstance(value, (int, float)):
        return float(value)
    return None


def upload_and_queue(path, api_key):
    """Upload a clip and kick off processing. Returns the Presage video id."""
    import requests

    headers = {"x-api-key": api_key}
    file_size = os.path.getsize(path)

    r = requests.post(f"{API_BASE}/v2/upload-url", headers=headers,
                       json={"file_size": file_size}, timeout=15)
    r.raise_for_status()
    data = r.json()
    video_id, upload_id, urls = data["id"], data["upload_id"], data["urls"]

    parts = []
    with open(path, "rb") as f:
        for num, url in enumerate(urls, start=1):
            chunk = f.read(UPLOAD_CHUNK)
            # Generous timeout: a TLS-intercepting antivirus/proxy (common on
            # managed laptops) can add real latency to a multi-MB PUT.
            put_res = requests.put(url, data=chunk, timeout=120)
            put_res.raise_for_status()
            parts.append({"ETag": put_res.headers["ETag"], "PartNumber": num})

    complete_res = requests.post(
        f"{API_BASE}/v2/complete", headers=headers,
        json={"id": video_id, "upload_id": upload_id, "parts": parts}, timeout=30,
    )
    complete_res.raise_for_status()
    return video_id


def retrieve_result(video_id, api_key, poll_interval, timeout_s):
    """Poll retrieve-data: 201 = still processing, 200 = done (JSON body)."""
    import requests

    headers = {"x-api-key": api_key}
    deadline = time.monotonic() + timeout_s
    while time.monotonic() < deadline:
        try:
            r = requests.post(f"{API_BASE}/retrieve-data", headers=headers,
                               json={"id": video_id}, timeout=30)
        except requests.RequestException as exc:
            print(f"[presage] retrieve-data network error (retrying): {exc}", file=sys.stderr)
            time.sleep(poll_interval)
            continue
        if r.status_code == 200:
            try:
                return r.json()
            except ValueError:
                print(f"[presage] retrieve-data 200 but not JSON: {r.text[:200]}", file=sys.stderr)
                return None
        if r.status_code == 201:
            time.sleep(poll_interval)
            continue
        print(f"[presage] retrieve-data error {r.status_code}: {r.text[:200]}", file=sys.stderr)
        return None
    return None


def worker_loop(clip_queue, api_key, args):
    """Single background worker: pulls one clip at a time off the queue so
    uploads never run concurrently against a possibly-slow connection."""
    while True:
        path = clip_queue.get()
        if path is None:  # shutdown sentinel
            return
        process_clip(path, api_key, args)


def process_clip(path, api_key, args):
    """Upload -> poll -> POST -> cleanup for one clip, on the worker thread.
    Never raises -- a bad clip or a down backend must not take out the sender."""
    try:
        import requests
        try:
            video_id = upload_and_queue(path, api_key)
        except requests.RequestException as exc:
            print(f"[presage] upload failed: {exc}", file=sys.stderr)
            return

        result = retrieve_result(video_id, api_key, args.poll_interval, args.result_timeout)
        if not result:
            print(f"[presage] {os.path.basename(path)}: no result within "
                  f"{args.result_timeout:.0f}s, skipping (try --result-timeout higher, "
                  f"or check lighting/framing)", file=sys.stderr)
            return

        bpm = latest_metric_value(result.get("hr"))
        rr = latest_metric_value(result.get("rr"))
        hrv = latest_metric_value(result.get("hrv"))
        if bpm is None:
            print(f"[presage] {os.path.basename(path)}: no usable hr in result "
                  f"(raw keys: {list(result.keys())}), skipping post", file=sys.stderr)
            return

        payload = {"bpm": bpm}
        if rr is not None:
            payload["rr"] = rr
        if hrv is not None:
            payload["hrv"] = hrv

        try:
            requests.post(
                f"http://{args.host}:{args.port}/api/vitals/presage",
                json=payload, timeout=5,
            )
            parts = [f"bpm={bpm:.1f}"]
            if rr is not None:
                parts.append(f"rr={rr:.1f}")
            if hrv is not None:
                parts.append(f"hrv={hrv:.1f}")
            print(f"[presage] posted {' '.join(parts)}")
        except requests.RequestException as exc:
            print(f"[presage] backend POST failed (is `npm run dev` running?): {exc}", file=sys.stderr)
    except Exception as exc:  # noqa: BLE001
        print(f"[presage] clip processing failed: {exc}", file=sys.stderr)
    finally:
        try:
            os.remove(path)
        except OSError:
            pass


def main():
    args = parse_args()

    api_key = args.api_key or os.environ.get("PRESAGE_API_KEY", "")
    if not api_key:
        die_missing_key()

    import cv2

    cap = cv2.VideoCapture(args.camera)
    if not cap.isOpened():
        print("FATAL: cannot open camera index %d. On macOS: grant camera "
              "permission to your terminal (System Settings -> Privacy -> "
              "Camera), or try --camera 1." % args.camera, file=sys.stderr)
        sys.exit(1)

    fps = cap.get(cv2.CAP_PROP_FPS) or 30
    if fps <= 1:
        fps = 30
    frame_w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH)) or 640
    frame_h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT)) or 480
    fourcc = cv2.VideoWriter_fourcc(*"mp4v")

    # Some backends (Windows MSMF in particular) hand back black/garbage
    # frames for the first few reads right after opening -- a clip that
    # starts recording immediately can be mostly-black and never get a
    # usable Presage result. Warm up before we start recording anything.
    for _ in range(25):
        cap.read()

    print(f"[presage] webcam {args.camera} -> POST http://{args.host}:{args.port}/api/vitals/presage "
          f"every ~{args.clip_seconds:.0f}s clip + processing time")
    if not args.no_preview:
        print("[presage] press q in the preview window to quit")

    clip_queue = queue.Queue(maxsize=1)
    worker = threading.Thread(target=worker_loop, args=(clip_queue, api_key, args), daemon=True)
    worker.start()

    clip_num = 0
    try:
        while True:
            clip_num += 1
            tmp_path = os.path.join(
                tempfile.gettempdir(), f"mellow_presage_clip_{os.getpid()}_{clip_num}.mp4",
            )
            writer = cv2.VideoWriter(tmp_path, fourcc, fps, (frame_w, frame_h))
            clip_start = time.monotonic()
            frame_count = 0

            while time.monotonic() - clip_start < args.clip_seconds:
                ok, frame = cap.read()
                if not ok:
                    print("FATAL: camera stopped delivering frames.", file=sys.stderr)
                    sys.exit(1)
                writer.write(frame)
                frame_count += 1

                if not args.no_preview:
                    remaining = max(0.0, args.clip_seconds - (time.monotonic() - clip_start))
                    cv2.putText(frame, f"recording clip {clip_num} -- {remaining:0.1f}s left",
                                (10, 30), cv2.FONT_HERSHEY_SIMPLEX, 0.8, (255, 255, 255), 2)
                    cv2.putText(frame, "hold still, good lighting, face + chest in frame",
                                (10, 60), cv2.FONT_HERSHEY_SIMPLEX, 0.6, (200, 200, 200), 1)
                    cv2.imshow(WINDOW_NAME, frame)
                    if cv2.waitKey(1) & 0xFF == ord("q"):
                        raise KeyboardInterrupt

            writer.release()

            if frame_count < int(fps * 2):
                # Camera hiccup produced a near-empty clip -- not worth uploading.
                os.remove(tmp_path)
                continue

            try:
                clip_queue.put_nowait(tmp_path)
            except queue.Full:
                # Worker is still busy with the previous clip -- drop this one
                # rather than piling up concurrent uploads on a slow connection.
                print(f"[presage] still processing the previous clip, dropping {os.path.basename(tmp_path)}", file=sys.stderr)
                os.remove(tmp_path)
    except KeyboardInterrupt:
        pass
    finally:
        cap.release()
        if not args.no_preview:
            cv2.destroyAllWindows()


if __name__ == "__main__":
    main()
