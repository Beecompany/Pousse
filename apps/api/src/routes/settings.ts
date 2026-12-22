import { operationsSettingsSchema } from '@pousse/shared';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { withTenant } from '../db/client';
import { tenants } from '../db/schema';
import { HttpError } from '../lib/errors';
import { farmOf } from '../lib/farm';

/** Règles de commande et de récolte (dirigeant). */
export async function settingsRoutes(app: FastifyInstance) {
  app.addHook('preHandler', app.requireAuth);
  app.addHook('preHandler', async (req) => {
    if (req.auth.role !== 'owner') throw new HttpError(403, 'forbidden');
  });

  app.get('/settings/operations', async (req) =>
    withTenant(app.db, req.auth.tenantId, async (tx) => {
      const { tenant: t } = await farmOf(tx);
      return { orderCutoffDaysBefore: t.orderCutoffDaysBefore, orderCutoffHour: t.orderCutoffHour, harvestLeadDays: t.harvestLeadDays };
    }),
  );

  app.put('/settings/operations', async (req) => {
    const body = operationsSettingsSchema.safeParse(req.body);
    if (!body.success) throw new HttpError(400, 'invalid_input', { issues: body.error.issues });
    await withTenant(app.db, req.auth.tenantId, (tx) => tx.update(tenants).set(body.data).where(eq(tenants.id, req.auth.tenantId)));
    return { ok: true };
  });
}
