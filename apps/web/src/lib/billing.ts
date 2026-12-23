import { useQuery } from '@tanstack/react-query';
import { api, ApiError } from './api';
import type { OrderLine } from './sales';

export interface Preparation {
  date: string;
  harvestDate: string;
  harvest: Array<{ varietyId: string; variety: string; lot: string; grams: number; trays: number }>;
  orders: Array<{
    id: string;
    number: string;
    status: string;
    customer: string;
    zone: string | null;
    deliveryWindow: string | null;
    deliveryNoteNumber: string | null;
    proof: { recipient: string | null } | null;
    lines: Array<Pick<OrderLine, 'id' | 'product' | 'sku' | 'unit' | 'quantity' | 'deliveredQuantity'> & { netGrams: number; harvestLots: string[] }>;
    lots: Array<{
      varietyId: string;
      variety: string;
      planned: string;
      options: Array<{ lot: string; harvestDate: string; trays: number; grams: number }>;
      selected: string[];
      unconfirmed: boolean;
    }>;
  }>;
}

export interface InvoiceRow {
  id: string;
  kind: 'invoice' | 'credit_note';
  number: string;
  customerId: string;
  customer: string;
  issueDate: string;
  dueDate: string;
  currency: string;
  totalInclVat: number;
  paidAmount: number;
  balance: number;
  status: 'issued' | 'partially_paid' | 'paid' | 'cancelled';
  reminderLevel: number;
  /** Dernier envoi de la facture par e-mail. */
  mailedAt: string | null;
}

export interface InvoiceMail {
  id: string;
  reminderLevel: number;
  recipient: string;
  status: 'sending' | 'sent' | 'failed' | 'unknown';
  error: string | null;
  at: string;
  user: string;
}

export interface InvoiceDetail extends Omit<InvoiceRow, 'customer' | 'mailedAt'> {
  mails: InvoiceMail[];
  /** Adresse actuelle du client, où partira la facture. */
  mailTo: string | null;
  customer: { name: string; address: string; postalCode: string; city: string };
  totalExclVat: number;
  totalVat: number;
  rounding: number;
  paymentReference: string | null;
  creditedNumber: string | null;
  note: string | null;
  lines: Array<{ id: string; description: string; quantity: number; unitPrice: number; discountPercent: number; vatRate: number; lineTotal: number }>;
  vat: Array<{ rate: number; base: number; vat: number }>;
  payments: Array<{ id: string; amount: number; paidOn: string; source: string; note: string | null; reversalOf: string | null }>;
}

export interface ReminderRow {
  id: string;
  number: string;
  customer: string;
  email: string | null;
  dueDate: string;
  balance: number;
  reminderLevel: number;
  lastReminderOn: string | null;
  nextLevel: number | null;
  /** Rappel à envoyer déjà parti par e-mail, ou peut-être (sans réponse de Brevo). */
  mailed: 'sent' | 'maybe' | null;
}

export interface BillingSettings {
  name: string;
  country: 'CH' | 'FR';
  currency: string;
  legalName: string | null;
  address: string | null;
  postalCode: string | null;
  city: string | null;
  email: string | null;
  phone: string | null;
  vatNumber: string | null;
  vatRegistered: boolean;
  iban: string | null;
  siren: string | null;
  bic: string | null;
  legalForm: string | null;
  registration: string | null;
  vatOnDebits: boolean;
  reminderGraceDays: number;
  reminderIntervalDays: number;
}

export const usePreparation = (date: string) =>
  useQuery({ queryKey: ['preparation', date], queryFn: () => api<Preparation>(`/preparation?date=${date}`) });
export const useInvoices = (status: string) =>
  useQuery({ queryKey: ['invoices', status], queryFn: () => api<InvoiceRow[]>(`/invoices${status === 'open' ? '?status=open' : ''}`) });
export const useInvoice = (id: string) => useQuery({ queryKey: ['invoice', id], queryFn: () => api<InvoiceDetail>(`/invoices/${id}`) });
export const useReminders = () => useQuery({ queryKey: ['reminders'], queryFn: () => api<ReminderRow[]>('/reminders') });
export const useBillingSettings = () => useQuery({ queryKey: ['billing-settings'], queryFn: () => api<BillingSettings>('/settings/billing') });

/** Ouvre un PDF de l'API dans un nouvel onglet. */
export const openPdf = (path: string) => window.open(`/api${path}`, '_blank', 'noopener');

/** Envoie une requête POST qui renvoie un PDF, puis l'ouvre. */
export async function postPdf(path: string) {
  const res = await fetch(`/api${path}`, { method: 'POST', credentials: 'same-origin' });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new ApiError(res.status, body.error ?? 'unknown', body);
  }
  const url = URL.createObjectURL(await res.blob());
  window.open(url, '_blank', 'noopener');
}
