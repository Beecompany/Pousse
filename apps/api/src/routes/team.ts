import { passwordChangeSchema, passwordResetSchema, teamMemberInputSchema, teamRoleSchema } from '@pousse/shared';
import { and, asc, eq, ne, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { memberships, sessions, users } from '../db/schema';
import { hashPassword, SESSION_COOKIE, sha256, verifyPassword } from '../lib/auth';
import { HttpError } from '../lib/errors';
import { resetPassword } from '../lib/passwords';

/**
 * Équipe du producteur (dirigeant) et mot de passe de chacun.
 * Tables sans RLS (comptes partagés entre producteurs) : toujours filtrer par tenant.
 */
export async function teamRoutes(app: FastifyInstance) {
  app.addHook('preHandler', app.requireAuth);

  app.post('/auth/password', async (req) => {
    const body = passwordChangeSchema.safeParse(req.body);
    if (!body.success) throw new HttpError(400, 'invalid_input', { issues: body.error.issues });
    const [u] = await app.db.select().from(users).where(eq(users.id, req.auth.userId));
    if (!u || !(await verifyPassword(u.passwordHash, body.data.current))) throw new HttpError(400, 'wrong_password');
    await app.db.update(users).set({ passwordHash: await hashPassword(body.data.next) }).where(eq(users.id, u.id));
    // Les autres sessions sont fermées ; celle-ci reste ouverte.
    const current = req.cookies[SESSION_COOKIE];
    await app.db
      .delete(sessions)
      .where(and(eq(sessions.userId, u.id), current ? ne(sessions.tokenHash, sha256(current)) : undefined));
    return { ok: true };
  });

  const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const ownerOnly = async (req: { auth: { role: string }; params: unknown }) => {
    if (req.auth.role !== 'owner') throw new HttpError(403, 'forbidden');
    const userId = (req.params as { userId?: string } | undefined)?.userId;
    if (userId !== undefined && !uuidRe.test(userId)) throw new HttpError(404, 'not_found');
  };

  app.get('/team', { preHandler: ownerOnly }, async (req) =>
    app.db
      .select({ userId: users.id, name: users.name, email: users.email, role: memberships.role, since: memberships.createdAt })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(and(eq(memberships.tenantId, req.auth.tenantId), ne(memberships.role, 'customer')))
      .orderBy(asc(users.name)),
  );

  app.post('/team', { preHandler: ownerOnly }, async (req, reply) => {
    const body = teamMemberInputSchema.safeParse(req.body);
    if (!body.success) throw new HttpError(400, 'invalid_input', { issues: body.error.issues });
    const { name, email, role, password } = body.data;
    const out = await app.db.transaction(async (tx) => {
      const [existing] = await tx.select().from(users).where(eq(sql`lower(${users.email})`, email.toLowerCase()));
      // Un compte existant (autre producteur) garde son mot de passe.
      const u = existing ?? (await tx.insert(users).values({ email, name, passwordHash: await hashPassword(password) }).returning())[0]!;
      const [m] = await tx.select().from(memberships).where(and(eq(memberships.userId, u.id), eq(memberships.tenantId, req.auth.tenantId)));
      if (m) throw new HttpError(409, 'already_member');
      await tx.insert(memberships).values({ userId: u.id, tenantId: req.auth.tenantId, role });
      return { userId: u.id, name: u.name, email: u.email, role, existing: Boolean(existing) };
    });
    return reply.code(201).send(out);
  });

  app.put<{ Params: { userId: string } }>('/team/:userId', { preHandler: ownerOnly }, async (req) => {
    const body = teamRoleSchema.safeParse(req.body);
    if (!body.success) throw new HttpError(400, 'invalid_input');
    if (req.params.userId === req.auth.userId) throw new HttpError(409, 'cannot_change_self');
    const [m] = await app.db
      .update(memberships)
      .set({ role: body.data.role })
      .where(and(eq(memberships.tenantId, req.auth.tenantId), eq(memberships.userId, req.params.userId), ne(memberships.role, 'customer')))
      .returning();
    if (!m) throw new HttpError(404, 'not_found');
    return { ok: true };
  });

  /** Mot de passe oublié : le dirigeant en donne un nouveau. */
  app.post<{ Params: { userId: string } }>('/team/:userId/password', { preHandler: ownerOnly }, async (req) => {
    const body = passwordResetSchema.safeParse(req.body);
    if (!body.success) throw new HttpError(400, 'invalid_input');
    if (req.params.userId === req.auth.userId) throw new HttpError(409, 'use_account_page');
    return resetPassword(app.db, req.auth.tenantId, req.params.userId, 'team', body.data.password);
  });

  app.delete<{ Params: { userId: string } }>('/team/:userId', { preHandler: ownerOnly }, async (req) => {
    if (req.params.userId === req.auth.userId) throw new HttpError(409, 'cannot_change_self');
    const [m] = await app.db
      .delete(memberships)
      .where(and(eq(memberships.tenantId, req.auth.tenantId), eq(memberships.userId, req.params.userId), ne(memberships.role, 'customer')))
      .returning();
    if (!m) throw new HttpError(404, 'not_found');
    await app.db.delete(sessions).where(and(eq(sessions.userId, req.params.userId), eq(sessions.tenantId, req.auth.tenantId)));
    return { ok: true };
  });
}
