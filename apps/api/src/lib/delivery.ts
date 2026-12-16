import { and, eq } from 'drizzle-orm';
import type { Tx } from '../db/client';
import { orderLines, orders } from '../db/schema';
import { HttpError } from './errors';
import { getOrder } from './orders';

/** Livraison d'une commande préparée : quantités acceptées (refus déduits). */
export async function deliverOrder(tx: Tx, orderId: string, lines: Array<{ lineId: string; quantity: number }> = [], note?: string) {
  const [o] = await tx.select().from(orders).where(eq(orders.id, orderId)).for('update');
  if (!o) throw new HttpError(404, 'not_found');
  if (o.status !== 'prepared') throw new HttpError(409, 'invalid_status');
  for (const l of lines) {
    const [line] = await tx.select().from(orderLines).where(and(eq(orderLines.id, l.lineId), eq(orderLines.orderId, o.id)));
    if (!line) throw new HttpError(400, 'invalid_input');
    if (l.quantity > (line.deliveredQuantity ?? line.quantity)) throw new HttpError(400, 'quantity_above_prepared');
    await tx.update(orderLines).set({ deliveredQuantity: l.quantity }).where(eq(orderLines.id, line.id));
  }
  await tx
    .update(orders)
    .set({ status: 'delivered', deliveredAt: new Date(), note: note ?? o.note, updatedAt: new Date() })
    .where(eq(orders.id, o.id));
  return getOrder(tx, o.id);
}
