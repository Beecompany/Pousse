import { priceListInputSchema, productInputSchema, STAFF_ROLES } from '@pousse/shared';
import { asc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { type Tx, withTenant } from '../db/client';
import { priceListItems, priceLists, productComponents, products, volumeDiscounts } from '../db/schema';
import { HttpError } from '../lib/errors';

const isUniqueViolation = (e: unknown) =>
  typeof e === 'object' && e !== null && 'cause' in e && (e.cause as { code?: string })?.code === '23505';

/** Produits, mélanges et grilles de prix (M2, M6). Écriture réservée au dirigeant. */
export async function catalogRoutes(app: FastifyInstance) {
  app.addHook('preHandler', app.requireAuth);
  app.addHook('preHandler', async (req) => {
    if (!STAFF_ROLES.includes(req.auth.role)) throw new HttpError(403, 'forbidden');
    if (req.method !== 'GET' && req.auth.role !== 'owner') throw new HttpError(403, 'forbidden');
  });

  app.get('/products', async (req) =>
    withTenant(app.db, req.auth.tenantId, async (tx) => {
      const list = await tx.select().from(products).orderBy(asc(products.name));
      const comps = await tx.select().from(productComponents);
      return list.map((p) => ({
        ...p,
        components: comps.filter((c) => c.productId === p.id).map(({ varietyId, sharePercent }) => ({ varietyId, sharePercent })),
      }));
    }),
  );

  const saveProduct = async (tx: Tx, id: string | null, raw: unknown) => {
    const body = productInputSchema.safeParse(raw);
    if (!body.success) throw new HttpError(400, 'invalid_input', { issues: body.error.issues });
    const { components, ...data } = body.data;
    try {
      const [p] = id
        ? await tx.update(products).set(data).where(eq(products.id, id)).returning()
        : await tx.insert(products).values(data).returning();
      if (!p) throw new HttpError(404, 'not_found');
      await tx.delete(productComponents).where(eq(productComponents.productId, p.id));
      await tx.insert(productComponents).values(components.map((c) => ({ ...c, productId: p.id })));
      return { ...p, components };
    } catch (e) {
      if (isUniqueViolation(e)) throw new HttpError(409, 'duplicate_sku');
      throw e;
    }
  };

  app.post('/products', async (req, reply) => {
    const row = await withTenant(app.db, req.auth.tenantId, (tx) => saveProduct(tx, null, req.body));
    return reply.code(201).send(row);
  });
  app.put<{ Params: { id: string } }>('/products/:id', async (req) =>
    withTenant(app.db, req.auth.tenantId, (tx) => saveProduct(tx, req.params.id, req.body)),
  );

  app.get('/price-lists', async (req) =>
    withTenant(app.db, req.auth.tenantId, async (tx) => {
      const lists = await tx.select().from(priceLists).orderBy(asc(priceLists.name));
      const items = await tx.select().from(priceListItems);
      const discounts = await tx.select().from(volumeDiscounts);
      return lists.map((l) => ({
        ...l,
        prices: items.filter((i) => i.priceListId === l.id).map(({ productId, unitPrice }) => ({ productId, unitPrice })),
        discounts: discounts
          .filter((d) => d.priceListId === l.id)
          .map(({ productId, minQuantity, percent }) => ({ productId, minQuantity, percent })),
      }));
    }),
  );

  const savePriceList = async (tx: Tx, id: string | null, raw: unknown) => {
    const body = priceListInputSchema.safeParse(raw);
    if (!body.success) throw new HttpError(400, 'invalid_input', { issues: body.error.issues });
    const { prices, discounts, name } = body.data;
    const [l] = id
      ? await tx.update(priceLists).set({ name }).where(eq(priceLists.id, id)).returning()
      : await tx.insert(priceLists).values({ name }).returning();
    if (!l) throw new HttpError(404, 'not_found');
    await tx.delete(priceListItems).where(eq(priceListItems.priceListId, l.id));
    await tx.delete(volumeDiscounts).where(eq(volumeDiscounts.priceListId, l.id));
    if (prices.length) await tx.insert(priceListItems).values(prices.map((p) => ({ ...p, priceListId: l.id })));
    if (discounts.length) await tx.insert(volumeDiscounts).values(discounts.map((d) => ({ ...d, priceListId: l.id })));
    return { ...l, prices, discounts };
  };

  app.post('/price-lists', async (req, reply) => {
    const row = await withTenant(app.db, req.auth.tenantId, (tx) => savePriceList(tx, null, req.body));
    return reply.code(201).send(row);
  });
  app.put<{ Params: { id: string } }>('/price-lists/:id', async (req) =>
    withTenant(app.db, req.auth.tenantId, (tx) => savePriceList(tx, req.params.id, req.body)),
  );
}
