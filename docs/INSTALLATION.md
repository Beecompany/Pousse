# Installer Pousse sur le serveur

Cible : un VPS Debian 12 ou Ubuntu 22.04/24.04, 2 Go de RAM au moins, 20 Go de disque,
ports 80 et 443 ouverts, et un nom de domaine (ex. `pousse.example.ch`) dont l'enregistrement
DNS A pointe vers le serveur. Le HTTPS est obtenu automatiquement (Caddy, Let's Encrypt).

Si le serveur a déjà **HestiaCP** (cas de TGW2027), voir aussi « Serveur avec HestiaCP » :
le script le détecte et s'y adapte tout seul.

## 1. Récupérer le code

Le dépôt est privé : sur le serveur, connectez-vous avec un compte GitHub qui y a accès
(jeton personnel en lecture seule, ou clé de déploiement).

```sh
sudo mkdir -p /opt/pousse && sudo chown "$USER" /opt/pousse
git clone https://github.com/Beecompany/pousse.git /opt/pousse
cd /opt/pousse
```

## 2. Lancer l'installation

```sh
sudo ./deploy/install.sh
```

Le script :

1. installe Docker s'il manque ;
2. crée `.env` avec des secrets aléatoires (base de données, `APP_SECRET`) et le domaine demandé ;
3. construit et démarre les trois services (PostgreSQL, API, interface + HTTPS) ; les migrations
   de la base sont appliquées au démarrage de l'API ;
4. crée la ferme et le compte dirigeant (mot de passe initial affiché une seule fois) ;
5. avec HestiaCP : crée le domaine dans Hestia, le relie à Pousse et obtient le certificat ;
6. installe la sauvegarde quotidienne (2 h 30, 30 jours gardés dans `/var/backups/pousse`).

Ensuite : connectez-vous sur `https://<domaine>`, changez le mot de passe (« Mon compte »),
remplissez Paramètres (coordonnées, IBAN, TVA), ajoutez l'équipe, les variétés et le catalogue.

## Serveur avec HestiaCP

HestiaCP occupe déjà les ports 80 et 443 avec son nginx. Pousse ne les prend donc pas :

```
navigateur ──HTTPS──> nginx de Hestia (certificat Let's Encrypt géré par Hestia)
                         └──> 127.0.0.1:3080  Pousse (Docker : interface, API, base)
```

- **Aucun dossier à créer dans Hestia.** Le code et les données restent dans `/opt/pousse`
  (hors de `/home/<utilisateur>/web`). Le dossier `public_html` que Hestia crée pour le
  domaine n'est pas utilisé.
- Le script crée le domaine (ex. `soft.micropousses.ch`) chez l'utilisateur Hestia indiqué
  (par défaut `admin`), sans alias `www`, installe un modèle nginx `pousse-3080` qui renvoie
  vers Pousse, demande le certificat Let's Encrypt et force le HTTPS. Le domaine apparaît
  ensuite dans l'onglet Web de Hestia ; n'y changez pas le modèle nginx.
- Avant de lancer le script : créer l'enregistrement DNS A du sous-domaine vers le serveur
  (chez Cloudflare pour `micropousses.ch` : voir « DNS chez Cloudflare »).
  Si le DNS n'est pas prêt, le script donne la commande pour obtenir le certificat plus tard.
- Pare-feu : rien à ouvrir, Pousse n'écoute que sur 127.0.0.1. Si un redémarrage du pare-feu
  de Hestia coupe le réseau des conteneurs (Pousse inaccessible, erreur 502), lancer
  `sudo systemctl restart docker`.
- Docker Compose 2.24 au moins est demandé (le script vérifie).

À la main, sans le script : ajouter le domaine dans Hestia, copier `deploy/hestia/pousse.tpl`
et `pousse.stpl` dans `/usr/local/hestia/data/templates/web/nginx/` en remplaçant
`__POUSSE_PORT__` par `3080`, choisir ce modèle comme « Proxy Template » du domaine, activer
SSL + Let's Encrypt, puis dans `.env` : `COMPOSE_FILE=docker-compose.yml:docker-compose.hestia.yml`,
`DOMAIN=:80`, `WEB_PORT=3080`.

## DNS chez Cloudflare

1. Dans Cloudflare, zone `micropousses.ch`, DNS > Records > Add record : type `A`, nom `soft`
   (et `dev` pour l'instance d'essais), adresse IPv4 du serveur, **Proxy status : DNS only**
   (nuage gris). Attendre qu'il réponde : `getent hosts soft.micropousses.ch` sur le serveur.
2. Lancer l'installation : Hestia obtient le certificat Let's Encrypt directement.
3. Vérifier `https://soft.micropousses.ch` (cadenas, connexion).
4. Facultatif, pour cacher l'adresse du serveur et profiter de la protection Cloudflare :
   - SSL/TLS > Overview : mode **Full (strict)** (jamais « Flexible », qui ferait des boucles de
     redirection) ;
   - repasser l'enregistrement en **Proxied** (nuage orange).

   Les renouvellements Let's Encrypt de Hestia passent alors par Cloudflare sans réglage de plus.
   Pour un souci de certificat, repasser en nuage gris le temps de relancer
   `v-add-letsencrypt-domain`.

Ce qui est déjà prévu côté Pousse :
- l'API répond `Cache-Control: private, no-store` (factures PDF, exports jamais mis en cache par
  Cloudflare) ; `index.html` et `sw.js` sont toujours revérifiés, les fichiers `/assets` hachés
  sont mis en cache longtemps : une mise à jour est visible tout de suite ;
- l'adresse IP réelle des visiteurs est connue (Hestia lit `CF-Connecting-IP`), donc la limite de
  tentatives de connexion vise le bon appareil et non Cloudflare ;
- Pousse n'utilise pas de WebSocket et les envois restent sous la limite de 100 Mo de Cloudflare.

À éviter dans Cloudflare : « Rocket Loader », « Cache Everything » ou une règle de cache sur
`/api/*`, « Email Address Obfuscation » (modifie les pages). Le capteur de température envoie
ses mesures en HTTPS vers `/api/...` : s'il est bloqué par « Bot Fight Mode », désactiver ce
réglage ou laisser le nuage gris.

## Deux instances : production et essais

Chaque dossier cloné est une instance complète et séparée (sa base, ses secrets, ses
sauvegardes `/var/backups/<dossier>`, son port). Conseillé : une instance d'essais pour
vérifier chaque nouvelle version avant la production.

```sh
sudo mkdir -p /opt/pousse-dev && sudo chown "$USER" /opt/pousse-dev
git clone https://github.com/Beecompany/pousse.git /opt/pousse-dev
cd /opt/pousse-dev && sudo ./deploy/install.sh     # domaine : dev.micropousses.ch
```

Avec Hestia, le script prend le port libre suivant (3081). Les deux instances partagent
seulement le serveur : environ 300 Mo de mémoire en plus. Sur l'instance d'essais, ne pas
saisir les clés HubSpot, Brevo ni SMS de production. Pour essayer une version précise :
`git switch <branche>` puis `sudo ./deploy/update.sh` dans `/opt/pousse-dev`.

## Réglages facultatifs (`.env`)

| Variable | Rôle |
|---|---|
| `SMS_PROVIDER=brevo`, `BREVO_API_KEY`, `SMS_SENDER` | Alertes SMS des capteurs (sinon écrites dans le journal) |

Après modification : `sudo docker compose up -d`.

## Mises à jour

```sh
cd /opt/pousse && sudo ./deploy/update.sh
```

Sauvegarde, récupération de la dernière version, reconstruction et redémarrage (une minute
d'interruption environ).

## Sauvegardes et restauration

Les sauvegardes sont sur le même serveur : copiez régulièrement `/var/backups/pousse` ailleurs
(rclone vers un stockage suisse, ou la sauvegarde de l'hébergeur).

Restauration d'une sauvegarde :

```sh
cd /opt/pousse
sudo docker compose stop api
gunzip -c /var/backups/pousse/pousse-AAAAMMJJ-HHMM.sql.gz \
  | sudo docker compose exec -T db sh -c 'dropdb -U pousse pousse && createdb -U pousse pousse && psql -q -U pousse pousse'
sudo docker compose start api
```

## Diagnostic

```sh
sudo docker compose ps            # état des services
sudo docker compose logs -f api   # journal de l'API
sudo docker compose logs web      # certificat HTTPS, accès
```

## Sécurité

- Seuls les ports 80 et 443 sont publiés (avec Hestia : aucun, Pousse écoute sur 127.0.0.1) ;
  la base et l'API restent dans le réseau Docker.
- Sans Hestia, conseillé : pare-feu (`ufw allow OpenSSH && ufw allow 80,443/tcp && ufw enable`), connexion SSH
  par clé uniquement, mises à jour automatiques du système (`unattended-upgrades`).
- `APP_SECRET` chiffre les clés HubSpot et Brevo : le perdre oblige à les ressaisir ; ne pas le
  changer une fois en service.
