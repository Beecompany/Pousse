import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../lib/api';
import { errorText } from '../lib/sales';

interface Report {
  at: string;
  hubspot?: { companies: number; contacts: number; deals: number; imported: number; errors: string[] };
  brevo?: { contacts: number; errors: string[] };
}
interface Integrations {
  hubspot: string | null;
  brevo: string | null;
  brevoListId: number | null;
  mailSenderEmail: string | null;
  mailSenderName: string | null;
  lastSyncAt: string | null;
  lastSyncReport: Report | null;
}

/** Clés HubSpot et Brevo, synchronisation et dernier rapport (Q18). */
export function IntegrationsCard() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const s = useQuery({ queryKey: ['integrations'], queryFn: () => api<Integrations>('/settings/integrations') });
  const refresh = () => qc.invalidateQueries({ queryKey: ['integrations'] });
  const save = useMutation({ mutationFn: (json: unknown) => api('/settings/integrations', { method: 'PUT', json }), onSuccess: refresh });
  const sync = useMutation({ mutationFn: () => api<Report>('/integrations/sync', { method: 'POST' }), onSuccess: refresh });
  const test = useMutation({ mutationFn: () => api<{ to: string }>('/settings/mail/test', { method: 'POST' }) });
  if (!s.data) return null;
  const d = s.data;
  const r = d.lastSyncReport;

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const v = (k: string) => String(f.get(k) ?? '').trim();
    const list = v('brevoListId');
    save.mutate({
      ...(v('hubspotToken') ? { hubspotToken: v('hubspotToken') } : {}),
      ...(v('brevoKey') ? { brevoKey: v('brevoKey') } : {}),
      brevoListId: list ? Number(list) : null,
      mailSenderEmail: v('mailSenderEmail') || null,
      mailSenderName: v('mailSenderName') || null,
    });
    // Effacer les clés tapées ; garder les autres champs, déjà à jour.
    for (const k of ['hubspotToken', 'brevoKey']) (e.currentTarget.elements.namedItem(k) as HTMLInputElement).value = '';
  }

  return (
    <form className="card grid-form" onSubmit={onSubmit}>
      <h2 className="wide">{t('integrations.title')}</h2>
      <p className="muted wide">{t('integrations.help')}</p>
      <label>
        {t('integrations.hubspot')} {d.hubspot && <small className="muted">({d.hubspot})</small>}
        <input name="hubspotToken" type="password" autoComplete="off" placeholder={d.hubspot ? t('integrations.keep') : 'pat-eu1-…'} />
      </label>
      <label>
        {t('integrations.brevo')} {d.brevo && <small className="muted">({d.brevo})</small>}
        <input name="brevoKey" type="password" autoComplete="off" placeholder={d.brevo ? t('integrations.keep') : 'xkeysib-…'} />
      </label>
      <label>
        {t('integrations.brevoList')}
        <input name="brevoListId" type="number" min={1} defaultValue={d.brevoListId ?? ''} />
      </label>
      <h3 className="wide">{t('mail.settingsTitle')}</h3>
      <p className="muted wide">{t('mail.settingsHelp')}</p>
      <label>
        {t('mail.senderEmail')}
        <input name="mailSenderEmail" type="email" maxLength={160} defaultValue={d.mailSenderEmail ?? ''} placeholder="factures@…" />
      </label>
      <label>
        {t('mail.senderName')}
        <input name="mailSenderName" maxLength={70} defaultValue={d.mailSenderName ?? ''} />
      </label>
      <div className="actions wide">
        <button type="button" className="secondary" disabled={test.isPending || !d.brevo || !d.mailSenderEmail} onClick={() => test.mutate()}>
          {test.isPending ? t('mail.sending') : t('mail.test')}
        </button>
      </div>
      {test.data && <p className="wide">{t('mail.testSent', { to: test.data.to })}</p>}
      {test.isError && <p className="error wide">{errorText(t, test.error)}</p>}
      <div className="actions wide">
        {d.hubspot && <button type="button" className="link" onClick={() => save.mutate({ hubspotToken: null })}>{t('integrations.removeHubspot')}</button>}
        {d.brevo && <button type="button" className="link" onClick={() => save.mutate({ brevoKey: null })}>{t('integrations.removeBrevo')}</button>}
        <button type="submit" className="secondary" disabled={save.isPending}>{t('common.save')}</button>
        <button type="button" disabled={sync.isPending || (!d.hubspot && !d.brevo)} onClick={() => sync.mutate()}>
          {sync.isPending ? t('integrations.syncing') : t('integrations.sync')}
        </button>
      </div>
      {(save.isError || sync.isError) && <p className="error wide">{errorText(t, save.error ?? sync.error)}</p>}
      {r && (
        <div className="wide small">
          <strong>{t('integrations.last', { date: new Date(r.at).toLocaleString('fr-CH', { timeZone: 'Europe/Zurich' }) })}</strong>
          {r.hubspot && <p>{t('integrations.hubspotReport', r.hubspot)}</p>}
          {r.brevo && <p>{t('integrations.brevoReport', r.brevo)}</p>}
          {[...(r.hubspot?.errors ?? []), ...(r.brevo?.errors ?? [])].map((e) => (
            <p key={e} className="error">{e}</p>
          ))}
        </div>
      )}
    </form>
  );
}
