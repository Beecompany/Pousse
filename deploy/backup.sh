#!/usr/bin/env bash
# Sauvegarde de la base Pousse (pg_dump compressé), 30 jours conservés.
# Restauration : voir docs/INSTALLATION.md.
set -euo pipefail
DIR=${POUSSE_DIR:-/opt/pousse}
DEST=${POUSSE_BACKUP_DIR:-/var/backups/$(basename "$DIR")}
KEEP_DAYS=${POUSSE_BACKUP_DAYS:-30}
mkdir -p "$DEST"
chmod 700 "$DEST"
FILE="$DEST/pousse-$(date +%Y%m%d-%H%M).sql.gz"
cd "$DIR"
docker compose exec -T db pg_dump -U pousse --no-owner pousse | gzip > "$FILE.tmp"
mv "$FILE.tmp" "$FILE"
find "$DEST" -name 'pousse-*.sql.gz' -mtime +"$KEEP_DAYS" -delete
echo "$(date -Is) sauvegarde $FILE ($(du -h "$FILE" | cut -f1))"
