import { addDays } from '@pousse/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../lib/api';
import { shortDate, todayIso } from '../lib/format';

interface Suggestion {
  harvestDate: string;
  varietyId: string;
  variety: string;
  demandGrams: number;
  forecastExtraGrams: number;
  neededTrays: number;
  plannedTrays: number;
  missingTrays: number;
  firstStepDate: string;
  tooLate: boolean;
}

/** Semis manquants d'après les commandes des 3 prochaines semaines (M3). */
export function PlanningSuggestions() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const from = todayIso();
  const to = addDays(from, 21);
  const [withForecast, setWithForecast] = useState(() => localStorage.getItem('pousse.planning.forecast') === '1');
  const data = useQuery({
    queryKey: ['planning', from, to, withForecast],
    queryFn: () =>
      api<{ harvestLeadDays: number; suggestions: Suggestion[] }>(`/planning/suggestions?from=${from}&to=${to}${withForecast ? '&forecast=1' : ''}`),
  });
  const [unchecked, setUnchecked] = useState<Set<string>>(new Set());
  const key = (s: Suggestion) => `${s.varietyId}|${s.harvestDate}`;
  const missing = data.data?.suggestions.filter((s) => s.missingTrays > 0) ?? [];
  const selected = missing.filter((s) => !s.tooLate && !unchecked.has(key(s)));
  const apply = useMutation({
    mutationFn: () =>
      api<{ created: unknown[] }>('/planning/apply', {
        method: 'POST',
        json: { items: selected.map((s) => ({ varietyId: s.varietyId, harvestDate: s.harvestDate, trays: s.missingTrays })) },
      }),
    onSuccess: () => Promise.all(['planning', 'tasks', 'stock', 'sowings'].map((k) => qc.invalidateQueries({ queryKey: [k] }))),
  });

  if (!data.data) return null;
  return (
    <div className="card">
      <h2>{t('planning.fromOrders')}</h2>
      <p className="muted small">{t('planning.lead', { days: data.data.harvestLeadDays })}</p>
      <label className="check">
        <input
          type="checkbox"
          checked={withForecast}
          onChange={(e) => {
            setWithForecast(e.target.checked);
            localStorage.setItem('pousse.planning.forecast', e.target.checked ? '1' : '0');
          }}
        />
        {t('planning.withForecast')}
      </label>
      {data.data.suggestions.length > 0 && (
        <div className="table-wrap flat">
          <table>
            <thead>
              <tr>
                <th />
                <th>{t('planning.harvest')}</th>
                <th>{t('planner.variety')}</th>
                <th className="num">{t('planning.demand')}</th>
                <th className="num">{t('planning.needed')}</th>
                <th className="num">{t('planning.planned')}</th>
                <th className="num">{t('planning.missing')}</th>
                <th>{t('planning.firstStep')}</th>
              </tr>
            </thead>
            <tbody>
              {data.data.suggestions.map((s) => (
                <tr key={key(s)} className={s.missingTrays === 0 ? 'dim' : ''}>
                  <td>
                    {s.missingTrays > 0 && !s.tooLate && (
                      <input type="checkbox" checked={!unchecked.has(key(s))} aria-label={s.variety}
                        onChange={(e) => {
                          const n = new Set(unchecked);
                          if (e.target.checked) n.delete(key(s));
                          else n.add(key(s));
                          setUnchecked(n);
                        }} />
                    )}
                  </td>
                  <td>{shortDate(s.harvestDate)}</td>
                  <td>{s.variety}</td>
                  <td className="num">
                    {s.demandGrams} g
                    {s.forecastExtraGrams > 0 && <small className="muted"> {t('planning.ofWhichForecast', { grams: s.forecastExtraGrams })}</small>}
                  </td>
                  <td className="num">{s.neededTrays}</td>
                  <td className="num">{s.plannedTrays}</td>
                  <td className="num"><strong>{s.missingTrays}</strong></td>
                  <td className={s.tooLate && s.missingTrays > 0 ? 'error' : ''}>{shortDate(s.firstStepDate)}{s.tooLate && s.missingTrays > 0 && ` (${t('planning.tooLate')})`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {missing.length === 0 && <p className="muted">{t('planning.nothing')}</p>}
      {selected.length > 0 && (
        <div className="actions">
          <button onClick={() => apply.mutate()} disabled={apply.isPending}>{t('planning.createSelected')}</button>
        </div>
      )}
      {apply.data && <p className="muted">{t('planning.created', { count: apply.data.created.length })}</p>}
    </div>
  );
}
