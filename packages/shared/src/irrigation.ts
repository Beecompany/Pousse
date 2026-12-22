/**
 * Arrosage automatique par niveau d'étagère (note « Pilotage arrosage bacs
 * 10x20 », décisions du 17 et 22.12.2026) : un bac étanche par niveau, rempli
 * par une électrovanne jusqu'au trop-plein, vidé par un orifice. Pousse calcule
 * quand arroser chaque niveau ; la carte ESP32 exécute seule, même hors ligne.
 */
import { addDays } from './planning';

export const IRRIGATION_RESULTS = ['ok', 'no_water', 'no_drain', 'leak', 'aborted'] as const;
export type IrrigationResult = (typeof IRRIGATION_RESULTS)[number];

/** Profil d'arrosage d'une variété (profils fixes, pesée plus tard : décision du 22.12). */
export interface WateringProfile {
  /** Arrosages par jour en lumière (0 = jamais). */
  waterPerDay: number;
  /** Minutes d'eau maintenue au trop-plein : c'est la « dose ». */
  waterHoldMinutes: number;
  /** Heures sans arrosage avant la récolte, pour des feuilles sèches. */
  waterStopHours: number;
}

export const DEFAULT_WATERING: WateringProfile = { waterPerDay: 1, waterHoldMinutes: 5, waterStopHours: 12 };

/** Heure de récolte prise par défaut pour couper l'eau à temps. */
export const HARVEST_HOUR = 8;

/** Heures locales des arrosages selon leur nombre par jour (fenêtre de travail 7 h – 19 h). */
export function wateringHours(perDay: number): number[] {
  switch (Math.max(0, Math.min(4, Math.round(perDay)))) {
    case 0:
      return [];
    case 1:
      return [8];
    case 2:
      return [8, 16];
    case 3:
      return [8, 13, 18];
    default:
      return [7, 11, 15, 19];
  }
}

/** Instant UTC (ISO) d'une heure locale à Zurich, heure d'été comprise. */
export function zurichToUtc(isoDate: string, hour: number, minute = 0, timeZone = 'Europe/Zurich'): string {
  const guess = Date.UTC(+isoDate.slice(0, 4), +isoDate.slice(5, 7) - 1, +isoDate.slice(8, 10), hour, minute);
  const offsetAt = (t: number) => {
    const p = Object.fromEntries(
      new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
        .formatToParts(new Date(t))
        .map((x) => [x.type, x.value]),
    );
    return Date.UTC(+p.year!, +p.month! - 1, +p.day!, +p.hour!, +p.minute!) - t;
  };
  // Deux passes suffisent, y compris autour des changements d'heure.
  let t = guess - offsetAt(guess);
  t = guess - offsetAt(t);
  return new Date(t).toISOString();
}

export interface LevelTrayForWatering extends WateringProfile {
  /** Seuls les plateaux en lumière déclenchent l'arrosage (nurserie à la main). */
  status: string;
  harvestDate: string;
}

export interface Watering {
  /** Début prévu, ISO UTC. */
  at: string;
  holdSeconds: number;
}

/**
 * Arrosages d'un niveau sur les jours donnés : le besoin le plus fort des
 * plateaux en lumière, coupé avant la première récolte du niveau.
 */
export function levelWaterings(trays: LevelTrayForWatering[], days: string[], now: string): Watering[] {
  const lit = trays.filter((t) => t.status === 'light');
  if (lit.length === 0) return [];
  const perDay = Math.max(...lit.map((t) => t.waterPerDay));
  const hold = Math.max(...lit.map((t) => t.waterHoldMinutes));
  const stopAt = Math.min(...lit.map((t) => Date.parse(zurichToUtc(t.harvestDate, HARVEST_HOUR)) - t.waterStopHours * 3_600_000));
  const out: Watering[] = [];
  for (const day of days) {
    for (const h of wateringHours(perDay)) {
      const at = zurichToUtc(day, h);
      const t = Date.parse(at);
      if (t <= Date.parse(now) || t > stopAt) continue;
      out.push({ at, holdSeconds: hold * 60 });
    }
  }
  return out;
}

/** Les jours (locaux) couverts par un programme de `hours` heures à partir de `today`. */
export function programDays(today: string, hours = 48): string[] {
  return Array.from({ length: Math.ceil(hours / 24) + 1 }, (_, i) => addDays(today, i));
}

/** Empreinte stable d'un programme : la carte ne le recharge que s'il change. */
export function programVersion(payload: unknown): string {
  const s = JSON.stringify(payload);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

/** SMS d'une anomalie d'arrosage (160 caractères au plus). */
export function irrigationSms(farm: string, what: string, result: IrrigationResult | 'offline'): string {
  const text: Record<IrrigationResult | 'offline', string> = {
    ok: `OK ${what} : arrosage normal`,
    no_water: `ALERTE ${what} : l'eau n'est pas montée (pression, vanne ou filtre)`,
    no_drain: `ALERTE ${what} : le bac ne se vide pas (orifice bouché)`,
    leak: `ALERTE ${what} : fuite détectée, eau coupée`,
    aborted: `ALERTE ${what} : arrosage interrompu`,
    offline: `ALERTE ${what} : carte d'arrosage muette depuis 30 min`,
  };
  return `${farm} – ${text[result]}`.slice(0, 160);
}
