/** Tests d'intégration du lot 4b : jetons personnels et serveur MCP. */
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
let readToken: string;
let writeToken: string;
const today = todayIso();

const call = (method: 'GET' | 'POST' | 'DELETE', url: string, payload?: unknown) =>
  app.inject({ method, url: `/api${url}`, headers: h, ...(payload ? { payload: payload as object } : {}) });
let rpcId = 0;
const rpc = async (token: string, method: string, params?: unknown) => {
  const res = await app.inject({
    method: 'POST',
    url: '/api/mcp',
    headers: { authorization: `Bearer ${token}`, accept: 'application/json, text/event-stream' },
    payload: { jsonrpc: '2.0', id: ++rpcId, method, ...(params ? { params } : {}) },
  });
  return res.json();
};
const tool = async (token: string, name: string, args: unknown = {}) => (await rpc(token, 'tools/call', { name, arguments: args })).result;

beforeAll(async () => {
  const [t] = await owner.db.insert(tenants).values({ name: 'Ferme MCP', slug: `mcp-${run}`, country: 'CH', currency: 'CHF' }).returning();
  const [u] = await owner.db.insert(users).values({ email: `owner-${run}@test.local`, name: 'Jérôme', passwordHash: await hashPassword(password) }).returning();
  await owner.db.insert(memberships).values({ userId: u!.id, tenantId: t!.id, role: 'owner' });
  const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: `owner-${run}@test.local`, password } });
  h = { cookie: `pousse_session=${res.cookies.find((c) => c.name === 'pousse_session')!.value}` };

  const radis = (await call('POST', '/varieties', { name: 'Radis rouge', code: 'RAD', seedGramsPerTray: 30, soakHours: 0, blackoutDays: 3, weightDays: 0, lightDays: 5, expectedYieldGramsPerTray: 300, shelfLifeDays: 7, reservePercent: 10, active: true })).json().id;
  const p = (await call('POST', '/products', { name: 'Radis 50 g', sku: 'RAD-50', unit: 'box', netGrams: 50, vatRate: 2.6, components: [{ varietyId: radis, sharePercent: 100 }] })).json().id;
  const pl = (await call('POST', '/price-lists', { name: 'Restos', prices: [{ productId: p, unitPrice: 6 }], discounts: [] })).json().id;
  await call('POST', '/customers', { name: 'Hôtel du Lac', billingAddress: 'Rue 1', postalCode: '1637', city: 'Charmey', priceListId: pl });

  readToken = (await call('POST', '/api-tokens', { name: 'Claude lecture' })).json().token;
  writeToken = (await call('POST', '/api-tokens', { name: 'Claude', scope: 'write' })).json().token;
});

afterAll(async () => {
  await owner.db.execute(sql`delete from tenants where slug like ${'%-' + run}`);
  await owner.db.execute(sql`delete from users where email like ${'%' + run + '%'}`);
  await app.close();
  await owner.close();
  await appDb.close();
});

describe('jetons personnels', () => {
  it('le secret n’est montré qu’à la création ; la liste ne le contient pas', async () => {
    expect(readToken).toMatch(/^pt_[0-9a-f-]{36}\.[0-9a-f-]{36}\.\S+$/);
    const list = (await call('GET', '/api-tokens')).json();
    expect(list).toHaveLength(2);
    expect(JSON.stringify(list)).not.toContain(readToken.split('.')[2]);
  });

  it('un jeton donne accès à l’API ; en lecture seule, pas d’écriture', async () => {
    const get = await app.inject({ method: 'GET', url: '/api/customers', headers: { authorization: `Bearer ${readToken}` } });
    expect(get.statusCode).toBe(200);
    const post = await app.inject({ method: 'POST', url: '/api/customers', headers: { authorization: `Bearer ${readToken}` }, payload: {} });
    expect(post.statusCode).toBe(403);
    const forged = await app.inject({ method: 'GET', url: '/api/customers', headers: { authorization: `Bearer ${readToken}x` } });
    expect(forged.statusCode).toBe(401);
  });
});

describe('serveur MCP', () => {
  it('initialisation et liste des outils selon le jeton', async () => {
    const init = await rpc(readToken, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
    expect(init.result).toMatchObject({ protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'pousse' } });
    expect(init.result.instructions).toContain('Ferme MCP');
    const notif = await app.inject({ method: 'POST', url: '/api/mcp', headers: { authorization: `Bearer ${readToken}` }, payload: { jsonrpc: '2.0', method: 'notifications/initialized' } });
    expect(notif.statusCode).toBe(202);
    const readTools = (await rpc(readToken, 'tools/list')).result.tools.map((t: { name: string }) => t.name);
    expect(readTools).toContain('get_dashboard');
    expect(readTools).not.toContain('create_order');
    const writeTools = (await rpc(writeToken, 'tools/list')).result.tools.map((t: { name: string }) => t.name);
    expect(writeTools).toEqual(expect.arrayContaining(['create_order', 'schedule_sowings']));
  });

  it('refuse sans jeton ou par GET', async () => {
    expect((await app.inject({ method: 'POST', url: '/api/mcp', payload: { jsonrpc: '2.0', id: 1, method: 'ping' } })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/api/mcp', headers: { authorization: `Bearer ${readToken}` } })).statusCode).toBe(405);
  });

  it('crée une commande par noms, puis la retrouve ; le jeton lecture est refusé', async () => {
    const args = { customer: 'hotel du lac', deliveryDate: addDays(today, 2), lines: [{ product: 'radis 50', quantity: 10 }] };
    const denied = await tool(readToken, 'create_order', args);
    expect(denied.isError).toBe(true);
    const created = await tool(writeToken, 'create_order', args);
    expect(created.isError).toBeUndefined();
    expect(created.structuredContent).toMatchObject({ totalExclVat: 60 });
    const orders = await tool(readToken, 'list_orders', { customer: 'Hôtel' });
    expect(JSON.parse(orders.content[0].text)).toHaveLength(1);
    const unknown = await tool(writeToken, 'create_order', { ...args, customer: 'Inconnu' });
    expect(unknown).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('introuvable') }] });
  });

  it('suggestions de semis puis planification', async () => {
    const s = await tool(readToken, 'get_sowing_suggestions');
    expect(s.structuredContent.suggestions.length).toBeGreaterThan(0);
    const harvestDate = addDays(today, 10);
    const r = await tool(writeToken, 'schedule_sowings', { items: [{ variety: 'Radis', harvestDate, trays: 2 }] });
    expect(r.structuredContent.created).toHaveLength(1);
    const d = await tool(readToken, 'get_dashboard');
    expect(d.structuredContent).toHaveProperty('sales');
  });

  it('un jeton révoqué ne fonctionne plus, par en-tête comme par adresse', async () => {
    const t = (await call('POST', '/api-tokens', { name: 'temporaire' })).json();
    const byUrl = await app.inject({ method: 'POST', url: `/api/mcp/${t.token}`, payload: { jsonrpc: '2.0', id: 1, method: 'ping' } });
    expect(byUrl.json()).toEqual({ jsonrpc: '2.0', id: 1, result: {} });
    await call('DELETE', `/api-tokens/${t.id}`);
    expect((await app.inject({ method: 'POST', url: `/api/mcp/${t.token}`, payload: { jsonrpc: '2.0', id: 1, method: 'ping' } })).statusCode).toBe(401);
  });
});
