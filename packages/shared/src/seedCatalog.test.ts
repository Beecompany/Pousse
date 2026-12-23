import { describe, expect, it } from 'vitest';
import { cultivationFromSheet, defaultPack, packPricePerKg, seedCostPerTray } from './seedCatalog';

// Pois vert affila, liste 2026 : 1 kg à 5,50 € ; 2,5 kg à 4,50 €/kg.
const pea = [{ grams: 2500, price: 11.25 }, { grams: 1000, price: 5.5 }];

describe('catalogue de semences', () => {
  it('calcule le prix au kg', () => {
    expect(packPricePerKg(pea[0]!)).toBeCloseTo(4.5);
    expect(() => packPricePerKg({ grams: 0, price: 1 })).toThrow();
  });
  it('choisit le conditionnement de référence', () => {
    expect(defaultPack(pea)?.grams).toBe(1000);
    expect(defaultPack([{ grams: 50, price: 5 }, { grams: 250, price: 20 }])?.grams).toBe(250);
    expect(defaultPack([])).toBeNull();
  });
  it('convertit le coût par plateau avec le taux donné', () => {
    expect(seedCostPerTray(200, pea[1]!, 1)).toBeCloseTo(1.1);
    expect(seedCostPerTray(200, pea[1]!, 0.95)).toBeCloseTo(1.045);
    expect(() => seedCostPerTray(200, pea[1]!, 0)).toThrow();
  });
});

describe('fiche de culture', () => {
  const estimate = { seedGramsPerTray: 26, yieldGramsPerTray: 170, darkDays: 7, source: 'essais' };
  it('prend le milieu des fourchettes et déduit la lumière du total', () => {
    // Tournesol : froid 2-3 j, trempage 10-12 h, obscurité 4-6 j, total 12-14 j.
    const r = cultivationFromSheet({ coldDays: { min: 2, max: 3 }, soakHours: { min: 10, max: 12 }, darkDays: { min: 4, max: 6 }, totalDays: { min: 12, max: 14 }, estimate: null });
    expect(r.values).toMatchObject({ coldDays: 3, soakHours: 11, blackoutDays: 5, lightDays: 8 });
    expect(r.missing).toEqual(['seedGramsPerTray', 'expectedYieldGramsPerTray']);
    expect(r.estimated).toEqual(['shelfLifeDays']);
  });
  it('signale les valeurs estimées, dont le partage obscurité / lumière', () => {
    const r = cultivationFromSheet({ coldDays: null, soakHours: { min: 6, max: 8 }, darkDays: null, totalDays: { min: 25, max: 28 }, estimate });
    expect(r.values).toMatchObject({ coldDays: 0, blackoutDays: 7, lightDays: 20 });
    expect(r.missing).toEqual([]);
    expect(r.estimated.sort()).toEqual(['blackoutDays', 'expectedYieldGramsPerTray', 'lightDays', 'seedGramsPerTray', 'shelfLifeDays']);
  });
  it("n'invente rien sans fiche ni estimation", () => {
    const r = cultivationFromSheet({ coldDays: null, soakHours: null, darkDays: null, totalDays: null, estimate: null });
    expect(r.missing).toEqual(['seedGramsPerTray', 'blackoutDays', 'lightDays', 'expectedYieldGramsPerTray']);
  });
});
