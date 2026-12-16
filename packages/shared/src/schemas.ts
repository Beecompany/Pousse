import { z } from 'zod';
import { LOSS_CAUSES, STEPS } from './production';
import { STOCK_KINDS, STOCK_UNITS } from './stock';

export const loginSchema = z.object({
  email: z.email(),
  password: z.string().min(8),
});
export type LoginInput = z.infer<typeof loginSchema>;

/** Paramètres de culture d'une variété (M2). Durées en heures (trempage) ou en jours. */
export const varietyInputSchema = z.object({
  name: z.string().trim().min(1).max(120),
  /** Code court imprimé dans le n° de lot de récolte (ex. RAD). */
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{2,6}$/),
  seedGramsPerTray: z.number().positive(),
  soakHours: z.number().int().min(0).max(72),
  blackoutDays: z.number().int().min(0).max(30),
  weightDays: z.number().int().min(0).max(30),
  lightDays: z.number().int().min(0).max(60),
  expectedYieldGramsPerTray: z.number().positive(),
  shelfLifeDays: z.number().int().min(1).max(60),
  reservePercent: z.number().min(0).max(100),
  active: z.boolean().default(true),
});
export type VarietyInput = z.infer<typeof varietyInputSchema>;
export type Variety = VarietyInput & { id: string };

/** Création d'un semis : un ou plusieurs plateaux d'une variété pour une date de récolte. */
export const sowingInputSchema = z.object({
  varietyId: z.uuid(),
  harvestDate: z.iso.date(),
  trayCount: z.number().int().min(1).max(500),
  seedLotId: z.uuid().nullable().default(null),
  note: z.string().max(500).optional(),
});
export type SowingInput = z.infer<typeof sowingInputSchema>;

export const seedLotInputSchema = z.object({
  varietyId: z.uuid(),
  supplier: z.string().trim().min(1).max(120),
  lotCode: z.string().trim().min(1).max(60),
  receivedOn: z.iso.date(),
  expiresOn: z.iso.date().nullable().default(null),
  germinationPercent: z.number().min(0).max(100).nullable().default(null),
  /** Quantité reçue en grammes (crée l'entrée en stock). */
  quantityGrams: z.number().positive().max(10_000_000),
});
export type SeedLotInput = z.infer<typeof seedLotInputSchema>;

/** Scan d'un plateau à une étape (douchette ou caméra). */
export const scanInputSchema = z.object({
  code: z.string().trim().toUpperCase().min(3).max(20),
  step: z.enum(STEPS),
  /** Poids récolté en grammes (étape récolte). */
  weightGrams: z.number().positive().max(10_000).optional(),
  /** Heure réelle du scan, si enregistré hors ligne puis envoyé plus tard. */
  scannedAt: z.iso.datetime({ offset: true }).optional(),
});
export type ScanInput = z.infer<typeof scanInputSchema>;

export const lossInputSchema = z.object({
  code: z.string().trim().toUpperCase().min(3).max(20),
  cause: z.enum(LOSS_CAUSES),
  note: z.string().max(500).optional(),
  scannedAt: z.iso.datetime({ offset: true }).optional(),
});
export type LossInput = z.infer<typeof lossInputSchema>;

/** Validation groupée d'une tâche du jour : tous les plateaux d'un semis. */
export const completeStepSchema = z.object({
  step: z.enum(STEPS),
  /** Récolte groupée : poids total, réparti également entre les plateaux. */
  totalWeightGrams: z.number().positive().max(1_000_000).optional(),
});

/** Article de stock (substrat, emballage, étiquettes…). Les semences sont créées avec leurs lots. */
export const stockItemInputSchema = z.object({
  kind: z.enum(STOCK_KINDS).exclude(['seed']),
  name: z.string().trim().min(1).max(120),
  unit: z.enum(STOCK_UNITS),
  /** Consommation automatique par plateau semé. */
  perTray: z.number().min(0).max(100_000).default(0),
  alertThreshold: z.number().min(0).max(10_000_000).default(0),
  active: z.boolean().default(true),
});
export type StockItemInput = z.infer<typeof stockItemInputSchema>;

export const receiptInputSchema = z.object({
  itemId: z.uuid(),
  quantity: z.number().positive().max(10_000_000),
  note: z.string().max(500).optional(),
});

/** Inventaire : quantité comptée ; l'écart est enregistré comme mouvement. */
export const inventoryInputSchema = z.object({
  itemId: z.uuid(),
  seedLotId: z.uuid().nullable().default(null),
  counted: z.number().min(0).max(10_000_000),
  note: z.string().max(500).optional(),
});

export const seedThresholdSchema = z.object({ alertThreshold: z.number().min(0).max(10_000_000) });
