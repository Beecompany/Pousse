/**
 * Factur-X (profil EN 16931) : XML CII embarqué dans la facture PDF/A-3,
 * format accepté par les plateformes agréées de la réforme française.
 * Fonction pure : le PDF est assemblé côté API.
 */
import { frInvoiceMentions } from './france';

export const FACTURX_PROFILE = 'urn:cen.eu:en16931:2017';
export const FACTURX_FILENAME = 'factur-x.xml';

export interface FxParty {
  name: string;
  address: string;
  postalCode: string;
  city: string;
  country: 'CH' | 'FR';
  vatNumber?: string | null;
  siren?: string | null;
  email?: string | null;
}

export interface FxInvoice {
  kind: 'invoice' | 'credit_note';
  number: string;
  issueDate: string;
  dueDate: string;
  periodFrom?: string | null;
  periodTo?: string | null;
  currency: 'CHF' | 'EUR';
  seller: FxParty & { legalForm?: string | null };
  buyer: FxParty;
  /** Montants signés tels qu'enregistrés (négatifs pour un avoir). */
  lines: Array<{ description: string; quantity: number; unitPrice: number; discountPercent: number; vatRate: number; lineTotal: number }>;
  vat: Array<{ rate: number; base: number; vat: number }>;
  totalExclVat: number;
  totalVat: number;
  rounding: number;
  totalInclVat: number;
  paidAmount?: number;
  vatRegistered: boolean;
  vatOnDebits: boolean;
  iban?: string | null;
  bic?: string | null;
  paymentReference?: string | null;
  creditedNumber?: string | null;
  note?: string | null;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const d102 = (iso: string) => `<udt:DateTimeString format="102">${iso.replace(/-/g, '')}</udt:DateTimeString>`;
const amt = (n: number) => (Math.round((n + Number.EPSILON) * 100) / 100).toFixed(2);
const price = (n: number) => String(Math.round(n * 10000) / 10000);
const qty = (n: number) => String(Math.round(n * 10000) / 10000);
const EXEMPT = 'TVA non applicable, art. 293 B du CGI';

function party(tag: string, p: FxParty & { legalForm?: string | null }) {
  const siren = p.siren?.replace(/\s/g, '');
  return [
    `<ram:${tag}>`,
    `<ram:Name>${esc(p.name)}</ram:Name>`,
    p.legalForm ? `<ram:Description>${esc(p.legalForm)}</ram:Description>` : '',
    siren ? `<ram:SpecifiedLegalOrganization><ram:ID schemeID="0002">${esc(siren)}</ram:ID></ram:SpecifiedLegalOrganization>` : '',
    '<ram:PostalTradeAddress>',
    `<ram:PostcodeCode>${esc(p.postalCode)}</ram:PostcodeCode>`,
    `<ram:LineOne>${esc(p.address.split('\n')[0] ?? '')}</ram:LineOne>`,
    `<ram:CityName>${esc(p.city)}</ram:CityName>`,
    `<ram:CountryID>${p.country}</ram:CountryID>`,
    '</ram:PostalTradeAddress>',
    p.email ? `<ram:URIUniversalCommunication><ram:URIID schemeID="EM">${esc(p.email)}</ram:URIID></ram:URIUniversalCommunication>` : '',
    p.vatNumber ? `<ram:SpecifiedTaxRegistration><ram:ID schemeID="VA">${esc(p.vatNumber.replace(/[\s.]/g, ''))}</ram:ID></ram:SpecifiedTaxRegistration>` : '',
    // Sans n° TVA (franchise en base) : identifiant fiscal local (BT-32), exigé par BR-E-02.
    !p.vatNumber && siren && tag === 'SellerTradeParty' ? `<ram:SpecifiedTaxRegistration><ram:ID schemeID="FC">${esc(siren)}</ram:ID></ram:SpecifiedTaxRegistration>` : '',
    `</ram:${tag}>`,
  ].join('');
}

/**
 * XML CII d'une facture ou d'un avoir. Les avoirs (TypeCode 381) portent des
 * montants positifs, comme l'exige la norme ; la facture d'origine est citée.
 */
export function facturXml(inv: FxInvoice): string {
  const credit = inv.kind === 'credit_note';
  const s = credit ? -1 : 1;
  const cat = inv.vatRegistered ? 'S' : 'E';
  const tax = (rate: number) =>
    `<ram:ApplicableTradeTax><ram:TypeCode>VAT</ram:TypeCode><ram:CategoryCode>${cat}</ram:CategoryCode><ram:RateApplicablePercent>${inv.vatRegistered ? rate : 0}</ram:RateApplicablePercent></ram:ApplicableTradeTax>`;
  const notes = [...frInvoiceMentions(inv), ...(inv.note ? [inv.note] : [])];
  const subject = (n: string) => (n.includes('pénalités') ? 'PMD' : n.includes('escompte') ? 'AAB' : 'AAI');

  const lines = inv.lines.map((l, i) => {
    const total = s * l.lineTotal;
    const q = s * l.quantity;
    const net = q ? total / q : 0;
    return [
      '<ram:IncludedSupplyChainTradeLineItem>',
      `<ram:AssociatedDocumentLineDocument><ram:LineID>${i + 1}</ram:LineID></ram:AssociatedDocumentLineDocument>`,
      `<ram:SpecifiedTradeProduct><ram:Name>${esc(l.description)}</ram:Name></ram:SpecifiedTradeProduct>`,
      '<ram:SpecifiedLineTradeAgreement>',
      l.discountPercent ? `<ram:GrossPriceProductTradePrice><ram:ChargeAmount>${price(l.unitPrice)}</ram:ChargeAmount></ram:GrossPriceProductTradePrice>` : '',
      `<ram:NetPriceProductTradePrice><ram:ChargeAmount>${price(net)}</ram:ChargeAmount></ram:NetPriceProductTradePrice>`,
      '</ram:SpecifiedLineTradeAgreement>',
      `<ram:SpecifiedLineTradeDelivery><ram:BilledQuantity unitCode="H87">${qty(q)}</ram:BilledQuantity></ram:SpecifiedLineTradeDelivery>`,
      '<ram:SpecifiedLineTradeSettlement>',
      tax(l.vatRate),
      `<ram:SpecifiedTradeSettlementLineMonetarySummation><ram:LineTotalAmount>${amt(total)}</ram:LineTotalAmount></ram:SpecifiedTradeSettlementLineMonetarySummation>`,
      '</ram:SpecifiedLineTradeSettlement>',
      '</ram:IncludedSupplyChainTradeLineItem>',
    ].join('');
  });

  const vatRows = (inv.vatRegistered ? inv.vat : [{ rate: 0, base: inv.totalExclVat, vat: 0 }]).map((v) =>
    [
      '<ram:ApplicableTradeTax>',
      `<ram:CalculatedAmount>${amt(s * v.vat)}</ram:CalculatedAmount>`,
      '<ram:TypeCode>VAT</ram:TypeCode>',
      inv.vatRegistered ? '' : `<ram:ExemptionReason>${EXEMPT}</ram:ExemptionReason>`,
      `<ram:BasisAmount>${amt(s * v.base)}</ram:BasisAmount>`,
      `<ram:CategoryCode>${cat}</ram:CategoryCode>`,
      inv.vatRegistered ? '' : '<ram:ExemptionReasonCode>VATEX-FR-FRANCHISE</ram:ExemptionReasonCode>',
      inv.vatRegistered && inv.vatOnDebits ? '<ram:DueDateTypeCode>5</ram:DueDateTypeCode>' : '',
      `<ram:RateApplicablePercent>${inv.vatRegistered ? v.rate : 0}</ram:RateApplicablePercent>`,
      '</ram:ApplicableTradeTax>',
    ].join(''),
  );

  const lineSum = inv.lines.reduce((a, l) => a + s * l.lineTotal, 0);
  const grand = s * (inv.totalExclVat + inv.totalVat);
  const paid = inv.paidAmount ?? 0;
  const due = s * inv.totalInclVat - paid;

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rsm:CrossIndustryInvoice xmlns:rsm="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100" xmlns:qdt="urn:un:unece:uncefact:data:standard:QualifiedDataType:100" xmlns:ram="urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100" xmlns:udt="urn:un:unece:uncefact:data:standard:UnqualifiedDataType:100">',
    `<rsm:ExchangedDocumentContext><ram:GuidelineSpecifiedDocumentContextParameter><ram:ID>${FACTURX_PROFILE}</ram:ID></ram:GuidelineSpecifiedDocumentContextParameter></rsm:ExchangedDocumentContext>`,
    '<rsm:ExchangedDocument>',
    `<ram:ID>${esc(inv.number)}</ram:ID>`,
    `<ram:TypeCode>${credit ? 381 : 380}</ram:TypeCode>`,
    `<ram:IssueDateTime>${d102(inv.issueDate)}</ram:IssueDateTime>`,
    ...notes.map((n) => `<ram:IncludedNote><ram:Content>${esc(n)}</ram:Content><ram:SubjectCode>${subject(n)}</ram:SubjectCode></ram:IncludedNote>`),
    '</rsm:ExchangedDocument>',
    '<rsm:SupplyChainTradeTransaction>',
    ...lines,
    '<ram:ApplicableHeaderTradeAgreement>',
    party('SellerTradeParty', inv.seller),
    party('BuyerTradeParty', inv.buyer),
    '</ram:ApplicableHeaderTradeAgreement>',
    '<ram:ApplicableHeaderTradeDelivery>',
    `<ram:ActualDeliverySupplyChainEvent><ram:OccurrenceDateTime>${d102(inv.periodTo ?? inv.issueDate)}</ram:OccurrenceDateTime></ram:ActualDeliverySupplyChainEvent>`,
    '</ram:ApplicableHeaderTradeDelivery>',
    '<ram:ApplicableHeaderTradeSettlement>',
    inv.paymentReference ? `<ram:PaymentReference>${esc(inv.paymentReference)}</ram:PaymentReference>` : '',
    `<ram:InvoiceCurrencyCode>${inv.currency}</ram:InvoiceCurrencyCode>`,
    inv.iban && !credit
      ? `<ram:SpecifiedTradeSettlementPaymentMeans><ram:TypeCode>58</ram:TypeCode><ram:PayeePartyCreditorFinancialAccount><ram:IBANID>${esc(inv.iban.replace(/\s/g, ''))}</ram:IBANID></ram:PayeePartyCreditorFinancialAccount>${inv.bic ? `<ram:PayeeSpecifiedCreditorFinancialInstitution><ram:BICID>${esc(inv.bic)}</ram:BICID></ram:PayeeSpecifiedCreditorFinancialInstitution>` : ''}</ram:SpecifiedTradeSettlementPaymentMeans>`
      : '',
    ...vatRows,
    inv.periodFrom && inv.periodTo
      ? `<ram:BillingSpecifiedPeriod><ram:StartDateTime>${d102(inv.periodFrom)}</ram:StartDateTime><ram:EndDateTime>${d102(inv.periodTo)}</ram:EndDateTime></ram:BillingSpecifiedPeriod>`
      : '',
    credit
      ? '<ram:SpecifiedTradePaymentTerms><ram:Description>Avoir à déduire du prochain règlement</ram:Description></ram:SpecifiedTradePaymentTerms>'
      : `<ram:SpecifiedTradePaymentTerms><ram:DueDateDateTime>${d102(inv.dueDate)}</ram:DueDateDateTime></ram:SpecifiedTradePaymentTerms>`,
    '<ram:SpecifiedTradeSettlementHeaderMonetarySummation>',
    `<ram:LineTotalAmount>${amt(lineSum)}</ram:LineTotalAmount>`,
    `<ram:TaxBasisTotalAmount>${amt(s * inv.totalExclVat)}</ram:TaxBasisTotalAmount>`,
    `<ram:TaxTotalAmount currencyID="${inv.currency}">${amt(s * inv.totalVat)}</ram:TaxTotalAmount>`,
    inv.rounding ? `<ram:RoundingAmount>${amt(s * inv.rounding)}</ram:RoundingAmount>` : '',
    `<ram:GrandTotalAmount>${amt(grand)}</ram:GrandTotalAmount>`,
    paid ? `<ram:TotalPrepaidAmount>${amt(paid)}</ram:TotalPrepaidAmount>` : '',
    `<ram:DuePayableAmount>${amt(due)}</ram:DuePayableAmount>`,
    '</ram:SpecifiedTradeSettlementHeaderMonetarySummation>',
    inv.creditedNumber ? `<ram:InvoiceReferencedDocument><ram:IssuerAssignedID>${esc(inv.creditedNumber)}</ram:IssuerAssignedID></ram:InvoiceReferencedDocument>` : '',
    '</ram:ApplicableHeaderTradeSettlement>',
    '</rsm:SupplyChainTradeTransaction>',
    '</rsm:CrossIndustryInvoice>',
  ].join('\n');
}

/** Métadonnées XMP Factur-X (schéma d'extension PDF/A et identification). */
export function facturxXmp(): string {
  return `
<rdf:Description xmlns:pdfaExtension="http://www.aiim.org/pdfa/ns/extension/" xmlns:pdfaSchema="http://www.aiim.org/pdfa/ns/schema#" xmlns:pdfaProperty="http://www.aiim.org/pdfa/ns/property#" rdf:about="">
  <pdfaExtension:schemas>
    <rdf:Bag>
      <rdf:li rdf:parseType="Resource">
        <pdfaSchema:schema>Factur-X PDFA Extension Schema</pdfaSchema:schema>
        <pdfaSchema:namespaceURI>urn:factur-x:pdfa:CrossIndustryDocument:invoice:1p0#</pdfaSchema:namespaceURI>
        <pdfaSchema:prefix>fx</pdfaSchema:prefix>
        <pdfaSchema:property>
          <rdf:Seq>
            <rdf:li rdf:parseType="Resource"><pdfaProperty:name>DocumentFileName</pdfaProperty:name><pdfaProperty:valueType>Text</pdfaProperty:valueType><pdfaProperty:category>external</pdfaProperty:category><pdfaProperty:description>name of the embedded XML invoice file</pdfaProperty:description></rdf:li>
            <rdf:li rdf:parseType="Resource"><pdfaProperty:name>DocumentType</pdfaProperty:name><pdfaProperty:valueType>Text</pdfaProperty:valueType><pdfaProperty:category>external</pdfaProperty:category><pdfaProperty:description>INVOICE</pdfaProperty:description></rdf:li>
            <rdf:li rdf:parseType="Resource"><pdfaProperty:name>Version</pdfaProperty:name><pdfaProperty:valueType>Text</pdfaProperty:valueType><pdfaProperty:category>external</pdfaProperty:category><pdfaProperty:description>The actual version of the Factur-X XML schema</pdfaProperty:description></rdf:li>
            <rdf:li rdf:parseType="Resource"><pdfaProperty:name>ConformanceLevel</pdfaProperty:name><pdfaProperty:valueType>Text</pdfaProperty:valueType><pdfaProperty:category>external</pdfaProperty:category><pdfaProperty:description>The conformance level of the embedded Factur-X data</pdfaProperty:description></rdf:li>
          </rdf:Seq>
        </pdfaSchema:property>
      </rdf:li>
    </rdf:Bag>
  </pdfaExtension:schemas>
</rdf:Description>
<rdf:Description xmlns:fx="urn:factur-x:pdfa:CrossIndustryDocument:invoice:1p0#" rdf:about="">
  <fx:DocumentType>INVOICE</fx:DocumentType>
  <fx:DocumentFileName>${FACTURX_FILENAME}</fx:DocumentFileName>
  <fx:Version>1.0</fx:Version>
  <fx:ConformanceLevel>EN 16931</fx:ConformanceLevel>
</rdf:Description>`;
}
