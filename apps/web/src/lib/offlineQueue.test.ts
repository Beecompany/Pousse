import { beforeEach, describe, expect, it, vi } from 'vitest';

const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
});

const { enqueue, flushQueue, readQueue } = await import('./offlineQueue');

const scan = (code: string) => ({ path: '/trays/scan' as const, body: { code, step: 'sow', scannedAt: '2027-03-10T08:00:00Z' } });
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('file d’attente hors ligne', () => {
  beforeEach(() => store.clear());

  it('envoie dans l’ordre et écarte les refus métier', async () => {
    enqueue(scan('P-A'));
    enqueue(scan('P-B'));
    enqueue(scan('P-C'));
    const sent: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
      const code = JSON.parse(init.body as string).code as string;
      sent.push(code);
      return code === 'P-B' ? json(409, { error: 'already_done' }) : json(200, { ok: true });
    }));
    const r = await flushQueue();
    expect(sent).toEqual(['P-A', 'P-B', 'P-C']);
    expect(r).toEqual({ sent: 2, refused: [{ code: 'P-B', error: 'already_done' }] });
    expect(readQueue()).toEqual([]);
  });

  it('garde les scans si le réseau tombe encore', async () => {
    enqueue(scan('P-A'));
    enqueue(scan('P-B'));
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
      if (JSON.parse(init.body as string).code === 'P-B') throw new TypeError('Failed to fetch');
      return json(200, { ok: true });
    }));
    expect(await flushQueue()).toEqual({ sent: 1, refused: [] });
    expect(readQueue().map((s) => s.body.code)).toEqual(['P-B']);
  });
});
