/** Tests d'intégration : préparation, BL, traçabilité, factures QR, avoirs, paiements, relances. */
import { randomUUID } from 'node:crypto';
import { addDays, harvestLotCode } from '@pousse/shared';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app';
import { createDb } from './db/client';
import { memberships, tenants, users } from './db/schema';
import { hashPassword } from './lib/auth';
import { parseCamt054 } from './lib/camt054';
import { todayIso } from './lib/dates';

const owner = createDb(process.env.DATABASE_OWNER_URL!);
const appDb = createDb(process.env.DATABASE_URL!);
const app = await buildApp({ db: appDb.db });
const run = randomUUID().slice(0, 8);
const password = 'motdepasse-test';
type H = { cookie: string };
let h: H;
let grower: H;

async function login(email: string): Promise<H> {
  const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password } });
  expect(res.statusCode).toBe(200);
  return { cookie: `pousse_session=${res.cookies.find((c) => c.name === 'pousse_session')!.value}` };
}
const call = (method: 'GET' | 'POST' | 'PUT', url: string, payload?: unknown, hd: H = h) =>
  app.inject({ method, url: `/api${url}`, headers: hd, ...(payload ? { payload: payload as object } : {}) });

const today = todayIso();
const delivery = addDays(today, 2);
const issueDate = addDays(today, -60); // factures anciennes : relance due
const QR_IBAN = 'CH44 3199 9123 0008 8901 2';
let radis: string;
let box: string;
let packaging: string;
let cafe: string;
let bistro: string;
let cafeOrder: string;
const bistroOrders: string[] = [];

beforeAll(async () => {
  const [t] = await owner.db.insert(tenants).values({ name: 'Ferme', slug: `factu-${run}`, country: 'CH', currency: 'CHF' }).returning();
  for (const role of ['owner', 'grower'] as const) {
    const [u] = await owner.db.insert(users).values({ email: `${role}-${run}@test.local`, name: role, passwordHash: await hashPassword(password) }).returning();
    await owner.db.insert(memberships).values({ userId: u!.id, tenantId: t!.id, role });
  }
  h = await login(`owner-${run}@test.local`);
  grower = await login(`grower-${run}@test.local`);
  radis = (await call('POST', '/varieties', { name: 'Radis', code: 'RAD', seedGramsPerTray: 30, soakHours: 0, blackoutDays: 3, weightDays: 0, lightDays: 5, expectedYieldGramsPerTray: 300, shelfLifeDays: 7, reservePercent: 10, active: true })).json().id;
  packaging = (await call('POST', '/stock/items', { kind: 'packaging', name: 'Boîte 250 ml', unit: 'pce' })).json().id;
  await call('POST', '/stock/receipts', { itemId: packaging, quantity: 100 });
  box = (await call('POST', '/products', { name: 'Radis 50 g', sku: 'RAD-50', unit: 'box', netGrams: 50, vatRate: 2.6, packagingItemId: packaging, components: [{ varietyId: radis, sharePercent: 100 }] })).json().id;
  const pl = (await call('POST', '/price-lists', { name: 'Restos', prices: [{ productId: box, unitPrice: 6 }], discounts: [] })).json().id;
  const base = { billingAddress: 'Rue du Lac 1', postalCode: '1637', city: 'Charmey', priceListId: pl };
  cafe = (await call('POST', '/customers', { ...base, name: 'Café', billingFrequency: 'per_delivery', paymentTermsDays: 10 })).json().id;
  bistro = (await call('POST', '/customers', { ...base, name: 'Bistro', billingFrequency: 'monthly' })).json().id;
  cafeOrder = (await call('POST', '/orders', { customerId: cafe, deliveryDate: delivery, lines: [{ productId: box, quantity: 10 }] })).json().id;
  for (const d of [delivery, addDays(delivery, 1)]) {
    bistroOrders.push((await call('POST', '/orders', { customerId: bistro, deliveryDate: d, lines: [{ productId: box, quantity: 3 }] })).json().id);
  }
});

afterAll(async () => {
  await owner.db.execute(sql`delete from tenants where slug like ${'%-' + run}`);
  await owner.db.execute(sql`delete from users where email like ${'%' + run + '%'}`);
  await app.close();
  await owner.close();
  await appDb.close();
});

describe('paramètres de facturation', () => {
  it('refuse un IBAN invalide, accepte un QR-IBAN', async () => {
    const s = { legalName: 'Pousse Sàrl', address: 'Route 2', postalCode: '1637', city: 'Charmey', vatRegistered: true, vatNumber: 'CHE-123.456.789 TVA', reminderGraceDays: 5, reminderIntervalDays: 14 };
    expect((await call('PUT', '/settings/billing', { ...s, iban: 'CH00 1234' })).json().error).toBe('invalid_iban');
    expect((await call('PUT', '/settings/billing', { ...s, iban: QR_IBAN })).statusCode).toBe(200);
    expect((await call('GET', '/settings/billing')).json()).toMatchObject({ iban: QR_IBAN.replace(/\s/g, ''), legalName: 'Pousse Sàrl' });
  });

  it('réservé au dirigeant', async () => {
    expect((await call('GET', '/invoices', undefined, grower)).statusCode).toBe(403);
  });
});

describe('préparation et livraison', () => {
  it('liste de préparation par variété', async () => {
    const p = (await call('GET', `/preparation?date=${delivery}`)).json();
    expect(p.harvest).toEqual([expect.objectContaining({ variety: 'Radis', grams: 650, lot: harvestLotCode('RAD', delivery) })]);
    expect(p.orders).toHaveLength(2);
  });

  it('prépare : BL, lots, DLC, emballages déduits', async () => {
    const o = (await call('POST', `/orders/${cafeOrder}/prepare`, {})).json();
    expect(o).toMatchObject({ status: 'prepared', deliveryNoteNumber: expect.stringMatching(/^BL-\d{4}-0001$/) });
    expect(o.lines[0]).toMatchObject({ deliveredQuantity: 10, harvestLots: [harvestLotCode('RAD', delivery)], bestBefore: addDays(delivery, 7) });
    // Re-préparer avec 9 boîtes rend une boîte au stock, même n° de BL.
    const again = (await call('POST', `/orders/${cafeOrder}/prepare`, { lines: [{ lineId: o.lines[0].id, quantity: 9 }] })).json();
    expect(again.deliveryNoteNumber).toBe(o.deliveryNoteNumber);
    const stock = (await call('GET', '/stock')).json() as { items: Array<{ id: string; balance: number }> } | Array<{ id: string; balance: number }>;
    const items = Array.isArray(stock) ? stock : stock.items;
    expect(items.find((i) => i.id === packaging)!.balance).toBe(91);
  });

  it('PDF du bon de livraison et des étiquettes', async () => {
    const bl = await call('GET', `/orders/${cafeOrder}/delivery-note.pdf`);
    expect(bl.headers['content-type']).toBe('application/pdf');
    expect(bl.rawPayload.subarray(0, 4).toString()).toBe('%PDF');
    const labels = await call('GET', `/orders/${cafeOrder}/box-labels.pdf`);
    expect(labels.rawPayload.toString('latin1').match(/\/Type \/Page\b/g)).toHaveLength(9);
    expect((await call('GET', `/orders/${bistroOrders[0]}/delivery-note.pdf`)).json().error).toBe('not_prepared');
  });

  it('livre avec un refus', async () => {
    const o = (await call('GET', `/orders/${cafeOrder}`)).json();
    expect((await call('POST', `/orders/${cafeOrder}/deliver`, { lines: [{ lineId: o.lines[0].id, quantity: 12 }] })).json().error).toBe('quantity_above_prepared');
    const d = (await call('POST', `/orders/${cafeOrder}/deliver`, { lines: [{ lineId: o.lines[0].id, quantity: 8 }] })).json();
    expect(d).toMatchObject({ status: 'delivered' });
    expect(d.lines[0].deliveredQuantity).toBe(8);
    for (const id of bistroOrders) {
      await call('POST', `/orders/${id}/prepare`, {});
      await call('POST', `/orders/${id}/deliver`, {});
    }
  });

  it('traçabilité : du lot de récolte aux clients livrés', async () => {
    const t = (await call('GET', `/trace?lot=${harvestLotCode('RAD', delivery)}`)).json();
    expect(t.deliveries.map((d: { customer: string }) => d.customer).sort()).toEqual(['Bistro', 'Café']);
  });
});

describe('factures', () => {
  let cafeInvoice: { id: string; number: string; totalInclVat: number };
  let bistroInvoice: { id: string; number: string };

  it('facture par livraison et mensuelle groupée', async () => {
    const r = (await call('POST', '/invoices/run', { until: addDays(delivery, 1), issueDate })).json();
    expect(r.created).toHaveLength(2);
    const list = (await call('GET', '/invoices')).json() as Array<{ id: string; number: string; customer: string; totalInclVat: number }>;
    cafeInvoice = list.find((i) => i.customer === 'Café')!;
    bistroInvoice = list.find((i) => i.customer === 'Bistro')!;
    // Café : 8 × 6.00 = 48.00 + TVA 2,6 % 1.25 = 49.25
    expect(cafeInvoice.totalInclVat).toBe(49.25);
    // Bistro : 2 × 3 × 6.00 = 36.00 + 0.94 = 36.94, arrondi à 36.95
    const b = (await call('GET', `/invoices/${bistroInvoice.id}`)).json();
    expect(b).toMatchObject({ totalExclVat: 36, totalVat: 0.94, rounding: 0.01, totalInclVat: 36.95, periodFrom: delivery, periodTo: addDays(delivery, 1) });
    expect(b.lines).toHaveLength(2);
    expect(b.paymentReference).toMatch(/^\d{27}$/);
    expect((await call('GET', `/orders/${cafeOrder}`)).json().status).toBe('invoiced');
    // Rien de plus à facturer.
    expect((await call('POST', '/invoices/run', { until: addDays(delivery, 1), issueDate })).json().created).toHaveLength(0);
  });

  it('PDF avec QR-facture', async () => {
    const pdf = await call('GET', `/invoices/${cafeInvoice.id}/pdf`);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect(pdf.rawPayload.length).toBeGreaterThan(5000);
  });

  it('avoir : annule la facture, les commandes redeviennent facturables', async () => {
    const c = await call('POST', `/invoices/${bistroInvoice.id}/credit-note`, { reason: 'Prix erroné' });
    expect(c.statusCode).toBe(201);
    expect(c.json()).toMatchObject({ kind: 'credit_note', number: expect.stringMatching(/^AV-/), totalInclVat: -36.95 });
    expect((await call('GET', `/invoices/${bistroInvoice.id}`)).json().status).toBe('cancelled');
    const again = (await call('POST', '/invoices/run', { until: addDays(delivery, 1), issueDate, customerId: bistro })).json();
    expect(again.created).toHaveLength(1);
    bistroInvoice = again.created[0];
  });

  it('paiement partiel manuel', async () => {
    const p = (await call('POST', `/invoices/${cafeInvoice.id}/payments`, { amount: 20, paidOn: today })).json();
    expect(p).toMatchObject({ status: 'partially_paid', balance: 29.25 });
    expect((await call('POST', `/invoices/${cafeInvoice.id}/credit-note`, { reason: 'Test avoir' })).json().error).toBe('already_paid');
  });

  it('import camt.054 : imputation par référence, doublons ignorés', async () => {
    const ref = (await call('GET', `/invoices/${bistroInvoice.id}`)).json().paymentReference as string;
    const xml = camt([{ amount: 36.95, ref, bankRef: `B-${run}-1` }, { amount: 10, ref: '000000000000000000000000000', bankRef: `B-${run}-2` }]);
    const r = (await app.inject({ method: 'POST', url: '/api/payments/camt054', headers: { ...h, 'content-type': 'application/xml' }, payload: xml })).json();
    expect(r.matched).toEqual([{ number: bistroInvoice.number, amount: 36.95, status: 'paid' }]);
    expect(r.unmatched).toHaveLength(1);
    const again = (await app.inject({ method: 'POST', url: '/api/payments/camt054', headers: { ...h, 'content-type': 'application/xml' }, payload: xml })).json();
    expect(again).toMatchObject({ duplicates: 2, matched: [] });
  });

  it('relances : niveau 1 dû, puis pas avant l’intervalle', async () => {
    const due = (await call('GET', '/reminders')).json() as Array<{ id: string; nextLevel: number | null; balance: number }>;
    expect(due.find((d) => d.id === cafeInvoice.id)).toMatchObject({ nextLevel: 1, balance: 29.25 });
    const r = await call('POST', `/invoices/${cafeInvoice.id}/remind`);
    expect(r.headers['content-type']).toBe('application/pdf');
    expect((await call('POST', `/invoices/${cafeInvoice.id}/remind`)).json().error).toBe('reminder_not_due');
    expect((await call('GET', `/invoices/${cafeInvoice.id}/reminder.pdf`)).statusCode).toBe(200);
  });

  it('export CSV pour la fiduciaire', async () => {
    const r = await call('GET', `/exports/accounting.csv?from=${addDays(today, -90)}&to=${today}`);
    const rows = r.body.replace(/^﻿/, '').trim().split('\r\n');
    expect(rows[0]).toMatch(/^Type;Date;Pièce/);
    expect(rows.filter((l) => l.startsWith('Facture;'))).toHaveLength(3);
    expect(rows.filter((l) => l.startsWith('Avoir;'))).toHaveLength(1);
    expect(rows.filter((l) => l.startsWith('Paiement;'))).toHaveLength(3);
  });
});

describe('camt.054', () => {
  it('lit les crédits et ignore les débits', () => {
    const credits = parseCamt054(camt([{ amount: 12.5, ref: '210000000003139471430009017', bankRef: 'X1' }], true));
    expect(credits).toEqual([{ amount: 12.5, currency: 'CHF', bookingDate: today, reference: '210000000003139471430009017', bankRef: 'X1', debtor: 'Client SA' }]);
  });
});

function camt(entries: Array<{ amount: number; ref: string; bankRef: string }>, withDebit = false) {
  const tx = (e: (typeof entries)[number]) => `
        <TxDtls>
          <Refs><AcctSvcrRef>${e.bankRef}</AcctSvcrRef></Refs>
          <Amt Ccy="CHF">${e.amount.toFixed(2)}</Amt>
          <CdtDbtInd>CRDT</CdtDbtInd>
          <RltdPties><Dbtr><Pty><Nm>Client SA</Nm></Pty></Dbtr></RltdPties>
          <RmtInf><Strd><CdtrRefInf><Tp><CdOrPrtry><Prtry>QRR</Prtry></CdOrPrtry></Tp><Ref>${e.ref}</Ref></CdtrRefInf></Strd></RmtInf>
        </TxDtls>`;
  const debit = withDebit
    ? `<Ntry><Amt Ccy="CHF">99.00</Amt><CdtDbtInd>DBIT</CdtDbtInd><BookgDt><Dt>${today}</Dt></BookgDt><AcctSvcrRef>D1</AcctSvcrRef></Ntry>`
    : '';
  return `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.054.001.08">
  <BkToCstmrDbtCdtNtfctn>
    <GrpHdr><MsgId>M1</MsgId><CreDtTm>${today}T08:00:00</CreDtTm></GrpHdr>
    <Ntfctn>
      <Id>N1</Id>
      <Acct><Id><IBAN>CH4431999123000889012</IBAN></Id></Acct>
      ${debit}
      <Ntry>
        <Amt Ccy="CHF">${entries.reduce((s, e) => s + e.amount, 0).toFixed(2)}</Amt>
        <CdtDbtInd>CRDT</CdtDbtInd>
        <BookgDt><Dt>${today}</Dt></BookgDt>
        <AcctSvcrRef>E-${entries[0]!.bankRef}</AcctSvcrRef>
        <NtryDtls>${entries.map(tx).join('')}
        </NtryDtls>
      </Ntry>
    </Ntfctn>
  </BkToCstmrDbtCdtNtfctn>
</Document>`;
}
