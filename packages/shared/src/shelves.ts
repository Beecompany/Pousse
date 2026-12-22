/**
 * Emplacement des plateaux : chaque niveau d'étagère porte une étiquette QR.
 * À la mise en lumière (ou pour un déplacement), on scanne le niveau, puis
 * les plateaux qu'on y pose. Sert à l'arrosage par niveau et à retrouver un plateau.
 */

const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

/** Code QR d'un niveau d'étagère, ex. « N-7K3QX2M » (les plateaux commencent par « P- »). */
export function levelCode(random: () => number = Math.random): string {
  let s = '';
  for (let i = 0; i < 7; i++) s += ALPHABET[Math.floor(random() * ALPHABET.length)];
  return `N-${s}`;
}

/** Le code scanné est-il celui d'un niveau (et non d'un plateau) ? */
export function isLevelCode(code: string): boolean {
  return /^N-[2-9A-HJ-NP-Z]{7}$/.test(code.trim().toUpperCase());
}

/** Nom lisible d'un niveau : « CF2 · E1 · niveau 3 ». */
export function levelName(l: { room: string; rack: string; level: number }): string {
  return `${l.room} · ${l.rack} · niveau ${l.level}`;
}

/** Plateaux en place sur un niveau : ni récoltés ni perdus. */
export const PLACED_STATUSES = ['soaked', 'sown', 'light'] as const;

export interface LevelTray {
  harvestDate: string;
}

/**
 * Occupation d'un niveau : nombre de plateaux, places libres, dépassement,
 * et première date de récolte (utile pour couper l'arrosage avant la récolte).
 */
export function levelOccupancy(trays: LevelTray[], capacity: number) {
  const count = trays.length;
  const dates = trays.map((t) => t.harvestDate).sort();
  return {
    count,
    free: Math.max(0, capacity - count),
    over: count > capacity,
    nextHarvest: dates[0] ?? null,
    lastHarvest: dates[dates.length - 1] ?? null,
  };
}

/** Ordre d'affichage : chambre, étagère, niveau (1 en bas). */
export function compareLevels(a: { room: string; rack: string; level: number }, b: { room: string; rack: string; level: number }) {
  return (
    a.room.localeCompare(b.room, 'fr', { numeric: true }) ||
    a.rack.localeCompare(b.rack, 'fr', { numeric: true }) ||
    a.level - b.level
  );
}
