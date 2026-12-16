import { sql } from 'drizzle-orm';
import type { Tx } from '../db/client';
import { tenants } from '../db/schema';
import type { Party } from './documents';
import { HttpError } from './errors';

/**
 * Producteur de la transaction en cours (withTenant) et ses coordonnées pour
 * l'en-tête des documents. La table tenants n'a pas de RLS : filtrer toujours.
 */
export async function farmOf(tx: Tx) {
  const [t] = await tx
    .select()
    .from(tenants)
    .where(sql`${tenants.id} = nullif(current_setting('app.tenant_id', true), '')::uuid`);
  if (!t) throw new HttpError(404, 'not_found');
  const party: Party = {
    name: t.legalName || t.name,
    address: t.address ?? '',
    postalCode: t.postalCode ?? '',
    city: t.city ?? '',
    country: t.country,
    vatNumber: t.vatNumber,
    email: t.email,
    phone: t.phone,
    siren: t.siren,
    legalForm: t.legalForm,
    registration: t.registration,
  };
  return { tenant: t, party };
}
