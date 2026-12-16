/** Tests d'intégration du lot 3 : synchronisation HubSpot et Brevo (API simulées). */
import { randomUUID } from 'node:crypto';
import { addDays } from '@pousse/shared';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app';
import { createDb } from './db/client';
import { memberships, tenants, users } from './db/schema';
import { hashPassword } from './lib/auth';
import { todayIso } from './lib/dates';
import { decryptSecret, encryptSecret } from './lib/secrets';

interface Req { method: string; path: string; body: Record<string, unknown> | null; auth: string | null }
const requests: Req[] = [];
let nextId = 100;
const hubspotCustomers = [{ id: 'hs-new', properties: { name: 'Boulangerie du Moléson', address: 'Place 3', zip: '1663', city: 'Moléson', country: 'Switzerland', phone: null } }];
const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(String(input));
  const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
  const headers = (init?.headers ?? {}) as Record<string, string>;
  requests.push({ method: init?.method ?? 'GET', path: url.pathname, body, auth: headers.authorization ?? headers['api-key'] ?? null });
  const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
  if (url.pathname === '/crm/v3/objects/companies/search') return json({ results: hubspotCustomers });
  if (url.pathname === '/crm/v3/objects/contacts/search') return json({ results: [] });
  if (init?.method === 'POST' && url.hostname === 'api.hubapi.com') return json({ id: String(nextId++) }, 201);
  if (init?.method === 'PATCH') return json({ id: url.pathname.split('/').at(-1) });
  if (url.hostname === 'api.brevo.com') return body?.email === 'refus@example.ch' ? json({ message: 'invalid' }, 400) : json({ id: 1 }, 201);
  return json({}, 404);
}) as typeof fetch;

const owner = createDb(process.env.DATABASE_OWNER_URL!);
const appDb = createDb(process.env.DATABASE_URL!);
const app = await buildApp({ db: appDb.db, fetchFn: fakeFetch });
const run = randomUUID().slice(0, 8);
const password = 'motdepasse-test';
let h: { cookie: string };
const call = (method: 'GET' | 'POST' | 'PUT', url: string, payload?: unknown) =>
  app.inject({ method, url: `/api${url}`, headers: h, ...(payload ? { payload: payload as object } : {}) });

beforeAll(async () => {
  const [t] = await owner.db.insert(tenants).values({ name: 'Ferme CRM', slug: `crm-${run}`, country: 'CH', currency: 'CHF' }).returning();
  const [u] = await owner.db.insert(users).values({ email: `owner-${run}@test.local`, name: 'Dirigeant', passwordHash: await hashPassword(password) }).returning();
  await owner.db.insert(memberships).values({ userId: u!.id, tenantId: t!.id, role: 'owner' });
  const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: `owner-${run}@test.local`, password } });
  h = { cookie: `pousse_session=${res.cookies.find((c) => c.name === 'pousse_session')!.value}` };
  const v = (await call('POST', '/varieties', { name: 'Radis', code: 'RAD', seedGramsPerTray: 30, soakHours: 0, blackoutDays: 3, weightDays: 0, lightDays: 5, expectedYieldGramsPerTray: 300, shelfLifeDays: 7, reservePercent: 10, active: true })).json().id;
  const p = (await call('POST', '/products', { name: 'Radis 50 g', sku: 'RAD-50', unit: 'box', netGrams: 50, vatRate: 2.6, components: [{ varietyId: v, sharePercent: 100 }] })).json().id;
  const pl = (await call('POST', '/price-lists', { name: 'Restos', prices: [{ productId: p, unitPrice: 6 }], discounts: [] })).json().id;
  const base = { billingAddress: 'Rue 1', postalCode: '1637', city: 'Charmey', priceListId: pl };
  const cafe = (await call('POST', '/customers', { ...base, name: 'Café', email: 'cafe@example.ch', zone: 'Gruyère' })).json().id;
  await call('POST', '/customers', { ...base, name: 'Refus', email: 'refus@example.ch' });
  const o = (await call('POST', '/orders', { customerId: cafe, deliveryDate: addDays(todayIso(), 1), lines: [{ productId: p, quantity: 10 }] })).json().id;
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

describe('clés chiffrées', () => {
  it('chiffre et déchiffre, refuse une clé modifiée', () => {
    const enc = encryptSecret('pat-na1-secret');
    expect(enc).not.toContain('secret');
    expect(decryptSecret(enc)).toBe('pat-na1-secret');
    expect(() => decryptSecret(enc.slice(0, -2) + 'AA')).toThrow();
    expect(() => encryptSecret('x', { NODE_ENV: 'production' })).toThrow();
  });

  it('les clés ne ressortent que masquées', async () => {
    await call('PUT', '/settings/integrations', { hubspotToken: 'pat-na1-abcd1234', brevoKey: 'xkeysib-zzzz9876', brevoListId: 7 });
    const s = (await call('GET', '/settings/integrations')).json();
    expect(s).toMatchObject({ hubspot: '••••1234', brevo: '••••9876', brevoListId: 7 });
    const [t] = await owner.db.select().from(tenants).where(sql`slug = ${`crm-${run}`}`);
    expect(t!.hubspotTokenEnc).not.toContain('abcd1234');
  });
});

describe('synchronisation', () => {
  it('HubSpot : entreprises, contacts, affaires, import des clients convertis', async () => {
    const r = (await call('POST', '/integrations/sync')).json();
    expect(r.hubspot).toMatchObject({ companies: 2, contacts: 2, deals: 1, imported: 1, errors: [] });
    const company = requests.find((x) => x.path === '/crm/v3/objects/companies' && (x.body!.properties as { name: string }).name === 'Café')!;
    expect(company.auth).toBe('Bearer pat-na1-abcd1234');
    expect(company.body!.properties).toMatchObject({ zip: '1637', city: 'Charmey', country: 'Switzerland', lifecyclestage: 'customer' });
    const deal = requests.find((x) => x.path === '/crm/v3/objects/deals')!;
    expect(deal.body!.properties).toMatchObject({ amount: '60', dealstage: 'closedwon' });
    const customers = (await call('GET', '/customers')).json() as Array<{ name: string; country: string }>;
    expect(customers.find((c) => c.name === 'Boulangerie du Moléson')).toMatchObject({ country: 'CH' });
  });

  it('Brevo : contacts avec attributs, erreurs remontées', async () => {
    const r = (await call('GET', '/settings/integrations')).json().lastSyncReport;
    expect(r.brevo.contacts).toBe(1);
    expect(r.brevo.errors[0]).toMatch(/^Refus : POST \/v3\/contacts → 400/);
    const b = requests.find((x) => x.path === '/v3/contacts' && x.body!.email === 'cafe@example.ch')!;
    expect(b.auth).toBe('xkeysib-zzzz9876');
    expect(b.body).toMatchObject({ listIds: [7], updateEnabled: true, attributes: { NOM: 'Café', ZONE: 'Gruyère', CA_12_MOIS: 60, CLIENT_POUSSE: true } });
  });

  it('deuxième passage : mise à jour sans doublon', async () => {
    requests.length = 0;
    const r = (await call('POST', '/integrations/sync')).json();
    expect(r.hubspot).toMatchObject({ deals: 0, imported: 0 });
    expect(requests.filter((x) => x.method === 'PATCH')).toHaveLength(3);
    expect(requests.filter((x) => x.path === '/crm/v3/objects/companies' && x.method === 'POST')).toHaveLength(0);
  });
});
