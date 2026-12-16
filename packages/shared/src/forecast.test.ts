import { describe, expect, it } from 'vitest';
import { type DailySales, forecastDemand, trendFactor, uncoveredDemand } from './forecast';
import { addDays } from './planning';

// Lundi 1er mars 2027 ; ventes de radis chaque lundi et jeudi.
const monday = '2027-03-01';
function weeksOf(n: number, mon: (k: number) => number, thu: (k: number) => number): DailySales[] {
  const out: DailySales[] = [];
  for (let k = 0; k < n; k++) {
    const m = addDays(monday, -7 * (n - 1 - k));
    out.push({ date: m, varietyId: 'rad', grams: mon(k) }, { date: addDays(m, 3), varietyId: 'rad', grams: thu(k) });
  }
  return out;
}

describe('prévisions de ventes', () => {
  it('reprend le profil du jour de semaine', () => {
    const h = weeksOf(10, () => 1000, () => 400);
    const f = forecastDemand(h, '2027-03-07', ['2027-03-08', '2027-03-11', '2027-03-09']);
    expect(f.get('2027-03-08')?.get('rad')).toBe(1000);
    expect(f.get('2027-03-11')?.get('rad')).toBe(400);
    expect(f.has('2027-03-09')).toBe(false); // jamais vendu le mardi
  });

  it('les semaines récentes pèsent plus et la tendance est bornée', () => {
    // 8 semaines à 500 g puis 2 semaines à 1000 g le lundi.
    const h = weeksOf(10, (k) => (k >= 8 ? 1000 : 500), () => 0);
    const f = forecastDemand(h, '2027-03-07', ['2027-03-08'])!.get('2027-03-08')!.get('rad')!;
    // moyenne pondérée (8×1000 + 7×1000 + 6..1 × 500) / 36 = 708 ; tendance 4 sem./4 préc. = 3000/2000 → 1,25 (borne)
    expect(f).toBe(885);
  });

  it('ignore les semaines antérieures à la première vente', () => {
    const h: DailySales[] = [{ date: monday, varietyId: 'pois', grams: 600 }];
    expect(forecastDemand(h, '2027-03-07', ['2027-03-08']).get('2027-03-08')?.get('pois')).toBe(600);
  });

  it('tendance neutre sans historique suffisant', () => {
    expect(trendFactor(new Map([['2027-03-01', 100]]), '2027-03-07')).toBe(1);
  });

  it('part non couverte par les commandes', () => {
    expect(uncoveredDemand(1000, 700)).toBe(300);
    expect(uncoveredDemand(500, 700)).toBe(0);
  });
});
