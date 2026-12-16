import { describe, expect, it } from 'vitest';
import { estimateArrivals, haversineKm, optimizeOrder, tourKm, windowEnd, windowStart } from './routing';

const charmey = { lat: 46.6195, lng: 7.1663 };
const bulle = { lat: 46.6193, lng: 7.0577 };
const broc = { lat: 46.6056, lng: 7.0991 };
const gruyeres = { lat: 46.5838, lng: 7.0823 };
const fribourg = { lat: 46.8065, lng: 7.1619 };

describe('tournées', () => {
  it('distance Charmey – Bulle ≈ 8,3 km à vol d’oiseau', () => {
    expect(haversineKm(charmey, bulle)).toBeCloseTo(8.3, 1);
  });

  it('optimise l’ordre (2-opt) et ne fait jamais pire que l’ordre donné', () => {
    const stops = [fribourg, broc, bulle, gruyeres];
    const order = optimizeOrder(charmey, stops);
    expect([...order].sort()).toEqual([0, 1, 2, 3]);
    const opt = tourKm(charmey, order.map((i) => stops[i]!));
    expect(opt).toBeLessThanOrEqual(tourKm(charmey, stops));
    // Fribourg (au nord) n'est pas entre deux arrêts de la Gruyère.
    const pos = order.indexOf(0);
    expect(pos === 0 || pos === 3).toBe(true);
  });

  it('respecte les arrêts forcés en tête', () => {
    expect(optimizeOrder(charmey, [fribourg, broc, bulle], { first: [0] })[0]).toBe(0);
  });

  it('heures d’arrivée', () => {
    const e = estimateArrivals(charmey, [broc, bulle], '07:00', 45, 5);
    expect(e.arrivals[0]).toMatch(/^07:[01]\d$/);
    expect(e.arrivals[1]! > e.arrivals[0]!).toBe(true);
    expect(e.km).toBeGreaterThan(15);
  });

  it('lit le début d’un créneau', () => {
    expect(windowStart('7h-10h')).toBe('07:00');
    expect(windowStart('07:30-09:00')).toBe('07:30');
    expect(windowStart('matin')).toBeNull();
    expect(windowEnd('7h-10h')).toBe('10:00');
    expect(windowEnd('07:30 - 09:15')).toBe('09:15');
    expect(windowEnd('matin')).toBeNull();
  });
});
