import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { PasswordForm } from '../components/PasswordForm';
import { api } from '../lib/api';
import { dateWithYear } from '../lib/format';
import { chf, type Customer, errorText, usePriceLists, useProducts } from '../lib/sales';
import { useCustomers } from '../lib/sales';

interface CustomerDetail extends Customer {
  prices: Array<{ id: string; productId: string; unitPrice: number; validFrom: string | null; validTo: string | null }>;
  portalUsers: Array<{ id: string; name: string; email: string }>;
}

export function CustomersPage({ canEdit }: { canEdit: boolean }) {
  const { t } = useTranslation();
  const list = useCustomers();
  const lists = usePriceLists();
  const [editing, setEditing] = useState<Customer | 'new' | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  return (
    <section>
      <div className="row">
        <h1>{t('customers.title')}</h1>
        {canEdit && !editing && <button onClick={() => setEditing('new')}>{t('customers.new')}</button>}
      </div>
      {editing && <CustomerForm customer={editing === 'new' ? null : editing} onDone={() => setEditing(null)} />}
      {list.data?.length === 0 && <p className="muted">{t('customers.empty')}</p>}
      {list.data && list.data.length > 0 && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{t('customers.f.name')}</th>
                <th>{t('customers.f.city')}</th>
                <th>{t('customers.f.priceList')}</th>
                <th>{t('customers.f.deliveryDays')}</th>
                <th>{t('customers.f.zone')}</th>
                <th>{t('customers.f.billingFrequency')}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {list.data.map((c) => (
                <tr key={c.id} className={c.active ? '' : 'dim'}>
                  <td><button className="link strong" onClick={() => setOpen(open === c.id ? null : c.id)}>{c.name}</button></td>
                  <td>{c.postalCode} {c.city}</td>
                  <td>{lists.data?.find((l) => l.id === c.priceListId)?.name ?? '–'}</td>
                  <td>{c.deliveryDays.map((d) => t(`weekdays.${d}`).slice(0, 3)).join(', ') || '–'}</td>
                  <td>{c.zone ?? '–'}</td>
                  <td>{t(`customers.billing.${c.billingFrequency}`)}</td>
                  <td>{canEdit && <button className="link" onClick={() => setEditing(c)}>{t('common.edit')}</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {open && <CustomerDetailCard id={open} canEdit={canEdit} />}
    </section>
  );
}

export function CustomerForm({ customer, defaults, onDone }: { customer: Customer | null; defaults?: { priceListId?: string; country?: 'CH' | 'FR' }; onDone: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const lists = usePriceLists();
  const [days, setDays] = useState<number[]>(customer?.deliveryDays ?? []);
  const save = useMutation({
    mutationFn: (json: unknown) => (customer ? api(`/customers/${customer.id}`, { method: 'PUT', json }) : api('/customers', { method: 'POST', json })),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['customers'] });
      onDone();
    },
  });
  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const s = (k: string) => String(f.get(k) ?? '').trim();
    const n = (k: string) => (s(k) ? s(k) : null);
    save.mutate({
      name: s('name'),
      kind: s('kind'),
      priceListId: n('priceListId'),
      email: n('email'),
      phone: n('phone'),
      billingAddress: s('billingAddress'),
      deliveryAddress: n('deliveryAddress'),
      postalCode: s('postalCode'),
      city: s('city'),
      country: s('country'),
      vatNumber: n('vatNumber'),
      siren: n('siren'),
      deliveryDays: days,
      deliveryWindow: n('deliveryWindow'),
      zone: n('zone'),
      billingFrequency: s('billingFrequency'),
      paymentTermsDays: Number(s('paymentTermsDays') || 30),
      latitude: n('latitude') === null ? null : Number(n('latitude')),
      longitude: n('longitude') === null ? null : Number(n('longitude')),
      notes: n('notes'),
      active: f.get('active') === 'on',
    });
  }
  const c = customer;
  return (
    <form className="card grid-form" onSubmit={onSubmit}>
      <label className="wide">{t('customers.f.name')}<input name="name" defaultValue={c?.name} required /></label>
      <label>{t('customers.f.kind')}
        <select name="kind" defaultValue={c?.kind ?? 'b2b'}>{(['b2b', 'b2c'] as const).map((k) => <option key={k} value={k}>{t(`customers.kinds.${k}`)}</option>)}</select>
      </label>
      <label>{t('customers.f.priceList')}
        <select name="priceListId" defaultValue={c ? (c.priceListId ?? '') : (defaults?.priceListId ?? '')}><option value="">–</option>{lists.data?.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select>
      </label>
      <label>{t('customers.f.email')}<input name="email" type="email" defaultValue={c?.email ?? ''} /></label>
      <label>{t('customers.f.phone')}<input name="phone" defaultValue={c?.phone ?? ''} /></label>
      <label className="wide">{t('customers.f.billingAddress')}<input name="billingAddress" defaultValue={c?.billingAddress} required /></label>
      <label>{t('customers.f.postalCode')}<input name="postalCode" defaultValue={c?.postalCode} required /></label>
      <label>{t('customers.f.city')}<input name="city" defaultValue={c?.city} required /></label>
      <label>{t('customers.f.country')}<select name="country" defaultValue={c?.country ?? defaults?.country ?? 'CH'}><option>CH</option><option>FR</option></select></label>
      <label>{t('customers.f.vatNumber')}<input name="vatNumber" defaultValue={c?.vatNumber ?? ''} /></label>
      <label>{t('customers.f.siren')}<input name="siren" inputMode="numeric" defaultValue={c?.siren ?? ''} /></label>
      <label className="wide">{t('customers.f.deliveryAddress')}<input name="deliveryAddress" defaultValue={c?.deliveryAddress ?? ''} /></label>
      <fieldset className="wide days">
        <legend>{t('customers.f.deliveryDays')}</legend>
        {[1, 2, 3, 4, 5, 6, 7].map((d) => (
          <label key={d} className="check">
            <input type="checkbox" checked={days.includes(d)} onChange={(e) => setDays(e.target.checked ? [...days, d].sort() : days.filter((x) => x !== d))} />
            {t(`weekdays.${d}`)}
          </label>
        ))}
      </fieldset>
      <label>{t('customers.f.deliveryWindow')}<input name="deliveryWindow" defaultValue={c?.deliveryWindow ?? ''} placeholder="7h-10h" /></label>
      <label>{t('customers.f.zone')}<input name="zone" defaultValue={c?.zone ?? ''} /></label>
      <label>{t('customers.f.latitude')}<input name="latitude" type="number" step="any" defaultValue={c?.latitude ?? ''} /></label>
      <label>{t('customers.f.longitude')}<input name="longitude" type="number" step="any" defaultValue={c?.longitude ?? ''} /></label>
      <label>{t('customers.f.billingFrequency')}
        <select name="billingFrequency" defaultValue={c?.billingFrequency ?? 'monthly'}>
          {(['monthly', 'per_delivery'] as const).map((k) => <option key={k} value={k}>{t(`customers.billing.${k}`)}</option>)}
        </select>
      </label>
      <label>{t('customers.f.paymentTermsDays')}<input name="paymentTermsDays" type="number" min={0} defaultValue={c?.paymentTermsDays ?? 30} /></label>
      <label className="wide">{t('customers.f.notes')}<input name="notes" defaultValue={c?.notes ?? ''} /></label>
      <label className="check"><input name="active" type="checkbox" defaultChecked={c?.active ?? true} />{t('customers.f.active')}</label>
      {save.isError && <p className="error wide">{errorText(t, save.error)}</p>}
      <div className="actions wide">
        <button type="button" className="secondary" onClick={onDone}>{t('common.cancel')}</button>
        <button disabled={save.isPending}>{t('common.save')}</button>
      </div>
    </form>
  );
}

function CustomerDetailCard({ id, canEdit }: { id: string; canEdit: boolean }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const products = useProducts();
  const detail = useQuery({ queryKey: ['customer', id], queryFn: () => api<CustomerDetail>(`/customers/${id}`) });
  const refresh = () => qc.invalidateQueries({ queryKey: ['customer', id] });
  const addPrice = useMutation({ mutationFn: (json: unknown) => api(`/customers/${id}/prices`, { method: 'POST', json }), onSuccess: refresh });
  const delPrice = useMutation({ mutationFn: (pid: string) => api(`/customers/${id}/prices/${pid}`, { method: 'DELETE' }), onSuccess: refresh });
  const invite = useMutation({ mutationFn: (json: unknown) => api('/portal-users', { method: 'POST', json }), onSuccess: refresh });
  const [resetting, setResetting] = useState<string | null>(null);
  const reset = useMutation({
    mutationFn: ({ uid, password }: { uid: string; password: string }) => api(`/portal-users/${uid}/password`, { method: 'POST', json: { password } }),
    onSuccess: () => setResetting(null),
  });
  const revoke = useMutation({ mutationFn: (uid: string) => api(`/portal-users/${uid}`, { method: 'DELETE' }), onSuccess: refresh });
  const locate = useMutation({
    mutationFn: () => api(`/customers/${id}/geocode`, { method: 'POST' }),
    onSuccess: async () => {
      await refresh();
      await qc.invalidateQueries({ queryKey: ['customers'] });
    },
  });
  const d = detail.data;
  if (!d) return null;
  const name = (pid: string) => products.data?.find((p) => p.id === pid)?.name ?? '?';

  return (
    <div className="card">
      <h2>{d.name}</h2>
      <p className="muted">{d.billingAddress}, {d.postalCode} {d.city} · {d.email ?? ''} {d.phone ?? ''}</p>
      <p className="muted">
        {d.latitude !== null && d.longitude !== null ? t('customers.located', { lat: d.latitude.toFixed(4), lng: d.longitude.toFixed(4) }) : t('customers.notLocated')}{' '}
        {canEdit && <button className="link" onClick={() => locate.mutate()} disabled={locate.isPending}>{t('customers.locate')}</button>}
        {locate.isError && <span className="error"> {errorText(t, locate.error)}</span>}
      </p>
      <h3>{t('customers.negotiated')}</h3>
      {d.prices.length === 0 && <p className="muted">{t('customers.noNegotiated')}</p>}
      <ul>
        {d.prices.map((p) => (
          <li key={p.id}>
            {name(p.productId)} : {chf(p.unitPrice)}
            {p.validFrom && ` · ${t('customers.validFrom')} ${dateWithYear(p.validFrom)}`}
            {p.validTo && ` ${t('customers.validTo')} ${dateWithYear(p.validTo)}`}
            {canEdit && <button className="link" onClick={() => delPrice.mutate(p.id)}>{t('common.delete')}</button>}
          </li>
        ))}
      </ul>
      {canEdit && (
        <form
          className="inline wrap-form"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            addPrice.mutate({
              productId: f.get('productId'),
              unitPrice: Number(f.get('unitPrice')),
              validFrom: f.get('validFrom') || null,
              validTo: f.get('validTo') || null,
            });
            e.currentTarget.reset();
          }}
        >
          <select name="productId" required aria-label={t('orders.product')}>{products.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
          <input name="unitPrice" type="number" step="0.01" min={0} required placeholder={t('customers.price')} aria-label={t('customers.price')} />
          <input name="validFrom" type="date" aria-label={t('customers.validFrom')} />
          <input name="validTo" type="date" aria-label={t('customers.validTo')} />
          <button>{t('common.add')}</button>
        </form>
      )}
      <h3>{t('customers.portal')}</h3>
      {d.portalUsers.length === 0 && <p className="muted">{t('customers.portalNone')}</p>}
      <ul>
        {d.portalUsers.map((u) => (
          <li key={u.id}>
            {u.name} · {u.email}
            {canEdit &&
              (resetting === u.id ? (
                <PasswordForm busy={reset.isPending} onCancel={() => setResetting(null)} onSubmit={(password) => reset.mutate({ uid: u.id, password })} />
              ) : (
                <>
                  <button className="link" onClick={() => { reset.reset(); setResetting(u.id); }}>{t('team.resetPassword')}</button>
                  <button className="link" onClick={() => revoke.mutate(u.id)}>{t('customers.portalRevoke')}</button>
                </>
              ))}
          </li>
        ))}
      </ul>
      {reset.isSuccess && <p className="muted">{t('team.resetDone')}</p>}
      {(reset.isError || revoke.isError) && <p className="error">{errorText(t, reset.error ?? revoke.error)}</p>}
      {canEdit && (
        <form
          className="inline wrap-form"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            invite.mutate({ customerId: id, name: f.get('name'), email: f.get('email'), password: f.get('password') });
          }}
        >
          <input name="name" required placeholder={t('customers.portalName')} aria-label={t('customers.portalName')} />
          <input name="email" type="email" required placeholder={t('customers.f.email')} aria-label={t('customers.f.email')} />
          <input name="password" required minLength={10} placeholder={t('customers.portalPassword')} aria-label={t('customers.portalPassword')} />
          <button>{t('customers.portalInvite')}</button>
        </form>
      )}
      {invite.isError && <p className="error">{errorText(t, invite.error)}</p>}
      {canEdit && <p className="muted small">{t('customers.portalHint')}</p>}
    </div>
  );
}
