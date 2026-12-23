import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Gauge, Kpi, Kpis } from '../components/ui';
import { api } from '../lib/api';
import { shortDate } from '../lib/format';
import { errorText } from '../lib/sales';

interface PlacedTray {
  code: string;
  status: string;
  variety: string;
  harvestDate: string;
  placedAt: string | null;
}
export interface Level {
  id: string;
  code: string;
  room: string;
  rack: string;
  level: number;
  capacity: number;
  active: boolean;
  name: string;
  trays: PlacedTray[];
  count: number;
  free: number;
  over: boolean;
  nextHarvest: string | null;
}
interface TrayWhere {
  code: string;
  status: string;
  variety: string;
  harvestDate: string;
  level: string | null;
}

/** Variétés d'un niveau, regroupées : « Radis ×2, Pois ×1 ». */
function summary(trays: PlacedTray[]) {
  const by = new Map<string, number>();
  for (const t of trays) by.set(t.variety, (by.get(t.variety) ?? 0) + 1);
  return [...by].map(([v, n]) => (n > 1 ? `${v} ×${n}` : v)).join(', ');
}

/** Étagères : niveaux, plateaux en place, étiquettes QR (emplacement des plateaux). */
export function ShelvesPage({ canEdit }: { canEdit: boolean }) {
  const { t } = useTranslation();
  const levels = useQuery({ queryKey: ['shelf-levels'], queryFn: () => api<Level[]>('/shelf-levels'), refetchInterval: 60_000 });
  const [adding, setAdding] = useState(false);

  // Regroupe par chambre puis étagère ; niveaux affichés du haut vers le bas, comme sur place.
  const racks = new Map<string, Level[]>();
  for (const l of levels.data ?? []) {
    const key = `${l.room}\u0000${l.rack}`;
    racks.set(key, [...(racks.get(key) ?? []), l]);
  }
  const total = (levels.data ?? []).filter((l) => l.active);
  const used = total.reduce((s, l) => s + l.count, 0);
  const places = total.reduce((s, l) => s + l.capacity, 0);

  const next = total.map((l) => l.nextHarvest).filter((d) => d !== null).sort()[0];

  return (
    <section>
      <h1>{t('shelves.title')}</h1>
      <p className="muted">{t('shelves.intro')}</p>
      {places > 0 && (
        <Kpis>
          <div className="kpi">
            <Gauge label={t('shelves.kpiOccupancy')} value={used} min={0} max={places} text={`${Math.round((used / places) * 100)} %`} caption={t('shelves.kpiOccupied')} tone={used > places ? 'bad' : undefined} />
          </div>
          <Kpi label={t('shelves.kpiTrays')} value={used} sub={t('shelves.occupancy', { places })} />
          <Kpi label={t('shelves.kpiFree')} value={total.reduce((s, l) => s + Math.max(0, l.free), 0)} sub={t('shelves.kpiLevels', { count: total.length })} />
          <Kpi label={t('shelves.kpiNext')} value={next ? shortDate(next) : '–'} />
        </Kpis>
      )}
      <FindTray />
      <div className="actions">
        {levels.data && levels.data.length > 0 && (
          <a className="button secondary" href="/api/shelf-levels/labels.pdf" target="_blank" rel="noreferrer">{t('shelves.allLabels')}</a>
        )}
        {canEdit && !adding && <button onClick={() => setAdding(true)}>{t('shelves.add')}</button>}
      </div>
      {adding && <RackForm onDone={() => setAdding(false)} />}
      {levels.data?.length === 0 && <p className="muted">{t('shelves.empty')}</p>}

      {[...racks.values()].map((list) => {
        const first = list[0]!;
        const q = new URLSearchParams({ room: first.room, rack: first.rack });
        return (
          <div key={first.id} className="card">
            <div className="rack-head">
              <h2>{first.room} · {first.rack}</h2>
              <a className="button secondary" href={`/api/shelf-levels/labels.pdf?${q}`} target="_blank" rel="noreferrer">{t('shelves.labels')}</a>
            </div>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>{t('shelves.cols.level')}</th>
                    <th className="num">{t('shelves.cols.trays')}</th>
                    <th>{t('shelves.cols.content')}</th>
                    <th>{t('shelves.cols.nextHarvest')}</th>
                    {canEdit && <th />}
                  </tr>
                </thead>
                <tbody>
                  {[...list].reverse().map((l) => <LevelRow key={l.id} level={l} canEdit={canEdit} />)}
                </tbody>
              </table>
            </div>
          </div>
        );
      })}
    </section>
  );
}

function LevelRow({ level: l, canEdit }: { level: Level; canEdit: boolean }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const update = useMutation({
    mutationFn: (patch: { capacity?: number; active?: boolean }) => api(`/shelf-levels/${l.id}`, { method: 'PATCH', json: patch }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['shelf-levels'] }),
  });
  return (
    <tr className={l.active ? '' : 'muted'}>
      <td>
        {t('shelves.level', { level: l.level })}
        <div className="muted small">{l.code}</div>
      </td>
      <td className={`num${l.over ? ' danger-text' : ''}`}>
        <span className="slots" aria-hidden="true">
          {Array.from({ length: Math.max(l.capacity, l.count) }, (_, i) => <i key={i} className={i >= l.count ? '' : i < l.capacity ? 'full' : 'over'} />)}
        </span>
        {l.count} / {canEdit ? (
          <input
            className="tiny"
            type="number"
            min={1}
            max={20}
            defaultValue={l.capacity}
            aria-label={t('shelves.capacity')}
            onBlur={(e) => {
              const v = Number(e.target.value);
              if (v >= 1 && v !== l.capacity) update.mutate({ capacity: v });
            }}
          />
        ) : l.capacity}
        {l.over && ` ⚠`}
      </td>
      <td>{l.active ? summary(l.trays) || <span className="muted">{t('shelves.free')}</span> : t('shelves.inactive')}</td>
      <td>{l.nextHarvest ? shortDate(l.nextHarvest) : ''}</td>
      {canEdit && (
        <td>
          <button className="link" onClick={() => update.mutate({ active: !l.active })}>
            {l.active ? t('shelves.deactivate') : t('shelves.activate')}
          </button>
        </td>
      )}
    </tr>
  );
}

export function RackForm({ onDone, defaults }: { onDone: () => void; defaults?: { room: string; rack: string; levels: number; capacity: number } }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [error, setError] = useState('');
  const create = useMutation({
    mutationFn: (body: unknown) => api('/shelf-levels', { method: 'POST', json: body }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['shelf-levels'] });
      onDone();
    },
    onError: (e) => setError(errorText(t, e)),
  });
  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    create.mutate({
      room: String(f.get('room')),
      rack: String(f.get('rack')),
      levels: Number(f.get('levels')),
      capacity: Number(f.get('capacity')),
    });
  }
  return (
    <form className="card grid-form" onSubmit={onSubmit}>
      <h2 className="wide">{t('shelves.add')}</h2>
      <label>{t('shelves.room')}<input name="room" required defaultValue={defaults?.room} maxLength={30} placeholder="CF2" /></label>
      <label>{t('shelves.rack')}<input name="rack" required defaultValue={defaults?.rack} maxLength={30} placeholder="E1" /></label>
      <label>{t('shelves.levels')}<input name="levels" type="number" min={1} max={12} defaultValue={defaults?.levels ?? 6} required /></label>
      <label>{t('shelves.capacity')}<input name="capacity" type="number" min={1} max={20} defaultValue={defaults?.capacity ?? 4} required /></label>
      <p className="muted wide">{t('shelves.addHelp')}</p>
      {error && <p className="error wide">{error}</p>}
      <div className="actions wide">
        <button type="button" className="secondary" onClick={onDone}>{t('common.cancel')}</button>
        <button disabled={create.isPending}>{t('common.save')}</button>
      </div>
    </form>
  );
}

/** Retrouver un plateau : on tape ou on scanne son code. */
function FindTray() {
  const { t } = useTranslation();
  const [result, setResult] = useState<string>('');
  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const input = e.currentTarget.elements.namedItem('code') as HTMLInputElement;
    const code = input.value.trim().toUpperCase();
    if (!code) return;
    try {
      const r = await api<TrayWhere>(`/trays/${encodeURIComponent(code)}`);
      const status = t(`trayStatus.${r.status}`, { defaultValue: r.status });
      setResult(`${r.code} · ${r.variety} · ${status} · ${r.level ?? t('shelves.noLevel')}`);
    } catch (err) {
      setResult(errorText(t, err));
    }
    input.value = '';
  }
  return (
    <form className="card grid-form" onSubmit={onSubmit}>
      <label className="wide">
        {t('shelves.find')}
        <input name="code" autoComplete="off" autoCapitalize="characters" placeholder="P-XXXXXXX" />
      </label>
      {result && <p className="wide">{result}</p>}
    </form>
  );
}
