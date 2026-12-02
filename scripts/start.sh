#!/bin/sh
# Start Job Radar with Docker (the first time and every time): checks what is needed, prepares the
# folders and .env, picks the AI variant for this computer, builds and starts. Safe to run again.
#
#   ./scripts/start.sh                  # NVIDIA GPU if Docker can use one, else the AI on the CPU
#   PROFILE=llm-vulkan ./scripts/start.sh   # AMD or Intel graphics
#   PROFILE=none ./scripts/start.sh         # only the app (the AI runs elsewhere: LLM_BASE_URL in .env)
set -eu
cd "$(dirname "$0")/.."

say() { printf '%s\n' "$*"; }
fail() { say "$*" >&2; exit 1; }

command -v docker >/dev/null 2>&1 || fail "Docker non è installato. Istruzioni: https://docs.docker.com/engine/install/"
docker compose version >/dev/null 2>&1 || fail "Manca Docker Compose (v2): https://docs.docker.com/compose/install/linux/"
docker info >/dev/null 2>&1 || fail "Docker non risponde, o questo utente non può usarlo: aggiungilo al gruppo docker (sudo usermod -aG docker \$USER) e rientra."

# The data folders belong to this user: created by Docker they would belong to root and the app couldn't write
mkdir -p data private models
chmod 700 data private

# .env: copied from the example the first time, readable only by this user
[ -f .env ] || cp .env.example .env
chmod 600 .env
# A setting already given a value is kept; an empty one ("NAME=", as in older copies of .env.example) is filled
setting() {
  grep -q "^$1=." .env && return
  grep -v "^$1=\$" .env > .env.tmp || true
  mv .env.tmp .env && chmod 600 .env
  printf '\n%s=%s\n' "$1" "$2" >> .env
}
# The containers run as this user (bash doesn't pass UID/GID to Docker Compose)
setting UID "$(id -u)"
setting GID "$(id -g)"
# Shared by the app and the local AI server: requests without it are refused
setting LLM_API_KEY "$(od -An -tx1 -N24 /dev/urandom | tr -d ' \n')"

# Which AI server
if [ -z "${PROFILE:-}" ]; then
  if docker info 2>/dev/null | grep -qi 'nvidia'; then
    PROFILE=llm
  else
    PROFILE=llm-cpu
    say "Nessuna scheda NVIDIA utilizzabile da Docker: l'AI gira sul processore (più lenta; in Impostazioni → Modello AI scegli «Leggero»)."
    say "Con una scheda NVIDIA installa il NVIDIA Container Toolkit; con AMD o Intel usa PROFILE=llm-vulkan."
  fi
fi

VERSION=$(git describe --tags --abbrev=0 2>/dev/null || echo dev)
say "Avvio di Job Radar $VERSION (AI: $PROFILE). La prima volta scarica circa 7 GB di immagini: può volerci un po'."
if [ "$PROFILE" = none ]; then
  APP_VERSION=$VERSION docker compose up -d --build
else
  APP_VERSION=$VERSION docker compose --profile "$PROFILE" up -d --build
fi

PORT=$(grep '^PORT=' .env | cut -d= -f2 || true)
say ""
say "Job Radar è partito: apri http://127.0.0.1:${PORT:-4317} in questo computer."
say "Il primo modello AI (circa 7 GB) si scarica dall'app: Impostazioni → Modello AI."
