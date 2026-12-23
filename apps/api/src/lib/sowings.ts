import { planHarvest, trayCode } from '@pousse/shared';
import { eq } from 'drizzle-orm';
import type { Tx } from '../db/client';
import { seedLots, sowings, trays, varieties } from '../db/schema';
import { HttpError } from './errors';

/** Crée un semis et ses plateaux, dates calculées à rebours depuis la récolte. */
export async function createSowing(
  tx: Tx,
  input: { varietyId: string; harvestDate: string; trayCount: number; seedLotId?: string | null; note?: string },
  userId: string,
) {
  const [v] = await tx.select().from(varieties).where(eq(varieties.id, input.varietyId));
  if (!v) throw new HttpError(404, 'variety_not_found');
  if (input.seedLotId) {
    const [lot] = await tx.select().from(seedLots).where(eq(seedLots.id, input.seedLotId));
    if (!lot || lot.varietyId !== input.varietyId) throw new HttpError(400, 'seed_lot_mismatch');
  }
  const plan = planHarvest(input.harvestDate, 0, {
    coldDays: v.coldDays,
    soakHours: v.soakHours,
    blackoutDays: v.blackoutDays,
    weightDays: v.weightDays,
    lightDays: v.lightDays,
    yieldGramsPerTray: v.expectedYieldGramsPerTray,
    reservePercent: 0,
  });
  const [sowing] = await tx
    .insert(sowings)
    .values({
      varietyId: input.varietyId,
      seedLotId: input.seedLotId ?? null,
      coldDate: plan.coldDate,
      soakDate: plan.soakDate,
      sowDate: plan.sowDate,
      lightDate: plan.lightDate,
      harvestDate: input.harvestDate,
      trayCount: input.trayCount,
      note: input.note,
      createdBy: userId,
    })
    .returning();
  const created = await tx
    .insert(trays)
    .values(Array.from({ length: input.trayCount }, () => ({ sowingId: sowing!.id, code: trayCode() })))
    .returning({ id: trays.id, code: trays.code });
  return { ...sowing!, trays: created };
}
