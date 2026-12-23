import { describe, expect, it } from 'vitest';
import { addDays, cycleDays, firstStepDate, harvestDateFromStart, planHarvest, planningHorizonDays, traysNeeded } from './planning';

const radis = {
  coldDays: 0,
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

describe('froid avant semis', () => {
  it('précède le trempage', () => {
    const p = planHarvest('2027-03-10', 1000, { ...radis, coldDays: 2 });
    expect(p).toMatchObject({ coldDate: '2027-02-27', soakDate: '2027-03-01', sowDate: '2027-03-02' });
  });
  it('précède le semis d’une variété sans trempage', () => {
    const p = planHarvest('2027-03-10', 1000, { ...radis, coldDays: 4, soakHours: 0 });
    expect(p).toMatchObject({ coldDate: '2027-02-26', soakDate: null, sowDate: '2027-03-02' });
  });
  it('absent si la variété n’en a pas besoin', () => {
    expect(planHarvest('2027-03-10', 1000, radis).coldDate).toBeNull();
  });
});

describe('harvestDateFromStart', () => {
  it('coriandre commencée le 23 décembre : 2 j de froid compris, récolte le 22 janvier', () => {
    expect(harvestDateFromStart('2026-12-23', { coldDays: 2, soakHours: 7, blackoutDays: 7, weightDays: 0, lightDays: 20 })).toBe('2027-01-22');
  });
  it('est l’inverse de planHarvest, avec ou sans froid et trempage', () => {
    for (const [coldDays, soakHours] of [[0, 0], [0, 8], [0, 24], [0, 36], [3, 0], [3, 8]] as const) {
      const params = { ...radis, coldDays, soakHours, weightDays: 2 };
      const plan = planHarvest(harvestDateFromStart('2027-02-25', params), 1000, params);
      expect(firstStepDate(plan)).toBe('2027-02-25');
    }
  });
});

describe('horizon des propositions', () => {
  it('trois semaines pour un cycle court, cycle plus une semaine sinon', () => {
    expect(planningHorizonDays(radis)).toBe(21);
    const coriandre = { coldDays: 2, soakHours: 7, blackoutDays: 15, weightDays: 0, lightDays: 12 };
    expect(cycleDays(coriandre)).toBe(30);
    expect(planningHorizonDays(coriandre)).toBe(37);
  });
});
