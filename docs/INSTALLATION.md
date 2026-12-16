# Installer Pousse sur le serveur

Cible : un VPS Debian 12 ou Ubuntu 22.04/24.04, 2 Go de RAM au moins, 20 Go de disque,
ports 80 et 443 ouverts, et un nom de domaine (ex. `pousse.example.ch`) dont l'enregistrement
DNS A pointe vers le serveur. Le HTTPS est obtenu automatiquement (Caddy, Let's Encrypt).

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
5. installe la sauvegarde quotidienne (2 h 30, 30 jours gardés dans `/var/backups/pousse`).

Ensuite : connectez-vous sur `https://<domaine>`, changez le mot de passe (« Mon compte »),
remplissez Paramètres (coordonnées, IBAN, TVA), ajoutez l'équipe, les variétés et le catalogue.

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

- Seuls les ports 80 et 443 sont publiés ; la base et l'API restent dans le réseau Docker.
- Conseillé : pare-feu (`ufw allow OpenSSH && ufw allow 80,443/tcp && ufw enable`), connexion SSH
  par clé uniquement, mises à jour automatiques du système (`unattended-upgrades`).
- `APP_SECRET` chiffre les clés HubSpot et Brevo : le perdre oblige à les ressaisir ; ne pas le
  changer une fois en service.
