import { z } from 'zod';

export const loginSchema = z.object({
  email: z.email(),
  password: z.string().min(8),
});
export type LoginInput = z.infer<typeof loginSchema>;

/** Paramètres de culture d'une variété (M2). Durées en heures (trempage) ou en jours. */
export const varietyInputSchema = z.object({
  name: z.string().trim().min(1).max(120),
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
