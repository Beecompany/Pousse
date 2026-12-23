/** Tests d'intégration du lot 3 : autocontrôle, capteurs, alertes SMS. */
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app';
import { createDb, withTenant } from './db/client';
import { memberships, tenants, users } from './db/schema';
import { hashPassword } from './lib/auth';
import { checkSilentSensors } from './lib/sensors';
import { normalizePhone } from './lib/sms';

const sent: Array<{ to: string; text: string }> = [];
const sms = { send: async (to: string, text: string) => (sent.push({ to, text }), true) };
const owner = createDb(process.env.DATABASE_OWNER_URL!);
const appDb = createDb(process.env.DATABASE_URL!);
const app = await buildApp({ db: appDb.db, sms });
const run = randomUUID().slice(0, 8);
const password = 'motdepasse-test';
type H = { cookie: string };
let h: H;
let grower: H;
let tenantId: string;

async function login(email: string): Promise<H> {
  const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password } });
  return { cookie: `pousse_session=${res.cookies.find((c) => c.name === 'pousse_session')!.value}` };
}
const call = (method: 'GET' | 'POST' | 'PUT', url: string, payload?: unknown, hd: H = h) =>
  app.inject({ method, url: `/api${url}`, headers: hd, ...(payload ? { payload: payload as object } : {}) });
const ingest = (token: string, payload: unknown) =>
  app.inject({ method: 'POST', url: '/api/sensors/ingest', headers: { authorization: `Bearer ${token}` }, payload: payload as object });

beforeAll(async () => {
  const [t] = await owner.db.insert(tenants).values({ name: 'Ferme Hygiène', slug: `hyg-${run}`, country: 'CH', currency: 'CHF' }).returning();
  tenantId = t!.id;
  for (const role of ['owner', 'grower'] as const) {
    const [u] = await owner.db.insert(users).values({ email: `${role}-${run}@test.local`, name: role, passwordHash: await hashPassword(password) }).returning();
    await owner.db.insert(memberships).values({ userId: u!.id, tenantId, role });
  }
  h = await login(`owner-${run}@test.local`);
  grower = await login(`grower-${run}@test.local`);
});

afterAll(async () => {
  await owner.db.execute(sql`delete from tenants where slug like ${'%-' + run}`);
  await owner.db.execute(sql`delete from users where email like ${'%' + run + '%'}`);
  await app.close();
  await owner.close();
  await appDb.close();
});

describe('listes de contrôle', () => {
  let daily: string;
  it('le dirigeant crée les listes, l’équipe les remplit', async () => {
    expect((await call('POST', '/hygiene/checklists', { name: 'X', frequency: 'daily', items: ['a'] }, grower)).statusCode).toBe(403);
    daily = (await call('POST', '/hygiene/checklists', { name: 'Ouverture', frequency: 'daily', items: ['Lavage des mains', 'Plans de travail désinfectés', 'Chambre froide < 5 °C'] })).json().id;
    await call('POST', '/hygiene/checklists', { name: 'Nettoyage des étagères', frequency: 'weekly', items: ['Étagères', 'Sols'] });
    const today = (await call('GET', '/hygiene/today?date=2027-01-05', undefined, grower)).json();
    expect(today.checks.map((c: { name: string; due: boolean }) => [c.name, c.due])).toEqual([
      ['Nettoyage des étagères', true], // pas encore fait cette semaine
      ['Ouverture', true],
    ]);
  });

  it('non-conformité : mesure corrective obligatoire', async () => {
    const results = [{ item: 'Lavage des mains', ok: true }, { item: 'Plans de travail désinfectés', ok: false }, { item: 'Chambre froide < 5 °C', ok: true }];
    expect((await call('POST', '/hygiene/records', { checklistId: daily, date: '2027-01-05', results }, grower)).statusCode).toBe(400);
    const r = await call('POST', '/hygiene/records', { checklistId: daily, date: '2027-01-05', results, correctiveAction: 'Désinfection refaite à 7h40' }, grower);
    expect(r.statusCode).toBe(201);
    expect(r.json().allOk).toBe(false);
    // Corriger le même jour remplace le contrôle.
    await call('POST', '/hygiene/records', { checklistId: daily, date: '2027-01-05', results: results.map((x) => ({ ...x, ok: true })) }, grower);
    const c = (await call('GET', '/hygiene/today?date=2027-01-05')).json().checks.find((x: { name: string }) => x.name === 'Ouverture');
    expect(c.record).toMatchObject({ allOk: true, user: 'grower' });
  });
});

describe('capteurs', () => {
  let token: string;
  let sensorId: string;
  it('création avec jeton, montré une seule fois', async () => {
    const r = (await call('POST', '/sensors', { name: 'Chambre froide', kind: 'temperature', minValue: 1, maxValue: 5, delayMinutes: 10, alertPhones: ['079 123 45 67'] })).json();
    token = r.token;
    sensorId = r.id;
    expect(token.startsWith(`${tenantId}.${sensorId}.`)).toBe(true);
    expect(r.tokenHash).toBeUndefined();
    expect((await call('GET', '/sensors')).json()[0].token).toBeUndefined();
  });

  it('refuse un mauvais jeton', async () => {
    expect((await ingest(`${tenantId}.${sensorId}.faux`, { value: 3 })).statusCode).toBe(401);
    expect((await ingest('nimporte-quoi', { value: 3 })).statusCode).toBe(401);
  });

  it('alerte SMS après 10 min hors plage, puis retour à la normale', async () => {
    const at = (m: number) => new Date(Date.UTC(2027, 0, 5, 10, m)).toISOString();
    let r = (await ingest(token, { readings: [{ value: 4, at: at(0) }, { value: 7, at: at(5) }, { value: 7.5, at: at(10) }, { value: 8, at: at(15) }] })).json();
    expect(r).toMatchObject({ stored: 4, state: 'alert', events: ['alert'] });
    expect(sent).toEqual([{ to: '+41791234567', text: 'Ferme Hygiène – ALERTE Chambre froide : trop haut 8.0°C' }]);
    r = (await ingest(token, { value: 4.2, at: at(20) })).json();
    expect(r.events).toEqual(['recovered']);
    expect(sent).toHaveLength(2);
    const today = (await call('GET', '/hygiene/today?date=2027-01-05')).json();
    expect(today.alerts[0]).toMatchObject({ sensor: 'Chambre froide', kind: 'high', value: 8, smsSent: 1, endedAt: expect.any(String) });
    const ack = await call('POST', `/sensor-alerts/${today.alerts[0].id}/ack`, { correctiveAction: 'Porte mal fermée, joint vérifié' }, grower);
    expect(ack.statusCode).toBe(200);
    expect((await call('GET', '/hygiene/today?date=2027-01-05')).json().alerts).toHaveLength(0);
  });

  it('capteur muet : alerte hors ligne une seule fois', async () => {
    const now = new Date(Date.UTC(2027, 0, 5, 11, 0)).toISOString();
    expect(await withTenant(appDb.db, tenantId, (tx) => checkSilentSensors(tx, sms, now))).toBe(1);
    expect(await withTenant(appDb.db, tenantId, (tx) => checkSilentSensors(tx, sms, now))).toBe(0);
    expect(sent.at(-1)!.text).toContain('plus de mesure');
    const s = (await call('GET', '/sensors')).json()[0];
    expect(s).toMatchObject({ state: 'offline', lastValue: 4.2 });
    expect(s.readings).toHaveLength(5);
  });

  it('registre CSV pour l’inspection', async () => {
    const csv = (await call('GET', '/hygiene/register.csv?from=2027-01-01&to=2027-01-31')).body;
    expect(csv).toContain('Contrôle;Ouverture;oui');
    expect(csv).toContain('Alerte capteur;Chambre froide;non;high 8');
    expect(csv).toContain('Porte mal fermée');
  });

  it('liste modifiée puis retirée : les contrôles passés restent au registre', async () => {
    const list = (await call('GET', '/hygiene/checklists')).json().find((l: { name: string }) => l.name === 'Ouverture');
    const input = { name: 'Ouverture', frequency: list.frequency, items: [...list.items, 'Balance vérifiée'] };
    expect((await call('PUT', `/hygiene/checklists/${list.id}`, input, grower)).statusCode).toBe(403);
    expect((await call('PUT', `/hygiene/checklists/${list.id}`, input)).json().items).toContain('Balance vérifiée');
    expect((await call('PUT', `/hygiene/checklists/${list.id}`, { ...input, active: false })).statusCode).toBe(200);
    expect((await call('GET', '/hygiene/today?date=2027-01-05')).json().checks.some((c: { id: string }) => c.id === list.id)).toBe(false);
    expect((await call('GET', '/hygiene/register.csv?from=2027-01-01&to=2027-01-31')).body).toContain('Contrôle;Ouverture;oui');
  });

  it('numéros de téléphone', () => {
    expect(normalizePhone('079 123 45 67')).toBe('+41791234567');
    expect(normalizePhone('0033 6 12 34 56 78')).toBe('+33612345678');
    expect(normalizePhone('12')).toBeNull();
  });
});
