import { canManageCatalog, cultivationFromSheet, seedCatalogVarietiesSchema, STAFF_ROLES } from '@pousse/shared';
import { asc, desc, eq } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { withTenant } from '../db/client';
import { seedCatalog, tenants, varieties } from '../db/schema';
import { HttpError } from '../lib/errors';
import { seedPhoto, seedPhotoUrl, seedPhotoVersion } from '../lib/seedPhotos';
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
    return rows.map(({ entry, varietyId }) => {
      const url = seedPhotoUrl(entry);
      return { ...entry, varietyId, photoVersion: url && seedPhotoVersion(url), proposal: cultivationFromSheet(entry) };
    });
  });

  app.get<{ Params: { id: string } }>('/seed-catalog/:id/photo', async (req, reply) => {
    if (!z.uuid().safeParse(req.params.id).success) throw new HttpError(404, 'photo_not_found');
    const [entry] = await withTenant(app.db, req.auth.tenantId, (tx) =>
      tx.select({ supplier: seedCatalog.supplier, supplierName: seedCatalog.supplierName }).from(seedCatalog).where(eq(seedCatalog.id, req.params.id)),
    );
    const url = entry && seedPhotoUrl(entry);
    if (!url) throw new HttpError(404, 'photo_not_found');
    const photo = await seedPhoto(url).catch((err: unknown) => {
      req.log.warn({ err, url }, 'photo de semence indisponible');
      throw new HttpError(502, 'photo_unavailable');
    });
    // L'adresse porte une version (?v=) : le navigateur peut garder la photo.
    return reply.type('image/webp').header('cache-control', 'private, max-age=2592000').send(photo);
  });

  app.post('/seed-catalog/import', { preHandler: canEdit }, async (req) =>
    withTenant(app.db, req.auth.tenantId, importGolinucci),
  );

  app.post('/seed-catalog/varieties', { preHandler: canEdit }, async (req) => {
    const body = seedCatalogVarietiesSchema.safeParse(req.body);
    if (!body.success) throw new HttpError(400, 'invalid_input', { issues: body.error.issues });
    return withTenant(app.db, req.auth.tenantId, async (tx) => {
      const [tenant] = await tx.select({ currency: tenants.currency }).from(tenants).where(eq(tenants.id, req.auth.tenantId));
      return createVarietiesFromCatalog(tx, body.data, tenant!.currency);
    });
  });
}
