import { describe, expect, it } from 'vitest';
import { irrigationSms, levelWaterings, programDays, programVersion, wateringHours, zurichToUtc } from './irrigation';

const tray = (o: Partial<Parameters<typeof levelWaterings>[0][number]> = {}) => ({
  status: 'light',
  harvestDate: '2027-03-12',
  waterPerDay: 1,
  waterHoldMinutes: 5,
  waterStopHours: 12,
  ...o,
});

describe('zurichToUtc', () => {
  it('hiver UTC+1, été UTC+2, et jours de changement d’heure', () => {
    expect(zurichToUtc('2027-01-15', 8)).toBe('2027-01-15T07:00:00.000Z');
    expect(zurichToUtc('2027-07-15', 8)).toBe('2027-07-15T06:00:00.000Z');
    expect(zurichToUtc('2027-03-28', 8)).toBe('2027-03-28T06:00:00.000Z');
    expect(zurichToUtc('2027-10-31', 8)).toBe('2027-10-31T07:00:00.000Z');
  });
});

describe('wateringHours', () => {
  it('répartit les arrosages dans la journée', () => {
    expect(wateringHours(0)).toEqual([]);
    expect(wateringHours(1)).toEqual([8]);
    expect(wateringHours(2)).toEqual([8, 16]);
    expect(wateringHours(9)).toEqual([7, 11, 15, 19]);
  });
});

describe('levelWaterings', () => {
  const days = ['2027-03-10', '2027-03-11'];
  const now = '2027-03-10T00:00:00Z';

  it('niveau vide ou seulement en nurserie : pas d’arrosage', () => {
    expect(levelWaterings([], days, now)).toEqual([]);
    expect(levelWaterings([tray({ status: 'sown' })], days, now)).toEqual([]);
  });

  it('prend le besoin le plus fort du niveau', () => {
    const w = levelWaterings([tray(), tray({ waterPerDay: 2, waterHoldMinutes: 8 })], days, now);
    expect(w.map((x) => x.at)).toEqual(['2027-03-10T07:00:00.000Z', '2027-03-10T15:00:00.000Z', '2027-03-11T07:00:00.000Z', '2027-03-11T15:00:00.000Z']);
    expect(w.every((x) => x.holdSeconds === 480)).toBe(true);
  });

  it('coupe avant la première récolte du niveau', () => {
    // Récolte le 11 à 8 h, arrêt 24 h avant : plus rien après le 10 à 8 h.
    const w = levelWaterings([tray({ harvestDate: '2027-03-11', waterStopHours: 24, waterPerDay: 2 }), tray({ harvestDate: '2027-03-20' })], days, now);
    expect(w.map((x) => x.at)).toEqual(['2027-03-10T07:00:00.000Z']);
  });

  it('ignore les arrosages déjà passés', () => {
    expect(levelWaterings([tray({ waterPerDay: 2 })], ['2027-03-10'], '2027-03-10T12:00:00Z').map((x) => x.at)).toEqual(['2027-03-10T15:00:00.000Z']);
  });
});

describe('outils', () => {
  it('jours du programme', () => {
    expect(programDays('2027-03-10')).toEqual(['2027-03-10', '2027-03-11', '2027-03-12']);
  });
  it('version stable', () => {
    expect(programVersion({ a: 1 })).toBe(programVersion({ a: 1 }));
    expect(programVersion({ a: 1 })).not.toBe(programVersion({ a: 2 }));
  });
  it('SMS court', () => {
    expect(irrigationSms('Ferme', 'CF2 · E1 · niveau 3', 'no_water')).toMatch(/^Ferme – ALERTE CF2 · E1 · niveau 3 : l'eau/);
    expect(irrigationSms('F'.repeat(200), 'x', 'leak').length).toBe(160);
  });
});
