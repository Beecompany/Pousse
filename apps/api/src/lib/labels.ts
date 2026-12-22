import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';

const MM = 72 / 25.4;

export interface TrayLabel {
  code: string;
  variety: string;
  sowDate: string;
  harvestDate: string;
  seedLot: string | null;
}

const fr = (iso: string) => {
  const [y, m, d] = iso.split('-');
  return `${d}.${m}.${y}`;
};

/**
 * Étiquettes de plateaux, une par page, au format 62 × 29 mm (rouleau Brother
 * DK-22205 ou équivalent). Le format sera paramétrable par producteur.
 */
export async function trayLabelsPdf(labels: TrayLabel[], widthMm = 62, heightMm = 29): Promise<Buffer> {
  const doc = new PDFDocument({ size: [widthMm * MM, heightMm * MM], margin: 0, autoFirstPage: false });
  doc.info.Title = 'Étiquettes plateaux';
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))));

  const pad = 2 * MM;
  const qrSize = heightMm * MM - 2 * pad;
  for (const l of labels) {
    doc.addPage();
    const png = await QRCode.toBuffer(l.code, { errorCorrectionLevel: 'M', margin: 0, width: 300 });
    doc.image(png, pad, pad, { width: qrSize, height: qrSize });
    const x = pad * 2 + qrSize;
    const w = widthMm * MM - x - pad;
    doc.font('Helvetica-Bold').fontSize(11).text(l.code, x, pad, { width: w, lineBreak: false });
    doc.font('Helvetica-Bold').fontSize(9).text(l.variety, x, pad + 14, { width: w, height: 11, ellipsis: true });
    doc.font('Helvetica').fontSize(7.5);
    doc.text(`Semis ${fr(l.sowDate)}`, x, pad + 28, { width: w, lineBreak: false });
    doc.text(`Récolte ${fr(l.harvestDate)}`, x, pad + 38, { width: w, lineBreak: false });
    if (l.seedLot) doc.text(`Lot sem. ${l.seedLot}`, x, pad + 48, { width: w, height: 9, ellipsis: true });
  }
  doc.end();
  return done;
}

export interface LevelLabel {
  code: string;
  room: string;
  rack: string;
  level: number;
}

/**
 * Étiquettes des niveaux d'étagère, même rouleau 62 × 29 mm que les plateaux.
 * À coller sur le bord avant du niveau, scannées avant les plateaux qu'on y pose.
 */
export async function levelLabelsPdf(labels: LevelLabel[], widthMm = 62, heightMm = 29): Promise<Buffer> {
  const doc = new PDFDocument({ size: [widthMm * MM, heightMm * MM], margin: 0, autoFirstPage: false });
  doc.info.Title = 'Étiquettes niveaux';
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))));

  const pad = 2 * MM;
  const qrSize = heightMm * MM - 2 * pad;
  for (const l of labels) {
    doc.addPage();
    const png = await QRCode.toBuffer(l.code, { errorCorrectionLevel: 'M', margin: 0, width: 300 });
    doc.image(png, pad, pad, { width: qrSize, height: qrSize });
    const x = pad * 2 + qrSize;
    const w = widthMm * MM - x - pad;
    doc.font('Helvetica-Bold').fontSize(13).text(`${l.room} · ${l.rack}`, x, pad, { width: w, height: 16, ellipsis: true });
    doc.font('Helvetica-Bold').fontSize(18).text(`Niveau ${l.level}`, x, pad + 18, { width: w, lineBreak: false });
    doc.font('Helvetica').fontSize(7.5).text(l.code, x, pad + 44, { width: w, lineBreak: false });
  }
  doc.end();
  return done;
}
