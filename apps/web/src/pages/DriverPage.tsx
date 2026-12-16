import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { SignaturePad, type SignaturePadHandle } from '../components/SignaturePad';
import { api } from '../lib/api';
import { longDate, todayIso } from '../lib/format';
import { enqueueProof, flushProofs, isNetworkError, readProofs } from '../lib/proofQueue';
import { navLink, shrinkPhoto, type Stop, useDriverRoutes } from '../lib/routes';
import { errorText } from '../lib/sales';

/** Appli du livreur (smartphone) : arrêts dans l'ordre, navigation, signature et photo. */
export function DriverPage() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const date = todayIso();
  const routes = useDriverRoutes(date);
  const [active, setActive] = useState<Stop | null>(null);
  const [pending, setPending] = useState(readProofs().length);
  const [info, setInfo] = useState<string | null>(null);

  useEffect(() => {
    const flush = async () => {
      if (!readProofs().length) return;
      const r = await flushProofs();
      setPending(readProofs().length);
      if (r.sent) setInfo(t('driver.flushed', { count: r.sent }));
      if (r.refused.length) setInfo(r.refused.map((x) => `${x.customer} : ${t(`errors.${x.error}`, { defaultValue: x.error })}`).join(' · '));
      await qc.invalidateQueries({ queryKey: ['driver-routes'] });
    };
    void flush();
    window.addEventListener('online', flush);
    const timer = window.setInterval(flush, 30_000);
    return () => {
      window.removeEventListener('online', flush);
      window.clearInterval(timer);
    };
  }, [qc, t]);

  const queued = new Set(readProofs().map((p) => p.orderId));

  return (
    <section className="driver">
      <h1>{t('driver.title')}</h1>
      <p className="muted">{longDate(date)}</p>
      {pending > 0 && <div className="banner">{t('driver.pending', { count: pending })}</div>}
      {info && <p className="muted">{info}</p>}
      {routes.isLoading && <p>{t('common.loading')}</p>}
      {routes.data?.length === 0 && <p className="muted">{t('driver.none')}</p>}
      {routes.data?.map((r) => (
        <div key={r.id}>
          <div className="row">
            <h2>{r.name} <small>{r.startTime}{r.distanceKm ? ` · ${r.distanceKm} km` : ''}</small></h2>
            {r.mapsLink && <a className="button secondary" href={r.mapsLink} target="_blank" rel="noreferrer">{t('routes.map')}</a>}
          </div>
          <ol className="stops">
            {r.stops.map((s) => {
              const done = s.status === 'delivered' || s.status === 'invoiced' || queued.has(s.id);
              return (
                <li key={s.id} className={`card stop ${done ? 'done' : ''}`}>
                  <div className="row">
                    <strong>{s.stopPosition}. {s.customer}</strong>
                    <span className={s.late ? 'late' : 'muted'}>{s.eta ?? ''}{s.deliveryWindow ? ` (${s.deliveryWindow})` : ''}</span>
                  </div>
                  <div className="muted">{s.address}, {s.postalCode} {s.city}</div>
                  <ul className="small">
                    {s.lines?.map((l) => (
                      <li key={l.id}>{l.deliveredQuantity ?? l.quantity} × {l.product}</li>
                    ))}
                  </ul>
                  <div className="actions">
                    <a className="button secondary" href={navLink(s)} target="_blank" rel="noreferrer">{t('driver.navigate')}</a>
                    {s.phone && <a className="button secondary" href={`tel:${s.phone}`}>{t('driver.call')}</a>}
                    {!done && s.status === 'prepared' && <button onClick={() => setActive(s)}>{t('driver.deliver')}</button>}
                    {!done && s.status === 'confirmed' && <span className="late">{t('driver.notPrepared')}</span>}
                    {done && <span className="badge">✓ {queued.has(s.id) ? t('driver.queued') : t('orderStatus.delivered')}</span>}
                  </div>
                </li>
              );
            })}
          </ol>
        </div>
      ))}
      {active && (
        <ProofDialog
          stop={active}
          onDone={(offline) => {
            setActive(null);
            setPending(readProofs().length);
            setInfo(offline ? t('driver.savedOffline') : null);
            void qc.invalidateQueries({ queryKey: ['driver-routes'] });
          }}
          onCancel={() => setActive(null)}
        />
      )}
    </section>
  );
}

function ProofDialog({ stop, onDone, onCancel }: { stop: Stop; onDone: (offline: boolean) => void; onCancel: () => void }) {
  const { t } = useTranslation();
  const pad = useRef<SignaturePadHandle>(null);
  const [photo, setPhoto] = useState<string | null>(null);
  const [recipient, setRecipient] = useState('');
  const [qty, setQty] = useState<Record<string, number>>(() =>
    Object.fromEntries((stop.lines ?? []).map((l) => [l.id, l.deliveredQuantity ?? l.quantity])),
  );
  const [error, setError] = useState<string | null>(null);
  const [geo, setGeo] = useState<{ latitude: number; longitude: number } | null>(null);

  useEffect(() => {
    navigator.geolocation?.getCurrentPosition(
      (p) => setGeo({ latitude: p.coords.latitude, longitude: p.coords.longitude }),
      () => undefined,
      { timeout: 8000, maximumAge: 60_000 },
    );
  }, []);

  const send = useMutation({
    mutationFn: async () => {
      const signature = pad.current && !pad.current.isEmpty() ? pad.current.toDataUrl() : undefined;
      if (!signature && !photo) throw new Error('proof_required');
      const body = {
        recipient: recipient || undefined,
        signature,
        photo: photo ?? undefined,
        ...(geo ?? {}),
        lines: (stop.lines ?? []).map((l) => ({ lineId: l.id, quantity: qty[l.id] ?? l.quantity })),
      };
      try {
        await api(`/orders/${stop.id}/proof`, { method: 'POST', json: body });
        return false;
      } catch (e) {
        if (!isNetworkError(e)) throw e;
        if (!enqueueProof({ orderId: stop.id, customer: stop.customer, body })) throw new Error('storage_full');
        return true;
      }
    },
    onSuccess: onDone,
    onError: (e) => setError(e instanceof Error && !('status' in e) ? t(`driver.err.${e.message}`) : errorText(t, e)),
  });

  return (
    <div className="dialog-backdrop">
      <div className="dialog card">
        <h2>{stop.customer}</h2>
        <table>
          <tbody>
            {(stop.lines ?? []).map((l) => (
              <tr key={l.id}>
                <td>{l.product}</td>
                <td className="num">
                  <input
                    className="qty"
                    type="number"
                    min={0}
                    max={l.deliveredQuantity ?? l.quantity}
                    step="any"
                    value={qty[l.id] ?? ''}
                    onChange={(e) => setQty({ ...qty, [l.id]: Number(e.target.value) })}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="muted small">{t('driver.refusalHelp')}</p>
        <label>
          {t('driver.recipient')}
          <input value={recipient} onChange={(e) => setRecipient(e.target.value)} autoComplete="off" />
        </label>
        <div className="row">
          <span>{t('driver.signature')}</span>
          <button className="link" onClick={() => pad.current?.clear()}>{t('driver.clear')}</button>
        </div>
        <SignaturePad ref={pad} label={t('driver.signature')} />
        <label className="photo">
          {photo ? <img src={photo} alt={t('driver.photo')} /> : t('driver.takePhoto')}
          <input
            type="file"
            accept="image/*"
            capture="environment"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (f) setPhoto(await shrinkPhoto(f));
            }}
          />
        </label>
        {error && <p className="error">{error}</p>}
        <div className="actions">
          <button className="secondary" onClick={onCancel}>{t('common.cancel')}</button>
          <button onClick={() => send.mutate()} disabled={send.isPending}>{t('driver.confirm')}</button>
        </div>
      </div>
    </div>
  );
}
