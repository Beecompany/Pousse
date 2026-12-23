/** Tests d'intégration du cycle des plateaux. Nécessitent PostgreSQL migré. */
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app';
import { createDb } from './db/client';
import { memberships, tenants, users } from './db/schema';
import { hashPassword } from './lib/auth';
import { todayIso } from './lib/dates';
import { scanTime } from './routes/production';
import { addDays } from '@pousse/shared';

const owner = createDb(process.env.DATABASE_OWNER_URL!);
const appDb = createDb(process.env.DATABASE_URL!);
const app = await buildApp({ db: appDb.db });
const run = randomUUID().slice(0, 8);
const password = 'motdepasse-test';
let headers: { cookie: string };
let otherHeaders: { cookie: string };

async function tenantWithUser(label: string) {
  const [t] = await owner.db.insert(tenants).values({ name: label, slug: `${label}-${run}`, country: 'CH', currency: 'CHF' }).returning();
  const email = `${label}-${run}@test.local`;
  const [u] = await owner.db.insert(users).values({ email, name: label, passwordHash: await hashPassword(password) }).returning();
  await owner.db.insert(memberships).values({ userId: u!.id, tenantId: t!.id, role: 'grower' });
  const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password } });
  return { cookie: `pousse_session=${res.cookies.find((c) => c.name === 'pousse_session')!.value}` };
}

const post = (url: string, payload: unknown, h = headers) => app.inject({ method: 'POST', url: `/api${url}`, headers: h, payload: payload as object });
const get = (url: string, h = headers) => app.inject({ method: 'GET', url: `/api${url}`, headers: h });

let pois: string; // avec trempage
let radis: string; // sans trempage

beforeAll(async () => {
  headers = await tenantWithUser('prod');
  otherHeaders = await tenantWithUser('autre');
  const base = { seedGramsPerTray: 30, blackoutDays: 3, weightDays: 0, lightDays: 5, expectedYieldGramsPerTray: 350, shelfLifeDays: 7, reservePercent: 10, active: true };
  pois = (await post('/varieties', { ...base, name: 'Pois', code: 'POI', soakHours: 10 })).json().id;
  radis = (await post('/varieties', { ...base, name: 'Radis', code: 'RAD', soakHours: 0 })).json().id;
});

afterAll(async () => {
  await owner.db.execute(sql`delete from tenants where slug like ${'%-' + run}`);
  await owner.db.execute(sql`delete from users where email like ${'%-' + run + '@test.local'}`);
  await app.close();
  await owner.close();
  await appDb.close();
});

describe('semis et plateaux', () => {
  it('crée un semis avec ses dates et un code par plateau', async () => {
    const res = await post('/sowings', { varietyId: pois, harvestDate: '2027-03-10', trayCount: 3 });
    expect(res.statusCode).toBe(201);
    const s = res.json();
    expect(s).toMatchObject({ soakDate: '2027-03-01', sowDate: '2027-03-02', lightDate: '2027-03-05', trayCount: 3 });
    expect(s.trays).toHaveLength(3);
    expect(new Set(s.trays.map((t: { code: string }) => t.code)).size).toBe(3);
  });

  it('imprime les étiquettes en PDF', async () => {
    const s = (await post('/sowings', { varietyId: radis, harvestDate: '2027-03-10', trayCount: 2 })).json();
    const res = await get(`/sowings/${s.id}/labels.pdf`);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');
    expect((await get(`/sowings/${s.id}/labels.pdf`, otherHeaders)).statusCode).toBe(404);
  });

  it('suit un plateau scanné étape par étape', async () => {
    const s = (await post('/sowings', { varietyId: pois, harvestDate: '2027-04-10', trayCount: 1 })).json();
    const code = s.trays[0].code;
    expect((await post('/trays/scan', { code, step: 'sow' })).json()).toMatchObject({ error: 'needs_soak' });
    expect((await post('/trays/scan', { code, step: 'soak' })).statusCode).toBe(200);
    expect((await post('/trays/scan', { code, step: 'sow' })).statusCode).toBe(200);
    expect((await post('/trays/scan', { code, step: 'harvest' })).json()).toMatchObject({ error: 'too_early' });
    expect((await post('/trays/scan', { code, step: 'light' })).statusCode).toBe(200);
    const h = await post('/trays/scan', { code: code.toLowerCase(), step: 'harvest', weightGrams: 420 });
    expect(h.json().harvestLot).toBe(`POI-${todayIso().slice(2).replaceAll('-', '')}`);
    expect((await post('/trays/scan', { code, step: 'harvest' })).json()).toMatchObject({ error: 'closed' });
  });

  it('un autre producteur ne peut pas scanner mes plateaux', async () => {
    const s = (await post('/sowings', { varietyId: radis, harvestDate: '2027-04-10', trayCount: 1 })).json();
    expect((await post('/trays/scan', { code: s.trays[0].code, step: 'sow' }, otherHeaders)).statusCode).toBe(404);
  });

  it('déclare une perte avec sa cause', async () => {
    const s = (await post('/sowings', { varietyId: radis, harvestDate: '2027-04-10', trayCount: 1 })).json();
    expect((await post('/trays/loss', { code: s.trays[0].code, cause: 'mold' })).statusCode).toBe(200);
    expect((await post('/trays/scan', { code: s.trays[0].code, step: 'sow' })).json()).toMatchObject({ error: 'closed' });
  });
});

describe('froid avant semis', () => {
  it('ouvre la chaîne : date, tâche du jour, scan et annulation', async () => {
    const today = todayIso();
    const v = { name: 'Coriandre', code: 'COR', seedGramsPerTray: 30, coldDays: 2, soakHours: 7, blackoutDays: 7, weightDays: 0, lightDays: 20, expectedYieldGramsPerTray: 170, shelfLifeDays: 7, reservePercent: 10, active: true };
    const created = (await post('/varieties', v)).json();
    // Un ancien client qui n'envoie pas le froid ne l'efface pas.
    const { coldDays: _, ...old } = v;
    const saved = await app.inject({ method: 'PUT', url: `/api/varieties/${created.id}`, headers, payload: old });
    expect(saved.json().coldDays).toBe(2);

    const s = (await post('/sowings', { varietyId: created.id, harvestDate: addDays(today, 30), trayCount: 2 })).json();
    expect(s).toMatchObject({ coldDate: today, soakDate: addDays(today, 2), sowDate: addDays(today, 3), lightDate: addDays(today, 10) });
    const tasks = async () => ((await get(`/tasks?date=${today}`)).json().tasks as Array<{ sowingId: string; step: string; trays: number }>).filter((t) => t.sowingId === s.id);
    expect(await tasks()).toMatchObject([{ step: 'cold', trays: 2 }]);

    const [a, b] = s.trays.map((t: { code: string }) => t.code);
    expect((await post('/trays/scan', { code: a, step: 'cold' })).statusCode).toBe(200);
    expect(await tasks()).toMatchObject([{ step: 'cold', trays: 1 }]);
    expect((await post('/trays/undo', { code: a })).json()).toMatchObject({ undone: 'cold', status: 'planned' });
    expect((await post(`/sowings/${s.id}/complete`, { step: 'cold' })).json()).toMatchObject({ updated: 2 });
    expect(await tasks()).toEqual([]);
    expect((await post('/trays/scan', { code: b, step: 'sow' })).json()).toMatchObject({ error: 'needs_soak' });
    expect((await post(`/sowings/${s.id}/complete`, { step: 'soak' })).json()).toMatchObject({ updated: 2 });
  });
});

describe('scans hors ligne', () => {
  it('garde l’heure réelle du scan, bornée à 7 jours', async () => {
    const now = new Date('2027-03-10T12:00:00Z');
    expect(scanTime('2027-03-10T08:00:00+01:00', now).toISOString()).toBe('2027-03-10T07:00:00.000Z');
    expect(scanTime('2027-03-11T08:00:00Z', now)).toBe(now);
    expect(scanTime('2027-03-01T08:00:00Z', now)).toBe(now);
    expect(scanTime(undefined, now)).toBe(now);
  });

  it('enregistre l’étape à l’heure du scan', async () => {
    const s = (await post('/sowings', { varietyId: radis, harvestDate: '2027-04-10', trayCount: 1 })).json();
    const at = new Date(Date.now() - 3 * 3_600_000).toISOString();
    expect((await post('/trays/scan', { code: s.trays[0].code, step: 'sow', scannedAt: at })).statusCode).toBe(200);
    const rows = await owner.db.execute(sql`select e.at from tray_events e join trays t on t.id = e.tray_id where t.code = ${s.trays[0].code}`);
    expect(new Date(rows[0]!.at as string).toISOString()).toBe(at);
  });
});

describe('tâches du jour', () => {
  it('liste les étapes du jour et les retards, puis les retire une fois faites', async () => {
    const today = todayIso();
    // Radis sans trempage : semis aujourd'hui (récolte dans 8 jours).
    const a = (await post('/sowings', { varietyId: radis, harvestDate: addDays(today, 8), trayCount: 4 })).json();
    // Pois : trempage prévu hier, pas fait => en retard.
    const b = (await post('/sowings', { varietyId: pois, harvestDate: addDays(today, 8), trayCount: 2 })).json();
    expect(b.soakDate).toBe(addDays(today, -1));

    let tasks = (await get(`/tasks?date=${today}`)).json().tasks as Array<Record<string, unknown>>;
    expect(tasks).toContainEqual(expect.objectContaining({ sowingId: a.id, step: 'sow', trays: 4, overdue: false }));
    expect(tasks).toContainEqual(expect.objectContaining({ sowingId: b.id, step: 'soak', trays: 2, overdue: true }));
    expect(tasks.find((t) => t.sowingId === b.id && t.step === 'sow')).toMatchObject({ trays: 0 + 2 });

    // Un plateau perdu, puis validation groupée du semis.
    await post('/trays/loss', { code: a.trays[0].code, cause: 'damage' });
    const done = await post(`/sowings/${a.id}/complete`, { step: 'sow' });
    expect(done.json()).toMatchObject({ updated: 3 });

    tasks = (await get(`/tasks?date=${today}`)).json().tasks;
    expect(tasks.find((t) => t.sowingId === a.id)).toBeUndefined();
    expect((await get(`/tasks?date=${today}`, otherHeaders)).json().tasks).toEqual([]);
  });

  it('récolte groupée : poids réparti et lot du jour', async () => {
    const today = todayIso();
    const s = (await post('/sowings', { varietyId: radis, harvestDate: today, trayCount: 2 })).json();
    await post(`/sowings/${s.id}/complete`, { step: 'sow' });
    await post(`/sowings/${s.id}/complete`, { step: 'light' });
    const res = (await post(`/sowings/${s.id}/complete`, { step: 'harvest', totalWeightGrams: 700 })).json();
    expect(res).toMatchObject({ updated: 2, harvestLot: `RAD-${today.slice(2).replaceAll('-', '')}` });
    const rows = await owner.db.execute(sql`select harvest_weight_grams::float as w from trays where sowing_id = ${s.id}`);
    expect(rows.map((r) => r.w)).toEqual([350, 350]);
  });
});

describe('emplacement des plateaux (niveaux d’étagère)', () => {
  const patch = (url: string, payload: unknown) => app.inject({ method: 'PATCH', url: `/api${url}`, headers, payload: payload as object });

  it('crée une étagère et ses niveaux, refuse un doublon, imprime les étiquettes', async () => {
    const r = await post('/shelf-levels', { room: 'CF2', rack: 'E1', levels: 3, capacity: 2 });
    expect(r.statusCode).toBe(201);
    const levels = r.json();
    expect(levels.map((l: { name: string }) => l.name)).toEqual(['CF2 · E1 · niveau 1', 'CF2 · E1 · niveau 2', 'CF2 · E1 · niveau 3']);
    expect(levels[0].code).toMatch(/^N-/);
    expect((await post('/shelf-levels', { room: 'CF2', rack: 'E1', levels: 2, capacity: 4 })).json()).toMatchObject({ error: 'rack_exists' });
    const pdf = await get('/shelf-levels/labels.pdf?room=CF2&rack=E1');
    expect(pdf.headers['content-type']).toContain('application/pdf');
  });

  it('pose les plateaux au passage en lumière, signale le trop-plein, libère à la récolte', async () => {
    const [n1, n2] = (await get('/shelf-levels')).json().filter((l: { room: string; rack: string }) => l.room === 'CF2' && l.rack === 'E1');
    const s = (await post('/sowings', { varietyId: radis, harvestDate: '2027-05-10', trayCount: 3 })).json();
    const codes: string[] = s.trays.map((t: { code: string }) => t.code);
    for (const code of codes) expect((await post('/trays/scan', { code, step: 'sow' })).statusCode).toBe(200);

    const a = (await post('/trays/scan', { code: codes[0], step: 'light', levelCode: n1.code.toLowerCase() })).json();
    expect(a.level).toMatchObject({ name: 'CF2 · E1 · niveau 1', count: 1, capacity: 2, over: false });
    await post('/trays/scan', { code: codes[1], step: 'light', levelCode: n1.code });
    const c = (await post('/trays/scan', { code: codes[2], step: 'light', levelCode: n1.code })).json();
    expect(c.level).toMatchObject({ count: 3, over: true });

    // Déplacement d'un plateau sans changer d'étape.
    const m = await post('/trays/place', { code: codes[2], levelCode: n2.code });
    expect(m.json().level).toMatchObject({ name: 'CF2 · E1 · niveau 2', count: 1 });
    expect((await get(`/trays/${codes[2]}`)).json()).toMatchObject({ level: 'CF2 · E1 · niveau 2', status: 'light' });

    const list = (await get('/shelf-levels')).json();
    const l1 = list.find((l: { id: string }) => l.id === n1.id);
    expect(l1).toMatchObject({ count: 2, free: 0, over: false, nextHarvest: '2027-05-10' });
    expect(l1.trays.map((t: { code: string }) => t.code).sort()).toEqual([codes[0], codes[1]].sort());

    // Récolte : le niveau se libère, l'historique garde l'emplacement.
    expect((await post('/trays/scan', { code: codes[0], step: 'harvest', levelCode: n2.code })).statusCode).toBe(200);
    expect((await get(`/trays/${codes[0]}`)).json()).toMatchObject({ level: null, status: 'harvested' });
    const ev = await owner.db.execute(sql`select e.shelf_level_id from tray_events e join trays t on t.id = e.tray_id where t.code = ${codes[0]} and e.step = 'harvest'`);
    expect(ev[0]).toMatchObject({ shelf_level_id: n1.id });

    // Perte : libère aussi.
    await post('/trays/loss', { code: codes[1], cause: 'mold' });
    expect((await get('/shelf-levels')).json().find((l: { id: string }) => l.id === n1.id).count).toBe(0);
  });

  it('refuse un niveau inconnu, inactif ou d’un autre producteur, et un plateau non semé', async () => {
    const [n3] = (await get('/shelf-levels')).json().filter((l: { room: string; rack: string; level: number }) => l.room === 'CF2' && l.level === 3);
    const s = (await post('/sowings', { varietyId: radis, harvestDate: '2027-05-11', trayCount: 1 })).json();
    const code = s.trays[0].code;
    expect((await post('/trays/place', { code, levelCode: n3.code })).json()).toMatchObject({ error: 'not_sown' });
    await post('/trays/scan', { code, step: 'sow' });
    expect((await post('/trays/scan', { code, step: 'light', levelCode: 'N-2222222' })).json()).toMatchObject({ error: 'level_not_found' });
    // Le refus annule tout : l'étape n'a pas été enregistrée.
    expect((await get(`/trays/${code}`)).json().status).toBe('sown');
    expect((await post('/trays/place', { code, levelCode: n3.code }, otherHeaders)).statusCode).toBe(404);
    expect((await patch(`/shelf-levels/${n3.id}`, { active: false })).statusCode).toBe(200);
    expect((await post('/trays/place', { code, levelCode: n3.code })).json()).toMatchObject({ error: 'level_inactive' });
    expect((await get('/shelf-levels', otherHeaders)).json()).toEqual([]);
  });
});
