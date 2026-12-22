import { addDays, type DailySales, forecastDemand, gramsPerUnit } from '@pousse/shared';
import { and, eq, gte, inArray, lte } from 'drizzle-orm';
import type { Tx } from '../db/client';
import { orderLines, orders, productComponents, products } from '../db/schema';

/** Semaines d'historique utilisées par les prévisions. */
export const FORECAST_WEEKS = 8;

/** Grammes livrés par (date de livraison, variété), refus déduits. */
export async function salesHistory(tx: Tx, from: string, to: string): Promise<DailySales[]> {
  const lines = await tx
    .select({
      date: orders.deliveryDate,
      productId: orderLines.productId,
      unit: products.unit,
      netGrams: products.netGrams,
      quantity: orderLines.quantity,
      delivered: orderLines.deliveredQuantity,
    })
    .from(orderLines)
    .innerJoin(orders, eq(orders.id, orderLines.orderId))
    .innerJoin(products, eq(products.id, orderLines.productId))
    .where(and(inArray(orders.status, ['delivered', 'invoiced']), gte(orders.deliveryDate, from), lte(orders.deliveryDate, to)));
  if (!lines.length) return [];
  const comps = await tx.select().from(productComponents).where(inArray(productComponents.productId, [...new Set(lines.map((l) => l.productId))]));
  const out: DailySales[] = [];
  for (const l of lines) {
    const q = l.delivered ?? l.quantity;
    const grams = q * gramsPerUnit(l.unit, l.netGrams);
    for (const c of comps.filter((x) => x.productId === l.productId)) {
      out.push({ date: l.date, varietyId: c.varietyId, grams: (grams * c.sharePercent) / 100 });
    }
  }
  return out;
}

/** Prévision par date de livraison pour les dates données, d'après les livraisons jusqu'à hier. */
export async function forecastFor(tx: Tx, dates: string[], today: string) {
  const lastDay = addDays(today, -1);
  const history = await salesHistory(tx, addDays(lastDay, -7 * FORECAST_WEEKS * 2), lastDay);
  return forecastDemand(history, lastDay, dates, { weeks: FORECAST_WEEKS });
}

/** Toutes les dates entre deux bornes incluses. */
export function datesBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}
