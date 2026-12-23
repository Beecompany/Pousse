/** Textes des e-mails de facturation (facture, avoir, rappels). Calcul pur, sans envoi. */

export interface BillingMailInput {
  kind: 'invoice' | 'credit_note';
  number: string;
  /** Facture corrigée, pour un avoir. */
  creditedNumber?: string | null;
  farm: string;
  customer: string;
  currency: string;
  /** Montant à annoncer : total de la facture ou de l'avoir, solde pour un rappel. */
  amount: number;
  issueDate: string;
  dueDate: string;
  /** Niveau du rappel (1 à 3) ; absent pour l'envoi de la facture elle-même. */
  reminderLevel?: number | null;
  phone?: string | null;
}
export interface MailText {
  subject: string;
  text: string;
  html: string;
}

const day = (iso: string) => iso.split('-').reverse().join('.');
const amountText = (n: number, currency: string) =>
  `${currency} ${Math.abs(n).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, '’')}`;
const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const paragraphsToHtml = (ps: string[]) =>
  `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#222">${ps
    .map((p) => `<p>${escapeHtml(p).replace(/\n/g, '<br>')}</p>`)
    .join('')}</div>`;

const compose = (subject: string, ps: string[]): MailText => ({
  subject: subject.replace(/[\r\n]+/g, ' '),
  text: ps.join('\n\n'),
  html: paragraphsToHtml(ps),
});

export function billingMail(m: BillingMailInput): MailText {
  const amount = amountText(m.amount, m.currency);
  const contact = `Pour toute question, répondez simplement à cet e-mail${m.phone ? ` ou appelez le ${m.phone}` : ''}.`;
  const sign = `Avec nos meilleures salutations\n${m.farm}`;
  const level = m.reminderLevel ?? 0;
  if (level > 0) {
    const title = level === 1 ? 'Rappel de paiement' : `${level}e rappel de paiement`;
    const body =
      level === 1
        ? `Sauf erreur de notre part, la facture ${m.number} du ${day(m.issueDate)}, échue le ${day(m.dueDate)}, n'est pas encore entièrement payée. Il s'agit peut-être d'un oubli.`
        : `Malgré notre précédent rappel, la facture ${m.number} du ${day(m.issueDate)}, échue le ${day(m.dueDate)}, reste ouverte.`;
    return compose(`${title} : facture ${m.number} – ${m.farm}`, [
      'Bonjour,',
      body,
      `Solde à payer : ${amount}. Le rappel, avec les indications de paiement, est joint en PDF.`,
      'Si votre paiement a été fait ces derniers jours, ne tenez pas compte de ce message.',
      contact,
      sign,
    ]);
  }
  if (m.kind === 'credit_note') {
    return compose(`Avoir ${m.number} – ${m.farm}`, [
      'Bonjour,',
      `Vous trouverez en pièce jointe l'avoir ${m.number} du ${day(m.issueDate)}, d'un montant de ${amount}${m.creditedNumber ? `, qui annule la facture ${m.creditedNumber}` : ''}.`,
      contact,
      sign,
    ]);
  }
  return compose(`Facture ${m.number} – ${m.farm}`, [
    'Bonjour,',
    `Vous trouverez en pièce jointe la facture ${m.number} du ${day(m.issueDate)}, d'un montant de ${amount}, payable jusqu'au ${day(m.dueDate)}.`,
    contact,
    'Merci de votre confiance.',
    sign,
  ]);
}

export function testMail(farm: string): MailText {
  return compose(`Essai d'envoi – ${farm}`, [
    'Bonjour,',
    "Cet e-mail d'essai confirme que Pousse peut envoyer vos factures et vos rappels avec Brevo.",
    farm,
  ]);
}
