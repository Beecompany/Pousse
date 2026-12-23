import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../lib/api';
import type { InvoiceDetail } from '../lib/billing';
import { errorText } from '../lib/sales';

const dateTime = (s: string) => new Date(s).toLocaleString('fr-CH', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Zurich' });

/** Envoi de la facture par e-mail, avec confirmation de l'adresse, et journal des envois. */
export function InvoiceMails({ invoice: i, canEdit }: { invoice: InvoiceDetail; canEdit: boolean }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [asking, setAsking] = useState(false);
  const already = i.mails.some((m) => m.reminderLevel === 0 && m.status !== 'failed');
  const send = useMutation({
    mutationFn: () => api<{ to: string }>(`/invoices/${i.id}/send`, { method: 'POST', json: { again: already } }),
    onSuccess: () => setAsking(false),
    onSettled: async () => {
      await qc.invalidateQueries({ queryKey: ['invoice', i.id] });
      await qc.invalidateQueries({ queryKey: ['invoices'] });
    },
  });
  const canSend = canEdit && i.status !== 'cancelled';
  if (!canSend && !i.mails.length) return null;
  return (
    <div className="mails">
      <h3>{t('mail.title')}</h3>
      {i.mails.length > 0 && (
        <ul>
          {i.mails.map((m) => (
            <li key={m.id} className={m.status === 'failed' || m.status === 'unknown' ? 'late' : ''}>
              {dateTime(m.at)} · {m.reminderLevel ? t('billing.reminderBadge', { level: m.reminderLevel }) : t(i.kind === 'invoice' ? 'billing.invoice' : 'billing.creditNote')} · {m.recipient} ·{' '}
              {t(`mail.status.${m.status}`)}
              {m.error && m.status !== 'sent' && ` (${m.error})`}
            </li>
          ))}
        </ul>
      )}
      {canSend && !i.mailTo && <p className="muted">{t('errors.mail_no_recipient')}</p>}
      {canSend && i.mailTo && !asking && (
        <button className={already ? 'secondary' : ''} onClick={() => { send.reset(); setAsking(true); }}>{t(already ? 'mail.sendAgain' : 'mail.send')}</button>
      )}
      {asking && i.mailTo && (
        <div className="pending card">
          <p>{t(already ? 'mail.confirmAgain' : 'mail.confirm', { to: i.mailTo })}</p>
          <div className="actions">
            <button className="secondary" onClick={() => setAsking(false)}>{t('common.cancel')}</button>
            <button disabled={send.isPending} onClick={() => send.mutate()}>{send.isPending ? t('mail.sending') : t('mail.confirmSend')}</button>
          </div>
        </div>
      )}
      {send.isError && <p className="error">{errorText(t, send.error)}</p>}
    </div>
  );
}
