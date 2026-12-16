import type { FastifyInstance } from 'fastify';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { withTenant } from '../db/client';
import { tenants } from '../db/schema';
import { runSync } from '../lib/crm';
import { HttpError } from '../lib/errors';
import { farmOf } from '../lib/farm';
import { decryptSecret, encryptSecret, maskSecret } from '../lib/secrets';

/** undefined : inchangé ; null ou "" : supprimer ; texte : nouvelle clé. */
const secretField = z.string().trim().max(500).nullable().optional();
const settingsSchema = z.object({
  hubspotToken: secretField,
  brevoKey: secretField,
  brevoListId: z.number().int().positive().nullable().optional(),
});

/** Réglages HubSpot et Brevo, synchronisation manuelle (dirigeant). */
export async function integrationRoutes(app: FastifyInstance) {
  app.addHook('preHandler', app.requireAuth);
  app.addHook('preHandler', async (req) => {
    if (req.auth.role !== 'owner') throw new HttpError(403, 'forbidden');
  });

  app.get('/settings/integrations', async (req) =>
    withTenant(app.db, req.auth.tenantId, async (tx) => {
      const { tenant: t } = await farmOf(tx);
      const mask = (enc: string | null) => {
        if (!enc) return null;
        try {
          return maskSecret(decryptSecret(enc));
        } catch {
          return '••••';
        }
      };
      return {
        hubspot: mask(t.hubspotTokenEnc),
        brevo: mask(t.brevoKeyEnc),
        brevoListId: t.brevoListId,
        lastSyncAt: t.lastSyncAt,
        lastSyncReport: t.lastSyncReport ? JSON.parse(t.lastSyncReport) : null,
      };
    }),
  );

  app.put('/settings/integrations', async (req) => {
    const body = settingsSchema.safeParse(req.body);
    if (!body.success) throw new HttpError(400, 'invalid_input', { issues: body.error.issues });
    const d = body.data;
    const enc = (v: string | null | undefined) => (v === undefined ? undefined : v ? encryptSecret(v) : null);
    await withTenant(app.db, req.auth.tenantId, (tx) =>
      tx
        .update(tenants)
        .set({ hubspotTokenEnc: enc(d.hubspotToken), brevoKeyEnc: enc(d.brevoKey), brevoListId: d.brevoListId })
        .where(eq(tenants.id, req.auth.tenantId)),
    );
    return { ok: true };
  });

  app.post('/integrations/sync', async (req) => withTenant(app.db, req.auth.tenantId, (tx) => runSync(tx, app.fetchFn)));
}
