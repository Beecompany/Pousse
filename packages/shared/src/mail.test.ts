import { describe, expect, it } from 'vitest';
import { type BillingMailInput, billingMail } from './mail';

const base: BillingMailInput = {
  kind: 'invoice',
  number: 'F-2027-0012',
  farm: 'Ferme <Exemple>',
  customer: 'Café',
  currency: 'CHF',
  amount: 1234.5,
  issueDate: '2027-03-31',
  dueDate: '2027-04-30',
};

describe('e-mails de facturation', () => {
  it('facture : numéro, montant et échéance, HTML échappé', () => {
    const m = billingMail(base);
    expect(m.subject).toBe('Facture F-2027-0012 – Ferme <Exemple>');
    expect(m.text).toContain('CHF 1’234.50, payable jusqu\'au 30.04.2027');
    expect(m.html).toContain('Ferme &lt;Exemple&gt;');
    expect(m.html).not.toContain('<Exemple>');
  });
  it('avoir : montant positif et facture annulée', () => {
    const m = billingMail({ ...base, kind: 'credit_note', number: 'A-1', amount: -50, creditedNumber: 'F-2027-0012' });
    expect(m.text).toContain('CHF 50.00, qui annule la facture F-2027-0012');
  });
  it('rappels : ton selon le niveau, solde', () => {
    expect(billingMail({ ...base, reminderLevel: 1, amount: 20 }).text).toContain('peut-être d\'un oubli');
    const second = billingMail({ ...base, reminderLevel: 2, amount: 20 });
    expect(second.subject).toContain('2e rappel de paiement');
    expect(second.text).toContain('Solde à payer : CHF 20.00');
  });
  it('objet sans saut de ligne', () => {
    expect(billingMail({ ...base, farm: 'A\r\nBcc: x' }).subject).not.toMatch(/[\r\n]/);
  });
});
