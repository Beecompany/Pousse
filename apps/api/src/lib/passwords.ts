import { and, eq, ne } from 'drizzle-orm';
import type { Db } from '../db/client';
import { memberships, sessions, users } from '../db/schema';
import { hashPassword } from './auth';
import { HttpError } from './errors';

/**
 * Nouveau mot de passe donné par le dirigeant. Refusé si le compte sert aussi
 * à une autre ferme : sinon un dirigeant pourrait y prendre la main.
 */
export async function resetPassword(db: Db, tenantId: string, userId: string, kind: 'team' | 'customer', password: string) {
  const passwordHash = await hashPassword(password);
  await db.transaction(async (tx) => {
    const [m] = await tx
      .select({ userId: memberships.userId })
      .from(memberships)
      .where(and(eq(memberships.tenantId, tenantId), eq(memberships.userId, userId), (kind === 'customer' ? eq : ne)(memberships.role, 'customer')));
    if (!m) throw new HttpError(404, 'not_found');
    const [elsewhere] = await tx
      .select({ userId: memberships.userId })
      .from(memberships)
      .where(and(eq(memberships.userId, userId), ne(memberships.tenantId, tenantId)))
      .limit(1);
    if (elsewhere) throw new HttpError(409, 'shared_account');
    await tx.update(users).set({ passwordHash }).where(eq(users.id, userId));
    await tx.delete(sessions).where(eq(sessions.userId, userId));
  });
  return { ok: true };
}
