import { addDays } from '@pousse/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { DeliveryProof } from '../components/DeliveryProof';
import { Kpi, Kpis, orderTone, Pill } from '../components/ui';
import { api } from '../lib/api';
import { longDate, todayIso } from '../lib/format';
import { type DeliveryRoute, type RoutesDay, type Stop, useRoutes, useRouteSettings } from '../lib/routes';
import { errorText } from '../lib/sales';

/** Tournées du jour : création par zone, ordre optimisé, livreur, heures estimées. */
export function RoutesPage({ canEdit }: { canEdit: boolean }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [date, setDate] = useState(addDays(todayIso(), 1));
  const day = useRoutes(date);
  const auto = useMutation({
    mutationFn: () => api('/routes/auto', { method: 'POST', json: { date } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['routes', date] }),
  });

  return (
    <section>
      <div className="row">
        <h1>{t('routes.title')}</h1>
        <div className="stepper">
          <button className="secondary" onClick={() => setDate(addDays(date, -1))}>‹</button>
          <input type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} />
          <button className="secondary" onClick={() => setDate(addDays(date, 1))}>›</button>
        </div>
      </div>
      <p className="muted">{longDate(date)}</p>
      {canEdit && <DepotForm />}
      {day.isLoading && <p>{t('common.loading')}</p>}
      {day.data && (
        <>
          {day.data.routes.length > 0 && (
            <Kpis>
              <Kpi label={t('routes.kpiRoutes')} value={day.data.routes.length} />
              <Kpi label={t('routes.kpiStops')} value={day.data.routes.reduce((s, r) => s + r.stops.length, 0)} />
              <Kpi label={t('routes.kpiUnrouted')} value={day.data.unrouted.length} tone={day.data.unrouted.length ? 'warn' : 'ok'} />
            </Kpis>
          )}
          {day.data.unrouted.length > 0 && (
            <div className="card pending">
              <div className="row">
                <strong>{t('routes.unrouted', { count: day.data.unrouted.length })}</strong>
                {canEdit && <button onClick={() => auto.mutate()} disabled={auto.isPending}>{t('routes.auto')}</button>}
              </div>
              <ul>
                {day.data.unrouted.map((s) => (
                  <li key={s.id}>
                    {s.customer} · {s.city} {s.zone && <span className="badge">{s.zone}</span>}
                    {s.lat === null && <span className="late"> · {t('routes.noCoords')}</span>}
                    {canEdit && day.data.routes.length > 0 && <AddToRoute stop={s} day={day.data} />}
                  </li>
                ))}
              </ul>
              {auto.isError && <p className="error">{errorText(t, auto.error)}</p>}
            </div>
          )}
          {day.data.routes.length === 0 && day.data.unrouted.length === 0 && <p className="muted">{t('routes.empty')}</p>}
          {day.data.routes.map((r) => (
            <RouteCard key={r.id} route={r} day={day.data} canEdit={canEdit} />
          ))}
        </>
      )}
    </section>
  );
}

function useRouteUpdate(route: DeliveryRoute) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (json: Record<string, unknown>) => api(`/routes/${route.id}`, { method: 'PUT', json }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['routes', route.date] }),
  });
}

function AddToRoute({ stop, day }: { stop: Stop; day: RoutesDay }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const add = useMutation({
    mutationFn: (routeId: string) => {
      const r = day.routes.find((x) => x.id === routeId)!;
      return api(`/routes/${routeId}`, { method: 'PUT', json: { orderIds: [...r.stops.map((s) => s.id), stop.id], optimize: true } });
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['routes', day.date] }),
  });
  return (
    <select className="inline-select" value="" onChange={(e) => e.target.value && add.mutate(e.target.value)} aria-label={t('routes.addTo')}>
      <option value="">{t('routes.addTo')}</option>
      {day.routes.map((r) => (
        <option key={r.id} value={r.id}>{r.name}</option>
      ))}
    </select>
  );
}

function RouteCard({ route, day, canEdit }: { route: DeliveryRoute; day: RoutesDay; canEdit: boolean }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const update = useRouteUpdate(route);
  const remove = useMutation({
    mutationFn: () => api(`/routes/${route.id}`, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['routes', route.date] }),
  });
  const ids = route.stops.map((s) => s.id);
  const move = (i: number, d: -1 | 1) => {
    const next = [...ids];
    [next[i], next[i + d]] = [next[i + d]!, next[i]!];
    update.mutate({ orderIds: next, optimize: false });
  };
  const without = (id: string) => update.mutate({ orderIds: ids.filter((x) => x !== id), optimize: false });

  return (
    <div className="card">
      <div className="row">
        <h2>
          {route.name} <small>{t(`routes.status.${route.status}`)}</small>
        </h2>
        <div className="actions">
          {route.mapsLink && <a className="button secondary" href={route.mapsLink} target="_blank" rel="noreferrer">{t('routes.map')}</a>}
          {canEdit && <button className="secondary" onClick={() => update.mutate({ optimize: true })}>{t('routes.optimize')}</button>}
          {canEdit && <button className="link" onClick={() => remove.mutate()}>{t('common.delete')}</button>}
        </div>
      </div>
      <p className="muted">
        {t('routes.summary', { start: route.startTime, end: route.endTime ?? '?', km: route.distanceKm ?? '?', count: route.stops.length })}
      </p>
      {canEdit && (
        <div className="inline wrap-form">
          <label>
            {t('routes.driver')}
            <select value={route.driverId ?? ''} onChange={(e) => update.mutate({ driverId: e.target.value || null })}>
              <option value="">{t('common.none')}</option>
              {day.drivers.map((d) => (
                <option key={d.id} value={d.id}>{d.name}</option>
              ))}
            </select>
          </label>
          <label>
            {t('routes.start')}
            <input type="time" defaultValue={route.startTime} onBlur={(e) => e.target.value && e.target.value !== route.startTime && update.mutate({ startTime: e.target.value })} />
          </label>
        </div>
      )}
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>#</th>
              <th>{t('routes.eta')}</th>
              <th>{t('orders.customer')}</th>
              <th>{t('routes.address')}</th>
              <th>{t('routes.window')}</th>
              <th>{t('orders.status')}</th>
              {canEdit && <th />}
            </tr>
          </thead>
          <tbody>
            {route.stops.map((s, i) => (
              <tr key={s.id}>
                <td>{s.stopPosition}</td>
                <td className={s.late ? 'late' : ''}>{s.eta ?? '–'}</td>
                <td>{s.customer}</td>
                <td>
                  {s.address}, {s.postalCode} {s.city}
                  {s.lat === null && <span className="late"> · {t('routes.noCoords')}</span>}
                </td>
                <td>{s.deliveryWindow ?? '–'}</td>
                <td>
                  <Pill tone={orderTone(s.status)}>{t(`orderStatus.${s.status}`)}</Pill>
                  {s.proof && <DeliveryProof orderId={s.id} recipient={s.proof.recipient} />}
                </td>
                {canEdit && (
                  <td className="nowrap">
                    <button className="link" disabled={i === 0} onClick={() => move(i, -1)} aria-label={t('routes.up')}>↑</button>
                    <button className="link" disabled={i === route.stops.length - 1} onClick={() => move(i, 1)} aria-label={t('routes.down')}>↓</button>
                    <button className="link" onClick={() => without(s.id)} aria-label={t('routes.remove')}>✕</button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {update.isError && <p className="error">{errorText(t, update.error)}</p>}
    </div>
  );
}

function DepotForm() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const s = useRouteSettings();
  const [open, setOpen] = useState(false);
  const save = useMutation({
    mutationFn: (json: unknown) => api('/settings/routes', { method: 'PUT', json }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['route-settings'] });
      setOpen(false);
    },
  });
  if (!s.data) return null;
  if (!open) {
    return (
      <p className="muted">
        {s.data.depotLat === null ? t('routes.noDepot') : t('routes.depot', { lat: s.data.depotLat.toFixed(4), lng: s.data.depotLng?.toFixed(4), start: s.data.routeStartTime })}{' '}
        <button className="link" onClick={() => setOpen(true)}>{t('common.edit')}</button>
      </p>
    );
  }
  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const n = (k: string) => (String(f.get(k)).trim() ? Number(f.get(k)) : null);
    save.mutate({ depotLat: n('lat'), depotLng: n('lng'), routeStartTime: String(f.get('start')) });
  }
  return (
    <form className="card grid-form" onSubmit={onSubmit}>
      <label>
        {t('routes.lat')}
        <input name="lat" type="number" step="any" defaultValue={s.data.depotLat ?? ''} />
      </label>
      <label>
        {t('routes.lng')}
        <input name="lng" type="number" step="any" defaultValue={s.data.depotLng ?? ''} />
      </label>
      <label>
        {t('routes.defaultStart')}
        <input name="start" type="time" defaultValue={s.data.routeStartTime} required />
      </label>
      <p className="muted wide">{t('routes.depotHelp')}</p>
      <div className="actions wide">
        <button type="button" className="secondary" onClick={() => setOpen(false)}>{t('common.cancel')}</button>
        <button type="submit">{t('common.save')}</button>
      </div>
      {save.isError && <p className="error wide">{errorText(t, save.error)}</p>}
    </form>
  );
}
