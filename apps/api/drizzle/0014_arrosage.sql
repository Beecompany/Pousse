CREATE TYPE "public"."irrigation_result" AS ENUM('ok', 'no_water', 'no_drain', 'leak', 'aborted');--> statement-breakpoint
CREATE TABLE "irrigation_commands" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid DEFAULT nullif(current_setting('app.tenant_id', true), '')::uuid NOT NULL,
	"shelf_level_id" uuid NOT NULL,
	"hold_seconds" integer NOT NULL,
	"requested_by" uuid NOT NULL,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"done_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "irrigation_controllers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid DEFAULT nullif(current_setting('app.tenant_id', true), '')::uuid NOT NULL,
	"name" text NOT NULL,
	"token_hash" text NOT NULL,
	"channels" integer DEFAULT 16 NOT NULL,
	"max_fill_seconds" integer DEFAULT 180 NOT NULL,
	"drain_minutes" integer DEFAULT 40 NOT NULL,
	"alert_phones" text[] DEFAULT '{}'::text[] NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"last_seen_at" timestamp with time zone,
	"offline" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "irrigation_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid DEFAULT nullif(current_setting('app.tenant_id', true), '')::uuid NOT NULL,
	"controller_id" uuid NOT NULL,
	"ref" text NOT NULL,
	"channel" integer NOT NULL,
	"shelf_level_id" uuid,
	"started_at" timestamp with time zone NOT NULL,
	"full_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"drained_at" timestamp with time zone,
	"liters" numeric(8, 2),
	"result" "irrigation_result" NOT NULL,
	"command_id" uuid,
	"sms_sent" integer DEFAULT 0 NOT NULL,
	"acknowledged_by" uuid,
	"acknowledged_at" timestamp with time zone,
	"corrective_action" text
);
--> statement-breakpoint
ALTER TABLE "shelf_levels" ADD COLUMN "irrigation_controller_id" uuid;--> statement-breakpoint
ALTER TABLE "shelf_levels" ADD COLUMN "irrigation_channel" integer;--> statement-breakpoint
ALTER TABLE "shelf_levels" ADD COLUMN "irrigation_enabled" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "varieties" ADD COLUMN "water_per_day" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "varieties" ADD COLUMN "water_hold_minutes" integer DEFAULT 5 NOT NULL;--> statement-breakpoint
ALTER TABLE "varieties" ADD COLUMN "water_stop_hours" integer DEFAULT 12 NOT NULL;--> statement-breakpoint
ALTER TABLE "irrigation_commands" ADD CONSTRAINT "irrigation_commands_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "irrigation_commands" ADD CONSTRAINT "irrigation_commands_shelf_level_id_shelf_levels_id_fk" FOREIGN KEY ("shelf_level_id") REFERENCES "public"."shelf_levels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "irrigation_commands" ADD CONSTRAINT "irrigation_commands_requested_by_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "irrigation_controllers" ADD CONSTRAINT "irrigation_controllers_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "irrigation_events" ADD CONSTRAINT "irrigation_events_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "irrigation_events" ADD CONSTRAINT "irrigation_events_controller_id_irrigation_controllers_id_fk" FOREIGN KEY ("controller_id") REFERENCES "public"."irrigation_controllers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "irrigation_events" ADD CONSTRAINT "irrigation_events_shelf_level_id_shelf_levels_id_fk" FOREIGN KEY ("shelf_level_id") REFERENCES "public"."shelf_levels"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "irrigation_events" ADD CONSTRAINT "irrigation_events_command_id_irrigation_commands_id_fk" FOREIGN KEY ("command_id") REFERENCES "public"."irrigation_commands"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "irrigation_events" ADD CONSTRAINT "irrigation_events_acknowledged_by_users_id_fk" FOREIGN KEY ("acknowledged_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "irrigation_events_ref_idx" ON "irrigation_events" USING btree ("controller_id","ref");--> statement-breakpoint
CREATE INDEX "irrigation_events_started_idx" ON "irrigation_events" USING btree ("tenant_id","started_at");--> statement-breakpoint
ALTER TABLE "shelf_levels" ADD CONSTRAINT "shelf_levels_irrigation_controller_id_irrigation_controllers_id_fk" FOREIGN KEY ("irrigation_controller_id") REFERENCES "public"."irrigation_controllers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "shelf_levels_channel_idx" ON "shelf_levels" USING btree ("irrigation_controller_id","irrigation_channel");--> statement-breakpoint
ALTER TABLE "irrigation_controllers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "irrigation_controllers" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON "irrigation_controllers"
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "irrigation_commands" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "irrigation_commands" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON "irrigation_commands"
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "irrigation_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "irrigation_events" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON "irrigation_events"
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
