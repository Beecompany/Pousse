import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { HttpError } from './errors';

/**
 * Chiffrement des clés d'API des producteurs (HubSpot, Brevo) avec APP_SECRET.
 * Format : v1.<iv>.<tag>.<données>, en base64url.
 */
function key(env = process.env): Buffer {
  const secret = env.APP_SECRET ?? (env.NODE_ENV === 'production' ? '' : 'dev-secret-pousse-ne-pas-utiliser-en-production');
  if (secret.length < 32) throw new HttpError(500, 'app_secret_missing');
  return createHash('sha256').update(secret).digest();
}

export function encryptSecret(plain: string, env = process.env): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(env), iv);
  const data = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return ['v1', iv.toString('base64url'), c.getAuthTag().toString('base64url'), data.toString('base64url')].join('.');
}

export function decryptSecret(enc: string, env = process.env): string {
  const [v, iv, tag, data] = enc.split('.');
  if (v !== 'v1' || !iv || !tag || !data) throw new Error('bad_secret');
  const d = createDecipheriv('aes-256-gcm', key(env), Buffer.from(iv, 'base64url'));
  d.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([d.update(Buffer.from(data, 'base64url')), d.final()]).toString('utf8');
}

/** Affichage d'une clé enregistrée : 4 derniers caractères seulement. */
export const maskSecret = (plain: string) => `••••${plain.slice(-4)}`;
