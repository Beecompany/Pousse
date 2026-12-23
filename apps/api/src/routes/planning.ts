import { addDays, demandByVariety, firstStepDate, planHarvest, planningHorizonDays, STAFF_ROLES, traysNeeded, uncoveredDemand, gramsPerUnit } from '@pousse/shared';
import { and, eq, gte, lte, ne, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { withTenant } from '../db/client';
import { orderLines, orders, productComponents, products, sowings, tenants, trays, varieties } from '../db/schema';
import { todayIso } from '../lib/dates';
import { HttpError } from '../lib/errors';
import { dueRecurring, generateRecurringOrders } from '../lib/recurring';
import { createSowing } from '../lib/sowings';
import { datesBetween, FORECAST_WEEKS, forecastFor } from '../lib/forecast';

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

  app.get<{ Querystring: { from?: string; to?: string; forecast?: string } }>('/planning/suggestions', async (req) => {
    const from = req.query.from ?? todayIso();
    if (!isIsoDate(from) || (req.query.to && !isIsoDate(req.query.to))) throw new HttpError(400, 'invalid_input');
    return withTenant(app.db, req.auth.tenantId, async (tx) => {
      await generateRecurringOrders(tx, req.auth.userId);
      const vars = await tx.select().from(varieties);
      // Sans date de fin : chaque variété est regardée sur son propre horizon.
      const horizon = new Map(vars.map((v) => [v.id, req.query.to ?? addDays(from, planningHorizonDays(v))]));
      const to = req.query.to ?? [addDays(from, 21), ...horizon.values()].sort().at(-1)!;
      const [tenant] = await tx.select({ lead: tenants.harvestLeadDays }).from(tenants).where(eq(tenants.id, req.auth.tenantId));
      const lead = tenant?.lead ?? 0;
      const lines = await tx
        .select({
          deliveryDate: orders.deliveryDate,
          quantity: sql<number>`coalesce(${orderLines.deliveredQuantity}, ${orderLines.quantity})::float`,
          productId: orderLines.productId,
          unit: products.unit,
          netGrams: products.netGrams,
        })
        .from(orderLines)
        .innerJoin(orders, eq(orders.id, orderLines.orderId))
        .innerJoin(products, eq(products.id, orderLines.productId))
        .where(and(ne(orders.status, 'cancelled'), gte(orders.deliveryDate, addDays(from, lead)), lte(orders.deliveryDate, addDays(to, lead))));
      // Récurrents au-delà des commandes déjà créées : comptés sans créer la commande.
      const start = addDays(from, lead);
      const later = await dueRecurring(tx, start > todayIso() ? start : todayIso(), addDays(to, lead));
      if (later.length) {
        const prods = await tx.select({ id: products.id, unit: products.unit, netGrams: products.netGrams }).from(products);
        for (const { date, priced } of later) {
          for (const l of priced.lines) {
            const p = prods.find((x) => x.id === l.productId)!;
            lines.push({ deliveryDate: date, quantity: l.quantity, productId: l.productId, unit: p.unit, netGrams: p.netGrams });
          }
        }
      }
      const comps = await tx.select().from(productComponents);
      const demand = demandByVariety(
        lines.map((l) => ({ ...l, netGrams: gramsPerUnit(l.unit, l.netGrams), components: comps.filter((c) => c.productId === l.productId) })),
        lead,
      );
      // Prévisions (facultatif) : la part non commandée s'ajoute à la demande.
      const extra = new Map<string, Map<string, number>>();
      if (req.query.forecast === '1') {
        const today = todayIso();
        const deliveryDates = datesBetween(addDays(from, lead), addDays(to, lead)).filter((d) => d > today);
        const fc = await forecastFor(tx, deliveryDates, today);
        for (const [delivery, byVariety] of fc) {
          const harvest = addDays(delivery, -lead);
          for (const [varietyId, grams] of byVariety) {
            const ordered = demand.get(harvest)?.get(varietyId) ?? 0;
            const add = uncoveredDemand(grams, ordered);
            if (!add) continue;
            const e = extra.get(harvest) ?? new Map<string, number>();
            e.set(varietyId, add);
            extra.set(harvest, e);
            const d = demand.get(harvest) ?? new Map<string, number>();
            d.set(varietyId, ordered + add);
            demand.set(harvest, d);
          }
        }
      }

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
          if (!v || harvestDate > horizon.get(varietyId)!) continue;
          const needed = traysNeeded(grams, v.expectedYieldGramsPerTray, v.reservePercent);
          const already = planned.find((p) => p.varietyId === varietyId && p.harvestDate === harvestDate)?.trays ?? 0;
          // Date de la première étape : trop tard si elle est déjà passée.
          const firstStep = firstStepDate(planHarvest(harvestDate, 0, { ...v, yieldGramsPerTray: v.expectedYieldGramsPerTray }));
          out.push({
            harvestDate,
            varietyId,
            variety: v.name,
            demandGrams: Math.round(grams),
            forecastExtraGrams: extra.get(harvestDate)?.get(varietyId) ?? 0,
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
  /** Prévision des ventes par date de livraison et variété, comparée aux commandes. */
  app.get<{ Querystring: { from?: string; to?: string } }>('/forecast', async (req) => {
    const today = todayIso();
    const from = req.query.from ?? addDays(today, 1);
    const to = req.query.to ?? addDays(from, 13);
    if (!isIsoDate(from) || !isIsoDate(to) || from > to || to > addDays(from, 92)) throw new HttpError(400, 'invalid_input');
    return withTenant(app.db, req.auth.tenantId, async (tx) => {
      await generateRecurringOrders(tx, req.auth.userId);
      const fc = await forecastFor(tx, datesBetween(from, to), today);
      const lines = await tx
        .select({
          deliveryDate: orders.deliveryDate,
          quantity: sql<number>`coalesce(${orderLines.deliveredQuantity}, ${orderLines.quantity})::float`,
          productId: orderLines.productId,
          unit: products.unit,
          netGrams: products.netGrams,
        })
        .from(orderLines)
        .innerJoin(orders, eq(orders.id, orderLines.orderId))
        .innerJoin(products, eq(products.id, orderLines.productId))
        .where(and(ne(orders.status, 'cancelled'), gte(orders.deliveryDate, from), lte(orders.deliveryDate, to)));
      const comps = await tx.select().from(productComponents);
      const ordered = demandByVariety(lines.map((l) => ({ ...l, netGrams: gramsPerUnit(l.unit, l.netGrams), components: comps.filter((c) => c.productId === l.productId) })), 0);
      const vars = await tx.select({ id: varieties.id, name: varieties.name }).from(varieties);
      const rows = [];
      for (const date of datesBetween(from, to)) {
        const ids = new Set([...(fc.get(date)?.keys() ?? []), ...(ordered.get(date)?.keys() ?? [])]);
        for (const varietyId of ids) {
          const forecastGrams = fc.get(date)?.get(varietyId) ?? 0;
          const orderedGrams = Math.round(ordered.get(date)?.get(varietyId) ?? 0);
          rows.push({
            date,
            varietyId,
            variety: vars.find((v) => v.id === varietyId)?.name ?? '?',
            forecastGrams,
            orderedGrams,
            uncoveredGrams: uncoveredDemand(forecastGrams, orderedGrams),
          });
        }
      }
      rows.sort((a, b) => a.date.localeCompare(b.date) || a.variety.localeCompare(b.variety, 'fr'));
      return { from, to, weeks: FORECAST_WEEKS, rows };
    });
  });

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

