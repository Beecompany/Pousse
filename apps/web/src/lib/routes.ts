import { useQuery } from '@tanstack/react-query';
import { api } from './api';
import type { OrderLine } from './sales';

export interface Stop {
  id: string;
  number: string;
  status: string;
  routeId: string | null;
  stopPosition: number | null;
  eta: string | null;
  late: boolean;
  deliveredAt: string | null;
  deliveryNoteNumber: string | null;
  customerId: string;
  customer: string;
  address: string;
  postalCode: string;
  city: string;
  phone: string | null;
  zone: string | null;
  deliveryWindow: string | null;
  lat: number | null;
  lng: number | null;
  proof: { recipient: string | null; at: string } | null;
  lines?: OrderLine[];
}

export interface DeliveryRoute {
  id: string;
  date: string;
  name: string;
  driverId: string | null;
  driver: string | null;
  startTime: string;
  endTime: string | null;
  distanceKm: number | null;
  status: 'planned' | 'in_progress' | 'done';
  mapsLink: string | null;
  stops: Stop[];
}

export interface RoutesDay {
  date: string;
  routes: DeliveryRoute[];
  unrouted: Stop[];
  drivers: Array<{ id: string; name: string; role: string }>;
}

export const useRoutes = (date: string) => useQuery({ queryKey: ['routes', date], queryFn: () => api<RoutesDay>(`/routes?date=${date}`) });
export const useDriverRoutes = (date: string) =>
  useQuery({ queryKey: ['driver-routes', date], queryFn: () => api<DeliveryRoute[]>(`/driver/routes?date=${date}`) });
export const useRouteSettings = () =>
  useQuery({ queryKey: ['route-settings'], queryFn: () => api<{ depotLat: number | null; depotLng: number | null; routeStartTime: string }>('/settings/routes') });

/** Lien d'itinéraire vers un arrêt (application de navigation du téléphone). */
export const navLink = (s: Stop) =>
  s.lat !== null && s.lng !== null
    ? `https://www.google.com/maps/dir/?api=1&destination=${s.lat},${s.lng}`
    : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${s.address}, ${s.postalCode} ${s.city}`)}`;

/** Réduit une photo (max 1280 px, JPEG) avant l'envoi ou la mise en attente. */
export async function shrinkPhoto(file: File, max = 1280, quality = 0.7): Promise<string> {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bmp.width * k);
  canvas.height = Math.round(bmp.height * k);
  canvas.getContext('2d')!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', quality);
}
