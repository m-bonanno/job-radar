#!/bin/sh
# The README images, from the demo with invented data (npm run demo): docs/screenshots/*.png.
# Needs Google Chrome or Chromium. Nothing real is shown: the candidate and the postings are made up.
set -eu
cd "$(dirname "$0")/.."
CHROME=$(command -v google-chrome || command -v google-chrome-stable || command -v chromium || command -v chromium-browser || true)
[ -n "$CHROME" ] || { echo "Serve Google Chrome o Chromium" >&2; exit 1; }
WORK=${DEMO_DIR:-$(mktemp -d)}
mkdir -p "$WORK" docs/screenshots

DEMO_DIR="$WORK/demo" node --disable-warning=ExperimentalWarning apps/server/demo/run.ts > "$WORK/demo.log" 2>&1 &
DEMO=$!
trap 'kill $DEMO 2>/dev/null || true' EXIT
i=0
until curl -sf http://127.0.0.1:4320/api/status > /dev/null; do
  i=$((i + 1)); [ $i -lt 60 ] || { cat "$WORK/demo.log" >&2; exit 1; }
  sleep 1
done

# A profile of its own, no first-run or background work; ?static=1 keeps the page from opening its live
# connection (the headless browser would wait for it)
shot() {
  "$CHROME" --headless=new --no-first-run --no-default-browser-check --disable-extensions --disable-component-update \
    --disable-background-networking --disable-sync --hide-scrollbars --disable-gpu --user-data-dir="$WORK/chrome" \
    --window-size="$3" --virtual-time-budget=6000 --timeout=10000 --screenshot="$WORK/$1" "http://127.0.0.1:4320/?static=1$2" \
    > /dev/null 2>&1 || true
  if [ -s "$WORK/$1" ]; then cp "$WORK/$1" "docs/screenshots/$1" && echo "docs/screenshots/$1"; else echo "$1: non riuscito" >&2; fi
}
shot jobs.png '#annunci' 1280,1500
shot mobile.png '#annunci' 390,1100
