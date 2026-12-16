/** Tests d'intégration du lot 5a : prévisions de ventes et semis. */
import { randomUUID } from 'node:crypto';
import { addDays } from '@pousse/shared';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app';
import { createDb } from './db/client';
import { memberships, orders, tenants, users } from './db/schema';
import { hashPassword } from './lib/auth';
import { todayIso } from './lib/dates';

const owner = createDb(process.env.DATABASE_OWNER_URL!);
const appDb = createDb(process.env.DATABASE_URL!);
const app = await buildApp({ db: appDb.db });
const run = randomUUID().slice(0, 8);
const password = 'motdepasse-test';
let h: { cookie: string };
const call = (method: 'GET' | 'POST', url: string, payload?: unknown) =>
  app.inject({ method, url: `/api${url}`, headers: h, ...(payload ? { payload: payload as object } : {}) });
const today = todayIso();
let cafe: string;
let product: string;

beforeAll(async () => {
  const [t] = await owner.db.insert(tenants).values({ name: 'Ferme Prévisions', slug: `fc-${run}`, country: 'CH', currency: 'CHF' }).returning();
  const [u] = await owner.db.insert(users).values({ email: `owner-${run}@test.local`, name: 'o', passwordHash: await hashPassword(password) }).returning();
  await owner.db.insert(memberships).values({ userId: u!.id, tenantId: t!.id, role: 'owner' });
  const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: `owner-${run}@test.local`, password } });
  h = { cookie: `pousse_session=${res.cookies.find((c) => c.name === 'pousse_session')!.value}` };

  const radis = (await call('POST', '/varieties', { name: 'Radis', code: 'RAD', seedGramsPerTray: 30, soakHours: 0, blackoutDays: 3, weightDays: 0, lightDays: 5, expectedYieldGramsPerTray: 300, shelfLifeDays: 7, reservePercent: 0, active: true })).json().id;
  product = (await call('POST', '/products', { name: 'Radis 100 g', sku: 'RAD-100', unit: 'box', netGrams: 100, vatRate: 2.6, components: [{ varietyId: radis, sharePercent: 100 }] })).json().id;
  const pl = (await call('POST', '/price-lists', { name: 'Restos', prices: [{ productId: product, unitPrice: 8 }], discounts: [] })).json().id;
  cafe = (await call('POST', '/customers', { name: 'Café', billingAddress: 'Rue 1', postalCode: '1637', city: 'Charmey', priceListId: pl })).json().id;

  // Historique : 6 boîtes livrées le même jour de semaine que J+7, chaque semaine depuis 8 semaines (tendance neutre).
  for (let k = 2; k <= 9; k++) {
    const o = (await call('POST', '/orders', { customerId: cafe, deliveryDate: addDays(today, 7 - 7 * k), lines: [{ productId: product, quantity: 6 }] })).json();
    await owner.db.update(orders).set({ status: 'delivered' }).where(eq(orders.id, o.id));
  }
});

afterAll(async () => {
  await owner.db.execute(sql`delete from tenants where slug like ${'%-' + run}`);
  await owner.db.execute(sql`delete from users where email like ${'%' + run + '%'}`);
  await app.close();
  await owner.close();
  await appDb.close();
});

describe('prévisions', () => {
  it('prévoit 600 g le même jour de semaine, moins ce qui est déjà commandé', async () => {
    const day = addDays(today, 7);
    await call('POST', '/orders', { customerId: cafe, deliveryDate: day, lines: [{ productId: product, quantity: 2 }] });
    const f = (await call('GET', `/forecast?from=${addDays(today, 1)}&to=${day}`)).json();
    expect(f.rows).toEqual([expect.objectContaining({ date: day, variety: 'Radis', forecastGrams: 600, orderedGrams: 200, uncoveredGrams: 400 })]);
  });

  it('les suggestions de semis incluent la part prévue sur demande', async () => {
    const day = addDays(today, 7);
    const without = (await call('GET', `/planning/suggestions?from=${day}&to=${day}`)).json().suggestions;
    expect(without[0]).toMatchObject({ demandGrams: 200, forecastExtraGrams: 0, neededTrays: 1 });
    const withFc = (await call('GET', `/planning/suggestions?from=${day}&to=${day}&forecast=1`)).json().suggestions;
    expect(withFc[0]).toMatchObject({ demandGrams: 600, forecastExtraGrams: 400, neededTrays: 2 });
  });

  it('refuse une période trop longue', async () => {
    expect((await call('GET', `/forecast?from=${today}&to=${addDays(today, 200)}`)).statusCode).toBe(400);
  });
});
