#!/bin/sh
# The README images, from the demo with invented data (npm run demo): docs/screenshots/*.png, each in the light
# and the dark theme (*-dark.png). Needs Google Chrome or Chromium. Nothing real is shown: the candidate and the
# postings are made up, and the Telegram alerts are a static page (apps/server/demo/telegram.ts): nothing is sent.
set -eu
cd "$(dirname "$0")/.."
CHROME=$(command -v google-chrome || command -v google-chrome-stable || command -v chromium || command -v chromium-browser || true)
[ -n "$CHROME" ] || { echo "Serve Google Chrome o Chromium" >&2; exit 1; }
WORK=${DEMO_DIR:-$(mktemp -d)}
mkdir -p "$WORK" docs/screenshots

# Never the real AI server: the demo's scores are already there. A model named, so the pages show a profile with
# an AI (scores, «Punteggio» order), not the list without one; its address answers nothing
LLM_BASE_URL=http://127.0.0.1:9/v1 LLM_MODEL=demo DEMO_DIR="$WORK/demo" \
  node --disable-warning=ExperimentalWarning apps/server/demo/run.ts > "$WORK/demo.log" 2>&1 &
DEMO=$!
trap 'kill $DEMO 2>/dev/null || true' EXIT
i=0
until curl -sf http://127.0.0.1:4320/api/status > /dev/null; do
  i=$((i + 1)); [ $i -lt 60 ] || { cat "$WORK/demo.log" >&2; exit 1; }
  sleep 1
done
node --disable-warning=ExperimentalWarning apps/server/demo/telegram.ts "$WORK/telegram.html" > /dev/null

# shot <file> <url> <width,height> <selector> [clip]: waits for <selector>, then shoots the window or, with clip,
# that element (apps/server/demo/shot.ts). ?static=1 keeps the page from opening its live connection, &open=
# opens a posting's details, &theme= sets the theme (apps/web/src/lib/shot.ts)
shot() {
  if CHROME="$CHROME" node --disable-warning=ExperimentalWarning apps/server/demo/shot.ts "$2" "$WORK/$1" "$3" "$4" "${5:-}" \
    && [ -s "$WORK/$1" ]; then
    cp "$WORK/$1" "docs/screenshots/$1" && echo "docs/screenshots/$1"
  else
    echo "$1: non riuscito" >&2
  fi
}
APP=http://127.0.0.1:4320/?static=1
# The expanded card: a good, trustworthy posting from an invented employer (the eval's fit-dental). Never a
# suspicious one: their names may belong to real companies
OPEN=freehire:fit-dental
for theme in light dark; do
  s=$([ "$theme" = dark ] && echo -dark || true)
  shot "jobs$s.png" "$APP&theme=$theme#annunci" 1280,1100 '.cards > li'
  shot "mobile$s.png" "$APP&theme=$theme#annunci" 390,1000 '.cards > li'
  shot "details$s.png" "$APP&theme=$theme&open=$OPEN#annunci" 1280,1000 "li[data-job='$OPEN']" clip
  shot "telegram$s.png" "file://$WORK/telegram.html?theme=$theme" 390,844 '.post'
done
# The repository's preview on GitHub and when its link is shared (Settings → Social preview, uploaded by hand):
# a page of its own, not the app (docs/screenshots/social-preview.html)
shot "social-preview.png" "file://$PWD/docs/screenshots/social-preview.html" 1280,640 'h1'
