import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import {
  addDays,
  checklistInputSchema,
  hygieneRecordSchema,
  isChecklistDue,
  periodStart,
  sensorIngestSchema,
  sensorInputSchema,
  STAFF_ROLES,
} from '@pousse/shared';
import { and, asc, desc, eq, gte, inArray, isNull, lte, ne } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { withTenant } from '../db/client';
import { hygieneChecklists, hygieneRecords, irrigationControllers, irrigationEvents, sensorAlerts, sensors, shelfLevels, users } from '../db/schema';
import { todayIso } from '../lib/dates';
import { HttpError } from '../lib/errors';
import { lastReadings, recordReading, toIso } from '../lib/sensors';

const isIsoDate = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

/** Jeton d'un capteur : producteur.capteur.secret (seul le hachage est gardé). */
const newToken = (tenantId: string, sensorId: string) => `${tenantId}.${sensorId}.${randomBytes(24).toString('base64url')}`;

const csvCell = (v: string | number | boolean | null | undefined) => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

const publicSensor = ({ tokenHash: _t, ...s }: typeof sensors.$inferSelect) => s;

/** Autocontrôle (HACCP/PMS) et capteurs (M11, décision Q17). */
export async function hygieneRoutes(app: FastifyInstance) {
  // --- Réception des mesures (sans session : jeton du capteur) ---------------
  app.post('/sensors/ingest', async (req) => {
    const token = req.headers.authorization?.replace(/^Bearer\s+/i, '') ?? '';
    const [tenantId, sensorId] = token.split('.');
    if (!tenantId || !sensorId || !uuidRe.test(tenantId) || !uuidRe.test(sensorId)) throw new HttpError(401, 'unauthenticated');
    const body = sensorIngestSchema.safeParse(req.body);
    if (!body.success) throw new HttpError(400, 'invalid_input', { issues: body.error.issues });
    const readings = ('readings' in body.data ? body.data.readings : [body.data])
      .map((r) => ({ value: r.value, at: new Date(r.at ?? Date.now()).toISOString() }))
      .sort((a, b) => a.at.localeCompare(b.at));
    return withTenant(app.db, tenantId, async (tx) => {
      const [s] = await tx.select().from(sensors).where(eq(sensors.id, sensorId));
      const ok = s && timingSafeEqual(Buffer.from(s.tokenHash), Buffer.from(sha256(token)));
      if (!s || !ok || !s.active) throw new HttpError(401, 'unauthenticated');
      let current = s;
      const events = [];
      for (const r of readings) {
        const e = await recordReading(tx, app.sms, current, r.value, r.at);
        if (e) events.push(e.type);
        [current] = (await tx.select().from(sensors).where(eq(sensors.id, s.id))) as [typeof s];
      }
      return { stored: readings.length, state: current.state, events };
    });
  });

  // --- Routes de l'équipe -------------------------------------------------------
  await app.register(async (staff) => {
    staff.addHook('preHandler', app.requireAuth);
    staff.addHook('preHandler', async (req) => {
      if (!STAFF_ROLES.includes(req.auth.role)) throw new HttpError(403, 'forbidden');
    });
    const ownerOnly = async (req: { auth: { role: string } }) => {
      if (req.auth.role !== 'owner') throw new HttpError(403, 'forbidden');
    };

    // Listes de contrôle
    staff.get('/hygiene/checklists', async (req) =>
      withTenant(app.db, req.auth.tenantId, (tx) => tx.select().from(hygieneChecklists).orderBy(asc(hygieneChecklists.name))),
    );
    staff.post('/hygiene/checklists', { preHandler: ownerOnly }, async (req, reply) => {
      const body = checklistInputSchema.safeParse(req.body);
      if (!body.success) throw new HttpError(400, 'invalid_input', { issues: body.error.issues });
      const [row] = await withTenant(app.db, req.auth.tenantId, (tx) => tx.insert(hygieneChecklists).values(body.data).returning());
      return reply.code(201).send(row);
    });
    staff.put<{ Params: { id: string } }>('/hygiene/checklists/:id', { preHandler: ownerOnly }, async (req) => {
      const body = checklistInputSchema.safeParse(req.body);
      if (!body.success) throw new HttpError(400, 'invalid_input', { issues: body.error.issues });
      const [row] = await withTenant(app.db, req.auth.tenantId, (tx) =>
        tx.update(hygieneChecklists).set(body.data).where(eq(hygieneChecklists.id, req.params.id)).returning(),
      );
      if (!row) throw new HttpError(404, 'not_found');
      return row;
    });

    /** Contrôles du jour : listes dues, faites ou non, et alertes ouvertes. */
    staff.get<{ Querystring: { date?: string } }>('/hygiene/today', async (req) => {
      const date = req.query.date ?? todayIso();
      if (!isIsoDate(date)) throw new HttpError(400, 'invalid_input');
      return withTenant(app.db, req.auth.tenantId, async (tx) => {
        const lists = await tx.select().from(hygieneChecklists).where(eq(hygieneChecklists.active, true)).orderBy(asc(hygieneChecklists.name));
        const records = lists.length
          ? await tx
              .select({ r: hygieneRecords, user: users.name })
              .from(hygieneRecords)
              .innerJoin(users, eq(users.id, hygieneRecords.userId))
              .where(inArray(hygieneRecords.checklistId, lists.map((l) => l.id)))
          : [];
        const checks = lists.map((l) => {
          const start = periodStart(l.frequency, date);
          const rec = records.find((x) => x.r.checklistId === l.id && x.r.periodStart === start);
          return {
            ...l,
            periodStart: start,
            due: isChecklistDue(l.frequency, date) || !rec,
            record: rec ? { ...rec.r, results: JSON.parse(rec.r.results) as Array<{ item: string; ok: boolean }>, user: rec.user } : null,
          };
        });
        const alerts = await tx
          .select({ a: sensorAlerts, sensor: sensors.name })
          .from(sensorAlerts)
          .innerJoin(sensors, eq(sensors.id, sensorAlerts.sensorId))
          .where(isNull(sensorAlerts.acknowledgedAt))
          .orderBy(desc(sensorAlerts.startedAt));
        return { date, checks, alerts: alerts.map((x) => ({ ...x.a, sensor: x.sensor })) };
      });
    });

    staff.post('/hygiene/records', async (req, reply) => {
      const body = hygieneRecordSchema.safeParse(req.body);
      if (!body.success) throw new HttpError(400, 'invalid_input', { issues: body.error.issues });
      const d = body.data;
      const row = await withTenant(app.db, req.auth.tenantId, async (tx) => {
        const [l] = await tx.select().from(hygieneChecklists).where(eq(hygieneChecklists.id, d.checklistId));
        if (!l) throw new HttpError(404, 'not_found');
        const values = {
          checklistId: l.id,
          periodStart: periodStart(l.frequency, d.date),
          date: d.date,
          results: JSON.stringify(d.results),
          allOk: d.results.every((r) => r.ok),
          note: d.note ?? null,
          correctiveAction: d.correctiveAction ?? null,
          userId: req.auth.userId,
          at: new Date(),
        };
        const [r] = await tx
          .insert(hygieneRecords)
          .values(values)
          .onConflictDoUpdate({ target: [hygieneRecords.checklistId, hygieneRecords.periodStart], set: values })
          .returning();
        return r!;
      });
      return reply.code(201).send(row);
    });

    /** Registre d'autocontrôle (contrôles et alertes) en CSV pour l'inspection. */
    staff.get<{ Querystring: { from?: string; to?: string } }>('/hygiene/register.csv', async (req, reply) => {
      const { from, to } = req.query;
      if (!isIsoDate(from) || !isIsoDate(to)) throw new HttpError(400, 'invalid_input');
      const { recs, alerts, watering } = await withTenant(app.db, req.auth.tenantId, async (tx) => ({
        recs: await tx
          .select({ r: hygieneRecords, list: hygieneChecklists.name, user: users.name })
          .from(hygieneRecords)
          .innerJoin(hygieneChecklists, eq(hygieneChecklists.id, hygieneRecords.checklistId))
          .innerJoin(users, eq(users.id, hygieneRecords.userId))
          .where(and(gte(hygieneRecords.date, from), lte(hygieneRecords.date, to)))
          .orderBy(asc(hygieneRecords.date)),
        alerts: await tx
          .select({ a: sensorAlerts, sensor: sensors.name, user: users.name })
          .from(sensorAlerts)
          .innerJoin(sensors, eq(sensors.id, sensorAlerts.sensorId))
          .leftJoin(users, eq(users.id, sensorAlerts.acknowledgedBy))
          .where(and(gte(sensorAlerts.startedAt, `${from}T00:00:00Z`), lte(sensorAlerts.startedAt, `${addDays(to, 1)}T00:00:00Z`)))
          .orderBy(asc(sensorAlerts.startedAt)),
        // Anomalies d'arrosage automatique (pas d'eau, pas de vidange, fuite).
        watering: await tx
          .select({ e: irrigationEvents, controller: irrigationControllers.name, room: shelfLevels.room, rack: shelfLevels.rack, level: shelfLevels.level, user: users.name })
          .from(irrigationEvents)
          .innerJoin(irrigationControllers, eq(irrigationControllers.id, irrigationEvents.controllerId))
          .leftJoin(shelfLevels, eq(shelfLevels.id, irrigationEvents.shelfLevelId))
          .leftJoin(users, eq(users.id, irrigationEvents.acknowledgedBy))
          .where(
            and(
              ne(irrigationEvents.result, 'ok'),
              gte(irrigationEvents.startedAt, new Date(`${from}T00:00:00Z`)),
              lte(irrigationEvents.startedAt, new Date(`${addDays(to, 1)}T00:00:00Z`)),
            ),
          )
          .orderBy(asc(irrigationEvents.startedAt)),
      }));
      const out = [['Date', 'Type', 'Objet', 'Conforme', 'Détail', 'Mesure corrective', 'Par'].join(';')];
      for (const { r, list, user } of recs) {
        const failed = (JSON.parse(r.results) as Array<{ item: string; ok: boolean }>).filter((x) => !x.ok).map((x) => x.item);
        out.push([r.date, 'Contrôle', list, r.allOk ? 'oui' : 'non', [failed.join(', '), r.note].filter(Boolean).join(' · '), r.correctiveAction, user].map(csvCell).join(';'));
      }
      for (const { a, sensor, user } of alerts) {
        const start = toIso(a.startedAt)!;
        const end = toIso(a.endedAt);
        const detail = `${a.kind}${a.value !== null ? ` ${a.value}` : ''} du ${start.slice(0, 16)}${end ? ` au ${end.slice(0, 16)}` : ''}`;
        out.push([start.slice(0, 10), 'Alerte capteur', sensor, 'non', detail, a.correctiveAction, user].map(csvCell).join(';'));
      }
      for (const { e, controller, room, rack, level, user } of watering) {
        const start = e.startedAt.toISOString();
        const where = room ? `${room} · ${rack} · niveau ${level}` : controller;
        out.push([start.slice(0, 10), 'Alerte arrosage', where, 'non', `${e.result} le ${start.slice(0, 16)}`, e.correctiveAction, user].map(csvCell).join(';'));
      }
      out.sort((x, y) => (x.startsWith('Date') ? -1 : y.startsWith('Date') ? 1 : x.localeCompare(y)));
      return reply
        .type('text/csv; charset=utf-8')
        .header('content-disposition', `attachment; filename="autocontrole-${from}-${to}.csv"`)
        .send('﻿' + out.join('\r\n') + '\r\n');
    });

    // Capteurs
    staff.get('/sensors', async (req) =>
      withTenant(app.db, req.auth.tenantId, async (tx) => {
        const list = await tx.select().from(sensors).orderBy(asc(sensors.name));
        const out = [];
        for (const s of list) out.push({ ...publicSensor(s), readings: (await lastReadings(tx, s.id, 288)).reverse() });
        return out;
      }),
    );

    staff.post('/sensors', { preHandler: ownerOnly }, async (req, reply) => {
      const body = sensorInputSchema.safeParse(req.body);
      if (!body.success) throw new HttpError(400, 'invalid_input', { issues: body.error.issues });
      const res = await withTenant(app.db, req.auth.tenantId, async (tx) => {
        const [s] = await tx.insert(sensors).values({ ...body.data, tokenHash: 'pending' }).returning();
        const token = newToken(req.auth.tenantId, s!.id);
        await tx.update(sensors).set({ tokenHash: sha256(token) }).where(eq(sensors.id, s!.id));
        return { ...publicSensor(s!), token };
      });
      return reply.code(201).send(res);
    });

    staff.put<{ Params: { id: string } }>('/sensors/:id', { preHandler: ownerOnly }, async (req) => {
      const body = sensorInputSchema.safeParse(req.body);
      if (!body.success) throw new HttpError(400, 'invalid_input', { issues: body.error.issues });
      const [s] = await withTenant(app.db, req.auth.tenantId, (tx) => tx.update(sensors).set(body.data).where(eq(sensors.id, req.params.id)).returning());
      if (!s) throw new HttpError(404, 'not_found');
      return publicSensor(s);
    });

    /** Nouveau jeton (l'ancien cesse de fonctionner). */
    staff.post<{ Params: { id: string } }>('/sensors/:id/token', { preHandler: ownerOnly }, async (req) => {
      const token = newToken(req.auth.tenantId, req.params.id);
      const [s] = await withTenant(app.db, req.auth.tenantId, (tx) =>
        tx.update(sensors).set({ tokenHash: sha256(token) }).where(eq(sensors.id, req.params.id)).returning(),
      );
      if (!s) throw new HttpError(404, 'not_found');
      return { token };
    });

    staff.post<{ Params: { id: string } }>('/sensor-alerts/:id/ack', async (req) => {
      const body = z.object({ correctiveAction: z.string().trim().min(3).max(1000) }).safeParse(req.body);
      if (!body.success) throw new HttpError(400, 'invalid_input');
      const [a] = await withTenant(app.db, req.auth.tenantId, (tx) =>
        tx
          .update(sensorAlerts)
          .set({ correctiveAction: body.data.correctiveAction, acknowledgedBy: req.auth.userId, acknowledgedAt: new Date() })
          .where(eq(sensorAlerts.id, req.params.id))
          .returning(),
      );
      if (!a) throw new HttpError(404, 'not_found');
      return a;
    });
  });
}
