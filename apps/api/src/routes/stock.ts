import {
  addDays,
  canManageCatalog,
  costInputSchema,
  inventoryInputSchema,
  receiptInputSchema,
  type Role,
  seedThresholdSchema,
  STAFF_ROLES,
  stockItemCreateSchema,
  stockItemInputSchema,
  stockLevel,
} from '@pousse/shared';
import { and, asc, eq, inArray, lte, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { withTenant } from '../db/client';
import { seedLots, sowings, stockItems, stockMovements, trays, varieties } from '../db/schema';
import { todayIso } from '../lib/dates';
import { HttpError } from '../lib/errors';

/** Horizon des alertes : consommation prévue des semis des 14 prochains jours. */
export const FORECAST_DAYS = 14;

const isUniqueViolation = (e: unknown) =>
  typeof e === 'object' && e !== null && 'cause' in e && (e.cause as { code?: string })?.code === '23505';

const canMoveStock = (role: Role) => role === 'owner' || role === 'grower' || role === 'packer';

export async function stockRoutes(app: FastifyInstance) {
  app.addHook('preHandler', app.requireAuth);
  app.addHook('preHandler', async (req, reply) => {
    if (!STAFF_ROLES.includes(req.auth.role)) return reply.code(403).send({ error: 'forbidden' });
  });

  /** Articles avec solde, consommation prévue et niveau d'alerte. */
  app.get('/stock', async (req) => {
    const today = todayIso();
    const until = addDays(today, FORECAST_DAYS);
    return withTenant(app.db, req.auth.tenantId, async (tx) => {
      const items = await tx
        .select({
          id: stockItems.id,
          kind: stockItems.kind,
          name: stockItems.name,
          unit: stockItems.unit,
          varietyId: stockItems.varietyId,
          perTray: stockItems.perTray,
          alertThreshold: stockItems.alertThreshold,
          unitCost: stockItems.unitCost,
          active: stockItems.active,
          balance: sql<number>`coalesce(sum(${stockMovements.quantity}), 0)::float`,
        })
        .from(stockItems)
        .leftJoin(stockMovements, eq(stockMovements.itemId, stockItems.id))
        .groupBy(stockItems.id)
        .orderBy(asc(stockItems.kind), asc(stockItems.name));

      // Plateaux pas encore semés dont la première étape tombe d'ici l'horizon, par variété.
      const planned = await tx
        .select({
          varietyId: sowings.varietyId,
          seedGramsPerTray: varieties.seedGramsPerTray,
          trays: sql<number>`count(*)::int`,
        })
        .from(trays)
        .innerJoin(sowings, eq(sowings.id, trays.sowingId))
        .innerJoin(varieties, eq(varieties.id, sowings.varietyId))
        .where(and(inArray(trays.status, ['planned', 'chilled', 'soaked']), lte(sql`coalesce(${sowings.coldDate}, ${sowings.soakDate}, ${sowings.sowDate})`, until)))
        .groupBy(sowings.varietyId, varieties.seedGramsPerTray);
      const totalTrays = planned.reduce((n, p) => n + p.trays, 0);

      // Semences en lots périmés : comptées à part, non utilisables.
      const expired = await tx
        .select({
          varietyId: seedLots.varietyId,
          grams: sql<number>`coalesce(sum(${stockMovements.quantity}), 0)::float`,
        })
        .from(seedLots)
        .innerJoin(stockMovements, eq(stockMovements.seedLotId, seedLots.id))
        .where(sql`${seedLots.expiresOn} < ${today}`)
        .groupBy(seedLots.varietyId);

      return {
        forecastDays: FORECAST_DAYS,
        plannedTrays: totalTrays,
        items: items.map((i) => {
          const p = planned.find((x) => x.varietyId === i.varietyId);
          const plannedConsumption = i.kind === 'seed' ? (p ? p.trays * p.seedGramsPerTray : 0) : totalTrays * i.perTray;
          const expiredQuantity = Math.max(0, expired.find((e) => e.varietyId === i.varietyId && i.kind === 'seed')?.grams ?? 0);
          const usable = i.balance - expiredQuantity;
          return {
            ...i,
            usable,
            expiredQuantity,
            plannedConsumption,
            level: stockLevel(usable, plannedConsumption, i.alertThreshold),
          };
        }),
      };
    });
  });

  app.get('/stock/seed-lots', async (req) =>
    withTenant(app.db, req.auth.tenantId, (tx) =>
      tx
        .select({
          id: seedLots.id,
          varietyId: seedLots.varietyId,
          variety: varieties.name,
          supplier: seedLots.supplier,
          lotCode: seedLots.lotCode,
          receivedOn: seedLots.receivedOn,
          expiresOn: seedLots.expiresOn,
          germinationPercent: seedLots.germinationPercent,
          costPerKg: seedLots.costPerKg,
          balance: sql<number>`coalesce(sum(${stockMovements.quantity}), 0)::float`,
        })
        .from(seedLots)
        .innerJoin(varieties, eq(varieties.id, seedLots.varietyId))
        .leftJoin(stockMovements, eq(stockMovements.seedLotId, seedLots.id))
        .groupBy(seedLots.id, varieties.name)
        .orderBy(asc(varieties.name), asc(seedLots.receivedOn)),
    ),
  );

  app.post('/stock/items', async (req, reply) => {
    if (!canManageCatalog(req.auth.role)) throw new HttpError(403, 'forbidden');
    const body = stockItemCreateSchema.safeParse(req.body);
    if (!body.success) throw new HttpError(400, 'invalid_input', { issues: body.error.issues });
    const { initialQuantity, ...item } = body.data;
    try {
      const row = await withTenant(app.db, req.auth.tenantId, async (tx) => {
        const [created] = await tx.insert(stockItems).values(item).returning();
        if (initialQuantity > 0) {
          await tx.insert(stockMovements).values({ itemId: created!.id, quantity: initialQuantity, reason: 'inventory', userId: req.auth.userId });
        }
        return created;
      });
      return reply.code(201).send(row);
    } catch (e) {
      if (isUniqueViolation(e)) throw new HttpError(409, 'duplicate_name');
      throw e;
    }
  });

  app.put<{ Params: { id: string } }>('/stock/items/:id', async (req) => {
    if (!canManageCatalog(req.auth.role)) throw new HttpError(403, 'forbidden');
    const body = stockItemInputSchema.safeParse(req.body);
    if (!body.success) throw new HttpError(400, 'invalid_input', { issues: body.error.issues });
    try {
      const [row] = await withTenant(app.db, req.auth.tenantId, (tx) =>
        tx
          .update(stockItems)
          .set(body.data)
          .where(and(eq(stockItems.id, req.params.id), sql`${stockItems.kind} <> 'seed'`))
          .returning(),
      );
      if (!row) throw new HttpError(404, 'not_found');
      return row;
    } catch (e) {
      if (isUniqueViolation(e)) throw new HttpError(409, 'duplicate_name');
      throw e;
    }
  });

  /** Seuil d'alerte, y compris pour les semences. */
  app.patch<{ Params: { id: string } }>('/stock/items/:id/threshold', async (req) => {
    if (!canManageCatalog(req.auth.role)) throw new HttpError(403, 'forbidden');
    const body = seedThresholdSchema.safeParse(req.body);
    if (!body.success) throw new HttpError(400, 'invalid_input');
    const [row] = await withTenant(app.db, req.auth.tenantId, (tx) =>
      tx.update(stockItems).set(body.data).where(eq(stockItems.id, req.params.id)).returning(),
    );
    if (!row) throw new HttpError(404, 'not_found');
    return row;
  });

  /** Prix d'achat d'un article (coût de revient). */
  app.patch<{ Params: { id: string } }>('/stock/items/:id/cost', async (req) => {
    if (!canManageCatalog(req.auth.role)) throw new HttpError(403, 'forbidden');
    const body = costInputSchema.safeParse(req.body);
    if (!body.success) throw new HttpError(400, 'invalid_input');
    const [row] = await withTenant(app.db, req.auth.tenantId, (tx) =>
      tx.update(stockItems).set({ unitCost: body.data.cost }).where(eq(stockItems.id, req.params.id)).returning(),
    );
    if (!row) throw new HttpError(404, 'not_found');
    return row;
  });

  /** Prix d'achat d'un lot de semences, CHF par kg. */
  app.patch<{ Params: { id: string } }>('/stock/seed-lots/:id/cost', async (req) => {
    if (!canManageCatalog(req.auth.role)) throw new HttpError(403, 'forbidden');
    const body = costInputSchema.safeParse(req.body);
    if (!body.success) throw new HttpError(400, 'invalid_input');
    const [row] = await withTenant(app.db, req.auth.tenantId, (tx) =>
      tx.update(seedLots).set({ costPerKg: body.data.cost }).where(eq(seedLots.id, req.params.id)).returning(),
    );
    if (!row) throw new HttpError(404, 'not_found');
    return row;
  });

  app.post('/stock/receipts', async (req, reply) => {
    if (!canMoveStock(req.auth.role)) throw new HttpError(403, 'forbidden');
    const body = receiptInputSchema.safeParse(req.body);
    if (!body.success) throw new HttpError(400, 'invalid_input');
    const row = await withTenant(app.db, req.auth.tenantId, async (tx) => {
      const [item] = await tx.select().from(stockItems).where(eq(stockItems.id, body.data.itemId));
      if (!item) throw new HttpError(404, 'not_found');
      // Les semences entrent par un nouveau lot (traçabilité).
      if (item.kind === 'seed') throw new HttpError(400, 'use_seed_lot');
      const [m] = await tx
        .insert(stockMovements)
        .values({ ...body.data, reason: 'receipt', userId: req.auth.userId })
        .returning();
      return m;
    });
    return reply.code(201).send(row);
  });

  /** Inventaire : enregistre l'écart entre la quantité comptée et le solde. */
  app.post('/stock/inventory', async (req) => {
    if (!canMoveStock(req.auth.role)) throw new HttpError(403, 'forbidden');
    const body = inventoryInputSchema.safeParse(req.body);
    if (!body.success) throw new HttpError(400, 'invalid_input');
    const { itemId, seedLotId, counted, note } = body.data;
    return withTenant(app.db, req.auth.tenantId, async (tx) => {
      const [item] = await tx.select().from(stockItems).where(eq(stockItems.id, itemId)).for('update');
      if (!item) throw new HttpError(404, 'not_found');
      if (item.kind === 'seed' && !seedLotId) throw new HttpError(400, 'seed_lot_required');
      if (seedLotId) {
        const [lot] = await tx.select().from(seedLots).where(eq(seedLots.id, seedLotId));
        if (!lot || lot.varietyId !== item.varietyId) throw new HttpError(400, 'seed_lot_mismatch');
      }
      const [{ balance }] = (await tx
        .select({ balance: sql<number>`coalesce(sum(${stockMovements.quantity}), 0)::float` })
        .from(stockMovements)
        .where(and(eq(stockMovements.itemId, itemId), seedLotId ? eq(stockMovements.seedLotId, seedLotId) : undefined))) as [
        { balance: number },
      ];
      const delta = Math.round((counted - balance) * 1000) / 1000;
      if (delta !== 0) {
        await tx.insert(stockMovements).values({ itemId, seedLotId, quantity: delta, reason: 'inventory', note, userId: req.auth.userId });
      }
      return { previous: balance, counted, delta };
    });
  });
}
