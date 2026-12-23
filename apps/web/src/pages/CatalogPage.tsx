import { gramsPerUnit, PRODUCT_UNITS, type ProductUnit } from '@pousse/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../lib/api';
import { chf, errorText, type PriceList, type Product, usePriceLists, useProducts } from '../lib/sales';
import { useStock } from '../lib/stock';
import { useVarieties } from '../lib/varieties';

export function CatalogPage({ canEdit }: { canEdit: boolean }) {
  const { t } = useTranslation();
  const products = useProducts();
  const lists = usePriceLists();
  const varieties = useVarieties();
  const [editingProduct, setEditingProduct] = useState<Product | 'new' | null>(null);
  const [editingList, setEditingList] = useState<PriceList | 'new' | null>(null);
  const vname = (id: string) => varieties.data?.find((v) => v.id === id)?.name ?? '?';

  return (
    <section>
      <h1>{t('catalog.title')}</h1>
      <div className="row">
        <h2>{t('catalog.products')}</h2>
        {canEdit && !editingProduct && <button onClick={() => setEditingProduct('new')}>{t('catalog.newProduct')}</button>}
      </div>
      {editingProduct && <ProductForm product={editingProduct === 'new' ? null : editingProduct} onDone={() => setEditingProduct(null)} />}
      {products.data?.length === 0 && <p className="muted">{t('catalog.noProducts')}</p>}
      {products.data && products.data.length > 0 && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{t('catalog.f.sku')}</th>
                <th>{t('catalog.f.name')}</th>
                <th>{t('catalog.f.unit')}</th>
                <th className="num">{t('catalog.f.netGrams')}</th>
                <th className="num">{t('catalog.f.vatRate')}</th>
                <th>{t('catalog.f.components')}</th>
                {canEdit && <th />}
              </tr>
            </thead>
            <tbody>
              {products.data.map((p) => (
                <tr key={p.id} className={p.active ? '' : 'dim'}>
                  <td>{p.sku}</td>
                  <td>{p.name}</td>
                  <td>{t(`units.${p.unit}`)}</td>
                  <td className="num">{p.netGrams}</td>
                  <td className="num">{p.vatRate} %</td>
                  <td className="wrap">{p.components.map((c) => `${vname(c.varietyId)} ${c.sharePercent} %`).join(', ')}</td>
                  {canEdit && <td><button className="link" onClick={() => setEditingProduct(p)}>{t('common.edit')}</button></td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="row" style={{ marginTop: '2rem' }}>
        <h2>{t('catalog.priceLists')}</h2>
        {canEdit && !editingList && <button onClick={() => setEditingList('new')}>{t('catalog.newPriceList')}</button>}
      </div>
      {editingList && <PriceListForm list={editingList === 'new' ? null : editingList} onDone={() => setEditingList(null)} />}
      {lists.data?.length === 0 && <p className="muted">{t('catalog.noLists')}</p>}
      {lists.data && lists.data.length > 0 && products.data && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{t('catalog.f.name')}</th>
                {lists.data.map((l) => (
                  <th key={l.id} className="num">
                    {l.name} {canEdit && <button className="link" onClick={() => setEditingList(l)}>{t('common.edit')}</button>}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {products.data.filter((p) => p.active).map((p) => (
                <tr key={p.id}>
                  <td>{p.name}</td>
                  {lists.data.map((l) => {
                    const price = l.prices.find((x) => x.productId === p.id);
                    return <td key={l.id} className="num">{price ? chf(price.unitPrice) : '–'}</td>;
                  })}
                </tr>
              ))}
              <tr>
                <td className="muted">{t('catalog.f.discounts')}</td>
                {lists.data.map((l) => (
                  <td key={l.id} className="num muted small">
                    {l.discounts.map((d) => t('portal.discount', { qty: d.minQuantity, pct: d.percent })).join(' · ') || '–'}
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export function ProductForm({ product, vatRate = 2.6, onDone }: { product: Product | null; vatRate?: number; onDone: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const varieties = useVarieties();
  const [p, setP] = useState({
    name: product?.name ?? '',
    sku: product?.sku ?? '',
    unit: (product?.unit ?? 'box') as ProductUnit,
    netGrams: product?.netGrams ?? 50,
    vatRate: product?.vatRate ?? vatRate,
    description: product?.description ?? '',
    active: product?.active ?? true,
    packagingItemId: product?.packagingItemId ?? '',
    components: product?.components ?? [{ varietyId: '', sharePercent: 100 }],
  });
  const stock = useStock();
  const countable = p.unit === 'box' || p.unit === 'piece';
  const packagings = stock.data?.items.filter((i) => i.kind !== 'seed' && i.kind !== 'substrate' && (i.active || i.id === p.packagingItemId)) ?? [];
  const save = useMutation({
    mutationFn: () => {
      const json = { ...p, components: p.components.filter((c) => c.varietyId), netGrams: gramsPerUnit(p.unit, p.netGrams), packagingItemId: countable ? p.packagingItemId || null : null };
      return product ? api(`/products/${product.id}`, { method: 'PUT', json }) : api('/products', { method: 'POST', json });
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['products'] });
      onDone();
    },
  });
  const setComp = (i: number, patch: Partial<{ varietyId: string; sharePercent: number }>) =>
    setP({ ...p, components: p.components.map((c, j) => (j === i ? { ...c, ...patch } : c)) });

  return (
    <form className="card grid-form" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
      <label className="wide">{t('catalog.f.name')}<input value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} required /></label>
      <label>{t('catalog.f.sku')}<input value={p.sku} onChange={(e) => setP({ ...p, sku: e.target.value })} required /></label>
      <label>{t('catalog.f.unit')}
        <select value={p.unit} onChange={(e) => setP({ ...p, unit: e.target.value as ProductUnit })}>
          {PRODUCT_UNITS.map((u) => <option key={u} value={u}>{t(`units.${u}`)}</option>)}
        </select>
      </label>
      <label>{t('catalog.f.netGrams')}<input type="number" min={1} step="any" value={gramsPerUnit(p.unit, p.netGrams)} disabled={p.unit === 'bulk_kg'} onChange={(e) => setP({ ...p, netGrams: Number(e.target.value) })} /></label>
      <label>{t('catalog.f.vatRate')}<input type="number" min={0} step="0.1" value={p.vatRate} onChange={(e) => setP({ ...p, vatRate: Number(e.target.value) })} /></label>
      {countable && (
        <label>{t('catalog.f.packaging')}
          <select value={p.packagingItemId} onChange={(e) => setP({ ...p, packagingItemId: e.target.value })}>
            <option value="">{t('catalog.f.noPackaging')}</option>
            {packagings.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
          </select>
        </label>
      )}
      <label className="wide">{t('catalog.f.description')}<input value={p.description} onChange={(e) => setP({ ...p, description: e.target.value })} /></label>
      <div className="wide lines">
        <strong>{t('catalog.f.components')}</strong>
        {p.components.map((c, i) => (
          <div className="line" key={i}>
            <select value={c.varietyId} onChange={(e) => setComp(i, { varietyId: e.target.value })} aria-label={t('catalog.f.variety')}>
              <option value="">—</option>
              {varieties.data?.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
            </select>
            <input type="number" min={1} max={100} value={c.sharePercent} onChange={(e) => setComp(i, { sharePercent: Number(e.target.value) })} aria-label={t('catalog.f.share')} />
            <button type="button" className="link" onClick={() => setP({ ...p, components: p.components.filter((_, j) => j !== i) })}>{t('common.delete')}</button>
          </div>
        ))}
        <button type="button" className="secondary" onClick={() => setP({ ...p, components: [...p.components, { varietyId: '', sharePercent: 0 }] })}>{t('catalog.f.addComponent')}</button>
      </div>
      <label className="check"><input type="checkbox" checked={p.active} onChange={(e) => setP({ ...p, active: e.target.checked })} />{t('catalog.f.active')}</label>
      {save.isError && <p className="error wide">{errorText(t, save.error)}</p>}
      <div className="actions wide">
        <button type="button" className="secondary" onClick={onDone}>{t('common.cancel')}</button>
        <button disabled={save.isPending}>{t('common.save')}</button>
      </div>
    </form>
  );
}

export function PriceListForm({ list, defaultName = '', onDone }: { list: PriceList | null; defaultName?: string; onDone: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const products = useProducts();
  const [name, setName] = useState(list?.name ?? defaultName);
  const [prices, setPrices] = useState<Record<string, string>>(
    Object.fromEntries((list?.prices ?? []).map((p) => [p.productId, String(p.unitPrice)])),
  );
  const [discounts, setDiscounts] = useState(list?.discounts ?? []);
  const save = useMutation({
    mutationFn: () => {
      const json = {
        name,
        prices: Object.entries(prices).filter(([, v]) => v !== '').map(([productId, v]) => ({ productId, unitPrice: Number(v) })),
        discounts: discounts.filter((d) => d.minQuantity > 0),
      };
      return list ? api(`/price-lists/${list.id}`, { method: 'PUT', json }) : api('/price-lists', { method: 'POST', json });
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['price-lists'] });
      onDone();
    },
  });
  return (
    <form className="card grid-form" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
      <label className="wide">{t('catalog.f.listName')}<input value={name} onChange={(e) => setName(e.target.value)} required /></label>
      {products.data?.filter((p) => p.active).map((p) => (
        <label key={p.id}>{p.name}
          <input type="number" min={0} step="0.05" value={prices[p.id] ?? ''} placeholder={t('catalog.f.unitPrice')}
            onChange={(e) => setPrices({ ...prices, [p.id]: e.target.value })} />
        </label>
      ))}
      <div className="wide lines">
        <strong>{t('catalog.f.discounts')}</strong>
        {discounts.map((d, i) => (
          <div className="line three" key={i}>
            <select value={d.productId ?? ''} onChange={(e) => setDiscounts(discounts.map((x, j) => (j === i ? { ...x, productId: e.target.value || null } : x)))}>
              <option value="">{t('catalog.f.allProducts')}</option>
              {products.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            <input type="number" min={1} value={d.minQuantity} aria-label={t('catalog.f.minQuantity')} placeholder={t('catalog.f.minQuantity')}
              onChange={(e) => setDiscounts(discounts.map((x, j) => (j === i ? { ...x, minQuantity: Number(e.target.value) } : x)))} />
            <input type="number" min={0} max={100} value={d.percent} aria-label={t('catalog.f.percent')} placeholder={t('catalog.f.percent')}
              onChange={(e) => setDiscounts(discounts.map((x, j) => (j === i ? { ...x, percent: Number(e.target.value) } : x)))} />
            <button type="button" className="link" onClick={() => setDiscounts(discounts.filter((_, j) => j !== i))}>{t('common.delete')}</button>
          </div>
        ))}
        <button type="button" className="secondary" onClick={() => setDiscounts([...discounts, { productId: null, minQuantity: 10, percent: 5 }])}>{t('catalog.f.addDiscount')}</button>
      </div>
      {save.isError && <p className="error wide">{errorText(t, save.error)}</p>}
      <div className="actions wide">
        <button type="button" className="secondary" onClick={onDone}>{t('common.cancel')}</button>
        <button disabled={save.isPending}>{t('common.save')}</button>
      </div>
    </form>
  );
}
