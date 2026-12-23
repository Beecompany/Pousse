import { addDays, CHECK_FREQUENCIES, type CheckFrequency, SENSOR_KINDS, type SensorKind } from '@pousse/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Gauge } from '../components/ui';
import { api } from '../lib/api';
import { longDate, todayIso } from '../lib/format';
import { errorText } from '../lib/sales';

interface Check {
  id: string;
  name: string;
  frequency: CheckFrequency;
  items: string[];
  active: boolean;
  due: boolean;
  record: { results: Array<{ item: string; ok: boolean }>; allOk: boolean; note: string | null; correctiveAction: string | null; user: string; at: string } | null;
}
interface Alert {
  id: string;
  sensor: string;
  kind: string;
  value: number | null;
  startedAt: string;
  endedAt: string | null;
  smsSent: number;
}
interface Sensor {
  id: string;
  name: string;
  kind: SensorKind;
  location: string | null;
  minValue: number | null;
  maxValue: number | null;
  delayMinutes: number;
  alertPhones: string[];
  active: boolean;
  lastValue: number | null;
  lastAt: string | null;
  state: 'ok' | 'alert' | 'offline';
  readings: Array<{ value: number; at: string }>;
}

const time = (s: string) =>
  new Date(s.replace(' ', 'T').replace(/([+-]\d\d)$/, '$1:00')).toLocaleString('fr-CH', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Zurich' });

/** Autocontrôle du jour, alertes et capteurs (M11). */
export function HygienePage({ isOwner }: { isOwner: boolean }) {
  const { t } = useTranslation();
  const date = todayIso();
  const today = useQuery({ queryKey: ['hygiene', date], queryFn: () => api<{ checks: Check[]; alerts: Alert[] }>(`/hygiene/today?date=${date}`) });
  const sensors = useQuery({ queryKey: ['sensors'], queryFn: () => api<Sensor[]>('/sensors'), refetchInterval: 60_000 });
  const [from, setFrom] = useState(addDays(date, -30));

  return (
    <section>
      <h1>{t('hygiene.title')}</h1>
      <p className="muted">{longDate(date)}</p>
      {today.data?.alerts.map((a) => <AlertCard key={a.id} alert={a} />)}

      <h2>{t('hygiene.sensors')}</h2>
      {sensors.data?.length === 0 && <p className="muted">{t('hygiene.noSensors')}</p>}
      <div className="sensor-grid">
        {sensors.data?.map((s) => <SensorCard key={s.id} sensor={s} isOwner={isOwner} />)}
      </div>
      {isOwner && <SensorForm sensor={null} />}

      <h2>{t('hygiene.checks')}</h2>
      {today.data?.checks.length === 0 && <p className="muted">{t('hygiene.noChecks')}</p>}
      {today.data?.checks.map((c) => <CheckCard key={`${c.id}-${c.items.join('|')}`} check={c} date={date} isOwner={isOwner} />)}
      {isOwner && <ChecklistForm />}
      {isOwner && <RetiredChecklists />}

      <div className="card grid-form">
        <h2 className="wide">{t('hygiene.register')}</h2>
        <label>
          {t('common.from')}
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <a className="button secondary" href={`/api/hygiene/register.csv?from=${from}&to=${date}`}>{t('hygiene.export')}</a>
        <p className="muted wide">{t('hygiene.registerHelp')}</p>
      </div>
    </section>
  );
}

function AlertCard({ alert }: { alert: Alert }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const ack = useMutation({
    mutationFn: (correctiveAction: string) => api(`/sensor-alerts/${alert.id}/ack`, { method: 'POST', json: { correctiveAction } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['hygiene'] }),
  });
  return (
    <form
      className="card alert-box"
      onSubmit={(e) => {
        e.preventDefault();
        ack.mutate(String(new FormData(e.currentTarget).get('action')));
      }}
    >
      <strong>
        {t(`hygiene.alertKind.${alert.kind}`, { defaultValue: alert.kind })} · {alert.sensor}
        {alert.value !== null && ` · ${alert.value}`}
      </strong>
      <p className="muted">
        {t('hygiene.alertSince', { start: time(alert.startedAt) })}
        {alert.endedAt ? ` · ${t('hygiene.alertEnded', { end: time(alert.endedAt) })}` : ` · ${t('hygiene.alertOngoing')}`}
        {` · ${alert.smsSent ? t('hygiene.sms', { count: alert.smsSent }) : t('hygiene.noSms')}`}
      </p>
      <div className="inline wrap-form">
        <input name="action" minLength={3} required placeholder={t('hygiene.correctiveAction')} />
        <button type="submit">{t('hygiene.acknowledge')}</button>
      </div>
      {ack.isError && <p className="error">{errorText(t, ack.error)}</p>}
    </form>
  );
}

function Sparkline({ s }: { s: Sensor }) {
  const pts = s.readings;
  if (pts.length < 2) return null;
  const vals = pts.map((p) => p.value);
  const lo = Math.min(...vals, s.minValue ?? Infinity) - 0.5;
  const hi = Math.max(...vals, s.maxValue ?? -Infinity) + 0.5;
  const w = 240;
  const hgt = 56;
  const y = (v: number) => hgt - ((v - lo) / (hi - lo)) * hgt;
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${((i / (pts.length - 1)) * w).toFixed(1)},${y(p.value).toFixed(1)}`).join('');
  return (
    <svg className="spark" viewBox={`0 0 ${w} ${hgt}`} preserveAspectRatio="none" role="img" aria-label={s.name}>
      {s.maxValue !== null && <line x1="0" x2={w} y1={y(s.maxValue)} y2={y(s.maxValue)} className="limit" />}
      {s.minValue !== null && <line x1="0" x2={w} y1={y(s.minValue)} y2={y(s.minValue)} className="limit" />}
      <path d={d} />
    </svg>
  );
}

function SensorCard({ sensor: s, isOwner }: { sensor: Sensor; isOwner: boolean }) {
  const { t } = useTranslation();
  const [edit, setEdit] = useState(false);
  const unit = s.kind === 'temperature' ? '°C' : '%';
  // Le cadran déborde des limites admises de la moitié de la plage, pour montrer un dépassement.
  const [lo, hi] = [s.minValue ?? (s.kind === 'temperature' ? 0 : 20), s.maxValue ?? (s.kind === 'temperature' ? 30 : 90)];
  const margin = Math.max(1, (hi - lo) / 2);
  if (edit) return <SensorForm sensor={s} onDone={() => setEdit(false)} />;
  return (
    <div className={`card sensor state-${s.state}`}>
      <div className="row">
        <strong>{s.name}</strong>
        <span className={`level level-${s.state === 'ok' ? 'ok' : 'short'}`}>{t(`hygiene.state.${s.state}`)}</span>
      </div>
      <Gauge label={s.name} value={s.lastValue} min={lo - margin} max={hi + margin} band={[lo, hi]} text={s.lastValue !== null ? `${s.lastValue.toFixed(1)} ${unit}` : '–'} tone={s.state === 'ok' ? 'ok' : 'bad'} />
      <p className="muted small">
        {t('hygiene.range', { min: s.minValue ?? '–', max: s.maxValue ?? '–', unit })}
        {s.lastAt && ` · ${time(s.lastAt)}`}
      </p>
      <Sparkline s={s} />
      {isOwner && <button className="link" onClick={() => setEdit(true)}>{t('common.edit')}</button>}
    </div>
  );
}

export function SensorForm({ sensor, onDone }: { sensor: Sensor | null; onDone?: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [open, setOpen] = useState(Boolean(sensor));
  const [token, setToken] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: (json: unknown) =>
      sensor ? api<{ token?: string }>(`/sensors/${sensor.id}`, { method: 'PUT', json }) : api<{ token?: string }>('/sensors', { method: 'POST', json }),
    onSuccess: async (r) => {
      await qc.invalidateQueries({ queryKey: ['sensors'] });
      if (r.token) setToken(r.token);
      else {
        setOpen(false);
        onDone?.();
      }
    },
  });
  const regen = useMutation({ mutationFn: () => api<{ token: string }>(`/sensors/${sensor!.id}/token`, { method: 'POST' }), onSuccess: (r) => setToken(r.token) });
  if (!open) return <button className="secondary" onClick={() => setOpen(true)}>{t('hygiene.addSensor')}</button>;
  if (token) {
    return (
      <div className="card">
        <strong>{t('hygiene.tokenTitle')}</strong>
        <p className="muted">{t('hygiene.tokenHelp')}</p>
        <pre className="token">{`curl -X POST ${location.origin}/api/sensors/ingest \\\n  -H "Authorization: Bearer ${token}" \\\n  -H "content-type: application/json" -d '{"value": 4.2}'`}</pre>
        <button onClick={() => { setToken(null); setOpen(false); onDone?.(); }}>{t('common.close')}</button>
      </div>
    );
  }
  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const num = (k: string) => (String(f.get(k)).trim() === '' ? null : Number(f.get(k)));
    save.mutate({
      name: String(f.get('name')),
      kind: String(f.get('kind')),
      location: String(f.get('location')) || null,
      minValue: num('minValue'),
      maxValue: num('maxValue'),
      delayMinutes: Number(f.get('delayMinutes')),
      alertPhones: String(f.get('phones')).split(/[,;\n]/).map((x) => x.trim()).filter(Boolean),
      active: f.get('active') === 'on',
    });
  }
  return (
    <form className="card grid-form" onSubmit={onSubmit}>
      <label>{t('hygiene.f.name')}<input name="name" defaultValue={sensor?.name} required /></label>
      <label>{t('hygiene.f.kind')}
        <select name="kind" defaultValue={sensor?.kind ?? 'temperature'}>{SENSOR_KINDS.map((k) => <option key={k} value={k}>{t(`hygiene.kinds.${k}`)}</option>)}</select>
      </label>
      <label>{t('hygiene.f.location')}<input name="location" defaultValue={sensor?.location ?? ''} /></label>
      <label>{t('hygiene.f.min')}<input name="minValue" type="number" step="0.1" defaultValue={sensor?.minValue ?? ''} /></label>
      <label>{t('hygiene.f.max')}<input name="maxValue" type="number" step="0.1" defaultValue={sensor?.maxValue ?? ''} /></label>
      <label>{t('hygiene.f.delay')}<input name="delayMinutes" type="number" min={0} defaultValue={sensor?.delayMinutes ?? 10} /></label>
      <label className="wide">{t('hygiene.f.phones')}<input name="phones" defaultValue={sensor?.alertPhones.join(', ') ?? ''} placeholder="079 123 45 67, 078 …" /></label>
      <label className="check"><input name="active" type="checkbox" defaultChecked={sensor?.active ?? true} />{t('hygiene.f.active')}</label>
      {save.isError && <p className="error wide">{errorText(t, save.error)}</p>}
      <div className="actions wide">
        {sensor && <button type="button" className="link" onClick={() => regen.mutate()}>{t('hygiene.newToken')}</button>}
        <button type="button" className="secondary" onClick={() => { setOpen(false); onDone?.(); }}>{t('common.cancel')}</button>
        <button disabled={save.isPending}>{t('common.save')}</button>
      </div>
    </form>
  );
}

function CheckCard({ check, date, isOwner }: { check: Check; date: string; isOwner: boolean }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [editing, setEditing] = useState(!check.record);
  const [editList, setEditList] = useState(false);
  const [ok, setOk] = useState<boolean[]>(() => check.items.map((it) => check.record?.results.find((r) => r.item === it)?.ok ?? true));
  const save = useMutation({
    mutationFn: (json: unknown) => api('/hygiene/records', { method: 'POST', json }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['hygiene'] });
      setEditing(false);
    },
  });
  const allOk = ok.every(Boolean);
  if (editList) return <ChecklistForm list={check} onDone={() => setEditList(false)} />;
  if (!editing && check.record) {
    return (
      <div className={`card check-done ${check.record.allOk ? '' : 'pending'}`}>
        <div className="row">
          <strong>{check.name} <small className="muted">{t(`hygiene.freq.${check.frequency}`)}</small></strong>
          <span className="badge">✓ {check.record.user} · {time(check.record.at)}</span>
        </div>
        {!check.record.allOk && (
          <p className="small">
            {t('hygiene.nonConform')} : {check.record.results.filter((r) => !r.ok).map((r) => r.item).join(', ')} · {check.record.correctiveAction}
          </p>
        )}
        <div className="actions">
          <button className="link" onClick={() => setEditing(true)}>{t('hygiene.editRecord')}</button>
          {isOwner && <button className="link" onClick={() => setEditList(true)}>{t('hygiene.editList')}</button>}
        </div>
      </div>
    );
  }
  return (
    <form
      className="card"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        save.mutate({
          checklistId: check.id,
          date,
          results: check.items.map((item, i) => ({ item, ok: ok[i]! })),
          note: String(f.get('note') ?? '') || undefined,
          correctiveAction: String(f.get('action') ?? '') || undefined,
        });
      }}
    >
      <strong>{check.name} <small className="muted">{t(`hygiene.freq.${check.frequency}`)}</small></strong>
      <ul className="checklist">
        {check.items.map((item, i) => (
          <li key={item}>
            <label className="check">
              <input type="checkbox" checked={ok[i]} onChange={(e) => setOk(ok.map((v, k) => (k === i ? e.target.checked : v)))} />
              {item}
            </label>
          </li>
        ))}
      </ul>
      {!allOk && (
        <label>
          {t('hygiene.correctiveAction')}
          <input name="action" required minLength={3} defaultValue={check.record?.correctiveAction ?? ''} />
        </label>
      )}
      <label>
        {t('hygiene.note')}
        <input name="note" defaultValue={check.record?.note ?? ''} />
      </label>
      <div className="actions">
        {isOwner && <button type="button" className="link" onClick={() => setEditList(true)}>{t('hygiene.editList')}</button>}
        <button disabled={save.isPending}>{allOk ? t('hygiene.allOk') : t('hygiene.saveWithIssue')}</button>
      </div>
      {save.isError && <p className="error">{errorText(t, save.error)}</p>}
    </form>
  );
}

export type Checklist = Pick<Check, 'id' | 'name' | 'frequency' | 'items' | 'active'>;

/** Création ou modification d'une liste ; « Retirer » la masque sans effacer les contrôles faits. */
export function ChecklistForm({ list, defaults, onDone }: { list?: Checklist; defaults?: Pick<Checklist, 'name' | 'frequency' | 'items'>; onDone?: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const start = list ?? defaults;
  const [open, setOpen] = useState(Boolean(start));
  const close = () => {
    setOpen(false);
    onDone?.();
  };
  const save = useMutation({
    mutationFn: (json: unknown) =>
      list ? api(`/hygiene/checklists/${list.id}`, { method: 'PUT', json }) : api('/hygiene/checklists', { method: 'POST', json }),
    onSuccess: async () => {
      close();
      await qc.invalidateQueries({ queryKey: ['hygiene'] });
    },
  });
  if (!open) return <button className="secondary" onClick={() => setOpen(true)}>{t('hygiene.addChecklist')}</button>;
  return (
    <form
      className="card grid-form"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        save.mutate({
          name: String(f.get('name')),
          frequency: String(f.get('frequency')),
          items: String(f.get('items')).split('\n').map((x) => x.trim()).filter(Boolean),
        });
      }}
    >
      <label>{t('hygiene.f.name')}<input name="name" defaultValue={start?.name} maxLength={120} required /></label>
      <label>{t('hygiene.f.frequency')}
        <select name="frequency" defaultValue={start?.frequency}>{CHECK_FREQUENCIES.map((k) => <option key={k} value={k}>{t(`hygiene.freq.${k}`)}</option>)}</select>
      </label>
      <label className="wide">{t('hygiene.f.items')}<textarea name="items" rows={Math.max(5, (start?.items.length ?? 0) + 1)} defaultValue={start?.items.join('\n')} required placeholder={t('hygiene.itemsPlaceholder')} /></label>
      {list && <p className="muted small wide">{t('hygiene.editListHelp')}</p>}
      <div className="actions wide">
        {list && (
          <button type="button" className="link danger-text" disabled={save.isPending} onClick={() => save.mutate({ ...content(list), active: false })}>
            {t('hygiene.retireList')}
          </button>
        )}
        <button type="button" className="secondary" onClick={close}>{t('common.cancel')}</button>
        <button disabled={save.isPending}>{t('common.save')}</button>
      </div>
      {save.isError && <p className="error wide">{errorText(t, save.error)}</p>}
    </form>
  );
}

const content = ({ name, frequency, items }: Checklist) => ({ name, frequency, items });

/** Listes retirées : leurs contrôles restent dans le registre ; on peut les remettre. */
function RetiredChecklists() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const lists = useQuery({ queryKey: ['hygiene', 'checklists'], queryFn: () => api<Checklist[]>('/hygiene/checklists') });
  const restore = useMutation({
    mutationFn: (l: Checklist) => api(`/hygiene/checklists/${l.id}`, { method: 'PUT', json: { ...content(l), active: true } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['hygiene'] }),
  });
  const retired = lists.data?.filter((l) => !l.active) ?? [];
  if (!retired.length) return null;
  return (
    <div className="card">
      <strong>{t('hygiene.retiredLists')}</strong>
      <ul>
        {retired.map((l) => (
          <li key={l.id}>
            {l.name} <button className="link" disabled={restore.isPending} onClick={() => restore.mutate(l)}>{t('hygiene.restoreList')}</button>
          </li>
        ))}
      </ul>
      {restore.isError && <p className="error">{errorText(t, restore.error)}</p>}
    </div>
  );
}
