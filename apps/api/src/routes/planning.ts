import { addDays, demandByVariety, STAFF_ROLES, traysNeeded } from '@pousse/shared';
import { and, eq, gte, lte, ne, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { withTenant } from '../db/client';
import { orderLines, orders, productComponents, products, sowings, tenants, trays, varieties } from '../db/schema';
import { todayIso } from '../lib/dates';
import { HttpError } from '../lib/errors';
import { generateRecurringOrders } from '../lib/recurring';
import { createSowing } from '../lib/sowings';

const isIsoDate = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);

const applySchema = z.object({
  items: z.array(z.object({ varietyId: z.uuid(), harvestDate: z.iso.date(), trays: z.number().int().min(1).max(500) })).min(1),
});

/**
 * Planification depuis les commandes (M3, décision Q4) : demande des
 * commandes fermes et récurrentes, majorée de la réserve par variété, moins
 * les plateaux déjà semés pour la même récolte.
 */
export async function planningRoutes(app: FastifyInstance) {
  app.addHook('preHandler', app.requireAuth);
  app.addHook('preHandler', async (req) => {
    if (!STAFF_ROLES.includes(req.auth.role)) throw new HttpError(403, 'forbidden');
  });

  app.get<{ Querystring: { from?: string; to?: string } }>('/planning/suggestions', async (req) => {
    const from = req.query.from ?? todayIso();
    const to = req.query.to ?? addDays(from, 21);
    if (!isIsoDate(from) || !isIsoDate(to)) throw new HttpError(400, 'invalid_input');
    return withTenant(app.db, req.auth.tenantId, async (tx) => {
      await generateRecurringOrders(tx, req.auth.userId);
      const [tenant] = await tx.select({ lead: tenants.harvestLeadDays }).from(tenants).where(eq(tenants.id, req.auth.tenantId));
      const lead = tenant?.lead ?? 0;
      const lines = await tx
        .select({
          deliveryDate: orders.deliveryDate,
          quantity: sql<number>`coalesce(${orderLines.deliveredQuantity}, ${orderLines.quantity})::float`,
          productId: orderLines.productId,
          netGrams: products.netGrams,
        })
        .from(orderLines)
        .innerJoin(orders, eq(orders.id, orderLines.orderId))
        .innerJoin(products, eq(products.id, orderLines.productId))
        .where(and(ne(orders.status, 'cancelled'), gte(orders.deliveryDate, addDays(from, lead)), lte(orders.deliveryDate, addDays(to, lead))));
      const comps = await tx.select().from(productComponents);
      const demand = demandByVariety(
        lines.map((l) => ({ ...l, components: comps.filter((c) => c.productId === l.productId) })),
        lead,
      );
      const vars = await tx.select().from(varieties);

      // Plateaux déjà prévus (non perdus) par récolte et variété.
      const planned = await tx
        .select({
          varietyId: sowings.varietyId,
          harvestDate: sowings.harvestDate,
          trays: sql<number>`count(*) filter (where ${trays.status} <> 'lost')::int`,
        })
        .from(sowings)
        .innerJoin(trays, eq(trays.sowingId, sowings.id))
        .where(and(gte(sowings.harvestDate, from), lte(sowings.harvestDate, to)))
        .groupBy(sowings.varietyId, sowings.harvestDate);

      const today = todayIso();
      const out = [];
      for (const [harvestDate, byVariety] of [...demand.entries()].sort(([a], [b]) => a.localeCompare(b))) {
        for (const [varietyId, grams] of byVariety) {
          const v = vars.find((x) => x.id === varietyId);
          if (!v) continue;
          const needed = traysNeeded(grams, v.expectedYieldGramsPerTray, v.reservePercent);
          const already = planned.find((p) => p.varietyId === varietyId && p.harvestDate === harvestDate)?.trays ?? 0;
          // Date de la première étape : trop tard si elle est déjà passée.
          const lightDate = addDays(harvestDate, -v.lightDays);
          const sowDate = addDays(lightDate, -(v.blackoutDays + v.weightDays));
          const firstStep = v.soakHours > 0 ? addDays(sowDate, -Math.ceil(v.soakHours / 24)) : sowDate;
          out.push({
            harvestDate,
            varietyId,
            variety: v.name,
            demandGrams: Math.round(grams),
            neededTrays: needed,
            plannedTrays: already,
            missingTrays: Math.max(0, needed - already),
            firstStepDate: firstStep,
            tooLate: firstStep < today,
          });
        }
      }
      return { from, to, harvestLeadDays: lead, suggestions: out };
    });
  });

  /** Crée les semis proposés (en un clic depuis l'écran de planification). */
  app.post('/planning/apply', async (req) => {
    if (req.auth.role === 'driver') throw new HttpError(403, 'forbidden');
    const body = applySchema.safeParse(req.body);
    if (!body.success) throw new HttpError(400, 'invalid_input', { issues: body.error.issues });
    return withTenant(app.db, req.auth.tenantId, async (tx) => {
      const created = [];
      for (const i of body.data.items) {
        const s = await createSowing(tx, { varietyId: i.varietyId, harvestDate: i.harvestDate, trayCount: i.trays }, req.auth.userId);
        created.push({ id: s.id, varietyId: s.varietyId, harvestDate: s.harvestDate, trays: s.trayCount });
      }
      return { created };
    });
  });
}

