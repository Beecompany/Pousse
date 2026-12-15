-- current_setting renvoie '' (et non NULL) après une transaction sur une connexion réutilisée : nullif évite une erreur de conversion.
-- Isolation par producteur (Row Level Security).
-- L'API se connecte avec le rôle pousse_app, qui n'est pas propriétaire des
-- tables : les politiques s'appliquent toujours. FORCE s'applique aussi au
-- propriétaire, par sécurité.

-- Rôle applicatif (créé ici s'il n'existe pas, le mot de passe est réglé à l'installation).
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pousse_app') THEN
    CREATE ROLE pousse_app LOGIN;
  END IF;
END $$;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO pousse_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO pousse_app;
--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO pousse_app;
--> statement-breakpoint
ALTER TABLE "sites" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "sites" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "sites"
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "varieties" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "varieties" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "varieties"
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
