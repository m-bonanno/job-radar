#!/bin/sh
# CI check of a Docker image: it starts on empty folders or, given the previous release's image, on the
# folders that release filled (an update). Then /api/status answers with the image's own version, the
# container's health check passes, a web page is read and, after an update, the database copy made before it is there.
#
#   scripts/smoke.sh IMAGE VERSION [PREVIOUS_IMAGE]
#   scripts/smoke.sh job-radar:smoke v0.0.0-smoke ghcr.io/m-bonanno/job-radar:latest
#
# The app listens on SMOKE_PORT (default 4317, host networking). No sources and no AI: nothing leaves the computer.
set -eu
image=$1
version=${2#v}
previous=${3:-}
port=${SMOKE_PORT:-4317}

dir=$(mktemp -d)
mkdir -p "$dir/data" "$dir/private" "$dir/models"
cleanup() {
  docker rm -f smoke smoke-previous >/dev/null 2>&1 || true
  rm -rf "$dir"
}
trap cleanup EXIT

start() {
  docker run -d --name "$1" --network host --user "$(id -u):$(id -g)" \
    -e FREEHIRE_ENABLED=false -e NOMINATIM_ENABLED=false -e LINKEDIN_ENABLED=false -e UPDATE_CHECK=false -e PORT="$port" \
    -e LLM_BASE_URL=http://127.0.0.1:9/v1 \
    -v "$dir/data:/app/data" -v "$dir/private:/app/private" -v "$dir/models:/app/models" "$2" >/dev/null
}

# /api/status of container $1, within a minute
status() {
  tries=0
  until out=$(curl -fsS "http://127.0.0.1:$port/api/status" 2>/dev/null); do
    tries=$((tries + 1))
    if [ "$tries" -ge 30 ]; then
      docker logs "$1" >&2
      echo "$1 doesn't answer" >&2
      return 1
    fi
    sleep 2
  done
  printf '%s\n' "$out"
}

if [ -n "$previous" ]; then
  start smoke-previous "$previous"
  status smoke-previous >/dev/null
  echo "Previous release up: $previous"
  docker stop smoke-previous >/dev/null
  docker rm smoke-previous >/dev/null
fi

start smoke "$image"
out=$(status smoke)
echo "App up: $image"
reported=$(printf '%s' "$out" | grep -o '"version":"[^"]*"' || true)
[ "$reported" = "\"version\":\"$version\"" ] || { echo "Wrong version: $reported, expected $version" >&2; exit 1; }
docker exec smoke node --disable-warning=ExperimentalWarning apps/server/src/healthcheck.ts \
  || { echo "The container's health check fails" >&2; exit 1; }
# Web pages are read by a program of its own (pages.ts), which must start here too
page=$(echo '{"want":"posting","input":"<p>Una prova</p>"}' \
  | docker exec -i smoke node --disable-warning=ExperimentalWarning apps/server/src/pageReader.ts 25000) || true
[ "$page" = '{"answer":"Una prova"}' ] || { echo "The page reader answers: $page" >&2; exit 1; }
if [ -n "$previous" ]; then
  copy=$(ls "$dir/data/backups" 2>/dev/null | grep 'before-' || true)
  [ -n "$copy" ] || { echo "No copy of the database before the update" >&2; exit 1; }
  echo "Copy before the update: $copy"
fi
