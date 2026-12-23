/** Tests d'intégration du lot 2 : catalogue, prix, commandes, récurrents, planification, portail. */
import { randomUUID } from 'node:crypto';
import { addDays, isoWeekday } from '@pousse/shared';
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
let other: H;

async function login(email: string, pw = password): Promise<H> {
  const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password: pw } });
  expect(res.statusCode).toBe(200);
  return { cookie: `pousse_session=${res.cookies.find((c) => c.name === 'pousse_session')!.value}` };
}
async function tenantWithOwner(label: string) {
  const [t] = await owner.db.insert(tenants).values({ name: label, slug: `${label}-${run}`, country: 'CH', currency: 'CHF' }).returning();
  const email = `${label}-${run}@test.local`;
  const [u] = await owner.db.insert(users).values({ email, name: label, passwordHash: await hashPassword(password) }).returning();
  await owner.db.insert(memberships).values({ userId: u!.id, tenantId: t!.id, role: 'owner' });
  return login(email);
}
const call = (method: 'GET' | 'POST' | 'PUT', url: string, payload?: unknown, hd: H = h) =>
  app.inject({ method, url: `/api${url}`, headers: hd, ...(payload ? { payload: payload as object } : {}) });

const today = todayIso();
// Prochaine date de livraison à au moins 3 jours (après l'heure limite de la veille à midi).
const delivery = addDays(today, 5);
let radis: string;
let pois: string;
let boxRadis: string;
let mix: string;
let restos: string;
let cafe: string;
let bistro: string;

beforeAll(async () => {
  h = await tenantWithOwner('ventes');
  other = await tenantWithOwner('ventes-autre');
  const v = { seedGramsPerTray: 30, soakHours: 0, blackoutDays: 3, weightDays: 0, lightDays: 5, shelfLifeDays: 7, reservePercent: 10, active: true };
  radis = (await call('POST', '/varieties', { ...v, name: 'Radis', code: 'RAD', expectedYieldGramsPerTray: 300 })).json().id;
  pois = (await call('POST', '/varieties', { ...v, name: 'Pois', code: 'POI', expectedYieldGramsPerTray: 400 })).json().id;
});

afterAll(async () => {
  await owner.db.execute(sql`delete from tenants where slug like ${'%-' + run}`);
  await owner.db.execute(sql`delete from users where email like ${'%' + run + '%'}`);
  await app.close();
  await owner.close();
  await appDb.close();
});

describe('catalogue et prix', () => {
  it('produits simples et mélanges', async () => {
    const r = await call('POST', '/products', { name: 'Radis boîte 50 g', sku: 'rad-50', unit: 'box', netGrams: 50, vatRate: 2.6, components: [{ varietyId: radis, sharePercent: 100 }] });
    expect(r.statusCode).toBe(201);
    boxRadis = r.json().id;
    mix = (await call('POST', '/products', { name: 'Mélange 100 g', sku: 'MIX-100', unit: 'box', netGrams: 100, vatRate: 2.6, components: [{ varietyId: radis, sharePercent: 40 }, { varietyId: pois, sharePercent: 60 }] })).json().id;
    expect((await call('POST', '/products', { name: 'X', sku: 'X1', unit: 'box', netGrams: 1, vatRate: 2.6, components: [{ varietyId: radis, sharePercent: 50 }] })).statusCode).toBe(400);
    expect((await call('POST', '/products', { name: 'Y', sku: 'RAD-50', unit: 'box', netGrams: 1, vatRate: 2.6, components: [{ varietyId: radis, sharePercent: 100 }] })).statusCode).toBe(409);
  });

  it('grille, remise volume et client', async () => {
    restos = (await call('POST', '/price-lists', {
      name: 'Restaurants',
      prices: [{ productId: boxRadis, unitPrice: 6 }, { productId: mix, unitPrice: 9.5 }],
      discounts: [{ productId: null, minQuantity: 10, percent: 10 }],
    })).json().id;
    const base = { billingAddress: 'Route 1', postalCode: '1637', city: 'Charmey', priceListId: restos, deliveryDays: [isoWeekday(delivery)] };
    cafe = (await call('POST', '/customers', { ...base, name: 'Café du Lac', email: 'cafe@example.ch' })).json().id;
    bistro = (await call('POST', '/customers', { ...base, name: 'Bistro' })).json().id;
    expect((await call('POST', `/customers/${cafe}/prices`, { productId: mix, unitPrice: 8 })).statusCode).toBe(201);
  });
});

describe('commandes', () => {
  it('prix figés à la commande : négocié, grille, remise volume', async () => {
    const r = await call('POST', '/orders', { customerId: cafe, deliveryDate: delivery, lines: [{ productId: boxRadis, quantity: 12 }, { productId: mix, quantity: 3 }] });
    expect(r.statusCode).toBe(201);
    const o = r.json();
    expect(o.number).toMatch(/^C-\d{4}-0001$/);
    const line = (id: string) => o.lines.find((l: { productId: string }) => l.productId === id);
    expect(line(boxRadis)).toMatchObject({ unitPrice: 6, discountPercent: 10, lineTotal: 64.8 });
    expect(line(mix)).toMatchObject({ unitPrice: 8, discountPercent: 0, lineTotal: 24 });
    expect(o.totalExclVat).toBe(88.8);
  });

  it('refuse un produit sans prix pour ce client', async () => {
    const solo = (await call('POST', '/customers', { name: 'Sans grille', billingAddress: 'x', postalCode: '1630', city: 'Bulle' })).json().id;
    const r = await call('POST', '/orders', { customerId: solo, deliveryDate: delivery, lines: [{ productId: boxRadis, quantity: 1 }] });
    expect(r.json()).toMatchObject({ error: 'no_price', product: 'Radis boîte 50 g' });
  });

  it('récurrent : génère, saute une semaine, sans doublon', async () => {
    const r = await call('POST', '/recurring', { customerId: bistro, weekday: isoWeekday(delivery), startDate: today, lines: [{ productId: boxRadis, quantity: 4 }] });
    expect(r.json().generated).toBeGreaterThanOrEqual(3);
    const list = async () => ((await call('GET', `/orders?from=${today}&to=${addDays(today, 21)}&customerId=${bistro}`)).json() as Array<{ deliveryDate: string; status: string; source: string }>);
    const before = await list();
    expect(before.every((o) => o.source === 'recurring')).toBe(true);
    expect((await list()).length).toBe(before.length); // pas de doublon au 2e passage
    await call('POST', `/recurring/${r.json().id}/skip`, { date: delivery });
    expect((await list()).find((o) => o.deliveryDate === delivery)!.status).toBe('cancelled');
  });

  it('un autre producteur ne voit rien', async () => {
    expect((await call('GET', `/orders?from=${today}&to=${addDays(today, 30)}`, undefined, other)).json()).toEqual([]);
    expect((await call('GET', `/customers/${cafe}`, undefined, other)).statusCode).toBe(404);
  });
});

describe('planification depuis les commandes', () => {
  it('propose les plateaux manquants puis les crée', async () => {
    const res = await call('GET', `/planning/suggestions?from=${delivery}&to=${delivery}`);
    const s = res.json().suggestions as Array<{ varietyId: string; demandGrams: number; neededTrays: number; missingTrays: number }>;
    // Café : 12 × 50 g + 3 × 100 g × 40 % = 720 g de radis ; pois 180 g. (Bistro sauté.)
    expect(s.find((x) => x.varietyId === radis)).toMatchObject({ demandGrams: 720, neededTrays: 3, missingTrays: 3 });
    expect(s.find((x) => x.varietyId === pois)).toMatchObject({ demandGrams: 180, neededTrays: 1 });
    const applied = await call('POST', '/planning/apply', { items: [{ varietyId: radis, harvestDate: delivery, trays: 3 }] });
    expect(applied.json().created).toHaveLength(1);
    const after = (await call('GET', `/planning/suggestions?from=${delivery}&to=${delivery}`)).json().suggestions;
    expect(after.find((x: { varietyId: string }) => x.varietyId === radis)).toMatchObject({ plannedTrays: 3, missingTrays: 0 });
  });
});

describe('horizon des propositions', () => {
  it('couvre le cycle d’une variété lente, récurrents compris, sans créer de commande', async () => {
    const slow = (await call('POST', '/varieties', { name: 'Coriandre', code: 'COR', seedGramsPerTray: 30, coldDays: 2, soakHours: 7, blackoutDays: 15, weightDays: 0, lightDays: 12, expectedYieldGramsPerTray: 100, shelfLifeDays: 7, reservePercent: 0, active: true })).json().id;
    const box = (await call('POST', '/products', { name: 'Coriandre 50 g', sku: 'COR-50', unit: 'box', netGrams: 50, vatRate: 2.6, components: [{ varietyId: slow, sharePercent: 100 }] })).json().id;
    await call('POST', `/customers/${bistro}/prices`, { productId: box, unitPrice: 5 });
    const count = async () => (await call('GET', `/orders?from=${today}&to=${addDays(today, 60)}`)).json().length;
    const far = addDays(today, 34);
    const rec = await call('POST', '/recurring', { customerId: bistro, weekday: isoWeekday(far), startDate: far, lines: [{ productId: box, quantity: 6 }, { productId: boxRadis, quantity: 4 }] });
    expect(rec.statusCode).toBe(201);
    const before = await count();
    const s = (await call('GET', '/planning/suggestions')).json().suggestions as Array<{ varietyId: string; harvestDate: string }>;
    expect(s.filter((x) => x.varietyId === slow)).toEqual([expect.objectContaining({ harvestDate: far, demandGrams: 300, missingTrays: 3, firstStepDate: addDays(today, 4), tooLate: false })]);
    // Radis, cycle court : toujours trois semaines.
    expect(s.filter((x) => x.varietyId === radis && x.harvestDate > addDays(today, 21))).toEqual([]);
    expect(await count()).toBe(before);
  });
});

describe('portail B2B', () => {
  let portal: H;
  it('le dirigeant ouvre un accès client', async () => {
    const r = await call('POST', '/portal-users', { customerId: cafe, name: 'Chef', email: `chef-${run}@test.local`, password: 'portail-cafe-2027' });
    expect(r.statusCode).toBe(201);
    portal = await login(`chef-${run}@test.local`, 'portail-cafe-2027');
  });

  it('voit ses prix et ses commandes seulement', async () => {
    const cat = (await call('GET', `/portal/catalog?date=${delivery}`, undefined, portal)).json() as Array<{ sku: string; unitPrice: number }>;
    expect(cat.map((p) => [p.sku, p.unitPrice])).toEqual([['MIX-100', 8], ['RAD-50', 6]]);
    const orders = (await call('GET', '/portal/orders', undefined, portal)).json() as Array<{ number: string; editable: boolean }>;
    expect(orders).toHaveLength(1);
    expect(orders[0]!.editable).toBe(true);
  });

  it('commande, modifie avant l’heure limite, refuse après', async () => {
    const r = await call('POST', '/portal/orders', { deliveryDate: delivery, lines: [{ productId: boxRadis, quantity: 2 }] }, portal);
    expect(r.statusCode).toBe(201);
    expect(r.json().lines[0]).toMatchObject({ unitPrice: 6, lineTotal: 12 });
    const upd = await call('PUT', `/portal/orders/${r.json().id}`, { deliveryDate: delivery, lines: [{ productId: boxRadis, quantity: 3 }] }, portal);
    expect(upd.json().totalExclVat).toBe(18);
    // Demain : l'heure limite (veille à midi) est passée ou proche.
    expect((await call('POST', '/portal/orders', { deliveryDate: today, lines: [{ productId: boxRadis, quantity: 1 }] }, portal)).statusCode).toBeGreaterThanOrEqual(400);
    expect((await call('POST', '/portal/orders', { deliveryDate: addDays(delivery, 1), lines: [{ productId: boxRadis, quantity: 1 }] }, portal)).json()).toMatchObject({ error: 'not_a_delivery_day' });
  });

  it('n’accède ni aux commandes d’un autre client ni aux écrans internes', async () => {
    const bistroOrder = ((await call('GET', `/orders?from=${today}&to=${addDays(today, 21)}&customerId=${bistro}`)).json() as Array<{ id: string; status: string }>).find((o) => o.status === 'confirmed')!;
    expect((await call('POST', `/portal/orders/${bistroOrder.id}/cancel`, undefined, portal)).statusCode).toBe(404);
    expect((await call('GET', '/customers', undefined, portal)).statusCode).toBe(403);
    expect((await call('GET', '/varieties', undefined, portal)).statusCode).toBe(403);
    expect((await call('GET', '/portal/orders', undefined, h)).statusCode).toBe(403);
  });
});
