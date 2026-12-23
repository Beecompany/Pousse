import {
  cultivationFromSheet,
  type CultivationField,
  defaultPack,
  type Range,
  round2,
  seedCostPerTray,
  type SeedCatalogVarietiesInput,
  type SeedEstimate,
  type SeedLabReport,
  type SeedPack,
} from '@pousse/shared';
import { eq, inArray, sql } from 'drizzle-orm';
import golinucci from '../data/golinucci-2026.json';
import type { Tx } from '../db/client';
import { seedCatalog, stockItems, varieties } from '../db/schema';
import { HttpError } from './errors';
import { ensureSeedItem } from './stock';

interface SupplierFile {
  supplier: string;
  currency: string;
  priceYear: number;
  retrievedOn: string;
  entries: Array<{
    nameFr: string;
    code: string;
    supplierName: string;
    botanicalName: string | null;
    reference: string | null;
    priority: boolean;
    sheetUrl: string | null;
    photoUrl: string | null;
    sheetNote: string | null;
    coldDays: Range | null;
    soakHours: Range | null;
    darkDays: Range | null;
    totalDays: Range | null;
    packs: SeedPack[];
    estimate: SeedEstimate | null;
    labReports: SeedLabReport[];
  }>;
}

/**
 * Charge ou met à jour le catalogue Golinucci. Dans les variétés déjà créées,
 * seules changent l'obscurité et la lumière encore estimées que la fiche précise
 * désormais ; une valeur saisie à la main est toujours gardée.
 */
export async function importGolinucci(tx: Tx): Promise<{ imported: number; corrected: string[] }> {
  const file = golinucci as SupplierFile;
  const rows = file.entries.map(({ nameFr, photoUrl: _photoUrl, ...e }) => ({
    ...e,
    name: nameFr,
    supplier: file.supplier,
    currency: file.currency,
    priceYear: file.priceYear,
    retrievedOn: file.retrievedOn,
  }));
  const updated = Object.fromEntries(
    (
      [
        'name', 'code', 'botanicalName', 'reference', 'priority', 'sheetUrl', 'sheetNote', 'coldDays', 'soakHours',
        'darkDays', 'totalDays', 'estimate', 'currency', 'priceYear', 'packs', 'labReports', 'retrievedOn',
      ] as const
    ).map((k) => [k, sql.raw(`excluded."${seedCatalog[k].name}"`)]),
  );
  await tx
    .insert(seedCatalog)
    .values(rows)
    .onConflictDoUpdate({ target: [seedCatalog.tenantId, seedCatalog.supplier, seedCatalog.supplierName], set: updated });
  return { imported: rows.length, corrected: await applySheetDurations(tx) };
}

/** Renvoie le nom des variétés dont les durées ont changé. */
async function applySheetDurations(tx: Tx): Promise<string[]> {
  const linked = await tx.select({ v: varieties, entry: seedCatalog }).from(varieties).innerJoin(seedCatalog, eq(seedCatalog.id, varieties.seedCatalogId));
  const corrected: string[] = [];
  for (const { v, entry } of linked) {
    const { values, estimated } = cultivationFromSheet(entry);
    const { blackoutDays, lightDays } = values;
    const fields = ['blackoutDays', 'lightDays'] as const;
    // Les deux vont ensemble : n'en changer qu'une décalerait la récolte.
    if (blackoutDays === null || lightDays === null || v.weightDays > 0) continue;
    if (!fields.every((f) => v.estimatedFields.includes(f) && !estimated.includes(f))) continue;
    await tx
      .update(varieties)
      .set({ blackoutDays, lightDays, estimatedFields: v.estimatedFields.filter((f) => f !== 'blackoutDays' && f !== 'lightDays') })
      .where(eq(varieties.id, v.id));
    if (v.blackoutDays !== blackoutDays || v.lightDays !== lightDays) corrected.push(v.name);
  }
  return corrected;
}

/**
 * Crée des variétés depuis le catalogue, avec le prix des semences converti.
 * Une fiche incomplète n'est pas créée : les champs à saisir sont renvoyés.
 */
export async function createVarietiesFromCatalog(tx: Tx, input: SeedCatalogVarietiesInput, tenantCurrency: string) {
  const ids = [...new Set(input.entries.map((e) => e.id))];
  if (ids.length !== input.entries.length) throw new HttpError(400, 'duplicate_entry');
  const rows = await tx.select().from(seedCatalog).where(inArray(seedCatalog.id, ids));
  if (rows.length !== ids.length) throw new HttpError(404, 'catalog_entry_not_found');
  const taken = await tx.select({ name: varieties.name, code: varieties.code, seedCatalogId: varieties.seedCatalogId }).from(varieties);
  const names = new Set(taken.map((v) => v.name.toLowerCase()));
  const codes = new Set(taken.map((v) => v.code));
  const linked = new Set(taken.map((v) => v.seedCatalogId));

  const created: Array<{ id: string; name: string; seedCostPerTray: number | null }> = [];
  const incomplete: Array<{ id: string; name: string; missing: CultivationField[] }> = [];
  const conflicts: Array<{ id: string; name: string }> = [];
  for (const { id, values: given } of input.entries) {
    const entry = rows.find((r) => r.id === id)!;
    if (linked.has(id) || names.has(entry.name.toLowerCase()) || codes.has(entry.code)) {
      conflicts.push({ id, name: entry.name });
      continue;
    }
    const sheet = cultivationFromSheet(entry);
    const v = { ...sheet.values, ...given };
    const { seedGramsPerTray, coldDays, soakHours, blackoutDays, lightDays, expectedYieldGramsPerTray, shelfLifeDays } = v;
    if (
      seedGramsPerTray === null || soakHours === null || blackoutDays === null || lightDays === null ||
      expectedYieldGramsPerTray === null || shelfLifeDays === null
    ) {
      incomplete.push({ id, name: entry.name, missing: sheet.missing.filter((f) => v[f] === null) });
      continue;
    }
    const [row] = await tx
      .insert(varieties)
      .values({
        name: entry.name,
        code: entry.code,
        seedGramsPerTray,
        coldDays: coldDays ?? 0,
        soakHours,
        blackoutDays,
        lightDays,
        expectedYieldGramsPerTray,
        shelfLifeDays,
        seedCatalogId: id,
        estimatedFields: sheet.estimated.filter((f) => given[f] === undefined),
      })
      .returning({ id: varieties.id, name: varieties.name });
    const pack = defaultPack(entry.packs);
    const rate = entry.currency === tenantCurrency ? 1 : input.exchangeRate;
    if (pack) {
      const itemId = await ensureSeedItem(tx, row!);
      await tx.update(stockItems).set({ unitCost: seedCostPerTray(1, pack, rate) }).where(eq(stockItems.id, itemId));
    }
    created.push({ ...row!, seedCostPerTray: pack ? round2(seedCostPerTray(seedGramsPerTray, pack, rate)) : null });
  }
  return { created, incomplete, conflicts };
}
