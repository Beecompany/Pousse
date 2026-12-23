import { isQrIban, isValidIban } from '@pousse/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { api } from '../../lib/api';
import { type BillingSettings, useBillingSettings } from '../../lib/billing';
import { errorText } from '../../lib/sales';
import { useSetupChoice } from '../../lib/setup';
import { TeamCard } from '../TeamCard';
import type { StepProps } from './common';

/** Enregistre les seuls champs de l'étape ; les autres réglages ne bougent pas. */
function useSaveBilling(next: () => Promise<void>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (json: Partial<BillingSettings>) => api('/settings/billing', { method: 'PATCH', json }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['billing-settings'] });
      await next();
    },
  });
}

const reader = (e: FormEvent<HTMLFormElement>) => {
  e.preventDefault();
  const f = new FormData(e.currentTarget);
  return (k: string) => String(f.get(k) ?? '').trim() || null;
};

function Submit({ pending, error }: { pending: boolean; error: unknown }) {
  const { t } = useTranslation();
  return (
    <>
      {Boolean(error) && <p className="error wide">{errorText(t, error)}</p>}
      <div className="actions wide"><button disabled={pending}>{t('setup.saveNext')}</button></div>
    </>
  );
}

export function FarmStep({ next }: StepProps) {
  const s = useBillingSettings();
  return s.data ? <FarmForm d={s.data} next={next} /> : null;
}

function FarmForm({ d, next }: { d: BillingSettings; next: () => Promise<void> }) {
  const { t } = useTranslation();
  const [vat, setVat] = useState(d.vatRegistered);
  const save = useSaveBilling(next);
  const field = (k: keyof BillingSettings, o: { required?: boolean; type?: string; placeholder?: string } = {}) => (
    <label>{t(`settings.f.${k}`)}<input name={k} type={o.type} placeholder={o.placeholder} required={o.required} defaultValue={(d[k] as string | null) ?? ''} /></label>
  );
  return (
    <form
      className="card grid-form"
      onSubmit={(e) => {
        const v = reader(e);
        save.mutate({
          legalName: v('legalName'),
          address: v('address'),
          postalCode: v('postalCode'),
          city: v('city'),
          email: v('email'),
          phone: v('phone'),
          vatRegistered: vat,
          // Non assujetti : le numéro déjà saisi est gardé.
          ...(vat ? { vatNumber: v('vatNumber') } : {}),
          ...(d.country === 'FR' ? { siren: v('siren'), legalForm: v('legalForm'), registration: v('registration') } : {}),
        });
      }}
    >
      {field('legalName', { required: true })}
      {field('address', { required: true })}
      {field('postalCode', { required: true })}
      {field('city', { required: true })}
      {field('email', { type: 'email' })}
      {field('phone')}
      <fieldset className="wide days">
        <legend>{t('setup.farm.vatQuestion')}</legend>
        <label className="check"><input type="radio" name="vat" checked={vat} onChange={() => setVat(true)} />{t('setup.farm.vatYes')}</label>
        <label className="check"><input type="radio" name="vat" checked={!vat} onChange={() => setVat(false)} />{t('setup.farm.vatNo')}</label>
      </fieldset>
      {vat && field('vatNumber', { placeholder: d.country === 'FR' ? 'FR12345678901' : 'CHE-123.456.789 TVA' })}
      {d.country === 'FR' && (
        <>
          {field('siren')}
          {field('legalForm')}
          {field('registration')}
        </>
      )}
      <Submit pending={save.isPending} error={save.error} />
    </form>
  );
}

export function PaymentStep({ next }: StepProps) {
  const s = useBillingSettings();
  return s.data ? <PaymentForm d={s.data} next={next} /> : null;
}

function PaymentForm({ d, next }: { d: BillingSettings; next: () => Promise<void> }) {
  const { t } = useTranslation();
  const [iban, setIban] = useState(d.iban ?? '');
  const save = useSaveBilling(next);
  const kind = !iban.trim() ? null : !isValidIban(iban) ? 'invalid' : d.country === 'FR' ? 'valid' : isQrIban(iban) ? 'qr' : 'plain';
  return (
    <form
      className="card grid-form"
      onSubmit={(e) => {
        const v = reader(e);
        save.mutate({
          iban,
          ...(d.country === 'FR' ? { bic: v('bic') } : {}),
          reminderGraceDays: Number(v('reminderGraceDays')),
          reminderIntervalDays: Number(v('reminderIntervalDays')),
        });
      }}
    >
      <label className="wide">
        {t('settings.f.iban')}
        <input name="iban" value={iban} onChange={(e) => setIban(e.target.value)} required autoComplete="off" placeholder={d.country === 'FR' ? 'FR76 …' : 'CH…'} />
      </label>
      {kind && <p className={`wide small ${kind === 'invalid' ? 'error' : 'muted'}`} role="status">{t(`setup.payment.${kind}`)}</p>}
      {d.country === 'FR' && <label>{t('settings.f.bic')}<input name="bic" defaultValue={d.bic ?? ''} /></label>}
      <label>{t('settings.f.reminderGraceDays')}<input name="reminderGraceDays" type="number" min={0} max={60} required defaultValue={d.reminderGraceDays} /></label>
      <label>{t('settings.f.reminderIntervalDays')}<input name="reminderIntervalDays" type="number" min={5} max={60} required defaultValue={d.reminderIntervalDays} /></label>
      <Submit pending={save.isPending} error={save.error} />
    </form>
  );
}

interface Operations {
  orderCutoffDaysBefore: number;
  orderCutoffHour: number;
  harvestLeadDays: number;
}

export function OperationsStep({ next }: StepProps) {
  const s = useQuery({ queryKey: ['operations-settings'], queryFn: () => api<Operations>('/settings/operations') });
  return s.data ? <OperationsForm d={s.data} next={next} /> : null;
}

function OperationsForm({ d, next }: { d: Operations; next: () => Promise<void> }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const choice = useSetupChoice();
  const [v, setV] = useState(d);
  const save = useMutation({
    mutationFn: async () => {
      await api('/settings/operations', { method: 'PUT', json: v });
      await choice.mutateAsync({ step: 'operations', decision: 'confirmed' });
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['operations-settings'] });
      await next();
    },
  });
  // Exemple parlant : une livraison un vendredi (jour 5).
  const day = (before: number) => t(`weekdays.${((((5 - before - 1) % 7) + 7) % 7) + 1}`).toLowerCase();
  const far = v.orderCutoffDaysBefore > 6;
  return (
    <form className="card grid-form" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
      <fieldset className="wide days">
        <legend>{t('setup.operations.harvestQuestion')}</legend>
        {[0, 1, 2].map((n) => (
          <label key={n} className="check">
            <input type="radio" name="lead" checked={v.harvestLeadDays === n} onChange={() => setV({ ...v, harvestLeadDays: n })} />
            {t(`setup.operations.lead${n}`)}
          </label>
        ))}
        {v.harvestLeadDays > 2 && (
          <label className="check"><input type="radio" name="lead" checked readOnly />{t('setup.operations.leadN', { count: v.harvestLeadDays })}</label>
        )}
      </fieldset>
      <label>{t('settings.f.orderCutoffDaysBefore')}<input type="number" min={0} max={30} required value={v.orderCutoffDaysBefore} onChange={(e) => setV({ ...v, orderCutoffDaysBefore: Number(e.target.value) })} /></label>
      <label>{t('settings.f.orderCutoffHour')}<input type="number" min={0} max={23} required value={v.orderCutoffHour} onChange={(e) => setV({ ...v, orderCutoffHour: Number(e.target.value) })} /></label>
      <p className="muted wide" role="status">
        {far
          ? t('setup.operations.exampleFar', { days: v.orderCutoffDaysBefore, hour: v.orderCutoffHour, harvest: day(v.harvestLeadDays) })
          : t('setup.operations.example', { cutoff: day(v.orderCutoffDaysBefore), hour: v.orderCutoffHour, harvest: day(v.harvestLeadDays) })}
      </p>
      <Submit pending={save.isPending} error={save.error} />
    </form>
  );
}

export function TeamStep({ me }: StepProps) {
  const { t } = useTranslation();
  return (
    <>
      <p className="muted">{t('setup.team.password')} <Link to="/compte">{t('setup.team.account')}</Link></p>
      <TeamCard selfId={me.userId} />
    </>
  );
}
