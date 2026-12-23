import { describe, expect, it } from 'vitest';
import { DEFAULT_WORKLOAD, dailyLoad, datesFrom, ganttSegments, type WorkSowing, workloadOverrides, workloadSettings } from './workload';

const dates = { coldDate: '2027-02-26', soakDate: '2027-03-01', sowDate: '2027-03-02', lightDate: '2027-03-05', harvestDate: '2027-03-10' };
const sowing = (over: Partial<WorkSowing> = {}): WorkSowing => ({ ...dates, trays: 60, pending: { cold: 60, soak: 60, sow: 60, light: 60, harvest: 60 }, ...over });
const s = { ...DEFAULT_WORKLOAD, people: 1, cold: 1, soak: 1, sow: 4, light: 1, harvest: 2, care: 0.5, box: 2.4, bulkKg: 10 };
const load = (sowings: WorkSowing[], today = '2027-02-26', settings = s, packing: Parameters<typeof dailyLoad>[3] = []) =>
  Object.fromEntries(dailyLoad(datesFrom('2027-02-26', 14), today, sowings, packing, settings).map((d) => [d.date, d]));

describe('dailyLoad', () => {
  it('répartit les étapes sur leurs jours, et le soin entre semis et récolte', () => {
    const d = load([sowing()]);
    expect(d['2027-02-26']!.tasks.cold).toBe(60);
    expect(d['2027-02-27']!.minutes).toBe(0);
    expect(d['2027-03-02']!.tasks).toMatchObject({ sow: 240, care: 0 });
    expect(d['2027-03-02']!).toMatchObject({ minutes: 240, percent: 50, overloaded: false });
    expect(d['2027-03-05']!.tasks).toMatchObject({ light: 60, care: 30 });
    expect(d['2027-03-10']!.tasks).toMatchObject({ harvest: 120, care: 0 });
  });

  it('100 % = 8 h par personne ; au-delà, le jour est surchargé', () => {
    expect(load([sowing(), sowing()])['2027-03-02']!).toMatchObject({ minutes: 480, percent: 100, overloaded: false });
    expect(load([sowing(), sowing(), sowing()])['2027-03-02']!).toMatchObject({ percent: 150, overloaded: true });
    expect(load([sowing(), sowing(), sowing()], undefined, { ...s, people: 2 })['2027-03-02']!).toMatchObject({ percent: 75, overloaded: false });
  });

  it('reporte les étapes en retard sur aujourd’hui et oublie celles déjà faites', () => {
    const d = load([sowing({ pending: { cold: 0, soak: 0, sow: 60, light: 60, harvest: 60 } })], '2027-03-04');
    expect(d['2027-03-02']!.minutes).toBe(0);
    expect(d['2027-03-04']!).toMatchObject({ lateMinutes: 240, minutes: 270 });
  });

  it('compte le conditionnement : 100 boîtes à 25 par heure = 4 h', () => {
    const d = load([], undefined, s, [{ date: '2027-03-01', boxes: 100, bulkKg: 6 }, { date: '2027-02-25', boxes: 10, bulkKg: 0 }]);
    expect(d['2027-03-01']!.minutes).toBeCloseTo(300);
    expect(d['2027-02-26']!.minutes).toBeCloseTo(24);
  });
});

describe('ganttSegments', () => {
  it('enchaîne les étapes sans trou', () => {
    expect(ganttSegments(dates, '2027-02-26', 14, '2027-02-26')).toEqual([
      { phase: 'cold', start: 0, days: 3, clipped: false },
      { phase: 'soak', start: 3, days: 1, clipped: false },
      { phase: 'dark', start: 4, days: 3, clipped: false },
      { phase: 'light', start: 7, days: 5, clipped: false },
      { phase: 'harvest', start: 12, days: 1, clipped: false },
    ]);
  });
  it('coupe aux bords de la période', () => {
    expect(ganttSegments(dates, '2027-03-04', 3, '2027-03-04')).toEqual([
      { phase: 'dark', start: 0, days: 1, clipped: true },
      { phase: 'light', start: 1, days: 2, clipped: false },
    ]);
  });
  it('prolonge jusqu’à aujourd’hui une récolte qui n’est pas faite', () => {
    expect(ganttSegments(dates, '2027-03-12', 7, '2027-03-12')).toEqual([{ phase: 'late', start: 0, days: 1, clipped: true }]);
  });
  it('sans froid ni trempage, commence au semis', () => {
    expect(ganttSegments({ ...dates, coldDate: null, soakDate: null }, '2027-02-26', 14, '2027-02-26')[0]).toMatchObject({ phase: 'dark', start: 4 });
  });
});

describe('réglages', () => {
  it('signale comme estimées les seules valeurs non changées', () => {
    const o = workloadOverrides({ ...DEFAULT_WORKLOAD, people: 1.2, sow: 3 });
    expect(o).toEqual({ people: 1.2, sow: 3 });
    const r = workloadSettings(o);
    expect(r.settings).toMatchObject({ people: 1.2, sow: 3, harvest: 2 });
    expect(r.estimated).not.toContain('sow');
    expect(r.estimated).toContain('box');
  });
});
