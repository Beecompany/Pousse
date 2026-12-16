/**
 * Livraisons faites sans réseau (vallées, caves) : la preuve (signature,
 * photo réduite) est gardée dans le navigateur et envoyée au retour du réseau.
 */
import { api, ApiError } from './api';

const KEY = 'pousse.offlineProofs.v1';

export interface QueuedProof {
  orderId: string;
  customer: string;
  body: Record<string, unknown>;
}

export function readProofs(): QueuedProof[] {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '[]') as QueuedProof[];
  } catch {
    return [];
  }
}

const write = (q: QueuedProof[]) => localStorage.setItem(KEY, JSON.stringify(q));

/** Garde une preuve ; renvoie false si le stockage du navigateur est plein. */
export function enqueueProof(p: QueuedProof): boolean {
  try {
    write([...readProofs().filter((x) => x.orderId !== p.orderId), p]);
    return true;
  } catch {
    return false;
  }
}

export const isNetworkError = (e: unknown) => !(e instanceof ApiError) || e.status >= 500;

/** Envoie les preuves en attente ; s'arrête à la première erreur réseau. */
export async function flushProofs(): Promise<{ sent: number; refused: Array<{ customer: string; error: string }> }> {
  const out = { sent: 0, refused: [] as Array<{ customer: string; error: string }> };
  for (const p of readProofs()) {
    try {
      await api(`/orders/${p.orderId}/proof`, { method: 'POST', json: p.body });
      out.sent++;
    } catch (e) {
      if (isNetworkError(e)) break;
      out.refused.push({ customer: p.customer, error: (e as ApiError).code });
    }
    write(readProofs().filter((x) => x.orderId !== p.orderId));
  }
  return out;
}
