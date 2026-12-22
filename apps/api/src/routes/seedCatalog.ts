import { canManageCatalog, cultivationFromSheet, seedCatalogVarietiesSchema, STAFF_ROLES } from '@pousse/shared';
import { asc, desc, eq } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { withTenant } from '../db/client';
import { seedCatalog, tenants, varieties } from '../db/schema';
import { HttpError } from '../lib/errors';
import { createVarietiesFromCatalog, importGolinucci } from '../lib/seedCatalog';

const canEdit = async (req: FastifyRequest) => {
  if (!canManageCatalog(req.auth.role)) throw new HttpError(403, 'forbidden');
};

/** Catalogue de semences du fournisseur : fiches, prix et création de variétés. */
export async function seedCatalogRoutes(app: FastifyInstance) {
  app.addHook('preHandler', app.requireAuth);
  app.addHook('preHandler', async (req) => {
    if (!STAFF_ROLES.includes(req.auth.role)) throw new HttpError(403, 'forbidden');
  });

  app.get('/seed-catalog', async (req) => {
    const rows = await withTenant(app.db, req.auth.tenantId, (tx) =>
      tx
        .select({ entry: seedCatalog, varietyId: varieties.id })
        .from(seedCatalog)
        .leftJoin(varieties, eq(varieties.seedCatalogId, seedCatalog.id))
        .orderBy(desc(seedCatalog.priority), asc(seedCatalog.name)),
    );
    return rows.map(({ entry, varietyId }) => ({ ...entry, varietyId, proposal: cultivationFromSheet(entry) }));
  });

  app.post('/seed-catalog/import', { preHandler: canEdit }, async (req) => ({
    imported: await withTenant(app.db, req.auth.tenantId, importGolinucci),
  }));

  app.post('/seed-catalog/varieties', { preHandler: canEdit }, async (req) => {
    const body = seedCatalogVarietiesSchema.safeParse(req.body);
    if (!body.success) throw new HttpError(400, 'invalid_input', { issues: body.error.issues });
    return withTenant(app.db, req.auth.tenantId, async (tx) => {
      const [tenant] = await tx.select({ currency: tenants.currency }).from(tenants).where(eq(tenants.id, req.auth.tenantId));
      return createVarietiesFromCatalog(tx, body.data, tenant!.currency);
    });
  });
}
