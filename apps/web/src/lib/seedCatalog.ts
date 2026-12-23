import type { cultivationFromSheet, CultivationField, Range, SeedEstimate, SeedLabReport, SeedPack } from '@pousse/shared';
import { useQuery } from '@tanstack/react-query';
import { api } from './api';

export interface SeedCatalogEntry {
  id: string;
  supplier: string;
  name: string;
  supplierName: string;
  botanicalName: string | null;
  reference: string | null;
  priority: boolean;
  sheetUrl: string | null;
  sheetNote: string | null;
  /** Absente quand le fournisseur ne montre pas la micropousse. */
  photoVersion: string | null;
  coldDays: Range | null;
  soakHours: Range | null;
  darkDays: Range | null;
  totalDays: Range | null;
  estimate: SeedEstimate | null;
  currency: string;
  packs: SeedPack[];
  labReports: SeedLabReport[];
  varietyId: string | null;
  proposal: ReturnType<typeof cultivationFromSheet>;
}

export interface CreateVarietiesResult {
  created: Array<{ id: string; name: string; seedCostPerTray: number | null }>;
  incomplete: Array<{ id: string; name: string; missing: CultivationField[] }>;
  conflicts: Array<{ id: string; name: string }>;
}

export const useSeedCatalog = () => useQuery({ queryKey: ['seed-catalog'], queryFn: () => api<SeedCatalogEntry[]>('/seed-catalog') });
