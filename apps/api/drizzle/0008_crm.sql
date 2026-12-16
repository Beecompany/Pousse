ALTER TABLE "orders" ADD COLUMN "hubspot_deal_id" text;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "hubspot_token_enc" text;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "brevo_key_enc" text;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "brevo_list_id" integer;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "last_sync_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "last_sync_report" text;