#!/bin/sh
# Start Job Radar with Docker (the first time and every time): checks what is needed, prepares the
# folders and .env, picks the AI variant for this computer, builds, starts and waits until the app
# answers. Safe to run again.
#
#   ./scripts/start.sh                      # the AI variant chosen last time, else the one this computer suits
#   PROFILE=llm-vulkan ./scripts/start.sh   # AMD or Intel graphics (remembered in .env as LLM_PROFILE)
#   PROFILE=llm-cpu ./scripts/start.sh      # no graphics card
#   PROFILE=none ./scripts/start.sh         # only the app (the AI runs elsewhere: LLM_BASE_URL in .env)
#
# Exit status 2: something to fix first, nothing was started. 1: the app didn't start (its log is shown).
set -eu
cd "$(dirname "$0")/.."
# .env holds keys, and the folders personal data: readable by this user only
umask 077

say() { printf '%s\n' "$*"; }
fail() { say "$*" >&2; exit 2; }

[ "$(id -u)" != 0 ] || fail "Non avviare Job Radar come amministratore (root o sudo): usa il tuo utente, nel gruppo docker. I file creati da root l'app non potrebbe più scriverli."
command -v docker >/dev/null 2>&1 || fail "Docker non è installato. Istruzioni: https://docs.docker.com/engine/install/"
docker compose version >/dev/null 2>&1 || fail "Manca Docker Compose (v2): https://docs.docker.com/compose/install/linux/"
docker info >/dev/null 2>&1 || fail "Docker non risponde, o questo utente non può usarlo: aggiungilo al gruppo docker (sudo usermod -aG docker \$USER) e rientra."

# .env: copied from the example the first time, readable only by this user
[ -f .env ] || cp .env.example .env
chmod 600 .env
# The value of a setting in .env, as for Docker Compose: the last line wins, without its quotes or the comment after it
value() {
  sed -n "s/^$1=[[:space:]]*//p" .env | tail -n 1 | tr -d '\r' |
    sed -e 's/^"\([^"]*\)".*/\1/;t' -e "s/^'\([^']*\)'.*/\1/;t" -e 's/[[:space:]]#.*//;s/[[:space:]]*$//'
}
# .env without the lines like $1, then $2=$3. It stays as it was when the disk is full: the last write, printf's, says so
# (some greps don't); grep answers 1 when no line is left
write() {
  { { grep -v "$1" .env || [ $? = 1 ]; } && printf '%s=%s\n' "$2" "$3"; } > .env.tmp ||
    fail "Non riesco a scrivere il file .env: forse il disco è pieno. Libera spazio e riprova."
  mv .env.tmp .env
}
# A setting already given a value is kept; an empty one ("NAME=", as in older copies of .env.example) is filled
setting() {
  grep -q "^$1=." .env && return
  write "^$1=\$" "$1" "$2"
}
# A setting replaced by a new value
replace() {
  write "^$1=" "$1" "$2"
}
# The containers run as this user (bash doesn't pass UID/GID to Docker Compose)
setting UID "$(id -u)"
setting GID "$(id -g)"
# Shared by the app and the local AI server: requests without it are refused
setting LLM_API_KEY "$(od -An -tx1 -N24 /dev/urandom | tr -d ' \n')"

# The data folders belong to this user: created by Docker they would belong to root and the app couldn't write.
# Other places can be set in .env (or in the environment, which Docker Compose prefers)
data=${JOB_RADAR_DATA:-$(value JOB_RADAR_DATA)}
private=${JOB_RADAR_PRIVATE:-$(value JOB_RADAR_PRIVATE)}
models=${LLM_MODELS_DIR:-$(value LLM_MODELS_DIR)}
mkdir -p "${data:-data}" "${private:-private}" "${models:-models}"
chmod 700 "${data:-data}" "${private:-private}"

# Other devices on the network must give a password: without one the app refuses to start
host=$(value HOST)
case "${host:-127.0.0.1}" in
  127.*|localhost|::1) ;;
  *) [ -n "$(value UI_PASSWORD)" ] || fail "Con HOST=$host Job Radar si apre agli altri dispositivi della rete: scrivi una password in UI_PASSWORD nel file .env (oppure rimetti HOST=127.0.0.1), poi riavvia." ;;
esac

# Which AI server: the one asked for now (PROFILE=…), else the one chosen last time, else the one already
# installed (installs from before LLM_PROFILE), else none when the AI is elsewhere, else by graphics card
llm_port=$(value LLM_PORT)
llm_port=${llm_port:-8080}
# A container of this Job Radar service exists (running or stopped)
installed() {
  [ -n "$(docker ps -aq --filter label=com.docker.compose.project=job-radar --filter "label=com.docker.compose.service=$1")" ]
}
saved=$(value LLM_PROFILE)
PROFILE=${PROFILE:-$saved}
if [ -z "$PROFILE" ]; then
  for s in llm llm-vulkan llm-cpu; do
    if installed "$s"; then
      PROFILE=$s
      break
    fi
  done
fi
if [ -z "$PROFILE" ]; then
  case "$(value LLM_BASE_URL)" in
    ''|"http://127.0.0.1:$llm_port"|"http://127.0.0.1:$llm_port/"*|"http://localhost:$llm_port"|"http://localhost:$llm_port/"*) ;;
    *) PROFILE=none ;;
  esac
fi
# An AMD card with at least 4 GB of its own (the kernel tells the size only for AMD's; the graphics inside a processor
# usually has much less). Should the AI not manage to use it, it runs on the processor all the same
amd_card() {
  for f in /sys/class/drm/card*/device/mem_info_vram_total; do
    [ -r "$f" ] && [ "$(($(cat "$f") / 1000000))" -ge 4000 ] && return
  done
  return 1
}
if [ -z "$PROFILE" ]; then
  if docker info 2>/dev/null | grep -qi 'nvidia'; then
    PROFILE=llm
  elif amd_card; then
    PROFILE=llm-vulkan
  else
    PROFILE=llm-cpu
    say "Nessuna scheda video utilizzabile da Docker: l'AI gira sul processore (più lenta; in Impostazioni → Modello AI scegli «Leggero»)."
    say "Con una scheda NVIDIA installa il NVIDIA Container Toolkit, poi PROFILE=llm ./scripts/start.sh; con una scheda Intel usa PROFILE=llm-vulkan."
  fi
fi
case "$PROFILE" in
  llm|llm-vulkan|llm-cpu|none) ;;
  *) fail "PROFILE=$PROFILE non esiste: llm (scheda NVIDIA), llm-vulkan (AMD o Intel), llm-cpu (senza scheda video) o none (l'AI è altrove)." ;;
esac
[ "$PROFILE" = "$saved" ] || replace LLM_PROFILE "$PROFILE"

# The llama.cpp CUDA build in docker-compose.yml needs an NVIDIA driver from the 570 series or newer
if [ "$PROFILE" = llm ] && command -v nvidia-smi >/dev/null 2>&1; then
  driver=$(nvidia-smi --query-gpu=driver_version --format=csv,noheader 2>/dev/null | head -n 1 || true)
  major=${driver%%.*}
  case "$major" in
    ''|*[!0-9]*) ;;
    *) [ "$major" -ge 570 ] || fail "Il driver NVIDIA è il $driver: l'AI sulla scheda NVIDIA vuole il 570 o più recente. Aggiorna il driver e riavvia il computer, oppure usa il processore: PROFILE=llm-cpu ./scripts/start.sh" ;;
  esac
fi

# AMD and Intel: the AI runs as this user, in the groups that may open the graphics card
if [ "$PROFILE" = llm-vulkan ] && command -v getent >/dev/null 2>&1; then
  gid=$(getent group video | cut -d: -f3)
  [ -z "$gid" ] || setting VIDEO_GID "$gid"
  gid=$(getent group render | cut -d: -f3)
  [ -z "$gid" ] || setting RENDER_GID "$gid"
fi

# The ports must be free, unless Job Radar itself holds them (a restart, an update)
port=$(value PORT)
port=${port:-4317}
if command -v ss >/dev/null 2>&1 && [ -z "$(docker ps -q --filter label=com.docker.compose.project=job-radar)" ]; then
  ports=$port
  [ "$PROFILE" = none ] || ports="$port $llm_port"
  for p in $ports; do
    [ -z "$(ss -Hltn "sport = :$p" 2>/dev/null)" ] || fail "La porta $p è già usata da un altro programma (forse Job Radar avviato senza Docker: systemctl --user stop job-radar job-radar-llm). Chiudilo, oppure scegli un'altra porta nel file .env (PORT per l'app, LLM_PORT per l'AI)."
  done
fi

# Another AI variant chosen: the old one stops (same port)
others=
for s in llm llm-vulkan llm-cpu; do
  if [ "$s" != "$PROFILE" ] && installed "$s"; then
    others="$others $s"
  fi
done
if [ -n "$others" ]; then
  # shellcheck disable=SC2086 # one word per service
  docker compose --profile llm --profile llm-vulkan --profile llm-cpu rm --stop --force $others
fi

VERSION=$(git describe --tags --abbrev=0 --match 'v[0-9]*' 2>/dev/null || echo dev)
say "Avvio di Job Radar $VERSION (AI: $PROFILE). La prima volta scarica circa 7 GB di immagini: può volerci un po'."
if [ "$PROFILE" = none ]; then
  APP_VERSION=$VERSION docker compose up -d --build || exit 1
else
  APP_VERSION=$VERSION docker compose --profile "$PROFILE" up -d --build || exit 1
fi

# Started is not answering: wait up to a minute for the app (the same check as the image's HEALTHCHECK)
tries=0
until docker compose exec -T app node --disable-warning=ExperimentalWarning apps/server/src/healthcheck.ts >/dev/null 2>&1; do
  tries=$((tries + 1))
  if [ "$tries" -ge 30 ]; then
    say "" >&2
    say "Job Radar non è partito. Ultime righe del log:" >&2
    docker compose logs --tail 20 app >&2 || true
    exit 1
  fi
  sleep 2
done

say ""
say "Job Radar è partito: apri http://127.0.0.1:$port in questo computer."
say "Il primo modello AI (circa 7 GB) si scarica dall'app: Impostazioni → Modello AI."
