#!/bin/sh
# The pictures of the README and of the project's page (apps/web/site), from the demo with invented data (npm run
# demo): docs/screenshots/*.png. Needs Google Chrome or Chromium. Nothing real is shown: the candidate and the postings
# are made up, and the Telegram alert is a static page (apps/server/demo/telegram.ts): nothing is sent.
set -eu
cd "$(dirname "$0")/.."
CHROME=$(command -v google-chrome || command -v google-chrome-stable || command -v chromium || command -v chromium-browser || true)
[ -n "$CHROME" ] || { echo "Serve Google Chrome o Chromium" >&2; exit 1; }
WORK=${DEMO_DIR:-$(mktemp -d)}
PORT=${DEMO_PORT:-4320}
mkdir -p "$WORK" docs/screenshots

# Never the real AI server: the demo's scores are already there. A model named, so the pages show a profile with
# an AI (scores, «Punteggio» order), not the list without one; its address answers nothing
LLM_BASE_URL=http://127.0.0.1:9/v1 LLM_MODEL=demo DEMO_PORT="$PORT" DEMO_DIR="$WORK/demo" \
  node --disable-warning=ExperimentalWarning apps/server/demo/run.ts > "$WORK/demo.log" 2>&1 &
DEMO=$!
trap 'kill $DEMO 2>/dev/null || true' EXIT
i=0
until curl -sf "http://127.0.0.1:$PORT/api/status" > /dev/null; do
  i=$((i + 1)); [ $i -lt 60 ] || { cat "$WORK/demo.log" >&2; exit 1; }
  sleep 1
done
DEMO_URL="http://127.0.0.1:$PORT" node --disable-warning=ExperimentalWarning apps/server/demo/telegram.ts "$WORK/telegram.html" > /dev/null

# shot <file> <url> <width,height> <selector> [clip|plain] [open]: waits for <selector>, then shoots the window or, with
# clip, that element; open: the button to press first (apps/server/demo/shot.ts).
# ?static=1 keeps the page from opening its live connection, &theme= sets the theme (apps/web/src/lib/shot.ts)
shot() {
  if CHROME="$CHROME" node --disable-warning=ExperimentalWarning apps/server/demo/shot.ts "$2" "$WORK/$1" "$3" "$4" "${5:-}" "${6:-}" \
    && [ -s "$WORK/$1" ]; then
    cp "$WORK/$1" "docs/screenshots/$1" && echo "docs/screenshots/$1"
  else
    echo "$1: non riuscito" >&2
  fi
}
APP="http://127.0.0.1:$PORT/?static=1&theme=light#annunci"
# The open posting: a good, trustworthy one from an invented employer (the eval's fit-dental). Never a
# suspicious one: their names may belong to real companies
OPEN=freehire%3Afit-dental
# In a shell of their own, so that `wait` waits for them and not for the demo
(
  # This tall, neither column is cut through a line of text
  shot jobs.png "$APP" 1000,769 '.posting' &
  # Two of the parts that open under a posting, in a window tall enough for all of them
  shot pay.png "$APP/$OPEN" 960,2400 '.posting-body :has(> [role="heading"])' clip 'Tutti i dati' &
  shot letter.png "$APP/$OPEN" 960,2400 '.posting-body :has(> [role="heading"]):has([aria-label^="Contatti"])' clip 'Candidatura: contatti' &
  shot alert.png "file://$WORK/telegram.html" 390,330 '.post' &
  shot mobile.png "$APP" 390,860 '.cards > li' &
  # The repository's preview on GitHub and when its link is shared (Settings → Social preview, uploaded by hand):
  # a page of its own, not the app (docs/screenshots/social-preview.html)
  shot social-preview.png "file://$PWD/docs/screenshots/social-preview.html" 1280,640 'h1' plain &
  wait
)
