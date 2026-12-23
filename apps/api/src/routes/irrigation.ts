import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import {
  canManageCatalog,
  compareLevels,
  irrigationControllerInputSchema,
  irrigationEventsSchema,
  levelName,
  STAFF_ROLES,
  waterNowSchema,
} from '@pousse/shared';
import { and, desc, eq, gte, inArray, isNull, ne } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { type Tx, withTenant } from '../db/client';
import { irrigationCommands, irrigationControllers, irrigationEvents, shelfLevels, users } from '../db/schema';
import { HttpError } from '../lib/errors';
import { type Controller, controllerProgram, type PendingSms, plannedWaterings, recordIrrigationEvents, touchController } from '../lib/irrigation';
import { normalizePhone, type SmsSender } from '../lib/sms';

const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
/** Jeton d'une carte : producteur.carte.secret (seul le hachage est gardé). */
const newToken = (tenantId: string, id: string) => `${tenantId}.${id}.${randomBytes(24).toString('base64url')}`;
const publicController = ({ tokenHash: _t, ...c }: Controller) => c;

/** Envoie les SMS après la transaction : un échec d'envoi n'annule pas l'enregistrement. */
export async function sendAll(sms: SmsSender, list: PendingSms[]) {
  for (const m of list) {
    for (const raw of m.to) {
      const to = normalizePhone(raw);
      if (to) await sms.send(to, m.text).catch(() => false);
    }
  }
}

/** Arrosage automatique par niveau (note du 17.12.2026, décisions du 22.12). */
export async function irrigationRoutes(app: FastifyInstance) {
  // --- Côté carte (sans session : jeton de la carte) ---------------------------
  async function asController<T>(req: FastifyRequest, fn: (tx: Tx, c: Controller) => Promise<T>) {
    const token = req.headers.authorization?.replace(/^Bearer\s+/i, '') ?? '';
    const [tenantId, id] = token.split('.');
    if (!tenantId || !id || !uuidRe.test(tenantId) || !uuidRe.test(id)) throw new HttpError(401, 'unauthenticated');
    return withTenant(app.db, tenantId, async (tx) => {
      const [c] = await tx.select().from(irrigationControllers).where(eq(irrigationControllers.id, id));
      const ok = c && timingSafeEqual(Buffer.from(c.tokenHash), Buffer.from(sha256(token)));
      if (!c || !ok || !c.active) throw new HttpError(401, 'unauthenticated');
      const back = await touchController(tx, c);
      const result = await fn(tx, c);
      return { result, back };
    });
  }

  /** Programme des 48 prochaines heures. `?version=` : réponse courte s'il n'a pas changé. */
  app.get<{ Querystring: { version?: string } }>('/irrigation/program', async (req) => {
    const { result, back } = await asController(req, (tx, c) => controllerProgram(tx, c));
    await sendAll(app.sms, back);
    if (req.query.version && req.query.version === result.version) return { version: result.version, now: result.now, unchanged: true };
    return result;
  });

  app.post('/irrigation/events', async (req) => {
    const body = irrigationEventsSchema.safeParse(req.body);
    if (!body.success) throw new HttpError(400, 'invalid_input', { issues: body.error.issues });
    const { result, back } = await asController(req, (tx, c) => recordIrrigationEvents(tx, c, body.data.events));
    await sendAll(app.sms, [...back, ...result.sms]);
    return { stored: result.stored };
  });

  // --- Côté équipe -----------------------------------------------------------
  await app.register(async (staff) => {
    staff.addHook('preHandler', app.requireAuth);
    staff.addHook('preHandler', async (req) => {
      if (!STAFF_ROLES.includes(req.auth.role)) throw new HttpError(403, 'forbidden');
    });
    const ownerOnly = async (req: FastifyRequest) => {
      if (req.auth.role !== 'owner') throw new HttpError(403, 'forbidden');
    };
    const canEdit = async (req: FastifyRequest) => {
      if (!canManageCatalog(req.auth.role)) throw new HttpError(403, 'forbidden');
    };

    /** État : cartes, niveaux branchés avec dernier et prochain arrosage, anomalies à traiter. */
    staff.get('/irrigation', async (req) =>
      withTenant(app.db, req.auth.tenantId, async (tx) => {
        const now = new Date();
        const controllers = (await tx.select().from(irrigationControllers)).map(publicController);
        const levels = (await tx.select().from(shelfLevels)).sort(compareLevels);
        const plan = await plannedWaterings(tx, levels, now);
        const recent = await tx
          .select()
          .from(irrigationEvents)
          .where(gte(irrigationEvents.startedAt, new Date(now.getTime() - 7 * 86_400_000)))
          .orderBy(desc(irrigationEvents.startedAt));
        const pending = await tx.select().from(irrigationCommands).where(isNull(irrigationCommands.doneAt));
        const alerts = await tx
          .select({ e: irrigationEvents, controller: irrigationControllers.name, room: shelfLevels.room, rack: shelfLevels.rack, level: shelfLevels.level })
          .from(irrigationEvents)
          .innerJoin(irrigationControllers, eq(irrigationControllers.id, irrigationEvents.controllerId))
          .leftJoin(shelfLevels, eq(shelfLevels.id, irrigationEvents.shelfLevelId))
          .where(and(ne(irrigationEvents.result, 'ok'), isNull(irrigationEvents.acknowledgedAt)))
          .orderBy(desc(irrigationEvents.startedAt));
        return {
          controllers,
          levels: levels.map((l) => {
            const last = recent.find((e) => e.shelfLevelId === l.id);
            return {
              id: l.id,
              name: levelName(l),
              room: l.room,
              rack: l.rack,
              level: l.level,
              active: l.active,
              controllerId: l.irrigationControllerId,
              channel: l.irrigationChannel,
              enabled: l.irrigationEnabled,
              next: plan.get(l.id)?.[0] ?? null,
              plannedToday: plan.get(l.id)?.length ?? 0,
              last: last ? { at: last.startedAt, result: last.result, liters: last.liters } : null,
              manualPending: pending.some((p) => p.shelfLevelId === l.id),
            };
          }),
          alerts: alerts.map((a) => ({
            ...a.e,
            controller: a.controller,
            level: a.room ? levelName({ room: a.room, rack: a.rack!, level: a.level! }) : null,
          })),
        };
      }),
    );

    staff.post('/irrigation/controllers', { preHandler: ownerOnly }, async (req, reply) => {
      const body = irrigationControllerInputSchema.safeParse(req.body);
      if (!body.success) throw new HttpError(400, 'invalid_input', { issues: body.error.issues });
      const res = await withTenant(app.db, req.auth.tenantId, async (tx) => {
        const [c] = await tx.insert(irrigationControllers).values({ ...body.data, tokenHash: 'pending' }).returning();
        const token = newToken(req.auth.tenantId, c!.id);
        await tx.update(irrigationControllers).set({ tokenHash: sha256(token) }).where(eq(irrigationControllers.id, c!.id));
        return { ...publicController(c!), token };
      });
      return reply.code(201).send(res);
    });

    staff.put<{ Params: { id: string } }>('/irrigation/controllers/:id', { preHandler: ownerOnly }, async (req) => {
      const body = irrigationControllerInputSchema.safeParse(req.body);
      if (!body.success) throw new HttpError(400, 'invalid_input', { issues: body.error.issues });
      const c = await withTenant(app.db, req.auth.tenantId, async (tx) => {
        const wired = await tx
          .select({ id: shelfLevels.id, channel: shelfLevels.irrigationChannel })
          .from(shelfLevels)
          .where(eq(shelfLevels.irrigationControllerId, req.params.id));
        const used = Math.max(0, ...wired.map((l) => l.channel ?? 0));
        if (body.data.active && used > body.data.channels) throw new HttpError(409, 'channels_in_use', { channel: used });
        // Carte retirée : ses niveaux sont débranchés et ses demandes d'arrosage oubliées.
        if (!body.data.active && wired.length) {
          const ids = wired.map((l) => l.id);
          await tx.delete(irrigationCommands).where(and(inArray(irrigationCommands.shelfLevelId, ids), isNull(irrigationCommands.doneAt)));
          await tx.update(shelfLevels).set({ irrigationControllerId: null, irrigationChannel: null }).where(inArray(shelfLevels.id, ids));
        }
        const [row] = await tx
          .update(irrigationControllers)
          .set({ ...body.data, ...(body.data.active ? {} : { offline: false }) })
          .where(eq(irrigationControllers.id, req.params.id))
          .returning();
        return row;
      });
      if (!c) throw new HttpError(404, 'not_found');
      return publicController(c);
    });

    /** Nouveau jeton (l'ancien cesse de fonctionner). */
    staff.post<{ Params: { id: string } }>('/irrigation/controllers/:id/token', { preHandler: ownerOnly }, async (req) => {
      const token = newToken(req.auth.tenantId, req.params.id);
      const [c] = await withTenant(app.db, req.auth.tenantId, (tx) =>
        tx.update(irrigationControllers).set({ tokenHash: sha256(token) }).where(eq(irrigationControllers.id, req.params.id)).returning(),
      );
      if (!c) throw new HttpError(404, 'not_found');
      return { token };
    });

    /** Arrosage manuel d'un niveau, pris par la carte en moins d'une minute. */
    staff.post<{ Params: { id: string } }>('/irrigation/levels/:id/water', async (req, reply) => {
      const body = waterNowSchema.safeParse(req.body ?? {});
      if (!body.success) throw new HttpError(400, 'invalid_input');
      const cmd = await withTenant(app.db, req.auth.tenantId, async (tx) => {
        const [l] = await tx.select().from(shelfLevels).where(eq(shelfLevels.id, req.params.id));
        if (!l) throw new HttpError(404, 'not_found');
        if (!l.irrigationControllerId || !l.irrigationChannel) throw new HttpError(409, 'level_not_wired');
        if (!l.irrigationEnabled || !l.active) throw new HttpError(409, 'level_disabled');
        const [c] = await tx
          .insert(irrigationCommands)
          .values({ shelfLevelId: l.id, holdSeconds: (body.data.holdMinutes ?? 5) * 60, requestedBy: req.auth.userId })
          .returning();
        return c;
      });
      return reply.code(201).send(cmd);
    });

    /** Câblage d'un niveau : carte, sortie, et pause pendant un nettoyage. */
    staff.patch<{ Params: { id: string } }>('/irrigation/levels/:id', { preHandler: canEdit }, async (req) => {
      const body = z
        .object({
          controllerId: z.uuid().nullable().optional(),
          channel: z.number().int().min(1).max(32).nullable().optional(),
          enabled: z.boolean().optional(),
        })
        .safeParse(req.body);
      if (!body.success) throw new HttpError(400, 'invalid_input', { issues: body.error.issues });
      const { controllerId, channel, enabled } = body.data;
      return withTenant(app.db, req.auth.tenantId, async (tx) => {
        if (controllerId) {
          const [c] = await tx.select().from(irrigationControllers).where(eq(irrigationControllers.id, controllerId));
          if (!c?.active) throw new HttpError(404, 'controller_not_found');
          if (channel && channel > c.channels) throw new HttpError(400, 'channel_out_of_range');
        }
        if (controllerId && channel) {
          const [taken] = await tx
            .select({ id: shelfLevels.id })
            .from(shelfLevels)
            .where(and(eq(shelfLevels.irrigationControllerId, controllerId), eq(shelfLevels.irrigationChannel, channel), ne(shelfLevels.id, req.params.id)));
          if (taken) throw new HttpError(409, 'channel_taken');
        }
        const [l] = await tx
          .update(shelfLevels)
          .set({
            ...(controllerId !== undefined ? { irrigationControllerId: controllerId } : {}),
            ...(channel !== undefined ? { irrigationChannel: channel } : {}),
            ...(enabled !== undefined ? { irrigationEnabled: enabled } : {}),
          })
          .where(eq(shelfLevels.id, req.params.id))
          .returning();
        if (!l) throw new HttpError(404, 'not_found');
        return { ...l, name: levelName(l) };
      });
    });

    /** Journal des arrosages (7 jours par défaut, ou depuis `from`). */
    staff.get<{ Querystring: { from?: string } }>('/irrigation/events', async (req) => {
      const from = req.query.from && /^\d{4}-\d{2}-\d{2}$/.test(req.query.from) ? new Date(`${req.query.from}T00:00:00Z`) : new Date(Date.now() - 7 * 86_400_000);
      return withTenant(app.db, req.auth.tenantId, async (tx) => {
        const rows = await tx
          .select({ e: irrigationEvents, room: shelfLevels.room, rack: shelfLevels.rack, level: shelfLevels.level, user: users.name })
          .from(irrigationEvents)
          .leftJoin(shelfLevels, eq(shelfLevels.id, irrigationEvents.shelfLevelId))
          .leftJoin(users, eq(users.id, irrigationEvents.acknowledgedBy))
          .where(gte(irrigationEvents.startedAt, from))
          .orderBy(desc(irrigationEvents.startedAt))
          .limit(1000);
        return rows.map((r) => ({ ...r.e, level: r.room ? levelName({ room: r.room, rack: r.rack!, level: r.level! }) : null, acknowledgedByName: r.user }));
      });
    });

    staff.post<{ Params: { id: string } }>('/irrigation/events/:id/ack', async (req) => {
      const body = z.object({ correctiveAction: z.string().trim().min(3).max(1000) }).safeParse(req.body);
      if (!body.success) throw new HttpError(400, 'invalid_input');
      const [e] = await withTenant(app.db, req.auth.tenantId, (tx) =>
        tx
          .update(irrigationEvents)
          .set({ correctiveAction: body.data.correctiveAction, acknowledgedBy: req.auth.userId, acknowledgedAt: new Date() })
          .where(and(eq(irrigationEvents.id, req.params.id), ne(irrigationEvents.result, 'ok')))
          .returning(),
      );
      if (!e) throw new HttpError(404, 'not_found');
      return e;
    });

    /** Programme d'une carte vu depuis la tablette (contrôle, sans la toucher). */
    staff.get<{ Params: { id: string } }>('/irrigation/controllers/:id/program', async (req) =>
      withTenant(app.db, req.auth.tenantId, async (tx) => {
        const [c] = await tx.select().from(irrigationControllers).where(eq(irrigationControllers.id, req.params.id));
        if (!c) throw new HttpError(404, 'not_found');
        return controllerProgram(tx, c);
      }),
    );
  });
}
