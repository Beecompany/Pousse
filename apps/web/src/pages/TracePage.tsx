import { useQuery } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { orderTone, Pill } from '../components/ui';
import { api } from '../lib/api';
import { dateWithYear } from '../lib/format';
import { errorText } from '../lib/sales';
import { useSeedLots } from '../lib/stock';

interface Trace {
  harvestLots: string[];
  sowings: Array<{
    id: string;
    variety: string;
    sowDate: string;
    harvestDate: string;
    trayCount: number;
    lots: string[];
    seedLots: Array<{ seedLotId: string; lotCode: string; supplier: string }>;
  }>;
  deliveries: Array<{
    orderId: string;
    number: string;
    status: string;
    deliveryNoteNumber: string | null;
    deliveryDate: string;
    customer: string;
    phone: string | null;
    email: string | null;
    product: string;
    quantity: number;
    lots: string[];
  }>;
}

/** Rappel : d'un lot de récolte ou de graines jusqu'aux clients livrés. */
export function TracePage() {
  const { t } = useTranslation();
  const seedLots = useSeedLots();
  const [query, setQuery] = useState<string | null>(null);
  const trace = useQuery({ queryKey: ['trace', query], queryFn: () => api<Trace>(`/trace?${query}`), enabled: query !== null });
  const d = trace.data;
  function byHarvestLot(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const lot = String(new FormData(e.currentTarget).get('lot')).trim();
    if (lot) setQuery(`lot=${encodeURIComponent(lot)}`);
  }

  return (
    <section>
      <div className="row">
        <h1>{t('trace.title')}</h1>
        {d && d.deliveries.length > 0 && <button className="secondary" onClick={() => window.print()}>{t('trace.print')}</button>}
      </div>
      <p className="muted">{t('trace.intro')}</p>
      <div className="card grid-form">
        <form onSubmit={byHarvestLot}>
          <label>{t('trace.harvestLot')}<input name="lot" placeholder="RAD-261222" autoCapitalize="characters" required /></label>
          <div className="actions"><button>{t('trace.search')}</button></div>
        </form>
        <label>{t('trace.seedLot')}
          <select value={query?.startsWith('seedLotId=') ? query.slice(10) : ''} onChange={(e) => setQuery(e.target.value ? `seedLotId=${e.target.value}` : null)}>
            <option value="">–</option>
            {seedLots.data?.map((l) => <option key={l.id} value={l.id}>{l.variety} · {l.lotCode} · {l.supplier}</option>)}
          </select>
        </label>
      </div>
      {trace.isLoading && <p>{t('common.loading')}</p>}
      {trace.isError && <p className="error">{errorText(t, trace.error)}</p>}
      {d && (
        <>
          {d.harvestLots.length > 0 && <p>{t('trace.lots')} : {d.harvestLots.map((l) => <code key={l}>{l} </code>)}</p>}
          <h2>{t('trace.deliveries', { count: d.deliveries.length })}</h2>
          {d.deliveries.length === 0 ? (
            <p className="muted">{t('trace.noDelivery')}</p>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>{t('orders.customer')}</th>
                    <th>{t('trace.contact')}</th>
                    <th>{t('trace.date')}</th>
                    <th>{t('orders.product')}</th>
                    <th className="num">{t('trace.quantity')}</th>
                    <th>{t('prep.lot')}</th>
                    <th>{t('trace.note')}</th>
                    <th>{t('orders.status')}</th>
                  </tr>
                </thead>
                <tbody>
                  {d.deliveries.map((x, i) => (
                    <tr key={i}>
                      <td>{x.customer}</td>
                      <td>
                        {x.phone && <a href={`tel:${x.phone.replace(/\s/g, '')}`}>{x.phone}</a>} {x.email && <a href={`mailto:${x.email}`}>{x.email}</a>}
                      </td>
                      <td>{dateWithYear(x.deliveryDate)}</td>
                      <td>{x.product}</td>
                      <td className="num">{x.quantity}</td>
                      <td>{x.lots.join(', ')}</td>
                      <td>{x.deliveryNoteNumber ?? x.number}</td>
                      <td><Pill tone={orderTone(x.status)}>{t(`orderStatus.${x.status}`)}</Pill></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <h2>{t('trace.sowings', { count: d.sowings.length })}</h2>
          {d.sowings.length > 0 && (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>{t('prep.variety')}</th>
                    <th>{t('planner.sow')}</th>
                    <th>{t('planner.harvest')}</th>
                    <th className="num">{t('trace.trays')}</th>
                    <th>{t('prep.lot')}</th>
                    <th>{t('trace.seedLot')}</th>
                  </tr>
                </thead>
                <tbody>
                  {d.sowings.map((s) => (
                    <tr key={s.id}>
                      <td>{s.variety}</td>
                      <td>{dateWithYear(s.sowDate)}</td>
                      <td>{dateWithYear(s.harvestDate)}</td>
                      <td className="num">{s.trayCount}</td>
                      <td>{s.lots.join(', ')}</td>
                      <td>{s.seedLots.map((l) => `${l.lotCode} (${l.supplier})`).join(', ') || '–'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  );
}
