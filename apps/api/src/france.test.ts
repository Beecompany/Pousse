/** Tests d'intégration du lot 5b : facturation France (EUR, TVA 5,5 %, Factur-X, FEC). */
import { randomUUID } from 'node:crypto';
import { addDays } from '@pousse/shared';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app';
import { createDb } from './db/client';
import { memberships, tenants, users } from './db/schema';
import { hashPassword } from './lib/auth';
import { todayIso } from './lib/dates';

const owner = createDb(process.env.DATABASE_OWNER_URL!);
const appDb = createDb(process.env.DATABASE_URL!);
const app = await buildApp({ db: appDb.db });
const run = randomUUID().slice(0, 8);
const password = 'motdepasse-test';
let h: { cookie: string };
const call = (method: 'GET' | 'POST' | 'PUT', url: string, payload?: unknown) =>
  app.inject({ method, url: `/api${url}`, headers: h, ...(payload ? { payload: payload as object } : {}) });
const today = todayIso();
const delivery = addDays(today, 1);
let customer: string;
let invoice: { id: string; number: string; totalInclVat: number };

beforeAll(async () => {
  const [t] = await owner.db.insert(tenants).values({ name: 'Quelque Chose de Frais', slug: `fr-${run}`, country: 'FR', currency: 'EUR' }).returning();
  const [u] = await owner.db.insert(users).values({ email: `owner-${run}@test.local`, name: 'o', passwordHash: await hashPassword(password) }).returning();
  await owner.db.insert(memberships).values({ userId: u!.id, tenantId: t!.id, role: 'owner' });
  const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: `owner-${run}@test.local`, password } });
  h = { cookie: `pousse_session=${res.cookies.find((c) => c.name === 'pousse_session')!.value}` };

  const radis = (await call('POST', '/varieties', { name: 'Radis', code: 'RAD', seedGramsPerTray: 30, soakHours: 0, blackoutDays: 3, weightDays: 0, lightDays: 5, expectedYieldGramsPerTray: 300, shelfLifeDays: 7, reservePercent: 10, active: true })).json().id;
  const box = (await call('POST', '/products', { name: 'Radis 50 g', sku: 'RAD-50', unit: 'box', netGrams: 50, vatRate: 5.5, components: [{ varietyId: radis, sharePercent: 100 }] })).json().id;
  const pl = (await call('POST', '/price-lists', { name: 'Restos', prices: [{ productId: box, unitPrice: 2.9 }], discounts: [] })).json().id;
  customer = (await call('POST', '/customers', { name: 'Restaurant Le Lac', billingAddress: '3 quai Perrière', postalCode: '74000', city: 'Annecy', country: 'FR', siren: '404 833 048', vatNumber: 'FR83404833048', priceListId: pl, billingFrequency: 'per_delivery' })).json().id;
  const o = (await call('POST', '/orders', { customerId: customer, deliveryDate: delivery, lines: [{ productId: box, quantity: 24 }] })).json().id;
  await call('POST', `/orders/${o}/prepare`, {});
  await call('POST', `/orders/${o}/deliver`, {});
});

afterAll(async () => {
  await owner.db.execute(sql`delete from tenants where slug like ${'%-' + run}`);
  await owner.db.execute(sql`delete from users where email like ${'%' + run + '%'}`);
  await app.close();
  await owner.close();
  await appDb.close();
});

describe('facturation France', () => {
  it('paramètres : SIREN contrôlé, mentions enregistrées', async () => {
    const s = { legalName: 'Quelque Chose de Frais SAS', address: '12 route des Alpes', postalCode: '74000', city: 'Annecy', vatRegistered: true, vatNumber: 'FR40303265045', iban: 'FR76 3000 6000 0112 3456 7890 189', bic: 'AGRIFRPP', legalForm: 'SAS au capital de 5 000 €', registration: 'RCS Annecy 303 265 045', reminderGraceDays: 5, reminderIntervalDays: 14 };
    expect((await call('PUT', '/settings/billing', { ...s, siren: '303265046' })).statusCode).toBe(400);
    expect((await call('PUT', '/settings/billing', { ...s, siren: '303 265 045' })).statusCode).toBe(200);
    expect((await call('GET', '/settings/billing')).json()).toMatchObject({ siren: '303265045', bic: 'AGRIFRPP', vatOnDebits: false });
    expect((await call('POST', '/customers', { name: 'X', billingAddress: 'r', postalCode: '1', city: 'c', siren: '123' })).statusCode).toBe(400);
  });

  it('facture en euros, TVA 5,5 %, sans arrondi au 5 centimes', async () => {
    const r = (await call('POST', '/invoices/run', { until: delivery, issueDate: delivery })).json();
    expect(r.created).toHaveLength(1);
    invoice = r.created[0];
    // 24 × 2,90 = 69,60 + TVA 5,5 % 3,83 = 73,43
    expect(invoice.totalInclVat).toBe(73.43);
    expect((await call('GET', `/invoices/${invoice.id}`)).json()).toMatchObject({ currency: 'EUR', paymentReference: expect.stringMatching(/^RF/) });
  });

  it('PDF Factur-X : PDF/A-3 avec le XML EN 16931 embarqué', async () => {
    const pdf = await call('GET', `/invoices/${invoice.id}/pdf`);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    const raw = pdf.rawPayload.toString('latin1');
    expect(raw).toContain('/AFRelationship /Data');
    expect(raw).toContain('factur-x.xml');
    expect(raw).toContain('<pdfaid:part>3</pdfaid:part>');
    expect(raw).toContain('<fx:ConformanceLevel>EN 16931</fx:ConformanceLevel>');
    const xml = (await call('GET', `/invoices/${invoice.id}/facturx.xml`)).body;
    expect(xml).toContain('<ram:ID schemeID="0002">404833048</ram:ID>');
    expect(xml).toContain('<ram:RateApplicablePercent>5.5</ram:RateApplicablePercent>');
    expect(xml).toContain('<ram:DuePayableAmount>73.43</ram:DuePayableAmount>');
    expect(xml).toContain('<ram:BICID>AGRIFRPP</ram:BICID>');
  });

  it('export FEC équilibré, nommé d’après le SIREN', async () => {
    await call('POST', `/invoices/${invoice.id}/payments`, { amount: 73.43, paidOn: delivery });
    const res = await call('GET', `/exports/fec.txt?from=${today}&to=${addDays(today, 31)}`);
    expect(res.headers['content-disposition']).toContain('303265045FEC');
    const rows = res.body.trim().split('\r\n').map((l) => l.split('\t'));
    expect(rows[0]![0]).toBe('JournalCode');
    expect(rows).toHaveLength(1 + 3 + 2);
    const n = (s: string) => Number(s.replace(',', '.'));
    expect(rows.slice(1).reduce((a, r) => a + n(r[11]!) - n(r[12]!), 0)).toBeCloseTo(0, 6);
  });
});
