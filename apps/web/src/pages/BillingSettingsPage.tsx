import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { ClaudeAccessCard } from '../components/ClaudeAccessCard';
import { IntegrationsCard } from '../components/IntegrationsCard';
import { OperationsCard } from '../components/OperationsCard';
import { TeamCard } from '../components/TeamCard';
import { api } from '../lib/api';
import { type BillingSettings, useBillingSettings } from '../lib/billing';
import { errorText } from '../lib/sales';

/** Coordonnées de la ferme, TVA, IBAN et règles de relance. */
export function BillingSettingsPage({ selfId }: { selfId: string }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const s = useBillingSettings();
  const save = useMutation({
    mutationFn: (json: unknown) => api('/settings/billing', { method: 'PUT', json }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['billing-settings'] }),
  });
  if (!s.data) return <p>{t('common.loading')}</p>;
  const d: BillingSettings = s.data;

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const n = (k: string) => String(f.get(k) ?? '').trim() || null;
    save.mutate({
      legalName: n('legalName'),
      address: n('address'),
      postalCode: n('postalCode'),
      city: n('city'),
      email: n('email'),
      phone: n('phone'),
      vatNumber: n('vatNumber'),
      vatRegistered: f.get('vatRegistered') === 'on',
      iban: n('iban'),
      ...(d.country === 'FR'
        ? { siren: n('siren'), bic: n('bic'), legalForm: n('legalForm'), registration: n('registration'), vatOnDebits: f.get('vatOnDebits') === 'on' }
        : {}),
      reminderGraceDays: Number(f.get('reminderGraceDays')),
      reminderIntervalDays: Number(f.get('reminderIntervalDays')),
    });
  }
  const field = (k: keyof BillingSettings, type = 'text') => (
    <label>
      {t(`settings.f.${k}`)}
      <input name={k} type={type} defaultValue={(d[k] as string | number | null) ?? ''} />
    </label>
  );

  return (
    <section>
      <div className="row">
        <h1>{t('settings.title')}</h1>
        <Link className="button secondary" to="/configuration">{t('setup.title')}</Link>
      </div>
      <form className="card grid-form" onSubmit={onSubmit}>
        <h2 className="wide">{t('settings.billing')}</h2>
        {field('legalName')}
        {field('address')}
        {field('postalCode')}
        {field('city')}
        {field('email', 'email')}
        {field('phone')}
        {field('vatNumber')}
        <label className="check">
          <input name="vatRegistered" type="checkbox" defaultChecked={d.vatRegistered} />
          {t('settings.f.vatRegistered')}
        </label>
        {field('iban')}
        {d.country === 'FR' ? (
          <>
            {field('bic')}
            {field('siren')}
            {field('legalForm')}
            {field('registration')}
            <label className="check">
              <input name="vatOnDebits" type="checkbox" defaultChecked={d.vatOnDebits} />
              {t('settings.f.vatOnDebits')}
            </label>
            <p className="muted wide">{t('settings.frHelp')}</p>
          </>
        ) : (
          <p className="muted wide">{t('settings.ibanHelp')}</p>
        )}
        {field('reminderGraceDays', 'number')}
        {field('reminderIntervalDays', 'number')}
        <div className="actions wide">
          <button type="submit" disabled={save.isPending}>{t('common.save')}</button>
          {save.isSuccess && <span className="muted">{t('settings.saved')}</span>}
          {save.isError && <span className="error">{errorText(t, save.error)}</span>}
        </div>
      </form>
      <OperationsCard />
      <TeamCard selfId={selfId} />
      <IntegrationsCard />
      <ClaudeAccessCard />
    </section>
  );
}
