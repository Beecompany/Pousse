import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  boolean,
  char,
  customType,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import {
  BILLING_FREQUENCIES,
  LOSS_CAUSES,
  MOVEMENT_REASONS,
  ORDER_SOURCES,
  ORDER_STATUSES,
  PRODUCT_UNITS,
  ROLES,
  STEPS,
  STOCK_KINDS,
  STOCK_UNITS,
  TRAY_STATUSES,
  CHECK_FREQUENCIES,
  SENSOR_KINDS,
  IRRIGATION_RESULTS,
  type Range,
  type SeedEstimate,
  type SeedLabReport,
  type SeedPack,
  type SetupState,
  type WorkloadSettings,
} from '@pousse/shared';

export const roleEnum = pgEnum('role', ROLES);
export const countryEnum = pgEnum('country', ['CH', 'FR']);
export const trayStatusEnum = pgEnum('tray_status', TRAY_STATUSES);
export const stepEnum = pgEnum('step', STEPS);
export const lossCauseEnum = pgEnum('loss_cause', LOSS_CAUSES);
export const stockKindEnum = pgEnum('stock_kind', STOCK_KINDS);
export const stockUnitEnum = pgEnum('stock_unit', STOCK_UNITS);
export const movementReasonEnum = pgEnum('movement_reason', MOVEMENT_REASONS);
export const productUnitEnum = pgEnum('product_unit', PRODUCT_UNITS);
export const billingFrequencyEnum = pgEnum('billing_frequency', BILLING_FREQUENCIES);
export const orderStatusEnum = pgEnum('order_status', ORDER_STATUSES);
export const orderSourceEnum = pgEnum('order_source', ORDER_SOURCES);
export const customerKindEnum = pgEnum('customer_kind', ['b2b', 'b2c']);

const id = () => uuid('id').primaryKey().default(sql`gen_random_uuid()`);
const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();

// ---------------------------------------------------------------------------
// Tables globales (pas d'isolation par producteur) : authentification.
// ---------------------------------------------------------------------------

/** Producteur (« tenant ») : une ferme cliente du SaaS. */
export const tenants = pgTable('tenants', {
  id: id(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  country: countryEnum('country').notNull(),
  currency: char('currency', { length: 3 }).notNull(),
  /** Heure limite du portail : N jours avant la livraison, à H heures. */
  orderCutoffDaysBefore: integer('order_cutoff_days_before').notNull().default(1),
  orderCutoffHour: integer('order_cutoff_hour').notNull().default(12),
  /** Jours entre la récolte et la livraison (0 = récolte le matin même). */
  harvestLeadDays: integer('harvest_lead_days').notNull().default(0),
  // Coordonnées de facturation (en-tête des documents, QR-facture).
  legalName: text('legal_name'),
  address: text('address'),
  postalCode: text('postal_code'),
  city: text('city'),
  email: text('email'),
  phone: text('phone'),
  /** N° IDE/TVA (CHE-123.456.789 TVA) ou TVA intracommunautaire (FR). */
  vatNumber: text('vat_number'),
  vatRegistered: boolean('vat_registered').notNull().default(true),
  iban: text('iban'),
  // France (décision Q13) : mentions légales et facture électronique.
  /** SIREN (9 chiffres), obligatoire sur les factures françaises. */
  siren: text('siren'),
  bic: text('bic'),
  /** Forme et capital, ex. « SAS au capital de 5 000 € ». */
  legalForm: text('legal_form'),
  /** Immatriculation, ex. « RCS Annecy 123 456 789 ». */
  registration: text('registration'),
  /** Option pour le paiement de la TVA d'après les débits (mention obligatoire). */
  vatOnDebits: boolean('vat_on_debits').notNull().default(false),
  /** Relance : jours de grâce après l'échéance, puis intervalle entre niveaux. */
  reminderGraceDays: integer('reminder_grace_days').notNull().default(5),
  reminderIntervalDays: integer('reminder_interval_days').notNull().default(14),
  // Tournées : dépôt (départ et retour) et heure de départ par défaut.
  depotLat: doublePrecision('depot_lat'),
  depotLng: doublePrecision('depot_lng'),
  routeStartTime: text('route_start_time').notNull().default('07:00'),
  // Intégrations (décision Q18) : clés chiffrées (AES-256-GCM, APP_SECRET).
  hubspotTokenEnc: text('hubspot_token_enc'),
  brevoKeyEnc: text('brevo_key_enc'),
  brevoListId: integer('brevo_list_id'),
  /** Expéditeur des factures et rappels ; l'adresse doit être autorisée dans Brevo. */
  mailSenderEmail: text('mail_sender_email'),
  mailSenderName: text('mail_sender_name'),
  lastSyncAt: timestamp('last_sync_at', { withTimezone: true }),
  lastSyncReport: text('last_sync_report'),
  // Coût de revient (décision Q20).
  labourHourlyRate: numeric('labour_hourly_rate', { precision: 8, scale: 2, mode: 'number' }).notNull().default(0),
  labourMinutesPerTray: numeric('labour_minutes_per_tray', { precision: 6, scale: 2, mode: 'number' }).notNull().default(0),
  monthlyOverhead: numeric('monthly_overhead', { precision: 10, scale: 2, mode: 'number' }).notNull().default(0),
  /** Configuration guidée : étapes remises à plus tard ou vérifiées, rappel masqué. */
  setup: jsonb('setup').$type<SetupState>().notNull().default({ steps: {} }),
  /** Charge de travail : valeurs réglées par la ferme ; les absentes sont des estimations. */
  workload: jsonb('workload').$type<Partial<WorkloadSettings>>().notNull().default({}),
  createdAt: createdAt(),
});

export const users = pgTable(
  'users',
  {
    id: id(),
    email: text('email').notNull(),
    name: text('name').notNull(),
    passwordHash: text('password_hash').notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('users_email_lower_idx').on(sql`lower(${t.email})`)],
);

/** Appartenance d'un utilisateur à un producteur, avec son rôle. */
export const memberships = pgTable(
  'memberships',
  {
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
    role: roleEnum('role').notNull(),
    /** Pour le rôle « customer » : le client du portail. */
    customerId: uuid('customer_id').references((): AnyPgColumn => customers.id, { onDelete: 'cascade' }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.tenantId] })],
);

/** Sessions de connexion. Seul le hachage SHA-256 du jeton est stocké. */
export const sessions = pgTable('sessions', {
  tokenHash: text('token_hash').primaryKey(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdAt: createdAt(),
});

// ---------------------------------------------------------------------------
// Tables par producteur : isolées par Row Level Security (voir migration rls).
// Toute nouvelle table métier doit avoir tenant_id et sa politique RLS.
// ---------------------------------------------------------------------------

const tenantId = () =>
  uuid('tenant_id')
    .notNull()
    .default(sql`nullif(current_setting('app.tenant_id', true), '')::uuid`)
    .references(() => tenants.id, { onDelete: 'cascade' });

export const sites = pgTable('sites', {
  id: id(),
  tenantId: tenantId(),
  name: text('name').notNull(),
  address: text('address'),
  createdAt: createdAt(),
});

/** Catalogue de semences d'un fournisseur : fiche de culture, prix, analyses de laboratoire. */
export const seedCatalog = pgTable(
  'seed_catalog',
  {
    id: id(),
    tenantId: tenantId(),
    supplier: text('supplier').notNull(),
    supplierName: text('supplier_name').notNull(),
    name: text('name').notNull(),
    code: text('code').notNull(),
    botanicalName: text('botanical_name'),
    reference: text('reference'),
    /** Présente dans le référentiel de graines du producteur. */
    priority: boolean('priority').notNull().default(false),
    sheetUrl: text('sheet_url'),
    sheetNote: text('sheet_note'),
    coldDays: jsonb('cold_days').$type<Range | null>(),
    soakHours: jsonb('soak_hours').$type<Range | null>(),
    darkDays: jsonb('dark_days').$type<Range | null>(),
    totalDays: jsonb('total_days').$type<Range | null>(),
    estimate: jsonb('estimate').$type<SeedEstimate | null>(),
    currency: char('currency', { length: 3 }).notNull(),
    priceYear: integer('price_year').notNull(),
    packs: jsonb('packs').$type<SeedPack[]>().notNull(),
    labReports: jsonb('lab_reports').$type<SeedLabReport[]>().notNull(),
    retrievedOn: date('retrieved_on').notNull(),
  },
  (t) => [uniqueIndex('seed_catalog_tenant_name_idx').on(t.tenantId, t.supplier, t.supplierName)],
);

/** Variété et paramètres de culture (M2). */
export const varieties = pgTable(
  'varieties',
  {
    id: id(),
    tenantId: tenantId(),
    name: text('name').notNull(),
    code: text('code').notNull(),
    seedGramsPerTray: numeric('seed_grams_per_tray', { precision: 8, scale: 2, mode: 'number' }).notNull(),
    /** Jours au froid avant trempage ou semis. */
    coldDays: integer('cold_days').notNull().default(0),
    soakHours: integer('soak_hours').notNull().default(0),
    blackoutDays: integer('blackout_days').notNull(),
    weightDays: integer('weight_days').notNull().default(0),
    lightDays: integer('light_days').notNull(),
    expectedYieldGramsPerTray: numeric('expected_yield_grams_per_tray', { precision: 8, scale: 2, mode: 'number' }).notNull(),
    shelfLifeDays: integer('shelf_life_days').notNull(),
    reservePercent: numeric('reserve_percent', { precision: 5, scale: 2, mode: 'number' }).notNull().default(10),
    active: boolean('active').notNull().default(true),
    /** Fiche fournisseur d'origine, si la variété vient du catalogue de semences. */
    seedCatalogId: uuid('seed_catalog_id').references(() => seedCatalog.id, { onDelete: 'set null' }),
    /** Champs de culture estimés, à remplacer par des mesures. */
    estimatedFields: text('estimated_fields').array().notNull().default(sql`'{}'::text[]`),
    /** Arrosage automatique : nombre par jour en lumière, minutes au trop-plein, arrêt avant récolte (h). */
    waterPerDay: integer('water_per_day').notNull().default(1),
    waterHoldMinutes: integer('water_hold_minutes').notNull().default(5),
    waterStopHours: integer('water_stop_hours').notNull().default(12),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('varieties_tenant_name_idx').on(t.tenantId, sql`lower(${t.name})`),
    uniqueIndex('varieties_tenant_code_idx').on(t.tenantId, t.code),
  ],
);

/** Lot de semences reçu d'un fournisseur (M4, M5). */
export const seedLots = pgTable('seed_lots', {
  id: id(),
  tenantId: tenantId(),
  varietyId: uuid('variety_id').notNull().references(() => varieties.id),
  supplier: text('supplier').notNull(),
  lotCode: text('lot_code').notNull(),
  receivedOn: date('received_on').notNull(),
  expiresOn: date('expires_on'),
  germinationPercent: numeric('germination_percent', { precision: 5, scale: 2, mode: 'number' }),
  /** Prix d'achat du lot, CHF par kg (prime sur le coût de l'article). */
  costPerKg: numeric('cost_per_kg', { precision: 10, scale: 2, mode: 'number' }),
  createdAt: createdAt(),
});

/** Semis : groupe de plateaux d'une variété semés ensemble pour une même récolte. */
export const sowings = pgTable(
  'sowings',
  {
    id: id(),
    tenantId: tenantId(),
    varietyId: uuid('variety_id').notNull().references(() => varieties.id),
    seedLotId: uuid('seed_lot_id').references(() => seedLots.id),
    coldDate: date('cold_date'),
    soakDate: date('soak_date'),
    sowDate: date('sow_date').notNull(),
    lightDate: date('light_date').notNull(),
    harvestDate: date('harvest_date').notNull(),
    trayCount: integer('tray_count').notNull(),
    note: text('note'),
    createdBy: uuid('created_by').notNull().references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index('sowings_tenant_harvest_idx').on(t.tenantId, t.harvestDate)],
);

/** Plateau physique, identifié par le code QR de son étiquette. */
export const trays = pgTable(
  'trays',
  {
    id: id(),
    tenantId: tenantId(),
    sowingId: uuid('sowing_id').notNull().references(() => sowings.id, { onDelete: 'cascade' }),
    code: text('code').notNull(),
    status: trayStatusEnum('status').notNull().default('planned'),
    harvestWeightGrams: numeric('harvest_weight_grams', { precision: 8, scale: 1, mode: 'number' }),
    harvestLot: text('harvest_lot'),
    lossCause: lossCauseEnum('loss_cause'),
    /** Niveau d'étagère où le plateau est posé (vidé à la récolte ou à la perte). */
    shelfLevelId: uuid('shelf_level_id').references((): AnyPgColumn => shelfLevels.id, { onDelete: 'set null' }),
    placedAt: timestamp('placed_at', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('trays_code_idx').on(t.code), index('trays_sowing_idx').on(t.sowingId), index('trays_shelf_level_idx').on(t.shelfLevelId)],
);

/**
 * Niveau d'étagère (emplacement), identifié par le QR de son étiquette.
 * Unité de l'arrosage automatique à venir.
 */
export const shelfLevels = pgTable(
  'shelf_levels',
  {
    id: id(),
    tenantId: tenantId(),
    code: text('code').notNull(),
    /** Chambre ou zone, ex. « CF2 ». */
    room: text('room').notNull(),
    /** Étagère, ex. « E1 ». */
    rack: text('rack').notNull(),
    /** 1 = niveau du bas. */
    level: integer('level').notNull(),
    /** Plateaux 10×20 qui tiennent sur le niveau. */
    capacity: integer('capacity').notNull().default(4),
    active: boolean('active').notNull().default(true),
    /** Carte d'arrosage et sortie (électrovanne) de ce niveau. */
    irrigationControllerId: uuid('irrigation_controller_id').references((): AnyPgColumn => irrigationControllers.id, { onDelete: 'set null' }),
    irrigationChannel: integer('irrigation_channel'),
    /** Faux pendant un nettoyage du bac. */
    irrigationEnabled: boolean('irrigation_enabled').notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('shelf_levels_code_idx').on(t.code),
    uniqueIndex('shelf_levels_position_idx').on(t.tenantId, t.room, t.rack, t.level),
    uniqueIndex('shelf_levels_channel_idx').on(t.irrigationControllerId, t.irrigationChannel),
  ],
);

export const irrigationResultEnum = pgEnum('irrigation_result', IRRIGATION_RESULTS);

/** Carte d'arrosage (ESP32 sous ESPHome), authentifiée par jeton comme les capteurs. */
export const irrigationControllers = pgTable('irrigation_controllers', {
  id: id(),
  tenantId: tenantId(),
  name: text('name').notNull(),
  tokenHash: text('token_hash').notNull(),
  channels: integer('channels').notNull().default(16),
  maxFillSeconds: integer('max_fill_seconds').notNull().default(180),
  drainMinutes: integer('drain_minutes').notNull().default(40),
  alertPhones: text('alert_phones').array().notNull().default(sql`'{}'::text[]`),
  active: boolean('active').notNull().default(true),
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true }),
  /** Vrai quand l'alerte « carte muette » a été envoyée, jusqu'au retour. */
  offline: boolean('offline').notNull().default(false),
  createdAt: createdAt(),
});

/** Arrosage manuel demandé depuis la tablette, pris par la carte à son prochain appel. */
export const irrigationCommands = pgTable('irrigation_commands', {
  id: id(),
  tenantId: tenantId(),
  shelfLevelId: uuid('shelf_level_id').notNull().references(() => shelfLevels.id, { onDelete: 'cascade' }),
  holdSeconds: integer('hold_seconds').notNull(),
  requestedBy: uuid('requested_by').notNull().references(() => users.id),
  requestedAt: timestamp('requested_at', { withTimezone: true }).notNull().defaultNow(),
  doneAt: timestamp('done_at', { withTimezone: true }),
});

/** Journal des arrosages et anomalies (preuve d'autocontrôle). */
export const irrigationEvents = pgTable(
  'irrigation_events',
  {
    id: id(),
    tenantId: tenantId(),
    controllerId: uuid('controller_id').notNull().references(() => irrigationControllers.id, { onDelete: 'cascade' }),
    ref: text('ref').notNull(),
    channel: integer('channel').notNull(),
    shelfLevelId: uuid('shelf_level_id').references(() => shelfLevels.id, { onDelete: 'set null' }),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
    fullAt: timestamp('full_at', { withTimezone: true }),
    endedAt: timestamp('ended_at', { withTimezone: true }),
    drainedAt: timestamp('drained_at', { withTimezone: true }),
    liters: numeric('liters', { precision: 8, scale: 2, mode: 'number' }),
    result: irrigationResultEnum('result').notNull(),
    commandId: uuid('command_id').references(() => irrigationCommands.id, { onDelete: 'set null' }),
    smsSent: integer('sms_sent').notNull().default(0),
    acknowledgedBy: uuid('acknowledged_by').references(() => users.id),
    acknowledgedAt: timestamp('acknowledged_at', { withTimezone: true }),
    correctiveAction: text('corrective_action'),
  },
  (t) => [uniqueIndex('irrigation_events_ref_idx').on(t.controllerId, t.ref), index('irrigation_events_started_idx').on(t.tenantId, t.startedAt)],
);

/** Historique : chaque étape ou perte enregistrée, avec l'heure et la personne. */
export const trayEvents = pgTable(
  'tray_events',
  {
    id: id(),
    tenantId: tenantId(),
    trayId: uuid('tray_id').notNull().references(() => trays.id, { onDelete: 'cascade' }),
    step: stepEnum('step'),
    lossCause: lossCauseEnum('loss_cause'),
    weightGrams: numeric('weight_grams', { precision: 8, scale: 1, mode: 'number' }),
    note: text('note'),
    /** Niveau où se trouvait (ou est posé) le plateau lors de l'événement. */
    shelfLevelId: uuid('shelf_level_id').references(() => shelfLevels.id, { onDelete: 'set null' }),
    userId: uuid('user_id').notNull().references(() => users.id),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
    /** Saisie annulée : gardée pour l'historique, ignorée dans les calculs. */
    undoneAt: timestamp('undone_at', { withTimezone: true }),
    undoneBy: uuid('undone_by').references(() => users.id),
  },
  (t) => [index('tray_events_tray_idx').on(t.trayId)],
);

/**
 * Article de stock (M5). Les semences d'une variété forment un article de type
 * « seed » (unité g), suivi par lot ; les autres articles peuvent être
 * consommés automatiquement par plateau semé (per_tray).
 */
export const stockItems = pgTable(
  'stock_items',
  {
    id: id(),
    tenantId: tenantId(),
    kind: stockKindEnum('kind').notNull(),
    name: text('name').notNull(),
    unit: stockUnitEnum('unit').notNull(),
    varietyId: uuid('variety_id').references(() => varieties.id),
    perTray: numeric('per_tray', { precision: 12, scale: 3, mode: 'number' }).notNull().default(0),
    alertThreshold: numeric('alert_threshold', { precision: 12, scale: 3, mode: 'number' }).notNull().default(0),
    /** Coût d'achat par unité (CHF/g pour les semences, CHF/pce…). */
    unitCost: numeric('unit_cost', { precision: 12, scale: 5, mode: 'number' }),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('stock_items_tenant_variety_idx').on(t.tenantId, t.varietyId),
    uniqueIndex('stock_items_tenant_name_idx').on(t.tenantId, sql`lower(${t.name})`),
  ],
);

/** Mouvement de stock : entrée (+) ou sortie (-). Le solde est la somme. */
export const stockMovements = pgTable(
  'stock_movements',
  {
    id: id(),
    tenantId: tenantId(),
    itemId: uuid('item_id').notNull().references(() => stockItems.id, { onDelete: 'cascade' }),
    seedLotId: uuid('seed_lot_id').references(() => seedLots.id),
    quantity: numeric('quantity', { precision: 14, scale: 3, mode: 'number' }).notNull(),
    reason: movementReasonEnum('reason').notNull(),
    trayId: uuid('tray_id').references(() => trays.id, { onDelete: 'set null' }),
    note: text('note'),
    userId: uuid('user_id').notNull().references(() => users.id),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('stock_movements_item_idx').on(t.itemId), index('stock_movements_lot_idx').on(t.seedLotId)],
);

// ---------------------------------------------------------------------------
// Ventes (lot 2)
// ---------------------------------------------------------------------------

const money = (name: string) => numeric(name, { precision: 12, scale: 2, mode: 'number' });
const qty = (name: string) => numeric(name, { precision: 12, scale: 3, mode: 'number' });

/** Produit vendable : variété ou mélange × conditionnement. */
export const products = pgTable(
  'products',
  {
    id: id(),
    tenantId: tenantId(),
    name: text('name').notNull(),
    sku: text('sku').notNull(),
    unit: productUnitEnum('unit').notNull(),
    netGrams: qty('net_grams').notNull(),
    vatRate: numeric('vat_rate', { precision: 5, scale: 2, mode: 'number' }).notNull(),
    packagingItemId: uuid('packaging_item_id').references(() => stockItems.id),
    description: text('description'),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('products_tenant_sku_idx').on(t.tenantId, t.sku)],
);

export const productComponents = pgTable(
  'product_components',
  {
    tenantId: tenantId(),
    productId: uuid('product_id').notNull().references(() => products.id, { onDelete: 'cascade' }),
    varietyId: uuid('variety_id').notNull().references(() => varieties.id),
    sharePercent: numeric('share_percent', { precision: 5, scale: 2, mode: 'number' }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.productId, t.varietyId] })],
);

/** Grille de prix par type de client (restaurants, épiceries…). */
export const priceLists = pgTable('price_lists', {
  id: id(),
  tenantId: tenantId(),
  name: text('name').notNull(),
  createdAt: createdAt(),
});

export const priceListItems = pgTable(
  'price_list_items',
  {
    tenantId: tenantId(),
    priceListId: uuid('price_list_id').notNull().references(() => priceLists.id, { onDelete: 'cascade' }),
    productId: uuid('product_id').notNull().references(() => products.id, { onDelete: 'cascade' }),
    unitPrice: money('unit_price').notNull(),
  },
  (t) => [primaryKey({ columns: [t.priceListId, t.productId] })],
);

export const volumeDiscounts = pgTable('volume_discounts', {
  id: id(),
  tenantId: tenantId(),
  priceListId: uuid('price_list_id').notNull().references(() => priceLists.id, { onDelete: 'cascade' }),
  productId: uuid('product_id').references(() => products.id, { onDelete: 'cascade' }),
  minQuantity: qty('min_quantity').notNull(),
  percent: numeric('percent', { precision: 5, scale: 2, mode: 'number' }).notNull(),
});

export const customers = pgTable(
  'customers',
  {
    id: id(),
    tenantId: tenantId(),
    name: text('name').notNull(),
    kind: customerKindEnum('kind').notNull().default('b2b'),
    priceListId: uuid('price_list_id').references(() => priceLists.id),
    email: text('email'),
    phone: text('phone'),
    billingAddress: text('billing_address').notNull(),
    deliveryAddress: text('delivery_address'),
    postalCode: text('postal_code').notNull(),
    city: text('city').notNull(),
    country: countryEnum('country').notNull().default('CH'),
    vatNumber: text('vat_number'),
    /** SIREN du client français (mention obligatoire des factures électroniques). */
    siren: text('siren'),
    deliveryDays: integer('delivery_days').array().notNull().default(sql`'{}'::int[]`),
    deliveryWindow: text('delivery_window'),
    zone: text('zone'),
    /** Coordonnées de l'adresse de livraison (WGS84), pour les tournées. */
    latitude: doublePrecision('latitude'),
    longitude: doublePrecision('longitude'),
    billingFrequency: billingFrequencyEnum('billing_frequency').notNull().default('monthly'),
    paymentTermsDays: integer('payment_terms_days').notNull().default(30),
    notes: text('notes'),
    hubspotId: text('hubspot_id'),
    brevoId: text('brevo_id'),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('customers_tenant_name_idx').on(t.tenantId, sql`lower(${t.name})`)],
);

/** Prix négocié pour un client et un produit, avec période de validité. */
export const customerPrices = pgTable('customer_prices', {
  id: id(),
  tenantId: tenantId(),
  customerId: uuid('customer_id').notNull().references(() => customers.id, { onDelete: 'cascade' }),
  productId: uuid('product_id').notNull().references(() => products.id, { onDelete: 'cascade' }),
  unitPrice: money('unit_price').notNull(),
  validFrom: date('valid_from'),
  validTo: date('valid_to'),
});

export const recurringOrders = pgTable('recurring_orders', {
  id: id(),
  tenantId: tenantId(),
  customerId: uuid('customer_id').notNull().references(() => customers.id, { onDelete: 'cascade' }),
  weekday: integer('weekday').notNull(),
  startDate: date('start_date').notNull(),
  endDate: date('end_date'),
  paused: boolean('paused').notNull().default(false),
  skipDates: date('skip_dates').array().notNull().default(sql`'{}'::date[]`),
  createdAt: createdAt(),
});

export const recurringOrderLines = pgTable(
  'recurring_order_lines',
  {
    tenantId: tenantId(),
    recurringId: uuid('recurring_id').notNull().references(() => recurringOrders.id, { onDelete: 'cascade' }),
    productId: uuid('product_id').notNull().references(() => products.id),
    quantity: qty('quantity').notNull(),
  },
  (t) => [primaryKey({ columns: [t.recurringId, t.productId] })],
);

export const orders = pgTable(
  'orders',
  {
    id: id(),
    tenantId: tenantId(),
    number: text('number').notNull(),
    customerId: uuid('customer_id').notNull().references(() => customers.id),
    deliveryDate: date('delivery_date').notNull(),
    status: orderStatusEnum('status').notNull().default('confirmed'),
    source: orderSourceEnum('source').notNull().default('internal'),
    recurringId: uuid('recurring_id').references(() => recurringOrders.id, { onDelete: 'set null' }),
    note: text('note'),
    totalExclVat: money('total_excl_vat').notNull().default(0),
    /** Bon de livraison, attribué à la préparation. */
    deliveryNoteNumber: text('delivery_note_number'),
    preparedAt: timestamp('prepared_at', { withTimezone: true }),
    deliveredAt: timestamp('delivered_at', { withTimezone: true }),
    invoiceId: uuid('invoice_id').references((): AnyPgColumn => invoices.id, { onDelete: 'set null' }),
    /** Tournée, rang de l'arrêt et heure d'arrivée estimée. */
    routeId: uuid('route_id').references((): AnyPgColumn => deliveryRoutes.id, { onDelete: 'set null' }),
    stopPosition: integer('stop_position'),
    /** Affaire HubSpot correspondante (synchronisation). */
    hubspotDealId: text('hubspot_deal_id'),
    eta: text('eta'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('orders_tenant_number_idx').on(t.tenantId, t.number),
    // Un récurrent ne génère qu'une commande par date.
    uniqueIndex('orders_recurring_date_idx').on(t.recurringId, t.deliveryDate),
    index('orders_tenant_delivery_idx').on(t.tenantId, t.deliveryDate),
  ],
);

export const orderLines = pgTable('order_lines', {
  id: id(),
  tenantId: tenantId(),
  orderId: uuid('order_id').notNull().references(() => orders.id, { onDelete: 'cascade' }),
  productId: uuid('product_id').notNull().references(() => products.id),
  quantity: qty('quantity').notNull(),
  unitPrice: money('unit_price').notNull(),
  discountPercent: numeric('discount_percent', { precision: 5, scale: 2, mode: 'number' }).notNull().default(0),
  vatRate: numeric('vat_rate', { precision: 5, scale: 2, mode: 'number' }).notNull(),
  lineTotal: money('line_total').notNull(),
  /** Quantité réellement livrée (préparation, refus à la livraison). */
  deliveredQuantity: qty('delivered_quantity'),
  /** Lots de récolte du jour imprimés sur les boîtes (traçabilité, Q6). */
  harvestLots: text('harvest_lots').array().notNull().default(sql`'{}'::text[]`),
  /** Date limite de consommation imprimée sur les boîtes. */
  bestBefore: date('best_before'),
});

/** Compteurs de numérotation par producteur (commandes, BL, factures). */
export const counters = pgTable(
  'counters',
  {
    tenantId: tenantId(),
    name: text('name').notNull(),
    value: integer('value').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.name] })],
);

// ---------------------------------------------------------------------------
// Facturation (lot 2)
// ---------------------------------------------------------------------------

export const invoiceKindEnum = pgEnum('invoice_kind', ['invoice', 'credit_note']);
export const invoiceStatusEnum = pgEnum('invoice_status', ['issued', 'partially_paid', 'paid', 'cancelled']);

/**
 * Facture ou avoir. Les montants sont figés à l'émission ; une facture émise ne
 * se modifie pas, elle s'annule par un avoir.
 */
export const invoices = pgTable(
  'invoices',
  {
    id: id(),
    tenantId: tenantId(),
    kind: invoiceKindEnum('kind').notNull().default('invoice'),
    number: text('number').notNull(),
    customerId: uuid('customer_id').notNull().references(() => customers.id),
    /** Pour un avoir : la facture corrigée. */
    creditedInvoiceId: uuid('credited_invoice_id').references((): AnyPgColumn => invoices.id),
    issueDate: date('issue_date').notNull(),
    dueDate: date('due_date').notNull(),
    periodFrom: date('period_from'),
    periodTo: date('period_to'),
    currency: char('currency', { length: 3 }).notNull(),
    totalExclVat: money('total_excl_vat').notNull(),
    totalVat: money('total_vat').notNull(),
    rounding: money('rounding').notNull().default(0),
    totalInclVat: money('total_incl_vat').notNull(),
    vatBreakdown: text('vat_breakdown').notNull().default('[]'),
    paymentReference: text('payment_reference'),
    status: invoiceStatusEnum('status').notNull().default('issued'),
    paidAmount: money('paid_amount').notNull().default(0),
    reminderLevel: integer('reminder_level').notNull().default(0),
    lastReminderOn: date('last_reminder_on'),
    /** Copie de l'adresse du client à l'émission. */
    customerSnapshot: text('customer_snapshot').notNull(),
    note: text('note'),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('invoices_tenant_number_idx').on(t.tenantId, t.number),
    index('invoices_tenant_reference_idx').on(t.tenantId, t.paymentReference),
  ],
);

export const invoiceLines = pgTable('invoice_lines', {
  id: id(),
  tenantId: tenantId(),
  invoiceId: uuid('invoice_id').notNull().references(() => invoices.id, { onDelete: 'cascade' }),
  orderId: uuid('order_id').references(() => orders.id),
  position: integer('position').notNull(),
  description: text('description').notNull(),
  quantity: qty('quantity').notNull(),
  unitPrice: money('unit_price').notNull(),
  discountPercent: numeric('discount_percent', { precision: 5, scale: 2, mode: 'number' }).notNull().default(0),
  vatRate: numeric('vat_rate', { precision: 5, scale: 2, mode: 'number' }).notNull(),
  lineTotal: money('line_total').notNull(),
});

export const paymentSourceEnum = pgEnum('payment_source', ['manual', 'camt054']);

export const payments = pgTable(
  'payments',
  {
    id: id(),
    tenantId: tenantId(),
    invoiceId: uuid('invoice_id').references(() => invoices.id),
    amount: money('amount').notNull(),
    paidOn: date('paid_on').notNull(),
    reference: text('reference'),
    source: paymentSourceEnum('source').notNull(),
    /** Identifiant bancaire de l'écriture (évite de l'importer deux fois). */
    bankRef: text('bank_ref'),
    /** Contre-écriture : le paiement saisi par erreur qu'elle annule. */
    reversalOf: uuid('reversal_of').references((): AnyPgColumn => payments.id),
    note: text('note'),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('payments_tenant_bankref_idx').on(t.tenantId, t.bankRef),
    uniqueIndex('payments_reversal_idx').on(t.reversalOf),
  ],
);

// ---------------------------------------------------------------------------
// Tournées et preuves de livraison (lot 3)
// ---------------------------------------------------------------------------

const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => 'bytea' });

export const routeStatusEnum = pgEnum('route_status', ['planned', 'in_progress', 'done']);

/** Tournée d'un jour : un livreur, des arrêts (commandes) ordonnés. */
export const deliveryRoutes = pgTable(
  'delivery_routes',
  {
    id: id(),
    tenantId: tenantId(),
    date: date('date').notNull(),
    name: text('name').notNull(),
    driverId: uuid('driver_id').references(() => users.id),
    startTime: text('start_time').notNull(),
    status: routeStatusEnum('status').notNull().default('planned'),
    distanceKm: numeric('distance_km', { precision: 8, scale: 1, mode: 'number' }),
    endTime: text('end_time'),
    createdAt: createdAt(),
  },
  (t) => [index('delivery_routes_tenant_date_idx').on(t.tenantId, t.date)],
);

/** Preuve de livraison : signature, photo, nom de la personne, position. */
/** Journal des e-mails de facturation : une ligne par tentative d'envoi. */
export const emailMessages = pgTable(
  'email_messages',
  {
    id: id(),
    tenantId: tenantId(),
    invoiceId: uuid('invoice_id').notNull().references(() => invoices.id, { onDelete: 'cascade' }),
    /** 0 : la facture ou l'avoir ; 1 à 3 : niveau du rappel. */
    reminderLevel: integer('reminder_level').notNull().default(0),
    recipient: text('recipient').notNull(),
    status: text('status', { enum: ['sending', 'sent', 'failed', 'unknown'] }).notNull().default('sending'),
    error: text('error'),
    providerId: text('provider_id'),
    userId: uuid('user_id').notNull().references(() => users.id),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('email_messages_invoice_idx').on(t.invoiceId)],
);

export const deliveryProofs = pgTable('delivery_proofs', {
  id: id(),
  tenantId: tenantId(),
  orderId: uuid('order_id')
    .notNull()
    .unique()
    .references(() => orders.id, { onDelete: 'cascade' }),
  recipient: text('recipient'),
  signaturePng: bytea('signature_png'),
  photo: bytea('photo'),
  photoType: text('photo_type'),
  latitude: doublePrecision('latitude'),
  longitude: doublePrecision('longitude'),
  note: text('note'),
  userId: uuid('user_id').notNull().references(() => users.id),
  at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
});

// ---------------------------------------------------------------------------
// Hygiène et capteurs (lot 3)
// ---------------------------------------------------------------------------

export const checkFrequencyEnum = pgEnum('check_frequency', CHECK_FREQUENCIES);
export const sensorKindEnum = pgEnum('sensor_kind', SENSOR_KINDS);
export const sensorStateEnum = pgEnum('sensor_state', ['ok', 'alert', 'offline']);

/** Liste de contrôle d'autocontrôle (nettoyage, réception, cuves…). */
export const hygieneChecklists = pgTable('hygiene_checklists', {
  id: id(),
  tenantId: tenantId(),
  name: text('name').notNull(),
  frequency: checkFrequencyEnum('frequency').notNull(),
  items: text('items').array().notNull(),
  active: boolean('active').notNull().default(true),
  createdAt: createdAt(),
});

/** Contrôle effectué pour une période (jour, semaine, mois). */
export const hygieneRecords = pgTable(
  'hygiene_records',
  {
    id: id(),
    tenantId: tenantId(),
    checklistId: uuid('checklist_id').notNull().references(() => hygieneChecklists.id, { onDelete: 'cascade' }),
    periodStart: date('period_start').notNull(),
    date: date('date').notNull(),
    /** JSON : [{ item, ok }] dans l'ordre de la liste au moment du contrôle. */
    results: text('results').notNull(),
    allOk: boolean('all_ok').notNull(),
    note: text('note'),
    correctiveAction: text('corrective_action'),
    userId: uuid('user_id').notNull().references(() => users.id),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('hygiene_records_period_idx').on(t.checklistId, t.periodStart)],
);

/** Capteur connecté : envoie ses mesures avec un jeton propre. */
export const sensors = pgTable('sensors', {
  id: id(),
  tenantId: tenantId(),
  name: text('name').notNull(),
  kind: sensorKindEnum('kind').notNull(),
  location: text('location'),
  tokenHash: text('token_hash').notNull(),
  minValue: numeric('min_value', { precision: 6, scale: 2, mode: 'number' }),
  maxValue: numeric('max_value', { precision: 6, scale: 2, mode: 'number' }),
  delayMinutes: integer('delay_minutes').notNull().default(10),
  alertPhones: text('alert_phones').array().notNull().default(sql`'{}'::text[]`),
  active: boolean('active').notNull().default(true),
  lastValue: numeric('last_value', { precision: 6, scale: 2, mode: 'number' }),
  lastAt: timestamp('last_at', { withTimezone: true, mode: 'string' }),
  state: sensorStateEnum('state').notNull().default('ok'),
  outSince: timestamp('out_since', { withTimezone: true, mode: 'string' }),
  createdAt: createdAt(),
});

export const sensorReadings = pgTable(
  'sensor_readings',
  {
    id: id(),
    tenantId: tenantId(),
    sensorId: uuid('sensor_id').notNull().references(() => sensors.id, { onDelete: 'cascade' }),
    value: numeric('value', { precision: 6, scale: 2, mode: 'number' }).notNull(),
    at: timestamp('at', { withTimezone: true, mode: 'string' }).notNull(),
  },
  (t) => [index('sensor_readings_sensor_at_idx').on(t.sensorId, t.at)],
);

/** Alerte d'un capteur, de son début à son retour à la normale. */
export const sensorAlerts = pgTable(
  'sensor_alerts',
  {
    id: id(),
    tenantId: tenantId(),
    sensorId: uuid('sensor_id').notNull().references(() => sensors.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    value: numeric('value', { precision: 6, scale: 2, mode: 'number' }),
    startedAt: timestamp('started_at', { withTimezone: true, mode: 'string' }).notNull(),
    endedAt: timestamp('ended_at', { withTimezone: true, mode: 'string' }),
    smsSent: integer('sms_sent').notNull().default(0),
    acknowledgedBy: uuid('acknowledged_by').references(() => users.id),
    acknowledgedAt: timestamp('acknowledged_at', { withTimezone: true }),
    correctiveAction: text('corrective_action'),
  },
  (t) => [index('sensor_alerts_sensor_idx').on(t.sensorId, t.startedAt)],
);

// ---------------------------------------------------------------------------
// Objectifs du business plan (lot 4)
// ---------------------------------------------------------------------------

/** Objectif mensuel du BP, pour le suivi réel / prévu. */
export const bpTargets = pgTable(
  'bp_targets',
  {
    id: id(),
    tenantId: tenantId(),
    month: text('month').notNull(),
    revenue: numeric('revenue', { precision: 12, scale: 2, mode: 'number' }).notNull().default(0),
    trays: integer('trays').notNull().default(0),
    costs: numeric('costs', { precision: 12, scale: 2, mode: 'number' }).notNull().default(0),
  },
  (t) => [uniqueIndex('bp_targets_tenant_month_idx').on(t.tenantId, t.month)],
);

// ---------------------------------------------------------------------------
// Jetons d'accès personnels (serveur MCP, scripts) : agissent au nom d'un
// utilisateur, avec son rôle ; « read » limite aux lectures.
export const apiTokenScopeEnum = pgEnum('api_token_scope', ['read', 'write']);

export const apiTokens = pgTable('api_tokens', {
  id: id(),
  tenantId: tenantId(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  scope: apiTokenScopeEnum('scope').notNull().default('read'),
  tokenHash: text('token_hash').notNull(),
  lastUsedAt: timestamp('last_used_at', { withTimezone: true, mode: 'string' }),
  revokedAt: timestamp('revoked_at', { withTimezone: true, mode: 'string' }),
  createdAt: createdAt(),
});
