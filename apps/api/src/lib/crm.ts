/**
 * Synchronisation avec HubSpot (prospection) et Brevo (e-mailing), décision Q18.
 *
 * - Pousse → HubSpot : chaque client devient une entreprise (créée ou mise à
 *   jour), son e-mail un contact associé ; chaque commande livrée une affaire
 *   gagnée associée à l'entreprise.
 * - HubSpot → Pousse : les entreprises passées au stade « client » dans
 *   HubSpot sont importées comme clients (prospect converti).
 * - Pousse → Brevo : les clients avec e-mail sont ajoutés ou mis à jour dans
 *   une liste, avec ville, zone, date de dernière commande et CA sur 12 mois.
 */
import { addDays, round2 } from '@pousse/shared';
import { and, eq, gte, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import type { Tx } from '../db/client';
import { customers, orders, tenants } from '../db/schema';
import { todayIso } from './dates';
import { decryptSecret } from './secrets';

export type FetchFn = typeof fetch;

export interface SyncReport {
  at: string;
  hubspot?: { companies: number; contacts: number; deals: number; imported: number; errors: string[] };
  brevo?: { contacts: number; errors: string[] };
}

const HUBSPOT = 'https://api.hubapi.com';
const BREVO = 'https://api.brevo.com/v3';

class ApiFailure extends Error {}

async function call<T>(fetchFn: FetchFn, url: string, init: RequestInit): Promise<T> {
  const res = await fetchFn(url, { ...init, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new ApiFailure(`${init.method ?? 'GET'} ${new URL(url).pathname} → ${res.status} ${body.slice(0, 160)}`);
  }
  return (res.status === 204 ? {} : await res.json().catch(() => ({}))) as T;
}

type Customer = typeof customers.$inferSelect;

const companyProps = (c: Customer) => ({
  name: c.name,
  address: c.deliveryAddress || c.billingAddress,
  zip: c.postalCode,
  city: c.city,
  country: c.country === 'CH' ? 'Switzerland' : 'France',
  ...(c.phone ? { phone: c.phone } : {}),
  lifecyclestage: 'customer',
});

/** Chiffre d'affaires HT sur 12 mois et dernière livraison, par client. */
async function salesStats(tx: Tx) {
  const since = addDays(todayIso(), -365);
  const rows = await tx
    .select({
      customerId: orders.customerId,
      total: sql<number>`coalesce(sum(${orders.totalExclVat}), 0)::float`,
      last: sql<string | null>`max(${orders.deliveryDate})::text`,
    })
    .from(orders)
    .where(and(inArray(orders.status, ['delivered', 'invoiced']), gte(orders.deliveryDate, since)))
    .groupBy(orders.customerId);
  return new Map(rows.map((r) => [r.customerId, { total: round2(r.total), last: r.last }]));
}

export async function syncHubspot(tx: Tx, token: string, fetchFn: FetchFn) {
  const report = { companies: 0, contacts: 0, deals: 0, imported: 0, errors: [] as string[] };
  const h = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const list = await tx.select().from(customers).where(eq(customers.active, true));

  // 1. Entreprises et contacts.
  for (const c of list) {
    try {
      if (c.hubspotId) {
        await call(fetchFn, `${HUBSPOT}/crm/v3/objects/companies/${c.hubspotId}`, { method: 'PATCH', headers: h, body: JSON.stringify({ properties: companyProps(c) }) });
      } else {
        const r = await call<{ id: string }>(fetchFn, `${HUBSPOT}/crm/v3/objects/companies`, { method: 'POST', headers: h, body: JSON.stringify({ properties: companyProps(c) }) });
        await tx.update(customers).set({ hubspotId: r.id }).where(eq(customers.id, c.id));
        c.hubspotId = r.id;
      }
      report.companies++;
      if (c.email) {
        // Contact : cherché par e-mail, créé sinon, associé à l'entreprise.
        const found = await call<{ results: Array<{ id: string }> }>(fetchFn, `${HUBSPOT}/crm/v3/objects/contacts/search`, {
          method: 'POST',
          headers: h,
          body: JSON.stringify({ filterGroups: [{ filters: [{ propertyName: 'email', operator: 'EQ', value: c.email }] }], limit: 1 }),
        });
        if (!found.results.length) {
          await call(fetchFn, `${HUBSPOT}/crm/v3/objects/contacts`, {
            method: 'POST',
            headers: h,
            body: JSON.stringify({
              properties: { email: c.email, company: c.name, ...(c.phone ? { phone: c.phone } : {}), lifecyclestage: 'customer' },
              associations: [{ to: { id: c.hubspotId }, types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: 1 }] }],
            }),
          });
          report.contacts++;
        }
      }
    } catch (e) {
      report.errors.push(`${c.name} : ${(e as Error).message}`);
    }
  }

  // 2. Commandes livrées → affaires gagnées.
  const toPush = await tx
    .select({ o: orders, companyId: customers.hubspotId, customer: customers.name })
    .from(orders)
    .innerJoin(customers, eq(customers.id, orders.customerId))
    .where(and(inArray(orders.status, ['delivered', 'invoiced']), isNull(orders.hubspotDealId), isNotNull(customers.hubspotId)))
    .limit(500);
  for (const { o, companyId, customer } of toPush) {
    try {
      const r = await call<{ id: string }>(fetchFn, `${HUBSPOT}/crm/v3/objects/deals`, {
        method: 'POST',
        headers: h,
        body: JSON.stringify({
          properties: {
            dealname: `${customer} – commande ${o.number}`,
            amount: String(o.totalExclVat),
            closedate: `${o.deliveryDate}T12:00:00Z`,
            pipeline: 'default',
            dealstage: 'closedwon',
          },
          associations: [{ to: { id: companyId }, types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: 5 }] }],
        }),
      });
      await tx.update(orders).set({ hubspotDealId: r.id }).where(eq(orders.id, o.id));
      report.deals++;
    } catch (e) {
      report.errors.push(`${o.number} : ${(e as Error).message}`);
    }
  }

  // 3. Entreprises devenues clientes dans HubSpot → nouveaux clients.
  try {
    const props = ['name', 'address', 'zip', 'city', 'country', 'phone'];
    const r = await call<{ results: Array<{ id: string; properties: Record<string, string | null> }> }>(fetchFn, `${HUBSPOT}/crm/v3/objects/companies/search`, {
      method: 'POST',
      headers: h,
      body: JSON.stringify({ filterGroups: [{ filters: [{ propertyName: 'lifecyclestage', operator: 'EQ', value: 'customer' }] }], properties: props, limit: 100 }),
    });
    const known = new Set(
      (await tx.select({ id: customers.hubspotId }).from(customers).where(isNotNull(customers.hubspotId))).map((x) => x.id),
    );
    const names = new Set((await tx.select({ name: customers.name }).from(customers)).map((x) => x.name.toLowerCase()));
    for (const co of r.results) {
      const p = co.properties;
      if (known.has(co.id) || !p.name || names.has(p.name.toLowerCase())) continue;
      await tx.insert(customers).values({
        name: p.name,
        billingAddress: p.address ?? '',
        postalCode: p.zip ?? '',
        city: p.city ?? '',
        country: /france/i.test(p.country ?? '') ? 'FR' : 'CH',
        phone: p.phone,
        hubspotId: co.id,
        notes: 'Importé de HubSpot : compléter grille de prix et jours de livraison.',
      });
      report.imported++;
    }
  } catch (e) {
    report.errors.push(`import : ${(e as Error).message}`);
  }
  return report;
}

export async function syncBrevo(tx: Tx, apiKey: string, listId: number | null, fetchFn: FetchFn) {
  const report = { contacts: 0, errors: [] as string[] };
  const stats = await salesStats(tx);
  const list = await tx.select().from(customers).where(and(eq(customers.active, true), isNotNull(customers.email)));
  for (const c of list) {
    const s = stats.get(c.id);
    try {
      await call(fetchFn, `${BREVO}/contacts`, {
        method: 'POST',
        headers: { 'api-key': apiKey, 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({
          email: c.email,
          updateEnabled: true,
          ...(listId ? { listIds: [listId] } : {}),
          attributes: {
            NOM: c.name,
            VILLE: c.city,
            ZONE: c.zone ?? '',
            CLIENT_POUSSE: true,
            DERNIERE_COMMANDE: s?.last ?? '',
            CA_12_MOIS: s?.total ?? 0,
          },
        }),
      });
      if (!c.brevoId) await tx.update(customers).set({ brevoId: c.email }).where(eq(customers.id, c.id));
      report.contacts++;
    } catch (e) {
      report.errors.push(`${c.name} : ${(e as Error).message}`);
    }
  }
  return report;
}

/** Synchronise le producteur courant avec les services configurés. */
export async function runSync(tx: Tx, fetchFn: FetchFn = fetch): Promise<SyncReport> {
  const [t] = await tx.select().from(tenants).where(sql`${tenants.id} = nullif(current_setting('app.tenant_id', true), '')::uuid`);
  const report: SyncReport = { at: new Date().toISOString() };
  if (!t) return report;
  if (t.hubspotTokenEnc) report.hubspot = await syncHubspot(tx, decryptSecret(t.hubspotTokenEnc), fetchFn);
  if (t.brevoKeyEnc) report.brevo = await syncBrevo(tx, decryptSecret(t.brevoKeyEnc), t.brevoListId, fetchFn);
  await tx.update(tenants).set({ lastSyncAt: new Date(), lastSyncReport: JSON.stringify(report) }).where(eq(tenants.id, t.id));
  return report;
}
