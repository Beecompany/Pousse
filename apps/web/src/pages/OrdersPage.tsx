import { addDays } from '@pousse/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { type EditableLine, LinesEditor, validLines } from '../components/LinesEditor';
import { Kpi, Kpis, orderTone, Pill } from '../components/ui';
import { api } from '../lib/api';
import { longDate, todayIso } from '../lib/format';
import { chf, errorText, type Order, useCustomers, useProducts } from '../lib/sales';

/** Lundi de la semaine d'une date. */
const monday = (iso: string) => {
  const d = new Date(`${iso}T00:00:00Z`).getUTCDay();
  return addDays(iso, d === 0 ? -6 : 1 - d);
};

export function OrdersPage({ canEdit }: { canEdit: boolean }) {
  const { t } = useTranslation();
  const [from, setFrom] = useState(() => monday(todayIso()));
  const to = addDays(from, 6);
  const [editing, setEditing] = useState<Order | 'new' | null>(null);
  const orders = useQuery({
    queryKey: ['orders', from, to],
    queryFn: () => api<Order[]>(`/orders?from=${from}&to=${to}&withLines=1`),
  });
  const byDate = new Map<string, Order[]>();
  for (const o of orders.data ?? []) byDate.set(o.deliveryDate, [...(byDate.get(o.deliveryDate) ?? []), o]);

  const live = orders.data?.filter((o) => o.status !== 'cancelled') ?? [];
  const out = live.filter((o) => ['delivered', 'invoiced'].includes(o.status)).length;

  return (
    <section>
      <div className="row">
        <h1>{t('orders.title')}</h1>
        <div className="actions">
          <div className="stepper">
            <button className="secondary" onClick={() => setFrom(addDays(from, -7))} aria-label={t('orders.prevWeek')}>←</button>
            <span className="muted">{t('common.from')} {longDate(from)} {t('common.to')} {longDate(to)}</span>
            <button className="secondary" onClick={() => setFrom(addDays(from, 7))} aria-label={t('orders.nextWeek')}>→</button>
          </div>
          {canEdit && !editing && <button onClick={() => setEditing('new')}>{t('orders.new')}</button>}
        </div>
      </div>
      {editing && <OrderForm order={editing === 'new' ? null : editing} onDone={() => setEditing(null)} />}
      {live.length > 0 && (
        <Kpis>
          <Kpi label={t('orders.kpiOrders')} value={live.length} sub={t('orders.kpiCustomers', { count: new Set(live.map((o) => o.customer)).size })} />
          <Kpi label={t('orders.kpiTotal')} value={chf(live.reduce((s, o) => s + o.totalExclVat, 0))} sub={t('orders.kpiExclVat')} />
          <Kpi label={t('orders.kpiDelivered')} value={<>{out} <small>/ {live.length}</small></>} meter={out / live.length} />
        </Kpis>
      )}
      {orders.isLoading && <p>{t('common.loading')}</p>}
      {orders.data?.length === 0 && <p className="muted">{t('orders.empty')}</p>}
      {[...byDate.entries()].map(([date, list]) => {
        const active = list.filter((o) => o.status !== 'cancelled');
        return (
          <div key={date}>
            <h2>{longDate(date)} <small className="muted">{t('orders.dayTotal', { count: active.length, total: chf(active.reduce((s, o) => s + o.totalExclVat, 0)) })}</small></h2>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>{t('orders.number')}</th>
                    <th>{t('orders.customer')}</th>
                    <th>{t('orders.lines')}</th>
                    <th>{t('orders.source')}</th>
                    <th>{t('orders.status')}</th>
                    <th className="num">{t('common.total')}</th>
                    {canEdit && <th />}
                  </tr>
                </thead>
                <tbody>
                  {list.map((o) => (
                    <tr key={o.id} className={o.status === 'cancelled' ? 'dim' : ''}>
                      <td>{o.number}</td>
                      <td>{o.customer}</td>
                      <td className="wrap">{o.lines?.map((l) => `${l.quantity} × ${l.product}`).join(', ')}</td>
                      <td>{t(`orderSource.${o.source}`)}</td>
                      <td><Pill tone={orderTone(o.status)}>{t(`orderStatus.${o.status}`)}</Pill></td>
                      <td className="num">{chf(o.totalExclVat)}</td>
                      {canEdit && (
                        <td>{['draft', 'confirmed'].includes(o.status) && <button className="link" onClick={() => setEditing(o)}>{t('common.edit')}</button>}</td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        );
      })}
      <RecurringSection canEdit={canEdit} />
    </section>
  );
}

function OrderForm({ order, onDone }: { order: Order | null; onDone: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const customers = useCustomers();
  const products = useProducts();
  const [customerId, setCustomerId] = useState(order?.customerId ?? '');
  const [deliveryDate, setDeliveryDate] = useState(order?.deliveryDate ?? addDays(todayIso(), 1));
  const [note, setNote] = useState(order?.note ?? '');
  const [lines, setLines] = useState<EditableLine[]>(
    order?.lines?.map((l) => ({ productId: l.productId, quantity: l.quantity })) ?? [{ productId: '', quantity: 1 }],
  );
  const done = async () => {
    await qc.invalidateQueries({ queryKey: ['orders'] });
    await qc.invalidateQueries({ queryKey: ['planning'] });
    onDone();
  };
  const save = useMutation({
    mutationFn: () => {
      const body = { deliveryDate, note: note || null, lines: validLines(lines) };
      return order
        ? api(`/orders/${order.id}`, { method: 'PUT', json: body })
        : api('/orders', { method: 'POST', json: { ...body, customerId } });
    },
    onSuccess: done,
  });
  const cancel = useMutation({ mutationFn: () => api(`/orders/${order!.id}/cancel`, { method: 'POST' }), onSuccess: done });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    save.mutate();
  }

  return (
    <form className="card grid-form" onSubmit={onSubmit}>
      <label>{t('orders.customer')}
        <select value={customerId} onChange={(e) => setCustomerId(e.target.value)} required disabled={!!order}>
          <option value="" />
          {customers.data?.filter((c) => c.active).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </label>
      <label>{t('orders.deliveryDate')}<input type="date" value={deliveryDate} onChange={(e) => setDeliveryDate(e.target.value)} required /></label>
      <label className="wide">{t('orders.note')}<input value={note} onChange={(e) => setNote(e.target.value)} /></label>
      <LinesEditor products={products.data ?? []} lines={lines} onChange={setLines} />
      {(save.isError || cancel.isError) && <p className="error wide">{errorText(t, save.error ?? cancel.error)}</p>}
      <div className="actions wide">
        {order && <button type="button" className="danger" onClick={() => cancel.mutate()}>{t('orders.cancelOrder')}</button>}
        <button type="button" className="secondary" onClick={onDone}>{t('common.cancel')}</button>
        <button disabled={save.isPending || validLines(lines).length === 0}>{t('common.save')}</button>
      </div>
    </form>
  );
}

interface Recurring {
  id: string;
  customerId: string;
  customer: string;
  weekday: number;
  startDate: string;
  endDate: string | null;
  paused: boolean;
  skipDates: string[];
  lines: EditableLine[];
}

function RecurringSection({ canEdit }: { canEdit: boolean }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ['recurring'], queryFn: () => api<Recurring[]>('/recurring') });
  const products = useProducts();
  const [editing, setEditing] = useState<Recurring | 'new' | null>(null);
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: ['recurring'] }), qc.invalidateQueries({ queryKey: ['orders'] })]);
  const pause = useMutation({
    mutationFn: (r: Recurring) => api(`/recurring/${r.id}/pause`, { method: 'POST', json: { paused: !r.paused } }),
    onSuccess: refresh,
  });
  const name = (id: string) => products.data?.find((p) => p.id === id)?.name ?? '?';

  return (
    <>
      <div className="row" style={{ marginTop: '2.25rem' }}>
        <h2>{t('orders.recurringTitle')}</h2>
        {canEdit && !editing && <button className="secondary" onClick={() => setEditing('new')}>{t('orders.newRecurring')}</button>}
      </div>
      {editing && <RecurringForm rule={editing === 'new' ? null : editing} onDone={async () => { setEditing(null); await refresh(); }} />}
      {list.data?.length === 0 && <p className="muted">{t('orders.noRecurring')}</p>}
      {list.data && list.data.length > 0 && (
        <div className="table-wrap">
          <table>
            <tbody>
              {list.data.map((r) => (
                <tr key={r.id} className={r.paused ? 'dim' : ''}>
                  <td>{r.customer}</td>
                  <td>{t('orders.every', { day: t(`weekdays.${r.weekday}`) })}{r.paused && ` (${t('orders.paused')})`}</td>
                  <td className="wrap">{r.lines.map((l) => `${l.quantity} × ${name(l.productId)}`).join(', ')}</td>
                  <td className="wrap muted">{r.skipDates.length > 0 && t('orders.skipped', { dates: r.skipDates.join(', ') })}</td>
                  {canEdit && (
                    <td>
                      <button className="link" onClick={() => setEditing(r)}>{t('common.edit')}</button>
                      <button className="link" onClick={() => pause.mutate(r)}>{r.paused ? t('orders.resume') : t('orders.pause')}</button>
                      <SkipButton id={r.id} onDone={refresh} />
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

function SkipButton({ id, onDone }: { id: string; onDone: () => Promise<unknown> }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState('');
  const skip = useMutation({
    mutationFn: () => api(`/recurring/${id}/skip`, { method: 'POST', json: { date } }),
    onSuccess: async () => {
      setOpen(false);
      await onDone();
    },
  });
  if (!open) return <button className="link" onClick={() => setOpen(true)}>{t('orders.skip')}</button>;
  return (
    <form className="inline" onSubmit={(e) => { e.preventDefault(); skip.mutate(); }}>
      <input type="date" required value={date} onChange={(e) => setDate(e.target.value)} aria-label={t('orders.skipDate')} />
      <button>{t('common.save')}</button>
      <button type="button" className="link" onClick={() => setOpen(false)}>{t('common.cancel')}</button>
    </form>
  );
}

function RecurringForm({ rule, onDone }: { rule: Recurring | null; onDone: () => void }) {
  const { t } = useTranslation();
  const customers = useCustomers();
  const products = useProducts();
  const [customerId, setCustomerId] = useState(rule?.customerId ?? '');
  const [weekday, setWeekday] = useState(rule?.weekday ?? 2);
  const [startDate, setStartDate] = useState(rule?.startDate ?? todayIso());
  const [endDate, setEndDate] = useState(rule?.endDate ?? '');
  const [lines, setLines] = useState<EditableLine[]>(rule?.lines ?? [{ productId: '', quantity: 1 }]);
  const save = useMutation({
    mutationFn: () => {
      const body = { customerId, weekday, startDate, endDate: endDate || null, lines: validLines(lines) };
      return rule ? api(`/recurring/${rule.id}`, { method: 'PUT', json: body }) : api('/recurring', { method: 'POST', json: body });
    },
    onSuccess: onDone,
  });
  return (
    <form className="card grid-form" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
      <label>{t('orders.customer')}
        <select value={customerId} onChange={(e) => setCustomerId(e.target.value)} required>
          <option value="" />
          {customers.data?.filter((c) => c.active).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </label>
      <label>{t('orders.weekday')}
        <select value={weekday} onChange={(e) => setWeekday(Number(e.target.value))}>
          {[1, 2, 3, 4, 5, 6, 7].map((d) => <option key={d} value={d}>{t(`weekdays.${d}`)}</option>)}
        </select>
      </label>
      <label>{t('orders.start')}<input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} required /></label>
      <label>{t('orders.end')}<input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} /></label>
      <LinesEditor products={products.data ?? []} lines={lines} onChange={setLines} />
      {save.isError && <p className="error wide">{errorText(t, save.error)}</p>}
      <div className="actions wide">
        <button type="button" className="secondary" onClick={onDone}>{t('common.cancel')}</button>
        <button disabled={save.isPending || validLines(lines).length === 0}>{t('common.save')}</button>
      </div>
    </form>
  );
}
