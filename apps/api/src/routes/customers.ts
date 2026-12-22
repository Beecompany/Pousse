import { customerInputSchema, negotiatedPriceInputSchema, passwordResetSchema, portalInviteSchema, STAFF_ROLES } from '@pousse/shared';
import { and, asc, eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { withTenant } from '../db/client';
import { customerPrices, customers, memberships, sessions, users } from '../db/schema';
import { hashPassword } from '../lib/auth';
import { HttpError } from '../lib/errors';
import { resetPassword } from '../lib/passwords';

const isUniqueViolation = (e: unknown) =>
  typeof e === 'object' && e !== null && 'cause' in e && (e.cause as { code?: string })?.code === '23505';

/** Clients, prix négociés et accès au portail (M6). Écriture réservée au dirigeant. */
export async function customerRoutes(app: FastifyInstance) {
  app.addHook('preHandler', app.requireAuth);
  app.addHook('preHandler', async (req) => {
    if (!STAFF_ROLES.includes(req.auth.role)) throw new HttpError(403, 'forbidden');
    if (req.method !== 'GET' && req.auth.role !== 'owner') throw new HttpError(403, 'forbidden');
  });

  app.get('/customers', async (req) =>
    withTenant(app.db, req.auth.tenantId, (tx) => tx.select().from(customers).orderBy(asc(customers.name))),
  );

  app.get<{ Params: { id: string } }>('/customers/:id', async (req) =>
    withTenant(app.db, req.auth.tenantId, async (tx) => {
      const [c] = await tx.select().from(customers).where(eq(customers.id, req.params.id));
      if (!c) throw new HttpError(404, 'not_found');
      const prices = await tx.select().from(customerPrices).where(eq(customerPrices.customerId, c.id));
      const portalUsers = await tx
        .select({ id: users.id, name: users.name, email: users.email })
        .from(memberships)
        .innerJoin(users, eq(users.id, memberships.userId))
        .where(and(eq(memberships.customerId, c.id), eq(memberships.tenantId, req.auth.tenantId)));
      return { ...c, prices, portalUsers };
    }),
  );

  const save = async (tenantId: string, id: string | null, raw: unknown) => {
    const body = customerInputSchema.safeParse(raw);
    if (!body.success) throw new HttpError(400, 'invalid_input', { issues: body.error.issues });
    try {
      const [row] = await withTenant(app.db, tenantId, (tx) =>
        id
          ? tx.update(customers).set(body.data).where(eq(customers.id, id)).returning()
          : tx.insert(customers).values(body.data).returning(),
      );
      if (!row) throw new HttpError(404, 'not_found');
      return row;
    } catch (e) {
      if (isUniqueViolation(e)) throw new HttpError(409, 'duplicate_name');
      throw e;
    }
  };

  app.post('/customers', async (req, reply) => reply.code(201).send(await save(req.auth.tenantId, null, req.body)));
  app.put<{ Params: { id: string } }>('/customers/:id', async (req) => save(req.auth.tenantId, req.params.id, req.body));

  app.post<{ Params: { id: string } }>('/customers/:id/prices', async (req, reply) => {
    const body = negotiatedPriceInputSchema.safeParse(req.body);
    if (!body.success) throw new HttpError(400, 'invalid_input', { issues: body.error.issues });
    const row = await withTenant(app.db, req.auth.tenantId, async (tx) => {
      const [c] = await tx.select({ id: customers.id }).from(customers).where(eq(customers.id, req.params.id));
      if (!c) throw new HttpError(404, 'not_found');
      const [p] = await tx.insert(customerPrices).values({ ...body.data, customerId: c.id }).returning();
      return p;
    });
    return reply.code(201).send(row);
  });

  app.delete<{ Params: { id: string; priceId: string } }>('/customers/:id/prices/:priceId', async (req) => {
    await withTenant(app.db, req.auth.tenantId, (tx) =>
      tx.delete(customerPrices).where(and(eq(customerPrices.id, req.params.priceId), eq(customerPrices.customerId, req.params.id))),
    );
    return { ok: true };
  });

  /** Ouvre l'accès au portail B2B pour un contact du client. */
  app.post('/portal-users', async (req, reply) => {
    const body = portalInviteSchema.safeParse(req.body);
    if (!body.success) throw new HttpError(400, 'invalid_input', { issues: body.error.issues });
    const { customerId, name, email, password } = body.data;
    const [c] = await withTenant(app.db, req.auth.tenantId, (tx) =>
      tx.select({ id: customers.id }).from(customers).where(eq(customers.id, customerId)),
    );
    if (!c) throw new HttpError(404, 'customer_not_found');
    const user = await app.db.transaction(async (tx) => {
      const [existing] = await tx.select().from(users).where(eq(sql`lower(${users.email})`, email.toLowerCase()));
      const u = existing ?? (await tx.insert(users).values({ email, name, passwordHash: await hashPassword(password) }).returning())[0]!;
      const [m] = await tx.select().from(memberships).where(and(eq(memberships.userId, u.id), eq(memberships.tenantId, req.auth.tenantId)));
      if (m) throw new HttpError(409, 'already_member');
      await tx.insert(memberships).values({ userId: u.id, tenantId: req.auth.tenantId, role: 'customer', customerId });
      return { id: u.id, name: u.name, email: u.email, existing: !!existing };
    });
    return reply.code(201).send(user);
  });

  app.post<{ Params: { userId: string } }>('/portal-users/:userId/password', async (req) => {
    const body = passwordResetSchema.safeParse(req.body);
    if (!body.success || !z.uuid().safeParse(req.params.userId).success) throw new HttpError(400, 'invalid_input');
    return resetPassword(app.db, req.auth.tenantId, req.params.userId, 'customer', body.data.password);
  });

  /** Retire l'accès au portail et ferme les sessions ouvertes. */
  app.delete<{ Params: { userId: string } }>('/portal-users/:userId', async (req) => {
    if (!z.uuid().safeParse(req.params.userId).success) throw new HttpError(404, 'not_found');
    const [m] = await app.db
      .delete(memberships)
      .where(and(eq(memberships.tenantId, req.auth.tenantId), eq(memberships.userId, req.params.userId), eq(memberships.role, 'customer')))
      .returning();
    if (!m) throw new HttpError(404, 'not_found');
    await app.db.delete(sessions).where(and(eq(sessions.userId, req.params.userId), eq(sessions.tenantId, req.auth.tenantId)));
    return { ok: true };
  });
}
