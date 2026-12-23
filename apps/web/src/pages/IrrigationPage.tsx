import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Kpi, Kpis } from '../components/ui';
import { api } from '../lib/api';
import { errorText } from '../lib/sales';

type Result = 'ok' | 'no_water' | 'no_drain' | 'leak' | 'aborted';
interface Controller {
  id: string;
  name: string;
  channels: number;
  maxFillSeconds: number;
  drainMinutes: number;
  alertPhones: string[];
  active: boolean;
  lastSeenAt: string | null;
  offline: boolean;
}
interface LevelState {
  id: string;
  name: string;
  room: string;
  rack: string;
  level: number;
  active: boolean;
  controllerId: string | null;
  channel: number | null;
  enabled: boolean;
  next: { at: string; holdSeconds: number } | null;
  last: { at: string; result: Result; liters: number | null } | null;
  manualPending: boolean;
}
interface IrrigationEvent {
  id: string;
  channel: number;
  level: string | null;
  controller?: string;
  startedAt: string;
  fullAt: string | null;
  endedAt: string | null;
  drainedAt: string | null;
  liters: number | null;
  result: Result;
  commandId: string | null;
  correctiveAction: string | null;
  acknowledgedByName?: string | null;
}
export interface State {
  controllers: Controller[];
  levels: LevelState[];
  alerts: IrrigationEvent[];
}

const time = (s: string) => new Date(s).toLocaleString('fr-CH', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Zurich' });

/** Arrosage automatique par niveau d'étagère : état, câblage, cartes, journal. */
export function IrrigationPage({ isOwner, canEdit }: { isOwner: boolean; canEdit: boolean }) {
  const { t } = useTranslation();
  const state = useQuery({ queryKey: ['irrigation'], queryFn: () => api<State>('/irrigation'), refetchInterval: 30_000 });
  const [journal, setJournal] = useState(false);
  const data = state.data;
  const active = data?.controllers.filter((c) => c.active) ?? [];
  const retired = data?.controllers.filter((c) => !c.active) ?? [];
  const racks = new Map<string, LevelState[]>();
  for (const l of data?.levels ?? []) racks.set(`${l.room} · ${l.rack}`, [...(racks.get(`${l.room} · ${l.rack}`) ?? []), l]);

  const wired = data?.levels.filter((l) => l.active && l.controllerId && l.channel) ?? [];
  const next = wired.map((l) => l.next?.at).filter((x) => x !== undefined).sort()[0];
  const online = active.filter((c) => !c.offline).length;

  return (
    <section>
      <h1>{t('irrigation.title')}</h1>
      <p className="muted">{t('irrigation.intro')}</p>
      {data && data.levels.length > 0 && (
        <Kpis>
          <Kpi label={t('irrigation.kpiWired')} value={<>{wired.length} <small>/ {data.levels.filter((l) => l.active).length}</small></>} />
          <Kpi label={t('irrigation.kpiNext')} value={next ? time(next) : '–'} />
          <Kpi label={t('irrigation.kpiControllers')} value={<>{online} <small>/ {active.length}</small></>} tone={online < active.length ? 'bad' : undefined} />
          <Kpi label={t('irrigation.kpiAlerts')} value={data.alerts.length} tone={data.alerts.length ? 'bad' : 'ok'} />
        </Kpis>
      )}
      {active.filter((c) => c.offline).map((c) => (
        <div key={c.id} className="card alert-box">{t('irrigation.offline', { name: c.name, at: c.lastSeenAt ? time(c.lastSeenAt) : '—' })}</div>
      ))}
      {data?.alerts.map((a) => <AlertCard key={a.id} alert={a} />)}

      {data && data.levels.length === 0 && <p className="muted">{t('irrigation.noLevels')}</p>}
      {[...racks].map(([name, list]) => (
        <div key={name} className="card">
          <h2>{name}</h2>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>{t('irrigation.cols.level')}</th>
                  <th>{t('irrigation.cols.wiring')}</th>
                  <th>{t('irrigation.cols.last')}</th>
                  <th>{t('irrigation.cols.next')}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {[...list].reverse().map((l) => <LevelRow key={l.id} level={l} controllers={active} canEdit={canEdit} />)}
              </tbody>
            </table>
          </div>
        </div>
      ))}

      <h2>{t('irrigation.controllers')}</h2>
      {data && active.length === 0 && <p className="muted">{t('irrigation.noControllers')}</p>}
      {active.map((c) => (
        <ControllerCard key={c.id} controller={c} levels={data!.levels.filter((l) => l.controllerId === c.id).length} isOwner={isOwner} />
      ))}
      {isOwner && <ControllerForm />}
      {isOwner && retired.length > 0 && <RetiredControllers list={retired} />}

      <h2>
        <button className="link" onClick={() => setJournal(!journal)}>{journal ? '▾' : '▸'} {t('irrigation.journal')}</button>
      </h2>
      {journal && <Journal />}
    </section>
  );
}

function LevelRow({ level: l, controllers, canEdit }: { level: LevelState; controllers: Controller[]; canEdit: boolean }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [error, setError] = useState('');
  const refresh = () => qc.invalidateQueries({ queryKey: ['irrigation'] });
  const patch = useMutation({
    mutationFn: (body: { controllerId?: string | null; channel?: number | null; enabled?: boolean }) => api(`/irrigation/levels/${l.id}`, { method: 'PATCH', json: body }),
    onSuccess: () => (setError(''), refresh()),
    onError: (e) => setError(errorText(t, e)),
  });
  const water = useMutation({
    mutationFn: () => api(`/irrigation/levels/${l.id}/water`, { method: 'POST', json: {} }),
    onSuccess: () => (setError(''), refresh()),
    onError: (e) => setError(errorText(t, e)),
  });
  const wired = Boolean(l.controllerId && l.channel);
  return (
    <tr className={l.active && l.enabled ? '' : 'muted'}>
      <td>
        {t('shelves.level', { level: l.level })}
        {!l.enabled && <div className="small">{t('irrigation.cleaning')}</div>}
        {error && <div className="error small">{error}</div>}
      </td>
      <td>
        {canEdit ? (
          <span className="wiring">
            <select value={l.controllerId ?? ''} onChange={(e) => patch.mutate({ controllerId: e.target.value || null, ...(e.target.value ? {} : { channel: null }) })} aria-label={t('irrigation.controller')}>
              <option value="">{t('irrigation.notWired')}</option>
              {controllers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            {l.controllerId && (
              <input
                className="tiny"
                type="number"
                min={1}
                max={controllers.find((c) => c.id === l.controllerId)?.channels ?? 16}
                defaultValue={l.channel ?? ''}
                placeholder="n°"
                aria-label={t('irrigation.channel')}
                onBlur={(e) => {
                  const v = e.target.value ? Number(e.target.value) : null;
                  if (v !== l.channel) patch.mutate({ channel: v });
                }}
              />
            )}
          </span>
        ) : wired ? (
          `${controllers.find((c) => c.id === l.controllerId)?.name ?? ''} · ${t('irrigation.channelN', { n: l.channel })}`
        ) : (
          t('irrigation.notWired')
        )}
      </td>
      <td>
        {l.last ? (
          <span className={l.last.result === 'ok' ? '' : 'danger-text'}>
            {time(l.last.at)} · {t(`irrigation.results.${l.last.result}`)}
            {l.last.liters !== null && ` · ${l.last.liters} L`}
          </span>
        ) : (
          '—'
        )}
      </td>
      <td>{l.next ? `${time(l.next.at)} · ${Math.round(l.next.holdSeconds / 60)} min` : wired && l.enabled ? t('irrigation.nothingPlanned') : '—'}</td>
      <td className="row-actions">
        {wired && l.active && (
          <>
            {l.enabled && (
              <button className="secondary" disabled={water.isPending || l.manualPending} onClick={() => water.mutate()}>
                {l.manualPending ? t('irrigation.waterPending') : t('irrigation.waterNow')}
              </button>
            )}
            {canEdit && (
              <button className="link" onClick={() => patch.mutate({ enabled: !l.enabled })}>
                {l.enabled ? t('irrigation.pause') : t('irrigation.resume')}
              </button>
            )}
          </>
        )}
      </td>
    </tr>
  );
}

function AlertCard({ alert: a }: { alert: IrrigationEvent }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [action, setAction] = useState('');
  const ack = useMutation({
    mutationFn: () => api(`/irrigation/events/${a.id}/ack`, { method: 'POST', json: { correctiveAction: action } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['irrigation'] }),
  });
  return (
    <form
      className="card alert-box grid-form"
      onSubmit={(e) => {
        e.preventDefault();
        ack.mutate();
      }}
    >
      <p className="wide">
        <strong>{t(`irrigation.results.${a.result}`)}</strong> · {a.level ?? a.controller} · {time(a.startedAt)}
      </p>
      <p className="wide muted">{t(`irrigation.help.${a.result}`)}</p>
      <label className="wide">
        {t('irrigation.correctiveAction')}
        <input value={action} onChange={(e) => setAction(e.target.value)} minLength={3} required />
      </label>
      <div className="actions wide"><button disabled={ack.isPending}>{t('irrigation.ack')}</button></div>
    </form>
  );
}

const content = ({ name, channels, maxFillSeconds, drainMinutes, alertPhones }: Controller) => ({ name, channels, maxFillSeconds, drainMinutes, alertPhones });

function RetiredControllers({ list }: { list: Controller[] }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const restore = useMutation({
    mutationFn: (c: Controller) => api(`/irrigation/controllers/${c.id}`, { method: 'PUT', json: { ...content(c), active: true } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['irrigation'] }),
  });
  return (
    <div className="card">
      <strong>{t('irrigation.retired')}</strong>
      <ul>
        {list.map((c) => (
          <li key={c.id}>
            {c.name} <button className="link" disabled={restore.isPending} onClick={() => restore.mutate(c)}>{t('irrigation.restore')}</button>
          </li>
        ))}
      </ul>
      {restore.isError && <p className="error">{errorText(t, restore.error)}</p>}
    </div>
  );
}

function ControllerCard({ controller: c, levels, isOwner }: { controller: Controller; levels: number; isOwner: boolean }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [mode, setMode] = useState<'view' | 'edit' | 'retire'>('view');
  const retire = useMutation({
    mutationFn: () => api(`/irrigation/controllers/${c.id}`, { method: 'PUT', json: { ...content(c), active: false } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['irrigation'] }),
  });
  const [token, setToken] = useState<string | null>(null);
  const regen = useMutation({ mutationFn: () => api<{ token: string }>(`/irrigation/controllers/${c.id}/token`, { method: 'POST' }), onSuccess: (r) => setToken(r.token) });
  if (mode === 'edit') return <ControllerForm controller={c} onDone={() => setMode('view')} />;
  return (
    <div className="card">
      <strong>{c.name}</strong>{' '}
      <span className={c.offline ? 'danger-text' : 'muted'}>
        {c.lastSeenAt ? (c.offline ? t('irrigation.silentSince', { at: time(c.lastSeenAt) }) : t('irrigation.seen', { at: time(c.lastSeenAt) })) : t('irrigation.neverSeen')}
      </span>
      <div className="muted small">
        {t('irrigation.settings', { channels: c.channels, fill: c.maxFillSeconds, drain: c.drainMinutes })}
        {c.alertPhones.length > 0 && ` · SMS ${c.alertPhones.join(', ')}`}
      </div>
      {token && <TokenBox token={token} />}
      {isOwner && !token && mode === 'view' && (
        <div className="actions">
          <button className="link" onClick={() => setMode('edit')}>{t('common.edit')}</button>
          <button className="link" onClick={() => regen.mutate()}>{t('irrigation.newToken')}</button>
          <button className="link danger-text" onClick={() => setMode('retire')}>{t('irrigation.retire')}</button>
        </div>
      )}
      {mode === 'retire' && (
        <div className="pending card">
          <p>{t('irrigation.retireHelp', { count: levels })}</p>
          <div className="actions">
            <button className="secondary" onClick={() => setMode('view')}>{t('common.cancel')}</button>
            <button className="danger" disabled={retire.isPending} onClick={() => retire.mutate()}>{t('irrigation.retireConfirm')}</button>
          </div>
          {retire.isError && <p className="error">{errorText(t, retire.error)}</p>}
        </div>
      )}
    </div>
  );
}

function TokenBox({ token }: { token: string }) {
  const { t } = useTranslation();
  return (
    <div className="pending card">
      <p>{t('irrigation.tokenOnce')}</p>
      <code className="token">{token}</code>
      <p className="small muted">{t('irrigation.tokenHelp', { url: `${window.location.origin}/api/irrigation/program` })}</p>
    </div>
  );
}

export function ControllerForm({ controller: c, onDone }: { controller?: Controller; onDone?: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [open, setOpen] = useState(Boolean(c));
  const [token, setToken] = useState<string | null>(null);
  const [error, setError] = useState('');
  const save = useMutation({
    mutationFn: (body: unknown) =>
      c
        ? api<{ token?: string }>(`/irrigation/controllers/${c.id}`, { method: 'PUT', json: body })
        : api<{ token?: string }>('/irrigation/controllers', { method: 'POST', json: body }),
    onSuccess: async (r) => {
      if (r.token) setToken(r.token);
      setError('');
      setOpen(false);
      await qc.invalidateQueries({ queryKey: ['irrigation'] });
      onDone?.();
    },
    onError: (e) => setError(errorText(t, e)),
  });
  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    save.mutate({
      name: String(f.get('name')),
      channels: Number(f.get('channels')),
      maxFillSeconds: Number(f.get('maxFillSeconds')),
      drainMinutes: Number(f.get('drainMinutes')),
      alertPhones: String(f.get('phones') ?? '').split(/[,;\n]/).map((s) => s.trim()).filter(Boolean),
    });
  }
  if (token) return <TokenBox token={token} />;
  if (!open) return <div className="actions"><button onClick={() => setOpen(true)}>{t('irrigation.addController')}</button></div>;
  return (
    <form className="card grid-form" onSubmit={onSubmit}>
      <h3 className="wide">{c ? c.name : t('irrigation.addController')}</h3>
      <label>{t('irrigation.fields.name')}<input name="name" defaultValue={c?.name} required maxLength={60} placeholder="Carte CF2" /></label>
      <label>{t('irrigation.fields.channels')}<input name="channels" type="number" min={1} max={32} defaultValue={c?.channels ?? 16} required /></label>
      <label>{t('irrigation.fields.maxFillSeconds')}<input name="maxFillSeconds" type="number" min={30} max={900} defaultValue={c?.maxFillSeconds ?? 180} required /></label>
      <label>{t('irrigation.fields.drainMinutes')}<input name="drainMinutes" type="number" min={5} max={180} defaultValue={c?.drainMinutes ?? 40} required /></label>
      <label className="wide">{t('irrigation.fields.phones')}<input name="phones" defaultValue={c?.alertPhones.join(', ')} placeholder="079 123 45 67" /></label>
      {error && <p className="error wide">{error}</p>}
      <div className="actions wide">
        <button type="button" className="secondary" onClick={() => { setOpen(false); onDone?.(); }}>{t('common.cancel')}</button>
        <button disabled={save.isPending}>{t('common.save')}</button>
      </div>
    </form>
  );
}

function Journal() {
  const { t } = useTranslation();
  const events = useQuery({ queryKey: ['irrigation', 'events'], queryFn: () => api<IrrigationEvent[]>('/irrigation/events') });
  if (!events.data) return null;
  if (events.data.length === 0) return <p className="muted">{t('irrigation.noEvents')}</p>;
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>{t('irrigation.cols.start')}</th>
            <th>{t('irrigation.cols.level')}</th>
            <th>{t('irrigation.cols.result')}</th>
            <th className="num">{t('irrigation.cols.liters')}</th>
            <th>{t('irrigation.cols.action')}</th>
          </tr>
        </thead>
        <tbody>
          {events.data.map((e) => (
            <tr key={e.id}>
              <td>{time(e.startedAt)}{e.commandId && <span className="badge">{t('irrigation.manual')}</span>}</td>
              <td>{e.level ?? t('irrigation.wholeBoard')}</td>
              <td className={e.result === 'ok' ? '' : 'danger-text'}>{t(`irrigation.results.${e.result}`)}</td>
              <td className="num">{e.liters ?? ''}</td>
              <td>{e.correctiveAction ? `${e.correctiveAction}${e.acknowledgedByName ? ` (${e.acknowledgedByName})` : ''}` : ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
