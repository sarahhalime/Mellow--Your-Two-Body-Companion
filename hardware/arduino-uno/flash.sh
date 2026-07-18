#!/usr/bin/env bash
# Flash Mellow's body onto an Arduino UNO. One command, no IDE.
#   bash hardware/arduino-uno/flash.sh                        # auto port, mellow_body
#   bash hardware/arduino-uno/flash.sh /dev/cu.usbserial-110  # explicit port
#   bash hardware/arduino-uno/flash.sh "" mellow_traffic      # traffic light build
#   bash hardware/arduino-uno/flash.sh /dev/cu.X mellow_traffic
# First time only:  brew install arduino-cli && arduino-cli core install arduino:avr
set -euo pipefail
cd "$(dirname "$0")"

SKETCH="${2:-mellow_body}"
# classic UNO sketches build for avr; the UNO Q build needs the zephyr core
case "$SKETCH" in
  mellow_unoq) FQBN=arduino:zephyr:unoq ;;
  *) FQBN=arduino:avr:uno ;;
esac

[ -d "$SKETCH" ] || {
  echo "No such sketch: $SKETCH"
  echo "Available: $(ls -d */ 2>/dev/null | tr -d '/' | tr '\n' ' ')"
  exit 1
}

command -v arduino-cli >/dev/null || {
  echo "arduino-cli missing. Install it:"
  echo "  brew install arduino-cli && arduino-cli core install arduino:avr"
  exit 1
}

echo "== compiling =="
arduino-cli compile --fqbn "$FQBN" "$SKETCH"

PORT="${1:-$(arduino-cli board list | awk '/arduino:avr:uno|Arduino/ {print $1; exit}')}"
if [ -z "${PORT:-}" ]; then
  echo
  echo "No Arduino detected. Plug it in over USB and retry, or pass the port:"
  echo "  bash hardware/arduino-uno/flash.sh /dev/tty.usbmodem14101"
  echo
  echo "Ports currently visible:"
  arduino-cli board list
  exit 1
fi

echo "== uploading to $PORT =="
arduino-cli upload --fqbn "$FQBN" --port "$PORT" "$SKETCH"

echo
echo "Done. The board should triple-blink + beep."
echo "Test it:  arduino-cli monitor -p $PORT -c baudrate=115200"
echo "  then type  R  (strobe) or  H72  (heartbeat), Enter after each."
echo "Close the monitor before starting the backend — one program per port."
