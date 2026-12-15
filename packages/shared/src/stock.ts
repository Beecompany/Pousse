/** Stocks de consommables (cahier des charges, M5). */

export const STOCK_KINDS = ['seed', 'substrate', 'packaging', 'label', 'other'] as const;
export type StockKind = (typeof STOCK_KINDS)[number];

export const STOCK_UNITS = ['g', 'kg', 'l', 'pce'] as const;
export type StockUnit = (typeof STOCK_UNITS)[number];

export const MOVEMENT_REASONS = ['receipt', 'consumption', 'inventory', 'loss'] as const;
export type MovementReason = (typeof MOVEMENT_REASONS)[number];

export interface LotBalance {
  id: string;
  receivedOn: string;
  expiresOn: string | null;
  balance: number;
}

export interface Allocation {
  lotId: string | null;
  quantity: number;
}

/**
 * Répartit une consommation de semences entre les lots, premier périmé
 * premier sorti (puis premier reçu). Les lots périmés ou vides sont sautés.
 * S'il ne reste pas assez, le manque est imputé au lot préféré (ou à aucun
 * lot s'il n'y en a pas) : le stock passe en négatif, ce qui signale un écart
 * d'inventaire plutôt que de bloquer le semis déjà fait.
 */
export function allocateFefo(lots: LotBalance[], quantity: number, today: string, preferredLotId?: string | null): Allocation[] {
  if (quantity <= 0) return [];
  if (preferredLotId) {
    const lot = lots.find((l) => l.id === preferredLotId);
    if (lot) return [{ lotId: lot.id, quantity }];
  }
  const usable = lots
    .filter((l) => l.balance > 0 && (!l.expiresOn || l.expiresOn >= today))
    .sort((a, b) => (a.expiresOn ?? '9999').localeCompare(b.expiresOn ?? '9999') || a.receivedOn.localeCompare(b.receivedOn));
  const out: Allocation[] = [];
  let rest = quantity;
  for (const l of usable) {
    if (rest <= 0) break;
    const take = Math.min(l.balance, rest);
    out.push({ lotId: l.id, quantity: take });
    rest -= take;
  }
  if (rest > 1e-9) {
    const last = out.at(-1);
    if (last) last.quantity += rest;
    else out.push({ lotId: lots.at(-1)?.id ?? null, quantity: rest });
  }
  return out;
}

export type StockLevel = 'ok' | 'low' | 'short';

/**
 * Niveau d'alerte d'un article : « short » si le stock ne couvre pas la
 * consommation prévue, « low » s'il passe sous le seuil après cette
 * consommation, sinon « ok ».
 */
export function stockLevel(balance: number, plannedConsumption: number, threshold: number): StockLevel {
  const after = balance - plannedConsumption;
  if (after < 0) return 'short';
  if (after < threshold) return 'low';
  return 'ok';
}
