# Pousse

Logiciel intégré de gestion pour producteurs de micropousses : planification des semis,
plateaux et traçabilité, stocks, commandes et portail B2B, livraisons, facturation
Suisse et France, hygiène, tableau de bord. Conçu pour Micropousses Charmey,
multi-producteurs dès le départ.

Cahier des charges : `logiciel/Cahier des charges logiciel micropousses v1.md` (fichiers du projet).

## Architecture

| Dossier | Rôle |
|---|---|
| `apps/web` | Interface React installable (PWA), tablette et smartphone. Menu : `src/lib/nav.ts`, cadre : `src/components/Shell.tsx`, couleurs des thèmes sombre et clair : début de `src/styles.css` |
| `apps/api` | API Fastify, PostgreSQL via Drizzle |
| `packages/shared` | Types, validations et calculs métier communs (rétro-planning…) |
| `deploy/`, `docker-compose.yml` | Déploiement Docker sur le VPS (Caddy, HTTPS automatique) |

**Isolation entre producteurs.** Chaque table métier porte `tenant_id` et une politique
Row Level Security. L'API se connecte avec le rôle `pousse_app`, non propriétaire des
tables, et n'accède aux données que via `withTenant()` (`apps/api/src/db/client.ts`).
Toute nouvelle table métier doit recevoir sa politique dans une migration.

## Avancement

- Socle : producteurs isolés, connexion, rôles, PWA installable.
- Configuration guidée : 16 étapes (10 nécessaires, 6 facultatives), état déduit des données
  déjà saisies, reprise à la première étape incomplète, réservée au dirigeant.
- Variétés et paramètres de culture ; rétro-planning d'une récolte.
- Semis et plateaux : étiquettes QR (PDF 62 × 29 mm), scan par étape (douchette ou caméra),
  pertes avec cause, lot de récolte du jour, tâches du jour sur la tablette.
- Gantt des cultures et charge de travail par jour, en heures et en % (100 % = 8 h par personne) :
  étapes, soin quotidien et conditionnement des commandes ; temps réglables, signalés comme
  estimations tant qu'ils ne sont pas changés (`packages/shared/src/workload.ts`).
- Stocks : lots de semences (premier périmé premier sorti), consommables déduits au semis,
  réceptions, inventaires, alertes sur la consommation prévue à 14 jours.

- Ventes : produits et mélanges, grilles de prix, remises volume, prix négociés, clients,
  commandes internes et récurrentes, planification des semis depuis les commandes,
  portail B2B (prix du client, heure limite, modification et annulation).
- Préparation et livraison : liste de récolte par lot, bon de livraison, étiquettes de boîtes
  (lot du jour, DLC), emballages déduits, refus à la livraison, traçabilité lot → clients.
- Facturation : factures avec QR-facture suisse (référence QR ou RF), par livraison ou
  mensuelle, avoirs, paiements manuels et import camt.054, relances à 3 niveaux, journal
  des ventes CSV pour la fiduciaire.
- Tournées : une tournée par zone, ordre optimisé (plus proche voisin + 2-opt), heures
  d'arrivée et retard sur créneau, livreur attribué, itinéraire, localisation des adresses
  (geo.admin.ch, Base Adresse Nationale). Appli livreur : arrêts, navigation, refus,
  signature, photo, position GPS, envoi différé hors réseau.
- Hygiène : listes de contrôle (jour, semaine, mois), non-conformités avec mesure
  corrective, capteurs de température et d'humidité (envoi par jeton), alertes SMS
  après un délai hors plage, capteur muet, registre CSV pour l'inspection.
- HubSpot et Brevo : clients → entreprises et contacts, commandes livrées → affaires,
  import des entreprises converties en clients ; contacts Brevo avec attributs de vente.
  Clés chiffrées (APP_SECRET), synchronisation la nuit ou à la demande.
- Tableau de bord (dirigeant, comptable) : CA, coûts, marge, plateaux, encours ;
  coût de revient par variété (semences au prix du lot, consommables, main-d'œuvre,
  frais fixes), pertes et rendement, marges par variété et par client, évolution
  mensuelle réel / objectifs du business plan.
- Serveur MCP (`/api/mcp`, Streamable HTTP sans état) : Claude consulte le tableau de bord,
  les commandes, les tâches, les semis à prévoir, les alertes de stock, l'hygiène et les
  factures ouvertes ; avec un jeton « lecture et écriture », il crée des commandes et
  planifie des semis. Jetons personnels créés dans Paramètres (révocables), passés en
  en-tête `Authorization: Bearer pt_…` ou dans l'adresse `/api/mcp/<jeton>` pour les
  connecteurs personnalisés de Claude. Les outils appellent l'API REST avec le même jeton.
- Équipe et comptes : le dirigeant crée les comptes (cultivateur, préparateur, livreur,
  comptable) ; chacun change son mot de passe ; connexions limitées après 10 échecs.
- Prévisions : ventes par variété et jour de livraison (moyenne pondérée des 8 dernières
  semaines, même jour de semaine, tendance du dernier mois bornée), comparées aux commandes ;
  option « inclure les prévisions » dans les semis à prévoir ; outil MCP `get_sales_forecast`.
- Catalogue de semences : 99 références Golinucci Organic (86 fiches de culture du site, prix 2026,
  43 analyses de laboratoire), chargées depuis `apps/api/src/data/golinucci-2026.json` ; création de
  variétés avec durées, coût des semences converti, et estimations signalées par un astérisque
  (`estimated_fields`) tant qu'elles ne sont pas remplacées par une mesure.
- France : producteur FR en euros, TVA 5,5 %, mentions obligatoires (SIREN, forme et capital,
  RCS, catégorie d'opération, pénalités et indemnité de 40 €, franchise 293 B, option débits),
  SIREN des clients ; factures et avoirs au format Factur-X EN 16931 (PDF/A-3 avec XML
  embarqué, polices DejaVu incluses) validés par Mustang (veraPDF + schematron), XML seul
  pour la plateforme agréée ; export des écritures au format FEC.

## Développement

```sh
pnpm install
cp .env.example .env
# PostgreSQL 16 local avec les rôles pousse (propriétaire) et pousse_app
pnpm db:migrate && pnpm db:seed   # ferme de démo : demo@pousse.local / demo-pousse-2027
pnpm dev                          # API :3001, interface :5173
pnpm test                         # tests unitaires et d'intégration (base requise)
```

Les textes de l'interface sont dans `apps/web/src/i18n/fr.json`.

## Déploiement

Voir [docs/INSTALLATION.md](docs/INSTALLATION.md) : `sudo ./deploy/install.sh` installe Docker,
génère les secrets, démarre PostgreSQL, l'API et Caddy (HTTPS), crée la ferme et son dirigeant
(`src/db/create-farm.ts`) et programme la sauvegarde quotidienne. Mises à jour :
`sudo ./deploy/update.sh`. Les migrations s'appliquent au démarrage de l'API.
