import {
  canManageCatalog,
  compareLevels,
  levelCode,
  levelName,
  levelOccupancy,
  PLACED_STATUSES,
  placeInputSchema,
  shelfLevelUpdateSchema,
  shelfRackInputSchema,
  STAFF_ROLES,
} from '@pousse/shared';
import { and, eq, inArray, isNotNull } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { withTenant } from '../db/client';
import { shelfLevels, sowings, trayEvents, trays, varieties } from '../db/schema';
import { HttpError } from '../lib/errors';
import { levelLabelsPdf } from '../lib/labels';
import { findLevel, levelLoad } from '../lib/shelves';
import { scanTime } from './production';

const canEdit = async (req: FastifyRequest) => {
  if (!canManageCatalog(req.auth.role)) throw new HttpError(403, 'forbidden');
};

/** Étagères et emplacement des plateaux (décision du 17.12.2026). */
export async function shelfRoutes(app: FastifyInstance) {
  app.addHook('preHandler', app.requireAuth);
  app.addHook('preHandler', async (req) => {
    if (!STAFF_ROLES.includes(req.auth.role)) throw new HttpError(403, 'forbidden');
  });

  /** Niveaux avec les plateaux en place, triés chambre, étagère, niveau. */
  app.get('/shelf-levels', async (req) => {
    const { levels, placed } = await withTenant(app.db, req.auth.tenantId, async (tx) => ({
      levels: await tx.select().from(shelfLevels),
      placed: await tx
        .select({
          shelfLevelId: trays.shelfLevelId,
          code: trays.code,
          status: trays.status,
          placedAt: trays.placedAt,
          variety: varieties.name,
          harvestDate: sowings.harvestDate,
        })
        .from(trays)
        .innerJoin(sowings, eq(sowings.id, trays.sowingId))
        .innerJoin(varieties, eq(varieties.id, sowings.varietyId))
        .where(and(isNotNull(trays.shelfLevelId), inArray(trays.status, [...PLACED_STATUSES]))),
    }));
    return levels.sort(compareLevels).map((l) => {
      const list = placed.filter((p) => p.shelfLevelId === l.id).map(({ shelfLevelId: _s, ...p }) => p);
      list.sort((a, b) => a.harvestDate.localeCompare(b.harvestDate) || a.code.localeCompare(b.code));
      return { ...l, name: levelName(l), trays: list, ...levelOccupancy(list, l.capacity) };
    });
  });

  /** Crée une étagère : un niveau par étage, chacun avec son code QR. */
  app.post('/shelf-levels', { preHandler: canEdit }, async (req, reply) => {
    const body = shelfRackInputSchema.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'invalid_input', issues: body.error.issues });
    const { room, rack, levels, capacity } = body.data;
    const rows = await withTenant(app.db, req.auth.tenantId, async (tx) => {
      const existing = await tx
        .select({ id: shelfLevels.id })
        .from(shelfLevels)
        .where(and(eq(shelfLevels.room, room), eq(shelfLevels.rack, rack)));
      if (existing.length) throw new HttpError(409, 'rack_exists');
      return tx
        .insert(shelfLevels)
        .values(Array.from({ length: levels }, (_, i) => ({ code: levelCode(), room, rack, level: i + 1, capacity })))
        .returning();
    });
    return reply.code(201).send(rows.map((l) => ({ ...l, name: levelName(l) })));
  });

  app.patch<{ Params: { id: string } }>('/shelf-levels/:id', { preHandler: canEdit }, async (req, reply) => {
    const body = shelfLevelUpdateSchema.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'invalid_input', issues: body.error.issues });
    return withTenant(app.db, req.auth.tenantId, async (tx) => {
      const [l] = await tx.update(shelfLevels).set(body.data).where(eq(shelfLevels.id, req.params.id)).returning();
      if (!l) throw new HttpError(404, 'not_found');
      return { ...l, name: levelName(l) };
    });
  });

  /** Étiquettes QR des niveaux (toutes, ou d'une chambre / étagère). */
  app.get<{ Querystring: { room?: string; rack?: string } }>('/shelf-levels/labels.pdf', async (req, reply) => {
    const { room, rack } = req.query;
    const rows = await withTenant(app.db, req.auth.tenantId, (tx) =>
      tx
        .select()
        .from(shelfLevels)
        .where(and(eq(shelfLevels.active, true), room ? eq(shelfLevels.room, room) : undefined, rack ? eq(shelfLevels.rack, rack) : undefined)),
    );
    if (rows.length === 0) return reply.code(404).send({ error: 'not_found' });
    const pdf = await levelLabelsPdf(rows.sort(compareLevels));
    return reply.type('application/pdf').header('content-disposition', 'inline; filename="etiquettes-niveaux.pdf"').send(pdf);
  });

  /** Pose ou déplace un plateau sur un niveau, sans changer d'étape. */
  app.post('/trays/place', async (req, reply) => {
    const body = placeInputSchema.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'invalid_input', issues: body.error.issues });
    const { code } = body.data;
    const at = scanTime(body.data.scannedAt);
    return withTenant(app.db, req.auth.tenantId, async (tx) => {
      const level = await findLevel(tx, body.data.levelCode);
      const [t] = await tx
        .select({ id: trays.id, status: trays.status, variety: varieties.name })
        .from(trays)
        .innerJoin(sowings, eq(sowings.id, trays.sowingId))
        .innerJoin(varieties, eq(varieties.id, sowings.varietyId))
        .where(eq(trays.code, code))
        .for('update', { of: trays });
      if (!t) throw new HttpError(404, 'tray_not_found');
      if (t.status === 'harvested' || t.status === 'lost') throw new HttpError(409, 'closed');
      if (t.status === 'planned' || t.status === 'chilled') throw new HttpError(409, 'not_sown');
      await tx.update(trays).set({ shelfLevelId: level.id, placedAt: at, updatedAt: at }).where(eq(trays.id, t.id));
      await tx.insert(trayEvents).values({ trayId: t.id, shelfLevelId: level.id, note: 'placement', userId: req.auth.userId, at });
      return { code, variety: t.variety, level: await levelLoad(tx, level) };
    });
  });

  /** Où est ce plateau ? */
  app.get<{ Params: { code: string } }>('/trays/:code', async (req) =>
    withTenant(app.db, req.auth.tenantId, async (tx) => {
      const [t] = await tx
        .select({
          code: trays.code,
          status: trays.status,
          placedAt: trays.placedAt,
          variety: varieties.name,
          harvestDate: sowings.harvestDate,
          level: { room: shelfLevels.room, rack: shelfLevels.rack, level: shelfLevels.level },
        })
        .from(trays)
        .innerJoin(sowings, eq(sowings.id, trays.sowingId))
        .innerJoin(varieties, eq(varieties.id, sowings.varietyId))
        .leftJoin(shelfLevels, eq(shelfLevels.id, trays.shelfLevelId))
        .where(eq(trays.code, req.params.code.trim().toUpperCase()));
      if (!t) throw new HttpError(404, 'tray_not_found');
      return { ...t, level: t.level?.room ? levelName(t.level as { room: string; rack: string; level: number }) : null };
    }),
  );
}
