import { sql } from 'drizzle-orm';
import {
  boolean,
  char,
  date,
  index,
  integer,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { LOSS_CAUSES, MOVEMENT_REASONS, ROLES, STEPS, STOCK_KINDS, STOCK_UNITS, TRAY_STATUSES } from '@pousse/shared';

export const roleEnum = pgEnum('role', ROLES);
export const countryEnum = pgEnum('country', ['CH', 'FR']);
export const trayStatusEnum = pgEnum('tray_status', TRAY_STATUSES);
export const stepEnum = pgEnum('step', STEPS);
export const lossCauseEnum = pgEnum('loss_cause', LOSS_CAUSES);
export const stockKindEnum = pgEnum('stock_kind', STOCK_KINDS);
export const stockUnitEnum = pgEnum('stock_unit', STOCK_UNITS);
export const movementReasonEnum = pgEnum('movement_reason', MOVEMENT_REASONS);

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

/** Variété et paramètres de culture (M2). */
export const varieties = pgTable(
  'varieties',
  {
    id: id(),
    tenantId: tenantId(),
    name: text('name').notNull(),
    code: text('code').notNull(),
    seedGramsPerTray: numeric('seed_grams_per_tray', { precision: 8, scale: 2, mode: 'number' }).notNull(),
    soakHours: integer('soak_hours').notNull().default(0),
    blackoutDays: integer('blackout_days').notNull(),
    weightDays: integer('weight_days').notNull().default(0),
    lightDays: integer('light_days').notNull(),
    expectedYieldGramsPerTray: numeric('expected_yield_grams_per_tray', { precision: 8, scale: 2, mode: 'number' }).notNull(),
    shelfLifeDays: integer('shelf_life_days').notNull(),
    reservePercent: numeric('reserve_percent', { precision: 5, scale: 2, mode: 'number' }).notNull().default(10),
    active: boolean('active').notNull().default(true),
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
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('trays_code_idx').on(t.code), index('trays_sowing_idx').on(t.sowingId)],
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
    userId: uuid('user_id').notNull().references(() => users.id),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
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
