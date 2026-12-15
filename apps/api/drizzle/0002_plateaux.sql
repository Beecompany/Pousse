CREATE TYPE "public"."loss_cause" AS ENUM('mold', 'poor_germination', 'damage', 'pests', 'overgrown', 'other');--> statement-breakpoint
CREATE TYPE "public"."step" AS ENUM('soak', 'sow', 'light', 'harvest');--> statement-breakpoint
CREATE TYPE "public"."tray_status" AS ENUM('planned', 'soaked', 'sown', 'light', 'harvested', 'lost');--> statement-breakpoint
CREATE TABLE "seed_lots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid DEFAULT nullif(current_setting('app.tenant_id', true), '')::uuid NOT NULL,
	"variety_id" uuid NOT NULL,
	"supplier" text NOT NULL,
	"lot_code" text NOT NULL,
	"received_on" date NOT NULL,
	"expires_on" date,
	"germination_percent" numeric(5, 2),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sowings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid DEFAULT nullif(current_setting('app.tenant_id', true), '')::uuid NOT NULL,
	"variety_id" uuid NOT NULL,
	"seed_lot_id" uuid,
	"soak_date" date,
	"sow_date" date NOT NULL,
	"light_date" date NOT NULL,
	"harvest_date" date NOT NULL,
	"tray_count" integer NOT NULL,
	"note" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tray_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid DEFAULT nullif(current_setting('app.tenant_id', true), '')::uuid NOT NULL,
	"tray_id" uuid NOT NULL,
	"step" "step",
	"loss_cause" "loss_cause",
	"weight_grams" numeric(8, 1),
	"note" text,
	"user_id" uuid NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "trays" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid DEFAULT nullif(current_setting('app.tenant_id', true), '')::uuid NOT NULL,
	"sowing_id" uuid NOT NULL,
	"code" text NOT NULL,
	"status" "tray_status" DEFAULT 'planned' NOT NULL,
	"harvest_weight_grams" numeric(8, 1),
	"harvest_lot" text,
	"loss_cause" "loss_cause",
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "varieties" ADD COLUMN "code" text;--> statement-breakpoint
-- Variétés existantes : code provisoire tiré du nom (3 lettres + rang en cas de doublon).
UPDATE "varieties" v SET "code" = x.c FROM (
  SELECT id, upper(left(regexp_replace(name, '[^A-Za-z0-9]', '', 'g') || 'XX', 3))
    || CASE WHEN row_number() OVER w > 1 THEN (row_number() OVER w)::text ELSE '' END AS c
  FROM "varieties"
  WINDOW w AS (PARTITION BY tenant_id, upper(left(regexp_replace(name, '[^A-Za-z0-9]', '', 'g') || 'XX', 3)) ORDER BY created_at)
) x WHERE v.id = x.id;--> statement-breakpoint
ALTER TABLE "varieties" ALTER COLUMN "code" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "seed_lots" ADD CONSTRAINT "seed_lots_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_lots" ADD CONSTRAINT "seed_lots_variety_id_varieties_id_fk" FOREIGN KEY ("variety_id") REFERENCES "public"."varieties"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sowings" ADD CONSTRAINT "sowings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sowings" ADD CONSTRAINT "sowings_variety_id_varieties_id_fk" FOREIGN KEY ("variety_id") REFERENCES "public"."varieties"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sowings" ADD CONSTRAINT "sowings_seed_lot_id_seed_lots_id_fk" FOREIGN KEY ("seed_lot_id") REFERENCES "public"."seed_lots"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sowings" ADD CONSTRAINT "sowings_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tray_events" ADD CONSTRAINT "tray_events_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tray_events" ADD CONSTRAINT "tray_events_tray_id_trays_id_fk" FOREIGN KEY ("tray_id") REFERENCES "public"."trays"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tray_events" ADD CONSTRAINT "tray_events_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trays" ADD CONSTRAINT "trays_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trays" ADD CONSTRAINT "trays_sowing_id_sowings_id_fk" FOREIGN KEY ("sowing_id") REFERENCES "public"."sowings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "sowings_tenant_harvest_idx" ON "sowings" USING btree ("tenant_id","harvest_date");--> statement-breakpoint
CREATE INDEX "tray_events_tray_idx" ON "tray_events" USING btree ("tray_id");--> statement-breakpoint
CREATE UNIQUE INDEX "trays_code_idx" ON "trays" USING btree ("code");--> statement-breakpoint
CREATE INDEX "trays_sowing_idx" ON "trays" USING btree ("sowing_id");--> statement-breakpoint
CREATE UNIQUE INDEX "varieties_tenant_code_idx" ON "varieties" USING btree ("tenant_id","code");--> statement-breakpoint
ALTER TABLE "seed_lots" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "seed_lots" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON "seed_lots"
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
ALTER TABLE "sowings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "sowings" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON "sowings"
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
ALTER TABLE "trays" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "trays" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON "trays"
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
ALTER TABLE "tray_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tray_events" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON "tray_events"
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
