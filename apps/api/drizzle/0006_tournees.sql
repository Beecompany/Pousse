CREATE TYPE "public"."route_status" AS ENUM('planned', 'in_progress', 'done');--> statement-breakpoint
CREATE TABLE "delivery_proofs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid DEFAULT nullif(current_setting('app.tenant_id', true), '')::uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"recipient" text,
	"signature_png" "bytea",
	"photo" "bytea",
	"photo_type" text,
	"latitude" double precision,
	"longitude" double precision,
	"note" text,
	"user_id" uuid NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "delivery_proofs_order_id_unique" UNIQUE("order_id")
);
--> statement-breakpoint
CREATE TABLE "delivery_routes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid DEFAULT nullif(current_setting('app.tenant_id', true), '')::uuid NOT NULL,
	"date" date NOT NULL,
	"name" text NOT NULL,
	"driver_id" uuid,
	"start_time" text NOT NULL,
	"status" "route_status" DEFAULT 'planned' NOT NULL,
	"distance_km" numeric(8, 1),
	"end_time" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "latitude" double precision;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "longitude" double precision;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "route_id" uuid;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "stop_position" integer;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "eta" text;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "depot_lat" double precision;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "depot_lng" double precision;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "route_start_time" text DEFAULT '07:00' NOT NULL;--> statement-breakpoint
ALTER TABLE "delivery_proofs" ADD CONSTRAINT "delivery_proofs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_proofs" ADD CONSTRAINT "delivery_proofs_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_proofs" ADD CONSTRAINT "delivery_proofs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_routes" ADD CONSTRAINT "delivery_routes_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_routes" ADD CONSTRAINT "delivery_routes_driver_id_users_id_fk" FOREIGN KEY ("driver_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "delivery_routes_tenant_date_idx" ON "delivery_routes" USING btree ("tenant_id","date");--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_route_id_delivery_routes_id_fk" FOREIGN KEY ("route_id") REFERENCES "public"."delivery_routes"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_routes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "delivery_routes" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON "delivery_routes"
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)--> statement-breakpoint
ALTER TABLE "delivery_proofs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "delivery_proofs" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON "delivery_proofs"
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
