import { XMLParser } from 'fast-xml-parser';

/** Crédit lu dans un avis camt.054 (ou relevé camt.053) ISO 20022. */
export interface CamtCredit {
  amount: number;
  currency: string;
  bookingDate: string;
  reference: string | null;
  bankRef: string;
  debtor: string | null;
}

const arr = <T>(x: T | T[] | undefined): T[] => (x === undefined ? [] : Array.isArray(x) ? x : [x]);
const text = (x: unknown): string | null => {
  if (x === undefined || x === null) return null;
  if (typeof x === 'object' && '#text' in (x as object)) return String((x as { '#text': unknown })['#text']);
  return String(x);
};

/**
 * Extrait les crédits (CRDT) avec leur référence QR/SCOR. Les écritures
 * groupées (plusieurs TxDtls) donnent une ligne par transaction.
 */
export function parseCamt054(xml: string): CamtCredit[] {
  const doc = new XMLParser({ ignoreAttributes: false, removeNSPrefix: true, parseTagValue: false }).parse(xml);
  const root = doc?.Document?.BkToCstmrDbtCdtNtfctn ?? doc?.Document?.BkToCstmrStmt;
  if (!root) throw new Error('not_camt');
  const reports = arr(root.Ntfctn ?? root.Stmt);
  const out: CamtCredit[] = [];
  for (const r of reports) {
    for (const e of arr(r.Ntry)) {
      if (text(e.CdtDbtInd) !== 'CRDT') continue;
      if (e.RvslInd === 'true' || e.RvslInd === true) continue;
      const bookingDate = (text(e.BookgDt?.Dt) ?? text(e.BookgDt?.DtTm) ?? text(e.ValDt?.Dt) ?? '').slice(0, 10);
      const entryRef = text(e.AcctSvcrRef) ?? text(e.NtryRef) ?? '';
      const txs = arr(e.NtryDtls).flatMap((d: { TxDtls?: unknown }) => arr(d.TxDtls)) as Array<Record<string, any>>;
      const list = txs.length ? txs : [{}];
      list.forEach((t, i) => {
        const amt = t.Amt ?? t.AmtDtls?.TxAmt?.Amt ?? e.Amt;
        const bankRef = text(t.Refs?.AcctSvcrRef) ?? (list.length > 1 ? `${entryRef}/${i + 1}` : entryRef);
        out.push({
          amount: Number(text(amt)),
          currency: amt?.['@_Ccy'] ?? e.Amt?.['@_Ccy'] ?? 'CHF',
          bookingDate,
          reference: text(t.RmtInf?.Strd?.CdtrRefInf?.Ref)?.replace(/\s/g, '') ?? null,
          bankRef,
          debtor: text(t.RltdPties?.Dbtr?.Nm) ?? text(t.RltdPties?.Dbtr?.Pty?.Nm),
        });
      });
    }
  }
  return out;
}
