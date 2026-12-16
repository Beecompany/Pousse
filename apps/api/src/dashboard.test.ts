/** Tests d'intégration du lot 4 : coût de revient, marges, réel / BP. */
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
type H = { cookie: string };
let h: H;
let accountant: H;
const call = (method: 'GET' | 'POST' | 'PUT' | 'PATCH', url: string, payload?: unknown, hd: H = h) =>
  app.inject({ method, url: `/api${url}`, headers: hd, ...(payload ? { payload: payload as object } : {}) });
const today = todayIso();
const from = addDays(today, -30);
const to = addDays(today, 30);

beforeAll(async () => {
  const [t] = await owner.db.insert(tenants).values({ name: 'Ferme Chiffres', slug: `dash-${run}`, country: 'CH', currency: 'CHF' }).returning();
  for (const role of ['owner', 'accountant'] as const) {
    const [u] = await owner.db.insert(users).values({ email: `${role}-${run}@test.local`, name: role, passwordHash: await hashPassword(password) }).returning();
    await owner.db.insert(memberships).values({ userId: u!.id, tenantId: t!.id, role });
  }
  const login = async (email: string) => {
    const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password } });
    return { cookie: `pousse_session=${res.cookies.find((c) => c.name === 'pousse_session')!.value}` };
  };
  h = await login(`owner-${run}@test.local`);
  accountant = await login(`accountant-${run}@test.local`);

  await call('PUT', '/settings/costs', { labourHourlyRate: 36, labourMinutesPerTray: 10, monthlyOverhead: 0 });
  const radis = (await call('POST', '/varieties', { name: 'Radis', code: 'RAD', seedGramsPerTray: 30, soakHours: 0, blackoutDays: 3, weightDays: 0, lightDays: 5, expectedYieldGramsPerTray: 300, shelfLifeDays: 7, reservePercent: 10, active: true })).json().id;
  await call('POST', '/seed-lots', { varietyId: radis, supplier: 'Bio', lotCode: 'L1', receivedOn: today, quantityGrams: 1000, costPerKg: 40 });
  const substrate = (await call('POST', '/stock/items', { kind: 'substrate', name: 'Tapis chanvre', unit: 'pce', perTray: 1, unitCost: 0.8 })).json().id;
  await call('POST', '/stock/receipts', { itemId: substrate, quantity: 100 });
  const box = (await call('POST', '/stock/items', { kind: 'packaging', name: 'Boîte', unit: 'pce', unitCost: 0.15 })).json().id;
  await call('POST', '/stock/receipts', { itemId: box, quantity: 100 });
  const p = (await call('POST', '/products', { name: 'Radis 50 g', sku: 'RAD-50', unit: 'box', netGrams: 50, vatRate: 2.6, packagingItemId: box, components: [{ varietyId: radis, sharePercent: 100 }] })).json().id;
  const pl = (await call('POST', '/price-lists', { name: 'Restos', prices: [{ productId: p, unitPrice: 6 }], discounts: [] })).json().id;
  const cafe = (await call('POST', '/customers', { name: 'Café', billingAddress: 'Rue 1', postalCode: '1637', city: 'Charmey', priceListId: pl })).json().id;

  const s = (await call('POST', '/sowings', { varietyId: radis, harvestDate: addDays(today, 5), trayCount: 4 })).json();
  for (const [i, tray] of (s.trays as Array<{ code: string }>).entries()) {
    if (i === 3) {
      await call('POST', '/trays/scan', { code: tray.code, step: 'sow' });
      await call('POST', '/trays/loss', { code: tray.code, cause: 'mold' });
      continue;
    }
    for (const step of ['sow', 'light']) await call('POST', '/trays/scan', { code: tray.code, step });
    await call('POST', '/trays/scan', { code: tray.code, step: 'harvest', weightGrams: 300 });
  }
  const o = (await call('POST', '/orders', { customerId: cafe, deliveryDate: addDays(today, 1), lines: [{ productId: p, quantity: 10 }] })).json().id;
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

describe('tableau de bord', () => {
  it('coût de revient par plateau récolté', async () => {
    const d = (await call('GET', `/dashboard?from=${from}&to=${to}`)).json();
    expect(d.production).toMatchObject({ traysSown: 4, traysHarvested: 3, gramsHarvested: 900, losses: [{ cause: 'mold', trays: 1 }] });
    // Semences 120 g × 0.04 = 4.80 ; tapis 4 × 0.80 = 3.20 ; main-d’œuvre 4 × 10 min × 36 CHF/h = 24.
    expect(d.varieties[0]).toMatchObject({ name: 'Radis', seedCost: 4.8, consumableCost: 3.2, labourCost: 24, totalCost: 32, costPerHarvestedTray: 10.67, lossRate: 0.25, yieldRate: 100 });
    expect(d.missingCosts).toEqual([]);
  });

  it('marges par variété et par client, emballages compris', async () => {
    const d = (await call('GET', `/dashboard?from=${from}&to=${to}`)).json();
    expect(d.sales).toMatchObject({ revenue: 60, orders: 1, grams: 500 });
    expect(d.costs).toMatchObject({ production: 32, packaging: 1.5, total: 33.5 });
    // 500 g × (32 / 900 + 1.50 / 500) = 17.78 + 1.50
    expect(d.byCustomer[0]).toMatchObject({ name: 'Café', revenue: 60, cost: 19.28, margin: 40.72 });
    expect(d.byVariety[0]).toMatchObject({ name: 'Radis', marginRate: 67.9 });
  });

  it('période sans récolte : coût des 90 derniers jours', async () => {
    const day = addDays(today, 1);
    const d = (await call('GET', `/dashboard?from=${day}&to=${day}`)).json();
    expect(d.production.traysHarvested).toBe(0);
    expect(d.estimatedCosts).toEqual(['Radis']);
    expect(d.uncostedVarieties).toEqual([]);
    expect(d.byVariety[0]).toMatchObject({ name: 'Radis', revenue: 60, cost: 17.78 });
  });

  it('prix d’achat modifiables après coup', async () => {
    const stock = (await call('GET', '/stock')).json();
    const mat = stock.items.find((i: { name: string }) => i.name === 'Tapis chanvre');
    expect(mat.unitCost).toBe(0.8);
    expect((await call('PATCH', `/stock/items/${mat.id}/cost`, { cost: 0.9 }, accountant)).statusCode).toBe(403);
    expect((await call('PATCH', `/stock/items/${mat.id}/cost`, { cost: 0.9 })).json().unitCost).toBe(0.9);
    const [lot] = (await call('GET', '/stock/seed-lots')).json();
    expect(lot.costPerKg).toBe(40);
    expect((await call('PATCH', `/stock/seed-lots/${lot.id}/cost`, { cost: null })).json().costPerKg).toBeNull();
    await call('PATCH', `/stock/seed-lots/${lot.id}/cost`, { cost: 40 });
    await call('PATCH', `/stock/items/${mat.id}/cost`, { cost: 0.8 });
  });

  it('objectifs du BP et série mensuelle', async () => {
    const month = today.slice(0, 7);
    expect((await call('PUT', '/bp-targets', { targets: [{ month, revenue: 5000, trays: 400, costs: 3500 }] }, accountant)).statusCode).toBe(403);
    await call('PUT', '/bp-targets', { targets: [{ month, revenue: 5000, trays: 400, costs: 3500 }] });
    await call('PUT', '/bp-targets', { targets: [{ month, revenue: 5200, trays: 400, costs: 3500 }] });
    expect((await call('GET', `/bp-targets?year=${today.slice(0, 4)}`, undefined, accountant)).json()).toHaveLength(1);
    const series = (await call('GET', `/dashboard/monthly?from=${month}-01&to=${today}`, undefined, accountant)).json();
    expect(series.at(-1)).toMatchObject({ month, bpRevenue: 5200, bpTrays: 400 });
  });

  it('réservé au dirigeant et au comptable', async () => {
    const [t] = await owner.db.select().from(tenants).where(sql`slug = ${`dash-${run}`}`);
    const [u] = await owner.db.insert(users).values({ email: `grower-${run}@test.local`, name: 'g', passwordHash: await hashPassword(password) }).returning();
    await owner.db.insert(memberships).values({ userId: u!.id, tenantId: t!.id, role: 'grower' });
    const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: `grower-${run}@test.local`, password } });
    const g = { cookie: `pousse_session=${res.cookies.find((c) => c.name === 'pousse_session')!.value}` };
    expect((await call('GET', '/dashboard', undefined, g)).statusCode).toBe(403);
  });
});
