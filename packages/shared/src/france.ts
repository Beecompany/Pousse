/**
 * France (décision Q13) : identifiants, taux de TVA, mentions légales des
 * factures et écritures au format FEC. Fonctions pures.
 */
import { round2 } from './sales';

/** Taux de TVA français ; 5,5 % pour les produits alimentaires (micropousses). */
export const FR_VAT_RATES = [5.5, 10, 20, 2.1] as const;
export const FR_FOOD_VAT_RATE = 5.5;

/** Contrôle de Luhn d'un SIREN (9 chiffres) ou SIRET (14 chiffres). */
export function isValidSiren(value: string): boolean {
  const s = value.replace(/\s/g, '');
  if (!/^\d{9}$|^\d{14}$/.test(s)) return false;
  let sum = 0;
  for (let i = 0; i < s.length; i++) {
    let d = Number(s[s.length - 1 - i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
}

/** N° de TVA intracommunautaire déduit du SIREN : FR + clé + SIREN. */
export function frVatNumber(siren: string): string {
  const s = siren.replace(/\s/g, '');
  const key = (12 + 3 * (Number(s) % 97)) % 97;
  return `FR${String(key).padStart(2, '0')}${s}`;
}

export const formatSiren = (siren: string) => siren.replace(/\s/g, '').replace(/^(\d{3})(\d{3})(\d{3})$/, '$1 $2 $3');

export interface FrLegalInput {
  vatRegistered: boolean;
  vatOnDebits: boolean;
}

/** Mentions de bas de facture obligatoires entre professionnels (C. com. L441-9, CGI 242 nonies A). */
export function frInvoiceMentions(p: FrLegalInput): string[] {
  const out = [
    'Catégorie de l’opération : livraison de biens.',
    'Pas d’escompte pour paiement anticipé.',
    'En cas de retard de paiement : pénalités au taux de trois fois le taux d’intérêt légal, et indemnité forfaitaire pour frais de recouvrement de 40 € (art. L441-10 du Code de commerce).',
  ];
  if (!p.vatRegistered) out.push('TVA non applicable, art. 293 B du CGI.');
  else if (p.vatOnDebits) out.push('Option pour le paiement de la taxe d’après les débits.');
  return out;
}

// ---------------------------------------------------------------------------
// FEC (fichier des écritures comptables, art. A47 A-1 du LPF) : journal des
// ventes et des encaissements, à importer par la fiduciaire / l'expert-comptable.
// ---------------------------------------------------------------------------

export const FEC_COLUMNS = [
  'JournalCode', 'JournalLib', 'EcritureNum', 'EcritureDate', 'CompteNum', 'CompteLib', 'CompAuxNum', 'CompAuxLib',
  'PieceRef', 'PieceDate', 'EcritureLib', 'Debit', 'Credit', 'EcritureLet', 'DateLet', 'ValidDate', 'Montantdevise', 'Idevise',
] as const;

export interface FecAccounts {
  customers: string;
  sales: string;
  vat: string;
  bank: string;
}
export const DEFAULT_FEC_ACCOUNTS: FecAccounts = { customers: '411000', sales: '706000', vat: '445710', bank: '512000' };

export interface FecInvoice {
  kind: 'invoice' | 'credit_note';
  number: string;
  issueDate: string;
  customerCode: string;
  customerName: string;
  vat: Array<{ rate: number; base: number; vat: number }>;
  totalInclVat: number;
  rounding: number;
}
export interface FecPayment {
  id: string;
  paidOn: string;
  amount: number;
  invoiceNumber: string | null;
  customerCode: string | null;
  customerName: string | null;
}

const fecDate = (iso: string) => iso.replace(/-/g, '');
const fecAmount = (n: number) => (n ? round2(n).toFixed(2).replace('.', ',') : '0,00');
const clean = (s: string) => s.replace(/[\t\r\n|]/g, ' ');

/**
 * Lignes FEC (séparateur tabulation) : une écriture équilibrée par facture
 * (411 au débit, 706 et 4457 au crédit ; sens inverse pour un avoir) et par
 * encaissement (512 / 411). Écritures numérotées par journal.
 */
export function fecLines(invoices: FecInvoice[], payments: FecPayment[], validDate: string, a: FecAccounts = DEFAULT_FEC_ACCOUNTS): string[] {
  const rows: string[][] = [];
  const push = (journal: 'VE' | 'BQ', num: number, date: string, account: string, label: string, aux: [string, string] | null, piece: string, text: string, debit: number, credit: number) =>
    rows.push([
      journal, journal === 'VE' ? 'Ventes' : 'Banque', `${journal}${String(num).padStart(6, '0')}`, fecDate(date), account, label,
      aux?.[0] ?? '', clean(aux?.[1] ?? ''), clean(piece), fecDate(date), clean(text), fecAmount(debit), fecAmount(credit), '', '', fecDate(validDate), '', '',
    ]);
  // Montants signés : un avoir est enregistré en négatif, ses écritures s'inversent.
  const dc = (v: number): [number, number] => (v >= 0 ? [v, 0] : [0, -v]);
  let n = 0;
  for (const inv of [...invoices].sort((x, y) => x.issueDate.localeCompare(y.issueDate) || x.number.localeCompare(y.number))) {
    n++;
    const text = `${inv.kind === 'credit_note' ? 'Avoir' : 'Facture'} ${inv.number} ${inv.customerName}`;
    const aux: [string, string] = [inv.customerCode, inv.customerName];
    push('VE', n, inv.issueDate, a.customers, 'Clients', aux, inv.number, text, ...dc(inv.totalInclVat));
    for (const v of inv.vat) {
      push('VE', n, inv.issueDate, a.sales, `Ventes ${v.rate} %`, null, inv.number, text, ...dc(-v.base));
      if (v.vat) push('VE', n, inv.issueDate, a.vat, `TVA collectée ${v.rate} %`, null, inv.number, text, ...dc(-v.vat));
    }
    if (inv.rounding) push('VE', n, inv.issueDate, inv.rounding > 0 ? '758000' : '658000', 'Écarts d’arrondi', null, inv.number, text, ...dc(-inv.rounding));
  }
  let b = 0;
  for (const p of [...payments].sort((x, y) => x.paidOn.localeCompare(y.paidOn))) {
    b++;
    const piece = p.invoiceNumber ?? `PAI-${p.id.slice(0, 8)}`;
    const text = `Règlement ${p.invoiceNumber ?? 'non attribué'}${p.customerName ? ` ${p.customerName}` : ''}`;
    push('BQ', b, p.paidOn, a.bank, 'Banque', null, piece, text, ...dc(p.amount));
    push('BQ', b, p.paidOn, a.customers, 'Clients', p.customerCode ? [p.customerCode, p.customerName ?? ''] : null, piece, text, ...dc(-p.amount));
  }
  return [FEC_COLUMNS.join('\t'), ...rows.map((r) => r.join('\t'))];
}
