/** Tests d'intégration : configuration guidée. Nécessitent PostgreSQL migré. */
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app';
import { createDb } from './db/client';
import { memberships, tenants, users } from './db/schema';
import { hashPassword } from './lib/auth';

const owner = createDb(process.env.DATABASE_OWNER_URL!);
const appDb = createDb(process.env.DATABASE_URL!);
const asked: string[] = [];
const app = await buildApp({
  db: appDb.db,
  fetchFn: (async (url: string) => {
    asked.push(String(url));
    return new Response(JSON.stringify({ results: [{ attrs: { lat: 46.6, lon: 7.16 } }] }));
  }) as unknown as typeof fetch,
});
const run = randomUUID().slice(0, 8);
const password = 'motdepasse-test';
type H = { cookie: string };
let h: H;
let other: H;
let grower: H;

const call = (method: 'GET' | 'POST' | 'PUT' | 'PATCH', url: string, payload?: unknown, hd: H = h) =>
  app.inject({ method, url: `/api${url}`, headers: hd, ...(payload ? { payload: payload as object } : {}) });
type Step = { key: string; status: string; blockedBy: string | null; missing: Array<{ code: string; count?: number }>; notes: Array<{ code: string; count?: number }> };
const step = async (key: string, hd: H = h) => (await call('GET', '/setup', undefined, hd)).json().steps.find((s: Step) => s.key === key) as Step;

beforeAll(async () => {
  const mk = async (slug: string, roles: Array<'owner' | 'grower'>) => {
    const [t] = await owner.db.insert(tenants).values({ name: slug, slug: `${slug}-${run}`, country: 'CH', currency: 'CHF', legalName: slug }).returning();
    const out: H[] = [];
    for (const role of roles) {
      const email = `${slug}-${role}-${run}@test.local`;
      const [u] = await owner.db.insert(users).values({ email, name: role, passwordHash: await hashPassword(password) }).returning();
      await owner.db.insert(memberships).values({ userId: u!.id, tenantId: t!.id, role });
      const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password } });
      out.push({ cookie: `pousse_session=${res.cookies.find((c) => c.name === 'pousse_session')!.value}` });
    }
    return out;
  };
  [h] = (await mk('neuve', ['owner'])) as [H];
  [other, grower] = (await mk('voisine', ['owner', 'grower'])) as [H, H];
});

afterAll(async () => {
  await owner.db.execute(sql`delete from tenants where slug like ${'%-' + run}`);
  await owner.db.execute(sql`delete from users where email like ${'%-' + run + '@test.local'}`);
  await app.close();
  await owner.close();
  await appDb.close();
});

describe('configuration guidée', () => {
  it('ferme vide : rien n’est fait ; réservée au dirigeant', async () => {
    const s = (await call('GET', '/setup')).json();
    expect(s).toMatchObject({ essentialDone: 0, essentialTotal: 10, ready: false, pending: true, hidden: false });
    expect((await call('GET', '/setup', undefined, grower)).statusCode).toBe(403);
    expect((await call('PATCH', '/setup', { hidden: true }, grower)).statusCode).toBe(403);
  });

  it('une saisie partielle ne touche à aucun autre réglage', async () => {
    expect((await call('PATCH', '/settings/billing', { iban: 'CH44 3199 9123 0008 8901 2', reminderGraceDays: 7 })).statusCode).toBe(200);
    expect((await call('PATCH', '/settings/billing', { address: 'Rue 1', postalCode: '1637', city: 'Charmey', vatNumber: 'CHE-123.456.789 TVA' })).statusCode).toBe(200);
    expect((await call('PATCH', '/settings/billing', {})).statusCode).toBe(200);
    expect((await call('GET', '/settings/billing')).json()).toMatchObject({ iban: 'CH4431999123000889012', reminderGraceDays: 7, address: 'Rue 1', legalName: 'neuve', vatRegistered: true });
    expect((await call('PATCH', '/settings/billing', { iban: 'CH00' })).json().error).toBe('invalid_iban');
    expect((await step('farm')).status).toBe('done');
    expect((await step('payment')).status).toBe('done');
  });

  it('suit les données saisies par les écrans habituels', async () => {
    expect((await step('products')).blockedBy).toBe('varieties');
    const v = (await call('POST', '/varieties', { name: 'Radis', code: 'RAD', seedGramsPerTray: 30, soakHours: 0, blackoutDays: 3, weightDays: 0, lightDays: 5, expectedYieldGramsPerTray: 350, shelfLifeDays: 7, reservePercent: 10 })).json();
    expect((await step('seedLots')).missing).toEqual([{ code: 'none' }]);
    const product = (sku: string) => call('POST', '/products', { name: sku, sku, unit: 'box', netGrams: 50, vatRate: 2.6, components: [{ varietyId: v.id, sharePercent: 100 }] });
    const p1 = (await product('RAD-50')).json();
    expect((await step('products')).status).toBe('done');
    await call('POST', '/price-lists', { name: 'Restaurants', prices: [{ productId: p1.id, unitPrice: 4 }], discounts: [] });
    expect((await step('prices')).status).toBe('done');
    await product('RAD-100');
    expect(await step('prices')).toMatchObject({ status: 'todo', missing: [{ code: 'without', count: 1 }] });
    await call('POST', '/customers', { name: 'Café', billingAddress: 'Rue 2', postalCode: '1637', city: 'Charmey' });
    expect(await step('customers')).toMatchObject({ status: 'done', notes: [{ code: 'without', count: 1 }] });
  });

  it('un article créé avec sa quantité est en stock', async () => {
    const res = await call('POST', '/stock/items', { kind: 'packaging', name: 'Barquettes', unit: 'pce', initialQuantity: 500 });
    expect(res.statusCode).toBe(201);
    expect((await call('GET', '/stock')).json().items.find((i: { name: string }) => i.name === 'Barquettes').balance).toBe(500);
    expect((await step('stock')).status).toBe('done');
  });

  it('garde les choix, permet de revenir dessus, sans déborder chez le voisin', async () => {
    await Promise.all([call('PATCH', '/setup', { step: 'team', decision: 'confirmed' }), call('PATCH', '/setup', { step: 'hygiene', decision: 'skipped' })]);
    expect((await step('team')).status).toBe('done');
    expect((await step('hygiene')).status).toBe('skipped');
    await call('PATCH', '/setup', { hidden: true });
    expect((await call('GET', '/setup')).json().hidden).toBe(true);
    expect((await step('hygiene')).status).toBe('skipped');
    await call('PATCH', '/setup', { step: 'hygiene', decision: null });
    expect((await step('hygiene')).status).toBe('todo');
    expect((await call('PATCH', '/setup', { step: 'inconnue', decision: 'skipped' })).statusCode).toBe(400);
    const n = (await call('GET', '/setup', undefined, other)).json();
    expect(n).toMatchObject({ essentialDone: 0, hidden: false });
    expect((await step('team', other)).status).toBe('done'); // deux membres
  });

  it('propose la position de la ferme sans l’enregistrer', async () => {
    expect((await call('POST', '/settings/routes/locate', undefined, other)).json().error).toBe('farm_address_missing');
    expect(asked).toHaveLength(0);
    expect((await call('POST', '/settings/routes/locate')).json()).toEqual({ lat: 46.6, lng: 7.16 });
    expect((await call('GET', '/settings/routes')).json().depotLat).toBeNull();
    await call('PUT', '/settings/routes', { depotLat: 46.6, depotLng: 7.16, routeStartTime: '07:00' });
    expect((await step('routes')).status).toBe('done');
  });
});
