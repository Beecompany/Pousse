import { type CultivationField, defaultPack, packPricePerKg, type Range, seedCostPerTray } from '@pousse/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { NoPhoto } from '../components/illustrations';
import { api } from '../lib/api';
import { type CreateVarietiesResult, type SeedCatalogEntry, useSeedCatalog } from '../lib/seedCatalog';

const FIELDS = ['coldDays', 'soakHours', 'blackoutDays', 'lightDays', 'seedGramsPerTray', 'expectedYieldGramsPerTray'] as const;
/** Taux de référence BCE du 10.12.2026, modifiable à l'écran. */
export const DEFAULT_CHF_RATE = 0.9324;

type Drafts = Record<string, Partial<Record<CultivationField, number>>>;
export const plain = (s: string) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

export function SeedCatalogPage({ canEdit, currency }: { canEdit: boolean; currency: string }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const list = useSeedCatalog();
  const [search, setSearch] = useState('');
  const [onlyPriority, setOnlyPriority] = useState(true);
  const [rateInput, setRateInput] = useState(String(DEFAULT_CHF_RATE));
  const [selected, setSelected] = useState<string[]>([]);
  const [drafts, setDrafts] = useState<Drafts>({});
  const foreign = currency !== 'EUR';
  const rate = foreign ? Number(rateInput) : 1;
  const rateOk = Number.isFinite(rate) && rate > 0;

  const load = useMutation({
    mutationFn: () => api<{ imported: number; corrected: string[] }>('/seed-catalog/import', { method: 'POST', json: {} }),
    onSuccess: () => Promise.all(['seed-catalog', 'varieties'].map((k) => qc.invalidateQueries({ queryKey: [k] }))),
  });
  const add = useMutation({
    mutationFn: () =>
      api<CreateVarietiesResult>('/seed-catalog/varieties', {
        method: 'POST',
        json: { exchangeRate: rate, entries: selected.map((id) => ({ id, values: drafts[id] ?? {} })) },
      }),
    onSuccess: async (r) => {
      setSelected(r.incomplete.map((x) => x.id));
      await Promise.all(['seed-catalog', 'varieties', 'stock'].map((k) => qc.invalidateQueries({ queryKey: [k] })));
    },
  });

  const entries = list.data ?? [];
  const q = plain(search.trim());
  const shown = entries.filter(
    (e) =>
      (!onlyPriority || e.priority) &&
      (!q || plain([e.name, e.supplierName, e.botanicalName ?? '', e.reference ?? ''].join(' ')).includes(q)),
  );

  return (
    <section className="wide-page">
      <div className="row">
        <h1>{t('seedCatalog.title')}</h1>
        <Link to="/varietes">{t('seedCatalog.back')}</Link>
      </div>
      <p className="muted">{t('seedCatalog.intro')}</p>
      {list.isLoading && <p>{t('common.loading')}</p>}
      {(list.isError || load.isError || add.isError) && <p className="error">{t('common.error')}</p>}
      {list.data?.length === 0 && <p>{t('seedCatalog.empty')}</p>}
      {canEdit && list.data && (
        <button className={entries.length ? 'secondary' : ''} disabled={load.isPending} onClick={() => load.mutate()}>
          {t(entries.length ? 'seedCatalog.refresh' : 'seedCatalog.import')}
        </button>
      )}
      {load.data && <p>{t('seedCatalog.imported', { count: load.data.imported })}</p>}
      {load.data && load.data.corrected.length > 0 && <p>{t('seedCatalog.corrected', { names: load.data.corrected.join(', ') })}</p>}

      {entries.length > 0 && (
        <>
          <div className="inline">
            <label>{t('seedCatalog.search')}<input type="search" value={search} onChange={(e) => setSearch(e.target.value)} /></label>
            {foreign && (
              <label>
                {t('seedCatalog.rate')}
                <input type="number" step="0.0001" min="0" inputMode="decimal" value={rateInput} onChange={(e) => setRateInput(e.target.value)} />
              </label>
            )}
            <label className="check">
              <input type="checkbox" checked={onlyPriority} onChange={(e) => setOnlyPriority(e.target.checked)} />
              {t('seedCatalog.onlyPriority')}
            </label>
            {canEdit && (
              <button disabled={!selected.length || !rateOk || add.isPending} onClick={() => add.mutate()}>
                {t('seedCatalog.add', { count: selected.length })}
              </button>
            )}
          </div>
          {foreign && <p className="muted">{t('seedCatalog.rateHint')}</p>}
          {add.data && (
            <div className="card">
              {add.data.created.length > 0 && <p>{t('seedCatalog.created', { count: add.data.created.length })}</p>}
              {add.data.conflicts.length > 0 && <p>{t('seedCatalog.conflict', { names: add.data.conflicts.map((x) => x.name).join(', ') })}</p>}
              {add.data.incomplete.length > 0 && <p className="error">{t('seedCatalog.incomplete', { names: add.data.incomplete.map((x) => x.name).join(', ') })}</p>}
            </div>
          )}
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  {canEdit && <th />}
                  <th><span className="sr-only">{t('seedCatalog.columns.photo')}</span></th>
                  <th>{t('seedCatalog.columns.name')}</th>
                  <th>{t('seedCatalog.columns.price')}</th>
                  <th>{t('seedCatalog.columns.cost')}</th>
                  <th>{t('seedCatalog.columns.sheetDays')}</th>
                  {FIELDS.map((f) => <th key={f}>{t(`seedCatalog.columns.${f}`)}</th>)}
                  <th>{t('seedCatalog.columns.lab')}</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((e) => (
                  <EntryRow
                    key={e.id}
                    entry={e}
                    canEdit={canEdit}
                    currency={currency}
                    rate={rateOk ? rate : null}
                    draft={drafts[e.id] ?? {}}
                    checked={selected.includes(e.id)}
                    onCheck={(on) => setSelected((s) => (on ? [...s, e.id] : s.filter((x) => x !== e.id)))}
                    onDraft={(f, v) =>
                      setDrafts((d) => {
                        const next = { ...d[e.id] };
                        if (v === null) delete next[f];
                        else next[f] = v;
                        return { ...d, [e.id]: next };
                      })
                    }
                  />
                ))}
              </tbody>
            </table>
          </div>
          <p className="muted">{t('varieties.estimatedLegend')} {t('seedCatalog.photoCredit', { supplier: entries[0]!.supplier })}</p>
        </>
      )}
    </section>
  );
}

function EntryRow(props: {
  entry: SeedCatalogEntry;
  canEdit: boolean;
  currency: string;
  rate: number | null;
  draft: Partial<Record<CultivationField, number>>;
  checked: boolean;
  onCheck: (on: boolean) => void;
  onDraft: (f: CultivationField, v: number | null) => void;
}) {
  const { t } = useTranslation();
  const { entry: e, draft, rate } = props;
  const range = (r: Range | null) => (r ? (r.min === r.max ? String(r.min) : t('seedCatalog.range', { ...r })) : '–');
  const pack = defaultPack(e.packs);
  const grams = draft.seedGramsPerTray ?? e.proposal.values.seedGramsPerTray;
  const cost = pack && grams && rate ? seedCostPerTray(grams, pack, rate) : null;

  return (
    <tr>
      {props.canEdit && (
        <td>
          {e.varietyId ? (
            <span className="badge">{t('seedCatalog.already')}</span>
          ) : (
            <input type="checkbox" className="row-check" aria-label={t('seedCatalog.select', { name: e.name })} checked={props.checked} onChange={(ev) => props.onCheck(ev.target.checked)} />
          )}
        </td>
      )}
      <td className="photo"><SeedPhoto entry={e} /></td>
      <td className="wrap">
        <strong>{e.name}</strong> {e.reference && <small className="muted">{e.reference}</small>}
        <br />
        <small className="muted">
          {e.supplierName} · {e.sheetUrl ? <a href={e.sheetUrl} target="_blank" rel="noreferrer">{t('seedCatalog.sheet')}</a> : t('seedCatalog.noSheet')}
          {e.coldDays && <> · {t('seedCatalog.cold', { range: range(e.coldDays) })}</>}
        </small>
        {e.sheetNote && <><br /><small className="muted">{e.sheetNote}</small></>}
        {e.estimate && <><br /><small className="muted">{t('seedCatalog.estimates')} : {e.estimate.source}</small></>}
      </td>
      <td className="num">{pack ? packPricePerKg(pack).toFixed(2) : '–'}</td>
      <td className="num">{cost === null ? '–' : `${cost.toFixed(2)} ${props.currency}`}</td>
      <td>{range(e.soakHours)} h / {range(e.darkDays)} j / {range(e.totalDays)} j</td>
      {FIELDS.map((f) => (
        <td key={f} className="num">
          {e.proposal.missing.includes(f) && props.canEdit && !e.varietyId ? (
            <input
              className="cell"
              type="number"
              min="0"
              step={f === 'seedGramsPerTray' || f === 'expectedYieldGramsPerTray' ? 'any' : 1}
              inputMode="decimal"
              placeholder="?"
              aria-label={`${e.name}, ${t(`varieties.fields.${f}`)}`}
              value={draft[f] ?? ''}
              onChange={(ev) => props.onDraft(f, ev.target.value === '' ? null : Number(ev.target.value))}
            />
          ) : (
            <>
              {e.proposal.values[f] ?? '?'}
              {e.proposal.estimated.includes(f) && <abbr title={t('varieties.estimated')}>*</abbr>}
            </>
          )}
        </td>
      ))}
      <td>
        {e.labReports.map((r) => (
          <div key={r.url}>
            <a href={r.url} target="_blank" rel="noreferrer">{t('seedCatalog.lab', { batch: r.batch })}</a>
            <br />
            <small className={Array.isArray(r.residues) ? 'error' : 'muted'} title={Array.isArray(r.residues) ? r.residues.join(', ') : undefined}>
              {Array.isArray(r.residues)
                ? t('seedCatalog.labResidues', { count: r.residues.length })
                : t(r.residues === 'aucun' ? 'seedCatalog.labNoResidue' : 'seedCatalog.labNoTest')}
            </small>
          </div>
        ))}
      </td>
    </tr>
  );
}

function SeedPhoto({ entry: e }: { entry: SeedCatalogEntry }) {
  const { t } = useTranslation();
  const [failed, setFailed] = useState(false);
  if (!e.photoVersion || failed) return <NoPhoto label={t('seedCatalog.noPhoto', { name: e.name })} />;
  return (
    <img
      className="seed-photo"
      src={`/api/seed-catalog/${e.id}/photo?v=${e.photoVersion}`}
      alt={t('seedCatalog.photo', { name: e.name })}
      width={72}
      height={72}
      loading="lazy"
      onError={() => setFailed(true)}
    />
  );
}
