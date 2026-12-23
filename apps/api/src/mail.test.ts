/** Tests d'intégration : envoi des factures et rappels par Brevo (API simulée, aucun e-mail réel). */
import { randomUUID } from 'node:crypto';
import { addDays } from '@pousse/shared';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from './app';
import { createDb } from './db/client';
import { memberships, tenants, users } from './db/schema';
import { hashPassword } from './lib/auth';
import { todayIso } from './lib/dates';

interface Mail { key: string; body: { sender: { email: string; name: string }; to: Array<{ email: string }>; replyTo?: { email: string }; subject: string; attachment?: Array<{ name: string; content: string }>; headers: Record<string, string> } }
let sent: Mail[] = [];
let answer: () => Response | Promise<Response>;
const ok = () => new Response(JSON.stringify({ messageId: '<1@brevo>' }), { status: 201 });
const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
  expect(String(input)).toBe('https://api.brevo.com/v3/smtp/email');
  sent.push({ key: (init!.headers as Record<string, string>)['api-key']!, body: JSON.parse(String(init!.body)) });
  return answer();
}) as typeof fetch;

const owner = createDb(process.env.DATABASE_OWNER_URL!);
const appDb = createDb(process.env.DATABASE_URL!);
const app = await buildApp({ db: appDb.db, fetchFn: fakeFetch });
const run = randomUUID().slice(0, 8);
const password = 'motdepasse-test';
type H = { cookie: string };
let h: H;
let accountant: H;
let other: H;
let customerId: string;
let customer: Record<string, unknown>;
let invoiceId: string;
let number: string;

const call = (method: 'GET' | 'POST' | 'PUT', url: string, payload?: unknown, hd: H = h) =>
  app.inject({ method, url: `/api${url}`, headers: hd, ...(payload ? { payload: payload as object } : {}) });

async function member(tenantId: string, role: 'owner' | 'accountant', email: string): Promise<H> {
  const [u] = await owner.db.insert(users).values({ email, name: role, passwordHash: await hashPassword(password) }).returning();
  await owner.db.insert(memberships).values({ userId: u!.id, tenantId, role });
  const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password } });
  return { cookie: `pousse_session=${res.cookies.find((c) => c.name === 'pousse_session')!.value}` };
}

beforeAll(async () => {
  const [t, t2] = await owner.db
    .insert(tenants)
    .values([
      { name: 'Ferme', slug: `mail-${run}`, country: 'CH', currency: 'CHF' },
      { name: 'Autre', slug: `mail2-${run}`, country: 'CH', currency: 'CHF' },
    ])
    .returning();
  h = await member(t!.id, 'owner', `mail-${run}@test.local`);
  accountant = await member(t!.id, 'accountant', `mailc-${run}@test.local`);
  other = await member(t2!.id, 'owner', `mail2-${run}@test.local`);
  const varietyId = (await call('POST', '/varieties', { name: 'Radis', code: 'RAD', seedGramsPerTray: 30, soakHours: 0, blackoutDays: 3, weightDays: 0, lightDays: 5, expectedYieldGramsPerTray: 300, shelfLifeDays: 7, reservePercent: 10, active: true })).json().id;
  const product = (await call('POST', '/products', { name: 'Radis', sku: 'RAD', unit: 'box', netGrams: 50, vatRate: 2.6, components: [{ varietyId, sharePercent: 100 }] })).json().id;
  const list = (await call('POST', '/price-lists', { name: 'L', prices: [{ productId: product, unitPrice: 6 }], discounts: [] })).json().id;
  customer = { name: 'Café', billingAddress: 'Rue 1', postalCode: '1637', city: 'Charmey', priceListId: list, paymentTermsDays: 10, billingFrequency: 'per_delivery' };
  customerId = (await call('POST', '/customers', customer)).json().id;
  const date = addDays(todayIso(), 1);
  const o = (await call('POST', '/orders', { customerId, deliveryDate: date, lines: [{ productId: product, quantity: 10 }] })).json().id;
  expect((await call('POST', `/orders/${o}/prepare`, {})).statusCode).toBe(200);
  expect((await call('POST', `/orders/${o}/deliver`, {})).statusCode).toBe(200);
  const inv = (await call('POST', '/invoices/run', { until: date, issueDate: addDays(todayIso(), -60) })).json().created[0];
  invoiceId = inv.id;
  number = inv.number;
});
beforeEach(() => {
  sent = [];
  answer = ok;
});
afterAll(async () => {
  await owner.db.execute(sql`delete from tenants where slug in (${`mail-${run}`}, ${`mail2-${run}`})`);
  await owner.db.execute(sql`delete from users where email like ${`mail%-${run}@test.local`}`);
  await app.close();
  await owner.close();
  await appDb.close();
});

const send = (body: unknown = {}, hd?: H) => call('POST', `/invoices/${invoiceId}/send`, body, hd);

describe('envoi des factures par e-mail', () => {
  it('erreurs claires tant que les réglages manquent, sans appeler Brevo', async () => {
    expect((await send()).json().error).toBe('mail_no_key');
    await call('PUT', '/settings/integrations', { brevoKey: 'xkeysib-secret-1234' });
    expect((await send()).json().error).toBe('mail_no_sender');
    await call('PUT', '/settings/integrations', { mailSenderEmail: 'factures@ferme.test', mailSenderName: 'La Ferme' });
    expect((await send()).json().error).toBe('mail_no_recipient');
    await call('PUT', `/customers/${customerId}`, { ...customer, email: 'cafe@client.test' });
    expect(sent).toHaveLength(0);
    expect((await call('GET', '/settings/integrations')).json()).toMatchObject({ brevo: '••••1234', mailSenderEmail: 'factures@ferme.test' });
  });

  it('e-mail d’essai au dirigeant seulement', async () => {
    expect((await call('POST', '/settings/mail/test')).json()).toEqual({ to: `mail-${run}@test.local` });
    expect(sent[0]!.body.to[0]!.email).toBe(`mail-${run}@test.local`);
    expect((await call('POST', '/settings/mail/test', undefined, accountant)).statusCode).toBe(403);
  });

  it('refus de Brevo : message transmis, nouvel essai possible', async () => {
    answer = () => new Response(JSON.stringify({ code: 'invalid_parameter', message: 'sender not valid' }), { status: 400 });
    const r = await send();
    expect(r.statusCode).toBe(502);
    expect(r.json()).toMatchObject({ error: 'mail_refused', detail: 'sender not valid' });
    answer = () => new Response(JSON.stringify({ code: 'unauthorized', message: 'unrecognised IP address' }), { status: 401 });
    expect((await send()).json().error).toBe('mail_key_refused');
  });

  it('facture envoyée avec le PDF, une seule fois sans confirmation', async () => {
    const rs = await Promise.all([send(), send()]);
    expect(rs.map((r) => r.statusCode).sort()).toEqual([201, 409]);
    expect(sent).toHaveLength(1);
    const m = sent[0]!;
    expect(m.key).toBe('xkeysib-secret-1234');
    expect(m.body).toMatchObject({ sender: { email: 'factures@ferme.test', name: 'La Ferme' }, to: [{ email: 'cafe@client.test' }] });
    expect(m.body.subject).toContain(number);
    expect(m.body.attachment![0]!.name).toBe(`${number}.pdf`);
    expect(Buffer.from(m.body.attachment![0]!.content, 'base64').subarray(0, 5).toString()).toBe('%PDF-');
    expect((await send()).json().error).toBe('mail_already_sent');
    expect((await send({ again: true })).statusCode).toBe(201);
    const d = (await call('GET', `/invoices/${invoiceId}`)).json();
    expect(d.mails.map((x: { status: string }) => x.status)).toEqual(['sent', 'sent', 'failed', 'failed']);
    expect((await call('GET', '/invoices')).json()[0].mailedAt).toEqual(expect.any(String));
  });

  it('sans réponse de Brevo : le rappel n’est pas compté et demande confirmation', async () => {
    answer = () => Promise.reject(new Error('timeout'));
    expect((await send({ reminderLevel: 1 })).json().error).toBe('mail_no_answer');
    expect((await call('GET', '/reminders')).json()[0]).toMatchObject({ reminderLevel: 0, nextLevel: 1, mailed: 'maybe' });
    answer = ok;
    expect((await send({ reminderLevel: 1 })).json().error).toBe('mail_already_sent');
  });

  it('rappel : niveau dû seulement, compté une fois parti', async () => {
    expect((await send({ reminderLevel: 2 })).json().error).toBe('reminder_not_due');
    expect((await send({ reminderLevel: 1, again: true })).statusCode).toBe(201);
    expect(sent[0]!.body.attachment![0]!.name).toBe(`rappel-${number}.pdf`);
    expect((await call('GET', '/reminders')).json()[0]).toMatchObject({ reminderLevel: 1, lastReminderOn: todayIso(), nextLevel: null, mailed: 'sent' });
  });

  it('réservé au dirigeant de la ferme', async () => {
    expect((await send({ again: true }, accountant)).statusCode).toBe(403);
    expect((await send({ again: true }, other)).statusCode).toBe(404);
    expect(sent).toHaveLength(0);
  });

  it('facture annulée : ni envoi ni rappel ; l’avoir peut partir', async () => {
    const credit = (await call('POST', `/invoices/${invoiceId}/credit-note`, { reason: 'Erreur' })).json();
    expect((await send({ again: true })).json().error).toBe('invalid_status');
    expect((await send({ again: true, reminderLevel: 1 })).json().error).toBe('invalid_status');
    expect((await call('POST', `/invoices/${credit.id}/send`, {})).statusCode).toBe(201);
    expect(sent[0]!.body.subject).toContain('Avoir');
  });
});
