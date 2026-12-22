/** Ventes : prix, heure limite de commande, récurrents, demande (M6, M7, M3). */
import { addDays, parseIsoDate } from './planning';

export const PRODUCT_UNITS = ['box', 'bulk_kg', 'live_tray', 'piece'] as const;
export type ProductUnit = (typeof PRODUCT_UNITS)[number];

/** Grammes nets par unité vendue. Le vrac se vend au kg, quel que soit le poids net saisi. */
export const gramsPerUnit = (unit: ProductUnit, netGrams: number) => (unit === 'bulk_kg' ? 1000 : netGrams);

export const BILLING_FREQUENCIES = ['per_delivery', 'monthly'] as const;
export type BillingFrequency = (typeof BILLING_FREQUENCIES)[number];

export const ORDER_STATUSES = ['draft', 'confirmed', 'prepared', 'delivered', 'invoiced', 'cancelled'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const ORDER_SOURCES = ['internal', 'portal', 'recurring'] as const;
export type OrderSource = (typeof ORDER_SOURCES)[number];

export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
/** Arrondi suisse au 5 centimes, pour les totaux de factures en CHF. */
export const round05 = (n: number) => Math.round((n + Number.EPSILON) * 20) / 20;

// ---------------------------------------------------------------------------
// Prix (décision Q8) : grille par type de client + remises volume + prix négociés
// ---------------------------------------------------------------------------

export interface NegotiatedPrice {
  productId: string;
  unitPrice: number;
  validFrom: string | null;
  validTo: string | null;
}

export interface VolumeDiscount {
  /** null : toutes les références de la grille. */
  productId: string | null;
  minQuantity: number;
  percent: number;
}

export interface PriceInput {
  productId: string;
  quantity: number;
  date: string;
  listPrice: number | null;
  negotiated: NegotiatedPrice[];
  discounts: VolumeDiscount[];
}

export interface ResolvedPrice {
  unitPrice: number;
  discountPercent: number;
  source: 'negotiated' | 'list';
}

const validOn = (p: { validFrom: string | null; validTo: string | null }, date: string) =>
  (!p.validFrom || p.validFrom <= date) && (!p.validTo || p.validTo >= date);

/**
 * Prix d'une ligne. Un prix négocié valide à la date l'emporte (sans remise
 * volume, il est déjà négocié). Sinon prix de la grille du client, avec la
 * meilleure remise volume atteinte par la quantité. Null si aucun prix.
 */
export function resolvePrice(i: PriceInput): ResolvedPrice | null {
  const negotiated = i.negotiated
    .filter((n) => n.productId === i.productId && validOn(n, i.date))
    // Le plus récent l'emporte en cas de chevauchement.
    .sort((a, b) => (b.validFrom ?? '').localeCompare(a.validFrom ?? ''))[0];
  if (negotiated) return { unitPrice: negotiated.unitPrice, discountPercent: 0, source: 'negotiated' };
  if (i.listPrice === null) return null;
  const discount = i.discounts
    .filter((d) => (d.productId === null || d.productId === i.productId) && i.quantity >= d.minQuantity)
    .reduce((best, d) => Math.max(best, d.percent), 0);
  return { unitPrice: i.listPrice, discountPercent: discount, source: 'list' };
}

export function lineTotal(quantity: number, unitPrice: number, discountPercent: number): number {
  return round2(quantity * unitPrice * (1 - discountPercent / 100));
}

// ---------------------------------------------------------------------------
// Heure limite de commande (portail)
// ---------------------------------------------------------------------------

export interface CutoffRule {
  /** Jours avant la livraison. */
  daysBefore: number;
  /** Heure locale (0-23) ce jour-là. */
  hour: number;
}

/** Moment limite (heure locale « AAAA-MM-JJTHH:00 ») pour modifier une commande. */
export function cutoffFor(deliveryDate: string, rule: CutoffRule): string {
  return `${addDays(deliveryDate, -rule.daysBefore)}T${String(rule.hour).padStart(2, '0')}:00`;
}

/** Une commande est encore modifiable si l'heure locale actuelle est avant la limite. */
export function isBeforeCutoff(deliveryDate: string, rule: CutoffRule, nowLocal: string): boolean {
  return nowLocal < cutoffFor(deliveryDate, rule);
}

// ---------------------------------------------------------------------------
// Commandes récurrentes hebdomadaires
// ---------------------------------------------------------------------------

/** Jour ISO de la semaine : 1 = lundi … 7 = dimanche. */
export function isoWeekday(isoDate: string): number {
  const d = parseIsoDate(isoDate).getUTCDay();
  return d === 0 ? 7 : d;
}

export interface RecurringRule {
  weekday: number;
  startDate: string;
  endDate: string | null;
  paused: boolean;
  skipDates: string[];
}

/** Dates de livraison d'un récurrent entre from et to (inclus). */
export function recurringDates(r: RecurringRule, from: string, to: string): string[] {
  if (r.paused) return [];
  const out: string[] = [];
  let d = from > r.startDate ? from : r.startDate;
  const end = r.endDate && r.endDate < to ? r.endDate : to;
  while (d <= end && isoWeekday(d) !== r.weekday) d = addDays(d, 1);
  for (; d <= end; d = addDays(d, 7)) if (!r.skipDates.includes(d)) out.push(d);
  return out;
}

// ---------------------------------------------------------------------------
// Demande en grammes par variété (alimente la planification)
// ---------------------------------------------------------------------------

export interface DemandLine {
  deliveryDate: string;
  quantity: number;
  /** Grammes nets par unité vendue. */
  netGrams: number;
  components: Array<{ varietyId: string; sharePercent: number }>;
}

/** Somme des grammes par (date de récolte, variété). */
export function demandByVariety(lines: DemandLine[], harvestLeadDays: number): Map<string, Map<string, number>> {
  const out = new Map<string, Map<string, number>>();
  for (const l of lines) {
    const harvest = addDays(l.deliveryDate, -harvestLeadDays);
    const byVariety = out.get(harvest) ?? new Map<string, number>();
    for (const c of l.components) {
      const g = l.quantity * l.netGrams * (c.sharePercent / 100);
      byVariety.set(c.varietyId, (byVariety.get(c.varietyId) ?? 0) + g);
    }
    out.set(harvest, byVariety);
  }
  return out;
}
