#!/usr/bin/env bash
# Installation de Pousse sur un serveur Debian ou Ubuntu (VPS TGW2027).
# À lancer depuis le dossier du dépôt cloné :  sudo ./deploy/install.sh
# Le script peut être relancé : il garde le .env et les données existants.
# Chaque dossier cloné est une instance séparée (base, sauvegardes, port) :
# /opt/pousse pour la production, /opt/pousse-dev pour les essais.
# Si HestiaCP est présent, le domaine est créé dans Hestia, qui garde le HTTPS.
set -euo pipefail
cd "$(dirname "$0")/.."
INSTANCE=$(basename "$(pwd)")
HESTIA=/usr/local/hestia
HESTIA_MODE=no
[ -x "$HESTIA/bin/v-add-web-domain" ] && HESTIA_MODE=yes
export HESTIA

say() { printf '\n\033[1;32m== %s\033[0m\n' "$*"; }
die() { printf '\n\033[1;31mErreur : %s\033[0m\n' "$*" >&2; exit 1; }
[ "$(id -u)" -eq 0 ] || die "lancez le script avec sudo."

say "1/6 Docker"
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
CV=$(docker compose version --short | sed 's/^v//')
if [ "$HESTIA_MODE" = yes ] && [ "$(printf '%s\n2.24.0\n' "$CV" | sort -V | head -1)" != "2.24.0" ]; then
  die "docker compose ${CV} trop ancien (2.24 minimum) : apt-get install --only-upgrade docker-compose-plugin"
fi
echo "Docker $(docker --version | cut -d' ' -f3 | tr -d ,) prêt, instance « ${INSTANCE} »."
[ "$HESTIA_MODE" = yes ] && echo "HestiaCP détecté : Hestia gardera les ports 80/443 et le HTTPS."

say "2/6 Réglages (.env)"
if [ ! -f .env ]; then
  read -rp "Nom de domaine de cette instance (ex. soft.micropousses.ch) : " DOMAIN
  [ -n "$DOMAIN" ] || die "nom de domaine obligatoire (HTTPS automatique)."
  rand() { openssl rand -base64 "$1" | tr -d '/+=\n' | cut -c1-"$2"; }
  umask 077
  if [ "$HESTIA_MODE" = yes ]; then
    # Premier port libre à partir de 3080 (3080 production, 3081 essais…).
    PORT=3080
    while ss -ltn | awk '{print $4}' | grep -qE "[:.]${PORT}\$" || grep -qs "^WEB_PORT=${PORT}\$" /opt/*/.env; do PORT=$((PORT + 1)); done
    read -rp "Utilisateur Hestia propriétaire du domaine [admin] : " HUSER
    HESTIA_LINES="# HestiaCP : HTTPS par Hestia, Pousse écoute sur 127.0.0.1:WEB_PORT
COMPOSE_FILE=docker-compose.yml:docker-compose.hestia.yml
HESTIA_DOMAIN=${DOMAIN}
HESTIA_USER=${HUSER:-admin}
WEB_PORT=${PORT}"
  else
    HESTIA_LINES=""
  fi
  cat > .env <<ENV
COMPOSE_PROJECT_NAME=${INSTANCE}
DOMAIN=${DOMAIN}
${HESTIA_LINES}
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
env_get() { grep -E "^$1=" .env | cut -d= -f2- || true; }
DOMAIN=$(env_get HESTIA_DOMAIN)
[ -n "$DOMAIN" ] || DOMAIN=$(env_get DOMAIN)
if [ -n "$(env_get HESTIA_DOMAIN)" ]; then
  # Caddy ne sert que du HTTP local ; Hestia fait le HTTPS.
  sed -i 's/^DOMAIN=.*/DOMAIN=:80/' .env
fi
IP=$(curl -fsS https://api.ipify.org 2>/dev/null || true)
DNS=$(getent hosts "$DOMAIN" | awk '{print $1}' | head -1 || true)
if [ -n "$IP" ] && [ "$DNS" != "$IP" ]; then
  echo "Attention : ${DOMAIN} pointe vers « ${DNS:-rien} », ce serveur est ${IP}. Le certificat HTTPS ne sera obtenu qu'une fois le DNS corrigé."
  echo "Avec Cloudflare : mettez l'enregistrement en « DNS only » (nuage gris) pendant l'installation, voir docs/INSTALLATION.md."
fi

say "3/6 Construction et démarrage (quelques minutes la première fois)"
docker compose up -d --build
for i in $(seq 1 60); do
  if docker compose exec -T api wget -qO- http://127.0.0.1:3001/health </dev/null >/dev/null 2>&1; then break; fi
  sleep 2
  [ "$i" -eq 60 ] && die "l'API ne répond pas : docker compose logs api"
done
echo "API en service, migrations appliquées."

say "4/6 Producteur et compte dirigeant"
COUNT=$(docker compose exec -T db psql -U pousse -d pousse -tAc 'select count(*) from tenants' </dev/null | tr -d '[:space:]')
if [ "$COUNT" = "0" ]; then
  read -rp "Nom de la ferme : " FARM_NAME
  read -rp "Pays (CH ou FR) [CH] : " FARM_COUNTRY
  read -rp "E-mail du dirigeant : " OWNER_EMAIL
  read -rp "Nom du dirigeant : " OWNER_NAME
  docker compose exec -T -e FARM_NAME="$FARM_NAME" -e FARM_COUNTRY="${FARM_COUNTRY:-CH}" -e OWNER_EMAIL="$OWNER_EMAIL" -e OWNER_NAME="$OWNER_NAME" \
    api node --import tsx src/db/create-farm.ts </dev/null
else
  echo "${COUNT} producteur(s) déjà présent(s) : rien à créer."
fi

say "5/6 Domaine et HTTPS"
if [ -n "$(env_get HESTIA_DOMAIN)" ]; then
  HUSER=$(env_get HESTIA_USER); PORT=$(env_get WEB_PORT)
  TPL="pousse-${PORT}"
  # Hestia avec Apache : modèles « proxy » de nginx ; Hestia nginx seul : modèles web.
  if grep -qE "^PROXY_SYSTEM='nginx'" "$HESTIA/conf/hestia.conf"; then
    TPL_DIR="$HESTIA/data/templates/web/nginx"; PORTS="proxy"
  else
    TPL_DIR="$HESTIA/data/templates/web/nginx/php-fpm"; PORTS="web"
  fi
  for ext in tpl stpl; do
    sed -e "s/__POUSSE_PORT__/${PORT}/" -e "s/%proxy_port%/%${PORTS}_port%/; s/%proxy_ssl_port%/%${PORTS}_ssl_port%/" \
      "deploy/hestia/pousse.${ext}" > "${TPL_DIR}/${TPL}.${ext}"
  done
  if ! "$HESTIA/bin/v-list-web-domain" "$HUSER" "$DOMAIN" >/dev/null 2>&1; then
    "$HESTIA/bin/v-add-web-domain" "$HUSER" "$DOMAIN" '' yes none
    echo "Domaine ${DOMAIN} créé dans Hestia (utilisateur ${HUSER})."
  else
    echo "Domaine ${DOMAIN} déjà présent dans Hestia."
  fi
  if [ "$PORTS" = proxy ]; then
    "$HESTIA/bin/v-change-web-domain-proxy-tpl" "$HUSER" "$DOMAIN" "$TPL" '' yes
  else
    "$HESTIA/bin/v-change-web-domain-tpl" "$HUSER" "$DOMAIN" "$TPL" yes
  fi
  if grep -F "DOMAIN='${DOMAIN}'" "$HESTIA/data/users/${HUSER}/web.conf" | grep -q "SSL='yes'"; then
    echo "Certificat HTTPS déjà en place."
  elif [ -z "$DNS" ]; then
    echo "Certificat non demandé : ${DOMAIN} n'existe pas encore dans le DNS. Relancez ce script une fois l'enregistrement créé."
  elif "$HESTIA/bin/v-add-letsencrypt-domain" "$HUSER" "$DOMAIN"; then
    "$HESTIA/bin/v-add-web-domain-ssl-force" "$HUSER" "$DOMAIN" yes || true
    echo "Certificat Let's Encrypt obtenu, HTTP redirigé vers HTTPS."
  else
    echo "Attention : certificat non obtenu (DNS pas encore prêt ?). Relancez plus tard :"
    echo "  sudo $HESTIA/bin/v-add-letsencrypt-domain $HUSER $DOMAIN && sudo $HESTIA/bin/v-add-web-domain-ssl-force $HUSER $DOMAIN"
  fi
else
  echo "Caddy (dans Docker) obtient le certificat HTTPS tout seul."
fi

say "6/6 Sauvegarde quotidienne"
install -m 0755 deploy/backup.sh /usr/local/bin/pousse-backup
cat > "/etc/cron.d/${INSTANCE}-backup" <<CRON
# Sauvegarde de la base de l'instance ${INSTANCE} chaque nuit à 2 h 30, 30 jours conservés.
30 2 * * * root POUSSE_DIR=$(pwd) /usr/local/bin/pousse-backup >> /var/log/${INSTANCE}-backup.log 2>&1
CRON
POUSSE_DIR=$(pwd) /usr/local/bin/pousse-backup

say "Terminé"
echo "Pousse : https://${DOMAIN}"
echo "Mise à jour : sudo ./deploy/update.sh    Sauvegardes : /var/backups/${INSTANCE}"
