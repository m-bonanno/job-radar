#!/bin/sh
# Update Job Radar to the latest release: new code, then the same start as scripts/start.sh.
# Data, profiles, CVs and .env stay as they are (a copy of the database is made before the upgrade).
set -eu
cd "$(dirname "$0")/.."
git pull --ff-only
git fetch --tags --quiet
./scripts/start.sh
# Old images of Job Radar take room on the disk
docker image prune --force --filter "label=org.opencontainers.image.title=job-radar" >/dev/null 2>&1 || true
