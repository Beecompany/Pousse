import type { OrderSource } from '@pousse/shared';
import { and, asc, eq, inArray } from 'drizzle-orm';
import type { Tx } from '../db/client';
import { customers, orderLines, orders, products } from '../db/schema';
import { HttpError } from './errors';
import { nextNumber } from './numbering';
import { priceLines } from './pricing';

export const EDITABLE: ReadonlyArray<string> = ['draft', 'confirmed'];

export async function createOrder(
  tx: Tx,
  input: { customerId: string; deliveryDate: string; lines: Array<{ productId: string; quantity: number }>; note?: string | null },
  source: OrderSource,
  userId: string | null,
) {
  const [c] = await tx.select().from(customers).where(eq(customers.id, input.customerId));
  if (!c || !c.active) throw new HttpError(404, 'customer_not_found');
  const priced = await priceLines(tx, input.customerId, input.deliveryDate, input.lines);
  const number = await nextNumber(tx, 'C', Number(input.deliveryDate.slice(0, 4)));
  const [o] = await tx
    .insert(orders)
    .values({
      number,
      customerId: input.customerId,
      deliveryDate: input.deliveryDate,
      source,
      note: input.note ?? null,
      totalExclVat: priced.totalExclVat,
      createdBy: userId,
    })
    .returning();
  await tx.insert(orderLines).values(priced.lines.map((l) => ({ ...l, orderId: o!.id })));
  return getOrder(tx, o!.id);
}

/** Remplace les lignes, la date ou la note d'une commande encore modifiable (prix recalculés). */
export async function updateOrder(
  tx: Tx,
  id: string,
  input: { deliveryDate: string; lines: Array<{ productId: string; quantity: number }>; note?: string | null },
) {
  const [o] = await tx.select().from(orders).where(eq(orders.id, id)).for('update');
  if (!o) throw new HttpError(404, 'not_found');
  if (!EDITABLE.includes(o.status)) throw new HttpError(409, 'not_editable', { status: o.status });
  const priced = await priceLines(tx, o.customerId, input.deliveryDate, input.lines);
  await tx.delete(orderLines).where(eq(orderLines.orderId, id));
  await tx.insert(orderLines).values(priced.lines.map((l) => ({ ...l, orderId: id })));
  await tx
    .update(orders)
    .set({ deliveryDate: input.deliveryDate, note: input.note ?? null, totalExclVat: priced.totalExclVat, updatedAt: new Date() })
    .where(eq(orders.id, id));
  return getOrder(tx, id);
}

export async function cancelOrder(tx: Tx, id: string) {
  const [o] = await tx.select().from(orders).where(eq(orders.id, id)).for('update');
  if (!o) throw new HttpError(404, 'not_found');
  if (!EDITABLE.includes(o.status)) throw new HttpError(409, 'not_editable', { status: o.status });
  await tx.update(orders).set({ status: 'cancelled', updatedAt: new Date() }).where(eq(orders.id, id));
  return { ...o, status: 'cancelled' as const };
}

export async function getOrder(tx: Tx, id: string) {
  const [o] = await tx
    .select({
      id: orders.id,
      number: orders.number,
      customerId: orders.customerId,
      customer: customers.name,
      deliveryDate: orders.deliveryDate,
      status: orders.status,
      source: orders.source,
      recurringId: orders.recurringId,
      note: orders.note,
      totalExclVat: orders.totalExclVat,
      createdAt: orders.createdAt,
      deliveryNoteNumber: orders.deliveryNoteNumber,
      preparedAt: orders.preparedAt,
      deliveredAt: orders.deliveredAt,
      invoiceId: orders.invoiceId,
    })
    .from(orders)
    .innerJoin(customers, eq(customers.id, orders.customerId))
    .where(eq(orders.id, id));
  if (!o) throw new HttpError(404, 'not_found');
  const lines = await orderLinesOf(tx, [id]);
  return { ...o, lines };
}

export async function orderLinesOf(tx: Tx, orderIds: string[]) {
  if (!orderIds.length) return [];
  return tx
    .select({
      id: orderLines.id,
      orderId: orderLines.orderId,
      productId: orderLines.productId,
      product: products.name,
      sku: products.sku,
      unit: products.unit,
      quantity: orderLines.quantity,
      deliveredQuantity: orderLines.deliveredQuantity,
      unitPrice: orderLines.unitPrice,
      discountPercent: orderLines.discountPercent,
      vatRate: orderLines.vatRate,
      lineTotal: orderLines.lineTotal,
      harvestLots: orderLines.harvestLots,
      bestBefore: orderLines.bestBefore,
    })
    .from(orderLines)
    .innerJoin(products, eq(products.id, orderLines.productId))
    .where(and(inArray(orderLines.orderId, orderIds)))
    .orderBy(asc(products.name));
}
