import { SETUP_KEYS, type SetupFacts, setupProgress, type SetupState, setupSteps, setupUpdateSchema } from '@pousse/shared';
import { eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { type Tx, withTenant } from '../db/client';
import { memberships, tenants } from '../db/schema';
import { HttpError } from '../lib/errors';
import { farmOf } from '../lib/farm';

/** Relève ce que la ferme contient déjà ; les tables métier sont filtrées par la RLS. */
async function setupFacts(tx: Tx): Promise<{ facts: SetupFacts; state: SetupState }> {
  const { tenant: t } = await farmOf(tx);
  const [m] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(memberships)
    .where(sql`${memberships.tenantId} = ${t.id} and ${memberships.role} <> 'customer'`);
  const [c] = (await tx.execute(sql`select
    (select count(*) from varieties where active)::int as "varieties",
    (select count(*) from varieties where active and cardinality(estimated_fields) > 0)::int as "varietiesEstimated",
    (select count(*) from stock_items where active and kind <> 'seed')::int as "consumables",
    (select count(*) from seed_lots)::int as "seedLots",
    (select count(*) from varieties v where active and not exists (select 1 from seed_lots l where l.variety_id = v.id))::int as "varietiesWithoutLot",
    (select count(*) from shelf_levels where active)::int as "levels",
    (select count(*) from products where active)::int as "products",
    (select count(*) from varieties v where active and not exists (
      select 1 from product_components pc join products p on p.id = pc.product_id where pc.variety_id = v.id and p.active))::int as "varietiesWithoutProduct",
    (select count(*) from price_lists)::int as "priceLists",
    (select count(*) from products p where active and not exists (select 1 from price_list_items i where i.product_id = p.id))::int as "productsWithoutPrice",
    (select count(*) from customers where active)::int as "customers",
    (select count(*) from customers where active and price_list_id is null)::int as "customersWithoutPriceList",
    (select count(*) from customers where active and (latitude is null or longitude is null))::int as "customersNotLocated",
    (select count(*) from hygiene_checklists where active)::int as "checklists",
    (select count(*) from irrigation_controllers where active)::int as "controllers",
    (select count(*) from shelf_levels where active and irrigation_controller_id is not null and irrigation_channel is not null)::int as "wiredLevels"
  `)) as unknown as [
    Omit<
      SetupFacts,
      | 'country' | 'legalName' | 'address' | 'postalCode' | 'city' | 'vatRegistered' | 'vatNumber' | 'siren' | 'iban'
      | 'orderCutoffDaysBefore' | 'orderCutoffHour' | 'harvestLeadDays' | 'members' | 'depot' | 'costs' | 'brevoKey' | 'mailSender'
    >,
  ];
  return {
    state: { ...t.setup, steps: t.setup.steps ?? {} },
    facts: {
      ...c,
      country: t.country,
      legalName: t.legalName,
      address: t.address,
      postalCode: t.postalCode,
      city: t.city,
      vatRegistered: t.vatRegistered,
      vatNumber: t.vatNumber,
      siren: t.siren,
      iban: t.iban,
      orderCutoffDaysBefore: t.orderCutoffDaysBefore,
      orderCutoffHour: t.orderCutoffHour,
      harvestLeadDays: t.harvestLeadDays,
      members: m!.n,
      depot: t.depotLat !== null && t.depotLng !== null,
      costs: t.labourHourlyRate > 0 || t.labourMinutesPerTray > 0 || t.monthlyOverhead > 0,
      brevoKey: t.brevoKeyEnc !== null,
      mailSender: t.mailSenderEmail !== null,
    },
  };
}

const view = async (tx: Tx) => {
  const { facts, state } = await setupFacts(tx);
  const steps = setupSteps(facts, state);
  return { steps, ...setupProgress(steps), hidden: state.hidden ?? false };
};

/** Configuration guidée (dirigeant) : avancement déduit des données, choix enregistrés. */
export async function setupRoutes(app: FastifyInstance) {
  app.addHook('preHandler', app.requireAuth);
  app.addHook('preHandler', async (req) => {
    if (req.auth.role !== 'owner') throw new HttpError(403, 'forbidden');
  });

  app.get('/setup', async (req) => withTenant(app.db, req.auth.tenantId, view));

  app.patch('/setup', async (req) => {
    const body = setupUpdateSchema.safeParse(req.body);
    if (!body.success) throw new HttpError(400, 'invalid_input', { issues: body.error.issues });
    const { step, decision, hidden } = body.data;
    return withTenant(app.db, req.auth.tenantId, async (tx) => {
      // Verrou : deux onglets ne s'effacent pas leurs choix.
      const [t] = await tx.select({ setup: tenants.setup }).from(tenants).where(eq(tenants.id, req.auth.tenantId)).for('update');
      const steps = Object.fromEntries(SETUP_KEYS.flatMap((k) => (t!.setup.steps?.[k] ? [[k, t!.setup.steps[k]]] : []))) as SetupState['steps'];
      if (step && decision !== undefined) {
        if (decision === null) delete steps[step];
        else steps[step] = decision;
      }
      await tx
        .update(tenants)
        .set({ setup: { steps, hidden: hidden ?? t!.setup.hidden ?? false } })
        .where(eq(tenants.id, req.auth.tenantId));
      return view(tx);
    });
  });
}
