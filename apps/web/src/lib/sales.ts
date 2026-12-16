import type { BillingFrequency, OrderSource, OrderStatus, ProductUnit } from '@pousse/shared';
import { useQuery } from '@tanstack/react-query';
import type { TFunction } from 'i18next';
import { api, ApiError } from './api';

export interface Product {
  id: string;
  name: string;
  sku: string;
  unit: ProductUnit;
  netGrams: number;
  vatRate: number;
  packagingItemId: string | null;
  description: string | null;
  active: boolean;
  components: Array<{ varietyId: string; sharePercent: number }>;
}

export interface PriceList {
  id: string;
  name: string;
  prices: Array<{ productId: string; unitPrice: number }>;
  discounts: Array<{ productId: string | null; minQuantity: number; percent: number }>;
}

export interface Customer {
  id: string;
  name: string;
  kind: 'b2b' | 'b2c';
  priceListId: string | null;
  email: string | null;
  phone: string | null;
  billingAddress: string;
  deliveryAddress: string | null;
  postalCode: string;
  city: string;
  country: 'CH' | 'FR';
  vatNumber: string | null;
  siren: string | null;
  deliveryDays: number[];
  deliveryWindow: string | null;
  zone: string | null;
  latitude: number | null;
  longitude: number | null;
  billingFrequency: BillingFrequency;
  paymentTermsDays: number;
  notes: string | null;
  active: boolean;
}

export interface OrderLine {
  id: string;
  productId: string;
  product: string;
  sku: string;
  unit: ProductUnit;
  quantity: number;
  deliveredQuantity: number | null;
  unitPrice: number;
  discountPercent: number;
  vatRate: number;
  lineTotal: number;
}

export interface Order {
  id: string;
  number: string;
  customerId: string;
  customer: string;
  deliveryDate: string;
  status: OrderStatus;
  source: OrderSource;
  totalExclVat: number;
  note: string | null;
  lines?: OrderLine[];
}

export const useProducts = () => useQuery({ queryKey: ['products'], queryFn: () => api<Product[]>('/products') });
export const usePriceLists = () => useQuery({ queryKey: ['price-lists'], queryFn: () => api<PriceList[]>('/price-lists') });
export const useCustomers = () => useQuery({ queryKey: ['customers'], queryFn: () => api<Customer[]>('/customers') });

export const chf = (n: number, currency = 'CHF') =>
  new Intl.NumberFormat('fr-CH', { style: 'currency', currency }).format(n);

/** Message d'erreur lisible à partir d'une réponse de l'API. */
export function errorText(t: TFunction, e: unknown): string {
  if (e instanceof ApiError) {
    const extra = e.body as Record<string, string> | undefined;
    return t(`errors.${e.code}`, { defaultValue: t('errors.unknown'), ...extra });
  }
  return t('errors.unknown');
}
