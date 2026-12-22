import { addDays, type CostSettings, gramsPerUnit, margins, productionCosts, round2, type SoldLine, type VarietyProduction } from '@pousse/shared';
import { and, eq, inArray, isNotNull, isNull, ne, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Tx } from '../db/client';
import {
  customers,
  orderLines,
  orders,
  productComponents,
  products,
  seedLots,
  sowings,
  stockItems,
  stockMovements,
  trayEvents,
  trays,
  varieties,
} from '../db/schema';

/** Date locale (Zurich) d'un horodatage, pour comparer à une période. */
const localDate = (col: unknown) => sql`(${col} at time zone 'Europe/Zurich')::date`;
const between = (col: unknown, from: string, to: string) => sql`${localDate(col)} between ${from}::date and ${to}::date`;

/** Production et coûts directs (semences, consommables) par variété sur une période. */
async function productionOf(tx: Tx, from: string, to: string) {
  // Plateaux réellement semés dans la période (étape « sow » enregistrée).
  const sown = await tx
    .select({ varietyId: sowings.varietyId, n: sql<number>`count(*)::int` })
    .from(trayEvents)
    .innerJoin(trays, eq(trays.id, trayEvents.trayId))
    .innerJoin(sowings, eq(sowings.id, trays.sowingId))
    .where(and(eq(trayEvents.step, 'sow'), isNull(trayEvents.undoneAt), between(trayEvents.at, from, to)))
    .groupBy(sowings.varietyId);

  // Plateaux perdus après le semis (un semis prévu et abandonné n'est pas une perte de culture).
  const sownEvent = alias(trayEvents, 'sown_event');
  const lost = await tx
    .select({ varietyId: sowings.varietyId, n: sql<number>`count(distinct ${trays.id})::int` })
    .from(trayEvents)
    .innerJoin(trays, eq(trays.id, trayEvents.trayId))
    .innerJoin(sowings, eq(sowings.id, trays.sowingId))
    .innerJoin(sownEvent, and(eq(sownEvent.trayId, trays.id), eq(sownEvent.step, 'sow'), isNull(sownEvent.undoneAt)))
    .where(and(isNotNull(trayEvents.lossCause), isNull(trayEvents.undoneAt), between(trayEvents.at, from, to)))
    .groupBy(sowings.varietyId);

  // Récoltes (étape « harvest » scannée dans la période) ; poids estimé si non pesé.
  const harvested = await tx
    .select({
      varietyId: sowings.varietyId,
      n: sql<number>`count(*)::int`,
      grams: sql<number>`coalesce(sum(coalesce(${trays.harvestWeightGrams}, ${varieties.expectedYieldGramsPerTray})), 0)::float`,
    })
    .from(trayEvents)
    .innerJoin(trays, eq(trays.id, trayEvents.trayId))
    .innerJoin(sowings, eq(sowings.id, trays.sowingId))
    .innerJoin(varieties, eq(varieties.id, sowings.varietyId))
    .where(and(eq(trayEvents.step, 'harvest'), isNull(trayEvents.undoneAt), between(trayEvents.at, from, to)))
    .groupBy(sowings.varietyId);

  const losses = await tx
    .select({ cause: trayEvents.lossCause, n: sql<number>`count(*)::int` })
    .from(trayEvents)
    .where(and(isNotNull(trayEvents.lossCause), isNull(trayEvents.undoneAt), between(trayEvents.at, from, to)))
    .groupBy(trayEvents.lossCause);

  // Semences consommées : prix du lot, sinon coût de l'article.
  const seeds = await tx
    .select({
      varietyId: stockItems.varietyId,
      cost: sql<number>`coalesce(sum(-${stockMovements.quantity} * coalesce(${seedLots.costPerKg} / 1000.0, ${stockItems.unitCost}, 0)), 0)::float`,
      missing: sql<number>`count(*) filter (where ${seedLots.costPerKg} is null and ${stockItems.unitCost} is null)::int`,
    })
    .from(stockMovements)
    .innerJoin(stockItems, eq(stockItems.id, stockMovements.itemId))
    .leftJoin(seedLots, eq(seedLots.id, stockMovements.seedLotId))
    .where(and(eq(stockMovements.reason, 'consumption'), eq(stockItems.kind, 'seed'), between(stockMovements.at, from, to)))
    .groupBy(stockItems.varietyId);

  // Consommables déduits par plateau (substrat…).
  const perTray = await tx
    .select({
      varietyId: sowings.varietyId,
      cost: sql<number>`coalesce(sum(-${stockMovements.quantity} * coalesce(${stockItems.unitCost}, 0)), 0)::float`,
    })
    .from(stockMovements)
    .innerJoin(stockItems, eq(stockItems.id, stockMovements.itemId))
    .innerJoin(trays, eq(trays.id, stockMovements.trayId))
    .innerJoin(sowings, eq(sowings.id, trays.sowingId))
    .where(and(eq(stockMovements.reason, 'consumption'), ne(stockItems.kind, 'seed'), between(stockMovements.at, from, to)))
    .groupBy(sowings.varietyId);

  // Emballages et autres sorties hors plateau (préparation des commandes).
  const [pack] = await tx
    .select({ cost: sql<number>`coalesce(sum(-${stockMovements.quantity} * coalesce(${stockItems.unitCost}, 0)), 0)::float` })
    .from(stockMovements)
    .innerJoin(stockItems, eq(stockItems.id, stockMovements.itemId))
    .where(and(eq(stockMovements.reason, 'consumption'), ne(stockItems.kind, 'seed'), isNull(stockMovements.trayId), between(stockMovements.at, from, to)));

  // Articles consommés sans coût renseigné (le calcul les compte à 0).
  const noCost = await tx
    .selectDistinct({ name: stockItems.name })
    .from(stockMovements)
    .innerJoin(stockItems, eq(stockItems.id, stockMovements.itemId))
    .leftJoin(seedLots, eq(seedLots.id, stockMovements.seedLotId))
    .where(and(eq(stockMovements.reason, 'consumption'), isNull(stockItems.unitCost), isNull(seedLots.costPerKg), between(stockMovements.at, from, to)));

  const ids = new Set([...sown, ...lost, ...harvested, ...seeds, ...perTray].map((r) => r.varietyId).filter((x): x is string => Boolean(x)));
  const production: VarietyProduction[] = [...ids].map((varietyId) => ({
    varietyId,
    traysSown: sown.find((r) => r.varietyId === varietyId)?.n ?? 0,
    traysHarvested: harvested.find((r) => r.varietyId === varietyId)?.n ?? 0,
    traysLost: lost.find((r) => r.varietyId === varietyId)?.n ?? 0,
    gramsHarvested: harvested.find((r) => r.varietyId === varietyId)?.grams ?? 0,
    seedCost: seeds.find((r) => r.varietyId === varietyId)?.cost ?? 0,
    consumableCost: perTray.find((r) => r.varietyId === varietyId)?.cost ?? 0,
  }));
  return { production, losses, packagingCost: pack?.cost ?? 0, missingCosts: noCost.map((x) => x.name) };
}

/**
 * Chiffres d'une période : production, coûts, ventes et marges.
 * `overhead` = frais fixes de la période (mensuels × nombre de mois).
 */
export async function periodFigures(tx: Tx, from: string, to: string, settings: CostSettings) {
  const vs = await tx.select().from(varieties);

  const { production, losses, packagingCost, missingCosts } = await productionOf(tx, from, to);
  const costs = productionCosts(production, settings);

  // Ventes livrées dans la période (quantités livrées, refus déduits).
  const lines = await tx
    .select({
      orderId: orders.id,
      customerId: orders.customerId,
      productId: orderLines.productId,
      unit: products.unit,
      netGrams: products.netGrams,
      quantity: orderLines.quantity,
      delivered: orderLines.deliveredQuantity,
      lineTotal: orderLines.lineTotal,
    })
    .from(orderLines)
    .innerJoin(orders, eq(orders.id, orderLines.orderId))
    .innerJoin(products, eq(products.id, orderLines.productId))
    .where(and(inArray(orders.status, ['delivered', 'invoiced']), sql`${orders.deliveryDate} between ${from}::date and ${to}::date`));
  const comps = lines.length
    ? await tx.select().from(productComponents).where(inArray(productComponents.productId, [...new Set(lines.map((l) => l.productId))]))
    : [];
  const sold: SoldLine[] = lines.map((l) => {
    const q = l.delivered ?? l.quantity;
    return {
      customerId: l.customerId,
      revenue: l.quantity ? (l.lineTotal * q) / l.quantity : 0,
      grams: q * gramsPerUnit(l.unit, l.netGrams),
      components: comps.filter((c) => c.productId === l.productId).map((c) => ({ varietyId: c.varietyId, sharePercent: c.sharePercent })),
    };
  });
  // Variété vendue sans récolte dans la période : coût au gramme des 90 derniers jours (estimation).
  const soldIds = [...new Set(sold.flatMap((l) => l.components.map((c) => c.varietyId)))];
  const lacking = soldIds.filter((id) => (costs.find((c) => c.varietyId === id)?.costPerGram ?? null) === null);
  let unitCosts = costs;
  if (lacking.length) {
    const days = Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;
    const wide = productionCosts((await productionOf(tx, addDays(to, -89), to)).production, { ...settings, overhead: (settings.overhead * 90) / days });
    unitCosts = [...costs.filter((c) => !lacking.includes(c.varietyId)), ...wide.filter((c) => lacking.includes(c.varietyId))];
  }
  const estimated = lacking.filter((id) => unitCosts.some((c) => c.varietyId === id && c.costPerGram !== null));
  const uncosted = lacking.filter((id) => !estimated.includes(id));
  const m = margins(sold, unitCosts, packagingCost);
  const custNames = m.byCustomer.length
    ? await tx.select({ id: customers.id, name: customers.name }).from(customers).where(inArray(customers.id, m.byCustomer.map((x) => x.key)))
    : [];
  const vName = (id: string) => vs.find((v) => v.id === id)?.name ?? '?';

  // Frais fixes sans plateau semé pour les porter : comptés quand même dans le total.
  const idleOverhead = production.some((p) => p.traysSown > 0) ? 0 : settings.overhead;
  const totalCost = costs.reduce((a, c) => a + c.totalCost, 0) + packagingCost + idleOverhead;
  const revenue = sold.reduce((a, l) => a + l.revenue, 0);
  return {
    production: {
      traysSown: production.reduce((a, r) => a + r.traysSown, 0),
      traysHarvested: production.reduce((a, r) => a + r.traysHarvested, 0),
      gramsHarvested: Math.round(production.reduce((a, r) => a + r.gramsHarvested, 0)),
      losses: losses.map((l) => ({ cause: l.cause!, trays: l.n })),
    },
    varieties: production
      .map((p) => {
        const v = vs.find((x) => x.id === p.varietyId);
        const c = costs.find((x) => x.varietyId === p.varietyId)!;
        const expected = (v?.expectedYieldGramsPerTray ?? 0) * p.traysHarvested;
        return {
          ...c,
          name: vName(p.varietyId),
          traysSown: p.traysSown,
          traysHarvested: p.traysHarvested,
          traysLost: p.traysLost,
          gramsHarvested: Math.round(p.gramsHarvested),
          yieldRate: expected ? Math.round((p.gramsHarvested / expected) * 1000) / 10 : null,
          costPerGram: c.costPerGram === null ? null : Math.round(c.costPerGram * 10000) / 10000,
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name, 'fr')),
    sales: { revenue: round2(revenue), orders: new Set(lines.map((l) => l.orderId)).size, grams: Math.round(sold.reduce((a, l) => a + l.grams, 0)) },
    costs: { production: round2(costs.reduce((a, c) => a + c.totalCost, 0)), packaging: round2(packagingCost), idleOverhead: round2(idleOverhead), total: round2(totalCost) },
    margin: { amount: round2(revenue - totalCost), rate: revenue ? Math.round(((revenue - totalCost) / revenue) * 1000) / 10 : null },
    byVariety: m.byVariety.map((x) => ({ ...x, name: vName(x.key) })),
    byCustomer: m.byCustomer.map((x) => ({ ...x, name: custNames.find((c) => c.id === x.key)?.name ?? '?' })),
    missingCosts,
    /** Variétés dont le coût vient des 90 derniers jours / sans coût connu (marge surestimée). */
    estimatedCosts: estimated.map(vName),
    uncostedVarieties: uncosted.map(vName),
  };
}
