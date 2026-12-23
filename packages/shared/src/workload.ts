/**
 * Gantt des semis et charge de travail par jour (cahier des charges, M3).
 *
 * La charge compte le travail qui reste à faire : étapes des plateaux, soin
 * quotidien des plateaux semés et conditionnement des commandes. Une étape en
 * retard pèse sur aujourd'hui. Livraisons et administration ne sont pas comptées.
 */
import { z } from 'zod';
import { addDays, parseIsoDate } from './planning';
import { type SowingDates, plannedDate, type Step, STEPS } from './production';

/** Une journée de travail : 100 % = 8 h par personne. */
export const HOURS_PER_DAY = 8;

const minutes = z.number().min(0).max(240);
export const workloadSettingsSchema = z.object({
  /** Personnes présentes un jour ordinaire (0,5 = un mi-temps). */
  people: z.number().min(0.1).max(100),
  // Minutes par plateau, pour chaque étape.
  cold: minutes,
  soak: minutes,
  sow: minutes,
  light: minutes,
  /** Coupe et lavage du plateau, sans le conditionnement. */
  harvest: minutes,
  /** Arrosage et contrôle : minutes par plateau semé et par jour. */
  care: minutes,
  /** Conditionnement : minutes par boîte, et par kg pour le vrac. */
  box: minutes,
  bulkKg: minutes,
});
export type WorkloadSettings = z.infer<typeof workloadSettingsSchema>;
export type WorkloadKey = keyof WorkloadSettings;
export const WORKLOAD_KEYS = Object.keys(workloadSettingsSchema.shape) as WorkloadKey[];

/**
 * Estimations de départ, jamais mesurées à la ferme : à remplacer.
 * - Culture : 6 min par plateau au total dans le business plan ; la répartition
 *   entre les étapes est une hypothèse.
 * - Boîtes : 25 par heure et par personne (500 boîtes en 4 h à 5, à confirmer).
 * - Vrac : 0,17 h par kg (business plan).
 */
export const DEFAULT_WORKLOAD: WorkloadSettings = {
  people: 1,
  cold: 0.25,
  soak: 0.5,
  sow: 2,
  light: 0.5,
  harvest: 2,
  care: 0.1,
  box: 2.4,
  bulkKg: 10.2,
};

/** Seules les valeurs changées par la ferme sont gardées ; les autres restent des estimations. */
export function workloadOverrides(s: WorkloadSettings): Partial<WorkloadSettings> {
  return Object.fromEntries(WORKLOAD_KEYS.filter((k) => s[k] !== DEFAULT_WORKLOAD[k]).map((k) => [k, s[k]]));
}

export function workloadSettings(overrides: Partial<WorkloadSettings>): { settings: WorkloadSettings; estimated: WorkloadKey[] } {
  return {
    settings: { ...DEFAULT_WORKLOAD, ...overrides },
    estimated: WORKLOAD_KEYS.filter((k) => k !== 'people' && overrides[k] === undefined),
  };
}

export interface WorkSowing extends SowingDates {
  /** Plateaux ni récoltés ni perdus. */
  trays: number;
  /** Plateaux qui n'ont pas encore franchi chaque étape. */
  pending: Record<Step, number>;
}

/** Commandes à conditionner un jour donné. */
export interface PackingDay {
  date: string;
  boxes: number;
  bulkKg: number;
}

export const WORK_TASKS = [...STEPS, 'care', 'packing'] as const;
export type WorkTask = (typeof WORK_TASKS)[number];

export interface DayLoad {
  date: string;
  /** Minutes par tâche. */
  tasks: Record<WorkTask, number>;
  minutes: number;
  /** Part des minutes d'aujourd'hui dues à des étapes en retard. */
  lateMinutes: number;
  /** 100 = toutes les personnes occupées 8 h. */
  percent: number;
  overloaded: boolean;
}

export function datesFrom(from: string, days: number): string[] {
  return Array.from({ length: days }, (_, i) => addDays(from, i));
}

/** Charge de chaque jour demandé. Les jours passés n'ont plus de travail : il est reporté sur aujourd'hui. */
export function dailyLoad(dates: string[], today: string, sowings: WorkSowing[], packing: PackingDay[], s: WorkloadSettings): DayLoad[] {
  const byDate = new Map<string, DayLoad>(
    dates.map((date) => [
      date,
      { date, tasks: Object.fromEntries(WORK_TASKS.map((t) => [t, 0])) as Record<WorkTask, number>, minutes: 0, lateMinutes: 0, percent: 0, overloaded: false },
    ]),
  );
  for (const w of sowings) {
    for (const step of STEPS) {
      const planned = plannedDate(w, step);
      if (!planned || !w.pending[step]) continue;
      const late = planned < today;
      const day = byDate.get(late ? today : planned);
      if (!day) continue;
      const m = w.pending[step] * s[step];
      day.tasks[step] += m;
      if (late) day.lateMinutes += m;
    }
    // Entre le semis et la récolte ; ces deux jours-là ont déjà leur propre tâche.
    for (const day of byDate.values()) {
      if (day.date >= today && day.date > w.sowDate && day.date < w.harvestDate) day.tasks.care += w.trays * s.care;
    }
  }
  for (const p of packing) {
    const day = byDate.get(p.date < today ? today : p.date);
    if (day) day.tasks.packing += p.boxes * s.box + p.bulkKg * s.bulkKg;
  }
  const capacity = s.people * HOURS_PER_DAY * 60;
  for (const day of byDate.values()) {
    day.minutes = WORK_TASKS.reduce((a, t) => a + day.tasks[t], 0);
    const ratio = (day.minutes / capacity) * 100;
    day.percent = Math.round(ratio);
    day.overloaded = ratio > 100 + 1e-9;
  }
  return [...byDate.values()];
}

export const GANTT_PHASES = ['cold', 'soak', 'dark', 'light', 'harvest', 'late'] as const;
export type GanttPhase = (typeof GANTT_PHASES)[number];

export interface GanttSegment {
  phase: GanttPhase;
  /** Premier jour affiché, en colonnes depuis `from`. */
  start: number;
  days: number;
  /** Vrai si l'étape a commencé avant la période affichée. */
  clipped: boolean;
}

const dayDiff = (a: string, b: string) => Math.round((parseIsoDate(b).getTime() - parseIsoDate(a).getTime()) / 86_400_000);

/**
 * Étapes d'un semis dans la période affichée. Chaque étape va de sa date à la
 * veille de la suivante ; la récolte dure un jour. Une récolte passée mais pas
 * faite se prolonge jusqu'à aujourd'hui (« late »).
 */
export function ganttSegments(d: SowingDates, from: string, days: number, today: string): GanttSegment[] {
  const afterHarvest = addDays(d.harvestDate, 1);
  const bounds: Array<[GanttPhase, string | null, string]> = [
    ['cold', d.coldDate, d.soakDate ?? d.sowDate],
    ['soak', d.soakDate, d.sowDate],
    ['dark', d.sowDate, d.lightDate],
    ['light', d.lightDate, d.harvestDate],
    ['harvest', d.harvestDate, afterHarvest],
    ['late', d.harvestDate < today ? afterHarvest : null, addDays(today, 1)],
  ];
  return bounds.flatMap(([phase, begin, end]) => {
    if (!begin) return [];
    const a = dayDiff(from, begin);
    const start = Math.max(0, a);
    const stop = Math.min(days, dayDiff(from, end));
    return stop > start ? [{ phase, start, days: stop - start, clipped: a < 0 }] : [];
  });
}
