/**
 * Tournées de livraison (décision Q10) : ordre des arrêts et horaires
 * estimés, sans service externe. Distances à vol d'oiseau corrigées d'un
 * facteur routier (vallées préalpines), puis ordre plus proche voisin
 * amélioré par 2-opt. Suffisant pour 5 à 30 arrêts.
 */

export interface GeoPoint {
  lat: number;
  lng: number;
}

/** Facteur route / vol d'oiseau, vitesse moyenne et temps par arrêt (défauts). */
export const ROAD_FACTOR = 1.35;
export const AVERAGE_SPEED_KMH = 45;
export const SERVICE_MINUTES = 6;

const R = 6371;
const rad = (d: number) => (d * Math.PI) / 180;

/** Distance à vol d'oiseau en km. */
export function haversineKm(a: GeoPoint, b: GeoPoint): number {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export const roadKm = (a: GeoPoint, b: GeoPoint, factor = ROAD_FACTOR) => haversineKm(a, b) * factor;

/** Longueur d'une boucle dépôt → arrêts (dans l'ordre) → dépôt. */
export function tourKm(depot: GeoPoint, stops: GeoPoint[], returnToDepot = true): number {
  let km = 0;
  let prev = depot;
  for (const s of stops) {
    km += roadKm(prev, s);
    prev = s;
  }
  if (returnToDepot && stops.length) km += roadKm(prev, depot);
  return km;
}

/**
 * Ordre optimisé des arrêts (indices dans `stops`). Les arrêts « fixés »
 * (créneau tôt le matin…) peuvent être forcés en tête via `first`.
 */
export function optimizeOrder(depot: GeoPoint, stops: GeoPoint[], opts: { returnToDepot?: boolean; first?: number[] } = {}): number[] {
  const back = opts.returnToDepot ?? true;
  const fixed = (opts.first ?? []).filter((i) => i >= 0 && i < stops.length);
  const rest = stops.map((_, i) => i).filter((i) => !fixed.includes(i));
  // Plus proche voisin depuis le dernier arrêt fixé (ou le dépôt).
  const order = [...fixed];
  let cur = fixed.length ? stops[fixed.at(-1)!]! : depot;
  const left = new Set(rest);
  while (left.size) {
    let best = -1;
    let bestD = Infinity;
    for (const i of left) {
      const d = haversineKm(cur, stops[i]!);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    order.push(best);
    left.delete(best);
    cur = stops[best]!;
  }
  // 2-opt sur la partie libre.
  const len = (o: number[]) => tourKm(depot, o.map((i) => stops[i]!), back);
  let improved = true;
  let bestLen = len(order);
  while (improved) {
    improved = false;
    for (let i = fixed.length; i < order.length - 1; i++) {
      for (let k = i + 1; k < order.length; k++) {
        const cand = [...order.slice(0, i), ...order.slice(i, k + 1).reverse(), ...order.slice(k + 1)];
        const l = len(cand);
        if (l < bestLen - 1e-9) {
          order.splice(0, order.length, ...cand);
          bestLen = l;
          improved = true;
        }
      }
    }
  }
  return order;
}

/** Heure "HH:MM" ↔ minutes depuis minuit. */
export const toMinutes = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};
export const fromMinutes = (min: number) => {
  const m = Math.round(min) % (24 * 60);
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};

/** Heures d'arrivée estimées pour des arrêts déjà ordonnés. */
export function estimateArrivals(
  depot: GeoPoint,
  ordered: GeoPoint[],
  start: string,
  speedKmh = AVERAGE_SPEED_KMH,
  serviceMinutes = SERVICE_MINUTES,
): { arrivals: string[]; km: number; endAt: string } {
  let t = toMinutes(start);
  let prev = depot;
  let km = 0;
  const arrivals: string[] = [];
  for (const s of ordered) {
    const d = roadKm(prev, s);
    km += d;
    t += (d / speedKmh) * 60;
    arrivals.push(fromMinutes(t));
    t += serviceMinutes;
    prev = s;
  }
  if (ordered.length) {
    const d = roadKm(prev, depot);
    km += d;
    t += (d / speedKmh) * 60;
  }
  return { arrivals, km: Math.round(km * 10) / 10, endAt: fromMinutes(t) };
}

/** Début du créneau de livraison d'un client (« 7h-10h », « 07:30-09:00 »), ou null. */
export function windowStart(window: string | null | undefined): string | null {
  const m = window?.match(/(\d{1,2})\s*[h:]\s*(\d{2})?/);
  if (!m) return null;
  return `${m[1]!.padStart(2, '0')}:${m[2] ?? '00'}`;
}

/** Fin du créneau (« 7h-10h » → 10:00), ou null. */
export function windowEnd(window: string | null | undefined): string | null {
  const m = window?.match(/[-–à]\s*(\d{1,2})\s*[h:]?\s*(\d{2})?\s*$/);
  if (!m) return null;
  return `${m[1]!.padStart(2, '0')}:${m[2] ?? '00'}`;
}
