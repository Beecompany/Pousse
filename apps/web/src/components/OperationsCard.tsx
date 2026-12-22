import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../lib/api';
import { errorText } from '../lib/sales';

const FIELDS = [
  ['orderCutoffDaysBefore', 30],
  ['orderCutoffHour', 23],
  ['harvestLeadDays', 7],
] as const;
type Settings = Record<(typeof FIELDS)[number][0], number>;

/** Heure limite du portail et délai entre récolte et livraison. */
export function OperationsCard() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const s = useQuery({ queryKey: ['operations-settings'], queryFn: () => api<Settings>('/settings/operations') });
  const save = useMutation({
    mutationFn: (json: Settings) => api('/settings/operations', { method: 'PUT', json }),
    onSuccess: () => qc.invalidateQueries(),
  });
  if (!s.data) return null;
  const d = s.data;
  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    save.mutate(Object.fromEntries(FIELDS.map(([k]) => [k, Number(f.get(k))])) as Settings);
  }
  return (
    <form className="card grid-form" onSubmit={onSubmit}>
      <h2 className="wide">{t('settings.operations')}</h2>
      {FIELDS.map(([k, max]) => (
        <label key={k}>{t(`settings.f.${k}`)}<input name={k} type="number" min={0} max={max} step={1} defaultValue={d[k]} required /></label>
      ))}
      <p className="muted wide">{t('settings.operationsHelp')}</p>
      <div className="actions wide">
        <button disabled={save.isPending}>{t('common.save')}</button>
        {save.isSuccess && <span className="muted">{t('settings.saved')}</span>}
        {save.isError && <span className="error">{errorText(t, save.error)}</span>}
      </div>
    </form>
  );
}
