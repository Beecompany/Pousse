/**
 * Tests d'intégration : nécessitent PostgreSQL migré (pnpm db:migrate).
 * Vérifient la connexion, les rôles et surtout l'étanchéité entre producteurs.
 */
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app';
import { createDb } from './db/client';
import { memberships, tenants, users } from './db/schema';
import { hashPassword } from './lib/auth';

const owner = createDb(process.env.DATABASE_OWNER_URL!);
const appDb = createDb(process.env.DATABASE_URL!);
const app = await buildApp({ db: appDb.db });
const run = randomUUID().slice(0, 8);
const password = 'motdepasse-test';

async function makeTenant(label: string, role: 'owner' | 'packer' = 'owner') {
  const [t] = await owner.db
    .insert(tenants)
    .values({ name: `Ferme ${label}`, slug: `${label}-${run}`, country: 'CH', currency: 'CHF' })
    .returning();
  const email = `${label}-${run}@test.local`;
  const [u] = await owner.db
    .insert(users)
    .values({ email, name: label, passwordHash: await hashPassword(password) })
    .returning();
  await owner.db.insert(memberships).values({ userId: u!.id, tenantId: t!.id, role });
  return { tenantId: t!.id, email };
}

async function login(email: string) {
  const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password } });
  expect(res.statusCode).toBe(200);
  const cookie = res.cookies.find((c) => c.name === 'pousse_session')!;
  return { cookie: `pousse_session=${cookie.value}` };
}

const radis = {
  name: 'Radis',
  code: 'RAD',
  seedGramsPerTray: 30,
  soakHours: 0,
  blackoutDays: 3,
  weightDays: 0,
  lightDays: 5,
  expectedYieldGramsPerTray: 350,
  shelfLifeDays: 7,
  reservePercent: 10,
};

let a: Awaited<ReturnType<typeof makeTenant>>;
let b: Awaited<ReturnType<typeof makeTenant>>;
let packer: Awaited<ReturnType<typeof makeTenant>>;

beforeAll(async () => {
  a = await makeTenant('a');
  b = await makeTenant('b');
  packer = await makeTenant('p', 'packer');
});

afterAll(async () => {
  await owner.db.execute(sql`delete from tenants where slug like ${'%-' + run}`);
  await owner.db.execute(sql`delete from users where email like ${'%-' + run + '@test.local'}`);
  await app.close();
  await owner.close();
  await appDb.close();
});

describe('authentification', () => {
  it('refuse un mauvais mot de passe', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: a.email, password: 'mauvais-mdp' } });
    expect(res.statusCode).toBe(401);
  });
  it('refuse les routes protégées sans session', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/varieties' });
    expect(res.statusCode).toBe(401);
  });
  it('renvoie le profil et le producteur', async () => {
    const headers = await login(a.email);
    const res = await app.inject({ method: 'GET', url: '/api/auth/me', headers });
    expect(res.json()).toMatchObject({ email: a.email, tenantId: a.tenantId, role: 'owner' });
  });
  it('la déconnexion invalide la session', async () => {
    const headers = await login(a.email);
    await app.inject({ method: 'POST', url: '/api/auth/logout', headers });
    const res = await app.inject({ method: 'GET', url: '/api/auth/me', headers });
    expect(res.statusCode).toBe(401);
  });
});

describe('isolation entre producteurs', () => {
  it('un producteur ne voit ni ne modifie les variétés d’un autre', async () => {
    const ha = await login(a.email);
    const hb = await login(b.email);
    const created = await app.inject({ method: 'POST', url: '/api/varieties', headers: ha, payload: radis });
    expect(created.statusCode).toBe(201);
    const id = created.json().id;

    const listB = await app.inject({ method: 'GET', url: '/api/varieties', headers: hb });
    expect(listB.json()).toEqual([]);

    const putB = await app.inject({ method: 'PUT', url: `/api/varieties/${id}`, headers: hb, payload: { ...radis, name: 'Piraté' } });
    expect(putB.statusCode).toBe(404);

    const listA = await app.inject({ method: 'GET', url: '/api/varieties', headers: ha });
    expect(listA.json().map((v: { name: string }) => v.name)).toEqual(['Radis']);
  });

  it('sans producteur défini, la base ne renvoie aucune ligne', async () => {
    const rows = await appDb.db.execute(sql`select count(*)::int as n from varieties`);
    expect(rows[0]).toEqual({ n: 0 });
  });

  it('la base refuse d’écrire pour un autre producteur', async () => {
    await expect(
      appDb.db.transaction(async (tx) => {
        await tx.execute(sql`select set_config('app.tenant_id', ${a.tenantId}, true)`);
        await tx.execute(sql`insert into varieties (tenant_id, name, code, seed_grams_per_tray, blackout_days, light_days, expected_yield_grams_per_tray, shelf_life_days)
          values (${b.tenantId}, 'Intrus', 'INT', 1, 1, 1, 1, 1)`);
      }),
    ).rejects.toThrow();
  });
});

describe('rôles', () => {
  it('un conditionneur lit le catalogue mais ne le modifie pas', async () => {
    const h = await login(packer.email);
    expect((await app.inject({ method: 'GET', url: '/api/varieties', headers: h })).statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url: '/api/varieties', headers: h, payload: radis })).statusCode).toBe(403);
  });
  it('valide les données saisies et refuse les doublons', async () => {
    const h = await login(a.email);
    const bad = await app.inject({ method: 'POST', url: '/api/varieties', headers: h, payload: { ...radis, lightDays: -1 } });
    expect(bad.statusCode).toBe(400);
    const dup = await app.inject({ method: 'POST', url: '/api/varieties', headers: h, payload: { ...radis, name: 'radis', code: 'RAD2' } });
    expect(dup.statusCode).toBe(409);
  });
});
