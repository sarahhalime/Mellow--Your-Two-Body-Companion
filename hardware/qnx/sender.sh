#!/bin/sh
# QNX Pi -> backend clip sender. Records ~2s desk clips and POSTs them to the
# demo laptop's /frame endpoint (Gemini judges phone usage server-side).
# Usage: ./sender.sh [laptop-ip]   (default below = Sarah's laptop on the hotspot)
LAPTOP="${1:-172.20.10.3}"
OUT=/data/share/sensor
while true; do
  rm -f $OUT/VID_*.mp4
  ( sleep 0.5; echo; sleep 1.5; echo ) | camera_example4_record -u 1 -b 800000
  sleep 0.3
  CLIP=$(ls -t $OUT/VID_*.mp4 2>/dev/null | head -1)
  [ -n "$CLIP" ] && curl -s -m 8 -X POST --data-binary @"$CLIP" "http://$LAPTOP:3001/frame"
  sleep 0.3
done
