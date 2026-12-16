import type { GeoPoint } from '@pousse/shared';

/**
 * Géocodage d'une adresse avec les services publics gratuits :
 * geo.admin.ch (Suisse) et Base Adresse Nationale (France).
 * Appelé seulement à la demande (bouton « Localiser »).
 */
export async function geocode(address: string, postalCode: string, city: string, country: 'CH' | 'FR', fetchFn: typeof fetch = fetch): Promise<GeoPoint | null> {
  const q = `${address} ${postalCode} ${city}`.replace(/\s+/g, ' ').trim();
  const signal = AbortSignal.timeout(6000);
  if (country === 'FR') {
    const res = await fetchFn(`https://api-adresse.data.gouv.fr/search/?limit=1&q=${encodeURIComponent(q)}`, { signal });
    if (!res.ok) return null;
    const j = (await res.json()) as { features?: Array<{ geometry: { coordinates: [number, number] } }> };
    const c = j.features?.[0]?.geometry.coordinates;
    return c ? { lat: c[1], lng: c[0] } : null;
  }
  const url = `https://api3.geo.admin.ch/rest/services/api/SearchServer?type=locations&origins=address&sr=4326&limit=1&searchText=${encodeURIComponent(q)}`;
  const res = await fetchFn(url, { signal });
  if (!res.ok) return null;
  const j = (await res.json()) as { results?: Array<{ attrs: { lat: number; lon: number } }> };
  const a = j.results?.[0]?.attrs;
  return a ? { lat: a.lat, lng: a.lon } : null;
}

/** Lien d'itinéraire (Google Maps) passant par les arrêts, pour le téléphone du livreur. */
export function mapsLink(depot: GeoPoint | null, stops: GeoPoint[]): string | null {
  if (!stops.length) return null;
  const p = (g: GeoPoint) => `${g.lat.toFixed(5)},${g.lng.toFixed(5)}`;
  const origin = depot ?? stops[0]!;
  const destination = depot ?? stops.at(-1)!;
  const way = (depot ? stops : stops.slice(1, -1)).slice(0, 9).map(p).join('|');
  return `https://www.google.com/maps/dir/?api=1&travelmode=driving&origin=${p(origin)}&destination=${p(destination)}${way ? `&waypoints=${encodeURIComponent(way)}` : ''}`;
}
