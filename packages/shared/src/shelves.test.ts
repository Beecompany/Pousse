import { describe, expect, it } from 'vitest';
import { compareLevels, isLevelCode, levelCode, levelName, levelOccupancy } from './shelves';
import { trayCode } from './production';

describe('codes de niveau', () => {
  it('se distinguent des codes plateau', () => {
    const c = levelCode();
    expect(c).toMatch(/^N-[2-9A-HJ-NP-Z]{7}$/);
    expect(isLevelCode(c)).toBe(true);
    expect(isLevelCode(c.toLowerCase())).toBe(true);
    expect(isLevelCode(trayCode())).toBe(false);
    expect(isLevelCode('N-0000000')).toBe(false);
  });
  it('nom lisible', () => {
    expect(levelName({ room: 'CF2', rack: 'E1', level: 3 })).toBe('CF2 · E1 · niveau 3');
  });
});

describe('levelOccupancy', () => {
  it('compte, places libres et prochaine récolte', () => {
    const o = levelOccupancy([{ harvestDate: '2027-03-12' }, { harvestDate: '2027-03-10' }], 4);
    expect(o).toEqual({ count: 2, free: 2, over: false, nextHarvest: '2027-03-10', lastHarvest: '2027-03-12' });
  });
  it('signale un niveau trop plein', () => {
    const o = levelOccupancy(Array.from({ length: 5 }, () => ({ harvestDate: '2027-03-10' })), 4);
    expect(o.over).toBe(true);
    expect(o.free).toBe(0);
  });
  it('niveau vide', () => {
    expect(levelOccupancy([], 4)).toEqual({ count: 0, free: 4, over: false, nextHarvest: null, lastHarvest: null });
  });
});

describe('compareLevels', () => {
  it('trie par chambre, étagère (numérique) puis niveau', () => {
    const l = [
      { room: 'CF3', rack: 'E1', level: 1 },
      { room: 'CF2', rack: 'E10', level: 1 },
      { room: 'CF2', rack: 'E2', level: 2 },
      { room: 'CF2', rack: 'E2', level: 1 },
    ].sort(compareLevels);
    expect(l.map(levelName)).toEqual(['CF2 · E2 · niveau 1', 'CF2 · E2 · niveau 2', 'CF2 · E10 · niveau 1', 'CF3 · E1 · niveau 1']);
  });
});
