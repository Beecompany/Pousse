import { statusAfter, STEPS, stepOfStatus, type TrayStatus } from '@pousse/shared';
import { and, asc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import type { Tx } from '../db/client';
import { orderLines, stockMovements, trayEvents, trays } from '../db/schema';
import { HttpError } from './errors';

/**
 * Annule la dernière étape (ou la perte) d'un plateau saisie par erreur : le
 * plateau reprend son état précédent, le stock déduit au semis est rendu et
 * l'événement reste dans l'historique, marqué annulé.
 */
export async function undoLast(tx: Tx, tray: typeof trays.$inferSelect, userId: string) {
  const events = await tx
    .select()
    .from(trayEvents)
    .where(and(eq(trayEvents.trayId, tray.id), isNull(trayEvents.undoneAt)))
    .orderBy(asc(trayEvents.at));
  const step = stepOfStatus(tray.status);
  const target = events.findLast((e) => (tray.status === 'lost' ? e.lossCause !== null : step !== null && e.step === step));
  if (!target) throw new HttpError(409, 'nothing_to_undo');

  // Lot déjà imprimé sur des boîtes et porté par ce seul plateau : le rappel serait rompu.
  if (tray.harvestLot) {
    const [sibling] = await tx
      .select({ id: trays.id })
      .from(trays)
      .where(and(eq(trays.harvestLot, tray.harvestLot), ne(trays.id, tray.id)))
      .limit(1);
    const [used] = await tx
      .select({ id: orderLines.id })
      .from(orderLines)
      .where(sql`${tray.harvestLot} = any(${orderLines.harvestLots})`)
      .limit(1);
    if (used && !sibling) throw new HttpError(409, 'lot_used');
  }

  const rest = events.filter((e) => e.id !== target.id);
  const lastStep = STEPS.findLast((s) => rest.some((e) => e.step === s));
  const status: TrayStatus = lastStep ? statusAfter(lastStep) : 'planned';
  // Récolte ou perte annulée : le plateau reprend sa place ; sinon, la dernière place connue.
  const shelfLevelId = status === 'planned' || status === 'chilled' ? null : tray.status === 'harvested' || tray.status === 'lost' ? target.shelfLevelId : (rest.at(-1)?.shelfLevelId ?? null);
  await tx
    .update(trays)
    .set({ status, shelfLevelId, lossCause: null, harvestWeightGrams: null, harvestLot: null, updatedAt: new Date() })
    .where(eq(trays.id, tray.id));
  if (step === 'sow') {
    await tx.delete(stockMovements).where(and(eq(stockMovements.trayId, tray.id), eq(stockMovements.reason, 'consumption')));
  }
  await tx.update(trayEvents).set({ undoneAt: new Date(), undoneBy: userId }).where(eq(trayEvents.id, target.id));
  return { status, undone: step ?? ('loss' as const) };
}

/** Annule une validation groupée : seulement les plateaux qu'elle a fait avancer et qui n'ont pas bougé depuis. */
export async function undoGroup(tx: Tx, sowingId: string, trayIds: string[], step: (typeof STEPS)[number], userId: string) {
  const list = await tx
    .select()
    .from(trays)
    .where(and(eq(trays.sowingId, sowingId), inArray(trays.id, trayIds), eq(trays.status, statusAfter(step))))
    .for('update');
  for (const t of list) await undoLast(tx, t, userId);
  return list.length;
}
