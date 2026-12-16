import { addDays, orderInputSchema, recurringInputSchema, STAFF_ROLES } from '@pousse/shared';
import { and, asc, eq, gte, inArray, lte, ne, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { withTenant } from '../db/client';
import { customers, orders, recurringOrderLines, recurringOrders } from '../db/schema';
import { todayIso } from '../lib/dates';
import { HttpError } from '../lib/errors';
import { cancelOrder, createOrder, getOrder, orderLinesOf, updateOrder } from '../lib/orders';
import { generateRecurringOrders } from '../lib/recurring';

const isIsoDate = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
const orderUpdateSchema = orderInputSchema.omit({ customerId: true });

/** Commandes internes et récurrentes (M7). */
export async function orderRoutes(app: FastifyInstance) {
  app.addHook('preHandler', app.requireAuth);
  app.addHook('preHandler', async (req) => {
    if (!STAFF_ROLES.includes(req.auth.role)) throw new HttpError(403, 'forbidden');
    if (req.method !== 'GET' && req.auth.role === 'driver') throw new HttpError(403, 'forbidden');
  });

  app.get<{ Querystring: { from?: string; to?: string; customerId?: string; withLines?: string } }>('/orders', async (req) => {
    const from = req.query.from ?? todayIso();
    const to = req.query.to ?? addDays(from, 14);
    if (!isIsoDate(from) || !isIsoDate(to)) throw new HttpError(400, 'invalid_input');
    return withTenant(app.db, req.auth.tenantId, async (tx) => {
      await generateRecurringOrders(tx, req.auth.userId);
      const list = await tx
        .select({
          id: orders.id,
          number: orders.number,
          customerId: orders.customerId,
          customer: customers.name,
          deliveryDate: orders.deliveryDate,
          status: orders.status,
          source: orders.source,
          totalExclVat: orders.totalExclVat,
          note: orders.note,
        })
        .from(orders)
        .innerJoin(customers, eq(customers.id, orders.customerId))
        .where(
          and(
            gte(orders.deliveryDate, from),
            lte(orders.deliveryDate, to),
            req.query.customerId ? eq(orders.customerId, req.query.customerId) : undefined,
          ),
        )
        .orderBy(asc(orders.deliveryDate), asc(customers.name));
      if (req.query.withLines !== '1') return list;
      const lines = await orderLinesOf(tx, list.map((o) => o.id));
      return list.map((o) => ({ ...o, lines: lines.filter((l) => l.orderId === o.id) }));
    });
  });

  app.get<{ Params: { id: string } }>('/orders/:id', async (req) =>
    withTenant(app.db, req.auth.tenantId, (tx) => getOrder(tx, req.params.id)),
  );

  app.post('/orders', async (req, reply) => {
    const body = orderInputSchema.safeParse(req.body);
    if (!body.success) throw new HttpError(400, 'invalid_input', { issues: body.error.issues });
    const row = await withTenant(app.db, req.auth.tenantId, (tx) => createOrder(tx, body.data, 'internal', req.auth.userId));
    return reply.code(201).send(row);
  });

  app.put<{ Params: { id: string } }>('/orders/:id', async (req) => {
    const body = orderUpdateSchema.safeParse(req.body);
    if (!body.success) throw new HttpError(400, 'invalid_input', { issues: body.error.issues });
    return withTenant(app.db, req.auth.tenantId, (tx) => updateOrder(tx, req.params.id, body.data));
  });

  app.post<{ Params: { id: string } }>('/orders/:id/cancel', async (req) =>
    withTenant(app.db, req.auth.tenantId, (tx) => cancelOrder(tx, req.params.id)),
  );

  // --- Récurrents ---------------------------------------------------------

  app.get('/recurring', async (req) =>
    withTenant(app.db, req.auth.tenantId, async (tx) => {
      const list = await tx
        .select({
          id: recurringOrders.id,
          customerId: recurringOrders.customerId,
          customer: customers.name,
          weekday: recurringOrders.weekday,
          startDate: recurringOrders.startDate,
          endDate: recurringOrders.endDate,
          paused: recurringOrders.paused,
          skipDates: recurringOrders.skipDates,
        })
        .from(recurringOrders)
        .innerJoin(customers, eq(customers.id, recurringOrders.customerId))
        .orderBy(asc(customers.name), asc(recurringOrders.weekday));
      const lines = list.length
        ? await tx.select().from(recurringOrderLines).where(inArray(recurringOrderLines.recurringId, list.map((r) => r.id)))
        : [];
      return list.map((r) => ({
        ...r,
        lines: lines.filter((l) => l.recurringId === r.id).map(({ productId, quantity }) => ({ productId, quantity })),
      }));
    }),
  );

  app.post('/recurring', async (req, reply) => {
    const body = recurringInputSchema.safeParse(req.body);
    if (!body.success) throw new HttpError(400, 'invalid_input', { issues: body.error.issues });
    const { lines, ...rule } = body.data;
    const row = await withTenant(app.db, req.auth.tenantId, async (tx) => {
      const [r] = await tx.insert(recurringOrders).values(rule).returning();
      await tx.insert(recurringOrderLines).values(lines.map((l) => ({ ...l, recurringId: r!.id })));
      const generated = await generateRecurringOrders(tx, req.auth.userId);
      return { ...r!, lines, generated };
    });
    return reply.code(201).send(row);
  });

  /** Modifie le modèle ; les commandes futures encore modifiables sont recréées. */
  app.put<{ Params: { id: string } }>('/recurring/:id', async (req) => {
    const body = recurringInputSchema.safeParse(req.body);
    if (!body.success) throw new HttpError(400, 'invalid_input', { issues: body.error.issues });
    const { lines, ...rule } = body.data;
    return withTenant(app.db, req.auth.tenantId, async (tx) => {
      const [r] = await tx.update(recurringOrders).set(rule).where(eq(recurringOrders.id, req.params.id)).returning();
      if (!r) throw new HttpError(404, 'not_found');
      await tx.delete(recurringOrderLines).where(eq(recurringOrderLines.recurringId, r.id));
      await tx.insert(recurringOrderLines).values(lines.map((l) => ({ ...l, recurringId: r.id })));
      await tx
        .delete(orders)
        .where(and(eq(orders.recurringId, r.id), eq(orders.status, 'confirmed'), gte(orders.deliveryDate, todayIso())));
      const generated = await generateRecurringOrders(tx, req.auth.userId);
      return { ...r, lines, generated };
    });
  });

  const pauseSchema = z.object({ paused: z.boolean() });
  app.post<{ Params: { id: string } }>('/recurring/:id/pause', async (req) => {
    const body = pauseSchema.safeParse(req.body);
    if (!body.success) throw new HttpError(400, 'invalid_input');
    return withTenant(app.db, req.auth.tenantId, async (tx) => {
      const [r] = await tx.update(recurringOrders).set(body.data).where(eq(recurringOrders.id, req.params.id)).returning();
      if (!r) throw new HttpError(404, 'not_found');
      if (body.data.paused) {
        // Les commandes futures pas encore préparées sont annulées.
        await tx
          .update(orders)
          .set({ status: 'cancelled', updatedAt: new Date() })
          .where(and(eq(orders.recurringId, r.id), eq(orders.status, 'confirmed'), gte(orders.deliveryDate, todayIso())));
      } else {
        await generateRecurringOrders(tx, req.auth.userId);
      }
      return r;
    });
  });

  /** Saute une semaine : la date est exclue et sa commande annulée si elle existe. */
  const skipSchema = z.object({ date: z.iso.date() });
  app.post<{ Params: { id: string } }>('/recurring/:id/skip', async (req) => {
    const body = skipSchema.safeParse(req.body);
    if (!body.success) throw new HttpError(400, 'invalid_input');
    return withTenant(app.db, req.auth.tenantId, async (tx) => {
      const [r] = await tx
        .update(recurringOrders)
        .set({ skipDates: sql`array_append(array_remove(${recurringOrders.skipDates}, ${body.data.date}::date), ${body.data.date}::date)` })
        .where(eq(recurringOrders.id, req.params.id))
        .returning();
      if (!r) throw new HttpError(404, 'not_found');
      await tx
        .update(orders)
        .set({ status: 'cancelled', updatedAt: new Date() })
        .where(and(eq(orders.recurringId, r.id), eq(orders.deliveryDate, body.data.date), ne(orders.status, 'cancelled'), eq(orders.status, 'confirmed')));
      return r;
    });
  });
}
