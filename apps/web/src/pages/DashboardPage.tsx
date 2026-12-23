import { addDays, monthEnd } from '@pousse/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Gauge, Kpi, Kpis, Meter } from '../components/ui';
import { api } from '../lib/api';
import { todayIso } from '../lib/format';
import { chf, errorText } from '../lib/sales';

interface MarginRow {
  key: string;
  name: string;
  revenue: number;
  grams: number;
  cost: number;
  margin: number;
  marginRate: number | null;
}
interface Dashboard {
  from: string;
  to: string;
  production: { traysSown: number; traysHarvested: number; gramsHarvested: number; losses: Array<{ cause: string; trays: number }> };
  varieties: Array<{
    varietyId: string;
    name: string;
    traysSown: number;
    traysHarvested: number;
    traysLost: number;
    gramsHarvested: number;
    yieldRate: number | null;
    lossRate: number | null;
    seedCost: number;
    consumableCost: number;
    labourCost: number;
    overheadCost: number;
    totalCost: number;
    costPerHarvestedTray: number | null;
  }>;
  sales: { revenue: number; orders: number; grams: number };
  costs: { production: number; packaging: number; total: number };
  margin: { amount: number; rate: number | null };
  byVariety: MarginRow[];
  byCustomer: MarginRow[];
  receivables: { open: number; overdue: number };
  bp: { revenue: number; trays: number; costs: number };
  missingCosts: string[];
  estimatedCosts: string[];
  uncostedVarieties: string[];
}
interface Month {
  month: string;
  revenue: number;
  costs: number;
  margin: number;
  traysHarvested: number;
  bpRevenue: number | null;
  bpCosts: number | null;
  bpTrays: number | null;
}

const pct = (n: number | null) => (n === null ? '–' : `${n.toLocaleString('fr-CH', { maximumFractionDigits: 1 })} %`);
const kg = (g: number) => `${(g / 1000).toLocaleString('fr-CH', { maximumFractionDigits: 1 })} kg`;
const monthLabel = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('fr-CH', { month: 'short', year: '2-digit', timeZone: 'UTC' });

type Range = 'month' | 'last30' | 'year';
function rangeOf(r: Range): { from: string; to: string } {
  const today = todayIso();
  if (r === 'month') return { from: `${today.slice(0, 7)}-01`, to: monthEnd(today.slice(0, 7)) };
  if (r === 'year') return { from: `${today.slice(0, 4)}-01-01`, to: `${today.slice(0, 4)}-12-31` };
  return { from: addDays(today, -29), to: today };
}

/** Tableau de bord : production, coût de revient, marges, réel / BP (M12). */
export function DashboardPage({ canEdit }: { canEdit: boolean }) {
  const { t } = useTranslation();
  const [range, setRange] = useState<Range>('month');
  const { from, to } = rangeOf(range);
  const d = useQuery({ queryKey: ['dashboard', from, to], queryFn: () => api<Dashboard>(`/dashboard?from=${from}&to=${to}`) });
  const months = useQuery({ queryKey: ['dashboard-monthly'], queryFn: () => api<Month[]>('/dashboard/monthly') });

  return (
    <section>
      <div className="row">
        <h1>{t('dashboard.title')}</h1>
        <div className="segmented">
          {(['month', 'last30', 'year'] as const).map((r) => (
            <button key={r} className={range === r ? '' : 'secondary'} onClick={() => setRange(r)}>{t(`dashboard.range.${r}`)}</button>
          ))}
        </div>
      </div>
      {d.isLoading && <p>{t('common.loading')}</p>}
      {d.isError && <p className="error">{errorText(t, d.error)}</p>}
      {d.data && <Figures d={d.data} months={months.data ?? []} />}
      <h2>{t('dashboard.monthly')}</h2>
      {months.data && <MonthlyChart data={months.data} />}
      {months.data && <MonthlyTable data={months.data} />}
      {canEdit && <CostSettingsForm />}
      {canEdit && <BpTargetsForm />}
    </section>
  );
}

function Figures({ d, months }: { d: Dashboard; months: Month[] }) {
  const { t } = useTranslation();
  const past = months.filter((m) => m.month <= todayIso().slice(0, 7)).slice(-12);
  const trend = (pick: (m: Month) => number) => past.map(pick);
  const goal = d.bp.revenue ? Math.round((d.sales.revenue / d.bp.revenue) * 100) : null;
  const lost = d.production.losses.reduce((s, l) => s + l.trays, 0);
  const vsBp = (real: number, bp: number) => (bp ? t('dashboard.vsBp', { pct: Math.round((real / bp) * 100) }) : undefined);
  return (
    <>
      {d.uncostedVarieties.length > 0 && <p className="pending card">{t('dashboard.uncosted', { items: d.uncostedVarieties.join(', ') })}</p>}
      {d.estimatedCosts.length > 0 && <p className="muted small">{t('dashboard.estimated', { items: d.estimatedCosts.join(', ') })}</p>}
      {d.missingCosts.length > 0 && <p className="pending card">{t('dashboard.missingCosts', { items: d.missingCosts.join(', ') })}</p>}
      <Kpis>
        {goal !== null && (
          <div className="kpi">
            <Gauge label={t('dashboard.goal')} value={goal} min={0} max={100} text={`${goal} %`} caption={t('dashboard.goal')} />
          </div>
        )}
        <Kpi label={t('dashboard.revenue')} value={chf(d.sales.revenue)} spark={trend((m) => m.revenue)} sub={vsBp(d.sales.revenue, d.bp.revenue) ?? t('dashboard.orders', { count: d.sales.orders })} />
        <Kpi label={t('dashboard.costs')} value={chf(d.costs.total)} spark={trend((m) => m.costs)} sub={vsBp(d.costs.total, d.bp.costs)} />
        <Kpi label={t('dashboard.margin')} value={chf(d.margin.amount)} spark={trend((m) => m.margin)} sub={pct(d.margin.rate)} tone={d.margin.amount < 0 ? 'bad' : undefined} />
        <Kpi label={t('dashboard.trays')} value={d.production.traysHarvested} spark={trend((m) => m.traysHarvested)} sub={vsBp(d.production.traysHarvested, d.bp.trays) ?? kg(d.production.gramsHarvested)} />
        <Kpi label={t('dashboard.receivables')} value={chf(d.receivables.open)} tone={d.receivables.overdue > 0 ? 'warn' : undefined} sub={t('dashboard.overdue', { amount: chf(d.receivables.overdue) })} />
      </Kpis>
      {lost > 0 && (
        <div className="card">
          <h2>{t('dashboard.losses')}</h2>
          <table className="bars">
            <tbody>
              {d.production.losses.map((l) => (
                <tr key={l.cause}>
                  <td>{t(`loss.${l.cause}`, { defaultValue: l.cause })}</td>
                  <td><Meter ratio={l.trays / lost} /></td>
                  <td className="num">{l.trays}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <h2>{t('dashboard.costPrice')}</h2>
      {d.varieties.length === 0 && <p className="muted">{t('dashboard.noProduction')}</p>}
      {d.varieties.length > 0 && <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>{t('prep.variety')}</th>
              <th className="num">{t('dashboard.sown')}</th>
              <th className="num">{t('dashboard.harvested')}</th>
              <th className="num">{t('dashboard.lost')}</th>
              <th className="num">{t('dashboard.lossRate')}</th>
              <th className="num">{t('dashboard.yield')}</th>
              <th className="num">{t('dashboard.seeds')}</th>
              <th className="num">{t('dashboard.consumables')}</th>
              <th className="num">{t('dashboard.labour')}</th>
              <th className="num">{t('dashboard.overhead')}</th>
              <th className="num">{t('dashboard.perTray')}</th>
            </tr>
          </thead>
          <tbody>
            {d.varieties.map((v) => (
              <tr key={v.varietyId}>
                <td>{v.name}</td>
                <td className="num">{v.traysSown}</td>
                <td className="num">{v.traysHarvested}</td>
                <td className="num">{v.traysLost}</td>
                <td className="num">{v.lossRate === null ? '–' : pct(v.lossRate * 100)}</td>
                <td className="num">{pct(v.yieldRate)}</td>
                <td className="num">{chf(v.seedCost)}</td>
                <td className="num">{chf(v.consumableCost)}</td>
                <td className="num">{chf(v.labourCost)}</td>
                <td className="num">{chf(v.overheadCost)}</td>
                <td className="num"><strong>{v.costPerHarvestedTray === null ? '–' : chf(v.costPerHarvestedTray)}</strong></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>}
      <p className="muted small">{t('dashboard.costHelp')}</p>

      <div className="two-cols">
        <MarginTable title={t('dashboard.byVariety')} rows={d.byVariety} />
        <MarginTable title={t('dashboard.byCustomer')} rows={d.byCustomer} />
      </div>
    </>
  );
}

function MarginTable({ title, rows }: { title: string; rows: MarginRow[] }) {
  const { t } = useTranslation();
  return (
    <div>
      <h2>{title}</h2>
      {rows.length === 0 ? (
        <p className="muted">{t('dashboard.noSales')}</p>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th />
                <th className="num">{t('dashboard.revenue')}</th>
                <th className="num">{t('dashboard.cost')}</th>
                <th className="num">{t('dashboard.margin')}</th>
                <th className="num">%</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key}>
                  <td>{r.name}</td>
                  <td className="num">{chf(r.revenue)}</td>
                  <td className="num">{chf(r.cost)}</td>
                  <td className={`num ${r.margin < 0 ? 'late' : ''}`}>{chf(r.margin)}</td>
                  <td className="num">
                    <span className="inline-meter">
                      <Meter ratio={(r.marginRate ?? 0) / 100} />
                      {pct(r.marginRate)}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** Barres du CA réel par mois, avec l'objectif du BP en trait de repère. */
function MonthlyChart({ data }: { data: Month[] }) {
  const { t } = useTranslation();
  const [hover, setHover] = useState<number | null>(null);
  const w = 720;
  const h = 220;
  const pad = { l: 56, r: 8, t: 12, b: 28 };
  const max = Math.max(1, ...data.map((m) => Math.max(m.revenue, m.bpRevenue ?? 0))) * 1.1;
  const step = (w - pad.l - pad.r) / data.length;
  const bw = Math.max(4, Math.min(28, step - 8));
  const y = (v: number) => pad.t + (h - pad.t - pad.b) * (1 - v / max);
  const ticks = [0, max / 2, max].map((v) => Math.round(v / 100) * 100);
  const cur = hover === null ? null : data[hover]!;
  return (
    <div className="card chart">
      <div className="legend small">
        <span><i className="swatch actual" /> {t('dashboard.actual')}</span>
        <span><i className="swatch bp" /> {t('dashboard.bpTarget')}</span>
      </div>
      <svg viewBox={`0 0 ${w} ${h}`} role="img" aria-label={t('dashboard.monthly')} onMouseLeave={() => setHover(null)}>
        {ticks.map((v) => (
          <g key={v}>
            <line x1={pad.l} x2={w - pad.r} y1={y(v)} y2={y(v)} className="grid" />
            <text x={pad.l - 6} y={y(v) + 4} textAnchor="end" className="axis">{(v / 1000).toLocaleString('fr-CH', { maximumFractionDigits: 1 })}k</text>
          </g>
        ))}
        {data.map((m, i) => {
          const cx = pad.l + step * i + step / 2;
          return (
            <g key={m.month} onMouseEnter={() => setHover(i)}>
              <rect x={pad.l + step * i} y={pad.t} width={step} height={h - pad.t - pad.b} fill="transparent" />
              {m.revenue > 0 && (
                <path
                  className="bar"
                  d={`M${cx - bw / 2},${y(0)} V${y(m.revenue) + 4} q0,-4 4,-4 H${cx + bw / 2 - 4} q4,0 4,4 V${y(0)} Z`}
                  opacity={hover === null || hover === i ? 1 : 0.55}
                />
              )}
              {m.bpRevenue !== null && ['bp-halo', 'bp'].map((c) => (
                <line key={c} className={c} x1={cx - bw / 2 - 4} x2={cx + bw / 2 + 4} y1={y(m.bpRevenue!)} y2={y(m.bpRevenue!)} />
              ))}
              {(i % Math.ceil(data.length / 12) === 0 || i === data.length - 1) && (
                <text x={cx} y={h - 8} textAnchor="middle" className="axis">{monthLabel(m.month)}</text>
              )}
            </g>
          );
        })}
      </svg>
      {cur && (
        <div className="tooltip small">
          <strong>{monthLabel(cur.month)}</strong> · {t('dashboard.actual')} {chf(cur.revenue)}
          {cur.bpRevenue !== null && ` · ${t('dashboard.bpTarget')} ${chf(cur.bpRevenue)}`} · {t('dashboard.margin')} {chf(cur.margin)}
        </div>
      )}
    </div>
  );
}

function MonthlyTable({ data }: { data: Month[] }) {
  const { t } = useTranslation();
  return (
    <details>
      <summary>{t('dashboard.table')}</summary>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>{t('dashboard.month')}</th>
              <th className="num">{t('dashboard.revenue')}</th>
              <th className="num">{t('dashboard.bpRevenue')}</th>
              <th className="num">{t('dashboard.costs')}</th>
              <th className="num">{t('dashboard.bpCosts')}</th>
              <th className="num">{t('dashboard.trays')}</th>
              <th className="num">{t('dashboard.bpTrays')}</th>
            </tr>
          </thead>
          <tbody>
            {data.map((m) => (
              <tr key={m.month}>
                <td>{monthLabel(m.month)}</td>
                <td className="num">{chf(m.revenue)}</td>
                <td className="num">{m.bpRevenue === null ? '–' : chf(m.bpRevenue)}</td>
                <td className="num">{chf(m.costs)}</td>
                <td className="num">{m.bpCosts === null ? '–' : chf(m.bpCosts)}</td>
                <td className="num">{m.traysHarvested}</td>
                <td className="num">{m.bpTrays ?? '–'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

export function CostSettingsForm({ onSaved, submitLabel }: { onSaved?: () => void; submitLabel?: string }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const s = useQuery({
    queryKey: ['cost-settings'],
    queryFn: () => api<{ labourHourlyRate: number; labourMinutesPerTray: number; monthlyOverhead: number }>('/settings/costs'),
  });
  const save = useMutation({
    mutationFn: (json: unknown) => api('/settings/costs', { method: 'PUT', json }),
    onSuccess: async () => {
      onSaved?.();
      await qc.invalidateQueries({ queryKey: ['cost-settings'] });
      await qc.invalidateQueries({ queryKey: ['dashboard'] });
      await qc.invalidateQueries({ queryKey: ['dashboard-monthly'] });
    },
  });
  if (!s.data) return null;
  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    save.mutate({
      labourHourlyRate: Number(f.get('rate')),
      labourMinutesPerTray: Number(f.get('minutes')),
      monthlyOverhead: Number(f.get('overhead')),
    });
  }
  return (
    <form className="card grid-form" onSubmit={onSubmit}>
      <h2 className="wide">{t('dashboard.settings')}</h2>
      <label>{t('dashboard.rate')}<input name="rate" type="number" step="0.5" min={0} defaultValue={s.data.labourHourlyRate} /></label>
      <label>{t('dashboard.minutes')}<input name="minutes" type="number" step="0.5" min={0} defaultValue={s.data.labourMinutesPerTray} /></label>
      <label>{t('dashboard.monthlyOverhead')}<input name="overhead" type="number" step="10" min={0} defaultValue={s.data.monthlyOverhead} /></label>
      <p className="muted wide small">{t('dashboard.settingsHelp')}</p>
      <div className="actions wide">
        <button disabled={save.isPending}>{submitLabel ?? t('common.save')}</button>
        {save.isError && <span className="error">{errorText(t, save.error)}</span>}
      </div>
    </form>
  );
}

function BpTargetsForm() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [year, setYear] = useState(Number(todayIso().slice(0, 4)));
  const list = useQuery({
    queryKey: ['bp-targets', year],
    queryFn: () => api<Array<{ month: string; revenue: number; trays: number; costs: number }>>(`/bp-targets?year=${year}`),
  });
  const save = useMutation({
    mutationFn: (json: unknown) => api('/bp-targets', { method: 'PUT', json }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['bp-targets'] });
      await qc.invalidateQueries({ queryKey: ['dashboard'] });
      await qc.invalidateQueries({ queryKey: ['dashboard-monthly'] });
    },
  });
  if (!list.data) return null;
  const months = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);
  const get = (m: string) => list.data.find((x) => x.month === m);
  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    save.mutate({
      targets: months.map((m) => ({
        month: m,
        revenue: Number(f.get(`r-${m}`) || 0),
        costs: Number(f.get(`c-${m}`) || 0),
        trays: Number(f.get(`t-${m}`) || 0),
      })),
    });
  }
  return (
    <form className="card" onSubmit={onSubmit} key={year}>
      <div className="row">
        <h2>{t('dashboard.bpTitle')}</h2>
        <div className="actions">
          <button type="button" className="secondary" onClick={() => setYear(year - 1)}>‹</button>
          <strong>{year}</strong>
          <button type="button" className="secondary" onClick={() => setYear(year + 1)}>›</button>
        </div>
      </div>
      <p className="muted small">{t('dashboard.bpHelp')}</p>
      <div className="table-wrap flat">
        <table>
          <thead>
            <tr>
              <th>{t('dashboard.month')}</th>
              <th className="num">{t('dashboard.revenue')}</th>
              <th className="num">{t('dashboard.costs')}</th>
              <th className="num">{t('dashboard.trays')}</th>
            </tr>
          </thead>
          <tbody>
            {months.map((m) => (
              <tr key={m}>
                <td>{monthLabel(m)}</td>
                <td className="num"><input className="qty" name={`r-${m}`} type="number" min={0} step="10" defaultValue={get(m)?.revenue ?? ''} /></td>
                <td className="num"><input className="qty" name={`c-${m}`} type="number" min={0} step="10" defaultValue={get(m)?.costs ?? ''} /></td>
                <td className="num"><input className="qty" name={`t-${m}`} type="number" min={0} step="1" defaultValue={get(m)?.trays ?? ''} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="actions">
        <button disabled={save.isPending}>{t('common.save')}</button>
        {save.isSuccess && <span className="muted">{t('settings.saved')}</span>}
        {save.isError && <span className="error">{errorText(t, save.error)}</span>}
      </div>
    </form>
  );
}
