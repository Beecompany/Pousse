/** Données de démonstration : la ferme de Charmey, un compte dirigeant, quelques variétés. */
import { eq } from 'drizzle-orm';
import { hashPassword } from '../lib/auth';
import { createDb, withTenant } from './client';
import { memberships, sites, tenants, users, varieties } from './schema';

const url = process.env.DATABASE_OWNER_URL;
if (!url) throw new Error('DATABASE_OWNER_URL manquant');
const { db, close } = createDb(url);

const email = process.env.SEED_EMAIL ?? 'demo@pousse.local';
const password = process.env.SEED_PASSWORD ?? 'demo-pousse-2027';

const existing = await db.select().from(tenants).where(eq(tenants.slug, 'charmey'));
if (existing.length === 0) {
  const [tenant] = await db
    .insert(tenants)
    .values({
      name: 'Micropousses Charmey',
      slug: 'charmey',
      country: 'CH',
      currency: 'CHF',
      // Coordonnées fictives ; QR-IBAN d'exemple de SIX (à remplacer).
      legalName: 'Micropousses Charmey (démo)',
      address: 'Route de démonstration 1',
      postalCode: '1637',
      city: 'Charmey',
      iban: 'CH4431999123000889012',
    })
    .returning();
  const [user] = await db
    .insert(users)
    .values({ email, name: 'Dirigeant démo', passwordHash: await hashPassword(password) })
    .returning();
  await db.insert(memberships).values({ userId: user!.id, tenantId: tenant!.id, role: 'owner' });
  await withTenant(db, tenant!.id, async (tx) => {
    await tx.insert(sites).values({ name: 'Charmey', address: 'Charmey (Gruyère), FR' });
    // Valeurs indicatives, à remplacer par les paramètres de QSF.
    await tx.insert(varieties).values([
      { name: 'Radis rouge', code: 'RAD', seedGramsPerTray: 30, soakHours: 0, blackoutDays: 3, weightDays: 0, lightDays: 5, expectedYieldGramsPerTray: 350, shelfLifeDays: 7, reservePercent: 10 },
      { name: 'Pois', code: 'POI', seedGramsPerTray: 250, soakHours: 10, blackoutDays: 3, weightDays: 1, lightDays: 7, expectedYieldGramsPerTray: 450, shelfLifeDays: 7, reservePercent: 10 },
      { name: 'Tournesol', code: 'TOU', seedGramsPerTray: 120, soakHours: 8, blackoutDays: 3, weightDays: 1, lightDays: 5, expectedYieldGramsPerTray: 400, shelfLifeDays: 6, reservePercent: 10 },
    ]);
  });
  console.log(`Ferme de démo créée. Connexion : ${email} / ${password}`);
} else {
  console.log('Données de démo déjà présentes.');
}
await close();
