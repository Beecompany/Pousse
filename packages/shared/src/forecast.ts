/**
 * Prévisions de ventes (décision Q19) : par variété et par jour de livraison,
 * moyenne pondérée des mêmes jours de semaine des semaines passées (les plus
 * récentes pèsent plus), corrigée de la tendance des 4 dernières semaines.
 * Fonctions pures ; l'historique vient des livraisons effectives.
 */
import { addDays } from './planning';

export interface DailySales {
  /** Date de livraison AAAA-MM-JJ. */
  date: string;
  varietyId: string;
  grams: number;
}

export interface ForecastOptions {
  /** Nombre de semaines d'historique prises en compte (8 par défaut). */
  weeks?: number;
  /** Bornes de la correction de tendance (0,8 à 1,25 par défaut). */
  minTrend?: number;
  maxTrend?: number;
}

const round = (n: number) => Math.round(n);

/** Rapport des ventes des 4 dernières semaines sur les 4 précédentes, borné ; 1 si trop peu d'historique. */
export function trendFactor(daily: Map<string, number>, lastDay: string, min = 0.8, max = 1.25): number {
  let recent = 0;
  let before = 0;
  for (let i = 0; i < 56; i++) {
    const g = daily.get(addDays(lastDay, -i)) ?? 0;
    if (i < 28) recent += g;
    else before += g;
  }
  if (recent <= 0 || before <= 0) return 1;
  return Math.min(max, Math.max(min, recent / before));
}

/**
 * Prévision en grammes par (date, variété) pour les dates demandées.
 * `lastDay` = dernier jour d'historique connu (en général hier). Une variété
 * n'est prévue qu'à partir de sa première vente : les semaines antérieures ne
 * comptent pas comme des zéros.
 */
export function forecastDemand(history: DailySales[], lastDay: string, dates: string[], opts: ForecastOptions = {}): Map<string, Map<string, number>> {
  const weeks = opts.weeks ?? 8;
  const byVariety = new Map<string, Map<string, number>>();
  const firstSale = new Map<string, string>();
  for (const h of history) {
    if (h.date > lastDay || h.grams <= 0) continue;
    const m = byVariety.get(h.varietyId) ?? new Map<string, number>();
    m.set(h.date, (m.get(h.date) ?? 0) + h.grams);
    byVariety.set(h.varietyId, m);
    const f = firstSale.get(h.varietyId);
    if (!f || h.date < f) firstSale.set(h.varietyId, h.date);
  }

  const out = new Map<string, Map<string, number>>();
  for (const [varietyId, daily] of byVariety) {
    const trend = trendFactor(daily, lastDay, opts.minTrend, opts.maxTrend);
    const first = firstSale.get(varietyId)!;
    for (const date of dates) {
      // Même jour de semaine, en remontant depuis la dernière occurrence connue.
      let d = date;
      while (d > lastDay) d = addDays(d, -7);
      let sum = 0;
      let weight = 0;
      for (let k = 0; k < weeks && d >= first; k++, d = addDays(d, -7)) {
        const w = weeks - k;
        sum += (daily.get(d) ?? 0) * w;
        weight += w;
      }
      if (!weight) continue;
      const g = round((sum / weight) * trend);
      if (g <= 0) continue;
      const day = out.get(date) ?? new Map<string, number>();
      day.set(varietyId, g);
      out.set(date, day);
    }
  }
  return out;
}

/** Part de la prévision non encore couverte par les commandes (jamais négative). */
export function uncoveredDemand(forecast: number, ordered: number): number {
  return Math.max(0, round(forecast - ordered));
}
