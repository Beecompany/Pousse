import {
  estimateArrivals,
  type GeoPoint,
  optimizeOrder,
  proofInputSchema,
  routeInputSchema,
  routeSettingsSchema,
  routeUpdateSchema,
  STAFF_ROLES,
  windowEnd,
} from '@pousse/shared';
import { and, asc, eq, inArray, isNull, notInArray, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { type Tx, withTenant } from '../db/client';
import { customers, deliveryProofs, deliveryRoutes, memberships, orders, tenants, users } from '../db/schema';
import { todayIso } from '../lib/dates';
import { deliverOrder } from '../lib/delivery';
import { HttpError } from '../lib/errors';
import { farmOf } from '../lib/farm';
import { geocode, mapsLink } from '../lib/geocode';
import { orderLinesOf } from '../lib/orders';

const isIsoDate = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
const ROUTABLE = ['confirmed', 'prepared', 'delivered', 'invoiced'] as const;

const stopFields = {
  id: orders.id,
  number: orders.number,
  status: orders.status,
  routeId: orders.routeId,
  stopPosition: orders.stopPosition,
  eta: orders.eta,
  deliveredAt: orders.deliveredAt,
  deliveryNoteNumber: orders.deliveryNoteNumber,
  customerId: customers.id,
  customer: customers.name,
  address: customers.deliveryAddress,
  billingAddress: customers.billingAddress,
  postalCode: customers.postalCode,
  city: customers.city,
  phone: customers.phone,
  zone: customers.zone,
  deliveryWindow: customers.deliveryWindow,
  lat: customers.latitude,
  lng: customers.longitude,
};

async function stopsOf(tx: Tx, where: ReturnType<typeof and>) {
  const rows = await tx
    .select(stopFields)
    .from(orders)
    .innerJoin(customers, eq(customers.id, orders.customerId))
    .where(where)
    .orderBy(asc(orders.stopPosition), asc(customers.name));
  const proofs = rows.length
    ? await tx
        .select({ orderId: deliveryProofs.orderId, recipient: deliveryProofs.recipient, at: deliveryProofs.at })
        .from(deliveryProofs)
        .where(inArray(deliveryProofs.orderId, rows.map((r) => r.id)))
    : [];
  return rows.map(({ billingAddress, ...r }) => {
    const end = windowEnd(r.deliveryWindow);
    return {
      ...r,
      address: r.address || billingAddress,
      late: Boolean(end && r.eta && r.eta > end),
      proof: proofs.find((p) => p.orderId === r.id) ?? null,
    };
  });
}

/**
 * Calcule l'ordre des arrêts et les heures estimées, puis les enregistre.
 * Les clients sans coordonnées sont placés en fin de tournée, sans heure.
 */
async function planRoute(tx: Tx, routeId: string, orderIds: string[], optimize: boolean) {
  const [route] = await tx.select().from(deliveryRoutes).where(eq(deliveryRoutes.id, routeId));
  if (!route) throw new HttpError(404, 'not_found');
  const rows = await tx
    .select({ id: orders.id, date: orders.deliveryDate, status: orders.status, routeId: orders.routeId, lat: customers.latitude, lng: customers.longitude })
    .from(orders)
    .innerJoin(customers, eq(customers.id, orders.customerId))
    .where(inArray(orders.id, orderIds));
  if (rows.length !== new Set(orderIds).size) throw new HttpError(400, 'invalid_input');
  for (const r of rows) {
    if (r.date !== route.date || !(ROUTABLE as readonly string[]).includes(r.status)) throw new HttpError(409, 'order_not_routable');
    if (r.routeId && r.routeId !== route.id) throw new HttpError(409, 'order_in_other_route');
  }
  const { tenant } = await farmOf(tx);
  const byId = new Map(rows.map((r) => [r.id, r]));
  const located = orderIds.filter((id) => byId.get(id)!.lat !== null && byId.get(id)!.lng !== null);
  const unlocated = orderIds.filter((id) => !located.includes(id));
  const pt = (id: string): GeoPoint => ({ lat: byId.get(id)!.lat!, lng: byId.get(id)!.lng! });
  const depot: GeoPoint | null = tenant.depotLat !== null && tenant.depotLng !== null ? { lat: tenant.depotLat, lng: tenant.depotLng } : null;
  let ordered = located;
  if (optimize && located.length > 1) {
    const start = depot ?? pt(located[0]!);
    ordered = optimizeOrder(start, located.map(pt), { returnToDepot: Boolean(depot), first: depot ? [] : [0] }).map((i) => located[i]!);
  }
  const est = located.length ? estimateArrivals(depot ?? pt(ordered[0]!), ordered.map(pt), route.startTime) : null;
  // Libère les commandes retirées de la tournée.
  await tx
    .update(orders)
    .set({ routeId: null, stopPosition: null, eta: null })
    .where(and(eq(orders.routeId, route.id), notInArray(orders.id, orderIds)));
  const all = [...ordered, ...unlocated];
  for (const [i, id] of all.entries()) {
    await tx
      .update(orders)
      .set({ routeId: route.id, stopPosition: i + 1, eta: i < ordered.length ? (est?.arrivals[i] ?? null) : null })
      .where(eq(orders.id, id));
  }
  await tx
    .update(deliveryRoutes)
    .set({ distanceKm: est && depot ? est.km : null, endTime: est && depot ? est.endAt : null })
    .where(eq(deliveryRoutes.id, route.id));
}

async function routeView(tx: Tx, routeId: string, withLines = false) {
  const [r] = await tx
    .select({ route: deliveryRoutes, driver: users.name })
    .from(deliveryRoutes)
    .leftJoin(users, eq(users.id, deliveryRoutes.driverId))
    .where(eq(deliveryRoutes.id, routeId));
  if (!r) throw new HttpError(404, 'not_found');
  const stops = await stopsOf(tx, and(eq(orders.routeId, routeId)));
  const { tenant } = await farmOf(tx);
  const depot = tenant.depotLat !== null && tenant.depotLng !== null ? { lat: tenant.depotLat, lng: tenant.depotLng } : null;
  const pending = stops.filter((s) => s.status === 'confirmed' || s.status === 'prepared');
  const link = mapsLink(depot, pending.filter((s) => s.lat !== null).map((s) => ({ lat: s.lat!, lng: s.lng! })));
  const lines = withLines ? await orderLinesOf(tx, stops.map((s) => s.id)) : [];
  return {
    ...r.route,
    driver: r.driver,
    mapsLink: link,
    stops: withLines ? stops.map((s) => ({ ...s, lines: lines.filter((l) => l.orderId === s.id) })) : stops,
  };
}

/** Tournées optimisées et appli du livreur (M10, décision Q10). */
export async function deliveryRouteRoutes(app: FastifyInstance) {
  app.addHook('preHandler', app.requireAuth);
  app.addHook('preHandler', async (req) => {
    if (!STAFF_ROLES.includes(req.auth.role)) throw new HttpError(403, 'forbidden');
  });
  const ownerOnly = async (req: { auth: { role: string } }) => {
    if (req.auth.role !== 'owner') throw new HttpError(403, 'forbidden');
  };

  // --- Réglages : dépôt et heure de départ -----------------------------------

  app.get('/settings/routes', async (req) =>
    withTenant(app.db, req.auth.tenantId, async (tx) => {
      const { tenant: t } = await farmOf(tx);
      return { depotLat: t.depotLat, depotLng: t.depotLng, routeStartTime: t.routeStartTime };
    }),
  );

  app.put('/settings/routes', { preHandler: ownerOnly }, async (req) => {
    const body = routeSettingsSchema.safeParse(req.body);
    if (!body.success) throw new HttpError(400, 'invalid_input', { issues: body.error.issues });
    await withTenant(app.db, req.auth.tenantId, (tx) => tx.update(tenants).set(body.data).where(eq(tenants.id, req.auth.tenantId)));
    return { ok: true };
  });

  /** Position de l'adresse de la ferme, proposée comme dépôt (rien n'est enregistré). */
  app.post('/settings/routes/locate', { preHandler: ownerOnly }, async (req) => {
    const { party } = await withTenant(app.db, req.auth.tenantId, farmOf);
    if (!party.address || !party.city) throw new HttpError(422, 'farm_address_missing');
    const point = await geocode(party.address, party.postalCode, party.city, party.country, app.fetchFn).catch(() => null);
    if (!point) throw new HttpError(422, 'geocode_failed');
    return point;
  });

  /** Localise l'adresse de livraison d'un client (geo.admin.ch ou BAN). */
  app.post<{ Params: { id: string } }>('/customers/:id/geocode', { preHandler: ownerOnly }, async (req) => {
    const c = await withTenant(app.db, req.auth.tenantId, async (tx) => {
      const [row] = await tx.select().from(customers).where(eq(customers.id, req.params.id));
      if (!row) throw new HttpError(404, 'not_found');
      return row;
    });
    const point = await geocode(c.deliveryAddress || c.billingAddress, c.postalCode, c.city, c.country).catch(() => null);
    if (!point) throw new HttpError(422, 'geocode_failed');
    await withTenant(app.db, req.auth.tenantId, (tx) =>
      tx.update(customers).set({ latitude: point.lat, longitude: point.lng }).where(eq(customers.id, c.id)),
    );
    return point;
  });

  // --- Tournées ---------------------------------------------------------------

  app.get<{ Querystring: { date?: string } }>('/routes', async (req) => {
    const date = req.query.date ?? todayIso();
    if (!isIsoDate(date)) throw new HttpError(400, 'invalid_input');
    return withTenant(app.db, req.auth.tenantId, async (tx) => {
      const list = await tx.select({ id: deliveryRoutes.id }).from(deliveryRoutes).where(eq(deliveryRoutes.date, date)).orderBy(asc(deliveryRoutes.name));
      const routes = [];
      for (const r of list) routes.push(await routeView(tx, r.id));
      const unrouted = await stopsOf(tx, and(eq(orders.deliveryDate, date), isNull(orders.routeId), inArray(orders.status, ['confirmed', 'prepared'])));
      const drivers = await tx
        .select({ id: users.id, name: users.name, role: memberships.role })
        .from(memberships)
        .innerJoin(users, eq(users.id, memberships.userId))
        .where(and(eq(memberships.tenantId, req.auth.tenantId), inArray(memberships.role, ['owner', 'driver', 'packer'])))
        .orderBy(asc(users.name));
      return { date, routes, unrouted, drivers };
    });
  });

  app.post('/routes', { preHandler: ownerOnly }, async (req, reply) => {
    const body = routeInputSchema.safeParse(req.body);
    if (!body.success) throw new HttpError(400, 'invalid_input', { issues: body.error.issues });
    const view = await withTenant(app.db, req.auth.tenantId, async (tx) => {
      const { tenant } = await farmOf(tx);
      const [r] = await tx
        .insert(deliveryRoutes)
        .values({ date: body.data.date, name: body.data.name, driverId: body.data.driverId, startTime: body.data.startTime ?? tenant.routeStartTime })
        .returning();
      await planRoute(tx, r!.id, body.data.orderIds, body.data.optimize);
      return routeView(tx, r!.id);
    });
    return reply.code(201).send(view);
  });

  /** Une tournée par zone pour les commandes du jour non encore attribuées. */
  app.post('/routes/auto', { preHandler: ownerOnly }, async (req) => {
    const body = z.object({ date: z.iso.date() }).safeParse(req.body);
    if (!body.success) throw new HttpError(400, 'invalid_input');
    return withTenant(app.db, req.auth.tenantId, async (tx) => {
      const { tenant } = await farmOf(tx);
      const open = await stopsOf(tx, and(eq(orders.deliveryDate, body.data.date), isNull(orders.routeId), inArray(orders.status, ['confirmed', 'prepared'])));
      const zones = new Map<string, string[]>();
      for (const s of open) zones.set(s.zone ?? '', [...(zones.get(s.zone ?? '') ?? []), s.id]);
      const created = [];
      for (const [zone, ids] of zones) {
        const [r] = await tx
          .insert(deliveryRoutes)
          .values({ date: body.data.date, name: zone || 'Tournée', startTime: tenant.routeStartTime })
          .returning();
        await planRoute(tx, r!.id, ids, true);
        created.push(await routeView(tx, r!.id));
      }
      return { created };
    });
  });

  app.put<{ Params: { id: string } }>('/routes/:id', { preHandler: ownerOnly }, async (req) => {
    const body = routeUpdateSchema.safeParse(req.body);
    if (!body.success) throw new HttpError(400, 'invalid_input', { issues: body.error.issues });
    return withTenant(app.db, req.auth.tenantId, async (tx) => {
      const [r] = await tx.select().from(deliveryRoutes).where(eq(deliveryRoutes.id, req.params.id)).for('update');
      if (!r) throw new HttpError(404, 'not_found');
      const { orderIds, optimize, ...fields } = body.data;
      if (Object.keys(fields).length) await tx.update(deliveryRoutes).set(fields).where(eq(deliveryRoutes.id, r.id));
      const current = orderIds ?? (await tx.select({ id: orders.id }).from(orders).where(eq(orders.routeId, r.id)).orderBy(asc(orders.stopPosition))).map((o) => o.id);
      await planRoute(tx, r.id, current, optimize ?? orderIds === undefined);
      return routeView(tx, r.id);
    });
  });

  app.delete<{ Params: { id: string } }>('/routes/:id', { preHandler: ownerOnly }, async (req) => {
    await withTenant(app.db, req.auth.tenantId, async (tx) => {
      await tx.update(orders).set({ routeId: null, stopPosition: null, eta: null }).where(eq(orders.routeId, req.params.id));
      await tx.delete(deliveryRoutes).where(eq(deliveryRoutes.id, req.params.id));
    });
    return { ok: true };
  });

  // --- Appli du livreur -------------------------------------------------------

  /** Tournées du jour du livreur connecté (toutes pour le dirigeant). */
  app.get<{ Querystring: { date?: string } }>('/driver/routes', async (req) => {
    const date = req.query.date ?? todayIso();
    if (!isIsoDate(date)) throw new HttpError(400, 'invalid_input');
    return withTenant(app.db, req.auth.tenantId, async (tx) => {
      const list = await tx
        .select({ id: deliveryRoutes.id })
        .from(deliveryRoutes)
        .where(and(eq(deliveryRoutes.date, date), req.auth.role === 'owner' ? undefined : eq(deliveryRoutes.driverId, req.auth.userId)))
        .orderBy(asc(deliveryRoutes.startTime), asc(deliveryRoutes.name));
      const out = [];
      for (const r of list) out.push(await routeView(tx, r.id, true));
      return out;
    });
  });

  app.post<{ Params: { id: string } }>('/routes/:id/start', async (req) =>
    withTenant(app.db, req.auth.tenantId, async (tx) => {
      const [r] = await tx.update(deliveryRoutes).set({ status: 'in_progress' }).where(eq(deliveryRoutes.id, req.params.id)).returning();
      if (!r) throw new HttpError(404, 'not_found');
      return { status: r.status };
    }),
  );

  /** Livraison avec preuve : signature, photo, nom, position GPS, refus. */
  app.post<{ Params: { id: string } }>('/orders/:id/proof', { bodyLimit: 8 * 1024 * 1024 }, async (req, reply) => {
    const body = proofInputSchema.safeParse(req.body);
    if (!body.success) throw new HttpError(400, 'invalid_input', { issues: body.error.issues });
    const d = body.data;
    if (!d.signature && !d.photo) throw new HttpError(400, 'proof_required');
    const decode = (u?: string) => (u ? Buffer.from(u.slice(u.indexOf(',') + 1), 'base64') : null);
    const order = await withTenant(app.db, req.auth.tenantId, async (tx) => {
      const o = await deliverOrder(tx, req.params.id, d.lines, undefined);
      await tx.insert(deliveryProofs).values({
        orderId: o.id,
        recipient: d.recipient,
        signaturePng: decode(d.signature),
        photo: decode(d.photo),
        photoType: d.photo ? d.photo.slice(5, d.photo.indexOf(';')) : null,
        latitude: d.latitude,
        longitude: d.longitude,
        note: d.note,
        userId: req.auth.userId,
      });
      // Tournée terminée quand tous ses arrêts sont livrés.
      const [row] = await tx.select({ routeId: orders.routeId }).from(orders).where(eq(orders.id, o.id));
      if (row?.routeId) {
        const left = await tx
          .select({ id: orders.id })
          .from(orders)
          .where(and(eq(orders.routeId, row.routeId), inArray(orders.status, ['confirmed', 'prepared'])));
        await tx
          .update(deliveryRoutes)
          .set({ status: left.length ? 'in_progress' : 'done' })
          .where(eq(deliveryRoutes.id, row.routeId));
      }
      return o;
    });
    return reply.code(201).send(order);
  });

  /** Détails de la preuve de livraison, sans les images. */
  app.get<{ Params: { id: string } }>('/orders/:id/proof', async (req) =>
    withTenant(app.db, req.auth.tenantId, async (tx) => {
      const [p] = await tx
        .select({
          recipient: deliveryProofs.recipient,
          note: deliveryProofs.note,
          at: deliveryProofs.at,
          user: users.name,
          latitude: deliveryProofs.latitude,
          longitude: deliveryProofs.longitude,
          signature: sql<boolean>`${deliveryProofs.signaturePng} is not null`,
          photo: sql<boolean>`${deliveryProofs.photo} is not null`,
        })
        .from(deliveryProofs)
        .innerJoin(users, eq(users.id, deliveryProofs.userId))
        .where(eq(deliveryProofs.orderId, req.params.id));
      if (!p) throw new HttpError(404, 'not_found');
      return p;
    }),
  );

  app.get<{ Params: { id: string; kind: string } }>('/orders/:id/proof/:kind', async (req, reply) => {
    if (req.params.kind !== 'signature' && req.params.kind !== 'photo') throw new HttpError(404, 'not_found');
    const p = await withTenant(app.db, req.auth.tenantId, async (tx) => {
      const [row] = await tx.select().from(deliveryProofs).where(eq(deliveryProofs.orderId, req.params.id));
      return row;
    });
    const data = req.params.kind === 'signature' ? p?.signaturePng : p?.photo;
    if (!p || !data) throw new HttpError(404, 'not_found');
    return reply.type(req.params.kind === 'signature' ? 'image/png' : (p.photoType ?? 'image/jpeg')).header('cache-control', 'private, max-age=86400').send(data);
  });
}
