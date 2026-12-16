import {
  checkStep,
  completeStepSchema,
  harvestLotCode,
  isPendingFor,
  lossInputSchema,
  planHarvest,
  plannedDate,
  scanInputSchema,
  seedLotInputSchema,
  sowingInputSchema,
  STAFF_ROLES,
  type Step,
  STEPS,
  trayCode,
  type TrayStatus,
} from '@pousse/shared';
import { and, asc, desc, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { type Tx, withTenant } from '../db/client';
import { seedLots, sowings, stockMovements, trayEvents, trays, varieties } from '../db/schema';
import { todayIso } from '../lib/dates';
import { HttpError } from '../lib/errors';
import { consumeAtSowing, ensureSeedItem } from '../lib/stock';
import { trayLabelsPdf } from '../lib/labels';

const isIsoDate = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);

/**
 * Heure d'un scan envoyé après coup (mode hors ligne). Bornée : pas dans le
 * futur, pas plus de 7 jours en arrière ; sinon l'heure de réception.
 */
export function scanTime(scannedAt: string | undefined, now = new Date()): Date {
  if (!scannedAt) return now;
  const t = new Date(scannedAt);
  if (Number.isNaN(t.getTime()) || t > now || now.getTime() - t.getTime() > 7 * 86_400_000) return now;
  return t;
}

function invalid(reply: FastifyReply, issues?: unknown) {
  return reply.code(400).send({ error: 'invalid_input', issues });
}

/** Enregistre une étape sur un plateau (statut + historique). Renvoie le motif de refus éventuel. */
async function applyStep(
  tx: Tx,
  tray: { id: string; status: TrayStatus },
  step: Step,
  opts: {
    needsSoak: boolean;
    userId: string;
    weightGrams?: number;
    harvestLot?: string;
    at?: Date;
    sowing: { varietyId: string; varietyName: string; seedGramsPerTray: number; seedLotId: string | null };
  },
) {
  const check = checkStep(tray.status, step, opts.needsSoak);
  if (!check.ok) return check.reason;
  await tx
    .update(trays)
    .set({
      status: check.next,
      updatedAt: opts.at ?? new Date(),
      ...(step === 'harvest' ? { harvestWeightGrams: opts.weightGrams ?? null, harvestLot: opts.harvestLot } : {}),
    })
    .where(eq(trays.id, tray.id));
  await tx
    .insert(trayEvents)
    .values({ trayId: tray.id, step, weightGrams: opts.weightGrams ?? null, userId: opts.userId, at: opts.at ?? new Date() });
  if (step === 'sow') {
    await consumeAtSowing(tx, { trayId: tray.id, ...opts.sowing, userId: opts.userId, today: todayIso('Europe/Zurich', opts.at) });
  }
  return null;
}

export async function productionRoutes(app: FastifyInstance) {
  app.addHook('preHandler', app.requireAuth);
  app.addHook('preHandler', async (req, reply) => {
    if (!STAFF_ROLES.includes(req.auth.role)) return reply.code(403).send({ error: 'forbidden' });
  });

  // --- Lots de semences ------------------------------------------------------

  app.get('/seed-lots', async (req) =>
    withTenant(app.db, req.auth.tenantId, (tx) => tx.select().from(seedLots).orderBy(desc(seedLots.receivedOn))),
  );

  app.post('/seed-lots', async (req, reply) => {
    const body = seedLotInputSchema.safeParse(req.body);
    if (!body.success) return invalid(reply, body.error.issues);
    const { quantityGrams, ...lot } = body.data;
    const row = await withTenant(app.db, req.auth.tenantId, async (tx) => {
      const [v] = await tx.select().from(varieties).where(eq(varieties.id, lot.varietyId));
      if (!v) throw new HttpError(404, 'variety_not_found');
      const [created] = await tx.insert(seedLots).values(lot).returning();
      const itemId = await ensureSeedItem(tx, v);
      await tx.insert(stockMovements).values({
        itemId,
        seedLotId: created!.id,
        quantity: quantityGrams,
        reason: 'receipt',
        userId: req.auth.userId,
      });
      return created;
    });
    return reply.code(201).send(row);
  });

  // --- Semis -----------------------------------------------------------------

  app.post('/sowings', async (req, reply) => {
    const body = sowingInputSchema.safeParse(req.body);
    if (!body.success) return invalid(reply, body.error.issues);
    const { varietyId, harvestDate, trayCount, seedLotId, note } = body.data;
    const result = await withTenant(app.db, req.auth.tenantId, async (tx) => {
      const [v] = await tx.select().from(varieties).where(eq(varieties.id, varietyId));
      if (!v) throw new HttpError(404, 'variety_not_found');
      if (seedLotId) {
        const [lot] = await tx.select().from(seedLots).where(eq(seedLots.id, seedLotId));
        if (!lot || lot.varietyId !== varietyId) throw new HttpError(400, 'seed_lot_mismatch');
      }
      const plan = planHarvest(harvestDate, 0, {
        soakHours: v.soakHours,
        blackoutDays: v.blackoutDays,
        weightDays: v.weightDays,
        lightDays: v.lightDays,
        yieldGramsPerTray: v.expectedYieldGramsPerTray,
        reservePercent: 0,
      });
      const [sowing] = await tx
        .insert(sowings)
        .values({
          varietyId,
          seedLotId,
          soakDate: plan.soakDate,
          sowDate: plan.sowDate,
          lightDate: plan.lightDate,
          harvestDate,
          trayCount,
          note,
          createdBy: req.auth.userId,
        })
        .returning();
      const created = await tx
        .insert(trays)
        .values(Array.from({ length: trayCount }, () => ({ sowingId: sowing!.id, code: trayCode() })))
        .returning({ id: trays.id, code: trays.code });
      return { ...sowing, trays: created };
    });
    return reply.code(201).send(result);
  });

  app.get<{ Querystring: { from?: string; to?: string } }>('/sowings', async (req, reply) => {
    const { from, to } = req.query;
    if ((from && !isIsoDate(from)) || (to && !isIsoDate(to))) return invalid(reply);
    return withTenant(app.db, req.auth.tenantId, (tx) =>
      tx
        .select({
          id: sowings.id,
          variety: varieties.name,
          soakDate: sowings.soakDate,
          sowDate: sowings.sowDate,
          lightDate: sowings.lightDate,
          harvestDate: sowings.harvestDate,
          trayCount: sowings.trayCount,
          lost: sql<number>`count(*) filter (where ${trays.status} = 'lost')::int`,
          harvested: sql<number>`count(*) filter (where ${trays.status} = 'harvested')::int`,
        })
        .from(sowings)
        .innerJoin(varieties, eq(varieties.id, sowings.varietyId))
        .leftJoin(trays, eq(trays.sowingId, sowings.id))
        .where(and(from ? gte(sowings.harvestDate, from) : undefined, to ? lte(sowings.harvestDate, to) : undefined))
        .groupBy(sowings.id, varieties.name)
        .orderBy(asc(sowings.harvestDate)),
    );
  });

  app.get<{ Params: { id: string } }>('/sowings/:id/labels.pdf', async (req, reply) => {
    const rows = await withTenant(app.db, req.auth.tenantId, (tx) =>
      tx
        .select({
          code: trays.code,
          variety: varieties.name,
          sowDate: sowings.sowDate,
          harvestDate: sowings.harvestDate,
          seedLot: seedLots.lotCode,
        })
        .from(trays)
        .innerJoin(sowings, eq(sowings.id, trays.sowingId))
        .innerJoin(varieties, eq(varieties.id, sowings.varietyId))
        .leftJoin(seedLots, eq(seedLots.id, sowings.seedLotId))
        .where(eq(trays.sowingId, req.params.id))
        .orderBy(asc(trays.code)),
    );
    if (rows.length === 0) return reply.code(404).send({ error: 'not_found' });
    const pdf = await trayLabelsPdf(rows);
    return reply
      .type('application/pdf')
      .header('content-disposition', `inline; filename="etiquettes-${rows[0]!.variety}-${rows[0]!.sowDate}.pdf"`)
      .send(pdf);
  });

  /** Valide une tâche du jour : l'étape est appliquée à tous les plateaux du semis encore concernés. */
  app.post<{ Params: { id: string } }>('/sowings/:id/complete', async (req, reply) => {
    const body = completeStepSchema.safeParse(req.body);
    if (!body.success) return invalid(reply, body.error.issues);
    const { step, totalWeightGrams } = body.data;
    return withTenant(app.db, req.auth.tenantId, async (tx) => {
      const [s] = await tx
        .select({
          id: sowings.id,
          soakHours: varieties.soakHours,
          code: varieties.code,
          sowing: {
            varietyId: varieties.id,
            varietyName: varieties.name,
            seedGramsPerTray: varieties.seedGramsPerTray,
            seedLotId: sowings.seedLotId,
          },
        })
        .from(sowings)
        .innerJoin(varieties, eq(varieties.id, sowings.varietyId))
        .where(eq(sowings.id, req.params.id));
      if (!s) throw new HttpError(404, 'not_found');
      const list = await tx
        .select({ id: trays.id, status: trays.status })
        .from(trays)
        .where(and(eq(trays.sowingId, s.id), sql`${trays.status} not in ('lost', 'harvested')`))
        .for('update');
      const eligible = list.filter((t) => checkStep(t.status, step, s.soakHours > 0).ok);
      const weight = totalWeightGrams && eligible.length ? Math.round((totalWeightGrams / eligible.length) * 10) / 10 : undefined;
      const harvestLot = step === 'harvest' ? harvestLotCode(s.code, todayIso()) : undefined;
      for (const t of eligible) {
        await applyStep(tx, t, step, {
          needsSoak: s.soakHours > 0,
          userId: req.auth.userId,
          weightGrams: weight,
          harvestLot,
          sowing: s.sowing,
        });
      }
      return { updated: eligible.length, skipped: list.length - eligible.length, harvestLot };
    });
  });

  // --- Plateaux : scan et pertes --------------------------------------------

  app.post('/trays/scan', async (req, reply) => {
    const body = scanInputSchema.safeParse(req.body);
    if (!body.success) return invalid(reply, body.error.issues);
    const { code, step, weightGrams } = body.data;
    const at = scanTime(body.data.scannedAt);
    return withTenant(app.db, req.auth.tenantId, async (tx) => {
      const [t] = await tx
        .select({
          id: trays.id,
          status: trays.status,
          soakHours: varieties.soakHours,
          varietyCode: varieties.code,
          variety: varieties.name,
          sowing: {
            varietyId: varieties.id,
            varietyName: varieties.name,
            seedGramsPerTray: varieties.seedGramsPerTray,
            seedLotId: sowings.seedLotId,
          },
        })
        .from(trays)
        .innerJoin(sowings, eq(sowings.id, trays.sowingId))
        .innerJoin(varieties, eq(varieties.id, sowings.varietyId))
        .where(eq(trays.code, code))
        .for('update', { of: trays });
      if (!t) throw new HttpError(404, 'tray_not_found');
      const harvestLot = step === 'harvest' ? harvestLotCode(t.varietyCode, todayIso('Europe/Zurich', at)) : undefined;
      const refused = await applyStep(tx, t, step, {
        at,
        needsSoak: t.soakHours > 0,
        userId: req.auth.userId,
        weightGrams,
        harvestLot,
        sowing: t.sowing,
      });
      if (refused) throw new HttpError(409, refused, { status: t.status, variety: t.variety });
      return { code, variety: t.variety, step, harvestLot };
    });
  });

  app.post('/trays/loss', async (req, reply) => {
    const body = lossInputSchema.safeParse(req.body);
    if (!body.success) return invalid(reply, body.error.issues);
    const { code, cause, note } = body.data;
    const at = scanTime(body.data.scannedAt);
    return withTenant(app.db, req.auth.tenantId, async (tx) => {
      const [t] = await tx.select().from(trays).where(eq(trays.code, code)).for('update');
      if (!t) throw new HttpError(404, 'tray_not_found');
      if (t.status === 'harvested' || t.status === 'lost') throw new HttpError(409, 'closed');
      await tx.update(trays).set({ status: 'lost', lossCause: cause, updatedAt: at }).where(eq(trays.id, t.id));
      await tx.insert(trayEvents).values({ trayId: t.id, lossCause: cause, note, userId: req.auth.userId, at });
      return { code, status: 'lost' };
    });
  });

  // --- Tâches du jour ---------------------------------------------------------

  /**
   * Tâches d'une date : chaque étape prévue ce jour-là, plus les étapes en
   * retard (prévues avant et pas encore faites sur tous les plateaux).
   */
  app.get<{ Querystring: { date?: string } }>('/tasks', async (req, reply) => {
    const date = req.query.date ?? todayIso();
    if (!isIsoDate(date)) return invalid(reply);
    return withTenant(app.db, req.auth.tenantId, async (tx) => {
      // Semis dont une étape tombe au plus tard à cette date et qui ne sont pas terminés.
      const rows = await tx
        .select({
          id: sowings.id,
          variety: varieties.name,
          soakHours: varieties.soakHours,
          soakDate: sowings.soakDate,
          sowDate: sowings.sowDate,
          lightDate: sowings.lightDate,
          harvestDate: sowings.harvestDate,
          statuses: sql<TrayStatus[]>`array_agg(${trays.status})`,
        })
        .from(sowings)
        .innerJoin(varieties, eq(varieties.id, sowings.varietyId))
        .innerJoin(trays, eq(trays.sowingId, sowings.id))
        .where(
          and(
            lte(sql`coalesce(${sowings.soakDate}, ${sowings.sowDate})`, date),
            inArray(trays.status, ['planned', 'soaked', 'sown', 'light']),
          ),
        )
        .groupBy(sowings.id, varieties.name, varieties.soakHours)
        .orderBy(asc(varieties.name));

      const tasks = [];
      for (const r of rows) {
        for (const step of STEPS) {
          const planned = plannedDate(r, step);
          if (!planned || planned > date) continue;
          const pending = r.statuses.filter((st) => isPendingFor(st, step)).length;
          if (pending === 0) continue;
          tasks.push({
            sowingId: r.id,
            variety: r.variety,
            step,
            plannedDate: planned,
            overdue: planned < date,
            trays: pending,
          });
        }
      }
      const order = (s: Step) => STEPS.indexOf(s);
      tasks.sort((a, b) => order(a.step) - order(b.step) || a.plannedDate.localeCompare(b.plannedDate));
      return { date, tasks };
    });
  });
}
