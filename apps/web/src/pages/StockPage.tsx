import { STOCK_KINDS, STOCK_UNITS, type StockKind, type StockUnit } from '@pousse/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Kpi, Kpis } from '../components/ui';
import { api, ApiError } from '../lib/api';
import { dateWithYear, todayIso } from '../lib/format';
import { qty, type SeedLot, type StockItem, useSeedLots, useStock } from '../lib/stock';
import { useVarieties } from '../lib/varieties';

export function StockPage({ canEdit, canMove }: { canEdit: boolean; canMove: boolean }) {
  const { t } = useTranslation();
  const stock = useStock();
  const lots = useSeedLots();
  const [adding, setAdding] = useState<'item' | 'lot' | StockItem | null>(null);
  const consumables = stock.data?.items.filter((i) => i.kind !== 'seed') ?? [];
  const seeds = stock.data?.items.filter((i) => i.kind === 'seed') ?? [];
  const alerts = stock.data?.items.filter((i) => i.active && i.level !== 'ok') ?? [];
  const days = stock.data?.forecastDays ?? 14;

  return (
    <section>
      <div className="row">
        <h1>{t('stock.title')}</h1>
        {canEdit && !adding && (
          <div className="actions">
            <button className="secondary" onClick={() => setAdding('item')}>{t('stock.addItem')}</button>
            <button onClick={() => setAdding('lot')}>{t('stock.addLot')}</button>
          </div>
        )}
      </div>
      {stock.isLoading && <p>{t('common.loading')}</p>}
      {stock.isError && <p className="error">{t('common.error')}</p>}
      {stock.data && (
        <Kpis>
          <Kpi label={t('stock.kpiAlerts')} value={alerts.length} tone={alerts.length ? 'warn' : 'ok'} sub={t('stock.kpiOf', { count: stock.data.items.filter((i) => i.active).length })} />
          <Kpi label={t('stock.kpiPlanned')} value={stock.data.plannedTrays} sub={t('stock.kpiDays', { days })} />
          <Kpi label={t('stock.kpiLots')} value={lots.data?.length ?? '–'} />
        </Kpis>
      )}
      {alerts.length > 0 && (
        <div className="card alert-box">
          <strong>{t('stock.alerts', { count: alerts.length })}</strong>
          <ul>
            {alerts.map((a) => (
              <li key={a.id}>
                {t('stock.alertLine', {
                  name: a.name,
                  stock: `${qty(a.usable)} ${t(`stock.units.${a.unit}`)}`,
                  planned: `${qty(a.plannedConsumption)} ${t(`stock.units.${a.unit}`)}`,
                  threshold: `${qty(a.alertThreshold)} ${t(`stock.units.${a.unit}`)}`,
                  level: t(`stock.levels.${a.level}`),
                })}
              </li>
            ))}
          </ul>
        </div>
      )}
      {adding === 'item' && <ItemForm onDone={() => setAdding(null)} />}
      {adding !== null && typeof adding === 'object' && <ItemForm key={adding.id} item={adding} onDone={() => setAdding(null)} />}
      {adding === 'lot' && <SeedLotForm onDone={() => setAdding(null)} />}

      <h2>{t('stock.consumables')}</h2>
      {stock.data && consumables.length === 0 && <p className="muted">{t('stock.noItems')}</p>}
      {consumables.length > 0 && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{t('stock.cols.name')}</th>
                <th>{t('stock.cols.kind')}</th>
                <th className="num">{t('stock.cols.balance')}</th>
                <th className="num">{t('stock.cols.planned', { days })}</th>
                <th className="num">{t('stock.cols.perTray')}</th>
                <th className="num">{t('stock.cols.unitCost')}</th>
                <th className="num">{t('stock.cols.threshold')}</th>
                <th>{t('stock.cols.level')}</th>
                {canMove && <th />}
              </tr>
            </thead>
            <tbody>
              {consumables.map((i) => (
                <ItemRow key={i.id} item={i} canMove={canMove} canEdit={canEdit} details onEdit={() => setAdding(i)} />
              ))}
            </tbody>
          </table>
        </div>
      )}

      <h2>{t('stock.seeds')}</h2>
      {lots.data?.length === 0 && <p className="muted">{t('stock.noLots')}</p>}
      {lots.data && lots.data.length > 0 && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{t('stock.cols.variety')}</th>
                <th>{t('stock.cols.lot')}</th>
                <th>{t('stock.cols.supplier')}</th>
                <th>{t('stock.cols.received')}</th>
                <th>{t('stock.cols.expires')}</th>
                <th className="num">{t('stock.cols.germination')}</th>
                <th className="num">{t('stock.cols.costPerKg')}</th>
                <th className="num">{t('stock.cols.remaining')}</th>
                {canMove && <th />}
              </tr>
            </thead>
            <tbody>
              {lots.data.map((l) => (
                <LotRow key={l.id} lot={l} seedItem={seeds.find((s) => s.varietyId === l.varietyId)} canMove={canMove} canEdit={canEdit} />
              ))}
            </tbody>
          </table>
        </div>
      )}
      {seeds.length > 0 && (
        <div className="table-wrap" style={{ marginTop: '1rem' }}>
          <table>
            <thead>
              <tr>
                <th>{t('stock.cols.name')}</th>
                <th className="num">{t('stock.cols.balance')}</th>
                <th className="num">{t('stock.cols.planned', { days })}</th>
                <th className="num">{t('stock.cols.threshold')}</th>
                <th>{t('stock.cols.level')}</th>
              </tr>
            </thead>
            <tbody>
              {seeds.map((i) => <ItemRow key={i.id} item={i} canMove={false} canEdit={canEdit} />)}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function useRefresh() {
  const qc = useQueryClient();
  return () => Promise.all([qc.invalidateQueries({ queryKey: ['stock'] }), qc.invalidateQueries({ queryKey: ['seed-lots'] })]);
}

/** Ligne d'article ; « details » ajoute le type et la consommation par plateau. */
function ItemRow({ item, canMove, canEdit = false, details = false, onEdit }: { item: StockItem; canMove: boolean; canEdit?: boolean; details?: boolean; onEdit?: () => void }) {
  const { t } = useTranslation();
  const refresh = useRefresh();
  const [action, setAction] = useState<'receive' | 'count' | null>(null);
  const [value, setValue] = useState('');
  const save = useMutation({
    mutationFn: () =>
      action === 'receive'
        ? api('/stock/receipts', { method: 'POST', json: { itemId: item.id, quantity: Number(value) } })
        : api('/stock/inventory', { method: 'POST', json: { itemId: item.id, counted: Number(value) } }),
    onSuccess: async () => {
      setAction(null);
      setValue('');
      await refresh();
    },
  });
  const unit = t(`stock.units.${item.unit}`);
  return (
    <tr className={item.active ? '' : 'dim'}>
      <td>{item.name}</td>
      {details && <td>{t(`stock.kinds.${item.kind}`)}</td>}
      <td className="num">
        {qty(item.usable)} {unit}
        {item.expiredQuantity > 0 && <small className="error"> {t('stock.expiredQty', { qty: `${qty(item.expiredQuantity)} ${unit}` })}</small>}
      </td>
      <td className="num">{qty(item.plannedConsumption)} {unit}</td>
      {details && <td className="num">{qty(item.perTray)} {unit}</td>}
      {details && <CostCell value={item.unitCost} path={`/stock/items/${item.id}/cost`} canEdit={canEdit} suffix={`/ ${unit}`} />}
      {details ? <td className="num">{qty(item.alertThreshold)} {unit}</td> : <ThresholdCell item={item} canEdit={canEdit} unit={unit} />}
      <td><span className={`level level-${item.level}`}>{t(`stock.levels.${item.level}`)}</span></td>
      {canMove && (
        <td>
          {action ? (
            <form className="inline" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
              <input type="number" step="any" min={0} inputMode="decimal" required autoFocus value={value} onChange={(e) => setValue(e.target.value)}
                placeholder={t(action === 'receive' ? 'stock.quantity' : 'stock.counted')} aria-label={t(action === 'receive' ? 'stock.quantity' : 'stock.counted')} />
              <button disabled={save.isPending}>{t('stock.ok')}</button>
              <button type="button" className="link" onClick={() => setAction(null)}>{t('stock.cancel')}</button>
            </form>
          ) : (
            <>
              <button className="link" onClick={() => setAction('receive')}>{t('stock.receive')}</button>
              <button className="link" onClick={() => setAction('count')}>{t('stock.count')}</button>
              {canEdit && onEdit && <button className="link" onClick={onEdit}>{t('common.edit')}</button>}
            </>
          )}
        </td>
      )}
    </tr>
  );
}

function LotRow({ lot, seedItem, canMove, canEdit }: { lot: SeedLot; seedItem?: StockItem; canMove: boolean; canEdit: boolean }) {
  const { t } = useTranslation();
  const refresh = useRefresh();
  const [counting, setCounting] = useState(false);
  const [value, setValue] = useState('');
  const expired = lot.expiresOn !== null && lot.expiresOn < todayIso();
  const save = useMutation({
    mutationFn: () => api('/stock/inventory', { method: 'POST', json: { itemId: seedItem!.id, seedLotId: lot.id, counted: Number(value) } }),
    onSuccess: async () => {
      setCounting(false);
      setValue('');
      await refresh();
    },
  });
  return (
    <tr className={lot.balance <= 0 ? 'dim' : ''}>
      <td>{lot.variety}</td>
      <td>{lot.lotCode}</td>
      <td>{lot.supplier}</td>
      <td>{dateWithYear(lot.receivedOn)}</td>
      <td className={expired ? 'error' : ''}>{lot.expiresOn ? dateWithYear(lot.expiresOn) : '–'}{expired && ` (${t('stock.expired')})`}</td>
      <td className="num">{lot.germinationPercent !== null ? `${lot.germinationPercent} %` : '–'}</td>
      <CostCell value={lot.costPerKg} path={`/stock/seed-lots/${lot.id}/cost`} canEdit={canEdit} suffix="/ kg" />
      <td className="num">{qty(lot.balance)}</td>
      {canMove && (
        <td>
          {counting ? (
            <form className="inline" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
              <input type="number" step="any" min={0} required autoFocus value={value} onChange={(e) => setValue(e.target.value)} aria-label={t('stock.counted')} placeholder={t('stock.counted')} />
              <button disabled={save.isPending || !seedItem}>{t('stock.ok')}</button>
              <button type="button" className="link" onClick={() => setCounting(false)}>{t('stock.cancel')}</button>
            </form>
          ) : (
            <button className="link" onClick={() => setCounting(true)}>{t('stock.count')}</button>
          )}
        </td>
      )}
    </tr>
  );
}

/** Article proposé d'avance ; `askPerTray` : la consommation par plateau est à mesurer, sans valeur de départ. */
export interface ItemDefaults {
  kind: Exclude<StockKind, 'seed'>;
  name: string;
  unit: StockUnit;
  perTray?: number;
  askPerTray?: boolean;
}

export function ItemForm({ item, defaults, onDone }: { item?: StockItem; defaults?: ItemDefaults; onDone: () => void }) {
  const { t } = useTranslation();
  const refresh = useRefresh();
  const [error, setError] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: (json: unknown) => (item ? api(`/stock/items/${item.id}`, { method: 'PUT', json }) : api('/stock/items', { method: 'POST', json })),
    onSuccess: async () => {
      await refresh();
      onDone();
    },
    onError: (e) => setError(e instanceof ApiError && e.code === 'duplicate_name' ? t('stock.duplicate') : t('common.error')),
  });
  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    save.mutate({
      kind: f.get('kind'),
      name: f.get('name'),
      // L'unité ne change plus ensuite : le stock compté deviendrait faux.
      unit: item?.unit ?? f.get('unit'),
      active: item ? f.get('active') === 'on' : true,
      perTray: Number(f.get('perTray') || 0),
      alertThreshold: Number(f.get('alertThreshold') || 0),
      unitCost: f.get('unitCost') ? Number(f.get('unitCost')) : null,
      ...(item ? {} : { initialQuantity: Number(f.get('initialQuantity') || 0) }),
    });
  }
  const kinds = STOCK_KINDS.filter((k): k is Exclude<StockKind, 'seed'> => k !== 'seed');
  return (
    <form className="card grid-form" onSubmit={onSubmit}>
      <label>{t('stock.f.kind')}<select name="kind" defaultValue={item?.kind ?? defaults?.kind}>{kinds.map((k) => <option key={k} value={k}>{t(`stock.kinds.${k}`)}</option>)}</select></label>
      <label className="wide">{t('stock.f.name')}<input name="name" defaultValue={item?.name ?? defaults?.name} required /></label>
      <label>{t('stock.f.unit')}<select name="unit" defaultValue={item?.unit ?? defaults?.unit} disabled={Boolean(item)}>{STOCK_UNITS.map((u) => <option key={u} value={u}>{t(`stock.units.${u}`)}</option>)}</select></label>
      <label>{t('stock.f.perTray')}<input name="perTray" type="number" step="any" min={0} defaultValue={item?.perTray ?? (defaults?.askPerTray ? '' : (defaults?.perTray ?? 0))} required={defaults?.askPerTray} /></label>
      <label>{t('stock.f.alertThreshold')}<input name="alertThreshold" type="number" step="any" min={0} defaultValue={item?.alertThreshold ?? 0} /></label>
      <label>{t('stock.f.unitCost')}<input name="unitCost" type="number" step="any" min={0} defaultValue={item?.unitCost ?? ''} /></label>
      {!item && <label>{t('stock.f.initialQuantity')}<input name="initialQuantity" type="number" step="any" min={0} defaultValue={0} /></label>}
      {item && <label className="check"><input name="active" type="checkbox" defaultChecked={item.active} />{t('catalog.f.active')}</label>}
      {error && <p className="error wide">{error}</p>}
      <div className="actions wide">
        <button type="button" className="secondary" onClick={onDone}>{t('stock.cancel')}</button>
        <button disabled={save.isPending}>{t('stock.save')}</button>
      </div>
    </form>
  );
}

export function SeedLotForm({ varietyId, supplier, onDone }: { varietyId?: string; supplier?: string; onDone: () => void }) {
  const { t } = useTranslation();
  const refresh = useRefresh();
  const varieties = useVarieties();
  const save = useMutation({
    mutationFn: (json: unknown) => api('/seed-lots', { method: 'POST', json }),
    onSuccess: async () => {
      await refresh();
      onDone();
    },
  });
  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const opt = (k: string) => (f.get(k) ? f.get(k) : null);
    save.mutate({
      varietyId: f.get('varietyId'),
      supplier: f.get('supplier'),
      lotCode: f.get('lotCode'),
      receivedOn: f.get('receivedOn'),
      expiresOn: opt('expiresOn'),
      germinationPercent: opt('germinationPercent') !== null ? Number(f.get('germinationPercent')) : null,
      quantityGrams: Number(f.get('quantityGrams')),
      costPerKg: f.get('costPerKg') ? Number(f.get('costPerKg')) : null,
    });
  }
  return (
    <form className="card grid-form" onSubmit={onSubmit}>
      <label>{t('stock.f.variety')}
        <select name="varietyId" defaultValue={varietyId} required>{varieties.data?.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</select>
      </label>
      <label>{t('stock.f.supplier')}<input name="supplier" defaultValue={supplier} required /></label>
      <label>{t('stock.f.lotCode')}<input name="lotCode" required /></label>
      <label>{t('stock.f.receivedOn')}<input name="receivedOn" type="date" required defaultValue={todayIso()} /></label>
      <label>{t('stock.f.expiresOn')}<input name="expiresOn" type="date" /></label>
      <label>{t('stock.f.germinationPercent')}<input name="germinationPercent" type="number" min={0} max={100} step="any" /></label>
      <label>{t('stock.f.quantityGrams')}<input name="quantityGrams" type="number" min={1} step="any" required /></label>
      <label>{t('stock.f.costPerKg')}<input name="costPerKg" type="number" min={0} step="any" /></label>
      {save.isError && <p className="error wide">{t('common.error')}</p>}
      <div className="actions wide">
        <button type="button" className="secondary" onClick={onDone}>{t('stock.cancel')}</button>
        <button disabled={save.isPending}>{t('stock.save')}</button>
      </div>
    </form>
  );
}

/** Seuil d'alerte des semences d'une variété, modifiable en ligne. */
function ThresholdCell({ item, canEdit, unit }: { item: StockItem; canEdit: boolean; unit: string }) {
  const { t } = useTranslation();
  const refresh = useRefresh();
  const [draft, setDraft] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: () => api(`/stock/items/${item.id}/threshold`, { method: 'PATCH', json: { alertThreshold: Number(draft) } }),
    onSuccess: async () => {
      setDraft(null);
      await refresh();
    },
  });
  const shown = `${qty(item.alertThreshold)} ${unit}`;
  if (!canEdit) return <td className="num">{shown}</td>;
  return (
    <td className="num">
      {draft !== null ? (
        <form className="inline" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
          <input type="number" step="any" min={0} required inputMode="decimal" autoFocus value={draft} onChange={(e) => setDraft(e.target.value)} aria-label={t('stock.f.alertThreshold')} />
          <button disabled={save.isPending}>{t('stock.ok')}</button>
        </form>
      ) : (
        <button className="link" title={t('stock.editThreshold')} onClick={() => setDraft(String(item.alertThreshold))}>{shown}</button>
      )}
    </td>
  );
}

/** Prix d'achat, modifiable en ligne (coût de revient du tableau de bord). */
function CostCell({ value, path, canEdit, suffix }: { value: number | null; path: string; canEdit: boolean; suffix: string }) {
  const { t } = useTranslation();
  const refresh = useRefresh();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const save = useMutation({
    mutationFn: () => api(path, { method: 'PATCH', json: { cost: draft === '' ? null : Number(draft) } }),
    onSuccess: async () => {
      setEditing(false);
      await refresh();
    },
  });
  const shown = value === null ? '–' : `${value.toLocaleString('fr-CH', { minimumFractionDigits: 2, maximumFractionDigits: 5 })} ${suffix}`;
  if (!canEdit) return <td className="num">{shown}</td>;
  return (
    <td className="num">
      {editing ? (
        <form className="inline" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
          <input type="number" step="any" min={0} inputMode="decimal" autoFocus value={draft} onChange={(e) => setDraft(e.target.value)} aria-label={t('stock.cost')} />
          <button disabled={save.isPending}>{t('stock.ok')}</button>
        </form>
      ) : (
        <button className="link" title={t('stock.editCost')} onClick={() => { setDraft(value === null ? '' : String(value)); setEditing(true); }}>
          {value === null ? t('stock.setCost') : shown}
        </button>
      )}
    </td>
  );
}
