import cookie from '@fastify/cookie';
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import type { Db } from './db/client';
import { type AuthContext, resolveSession, SESSION_COOKIE } from './lib/auth';
import { HttpError } from './lib/errors';
import { type SmsSender, smsFromEnv } from './lib/sms';
import { authRoutes } from './routes/auth';
import { catalogRoutes } from './routes/catalog';
import { customerRoutes } from './routes/customers';
import { dashboardRoutes } from './routes/dashboard';
import { deliveryRouteRoutes } from './routes/deliveryRoutes';
import { fulfillmentRoutes } from './routes/fulfillment';
import { hygieneRoutes } from './routes/hygiene';
import { integrationRoutes } from './routes/integrations';
import { invoiceRoutes } from './routes/invoices';
import { orderRoutes } from './routes/orders';
import { planningRoutes } from './routes/planning';
import { portalRoutes } from './routes/portal';
import { productionRoutes } from './routes/production';
import { seedCatalogRoutes } from './routes/seedCatalog';
import { settingsRoutes } from './routes/settings';
import { setupRoutes } from './routes/setup';
import { shelfRoutes } from './routes/shelves';
import { irrigationRoutes } from './routes/irrigation';
import { stockRoutes } from './routes/stock';
import { varietyRoutes } from './routes/varieties';
import { apiTokenRoutes } from './routes/apiTokens';
import { mcpRoutes } from './routes/mcp';
import { teamRoutes } from './routes/team';
import { resolveApiToken } from './lib/apiTokens';

declare module 'fastify' {
  interface FastifyInstance {
    db: Db;
    sms: SmsSender;
    fetchFn: typeof fetch;
    secureCookies: boolean;
    requireAuth: (req: FastifyRequest, reply: FastifyReply) => Promise<void>;
  }
  interface FastifyRequest {
    auth: AuthContext;
  }
}

export interface AppOptions {
  db: Db;
  secureCookies?: boolean;
  /** Derrière Caddy : l'adresse du client vient de X-Forwarded-For. */
  trustProxy?: boolean;
  logger?: boolean;
  /** Envoi des SMS d'alerte (par défaut : selon l'environnement). */
  sms?: SmsSender;
  /** Appels aux services externes (HubSpot, Brevo) ; remplaçable en test. */
  fetchFn?: typeof fetch;
}

export async function buildApp(opts: AppOptions) {
  // Journal : le jeton éventuellement placé dans l'adresse MCP n'est jamais écrit.
  const logger = opts.logger
    ? {
        serializers: {
          req: (req: { method: string; url: string; hostname?: string }) => ({
            method: req.method,
            url: req.url.replace(/\/mcp\/[^/?#]+/, '/mcp/***'),
            host: req.hostname,
          }),
        },
      }
    : false;
  const app = Fastify({ logger, maxParamLength: 200, trustProxy: opts.trustProxy ?? false });
  app.decorate('db', opts.db);
  app.decorate('sms', opts.sms ?? smsFromEnv());
  app.decorate('fetchFn', opts.fetchFn ?? fetch);
  app.decorate('secureCookies', opts.secureCookies ?? false);
  app.decorateRequest('auth', null as unknown as AuthContext);
  await app.register(cookie);

  app.decorate('requireAuth', async (req: FastifyRequest, reply: FastifyReply) => {
    // Jeton personnel (serveur MCP, scripts) : « Authorization: Bearer pt_… ».
    const bearer = req.headers.authorization?.match(/^Bearer\s+(pt_\S+)$/i)?.[1];
    if (bearer) {
      const t = await resolveApiToken(opts.db, bearer);
      if (!t) return reply.code(401).send({ error: 'unauthenticated' });
      if (t.scope === 'read' && req.method !== 'GET' && req.method !== 'HEAD') return reply.code(403).send({ error: 'read_only_token' });
      const { scope: _s, ...ctx } = t;
      req.auth = ctx;
      return;
    }
    const token = req.cookies[SESSION_COOKIE];
    const ctx = token ? await resolveSession(opts.db, token) : null;
    if (!ctx) return reply.code(401).send({ error: 'unauthenticated' });
    req.auth = ctx;
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof HttpError) return reply.code(err.statusCode).send({ error: err.code, ...err.details });
    // Erreurs de validation de Fastify (corps JSON illisible…)
    if (typeof err === 'object' && err && 'statusCode' in err && typeof err.statusCode === 'number' && err.statusCode < 500) {
      return reply.code(err.statusCode).send({ error: 'invalid_input' });
    }
    req.log.error(err);
    return reply.code(500).send({ error: 'internal' });
  });

  app.get('/health', async () => ({ ok: true }));
  await app.register(
    async (api) => {
      await api.register(authRoutes);
      await api.register(apiTokenRoutes);
      await api.register(teamRoutes);
      await api.register(mcpRoutes);
      await api.register(varietyRoutes);
      await api.register(productionRoutes);
      await api.register(shelfRoutes);
      await api.register(seedCatalogRoutes);
      await api.register(stockRoutes);
      await api.register(catalogRoutes);
      await api.register(customerRoutes);
      await api.register(orderRoutes);
      await api.register(planningRoutes);
      await api.register(portalRoutes);
      await api.register(fulfillmentRoutes);
      await api.register(settingsRoutes);
      await api.register(setupRoutes);
      await api.register(invoiceRoutes);
      await api.register(deliveryRouteRoutes);
      await api.register(hygieneRoutes);
      await api.register(irrigationRoutes);
      await api.register(integrationRoutes);
      await api.register(dashboardRoutes);
    },
    { prefix: '/api' },
  );
  return app;
}
