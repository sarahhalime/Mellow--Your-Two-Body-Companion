#!/usr/bin/env python3
"""qnx_sender.py -- bridges the QNX AI sample's console output to MELLOW.

Runs ON the QNX Pi. Python 3.8-compatible, standard library ONLY (we don't
know what the QNX image ships, so we assume the bare minimum).

HOW IT WORKS
  You pipe the QNX AI detection sample's output into this script:

      <their-detection-sample> | python3 qnx_sender.py --host <laptop-ip>

  Every line the sample prints is scanned (case-insensitive substring match)
  for person-ish words ("person", "face", "human") and phone-ish words
  ("cell phone", "phone", "mobile"). We do NOT know their sample's exact
  labels, so both lists are overridable with --person-words / --phone-words.

  A detection seen within the last 1.0 s counts as "present" (their sample
  may print per-frame or only on events -- this smooths over both).

  A background thread sends the current person/phone status as Contract-1
  JSON (docs/CONTRACTS.md) over UDP to the demo laptop, 5 times per second:

      {"person": true, "phone": false, "conf": 0.83, "source": "qnx", "ts": ...}

PROVE THE NETWORK PATH FIRST (no AI sample needed):

      python3 qnx_sender.py --test --verbose --host <laptop-ip>

  --test fakes a person/phone cycle so you can watch the backend's UI react
  before the QNX sample even works.
"""
import argparse
import json
import re
import socket
import sys
import threading
import time

SEND_INTERVAL_S = 0.2   # 5 Hz (contract requires >= 2/s)
PRESENCE_WINDOW_S = 1.0  # a detection this recent counts as "still there"

DEFAULT_PERSON_WORDS = "person,face,human"
DEFAULT_PHONE_WORDS = "cell phone,phone,mobile"

# Shared between the stdin-reader (main thread) and the UDP sender thread.
_lock = threading.Lock()
_last = {
    "person_ts": 0.0,   # time.monotonic() of the last person sighting
    "phone_ts": 0.0,    # ... last phone sighting
    "conf": None,       # last confidence we managed to parse out of a line
    "conf_ts": 0.0,
}


def parse_confidence(line):
    """Best-effort: pull a 0..1 confidence out of a detection line.

    Handles "person 0.87", "person (87%)", "score=0.87". Returns None if the
    line has nothing that looks like a confidence -- conf is optional in the
    contract, so None is fine.
    """
    candidates = []
    if "%" in line:
        for m in re.findall(r"(\d+(?:\.\d+)?)\s*%", line):
            val = float(m) / 100.0
            if 0.0 < val <= 1.0:
                candidates.append(val)
    for m in re.findall(r"\d+\.\d+", line):
        val = float(m)
        if 0.0 < val <= 1.0:
            candidates.append(val)
    return max(candidates) if candidates else None


def scan_line(line, person_words, phone_words):
    """Update shared state if this output line mentions a person or a phone."""
    lower = line.lower()
    saw_person = any(w in lower for w in person_words)
    saw_phone = any(w in lower for w in phone_words)
    if not (saw_person or saw_phone):
        return
    now = time.monotonic()
    conf = parse_confidence(lower)
    with _lock:
        if saw_person:
            _last["person_ts"] = now
        if saw_phone:
            _last["phone_ts"] = now
        if conf is not None:
            _last["conf"] = conf
            _last["conf_ts"] = now


def sender_loop(host, port, verbose):
    """Background thread: 5x per second, send the current status as UDP JSON."""
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    while True:
        now = time.monotonic()
        with _lock:
            packet = {
                "person": (now - _last["person_ts"]) <= PRESENCE_WINDOW_S,
                "phone": (now - _last["phone_ts"]) <= PRESENCE_WINDOW_S,
                "source": "qnx",
                "ts": int(time.time() * 1000),
            }
            if _last["conf"] is not None and (now - _last["conf_ts"]) <= PRESENCE_WINDOW_S:
                packet["conf"] = _last["conf"]
        data = json.dumps(packet).encode("utf-8")
        try:
            sock.sendto(data, (host, port))
        except OSError as e:
            # Network hiccup: say so loudly, keep trying. The backend shows
            # the sensor as offline after 3 s of silence -- demo won't crash.
            print("[qnx_sender] UDP send failed: %s" % e, file=sys.stderr)
        if verbose:
            # flush=True: show up immediately even when output is redirected
            print("[qnx_sender] -> %s:%d %s" % (host, port, data.decode("utf-8")),
                  flush=True)
        time.sleep(SEND_INTERVAL_S)


def run_test_mode():
    """Fake detections in a loop so the network path can be proven end-to-end
    before the QNX AI sample works. Cycles: person -> person+phone -> empty."""
    phases = [
        ("person at desk, no phone (expect MEDITATE)", True, False),
        ("PHONE GRABBED (expect PEEK -> STARE -> RAMPAGE)", True, True),
        ("empty desk (expect nothing detected)", False, False),
    ]
    print("[qnx_sender] TEST MODE: cycling fake detections every 6 s. Ctrl-C to stop.",
          flush=True)
    while True:
        for desc, person, phone in phases:
            print("[qnx_sender] test phase: %s" % desc, flush=True)
            phase_end = time.monotonic() + 6.0
            while time.monotonic() < phase_end:
                now = time.monotonic()
                with _lock:
                    if person:
                        _last["person_ts"] = now
                    if phone:
                        _last["phone_ts"] = now
                    _last["conf"] = 0.9 if (person or phone) else None
                    _last["conf_ts"] = now
                time.sleep(0.1)


def read_stdin_forever(person_words, phone_words, verbose):
    """Main thread: consume the AI sample's output line by line."""
    for line in sys.stdin:
        line = line.rstrip("\n")
        if verbose and line:
            print("[qnx_sender] stdin: %s" % line, flush=True)
        scan_line(line, person_words, phone_words)
    # stdin closed = the AI sample exited. Stop LOUDLY: if we kept sending
    # "person: false" forever, the backend would think the desk is fine.
    # By exiting, the backend marks the sensor offline (red pill) instead.
    print(
        "[qnx_sender] FATAL: stdin closed -- the AI sample exited or the pipe "
        "broke. Restart the pipeline:  <sample> | python3 qnx_sender.py ...",
        file=sys.stderr,
    )
    sys.exit(1)


def main():
    parser = argparse.ArgumentParser(
        description=(
            "Bridge the QNX AI sample's printed detections to MELLOW's backend "
            "as Contract-1 UDP JSON (docs/CONTRACTS.md). Runs on the QNX Pi."
        ),
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog="""examples:
  prove the network path first (no AI sample needed):
      python3 qnx_sender.py --test --verbose --host 192.168.1.42

  the real thing -- pipe the QNX detection sample into us:
      <their-sample-command> | python3 qnx_sender.py --host 192.168.1.42

  their sample uses different labels? override the match words:
      <sample> | python3 qnx_sender.py --host 192.168.1.42 \\
          --person-words "person,pedestrian" --phone-words "cellphone,mobile phone"

  find the laptop's IP (run ON the Mac, while on the demo hotspot):
      ipconfig getifaddr en0
""",
    )
    parser.add_argument(
        "--host", required=True,
        help="IP of the demo laptop running the MELLOW backend (required)")
    parser.add_argument(
        "--port", type=int, default=5005,
        help="UDP port the backend listens on (default: 5005, per contract)")
    parser.add_argument(
        "--person-words", default=DEFAULT_PERSON_WORDS,
        help="comma-separated words meaning 'a person is in frame' "
             "(case-insensitive substring match; default: %(default)s)")
    parser.add_argument(
        "--phone-words", default=DEFAULT_PHONE_WORDS,
        help="comma-separated words meaning 'a phone is in frame' "
             "(default: %(default)s)")
    parser.add_argument(
        "--test", action="store_true",
        help="no stdin needed: cycle fake person/phone detections so you can "
             "prove Pi -> laptop networking before the AI sample works")
    parser.add_argument(
        "--verbose", action="store_true",
        help="print every UDP packet sent (and every stdin line read)")
    args = parser.parse_args()

    person_words = [w.strip().lower() for w in args.person_words.split(",") if w.strip()]
    phone_words = [w.strip().lower() for w in args.phone_words.split(",") if w.strip()]

    print("[qnx_sender] sending Contract-1 JSON -> udp://%s:%d at 5 Hz"
          % (args.host, args.port), flush=True)
    print("[qnx_sender] person words: %s | phone words: %s"
          % (person_words, phone_words), flush=True)

    sender = threading.Thread(
        target=sender_loop, args=(args.host, args.port, args.verbose), daemon=True)
    sender.start()

    try:
        if args.test:
            run_test_mode()
        else:
            if sys.stdin.isatty():
                print(
                    "[qnx_sender] WARNING: stdin is a terminal, not a pipe. "
                    "Did you mean:  <sample> | python3 qnx_sender.py ...  "
                    "or --test to fake detections?",
                    file=sys.stderr,
                )
            read_stdin_forever(person_words, phone_words, args.verbose)
    except KeyboardInterrupt:
        print("\n[qnx_sender] stopped.")


if __name__ == "__main__":
    main()
