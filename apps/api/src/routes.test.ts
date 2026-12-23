/** Tests d'intégration du lot 3 : tournées optimisées et preuves de livraison. */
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
let driver: H;
let driverId: string;

async function login(email: string): Promise<H> {
  const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password } });
  expect(res.statusCode).toBe(200);
  return { cookie: `pousse_session=${res.cookies.find((c) => c.name === 'pousse_session')!.value}` };
}
const call = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: unknown, hd: H = h) =>
  app.inject({ method, url: `/api${url}`, headers: hd, ...(payload ? { payload: payload as object } : {}) });

const date = addDays(todayIso(), 3);
// Pixel PNG transparent 1×1.
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
const places = {
  Bulle: { lat: 46.6193, lng: 7.0577, zone: 'Gruyère' },
  Broc: { lat: 46.6056, lng: 7.0991, zone: 'Gruyère' },
  Gruyères: { lat: 46.5838, lng: 7.0823, zone: 'Gruyère' },
  Fribourg: { lat: 46.8065, lng: 7.1619, zone: 'Fribourg' },
  Inconnu: { lat: null, lng: null, zone: 'Gruyère' },
};
const orderOf: Record<string, string> = {};

beforeAll(async () => {
  const [t] = await owner.db.insert(tenants).values({ name: 'Ferme', slug: `tour-${run}`, country: 'CH', currency: 'CHF' }).returning();
  for (const role of ['owner', 'driver'] as const) {
    const [u] = await owner.db.insert(users).values({ email: `${role}-${run}@test.local`, name: `Livreur ${role}`, passwordHash: await hashPassword(password) }).returning();
    await owner.db.insert(memberships).values({ userId: u!.id, tenantId: t!.id, role });
    if (role === 'driver') driverId = u!.id;
  }
  h = await login(`owner-${run}@test.local`);
  driver = await login(`driver-${run}@test.local`);
  const v = (await call('POST', '/varieties', { name: 'Radis', code: 'RAD', seedGramsPerTray: 30, soakHours: 0, blackoutDays: 3, weightDays: 0, lightDays: 5, expectedYieldGramsPerTray: 300, shelfLifeDays: 7, reservePercent: 10, active: true })).json().id;
  const p = (await call('POST', '/products', { name: 'Radis 50 g', sku: 'RAD-50', unit: 'box', netGrams: 50, vatRate: 2.6, components: [{ varietyId: v, sharePercent: 100 }] })).json().id;
  const pl = (await call('POST', '/price-lists', { name: 'Restos', prices: [{ productId: p, unitPrice: 6 }], discounts: [] })).json().id;
  for (const [city, g] of Object.entries(places)) {
    const c = (await call('POST', '/customers', { name: `Resto ${city}`, billingAddress: 'Rue 1', postalCode: '1630', city, priceListId: pl, zone: g.zone, latitude: g.lat, longitude: g.lng, deliveryWindow: city === 'Fribourg' ? '7h-8h' : null })).json();
    orderOf[city] = (await call('POST', '/orders', { customerId: c.id, deliveryDate: date, lines: [{ productId: p, quantity: 2 }] })).json().id;
  }
});

afterAll(async () => {
  await owner.db.execute(sql`delete from tenants where slug like ${'%-' + run}`);
  await owner.db.execute(sql`delete from users where email like ${'%' + run + '%'}`);
  await app.close();
  await owner.close();
  await appDb.close();
});

describe('tournées', () => {
  it('dépôt et heure de départ', async () => {
    expect((await call('PUT', '/settings/routes', { depotLat: 46.6195, depotLng: 7.1663, routeStartTime: '06:30' })).statusCode).toBe(200);
    expect((await call('PUT', '/settings/routes', { depotLat: 46.6, depotLng: 7.1, routeStartTime: '6h' })).statusCode).toBe(400);
    expect((await call('PUT', '/settings/routes', { depotLat: 46.6195, depotLng: 7.1663, routeStartTime: '06:30' }, driver)).statusCode).toBe(403);
  });

  it('une tournée par zone, arrêts ordonnés, sans coordonnées en dernier', async () => {
    const r = (await call('POST', '/routes/auto', { date })).json();
    expect(r.created.map((x: { name: string }) => x.name).sort()).toEqual(['Fribourg', 'Gruyère']);
    const g = r.created.find((x: { name: string }) => x.name === 'Gruyère');
    expect(g.stops).toHaveLength(4);
    expect(g.stops.at(-1)).toMatchObject({ customer: 'Resto Inconnu', eta: null, stopPosition: 4 });
    expect(g.stops[0].eta >= '06:30').toBe(true);
    expect(g.distanceKm).toBeGreaterThan(15);
    expect(g.mapsLink).toContain('google.com/maps/dir');
    // Fribourg : ≈ 28 km de route depuis Charmey, arrivée vers 7h10, dans le créneau 7h-8h.
    const f = r.created.find((x: { name: string }) => x.name === 'Fribourg');
    expect(f.stops[0]).toMatchObject({ customer: 'Resto Fribourg', late: false });
    const all = (await call('GET', `/routes?date=${date}`)).json();
    expect(all.unrouted).toHaveLength(0);
  });

  it('réaffecte un arrêt et attribue le livreur', async () => {
    const { routes } = (await call('GET', `/routes?date=${date}`)).json();
    const g = routes.find((x: { name: string }) => x.name === 'Gruyère');
    const f = routes.find((x: { name: string }) => x.name === 'Fribourg');
    // Bulle ne peut pas être dans deux tournées.
    expect((await call('PUT', `/routes/${f.id}`, { orderIds: [orderOf.Fribourg, orderOf.Bulle] })).json().error).toBe('order_in_other_route');
    const kept = g.stops.filter((s: { customer: string }) => s.customer !== 'Resto Bulle').map((s: { id: string }) => s.id);
    const g2 = (await call('PUT', `/routes/${g.id}`, { orderIds: kept, driverId, optimize: false })).json();
    expect(g2.stops.map((s: { id: string }) => s.id)).toEqual(kept);
    expect(g2.driver).toBe('Livreur driver');
    const f2 = (await call('PUT', `/routes/${f.id}`, { orderIds: [orderOf.Fribourg, orderOf.Bulle], startTime: '05:00' })).json();
    expect(f2.stops).toHaveLength(2);
    expect(f2.stops[0].eta < '06:00').toBe(true);
  });

  it('le livreur ne voit que ses tournées', async () => {
    const mine = (await call('GET', `/driver/routes?date=${date}`, undefined, driver)).json();
    expect(mine).toHaveLength(1);
    expect(mine[0].stops[0].lines).toHaveLength(1);
    expect((await call('POST', '/routes/auto', { date }, driver)).statusCode).toBe(403);
  });

  it('livraison avec signature, photo et refus', async () => {
    const [route] = (await call('GET', `/driver/routes?date=${date}`, undefined, driver)).json();
    const stop = route.stops[0];
    // Pas encore préparée.
    expect((await call('POST', `/orders/${stop.id}/proof`, { signature: PNG }, driver)).json().error).toBe('invalid_status');
    for (const s of route.stops) await call('POST', `/orders/${s.id}/prepare`, {});
    expect((await call('POST', `/orders/${stop.id}/proof`, { recipient: 'Chef' }, driver)).json().error).toBe('proof_required');
    const lineId = stop.lines[0].id;
    const r = await call('POST', `/orders/${stop.id}/proof`, { signature: PNG, photo: PNG, recipient: 'Chef', latitude: 46.6, longitude: 7.1, lines: [{ lineId, quantity: 1 }] }, driver);
    expect(r.statusCode).toBe(201);
    expect(r.json().lines[0].deliveredQuantity).toBe(1);
    const img = await call('GET', `/orders/${stop.id}/proof/signature`);
    expect(img.headers['content-type']).toBe('image/png');
    expect(img.rawPayload.subarray(1, 4).toString()).toBe('PNG');
    expect((await call('GET', `/orders/${stop.id}/proof`)).json()).toMatchObject({ recipient: 'Chef', signature: true, photo: true, latitude: 46.6 });
    expect((await call('GET', `/orders/${route.stops[1].id}/proof`)).statusCode).toBe(404);
    const prep = (await call('GET', `/preparation?date=${date}`)).json().orders;
    expect(prep.find((o: { id: string }) => o.id === stop.id).proof).toMatchObject({ recipient: 'Chef' });
    let after = (await call('GET', `/driver/routes?date=${date}`, undefined, driver)).json()[0];
    expect(after.status).toBe('in_progress');
    expect(after.stops[0].proof).toMatchObject({ recipient: 'Chef' });
    for (const s of after.stops.slice(1)) await call('POST', `/orders/${s.id}/proof`, { signature: PNG }, driver);
    after = (await call('GET', `/driver/routes?date=${date}`, undefined, driver)).json()[0];
    expect(after.status).toBe('done');
  });

  it('supprimer une tournée libère ses commandes', async () => {
    const { routes } = (await call('GET', `/routes?date=${date}`)).json();
    const f = routes.find((x: { name: string }) => x.name === 'Fribourg');
    await call('DELETE', `/routes/${f.id}`);
    expect((await call('GET', `/routes?date=${date}`)).json().unrouted).toHaveLength(2);
  });
});
