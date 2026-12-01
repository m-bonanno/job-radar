#!/bin/bash
# NOT MAINTAINED: Docker is the supported way to run Job Radar (scripts/start.sh). Kept for reference: the
# llm unit serves one fixed model, so the model chosen in the app has no effect here.
# Install job-radar as systemd user services (no sudo needed).
set -euo pipefail
repo="$(cd "$(dirname "$0")/.." && pwd)"
cd "$repo"
npm ci
npm run build
units=~/.config/systemd/user
mkdir -p "$units"
cp deploy/job-radar-llm.service "$units/"
# The server runs from wherever this repository is checked out
sed "s|^WorkingDirectory=.*|WorkingDirectory=$repo|" deploy/job-radar.service > "$units/job-radar.service"
systemctl --user daemon-reload
systemctl --user enable --now job-radar-llm.service job-radar.service
systemctl --user --no-pager status job-radar-llm.service job-radar.service | grep -E '●|Active'
echo
echo "Note: user services stop when you log out. To keep job-radar running without a login session:"
echo "  loginctl enable-linger \"$USER\""
