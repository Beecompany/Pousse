import { isBeforeCutoff, isoWeekday, portalOrderInputSchema, resolvePrice } from '@pousse/shared';
import { and, asc, desc, eq, gte, ne } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { type Tx, withTenant } from '../db/client';
import { customerPrices, customers, orders, priceListItems, products, tenants, volumeDiscounts } from '../db/schema';
import { todayIso } from '../lib/dates';
import { HttpError } from '../lib/errors';
import { cancelOrder, createOrder, getOrder, orderLinesOf, updateOrder } from '../lib/orders';

/** Heure locale à Charmey, « AAAA-MM-JJTHH:MM ». */
function nowLocal(now = new Date()) {
  const p = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Zurich',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const g = (t: string) => p.find((x) => x.type === t)!.value;
  return `${g('year')}-${g('month')}-${g('day')}T${g('hour')}:${g('minute')}`;
}

/**
 * Portail B2B (M7) : le client ne voit que ses prix et ses commandes, et
 * commande ou modifie jusqu'à l'heure limite.
 */
export async function portalRoutes(app: FastifyInstance) {
  app.addHook('preHandler', app.requireAuth);
  app.addHook('preHandler', async (req) => {
    if (req.auth.role !== 'customer' || !req.auth.customerId) throw new HttpError(403, 'forbidden');
  });

  const context = async (tx: Tx, tenantId: string, customerId: string) => {
    const [t] = await tx.select().from(tenants).where(eq(tenants.id, tenantId));
    const [c] = await tx.select().from(customers).where(eq(customers.id, customerId));
    if (!t || !c || !c.active) throw new HttpError(403, 'forbidden');
    return { tenant: t, customer: c, rule: { daysBefore: t.orderCutoffDaysBefore, hour: t.orderCutoffHour } };
  };

  /** Contrôle date de livraison : jour de livraison du client et avant l'heure limite. */
  const checkDate = (ctx: Awaited<ReturnType<typeof context>>, date: string) => {
    if (ctx.customer.deliveryDays.length && !ctx.customer.deliveryDays.includes(isoWeekday(date))) {
      throw new HttpError(400, 'not_a_delivery_day');
    }
    if (!isBeforeCutoff(date, ctx.rule, nowLocal())) throw new HttpError(409, 'past_cutoff');
  };

  const ownOrder = async (tx: Tx, id: string, customerId: string) => {
    const [o] = await tx.select().from(orders).where(and(eq(orders.id, id), eq(orders.customerId, customerId)));
    if (!o) throw new HttpError(404, 'not_found');
    return o;
  };

  app.get('/portal/me', async (req) =>
    withTenant(app.db, req.auth.tenantId, async (tx) => {
      const { tenant, customer, rule } = await context(tx, req.auth.tenantId, req.auth.customerId!);
      return {
        farm: tenant.name,
        currency: tenant.currency,
        customer: { id: customer.id, name: customer.name, deliveryDays: customer.deliveryDays, deliveryWindow: customer.deliveryWindow },
        cutoff: rule,
        now: nowLocal(),
      };
    }),
  );

  /** Catalogue avec les prix du client à la date de livraison choisie. */
  app.get<{ Querystring: { date?: string } }>('/portal/catalog', async (req) => {
    const date = req.query.date ?? todayIso();
    return withTenant(app.db, req.auth.tenantId, async (tx) => {
      const { customer } = await context(tx, req.auth.tenantId, req.auth.customerId!);
      const prods = await tx.select().from(products).where(eq(products.active, true)).orderBy(asc(products.name));
      const list = customer.priceListId
        ? await tx.select().from(priceListItems).where(eq(priceListItems.priceListId, customer.priceListId))
        : [];
      const discounts = customer.priceListId
        ? await tx.select().from(volumeDiscounts).where(eq(volumeDiscounts.priceListId, customer.priceListId))
        : [];
      const negotiated = await tx.select().from(customerPrices).where(eq(customerPrices.customerId, customer.id));
      return prods
        .map((p) => {
          const r = resolvePrice({
            productId: p.id,
            quantity: 1,
            date,
            listPrice: list.find((x) => x.productId === p.id)?.unitPrice ?? null,
            negotiated,
            discounts,
          });
          return r && {
            id: p.id,
            name: p.name,
            sku: p.sku,
            unit: p.unit,
            netGrams: p.netGrams,
            description: p.description,
            unitPrice: r.unitPrice,
            // Un prix négocié ne cumule pas de remise volume.
            volumeDiscounts:
              r.source === 'negotiated'
                ? []
                : discounts
                    .filter((d) => d.productId === null || d.productId === p.id)
                    .map(({ minQuantity, percent }) => ({ minQuantity, percent })),
          };
        })
        .filter((p) => p !== null);
    });
  });

  app.get('/portal/orders', async (req) =>
    withTenant(app.db, req.auth.tenantId, async (tx) => {
      const { rule } = await context(tx, req.auth.tenantId, req.auth.customerId!);
      const list = await tx
        .select()
        .from(orders)
        .where(and(eq(orders.customerId, req.auth.customerId!), ne(orders.status, 'draft'), gte(orders.deliveryDate, todayIso())))
        .orderBy(desc(orders.deliveryDate));
      const lines = await orderLinesOf(tx, list.map((o) => o.id));
      const now = nowLocal();
      return list.map((o) => ({
        id: o.id,
        number: o.number,
        deliveryDate: o.deliveryDate,
        status: o.status,
        source: o.source,
        note: o.note,
        totalExclVat: o.totalExclVat,
        editable: o.status === 'confirmed' && isBeforeCutoff(o.deliveryDate, rule, now),
        lines: lines.filter((l) => l.orderId === o.id),
      }));
    }),
  );

  app.post('/portal/orders', async (req, reply) => {
    const body = portalOrderInputSchema.safeParse(req.body);
    if (!body.success) throw new HttpError(400, 'invalid_input', { issues: body.error.issues });
    const row = await withTenant(app.db, req.auth.tenantId, async (tx) => {
      const ctx = await context(tx, req.auth.tenantId, req.auth.customerId!);
      checkDate(ctx, body.data.deliveryDate);
      return createOrder(tx, { ...body.data, customerId: ctx.customer.id }, 'portal', req.auth.userId);
    });
    return reply.code(201).send(row);
  });

  app.put<{ Params: { id: string } }>('/portal/orders/:id', async (req) => {
    const body = portalOrderInputSchema.safeParse(req.body);
    if (!body.success) throw new HttpError(400, 'invalid_input', { issues: body.error.issues });
    return withTenant(app.db, req.auth.tenantId, async (tx) => {
      const ctx = await context(tx, req.auth.tenantId, req.auth.customerId!);
      const o = await ownOrder(tx, req.params.id, ctx.customer.id);
      checkDate(ctx, o.deliveryDate);
      checkDate(ctx, body.data.deliveryDate);
      return updateOrder(tx, o.id, body.data);
    });
  });

  app.post<{ Params: { id: string } }>('/portal/orders/:id/cancel', async (req) =>
    withTenant(app.db, req.auth.tenantId, async (tx) => {
      const ctx = await context(tx, req.auth.tenantId, req.auth.customerId!);
      const o = await ownOrder(tx, req.params.id, ctx.customer.id);
      checkDate(ctx, o.deliveryDate);
      await cancelOrder(tx, o.id);
      return getOrder(tx, o.id);
    }),
  );
}
