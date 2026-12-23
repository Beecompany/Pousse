import {
  addDays,
  dailyLoad,
  datesFrom,
  GANTT_PHASES,
  type GanttSegment,
  ganttSegments,
  HOURS_PER_DAY,
  isoWeekday,
  type PackingDay,
  plannedDate,
  type SowingDates,
  STEPS,
  type Step,
  WORK_TASKS,
  WORKLOAD_KEYS,
  type WorkloadKey,
  type WorkloadSettings,
  type WorkSowing,
} from '@pousse/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { api } from '../lib/api';
import { longDate, shortDate, todayIso } from '../lib/format';
import { errorText } from '../lib/sales';
import { Kpi, Kpis, Pill } from './ui';

interface Workload {
  settings: WorkloadSettings;
  estimated: WorkloadKey[];
  sowings: Array<WorkSowing & { id: string; variety: string }>;
  packing: PackingDay[];
}
export interface Simulation extends SowingDates {
  variety: string;
  trays: number;
}

const WEEKS = [2, 4, 8];
const DAY_WIDTH = 38;
const num = (v: number, digits = 1) => v.toLocaleString('fr-CH', { maximumFractionDigits: digits });
const hours = (minutes: number) => num(minutes / 60);
const monthName = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('fr-CH', { month: 'short', timeZone: 'UTC' });
const weekday = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('fr-CH', { weekday: 'short', timeZone: 'UTC' }).slice(0, 2);

/**
 * Gantt des semis en cours et prévus ; sous les jours, la charge en heures et en %.
 * `embedded` : dans le planificateur, sans chiffres clés ni réglages.
 */
export function CropGantt({ canEdit, embedded = false, simulation }: { canEdit: boolean; embedded?: boolean; simulation?: Simulation | null }) {
  const { t } = useTranslation();
  const today = todayIso();
  const [weeks, setWeeks] = useState(4);
  const [offset, setOffset] = useState(0);
  const [picked, setPicked] = useState<string | null>(null);
  const days = weeks * 7;
  const from = addDays(today, offset * 7);
  const to = addDays(from, days - 1);
  const data = useQuery({
    queryKey: ['sowings', 'workload', to],
    queryFn: () => api<Workload>(`/planning/workload?to=${to}`),
    placeholderData: keepPreviousData,
  });
  if (data.isError) return <p className="error">{errorText(t, data.error)}</p>;
  if (!data.data) return null;
  const { settings, estimated, packing } = data.data;

  const simulated: Array<WorkSowing & { id: string; variety: string }> = simulation
    ? [{ ...simulation, id: 'simulation', pending: Object.fromEntries(STEPS.map((s) => [s, simulation.trays])) as Record<Step, number> }]
    : [];
  const sowings = [...simulated, ...data.data.sowings];
  const dates = datesFrom(from, days);
  const load = dailyLoad(dates, today, sowings, packing, settings);
  const rows = sowings.map((s) => ({ s, segments: ganttSegments(s, from, days, today) })).filter((r) => r.segments.length > 0);
  const over = load.filter((d) => d.overloaded);
  const peak = load.reduce((a, d) => (d.minutes > a.minutes ? d : a));
  const detail = load.find((d) => d.date === picked) ?? load[0]!;
  const dayClass = (date: string) => (isoWeekday(date) > 5 ? 'g-off' : '');

  /** Une cellule par étape (fusionnée sur ses jours) et une cellule vide par jour sans étape. */
  function cells(segments: GanttSegment[]) {
    const out: ReactNode[] = [];
    let col = 0;
    const blankUntil = (end: number) => {
      for (; col < end; col++) out.push(<td key={col} className={dayClass(dates[col]!)} />);
    };
    for (const seg of segments) {
      blankUntil(seg.start);
      const phase = t(`gantt.phases.${seg.phase}`);
      const label = t('gantt.span', { phase, from: shortDate(dates[seg.start]!), to: shortDate(dates[seg.start + seg.days - 1]!) });
      const short = seg.phase === 'harvest' ? t('gantt.harvestShort') : seg.phase === 'late' ? '!' : seg.days * DAY_WIDTH > phase.length * 7 + 8 ? phase : '';
      out.push(
        <td key={col} colSpan={seg.days}>
          <div className={`seg seg-${seg.phase}${seg.clipped ? ' clipped' : ''}`} title={label}>
            <span aria-hidden="true">{short}</span>
            <span className="sr-only">{label}</span>
          </div>
        </td>,
      );
      col += seg.days;
    }
    blankUntil(days);
    return out;
  }

  return (
    <>
      {embedded ? <h2>{t('gantt.title')}</h2> : <h1>{t('gantt.title')}</h1>}
      <p className="muted">{t('gantt.intro', { hours: HOURS_PER_DAY, capacity: num(settings.people * HOURS_PER_DAY), people: num(settings.people, 2) })}</p>
      {!embedded && (
        <Kpis>
          {offset === 0 && (
            <Kpi
              label={t('gantt.todayLoad')}
              value={<>{hours(load[0]!.minutes)} h <small>{load[0]!.percent} %</small></>}
              tone={load[0]!.overloaded ? 'bad' : undefined}
              sub={load[0]!.lateMinutes > 0 ? t('gantt.ofWhichLate', { hours: hours(load[0]!.lateMinutes) }) : t('gantt.leftToDo')}
            />
          )}
          <Kpi label={t('gantt.peak')} value={<>{hours(peak.minutes)} h <small>{peak.percent} %</small></>} tone={peak.overloaded ? 'bad' : undefined} sub={peak.minutes > 0 ? longDate(peak.date) : undefined} />
          <Kpi label={t('gantt.overloaded')} value={over.length} tone={over.length ? 'bad' : 'ok'} sub={t('gantt.overloadedSub')} />
          <Kpi label={t('gantt.average')} value={<>{hours(load.reduce((a, d) => a + d.minutes, 0) / days)} h</>} sub={t('gantt.averageSub')} />
        </Kpis>
      )}

      <div className="row">
        <div className="segmented" role="group" aria-label={t('gantt.period')}>
          {WEEKS.map((w) => (
            <button key={w} className={w === weeks ? '' : 'secondary'} aria-pressed={w === weeks} onClick={() => setWeeks(w)}>{t('gantt.weeks', { count: w })}</button>
          ))}
        </div>
        <div className="actions">
          <span className="muted">{t('gantt.range', { from: shortDate(from), to: shortDate(to) })}</span>
          <button className="secondary" disabled={offset === 0} aria-label={t('gantt.previous')} onClick={() => setOffset(offset - 1)}>←</button>
          <button className="secondary" disabled={offset === 0} onClick={() => setOffset(0)}>{t('gantt.today')}</button>
          <button className="secondary" aria-label={t('gantt.next')} onClick={() => setOffset(offset + 1)}>→</button>
        </div>
      </div>

      <div className="legend small">
        {GANTT_PHASES.map((p) => (
          <span key={p}><i className={`seg seg-${p}`} aria-hidden="true">{p === 'harvest' ? t('gantt.harvestShort') : p === 'late' ? '!' : ''}</i>{t(`gantt.phases.${p}`)}</span>
        ))}
      </div>
      {simulation && <p className="small">{t('gantt.simulatedHelp')}</p>}

      <div className="gantt-wrap" tabIndex={0} role="region" aria-label={t('gantt.title')}>
        <table className="gantt" style={{ minWidth: 190 + days * DAY_WIDTH }}>
          <colgroup><col className="g-name" />{dates.map((d) => <col key={d} />)}</colgroup>
          <thead>
            <tr>
              <th scope="row">{t('gantt.sowing')}</th>
              {dates.map((d, i) => (
                <th key={d} scope="col" className={`g-day ${dayClass(d)}${d === today ? ' g-today' : ''}`} title={longDate(d)}>
                  {weekday(d)}<b>{Number(d.slice(8))}</b>{i === 0 || d.endsWith('-01') ? monthName(d) : '\u00a0'}
                </th>
              ))}
            </tr>
            <tr>
              <th scope="row">{t('gantt.load')}<small>{t('gantt.detailHint')}</small></th>
              {load.map((d) => (
                <td key={d.date} className={dayClass(d.date)}>
                  <button
                    className={`g-load${d.overloaded ? ' over' : ''}`}
                    aria-pressed={d.date === detail.date}
                    aria-label={`${longDate(d.date)} : ${hours(d.minutes)} h, ${d.percent} %${d.overloaded ? `, ${t('gantt.over')}` : ''}`}
                    onClick={() => setPicked(d.date)}
                  >
                    <span className="g-bar"><i style={{ height: `${Math.min(100, d.percent / 1.5)}%` }} /></span>
                    {hours(d.minutes)} h<small>{d.percent} %</small>
                  </button>
                </td>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(({ s, segments }) => (
              <tr key={s.id} className={s.id === 'simulation' ? 'g-sim' : ''}>
                <th scope="row">
                  {s.variety}{s.id === 'simulation' && <> <Pill tone="info">{t('gantt.simulated')}</Pill></>}
                  {STEPS.some((k) => s.pending[k] > 0 && (plannedDate(s, k) ?? today) < today) && <> <span className="late">{t('gantt.lateRow')}</span></>}
                  <small>{t('gantt.row', { count: s.trays, date: shortDate(s.harvestDate) })}</small>
                </th>
                {cells(segments)}
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length === 0 && <p className="muted" style={{ padding: '0 1rem' }}>{t('gantt.empty')}</p>}
      </div>

      <div className="gantt-detail" aria-live="polite">
        <strong>{longDate(detail.date)} : {hours(detail.minutes)} h, {detail.percent} %</strong>
        {detail.overloaded && <Pill tone="bad">{t('gantt.over')}</Pill>}
        {detail.minutes === 0 && <span className="muted">{t('gantt.nothing')}</span>}
        {WORK_TASKS.filter((k) => detail.tasks[k] > 0).map((k) => (
          <span key={k}>{t(`gantt.tasks.${k}`)} <b>{hours(detail.tasks[k])} h</b></span>
        ))}
        {detail.lateMinutes > 0 && <span className="late">{t('gantt.ofWhichLate', { hours: hours(detail.lateMinutes) })}</span>}
      </div>
      <p className="muted small">{estimated.length > 0 && <>{t('gantt.estimate')} </>}{t('gantt.scope')}{embedded && <> <Link to="/gantt">{t('gantt.openSettings')}</Link></>}</p>
      {!embedded && <WorkloadForm key={JSON.stringify(settings)} settings={settings} estimated={estimated} canEdit={canEdit} />}
    </>
  );
}

function WorkloadForm({ settings, estimated, canEdit }: { settings: WorkloadSettings; estimated: WorkloadKey[]; canEdit: boolean }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: (json: WorkloadSettings) => api('/planning/workload/settings', { method: 'PUT', json }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['sowings', 'workload'] }),
  });
  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    save.mutate(Object.fromEntries(WORKLOAD_KEYS.map((k) => [k, Number(f.get(k))])) as WorkloadSettings);
  }
  return (
    <form className="card grid-form" onSubmit={onSubmit}>
      <h2 className="wide">{t('gantt.settings')}</h2>
      {WORKLOAD_KEYS.map((k) => (
        <label key={k}>
          <span>{t(`gantt.f.${k}`)} {estimated.includes(k) && <Pill tone="warn">{t('gantt.estimated')}</Pill>}</span>
          <input name={k} type="number" min={k === 'people' ? 0.1 : 0} max={k === 'people' ? 100 : 240} step="any" defaultValue={settings[k]} disabled={!canEdit} required />
        </label>
      ))}
      {canEdit && (
        <div className="actions wide">
          <button disabled={save.isPending}>{t('common.save')}</button>
          {save.isError && <span className="error">{errorText(t, save.error)}</span>}
        </div>
      )}
    </form>
  );
}
