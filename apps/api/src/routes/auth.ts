import { loginSchema } from '@pousse/shared';
import { asc, eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { memberships, users } from '../db/schema';
import { createSession, deleteSession, SESSION_COOKIE, SESSION_DAYS, verifyPassword } from '../lib/auth';

export async function authRoutes(app: FastifyInstance) {
  app.post('/auth/login', async (req, reply) => {
    const body = loginSchema.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'invalid_input' });
    const [user] = await app.db
      .select()
      .from(users)
      .where(eq(sql`lower(${users.email})`, body.data.email.toLowerCase()))
      .limit(1);
    if (!user || !(await verifyPassword(user.passwordHash, body.data.password))) {
      return reply.code(401).send({ error: 'invalid_credentials' });
    }
    // Premier producteur de l'utilisateur ; le changement de producteur viendra avec le multi-fermes.
    const [membership] = await app.db
      .select()
      .from(memberships)
      .where(eq(memberships.userId, user.id))
      .orderBy(asc(memberships.createdAt))
      .limit(1);
    if (!membership) return reply.code(403).send({ error: 'no_tenant' });
    const { token } = await createSession(app.db, user.id, membership.tenantId);
    reply.setCookie(SESSION_COOKIE, token, {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      secure: app.secureCookies,
      maxAge: SESSION_DAYS * 86_400,
    });
    return { ok: true };
  });

  app.post('/auth/logout', async (req, reply) => {
    const token = req.cookies[SESSION_COOKIE];
    if (token) await deleteSession(app.db, token);
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  });

  app.get('/auth/me', { preHandler: app.requireAuth }, async (req) => req.auth);
}
