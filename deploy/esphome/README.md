# Cartes d'arrosage (ESPHome)

Configuration des cartes qui pilotent l'arrosage automatique par niveau
d'étagère (note « Pilotage arrosage bacs 10x20 », décisions du 22.12.2026).

**Pas encore testée sur le matériel.** La configuration est validée par
`esphome config` et la logique (`arrosage.h`) par un test sur PC ; le câblage,
les adresses I2C et l'étalonnage du débitmètre se vérifient à la réception.

## Principe

- Une carte ESP32 16 voies (Kincony KC868-A16 ou équivalent) par groupe de 16
  niveaux. Sortie *n* = électrovanne NF du niveau branché sur la sortie *n*
  dans Pousse (page **Arrosage**, colonne « Carte et sortie »).
- HT3 (GPIO14) : relais de la **vanne générale** NF, ouverte seulement pendant
  un arrosage. HT1 (GPIO32) : **sonde de fuite** au sol. HT2 (GPIO33) :
  **débitmètre** à impulsions.
- Entrées 1 à 16 : **capteur de niveau** capacitif de chaque bac (plein / vide).
- Chaque minute, la carte lit son programme (`GET /api/irrigation/program`) et
  envoie ses comptes rendus (`POST /api/irrigation/events`). Elle arrose seule,
  une sortie à la fois, même si Internet tombe (tant qu'elle reste alimentée).

Un arrosage : vanne générale + vanne du niveau ouvertes → le capteur voit
l'eau (sinon, après « remplissage maximal » : alerte **pas d'eau**) → maintien
au trop-plein pendant la durée du profil → vannes fermées → le bac se vide par
son orifice (sinon, après « vidange maximale » : alerte **pas de vidange**).
Une fuite au sol ferme tout et bloque la carte jusqu'au bouton « Réarmer après
fuite » (page web locale de la carte).

## Mise en service

1. Dans Pousse, page **Arrosage** : « Ajouter une carte d'arrosage ». Copier
   le jeton affiché (une seule fois).
2. Ici : `cp secrets.example.yaml secrets.yaml`, y coller `Bearer <jeton>`.
   Adapter `name` et `pousse_url` en tête de `arrosage.yaml`.
3. Brancher la carte en USB et flasher : `esphome run arrosage.yaml`
   (ensuite, mises à jour par le réseau).
4. Dans Pousse, attribuer à chaque niveau sa carte et sa sortie.
5. Essai en eau niveau par niveau avec le bouton « Arroser » de la page
   Arrosage ; régler « remplissage maximal » et « vidange maximale » d'après
   les temps observés ; étalonner `pulses_per_liter` avec un seau de 10 L.

## En attendant le matériel : simulateur

```bash
POUSSE_URL=https://dev.micropousses.ch IRRIGATION_TOKEN=<jeton> SIM_SPEED=60 \
  pnpm --filter @pousse/api irrigation:sim
```

Il se comporte comme la carte : il lit le programme, exécute les arrosages
dus et les arrosages manuels, et envoie les comptes rendus.
`SIM_FAIL=2:no_water` force une panne sur la sortie 2 pour essayer les
alertes SMS. `SIM_ONCE=1` fait un seul passage.

## Test de la logique sur PC

```bash
curl -sSLo /tmp/ArduinoJson.h https://github.com/bblanchon/ArduinoJson/releases/download/v6.21.5/ArduinoJson-v6.21.5.h
g++ -std=c++17 -Itest -I. -I/tmp test/test.cpp -o /tmp/arrosage-test && /tmp/arrosage-test
```
