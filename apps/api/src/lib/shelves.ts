import { levelName, PLACED_STATUSES } from '@pousse/shared';
import { and, count, eq, inArray } from 'drizzle-orm';
import type { Tx } from '../db/client';
import { shelfLevels, trays } from '../db/schema';
import { HttpError } from './errors';

export type ShelfLevel = typeof shelfLevels.$inferSelect;

/** Niveau actif d'après le code de son étiquette, sinon 404. */
export async function findLevel(tx: Tx, code: string): Promise<ShelfLevel> {
  const [l] = await tx.select().from(shelfLevels).where(eq(shelfLevels.code, code.trim().toUpperCase()));
  if (!l) throw new HttpError(404, 'level_not_found');
  if (!l.active) throw new HttpError(409, 'level_inactive');
  return l;
}

/** Charge d'un niveau après une pose, renvoyée à l'écran de scan. */
export async function levelLoad(tx: Tx, level: ShelfLevel) {
  const [r] = await tx
    .select({ n: count() })
    .from(trays)
    .where(and(eq(trays.shelfLevelId, level.id), inArray(trays.status, [...PLACED_STATUSES])));
  const n = r?.n ?? 0;
  return { id: level.id, code: level.code, name: levelName(level), count: n, capacity: level.capacity, over: n > level.capacity };
}
