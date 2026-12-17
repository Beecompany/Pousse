/**
 * File d'attente des scans faits sans réseau (chambre de culture mal couverte).
 * Les scans sont gardés dans le navigateur (localStorage) avec leur heure
 * réelle, puis envoyés dans l'ordre dès que le réseau revient.
 */
import { api, ApiError } from './api';

const KEY = 'pousse.offlineScans.v1';

export interface QueuedScan {
  id: string;
  path: '/trays/scan' | '/trays/loss' | '/trays/place';
  body: Record<string, unknown> & { code: string; scannedAt: string };
}

type Listener = (pending: number) => void;
const listeners = new Set<Listener>();

export function readQueue(): QueuedScan[] {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '[]') as QueuedScan[];
  } catch {
    return [];
  }
}

function writeQueue(q: QueuedScan[]) {
  localStorage.setItem(KEY, JSON.stringify(q));
  listeners.forEach((l) => l(q.length));
}

export function enqueue(scan: Omit<QueuedScan, 'id'>) {
  writeQueue([...readQueue(), { ...scan, id: crypto.randomUUID() }]);
}

export function onQueueChange(l: Listener) {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** Erreur de réseau (et non refus du serveur) : le scan doit être gardé. */
export const isNetworkError = (e: unknown) => !(e instanceof ApiError) || e.status >= 500;

export interface FlushResult {
  sent: number;
  refused: Array<{ code: string; error: string }>;
}

let flushing: Promise<FlushResult> | null = null;

/** Envoie les scans en attente. S'arrête à la première erreur réseau. */
export function flushQueue(): Promise<FlushResult> {
  flushing ??= (async () => {
    const result: FlushResult = { sent: 0, refused: [] };
    try {
      for (const scan of readQueue()) {
        try {
          await api(scan.path, { method: 'POST', json: scan.body });
          result.sent++;
        } catch (e) {
          if (isNetworkError(e)) break;
          // Refus métier (déjà fait, plateau inconnu…) : on ne réessaie pas.
          result.refused.push({ code: scan.body.code, error: (e as ApiError).code });
        }
        writeQueue(readQueue().filter((s) => s.id !== scan.id));
      }
      return result;
    } finally {
      flushing = null;
    }
  })();
  return flushing;
}
