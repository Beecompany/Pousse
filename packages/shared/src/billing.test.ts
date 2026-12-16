import { describe, expect, it } from 'vitest';
import {
  creditorReference,
  formatQrReference,
  invoiceTotals,
  isQrIban,
  isValidCreditorReference,
  isValidIban,
  mod10Recursive,
  paymentReference,
  qrReference,
  reminderDue,
} from './billing';

describe('références de paiement', () => {
  it('référence QR (exemple officiel SIX)', () => {
    // 21 00000 00003 13947 14300 0901 + chiffre de contrôle 7
    expect(mod10Recursive('21000000000313947143000901')).toBe(7);
    expect(qrReference('21000000000313947143000901')).toBe('210000000003139471430009017');
    expect(formatQrReference('210000000003139471430009017')).toBe('21 00000 00003 13947 14300 09017');
  });
  it('référence créancier ISO 11649', () => {
    expect(creditorReference('539007547034')).toBe('RF18539007547034');
    expect(isValidCreditorReference('RF18 5390 0754 7034')).toBe(true);
    expect(isValidCreditorReference('RF19539007547034')).toBe(false);
  });
  it('IBAN et IBAN QR', () => {
    expect(isValidIban('CH44 3199 9123 0008 8901 2')).toBe(true);
    expect(isQrIban('CH44 3199 9123 0008 8901 2')).toBe(true);
    expect(isValidIban('CH93 0076 2011 6238 5295 7')).toBe(true);
    expect(isQrIban('CH93 0076 2011 6238 5295 7')).toBe(false);
    expect(isValidIban('CH93 0076 2011 6238 5295 8')).toBe(false);
  });
  it('choix de la référence selon l’IBAN', () => {
    expect(paymentReference('CH4431999123000889012', 'F-2027-0042')).toBe(qrReference('20270042'));
    expect(paymentReference('CH9300762011623852957', 'F-2027-0042')).toBe(creditorReference('20270042'));
  });
});

describe('totaux', () => {
  it('TVA par taux et arrondi au 5 centimes', () => {
    const t = invoiceTotals(
      [
        { lineTotal: 64.8, vatRate: 2.6 },
        { lineTotal: 24, vatRate: 2.6 },
        { lineTotal: 10, vatRate: 8.1 },
      ],
      'CHF',
    );
    expect(t.vat).toEqual([
      { rate: 2.6, base: 88.8, vat: 2.31 },
      { rate: 8.1, base: 10, vat: 0.81 },
    ]);
    expect(t).toMatchObject({ totalExclVat: 98.8, totalVat: 3.12, rounding: -0.02, totalInclVat: 101.9 });
  });
  it('pas d’arrondi en euros, pas de TVA si non assujetti', () => {
    expect(invoiceTotals([{ lineTotal: 10.01, vatRate: 5.5 }], 'EUR').totalInclVat).toBe(10.56);
    expect(invoiceTotals([{ lineTotal: 10.02, vatRate: 2.6 }], 'CHF', false)).toMatchObject({ totalVat: 0, totalInclVat: 10 });
  });
});

describe('relances', () => {
  const s = { dueDate: '2027-03-31', reminderLevel: 0, lastReminderOn: null, balance: 100 };
  it('après le délai de grâce, puis tous les 14 jours, 3 niveaux max', () => {
    expect(reminderDue(s, '2027-04-04')).toBeNull();
    expect(reminderDue(s, '2027-04-05')).toBe(1);
    expect(reminderDue({ ...s, reminderLevel: 1, lastReminderOn: '2027-04-05' }, '2027-04-18')).toBeNull();
    expect(reminderDue({ ...s, reminderLevel: 1, lastReminderOn: '2027-04-05' }, '2027-04-19')).toBe(2);
    expect(reminderDue({ ...s, reminderLevel: 3, lastReminderOn: '2027-04-05' }, '2027-06-01')).toBeNull();
    expect(reminderDue({ ...s, balance: 0 }, '2027-06-01')).toBeNull();
  });
});
