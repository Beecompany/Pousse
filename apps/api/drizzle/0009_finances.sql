CREATE TABLE "bp_targets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid DEFAULT nullif(current_setting('app.tenant_id', true), '')::uuid NOT NULL,
	"month" text NOT NULL,
	"revenue" numeric(12, 2) DEFAULT 0 NOT NULL,
	"trays" integer DEFAULT 0 NOT NULL,
	"costs" numeric(12, 2) DEFAULT 0 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "seed_lots" ADD COLUMN "cost_per_kg" numeric(10, 2);--> statement-breakpoint
ALTER TABLE "stock_items" ADD COLUMN "unit_cost" numeric(12, 5);--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "labour_hourly_rate" numeric(8, 2) DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "labour_minutes_per_tray" numeric(6, 2) DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "monthly_overhead" numeric(10, 2) DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "bp_targets" ADD CONSTRAINT "bp_targets_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "bp_targets_tenant_month_idx" ON "bp_targets" USING btree ("tenant_id","month");--> statement-breakpoint
ALTER TABLE "bp_targets" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "bp_targets" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON "bp_targets"
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
