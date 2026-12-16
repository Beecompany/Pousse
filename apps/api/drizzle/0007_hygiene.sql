CREATE TYPE "public"."check_frequency" AS ENUM('daily', 'weekly', 'monthly');--> statement-breakpoint
CREATE TYPE "public"."sensor_kind" AS ENUM('temperature', 'humidity');--> statement-breakpoint
CREATE TYPE "public"."sensor_state" AS ENUM('ok', 'alert', 'offline');--> statement-breakpoint
CREATE TABLE "hygiene_checklists" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid DEFAULT nullif(current_setting('app.tenant_id', true), '')::uuid NOT NULL,
	"name" text NOT NULL,
	"frequency" "check_frequency" NOT NULL,
	"items" text[] NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hygiene_records" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid DEFAULT nullif(current_setting('app.tenant_id', true), '')::uuid NOT NULL,
	"checklist_id" uuid NOT NULL,
	"period_start" date NOT NULL,
	"date" date NOT NULL,
	"results" text NOT NULL,
	"all_ok" boolean NOT NULL,
	"note" text,
	"corrective_action" text,
	"user_id" uuid NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sensor_alerts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid DEFAULT nullif(current_setting('app.tenant_id', true), '')::uuid NOT NULL,
	"sensor_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"value" numeric(6, 2),
	"started_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	"sms_sent" integer DEFAULT 0 NOT NULL,
	"acknowledged_by" uuid,
	"acknowledged_at" timestamp with time zone,
	"corrective_action" text
);
--> statement-breakpoint
CREATE TABLE "sensor_readings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid DEFAULT nullif(current_setting('app.tenant_id', true), '')::uuid NOT NULL,
	"sensor_id" uuid NOT NULL,
	"value" numeric(6, 2) NOT NULL,
	"at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sensors" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid DEFAULT nullif(current_setting('app.tenant_id', true), '')::uuid NOT NULL,
	"name" text NOT NULL,
	"kind" "sensor_kind" NOT NULL,
	"location" text,
	"token_hash" text NOT NULL,
	"min_value" numeric(6, 2),
	"max_value" numeric(6, 2),
	"delay_minutes" integer DEFAULT 10 NOT NULL,
	"alert_phones" text[] DEFAULT '{}'::text[] NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"last_value" numeric(6, 2),
	"last_at" timestamp with time zone,
	"state" "sensor_state" DEFAULT 'ok' NOT NULL,
	"out_since" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "hygiene_checklists" ADD CONSTRAINT "hygiene_checklists_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hygiene_records" ADD CONSTRAINT "hygiene_records_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hygiene_records" ADD CONSTRAINT "hygiene_records_checklist_id_hygiene_checklists_id_fk" FOREIGN KEY ("checklist_id") REFERENCES "public"."hygiene_checklists"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hygiene_records" ADD CONSTRAINT "hygiene_records_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sensor_alerts" ADD CONSTRAINT "sensor_alerts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sensor_alerts" ADD CONSTRAINT "sensor_alerts_sensor_id_sensors_id_fk" FOREIGN KEY ("sensor_id") REFERENCES "public"."sensors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sensor_alerts" ADD CONSTRAINT "sensor_alerts_acknowledged_by_users_id_fk" FOREIGN KEY ("acknowledged_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sensor_readings" ADD CONSTRAINT "sensor_readings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sensor_readings" ADD CONSTRAINT "sensor_readings_sensor_id_sensors_id_fk" FOREIGN KEY ("sensor_id") REFERENCES "public"."sensors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sensors" ADD CONSTRAINT "sensors_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "hygiene_records_period_idx" ON "hygiene_records" USING btree ("checklist_id","period_start");--> statement-breakpoint
CREATE INDEX "sensor_alerts_sensor_idx" ON "sensor_alerts" USING btree ("sensor_id","started_at");--> statement-breakpoint
CREATE INDEX "sensor_readings_sensor_at_idx" ON "sensor_readings" USING btree ("sensor_id","at");--> statement-breakpoint
ALTER TABLE "hygiene_checklists" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "hygiene_checklists" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON "hygiene_checklists"
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)--> statement-breakpoint
ALTER TABLE "hygiene_records" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "hygiene_records" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON "hygiene_records"
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)--> statement-breakpoint
ALTER TABLE "sensors" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "sensors" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON "sensors"
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)--> statement-breakpoint
ALTER TABLE "sensor_readings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "sensor_readings" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON "sensor_readings"
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)--> statement-breakpoint
ALTER TABLE "sensor_alerts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "sensor_alerts" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON "sensor_alerts"
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
