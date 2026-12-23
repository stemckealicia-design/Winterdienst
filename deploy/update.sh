#!/usr/bin/env bash
# Neue Version einspielen: cd /opt/winterdienst && bash deploy/update.sh
set -euo pipefail
cd /opt/winterdienst
git pull --ff-only
docker compose up -d --build
docker image prune -f >/dev/null
docker compose ps
