/**
 * Étapes de vie d'un plateau (cahier des charges, M3 et M4).
 * Un plateau suit : prévu → au froid → trempé → semé → en lumière → récolté, ou perdu.
 * Le froid et le trempage sont sautés pour les variétés qui n'en ont pas besoin.
 * Un froid prévu mais non enregistré ne bloque pas la suite ; un trempage oublié, si.
 */

export const TRAY_STATUSES = ['planned', 'chilled', 'soaked', 'sown', 'light', 'harvested', 'lost'] as const;
export type TrayStatus = (typeof TRAY_STATUSES)[number];

/** Actions réalisées sur un plateau, dans l'ordre. */
export const STEPS = ['cold', 'soak', 'sow', 'light', 'harvest'] as const;
export type Step = (typeof STEPS)[number];

export const LOSS_CAUSES = ['mold', 'poor_germination', 'damage', 'pests', 'overgrown', 'other'] as const;
export type LossCause = (typeof LOSS_CAUSES)[number];

const STATUS_AFTER: Record<Step, TrayStatus> = {
  cold: 'chilled',
  soak: 'soaked',
  sow: 'sown',
  light: 'light',
  harvest: 'harvested',
};

/** Statuts depuis lesquels chaque étape est permise. */
const ALLOWED_FROM: Record<Step, readonly TrayStatus[]> = {
  cold: ['planned'],
  soak: ['planned', 'chilled'],
  sow: ['planned', 'chilled', 'soaked'], // sans 'soaked' : variété sans trempage
  light: ['sown'],
  harvest: ['light'],
};

export function statusAfter(step: Step): TrayStatus {
  return STATUS_AFTER[step];
}

export type StepCheck = { ok: true; next: TrayStatus } | { ok: false; reason: 'already_done' | 'too_early' | 'closed' | 'needs_soak' };

/** Vérifie qu'une étape peut être enregistrée sur un plateau. */
export function checkStep(current: TrayStatus, step: Step, needsSoak: boolean): StepCheck {
  if (current === 'harvested' || current === 'lost') return { ok: false, reason: 'closed' };
  if (step === 'sow' && (current === 'planned' || current === 'chilled') && needsSoak) return { ok: false, reason: 'needs_soak' };
  if (ALLOWED_FROM[step].includes(current)) return { ok: true, next: STATUS_AFTER[step] };
  const order = TRAY_STATUSES.indexOf(current);
  return order >= TRAY_STATUSES.indexOf(STATUS_AFTER[step]) ? { ok: false, reason: 'already_done' } : { ok: false, reason: 'too_early' };
}

/** Date prévue de chaque étape d'un semis. */
export interface SowingDates {
  coldDate: string | null;
  soakDate: string | null;
  sowDate: string;
  lightDate: string;
  harvestDate: string;
}

export function plannedDate(dates: SowingDates, step: Step): string | null {
  switch (step) {
    case 'cold':
      return dates.coldDate;
    case 'soak':
      return dates.soakDate;
    case 'sow':
      return dates.sowDate;
    case 'light':
      return dates.lightDate;
    case 'harvest':
      return dates.harvestDate;
  }
}

/** Code court imprimé sur l'étiquette, sans caractères ambigus (0/O, 1/I). */
const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
export function trayCode(random: () => number = Math.random): string {
  let s = '';
  for (let i = 0; i < 7; i++) s += ALPHABET[Math.floor(random() * ALPHABET.length)];
  return `P-${s}`;
}

/** Lot de récolte du jour (décision Q6) : variété + date, ex. « RAD-270310 ». */
export function harvestLotCode(varietyCode: string, isoDate: string): string {
  const [y, m, d] = isoDate.split('-');
  return `${varietyCode.toUpperCase()}-${y!.slice(2)}${m}${d}`;
}

/** Date de récolte contenue dans un lot (« RAD-270310 » → « 2027-03-10 »), sinon null. */
export function harvestLotDate(lot: string): string | null {
  const m = lot.match(/-(\d{2})(\d{2})(\d{2})$/);
  return m ? `20${m[1]}-${m[2]}-${m[3]}` : null;
}

/** Étape qui a mené à ce statut (null pour un plateau prévu ou perdu). */
export function stepOfStatus(status: TrayStatus): Step | null {
  return STEPS.find((s) => STATUS_AFTER[s] === status) ?? null;
}

/** Le plateau n'a pas encore franchi cette étape (et n'est ni récolté ni perdu). */
export function isPendingFor(current: TrayStatus, step: Step): boolean {
  if (current === 'harvested' || current === 'lost') return false;
  return TRAY_STATUSES.indexOf(current) < TRAY_STATUSES.indexOf(STATUS_AFTER[step]);
}
