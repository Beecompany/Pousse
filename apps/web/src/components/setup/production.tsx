import { type CultivationField, type Variety } from '@pousse/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { api } from '../../lib/api';
import { errorText } from '../../lib/sales';
import { type CreateVarietiesResult, useSeedCatalog } from '../../lib/seedCatalog';
import { qty, type StockItem, useSeedLots, useStock } from '../../lib/stock';
import { useVarieties } from '../../lib/varieties';
import { DEFAULT_CHF_RATE, plain } from '../../pages/SeedCatalogPage';
import { type Level, RackForm } from '../../pages/ShelvesPage';
import { type ItemDefaults, ItemForm, SeedLotForm } from '../../pages/StockPage';
import { VarietyForm } from '../../pages/VarietiesPage';
import { Editing, Existing, type StepProps } from './common';

export function VarietiesStep({ me }: StepProps) {
  const { t } = useTranslation();
  const list = useVarieties();
  const [mode, setMode] = useState<'list' | 'catalog' | 'new' | Variety>('list');
  if (!list.data) return null;
  if (mode === 'new' || typeof mode === 'object') {
    return <Editing><VarietyForm initial={mode === 'new' ? null : mode} onDone={() => setMode('list')} /></Editing>;
  }
  return (
    <>
      <Existing
        rows={list.data.filter((v) => v.active).map((v) => ({
          id: v.id,
          title: <strong>{v.name}</strong>,
          detail: t('setup.varieties.detail', { dark: v.blackoutDays, light: v.lightDays, seed: v.seedGramsPerTray, yield: v.expectedYieldGramsPerTray }),
          warning: v.estimatedFields.length > 0 && t('setup.varieties.toMeasure'),
          action: <button className="link" onClick={() => setMode(v)}>{t('common.edit')}</button>,
        }))}
      />
      {mode === 'catalog' ? (
        <CatalogChooser currency={me.currency} onDone={() => setMode('list')} />
      ) : (
        <div className="setup-choices">
          <button className="secondary" onClick={() => setMode('catalog')}><strong>{t('setup.varieties.fromCatalog')}</strong><span>{t('setup.varieties.fromCatalogHelp')}</span></button>
          <button className="secondary" onClick={() => setMode('new')}><strong>{t('setup.varieties.byHand')}</strong><span>{t('setup.varieties.byHandHelp')}</span></button>
        </div>
      )}
    </>
  );
}

/** Choix de variétés dans le catalogue du fournisseur : seules les valeurs manquantes sont demandées. */
function CatalogChooser({ currency, onDone }: { currency: string; onDone: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const list = useSeedCatalog();
  const [search, setSearch] = useState('');
  const [all, setAll] = useState(false);
  const [rate, setRate] = useState(String(DEFAULT_CHF_RATE));
  const [picked, setPicked] = useState<Record<string, Partial<Record<CultivationField, number>>>>({});
  const foreign = currency !== 'EUR';
  const load = useMutation({
    mutationFn: () => api('/seed-catalog/import', { method: 'POST', json: {} }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['seed-catalog'] }),
  });
  const add = useMutation({
    mutationFn: () =>
      api<CreateVarietiesResult>('/seed-catalog/varieties', {
        method: 'POST',
        json: { exchangeRate: foreign ? Number(rate) : 1, entries: Object.entries(picked).map(([id, values]) => ({ id, values })) },
      }),
    onSuccess: async (r) => {
      await Promise.all(['seed-catalog', 'varieties', 'stock'].map((k) => qc.invalidateQueries({ queryKey: [k] })));
      if (r.incomplete.length || r.conflicts.length) setPicked((p) => Object.fromEntries(Object.entries(p).filter(([id]) => r.incomplete.some((x) => x.id === id))));
      else onDone();
    },
  });
  if (!list.data) return null;
  if (!list.data.length) {
    return (
      <div className="card">
        <p>{t('setup.varieties.loadHelp')}</p>
        <div className="actions">
          <button className="secondary" onClick={onDone}>{t('common.cancel')}</button>
          <button disabled={load.isPending} onClick={() => load.mutate()}>{t('seedCatalog.import')}</button>
        </div>
        {load.isError && <p className="error">{errorText(t, load.error)}</p>}
      </div>
    );
  }
  const q = plain(search.trim());
  const shown = list.data.filter((e) => !e.varietyId && (all || q || e.priority || picked[e.id]) && (!q || plain(`${e.name} ${e.supplierName}`).includes(q)));
  const ids = Object.keys(picked);
  const complete = ids.every((id) => {
    const e = list.data.find((x) => x.id === id);
    return e?.proposal.missing.every((f) => picked[id]![f] !== undefined);
  });
  const rateOk = !foreign || Number(rate) > 0;
  return (
    <div className="card" data-editing>
      <div className="inline">
        <label>{t('seedCatalog.search')}<input type="search" value={search} onChange={(e) => setSearch(e.target.value)} /></label>
        {foreign && <label>{t('seedCatalog.rate')}<input type="number" step="0.0001" min={0} value={rate} onChange={(e) => setRate(e.target.value)} /></label>}
        <label className="check"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />{t('setup.varieties.showAll', { count: list.data.length })}</label>
      </div>
      <p className="muted small">{t('setup.varieties.chooserHelp')}</p>
      <ul className="setup-list scroll">
        {shown.map((e) => {
          const on = picked[e.id];
          const v = e.proposal.values;
          return (
            <li key={e.id}>
              <label className="check">
                <input
                  type="checkbox"
                  className="row-check"
                  checked={Boolean(on)}
                  onChange={(ev) => setPicked((p) => (ev.target.checked ? { ...p, [e.id]: {} } : Object.fromEntries(Object.entries(p).filter(([k]) => k !== e.id))))}
                />
                <span>
                  <strong>{e.name}</strong>
                  <span className="muted small">
                    {' · '}
                    {e.proposal.missing.length
                      ? t('setup.varieties.toFill', { count: e.proposal.missing.length })
                      : t('setup.varieties.detail', { dark: v.blackoutDays, light: v.lightDays, seed: v.seedGramsPerTray, yield: v.expectedYieldGramsPerTray })}
                  </span>
                </span>
              </label>
              {on && e.proposal.missing.length > 0 && (
                <div className="grid-form">
                  {e.proposal.missing.map((f) => (
                    <label key={f}>
                      {t(`varieties.fields.${f}`)}
                      <input
                        type="number"
                        min={0}
                        step={f.includes('Grams') ? 'any' : 1}
                        value={on[f] ?? ''}
                        onChange={(ev) =>
                          setPicked((p) => {
                            const next = { ...p[e.id] };
                            if (ev.target.value === '') delete next[f];
                            else next[f] = Number(ev.target.value);
                            return { ...p, [e.id]: next };
                          })
                        }
                      />
                    </label>
                  ))}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {!shown.length && <p className="muted">{t('setup.varieties.noneFound')}</p>}
      {add.data && add.data.conflicts.length > 0 && <p className="error">{t('seedCatalog.conflict', { names: add.data.conflicts.map((x) => x.name).join(', ') })}</p>}
      {add.isError && <p className="error">{errorText(t, add.error)}</p>}
      {!complete && <p className="muted small">{t('setup.varieties.fillFirst')}</p>}
      <div className="actions">
        <button className="secondary" onClick={onDone}>{t('common.cancel')}</button>
        <button disabled={!ids.length || !complete || !rateOk || add.isPending} onClick={() => add.mutate()}>{t('seedCatalog.add', { count: ids.length })}</button>
      </div>
    </div>
  );
}

const STARTERS = ['substrate', 'packaging', 'label'] as const;

export function StockStep() {
  const { t } = useTranslation();
  const stock = useStock();
  const [editing, setEditing] = useState<StockItem | ItemDefaults | 'new' | null>(null);
  if (!stock.data) return null;
  const items = stock.data.items.filter((i) => i.kind !== 'seed');
  if (editing) {
    const item = editing !== 'new' && 'id' in editing ? editing : undefined;
    const defaults = editing !== 'new' && !('id' in editing) ? editing : undefined;
    return (
      <Editing>
        {defaults && <p className="muted">{t(`setup.stock.${defaults.kind}Help`)}</p>}
        <ItemForm item={item} defaults={defaults} onDone={() => setEditing(null)} />
      </Editing>
    );
  }
  const suggestion = (kind: (typeof STARTERS)[number]): ItemDefaults => ({
    kind,
    name: t(`setup.stock.${kind}`),
    unit: kind === 'substrate' ? 'l' : 'pce',
    askPerTray: kind === 'substrate',
  });
  return (
    <>
      <Existing
        rows={items.filter((i) => i.active).map((i) => ({
          id: i.id,
          title: <strong>{i.name}</strong>,
          detail: `${qty(i.balance)} ${t(`stock.units.${i.unit}`)}${i.perTray ? ` · ${t('setup.stock.perTray', { qty: `${qty(i.perTray)} ${t(`stock.units.${i.unit}`)}` })}` : ''}`,
          warning: i.balance <= 0 ? t('setup.stock.empty') : i.kind === 'substrate' && !i.perTray ? t('setup.stock.noPerTray') : false,
          action: <button className="link" onClick={() => setEditing(i)}>{t('common.edit')}</button>,
        }))}
      />
      <div className="setup-choices">
        {STARTERS.filter((k) => !items.some((i) => i.kind === k)).map((k) => (
          <button key={k} className="secondary" onClick={() => setEditing(suggestion(k))}><strong>{t(`setup.stock.${k}`)}</strong><span>{t(`setup.stock.${k}Help`)}</span></button>
        ))}
        <button className="secondary" onClick={() => setEditing('new')}><strong>{t('setup.stock.other')}</strong><span>{t('setup.stock.otherHelp')}</span></button>
      </div>
      {items.some((i) => i.active && i.balance <= 0) && <p className="muted small">{t('setup.stock.countHelp')} <Link to="/stocks">{t('stock.title')}</Link></p>}
    </>
  );
}

export function SeedLotsStep() {
  const { t } = useTranslation();
  const varieties = useVarieties();
  const lots = useSeedLots();
  const [adding, setAdding] = useState<string | null>(null);
  if (!varieties.data || !lots.data) return null;
  if (adding) {
    return <Editing><SeedLotForm varietyId={adding} supplier={lots.data.at(-1)?.supplier} onDone={() => setAdding(null)} /></Editing>;
  }
  const active = varieties.data.filter((v) => v.active);
  const missing = active.filter((v) => !lots.data.some((l) => l.varietyId === v.id));
  return (
    <>
      <Existing rows={lots.data.map((l) => ({ id: l.id, title: <strong>{l.variety}</strong>, detail: `${l.supplier}, ${l.lotCode} · ${qty(l.balance)} g` }))} />
      {missing.length > 0 && (
        <div className="card">
          <strong>{t('setup.seedLots.missing', { count: missing.length })}</strong>
          <ul className="setup-list">
            {missing.map((v) => (
              <li key={v.id}><span>{v.name}</span><button className="link" onClick={() => setAdding(v.id)}>{t('setup.seedLots.add')}</button></li>
            ))}
          </ul>
        </div>
      )}
      {missing.length === 0 && active[0] && <button className="secondary" onClick={() => setAdding(active[0]!.id)}>{t('stock.addLot')}</button>}
    </>
  );
}

/** « E1 » devient « E2 » : les étagères se suivent et se ressemblent. */
const nextName = (s: string) => {
  const m = s.match(/^(.*?)(\d+)$/);
  return m ? `${m[1]}${String(Number(m[2]) + 1).padStart(m[2]!.length, '0')}` : '';
};

export function ShelvesStep() {
  const { t } = useTranslation();
  const levels = useQuery({ queryKey: ['shelf-levels'], queryFn: () => api<Level[]>('/shelf-levels') });
  const [adding, setAdding] = useState(false);
  if (!levels.data) return null;
  const racks = new Map<string, Level[]>();
  for (const l of levels.data) racks.set(`${l.room} · ${l.rack}`, [...(racks.get(`${l.room} · ${l.rack}`) ?? []), l]);
  const last = [...racks.values()].at(-1);
  let rack = last ? nextName(last[0]!.rack) : '';
  while (last && rack && racks.has(`${last[0]!.room} · ${rack}`)) rack = nextName(rack);
  return (
    <>
      <Existing
        rows={[...racks].map(([name, list]) => ({
          id: name,
          title: <strong>{name}</strong>,
          detail: t('setup.shelves.detail', { levels: list.length, places: list.reduce((n, l) => n + (l.active ? l.capacity : 0), 0) }),
        }))}
      />
      {adding ? (
        <Editing><RackForm defaults={last && { room: last[0]!.room, rack, levels: Math.min(12, last.length), capacity: last[0]!.capacity }} onDone={() => setAdding(false)} /></Editing>
      ) : (
        <div className="inline">
          <button className="secondary" onClick={() => setAdding(true)}>{t(last ? 'setup.shelves.another' : 'shelves.add')}</button>
          {last && <a className="button secondary" href="/api/shelf-levels/labels.pdf" target="_blank" rel="noreferrer">{t('shelves.allLabels')}</a>}
        </div>
      )}
    </>
  );
}
