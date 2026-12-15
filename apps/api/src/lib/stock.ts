import { allocateFefo, type LotBalance } from '@pousse/shared';
import { and, asc, eq, gt, ne, sql } from 'drizzle-orm';
import type { Tx } from '../db/client';
import { seedLots, stockItems, stockMovements } from '../db/schema';

/** Article « semences » d'une variété, créé à la première utilisation. */
export async function ensureSeedItem(tx: Tx, variety: { id: string; name: string }): Promise<string> {
  const [found] = await tx.select({ id: stockItems.id }).from(stockItems).where(eq(stockItems.varietyId, variety.id));
  if (found) return found.id;
  const [created] = await tx
    .insert(stockItems)
    .values({ kind: 'seed', name: `Semences ${variety.name}`, unit: 'g', varietyId: variety.id })
    .onConflictDoNothing()
    .returning({ id: stockItems.id });
  if (created) return created.id;
  const [again] = await tx.select({ id: stockItems.id }).from(stockItems).where(eq(stockItems.varietyId, variety.id));
  return again!.id;
}

/** Lots de semences d'une variété avec leur solde (g). */
export async function seedLotBalances(tx: Tx, varietyId: string): Promise<LotBalance[]> {
  return tx
    .select({
      id: seedLots.id,
      receivedOn: seedLots.receivedOn,
      expiresOn: seedLots.expiresOn,
      balance: sql<number>`coalesce(sum(${stockMovements.quantity}), 0)::float`,
    })
    .from(seedLots)
    .leftJoin(stockMovements, eq(stockMovements.seedLotId, seedLots.id))
    .where(eq(seedLots.varietyId, varietyId))
    .groupBy(seedLots.id)
    .orderBy(asc(seedLots.receivedOn));
}

export interface SowingContext {
  trayId: string;
  varietyId: string;
  varietyName: string;
  seedGramsPerTray: number;
  seedLotId: string | null;
  userId: string;
  today: string;
}

/**
 * Sorties de stock au semis d'un plateau : semences (lot choisi, sinon premier
 * périmé premier sorti) et articles consommés par plateau (substrat, étiquette…).
 */
export async function consumeAtSowing(tx: Tx, c: SowingContext) {
  const seedItemId = await ensureSeedItem(tx, { id: c.varietyId, name: c.varietyName });
  const lots = await seedLotBalances(tx, c.varietyId);
  for (const a of allocateFefo(lots, c.seedGramsPerTray, c.today, c.seedLotId)) {
    await tx.insert(stockMovements).values({
      itemId: seedItemId,
      seedLotId: a.lotId,
      quantity: -a.quantity,
      reason: 'consumption',
      trayId: c.trayId,
      userId: c.userId,
    });
  }
  const perTray = await tx
    .select({ id: stockItems.id, perTray: stockItems.perTray })
    .from(stockItems)
    .where(and(ne(stockItems.kind, 'seed'), eq(stockItems.active, true), gt(stockItems.perTray, 0)));
  if (perTray.length) {
    await tx.insert(stockMovements).values(
      perTray.map((i) => ({ itemId: i.id, quantity: -i.perTray, reason: 'consumption' as const, trayId: c.trayId, userId: c.userId })),
    );
  }
}
