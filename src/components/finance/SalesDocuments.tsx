import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { Plus, Trash2, Printer, Search } from "lucide-react";
import { useLive } from "@/lib/live/api";
import { isMissingFunction } from "@/lib/live/org-admin";
import { LiveBlock, Pill, ask } from "@/components/live/LiveBlock";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  getFinanceSettings, listSalesDocuments, getSalesDocument, saveSalesDocument, listFinanceClients, listPriceItems,
  requestSalesDocumentApproval, approveSalesDocument, issueSalesDocument, setQuoteOutcome, cancelSalesDocument,
  convertQuoteToInvoice, createCreditNote, retryZra, emailSalesDocument, NewAddressesError, has,
  type FinanceSettingsBundle, type FinancePermission, type SalesDocument, type SalesDocumentDetail, type SalesDocumentType,
  type SalesLineInput, type FinanceClient, type PriceItem, type SalesHeaderInput,
} from "@/lib/live/finance";
import { documentTotals, formatMoney } from "@/lib/finance/money";
import { DOCUMENT_LABELS } from "@/lib/finance/numbering";
import { DocumentRender, toRenderable } from "@/components/finance/DocumentRender";
import { SetupNotice } from "@/components/finance/FinanceSettings";
import { useAssistantRecord } from "@/lib/assistant/page-record";

type Kind = "quote" | "invoice" | "credit_note";
const KIND_LABEL: Record<Kind, string> = { quote: "Quotations", invoice: "Invoices", credit_note: "Credit notes" };
const STATUS_FILTERS: Record<Kind, { value: string; label: string }[]> = {
  quote: [{ value: "", label: "All" }, { value: "draft", label: "Drafts" }, { value: "sent", label: "Sent" }, { value: "accepted", label: "Accepted" }, { value: "declined", label: "Declined" }, { value: "converted", label: "Invoiced" }],
  invoice: [{ value: "", label: "All" }, { value: "draft", label: "Drafts" }, { value: "issued", label: "Issued" }, { value: "unpaid", label: "Unpaid" }, { value: "overdue", label: "Overdue" }],
  credit_note: [{ value: "", label: "All" }, { value: "draft", label: "Drafts" }, { value: "issued", label: "Issued" }],
};

const fmtDate = (d?: string | null) => (d ? new Date(d).toLocaleDateString("en-ZM", { day: "2-digit", month: "short", year: "numeric" }) : "—");
const errMsg = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong.");

export function StatusPill({ doc }: { doc: Pick<SalesDocument, "status" | "payment_state" | "is_expired" | "approval_status" | "zra_status"> }) {
  const tone = doc.status === "issued" ? (doc.payment_state === "paid" ? "ok" : doc.payment_state === "overdue" ? "bad" : "warn")
    : doc.status === "accepted" || doc.status === "converted" ? "ok" : doc.status === "declined" || doc.status === "void" || doc.status === "cancelled" ? "bad" : doc.status === "sent" ? "primary" : "muted";
  const label = doc.status === "issued" && doc.payment_state ? doc.payment_state.replace("_", " ") : doc.status === "converted" ? "invoiced" : doc.is_expired ? "expired" : doc.status;
  return (
    <span className="inline-flex flex-wrap gap-1">
      <Pill tone={tone}>{label}</Pill>
      {doc.status === "draft" && doc.approval_status === "pending" && <Pill tone="warn">awaiting approval</Pill>}
      {doc.status === "draft" && doc.approval_status === "approved" && <Pill tone="ok">approved</Pill>}
      {doc.zra_status === "failed" && <Pill tone="bad">ZRA failed</Pill>}
      {doc.zra_status === "pending" && <Pill>ZRA pending</Pill>}
    </span>
  );
}

/** Quotations / invoices / credit notes list for one issuing organization. Needs migration 0014. */
export function SalesDocuments({ organizationId, kind, permissions }: { organizationId: string; kind: Kind; permissions: FinancePermission[] }) {
  const [status, setStatus] = useState("");
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string | null; type: SalesDocumentType } | null>(null);
  const list = useLive<SalesDocument[]>(() => listSalesDocuments(organizationId, { type: kind, status: status || null, search: q || null }), [organizationId, kind, status, q]);
  const canManage = has(permissions, "finance.documents.manage");

  if (list.error && isMissingFunction(list.error)) return <SetupNotice migration="0014_sales_documents_and_payments.sql" what="Quotations and invoices" />;
  const rows = list.data ?? [];

  return (
    <div className="space-y-3">
      <LiveBlock title={KIND_LABEL[kind]} hint={kind === "credit_note" ? "Credit notes are raised from an issued invoice (open the invoice, then Credit note)." : undefined}
        loading={list.loading} error={list.error} empty={rows.length === 0} onReload={list.reload}
        actions={canManage && kind !== "credit_note" ? (
          <span className="flex gap-1.5">
            {kind === "quote" && <Button size="sm" variant="outline" onClick={() => setEditing({ id: null, type: "proforma" })}>New pro-forma</Button>}
            <Button size="sm" onClick={() => setEditing({ id: null, type: kind })}><Plus className="mr-1 h-3.5 w-3.5" />New {kind === "quote" ? "quotation" : "invoice"}</Button>
          </span>) : undefined}>
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <div className="flex gap-1">{STATUS_FILTERS[kind].map((f) => (
            <Button key={f.value} size="sm" variant={status === f.value ? "default" : "outline"} className="h-7 px-2 text-xs" onClick={() => setStatus(f.value)}>{f.label}</Button>))}
          </div>
          <form className="flex items-center gap-1" onSubmit={(e) => { e.preventDefault(); setQ(search.trim()); }}>
            <Input className="h-7 w-48 text-xs" placeholder="Number, client or reference" value={search} onChange={(e) => setSearch(e.target.value)} />
            <Button size="sm" variant="outline" className="h-7" type="submit" aria-label="Search"><Search className="h-3.5 w-3.5" /></Button>
          </form>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="text-left text-muted-foreground"><tr><th className="py-1">Number</th><th>Client</th><th>Date</th><th>{kind === "quote" ? "Valid until" : "Due"}</th><th className="text-right">Total</th>{kind === "invoice" && <th className="text-right">Balance</th>}<th className="pl-3">Status</th></tr></thead>
            <tbody>{rows.map((d) => (
              <tr key={d.id} className="cursor-pointer border-t hover:bg-muted/40" onClick={() => setOpenId(d.id)}>
                <td className="py-1.5 font-medium">{d.number ?? <span className="text-muted-foreground">Draft r{d.revision}</span>}{d.document_type === "proforma" && <span className="ml-1 text-[10px] text-muted-foreground">pro-forma</span>}</td>
                <td>{d.client_name}{d.site_name && <span className="text-muted-foreground"> · {d.site_name}</span>}</td>
                <td>{fmtDate(d.issue_date ?? d.created_at)}</td>
                <td>{fmtDate(kind === "quote" ? d.expiry_date : d.due_date)}</td>
                <td className="text-right tabular-nums">{formatMoney(Number(d.total), d.currency)}</td>
                {kind === "invoice" && <td className="text-right tabular-nums">{d.balance_due == null ? "—" : formatMoney(Number(d.balance_due), d.currency)}</td>}
                <td className="pl-3"><StatusPill doc={d} /></td>
              </tr>))}
            </tbody>
          </table>
        </div>
      </LiveBlock>
      {openId && <DocumentDetail organizationId={organizationId} id={openId} permissions={permissions} onClose={() => setOpenId(null)}
        onEdit={(id, type) => { setOpenId(null); setEditing({ id, type }); }} onOpen={(id) => setOpenId(id)} onChanged={list.reload} />}
      {editing && <DocumentEditor organizationId={organizationId} id={editing.id} type={editing.type} onClose={() => setEditing(null)}
        onSaved={(d) => { setEditing(null); list.reload(); setOpenId(d.id); }} />}
    </div>
  );
}

// ---- Editor ------------------------------------------------------------------------------------

interface EditLine { description: string; quantity: string; unit: string; unit_price: string; discount_percent: string; tax_code_id: string; price_item_id: string | null; product_id: string | null }
const blankLine = (taxId = ""): EditLine => ({ description: "", quantity: "1", unit: "each", unit_price: "", discount_percent: "", tax_code_id: taxId, price_item_id: null, product_id: null });

/** Create or edit a draft (or revise a sent quotation). Totals shown here are a preview; the database
 *  recomputes and stores the real ones on save, with the same rounding. */
export function DocumentEditor({ organizationId, id, type, onClose, onSaved }: { organizationId: string; id: string | null; type: SalesDocumentType; onClose: () => void; onSaved: (d: SalesDocument) => void }) {
  const settings = useLive<FinanceSettingsBundle>(() => getFinanceSettings(organizationId), [organizationId]);
  const clients = useLive<FinanceClient[]>(() => listFinanceClients(organizationId), [organizationId]);
  const prices = useLive<PriceItem[]>(() => listPriceItems(organizationId), [organizationId]);
  const existing = useLive<SalesDocumentDetail | null>(async () => (id ? getSalesDocument(organizationId, id) : null), [organizationId, id]);
  const [h, setH] = useState<Record<string, string>>({});
  const [lines, setLines] = useState<EditLine[]>([]);
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);

  const bundle = settings.data;
  const defaultTax = bundle?.tax_codes.find((t) => t.is_default && t.status === "active")?.id ?? "";
  useEffect(() => {
    if (ready || !bundle || (id && !existing.data)) return;
    const d = existing.data;
    setH({
      client_organization_id: d?.client_organization_id ?? "", client_location_id: d?.client_location_id ?? "", client_tpin: d?.client_tpin ?? "", client_email: d?.client_email ?? "",
      client_address: d?.client_address ?? "", currency: d?.currency ?? bundle.settings.base_currency, payment_term_id: d?.payment_term_id ?? bundle.settings.default_payment_term_id ?? "",
      template_id: d?.template_id ?? "", reference: d?.reference ?? "", customer_po: d?.customer_po ?? "", notes: d?.notes ?? "", terms: d?.terms ?? "", expiry_date: d?.expiry_date ?? "",
      exchange_rate: d ? String(d.exchange_rate) : "1",
    });
    setLines(d?.lines?.length ? d.lines.map((l) => ({ description: l.description, quantity: String(l.quantity), unit: l.unit ?? "each", unit_price: String(l.unit_price), discount_percent: l.discount_percent ? String(l.discount_percent) : "",
      tax_code_id: l.tax_code_id ?? "", price_item_id: l.price_item_id ?? null, product_id: l.product_id ?? null })) : [blankLine(defaultTax)]);
    setReady(true);
  }, [bundle, existing.data, id, ready, defaultTax]);

  const docType = existing.data?.document_type ?? type;
  const client = clients.data?.find((c) => c.id === h["client_organization_id"]);
  const vat = bundle?.settings.vat_registered ?? false;
  const rateOf = (taxId: string) => Number(bundle?.tax_codes.find((t) => t.id === taxId)?.rate ?? 0);
  const preview = useMemo(() => documentTotals(lines.map((l) => ({ quantity: Number(l.quantity) || 0, unitPrice: Number(l.unit_price) || 0, discountPercent: Number(l.discount_percent) || 0, taxRate: rateOf(l.tax_code_id) })), vat),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [lines, vat, bundle]);
  const set = (k: string, v: string) => setH((x) => ({ ...x, [k]: v }));
  const setLine = (i: number, patch: Partial<EditLine>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  const pickClient = (cid: string) => {
    const c = clients.data?.find((x) => x.id === cid);
    setH((x) => ({ ...x, client_organization_id: cid, client_location_id: "", client_tpin: c?.last_details?.client_tpin ?? "", client_email: c?.last_details?.client_email ?? "",
      client_address: c?.last_details?.client_address ?? "", currency: c?.last_details?.currency ?? x["currency"] ?? "" }));
  };
  const addPriceItem = (pid: string) => {
    const p = prices.data?.find((x) => x.id === pid); if (!p) return;
    setLines((ls) => [...ls.filter((l) => l.description.trim() || l.unit_price), { description: p.name, quantity: "1", unit: p.unit, unit_price: String(p.unit_price), discount_percent: "", tax_code_id: p.tax_code_id ?? defaultTax, price_item_id: p.id, product_id: null }]);
  };

  const save = async () => {
    if (!h["client_organization_id"]) { toast.error("Choose a client."); return; }
    const payload: SalesLineInput[] = lines.filter((l) => l.description.trim()).map((l) => ({
      description: l.description.trim(), quantity: Number(l.quantity), unit: l.unit || "each", unit_price: Number(l.unit_price || 0), discount_percent: Number(l.discount_percent || 0),
      tax_code_id: l.tax_code_id || null, price_item_id: l.price_item_id, product_id: l.product_id }));
    if (!payload.length) { toast.error("Add at least one line."); return; }
    const header: SalesHeaderInput = {
      client_location_id: h["client_location_id"] || null, client_tpin: h["client_tpin"] || null, client_email: h["client_email"] || null, client_address: h["client_address"] || null,
      currency: h["currency"], exchange_rate: Number(h["exchange_rate"] || 1), payment_term_id: h["payment_term_id"] || null, template_id: h["template_id"] || null,
      reference: h["reference"] || null, customer_po: h["customer_po"] || null, notes: h["notes"] || null, terms: h["terms"] || null,
      ...(docType === "quote" ? { expiry_date: h["expiry_date"] || null } : {}),
      ...(existing.data?.original_document_id ? {} : { client_organization_id: h["client_organization_id"] }),
    };
    if (!id) header.client_organization_id = h["client_organization_id"];
    setBusy(true);
    try {
      const saved = await saveSalesDocument(organizationId, { id, type: docType, header, lines: payload, expectedRevision: existing.data?.revision ?? null });
      toast.success(id ? "Changes saved." : `${DOCUMENT_LABELS[docType]} draft created.`);
      onSaved(saved);
    } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };

  const loading = settings.loading || clients.loading || (id ? existing.loading : false);
  const loadError = settings.error ?? clients.error ?? existing.error;
  const isNote = docType === "credit_note" || docType === "debit_note";

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-h-[92dvh] max-w-4xl overflow-y-auto">
        <DialogHeader><DialogTitle>{id ? `Edit ${DOCUMENT_LABELS[docType].toLowerCase()}${existing.data?.number ? ` ${existing.data.number}` : ""}` : `New ${DOCUMENT_LABELS[docType].toLowerCase()}`}</DialogTitle></DialogHeader>
        {loadError ? <p className="text-sm text-destructive">{loadError}</p> : loading || !ready || !bundle ? <p className="text-sm text-muted-foreground">Loading…</p> : (
          <div className="space-y-3 text-sm">
            {existing.data?.status === "sent" && <p className="rounded-md bg-accent p-2 text-xs">This quotation was already sent. Saving creates revision {existing.data.revision + 1}; it keeps its number and must be sent again.</p>}
            {!vat && <p className="rounded-md border border-dashed p-2 text-xs text-muted-foreground">VAT registration is off in finance settings, so no VAT is charged and invoices print as “Invoice”.</p>}
            <div className="grid gap-2 sm:grid-cols-3">
              <F label="Client *">
                <select className="h-9 w-full rounded-md border bg-background px-2" value={h["client_organization_id"]} disabled={isNote} onChange={(e) => pickClient(e.target.value)}>
                  <option value="">Select…</option>{clients.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </F>
              <F label="Site">
                <select className="h-9 w-full rounded-md border bg-background px-2" value={h["client_location_id"]} onChange={(e) => set("client_location_id", e.target.value)}>
                  <option value="">—</option>{client?.locations.map((l) => <option key={l.id} value={l.id}>{l.name}{l.city ? ` (${l.city})` : ""}</option>)}
                </select>
              </F>
              <F label="Currency">
                <select className="h-9 w-full rounded-md border bg-background px-2" value={h["currency"]} disabled={isNote} onChange={(e) => set("currency", e.target.value)}>
                  {bundle.settings.enabled_currencies.map((c) => <option key={c}>{c}</option>)}
                </select>
              </F>
              <F label="Client TPIN"><Input value={h["client_tpin"]} onChange={(e) => set("client_tpin", e.target.value)} /></F>
              <F label="Client email"><Input type="email" value={h["client_email"]} onChange={(e) => set("client_email", e.target.value)} /></F>
              <F label="Your reference"><Input value={h["reference"]} onChange={(e) => set("reference", e.target.value)} /></F>
              <F label="Client order / PO"><Input value={h["customer_po"]} onChange={(e) => set("customer_po", e.target.value)} /></F>
              {docType !== "quote" && !isNote ? (
                <F label="Payment terms">
                  <select className="h-9 w-full rounded-md border bg-background px-2" value={h["payment_term_id"]} onChange={(e) => set("payment_term_id", e.target.value)}>
                    <option value="">—</option>{bundle.payment_terms.filter((t) => t.status === "active").map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                  </select>
                </F>) : docType === "quote" ? <F label="Valid until (blank = default)"><Input type="date" value={h["expiry_date"]} onChange={(e) => set("expiry_date", e.target.value)} /></F> : <span />}
              <F label="Template">
                <select className="h-9 w-full rounded-md border bg-background px-2" value={h["template_id"]} onChange={(e) => set("template_id", e.target.value)}>
                  <option value="">Default</option>{bundle.templates.filter((t) => t.status === "active").map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select>
              </F>
              {h["currency"] !== bundle.settings.base_currency && <F label={`Rate to ${bundle.settings.base_currency}`}><Input type="number" step="0.000001" value={h["exchange_rate"]} onChange={(e) => set("exchange_rate", e.target.value)} /></F>}
            </div>
            <F label="Client address"><Textarea rows={2} value={h["client_address"]} onChange={(e) => set("client_address", e.target.value)} /></F>

            <div className="rounded-lg border">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b p-2">
                <span className="text-xs font-semibold">Lines</span>
                <span className="flex gap-1.5">
                  {!!prices.data?.length && (
                    <select className="h-8 rounded-md border bg-background px-2 text-xs" value="" onChange={(e) => addPriceItem(e.target.value)}>
                      <option value="">Add from price list…</option>{prices.data.map((p) => <option key={p.id} value={p.id}>{p.name} · {formatMoney(Number(p.unit_price), p.currency)}</option>)}
                    </select>)}
                  <Button size="sm" variant="outline" className="h-8" onClick={() => setLines((ls) => [...ls, blankLine(defaultTax)])}><Plus className="mr-1 h-3.5 w-3.5" />Line</Button>
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="text-left text-muted-foreground"><tr><th className="p-1.5">Description</th><th className="w-16">Qty</th><th className="w-20">Unit</th><th className="w-24">Price</th><th className="w-16">Disc %</th>{vat && <th className="w-28">VAT</th>}<th className="w-24 text-right">Amount</th><th className="w-8" /></tr></thead>
                  <tbody>{lines.map((l, i) => (
                    <tr key={i} className="border-t align-top">
                      <td className="p-1"><Textarea rows={1} className="min-h-8 text-xs" value={l.description} onChange={(e) => setLine(i, { description: e.target.value })} /></td>
                      <td className="p-1"><Input className="h-8 text-xs" type="number" min="0" step="any" value={l.quantity} onChange={(e) => setLine(i, { quantity: e.target.value })} /></td>
                      <td className="p-1"><Input className="h-8 text-xs" value={l.unit} onChange={(e) => setLine(i, { unit: e.target.value })} /></td>
                      <td className="p-1"><Input className="h-8 text-xs" type="number" min="0" step="0.01" value={l.unit_price} onChange={(e) => setLine(i, { unit_price: e.target.value })} /></td>
                      <td className="p-1"><Input className="h-8 text-xs" type="number" min="0" max="100" step="0.01" value={l.discount_percent} onChange={(e) => setLine(i, { discount_percent: e.target.value })} /></td>
                      {vat && <td className="p-1"><select className="h-8 w-full rounded-md border bg-background px-1 text-xs" value={l.tax_code_id} onChange={(e) => setLine(i, { tax_code_id: e.target.value })}>
                        {bundle.tax_codes.filter((t) => t.status === "active").map((t) => <option key={t.id} value={t.id}>{t.code} {t.rate ?? 0}%</option>)}</select></td>}
                      <td className="p-1 pt-2 text-right tabular-nums">{formatMoney(preview.lines[i]?.net ?? 0, h["currency"])}</td>
                      <td className="p-1"><Button size="icon" variant="ghost" className="h-8 w-8" aria-label="Remove line" onClick={() => setLines((ls) => ls.length > 1 ? ls.filter((_, j) => j !== i) : ls)}><Trash2 className="h-3.5 w-3.5" /></Button></td>
                    </tr>))}
                  </tbody>
                </table>
              </div>
              <div className="flex justify-end border-t p-2">
                <table className="text-xs">
                  <tbody>
                    <tr><td className="pr-4 text-muted-foreground">Subtotal</td><td className="text-right tabular-nums">{formatMoney(preview.subtotal, h["currency"])}</td></tr>
                    {preview.discount > 0 && <tr><td className="pr-4 text-muted-foreground">Discount</td><td className="text-right tabular-nums">−{formatMoney(preview.discount, h["currency"])}</td></tr>}
                    {vat && preview.taxByRate.map((t) => <tr key={t.rate}><td className="pr-4 text-muted-foreground">VAT {t.rate}%</td><td className="text-right tabular-nums">{formatMoney(t.tax, h["currency"])}</td></tr>)}
                    <tr className="font-bold"><td className="pr-4">Total</td><td className="text-right tabular-nums">{formatMoney(preview.total, h["currency"])}</td></tr>
                  </tbody>
                </table>
              </div>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <F label="Notes (printed)"><Textarea rows={2} value={h["notes"]} onChange={(e) => set("notes", e.target.value)} /></F>
              <F label="Terms (printed; blank uses the template's)"><Textarea rows={2} value={h["terms"]} onChange={(e) => set("terms", e.target.value)} /></F>
            </div>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button disabled={busy || !ready} onClick={() => void save()}>{busy ? "Saving…" : "Save draft"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function F({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="space-y-1"><Label className="text-xs">{label}</Label>{children}</div>;
}

// ---- Detail + actions ----------------------------------------------------------------------------

export function DocumentDetail({ organizationId, id, permissions, onClose, onEdit, onOpen, onChanged }: {
  organizationId: string; id: string; permissions: FinancePermission[]; onClose: () => void;
  onEdit: (id: string, type: SalesDocumentType) => void; onOpen: (id: string) => void; onChanged: () => void;
}) {
  const doc = useLive<SalesDocumentDetail>(() => getSalesDocument(organizationId, id), [organizationId, id]);
  const settings = useLive<FinanceSettingsBundle>(() => getFinanceSettings(organizationId), [organizationId]);
  const [busy, setBusy] = useState(false);
  const sendId = useRef<{ same: string; id: string } | null>(null);
  const d = doc.data;
  useAssistantRecord(d ? { type: "sales_document", id, label: `${DOCUMENT_LABELS[d.document_type]} ${d.number ?? "(draft)"} ${d.client_name ?? ""}` } : null);
  const canManage = has(permissions, "finance.documents.manage");
  const canIssue = has(permissions, "finance.documents.issue");

  const run = async (label: string, fn: () => Promise<SalesDocument | unknown>, open?: (r: SalesDocument) => void) => {
    setBusy(true);
    try { const r = await fn(); toast.success(label); doc.reload(); onChanged(); if (open && r && typeof r === "object" && "id" in r) open(r as SalesDocument); }
    catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };

  const isQuote = d?.document_type === "quote" || d?.document_type === "proforma";
  const threshold = settings.data?.settings.approval_threshold;
  const needsApproval = !!d && threshold != null && Number(d.total) >= Number(threshold) && d.approval_status !== "approved";
  const template = d?.template ?? settings.data?.templates.find((t) => t.is_default && (t.document_type === d?.document_type || t.document_type === "all")) ?? null;

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-h-[92dvh] max-w-4xl overflow-y-auto">
        <DialogHeader><DialogTitle className="flex flex-wrap items-center gap-2">{d ? `${DOCUMENT_LABELS[d.document_type]} ${d.number ?? "(draft)"}` : "Loading…"}{d && <StatusPill doc={d} />}</DialogTitle></DialogHeader>
        {doc.error ? <p className="text-sm text-destructive">{doc.error}</p> : !d ? <p className="text-sm text-muted-foreground">Loading…</p> : (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-1.5">
              {d.status === "draft" && canManage && <Button size="sm" variant="outline" disabled={busy} onClick={() => onEdit(d.id, d.document_type)}>Edit</Button>}
              {isQuote && d.status === "sent" && canManage && <Button size="sm" variant="outline" disabled={busy} onClick={() => onEdit(d.id, d.document_type)}>Revise</Button>}
              {d.status === "draft" && needsApproval && d.approval_status === "not_required" && canManage &&
                <Button size="sm" variant="outline" disabled={busy} onClick={() => void run("Sent for approval.", () => requestSalesDocumentApproval(organizationId, d.id))}>Request approval</Button>}
              {d.status === "draft" && d.can_approve && needsApproval &&
                <Button size="sm" variant="outline" disabled={busy} onClick={() => void run("Approved.", () => approveSalesDocument(organizationId, d.id, d.revision))}>Approve</Button>}
              {d.status === "draft" && (isQuote ? canManage : canIssue) && (
                <Button size="sm" disabled={busy || needsApproval} title={needsApproval ? `Needs a second person's approval (${formatMoney(Number(threshold), d.currency)} or more)` : undefined}
                  onClick={() => {
                    const msg = isQuote ? `Send ${DOCUMENT_LABELS[d.document_type].toLowerCase()} for ${formatMoney(Number(d.total), d.currency)} to ${d.client_name}? It gets its number now.`
                      : `Issue ${DOCUMENT_LABELS[d.document_type].toLowerCase()} for ${formatMoney(Number(d.total), d.currency)} to ${d.client_name}? Issued documents are final; mistakes are corrected with a credit note.`;
                    if (window.confirm(msg)) void run(isQuote ? "Sent." : "Issued.", () => issueSalesDocument(organizationId, d.id, d.revision));
                  }}>{isQuote ? "Mark as sent" : "Issue"}</Button>)}
              {isQuote && d.status === "sent" && canManage && <>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => void run("Marked accepted.", () => setQuoteOutcome(organizationId, d.id, "accepted"))}>Client accepted</Button>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => { const r = ask("Why did the client decline? (optional)", false); void run("Marked declined.", () => setQuoteOutcome(organizationId, d.id, "declined", r)); }}>Client declined</Button>
              </>}
              {isQuote && (d.status === "sent" || d.status === "accepted") && canManage && !d.related.some((r) => r.document_type === "invoice" && r.status !== "cancelled" && r.status !== "void") &&
                <Button size="sm" disabled={busy} onClick={() => void run("Draft invoice created from the quotation.", () => convertQuoteToInvoice(organizationId, d.id), (r) => onOpen(r.id))}>Convert to invoice</Button>}
              {d.document_type === "invoice" && d.status === "issued" && canManage &&
                <Button size="sm" variant="outline" disabled={busy} onClick={() => { const reason = ask("Reason for the credit note (printed on it)?"); if (reason) void run("Draft credit note created. Adjust the lines, then issue it.", () => createCreditNote(organizationId, d.id, reason), (r) => onOpen(r.id)); }}>Credit note</Button>}
              {d.zra_status === "failed" && canIssue && <Button size="sm" variant="outline" disabled={busy} onClick={() => void run("Queued for ZRA again.", () => retryZra(organizationId, d.id))}>Retry ZRA</Button>}
              {["draft", "sent", "accepted", "declined"].includes(d.status) && canManage &&
                <Button size="sm" variant="ghost" className="text-destructive" disabled={busy} onClick={() => { const reason = ask(`Reason for cancelling this ${DOCUMENT_LABELS[d.document_type].toLowerCase()}?`); if (reason) void run("Cancelled.", () => cancelSalesDocument(organizationId, d.id, reason)); }}>Cancel</Button>}
              {canManage && (d.status === "issued" || (isQuote && (d.status === "sent" || d.status === "accepted"))) &&
                <Button size="sm" variant="outline" disabled={busy} onClick={() => {
                  const to = window.prompt("Email to (separate several with commas)", d.client_email ?? "")?.split(/[,;\s]+/).map((x) => x.trim()).filter(Boolean);
                  if (!to?.length) return;
                  // The same send keeps its id until it succeeds, so trying again can't email twice.
                  const same = `${d.id}|${to.join(",")}`;
                  if (sendId.current?.same !== same) sendId.current = { same, id: crypto.randomUUID() };
                  const requestId = sendId.current.id;
                  void run(`Emailed to ${to.join(", ")}.`, async () => {
                    try { await emailSalesDocument(organizationId, d.id, to, { requestId }); }
                    catch (e) {
                      if (!(e instanceof NewAddressesError)) throw e;
                      if (!window.confirm(`Not used for ${d.client_name} before:\n\n${e.addresses.join("\n")}\n\nSend to ${e.addresses.length === 1 ? "this address" : "these addresses"}?`)) throw new Error("Not sent.");
                      await emailSalesDocument(organizationId, d.id, to, { requestId, confirmNew: true });
                    }
                    sendId.current = null;
                  });
                }}>Email</Button>}
              <Button size="sm" variant="outline" asChild><Link to="/document/$id" params={{ id: d.id }} target="_blank"><Printer className="mr-1 h-3.5 w-3.5" />Print / PDF</Link></Button>
            </div>
            {d.zra_error && <p className="rounded-md bg-destructive/10 p-2 text-xs text-destructive">ZRA: {d.zra_error}</p>}
            {d.status_reason && <p className="text-xs text-muted-foreground">Reason: {d.status_reason}</p>}
            {d.response_reason && <p className="text-xs text-muted-foreground">Client's note: {d.response_reason}</p>}

            <div className="grid gap-3 lg:grid-cols-[1fr_220px]">
              <div className="overflow-x-auto rounded-lg border bg-white p-4">
                <DocumentRender doc={toRenderable(d)} company={settings.data?.company ?? null} banks={settings.data?.bank_accounts ?? []} layout={template?.layout} />
              </div>
              <aside className="space-y-3 text-xs">
                {d.balance_due != null && <div className="rounded-lg border p-2"><p className="text-muted-foreground">Balance due</p><p className="text-lg font-bold tabular-nums">{formatMoney(Number(d.balance_due), d.currency)}</p></div>}
                {!!d.allocations.length && <Section title="Payments">{d.allocations.map((a) => <p key={a.payment_id + a.amount} className={a.status !== "active" ? "line-through text-muted-foreground" : ""}>{a.receipt_number} · {fmtDate(a.payment_date)} · {formatMoney(Number(a.amount), d.currency)}</p>)}</Section>}
                {!!d.related.length && <Section title="Related">{d.related.map((r) => <button key={r.id} className="block text-left text-primary hover:underline" onClick={() => onOpen(r.id)}>{DOCUMENT_LABELS[r.document_type]} {r.number ?? "(draft)"} · {r.status}</button>)}</Section>}
                {(d.job_reference || d.order_reference) && <Section title="Source">{d.job_reference && <p>Job {d.job_reference}</p>}{d.order_reference && <p>Order {d.order_reference}</p>}</Section>}
                <Section title="History">{d.revisions.map((r, i) => <p key={i}>r{r.revision} {r.event} · {fmtDate(r.created_at)}{r.by ? ` · ${r.by}` : ""}</p>)}</Section>
                {d.created_via !== "app" && <p className="text-muted-foreground">Created via {d.created_via}</p>}
              </aside>
            </div>
          </div>
        )}
        <DialogFooter><Button variant="outline" onClick={onClose}>Close</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return <div className="space-y-0.5"><p className="font-semibold">{title}</p>{children}</div>;
}
