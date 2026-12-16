/**
 * Coût de revient et marges (décision Q20). Calculs purs sur une période :
 * le coût de production d'une variété (semences, consommables par plateau,
 * main-d'œuvre, frais fixes répartis au plateau semé) est porté par les
 * plateaux récoltés ; les plateaux perdus renchérissent donc les autres.
 */
import { round2 } from './sales';

export interface VarietyProduction {
  varietyId: string;
  traysSown: number;
  traysHarvested: number;
  gramsHarvested: number;
  /** CHF de semences consommées au semis. */
  seedCost: number;
  /** CHF des consommables déduits par plateau (substrat…). */
  consumableCost: number;
}

export interface CostSettings {
  labourHourlyRate: number;
  labourMinutesPerTray: number;
  /** Frais fixes de la période (loyer, énergie…), répartis au plateau semé. */
  overhead: number;
}

export interface VarietyCost {
  varietyId: string;
  seedCost: number;
  consumableCost: number;
  labourCost: number;
  overheadCost: number;
  totalCost: number;
  costPerHarvestedTray: number | null;
  costPerGram: number | null;
  lossRate: number | null;
}

export function productionCosts(rows: VarietyProduction[], s: CostSettings): VarietyCost[] {
  const totalSown = rows.reduce((a, r) => a + r.traysSown, 0);
  return rows.map((r) => {
    const labourCost = (r.traysSown * s.labourMinutesPerTray * s.labourHourlyRate) / 60;
    const overheadCost = totalSown ? (s.overhead * r.traysSown) / totalSown : 0;
    const totalCost = r.seedCost + r.consumableCost + labourCost + overheadCost;
    return {
      varietyId: r.varietyId,
      seedCost: round2(r.seedCost),
      consumableCost: round2(r.consumableCost),
      labourCost: round2(labourCost),
      overheadCost: round2(overheadCost),
      totalCost: round2(totalCost),
      costPerHarvestedTray: r.traysHarvested ? round2(totalCost / r.traysHarvested) : null,
      costPerGram: r.gramsHarvested ? totalCost / r.gramsHarvested : null,
      lossRate: r.traysSown ? Math.round(Math.max(0, 1 - r.traysHarvested / r.traysSown) * 1000) / 1000 : null,
    };
  });
}

export interface SoldLine {
  customerId: string;
  /** Chiffre d'affaires HT de la ligne (quantité livrée). */
  revenue: number;
  grams: number;
  components: Array<{ varietyId: string; sharePercent: number }>;
}

export interface Margin {
  key: string;
  revenue: number;
  grams: number;
  cost: number;
  margin: number;
  marginRate: number | null;
}

/**
 * Marges par variété et par client : le chiffre d'affaires d'un mélange est
 * réparti selon la part de chaque variété ; le coût = grammes vendus × coût
 * au gramme de la variété + emballages répartis au gramme vendu.
 */
export function margins(lines: SoldLine[], costs: VarietyCost[], packagingCost = 0) {
  const perGram = new Map(costs.map((c) => [c.varietyId, c.costPerGram ?? 0]));
  const totalGrams = lines.reduce((a, l) => a + l.grams, 0);
  const packPerGram = totalGrams ? packagingCost / totalGrams : 0;
  const byVariety = new Map<string, Margin>();
  const byCustomer = new Map<string, Margin>();
  const add = (m: Map<string, Margin>, key: string, revenue: number, grams: number, cost: number) => {
    const x = m.get(key) ?? { key, revenue: 0, grams: 0, cost: 0, margin: 0, marginRate: null };
    x.revenue += revenue;
    x.grams += grams;
    x.cost += cost;
    m.set(key, x);
  };
  for (const l of lines) {
    for (const c of l.components) {
      const share = c.sharePercent / 100;
      const g = l.grams * share;
      const cost = g * ((perGram.get(c.varietyId) ?? 0) + packPerGram);
      add(byVariety, c.varietyId, l.revenue * share, g, cost);
      add(byCustomer, l.customerId, l.revenue * share, g, cost);
    }
  }
  const done = (m: Map<string, Margin>) =>
    [...m.values()]
      .map((x) => ({
        ...x,
        revenue: round2(x.revenue),
        grams: Math.round(x.grams),
        cost: round2(x.cost),
        margin: round2(x.revenue - x.cost),
        marginRate: x.revenue ? Math.round(((x.revenue - x.cost) / x.revenue) * 1000) / 10 : null,
      }))
      .sort((a, b) => b.revenue - a.revenue);
  return { byVariety: done(byVariety), byCustomer: done(byCustomer) };
}

/** Mois (AAAA-MM) entre deux dates incluses. */
export function monthsBetween(from: string, to: string): string[] {
  const out: string[] = [];
  let [y, m] = from.slice(0, 7).split('-').map(Number) as [number, number];
  const end = to.slice(0, 7);
  for (;;) {
    const key = `${y}-${String(m).padStart(2, '0')}`;
    if (key > end) break;
    out.push(key);
    m++;
    if (m > 12) {
      m = 1;
      y++;
    }
  }
  return out;
}

/** Dernier jour d'un mois AAAA-MM. */
export function monthEnd(month: string): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}
