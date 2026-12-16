import { buildApp } from './app';
import { createDb, withTenant } from './db/client';
import { tenants } from './db/schema';
import { checkSilentSensors } from './lib/sensors';

const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL manquant');
const { db } = createDb(url);
const app = await buildApp({ db, logger: true, secureCookies: process.env.NODE_ENV === 'production' });
await app.listen({ port: Number(process.env.PORT ?? 3001), host: '0.0.0.0' });

// Toutes les 5 minutes : capteurs muets depuis 30 min → alerte « hors ligne ».
setInterval(async () => {
  try {
    for (const t of await db.select({ id: tenants.id }).from(tenants)) {
      await withTenant(db, t.id, (tx) => checkSilentSensors(tx, app.sms, new Date().toISOString()));
    }
  } catch (e) {
    app.log.error(e, 'contrôle des capteurs');
  }
}, 5 * 60_000).unref();
