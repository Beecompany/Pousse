ALTER TABLE "customers" ADD COLUMN "siren" text;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "siren" text;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "bic" text;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "legal_form" text;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "registration" text;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "vat_on_debits" boolean DEFAULT false NOT NULL;