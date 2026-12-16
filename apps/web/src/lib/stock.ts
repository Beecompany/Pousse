import type { StockKind, StockLevel, StockUnit } from '@pousse/shared';
import { useQuery } from '@tanstack/react-query';
import { api } from './api';

export interface StockItem {
  id: string;
  kind: StockKind;
  name: string;
  unit: StockUnit;
  varietyId: string | null;
  perTray: number;
  alertThreshold: number;
  unitCost: number | null;
  active: boolean;
  balance: number;
  usable: number;
  expiredQuantity: number;
  plannedConsumption: number;
  level: StockLevel;
}

export interface SeedLot {
  id: string;
  varietyId: string;
  variety: string;
  supplier: string;
  lotCode: string;
  receivedOn: string;
  expiresOn: string | null;
  germinationPercent: number | null;
  costPerKg: number | null;
  balance: number;
}

export const useStock = () =>
  useQuery({ queryKey: ['stock'], queryFn: () => api<{ forecastDays: number; plannedTrays: number; items: StockItem[] }>('/stock') });

export const useSeedLots = () => useQuery({ queryKey: ['seed-lots'], queryFn: () => api<SeedLot[]>('/stock/seed-lots') });

/** Arrondi d'affichage : 3 décimales au plus, séparateur suisse. */
export const qty = (n: number) => n.toLocaleString('fr-CH', { maximumFractionDigits: 3 });
