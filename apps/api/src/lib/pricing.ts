import { lineTotal, resolvePrice, round2 } from '@pousse/shared';
import { and, eq, inArray } from 'drizzle-orm';
import type { Tx } from '../db/client';
import { customerPrices, customers, priceListItems, products, volumeDiscounts } from '../db/schema';
import { HttpError } from './errors';

export interface PricedLine {
  productId: string;
  quantity: number;
  unitPrice: number;
  discountPercent: number;
  vatRate: number;
  lineTotal: number;
}

/** Prix des lignes d'une commande pour un client à une date (décision Q8). */
export async function priceLines(
  tx: Tx,
  customerId: string,
  date: string,
  lines: Array<{ productId: string; quantity: number }>,
): Promise<{ lines: PricedLine[]; totalExclVat: number }> {
  const [customer] = await tx.select().from(customers).where(eq(customers.id, customerId));
  if (!customer) throw new HttpError(404, 'customer_not_found');
  const ids = [...new Set(lines.map((l) => l.productId))];
  const prods = await tx.select().from(products).where(inArray(products.id, ids));
  const listPrices = customer.priceListId
    ? await tx
        .select()
        .from(priceListItems)
        .where(and(eq(priceListItems.priceListId, customer.priceListId), inArray(priceListItems.productId, ids)))
    : [];
  const discounts = customer.priceListId
    ? await tx.select().from(volumeDiscounts).where(eq(volumeDiscounts.priceListId, customer.priceListId))
    : [];
  const negotiated = await tx.select().from(customerPrices).where(eq(customerPrices.customerId, customerId));

  const priced = lines.map((l) => {
    const p = prods.find((x) => x.id === l.productId);
    if (!p || !p.active) throw new HttpError(400, 'unknown_product', { productId: l.productId });
    const r = resolvePrice({
      productId: l.productId,
      quantity: l.quantity,
      date,
      listPrice: listPrices.find((x) => x.productId === l.productId)?.unitPrice ?? null,
      negotiated,
      discounts,
    });
    if (!r) throw new HttpError(400, 'no_price', { productId: l.productId, product: p.name });
    return {
      productId: l.productId,
      quantity: l.quantity,
      unitPrice: r.unitPrice,
      discountPercent: r.discountPercent,
      vatRate: p.vatRate,
      lineTotal: lineTotal(l.quantity, r.unitPrice, r.discountPercent),
    };
  });
  return { lines: priced, totalExclVat: round2(priced.reduce((s, l) => s + l.lineTotal, 0)) };
}
