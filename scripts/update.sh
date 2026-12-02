#!/bin/sh
# Update Job Radar to the latest release (the newest vX.Y.Z tag: code that passed the release checks, never
# the tip of main), then the same start as scripts/start.sh, which waits until the app answers. If the new
# version doesn't start, the previous one is started again. Data, profiles, CVs and .env stay as they are
# (the database is copied before the first start of a new version). Last, old images and build leftovers
# are removed: they take gigabytes.

# One block, read whole before it runs: the checkouts below change this very file
{
set -eu
cd "$(dirname "$0")/.."

say() { printf '%s\n' "$*"; }
fail() { say "$*" >&2; exit 1; }

[ -z "$(git status --porcelain --untracked-files=no)" ] \
  || fail "Alcuni file di Job Radar sono stati modificati a mano (li mostra git status): l'aggiornamento li cambierebbe. Mettili da parte (git stash) e riprova."
git fetch --tags --quiet origin || fail "Non riesco a scaricare l'aggiornamento: controlla la connessione a internet e riprova."
latest=$(git tag --list 'v[0-9]*' --sort=-v:refname | head -n 1)
[ -n "$latest" ] || fail "Nessuna versione pubblicata da scaricare."

# Where to go back to if the new version doesn't start: the branch (a clone starts on main), else the commit
before=$(git symbolic-ref --quiet --short HEAD || git rev-parse HEAD)
previous=$(git describe --tags --abbrev=0 --match 'v[0-9]*' 2>/dev/null || git rev-parse --short HEAD)
if [ "$(git rev-parse "$latest^{commit}")" = "$(git rev-parse HEAD)" ]; then
  say "Job Radar è già all'ultima versione ($latest)."
elif git merge-base --is-ancestor "$latest" HEAD; then
  # Newer code than the latest release (moved to main by an older update.sh, or a developer's copy): never
  # back, its database may be newer
  say "Questa copia di Job Radar è più recente di $latest: resta com'è."
else
  say "Aggiornamento da $previous a $latest."
  git -c advice.detachedHead=false checkout --quiet "$latest"
fi

status=0
./scripts/start.sh || status=$?
if [ "$status" = 2 ]; then
  # Something to fix first (start.sh said what): nothing was started, the running version stays
  exit 2
elif [ "$status" != 0 ]; then
  [ "$(git rev-parse HEAD)" != "$(git rev-parse "$before^{commit}")" ] || exit "$status"
  say "" >&2
  say "La nuova versione non è partita: torno alla versione $previous." >&2
  git -c advice.detachedHead=false checkout --quiet "$before"
  ./scripts/start.sh || fail "Non riparte neanche la versione di prima: guarda il log (docker compose logs app) e segnala il problema su https://github.com/m-bonanno/job-radar/issues"
  fail "Job Radar è tornato alla versione $previous. Se manca qualcosa, la copia del database fatta prima dell'aggiornamento è in data/backups. Segnala il problema su https://github.com/m-bonanno/job-radar/issues"
fi

# Job Radar's images not in use (older versions), build cache older than a week, llama.cpp builds no longer
# named in docker-compose.yml (each is several GB)
say "Pulizia delle versioni vecchie…"
docker image prune --all --force --filter "label=org.opencontainers.image.title=job-radar" >/dev/null 2>&1 || true
docker builder prune --force --filter until=168h >/dev/null 2>&1 || true
keep=$(docker compose --profile llm --profile llm-vulkan --profile llm-cpu config --images 2>/dev/null || true)
if [ -n "$keep" ]; then
  for image in $(docker image ls --format '{{.Repository}}:{{.Tag}}' ghcr.io/ggml-org/llama.cpp); do
    printf '%s\n' "$keep" | grep -qxF "$image" || docker image rm "$image" >/dev/null 2>&1 || true
  done
fi
say "Fatto."
exit 0
}
