/** Envoi d'e-mails par Brevo, avec la clé d'API et l'expéditeur du producteur. */
import type { MailText } from '@pousse/shared';
import type { tenants } from '../db/schema';
import type { FetchFn } from './crm';
import { HttpError } from './errors';
import { decryptSecret } from './secrets';

const BREVO_MAIL = 'https://api.brevo.com/v3/smtp/email';

export interface MailAccount {
  key: string;
  sender: { email: string; name: string };
  replyTo?: { email: string; name: string };
}

/** Réglages d'envoi du producteur ; erreur claire s'il manque la clé ou l'expéditeur. */
export function mailAccount(t: typeof tenants.$inferSelect): MailAccount {
  if (!t.brevoKeyEnc) throw new HttpError(409, 'mail_no_key');
  if (!t.mailSenderEmail) throw new HttpError(409, 'mail_no_sender');
  let key: string;
  try {
    key = decryptSecret(t.brevoKeyEnc);
  } catch {
    throw new HttpError(409, 'mail_no_key');
  }
  const name = (t.mailSenderName || t.legalName || t.name).slice(0, 70);
  return { key, sender: { email: t.mailSenderEmail, name }, ...(t.email ? { replyTo: { email: t.email, name } } : {}) };
}

export interface OutgoingMail extends MailText {
  to: { email: string; name?: string };
  attachment?: { name: string; content: Buffer };
  /** Même clé pour une même tentative : Brevo n'envoie pas deux fois. */
  idempotencyKey: string;
}

export type MailResult =
  | { status: 'sent'; providerId: string | null }
  /** `unknown` : pas de réponse de Brevo, l'e-mail est peut-être parti. */
  | { status: 'failed' | 'unknown'; code: string; detail: string };

/** N'échoue jamais par exception : le résultat est à enregistrer dans le journal des envois. */
export async function sendMail(fetchFn: FetchFn, account: MailAccount, m: OutgoingMail): Promise<MailResult> {
  let res: Response;
  try {
    res = await fetchFn(BREVO_MAIL, {
      method: 'POST',
      headers: { 'api-key': account.key, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        sender: account.sender,
        to: [m.to],
        ...(account.replyTo ? { replyTo: account.replyTo } : {}),
        subject: m.subject,
        htmlContent: m.html,
        textContent: m.text,
        ...(m.attachment ? { attachment: [{ name: m.attachment.name, content: m.attachment.content.toString('base64') }] } : {}),
        headers: { IdempotencyKey: m.idempotencyKey },
        tags: ['pousse'],
      }),
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    return { status: 'unknown', code: 'mail_no_answer', detail: '' };
  }
  const body = (await res.json().catch(() => ({}))) as { messageId?: string; code?: string; message?: string };
  if (res.ok) return { status: 'sent', providerId: body.messageId ?? null };
  const detail = (body.message ?? `HTTP ${res.status}`).slice(0, 300);
  if (res.status >= 500) return { status: 'unknown', code: 'mail_no_answer', detail };
  if (res.status === 401 || res.status === 403) return { status: 'failed', code: 'mail_key_refused', detail };
  return { status: 'failed', code: body.code === 'not_enough_credits' ? 'mail_no_credits' : 'mail_refused', detail };
}
