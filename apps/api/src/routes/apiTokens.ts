import { apiTokenInputSchema } from '@pousse/shared';
import { and, desc, eq, isNull } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { withTenant } from '../db/client';
import { apiTokens, users } from '../db/schema';
import { createApiToken } from '../lib/apiTokens';
import { HttpError } from '../lib/errors';

/** Jetons personnels : le dirigeant les crée pour Claude (MCP) ou des scripts. */
export async function apiTokenRoutes(app: FastifyInstance) {
  app.addHook('preHandler', app.requireAuth);
  app.addHook('preHandler', async (req) => {
    if (req.auth.role !== 'owner') throw new HttpError(403, 'forbidden');
  });

  app.get('/api-tokens', async (req) =>
    withTenant(app.db, req.auth.tenantId, (tx) =>
      tx
        .select({
          id: apiTokens.id,
          name: apiTokens.name,
          scope: apiTokens.scope,
          user: users.name,
          lastUsedAt: apiTokens.lastUsedAt,
          createdAt: apiTokens.createdAt,
        })
        .from(apiTokens)
        .innerJoin(users, eq(users.id, apiTokens.userId))
        .where(isNull(apiTokens.revokedAt))
        .orderBy(desc(apiTokens.createdAt)),
    ),
  );

  app.post('/api-tokens', async (req, reply) => {
    const body = apiTokenInputSchema.safeParse(req.body);
    if (!body.success) throw new HttpError(400, 'invalid_input', { issues: body.error.issues });
    const created = await createApiToken(app.db, req.auth.tenantId, req.auth.userId, body.data.name, body.data.scope);
    return reply.code(201).send(created);
  });

  app.delete<{ Params: { id: string } }>('/api-tokens/:id', async (req) => {
    if (!/^[0-9a-f-]{36}$/i.test(req.params.id)) throw new HttpError(404, 'not_found');
    const [row] = await withTenant(app.db, req.auth.tenantId, (tx) =>
      tx
        .update(apiTokens)
        .set({ revokedAt: new Date().toISOString() })
        .where(and(eq(apiTokens.id, req.params.id), isNull(apiTokens.revokedAt)))
        .returning({ id: apiTokens.id }),
    );
    if (!row) throw new HttpError(404, 'not_found');
    return { ok: true };
  });
}
