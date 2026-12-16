#!/usr/bin/env bash
# Mise à jour de Pousse : sauvegarde, dernière version de la branche suivie (main en production), reconstruction.
# Les migrations de la base sont appliquées au démarrage de l'API.
set -euo pipefail
cd "$(dirname "$0")/.."
[ "$(id -u)" -eq 0 ] || { echo "Lancez avec sudo." >&2; exit 1; }
POUSSE_DIR=$(pwd) ./deploy/backup.sh
git pull --ff-only
docker compose up -d --build
docker image prune -f >/dev/null
echo "Pousse est à jour ($(git log -1 --format='%h %s'))."
