import { addDays, planHarvest } from '@pousse/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useVarieties } from '../lib/varieties';

const fmt = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('fr-CH', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });

export function PlannerPage() {
  const { t } = useTranslation();
  const varieties = useVarieties();
  const active = varieties.data?.filter((v) => v.active) ?? [];
  const [varietyId, setVarietyId] = useState('');
  const [harvestDate, setHarvestDate] = useState(addDays(new Date().toISOString().slice(0, 10), 14));
  const [demand, setDemand] = useState(1000);

  const variety = active.find((v) => v.id === varietyId) ?? active[0];
  const plan =
    variety && harvestDate && demand >= 0
      ? planHarvest(harvestDate, demand, {
          soakHours: variety.soakHours,
          blackoutDays: variety.blackoutDays,
          weightDays: variety.weightDays,
          lightDays: variety.lightDays,
          yieldGramsPerTray: variety.expectedYieldGramsPerTray,
          reservePercent: variety.reservePercent,
        })
      : null;

  return (
    <section>
      <h1>{t('planner.title')}</h1>
      <p className="muted">{t('planner.intro')}</p>
      <div className="card grid-form">
        <label>{t('planner.variety')}
          <select value={variety?.id ?? ''} onChange={(e) => setVarietyId(e.target.value)}>
            {active.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
          </select>
        </label>
        <label>{t('planner.harvestDate')}<input type="date" value={harvestDate} onChange={(e) => setHarvestDate(e.target.value)} /></label>
        <label>{t('planner.demand')}<input type="number" min={0} step={50} value={demand} onChange={(e) => setDemand(Number(e.target.value))} /></label>
      </div>
      {plan && variety && (
        <div className="card">
          <h2>{t('planner.trays', { count: plan.trays })}</h2>
          <ol className="timeline">
            <li><b>{t('planner.soak')}</b> {plan.soakDate ? `${fmt(plan.soakDate)} (${variety.soakHours} h)` : t('planner.noSoak')}</li>
            <li><b>{t('planner.sow')}</b> {fmt(plan.sowDate)}</li>
            <li><b>{t('planner.light')}</b> {fmt(plan.lightDate)}</li>
            <li><b>{t('planner.harvest')}</b> {fmt(plan.harvestDate)}</li>
          </ol>
          <p className="muted">{t('planner.surplus', { total: plan.trays * variety.expectedYieldGramsPerTray, surplus: plan.expectedSurplusGrams })}</p>
        </div>
      )}
    </section>
  );
}
