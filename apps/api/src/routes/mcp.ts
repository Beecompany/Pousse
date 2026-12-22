/**
 * Serveur MCP (décision Q19) : Claude interroge et pilote Pousse.
 * Transport « Streamable HTTP » sans état : chaque POST porte un message
 * JSON-RPC et reçoit sa réponse en JSON (pas de flux SSE).
 * Authentification par jeton personnel, en en-tête (Authorization: Bearer)
 * ou dans l'adresse (/mcp/<jeton>) pour les clients qui n'envoient pas d'en-tête.
 * Chaque outil appelle l'API REST avec le même jeton : mêmes règles, mêmes
 * contrôles de rôle et même isolation des producteurs.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { resolveApiToken, type TokenAuth } from '../lib/apiTokens';

const PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const SERVER_INFO = { name: 'pousse', title: 'Pousse (micropousses)', version: '0.1.0' };
const INSTRUCTIONS =
  "Pousse gère une ferme de micropousses : production (semis, plateaux, étagères, arrosage automatique), commandes, livraisons, factures, stocks et hygiène. " +
  'Les montants sont en CHF hors TVA sauf mention contraire ; les dates au format AAAA-MM-JJ, fuseau Europe/Zurich. ' +
  "Avant de créer une commande ou des semis, montrez le détail à l'utilisateur et attendez son accord.";

type Json = Record<string, unknown>;
type Call = (method: 'GET' | 'POST', url: string, payload?: unknown) => Promise<unknown>;

interface Tool {
  name: string;
  title: string;
  description: string;
  inputSchema: Json;
  write?: boolean;
  run: (args: Json, call: Call) => Promise<unknown>;
}

const date = { type: 'string', format: 'date', description: 'AAAA-MM-JJ' };
const obj = (properties: Json = {}, required: string[] = []) => ({ type: 'object', properties, required, additionalProperties: false });
const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined);
const qs = (q: Record<string, string | undefined>) => {
  const p = new URLSearchParams(Object.entries(q).filter((e): e is [string, string] => Boolean(e[1])));
  return p.size ? `?${p}` : '';
};
const norm = (s: string) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim();

/** Trouve un élément par identifiant ou par nom (exact, puis partiel, sans accents). */
function pick<T extends { id: string; name: string }>(list: T[], key: string, what: string): T {
  const k = norm(key);
  const found = list.filter((x) => x.id === key || norm(x.name) === k);
  const loose = found.length ? found : list.filter((x) => norm(x.name).includes(k));
  if (loose.length === 1) return loose[0]!;
  if (!loose.length) throw new ToolError(`${what} introuvable : « ${key} ».`);
  throw new ToolError(`${what} ambigu : « ${key} » correspond à ${loose.map((x) => x.name).join(', ')}.`);
}

class ToolError extends Error {}

const TOOLS: Tool[] = [
  {
    name: 'get_dashboard',
    title: 'Tableau de bord',
    description: "Chiffre d'affaires, coûts, marge brute, coût de revient par variété, marges par variété et par client, encours, comparaison au business plan. Par défaut : mois en cours.",
    inputSchema: obj({ from: date, to: date }),
    run: (a, call) => call('GET', `/dashboard${qs({ from: str(a.from), to: str(a.to) })}`),
  },
  {
    name: 'get_monthly_figures',
    title: 'Évolution mensuelle',
    description: 'Série mensuelle (13 derniers mois par défaut) : CA, coûts, marge, plateaux récoltés et objectifs du business plan.',
    inputSchema: obj({ from: date, to: date }),
    run: (a, call) => call('GET', `/dashboard/monthly${qs({ from: str(a.from), to: str(a.to) })}`),
  },
  {
    name: 'list_orders',
    title: 'Commandes',
    description: 'Commandes par date de livraison (par défaut : aujourd’hui à J+14), avec leurs lignes. Filtre facultatif par client (nom ou identifiant).',
    inputSchema: obj({ from: date, to: date, customer: { type: 'string' } }),
    run: async (a, call) => {
      const customerId = str(a.customer) ? pick(await customersOf(call), str(a.customer)!, 'Client').id : undefined;
      return call('GET', `/orders${qs({ from: str(a.from), to: str(a.to), customerId, withLines: '1' })}`);
    },
  },
  {
    name: 'list_customers_and_products',
    title: 'Clients et produits',
    description: 'Clients actifs (nom, ville, zone) et produits du catalogue (nom, unité, poids net), pour préparer une commande.',
    inputSchema: obj(),
    run: async (_a, call) => ({
      customers: (await customersOf(call)).map((c) => ({ id: c.id, name: c.name, city: c.city, zone: c.zone ?? null })),
      products: (await productsOf(call)).map((p) => ({ id: p.id, name: p.name, unit: p.unit, netGrams: p.netGrams })),
    }),
  },
  {
    name: 'create_order',
    title: 'Créer une commande',
    description: "Crée une commande au prix du client. Client et produits par nom ou identifiant. N'appeler qu'après accord explicite de l'utilisateur sur le détail.",
    write: true,
    inputSchema: obj(
      {
        customer: { type: 'string', description: 'Nom ou identifiant du client' },
        deliveryDate: date,
        lines: {
          type: 'array',
          minItems: 1,
          items: obj({ product: { type: 'string' }, quantity: { type: 'number', exclusiveMinimum: 0 } }, ['product', 'quantity']),
        },
        note: { type: 'string' },
      },
      ['customer', 'deliveryDate', 'lines'],
    ),
    run: async (a, call) => {
      const customer = pick(await customersOf(call), String(a.customer), 'Client');
      const products = await productsOf(call);
      const lines = (a.lines as Array<{ product: string; quantity: number }>).map((l) => ({
        productId: pick(products, String(l.product), 'Produit').id,
        quantity: l.quantity,
      }));
      return call('POST', '/orders', { customerId: customer.id, deliveryDate: a.deliveryDate, lines, note: str(a.note) ?? null });
    },
  },
  {
    name: 'get_tasks',
    title: 'Tâches du jour',
    description: 'Étapes de culture à faire à une date (trempage, semis, mise en lumière, récolte), retards compris. Par défaut : aujourd’hui.',
    inputSchema: obj({ date }),
    run: (a, call) => call('GET', `/tasks${qs({ date: str(a.date) })}`),
  },
  {
    name: 'get_sowing_suggestions',
    title: 'Semis à prévoir',
    description: 'Plateaux à semer pour couvrir les commandes fermes et récurrentes (réserve par variété comprise), et sur demande les ventes prévues non commandées, moins les plateaux déjà semés. Par défaut : récoltes des 21 prochains jours.',
    inputSchema: obj({ from: date, to: date, includeForecast: { type: 'boolean', description: 'Ajouter la part prévue mais pas encore commandée' } }),
    run: (a, call) => call('GET', `/planning/suggestions${qs({ from: str(a.from), to: str(a.to), forecast: a.includeForecast ? '1' : undefined })}`),
  },
  {
    name: 'get_sales_forecast',
    title: 'Prévision des ventes',
    description: 'Ventes prévues par jour de livraison et variété (moyenne pondérée des 8 dernières semaines, même jour de semaine, corrigée de la tendance), comparées aux commandes déjà reçues. Par défaut : les 14 prochains jours.',
    inputSchema: obj({ from: date, to: date }),
    run: (a, call) => call('GET', `/forecast${qs({ from: str(a.from), to: str(a.to) })}`),
  },
  {
    name: 'schedule_sowings',
    title: 'Planifier des semis',
    description: "Crée des semis (plateaux à étiqueter) pour des dates de récolte. Variété par nom ou identifiant. N'appeler qu'après accord explicite de l'utilisateur.",
    write: true,
    inputSchema: obj(
      {
        items: {
          type: 'array',
          minItems: 1,
          items: obj({ variety: { type: 'string' }, harvestDate: date, trays: { type: 'integer', minimum: 1, maximum: 500 } }, ['variety', 'harvestDate', 'trays']),
        },
      },
      ['items'],
    ),
    run: async (a, call) => {
      const vs = (await call('GET', '/varieties')) as Array<{ id: string; name: string }>;
      const items = (a.items as Array<{ variety: string; harvestDate: string; trays: number }>).map((i) => ({
        varietyId: pick(vs, String(i.variety), 'Variété').id,
        harvestDate: i.harvestDate,
        trays: i.trays,
      }));
      return call('POST', '/planning/apply', { items });
    },
  },
  {
    name: 'get_stock_alerts',
    title: 'Alertes de stock',
    description: 'Articles sous le seuil ou en rupture prévue sur 14 jours (semences, substrat, emballages, étiquettes).',
    inputSchema: obj(),
    run: async (_a, call) => {
      const s = (await call('GET', '/stock')) as { forecastDays: number; items: Array<{ level: string } & Json> };
      return {
        forecastDays: s.forecastDays,
        alerts: s.items
          .filter((i) => i.level !== 'ok')
          .map((i) => ({ name: i.name, kind: i.kind, unit: i.unit, usable: i.usable, plannedConsumption: i.plannedConsumption, alertThreshold: i.alertThreshold, level: i.level })),
      };
    },
  },
  {
    name: 'get_hygiene_status',
    title: 'Hygiène et capteurs',
    description: 'Contrôles d’hygiène dus aujourd’hui et état des capteurs (dernière valeur, alertes en cours).',
    inputSchema: obj(),
    run: async (_a, call) => ({ checklists: await call('GET', '/hygiene/today'), sensors: await call('GET', '/sensors') }),
  },
  {
    name: 'get_irrigation_status',
    title: 'Arrosage automatique',
    description: "État de l'arrosage par niveau d'étagère : dernier et prochain arrosage, niveaux en nettoyage, anomalies à traiter (pas d'eau, pas de vidange, fuite), cartes hors ligne.",
    inputSchema: obj(),
    run: async (_a, call) => call('GET', '/irrigation'),
  },
  {
    name: 'water_level_now',
    title: 'Arroser un niveau maintenant',
    description: "Demande un arrosage manuel d'un niveau d'étagère (nom « CF2 · E1 · niveau 3 » ou identifiant). La carte le prend en moins d'une minute. N'appeler qu'après accord explicite de l'utilisateur.",
    write: true,
    inputSchema: obj({ level: { type: 'string' }, holdMinutes: { type: 'integer', minimum: 1, maximum: 30 } }, ['level']),
    run: async (a, call) => {
      const st = (await call('GET', '/irrigation')) as { levels: Array<{ id: string; name: string }> };
      const l = pick(st.levels, String(a.level), 'Niveau');
      return call('POST', `/irrigation/levels/${l.id}/water`, a.holdMinutes ? { holdMinutes: a.holdMinutes } : {});
    },
  },
  {
    name: 'list_open_invoices',
    title: 'Factures ouvertes',
    description: 'Factures émises non soldées (montant restant, échéance, relances).',
    inputSchema: obj({ customer: { type: 'string' } }),
    run: async (a, call) => {
      const customerId = str(a.customer) ? pick(await customersOf(call), str(a.customer)!, 'Client').id : undefined;
      return call('GET', `/invoices${qs({ status: 'open', customerId })}`);
    },
  },
];

const customersOf = (call: Call) => call('GET', '/customers') as Promise<Array<{ id: string; name: string; city: string; zone?: string | null; active?: boolean }>>;
const productsOf = (call: Call) => call('GET', '/products') as Promise<Array<{ id: string; name: string; unit: string; netGrams: number }>>;

const rpcError = (id: unknown, code: number, message: string) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });

export async function mcpRoutes(app: FastifyInstance) {
  async function authOf(req: FastifyRequest<{ Params: { token?: string } }>): Promise<{ auth: TokenAuth; token: string } | null> {
    const token = req.params.token ?? req.headers.authorization?.match(/^Bearer\s+(\S+)$/i)?.[1];
    if (!token) return null;
    const auth = await resolveApiToken(app.db, token);
    return auth ? { auth, token } : null;
  }

  async function handle(req: FastifyRequest<{ Params: { token?: string } }>, reply: FastifyReply) {
    const who = await authOf(req);
    if (!who) {
      reply.header('WWW-Authenticate', 'Bearer realm="pousse"');
      return reply.code(401).send({ error: 'unauthenticated' });
    }
    const call: Call = async (method, url, payload) => {
      const res = await app.inject({
        method,
        url: `/api${url}`,
        headers: { authorization: `Bearer ${who.token}` },
        ...(payload !== undefined ? { payload: payload as object } : {}),
      });
      const body = res.body ? (res.headers['content-type']?.toString().includes('json') ? res.json() : res.body) : null;
      if (res.statusCode >= 400) {
        const code = (body as { error?: string } | null)?.error ?? String(res.statusCode);
        throw new ToolError(`Refusé par Pousse (${res.statusCode}) : ${code}${(body as { issues?: unknown })?.issues ? ` ${JSON.stringify((body as { issues: unknown }).issues)}` : ''}`);
      }
      return body;
    };

    const one = async (msg: Json): Promise<Json | null> => {
      if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return rpcError(msg?.id, -32600, 'Invalid Request');
      const isNotification = !('id' in msg);
      const params = (msg.params ?? {}) as Json;
      const ok = (result: unknown) => (isNotification ? null : { jsonrpc: '2.0', id: msg.id, result });
      switch (msg.method) {
        case 'initialize': {
          const asked = String(params.protocolVersion ?? '');
          return ok({
            protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
            capabilities: { tools: { listChanged: false } },
            serverInfo: SERVER_INFO,
            instructions: `${INSTRUCTIONS} Connecté à « ${who.auth.tenantName} » en tant que ${who.auth.name} (${who.auth.role}, jeton ${who.auth.scope === 'write' ? 'lecture et écriture' : 'lecture seule'}).`,
          });
        }
        case 'ping':
          return ok({});
        case 'tools/list':
          return ok({
            tools: TOOLS.filter((t) => !t.write || who.auth.scope === 'write').map((t) => ({
              name: t.name,
              title: t.title,
              description: t.description,
              inputSchema: t.inputSchema,
              annotations: { title: t.title, readOnlyHint: !t.write, destructiveHint: false, openWorldHint: false },
            })),
          });
        case 'tools/call': {
          const tool = TOOLS.find((t) => t.name === params.name);
          if (!tool) return rpcError(msg.id, -32602, `Unknown tool: ${String(params.name)}`);
          if (tool.write && who.auth.scope !== 'write') {
            return ok({ content: [{ type: 'text', text: 'Ce jeton est en lecture seule : action refusée.' }], isError: true });
          }
          try {
            const result = await tool.run((params.arguments ?? {}) as Json, call);
            const text = JSON.stringify(result);
            return ok({
              content: [{ type: 'text', text }],
              ...(result && typeof result === 'object' && !Array.isArray(result) ? { structuredContent: result } : {}),
            });
          } catch (e) {
            if (e instanceof ToolError) return ok({ content: [{ type: 'text', text: e.message }], isError: true });
            req.log.error(e);
            return ok({ content: [{ type: 'text', text: 'Erreur interne de Pousse.' }], isError: true });
          }
        }
        default:
          if (isNotification) return null;
          return rpcError(msg.id, -32601, `Method not found: ${msg.method}`);
      }
    };

    const body = req.body as Json | Json[] | undefined;
    if (!body || typeof body !== 'object') return reply.code(400).send(rpcError(null, -32700, 'Parse error'));
    if (Array.isArray(body)) {
      const out = (await Promise.all(body.map(one))).filter(Boolean);
      return out.length ? reply.send(out) : reply.code(202).send();
    }
    const res = await one(body);
    return res ? reply.send(res) : reply.code(202).send();
  }

  const notAllowed = async (_req: FastifyRequest, reply: FastifyReply) => reply.code(405).header('Allow', 'POST').send({ error: 'method_not_allowed' });
  app.post('/mcp', handle);
  app.post('/mcp/:token', handle);
  app.get('/mcp', notAllowed);
  app.get('/mcp/:token', notAllowed);
  app.delete('/mcp', notAllowed);
}

