#!/bin/sh
# Crée le rôle applicatif (soumis à l'isolation par producteur) au premier démarrage.
set -e
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<-SQL
  CREATE ROLE pousse_app LOGIN PASSWORD '${APP_DB_PASSWORD}';
SQL
