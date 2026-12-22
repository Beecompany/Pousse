import { buildApp } from './app';
import { createDb, withTenant } from './db/client';
import { tenants } from './db/schema';
import { runSync } from './lib/crm';
import { checkSilentControllers } from './lib/irrigation';
import { checkSilentSensors } from './lib/sensors';
import { sendAll } from './routes/irrigation';

const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL manquant');
const { db } = createDb(url);
const production = process.env.NODE_ENV === 'production';
const app = await buildApp({ db, logger: true, secureCookies: production, trustProxy: production });
await app.listen({ port: Number(process.env.PORT ?? 3001), host: '0.0.0.0' });

// Toutes les 5 minutes : capteurs et cartes d'arrosage muets depuis 30 min → alerte « hors ligne ».
setInterval(async () => {
  try {
    for (const t of await db.select({ id: tenants.id }).from(tenants)) {
      await withTenant(db, t.id, (tx) => checkSilentSensors(tx, app.sms, new Date().toISOString()));
      // Cartes d'arrosage muettes : SMS envoyés après la transaction.
      await sendAll(app.sms, await withTenant(db, t.id, (tx) => checkSilentControllers(tx)));
    }
  } catch (e) {
    app.log.error(e, 'contrôle des capteurs');
  }
}, 5 * 60_000).unref();

// Chaque nuit vers 2 h : synchronisation HubSpot / Brevo des producteurs configurés.
let lastSyncDay = '';
setInterval(async () => {
  const now = new Date();
  const day = now.toISOString().slice(0, 10);
  if (now.getUTCHours() !== 1 || day === lastSyncDay) return;
  lastSyncDay = day;
  for (const t of await db.select({ id: tenants.id, hubspot: tenants.hubspotTokenEnc, brevo: tenants.brevoKeyEnc }).from(tenants)) {
    if (!t.hubspot && !t.brevo) continue;
    await withTenant(db, t.id, (tx) => runSync(tx)).catch((e) => app.log.error(e, 'synchronisation CRM'));
  }
}, 10 * 60_000).unref();
