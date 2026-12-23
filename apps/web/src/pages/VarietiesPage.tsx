import { type Variety, type VarietyInput, varietyInputSchema } from '@pousse/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { api, ApiError } from '../lib/api';
import { useVarieties } from '../lib/varieties';

const NUMBER_FIELDS = [
  'seedGramsPerTray',
  'coldDays',
  'soakHours',
  'blackoutDays',
  'weightDays',
  'lightDays',
  'expectedYieldGramsPerTray',
  'shelfLifeDays',
  'reservePercent',
] as const;

/** Profil d'arrosage automatique (par niveau d'étagère). */
const WATER_FIELDS = ['waterPerDay', 'waterHoldMinutes', 'waterStopHours'] as const;

const EMPTY: VarietyInput = {
  name: '',
  code: '',
  seedGramsPerTray: 0,
  coldDays: 0,
  soakHours: 0,
  blackoutDays: 3,
  weightDays: 0,
  lightDays: 5,
  expectedYieldGramsPerTray: 0,
  shelfLifeDays: 7,
  reservePercent: 10,
  active: true,
  waterPerDay: 1,
  waterHoldMinutes: 5,
  waterStopHours: 12,
};

export function VarietiesPage({ canEdit }: { canEdit: boolean }) {
  const { t } = useTranslation();
  const list = useVarieties();
  const [editing, setEditing] = useState<Variety | 'new' | null>(null);

  return (
    <section>
      <div className="row">
        <h1>{t('varieties.title')}</h1>
        {!editing && <Link to="/semences">{t('varieties.seedCatalog')}</Link>}
        {canEdit && !editing && <button onClick={() => setEditing('new')}>{t('varieties.add')}</button>}
      </div>
      {editing && (
        <VarietyForm initial={editing === 'new' ? null : editing} onDone={() => setEditing(null)} />
      )}
      {list.isLoading && <p>{t('common.loading')}</p>}
      {list.isError && <p className="error">{t('common.error')}</p>}
      {list.data?.length === 0 && <p className="muted">{t('varieties.empty')}</p>}
      {list.data && list.data.length > 0 && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{t('varieties.fields.name')}</th>
                <th>{t('varieties.fields.code')}</th>
                {NUMBER_FIELDS.map((f) => <th key={f}>{t(`varieties.fields.${f}`)}</th>)}
                <th>{t('varieties.watering')}</th>
                {canEdit && <th />}
              </tr>
            </thead>
            <tbody>
              {list.data.map((v) => (
                <tr key={v.id} className={v.active ? '' : 'dim'}>
                  <td>{v.name}{!v.active && <small> ({t('varieties.inactive')})</small>}</td>
                  <td>{v.code}</td>
                  {NUMBER_FIELDS.map((f) => (
                    <td key={f} className="num">
                      {v[f]}
                      {v.estimatedFields.includes(f) && <abbr title={t('varieties.estimated')}>*</abbr>}
                    </td>
                  ))}
                  <td className="small">{t('varieties.wateringSummary', { perDay: v.waterPerDay ?? 1, hold: v.waterHoldMinutes ?? 5, stop: v.waterStopHours ?? 12 })}</td>
                  {canEdit && <td><button className="link" onClick={() => setEditing(v)}>{t('varieties.edit')}</button></td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {list.data?.some((v) => v.estimatedFields.length > 0) && <p className="muted">{t('varieties.estimatedLegend')}</p>}
    </section>
  );
}

export function VarietyForm({ initial, onDone }: { initial: Variety | null; onDone: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const start = initial ?? EMPTY;

  const save = useMutation({
    mutationFn: (input: VarietyInput) =>
      initial
        ? api<Variety>(`/varieties/${initial.id}`, { method: 'PUT', json: input })
        : api<Variety>('/varieties', { method: 'POST', json: input }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['varieties'] });
      onDone();
    },
    onError: (e) => setError(e instanceof ApiError && e.code === 'duplicate_name' ? t('varieties.duplicate') : t('common.error')),
  });

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const raw = {
      name: String(form.get('name') ?? ''),
      code: String(form.get('code') ?? ''),
      active: form.get('active') === 'on',
      ...Object.fromEntries(NUMBER_FIELDS.map((f) => [f, Number(form.get(f))])),
      ...Object.fromEntries(WATER_FIELDS.map((f) => [f, Number(form.get(f))])),
    };
    const parsed = varietyInputSchema.safeParse(raw);
    if (!parsed.success) return setError(t('varieties.invalid'));
    setError(null);
    save.mutate(parsed.data);
  }

  return (
    <form className="card grid-form" onSubmit={onSubmit}>
      <label className="wide">{t('varieties.fields.name')}<input name="name" defaultValue={start.name} required /></label>
      <label>{t('varieties.fields.code')}<input name="code" defaultValue={start.code} required pattern="[A-Za-z0-9]{2,6}" maxLength={6} style={{ textTransform: 'uppercase' }} /></label>
      {NUMBER_FIELDS.map((f) => (
        <label key={f}>
          {t(`varieties.fields.${f}`)}
          <input name={f} type="number" step="any" min={0} inputMode="decimal" defaultValue={start[f]} required />
        </label>
      ))}
      <h3 className="wide">{t('varieties.watering')}</h3>
      {WATER_FIELDS.map((f) => (
        <label key={f}>
          {t(`varieties.fields.${f}`)}
          <input name={f} type="number" step={1} min={f === 'waterHoldMinutes' ? 1 : 0} inputMode="numeric" defaultValue={start[f] ?? EMPTY[f]} required />
        </label>
      ))}
      <p className="muted wide">{t('varieties.wateringHelp')}</p>
      <label className="check"><input name="active" type="checkbox" defaultChecked={start.active} />{t('varieties.fields.active')}</label>
      {error && <p className="error wide">{error}</p>}
      <div className="actions wide">
        <button type="button" className="secondary" onClick={onDone}>{t('varieties.cancel')}</button>
        <button disabled={save.isPending}>{t('varieties.save')}</button>
      </div>
    </form>
  );
}
