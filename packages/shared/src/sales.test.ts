import { describe, expect, it } from 'vitest';
import { cutoffFor, demandByVariety, isBeforeCutoff, isoWeekday, lineTotal, recurringDates, resolvePrice, round05 } from './sales';

describe('resolvePrice', () => {
  const base = { productId: 'p', quantity: 10, date: '2027-03-10', listPrice: 6, negotiated: [], discounts: [] };
  it('prix de grille avec la meilleure remise volume atteinte', () => {
    const discounts = [
      { productId: null, minQuantity: 5, percent: 5 },
      { productId: 'p', minQuantity: 10, percent: 8 },
      { productId: 'p', minQuantity: 20, percent: 12 },
      { productId: 'x', minQuantity: 1, percent: 50 },
    ];
    expect(resolvePrice({ ...base, discounts })).toEqual({ unitPrice: 6, discountPercent: 8, source: 'list' });
  });
  it('le prix négocié valide l’emporte, sans remise', () => {
    const negotiated = [
      { productId: 'p', unitPrice: 5, validFrom: '2027-01-01', validTo: '2027-02-28' },
      { productId: 'p', unitPrice: 5.5, validFrom: '2027-03-01', validTo: null },
    ];
    expect(resolvePrice({ ...base, negotiated, discounts: [{ productId: null, minQuantity: 1, percent: 10 }] })).toEqual({
      unitPrice: 5.5,
      discountPercent: 0,
      source: 'negotiated',
    });
  });
  it('null sans prix', () => {
    expect(resolvePrice({ ...base, listPrice: null })).toBeNull();
  });
  it('totaux et arrondi suisse', () => {
    expect(lineTotal(3, 6.4, 8)).toBe(17.66);
    expect(round05(17.66)).toBe(17.65);
    expect(round05(17.68)).toBe(17.7);
  });
});

describe('heure limite', () => {
  const rule = { daysBefore: 1, hour: 12 };
  it('veille à midi', () => {
    expect(cutoffFor('2027-03-10', rule)).toBe('2027-03-09T12:00');
    expect(isBeforeCutoff('2027-03-10', rule, '2027-03-09T11:59')).toBe(true);
    expect(isBeforeCutoff('2027-03-10', rule, '2027-03-09T12:00')).toBe(false);
  });
});

describe('récurrents', () => {
  it('jour de semaine ISO', () => {
    expect(isoWeekday('2027-03-08')).toBe(1); // lundi
    expect(isoWeekday('2027-03-14')).toBe(7);
  });
  it('dates d’un récurrent avec semaine sautée et fin', () => {
    const r = { weekday: 3, startDate: '2027-03-01', endDate: '2027-03-31', paused: false, skipDates: ['2027-03-17'] };
    expect(recurringDates(r, '2027-03-05', '2027-04-30')).toEqual(['2027-03-10', '2027-03-24', '2027-03-31']);
    expect(recurringDates({ ...r, paused: true }, '2027-03-01', '2027-03-31')).toEqual([]);
  });
});

describe('demande', () => {
  it('répartit les mélanges et décale à la récolte', () => {
    const d = demandByVariety(
      [
        { deliveryDate: '2027-03-10', quantity: 4, netGrams: 50, components: [{ varietyId: 'rad', sharePercent: 100 }] },
        { deliveryDate: '2027-03-10', quantity: 2, netGrams: 100, components: [{ varietyId: 'rad', sharePercent: 40 }, { varietyId: 'pois', sharePercent: 60 }] },
      ],
      1,
    );
    expect(Object.fromEntries(d.get('2027-03-09')!)).toEqual({ rad: 280, pois: 120 });
  });
});
