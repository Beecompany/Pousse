/**
 * Envoi de SMS d'alerte. Fournisseur choisi par la configuration :
 * - SMS_PROVIDER=brevo : API transactionnelle de Brevo (BREVO_API_KEY,
 *   SMS_SENDER = nom d'expéditeur, 11 caractères au plus) ;
 * - sinon : les SMS sont seulement écrits dans le journal (développement).
 */
export interface SmsSender {
  send(to: string, text: string): Promise<boolean>;
}

/** Numéro au format international (+41…) ; 07x… suisse converti. */
export function normalizePhone(raw: string): string | null {
  const p = raw.replace(/[\s.()-]/g, '');
  if (/^\+\d{8,15}$/.test(p)) return p;
  if (/^00\d{8,15}$/.test(p)) return `+${p.slice(2)}`;
  if (/^0[67]\d{8}$/.test(p)) return `+41${p.slice(1)}`;
  return null;
}

export function smsFromEnv(env = process.env, log: (msg: string) => void = console.log): SmsSender {
  if (env.SMS_PROVIDER === 'brevo' && env.BREVO_API_KEY) {
    const url = env.BREVO_SMS_URL ?? 'https://api.brevo.com/v3/transactionalSMS/send';
    return {
      async send(to, text) {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'api-key': env.BREVO_API_KEY!, 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify({ sender: (env.SMS_SENDER ?? 'Pousse').slice(0, 11), recipient: to.replace(/^\+/, ''), content: text, type: 'transactional' }),
          signal: AbortSignal.timeout(10_000),
        }).catch(() => null);
        return Boolean(res?.ok);
      },
    };
  }
  return {
    async send(to, text) {
      log(`[sms] ${to} : ${text}`);
      return false; // rien n'est parti : l'alerte doit afficher 0 SMS
    },
  };
}
