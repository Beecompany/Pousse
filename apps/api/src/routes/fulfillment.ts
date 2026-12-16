import { addDays, harvestLotCode, STAFF_ROLES } from '@pousse/shared';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { type Tx, withTenant } from '../db/client';
import {
  customers,
  orderLines,
  orders,
  productComponents,
  products,
  seedLots,
  sowings,
  stockMovements,
  trays,
  varieties,
} from '../db/schema';
import { todayIso } from '../lib/dates';
import { boxLabelsPdf, deliveryNotePdf, type Party } from '../lib/documents';
import { HttpError } from '../lib/errors';
import { farmOf } from '../lib/farm';
import { nextNumber } from '../lib/numbering';
import { getOrder } from '../lib/orders';

const isIsoDate = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);

const quantitiesSchema = z.object({
  lines: z.array(z.object({ lineId: z.uuid(), quantity: z.number().min(0) })).optional(),
  note: z.string().max(500).optional(),
});

const customerParty = (c: typeof customers.$inferSelect): Party => ({
  name: c.name,
  address: c.deliveryAddress || c.billingAddress,
  postalCode: c.postalCode,
  city: c.city,
  country: c.country,
  vatNumber: c.vatNumber,
});

/** Composants (variétés) de chaque produit, avec code et durée de conservation. */
async function componentsOf(tx: Tx, productIds: string[]) {
  if (!productIds.length) return [];
  return tx
    .select({
      productId: productComponents.productId,
      varietyId: varieties.id,
      variety: varieties.name,
      code: varieties.code,
      shelfLifeDays: varieties.shelfLifeDays,
      sharePercent: productComponents.sharePercent,
    })
    .from(productComponents)
    .innerJoin(varieties, eq(varieties.id, productComponents.varietyId))
    .where(inArray(productComponents.productId, productIds));
}

async function deliveryDocument(tx: Tx, id: string) {
  const o = await getOrder(tx, id);
  if (!o.deliveryNoteNumber) throw new HttpError(409, 'not_prepared');
  const [c] = await tx.select().from(customers).where(eq(customers.id, o.customerId));
  const extra = await tx
    .select({ id: orderLines.id, harvestLots: orderLines.harvestLots, bestBefore: orderLines.bestBefore, netGrams: products.netGrams })
    .from(orderLines)
    .innerJoin(products, eq(products.id, orderLines.productId))
    .where(eq(orderLines.orderId, id));
  const { party } = await farmOf(tx);
  const lines = o.lines.map((l) => {
    const x = extra.find((e) => e.id === l.id)!;
    return { ...l, lots: x.harvestLots, bestBefore: x.bestBefore, netGrams: x.netGrams };
  });
  return { order: o, customer: c!, farm: party, lines };
}

/**
 * Préparation et livraison (M8) : liste de récolte, bons de livraison,
 * étiquettes de boîtes avec lot et DLC, traçabilité (Q6).
 */
export async function fulfillmentRoutes(app: FastifyInstance) {
  app.addHook('preHandler', app.requireAuth);
  app.addHook('preHandler', async (req) => {
    if (!STAFF_ROLES.includes(req.auth.role)) throw new HttpError(403, 'forbidden');
  });

  /** Liste de préparation d'un jour de livraison : besoins par variété et commandes. */
  app.get<{ Querystring: { date?: string } }>('/preparation', async (req) => {
    const date = req.query.date ?? todayIso();
    if (!isIsoDate(date)) throw new HttpError(400, 'invalid_input');
    return withTenant(app.db, req.auth.tenantId, async (tx) => {
      const { tenant } = await farmOf(tx);
      const harvestDate = addDays(date, -tenant.harvestLeadDays);
      const os = await tx
        .select({
          id: orders.id,
          number: orders.number,
          status: orders.status,
          customer: customers.name,
          zone: customers.zone,
          deliveryWindow: customers.deliveryWindow,
          deliveryNoteNumber: orders.deliveryNoteNumber,
        })
        .from(orders)
        .innerJoin(customers, eq(customers.id, orders.customerId))
        .where(and(eq(orders.deliveryDate, date), inArray(orders.status, ['confirmed', 'prepared', 'delivered', 'invoiced'])))
        .orderBy(asc(customers.zone), asc(customers.name));
      const ls = os.length
        ? await tx
            .select({
              id: orderLines.id,
              orderId: orderLines.orderId,
              productId: orderLines.productId,
              product: products.name,
              sku: products.sku,
              unit: products.unit,
              netGrams: products.netGrams,
              quantity: orderLines.quantity,
              deliveredQuantity: orderLines.deliveredQuantity,
            })
            .from(orderLines)
            .innerJoin(products, eq(products.id, orderLines.productId))
            .where(inArray(orderLines.orderId, os.map((o) => o.id)))
            .orderBy(asc(products.name))
        : [];
      const comps = await componentsOf(tx, [...new Set(ls.map((l) => l.productId))]);
      // Grammes à récolter par variété (commandes non encore préparées comprises).
      const harvest = new Map<string, { varietyId: string; variety: string; lot: string; grams: number }>();
      for (const l of ls) {
        const q = l.deliveredQuantity ?? l.quantity;
        const grams = l.unit === 'bulk_kg' ? q * 1000 : q * l.netGrams;
        for (const c of comps.filter((x) => x.productId === l.productId)) {
          const h = harvest.get(c.varietyId) ?? { varietyId: c.varietyId, variety: c.variety, lot: harvestLotCode(c.code, harvestDate), grams: 0 };
          h.grams += (grams * c.sharePercent) / 100;
          harvest.set(c.varietyId, h);
        }
      }
      // Plateaux prêts pour cette récolte, par variété.
      const ready = await tx
        .select({ varietyId: sowings.varietyId, trays: sql<number>`count(*)::int` })
        .from(trays)
        .innerJoin(sowings, eq(sowings.id, trays.sowingId))
        .where(and(eq(sowings.harvestDate, harvestDate), sql`${trays.status} <> 'lost'`))
        .groupBy(sowings.varietyId);
      return {
        date,
        harvestDate,
        harvest: [...harvest.values()]
          .map((h) => ({ ...h, grams: Math.round(h.grams), trays: ready.find((r) => r.varietyId === h.varietyId)?.trays ?? 0 }))
          .sort((a, b) => a.variety.localeCompare(b.variety, 'fr')),
        orders: os.map((o) => ({ ...o, lines: ls.filter((l) => l.orderId === o.id) })),
      };
    });
  });

  /**
   * Préparer une commande : quantités préparées, lots de récolte et DLC
   * figés sur chaque ligne, emballages déduits du stock, n° de BL attribué.
   */
  app.post<{ Params: { id: string } }>('/orders/:id/prepare', async (req) => {
    const body = quantitiesSchema.safeParse(req.body ?? {});
    if (!body.success) throw new HttpError(400, 'invalid_input', { issues: body.error.issues });
    return withTenant(app.db, req.auth.tenantId, async (tx) => {
      const [o] = await tx.select().from(orders).where(eq(orders.id, req.params.id)).for('update');
      if (!o) throw new HttpError(404, 'not_found');
      if (o.status !== 'confirmed' && o.status !== 'prepared') throw new HttpError(409, 'invalid_status');
      const { tenant } = await farmOf(tx);
      const harvestDate = addDays(o.deliveryDate, -tenant.harvestLeadDays);
      const ls = await tx
        .select({ line: orderLines, unit: products.unit, packagingItemId: products.packagingItemId })
        .from(orderLines)
        .innerJoin(products, eq(products.id, orderLines.productId))
        .where(eq(orderLines.orderId, o.id));
      const comps = await componentsOf(tx, ls.map((l) => l.line.productId));
      for (const { line, unit, packagingItemId } of ls) {
        const given = body.data.lines?.find((x) => x.lineId === line.id);
        const quantity = given ? given.quantity : line.quantity;
        const cs = comps.filter((c) => c.productId === line.productId);
        const lots = cs.map((c) => harvestLotCode(c.code, harvestDate)).sort();
        const shelf = cs.length ? Math.min(...cs.map((c) => c.shelfLifeDays)) : null;
        const previous = line.deliveredQuantity ?? 0;
        await tx
          .update(orderLines)
          .set({ deliveredQuantity: quantity, harvestLots: lots, bestBefore: shelf === null ? null : addDays(harvestDate, shelf) })
          .where(eq(orderLines.id, line.id));
        // Emballages : une unité par boîte ou pièce (différence si re-préparation).
        const countable = unit === 'box' || unit === 'piece';
        const delta = Math.ceil(quantity) - (o.status === 'prepared' ? Math.ceil(previous) : 0);
        if (packagingItemId && countable && delta !== 0) {
          await tx.insert(stockMovements).values({
            itemId: packagingItemId,
            quantity: -delta,
            reason: 'consumption',
            note: `Commande ${o.number}`,
            userId: req.auth.userId,
          });
        }
      }
      const blNumber = o.deliveryNoteNumber ?? (await nextNumber(tx, 'BL', Number(o.deliveryDate.slice(0, 4))));
      await tx
        .update(orders)
        .set({ status: 'prepared', deliveryNoteNumber: blNumber, preparedAt: new Date(), note: body.data.note ?? o.note, updatedAt: new Date() })
        .where(eq(orders.id, o.id));
      return getOrder(tx, o.id);
    });
  });

  /** Livrer : quantités acceptées par le client (refus déduits). */
  app.post<{ Params: { id: string } }>('/orders/:id/deliver', async (req) => {
    const body = quantitiesSchema.safeParse(req.body ?? {});
    if (!body.success) throw new HttpError(400, 'invalid_input', { issues: body.error.issues });
    return withTenant(app.db, req.auth.tenantId, async (tx) => {
      const [o] = await tx.select().from(orders).where(eq(orders.id, req.params.id)).for('update');
      if (!o) throw new HttpError(404, 'not_found');
      if (o.status !== 'prepared') throw new HttpError(409, 'invalid_status');
      for (const l of body.data.lines ?? []) {
        const [line] = await tx.select().from(orderLines).where(and(eq(orderLines.id, l.lineId), eq(orderLines.orderId, o.id)));
        if (!line) throw new HttpError(400, 'invalid_input');
        if (l.quantity > (line.deliveredQuantity ?? line.quantity)) throw new HttpError(400, 'quantity_above_prepared');
        await tx.update(orderLines).set({ deliveredQuantity: l.quantity }).where(eq(orderLines.id, line.id));
      }
      await tx
        .update(orders)
        .set({ status: 'delivered', deliveredAt: new Date(), note: body.data.note ?? o.note, updatedAt: new Date() })
        .where(eq(orders.id, o.id));
      return getOrder(tx, o.id);
    });
  });

  app.get<{ Params: { id: string } }>('/orders/:id/delivery-note.pdf', async (req, reply) => {
    const d = await withTenant(app.db, req.auth.tenantId, (tx) => deliveryDocument(tx, req.params.id));
    const pdf = await deliveryNotePdf({
      farm: d.farm,
      customer: customerParty(d.customer),
      number: d.order.deliveryNoteNumber!,
      orderNumber: d.order.number,
      deliveryDate: d.order.deliveryDate,
      deliveryWindow: d.customer.deliveryWindow,
      lines: d.lines
        .filter((l) => (l.deliveredQuantity ?? l.quantity) > 0)
        .map((l) => ({ product: l.product, sku: l.sku, quantity: l.deliveredQuantity ?? l.quantity, lots: l.lots, bestBefore: l.bestBefore })),
      note: d.order.note,
    });
    return reply.type('application/pdf').header('content-disposition', `inline; filename="${d.order.deliveryNoteNumber}.pdf"`).send(pdf);
  });

  app.get<{ Params: { id: string } }>('/orders/:id/box-labels.pdf', async (req, reply) => {
    const d = await withTenant(app.db, req.auth.tenantId, (tx) => deliveryDocument(tx, req.params.id));
    const labels = d.lines
      .filter((l) => l.unit === 'box' || l.unit === 'piece')
      .flatMap((l) =>
        Array.from({ length: Math.ceil(l.deliveredQuantity ?? l.quantity) }, () => ({
          farm: d.farm.name,
          product: l.product,
          netGrams: l.netGrams,
          lots: l.lots,
          bestBefore: l.bestBefore,
          customer: d.customer.name,
        })),
      );
    if (!labels.length) throw new HttpError(409, 'no_boxes');
    const pdf = await boxLabelsPdf(labels);
    return reply.type('application/pdf').header('content-disposition', `inline; filename="etiquettes-${d.order.number}.pdf"`).send(pdf);
  });

  /**
   * Traçabilité (Q6) : depuis un lot de récolte (RAD-261216) ou un lot de
   * semences, retrouver plateaux, semences et clients livrés. Sert au rappel.
   */
  app.get<{ Querystring: { lot?: string; seedLotId?: string } }>('/trace', async (req) => {
    const { lot, seedLotId } = req.query;
    if (!lot && !seedLotId) throw new HttpError(400, 'invalid_input');
    return withTenant(app.db, req.auth.tenantId, async (tx) => {
      let harvestLots: string[] = [];
      if (lot) harvestLots = [lot.toUpperCase()];
      else {
        const rows = await tx
          .select({ code: varieties.code, harvestDate: sowings.harvestDate })
          .from(sowings)
          .innerJoin(varieties, eq(varieties.id, sowings.varietyId))
          .where(eq(sowings.seedLotId, seedLotId!));
        harvestLots = [...new Set(rows.map((r) => harvestLotCode(r.code, r.harvestDate)))];
      }
      if (!harvestLots.length) return { harvestLots, sowings: [], deliveries: [] };
      // Semis d'origine : variété dont le code et la date de récolte forment le lot.
      const sowingRows = await tx
        .select({
          id: sowings.id,
          variety: varieties.name,
          code: varieties.code,
          sowDate: sowings.sowDate,
          harvestDate: sowings.harvestDate,
          trayCount: sowings.trayCount,
          seedLot: seedLots.lotCode,
          supplier: seedLots.supplier,
        })
        .from(sowings)
        .innerJoin(varieties, eq(varieties.id, sowings.varietyId))
        .leftJoin(seedLots, eq(seedLots.id, sowings.seedLotId))
        .orderBy(asc(sowings.harvestDate));
      const matching = sowingRows.filter((s) => harvestLots.includes(harvestLotCode(s.code, s.harvestDate)));
      const deliveries = await tx
        .select({
          orderId: orders.id,
          number: orders.number,
          deliveryNoteNumber: orders.deliveryNoteNumber,
          deliveryDate: orders.deliveryDate,
          customer: customers.name,
          phone: customers.phone,
          email: customers.email,
          product: products.name,
          quantity: orderLines.deliveredQuantity,
          lots: orderLines.harvestLots,
        })
        .from(orderLines)
        .innerJoin(orders, eq(orders.id, orderLines.orderId))
        .innerJoin(customers, eq(customers.id, orders.customerId))
        .innerJoin(products, eq(products.id, orderLines.productId))
        .where(sql`${orderLines.harvestLots} && ${sql.param(harvestLots)}::text[]`)
        .orderBy(asc(orders.deliveryDate), asc(customers.name));
      return { harvestLots, sowings: matching, deliveries };
    });
  });
}
