#!/usr/bin/env python3
"""detect.py -- the 3 PM kill-switch. Runs on the DEMO LAPTOP, not the Pi.

Uses the laptop webcam + MediaPipe's ObjectDetector (efficientdet_lite0, a
COCO model that knows both "person" and "cell phone") and sends the exact
same Contract-1 JSON the QNX Pi would send (docs/CONTRACTS.md), over UDP to
the backend on localhost:5005, ~5x per second, with source "mediapipe".

The backend cannot tell the difference -- that is the whole point.

Also opens a preview window with labeled boxes (looks great on the projector).
Press q in the window to quit.

Setup (see README.md): venv + pip install -r requirements.txt, then download
the model file (this script prints the exact curl command if it's missing).

Run:
    python3 detect.py                       # defaults: camera 0 -> localhost:5005
    python3 detect.py --camera 1 --threshold 0.3 --host 192.168.1.42
"""
import argparse
import json
import os
import socket
import sys
import time

MODEL_URL = (
    "https://storage.googleapis.com/mediapipe-models/object_detector/"
    "efficientdet_lite0/int8/latest/efficientdet_lite0.tflite"
)

# COCO class names this model uses -- these are exact, no guessing needed.
PERSON_LABEL = "person"
PHONE_LABEL = "cell phone"

SEND_INTERVAL_S = 0.2  # ~5 Hz (contract requires >= 2/s)


def parse_args():
    parser = argparse.ArgumentParser(
        description="MELLOW MediaPipe fallback: webcam -> Contract-1 UDP JSON.",
        formatter_class=argparse.ArgumentDefaultsHelpFormatter,
    )
    parser.add_argument("--model", default="./efficientdet_lite0.tflite",
                        help="path to the efficientdet_lite0 .tflite model")
    parser.add_argument("--camera", type=int, default=0,
                        help="webcam index (try 1 if 0 shows the wrong camera)")
    parser.add_argument("--threshold", type=float, default=0.4,
                        help="min detection confidence (lower = more sensitive)")
    parser.add_argument("--host", default="127.0.0.1",
                        help="where the MELLOW backend is listening")
    parser.add_argument("--port", type=int, default=5005,
                        help="backend UDP port (per contract)")
    return parser.parse_args()


def die_missing_model(path):
    print("=" * 72, file=sys.stderr)
    print("MODEL FILE MISSING: %s" % path, file=sys.stderr)
    print("Download it (one time, ~4 MB) with exactly this command:", file=sys.stderr)
    print("", file=sys.stderr)
    print("  curl -L -o %s \\" % path, file=sys.stderr)
    print("    %s" % MODEL_URL, file=sys.stderr)
    print("", file=sys.stderr)
    print("then re-run detect.py.", file=sys.stderr)
    print("=" * 72, file=sys.stderr)
    sys.exit(1)


def main():
    args = parse_args()

    if not os.path.exists(args.model):
        die_missing_model(args.model)

    # Imports are here (after the model check) so the missing-model message
    # appears instantly instead of after mediapipe's slow import.
    import cv2
    import mediapipe as mp
    from mediapipe.tasks import python as mp_tasks
    from mediapipe.tasks.python import vision

    detector = vision.ObjectDetector.create_from_options(
        vision.ObjectDetectorOptions(
            base_options=mp_tasks.BaseOptions(model_asset_path=args.model),
            running_mode=vision.RunningMode.IMAGE,
            score_threshold=args.threshold,
            max_results=10,
        )
    )

    cap = cv2.VideoCapture(args.camera)
    if not cap.isOpened():
        print("FATAL: cannot open camera index %d. On macOS: grant camera "
              "permission to your terminal (System Settings -> Privacy -> "
              "Camera), or try --camera 1." % args.camera, file=sys.stderr)
        sys.exit(1)

    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    last_send = 0.0

    print("[mediapipe] webcam %d -> udp://%s:%d as source \"mediapipe\""
          % (args.camera, args.host, args.port))
    print("[mediapipe] press q in the preview window to quit")

    while True:
        ok, frame = cap.read()
        if not ok:
            print("FATAL: camera stopped delivering frames.", file=sys.stderr)
            sys.exit(1)

        # MediaPipe wants RGB; OpenCV gives BGR.
        rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
        result = detector.detect(mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb))

        person = False
        phone = False
        best_conf = 0.0

        for det in result.detections:
            cat = det.categories[0]
            label = cat.category_name
            score = cat.score
            if label == PERSON_LABEL:
                person = True
            elif label == PHONE_LABEL:
                phone = True
            else:
                continue  # we only care about person + phone
            best_conf = max(best_conf, score)

            # Draw a labeled box: green for person, red for phone.
            box = det.bounding_box
            color = (0, 200, 0) if label == PERSON_LABEL else (0, 0, 255)
            x, y = box.origin_x, box.origin_y
            cv2.rectangle(frame, (x, y), (x + box.width, y + box.height), color, 2)
            cv2.putText(frame, "%s %.2f" % (label, score), (x, max(20, y - 8)),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.7, color, 2)

        # Big status banner -- readable from the back of the room.
        banner = "person: %s   phone: %s" % ("YES" if person else "no",
                                             "YES" if phone else "no")
        cv2.putText(frame, banner, (10, 30),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.9, (255, 255, 255), 2)

        # Send Contract-1 JSON at ~5 Hz (not every frame -- webcams run 30 fps).
        now = time.monotonic()
        if now - last_send >= SEND_INTERVAL_S:
            last_send = now
            packet = {
                "person": person,
                "phone": phone,
                "conf": round(best_conf, 3),
                "source": "mediapipe",
                "ts": int(time.time() * 1000),
            }
            sock.sendto(json.dumps(packet).encode("utf-8"), (args.host, args.port))

        cv2.imshow("MELLOW fallback (mediapipe) - press q to quit", frame)
        if cv2.waitKey(1) & 0xFF == ord("q"):
            break

    cap.release()
    cv2.destroyAllWindows()


if __name__ == "__main__":
    main()
