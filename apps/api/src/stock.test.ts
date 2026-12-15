/** Tests d'intégration des stocks. Nécessitent PostgreSQL migré. */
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
let other: { cookie: string };

async function tenantWithUser(label: string, role: 'grower' | 'driver' = 'grower') {
  const [t] = await owner.db.insert(tenants).values({ name: label, slug: `${label}-${run}`, country: 'CH', currency: 'CHF' }).returning();
  const email = `${label}-${run}@test.local`;
  const [u] = await owner.db.insert(users).values({ email, name: label, passwordHash: await hashPassword(password) }).returning();
  await owner.db.insert(memberships).values({ userId: u!.id, tenantId: t!.id, role });
  const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password } });
  return { cookie: `pousse_session=${res.cookies.find((c) => c.name === 'pousse_session')!.value}` };
}

const post = (url: string, payload: unknown, hd = h) => app.inject({ method: 'POST', url: `/api${url}`, headers: hd, payload: payload as object });
const get = (url: string, hd = h) => app.inject({ method: 'GET', url: `/api${url}`, headers: hd });

type Item = { id: string; name: string; kind: string; balance: number; plannedConsumption: number; level: string };
const stock = async (hd = h) => (await get('/stock', hd)).json() as { plannedTrays: number; items: Item[] };
const item = async (name: string) => (await stock()).items.find((i) => i.name === name)!;

let radis: string;
const today = todayIso();

beforeAll(async () => {
  h = await tenantWithUser('stock');
  other = await tenantWithUser('stock-autre');
  radis = (
    await post('/varieties', {
      name: 'Radis', code: 'RAD', seedGramsPerTray: 30, soakHours: 0, blackoutDays: 3, weightDays: 0, lightDays: 5,
      expectedYieldGramsPerTray: 350, shelfLifeDays: 7, reservePercent: 10, active: true,
    })
  ).json().id;
});

afterAll(async () => {
  await owner.db.execute(sql`delete from tenants where slug like ${'%-' + run}`);
  await owner.db.execute(sql`delete from users where email like ${'%-' + run + '@test.local'}`);
  await app.close();
  await owner.close();
  await appDb.close();
});

describe('stocks', () => {
  it('réception d’un lot de semences : crée l’article et le solde', async () => {
    const res = await post('/seed-lots', { varietyId: radis, supplier: 'Bingenheimer', lotCode: 'L1', receivedOn: '2026-11-01', expiresOn: addDays(today, 30), quantityGrams: 100 });
    expect(res.statusCode).toBe(201);
    await post('/seed-lots', { varietyId: radis, supplier: 'Bingenheimer', lotCode: 'L2', receivedOn: '2026-12-01', expiresOn: addDays(today, 300), quantityGrams: 1000 });
    expect(await item('Semences Radis')).toMatchObject({ kind: 'seed', balance: 1100 });
  });

  it('articles consommés par plateau et réceptions', async () => {
    const sub = (await post('/stock/items', { kind: 'substrate', name: 'Substrat coco', unit: 'l', perTray: 1.5, alertThreshold: 15 })).json();
    await post('/stock/items', { kind: 'label', name: 'Étiquettes plateaux', unit: 'pce', perTray: 1, alertThreshold: 0 });
    expect((await post('/stock/receipts', { itemId: sub.id, quantity: 20 })).statusCode).toBe(201);
    expect((await post('/stock/items', { kind: 'other', name: 'substrat COCO', unit: 'l' })).statusCode).toBe(409);
    expect((await post('/stock/items', { kind: 'seed', name: 'X', unit: 'g' })).statusCode).toBe(400);
  });

  it('alerte sur la consommation prévue des semis à venir', async () => {
    // 5 plateaux de radis à semer aujourd'hui : 150 g de semences, 7,5 l de substrat.
    const s = (await post('/sowings', { varietyId: radis, harvestDate: addDays(today, 8), trayCount: 5 })).json();
    const st = await stock();
    expect(st.plannedTrays).toBe(5);
    expect(st.items.find((i) => i.name === 'Substrat coco')).toMatchObject({ plannedConsumption: 7.5, level: 'low' });
    expect(st.items.find((i) => i.name === 'Étiquettes plateaux')).toMatchObject({ balance: 0, level: 'short' });
    expect(st.items.find((i) => i.name === 'Semences Radis')).toMatchObject({ plannedConsumption: 150, level: 'ok' });

    // Le semis déduit le stock : semences du lot qui périme en premier.
    expect((await post(`/sowings/${s.id}/complete`, { step: 'sow' })).json()).toMatchObject({ updated: 5 });
    const after = await stock();
    expect(after.plannedTrays).toBe(0);
    expect(after.items.find((i) => i.name === 'Substrat coco')).toMatchObject({ balance: 12.5 });
    expect(after.items.find((i) => i.name === 'Étiquettes plateaux')).toMatchObject({ balance: -5 });
    const lots = (await get('/stock/seed-lots')).json() as Array<{ lotCode: string; balance: number }>;
    expect(lots.map((l) => [l.lotCode, l.balance])).toEqual([['L1', 0], ['L2', 950]]);
  });

  it('inventaire : enregistre l’écart', async () => {
    const sub = await item('Substrat coco');
    expect((await post('/stock/inventory', { itemId: sub.id, counted: 10 })).json()).toEqual({ previous: 12.5, counted: 10, delta: -2.5 });
    expect((await item('Substrat coco')).balance).toBe(10);
    const seeds = await item('Semences Radis');
    expect((await post('/stock/inventory', { itemId: seeds.id, counted: 5 })).json()).toMatchObject({ error: 'seed_lot_required' });
  });

  it('les lots périmés ne comptent pas dans le stock utilisable', async () => {
    await post('/seed-lots', { varietyId: radis, supplier: 'X', lotCode: 'VIEUX', receivedOn: '2025-01-01', expiresOn: addDays(today, -1), quantityGrams: 400 });
    expect(await item('Semences Radis')).toMatchObject({ balance: 1350, usable: 950, expiredQuantity: 400 });
  });

  it('isolation et rôles', async () => {
    expect((await stock(other)).items).toEqual([]);
    const sub = await item('Substrat coco');
    expect((await post('/stock/receipts', { itemId: sub.id, quantity: 5 }, other)).statusCode).toBe(404);
    const driver = await tenantWithUser('livreur', 'driver');
    expect((await get('/stock', driver)).statusCode).toBe(200);
    expect((await post('/stock/items', { kind: 'other', name: 'Z', unit: 'pce' }, driver)).statusCode).toBe(403);
  });
});
