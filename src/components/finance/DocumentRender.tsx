import type { BankAccount, CompanyBranding, TemplateLayout } from "@/lib/live/finance";
import { formatMoney } from "@/lib/finance/money";
import { DOCUMENT_LABELS, type DocumentType } from "@/lib/finance/numbering";

/** Everything needed to print one sales document. Built from `get_sales_document` (migration 0014)
 *  or from sample data for the template preview. */
export interface RenderableDocument {
  document_type: DocumentType;
  number: string | null;
  status: string;
  issue_date: string | null;
  due_date: string | null;
  expiry_date: string | null;
  currency: string;
  exchange_rate?: number | null;
  reference?: string | null;
  customer_po?: string | null;
  client: { name: string; address?: string | null; tpin?: string | null; email?: string | null; site?: string | null };
  lines: { description: string; quantity: number; unit?: string | null; unit_price: number; discount_percent?: number | null; tax_code?: string | null; tax_rate?: number | null; line_net: number; line_tax: number; line_total: number }[];
  subtotal: number; discount_total: number; tax_total: number; total: number;
  amount_paid?: number; balance_due?: number;
  tax_breakdown?: { rate: number; net: number; tax: number }[];
  notes?: string | null; terms?: string | null; footer?: string | null;
  original_number?: string | null;
  zra?: { receipt_number?: string | null; signature?: string | null; qr_payload?: string | null; fiscalised_at?: string | null } | null;
  vat_registered: boolean;
  seller_tpin?: string | null;
}

const fmtDate = (d?: string | null) => (d ? new Date(d).toLocaleDateString("en-ZM", { day: "2-digit", month: "short", year: "numeric" }) : "—");

export function documentTitle(doc: Pick<RenderableDocument, "document_type" | "vat_registered">, layout?: TemplateLayout) {
  const custom = layout?.title?.[doc.document_type];
  if (custom) return custom;
  if (doc.document_type === "invoice") return doc.vat_registered ? "Tax invoice" : "Invoice";
  return DOCUMENT_LABELS[doc.document_type];
}

/** Printable document. Pure presentation: totals come from the server, never recomputed here. */
export function DocumentRender({ doc, company, banks, layout = {} }: { doc: RenderableDocument; company: CompanyBranding | null; banks: BankAccount[]; layout?: TemplateLayout }) {
  const accent = layout.accent || "#166534";
  const cols = layout.columns?.length ? layout.columns : ["description", "quantity", "unit_price", "tax", "amount"];
  const showTax = doc.vat_registered && cols.includes("tax");
  const bankRows = (layout.showBankDetails ?? true) ? banks.filter((b) => b.status === "active" && b.show_on.includes(doc.document_type) && (b.currency === doc.currency || banks.filter((x) => x.currency === doc.currency).length === 0)) : [];
  const logo = layout.logo ?? "left";
  const font = layout.font === "serif" ? "font-serif" : "font-sans";

  return (
    <article className={`bg-white text-neutral-900 ${font} text-[12px] leading-snug`} style={{ ["--accent" as string]: accent }}>
      <header className={`flex gap-4 border-b-4 pb-4 ${logo === "right" ? "flex-row-reverse" : logo === "center" ? "flex-col items-center text-center" : ""}`} style={{ borderColor: accent }}>
        {logo !== "none" && company?.logo_public_url && <img src={company.logo_public_url} alt="" className="h-16 w-auto object-contain" />}
        <div className={`flex-1 ${logo === "right" ? "text-left" : logo === "center" ? "" : "text-right"}`}>
          <p className="text-base font-bold">{company?.trading_name || company?.legal_name || "Your company"}</p>
          {company?.trading_name && company.legal_name !== company.trading_name && <p>{company.legal_name}</p>}
          {company?.address && <p className="whitespace-pre-line">{company.address}</p>}
          <p>{[company?.phone, company?.email, company?.website].filter(Boolean).join(" · ")}</p>
          {(doc.seller_tpin || company?.tax_number) && doc.vat_registered && <p>TPIN {doc.seller_tpin || company?.tax_number}</p>}
          {company?.registration_number && <p>Reg. no. {company.registration_number}</p>}
        </div>
      </header>

      {layout.headerNote && <p className="mt-2 text-[11px] italic text-neutral-600">{layout.headerNote}</p>}

      <section className="mt-4 flex flex-wrap justify-between gap-4">
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-wide text-neutral-500">{doc.document_type === "quote" ? "Prepared for" : "Bill to"}</p>
          <p className="font-semibold">{doc.client.name}</p>
          {doc.client.site && <p>{doc.client.site}</p>}
          {doc.client.address && <p className="whitespace-pre-line">{doc.client.address}</p>}
          {doc.client.tpin && <p>TPIN {doc.client.tpin}</p>}
          {doc.client.email && <p>{doc.client.email}</p>}
        </div>
        <div className="text-right">
          <h1 className="text-2xl font-extrabold uppercase tracking-wide" style={{ color: accent }}>{documentTitle(doc, layout)}</h1>
          <table className="ml-auto mt-1 text-[11px]"><tbody>
            <Meta k="Number" v={doc.number ?? (doc.status === "draft" ? "DRAFT" : "—")} />
            <Meta k="Date" v={fmtDate(doc.issue_date)} />
            {doc.document_type === "quote" && <Meta k="Valid until" v={fmtDate(doc.expiry_date)} />}
            {(doc.document_type === "invoice" || doc.document_type === "proforma" || doc.document_type === "debit_note") && <Meta k="Due" v={fmtDate(doc.due_date)} />}
            {doc.original_number && <Meta k="Against invoice" v={doc.original_number} />}
            {doc.customer_po && <Meta k="Your order no." v={doc.customer_po} />}
            {doc.reference && <Meta k="Reference" v={doc.reference} />}
            <Meta k="Currency" v={doc.currency + (doc.exchange_rate && doc.exchange_rate !== 1 ? ` (rate ${doc.exchange_rate})` : "")} />
          </tbody></table>
        </div>
      </section>

      <table className="mt-5 w-full border-collapse text-[11px]">
        <thead>
          <tr className="text-left text-white" style={{ background: accent }}>
            <th className="p-1.5">Description</th>
            {cols.includes("quantity") && <th className="p-1.5 text-right">Qty</th>}
            {cols.includes("unit_price") && <th className="p-1.5 text-right">Unit price</th>}
            {cols.includes("discount") && <th className="p-1.5 text-right">Disc.</th>}
            {showTax && <th className="p-1.5 text-right">VAT</th>}
            <th className="p-1.5 text-right">Amount</th>
          </tr>
        </thead>
        <tbody>
          {doc.lines.map((l, i) => (
            <tr key={i} className="border-b border-neutral-200 align-top">
              <td className="p-1.5 whitespace-pre-line">{l.description}</td>
              {cols.includes("quantity") && <td className="p-1.5 text-right tabular-nums">{l.quantity}{l.unit && l.unit !== "each" ? ` ${l.unit}` : ""}</td>}
              {cols.includes("unit_price") && <td className="p-1.5 text-right tabular-nums">{formatMoney(l.unit_price, doc.currency)}</td>}
              {cols.includes("discount") && <td className="p-1.5 text-right tabular-nums">{l.discount_percent ? `${l.discount_percent}%` : ""}</td>}
              {showTax && <td className="p-1.5 text-right tabular-nums">{l.tax_code ?? ""}{l.tax_rate != null ? ` ${l.tax_rate}%` : ""}</td>}
              <td className="p-1.5 text-right tabular-nums">{formatMoney(showTax ? l.line_net : l.line_net, doc.currency)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <section className="mt-3 flex flex-wrap justify-between gap-6">
        <div className="max-w-sm space-y-2">
          {showTax && doc.tax_breakdown && doc.tax_breakdown.length > 0 && (
            <table className="text-[10px]"><thead><tr className="text-neutral-500"><th className="pr-3 text-left">VAT rate</th><th className="pr-3 text-right">Net</th><th className="text-right">VAT</th></tr></thead>
              <tbody>{doc.tax_breakdown.map((t) => <tr key={t.rate}><td className="pr-3">{t.rate}%</td><td className="pr-3 text-right tabular-nums">{formatMoney(t.net, doc.currency)}</td><td className="text-right tabular-nums">{formatMoney(t.tax, doc.currency)}</td></tr>)}</tbody></table>
          )}
          {doc.notes && <p className="whitespace-pre-line"><span className="font-semibold">Notes: </span>{doc.notes}</p>}
        </div>
        <table className="ml-auto min-w-[220px] text-[12px]"><tbody>
          <Total k="Subtotal" v={formatMoney(doc.subtotal, doc.currency)} />
          {doc.discount_total > 0 && <Total k="Discount" v={`− ${formatMoney(doc.discount_total, doc.currency)}`} />}
          {doc.vat_registered && <Total k="VAT" v={formatMoney(doc.tax_total, doc.currency)} />}
          <tr className="border-t-2" style={{ borderColor: accent }}><td className="pt-1 pr-4 font-bold">Total</td><td className="pt-1 text-right font-bold tabular-nums">{formatMoney(doc.total, doc.currency)}</td></tr>
          {doc.amount_paid != null && doc.amount_paid > 0 && <Total k="Paid" v={formatMoney(doc.amount_paid, doc.currency)} />}
          {doc.balance_due != null && doc.document_type === "invoice" && <Total k="Balance due" v={formatMoney(doc.balance_due, doc.currency)} bold />}
        </tbody></table>
      </section>

      {bankRows.length > 0 && (
        <section className="mt-5 rounded border border-neutral-200 p-2 text-[11px]">
          <p className="mb-1 font-semibold">Payment details</p>
          {bankRows.map((b) => <p key={b.id}>{[b.bank_name, b.branch && `${b.branch} branch`, b.account_name && `A/c name ${b.account_name}`, b.account_number && `A/c no. ${b.account_number}`, b.swift_code && `SWIFT ${b.swift_code}`, b.mobile_money_number && `Mobile money ${b.mobile_money_number}`, b.currency].filter(Boolean).join(" · ")}</p>)}
        </section>
      )}

      {(layout.showTerms ?? true) && doc.terms && <p className="mt-3 whitespace-pre-line text-[10px] text-neutral-600"><span className="font-semibold">Terms: </span>{doc.terms}</p>}

      {doc.zra?.receipt_number && (
        <section className="mt-4 flex items-center gap-3 rounded border border-neutral-300 p-2 text-[10px]">
          {doc.zra.qr_payload && <ZraQr payload={doc.zra.qr_payload} />}
          <div><p className="font-semibold">ZRA Smart Invoice</p><p>Receipt no. {doc.zra.receipt_number}</p>{doc.zra.signature && <p className="break-all">Signature {doc.zra.signature}</p>}{doc.zra.fiscalised_at && <p>{new Date(doc.zra.fiscalised_at).toLocaleString()}</p>}</div>
        </section>
      )}

      {layout.showSignature && (
        <section className="mt-8 grid grid-cols-2 gap-8 text-[11px]">
          <div className="border-t border-neutral-400 pt-1">Authorised signature</div>
          <div className="border-t border-neutral-400 pt-1">{doc.document_type === "quote" ? "Accepted by (client)" : "Received by"}</div>
        </section>
      )}

      {(doc.footer || layout.notes) && <footer className="mt-6 border-t pt-2 text-center text-[10px] text-neutral-500 whitespace-pre-line">{[doc.footer, layout.notes].filter(Boolean).join("\n")}</footer>}
      {doc.status === "draft" && <p className="mt-2 text-center text-[10px] font-semibold uppercase tracking-widest text-red-600">Draft — not a valid {doc.document_type === "quote" ? "quotation" : "tax document"}</p>}
      {(doc.status === "void" || doc.status === "cancelled") && <p className="mt-2 text-center text-[10px] font-semibold uppercase tracking-widest text-red-600">{doc.status === "void" ? "Void" : "Cancelled"}</p>}
    </article>
  );
}

function Meta({ k, v }: { k: string; v: string }) { return <tr><td className="pr-3 text-neutral-500">{k}</td><td className="text-right font-medium">{v}</td></tr>; }
function Total({ k, v, bold }: { k: string; v: string; bold?: boolean }) { return <tr><td className={`pr-4 ${bold ? "font-bold" : ""}`}>{k}</td><td className={`text-right tabular-nums ${bold ? "font-bold" : ""}`}>{v}</td></tr>; }

/** QR rendered by the browser from the ZRA verification payload (no third-party QR service). */
function ZraQr({ payload }: { payload: string }) {
  return <img alt="ZRA verification QR" className="h-20 w-20" src={`data:image/svg+xml;utf8,${encodeURIComponent(qrSvg(payload))}`} />;
}

// Minimal placeholder: ZRA's VSDC returns the QR payload; rendering a scannable code needs a QR
// encoder. Until one is added (Phase 6), print the payload as text so the receipt is still verifiable.
function qrSvg(payload: string) {
  const safe = payload.replace(/[<&>]/g, "");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" fill="#fff" stroke="#000"/><text x="4" y="40" font-size="6">${safe.slice(0, 22)}</text></svg>`;
}

export const SAMPLE_DOCUMENT: RenderableDocument = {
  document_type: "invoice", number: "INV-2026-0001", status: "issued", issue_date: new Date().toISOString(), due_date: new Date(Date.now() + 30 * 864e5).toISOString(), expiry_date: null,
  currency: "ZMW", client: { name: "Sample Client Ltd", address: "Plot 12, Cairo Road\nLusaka", tpin: "2000000000", site: "Lusaka depot" },
  lines: [
    { description: "Call-out fee", quantity: 1, unit_price: 450, tax_code: "STD", tax_rate: 16, line_net: 450, line_tax: 72, line_total: 522 },
    { description: "Weighbridge calibration (60 t)", quantity: 1, unit_price: 3500, tax_code: "STD", tax_rate: 16, line_net: 3500, line_tax: 560, line_total: 4060 },
    { description: "Labour", quantity: 3, unit: "hour", unit_price: 250, tax_code: "STD", tax_rate: 16, line_net: 750, line_tax: 120, line_total: 870 },
  ],
  subtotal: 4700, discount_total: 0, tax_total: 752, total: 5452, amount_paid: 0, balance_due: 5452,
  tax_breakdown: [{ rate: 16, net: 4700, tax: 752 }], terms: "Payment within 30 days.", footer: "Thank you for your business.", vat_registered: true,
};

/** Map a document from get_sales_document / client_get_finance_document to the printable shape. */
export function toRenderable(d: import("@/lib/live/finance").SalesDocumentDetail): RenderableDocument {
  return {
    document_type: d.document_type, number: d.number, status: d.status, issue_date: d.issue_date, due_date: d.due_date, expiry_date: d.expiry_date,
    currency: d.currency, exchange_rate: d.exchange_rate, reference: d.reference, customer_po: d.customer_po,
    client: { name: d.client_name, address: d.client_address, tpin: d.client_tpin, email: d.client_email, site: d.site_name },
    lines: (d.lines ?? []).map((l) => ({ description: l.description, quantity: Number(l.quantity), unit: l.unit, unit_price: Number(l.unit_price), discount_percent: l.discount_percent == null ? null : Number(l.discount_percent),
      tax_code: l.tax_code, tax_rate: Number(l.tax_rate), line_net: Number(l.line_net), line_tax: Number(l.line_tax), line_total: Number(l.line_total) })),
    subtotal: Number(d.subtotal), discount_total: Number(d.discount_total), tax_total: Number(d.tax_total), total: Number(d.total),
    amount_paid: d.amount_paid == null ? undefined : Number(d.amount_paid), balance_due: d.balance_due == null ? undefined : Number(d.balance_due),
    tax_breakdown: (d.tax_breakdown ?? []).map((t) => ({ rate: Number(t.rate), net: Number(t.net), tax: Number(t.tax) })),
    notes: d.notes, terms: d.terms, footer: d.footer, original_number: d.original_number,
    zra: d.zra_status === "fiscalised" ? { receipt_number: d.zra_receipt_number, signature: d.zra_signature, qr_payload: d.zra_qr_payload, fiscalised_at: d.zra_fiscalised_at } : null,
    vat_registered: d.vat_registered, seller_tpin: d.seller_tpin,
  };
}
