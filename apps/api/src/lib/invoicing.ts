import { dueDate, invoiceTotals, lineTotal, paymentReference, round2 } from '@pousse/shared';
import { and, asc, eq, inArray, isNull, lte } from 'drizzle-orm';
import type { Tx } from '../db/client';
import { customers, invoiceLines, invoices, orderLines, orders, products } from '../db/schema';
import { HttpError } from './errors';
import { farmOf } from './farm';
import { nextNumber } from './numbering';

export const customerSnapshot = (c: typeof customers.$inferSelect) =>
  JSON.stringify({
    name: c.name,
    address: c.billingAddress,
    postalCode: c.postalCode,
    city: c.city,
    country: c.country,
    vatNumber: c.vatNumber,
    siren: c.siren,
    email: c.email,
  });

/**
 * Facture un ensemble de commandes livrées d'un client. Les quantités
 * facturées sont les quantités livrées (refus déduits).
 */
export async function invoiceOrders(tx: Tx, customerId: string, orderIds: string[], issueDate: string, userId: string | null) {
  const { tenant } = await farmOf(tx);
  const [c] = await tx.select().from(customers).where(eq(customers.id, customerId));
  if (!c) throw new HttpError(404, 'not_found');
  const os = await tx
    .select()
    .from(orders)
    .where(and(inArray(orders.id, orderIds), eq(orders.customerId, customerId), eq(orders.status, 'delivered'), isNull(orders.invoiceId)))
    .orderBy(asc(orders.deliveryDate), asc(orders.number))
    .for('update');
  if (!os.length) throw new HttpError(409, 'nothing_to_invoice');
  const ls = await tx
    .select({ line: orderLines, product: products.name })
    .from(orderLines)
    .innerJoin(products, eq(products.id, orderLines.productId))
    .where(inArray(orderLines.orderId, os.map((o) => o.id)));

  const lines = os.flatMap((o) =>
    ls
      .filter((l) => l.line.orderId === o.id)
      .map((l) => {
        const q = l.line.deliveredQuantity ?? l.line.quantity;
        return {
          orderId: o.id,
          description: `${l.product} (BL ${o.deliveryNoteNumber ?? o.number}, ${o.deliveryDate.split('-').reverse().join('.')})`,
          quantity: q,
          unitPrice: l.line.unitPrice,
          discountPercent: l.line.discountPercent,
          vatRate: l.line.vatRate,
          lineTotal: lineTotal(q, l.line.unitPrice, l.line.discountPercent),
        };
      })
      .filter((l) => l.quantity > 0),
  );
  const currency = tenant.currency === 'EUR' ? 'EUR' : 'CHF';
  const totals = invoiceTotals(lines, currency, tenant.vatRegistered);
  const number = await nextNumber(tx, 'F', Number(issueDate.slice(0, 4)));
  const [inv] = await tx
    .insert(invoices)
    .values({
      number,
      customerId,
      issueDate,
      dueDate: dueDate(issueDate, c.paymentTermsDays),
      periodFrom: os[0]!.deliveryDate,
      periodTo: os.at(-1)!.deliveryDate,
      currency,
      totalExclVat: totals.totalExclVat,
      totalVat: totals.totalVat,
      rounding: totals.rounding,
      totalInclVat: totals.totalInclVat,
      vatBreakdown: JSON.stringify(totals.vat),
      paymentReference: tenant.iban ? paymentReference(tenant.iban, number) : null,
      customerSnapshot: customerSnapshot(c),
      createdBy: userId,
    })
    .returning();
  if (lines.length) await tx.insert(invoiceLines).values(lines.map((l, i) => ({ ...l, invoiceId: inv!.id, position: i + 1 })));
  await tx
    .update(orders)
    .set({ invoiceId: inv!.id, status: 'invoiced', updatedAt: new Date() })
    .where(inArray(orders.id, os.map((o) => o.id)));
  return inv!;
}

/**
 * Lance la facturation jusqu'à une date (décision Q9) : une facture par
 * livraison pour les clients « par livraison », une facture groupée pour les
 * clients « mensuelle » (toutes leurs livraisons non facturées).
 */
export async function runInvoicing(tx: Tx, until: string, issueDate: string, userId: string | null, customerId?: string) {
  const pending = await tx
    .select({ id: orders.id, customerId: orders.customerId, frequency: customers.billingFrequency })
    .from(orders)
    .innerJoin(customers, eq(customers.id, orders.customerId))
    .where(
      and(
        eq(orders.status, 'delivered'),
        isNull(orders.invoiceId),
        lte(orders.deliveryDate, until),
        customerId ? eq(orders.customerId, customerId) : undefined,
      ),
    )
    .orderBy(asc(orders.deliveryDate));
  const created = [];
  const monthly = new Map<string, string[]>();
  for (const o of pending) {
    if (o.frequency === 'per_delivery') created.push(await invoiceOrders(tx, o.customerId, [o.id], issueDate, userId));
    else monthly.set(o.customerId, [...(monthly.get(o.customerId) ?? []), o.id]);
  }
  for (const [customerId, ids] of monthly) created.push(await invoiceOrders(tx, customerId, ids, issueDate, userId));
  return created;
}

/** Avoir total d'une facture : montants négatifs, facture annulée. */
export async function creditInvoice(tx: Tx, invoiceId: string, issueDate: string, reason: string, userId: string | null) {
  const [inv] = await tx.select().from(invoices).where(eq(invoices.id, invoiceId)).for('update');
  if (!inv || inv.kind !== 'invoice') throw new HttpError(404, 'not_found');
  if (inv.status === 'cancelled') throw new HttpError(409, 'already_cancelled');
  if (inv.paidAmount > 0) throw new HttpError(409, 'already_paid');
  const lines = await tx.select().from(invoiceLines).where(eq(invoiceLines.invoiceId, inv.id)).orderBy(asc(invoiceLines.position));
  const number = await nextNumber(tx, 'AV', Number(issueDate.slice(0, 4)));
  const neg = (n: number) => round2(-n);
  const [credit] = await tx
    .insert(invoices)
    .values({
      kind: 'credit_note',
      number,
      customerId: inv.customerId,
      creditedInvoiceId: inv.id,
      issueDate,
      dueDate: issueDate,
      currency: inv.currency,
      totalExclVat: neg(inv.totalExclVat),
      totalVat: neg(inv.totalVat),
      rounding: neg(inv.rounding),
      totalInclVat: neg(inv.totalInclVat),
      vatBreakdown: JSON.stringify(
        (JSON.parse(inv.vatBreakdown) as Array<{ rate: number; base: number; vat: number }>).map((v) => ({ ...v, base: neg(v.base), vat: neg(v.vat) })),
      ),
      customerSnapshot: inv.customerSnapshot,
      status: 'paid',
      note: reason,
      createdBy: userId,
    })
    .returning();
  await tx.insert(invoiceLines).values(
    lines.map((l) => ({ ...l, id: undefined, invoiceId: credit!.id, quantity: -l.quantity, lineTotal: neg(l.lineTotal) })),
  );
  await tx.update(invoices).set({ status: 'cancelled' }).where(eq(invoices.id, inv.id));
  // Les commandes redeviennent facturables (pour une facture corrigée).
  await tx.update(orders).set({ invoiceId: null, status: 'delivered' }).where(eq(orders.invoiceId, inv.id));
  return credit!;
}

/** Enregistre un paiement et met à jour le statut de la facture. */
export async function applyPayment(tx: Tx, invoiceId: string, amount: number) {
  const [inv] = await tx.select().from(invoices).where(eq(invoices.id, invoiceId)).for('update');
  if (!inv) throw new HttpError(404, 'not_found');
  const paid = round2(inv.paidAmount + amount);
  const status = paid >= inv.totalInclVat - 0.004 ? 'paid' : paid > 0 ? 'partially_paid' : 'issued';
  await tx.update(invoices).set({ paidAmount: paid, status }).where(eq(invoices.id, inv.id));
  return { ...inv, paidAmount: paid, status };
}
