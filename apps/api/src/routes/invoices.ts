import {
  billingSettingsSchema,
  creditNoteSchema,
  facturXml,
  fecLines,
  invoiceRunSchema,
  isValidIban,
  paymentInputSchema,
  reminderDue,
  type Role,
  round2,
  type VatRow,
} from '@pousse/shared';
import { and, asc, desc, eq, gte, inArray, lte, ne } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { type Tx, withTenant } from '../db/client';
import { customers, invoiceLines, invoices, payments, tenants } from '../db/schema';
import { parseCamt054 } from '../lib/camt054';
import { todayIso } from '../lib/dates';
import { type InvoiceDoc, invoicePdf, type Party } from '../lib/documents';
import { HttpError } from '../lib/errors';
import { farmOf } from '../lib/farm';
import { applyPayment, creditInvoice, runInvoicing } from '../lib/invoicing';

const isIsoDate = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
const canRead = (r: Role) => r === 'owner' || r === 'accountant';

const balanceOf = (i: { totalInclVat: number; paidAmount: number }) => round2(i.totalInclVat - i.paidAmount);

async function invoiceDoc(tx: Tx, id: string): Promise<{ doc: InvoiceDoc; row: typeof invoices.$inferSelect }> {
  const [row] = await tx.select().from(invoices).where(eq(invoices.id, id));
  if (!row) throw new HttpError(404, 'not_found');
  const lines = await tx.select().from(invoiceLines).where(eq(invoiceLines.invoiceId, id)).orderBy(asc(invoiceLines.position));
  const { tenant, party } = await farmOf(tx);
  const snap = JSON.parse(row.customerSnapshot) as { name: string; address: string; postalCode: string; city: string; country: 'CH' | 'FR'; vatNumber: string | null; siren?: string | null; email?: string | null };
  let creditedNumber: string | null = null;
  if (row.creditedInvoiceId) {
    const [c] = await tx.select({ number: invoices.number }).from(invoices).where(eq(invoices.id, row.creditedInvoiceId));
    creditedNumber = c?.number ?? null;
  }
  const customer: Party = { ...snap };
  return {
    row,
    doc: {
      kind: row.kind,
      farm: party,
      customer,
      number: row.number,
      issueDate: row.issueDate,
      dueDate: row.dueDate,
      periodFrom: row.periodFrom,
      periodTo: row.periodTo,
      currency: row.currency === 'EUR' ? 'EUR' : 'CHF',
      lines,
      vat: JSON.parse(row.vatBreakdown) as VatRow[],
      totalExclVat: row.totalExclVat,
      totalVat: row.totalVat,
      rounding: row.rounding,
      totalInclVat: row.totalInclVat,
      vatRegistered: tenant.vatRegistered,
      iban: tenant.iban,
      bic: tenant.bic,
      vatOnDebits: tenant.vatOnDebits,
      paymentReference: row.paymentReference,
      creditedNumber,
      note: row.note,
    },
  };
}

const csvCell = (v: string | number | null) => {
  const s = v === null ? '' : typeof v === 'number' ? v.toFixed(2) : v;
  return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/**
 * Facturation (M9) : paramètres, factures QR, avoirs, paiements, import
 * camt.054, relances, export pour la fiduciaire (décision Q3).
 */
export async function invoiceRoutes(app: FastifyInstance) {
  app.addContentTypeParser(['application/xml', 'text/xml'], { parseAs: 'string' }, (_req, body, done) => done(null, body));
  app.addHook('preHandler', app.requireAuth);
  app.addHook('preHandler', async (req) => {
    if (!canRead(req.auth.role)) throw new HttpError(403, 'forbidden');
    if (req.method !== 'GET' && req.auth.role !== 'owner') throw new HttpError(403, 'forbidden');
  });

  // --- Paramètres ---------------------------------------------------------

  app.get('/settings/billing', async (req) =>
    withTenant(app.db, req.auth.tenantId, async (tx) => {
      const { tenant: t } = await farmOf(tx);
      return {
        name: t.name,
        country: t.country,
        currency: t.currency,
        legalName: t.legalName,
        address: t.address,
        postalCode: t.postalCode,
        city: t.city,
        email: t.email,
        phone: t.phone,
        vatNumber: t.vatNumber,
        vatRegistered: t.vatRegistered,
        iban: t.iban,
        siren: t.siren,
        bic: t.bic,
        legalForm: t.legalForm,
        registration: t.registration,
        vatOnDebits: t.vatOnDebits,
        reminderGraceDays: t.reminderGraceDays,
        reminderIntervalDays: t.reminderIntervalDays,
      };
    }),
  );

  app.put('/settings/billing', async (req) => {
    const body = billingSettingsSchema.safeParse(req.body);
    if (!body.success) throw new HttpError(400, 'invalid_input', { issues: body.error.issues });
    const iban = body.data.iban ? body.data.iban.replace(/\s/g, '').toUpperCase() : null;
    if (iban && !isValidIban(iban)) throw new HttpError(400, 'invalid_iban');
    await withTenant(app.db, req.auth.tenantId, (tx) =>
      tx
        .update(tenants)
        .set({ ...body.data, iban, ...(body.data.siren ? { siren: body.data.siren.replace(/\s/g, '') } : {}) })
        .where(eq(tenants.id, req.auth.tenantId)),
    );
    return { ok: true };
  });

  // --- Factures -----------------------------------------------------------

  app.post('/invoices/run', async (req) => {
    const body = invoiceRunSchema.safeParse(req.body);
    if (!body.success) throw new HttpError(400, 'invalid_input', { issues: body.error.issues });
    const created = await withTenant(app.db, req.auth.tenantId, (tx) =>
      runInvoicing(tx, body.data.until, body.data.issueDate, req.auth.userId, body.data.customerId),
    );
    return { created: created.map((i) => ({ id: i.id, number: i.number, totalInclVat: i.totalInclVat })) };
  });

  app.get<{ Querystring: { from?: string; to?: string; status?: string; customerId?: string } }>('/invoices', async (req) => {
    const { from, to, status, customerId } = req.query;
    if ((from && !isIsoDate(from)) || (to && !isIsoDate(to))) throw new HttpError(400, 'invalid_input');
    return withTenant(app.db, req.auth.tenantId, async (tx) => {
      const rows = await tx
        .select({
          id: invoices.id,
          kind: invoices.kind,
          number: invoices.number,
          customerId: invoices.customerId,
          customer: customers.name,
          issueDate: invoices.issueDate,
          dueDate: invoices.dueDate,
          currency: invoices.currency,
          totalInclVat: invoices.totalInclVat,
          paidAmount: invoices.paidAmount,
          status: invoices.status,
          reminderLevel: invoices.reminderLevel,
        })
        .from(invoices)
        .innerJoin(customers, eq(customers.id, invoices.customerId))
        .where(
          and(
            from ? gte(invoices.issueDate, from) : undefined,
            to ? lte(invoices.issueDate, to) : undefined,
            customerId ? eq(invoices.customerId, customerId) : undefined,
            status === 'open' ? inArray(invoices.status, ['issued', 'partially_paid']) : undefined,
          ),
        )
        .orderBy(desc(invoices.issueDate), desc(invoices.number));
      return rows.map((r) => ({ ...r, balance: r.kind === 'invoice' && r.status !== 'cancelled' ? balanceOf(r) : 0 }));
    });
  });

  app.get<{ Params: { id: string } }>('/invoices/:id', async (req) =>
    withTenant(app.db, req.auth.tenantId, async (tx) => {
      const { row, doc } = await invoiceDoc(tx, req.params.id);
      const pays = await tx.select().from(payments).where(eq(payments.invoiceId, row.id)).orderBy(asc(payments.paidOn));
      return { ...row, customer: doc.customer, lines: doc.lines, vat: doc.vat, creditedNumber: doc.creditedNumber, payments: pays, balance: balanceOf(row) };
    }),
  );

  app.get<{ Params: { id: string } }>('/invoices/:id/pdf', async (req, reply) => {
    const { doc } = await withTenant(app.db, req.auth.tenantId, (tx) => invoiceDoc(tx, req.params.id));
    const pdf = await invoicePdf(doc);
    return reply.type('application/pdf').header('content-disposition', `inline; filename="${doc.number}.pdf"`).send(pdf);
  });

  /** XML Factur-X (EN 16931) seul, pour une plateforme agréée qui le demande. */
  app.get<{ Params: { id: string } }>('/invoices/:id/facturx.xml', async (req, reply) => {
    const { doc } = await withTenant(app.db, req.auth.tenantId, (tx) => invoiceDoc(tx, req.params.id));
    if (doc.farm.country !== 'FR') throw new HttpError(404, 'not_found');
    const xml = facturXml({ ...doc, seller: doc.farm, buyer: doc.customer, vatOnDebits: Boolean(doc.vatOnDebits) });
    return reply.type('application/xml; charset=utf-8').header('content-disposition', `attachment; filename="${doc.number}.xml"`).send(xml);
  });

  app.post<{ Params: { id: string } }>('/invoices/:id/credit-note', async (req, reply) => {
    const body = creditNoteSchema.safeParse(req.body);
    if (!body.success) throw new HttpError(400, 'invalid_input', { issues: body.error.issues });
    const credit = await withTenant(app.db, req.auth.tenantId, (tx) =>
      creditInvoice(tx, req.params.id, body.data.issueDate ?? todayIso(), body.data.reason, req.auth.userId),
    );
    return reply.code(201).send(credit);
  });

  // --- Paiements ----------------------------------------------------------

  app.post<{ Params: { id: string } }>('/invoices/:id/payments', async (req, reply) => {
    const body = paymentInputSchema.safeParse(req.body);
    if (!body.success) throw new HttpError(400, 'invalid_input', { issues: body.error.issues });
    const inv = await withTenant(app.db, req.auth.tenantId, async (tx) => {
      const [i] = await tx.select().from(invoices).where(eq(invoices.id, req.params.id));
      if (!i || i.kind !== 'invoice' || i.status === 'cancelled') throw new HttpError(404, 'not_found');
      await tx.insert(payments).values({ invoiceId: i.id, amount: body.data.amount, paidOn: body.data.paidOn, source: 'manual', note: body.data.note });
      return applyPayment(tx, i.id, body.data.amount);
    });
    return reply.code(201).send({ status: inv.status, paidAmount: inv.paidAmount, balance: balanceOf(inv) });
  });

  /**
   * Annule un paiement saisi à la main par une contre-écriture du même
   * montant : rien n'est effacé, l'export comptable garde les deux lignes.
   */
  app.post<{ Params: { id: string; paymentId: string } }>('/invoices/:id/payments/:paymentId/reverse', async (req, reply) => {
    const inv = await withTenant(app.db, req.auth.tenantId, async (tx) => {
      const [p] = await tx
        .select()
        .from(payments)
        .where(and(eq(payments.id, req.params.paymentId), eq(payments.invoiceId, req.params.id)))
        .for('update');
      if (!p) throw new HttpError(404, 'not_found');
      if (p.source !== 'manual' || p.reversalOf) throw new HttpError(409, 'payment_not_reversible');
      const [done] = await tx.select({ id: payments.id }).from(payments).where(eq(payments.reversalOf, p.id));
      if (done) throw new HttpError(409, 'payment_not_reversible');
      await tx.insert(payments).values({ invoiceId: p.invoiceId, amount: -p.amount, paidOn: todayIso(), source: 'manual', reversalOf: p.id });
      return applyPayment(tx, req.params.id, -p.amount);
    });
    return reply.code(201).send({ status: inv.status, paidAmount: inv.paidAmount, balance: balanceOf(inv) });
  });

  /**
   * Import d'un avis de crédit camt.054 (XML de la banque) : chaque crédit
   * dont la référence correspond à une facture est imputé ; les doublons
   * (même référence bancaire) sont ignorés.
   */
  app.post('/payments/camt054', async (req) => {
    const xml = typeof req.body === 'string' ? req.body : (req.body as { xml?: string } | null)?.xml;
    if (!xml) throw new HttpError(400, 'invalid_input');
    let credits;
    try {
      credits = parseCamt054(xml);
    } catch {
      throw new HttpError(400, 'invalid_camt');
    }
    return withTenant(app.db, req.auth.tenantId, async (tx) => {
      const result = { matched: [] as Array<{ number: string; amount: number; status: string }>, unmatched: [] as typeof credits, duplicates: 0 };
      for (const c of credits) {
        const [dup] = await tx.select({ id: payments.id }).from(payments).where(eq(payments.bankRef, c.bankRef));
        if (dup) {
          result.duplicates++;
          continue;
        }
        const [inv] = c.reference
          ? await tx
              .select()
              .from(invoices)
              .where(and(eq(invoices.paymentReference, c.reference), eq(invoices.kind, 'invoice'), ne(invoices.status, 'cancelled')))
          : [];
        await tx.insert(payments).values({
          invoiceId: inv?.id ?? null,
          amount: c.amount,
          paidOn: c.bookingDate,
          reference: c.reference,
          source: 'camt054',
          bankRef: c.bankRef,
          note: c.debtor,
        });
        if (inv) {
          const after = await applyPayment(tx, inv.id, c.amount);
          result.matched.push({ number: inv.number, amount: c.amount, status: after.status });
        } else result.unmatched.push(c);
      }
      return result;
    });
  });

  // --- Relances -----------------------------------------------------------

  app.get('/reminders', async (req) =>
    withTenant(app.db, req.auth.tenantId, async (tx) => {
      const { tenant } = await farmOf(tx);
      const today = todayIso();
      const open = await tx
        .select({
          id: invoices.id,
          number: invoices.number,
          customer: customers.name,
          email: customers.email,
          issueDate: invoices.issueDate,
          dueDate: invoices.dueDate,
          totalInclVat: invoices.totalInclVat,
          paidAmount: invoices.paidAmount,
          reminderLevel: invoices.reminderLevel,
          lastReminderOn: invoices.lastReminderOn,
        })
        .from(invoices)
        .innerJoin(customers, eq(customers.id, invoices.customerId))
        .where(and(eq(invoices.kind, 'invoice'), inArray(invoices.status, ['issued', 'partially_paid']), lte(invoices.dueDate, today)))
        .orderBy(asc(invoices.dueDate));
      return open.map((i) => {
        const balance = balanceOf(i);
        return { ...i, balance, nextLevel: reminderDue({ ...i, balance }, today, tenant.reminderGraceDays, tenant.reminderIntervalDays) };
      });
    }),
  );

  /** Enregistre la relance du niveau dû et renvoie le PDF du rappel. */
  app.post<{ Params: { id: string } }>('/invoices/:id/remind', async (req, reply) => {
    const today = todayIso();
    const doc = await withTenant(app.db, req.auth.tenantId, async (tx) => {
      const { tenant } = await farmOf(tx);
      const { row, doc } = await invoiceDoc(tx, req.params.id);
      if (row.kind !== 'invoice' || !['issued', 'partially_paid'].includes(row.status)) throw new HttpError(409, 'invalid_status');
      const balance = balanceOf(row);
      const level = reminderDue({ ...row, balance }, today, tenant.reminderGraceDays, tenant.reminderIntervalDays);
      if (!level) throw new HttpError(409, 'reminder_not_due');
      await tx.update(invoices).set({ reminderLevel: level, lastReminderOn: today }).where(eq(invoices.id, row.id));
      return { ...doc, reminder: { level, balance, date: today } };
    });
    const pdf = await invoicePdf(doc);
    return reply.type('application/pdf').header('content-disposition', `inline; filename="rappel-${doc.number}.pdf"`).send(pdf);
  });

  /** Réimprime le dernier rappel envoyé. */
  app.get<{ Params: { id: string } }>('/invoices/:id/reminder.pdf', async (req, reply) => {
    const doc = await withTenant(app.db, req.auth.tenantId, async (tx) => {
      const { row, doc } = await invoiceDoc(tx, req.params.id);
      if (!row.reminderLevel || !row.lastReminderOn) throw new HttpError(409, 'no_reminder');
      return { ...doc, reminder: { level: row.reminderLevel, balance: balanceOf(row), date: row.lastReminderOn } };
    });
    const pdf = await invoicePdf(doc);
    return reply.type('application/pdf').header('content-disposition', `inline; filename="rappel-${doc.number}.pdf"`).send(pdf);
  });

  // --- Export pour la fiduciaire -------------------------------------------

  /** Journal des ventes CSV (séparateur « ; »), une ligne par taux de TVA. */
  /** Écritures de ventes et d'encaissements au format FEC (France), pour l'expert-comptable. */
  app.get<{ Querystring: { from?: string; to?: string } }>('/exports/fec.txt', async (req, reply) => {
    const { from, to } = req.query;
    if (!isIsoDate(from) || !isIsoDate(to) || from > to) throw new HttpError(400, 'invalid_input');
    const data = await withTenant(app.db, req.auth.tenantId, async (tx) => {
      const { tenant } = await farmOf(tx);
      const list = await tx
        .select({ inv: invoices, customer: customers.name })
        .from(invoices)
        .innerJoin(customers, eq(customers.id, invoices.customerId))
        .where(and(gte(invoices.issueDate, from), lte(invoices.issueDate, to)));
      const pays = await tx
        .select({ pay: payments, number: invoices.number, customerId: invoices.customerId, customer: customers.name })
        .from(payments)
        .leftJoin(invoices, eq(invoices.id, payments.invoiceId))
        .leftJoin(customers, eq(customers.id, invoices.customerId))
        .where(and(gte(payments.paidOn, from), lte(payments.paidOn, to)));
      return { tenant, list, pays };
    });
    const code = (id: string) => `C${id.slice(0, 8).toUpperCase()}`;
    const lines = fecLines(
      data.list.map(({ inv, customer }) => ({
        kind: inv.kind,
        number: inv.number,
        issueDate: inv.issueDate,
        customerCode: code(inv.customerId),
        customerName: customer,
        vat: JSON.parse(inv.vatBreakdown) as VatRow[],
        totalInclVat: inv.totalInclVat,
        rounding: inv.rounding,
      })),
      data.pays.map(({ pay, number, customerId, customer }) => ({
        id: pay.id,
        paidOn: pay.paidOn,
        amount: pay.amount,
        invoiceNumber: number,
        customerCode: customerId ? code(customerId) : null,
        customerName: customer,
      })),
      to,
    );
    const siren = data.tenant.siren ?? 'SIREN';
    return reply
      .type('text/plain; charset=utf-8')
      .header('content-disposition', `attachment; filename="${siren}FEC${to.replace(/-/g, '')}.txt"`)
      .send(lines.join('\r\n') + '\r\n');
  });

  app.get<{ Querystring: { from?: string; to?: string } }>('/exports/accounting.csv', async (req, reply) => {
    const { from, to } = req.query;
    if (!isIsoDate(from) || !isIsoDate(to)) throw new HttpError(400, 'invalid_input');
    const rows = await withTenant(app.db, req.auth.tenantId, async (tx) => {
      const list = await tx
        .select({ inv: invoices, customer: customers.name })
        .from(invoices)
        .innerJoin(customers, eq(customers.id, invoices.customerId))
        .where(and(gte(invoices.issueDate, from), lte(invoices.issueDate, to)))
        .orderBy(asc(invoices.issueDate), asc(invoices.number));
      const pays = await tx
        .select({ pay: payments, number: invoices.number })
        .from(payments)
        .leftJoin(invoices, eq(invoices.id, payments.invoiceId))
        .where(and(gte(payments.paidOn, from), lte(payments.paidOn, to)))
        .orderBy(asc(payments.paidOn));
      return { list, pays };
    });
    const out = [['Type', 'Date', 'Pièce', 'Client', 'Monnaie', 'Taux TVA', 'Base HT', 'TVA', 'Total TTC', 'Statut'].join(';')];
    for (const { inv, customer } of rows.list) {
      const type = inv.kind === 'invoice' ? 'Facture' : 'Avoir';
      const vat = JSON.parse(inv.vatBreakdown) as VatRow[];
      vat.forEach((v, i) =>
        out.push(
          [type, inv.issueDate, inv.number, customer, inv.currency, `${v.rate}`, v.base, v.vat, i === 0 ? inv.totalInclVat : null, inv.status]
            .map(csvCell)
            .join(';'),
        ),
      );
      if (!vat.length) out.push([type, inv.issueDate, inv.number, customer, inv.currency, '', inv.totalExclVat, 0, inv.totalInclVat, inv.status].map(csvCell).join(';'));
    }
    for (const { pay, number } of rows.pays) {
      out.push(['Paiement', pay.paidOn, number ?? 'non attribué', pay.note ?? '', 'CHF', '', null, null, pay.amount, pay.source].map(csvCell).join(';'));
    }
    return reply
      .type('text/csv; charset=utf-8')
      .header('content-disposition', `attachment; filename="ventes-${from}-${to}.csv"`)
      .send('﻿' + out.join('\r\n') + '\r\n');
  });
}
