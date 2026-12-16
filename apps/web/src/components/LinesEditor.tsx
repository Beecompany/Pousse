import { useTranslation } from 'react-i18next';
import type { Product } from '../lib/sales';

export interface EditableLine {
  productId: string;
  quantity: number;
}

/** Saisie des lignes produit × quantité (commandes, récurrents). */
export function LinesEditor({ products, lines, onChange }: { products: Product[]; lines: EditableLine[]; onChange: (l: EditableLine[]) => void }) {
  const { t } = useTranslation();
  const active = products.filter((p) => p.active);
  const set = (i: number, patch: Partial<EditableLine>) => onChange(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  return (
    <div className="lines wide">
      {lines.map((l, i) => (
        <div className="line" key={i}>
          <select value={l.productId} onChange={(e) => set(i, { productId: e.target.value })} aria-label={t('orders.product')}>
            <option value="">—</option>
            {active.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.sku})</option>)}
          </select>
          <input type="number" min={0} step="any" inputMode="decimal" value={l.quantity || ''} aria-label={t('orders.quantity')}
            onChange={(e) => set(i, { quantity: Number(e.target.value) })} />
          <button type="button" className="link" onClick={() => onChange(lines.filter((_, j) => j !== i))}>{t('common.delete')}</button>
        </div>
      ))}
      <button type="button" className="secondary" onClick={() => onChange([...lines, { productId: '', quantity: 1 }])}>{t('orders.addLine')}</button>
    </div>
  );
}

export const validLines = (lines: EditableLine[]) => lines.filter((l) => l.productId && l.quantity > 0);
