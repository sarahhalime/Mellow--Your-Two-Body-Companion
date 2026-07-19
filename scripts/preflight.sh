#!/usr/bin/env bash
# MELLOW preflight — run before every integration session and before the demo.
# Checks tooling, deps, env, serial ports, and backend health. Never exits early;
# prints a full report.
cd "$(dirname "$0")/.."

pass() { printf '  \033[32m✔\033[0m %s\n' "$1"; }
warn() { printf '  \033[33m▲\033[0m %s\n' "$1"; }
fail() { printf '  \033[31m✘\033[0m %s\n' "$1"; }

echo "MELLOW preflight"
echo "── tooling"
NODE_MAJOR=$(node -v 2>/dev/null | sed 's/v\([0-9]*\).*/\1/')
if [ -n "$NODE_MAJOR" ] && [ "$NODE_MAJOR" -ge 20 ]; then
  pass "node $(node -v)"
else
  fail "node >= 20 required (found: $(node -v 2>/dev/null || echo 'none'))"
fi

echo "── dependencies"
[ -d backend/node_modules ]  && pass "backend deps installed"  || fail "backend deps missing → npm run install:all"
[ -d frontend/node_modules ] && pass "frontend deps installed" || fail "frontend deps missing → npm run install:all"

echo "── env"
if [ -f .env ]; then
  pass ".env exists"
  grep -q '^ELEVENLABS_API_KEY=.\+' .env && pass "ElevenLabs key set (real voice)" || warn "no ElevenLabs key → browser speechSynthesis fallback"
  grep -q '^ANTHROPIC_API_KEY=.\+' .env  && pass "Anthropic key set (real reflections)" || warn "no Anthropic key → heuristic reflections"
  grep -q '^PRESAGE_API_KEY=.\+' .env    && pass "Presage key set (real contactless vitals)" || warn "no Presage key → mock/manual vitals only"
  if grep -q '^VITALS_PROVIDER=presage' .env; then
    pass "VITALS_PROVIDER=presage → run hardware/presage-vitals/presage_sender.py alongside the backend"
  fi
else
  warn "no .env → all mocks (fine for dev; cp .env.example .env to configure)"
fi

echo "── hardware"
PICO_PORTS=$(ls /dev/tty.usbmodem* 2>/dev/null)
if [ -n "$PICO_PORTS" ]; then
  pass "serial port(s): $(echo "$PICO_PORTS" | tr '\n' ' ')"
  warn "if the backend can't open it: close Thonny (only one program can hold the port)"
else
  warn "no /dev/tty.usbmodem* → body board unplugged, or charge-only USB cable (the #1 trap). MOCK_PICO=1 still demos."
fi

echo "── backend"
STATUS=$(curl -sf -m 2 http://localhost:3001/api/status 2>/dev/null)
if [ -n "$STATUS" ]; then
  pass "backend up: $STATUS"
else
  warn "backend not running → npm run dev"
fi

echo "done."
