#!/bin/bash
# Install job-radar as systemd user services (no sudo needed).
set -e
cd "$(dirname "$0")/.."
npm install
npm run build
mkdir -p ~/.config/systemd/user
cp deploy/job-radar-llm.service deploy/job-radar.service ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now job-radar-llm.service job-radar.service
systemctl --user --no-pager status job-radar-llm.service job-radar.service | grep -E '●|Active'
