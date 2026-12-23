import { randomUUID } from 'node:crypto';
import { testMail } from '@pousse/shared';
import type { FastifyInstance } from 'fastify';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { withTenant } from '../db/client';
import { tenants, users } from '../db/schema';
import { runSync } from '../lib/crm';
import { HttpError } from '../lib/errors';
import { farmOf } from '../lib/farm';
import { mailAccount, sendMail } from '../lib/mail';
import { decryptSecret, encryptSecret, maskSecret } from '../lib/secrets';

/** undefined : inchangé ; null ou "" : supprimer ; texte : nouvelle clé. */
const secretField = z.string().trim().max(500).nullable().optional();
const settingsSchema = z.object({
  hubspotToken: secretField,
  brevoKey: secretField,
  brevoListId: z.number().int().positive().nullable().optional(),
  mailSenderEmail: z.email().max(160).nullable().optional(),
  mailSenderName: z.string().trim().max(70).nullable().optional(),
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
        mailSenderEmail: t.mailSenderEmail,
        mailSenderName: t.mailSenderName,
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
        .set({ hubspotTokenEnc: enc(d.hubspotToken), brevoKeyEnc: enc(d.brevoKey), brevoListId: d.brevoListId, mailSenderEmail: d.mailSenderEmail, mailSenderName: d.mailSenderName })
        .where(eq(tenants.id, req.auth.tenantId)),
    );
    return { ok: true };
  });

  /** E-mail d'essai, envoyé à l'adresse de connexion du dirigeant seulement. */
  app.post('/settings/mail/test', async (req) => {
    const { account, to, farm } = await withTenant(app.db, req.auth.tenantId, async (tx) => {
      const { tenant, party } = await farmOf(tx);
      const [u] = await tx.select({ email: users.email, name: users.name }).from(users).where(eq(users.id, req.auth.userId));
      return { account: mailAccount(tenant), to: u!, farm: party.name };
    });
    const r = await sendMail(app.fetchFn, account, { ...testMail(farm), to, idempotencyKey: randomUUID() });
    if (r.status !== 'sent') throw new HttpError(502, r.code, { detail: r.detail });
    return { to: to.email };
  });

  app.post('/integrations/sync', async (req) => withTenant(app.db, req.auth.tenantId, (tx) => runSync(tx, app.fetchFn)));
}
