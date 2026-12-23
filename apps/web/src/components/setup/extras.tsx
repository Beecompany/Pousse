import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ComponentProps, type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { api } from '../../lib/api';
import { useRouteSettings } from '../../lib/routes';
import { errorText, useCustomers } from '../../lib/sales';
import { CostSettingsForm } from '../../pages/DashboardPage';
import { type Checklist, ChecklistForm, SensorForm } from '../../pages/HygienePage';
import { ControllerForm, type State as Irrigation } from '../../pages/IrrigationPage';
import { IntegrationsCard } from '../IntegrationsCard';
import { Editing, Existing, type StepProps } from './common';

export function RoutesStep({ next }: StepProps) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const s = useRouteSettings();
  const customers = useCustomers();
  const [draft, setDraft] = useState<{ lat: string; lng: string } | null>(null);
  const locate = useMutation({
    mutationFn: () => api<{ lat: number; lng: number }>('/settings/routes/locate', { method: 'POST' }),
    onSuccess: (p) => setDraft({ lat: p.lat.toFixed(5), lng: p.lng.toFixed(5) }),
  });
  const save = useMutation({
    mutationFn: (json: unknown) => api('/settings/routes', { method: 'PUT', json }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['route-settings'] });
      await next();
    },
  });
  const find = useMutation({
    mutationFn: (id: string) => api(`/customers/${id}/geocode`, { method: 'POST' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['customers'] }),
  });
  if (!s.data) return null;
  const v = draft ?? { lat: s.data.depotLat === null ? '' : String(s.data.depotLat), lng: s.data.depotLng === null ? '' : String(s.data.depotLng) };
  const lost = customers.data?.filter((c) => c.active && (c.latitude === null || c.longitude === null)) ?? [];
  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    save.mutate({ depotLat: Number(v.lat), depotLng: Number(v.lng), routeStartTime: String(new FormData(e.currentTarget).get('start')) });
  }
  return (
    <>
      {lost.length > 0 && (
        <div className="card">
          <strong>{t('setup.routes.customers', { count: lost.length })}</strong>
          <ul className="setup-list">
            {lost.map((c) => (
              <li key={c.id}>
                <span>{c.name} <span className="muted small">· {c.postalCode} {c.city}</span>{find.isError && find.variables === c.id && <span className="error small"> · {errorText(t, find.error)}</span>}</span>
                <button className="link" disabled={find.isPending} onClick={() => find.mutate(c.id)}>{t('customers.locate')}</button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <form className="card grid-form" onSubmit={onSubmit}>
        <strong className="wide">{t('setup.routes.depot')}</strong>
        <div className="wide"><button type="button" className="secondary" disabled={locate.isPending} onClick={() => locate.mutate()}>{t('setup.routes.locate')}</button></div>
        {locate.isError && <p className="error wide">{errorText(t, locate.error)}</p>}
        <label>{t('routes.lat')}<input type="number" step="any" min={-90} max={90} required value={v.lat} onChange={(e) => setDraft({ ...v, lat: e.target.value })} /></label>
        <label>{t('routes.lng')}<input type="number" step="any" min={-180} max={180} required value={v.lng} onChange={(e) => setDraft({ ...v, lng: e.target.value })} /></label>
        <label>{t('routes.defaultStart')}<input name="start" type="time" required defaultValue={s.data.routeStartTime} /></label>
        <p className="muted wide small">{t('routes.depotHelp')}</p>
        {save.isError && <p className="error wide">{errorText(t, save.error)}</p>}
        <div className="actions wide"><button disabled={save.isPending}>{t('setup.saveNext')}</button></div>
      </form>
    </>
  );
}

const TEMPLATES = ['daily', 'weekly', 'monthly'] as const;
type ListDefaults = NonNullable<ComponentProps<typeof ChecklistForm>['defaults']>;

export function HygieneStep() {
  const { t } = useTranslation();
  const lists = useQuery({ queryKey: ['hygiene', 'checklists'], queryFn: () => api<Checklist[]>('/hygiene/checklists') });
  const sensors = useQuery({ queryKey: ['sensors'], queryFn: () => api<Array<{ id: string; name: string; location: string | null; active: boolean }>>('/sensors') });
  const [editing, setEditing] = useState<{ list?: Checklist; defaults?: ListDefaults } | null>(null);
  if (!lists.data || !sensors.data) return null;
  if (editing) return <Editing><ChecklistForm {...editing} onDone={() => setEditing(null)} /></Editing>;
  const active = lists.data.filter((l) => l.active);
  return (
    <>
      <Existing
        rows={[
          ...active.map((l) => ({
            id: l.id,
            title: <strong>{l.name}</strong>,
            detail: `${t(`hygiene.freq.${l.frequency}`)}, ${t('setup.hygiene.points', { count: l.items.length })}`,
            action: <button className="link" onClick={() => setEditing({ list: l })}>{t('common.edit')}</button>,
          })),
          ...sensors.data.filter((s) => s.active).map((s) => ({ id: s.id, title: <strong>{s.name}</strong>, detail: [t('setup.hygiene.sensor'), s.location].filter(Boolean).join(', ') })),
        ]}
      />
      <div className="setup-choices">
        {TEMPLATES.filter((k) => !active.some((l) => l.frequency === k)).map((k) => (
          <button
            key={k}
            className="secondary"
            onClick={() => setEditing({ defaults: { name: t(`setup.hygiene.${k}.name`), frequency: k, items: t(`setup.hygiene.${k}.items`).split('\n') } })}
          >
            <strong>{t(`setup.hygiene.${k}.name`)}</strong>
            <span>{t(`setup.hygiene.${k}.items`).split('\n').join(', ')}</span>
          </button>
        ))}
      </div>
      <p className="muted small">{t('setup.hygiene.templateHelp')}</p>
      <h3>{t('hygiene.sensors')}</h3>
      <p className="muted small">{t('setup.hygiene.sensorHelp')}</p>
      <SensorForm sensor={null} />
    </>
  );
}

export function CostsStep({ next }: StepProps) {
  const { t } = useTranslation();
  return <CostSettingsForm onSaved={() => void next()} submitLabel={t('setup.saveNext')} />;
}

export function MailStep() {
  const { t } = useTranslation();
  return (
    <>
      <ol className="muted">
        {[1, 2, 3].map((n) => <li key={n}>{t(`setup.mail.how${n}`)}</li>)}
      </ol>
      <IntegrationsCard />
    </>
  );
}

export function IrrigationStep() {
  const { t } = useTranslation();
  const s = useQuery({ queryKey: ['irrigation'], queryFn: () => api<Irrigation>('/irrigation') });
  if (!s.data) return null;
  const active = s.data.controllers.filter((c) => c.active);
  const wired = (id: string) => s.data.levels.filter((l) => l.controllerId === id && l.channel).length;
  return (
    <>
      <Existing rows={active.map((c) => ({ id: c.id, title: <strong>{c.name}</strong>, detail: t('setup.irrigation.wired', { count: wired(c.id) }) }))} />
      <ControllerForm />
      {active.length > 0 && <p className="muted">{t('setup.irrigation.wiring')} <Link to="/arrosage">{t('irrigation.title')}</Link></p>}
    </>
  );
}
