CREATE TABLE "shelf_levels" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid DEFAULT nullif(current_setting('app.tenant_id', true), '')::uuid NOT NULL,
	"code" text NOT NULL,
	"room" text NOT NULL,
	"rack" text NOT NULL,
	"level" integer NOT NULL,
	"capacity" integer DEFAULT 4 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "tray_events" ADD COLUMN "shelf_level_id" uuid;--> statement-breakpoint
ALTER TABLE "trays" ADD COLUMN "shelf_level_id" uuid;--> statement-breakpoint
ALTER TABLE "trays" ADD COLUMN "placed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "shelf_levels" ADD CONSTRAINT "shelf_levels_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "shelf_levels_code_idx" ON "shelf_levels" USING btree ("code");--> statement-breakpoint
CREATE UNIQUE INDEX "shelf_levels_position_idx" ON "shelf_levels" USING btree ("tenant_id","room","rack","level");--> statement-breakpoint
ALTER TABLE "tray_events" ADD CONSTRAINT "tray_events_shelf_level_id_shelf_levels_id_fk" FOREIGN KEY ("shelf_level_id") REFERENCES "public"."shelf_levels"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trays" ADD CONSTRAINT "trays_shelf_level_id_shelf_levels_id_fk" FOREIGN KEY ("shelf_level_id") REFERENCES "public"."shelf_levels"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "trays_shelf_level_idx" ON "trays" USING btree ("shelf_level_id");--> statement-breakpoint
ALTER TABLE "shelf_levels" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "shelf_levels" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON "shelf_levels"
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
