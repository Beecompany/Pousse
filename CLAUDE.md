# Pousse : règles pour Claude

- Répondre et commenter en français. Code et noms techniques en anglais, textes d'interface dans `apps/web/src/i18n/fr.json`.
- Toute table métier : colonne `tenant_id` + politique RLS dans une migration (voir `drizzle/0001_rls.sql`, `0002_plateaux.sql`).
- Accès aux données métier uniquement via `withTenant()`. Ne jamais envoyer la réponse HTTP dans le rappel de `withTenant` : renvoyer la valeur, ou lancer `HttpError`, puis répondre après la transaction (sinon le client peut lire avant la validation).
- Calculs métier purs (planification, TVA, factures…) dans `packages/shared`, avec tests.
- Avant de pousser : `pnpm -r typecheck && pnpm -r test` (PostgreSQL local migré requis pour `apps/api`).
