/** Tests d'intégration de l'arrosage automatique par niveau. */
import { randomUUID } from 'node:crypto';
import { addDays } from '@pousse/shared';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app';
import { createDb, withTenant } from './db/client';
import { irrigationControllers, memberships, tenants, users } from './db/schema';
import { hashPassword } from './lib/auth';
import { todayIso } from './lib/dates';
import { checkSilentControllers } from './lib/irrigation';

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
let other: H;
let tenantId: string;

async function login(email: string): Promise<H> {
  const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password } });
  return { cookie: `pousse_session=${res.cookies.find((c) => c.name === 'pousse_session')!.value}` };
}
const call = (method: 'GET' | 'POST' | 'PUT' | 'PATCH', url: string, payload?: unknown, hd: H = h) =>
  app.inject({ method, url: `/api${url}`, headers: hd, ...(payload ? { payload: payload as object } : {}) });
const board = (method: 'GET' | 'POST', url: string, token: string, payload?: unknown) =>
  app.inject({ method, url: `/api${url}`, headers: { authorization: `Bearer ${token}` }, ...(payload ? { payload: payload as object } : {}) });

async function farm(label: string, roles: Array<'owner' | 'grower'>) {
  const [t] = await owner.db.insert(tenants).values({ name: `Ferme ${label}`, slug: `${label}-${run}`, country: 'CH', currency: 'CHF' }).returning();
  const out: H[] = [];
  for (const role of roles) {
    const email = `${label}-${role}-${run}@test.local`;
    const [u] = await owner.db.insert(users).values({ email, name: role, passwordHash: await hashPassword(password) }).returning();
    await owner.db.insert(memberships).values({ userId: u!.id, tenantId: t!.id, role });
    out.push(await login(email));
  }
  return { id: t!.id, sessions: out };
}

let token: string;
let controllerId: string;
let levels: Array<{ id: string; code: string; level: number }>;
const today = todayIso();

beforeAll(async () => {
  const f = await farm('arro', ['owner', 'grower']);
  tenantId = f.id;
  [h, grower] = f.sessions as [H, H];
  other = (await farm('autre', ['owner'])).sessions[0]!;
});

afterAll(async () => {
  await owner.db.execute(sql`delete from tenants where slug like ${'%-' + run}`);
  await owner.db.execute(sql`delete from users where email like ${'%' + run + '%'}`);
  await app.close();
  await owner.close();
  await appDb.close();
});

describe('cartes et câblage', () => {
  it('le dirigeant crée une carte et reçoit son jeton une seule fois', async () => {
    expect((await call('POST', '/irrigation/controllers', { name: 'Carte CF2' }, grower)).statusCode).toBe(403);
    const r = await call('POST', '/irrigation/controllers', { name: 'Carte CF2', alertPhones: ['079 123 45 67'] });
    expect(r.statusCode).toBe(201);
    ({ token, id: controllerId } = r.json());
    expect(r.json()).toMatchObject({ channels: 16, maxFillSeconds: 180, drainMinutes: 40 });
    expect(r.json().tokenHash).toBeUndefined();
    expect((await call('GET', '/irrigation')).json().controllers[0].tokenHash).toBeUndefined();
  });

  it('branche les niveaux, refuse une sortie prise ou hors carte', async () => {
    levels = (await call('POST', '/shelf-levels', { room: 'CF2', rack: 'E1', levels: 3, capacity: 4 })).json();
    expect((await call('PATCH', `/irrigation/levels/${levels[0]!.id}`, { controllerId, channel: 1 }, grower)).statusCode).toBe(200);
    expect((await call('PATCH', `/irrigation/levels/${levels[1]!.id}`, { controllerId, channel: 1 })).json()).toMatchObject({ error: 'channel_taken' });
    expect((await call('PATCH', `/irrigation/levels/${levels[1]!.id}`, { controllerId, channel: 17 })).json()).toMatchObject({ error: 'channel_out_of_range' });
    expect((await call('PATCH', `/irrigation/levels/${levels[1]!.id}`, { controllerId, channel: 2 })).statusCode).toBe(200);
  });

  it('un autre producteur ne voit ni ne branche rien', async () => {
    expect((await call('GET', '/irrigation', undefined, other)).json()).toMatchObject({ controllers: [], levels: [] });
    expect((await call('PATCH', `/irrigation/levels/${levels[2]!.id}`, { controllerId, channel: 3 }, other)).statusCode).toBe(404);
  });
});

describe('programme de la carte', () => {
  it('refuse un jeton faux', async () => {
    expect((await board('GET', '/irrigation/program', `${tenantId}.${controllerId}.faux`)).statusCode).toBe(401);
    expect((await board('GET', '/irrigation/program', 'nimporte')).statusCode).toBe(401);
  });

  it('niveau vide : pas d’arrosage ; plateaux en lumière : selon le profil de la variété', async () => {
    const empty = (await board('GET', '/irrigation/program', token)).json();
    expect(empty.channels.map((c: { channel: number; waterings: unknown[] }) => [c.channel, c.waterings.length])).toEqual([[1, 0], [2, 0]]);

    const v = (
      await call('POST', '/varieties', {
        name: 'Pois', code: 'POI', seedGramsPerTray: 200, soakHours: 0, blackoutDays: 3, weightDays: 0, lightDays: 5,
        expectedYieldGramsPerTray: 400, shelfLifeDays: 7, reservePercent: 10, waterPerDay: 2, waterHoldMinutes: 8, waterStopHours: 12,
      })
    ).json();
    expect(v).toMatchObject({ waterPerDay: 2, waterHoldMinutes: 8 });
    const s = (await call('POST', '/sowings', { varietyId: v.id, harvestDate: addDays(today, 5), trayCount: 2 })).json();
    for (const t of s.trays) {
      await call('POST', '/trays/scan', { code: t.code, step: 'sow' });
      await call('POST', '/trays/scan', { code: t.code, step: 'light', levelCode: levels[0]!.code });
    }
    const p = (await board('GET', '/irrigation/program', token)).json();
    const ch1 = p.channels.find((c: { channel: number }) => c.channel === 1);
    expect(ch1.level).toBe('CF2 · E1 · niveau 1');
    expect(ch1.waterings.length).toBeGreaterThanOrEqual(2);
    expect(ch1.waterings.every((w: { holdSeconds: number }) => w.holdSeconds === 480)).toBe(true);
    expect(p.settings).toEqual({ maxFillSeconds: 180, drainMinutes: 40 });

    // Version inchangée : réponse courte.
    expect((await board('GET', `/irrigation/program?version=${p.version}`, token)).json()).toMatchObject({ unchanged: true });

    // Niveau en nettoyage : plus d'arrosage, la version change.
    await call('PATCH', `/irrigation/levels/${levels[0]!.id}`, { enabled: false });
    const off = (await board('GET', `/irrigation/program?version=${p.version}`, token)).json();
    expect(off.unchanged).toBeUndefined();
    expect(off.channels.map((c: { channel: number }) => c.channel)).toEqual([2]);
    await call('PATCH', `/irrigation/levels/${levels[0]!.id}`, { enabled: true });
  });

  it('arrosage manuel : commande transmise, puis close par l’événement', async () => {
    expect((await call('POST', `/irrigation/levels/${levels[2]!.id}/water`, {}, grower)).json()).toMatchObject({ error: 'level_not_wired' });
    const cmd = (await call('POST', `/irrigation/levels/${levels[0]!.id}/water`, { holdMinutes: 3 }, grower)).json();
    const p = (await board('GET', '/irrigation/program', token)).json();
    expect(p.commands).toEqual([{ id: cmd.id, channel: 1, holdSeconds: 180 }]);
    const at = new Date().toISOString();
    const r = await board('POST', '/irrigation/events', token, { events: [{ ref: 'm1', channel: 1, startedAt: at, fullAt: at, endedAt: at, liters: 6.5, result: 'ok', commandId: cmd.id }] });
    expect(r.json()).toEqual({ stored: 1 });
    expect((await board('GET', '/irrigation/program', token)).json().commands).toEqual([]);
  });
});

describe('événements et alertes', () => {
  it('journalise, ignore les renvois, alerte par SMS une fois', async () => {
    sent.length = 0;
    const at = new Date().toISOString();
    const events = [
      { ref: 'e1', channel: 1, startedAt: at, fullAt: at, endedAt: at, drainedAt: at, liters: 7, result: 'ok' },
      { ref: 'e2', channel: 2, startedAt: at, result: 'no_water' },
    ];
    expect((await board('POST', '/irrigation/events', token, { events })).json()).toEqual({ stored: 2 });
    expect((await board('POST', '/irrigation/events', token, { events })).json()).toEqual({ stored: 0 });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: '+41791234567' });
    expect(sent[0]!.text).toContain("CF2 · E1 · niveau 2 : l'eau n'est pas montée");

    const state = (await call('GET', '/irrigation', undefined, grower)).json();
    expect(state.alerts).toHaveLength(1);
    expect(state.alerts[0]).toMatchObject({ result: 'no_water', level: 'CF2 · E1 · niveau 2' });
    const l1 = state.levels.find((l: { id: string }) => l.id === levels[0]!.id);
    expect(l1.last).toMatchObject({ result: 'ok' });
    expect(l1.next).not.toBeNull();

    expect((await call('POST', `/irrigation/events/${state.alerts[0].id}/ack`, { correctiveAction: 'Filtre nettoyé' }, grower)).statusCode).toBe(200);
    expect((await call('GET', '/irrigation')).json().alerts).toEqual([]);
    expect((await call('GET', '/irrigation/events')).json().length).toBe(3);
    const csv = (await call('GET', `/hygiene/register.csv?from=${addDays(today, -1)}&to=${addDays(today, 1)}`)).body;
    expect(csv).toContain('Alerte arrosage;CF2 · E1 · niveau 2;non;no_water');
    expect(csv).toContain('Filtre nettoyé');
  });

  it('refuse des événements invalides', async () => {
    expect((await board('POST', '/irrigation/events', token, { events: [{ ref: 'x', channel: 1, startedAt: 'hier', result: 'ok' }] })).statusCode).toBe(400);
  });

  it('carte muette 30 min : SMS « hors ligne » une fois, puis « de nouveau en ligne »', async () => {
    sent.length = 0;
    await owner.db.update(irrigationControllers).set({ lastSeenAt: new Date(Date.now() - 31 * 60_000) }).where(sql`id = ${controllerId}`);
    const first = await withTenant(appDb.db, tenantId, (tx) => checkSilentControllers(tx));
    expect(first).toHaveLength(1);
    expect(first[0]!.text).toContain('muette');
    expect(await withTenant(appDb.db, tenantId, (tx) => checkSilentControllers(tx))).toHaveLength(0);
    await board('GET', '/irrigation/program', token);
    expect(sent.map((s) => s.text).join()).toContain('de nouveau en ligne');
  });

  it('nouveau jeton : l’ancien ne marche plus', async () => {
    const fresh = (await call('POST', `/irrigation/controllers/${controllerId}/token`)).json().token;
    expect((await board('GET', '/irrigation/program', token)).statusCode).toBe(401);
    expect((await board('GET', '/irrigation/program', fresh)).statusCode).toBe(200);
  });

  it('modifier, retirer puis remettre une carte', async () => {
    const levelsOf = async () => (await call('GET', '/irrigation')).json().levels.filter((l: { controllerId: string | null }) => l.controllerId === controllerId);
    const wired = await levelsOf();
    expect(wired.length).toBeGreaterThan(0);
    const top = Math.max(...wired.map((l: { channel: number | null }) => l.channel ?? 0));
    const input = { name: 'CF2 bis', channels: 32, maxFillSeconds: 200, drainMinutes: 45, alertPhones: [] };
    expect((await call('PUT', `/irrigation/controllers/${controllerId}`, input, grower)).statusCode).toBe(403);
    expect((await call('PUT', `/irrigation/controllers/${controllerId}`, input)).json()).toMatchObject({ name: 'CF2 bis', drainMinutes: 45 });
    if (top > 1) {
      const low = await call('PUT', `/irrigation/controllers/${controllerId}`, { ...input, channels: top - 1 });
      expect(low.json()).toMatchObject({ error: 'channels_in_use', channel: top });
    }
    const fresh = (await call('POST', `/irrigation/controllers/${controllerId}/token`)).json().token;
    expect((await call('PUT', `/irrigation/controllers/${controllerId}`, { ...input, active: false })).statusCode).toBe(200);
    expect(await levelsOf()).toEqual([]);
    expect((await board('GET', '/irrigation/program', fresh)).statusCode).toBe(401);
    expect((await call('PATCH', `/irrigation/levels/${wired[0].id}`, { controllerId, channel: 1 })).json().error).toBe('controller_not_found');
    expect((await call('PUT', `/irrigation/controllers/${controllerId}`, { ...input, active: true })).statusCode).toBe(200);
    expect((await board('GET', '/irrigation/program', fresh)).statusCode).toBe(200);
  });
});
