import {
  canManageCatalog,
  checkStep,
  completeStepSchema,
  harvestLotCode,
  isPendingFor,
  lossInputSchema,
  plannedDate,
  scanInputSchema,
  seedLotInputSchema,
  sowingInputSchema,
  STAFF_ROLES,
  type Step,
  STEPS,
  type TrayStatus,
  undoStepSchema,
  undoTraySchema,
} from '@pousse/shared';
import { and, asc, desc, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { type Tx, withTenant } from '../db/client';
import { seedLots, sowings, stockMovements, trayEvents, trays, varieties } from '../db/schema';
import { todayIso } from '../lib/dates';
import { HttpError } from '../lib/errors';
import { createSowing } from '../lib/sowings';
import { consumeAtSowing, ensureSeedItem } from '../lib/stock';
import { trayLabelsPdf } from '../lib/labels';
import { findLevel, levelLoad } from '../lib/shelves';
import { undoGroup, undoLast } from '../lib/undo';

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
  tray: { id: string; status: TrayStatus; shelfLevelId: string | null },
  step: Step,
  opts: {
    /** Niveau d'étagère où poser le plateau (ignoré au froid et à la récolte). */
    placeOn?: string;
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
  const at = opts.at ?? new Date();
  const placeOn = step === 'harvest' || step === 'cold' ? undefined : opts.placeOn;
  await tx
    .update(trays)
    .set({
      status: check.next,
      updatedAt: at,
      ...(placeOn ? { shelfLevelId: placeOn, placedAt: at } : {}),
      // Récolté : le niveau se libère ; l'historique garde où il était.
      ...(step === 'harvest' ? { harvestWeightGrams: opts.weightGrams ?? null, harvestLot: opts.harvestLot, shelfLevelId: null } : {}),
    })
    .where(eq(trays.id, tray.id));
  await tx.insert(trayEvents).values({
    trayId: tray.id,
    step,
    weightGrams: opts.weightGrams ?? null,
    shelfLevelId: placeOn ?? tray.shelfLevelId,
    userId: opts.userId,
    at,
  });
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
    const result = await withTenant(app.db, req.auth.tenantId, (tx) => createSowing(tx, body.data, req.auth.userId));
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
          coldDate: sowings.coldDate,
          soakDate: sowings.soakDate,
          sowDate: sowings.sowDate,
          lightDate: sowings.lightDate,
          harvestDate: sowings.harvestDate,
          trayCount: sowings.trayCount,
          lost: sql<number>`count(*) filter (where ${trays.status} = 'lost')::int`,
          harvested: sql<number>`count(*) filter (where ${trays.status} = 'harvested')::int`,
          planned: sql<number>`count(*) filter (where ${trays.status} = 'planned')::int`,
        })
        .from(sowings)
        .innerJoin(varieties, eq(varieties.id, sowings.varietyId))
        .leftJoin(trays, eq(trays.sowingId, sowings.id))
        .where(and(from ? gte(sowings.harvestDate, from) : undefined, to ? lte(sowings.harvestDate, to) : undefined))
        .groupBy(sowings.id, varieties.name)
        .orderBy(asc(sowings.harvestDate)),
    );
  });

  /** Abandonne un semis : retire les plateaux pas encore commencés, puis le semis s'il n'en reste aucun. */
  app.delete<{ Params: { id: string } }>('/sowings/:id', async (req) => {
    if (!canManageCatalog(req.auth.role)) throw new HttpError(403, 'forbidden');
    return withTenant(app.db, req.auth.tenantId, async (tx) => {
      const [s] = await tx.select().from(sowings).where(eq(sowings.id, req.params.id)).for('update');
      if (!s) throw new HttpError(404, 'not_found');
      const removed = await tx.delete(trays).where(and(eq(trays.sowingId, s.id), eq(trays.status, 'planned'))).returning({ id: trays.id });
      if (!removed.length) throw new HttpError(409, 'sowing_started');
      const remaining = s.trayCount - removed.length;
      if (remaining > 0) await tx.update(sowings).set({ trayCount: remaining }).where(eq(sowings.id, s.id));
      else await tx.delete(sowings).where(eq(sowings.id, s.id));
      return { removed: removed.length, remaining: Math.max(0, remaining) };
    });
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
        .select({ id: trays.id, status: trays.status, shelfLevelId: trays.shelfLevelId })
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
      return { updated: eligible.length, skipped: list.length - eligible.length, harvestLot, trayIds: eligible.map((t) => t.id) };
    });
  });

  /** Annule une validation groupée faite par erreur. */
  app.post<{ Params: { id: string } }>('/sowings/:id/undo', async (req, reply) => {
    const body = undoStepSchema.safeParse(req.body);
    if (!body.success) return invalid(reply, body.error.issues);
    return withTenant(app.db, req.auth.tenantId, async (tx) => ({
      undone: await undoGroup(tx, req.params.id, body.data.trayIds, body.data.step, req.auth.userId),
    }));
  });

  // --- Plateaux : scan et pertes --------------------------------------------

  app.post('/trays/scan', async (req, reply) => {
    const body = scanInputSchema.safeParse(req.body);
    if (!body.success) return invalid(reply, body.error.issues);
    const { code, step, weightGrams, levelCode } = body.data;
    const at = scanTime(body.data.scannedAt);
    return withTenant(app.db, req.auth.tenantId, async (tx) => {
      const level = levelCode && step !== 'harvest' && step !== 'cold' ? await findLevel(tx, levelCode) : undefined;
      const [t] = await tx
        .select({
          id: trays.id,
          status: trays.status,
          shelfLevelId: trays.shelfLevelId,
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
        placeOn: level?.id,
        needsSoak: t.soakHours > 0,
        userId: req.auth.userId,
        weightGrams,
        harvestLot,
        sowing: t.sowing,
      });
      if (refused) throw new HttpError(409, refused, { status: t.status, variety: t.variety });
      return { code, variety: t.variety, step, harvestLot, level: level ? await levelLoad(tx, level) : undefined };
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
      await tx.update(trays).set({ status: 'lost', lossCause: cause, updatedAt: at, shelfLevelId: null }).where(eq(trays.id, t.id));
      await tx.insert(trayEvents).values({ trayId: t.id, lossCause: cause, note, shelfLevelId: t.shelfLevelId, userId: req.auth.userId, at });
      return { code, status: 'lost' };
    });
  });

  /** Annule la dernière étape (ou la perte) enregistrée sur un plateau. */
  app.post('/trays/undo', async (req, reply) => {
    const body = undoTraySchema.safeParse(req.body);
    if (!body.success) return invalid(reply, body.error.issues);
    return withTenant(app.db, req.auth.tenantId, async (tx) => {
      const [t] = await tx.select().from(trays).where(eq(trays.code, body.data.code)).for('update');
      if (!t) throw new HttpError(404, 'tray_not_found');
      const r = await undoLast(tx, t, req.auth.userId);
      const [v] = await tx.select({ name: varieties.name }).from(sowings).innerJoin(varieties, eq(varieties.id, sowings.varietyId)).where(eq(sowings.id, t.sowingId));
      return { code: t.code, variety: v!.name, ...r };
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
          coldDate: sowings.coldDate,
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
            lte(sql`coalesce(${sowings.coldDate}, ${sowings.soakDate}, ${sowings.sowDate})`, date),
            inArray(trays.status, ['planned', 'chilled', 'soaked', 'sown', 'light']),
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
