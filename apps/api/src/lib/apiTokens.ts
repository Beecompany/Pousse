import { randomBytes, timingSafeEqual } from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import { type Db, withTenant } from '../db/client';
import { apiTokens, memberships, tenants, users } from '../db/schema';
import { type AuthContext, sha256 } from './auth';

/** Préfixe des jetons personnels : `pt_<producteur>.<jeton>.<secret>`. */
export const API_TOKEN_PREFIX = 'pt_';
const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type ApiTokenScope = 'read' | 'write';
export interface TokenAuth extends AuthContext {
  scope: ApiTokenScope;
}

/** Crée un jeton ; le secret n'est rendu qu'une fois (seule son empreinte est gardée). */
export async function createApiToken(db: Db, tenantId: string, userId: string, name: string, scope: ApiTokenScope) {
  return withTenant(db, tenantId, async (tx) => {
    const [row] = await tx.insert(apiTokens).values({ userId, name, scope, tokenHash: 'pending' }).returning();
    const token = `${API_TOKEN_PREFIX}${tenantId}.${row!.id}.${randomBytes(24).toString('base64url')}`;
    await tx.update(apiTokens).set({ tokenHash: sha256(token) }).where(eq(apiTokens.id, row!.id));
    return { id: row!.id, name, scope, token };
  });
}

/** Contexte d'un jeton valide (non révoqué, membre toujours actif), sinon null. */
export async function resolveApiToken(db: Db, token: string): Promise<TokenAuth | null> {
  if (!token.startsWith(API_TOKEN_PREFIX)) return null;
  const [tenantId, tokenId, secret] = token.slice(API_TOKEN_PREFIX.length).split('.');
  if (!tenantId || !tokenId || !secret || !uuidRe.test(tenantId) || !uuidRe.test(tokenId)) return null;
  return withTenant(db, tenantId, async (tx) => {
    const [row] = await tx
      .select({
        tokenHash: apiTokens.tokenHash,
        scope: apiTokens.scope,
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
      .from(apiTokens)
      .innerJoin(users, eq(users.id, apiTokens.userId))
      .innerJoin(tenants, eq(tenants.id, apiTokens.tenantId))
      .innerJoin(memberships, and(eq(memberships.userId, apiTokens.userId), eq(memberships.tenantId, apiTokens.tenantId)))
      .where(and(eq(apiTokens.id, tokenId), eq(tenants.id, tenantId), isNull(apiTokens.revokedAt)));
    if (!row || !timingSafeEqual(Buffer.from(row.tokenHash), Buffer.from(sha256(token)))) return null;
    // Les jetons sont réservés à l'équipe : pas de portail client par jeton.
    if (row.role === 'customer') return null;
    await tx.update(apiTokens).set({ lastUsedAt: new Date().toISOString() }).where(eq(apiTokens.id, tokenId));
    const { tokenHash: _h, ...ctx } = row;
    return ctx;
  });
}
