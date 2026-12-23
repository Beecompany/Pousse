import { isValidSiren } from './france';
import { z } from 'zod';
import { LOSS_CAUSES, STEPS } from './production';
import { BILLING_FREQUENCIES, PRODUCT_UNITS } from './sales';
import { STOCK_KINDS, STOCK_UNITS } from './stock';
import { CHECK_FREQUENCIES, SENSOR_KINDS } from './hygiene';
import { IRRIGATION_RESULTS } from './irrigation';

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
  /** Froid avant trempage ou semis (facultatif : 0 en base, inchangé en modification). */
  coldDays: z.number().int().min(0).max(60).optional(),
  soakHours: z.number().int().min(0).max(72),
  blackoutDays: z.number().int().min(0).max(30),
  weightDays: z.number().int().min(0).max(30),
  lightDays: z.number().int().min(0).max(60),
  expectedYieldGramsPerTray: z.number().positive(),
  shelfLifeDays: z.number().int().min(1).max(60),
  reservePercent: z.number().min(0).max(100),
  active: z.boolean().default(true),
  /** Profil d'arrosage automatique (facultatif : valeurs par défaut en base). */
  waterPerDay: z.number().int().min(0).max(4).optional(),
  waterHoldMinutes: z.number().int().min(1).max(30).optional(),
  waterStopHours: z.number().int().min(0).max(72).optional(),
});
export type VarietyInput = z.infer<typeof varietyInputSchema>;
export type Variety = VarietyInput & {
  id: string;
  coldDays: number;
  seedCatalogId: string | null;
  /** Champs repris d'une estimation, pas encore corrigés par le producteur. */
  estimatedFields: string[];
};

/** Création de variétés depuis le catalogue de semences ; `values` complète ce que la fiche ne dit pas. */
export const seedCatalogVarietiesSchema = z.object({
  /** Monnaie du producteur pour une unité de celle du fournisseur. */
  exchangeRate: z.number().positive().max(100),
  entries: z
    .array(
      z.object({
        id: z.uuid(),
        values: varietyInputSchema
          .pick({ seedGramsPerTray: true, coldDays: true, soakHours: true, blackoutDays: true, lightDays: true, expectedYieldGramsPerTray: true, shelfLifeDays: true })
          .partial()
          .default({}),
      }),
    )
    .min(1)
    .max(200),
});
export type SeedCatalogVarietiesInput = z.infer<typeof seedCatalogVarietiesSchema>;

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
  /** Prix d'achat, CHF par kg (coût de revient). */
  costPerKg: z.number().min(0).max(100_000).nullable().default(null),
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
  /** Niveau d'étagère scanné juste avant : le plateau y est posé. */
  levelCode: z.string().trim().toUpperCase().min(3).max(20).optional(),
});
export type ScanInput = z.infer<typeof scanInputSchema>;

export const lossInputSchema = z.object({
  code: z.string().trim().toUpperCase().min(3).max(20),
  cause: z.enum(LOSS_CAUSES),
  note: z.string().max(500).optional(),
  scannedAt: z.iso.datetime({ offset: true }).optional(),
});
export type LossInput = z.infer<typeof lossInputSchema>;

/** Pose ou déplacement d'un plateau sur un niveau d'étagère, sans changer d'étape. */
export const placeInputSchema = z.object({
  code: z.string().trim().toUpperCase().min(3).max(20),
  levelCode: z.string().trim().toUpperCase().min(3).max(20),
  scannedAt: z.iso.datetime({ offset: true }).optional(),
});
export type PlaceInput = z.infer<typeof placeInputSchema>;

/** Création d'une étagère : ses niveaux sont numérotés de 1 (en bas) à n. */
export const shelfRackInputSchema = z.object({
  room: z.string().trim().min(1).max(30),
  rack: z.string().trim().min(1).max(30),
  levels: z.number().int().min(1).max(12),
  capacity: z.number().int().min(1).max(20),
});
export type ShelfRackInput = z.infer<typeof shelfRackInputSchema>;

export const shelfLevelUpdateSchema = z.object({
  capacity: z.number().int().min(1).max(20).optional(),
  active: z.boolean().optional(),
});

/** Carte d'arrosage (ESP32 16 voies sous ESPHome, décision du 22.12.2026). */
export const irrigationControllerInputSchema = z.object({
  name: z.string().trim().min(1).max(60),
  channels: z.number().int().min(1).max(32).default(16),
  /** Durée maximale pour que l'eau atteigne le trop-plein ; au-delà : alerte « pas d'eau ». */
  maxFillSeconds: z.number().int().min(30).max(900).default(180),
  /** Délai pour que le bac soit vide ; au-delà : alerte « pas de vidange ». */
  drainMinutes: z.number().int().min(5).max(180).default(40),
  alertPhones: z.array(z.string().trim().min(6).max(20)).max(5).default([]),
  active: z.boolean().default(true),
});

/** Événements envoyés par la carte (par lots, y compris après une coupure). */
export const irrigationEventsSchema = z.object({
  events: z
    .array(
      z.object({
        /** Référence unique côté carte : un renvoi n'est pas compté deux fois. */
        ref: z.string().min(1).max(64),
        /** 0 = toute la carte (fuite, pression). */
        channel: z.number().int().min(0).max(32),
        startedAt: z.iso.datetime({ offset: true }),
        fullAt: z.iso.datetime({ offset: true }).optional(),
        endedAt: z.iso.datetime({ offset: true }).optional(),
        drainedAt: z.iso.datetime({ offset: true }).optional(),
        liters: z.number().min(0).max(1000).optional(),
        result: z.enum(IRRIGATION_RESULTS),
        commandId: z.uuid().optional(),
      }),
    )
    .min(1)
    .max(200),
});
export type IrrigationEventsInput = z.infer<typeof irrigationEventsSchema>;

export const waterNowSchema = z.object({
  holdMinutes: z.number().int().min(1).max(30).optional(),
});

/** Validation groupée d'une tâche du jour : tous les plateaux d'un semis. */
export const completeStepSchema = z.object({
  step: z.enum(STEPS),
  /** Récolte groupée : poids total, réparti également entre les plateaux. */
  totalWeightGrams: z.number().positive().max(1_000_000).optional(),
});

/** Annulation d'une validation groupée : les plateaux que cette validation a fait avancer. */
export const undoStepSchema = z.object({ step: z.enum(STEPS), trayIds: z.array(z.uuid()).min(1).max(500) });
export const undoTraySchema = z.object({ code: z.string().trim().toUpperCase().min(3).max(20) });

/** Article de stock (substrat, emballage, étiquettes…). Les semences sont créées avec leurs lots. */
export const stockItemInputSchema = z.object({
  kind: z.enum(STOCK_KINDS).exclude(['seed']),
  name: z.string().trim().min(1).max(120),
  unit: z.enum(STOCK_UNITS),
  /** Consommation automatique par plateau semé. */
  perTray: z.number().min(0).max(100_000).default(0),
  alertThreshold: z.number().min(0).max(10_000_000).default(0),
  /** Coût d'achat par unité de stock (CHF). */
  unitCost: z.number().min(0).max(100_000).nullable().optional(),
  active: z.boolean().default(true),
});
export type StockItemInput = z.infer<typeof stockItemInputSchema>;

/** Création : la quantité déjà en réserve entre en stock avec l'article. */
export const stockItemCreateSchema = stockItemInputSchema.extend({ initialQuantity: z.number().min(0).max(10_000_000).default(0) });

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

/** Prix d'achat d'un article (par unité) ou d'un lot de semences (par kg) ; null = inconnu. */
export const costInputSchema = z.object({ cost: z.number().min(0).max(100_000).nullable() });

// ---------------------------------------------------------------------------
// Ventes (lot 2)
// ---------------------------------------------------------------------------

const money = z.number().min(0).max(1_000_000);
const optDate = z.iso.date().nullable().default(null);

/** Produit vendable : variété ou mélange × conditionnement (M2). */
export const productInputSchema = z.object({
  name: z.string().trim().min(1).max(120),
  sku: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{2,20}$/),
  unit: z.enum(PRODUCT_UNITS),
  netGrams: z.number().positive().max(100_000),
  /** Taux de TVA en % (2,6 % alimentaire en Suisse dès 2024 ; 5,5 % en France). */
  vatRate: z.number().min(0).max(30),
  /** Article d'emballage consommé à chaque unité préparée (boîte…). */
  packagingItemId: z.uuid().nullable().default(null),
  description: z.string().max(2000).optional(),
  active: z.boolean().default(true),
  components: z
    .array(z.object({ varietyId: z.uuid(), sharePercent: z.number().positive().max(100) }))
    .min(1)
    .refine((c) => Math.abs(c.reduce((s, x) => s + x.sharePercent, 0) - 100) < 0.01, 'La somme des parts doit faire 100 %'),
});
export type ProductInput = z.infer<typeof productInputSchema>;

export const priceListInputSchema = z.object({
  name: z.string().trim().min(1).max(80),
  prices: z.array(z.object({ productId: z.uuid(), unitPrice: money })),
  discounts: z.array(z.object({ productId: z.uuid().nullable(), minQuantity: z.number().positive(), percent: z.number().min(0).max(100) })),
});
export type PriceListInput = z.infer<typeof priceListInputSchema>;

export const customerInputSchema = z.object({
  name: z.string().trim().min(1).max(160),
  kind: z.enum(['b2b', 'b2c']).default('b2b'),
  priceListId: z.uuid().nullable().default(null),
  email: z.email().nullable().default(null),
  phone: z.string().max(40).nullable().default(null),
  billingAddress: z.string().max(500),
  deliveryAddress: z.string().max(500).nullable().default(null),
  postalCode: z.string().max(12),
  city: z.string().max(80),
  country: z.enum(['CH', 'FR']).default('CH'),
  vatNumber: z.string().max(40).nullable().default(null),
  /** SIREN d'un client français (mention obligatoire). */
  siren: z.string().trim().max(20).nullable().default(null).refine((v) => !v || isValidSiren(v), 'SIREN invalide'),
  /** Jours de livraison ISO (1 = lundi). */
  deliveryDays: z.array(z.number().int().min(1).max(7)).default([]),
  deliveryWindow: z.string().max(80).nullable().default(null),
  zone: z.string().max(80).nullable().default(null),
  billingFrequency: z.enum(BILLING_FREQUENCIES).default('monthly'),
  paymentTermsDays: z.number().int().min(0).max(120).default(30),
  latitude: z.number().min(-90).max(90).nullable().default(null),
  longitude: z.number().min(-180).max(180).nullable().default(null),
  notes: z.string().max(2000).nullable().default(null),
  active: z.boolean().default(true),
});
export type CustomerInput = z.infer<typeof customerInputSchema>;

export const negotiatedPriceInputSchema = z.object({
  productId: z.uuid(),
  unitPrice: money,
  validFrom: optDate,
  validTo: optDate,
});

const orderLines = z.array(z.object({ productId: z.uuid(), quantity: z.number().positive().max(100_000) })).min(1);

export const orderInputSchema = z.object({
  customerId: z.uuid(),
  deliveryDate: z.iso.date(),
  lines: orderLines,
  note: z.string().max(1000).nullable().default(null),
});
export type OrderInput = z.infer<typeof orderInputSchema>;

/** Commande depuis le portail : le client est celui de la session. */
export const portalOrderInputSchema = orderInputSchema.omit({ customerId: true });

export const recurringInputSchema = z.object({
  customerId: z.uuid(),
  weekday: z.number().int().min(1).max(7),
  startDate: z.iso.date(),
  endDate: optDate,
  lines: orderLines,
});
export type RecurringInput = z.infer<typeof recurringInputSchema>;

export const portalInviteSchema = z.object({
  customerId: z.uuid(),
  name: z.string().trim().min(1).max(120),
  email: z.email(),
  password: z.string().min(10).max(200),
});

// ---------------------------------------------------------------------------
// Facturation
// ---------------------------------------------------------------------------

const optText = (max: number) => z.string().trim().max(max).nullable().optional();

export const billingSettingsSchema = z.object({
  legalName: optText(120),
  address: optText(120),
  postalCode: optText(16),
  city: optText(60),
  email: z.email().nullable().optional().or(z.literal('').transform(() => null)),
  phone: optText(40),
  vatNumber: optText(40),
  vatRegistered: z.boolean(),
  iban: optText(42),
  // France : mentions légales et Factur-X.
  siren: optText(20).refine((v) => !v || isValidSiren(v), 'SIREN invalide'),
  bic: optText(11),
  legalForm: optText(120),
  registration: optText(120),
  vatOnDebits: z.boolean().optional(),
  reminderGraceDays: z.number().int().min(0).max(60),
  reminderIntervalDays: z.number().int().min(5).max(60),
});
export type BillingSettings = z.infer<typeof billingSettingsSchema>;
/** Saisie partielle (configuration guidée) : un champ absent reste inchangé. */
export const billingSettingsPatchSchema = billingSettingsSchema.partial();

export const invoiceRunSchema = z.object({
  until: z.iso.date(),
  issueDate: z.iso.date(),
  customerId: z.uuid().optional(),
});

/** Envoi d'une facture ou d'un rappel par e-mail. `again` : confirmer un nouvel envoi. */
export const sendMailSchema = z.object({
  again: z.boolean().default(false),
  /** Rappel à envoyer : le niveau dû, ou le dernier déjà créé. Absent : la facture. */
  reminderLevel: z.number().int().min(1).max(3).optional(),
});

export const paymentInputSchema = z.object({
  amount: z.number().positive(),
  paidOn: z.iso.date(),
  note: z.string().max(200).optional(),
});

export const creditNoteSchema = z.object({
  reason: z.string().trim().min(3).max(300),
  issueDate: z.iso.date().optional(),
});

// ---------------------------------------------------------------------------
// Tournées
// ---------------------------------------------------------------------------

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

export const routeSettingsSchema = z.object({
  depotLat: z.number().min(-90).max(90).nullable(),
  depotLng: z.number().min(-180).max(180).nullable(),
  routeStartTime: hhmm,
});

export const routeInputSchema = z.object({
  date: z.iso.date(),
  name: z.string().trim().min(1).max(80),
  driverId: z.uuid().nullable().default(null),
  startTime: hhmm.optional(),
  orderIds: z.array(z.uuid()).min(1),
  /** true : calculer l'ordre ; false : garder l'ordre donné. */
  optimize: z.boolean().default(true),
});

export const routeUpdateSchema = routeInputSchema.omit({ date: true }).partial();

export const proofInputSchema = z.object({
  recipient: z.string().trim().max(120).optional(),
  /** Images en data URL (PNG pour la signature, JPEG pour la photo). */
  signature: z.string().startsWith('data:image/png;base64,').max(700_000).optional(),
  photo: z.string().regex(/^data:image\/(jpeg|png|webp);base64,/).max(6_000_000).optional(),
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
  note: z.string().max(500).optional(),
  lines: z.array(z.object({ lineId: z.uuid(), quantity: z.number().min(0) })).optional(),
});

// ---------------------------------------------------------------------------
// Hygiène et capteurs
// ---------------------------------------------------------------------------

export const checklistInputSchema = z.object({
  name: z.string().trim().min(1).max(120),
  frequency: z.enum(CHECK_FREQUENCIES),
  items: z.array(z.string().trim().min(1).max(200)).min(1).max(40),
  active: z.boolean().default(true),
});

export const hygieneRecordSchema = z
  .object({
    checklistId: z.uuid(),
    date: z.iso.date(),
    results: z.array(z.object({ item: z.string().max(200), ok: z.boolean() })).min(1),
    note: z.string().max(1000).optional(),
    correctiveAction: z.string().trim().max(1000).optional(),
  })
  .refine((r) => r.results.every((x) => x.ok) || Boolean(r.correctiveAction), {
    message: 'Mesure corrective obligatoire en cas de non-conformité',
    path: ['correctiveAction'],
  });

export const sensorInputSchema = z.object({
  name: z.string().trim().min(1).max(80),
  kind: z.enum(SENSOR_KINDS),
  location: z.string().max(120).nullable().default(null),
  minValue: z.number().min(-50).max(100).nullable().default(null),
  maxValue: z.number().min(-50).max(100).nullable().default(null),
  delayMinutes: z.number().int().min(0).max(240).default(10),
  alertPhones: z.array(z.string().trim().min(6).max(20)).max(5).default([]),
  active: z.boolean().default(true),
});

const reading = z.object({ value: z.number().min(-60).max(120), at: z.iso.datetime({ offset: true }).optional() });
export const sensorIngestSchema = z.union([reading, z.object({ readings: z.array(reading).min(1).max(500) })]);

// ---------------------------------------------------------------------------
// Finances
// ---------------------------------------------------------------------------

export const costSettingsSchema = z.object({
  labourHourlyRate: z.number().min(0).max(500),
  labourMinutesPerTray: z.number().min(0).max(240),
  monthlyOverhead: z.number().min(0).max(1_000_000),
});

export const bpTargetsSchema = z.object({
  targets: z
    .array(
      z.object({
        month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
        revenue: z.number().min(0).max(10_000_000),
        trays: z.number().int().min(0).max(1_000_000),
        costs: z.number().min(0).max(10_000_000),
      }),
    )
    .max(60),
});

/** Jeton personnel (serveur MCP, scripts). */
export const API_TOKEN_SCOPES = ['read', 'write'] as const;
export const apiTokenInputSchema = z.object({
  name: z.string().trim().min(1).max(80),
  scope: z.enum(API_TOKEN_SCOPES).default('read'),
});

/** Équipe : comptes du personnel (le portail client a son propre formulaire). */
export const TEAM_ROLES = ['owner', 'grower', 'packer', 'driver', 'accountant'] as const;
export const teamMemberInputSchema = z.object({
  name: z.string().trim().min(1).max(120),
  email: z.email(),
  role: z.enum(TEAM_ROLES),
  password: z.string().min(10).max(200),
});
export const teamRoleSchema = z.object({ role: z.enum(TEAM_ROLES) });
export const passwordChangeSchema = z.object({
  current: z.string().min(1).max(200),
  next: z.string().min(10).max(200),
});
/** Nouveau mot de passe donné par le dirigeant (équipe, portail). */
export const passwordResetSchema = z.object({ password: z.string().min(10).max(200) });

/** Règles de commande et de récolte. */
export const operationsSettingsSchema = z.object({
  orderCutoffDaysBefore: z.number().int().min(0).max(30),
  orderCutoffHour: z.number().int().min(0).max(23),
  harvestLeadDays: z.number().int().min(0).max(7),
});
