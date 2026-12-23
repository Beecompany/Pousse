import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../lib/api';
import { errorText } from '../lib/sales';

interface Proof {
  recipient: string | null;
  note: string | null;
  at: string;
  user: string;
  latitude: number | null;
  longitude: number | null;
  signature: boolean;
  photo: boolean;
}

const dateTime = (s: string) => new Date(s).toLocaleString('fr-CH', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Zurich' });

/** Preuve de livraison : bouton avec le nom de la personne, puis signature, photo et lieu. */
export function DeliveryProof({ orderId, recipient }: { orderId: string; recipient: string | null }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const p = useQuery({ queryKey: ['proof', orderId], queryFn: () => api<Proof>(`/orders/${orderId}/proof`), enabled: open });
  const image = (kind: 'signature' | 'photo') => {
    const src = `/api/orders/${orderId}/proof/${kind}`;
    return (
      <figure>
        <figcaption className="muted small">{t(`proof.${kind}`)}</figcaption>
        <a href={src} target="_blank" rel="noreferrer"><img src={src} alt={t(`proof.${kind}`)} /></a>
      </figure>
    );
  };
  return (
    <div className="proof">
      <button className="link" aria-expanded={open} onClick={() => setOpen(!open)}>
        ✓ {recipient ? t('proof.receivedBy', { name: recipient }) : t('proof.title')} {open ? '▾' : '▸'}
      </button>
      {open && p.isLoading && <p className="muted">{t('common.loading')}</p>}
      {open && p.isError && <p className="error">{errorText(t, p.error)}</p>}
      {open && p.data && (
        <div className="proof-details">
          <p>{t('proof.at', { date: dateTime(p.data.at), user: p.data.user })}</p>
          {p.data.note && <p>{p.data.note}</p>}
          {p.data.latitude !== null && p.data.longitude !== null && (
            <p>
              <a href={`https://www.google.com/maps?q=${p.data.latitude},${p.data.longitude}`} target="_blank" rel="noreferrer">{t('proof.map')}</a>
            </p>
          )}
          <div className="proof-images">
            {p.data.signature && image('signature')}
            {p.data.photo && image('photo')}
          </div>
        </div>
      )}
    </div>
  );
}
