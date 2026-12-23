import { addDays, recurringDates } from '@pousse/shared';
import { and, eq, gte, lte } from 'drizzle-orm';
import type { Tx } from '../db/client';
import { orderLines, orders, recurringOrderLines, recurringOrders } from '../db/schema';
import { todayIso } from './dates';
import { HttpError } from './errors';
import { nextNumber } from './numbering';
import { priceLines } from './pricing';

/** Horizon de génération des commandes récurrentes. */
export const RECURRING_HORIZON_DAYS = 21;

/** Commandes récurrentes attendues entre deux dates et pas encore créées, avec leurs lignes. */
export async function dueRecurring(tx: Tx, from: string, to: string) {
  const rules = await tx.select().from(recurringOrders).where(eq(recurringOrders.paused, false));
  const due = [];
  for (const rule of rules) {
    const dates = recurringDates(rule, from, to);
    if (!dates.length) continue;
    const existing = await tx
      .select({ d: orders.deliveryDate })
      .from(orders)
      .where(and(eq(orders.recurringId, rule.id), gte(orders.deliveryDate, from), lte(orders.deliveryDate, to)));
    const lines = await tx.select().from(recurringOrderLines).where(eq(recurringOrderLines.recurringId, rule.id));
    for (const date of dates) {
      if (existing.some((e) => e.d === date)) continue;
      try {
        due.push({ rule, date, priced: await priceLines(tx, rule.customerId, date, lines) });
      } catch (e) {
        // Produit retiré ou sans prix : la date est sautée, visible dans le récurrent.
        if (!(e instanceof HttpError)) throw e;
      }
    }
  }
  return due;
}

/**
 * Crée les commandes des récurrents pour les prochains jours, une seule fois
 * par date (index unique). Une commande générée se modifie ou s'annule ensuite
 * comme les autres ; une semaine sautée n'est pas générée.
 */
export async function generateRecurringOrders(tx: Tx, userId: string | null, horizonDays = RECURRING_HORIZON_DAYS) {
  const from = todayIso();
  let created = 0;
  for (const { rule: r, date: d, priced } of await dueRecurring(tx, from, addDays(from, horizonDays))) {
    const number = await nextNumber(tx, 'C', Number(d.slice(0, 4)));
    const [o] = await tx
      .insert(orders)
      .values({
        number,
        customerId: r.customerId,
        deliveryDate: d,
        source: 'recurring',
        recurringId: r.id,
        totalExclVat: priced.totalExclVat,
        createdBy: userId,
      })
      .onConflictDoNothing()
      .returning();
    if (!o) continue;
    await tx.insert(orderLines).values(priced.lines.map((l) => ({ ...l, orderId: o.id })));
    created++;
  }
  return created;
}
