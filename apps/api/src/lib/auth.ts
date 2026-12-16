import { createHash, randomBytes } from 'node:crypto';
import { hash, verify } from '@node-rs/argon2';
import { and, eq, gt } from 'drizzle-orm';
import type { Role } from '@pousse/shared';
import type { Db } from '../db/client';
import { memberships, sessions, tenants, users } from '../db/schema';

export const SESSION_COOKIE = 'pousse_session';
export const SESSION_DAYS = 30;

export const hashPassword = (password: string) => hash(password);
export const verifyPassword = (passwordHash: string, password: string) => verify(passwordHash, password);

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export async function createSession(db: Db, userId: string, tenantId: string) {
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 86_400_000);
  await db.insert(sessions).values({ tokenHash: sha256(token), userId, tenantId, expiresAt });
  return { token, expiresAt };
}

export async function deleteSession(db: Db, token: string) {
  await db.delete(sessions).where(eq(sessions.tokenHash, sha256(token)));
}

export interface AuthContext {
  userId: string;
  email: string;
  name: string;
  tenantId: string;
  tenantName: string;
  country: 'CH' | 'FR';
  currency: string;
  role: Role;
  /** Client lié, pour un utilisateur du portail. */
  customerId: string | null;
}

export async function resolveSession(db: Db, token: string): Promise<AuthContext | null> {
  const rows = await db
    .select({
      userId: users.id,
      email: users.email,
      name: users.name,
      tenantId: tenants.id,
      tenantName: tenants.name,
      country: tenants.country,
      currency: tenants.currency,
      role: memberships.role,
      customerId: memberships.customerId,
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .innerJoin(tenants, eq(tenants.id, sessions.tenantId))
    .innerJoin(memberships, and(eq(memberships.userId, sessions.userId), eq(memberships.tenantId, sessions.tenantId)))
    .where(and(eq(sessions.tokenHash, sha256(token)), gt(sessions.expiresAt, new Date())))
    .limit(1);
  return rows[0] ?? null;
}
