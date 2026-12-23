/** Tests d'intégration du Gantt et de la charge de travail. Nécessitent PostgreSQL migré. */
import { randomUUID } from 'node:crypto';
import { addDays, DEFAULT_WORKLOAD, isoWeekday } from '@pousse/shared';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app';
import { createDb } from './db/client';
import { customers, memberships, orderLines, orders, priceListItems, priceLists, products, recurringOrderLines, recurringOrders, tenants, users } from './db/schema';
import { hashPassword } from './lib/auth';
import { todayIso } from './lib/dates';

const owner = createDb(process.env.DATABASE_OWNER_URL!);
const appDb = createDb(process.env.DATABASE_URL!);
const app = await buildApp({ db: appDb.db });
const run = randomUUID().slice(0, 8);
const password = 'motdepasse-test';
const today = todayIso();
type H = { cookie: string };
let grower: H;
let packer: H;
let other: H;
let tenantId: string;
let pois: string;

async function user(tenant: string, label: string, role: 'grower' | 'packer'): Promise<H> {
  const email = `${label}-${run}@test.local`;
  const [u] = await owner.db.insert(users).values({ email, name: label, passwordHash: await hashPassword(password) }).returning();
  await owner.db.insert(memberships).values({ userId: u!.id, tenantId: tenant, role });
  const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password } });
  return { cookie: `pousse_session=${res.cookies.find((c) => c.name === 'pousse_session')!.value}` };
}
const farm = async (label: string) => (await owner.db.insert(tenants).values({ name: label, slug: `${label}-${run}`, country: 'CH', currency: 'CHF', harvestLeadDays: 1 }).returning())[0]!.id;
const call = (method: 'GET' | 'POST' | 'PUT', url: string, payload?: unknown, headers: H = grower) =>
  app.inject({ method, url: `/api${url}`, headers, ...(payload ? { payload: payload as object } : {}) });

beforeAll(async () => {
  tenantId = await farm('gantt');
  grower = await user(tenantId, 'gantt', 'grower');
  packer = await user(tenantId, 'gantt-prep', 'packer');
  other = await user(await farm('gantt-autre'), 'gantt-autre', 'grower');
  pois = (await call('POST', '/varieties', { name: 'Pois', code: 'POI', seedGramsPerTray: 30, soakHours: 10, blackoutDays: 3, weightDays: 0, lightDays: 5, expectedYieldGramsPerTray: 350, shelfLifeDays: 7, reservePercent: 10, active: true })).json().id;
});

afterAll(async () => {
  await owner.db.execute(sql`delete from tenants where slug like ${'%-' + run}`);
  await owner.db.execute(sql`delete from users where email like ${'%-' + run + '@test.local'}`);
  await app.close();
  await owner.close();
  await appDb.close();
});

describe('charge de travail', () => {
  it('donne les semis non terminés et les étapes qui restent', async () => {
    const s = (await call('POST', '/sowings', { varietyId: pois, harvestDate: addDays(today, 9), trayCount: 4 })).json();
    await call('POST', '/trays/scan', { code: s.trays[0].code, step: 'soak' });
    await call('POST', '/sowings', { varietyId: pois, harvestDate: addDays(today, 90), trayCount: 1 });
    const w = (await call('GET', '/planning/workload')).json();
    expect(w.sowings).toHaveLength(1);
    expect(w.sowings[0]).toMatchObject({ variety: 'Pois', soakDate: today, trays: 4, pending: { soak: 3, sow: 4, light: 4, harvest: 4 } });
    expect((await call('GET', '/planning/workload', undefined, other)).json().sowings).toEqual([]);
  });

  it('compte les commandes pas encore préparées, le jour de la récolte', async () => {
    const [c] = await owner.db.insert(customers).values({ tenantId, name: 'Bistro', billingAddress: 'Rue 1', postalCode: '1637', city: 'Charmey' }).returning();
    const [box] = await owner.db.insert(products).values({ tenantId, name: 'Boîte', sku: 'BOI', unit: 'box', netGrams: 40, vatRate: 2.6 }).returning();
    for (const [i, status] of (['confirmed', 'prepared'] as const).entries()) {
      const [o] = await owner.db.insert(orders).values({ tenantId, number: `T-${i}`, customerId: c!.id, deliveryDate: addDays(today, 5), status }).returning();
      await owner.db.insert(orderLines).values({ tenantId, orderId: o!.id, productId: box!.id, quantity: 50, unitPrice: 4, vatRate: 2.6, lineTotal: 200 });
    }
    expect((await call('GET', '/planning/workload')).json().packing).toEqual([{ date: addDays(today, 4), boxes: 50, bulkKg: 0 }]);
  });

  it('compte les récurrents au-delà des trois semaines déjà créées', async () => {
    const [box] = await owner.db.select().from(products).where(eq(products.tenantId, tenantId));
    const [list] = await owner.db.insert(priceLists).values({ tenantId, name: 'Base' }).returning();
    await owner.db.insert(priceListItems).values({ tenantId, priceListId: list!.id, productId: box!.id, unitPrice: 4 });
    const [c] = await owner.db.update(customers).set({ priceListId: list!.id }).where(eq(customers.tenantId, tenantId)).returning();
    const [r] = await owner.db.insert(recurringOrders).values({ tenantId, customerId: c!.id, weekday: isoWeekday(addDays(today, 6)), startDate: today }).returning();
    await owner.db.insert(recurringOrderLines).values({ tenantId, recurringId: r!.id, productId: box!.id, quantity: 20 });
    const packing = (await call('GET', '/planning/workload')).json().packing as Array<{ date: string; boxes: number }>;
    expect(packing.filter((p) => p.boxes === 20).map((p) => p.date)).toEqual([5, 12, 19, 26].map((n) => addDays(today, n)));
  });

  it('garde les réglages de la ferme et signale les estimations', async () => {
    expect((await call('GET', '/planning/workload')).json()).toMatchObject({ settings: DEFAULT_WORKLOAD });
    expect((await call('PUT', '/planning/workload/settings', { ...DEFAULT_WORKLOAD, people: 1.2, sow: 3 }, packer)).statusCode).toBe(403);
    expect((await call('PUT', '/planning/workload/settings', { ...DEFAULT_WORKLOAD, people: 0 })).statusCode).toBe(400);
    expect((await call('PUT', '/planning/workload/settings', { ...DEFAULT_WORKLOAD, people: 1.2, sow: 3 })).statusCode).toBe(200);
    const w = (await call('GET', '/planning/workload', undefined, packer)).json();
    expect(w.settings).toMatchObject({ people: 1.2, sow: 3, box: 2.4 });
    expect(w.estimated).not.toContain('sow');
    expect(w.estimated).toContain('harvest');
    expect((await call('GET', '/planning/workload', undefined, other)).json().settings).toEqual(DEFAULT_WORKLOAD);
  });
});
