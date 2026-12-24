#!/bin/sh
# The README images, from the demo with invented data (npm run demo): docs/screenshots/*.png, each in the light
# and the dark theme (*-dark.png). Needs Google Chrome or Chromium. Nothing real is shown: the candidate and the
# postings are made up, and the Telegram alerts are a static page (apps/server/demo/telegram.ts): nothing is sent.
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

# shot <file> <url> <width,height> <selector> [clip|plain] [marks] [open]: waits for <selector>, then shoots the window
# or, with clip, that element, its parts numbered by marks; open: the button to press first (apps/server/demo/shot.ts).
# ?static=1 keeps the page from opening its live connection, &theme= sets the theme (apps/web/src/lib/shot.ts)
shot() {
  if CHROME="$CHROME" node --disable-warning=ExperimentalWarning apps/server/demo/shot.ts "$2" "$WORK/$1" "$3" "$4" "${5:-}" "${6:-}" "${7:-}" \
    && [ -s "$WORK/$1" ]; then
    cp "$WORK/$1" "docs/screenshots/$1" && echo "docs/screenshots/$1"
  else
    echo "$1: non riuscito" >&2
  fi
}
APP="http://127.0.0.1:$PORT/?static=1"
# The open posting: a good, trustworthy one from an invented employer (the eval's fit-dental). Never a
# suspicious one: their names may belong to real companies
OPEN=freehire%3Afit-dental
# Another, still as it arrived
OTHER=freehire%3Afit-backoffice
# As in apps/web/src/lib/theme.ts
THEMES='Corallo Cartelline Stazione Giornale Radar Tonale Espressivo Classico'
# The windows are as narrow as their layout allows: the README shows them at most 840 pixels wide, a phone 330
shots() {
  s=$([ "$1" = dark ] && echo -dark || true)
  # This tall, neither column is cut through a line of text
  shot "jobs$s.png" "$APP&theme=$1#annunci" 1000,769 '.posting'
  # The open posting, its parts numbered as in the README's legend («How to read a posting»): change them together. The
  # window's height cuts it under its text
  shot "card$s.png" "$APP&theme=$1#annunci/$OTHER" 1080,814 '.posting' clip \
    '.score-num;.score-trust;.card-facts;.key-facts;.card-reasons;.posting-bar [id$="-label"]'
  # Two of the parts that open under it, in a window tall enough for all of them
  shot "pay$s.png" "$APP&theme=$1#annunci/$OPEN" 960,2400 '.posting-body :has(> [role="heading"])' clip '' 'Tutti i dati'
  shot "letter$s.png" "$APP&theme=$1#annunci/$OPEN" 960,2400 '.posting-body :has(> [role="heading"]):has([aria-label^="Contatti"])' clip '' 'Candidatura: contatti'
  # «La mia carriera», down to the end of its first chart
  shot "career$s.png" "$APP&theme=$1#carriera" 1000,900 'main svg[role="img"]'
  shot "telegram$s.png" "file://$WORK/telegram.html?theme=$1" 390,860 '.post'
  # The last of them alone, for the project's page
  shot "alert$s.png" "file://$WORK/telegram.html?one&theme=$1" 390,330 '.post'
  shot "mobile$s.png" "$APP&theme=$1#annunci" 390,860 '.cards > li'
  # ViraUI's components, numbered as in the README («Designed with ViraUI»), in another theme and as far down as the
  # parts under the posting
  export LOOK=cartelline
  shot "viraui$s.png" "$APP&theme=$1#annunci/$OPEN" 1000,1080 'body' '' \
    '.nav;.search-button;.who;.quick-filters;.posting-title;.key-facts;.posting-bar :is(a, button);.posting-body :has(> * > [role="heading"])'
  unset LOOK
  # The eight themes: the same phone page in each, side by side on GitHub's own background
  pids=
  for theme in $THEMES; do
    LOOK=$(echo "$theme" | tr A-Z a-z) CHROME="$CHROME" node --disable-warning=ExperimentalWarning apps/server/demo/shot.ts \
      "$APP&theme=$1#annunci" "$WORK/$theme$s.png" 390,640 '.cards > li' plain &
    pids="$pids $!"
  done
  wait $pids
  {
    echo '<!doctype html><meta charset="utf-8"><style>body { margin: 0; display: grid; grid-template-columns: repeat(4, 390px);'
    echo 'gap: 28px 24px; text-align: center; font: 600 26px system-ui, sans-serif; }'
    echo 'img { display: block; margin-bottom: 12px; border-radius: 24px; box-shadow: inset 0 0 0 1px gray; }</style>'
    [ "$1" = dark ] && echo '<style>body { background: #0d1117; color: #f0f6fc; }</style>'
    for theme in $THEMES; do echo "<div><img src=\"$theme$s.png\">$theme</div>"; done
  } > "$WORK/themes$s.html"
  shot "themes$s.png" "file://$WORK/themes$s.html" 1632,1420 'img' plain
}
shots light &
LIGHT=$!
shots dark
wait $LIGHT
# The repository's preview on GitHub and when its link is shared (Settings → Social preview, uploaded by hand):
# a page of its own, not the app (docs/screenshots/social-preview.html)
shot "social-preview.png" "file://$PWD/docs/screenshots/social-preview.html" 1280,640 'h1' plain
