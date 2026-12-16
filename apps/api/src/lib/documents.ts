/**
 * Documents PDF : bon de livraison, étiquettes de boîtes, facture avec
 * QR-facture suisse, rappel. Format A4, mise en page sobre.
 */
import { fileURLToPath } from 'node:url';
import { FACTURX_FILENAME, facturXml, facturxXmp, formatQrReference, formatSiren, frInvoiceMentions, type VatRow } from '@pousse/shared';
import PDFDocument from 'pdfkit';
import { SwissQRBill } from 'swissqrbill/pdf';

const MM = 72 / 25.4;
const A4 = { w: 595.28, h: 841.89 };
const M = 50;

export interface Party {
  name: string;
  address: string;
  postalCode: string;
  city: string;
  country: 'CH' | 'FR';
  vatNumber?: string | null;
  email?: string | null;
  phone?: string | null;
  /** France : SIREN, forme juridique et capital, immatriculation. */
  siren?: string | null;
  legalForm?: string | null;
  registration?: string | null;
}

/** Polices embarquées (obligatoires en PDF/A) : DejaVu Sans, licence libre. */
const FONT_DIR = fileURLToPath(new URL('../../assets/fonts/', import.meta.url));
function embedFonts(doc: PDFKit.PDFDocument) {
  doc.registerFont('Helvetica', `${FONT_DIR}DejaVuSans.ttf`);
  doc.registerFont('Helvetica-Bold', `${FONT_DIR}DejaVuSans-Bold.ttf`);
  doc.font('Helvetica');
}

export const frDate = (iso: string) => {
  const [y, m, d] = iso.split('-');
  return `${d}.${m}.${y}`;
};
const money = (n: number, currency = 'CHF') =>
  `${n.toLocaleString('fr-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${currency ? ` ${currency}` : ''}`;
const qtyFmt = (n: number) => n.toLocaleString('fr-CH', { maximumFractionDigits: 3 });

function collect(doc: PDFKit.PDFDocument): Promise<Buffer> {
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  return new Promise((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))));
}

function header(doc: PDFKit.PDFDocument, farm: Party, recipient: Party, title: string, meta: Array<[string, string]>) {
  doc.font('Helvetica-Bold').fontSize(14).fillColor('#2f6b3a').text(farm.name, M, M);
  doc.font('Helvetica').fontSize(9).fillColor('#333');
  doc.text(`${farm.address}, ${farm.postalCode} ${farm.city}`);
  const contact = [farm.phone, farm.email].filter(Boolean).join(' · ');
  if (contact) doc.text(contact);
  if (farm.country === 'FR') {
    const legal = [farm.legalForm, farm.siren ? `SIREN ${formatSiren(farm.siren)}` : null, farm.registration].filter(Boolean).join(' · ');
    if (legal) doc.text(legal);
    if (farm.vatNumber) doc.text(`TVA intracommunautaire ${farm.vatNumber}`);
  } else if (farm.vatNumber) doc.text(farm.vatNumber);
  // Fenêtre d'adresse (enveloppe C5/6 à droite, norme suisse).
  doc.fontSize(10).fillColor('#000').text(
    [recipient.name, recipient.address, `${recipient.postalCode} ${recipient.city}`, recipient.country !== farm.country ? recipient.country : '']
      .filter(Boolean)
      .join('\n'),
    118 * MM,
    50 * MM,
    { width: 80 * MM },
  );
  doc.font('Helvetica-Bold').fontSize(16).text(title, M, 95 * MM);
  doc.font('Helvetica').fontSize(9);
  let y = 95 * MM + 24;
  for (const [k, v] of meta) {
    doc.text(k, M, y, { width: 110, continued: false });
    doc.text(v, M + 110, y);
    y += 13;
  }
  doc.y = y + 10;
}

interface Column {
  label: string;
  width: number;
  align?: 'left' | 'right';
}

function table(doc: PDFKit.PDFDocument, cols: Column[], rows: string[][], bottomLimit = A4.h - M) {
  const drawRow = (cells: string[], bold = false) => {
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(9);
    const heights = cells.map((c, i) => doc.heightOfString(c, { width: cols[i]!.width - 6 }));
    const h = Math.max(...heights) + 6;
    if (doc.y + h > bottomLimit) doc.addPage();
    const y = doc.y;
    let x = M;
    cells.forEach((c, i) => {
      doc.text(c, x + 3, y + 3, { width: cols[i]!.width - 6, align: cols[i]!.align ?? 'left' });
      x += cols[i]!.width;
    });
    doc.moveTo(M, y + h).lineTo(M + cols.reduce((s, c) => s + c.width, 0), y + h).strokeColor('#ccc').lineWidth(0.5).stroke();
    doc.y = y + h;
  };
  drawRow(cols.map((c) => c.label), true);
  rows.forEach((r) => drawRow(r));
  doc.x = M;
}

// ---------------------------------------------------------------------------
// Bon de livraison
// ---------------------------------------------------------------------------

export interface DeliveryNote {
  farm: Party;
  customer: Party;
  number: string;
  orderNumber: string;
  deliveryDate: string;
  deliveryWindow?: string | null;
  lines: Array<{ product: string; sku: string; quantity: number; lots: string[]; bestBefore: string | null }>;
  note?: string | null;
}

export async function deliveryNotePdf(n: DeliveryNote): Promise<Buffer> {
  const doc = new PDFDocument({ size: 'A4', margin: M });
  const done = collect(doc);
  doc.info.Title = `Bon de livraison ${n.number}`;
  header(doc, n.farm, n.customer, 'Bon de livraison', [
    ['N°', n.number],
    ['Commande', n.orderNumber],
    ['Livraison', frDate(n.deliveryDate) + (n.deliveryWindow ? `, ${n.deliveryWindow}` : '')],
  ]);
  table(
    doc,
    [
      { label: 'Réf.', width: 70 },
      { label: 'Produit', width: 190 },
      { label: 'Qté', width: 45, align: 'right' },
      { label: 'Lot(s)', width: 110 },
      { label: 'À consommer jusqu’au', width: 80 },
    ],
    n.lines.map((l) => [l.sku, l.product, qtyFmt(l.quantity), l.lots.join(', ') || '–', l.bestBefore ? frDate(l.bestBefore) : '–']),
  );
  if (n.note) doc.moveDown().fontSize(9).text(`Remarque : ${n.note}`);
  doc.moveDown(3).fontSize(9).text('Reçu en bon état, le ____________   Signature : ______________________________');
  doc.end();
  return done;
}

// ---------------------------------------------------------------------------
// Étiquettes de boîtes (traçabilité, décision Q6)
// ---------------------------------------------------------------------------

export interface BoxLabel {
  farm: string;
  product: string;
  netGrams: number;
  lots: string[];
  bestBefore: string | null;
  customer: string;
}

/** Étiquettes 62 × 29 mm, une par boîte. */
export async function boxLabelsPdf(labels: BoxLabel[]): Promise<Buffer> {
  const doc = new PDFDocument({ size: [62 * MM, 29 * MM], margin: 0, autoFirstPage: false });
  const done = collect(doc);
  const pad = 2 * MM;
  const w = 62 * MM - 2 * pad;
  for (const l of labels) {
    doc.addPage();
    doc.font('Helvetica-Bold').fontSize(9).text(l.product, pad, pad, { width: w, height: 22, ellipsis: true });
    doc.font('Helvetica').fontSize(7.5);
    doc.text(`Poids net ${l.netGrams} g · Lot ${l.lots.join('/')}`, pad, pad + 24, { width: w, lineBreak: false });
    if (l.bestBefore) doc.font('Helvetica-Bold').text(`À consommer jusqu’au ${frDate(l.bestBefore)}`, pad, pad + 34, { width: w, lineBreak: false });
    doc.font('Helvetica').fontSize(6.5).text(`${l.farm} · ${l.customer}`, pad, pad + 46, { width: w, lineBreak: false });
  }
  doc.end();
  return done;
}

// ---------------------------------------------------------------------------
// Facture et rappel, avec QR-facture
// ---------------------------------------------------------------------------

export interface InvoiceDoc {
  kind: 'invoice' | 'credit_note';
  farm: Party;
  customer: Party;
  number: string;
  issueDate: string;
  dueDate: string;
  periodFrom?: string | null;
  periodTo?: string | null;
  currency: 'CHF' | 'EUR';
  lines: Array<{ description: string; quantity: number; unitPrice: number; discountPercent: number; vatRate: number; lineTotal: number }>;
  vat: VatRow[];
  totalExclVat: number;
  totalVat: number;
  rounding: number;
  totalInclVat: number;
  vatRegistered: boolean;
  iban: string | null;
  bic?: string | null;
  vatOnDebits?: boolean;
  paidAmount?: number;
  paymentReference: string | null;
  creditedNumber?: string | null;
  note?: string | null;
  /** Rappel : niveau et montant restant dû. */
  reminder?: { level: number; balance: number; date: string };
}

const REMINDER_TEXT = [
  '',
  'Sauf erreur de notre part, la facture ci-dessous n’a pas encore été réglée. Nous vous remercions de bien vouloir procéder au paiement dans les 10 jours.',
  'Malgré notre premier rappel, la facture ci-dessous reste impayée. Nous vous prions de la régler dans les 10 jours.',
  'Dernier rappel : sans paiement dans les 10 jours, nous serons contraints de suspendre les livraisons et d’engager une procédure de recouvrement.',
];

export async function invoicePdf(inv: InvoiceDoc): Promise<Buffer> {
  const isCredit = inv.kind === 'credit_note';
  const title = inv.reminder ? `${inv.reminder.level}${inv.reminder.level === 1 ? 'er' : 'e'} rappel` : isCredit ? 'Avoir' : 'Facture';
  const france = inv.farm.country === 'FR';
  // Facture française : Factur-X (PDF/A-3 avec le XML EN 16931 embarqué) ; un rappel n'est pas une facture.
  const facturX = france && !inv.reminder;
  const doc = new PDFDocument({
    size: 'A4',
    margin: M,
    ...(facturX ? { subset: 'PDF/A-3b' as const, pdfVersion: '1.7' as const, lang: 'fr-FR', displayTitle: true } : {}),
    // Police par défaut embarquée dès la création (sinon Helvetica standard, interdite en PDF/A).
    ...(france ? { font: `${FONT_DIR}DejaVuSans.ttf` } : {}),
    info: { Title: `${title} ${inv.number}`, Author: inv.farm.name, Creator: 'Pousse' },
  });
  const done = collect(doc);
  if (france) embedFonts(doc);
  const meta: Array<[string, string]> = [
    [isCredit ? 'N° d’avoir' : 'N° de facture', inv.number],
    ['Date', frDate(inv.reminder?.date ?? inv.issueDate)],
  ];
  if (inv.reminder) meta.push(['Facture du', frDate(inv.issueDate)]);
  if (inv.creditedNumber) meta.push(['Facture corrigée', inv.creditedNumber]);
  if (inv.periodFrom && inv.periodTo) meta.push(['Période', `${frDate(inv.periodFrom)} au ${frDate(inv.periodTo)}`]);
  if (!isCredit) meta.push(['Échéance', frDate(inv.dueDate)]);
  if (inv.customer.vatNumber) meta.push(['Votre n° TVA', inv.customer.vatNumber]);
  if (france && inv.customer.siren) meta.push(['Votre SIREN', formatSiren(inv.customer.siren)]);
  header(doc, inv.farm, inv.customer, title, meta);

  if (inv.reminder) doc.fontSize(10).text(REMINDER_TEXT[inv.reminder.level] ?? '', M, doc.y, { width: A4.w - 2 * M }).moveDown();

  const cur = inv.currency;
  table(
    doc,
    [
      { label: 'Désignation', width: 225 },
      { label: 'Qté', width: 45, align: 'right' },
      { label: 'Prix', width: 60, align: 'right' },
      { label: 'Rem.', width: 40, align: 'right' },
      { label: 'TVA', width: 40, align: 'right' },
      { label: `Total ${cur}`, width: 85, align: 'right' },
    ],
    inv.lines.map((l) => [
      l.description,
      qtyFmt(l.quantity),
      money(l.unitPrice, ''),
      l.discountPercent ? `${l.discountPercent} %` : '',
      inv.vatRegistered ? `${String(l.vatRate).replace('.', ',')} %` : '',
      money(l.lineTotal, ''),
    ]),
  );

  // Récapitulatif
  const right = (label: string, value: string, bold = false) => {
    if (doc.y > A4.h - M - 20) doc.addPage();
    const y = doc.y + 2;
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(bold ? 11 : 9);
    doc.text(label, 300, y, { width: 160, align: 'right' });
    doc.text(value, 460, y, { width: 85, align: 'right' });
    doc.y = y + (bold ? 16 : 13);
  };
  doc.moveDown(0.5);
  right('Total hors TVA', money(inv.totalExclVat, cur));
  if (inv.vatRegistered) for (const v of inv.vat) right(`TVA ${String(v.rate).replace('.', ',')} % sur ${money(v.base, '')}`, money(v.vat, cur));
  if (inv.rounding) right('Arrondi', money(inv.rounding, cur));
  right(isCredit ? 'Total de l’avoir' : 'Total TTC', money(inv.totalInclVat, cur), true);
  if (inv.reminder && inv.reminder.balance !== inv.totalInclVat) right('Reste dû', money(inv.reminder.balance, cur), true);
  if (!inv.vatRegistered && !france) doc.font('Helvetica').fontSize(8).text('Non assujetti à la TVA.', M, doc.y + 4);
  if (inv.note) doc.font('Helvetica').fontSize(9).text(inv.note, M, doc.y + 8, { width: A4.w - 2 * M });

  const amount = inv.reminder ? inv.reminder.balance : inv.totalInclVat;
  if (france) {
    // Virement SEPA et mentions obligatoires.
    doc.font('Helvetica').fontSize(9).fillColor('#000');
    let y = doc.y + 10;
    if (!isCredit && inv.iban && amount > 0) {
      const pay = [`Règlement par virement avant le ${frDate(inv.dueDate)}`, `IBAN ${inv.iban.replace(/(.{4})/g, '$1 ').trim()}${inv.bic ? ` · BIC ${inv.bic}` : ''}`];
      if (inv.paymentReference) pay.push(`Référence à indiquer : ${inv.paymentReference}`);
      doc.text(pay.join('\n'), M, y, { width: A4.w - 2 * M });
      y = doc.y + 8;
    }
    doc.fontSize(7.5).fillColor('#444').text(frInvoiceMentions({ vatRegistered: inv.vatRegistered, vatOnDebits: Boolean(inv.vatOnDebits) }).join(' '), M, y, { width: A4.w - 2 * M });
    if (facturX) {
      const xml = facturXml({
        ...inv,
        seller: inv.farm,
        buyer: inv.customer,
        vatOnDebits: Boolean(inv.vatOnDebits),
      });
      doc.file(Buffer.from(xml, 'utf8'), {
        name: FACTURX_FILENAME,
        type: 'text/xml',
        relationship: 'Data',
        description: 'Factur-X (EN 16931)',
        creationDate: new Date(`${inv.issueDate}T12:00:00Z`),
        modifiedDate: new Date(`${inv.issueDate}T12:00:00Z`),
      } as PDFKit.Mixins.PDFAttachmentOptions);
      (doc as unknown as { appendXML(xml: string): void }).appendXML(facturxXmp());
    }
    doc.end();
    return done;
  }

  // QR-facture suisse (pas pour un avoir).
  if (!isCredit && inv.iban && amount > 0) {
    const bill = new SwissQRBill(
      {
        currency: inv.currency,
        amount: Math.round(amount * 100) / 100,
        creditor: {
          account: inv.iban.replace(/\s/g, ''),
          name: inv.farm.name,
          address: inv.farm.address,
          zip: inv.farm.postalCode,
          city: inv.farm.city,
          country: inv.farm.country,
        },
        debtor: {
          name: inv.customer.name.slice(0, 70),
          address: inv.customer.address.slice(0, 70),
          zip: inv.customer.postalCode,
          city: inv.customer.city,
          country: inv.customer.country,
        },
        ...(inv.paymentReference ? { reference: inv.paymentReference } : {}),
        message: `Facture ${inv.number}`,
      },
      { language: 'FR' },
    );
    bill.attachTo(doc);
  } else if (!isCredit && inv.paymentReference) {
    doc.fontSize(9).text(`Référence de paiement : ${formatQrReference(inv.paymentReference)}`, M, doc.y + 10);
  }
  doc.end();
  return done;
}
