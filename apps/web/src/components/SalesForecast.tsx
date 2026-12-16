import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../lib/api';
import { shortDate } from '../lib/format';

interface Row {
  date: string;
  varietyId: string;
  variety: string;
  forecastGrams: number;
  orderedGrams: number;
  uncoveredGrams: number;
}

/** Ventes prévues des 14 prochains jours, face aux commandes reçues (Q19). */
export function SalesForecast() {
  const { t } = useTranslation();
  const data = useQuery({ queryKey: ['forecast'], queryFn: () => api<{ weeks: number; rows: Row[] }>('/forecast') });
  if (!data.data) return null;
  const rows = data.data.rows.filter((r) => r.forecastGrams > 0 || r.orderedGrams > 0);
  return (
    <details className="card">
      <summary><strong>{t('forecast.title')}</strong></summary>
      <p className="muted small">{t('forecast.help', { weeks: data.data.weeks })}</p>
      {rows.length === 0 && <p className="muted">{t('forecast.none')}</p>}
      {rows.length > 0 && (
        <div className="table-wrap flat">
          <table>
            <thead>
              <tr>
                <th>{t('forecast.delivery')}</th>
                <th>{t('planner.variety')}</th>
                <th className="num">{t('forecast.forecast')}</th>
                <th className="num">{t('forecast.ordered')}</th>
                <th className="num">{t('forecast.uncovered')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={`${r.date}|${r.varietyId}`}>
                  <td>{shortDate(r.date)}</td>
                  <td>{r.variety}</td>
                  <td className="num">{r.forecastGrams} g</td>
                  <td className="num">{r.orderedGrams} g</td>
                  <td className="num">{r.uncoveredGrams > 0 ? <strong>{r.uncoveredGrams} g</strong> : '–'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </details>
  );
}
