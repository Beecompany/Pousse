import { sql } from 'drizzle-orm';
import type { Tx } from '../db/client';

/**
 * Numéro suivant d'une série (« C » commandes, « BL », « F » factures), par
 * producteur et par année : C-2027-0001. Sans trou ni doublon (verrou de ligne).
 */
export async function nextNumber(tx: Tx, prefix: string, year: number): Promise<string> {
  const name = `${prefix}-${year}`;
  const rows = await tx.execute<{ value: number }>(sql`
    insert into counters (name, value) values (${name}, 1)
    on conflict (tenant_id, name) do update set value = counters.value + 1
    returning value`);
  return `${name}-${String(rows[0]!.value).padStart(4, '0')}`;
}
