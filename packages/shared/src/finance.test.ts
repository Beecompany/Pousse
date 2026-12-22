import { describe, expect, it } from 'vitest';
import { margins, monthEnd, monthsBetween, productionCosts } from './finance';

const settings = { labourHourlyRate: 36, labourMinutesPerTray: 10, overhead: 300 };

describe('coût de revient', () => {
  it('répartit main-d’œuvre et frais fixes, les pertes renchérissent le plateau', () => {
    const [rad, pois] = productionCosts(
      [
        { varietyId: 'rad', traysSown: 20, traysHarvested: 18, traysLost: 2, gramsHarvested: 18 * 300, seedCost: 20 * 1.2, consumableCost: 20 * 0.8 },
        { varietyId: 'pois', traysSown: 10, traysHarvested: 10, traysLost: 0, gramsHarvested: 10 * 450, seedCost: 10 * 2.5, consumableCost: 10 * 0.8 },
      ],
      settings,
    );
    // Radis : 24 + 16 + 20 plateaux × 10 min × 36 CHF/h = 120 + 300 × 20/30 = 200 → 360 CHF.
    expect(rad).toMatchObject({ labourCost: 120, overheadCost: 200, totalCost: 360, costPerHarvestedTray: 20, lossRate: 0.1 });
    expect(rad!.costPerGram).toBeCloseTo(360 / 5400);
    expect(pois).toMatchObject({ totalCost: 25 + 8 + 60 + 100, costPerHarvestedTray: 19.3, lossRate: 0 });
  });
});

describe('plateaux en culture', () => {
  it('ne comptent ni comme pertes ni dans le coût du plateau récolté', () => {
    // 25 semés, 7 récoltés, 1 perdu, 17 encore en culture.
    const [r] = productionCosts(
      [{ varietyId: 'rad', traysSown: 25, traysHarvested: 7, traysLost: 1, gramsHarvested: 2100, seedCost: 25, consumableCost: 0 }],
      { labourHourlyRate: 0, labourMinutesPerTray: 0, overhead: 0 },
    );
    expect(r).toMatchObject({ lossRate: 0.125, costPerHarvestedTray: 1.14 });
    expect(r!.costPerGram).toBeCloseTo(1 / 0.875 / 300);
  });

  it('sans récolte ni semis, pas de coût au gramme', () => {
    const base = { varietyId: 'rad', traysLost: 0, seedCost: 0, consumableCost: 0 };
    const [a, b] = productionCosts([{ ...base, traysSown: 0, traysHarvested: 5, gramsHarvested: 1500 }, { ...base, traysSown: 5, traysHarvested: 0, gramsHarvested: 0 }], settings);
    expect([a!.costPerGram, a!.lossRate, b!.costPerGram, b!.lossRate]).toEqual([null, 0, null, null]);
  });
});

describe('marges', () => {
  it('par variété (mélanges répartis) et par client', () => {
    const costs = [
      { varietyId: 'rad', costPerGram: 0.05 },
      { varietyId: 'pois', costPerGram: 0.04 },
    ].map((c) => ({ ...c, seedCost: 0, consumableCost: 0, labourCost: 0, overheadCost: 0, totalCost: 0, costPerHarvestedTray: null, lossRate: null }));
    const m = margins(
      [
        { customerId: 'cafe', revenue: 60, grams: 500, components: [{ varietyId: 'rad', sharePercent: 100 }] },
        { customerId: 'hotel', revenue: 40, grams: 400, components: [{ varietyId: 'rad', sharePercent: 50 }, { varietyId: 'pois', sharePercent: 50 }] },
      ],
      costs,
      9, // emballages : 1 ct/g
    );
    // Radis : 500 + 200 g ; CA 60 + 20 ; coût 700 × 0.06 = 42.
    expect(m.byVariety[0]).toMatchObject({ key: 'rad', revenue: 80, grams: 700, cost: 42, margin: 38, marginRate: 47.5 });
    expect(m.byVariety[1]).toMatchObject({ key: 'pois', revenue: 20, grams: 200, cost: 10 });
    expect(m.byCustomer.find((x) => x.key === 'hotel')).toMatchObject({ revenue: 40, cost: 22, margin: 18 });
  });

  it('mois', () => {
    expect(monthsBetween('2026-11-15', '2027-02-01')).toEqual(['2026-11', '2026-12', '2027-01', '2027-02']);
    expect(monthEnd('2028-02')).toBe('2028-02-29');
  });
});
