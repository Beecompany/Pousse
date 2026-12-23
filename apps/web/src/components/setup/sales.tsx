import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { api } from '../../lib/api';
import { type Customer, errorText, type PriceList, type Product, useCustomers, usePriceLists, useProducts } from '../../lib/sales';
import { useStock } from '../../lib/stock';
import { useVarieties } from '../../lib/varieties';
import { PriceListForm, ProductForm } from '../../pages/CatalogPage';
import { CustomerForm } from '../../pages/CustomersPage';
import { Editing, Existing, type StepProps } from './common';

/** Taux réduit alimentaire : 2,6 % en Suisse, 5,5 % en France. */
const foodVat = (country: 'CH' | 'FR') => (country === 'FR' ? 5.5 : 2.6);

export function ProductsStep({ me }: StepProps) {
  const { t } = useTranslation();
  const products = useProducts();
  const varieties = useVarieties();
  const [editing, setEditing] = useState<Product | 'new' | null>(null);
  if (!products.data || !varieties.data) return null;
  if (editing) return <Editing><ProductForm product={editing === 'new' ? null : editing} vatRate={foodVat(me.country)} onDone={() => setEditing(null)} /></Editing>;
  const active = products.data.filter((p) => p.active);
  const without = varieties.data.filter((v) => v.active && !active.some((p) => p.components.some((c) => c.varietyId === v.id)));
  return (
    <>
      <Existing
        rows={active.map((p) => ({
          id: p.id,
          title: <strong>{p.name}</strong>,
          detail: `${p.sku} · ${t(`units.${p.unit}`)}, ${p.netGrams} g`,
          action: <button className="link" onClick={() => setEditing(p)}>{t('common.edit')}</button>,
        }))}
      />
      {without.length > 0 && <BoxesForm key={without.map((v) => v.id).join()} varieties={without} vatRate={foodVat(me.country)} taken={products.data.map((p) => p.sku)} />}
      <button className="secondary" onClick={() => setEditing('new')}>{t('setup.products.other')}</button>
    </>
  );
}

/** Une boîte par variété, créées ensemble ; les mélanges se saisissent à part. */
function BoxesForm({ varieties, vatRate, taken }: { varieties: Array<{ id: string; name: string; code: string }>; vatRate: number; taken: string[] }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const stock = useStock();
  const [picked, setPicked] = useState<string[]>(varieties.map((v) => v.id));
  const [grams, setGrams] = useState(50);
  const [vat, setVat] = useState(vatRate);
  const [packaging, setPackaging] = useState('');
  const packagings = stock.data?.items.filter((i) => i.kind === 'packaging' && i.active) ?? [];
  const sku = (code: string) => {
    const base = `${code}-${String(grams).replace(/\D/g, '')}`;
    let s = base;
    for (let n = 2; taken.includes(s); n++) s = `${base}-${n}`;
    return s;
  };
  const create = useMutation({
    mutationFn: async () => {
      for (const v of varieties.filter((x) => picked.includes(x.id))) {
        await api('/products', {
          method: 'POST',
          json: { name: `${v.name} ${grams} g`, sku: sku(v.code), unit: 'box', netGrams: grams, vatRate: vat, packagingItemId: packaging || null, components: [{ varietyId: v.id, sharePercent: 100 }] },
        });
      }
    },
    // Même après une erreur en cours de route : les boîtes déjà créées sortent de la liste.
    onSettled: () => qc.invalidateQueries({ queryKey: ['products'] }),
  });
  return (
    <form className="card grid-form" onSubmit={(e) => { e.preventDefault(); create.mutate(); }}>
      <strong className="wide">{t('setup.products.boxes')}</strong>
      <label>{t('catalog.f.netGrams')}<input type="number" min={1} step="any" required value={grams || ''} onChange={(e) => setGrams(Number(e.target.value))} /></label>
      <label>{t('catalog.f.vatRate')}<input type="number" min={0} max={30} step="0.1" required value={vat} onChange={(e) => setVat(Number(e.target.value))} /></label>
      <label>{t('catalog.f.packaging')}
        <select value={packaging} onChange={(e) => setPackaging(e.target.value)}>
          <option value="">{t('catalog.f.noPackaging')}</option>
          {packagings.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
        </select>
      </label>
      <ul className="setup-list wide">
        {varieties.map((v) => (
          <li key={v.id}>
            <label className="check">
              <input type="checkbox" className="row-check" checked={picked.includes(v.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, v.id] : picked.filter((x) => x !== v.id))} />
              <span><strong>{v.name} {grams || '…'} g</strong> <span className="muted small">· {sku(v.code)}</span></span>
            </label>
          </li>
        ))}
      </ul>
      {create.isError && <p className="error wide">{errorText(t, create.error)}</p>}
      <div className="actions wide"><button disabled={!picked.length || create.isPending}>{t('setup.products.create', { count: picked.length })}</button></div>
    </form>
  );
}

export function PricesStep() {
  const { t } = useTranslation();
  const lists = usePriceLists();
  const products = useProducts();
  const [editing, setEditing] = useState<PriceList | 'new' | null>(null);
  if (!lists.data || !products.data) return null;
  if (editing) {
    return (
      <Editing>
        <p className="muted">{t('setup.prices.formHelp')}</p>
        <PriceListForm list={editing === 'new' ? null : editing} defaultName={lists.data.length ? '' : t('setup.prices.firstName')} onDone={() => setEditing(null)} />
      </Editing>
    );
  }
  const active = products.data.filter((p) => p.active);
  const orphans = active.filter((p) => !lists.data.some((l) => l.prices.some((x) => x.productId === p.id)));
  return (
    <>
      {lists.data.length > 0 && orphans.length > 0 && <p className="setup-warning">{t('setup.prices.orphans', { names: orphans.map((p) => p.name).join(', ') })}</p>}
      <Existing
        rows={lists.data.map((l) => {
          const priced = active.filter((p) => l.prices.some((x) => x.productId === p.id)).length;
          return {
            id: l.id,
            title: <strong>{l.name}</strong>,
            detail: t('setup.prices.detail', { priced, total: active.length }),
            action: <button className="link" onClick={() => setEditing(l)}>{t(priced < active.length ? 'setup.prices.complete' : 'common.edit')}</button>,
          };
        })}
      />
      <button className="secondary" onClick={() => setEditing('new')}>{t(lists.data.length ? 'setup.prices.another' : 'setup.prices.first')}</button>
    </>
  );
}

export function CustomersStep({ me }: StepProps) {
  const { t } = useTranslation();
  const customers = useCustomers();
  const lists = usePriceLists();
  const [editing, setEditing] = useState<Customer | 'new' | null>(null);
  if (!customers.data || !lists.data) return null;
  if (editing) {
    return (
      <Editing>
        <CustomerForm
          customer={editing === 'new' ? null : editing}
          defaults={{ country: me.country, priceListId: lists.data.length === 1 ? lists.data[0]!.id : undefined }}
          onDone={() => setEditing(null)}
        />
      </Editing>
    );
  }
  return (
    <>
      <Existing
        rows={customers.data.filter((c) => c.active).map((c) => ({
          id: c.id,
          title: <strong>{c.name}</strong>,
          detail: [c.city, lists.data.find((l) => l.id === c.priceListId)?.name].filter(Boolean).join(' · '),
          warning: !c.priceListId ? t('setup.customers.noList') : !c.email && t('setup.customers.noEmail'),
          action: <button className="link" onClick={() => setEditing(c)}>{t('common.edit')}</button>,
        }))}
      />
      <button className="secondary" onClick={() => setEditing('new')}>{t('customers.new')}</button>
      <p className="muted small">{t('setup.customers.portal')} <Link to="/clients">{t('customers.title')}</Link></p>
    </>
  );
}
