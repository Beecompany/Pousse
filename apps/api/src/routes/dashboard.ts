import { bpTargetsSchema, costSettingsSchema, monthEnd, monthsBetween, round2, type Role } from '@pousse/shared';
import { and, asc, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { type Tx, withTenant } from '../db/client';
import { bpTargets, invoices, tenants } from '../db/schema';
import { periodFigures } from '../lib/dashboard';
import { todayIso } from '../lib/dates';
import { HttpError } from '../lib/errors';
import { farmOf } from '../lib/farm';

const isIsoDate = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
const canRead = (r: Role) => r === 'owner' || r === 'accountant';

async function settingsOf(tx: Tx, months: number) {
  const { tenant: t } = await farmOf(tx);
  return { labourHourlyRate: t.labourHourlyRate, labourMinutesPerTray: t.labourMinutesPerTray, overhead: t.monthlyOverhead * months };
}

/** Nombre de mois (fractionnaire) couverts par une période, pour les frais fixes. */
const monthsIn = (from: string, to: string) => (Date.parse(to) - Date.parse(from) + 86_400_000) / (86_400_000 * 30.4375);

/** Tableau de bord et finances (M12, décision Q20). */
export async function dashboardRoutes(app: FastifyInstance) {
  app.addHook('preHandler', app.requireAuth);
  app.addHook('preHandler', async (req) => {
    if (!canRead(req.auth.role)) throw new HttpError(403, 'forbidden');
    if (req.method !== 'GET' && req.auth.role !== 'owner') throw new HttpError(403, 'forbidden');
  });

  app.get<{ Querystring: { from?: string; to?: string } }>('/dashboard', async (req) => {
    const to = req.query.to ?? todayIso();
    const from = req.query.from ?? `${to.slice(0, 7)}-01`;
    if (!isIsoDate(from) || !isIsoDate(to) || from > to) throw new HttpError(400, 'invalid_input');
    return withTenant(app.db, req.auth.tenantId, async (tx) => {
      const figures = await periodFigures(tx, from, to, await settingsOf(tx, monthsIn(from, to)));
      const today = todayIso();
      const [recv] = await tx
        .select({
          open: sql<number>`coalesce(sum(${invoices.totalInclVat} - ${invoices.paidAmount}), 0)::float`,
          overdue: sql<number>`coalesce(sum(${invoices.totalInclVat} - ${invoices.paidAmount}) filter (where ${invoices.dueDate} < ${today}::date), 0)::float`,
        })
        .from(invoices)
        .where(and(eq(invoices.kind, 'invoice'), inArray(invoices.status, ['issued', 'partially_paid'])));
      const months = monthsBetween(from, to);
      const targets = await tx.select().from(bpTargets).where(inArray(bpTargets.month, months));
      const bp = {
        revenue: round2(targets.reduce((a, x) => a + x.revenue, 0)),
        trays: targets.reduce((a, x) => a + x.trays, 0),
        costs: round2(targets.reduce((a, x) => a + x.costs, 0)),
      };
      return { from, to, ...figures, receivables: { open: round2(recv?.open ?? 0), overdue: round2(recv?.overdue ?? 0) }, bp };
    });
  });

  /** Série mensuelle réel / BP (12 mois par défaut). */
  app.get<{ Querystring: { from?: string; to?: string } }>('/dashboard/monthly', async (req) => {
    const to = req.query.to ?? todayIso();
    const from = req.query.from ?? `${Number(to.slice(0, 4)) - 1}-${to.slice(5, 7)}-01`;
    if (!isIsoDate(from) || !isIsoDate(to) || from > to) throw new HttpError(400, 'invalid_input');
    const months = monthsBetween(from, to).slice(-24);
    return withTenant(app.db, req.auth.tenantId, async (tx) => {
      const targets = await tx.select().from(bpTargets).where(inArray(bpTargets.month, months));
      const s = await settingsOf(tx, 1);
      const out = [];
      for (const m of months) {
        const f = await periodFigures(tx, `${m}-01`, monthEnd(m), s);
        const t = targets.find((x) => x.month === m);
        out.push({
          month: m,
          revenue: f.sales.revenue,
          costs: f.costs.total,
          margin: f.margin.amount,
          traysHarvested: f.production.traysHarvested,
          bpRevenue: t?.revenue ?? null,
          bpCosts: t?.costs ?? null,
          bpTrays: t?.trays ?? null,
        });
      }
      return out;
    });
  });

  app.get('/settings/costs', async (req) =>
    withTenant(app.db, req.auth.tenantId, async (tx) => {
      const { tenant: t } = await farmOf(tx);
      return { labourHourlyRate: t.labourHourlyRate, labourMinutesPerTray: t.labourMinutesPerTray, monthlyOverhead: t.monthlyOverhead };
    }),
  );

  app.put('/settings/costs', async (req) => {
    const body = costSettingsSchema.safeParse(req.body);
    if (!body.success) throw new HttpError(400, 'invalid_input', { issues: body.error.issues });
    await withTenant(app.db, req.auth.tenantId, (tx) => tx.update(tenants).set(body.data).where(eq(tenants.id, req.auth.tenantId)));
    return { ok: true };
  });

  app.get<{ Querystring: { year?: string } }>('/bp-targets', async (req) => {
    const year = req.query.year ?? todayIso().slice(0, 4);
    if (!/^\d{4}$/.test(year)) throw new HttpError(400, 'invalid_input');
    return withTenant(app.db, req.auth.tenantId, (tx) =>
      tx.select().from(bpTargets).where(and(gte(bpTargets.month, `${year}-01`), lte(bpTargets.month, `${year}-12`))).orderBy(asc(bpTargets.month)),
    );
  });

  app.put('/bp-targets', async (req) => {
    const body = bpTargetsSchema.safeParse(req.body);
    if (!body.success) throw new HttpError(400, 'invalid_input', { issues: body.error.issues });
    await withTenant(app.db, req.auth.tenantId, async (tx) => {
      for (const t of body.data.targets) {
        await tx.insert(bpTargets).values(t).onConflictDoUpdate({ target: [bpTargets.tenantId, bpTargets.month], set: { revenue: t.revenue, trays: t.trays, costs: t.costs } });
      }
    });
    return { ok: true, saved: body.data.targets.length };
  });
}

