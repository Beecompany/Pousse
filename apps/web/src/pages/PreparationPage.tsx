import { addDays } from '@pousse/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { DeliveryProof } from '../components/DeliveryProof';
import { Kpi, Kpis, orderTone, Pill } from '../components/ui';
import { api } from '../lib/api';
import { openPdf, type Preparation, usePreparation } from '../lib/billing';
import { longDate, shortDate, todayIso } from '../lib/format';
import { errorText } from '../lib/sales';

type PrepOrder = Preparation['orders'][number];

/** Préparation des livraisons du jour : récolte par lot, BL, étiquettes, livraison. */
export function PreparationPage({ canEdit }: { canEdit: boolean }) {
  const { t } = useTranslation();
  const [date, setDate] = useState(todayIso());
  const prep = usePreparation(date);
  const orders = prep.data?.orders ?? [];
  const ready = orders.filter((o) => o.status !== 'confirmed').length;
  const grams = prep.data?.harvest.reduce((s, h) => s + h.grams, 0) ?? 0;
  const trays = prep.data?.harvest.reduce((s, h) => s + h.trays, 0) ?? 0;

  return (
    <section>
      <div className="row">
        <h1>{t('prep.title')}</h1>
        <div className="stepper">
          <button className="secondary" onClick={() => setDate(addDays(date, -1))}>‹</button>
          <input type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} />
          <button className="secondary" onClick={() => setDate(addDays(date, 1))}>›</button>
        </div>
      </div>
      <p className="muted">{t('prep.subtitle', { date: longDate(date) })}</p>
      {prep.isLoading && <p>{t('common.loading')}</p>}
      {prep.isError && <p className="error">{t('common.error')}</p>}
      {prep.data && (
        <>
          {orders.length > 0 && (
            <Kpis>
              <Kpi label={t('prep.kpiReady')} value={<>{ready} <small>/ {orders.length}</small></>} meter={ready / orders.length} />
              <Kpi label={t('prep.kpiHarvest')} value={`${(grams / 1000).toLocaleString('fr-CH', { maximumFractionDigits: 1 })} kg`} sub={t('today.trays', { count: trays })} />
              <Kpi label={t('prep.kpiVarieties')} value={prep.data.harvest.length} />
            </Kpis>
          )}
          <h2>{t('prep.harvest', { date: longDate(prep.data.harvestDate) })}</h2>
          {prep.data.harvest.length === 0 ? (
            <p className="muted">{t('prep.nothing')}</p>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>{t('prep.variety')}</th>
                    <th>{t('prep.lot')}</th>
                    <th className="num">{t('prep.grams')}</th>
                    <th className="num">{t('prep.trays')}</th>
                  </tr>
                </thead>
                <tbody>
                  {prep.data.harvest.map((h) => (
                    <tr key={h.varietyId}>
                      <td>{h.variety}</td>
                      <td><code>{h.lot}</code></td>
                      <td className="num">{h.grams.toLocaleString('fr-CH')} g</td>
                      <td className="num">{h.trays}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <h2>{t('prep.orders', { count: prep.data.orders.length })}</h2>
          {prep.data.orders.map((o) => (
            <PrepCard key={o.id} order={o} canEdit={canEdit} />
          ))}
        </>
      )}
    </section>
  );
}

function PrepCard({ order, canEdit }: { order: PrepOrder; canEdit: boolean }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [qty, setQty] = useState<Record<string, number>>(() =>
    Object.fromEntries(order.lines.map((l) => [l.id, l.deliveredQuantity ?? l.quantity])),
  );
  // Lots changés à la main ; sinon ceux proposés par le serveur.
  const [picked, setPicked] = useState<Record<string, string[]>>({});
  const lotsOf = (v: PrepOrder['lots'][number]) => picked[v.varietyId] ?? v.selected;
  const act = useMutation({
    mutationFn: (step: 'prepare' | 'deliver') =>
      api(`/orders/${order.id}/${step}`, { method: 'POST', json: {
        ...(step === 'prepare' ? { lots: Object.fromEntries(order.lots.filter((v) => lotsOf(v).length).map((v) => [v.varietyId, lotsOf(v)])) } : {}),
        lines: order.lines.map((l) => ({ lineId: l.id, quantity: qty[l.id] ?? l.quantity })) } }),
    onSuccess: () => setPicked({}),
    onSettled: () => qc.invalidateQueries({ queryKey: ['preparation'] }),
  });
  const editable = canEdit && (order.status === 'confirmed' || order.status === 'prepared');
  const boxes = order.lines.some((l) => l.unit === 'box' || l.unit === 'piece');

  return (
    <div className="card">
      <div className="row">
        <div>
          <strong>{order.customer}</strong> <span className="muted">{order.number}</span>
          {order.zone && <span className="badge">{order.zone}</span>}
          {order.deliveryWindow && <span className="muted"> · {order.deliveryWindow}</span>}
        </div>
        <Pill tone={orderTone(order.status)}>{t(`orderStatus.${order.status}`)}</Pill>
      </div>
      <table>
        <thead>
          <tr>
            <th>{t('orders.product')}</th>
            <th className="num">{t('prep.ordered')}</th>
            <th className="num">{order.status === 'confirmed' ? t('prep.prepared') : t('prep.delivered')}</th>
          </tr>
        </thead>
        <tbody>
          {order.lines.map((l) => (
            <tr key={l.id}>
              <td>{l.product}</td>
              <td className="num">{l.quantity}</td>
              <td className="num">
                {editable ? (
                  <input
                    className="qty"
                    type="number"
                    min={0}
                    step="any"
                    value={qty[l.id] ?? ''}
                    onChange={(e) => setQty({ ...qty, [l.id]: Number(e.target.value) })}
                  />
                ) : (
                  (l.deliveredQuantity ?? l.quantity)
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {editable && order.lots.map((v) => (
        <div key={v.varietyId} className="lots">
          <span>{t('prep.lotOf', { variety: v.variety })}</span>
          {v.options.length === 0 && <span className="late">{t('prep.noHarvest', { lot: v.planned })}</span>}
          {v.options.map((x) => (
            <label key={x.lot} className="check">
              <input
                type="checkbox"
                checked={lotsOf(v).includes(x.lot)}
                onChange={(e) => {
                  const next = e.target.checked ? [...lotsOf(v), x.lot] : lotsOf(v).filter((l) => l !== x.lot);
                  if (next.length) setPicked({ ...picked, [v.varietyId]: next });
                }}
              />
              <code>{x.lot}</code> {t('prep.harvestedOn', { date: shortDate(x.harvestDate) })}
            </label>
          ))}
          {v.unconfirmed && v.options.length > 0 && <span className="late">{t('prep.unconfirmed')}</span>}
        </div>
      ))}
      <div className="actions">
        {editable && order.status === 'confirmed' && <button onClick={() => act.mutate('prepare')}>{t('prep.prepare')}</button>}
        {editable && order.status === 'prepared' && (
          <>
            <button className="secondary" onClick={() => act.mutate('prepare')}>{t('prep.updatePrepared')}</button>
            <button onClick={() => act.mutate('deliver')}>{t('prep.deliver')}</button>
          </>
        )}
        {order.deliveryNoteNumber && (
          <>
            <button className="secondary" onClick={() => openPdf(`/orders/${order.id}/delivery-note.pdf`)}>
              {t('prep.deliveryNote', { number: order.deliveryNoteNumber })}
            </button>
            {boxes && <button className="secondary" onClick={() => openPdf(`/orders/${order.id}/box-labels.pdf`)}>{t('prep.labels')}</button>}
          </>
        )}
      </div>
      {order.proof && <DeliveryProof orderId={order.id} recipient={order.proof.recipient} />}
      {act.isError && <p className="error">{errorText(t, act.error)}</p>}
    </div>
  );
}
