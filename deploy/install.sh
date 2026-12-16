#!/usr/bin/env bash
# Installation de Pousse sur un serveur Debian ou Ubuntu (VPS TGW2027).
# À lancer depuis le dossier du dépôt cloné :  sudo ./deploy/install.sh
# Le script peut être relancé : il garde le .env et les données existants.
set -euo pipefail
cd "$(dirname "$0")/.."

say() { printf '\n\033[1;32m== %s\033[0m\n' "$*"; }
die() { printf '\n\033[1;31mErreur : %s\033[0m\n' "$*" >&2; exit 1; }
[ "$(id -u)" -eq 0 ] || die "lancez le script avec sudo."

say "1/5 Docker"
if ! command -v docker >/dev/null 2>&1; then
  . /etc/os-release
  case "${ID:-}" in debian|ubuntu) ;; *) die "système ${ID:-inconnu} : installez Docker à la main (https://docs.docker.com/engine/install/)." ;; esac
  apt-get update -q
  apt-get install -y -q ca-certificates curl gnupg
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL "https://download.docker.com/linux/${ID}/gpg" -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/${ID} ${VERSION_CODENAME} stable" \
    > /etc/apt/sources.list.d/docker.list
  apt-get update -q
  apt-get install -y -q docker-ce docker-ce-cli containerd.io docker-compose-plugin
fi
docker compose version >/dev/null 2>&1 || die "le greffon « docker compose » manque (paquet docker-compose-plugin)."
echo "Docker $(docker --version | cut -d' ' -f3 | tr -d ,) prêt."

say "2/5 Réglages (.env)"
if [ ! -f .env ]; then
  read -rp "Nom de domaine de Pousse (ex. pousse.example.ch) : " DOMAIN
  [ -n "$DOMAIN" ] || die "nom de domaine obligatoire (HTTPS automatique)."
  rand() { openssl rand -base64 "$1" | tr -d '/+=\n' | cut -c1-"$2"; }
  umask 077
  cat > .env <<ENV
DOMAIN=${DOMAIN}
POSTGRES_PASSWORD=$(rand 48 40)
APP_DB_PASSWORD=$(rand 48 40)
APP_SECRET=$(rand 64 64)
# Alertes SMS des capteurs par Brevo (facultatif)
SMS_PROVIDER=
BREVO_API_KEY=
SMS_SENDER=Pousse
ENV
  echo ".env créé (secrets générés, lisible par root seulement)."
else
  echo ".env existant conservé."
fi
DOMAIN=$(grep -E '^DOMAIN=' .env | cut -d= -f2)
IP=$(curl -fsS https://api.ipify.org 2>/dev/null || true)
DNS=$(getent hosts "$DOMAIN" | awk '{print $1}' | head -1 || true)
if [ -n "$IP" ] && [ "$DNS" != "$IP" ]; then
  echo "Attention : ${DOMAIN} pointe vers « ${DNS:-rien} », ce serveur est ${IP}. Le certificat HTTPS ne sera obtenu qu'une fois le DNS corrigé."
fi

say "3/5 Construction et démarrage (quelques minutes la première fois)"
docker compose up -d --build
for i in $(seq 1 60); do
  if docker compose exec -T api wget -qO- http://localhost:3001/health >/dev/null 2>&1; then break; fi
  sleep 2
  [ "$i" -eq 60 ] && die "l'API ne répond pas : docker compose logs api"
done
echo "API en service, migrations appliquées."

say "4/5 Producteur et compte dirigeant"
COUNT=$(docker compose exec -T db psql -U pousse -d pousse -tAc 'select count(*) from tenants' | tr -d '[:space:]')
if [ "$COUNT" = "0" ]; then
  read -rp "Nom de la ferme : " FARM_NAME
  read -rp "Pays (CH ou FR) [CH] : " FARM_COUNTRY
  read -rp "E-mail du dirigeant : " OWNER_EMAIL
  read -rp "Nom du dirigeant : " OWNER_NAME
  docker compose exec -T -e FARM_NAME="$FARM_NAME" -e FARM_COUNTRY="${FARM_COUNTRY:-CH}" -e OWNER_EMAIL="$OWNER_EMAIL" -e OWNER_NAME="$OWNER_NAME" \
    api node --import tsx src/db/create-farm.ts
else
  echo "${COUNT} producteur(s) déjà présent(s) : rien à créer."
fi

say "5/5 Sauvegarde quotidienne"
install -m 0755 deploy/backup.sh /usr/local/bin/pousse-backup
cat > /etc/cron.d/pousse-backup <<CRON
# Sauvegarde de la base Pousse chaque nuit à 2 h 30, 30 jours conservés.
30 2 * * * root POUSSE_DIR=$(pwd) /usr/local/bin/pousse-backup >> /var/log/pousse-backup.log 2>&1
CRON
POUSSE_DIR=$(pwd) /usr/local/bin/pousse-backup

say "Terminé"
echo "Pousse : https://${DOMAIN}"
echo "Mise à jour : sudo ./deploy/update.sh    Sauvegardes : /var/backups/pousse"
