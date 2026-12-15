import { describe, expect, it } from 'vitest';
import { addDays, planHarvest, traysNeeded } from './planning';

const radis = {
  soakHours: 8,
  blackoutDays: 3,
  weightDays: 0,
  lightDays: 5,
  yieldGramsPerTray: 350,
  reservePercent: 10,
};

describe('addDays', () => {
  it('franchit les fins de mois et années bissextiles', () => {
    expect(addDays('2027-02-27', 2)).toBe('2027-03-01');
    expect(addDays('2028-02-27', 2)).toBe('2028-02-29');
    expect(addDays('2027-01-02', -3)).toBe('2026-12-30');
  });
  it('rejette les dates invalides', () => {
    expect(() => addDays('2027-02-30', 1)).toThrow();
  });
});

describe('traysNeeded', () => {
  it('arrondit au plateau supérieur avec la réserve', () => {
    expect(traysNeeded(1000, 350, 10)).toBe(4); // 1100 / 350 = 3,14
    expect(traysNeeded(700, 350, 0)).toBe(2);
    expect(traysNeeded(1000, 100, 10)).toBe(11); // pas 12 à cause d'un arrondi binaire
  });
  it('ne sème rien sans demande', () => {
    expect(traysNeeded(0, 350, 10)).toBe(0);
  });
  it('refuse un rendement nul', () => {
    expect(() => traysNeeded(100, 0, 0)).toThrow();
  });
});

describe('planHarvest', () => {
  it('remonte de la récolte au trempage', () => {
    const p = planHarvest('2027-03-10', 1000, radis);
    expect(p.lightDate).toBe('2027-03-05');
    expect(p.sowDate).toBe('2027-03-02');
    expect(p.soakDate).toBe('2027-03-01');
    expect(p.trays).toBe(4);
    expect(p.expectedSurplusGrams).toBe(400);
  });
  it('sans trempage, pas de date de trempage', () => {
    const p = planHarvest('2027-03-10', 500, { ...radis, soakHours: 0, weightDays: 1 });
    expect(p.soakDate).toBeNull();
    expect(p.sowDate).toBe('2027-03-01');
  });
});
