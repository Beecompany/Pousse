/** Facturation (M9, M10) : références de paiement, TVA, totaux, relances. */
import { addDays } from './planning';
import { round05, round2 } from './sales';

// ---------------------------------------------------------------------------
// Références de paiement suisses
// ---------------------------------------------------------------------------

const MOD10_TABLE = [0, 9, 4, 6, 8, 2, 7, 1, 3, 5];

/** Chiffre de contrôle modulo 10 récursif (référence QR, ex-BVR). */
export function mod10Recursive(digits: string): number {
  let carry = 0;
  for (const c of digits) carry = MOD10_TABLE[(carry + Number(c)) % 10]!;
  return (10 - carry) % 10;
}

/** Référence QR de 27 chiffres à partir d'un identifiant numérique (26 chiffres max). */
export function qrReference(base: string): string {
  if (!/^\d{1,26}$/.test(base)) throw new Error('Base de référence QR invalide');
  const b = base.padStart(26, '0');
  return b + mod10Recursive(b);
}

/** Groupes de 5 depuis la droite, comme imprimé sur le récépissé. */
export function formatQrReference(ref: string): string {
  const head = ref.length % 5;
  const parts = head ? [ref.slice(0, head)] : [];
  for (let i = head; i < ref.length; i += 5) parts.push(ref.slice(i, i + 5));
  return parts.join(' ');
}

/** IBAN QR : identifiant d'institut (positions 5 à 9) entre 30000 et 31999. */
export function isQrIban(iban: string): boolean {
  const i = iban.replace(/\s/g, '').toUpperCase();
  if (!/^(CH|LI)\d{19}$/.test(i)) return false;
  const iid = Number(i.slice(4, 9));
  return iid >= 30000 && iid <= 31999;
}

const toDigits = (s: string) =>
  s
    .toUpperCase()
    .split('')
    .map((c) => (/[A-Z]/.test(c) ? String(c.charCodeAt(0) - 55) : c))
    .join('');

const mod97 = (digits: string) => {
  let r = 0;
  for (const c of digits) r = (r * 10 + Number(c)) % 97;
  return r;
};

/** Référence créancier ISO 11649 (« RF… »), pour un IBAN ordinaire. */
export function creditorReference(ref: string): string {
  const r = ref.replace(/\s/g, '').toUpperCase();
  if (!/^[A-Z0-9]{1,21}$/.test(r)) throw new Error('Référence créancier invalide');
  const check = 98 - mod97(toDigits(`${r}RF00`));
  return `RF${String(check).padStart(2, '0')}${r}`;
}

export function isValidCreditorReference(ref: string): boolean {
  const r = ref.replace(/\s/g, '').toUpperCase();
  return /^RF\d{2}[A-Z0-9]{1,21}$/.test(r) && mod97(toDigits(r.slice(4) + r.slice(0, 4))) === 1;
}

/** Validation IBAN (mod 97). */
export function isValidIban(iban: string): boolean {
  const i = iban.replace(/\s/g, '').toUpperCase();
  return /^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(i) && mod97(toDigits(i.slice(4) + i.slice(0, 4))) === 1;
}

/** Référence de paiement d'une facture selon le type d'IBAN. */
export function paymentReference(iban: string, invoiceNumber: string): string {
  const digits = invoiceNumber.replace(/\D/g, '');
  return isQrIban(iban) ? qrReference(digits) : creditorReference(digits);
}

// ---------------------------------------------------------------------------
// TVA et totaux
// ---------------------------------------------------------------------------

export interface TaxedLine {
  lineTotal: number;
  vatRate: number;
}

export interface VatRow {
  rate: number;
  base: number;
  vat: number;
}

export interface InvoiceTotals {
  vat: VatRow[];
  totalExclVat: number;
  totalVat: number;
  /** Ajustement d'arrondi (5 centimes en CHF). */
  rounding: number;
  totalInclVat: number;
}

/**
 * Totaux d'une facture : TVA calculée par taux sur le total des lignes (et non
 * ligne à ligne), arrondi final au 5 centimes en CHF. Les prix sont hors taxe.
 * vatRegistered = false : producteur non assujetti, pas de TVA facturée.
 */
export function invoiceTotals(lines: TaxedLine[], currency: 'CHF' | 'EUR', vatRegistered = true): InvoiceTotals {
  const byRate = new Map<number, number>();
  for (const l of lines) byRate.set(vatRegistered ? l.vatRate : 0, (byRate.get(vatRegistered ? l.vatRate : 0) ?? 0) + l.lineTotal);
  const vat = [...byRate.entries()]
    .sort(([a], [b]) => a - b)
    .map(([rate, base]) => ({ rate, base: round2(base), vat: round2((base * rate) / 100) }));
  const totalExclVat = round2(vat.reduce((s, r) => s + r.base, 0));
  const totalVat = round2(vat.reduce((s, r) => s + r.vat, 0));
  const raw = round2(totalExclVat + totalVat);
  const totalInclVat = currency === 'CHF' ? round05(raw) : raw;
  return { vat, totalExclVat, totalVat, rounding: round2(totalInclVat - raw), totalInclVat };
}

export const dueDate = (issueDate: string, termsDays: number) => addDays(issueDate, termsDays);

// ---------------------------------------------------------------------------
// Relances (3 niveaux)
// ---------------------------------------------------------------------------

export const MAX_REMINDER_LEVEL = 3;

export interface ReminderState {
  dueDate: string;
  reminderLevel: number;
  lastReminderOn: string | null;
  balance: number;
}

/**
 * Niveau de relance à envoyer aujourd'hui, ou null : facture échue et impayée,
 * 1re relance après le délai de grâce, puis tous les « interval » jours.
 */
export function reminderDue(s: ReminderState, today: string, graceDays = 5, intervalDays = 14): number | null {
  if (s.balance <= 0.004 || s.reminderLevel >= MAX_REMINDER_LEVEL) return null;
  const next = s.lastReminderOn ? addDays(s.lastReminderOn, intervalDays) : addDays(s.dueDate, graceDays);
  return today >= next ? s.reminderLevel + 1 : null;
}
