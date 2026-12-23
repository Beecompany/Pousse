/**
 * Catalogue de semences d'un fournisseur : conditionnements, prix au kg et coût
 * des semences par plateau. Calculs purs ; les prix restent dans la monnaie du
 * fournisseur et ne sont convertis qu'avec un taux de change explicite.
 */

export interface SeedPack {
  /** Poids du conditionnement en grammes. */
  grams: number;
  /** Prix total du conditionnement, dans la monnaie du fournisseur. */
  price: number;
}

/** Analyse de laboratoire publiée par le fournisseur, valable pour un lot. */
export interface SeedLabReport {
  url: string;
  batch: string;
  date: string;
  salmonella: string;
  listeria: string;
  stec: string;
  /** « aucun », « non testé » ou la liste des résidus quantifiés (mg/kg). */
  residues: string | string[];
}

export function packPricePerKg(pack: SeedPack): number {
  if (pack.grams <= 0) throw new Error('Le conditionnement doit avoir un poids positif');
  return (pack.price / pack.grams) * 1000;
}

/** Conditionnement de référence : le plus petit d'au moins 1 kg, sinon le plus grand. */
export function defaultPack(packs: SeedPack[]): SeedPack | null {
  const sorted = [...packs].sort((a, b) => a.grams - b.grams);
  return sorted.find((p) => p.grams >= 1000) ?? sorted.at(-1) ?? null;
}

/**
 * Coût des semences d'un plateau. `exchangeRate` = unités de la monnaie du
 * producteur pour une unité de celle du fournisseur (1 si identiques).
 */
export function seedCostPerTray(seedGramsPerTray: number, pack: SeedPack, exchangeRate: number): number {
  if (exchangeRate <= 0) throw new Error('Le taux de change doit être positif');
  return (seedGramsPerTray / 1000) * packPricePerKg(pack) * exchangeRate;
}

export interface Range {
  min: number;
  max: number;
}

/** Valeurs issues d'autres sources que la fiche du fournisseur. */
export interface SeedEstimate {
  seedGramsPerTray: number | null;
  yieldGramsPerTray: number | null;
  darkDays: number | null;
  source: string;
}

/** Fiche de culture telle que publiée ; null = non précisé par le fournisseur. */
export interface CultivationSheet {
  coldDays: Range | null;
  soakHours: Range | null;
  darkDays: Range | null;
  /** Durée totale du semis à la récolte. */
  totalDays: Range | null;
  estimate: SeedEstimate | null;
}

export const CULTIVATION_FIELDS = [
  'seedGramsPerTray',
  'coldDays',
  'soakHours',
  'blackoutDays',
  'lightDays',
  'expectedYieldGramsPerTray',
  'shelfLifeDays',
] as const;
export type CultivationField = (typeof CULTIVATION_FIELDS)[number];
export type CultivationValues = Record<CultivationField, number | null>;

/** Milieu de la fourchette, arrondi au jour (ou à l'heure) supérieur : mieux vaut semer un peu tôt. */
export function planningValue(r: Range): number {
  return Math.ceil((r.min + r.max) / 2);
}

/** Conservation par défaut de Pousse, faute d'indication du fournisseur. */
export const DEFAULT_SHELF_LIFE_DAYS = 7;

/**
 * Paramètres de culture proposés depuis une fiche. `estimated` liste les champs
 * qui ne viennent pas du fournisseur, `missing` ceux que rien ne renseigne.
 */
export function cultivationFromSheet(s: CultivationSheet): {
  values: CultivationValues;
  estimated: CultivationField[];
  missing: CultivationField[];
} {
  const estimated: CultivationField[] = ['shelfLifeDays'];
  const pick = (field: CultivationField, value: number | null | undefined) => {
    if (value === null || value === undefined) return null;
    estimated.push(field);
    return value;
  };
  const dark = s.darkDays ? planningValue(s.darkDays) : pick('blackoutDays', s.estimate?.darkDays);
  const total = s.totalDays ? planningValue(s.totalDays) : null;
  const light = total !== null && dark !== null ? Math.max(0, total - dark) : null;
  // La durée totale vient de la fiche, mais son partage dépend de l'obscurité estimée.
  if (light !== null && !s.darkDays) estimated.push('lightDays');
  const values: CultivationValues = {
    seedGramsPerTray: pick('seedGramsPerTray', s.estimate?.seedGramsPerTray),
    // Froid non mentionné : inutile.
    coldDays: s.coldDays ? planningValue(s.coldDays) : 0,
    // Trempage non mentionné : aucun, à confirmer.
    soakHours: s.soakHours ? planningValue(s.soakHours) : pick('soakHours', 0),
    blackoutDays: dark,
    lightDays: light,
    expectedYieldGramsPerTray: pick('expectedYieldGramsPerTray', s.estimate?.yieldGramsPerTray),
    shelfLifeDays: DEFAULT_SHELF_LIFE_DAYS,
  };
  return { values, estimated, missing: CULTIVATION_FIELDS.filter((f) => values[f] === null) };
}
