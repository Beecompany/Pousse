/** Tests d'intégration : traçabilité réelle, annulations, comptes, réglages. Nécessitent PostgreSQL migré. */
import { randomUUID } from 'node:crypto';
import { addDays, harvestLotCode } from '@pousse/shared';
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
let grower: H;
let other: H;
const ids: Record<string, string> = {};

const tryLogin = (email: string, pw = password) => app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password: pw } });
async function login(email: string, pw = password): Promise<H> {
  const res = await tryLogin(email, pw);
  expect(res.statusCode).toBe(200);
  return { cookie: `pousse_session=${res.cookies.find((c) => c.name === 'pousse_session')!.value}` };
}
const call = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: unknown, hd: H = h) =>
  app.inject({ method, url: `/api${url}`, headers: hd, ...(payload ? { payload: payload as object } : {}) });
const mail = (n: string) => `${n}-${run}@test.local`;

const today = todayIso();
const yesterday = addDays(today, -1);
const at = (day: string) => `${day}T09:00:00Z`;
let radis: string;
let pois: string;
let box: string;
let packaging: string;
let cafe: string;

/** Semis mené jusqu'à la lumière, puis récolté le jour donné si précisé. */
async function grow(varietyId: string, trayCount: number, harvestOn?: string, planned = today) {
  const s = (await call('POST', '/sowings', { varietyId, harvestDate: planned, trayCount })).json();
  const codes = (s.trays as Array<{ code: string }>).map((t) => t.code);
  for (const code of codes) {
    for (const step of ['sow', 'light']) expect((await call('POST', '/trays/scan', { code, step, scannedAt: at(addDays(today, -2)) })).statusCode).toBe(200);
    if (harvestOn) expect((await call('POST', '/trays/scan', { code, step: 'harvest', weightGrams: 300, scannedAt: harvestOn === today ? undefined : at(harvestOn) })).statusCode).toBe(200);
  }
  return { id: s.id as string, codes };
}
const order = async (quantity: number, deliveryDate = today) =>
  (await call('POST', '/orders', { customerId: cafe, deliveryDate, lines: [{ productId: box, quantity }] })).json().id as string;
const balance = async (name: string) => (await call('GET', '/stock')).json().items.find((i: { name: string }) => i.name === name).balance as number;
const status = async (code: string) => (await call('GET', `/trays/${code}`)).json();

beforeAll(async () => {
  for (const [slug, people] of [['ferme', ['owner', 'grower', 'accountant']], ['voisin', ['owner']]] as const) {
    const [t] = await owner.db.insert(tenants).values({ name: slug, slug: `${slug}-${run}`, country: 'CH', currency: 'CHF' }).returning();
    for (const role of people) {
      const name = slug === 'ferme' ? role : 'voisin';
      const [u] = await owner.db.insert(users).values({ email: mail(name), name, passwordHash: await hashPassword(password) }).returning();
      ids[name] = u!.id;
      await owner.db.insert(memberships).values({ userId: u!.id, tenantId: t!.id, role });
    }
  }
  h = await login(mail('owner'));
  grower = await login(mail('grower'));
  other = await login(mail('voisin'));
  const v = { seedGramsPerTray: 30, soakHours: 0, blackoutDays: 3, weightDays: 0, lightDays: 5, expectedYieldGramsPerTray: 300, shelfLifeDays: 7, reservePercent: 0, active: true };
  radis = (await call('POST', '/varieties', { ...v, name: 'Radis', code: 'RAD' })).json().id;
  pois = (await call('POST', '/varieties', { ...v, name: 'Pois', code: 'POI' })).json().id;
  // Deux lots de graines : le premier ne suffit que pour 2 plateaux.
  await call('POST', '/seed-lots', { varietyId: radis, supplier: 'Bio', lotCode: 'G1', receivedOn: '2026-01-01', expiresOn: addDays(today, 100), quantityGrams: 60 });
  await call('POST', '/seed-lots', { varietyId: radis, supplier: 'Bio', lotCode: 'G2', receivedOn: '2026-02-01', expiresOn: addDays(today, 200), quantityGrams: 900 });
  await call('POST', '/stock/items', { kind: 'substrate', name: 'Terreau', unit: 'l', perTray: 2 });
  packaging = (await call('POST', '/stock/items', { kind: 'packaging', name: 'Barquette', unit: 'pce' })).json().id;
  box = (await call('POST', '/products', { name: 'Radis 50 g', sku: 'RAD-50', unit: 'box', netGrams: 50, vatRate: 2.6, packagingItemId: packaging, components: [{ varietyId: radis, sharePercent: 100 }] })).json().id;
  const pl = (await call('POST', '/price-lists', { name: 'Restos', prices: [{ productId: box, unitPrice: 6 }], discounts: [] })).json().id;
  cafe = (await call('POST', '/customers', { name: 'Café', phone: '026 000 00 00', billingAddress: 'Rue 1', postalCode: '1637', city: 'Charmey', priceListId: pl })).json().id;
});

afterAll(async () => {
  await owner.db.execute(sql`delete from tenants where slug like ${'%-' + run}`);
  await owner.db.execute(sql`delete from users where email like ${'%' + run + '%'}`);
  await app.close();
  await owner.close();
  await appDb.close();
});

describe('lots et rappel', () => {
  it('récolte non enregistrée : lot prévu, signalé et suivi quand même', async () => {
    await grow(radis, 2); // lot de graines G1, prélevé automatiquement
    const o = await order(3);
    const p = (await call('POST', `/orders/${o}/prepare`, {})).json();
    expect(p.lines[0].quantity).toBe(3);
    const prep = (await call('GET', `/preparation?date=${today}`)).json().orders.find((x: { id: string }) => x.id === o);
    expect(prep.lots[0]).toMatchObject({ variety: 'Radis', unconfirmed: true, options: [], planned: harvestLotCode('RAD', today) });
    const lots = (await call('GET', '/stock/seed-lots')).json() as Array<{ id: string; lotCode: string }>;
    const t = (await call('GET', `/trace?seedLotId=${lots.find((l) => l.lotCode === 'G1')!.id}`)).json();
    expect(t.deliveries.map((d: { orderId: string }) => d.orderId)).toEqual([o]);
  });

  it('récolte la veille : la boîte porte le lot et la date réels', async () => {
    const s = await grow(radis, 2, yesterday); // graines G2
    const o = await order(5);
    const before = (await call('GET', `/preparation?date=${today}`)).json().orders.find((x: { id: string }) => x.id === o);
    expect(before.lots[0]).toMatchObject({ selected: [harvestLotCode('RAD', yesterday)], unconfirmed: false });
    await call('POST', `/orders/${o}/prepare`, {});
    const [line] = await owner.db.execute(sql`select harvest_lots, best_before from order_lines where order_id = ${o}`);
    expect(line).toMatchObject({ harvest_lots: [harvestLotCode('RAD', yesterday)], best_before: addDays(yesterday, 7) });

    // Depuis le lot de graines, sans choix à la création du semis : le client de cette boîte,
    // et par prudence la boîte précédente, dont le lot prévu n'a jamais été confirmé.
    const lots = (await call('GET', '/stock/seed-lots')).json() as Array<{ id: string; lotCode: string }>;
    const t = (await call('GET', `/trace?seedLotId=${lots.find((l) => l.lotCode === 'G2')!.id}`)).json();
    expect(t.sowings.map((x: { id: string }) => x.id)).toEqual([s.id]);
    expect(t.deliveries).toHaveLength(2);
    expect(t.deliveries).toContainEqual(expect.objectContaining({ orderId: o, customer: 'Café', quantity: 5 }));
    // Et depuis le lot de la boîte, on remonte aux graines.
    const back = (await call('GET', `/trace?lot=${harvestLotCode('RAD', yesterday).toLowerCase()}`)).json();
    expect(back.sowings[0].seedLots).toEqual([expect.objectContaining({ lotCode: 'G2' })]);
    expect((await call('GET', `/trace?lot=${harvestLotCode('RAD', yesterday)}`, undefined, other)).json().deliveries).toEqual([]);
  });

  it('deux récoltes mélangées : les deux lots, la date la plus courte ; lot inconnu refusé', async () => {
    await grow(radis, 1, today);
    const o = await order(2);
    const both = [harvestLotCode('RAD', today), harvestLotCode('RAD', yesterday)];
    expect((await call('POST', `/orders/${o}/prepare`, { lots: { [radis]: ['RAD-200101'] } })).json()).toMatchObject({ error: 'unknown_lot' });
    expect((await call('POST', `/orders/${o}/prepare`, { lots: { [radis]: both } })).statusCode).toBe(200);
    const [line] = await owner.db.execute(sql`select harvest_lots, best_before from order_lines where order_id = ${o}`);
    expect(line).toMatchObject({ harvest_lots: [...both].sort(), best_before: addDays(yesterday, 7) });
  });

  it('les barquettes sont déduites', async () => {
    expect(await balance('Barquette')).toBe(-(3 + 5 + 2));
  });
});

describe('annulations', () => {
  it('semis scanné par erreur : état, graines et terreau rendus, puis refait', async () => {
    const s = (await call('POST', '/sowings', { varietyId: pois, harvestDate: addDays(today, 8), trayCount: 1 })).json();
    const code = s.trays[0].code;
    const soil = await balance('Terreau');
    expect((await call('POST', '/trays/undo', { code })).json()).toMatchObject({ error: 'nothing_to_undo' });
    await call('POST', '/trays/scan', { code, step: 'sow' });
    expect(await balance('Terreau')).toBe(soil - 2);
    expect((await call('POST', '/trays/undo', { code }, other)).statusCode).toBe(404);
    expect((await call('POST', '/trays/undo', { code })).json()).toMatchObject({ undone: 'sow', status: 'planned' });
    expect(await balance('Terreau')).toBe(soil);
    expect((await call('POST', '/trays/scan', { code, step: 'sow' })).statusCode).toBe(200);
    // Perte déclarée par erreur : le plateau revient à son état.
    await call('POST', '/trays/loss', { code, cause: 'mold' });
    expect((await call('POST', '/trays/undo', { code })).json()).toMatchObject({ undone: 'loss', status: 'sown' });
    const ev = await owner.db.execute(sql`select count(*)::int as n from tray_events e join trays t on t.id = e.tray_id where t.code = ${code} and undone_at is not null`);
    expect(ev[0]!.n).toBe(2);
  });

  it('récolte annulée : le plateau reprend sa place ; refus si son lot est déjà sur des boîtes', async () => {
    const [level] = (await call('POST', '/shelf-levels', { room: 'C', rack: 'E1', levels: 1, capacity: 4 })).json();
    const s = (await call('POST', '/sowings', { varietyId: pois, harvestDate: today, trayCount: 1 })).json();
    const code = s.trays[0].code;
    await call('POST', '/trays/scan', { code, step: 'sow' });
    await call('POST', '/trays/scan', { code, step: 'light', levelCode: level.code });
    await call('POST', '/trays/scan', { code, step: 'harvest', weightGrams: 200 });
    await call('POST', '/trays/undo', { code });
    expect(await status(code)).toMatchObject({ status: 'light', level: 'C · E1 · niveau 1' });
    await call('POST', '/trays/undo', { code });
    expect(await status(code)).toMatchObject({ status: 'sown', level: null });

    const only = (await owner.db.execute(sql`select t.code from trays t where harvest_lot = ${harvestLotCode('RAD', today)}`))[0]!.code;
    expect((await call('POST', '/trays/undo', { code: only })).json()).toMatchObject({ error: 'lot_used' });
  });

  it('validation groupée annulée sans toucher les plateaux déjà faits avant', async () => {
    const s = (await call('POST', '/sowings', { varietyId: pois, harvestDate: addDays(today, 8), trayCount: 3 })).json();
    await call('POST', '/trays/scan', { code: s.trays[0].code, step: 'sow' });
    const done = (await call('POST', `/sowings/${s.id}/complete`, { step: 'sow' })).json();
    expect(done.trayIds).toHaveLength(2);
    expect((await call('POST', `/sowings/${s.id}/undo`, { step: 'sow', trayIds: done.trayIds })).json()).toEqual({ undone: 2 });
    expect((await status(s.trays[0].code)).status).toBe('sown');
    // Abandon : seuls les plateaux pas commencés partent.
    expect((await call('DELETE', `/sowings/${s.id}`)).json()).toEqual({ removed: 2, remaining: 1 });
    expect((await call('DELETE', `/sowings/${s.id}`)).json()).toMatchObject({ error: 'sowing_started' });
    const s2 = (await call('POST', '/sowings', { varietyId: pois, harvestDate: addDays(today, 8), trayCount: 2 })).json();
    expect((await call('DELETE', `/sowings/${s2.id}`, undefined, other)).statusCode).toBe(404);
    expect((await call('DELETE', `/sowings/${s2.id}`)).json()).toEqual({ removed: 2, remaining: 0 });
  });

  it('paiement saisi par erreur : contre-écriture, une seule fois', async () => {
    const o = await order(10);
    await call('POST', `/orders/${o}/prepare`, {});
    await call('POST', `/orders/${o}/deliver`, {});
    const inv = (await call('POST', '/invoices/run', { until: today, issueDate: today })).json().created[0];
    await call('POST', `/invoices/${inv.id}/payments`, { amount: inv.totalInclVat, paidOn: today });
    const pay = (await call('GET', `/invoices/${inv.id}`)).json().payments[0];
    expect((await call('POST', `/invoices/${inv.id}/payments/${pay.id}/reverse`, undefined, grower)).statusCode).toBe(403);
    expect((await call('POST', `/invoices/${inv.id}/payments/${pay.id}/reverse`)).json()).toMatchObject({ status: 'issued', paidAmount: 0 });
    expect((await call('POST', `/invoices/${inv.id}/payments/${pay.id}/reverse`)).json()).toMatchObject({ error: 'payment_not_reversible' });
    expect((await call('GET', `/invoices/${inv.id}`)).json().payments).toHaveLength(2);
    // Lignes FEC de la contre-écriture : jamais de montant négatif.
    expect((await call('GET', `/exports/fec.txt?from=${today}&to=${today}`)).body).not.toMatch(/\t-\d/);
    // Le comptable lit et exporte, sans modifier.
    const acc = await login(mail('accountant'));
    expect((await call('GET', '/invoices', undefined, acc)).statusCode).toBe(200);
    expect((await call('POST', '/invoices/run', { until: today, issueDate: today }, acc)).statusCode).toBe(403);
  });
});

describe('comptes', () => {
  const next = 'nouveau-motdepasse';
  it('mot de passe réinitialisé par le dirigeant, sessions fermées', async () => {
    expect((await call('POST', `/team/${ids.grower}/password`, { password: next }, grower)).statusCode).toBe(403);
    expect((await call('POST', `/team/${ids.grower}/password`, { password: next }, other)).statusCode).toBe(404);
    expect((await call('POST', `/team/${ids.owner}/password`, { password: next })).json()).toMatchObject({ error: 'use_account_page' });
    expect((await call('POST', `/team/${ids.grower}/password`, { password: next })).statusCode).toBe(200);
    expect((await call('GET', '/auth/me', undefined, grower)).statusCode).toBe(401);
    expect((await tryLogin(mail('grower'))).statusCode).toBe(401);
    await login(mail('grower'), next);
  });

  it('refuse de changer le mot de passe d’un compte qui sert aussi à une autre ferme', async () => {
    await call('POST', '/team', { name: 'x', email: mail('voisin'), role: 'grower', password });
    expect((await call('POST', `/team/${ids.voisin}/password`, { password: next })).json()).toMatchObject({ error: 'shared_account' });
    await login(mail('voisin'));
  });

  it('accès au portail : nouveau mot de passe, puis retrait', async () => {
    const u = (await call('POST', '/portal-users', { customerId: cafe, name: 'Chef', email: mail('chef'), password })).json();
    expect((await call('POST', `/portal-users/${ids.grower}/password`, { password: next })).statusCode).toBe(404);
    expect((await call('POST', `/portal-users/${u.id}/password`, { password: next })).statusCode).toBe(200);
    const chef = await login(mail('chef'), next);
    expect((await call('DELETE', `/portal-users/${ids.grower}`)).statusCode).toBe(404);
    expect((await call('DELETE', `/portal-users/${u.id}`, undefined, other)).statusCode).toBe(404);
    expect((await call('DELETE', `/portal-users/${u.id}`)).statusCode).toBe(200);
    expect((await call('GET', '/auth/me', undefined, chef)).statusCode).toBe(401);
    expect((await tryLogin(mail('chef'), next)).statusCode).toBe(403);
  });
});

describe('réglages', () => {
  it('heure limite et délai de récolte, dirigeant seulement', async () => {
    const s = { orderCutoffDaysBefore: 2, orderCutoffHour: 18, harvestLeadDays: 1 };
    expect((await call('PUT', '/settings/operations', { ...s, harvestLeadDays: -1 })).statusCode).toBe(400);
    expect((await call('PUT', '/settings/operations', s)).statusCode).toBe(200);
    expect((await call('GET', '/settings/operations')).json()).toEqual(s);
    expect((await call('GET', `/preparation?date=${today}`)).json().harvestDate).toBe(yesterday);
    expect((await call('GET', '/settings/operations', undefined, await login(mail('accountant')))).statusCode).toBe(403);
  });

  it('kg vrac : 1000 g par unité dans le planificateur, quel que soit le poids net saisi', async () => {
    const bulk = (await call('POST', '/products', { name: 'Pois vrac', sku: 'POI-KG', unit: 'bulk_kg', netGrams: 50, vatRate: 2.6, components: [{ varietyId: pois, sharePercent: 100 }] })).json().id;
    await call('POST', `/customers/${cafe}/prices`, { productId: bulk, unitPrice: 40 });
    const d = addDays(today, 15);
    expect((await call('POST', '/orders', { customerId: cafe, deliveryDate: d, lines: [{ productId: bulk, quantity: 3 }] })).statusCode).toBe(201);
    const s = (await call('GET', '/planning/suggestions')).json().suggestions.find((x: { varietyId: string; harvestDate: string }) => x.varietyId === pois && x.harvestDate === addDays(d, -1));
    expect(JSON.stringify(s)).toContain('3000');
  });
});
