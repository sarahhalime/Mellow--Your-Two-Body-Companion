#!/usr/bin/env bash
# Flash Mellow's body onto an Arduino UNO. One command, no IDE.
#   bash hardware/arduino-uno/flash.sh
# First time only:  brew install arduino-cli && arduino-cli core install arduino:avr
set -euo pipefail
cd "$(dirname "$0")"

FQBN=arduino:avr:uno

command -v arduino-cli >/dev/null || {
  echo "arduino-cli missing. Install it:"
  echo "  brew install arduino-cli && arduino-cli core install arduino:avr"
  exit 1
}

echo "== compiling =="
arduino-cli compile --fqbn "$FQBN" mellow_body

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
arduino-cli upload --fqbn "$FQBN" --port "$PORT" mellow_body

echo
echo "Done. The board should triple-blink + beep."
echo "Test it:  arduino-cli monitor -p $PORT -c baudrate=115200"
echo "  then type  R  (strobe) or  H72  (heartbeat), Enter after each."
echo "Close the monitor before starting the backend — one program per port."
