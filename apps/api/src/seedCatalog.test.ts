/** Catalogue de semences : import, création de variétés, coûts, isolation. Nécessite PostgreSQL migré. */
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq, sql } from 'drizzle-orm';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildApp } from './app';
import { createDb, withTenant } from './db/client';
import { memberships, stockItems, tenants, users, varieties } from './db/schema';
import { hashPassword } from './lib/auth';

const owner = createDb(process.env.DATABASE_OWNER_URL!);
const appDb = createDb(process.env.DATABASE_URL!);
const app = await buildApp({ db: appDb.db });
const run = randomUUID().slice(0, 8);
const password = 'motdepasse-test';

async function tenantWithUser(label: string, currency: 'CHF' | 'EUR', role: 'grower' | 'packer' = 'grower') {
  const [t] = await owner.db
    .insert(tenants)
    .values({ name: label, slug: `${label}-${run}`, country: currency === 'EUR' ? 'FR' : 'CH', currency })
    .returning();
  const email = `${label}-${run}@test.local`;
  const [u] = await owner.db.insert(users).values({ email, name: label, passwordHash: await hashPassword(password) }).returning();
  await owner.db.insert(memberships).values({ userId: u!.id, tenantId: t!.id, role });
  const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password } });
  return { id: t!.id, headers: { cookie: `pousse_session=${res.cookies.find((c) => c.name === 'pousse_session')!.value}` } };
}
type Farm = Awaited<ReturnType<typeof tenantWithUser>>;
let ch: Farm;
let fr: Farm;
let packer: Farm;

const call = (farm: Farm, method: 'GET' | 'POST' | 'PUT', url: string, payload?: object) =>
  app.inject({ method, url: `/api${url}`, headers: farm.headers, payload });
interface Entry { id: string; name: string; reference: string | null; priority: boolean; varietyId: string | null; photoVersion: string | null; proposal: { missing: string[] } }
const catalog = async (farm: Farm): Promise<Entry[]> => (await call(farm, 'GET', '/seed-catalog')).json();
const byName = async (farm: Farm, name: string) => (await catalog(farm)).find((e) => e.name === name)!;
const seedUnitCost = (farm: Farm, varietyId: string) =>
  withTenant(appDb.db, farm.id, async (tx) => (await tx.select().from(stockItems).where(eq(stockItems.varietyId, varietyId)))[0]!.unitCost);

beforeAll(async () => {
  ch = await tenantWithUser('graines-ch', 'CHF');
  fr = await tenantWithUser('graines-fr', 'EUR');
  packer = await tenantWithUser('graines-prep', 'CHF', 'packer');
});
afterAll(async () => {
  await owner.db.execute(sql`delete from tenants where slug like ${'%-' + run}`);
  await owner.db.execute(sql`delete from users where email like ${'%-' + run + '@test.local'}`);
  await app.close();
  await Promise.all([owner.close(), appDb.close()]);
});

describe('catalogue de semences', () => {
  it('charge les 99 références une seule fois, isolées par producteur', async () => {
    expect((await call(ch, 'POST', '/seed-catalog/import', {})).json()).toEqual({ imported: 99, corrected: [] });
    await call(ch, 'POST', '/seed-catalog/import', {});
    const rows = await catalog(ch);
    expect(rows).toHaveLength(99);
    expect(rows.filter((e) => e.priority)).toHaveLength(15);
    expect(await catalog(fr)).toEqual([]);
    expect((await call(packer, 'POST', '/seed-catalog/import', {})).statusCode).toBe(403);
  });

  it('crée une variété avec ses durées, son coût en CHF et ses estimations signalées', async () => {
    const sun = await byName(ch, 'Tournesol');
    const res = (await call(ch, 'POST', '/seed-catalog/varieties', { exchangeRate: 0.9, entries: [{ id: sun.id }] })).json();
    // 150 g à 6,50 €/kg × 0,9.
    expect(res).toMatchObject({ created: [{ name: 'Tournesol', seedCostPerTray: 0.88 }], incomplete: [], conflicts: [] });
    const v = (await call(ch, 'GET', '/varieties')).json().find((x: { name: string }) => x.name === 'Tournesol');
    expect(v).toMatchObject({ code: 'TOU', coldDays: 3, soakHours: 11, blackoutDays: 5, lightDays: 8, seedGramsPerTray: 150, seedCatalogId: sun.id });
    expect(v.estimatedFields.sort()).toEqual(['expectedYieldGramsPerTray', 'seedGramsPerTray', 'shelfLifeDays']);
    expect(await seedUnitCost(ch, v.id)).toBeCloseTo(0.00585, 5);
    expect((await byName(ch, 'Tournesol')).varietyId).toBe(v.id);

    const again = (await call(ch, 'POST', '/seed-catalog/varieties', { exchangeRate: 0.9, entries: [{ id: sun.id }] })).json();
    expect(again.conflicts).toEqual([{ id: sun.id, name: 'Tournesol' }]);

    // Un rendement mesuré remplace l'estimation.
    const { id, tenantId: _t, createdAt: _c, seedCatalogId: _s, estimatedFields: _e, ...input } = v;
    const saved = (await call(ch, 'PUT', `/varieties/${id}`, { ...input, expectedYieldGramsPerTray: 380 })).json();
    expect(saved.estimatedFields.sort()).toEqual(['seedGramsPerTray', 'shelfLifeDays']);
  });

  it('remplace une obscurité encore estimée par celle de la fiche, jamais une valeur saisie', async () => {
    const entries = [{ id: (await byName(ch, 'Coriandre split')).id }, { id: (await byName(ch, 'Coriandre grosse graine')).id }];
    const { created } = (await call(ch, 'POST', '/seed-catalog/varieties', { exchangeRate: 0.9, entries })).json();
    expect(created).toHaveLength(2);
    // État d'avant la correction de la fiche : 7 j estimés ; la 2e variété a une lumière saisie à la main.
    await withTenant(appDb.db, ch.id, async (tx) => {
      const old = { blackoutDays: 7, lightDays: 20 };
      await tx.update(varieties).set({ ...old, estimatedFields: ['blackoutDays', 'lightDays', 'shelfLifeDays'] }).where(eq(varieties.name, 'Coriandre split'));
      await tx.update(varieties).set({ ...old, lightDays: 18, estimatedFields: ['blackoutDays'] }).where(eq(varieties.name, 'Coriandre grosse graine'));
    });
    expect((await call(ch, 'POST', '/seed-catalog/import', {})).json().corrected).toEqual(['Coriandre split']);
    const list = (await call(ch, 'GET', '/varieties')).json() as Array<{ name: string }>;
    expect(list.find((v) => v.name === 'Coriandre split')).toMatchObject({ coldDays: 2, blackoutDays: 15, lightDays: 12, estimatedFields: ['shelfLifeDays'] });
    expect(list.find((v) => v.name === 'Coriandre grosse graine')).toMatchObject({ blackoutDays: 7, lightDays: 18 });
    expect((await call(ch, 'POST', '/seed-catalog/import', {})).json().corrected).toEqual([]);
  });

  it('refuse une fiche incomplète, puis accepte les valeurs saisies', async () => {
    const dill = await byName(ch, 'Aneth');
    const first = (await call(ch, 'POST', '/seed-catalog/varieties', { exchangeRate: 0.9, entries: [{ id: dill.id }] })).json();
    expect(first.created).toEqual([]);
    expect(first.incomplete).toEqual([{ id: dill.id, name: 'Aneth', missing: ['seedGramsPerTray', 'expectedYieldGramsPerTray'] }]);
    const values = { seedGramsPerTray: 12, expectedYieldGramsPerTray: 150 };
    const second = (await call(ch, 'POST', '/seed-catalog/varieties', { exchangeRate: 0.9, entries: [{ id: dill.id, values }] })).json();
    expect(second.created).toHaveLength(1);
    const v = (await call(ch, 'GET', '/varieties')).json().find((x: { name: string }) => x.name === 'Aneth');
    expect(v.estimatedFields).toEqual(['shelfLifeDays']);
  });

  it('ne convertit pas pour une ferme en euros', async () => {
    await call(fr, 'POST', '/seed-catalog/import', {});
    const pea = await byName(fr, 'Pois vert Affila');
    await call(fr, 'POST', '/seed-catalog/varieties', { exchangeRate: 0.9, entries: [{ id: pea.id }] });
    const { varietyId } = await byName(fr, 'Pois vert Affila');
    expect(await seedUnitCost(fr, varietyId!)).toBeCloseTo(0.0055, 5);
    // Une référence d'un autre producteur est introuvable.
    const foreign = await byName(ch, 'Aneth');
    expect((await call(fr, 'POST', '/seed-catalog/varieties', { exchangeRate: 1, entries: [{ id: foreign.id }] })).statusCode).toBe(404);
  });

  it('réduit et garde la photo du fournisseur, sans jamais montrer celle d’un autre producteur', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'photos-test-'));
    process.env.PHOTO_CACHE_DIR = dir;
    const original = await sharp({ create: { width: 1400, height: 1400, channels: 3, background: '#fff' } })
      .composite([{ input: { create: { width: 700, height: 400, channels: 3, background: '#3a7d1e' } } }])
      .png()
      .toBuffer();
    const site = vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new Error('site injoignable'));
    site.mockImplementation(async () => new Response(new Uint8Array(original), { headers: { 'content-type': 'image/png' } }));
    try {
      const pea = await byName(ch, 'Pois vert Affila');
      const url = `/seed-catalog/${pea.id}/photo`;
      expect((await call(ch, 'GET', url)).statusCode).toBe(502);
      const [first] = await Promise.all([call(ch, 'GET', url), call(ch, 'GET', url)]);
      expect(first.statusCode).toBe(200);
      expect(first.headers['content-type']).toBe('image/webp');
      expect(first.headers['cache-control']).toContain('private');
      const meta = await sharp(first.rawPayload).metadata();
      expect([meta.width, meta.height]).toEqual([216, 216]);
      await call(ch, 'GET', url);
      // Un échec, puis un seul téléchargement pour trois lectures.
      expect(site).toHaveBeenCalledTimes(2);

      expect((await call(fr, 'GET', url)).statusCode).toBe(404);
      expect((await call(ch, 'GET', '/seed-catalog/abc/photo')).statusCode).toBe(404);
      // Le fournisseur ne montre que la graine : aucune photo proposée.
      const anise = await byName(ch, 'Anis');
      expect(anise.photoVersion).toBeNull();
      expect((await call(ch, 'GET', `/seed-catalog/${anise.id}/photo`)).statusCode).toBe(404);
      const rows = await catalog(ch);
      expect(rows.filter((e) => e.photoVersion)).toHaveLength(82);
      expect(rows.filter((e) => e.priority && !e.photoVersion)).toEqual([]);
    } finally {
      site.mockRestore();
      delete process.env.PHOTO_CACHE_DIR;
      await rm(dir, { recursive: true });
    }
  });
});
