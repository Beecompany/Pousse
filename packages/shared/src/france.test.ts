import { describe, expect, it } from 'vitest';
import { facturXml } from './facturx';
import { fecLines, frInvoiceMentions, frVatNumber, isValidSiren } from './france';

describe('identifiants français', () => {
  it('contrôle le SIREN (clé de Luhn)', () => {
    expect(isValidSiren('303 265 045')).toBe(true);
    expect(isValidSiren('303265046')).toBe(false);
    expect(isValidSiren('12345')).toBe(false);
  });
  it('déduit le n° de TVA intracommunautaire', () => {
    expect(frVatNumber('303265045')).toBe('FR40303265045');
    expect(frVatNumber('404833048')).toBe('FR83404833048');
  });
  it('mentions obligatoires selon le régime de TVA', () => {
    expect(frInvoiceMentions({ vatRegistered: false, vatOnDebits: false }).join(' ')).toContain('293 B');
    expect(frInvoiceMentions({ vatRegistered: true, vatOnDebits: true }).join(' ')).toContain('débits');
    expect(frInvoiceMentions({ vatRegistered: true, vatOnDebits: false }).join(' ')).toContain('40 €');
  });
});

describe('FEC', () => {
  const inv = { kind: 'invoice' as const, number: 'F-2027-0001', issueDate: '2027-01-31', customerCode: 'C1', customerName: 'Le Lac', vat: [{ rate: 5.5, base: 103.62, vat: 5.7 }], totalInclVat: 109.32, rounding: 0 };
  const av = { ...inv, kind: 'credit_note' as const, number: 'AV-2027-0001', issueDate: '2027-02-02', vat: [{ rate: 5.5, base: -103.62, vat: -5.7 }], totalInclVat: -109.32 };
  const lines = fecLines([inv, av], [{ id: 'p1', paidOn: '2027-02-10', amount: 50, invoiceNumber: 'F-2027-0001', customerCode: 'C1', customerName: 'Le Lac' }], '2027-12-31');
  const rows = lines.slice(1).map((l) => l.split('\t'));
  const num = (s: string) => Number(s.replace(',', '.'));

  it('18 colonnes, en-tête normalisé', () => {
    expect(lines[0]!.split('\t')).toHaveLength(18);
    expect(rows.every((r) => r.length === 18)).toBe(true);
  });
  it('chaque écriture est équilibrée, avoir inversé', () => {
    const byNum = new Map<string, number>();
    for (const r of rows) byNum.set(r[2]!, (byNum.get(r[2]!) ?? 0) + num(r[11]!) - num(r[12]!));
    for (const v of byNum.values()) expect(Math.abs(v)).toBeLessThan(0.001);
    expect(rows[0]).toEqual(expect.arrayContaining(['VE', 'VE000001', '20270131', '411000', 'C1', '109,32', '0,00']));
    const avoir411 = rows.find((r) => r[2] === 'VE000002' && r[4] === '411000')!;
    expect([avoir411[11], avoir411[12]]).toEqual(['0,00', '109,32']);
    expect(rows.filter((r) => r[0] === 'BQ')).toHaveLength(2);
  });
});

describe('Factur-X', () => {
  const base = {
    kind: 'invoice' as const, number: 'F-1', issueDate: '2027-01-31', dueDate: '2027-03-02', currency: 'EUR' as const,
    seller: { name: 'QCF & Co', address: '1 rue', postalCode: '74000', city: 'Annecy', country: 'FR' as const, siren: '303265045', vatNumber: 'FR40303265045' },
    buyer: { name: 'Le Lac', address: '3 quai', postalCode: '74000', city: 'Annecy', country: 'FR' as const },
    lines: [{ description: 'Radis <50 g>', quantity: 2, unitPrice: 3, discountPercent: 0, vatRate: 5.5, lineTotal: 6 }],
    vat: [{ rate: 5.5, base: 6, vat: 0.33 }], totalExclVat: 6, totalVat: 0.33, rounding: 0, totalInclVat: 6.33,
    vatRegistered: true, vatOnDebits: false, iban: 'FR7630006000011234567890189',
  };
  it('profil EN 16931, montants et échappement XML', () => {
    const x = facturXml(base);
    expect(x).toContain('urn:cen.eu:en16931:2017');
    expect(x).toContain('<ram:TypeCode>380</ram:TypeCode>');
    expect(x).toContain('QCF &amp; Co');
    expect(x).toContain('Radis &lt;50 g&gt;');
    expect(x).toContain('<ram:GrandTotalAmount>6.33</ram:GrandTotalAmount>');
    expect(x).toContain('<ram:ID schemeID="0002">303265045</ram:ID>');
  });
  it('avoir : type 381, montants positifs, facture d’origine citée', () => {
    const x = facturXml({ ...base, kind: 'credit_note', creditedNumber: 'F-1', lines: [{ ...base.lines[0]!, quantity: -2, lineTotal: -6 }], vat: [{ rate: 5.5, base: -6, vat: -0.33 }], totalExclVat: -6, totalVat: -0.33, totalInclVat: -6.33 });
    expect(x).toContain('<ram:TypeCode>381</ram:TypeCode>');
    expect(x).toContain('<ram:DuePayableAmount>6.33</ram:DuePayableAmount>');
    expect(x).toContain('<ram:IssuerAssignedID>F-1</ram:IssuerAssignedID>');
  });
});
