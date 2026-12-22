import { harvestLotCode, harvestLotDate } from '@pousse/shared';
import { and, asc, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import type { Tx } from '../db/client';
import { customers, orderLines, orders, products, seedLots, sowings, stockMovements, trays, varieties } from '../db/schema';

export interface HarvestedLot {
  varietyId: string;
  lot: string;
  harvestDate: string;
  trays: number;
  grams: number;
}

/** Lots réellement récoltés (étape enregistrée) des variétés données, du plus récent au plus ancien. */
export async function harvestedLots(tx: Tx, varietyIds: string[]): Promise<HarvestedLot[]> {
  if (!varietyIds.length) return [];
  const rows = await tx
    .select({
      varietyId: sowings.varietyId,
      lot: trays.harvestLot,
      trays: sql<number>`count(*)::int`,
      grams: sql<number>`coalesce(sum(coalesce(${trays.harvestWeightGrams}, ${varieties.expectedYieldGramsPerTray})), 0)::float`,
    })
    .from(trays)
    .innerJoin(sowings, eq(sowings.id, trays.sowingId))
    .innerJoin(varieties, eq(varieties.id, sowings.varietyId))
    .where(and(eq(trays.status, 'harvested'), isNotNull(trays.harvestLot), inArray(sowings.varietyId, varietyIds)))
    .groupBy(sowings.varietyId, trays.harvestLot);
  return rows
    .map((r) => ({ ...r, lot: r.lot!, harvestDate: harvestLotDate(r.lot!) ?? '' }))
    .filter((r) => r.harvestDate)
    .sort((a, b) => b.harvestDate.localeCompare(a.harvestDate));
}

/** Lots de semences réellement consommés par chaque semis (sorties de stock), et lot choisi à la création. */
async function seedLotsBySowing(tx: Tx) {
  const used = await tx
    .selectDistinct({ sowingId: trays.sowingId, seedLotId: seedLots.id, lotCode: seedLots.lotCode, supplier: seedLots.supplier })
    .from(stockMovements)
    .innerJoin(trays, eq(trays.id, stockMovements.trayId))
    .innerJoin(seedLots, eq(seedLots.id, stockMovements.seedLotId))
    .where(eq(stockMovements.reason, 'consumption'));
  const chosen = await tx
    .select({ sowingId: sowings.id, seedLotId: seedLots.id, lotCode: seedLots.lotCode, supplier: seedLots.supplier })
    .from(sowings)
    .innerJoin(seedLots, eq(seedLots.id, sowings.seedLotId));
  return [...used, ...chosen.filter((c) => !used.some((u) => u.sowingId === c.sowingId))];
}

/**
 * Rappel : depuis un lot de récolte ou un lot de semences, retrouve les semis,
 * les lots de semences et les clients livrés. Une boîte préparée avant que la
 * récolte soit enregistrée porte le lot prévu : il est suivi aussi, sauf si
 * tout le semis a été récolté sous un autre lot et que le lot prévu en désigne
 * un autre.
 */
export async function trace(tx: Tx, by: { lot?: string; seedLotId?: string }) {
  const seeds = await seedLotsBySowing(tx);
  const rows = await tx
    .select({
      id: sowings.id,
      variety: varieties.name,
      code: varieties.code,
      sowDate: sowings.sowDate,
      harvestDate: sowings.harvestDate,
      trayCount: sowings.trayCount,
      open: sql<number>`count(${trays.id}) filter (where ${trays.status} not in ('harvested', 'lost'))::int`,
      actual: sql<Array<string | null>>`array_agg(distinct ${trays.harvestLot})`,
    })
    .from(sowings)
    .innerJoin(varieties, eq(varieties.id, sowings.varietyId))
    .leftJoin(trays, eq(trays.sowingId, sowings.id))
    .groupBy(sowings.id, varieties.name, varieties.code)
    .orderBy(asc(sowings.harvestDate));
  const harvested = new Set(rows.flatMap((r) => r.actual));
  const all = rows.map(({ actual, code, open, ...r }) => {
    const planned = harvestLotCode(code, r.harvestDate);
    const lots = actual.filter((l): l is string => l !== null);
    return { ...r, lots: lots.includes(planned) || (harvested.has(planned) && !open) ? lots : [...lots, planned], seedLots: seeds.filter((s) => s.sowingId === r.id).map(({ sowingId: _s, ...s }) => s) };
  });
  const lot = by.lot?.trim().toUpperCase();
  const matching = all.filter((s) => (lot ? s.lots.includes(lot) : s.seedLots.some((x) => x.seedLotId === by.seedLotId)));
  const harvestLots = lot ? [lot] : [...new Set(matching.flatMap((s) => s.lots))].sort();
  if (!harvestLots.length) return { harvestLots, sowings: [], deliveries: [] };
  const deliveries = await tx
    .select({
      orderId: orders.id,
      number: orders.number,
      status: orders.status,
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
    .where(sql`${orderLines.harvestLots} && ${sql.param(harvestLots)}::text[] and ${orders.status} <> 'cancelled' and coalesce(${orderLines.deliveredQuantity}, 0) > 0`)
    .orderBy(asc(orders.deliveryDate), asc(customers.name));
  return { harvestLots, sowings: matching, deliveries };
}
