/**
 * Hygiène et autocontrôle (décision Q17) : listes de contrôle périodiques et
 * capteurs de température/humidité avec alertes.
 */
import { isoWeekday } from './sales';

export const CHECK_FREQUENCIES = ['daily', 'weekly', 'monthly'] as const;
export type CheckFrequency = (typeof CHECK_FREQUENCIES)[number];

export const SENSOR_KINDS = ['temperature', 'humidity'] as const;
export type SensorKind = (typeof SENSOR_KINDS)[number];

/** Une liste est due ce jour-là : chaque jour, le lundi, ou le 1er du mois. */
export function isChecklistDue(frequency: CheckFrequency, date: string): boolean {
  if (frequency === 'daily') return true;
  if (frequency === 'weekly') return isoWeekday(date) === 1;
  return date.endsWith('-01');
}

/** Début de la période d'une liste (pour savoir si elle a été faite). */
export function periodStart(frequency: CheckFrequency, date: string): string {
  if (frequency === 'daily') return date;
  if (frequency === 'monthly') return `${date.slice(0, 8)}01`;
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - (isoWeekday(date) - 1));
  return d.toISOString().slice(0, 10);
}

export type SensorState = 'ok' | 'alert' | 'offline';

export interface SensorStatus {
  state: SensorState;
  /** Début de la mesure hors plage en cours (ISO), ou null. */
  outSince: string | null;
}

export interface SensorLimits {
  min: number | null;
  max: number | null;
  /** Minutes hors plage avant l'alerte (porte ouverte, dégivrage). */
  delayMinutes: number;
}

export type SensorEvent = { type: 'alert'; direction: 'high' | 'low' } | { type: 'recovered' } | null;

export function outOfRange(value: number, l: SensorLimits): 'high' | 'low' | null {
  if (l.max !== null && value > l.max) return 'high';
  if (l.min !== null && value < l.min) return 'low';
  return null;
}

/**
 * État suivant d'un capteur après une mesure. L'alerte part quand la mesure
 * reste hors plage au moins `delayMinutes` ; le retour à la normale aussi
 * est signalé (et un capteur « hors ligne » qui revient repasse à ok).
 */
export function nextSensorStatus(s: SensorStatus, value: number, at: string, l: SensorLimits): { status: SensorStatus; event: SensorEvent } {
  const dir = outOfRange(value, l);
  if (!dir) {
    const event: SensorEvent = s.state === 'alert' ? { type: 'recovered' } : null;
    return { status: { state: 'ok', outSince: null }, event: s.state === 'offline' ? { type: 'recovered' } : event };
  }
  const since = s.outSince ?? at;
  const minutes = (Date.parse(at) - Date.parse(since)) / 60_000;
  if (s.state !== 'alert' && minutes >= l.delayMinutes) {
    return { status: { state: 'alert', outSince: since }, event: { type: 'alert', direction: dir } };
  }
  return { status: { state: s.state === 'offline' ? 'ok' : s.state, outSince: since }, event: null };
}

/** Capteur muet depuis plus de `minutes` (pile, Wi-Fi, panne de courant). */
export const isSilent = (lastAt: string | null, now: string, minutes = 30) =>
  lastAt !== null && (Date.parse(now) - Date.parse(lastAt)) / 60_000 > minutes;

/** Texte de l'alerte SMS (160 caractères au plus). */
export function alertSms(farm: string, sensor: string, kind: SensorKind, event: Exclude<SensorEvent, null> | { type: 'offline' }, value?: number): string {
  const unit = kind === 'temperature' ? '°C' : '%';
  const v = value === undefined ? '' : ` ${value.toFixed(1)}${unit}`;
  const text =
    event.type === 'alert'
      ? `ALERTE ${sensor} : ${event.direction === 'high' ? 'trop haut' : 'trop bas'}${v}`
      : event.type === 'recovered'
        ? `OK ${sensor} : retour à la normale${v}`
        : `ALERTE ${sensor} : plus de mesure depuis 30 min`;
  return `${farm} – ${text}`.slice(0, 160);
}
