/**
 * Crée un producteur et son compte dirigeant (installation, nouveau client du SaaS).
 *   FARM_NAME="Micropousses Charmey" FARM_COUNTRY=CH OWNER_EMAIL=... OWNER_NAME=... \
 *   node --import tsx src/db/create-farm.ts
 * Sans OWNER_PASSWORD, un mot de passe est généré et affiché une seule fois.
 */
import { randomBytes } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { hashPassword } from '../lib/auth';
import { createDb } from './client';
import { memberships, tenants, users } from './schema';

const env = (k: string, required = true) => {
  const v = process.env[k]?.trim();
  if (required && !v) throw new Error(`${k} manquant`);
  return v ?? '';
};
const url = env('DATABASE_OWNER_URL');
const name = env('FARM_NAME');
const country = (env('FARM_COUNTRY', false) || 'CH').toUpperCase();
if (country !== 'CH' && country !== 'FR') throw new Error('FARM_COUNTRY doit valoir CH ou FR');
const slug =
  env('FARM_SLUG', false) ||
  name
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
const email = env('OWNER_EMAIL').toLowerCase();
const ownerName = env('OWNER_NAME', false) || email.split('@')[0]!;
const generated = !process.env.OWNER_PASSWORD;
const password = process.env.OWNER_PASSWORD || randomBytes(12).toString('base64url');
if (password.length < 10) throw new Error('OWNER_PASSWORD : 10 caractères au moins');

const { db, close } = createDb(url);
try {
  const [taken] = await db.select({ id: tenants.id }).from(tenants).where(eq(tenants.slug, slug));
  if (taken) throw new Error(`Le producteur « ${slug} » existe déjà`);
  const result = await db.transaction(async (tx) => {
    const [tenant] = await tx
      .insert(tenants)
      .values({ name, slug, country, currency: country === 'FR' ? 'EUR' : 'CHF', legalName: name })
      .returning();
    const [existing] = await tx.select().from(users).where(eq(sql`lower(${users.email})`, email));
    const user = existing ?? (await tx.insert(users).values({ email, name: ownerName, passwordHash: await hashPassword(password) }).returning())[0]!;
    await tx.insert(memberships).values({ userId: user.id, tenantId: tenant!.id, role: 'owner' });
    return { tenant: tenant!, existing: Boolean(existing) };
  });
  console.log(`Producteur créé : ${result.tenant.name} (${slug}, ${country}, ${result.tenant.currency})`);
  if (result.existing) console.log(`Compte existant ${email} : il garde son mot de passe.`);
  else console.log(`Dirigeant : ${email}${generated ? `\nMot de passe initial (à changer dans « Mon compte ») : ${password}` : ''}`);
} finally {
  await close();
}
