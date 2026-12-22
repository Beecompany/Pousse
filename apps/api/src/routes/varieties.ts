import { canManageCatalog, type CultivationField, STAFF_ROLES, varietyInputSchema } from '@pousse/shared';
import { asc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { withTenant } from '../db/client';
import { varieties } from '../db/schema';

const isUniqueViolation = (e: unknown) =>
  typeof e === 'object' && e !== null && 'cause' in e && (e.cause as { code?: string })?.code === '23505';

export async function varietyRoutes(app: FastifyInstance) {
  app.addHook('preHandler', app.requireAuth);
  app.addHook('preHandler', async (req, reply) => {
    if (!STAFF_ROLES.includes(req.auth.role)) return reply.code(403).send({ error: 'forbidden' });
  });

  app.get('/varieties', async (req) =>
    withTenant(app.db, req.auth.tenantId, (tx) => tx.select().from(varieties).orderBy(asc(varieties.name))),
  );

  app.post('/varieties', async (req, reply) => {
    if (!canManageCatalog(req.auth.role)) return reply.code(403).send({ error: 'forbidden' });
    const body = varietyInputSchema.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'invalid_input', issues: body.error.issues });
    try {
      const [row] = await withTenant(app.db, req.auth.tenantId, (tx) =>
        tx.insert(varieties).values(body.data).returning(),
      );
      return reply.code(201).send(row);
    } catch (e) {
      if (isUniqueViolation(e)) return reply.code(409).send({ error: 'duplicate_name' });
      throw e;
    }
  });

  app.put<{ Params: { id: string } }>('/varieties/:id', async (req, reply) => {
    if (!canManageCatalog(req.auth.role)) return reply.code(403).send({ error: 'forbidden' });
    const body = varietyInputSchema.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'invalid_input', issues: body.error.issues });
    const [row] = await withTenant(app.db, req.auth.tenantId, async (tx) => {
      const [before] = await tx.select().from(varieties).where(eq(varieties.id, req.params.id));
      if (!before) return [];
      // Une valeur corrigée à la main n'est plus une estimation.
      const estimatedFields = before.estimatedFields.filter((f) => {
        const k = f as CultivationField;
        return before[k] === body.data[k];
      });
      return tx.update(varieties).set({ ...body.data, estimatedFields }).where(eq(varieties.id, req.params.id)).returning();
    });
    if (!row) return reply.code(404).send({ error: 'not_found' });
    return row;
  });
}
