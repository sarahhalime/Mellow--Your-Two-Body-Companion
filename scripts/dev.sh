#!/usr/bin/env bash
# Start backend (3001) + frontend (5173) together. Ctrl-C stops both.
set -euo pipefail
cd "$(dirname "$0")/.."
trap 'kill 0' EXIT INT TERM
npm --prefix backend run dev &
npm --prefix frontend run dev &
wait
