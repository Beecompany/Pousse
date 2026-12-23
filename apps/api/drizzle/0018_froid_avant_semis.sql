ALTER TYPE "public"."step" ADD VALUE 'cold' BEFORE 'soak';--> statement-breakpoint
ALTER TYPE "public"."tray_status" ADD VALUE 'chilled' BEFORE 'soaked';--> statement-breakpoint
ALTER TABLE "sowings" ADD COLUMN "cold_date" date;--> statement-breakpoint
ALTER TABLE "varieties" ADD COLUMN "cold_days" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
-- Variétés déjà créées depuis le catalogue : reprendre le froid de la fiche
-- (milieu de la fourchette, arrondi au jour supérieur). FORCE est levé le temps
-- de la mise à jour, car le propriétaire des tables n'a pas de producteur courant.
ALTER TABLE "varieties" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "seed_catalog" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
UPDATE "varieties" v SET "cold_days" = ceil(((c."cold_days"->>'min')::numeric + (c."cold_days"->>'max')::numeric) / 2)::int
FROM "seed_catalog" c WHERE c."id" = v."seed_catalog_id" AND jsonb_typeof(c."cold_days") = 'object';--> statement-breakpoint
ALTER TABLE "varieties" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "seed_catalog" FORCE ROW LEVEL SECURITY;
