import { describe, expect, it } from 'vitest';
import { allocateFefo, stockLevel } from './stock';

const lots = [
  { id: 'b', receivedOn: '2027-01-10', expiresOn: '2027-12-31', balance: 100 },
  { id: 'a', receivedOn: '2027-01-01', expiresOn: '2027-06-30', balance: 50 },
  { id: 'old', receivedOn: '2026-01-01', expiresOn: '2026-12-31', balance: 500 },
  { id: 'empty', receivedOn: '2026-06-01', expiresOn: null, balance: 0 },
];

describe('allocateFefo', () => {
  it('prend d’abord le lot qui périme le premier, sans les périmés', () => {
    expect(allocateFefo(lots, 80, '2027-02-01')).toEqual([
      { lotId: 'a', quantity: 50 },
      { lotId: 'b', quantity: 30 },
    ]);
  });
  it('respecte le lot choisi au semis', () => {
    expect(allocateFefo(lots, 80, '2027-02-01', 'b')).toEqual([{ lotId: 'b', quantity: 80 }]);
  });
  it('impute le manque au dernier lot utilisé', () => {
    expect(allocateFefo(lots, 200, '2027-02-01')).toEqual([
      { lotId: 'a', quantity: 50 },
      { lotId: 'b', quantity: 150 },
    ]);
  });
  it('sans lot, consommation sans lot', () => {
    expect(allocateFefo([], 30, '2027-02-01')).toEqual([{ lotId: null, quantity: 30 }]);
  });
});

describe('stockLevel', () => {
  it('classe le niveau', () => {
    expect(stockLevel(100, 20, 50)).toBe('ok');
    expect(stockLevel(100, 60, 50)).toBe('low');
    expect(stockLevel(100, 120, 50)).toBe('short');
  });
});
