import { addDays, isoWeekday, lineTotal } from '@pousse/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { TopBar } from '../components/Shell';
import { orderTone, Pill } from '../components/ui';
import { api } from '../lib/api';
import { dateWithYear, longDate } from '../lib/format';
import { chf, errorText, type OrderLine } from '../lib/sales';

interface PortalMe {
  farm: string;
  currency: string;
  customer: { id: string; name: string; deliveryDays: number[]; deliveryWindow: string | null };
  cutoff: { daysBefore: number; hour: number };
  now: string;
}
interface CatalogItem {
  id: string;
  name: string;
  sku: string;
  unit: string;
  netGrams: number;
  description: string | null;
  unitPrice: number;
  volumeDiscounts: Array<{ minQuantity: number; percent: number }>;
}
interface PortalOrder {
  id: string;
  number: string;
  deliveryDate: string;
  status: string;
  totalExclVat: number;
  note: string | null;
  editable: boolean;
  lines: OrderLine[];
}

/** Prochaines dates de livraison encore commandables (avant l'heure limite). */
function nextDates(me: PortalMe, count = 8): string[] {
  const today = me.now.slice(0, 10);
  const out: string[] = [];
  for (let d = today; out.length < count && d < addDays(today, 60); d = addDays(d, 1)) {
    if (me.customer.deliveryDays.length && !me.customer.deliveryDays.includes(isoWeekday(d))) continue;
    const cutoff = `${addDays(d, -me.cutoff.daysBefore)}T${String(me.cutoff.hour).padStart(2, '0')}:00`;
    if (me.now < cutoff) out.push(d);
  }
  return out;
}

/** Portail B2B : interface du client professionnel (M7). */
export function PortalApp({ name }: { name: string }) {
  const { t } = useTranslation();
  const me = useQuery({ queryKey: ['portal-me'], queryFn: () => api<PortalMe>('/portal/me') });
  const [editing, setEditing] = useState<PortalOrder | null>(null);
  if (!me.data) return <p className="center">{t('common.loading')}</p>;
  return (
    <div className="shell portal hue-culture">
      <TopBar farm={me.data.farm} name={name}>
        <span className="portal-client">{me.data.customer.name} · {name}</span>
      </TopBar>
      <main>
        <OrderBuilder me={me.data} editing={editing} onDone={() => setEditing(null)} />
        <MyOrders onEdit={setEditing} />
      </main>
    </div>
  );
}

function OrderBuilder({ me, editing, onDone }: { me: PortalMe; editing: PortalOrder | null; onDone: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const dates = nextDates(me);
  const [date, setDate] = useState(editing?.deliveryDate ?? dates[0] ?? '');
  const [qty, setQty] = useState<Record<string, number>>({});
  const [lastEditing, setLastEditing] = useState<string | null>(null);
  if ((editing?.id ?? null) !== lastEditing) {
    setLastEditing(editing?.id ?? null);
    setQty(Object.fromEntries(editing?.lines.map((l) => [l.productId, l.quantity]) ?? []));
    if (editing) setDate(editing.deliveryDate);
  }
  const catalog = useQuery({ queryKey: ['portal-catalog', date], queryFn: () => api<CatalogItem[]>(`/portal/catalog?date=${date}`), enabled: !!date });
  const lines = Object.entries(qty).filter(([, q]) => q > 0).map(([productId, quantity]) => ({ productId, quantity }));
  // Même calcul que le serveur : meilleure remise volume atteinte par la quantité.
  const total = (catalog.data ?? []).reduce((s, p) => {
    const q = qty[p.id] ?? 0;
    const pct = p.volumeDiscounts.filter((d) => q >= d.minQuantity).reduce((m, d) => Math.max(m, d.percent), 0);
    return s + lineTotal(q, p.unitPrice, pct);
  }, 0);
  const send = useMutation({
    mutationFn: () =>
      editing
        ? api<{ number: string }>(`/portal/orders/${editing.id}`, { method: 'PUT', json: { deliveryDate: date, lines } })
        : api<{ number: string }>('/portal/orders', { method: 'POST', json: { deliveryDate: date, lines } }),
    onSuccess: async () => {
      setQty({});
      await qc.invalidateQueries({ queryKey: ['portal-orders'] });
      onDone();
    },
  });
  const cutoffDate = date ? addDays(date, -me.cutoff.daysBefore) : '';

  return (
    <section>
      <h1>{editing ? `${t('portal.modify')} ${editing.number}` : t('portal.title')}</h1>
      <div className="card grid-form">
        <label>{t('portal.deliveryDate')}
          <select value={date} onChange={(e) => setDate(e.target.value)} disabled={!!editing}>
            {(editing ? [editing.deliveryDate] : dates).map((d) => <option key={d} value={d}>{longDate(d)}</option>)}
          </select>
        </label>
        <p className="muted small wide">
          {cutoffDate && t('portal.cutoff', { date: dateWithYear(cutoffDate), hour: me.cutoff.hour })}{' '}
          {me.customer.deliveryDays.length > 0 && t('portal.deliveryDays', { days: me.customer.deliveryDays.map((d) => t(`weekdays.${d}`)).join(', ') })}
        </p>
      </div>
      <div className="catalog">
        {catalog.data?.map((p) => (
          <div className="card product" key={p.id}>
            <strong>{p.name}</strong>
            <span className="muted small">{p.description}</span>
            <span>{chf(p.unitPrice, me.currency)} {t('portal.perUnit', { unit: t(`units.${p.unit}`) })}</span>
            {p.volumeDiscounts.length > 0 && (
              <span className="muted small">{p.volumeDiscounts.map((d) => t('portal.discount', { qty: d.minQuantity, pct: d.percent })).join(' · ')}</span>
            )}
            <input type="number" min={0} step={1} inputMode="numeric" aria-label={`${t('portal.quantity')} ${p.name}`} value={qty[p.id] ?? ''}
              onChange={(e) => setQty({ ...qty, [p.id]: Number(e.target.value) })} />
          </div>
        ))}
      </div>
      {send.isError && <p className="error">{errorText(t, send.error)}</p>}
      {send.isSuccess && !editing && <p className="muted">{t('portal.sent', { number: send.data.number })}</p>}
      <div className="actions">
        <strong>{t('common.total')} : {chf(total, me.currency)}</strong>
        {editing && <button className="secondary" onClick={onDone}>{t('common.cancel')}</button>}
        <button disabled={!lines.length || !date || send.isPending} onClick={() => send.mutate()}>
          {editing ? t('portal.save') : t('portal.send')}
        </button>
      </div>
    </section>
  );
}

function MyOrders({ onEdit }: { onEdit: (o: PortalOrder) => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const orders = useQuery({ queryKey: ['portal-orders'], queryFn: () => api<PortalOrder[]>('/portal/orders') });
  const cancel = useMutation({
    mutationFn: (id: string) => api(`/portal/orders/${id}/cancel`, { method: 'POST' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['portal-orders'] }),
  });
  return (
    <section>
      <h2>{t('portal.myOrders')}</h2>
      {orders.data?.length === 0 && <p className="muted">{t('portal.empty')}</p>}
      {orders.data?.map((o) => (
        <div className={`card ${o.status === 'cancelled' ? 'dim' : ''}`} key={o.id}>
          <div className="row">
            <strong>{longDate(o.deliveryDate)} · {o.number}</strong>
            <span className="muted">
              <Pill tone={orderTone(o.status)}>{t(`orderStatus.${o.status}`)}</Pill>
              {o.status === 'confirmed' && ` ${o.editable ? t('portal.editable') : t('portal.locked')}`}
            </span>
          </div>
          <p>{o.lines.map((l) => `${l.quantity} × ${l.product}`).join(', ')} · {chf(o.totalExclVat)}</p>
          {o.editable && (
            <div className="actions">
              <button className="secondary" onClick={() => onEdit(o)}>{t('portal.modify')}</button>
              <button className="danger" onClick={() => cancel.mutate(o.id)}>{t('portal.cancel')}</button>
            </div>
          )}
        </div>
      ))}
    </section>
  );
}
