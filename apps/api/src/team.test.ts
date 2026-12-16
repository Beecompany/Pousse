/** Équipe, mot de passe et limite des tentatives de connexion. */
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
type H = { cookie: string };
let h: H;
let ownerId: string;
const login = async (email: string, pwd = password, ip = '10.0.0.1') => {
  const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password: pwd }, remoteAddress: ip });
  const c = res.cookies.find((x) => x.name === 'pousse_session');
  return { status: res.statusCode, h: c ? { cookie: `pousse_session=${c.value}` } : null };
};
const call = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: unknown, hd: H = h) =>
  app.inject({ method, url: `/api${url}`, headers: hd, ...(payload ? { payload: payload as object } : {}) });

beforeAll(async () => {
  const [t] = await owner.db.insert(tenants).values({ name: 'Ferme Équipe', slug: `team-${run}`, country: 'CH', currency: 'CHF' }).returning();
  const [u] = await owner.db.insert(users).values({ email: `owner-${run}@test.local`, name: 'Dirigeant', passwordHash: await hashPassword(password) }).returning();
  ownerId = u!.id;
  await owner.db.insert(memberships).values({ userId: u!.id, tenantId: t!.id, role: 'owner' });
  h = (await login(`owner-${run}@test.local`)).h!;
});

afterAll(async () => {
  await owner.db.execute(sql`delete from tenants where slug like ${'%-' + run}`);
  await owner.db.execute(sql`delete from users where email like ${'%' + run + '%'}`);
  await app.close();
  await owner.close();
  await appDb.close();
});

describe('équipe', () => {
  let grower: string;
  it('le dirigeant ajoute un cultivateur, qui se connecte avec son rôle', async () => {
    const r = await call('POST', '/team', { name: 'Léa', email: `lea-${run}@test.local`, role: 'grower', password: 'cultive-2027!' });
    expect(r.statusCode).toBe(201);
    grower = r.json().userId;
    expect((await call('POST', '/team', { name: 'Léa', email: `LEA-${run}@test.local`, role: 'grower', password: 'cultive-2027!' })).json().error).toBe('already_member');
    const l = await login(`lea-${run}@test.local`, 'cultive-2027!');
    expect((await call('GET', '/auth/me', undefined, l.h!)).json().role).toBe('grower');
    expect((await call('GET', '/team', undefined, l.h!)).statusCode).toBe(403);
    expect((await call('GET', '/team')).json().map((m: { role: string }) => m.role).sort()).toEqual(['grower', 'owner']);
  });

  it('change le rôle, refuse de se modifier soi-même, retire un membre', async () => {
    expect((await call('PUT', `/team/${grower}`, { role: 'driver' })).statusCode).toBe(200);
    expect((await call('PUT', `/team/${ownerId}`, { role: 'driver' })).json().error).toBe('cannot_change_self');
    expect((await call('PUT', '/team/pas-un-uuid', { role: 'driver' })).statusCode).toBe(404);
    expect((await call('DELETE', `/team/${grower}`)).statusCode).toBe(200);
    expect((await login(`lea-${run}@test.local`, 'cultive-2027!')).status).toBe(403);
  });
});

describe('mot de passe et connexion', () => {
  it('changement de mot de passe : ancien exigé, autres sessions fermées', async () => {
    const other = (await login(`owner-${run}@test.local`)).h!;
    expect((await call('POST', '/auth/password', { current: 'faux', next: 'nouveau-mot-2027' })).json().error).toBe('wrong_password');
    expect((await call('POST', '/auth/password', { current: password, next: 'nouveau-mot-2027' })).statusCode).toBe(200);
    expect((await call('GET', '/auth/me', undefined, other)).statusCode).toBe(401);
    expect((await call('GET', '/auth/me')).statusCode).toBe(200);
    expect((await login(`owner-${run}@test.local`, 'nouveau-mot-2027')).status).toBe(200);
  });

  it('bloque après 10 échecs pour un même e-mail et une même adresse IP', async () => {
    const email = `owner-${run}@test.local`;
    for (let i = 0; i < 10; i++) expect((await login(email, 'mauvais-mot-de-passe', '10.9.9.9')).status).toBe(401);
    expect((await login(email, 'nouveau-mot-2027', '10.9.9.9')).status).toBe(429);
    // Une autre adresse n'est pas touchée.
    expect((await login(email, 'nouveau-mot-2027', '10.9.9.8')).status).toBe(200);
  });
});
