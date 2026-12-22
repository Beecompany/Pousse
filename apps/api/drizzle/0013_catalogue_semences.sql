CREATE TABLE "seed_catalog" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid DEFAULT nullif(current_setting('app.tenant_id', true), '')::uuid NOT NULL,
	"supplier" text NOT NULL,
	"supplier_name" text NOT NULL,
	"name" text NOT NULL,
	"code" text NOT NULL,
	"botanical_name" text,
	"reference" text,
	"priority" boolean DEFAULT false NOT NULL,
	"sheet_url" text,
	"sheet_note" text,
	"cold_days" jsonb,
	"soak_hours" jsonb,
	"dark_days" jsonb,
	"total_days" jsonb,
	"estimate" jsonb,
	"currency" char(3) NOT NULL,
	"price_year" integer NOT NULL,
	"packs" jsonb NOT NULL,
	"lab_reports" jsonb NOT NULL,
	"retrieved_on" date NOT NULL
);
--> statement-breakpoint
ALTER TABLE "varieties" ADD COLUMN "seed_catalog_id" uuid;--> statement-breakpoint
ALTER TABLE "varieties" ADD COLUMN "estimated_fields" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "seed_catalog" ADD CONSTRAINT "seed_catalog_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "seed_catalog_tenant_name_idx" ON "seed_catalog" USING btree ("tenant_id","supplier","supplier_name");--> statement-breakpoint
ALTER TABLE "varieties" ADD CONSTRAINT "varieties_seed_catalog_id_seed_catalog_id_fk" FOREIGN KEY ("seed_catalog_id") REFERENCES "public"."seed_catalog"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seed_catalog" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "seed_catalog" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON "seed_catalog"
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
