import { firstStepDate, harvestDateFromStart, planHarvest } from '@pousse/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CropGantt } from '../components/CropGantt';
import { PlannedSowings } from '../components/PlannedSowings';
import { PlanningSuggestions } from '../components/PlanningSuggestions';
import { SalesForecast } from '../components/SalesForecast';
import { api } from '../lib/api';
import { longDate as fmt, todayIso } from '../lib/format';
import { useSeedLots } from '../lib/stock';
import { useVarieties } from '../lib/varieties';

export function PlannerPage({ canEdit }: { canEdit: boolean }) {
  const { t } = useTranslation();
  const varieties = useVarieties();
  const active = varieties.data?.filter((v) => v.active) ?? [];
  const [varietyId, setVarietyId] = useState('');
  /** Date choisie à la main ; null = calculée pour commencer aujourd'hui. */
  const [chosenDate, setChosenDate] = useState<string | null>(null);
  const [demand, setDemand] = useState(1000);
  const [seedLotId, setSeedLotId] = useState('');
  const lots = useSeedLots();

  const qc = useQueryClient();
  const create = useMutation({
    mutationFn: (input: { varietyId: string; harvestDate: string; trayCount: number; seedLotId: string | null }) =>
      api<{ id: string; trayCount: number }>('/sowings', { method: 'POST', json: input }),
    onSuccess: () => Promise.all([qc.invalidateQueries({ queryKey: ['tasks'] }), qc.invalidateQueries({ queryKey: ['sowings'] }), qc.invalidateQueries({ queryKey: ['stock'] })]),
  });

  const variety = active.find((v) => v.id === varietyId) ?? active[0];
  const varietyLots = lots.data?.filter((l) => l.varietyId === variety?.id && l.balance > 0) ?? [];
  const today = todayIso();
  const earliestHarvest = variety ? harvestDateFromStart(today, variety) : '';
  const harvestDate = chosenDate ?? earliestHarvest;
  const plan =
    variety && harvestDate && demand >= 0
      ? planHarvest(harvestDate, demand, {
          coldDays: variety.coldDays,
          soakHours: variety.soakHours,
          blackoutDays: variety.blackoutDays,
          weightDays: variety.weightDays,
          lightDays: variety.lightDays,
          yieldGramsPerTray: variety.expectedYieldGramsPerTray,
          reservePercent: variety.reservePercent,
        })
      : null;

  return (
    <section className="wide-page">
      <PlanningSuggestions />
      <PlannedSowings canEdit={canEdit} />
      <SalesForecast />
      <h1>{t('planner.title')}</h1>
      <p className="muted">{t('planner.intro')}</p>
      <div className="card grid-form">
        <label>{t('planner.variety')}
          <select value={variety?.id ?? ''} onChange={(e) => { setVarietyId(e.target.value); setSeedLotId(''); create.reset(); }}>
            {active.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
          </select>
        </label>
        <label>{t('planner.harvestDate')}<input type="date" value={harvestDate} onChange={(e) => { setChosenDate(e.target.value); create.reset(); }} /></label>
        <label>{t('planner.seedLot')}
          <select value={seedLotId} onChange={(e) => setSeedLotId(e.target.value)}>
            <option value="">{t('planner.seedLotAuto')}</option>
            {varietyLots.map((l) => <option key={l.id} value={l.id}>{l.lotCode} · {l.supplier} · {Math.round(l.balance)} g</option>)}
          </select>
        </label>
        <label>{t('planner.demand')}<input type="number" min={0} step={50} value={demand} onChange={(e) => { setDemand(Number(e.target.value)); create.reset(); }} /></label>
      </div>
      {variety && (
        <div className="row">
          <p className="muted">{t(chosenDate === null ? 'planner.startsToday' : 'planner.earliest', { date: fmt(earliestHarvest) })}</p>
          {chosenDate !== null && (
            <button className="secondary" onClick={() => { setChosenDate(null); create.reset(); }}>{t('planner.startToday')}</button>
          )}
        </div>
      )}
      {plan && variety && (
        <div className="card">
          <h2>{t('planner.trays', { count: plan.trays })}</h2>
          {firstStepDate(plan) < today && <p className="error">{t('planner.late')}</p>}
          <ol className="timeline">
            {plan.coldDate && <li><b>{t('planner.cold')}</b> {fmt(plan.coldDate)} ({t('planner.coldFor', { count: variety.coldDays })})</li>}
            <li><b>{t('planner.soak')}</b> {plan.soakDate ? `${fmt(plan.soakDate)} (${variety.soakHours} h)` : t('planner.noSoak')}</li>
            <li><b>{t('planner.sow')}</b> {fmt(plan.sowDate)}</li>
            <li><b>{t('planner.light')}</b> {fmt(plan.lightDate)}</li>
            <li><b>{t('planner.harvest')}</b> {fmt(plan.harvestDate)}</li>
          </ol>
          <p className="muted">{t('planner.surplus', { total: plan.trays * variety.expectedYieldGramsPerTray, surplus: plan.expectedSurplusGrams })}</p>
          {plan.trays > 0 && !create.data && (
            <div className="actions">
              <button
                disabled={create.isPending}
                onClick={() => create.mutate({ varietyId: variety.id, harvestDate, trayCount: plan.trays, seedLotId: seedLotId || null })}
              >
                {t('planner.create', { count: plan.trays })}
              </button>
            </div>
          )}
          {create.isError && <p className="error">{t('common.error')}</p>}
          {create.data && (
            <div className="actions">
              <span className="muted">{t('planner.created', { count: create.data.trayCount })}</span>
              <a className="button" href={`/api/sowings/${create.data.id}/labels.pdf`} target="_blank" rel="noreferrer">{t('planner.printLabels')}</a>
              <button className="secondary" onClick={() => create.reset()}>OK</button>
            </div>
          )}
        </div>
      )}
      <CropGantt
        embedded
        canEdit={canEdit}
        simulation={plan && variety && plan.trays > 0 && !create.data ? { ...plan, variety: variety.name } : null}
      />
    </section>
  );
}
