/**
 * Rétro-planning de production (cahier des charges, M3).
 *
 * À partir d'une date de récolte et d'une demande en grammes, calcule les dates
 * de mise au froid, de trempage, de semis, de mise en lumière et le nombre de plateaux à semer.
 * Les dates sont des chaînes ISO « AAAA-MM-JJ » (jour civil, sans fuseau).
 */

export interface GrowthParams {
  /** Jours au réfrigérateur avant le trempage (ou le semis) ; 0 si inutile. */
  coldDays: number;
  soakHours: number;
  blackoutDays: number;
  weightDays: number;
  lightDays: number;
  /** Rendement moyen réel (ou attendu) en grammes par plateau. */
  yieldGramsPerTray: number;
  /** Réserve de sécurité, en % de la demande. */
  reservePercent: number;
}

export interface TrayPlan {
  harvestDate: string;
  /** Mise en lumière. */
  lightDate: string;
  /** Semis (début de l'obscurité, poids compris). */
  sowDate: string;
  /** Début du trempage ; null si la variété ne se trempe pas. */
  soakDate: string | null;
  /** Mise au froid des graines ; null si la variété n'en a pas besoin. */
  coldDate: string | null;
  demandGrams: number;
  /** Demande majorée de la réserve. */
  targetGrams: number;
  trays: number;
  /** Production attendue au-delà de la demande (réserve + arrondi). */
  expectedSurplusGrams: number;
}

export function addDays(isoDate: string, days: number): string {
  const d = parseIsoDate(isoDate);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function parseIsoDate(isoDate: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) throw new Error(`Date invalide : ${isoDate}`);
  const d = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== isoDate) {
    throw new Error(`Date invalide : ${isoDate}`);
  }
  return d;
}

/** Nombre de plateaux nécessaires pour couvrir la demande majorée de la réserve. */
export function traysNeeded(demandGrams: number, yieldGramsPerTray: number, reservePercent: number): number {
  if (demandGrams < 0) throw new Error('La demande ne peut pas être négative');
  if (yieldGramsPerTray <= 0) throw new Error('Le rendement doit être positif');
  if (demandGrams === 0) return 0;
  const target = demandGrams * (1 + reservePercent / 100);
  // Tolérance pour les imprécisions binaires (ex. 1000 × 1,1 = 1100,0000000000002).
  return Math.ceil(target / yieldGramsPerTray - 1e-9);
}

type Durations = Pick<GrowthParams, 'coldDays' | 'soakHours' | 'blackoutDays' | 'weightDays' | 'lightDays'>;

/** Jours entre la première étape (froid, trempage ou semis) et la récolte. */
export function cycleDays(p: Durations): number {
  const soakDays = p.soakHours > 0 ? Math.ceil(p.soakHours / 24) : 0;
  return p.coldDays + soakDays + p.blackoutDays + p.weightDays + p.lightDays;
}

/**
 * Jusqu'où regarder les récoltes d'une variété pour proposer ses semis : trois
 * semaines, ou son cycle plus une semaine s'il est plus long, pour que la
 * première étape soit toujours proposée avant d'être en retard.
 */
export function planningHorizonDays(p: Durations): number {
  return Math.max(21, cycleDays(p) + 7);
}

/**
 * Date de récolte obtenue si la première étape (froid, trempage ou semis)
 * commence le jour donné. Inverse de `planHarvest`.
 */
export function harvestDateFromStart(startDate: string, p: Durations): string {
  return addDays(startDate, cycleDays(p));
}

/** Date de la première chose à faire : mise au froid, sinon trempage, sinon semis. */
export function firstStepDate(d: { coldDate: string | null; soakDate: string | null; sowDate: string }): string {
  return d.coldDate ?? d.soakDate ?? d.sowDate;
}

export function planHarvest(harvestDate: string, demandGrams: number, p: GrowthParams): TrayPlan {
  const lightDate = addDays(harvestDate, -p.lightDays);
  const sowDate = addDays(lightDate, -(p.blackoutDays + p.weightDays));
  const soakDate = p.soakHours > 0 ? addDays(sowDate, -Math.ceil(p.soakHours / 24)) : null;
  const coldDate = p.coldDays > 0 ? addDays(soakDate ?? sowDate, -p.coldDays) : null;
  const trays = traysNeeded(demandGrams, p.yieldGramsPerTray, p.reservePercent);
  const targetGrams = demandGrams * (1 + p.reservePercent / 100);
  return {
    harvestDate,
    lightDate,
    sowDate,
    soakDate,
    coldDate,
    demandGrams,
    targetGrams,
    trays,
    expectedSurplusGrams: trays * p.yieldGramsPerTray - demandGrams,
  };
}
