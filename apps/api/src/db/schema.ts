import { sql } from 'drizzle-orm';
import {
  boolean,
  char,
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
import { ROLES } from '@pousse/shared';

export const roleEnum = pgEnum('role', ROLES);
export const countryEnum = pgEnum('country', ['CH', 'FR']);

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
  (t) => [uniqueIndex('varieties_tenant_name_idx').on(t.tenantId, sql`lower(${t.name})`)],
);
