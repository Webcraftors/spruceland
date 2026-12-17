import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Plus } from "lucide-react";
import { useLive } from "@/lib/live/api";
import { isMissingFunction } from "@/lib/live/org-admin";
import { LiveBlock, Pill, ask } from "@/components/live/LiveBlock";
import { FormDialog, type Field } from "@/components/live/FormDialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  getFinanceSettings, listPriceItems, saveFinanceSettings, saveTaxCode, saveBankAccount, savePaymentTerm, savePaymentMethod,
  savePriceItem, saveDocumentSequence, setFinanceRecordStatus, has,
  type FinanceSettingsBundle, type FinanceRecordKind, type TaxCode, type BankAccount, type PriceItem, type DocumentSequence,
} from "@/lib/live/finance";
import { formatDocumentNumber, validatePattern, DOCUMENT_LABELS, type DocumentType } from "@/lib/finance/numbering";
import { formatMoney } from "@/lib/finance/money";
import { DocumentTemplates } from "@/components/finance/DocumentTemplates";

/** Settings → Finance for one issuing organization (STGL by default; any organization from Super Admin).
 *  Everything here is data the owner can change: VAT, tax codes, numbering, currencies, bank details,
 *  terms, price list, templates and the ZRA connection. Needs migration 0013. */
export function FinanceSettings({ organizationId }: { organizationId: string }) {
  const { data, error, loading, reload } = useLive<FinanceSettingsBundle>(() => getFinanceSettings(organizationId), [organizationId]);

  if (error && isMissingFunction(error)) return <SetupNotice migration="0013_finance_foundation.sql" />;
  if (!data) return <LiveBlock title="Finance settings" loading={loading} error={error} empty onReload={reload}>{null}</LiveBlock>;
  const canEdit = has(data.permissions, "finance.settings.manage");

  return (
    <div className="space-y-4">
      {!canEdit && <p className="rounded-lg border border-dashed p-3 text-xs text-muted-foreground">You can view these settings. Changing them needs the “Manage finance settings” permission.</p>}
      <GeneralSettings organizationId={organizationId} bundle={data} canEdit={canEdit} onSaved={reload} />
      <TaxCodes organizationId={organizationId} rows={data.tax_codes} canEdit={canEdit} onSaved={reload} />
      <Numbering organizationId={organizationId} rows={data.sequences} canEdit={canEdit} onSaved={reload} />
      <BankAccounts organizationId={organizationId} rows={data.bank_accounts} currencies={data.settings.enabled_currencies} canEdit={canEdit} onSaved={reload} />
      <TermsAndMethods organizationId={organizationId} bundle={data} canEdit={canEdit} onSaved={reload} />
      <PriceList organizationId={organizationId} bundle={data} canEdit={canEdit} />
      <DocumentTemplates organizationId={organizationId} bundle={data} canEdit={canEdit} onSaved={reload} />
    </div>
  );
}

export function SetupNotice({ migration, what = "Finance" }: { migration: string; what?: string }) {
  return (
    <div className="rounded-xl border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
      <p className="font-semibold text-foreground">{what} isn't installed in the database yet</p>
      <p className="mx-auto mt-1 max-w-md">Apply migration <code className="rounded bg-muted px-1">{migration}</code> once the database is resumed. Nothing is lost in the meantime.</p>
    </div>
  );
}

const done = (label: string, reload: () => void) => (p: Promise<unknown>) =>
  p.then(() => { toast.success(label); reload(); }).catch((e) => toast.error(e instanceof Error ? e.message : "That didn't save."));

function archiveToggle(organizationId: string, kind: FinanceRecordKind, id: string, status: string, name: string, reload: () => void) {
  const next = status === "active" ? "archived" : "active";
  const reason = ask(`Reason for ${next === "archived" ? "archiving" : "restoring"} ${name}?`);
  if (!reason) return;
  void done(`${name} ${next === "archived" ? "archived" : "restored"}.`, reload)(setFinanceRecordStatus(organizationId, kind, id, next, reason));
}

// ---- General + ZRA --------------------------------------------------------------------------

function GeneralSettings({ organizationId, bundle, canEdit, onSaved }: { organizationId: string; bundle: FinanceSettingsBundle; canEdit: boolean; onSaved: () => void }) {
  const s = bundle.settings;
  const [form, setForm] = useState(() => ({
    vat_registered: s.vat_registered, tpin: s.tpin ?? bundle.company?.tax_number ?? "", base_currency: s.base_currency,
    enabled_currencies: s.enabled_currencies.join(", "), quote_validity_days: String(s.quote_validity_days),
    default_payment_term_id: s.default_payment_term_id ?? "", approval_threshold: s.approval_threshold == null ? "" : String(s.approval_threshold),
    quote_footer: s.footers?.["quote"] ?? "", invoice_footer: s.footers?.["invoice"] ?? "", receipt_footer: s.footers?.["receipt"] ?? "",
    zra_enabled: s.zra_enabled, zra_vsdc_url: s.zra_vsdc_url ?? "", zra_branch_id: s.zra_branch_id ?? "", zra_device_serial: s.zra_device_serial ?? "",
  }));
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setForm((f) => ({ ...f, [k]: v }));
  const currencies = form.enabled_currencies.split(/[,\s]+/).map((c) => c.trim().toUpperCase()).filter(Boolean);

  const save = async () => {
    const reason = ask("Reason for this change (kept in the audit trail)?");
    if (!reason) return;
    setBusy(true);
    try {
      await saveFinanceSettings(organizationId, {
        vat_registered: form.vat_registered, tpin: form.tpin, base_currency: form.base_currency.toUpperCase(), enabled_currencies: currencies,
        quote_validity_days: Number(form.quote_validity_days) || 30, default_payment_term_id: form.default_payment_term_id || null,
        approval_threshold: form.approval_threshold === "" ? null : Number(form.approval_threshold),
        footers: { quote: form.quote_footer, invoice: form.invoice_footer, receipt: form.receipt_footer },
        zra_enabled: form.zra_enabled, zra_vsdc_url: form.zra_vsdc_url, zra_branch_id: form.zra_branch_id, zra_device_serial: form.zra_device_serial,
      }, reason);
      toast.success("Finance settings saved."); onSaved();
    } catch (e) { toast.error(e instanceof Error ? e.message : "That didn't save."); }
    finally { setBusy(false); }
  };

  return (
    <LiveBlock title="General" hint="VAT, currencies, quote validity, payment terms and document footers." loading={false} error={null} empty={false} onReload={onSaved}
      actions={canEdit ? <Button size="sm" disabled={busy} onClick={save}>{busy ? "Saving…" : "Save"}</Button> : undefined}>
      <fieldset disabled={!canEdit} className="grid gap-3 sm:grid-cols-2">
        <ToggleRow label="VAT registered" desc="Off: documents say “Invoice” and carry no VAT. On: “Tax invoice”, VAT per line, TPIN shown." checked={form.vat_registered} onChange={(v) => set("vat_registered", v)} />
        <Labeled label="TPIN"><Input value={form.tpin} onChange={(e) => set("tpin", e.target.value)} placeholder="Required when VAT registered" /></Labeled>
        <Labeled label="Enabled currencies (comma separated)"><Input value={form.enabled_currencies} onChange={(e) => set("enabled_currencies", e.target.value)} placeholder="ZMW, USD" /></Labeled>
        <Labeled label="Base currency">
          <select className="h-9 w-full rounded-md border bg-background px-2 text-sm" value={form.base_currency} onChange={(e) => set("base_currency", e.target.value)}>
            {currencies.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </Labeled>
        <Labeled label="Quote valid for (days)"><Input type="number" min={1} max={365} value={form.quote_validity_days} onChange={(e) => set("quote_validity_days", e.target.value)} /></Labeled>
        <Labeled label="Default payment terms">
          <select className="h-9 w-full rounded-md border bg-background px-2 text-sm" value={form.default_payment_term_id} onChange={(e) => set("default_payment_term_id", e.target.value)}>
            <option value="">None</option>
            {bundle.payment_terms.filter((t) => t.status === "active").map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </Labeled>
        <Labeled label="Second approval above (blank = never)"><Input type="number" min={0} value={form.approval_threshold} onChange={(e) => set("approval_threshold", e.target.value)} /></Labeled>
        <div />
        <Labeled label="Quote footer"><Textarea rows={2} value={form.quote_footer} onChange={(e) => set("quote_footer", e.target.value)} /></Labeled>
        <Labeled label="Invoice footer"><Textarea rows={2} value={form.invoice_footer} onChange={(e) => set("invoice_footer", e.target.value)} /></Labeled>
        <Labeled label="Receipt footer"><Textarea rows={2} value={form.receipt_footer} onChange={(e) => set("receipt_footer", e.target.value)} /></Labeled>
        <div />
        <div className="sm:col-span-2 rounded-lg border border-border p-3 space-y-3">
          <ToggleRow label="ZRA Smart Invoice" desc="Sends each issued invoice and credit note to ZRA through your VSDC and prints the fiscal receipt number and QR code. Needs VAT registration and a registered VSDC." checked={form.zra_enabled} onChange={(v) => set("zra_enabled", v)} />
          {form.zra_enabled && (
            <div className="grid gap-3 sm:grid-cols-3">
              <Labeled label="VSDC address"><Input value={form.zra_vsdc_url} onChange={(e) => set("zra_vsdc_url", e.target.value)} placeholder="http://vsdc.local:8080" /></Labeled>
              <Labeled label="Branch id"><Input value={form.zra_branch_id} onChange={(e) => set("zra_branch_id", e.target.value)} placeholder="00" /></Labeled>
              <Labeled label="Device serial"><Input value={form.zra_device_serial} onChange={(e) => set("zra_device_serial", e.target.value)} /></Labeled>
            </div>
          )}
        </div>
      </fieldset>
    </LiveBlock>
  );
}

function ToggleRow({ label, desc, checked, onChange }: { label: string; desc: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex items-start justify-between gap-3 rounded-md border border-border p-3">
      <div><div className="text-sm font-medium">{label}</div><div className="text-[11px] text-muted-foreground">{desc}</div></div>
      <Switch checked={checked} onCheckedChange={onChange} />
    </div>
  );
}

export function Labeled({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="space-y-1"><Label className="text-xs">{label}</Label>{children}</div>;
}

// ---- Tax codes ------------------------------------------------------------------------------

function TaxCodes({ organizationId, rows, canEdit, onSaved }: { organizationId: string; rows: TaxCode[]; canEdit: boolean; onSaved: () => void }) {
  const [editing, setEditing] = useState<TaxCode | "new" | null>(null);
  const today = new Date().toISOString().slice(0, 10);
  const t = editing && editing !== "new" ? editing : null;
  const fields: Field[] = [
    { name: "code", label: "Code (e.g. STD)", required: true, initial: t?.code ?? "" },
    { name: "label", label: "Label", required: true, initial: t?.label ?? "" },
    { name: "rate", label: "Rate %", type: "number", required: true, initial: t?.rate == null ? "" : String(t.rate) },
    { name: "effective", label: "Rate applies from", type: "date", required: true, initial: today },
    { name: "zra", label: "ZRA tax category (A–E, optional)", initial: t?.zra_category ?? "" },
    { name: "default", label: "Default code for new lines", type: "select", options: [{ value: "yes", label: "Yes" }, { value: "no", label: "No" }], initial: t?.is_default ? "yes" : "no" },
  ];
  return (
    <>
      <LiveBlock title="Tax codes" hint="Rate changes are effective-dated: documents already issued keep the rate they were issued with." loading={false} error={null} empty={!rows.length} onReload={onSaved}
        actions={canEdit ? <Button size="sm" onClick={() => setEditing("new")}><Plus className="mr-1 h-3.5 w-3.5" />New tax code</Button> : undefined}>
        <div className="space-y-2">
          {rows.map((r) => (
            <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-background p-3">
              <div>
                <p className="text-sm font-semibold">{r.code} · {r.label} <span className="font-normal text-muted-foreground">{r.rate ?? "—"}%</span></p>
                <p className="text-[11px] text-muted-foreground">{r.rates.length > 1 ? `Rate history: ${r.rates.map((x) => `${x.rate}% from ${x.effective_from}`).join(", ")}` : "No rate changes"}{r.zra_category ? ` · ZRA ${r.zra_category}` : ""}</p>
              </div>
              <div className="flex items-center gap-2">
                {r.is_default && <Pill tone="primary">default</Pill>}
                <Pill tone={r.status === "active" ? "ok" : "bad"}>{r.status}</Pill>
                {canEdit && <Button size="sm" variant="outline" onClick={() => setEditing(r)}>Edit</Button>}
                {canEdit && <Button size="sm" variant="outline" onClick={() => archiveToggle(organizationId, "tax_code", r.id, r.status, r.code, onSaved)}>{r.status === "active" ? "Archive" : "Restore"}</Button>}
              </div>
            </div>
          ))}
        </div>
      </LiveBlock>
      {editing && (
        <FormDialog open title={t ? `Edit ${t.code}` : "New tax code"} fields={fields} onClose={() => setEditing(null)}
          onSubmit={async (v) => { await done("Tax code saved.", onSaved)(saveTaxCode(organizationId, { id: t?.id ?? null, code: v["code"] ?? "", label: v["label"] ?? "", rate: Number(v["rate"]), effectiveFrom: v["effective"] || today, isDefault: v["default"] === "yes", zraCategory: v["zra"] || null })); }} />
      )}
    </>
  );
}

// ---- Numbering ------------------------------------------------------------------------------

function Numbering({ organizationId, rows, canEdit, onSaved }: { organizationId: string; rows: DocumentSequence[]; canEdit: boolean; onSaved: () => void }) {
  return (
    <LiveBlock title="Document numbering" hint="Tokens: {PREFIX} {YYYY} {YY} {MM} {SEQ} {SEQ:4}. Set the next number to continue from your current books. Numbers are gapless and never go backwards." loading={false} error={null} empty={!rows.length} onReload={onSaved}>
      <div className="space-y-2">{rows.map((r) => <SequenceRow key={r.document_type} organizationId={organizationId} row={r} canEdit={canEdit} onSaved={onSaved} />)}</div>
    </LiveBlock>
  );
}

function SequenceRow({ organizationId, row, canEdit, onSaved }: { organizationId: string; row: DocumentSequence; canEdit: boolean; onSaved: () => void }) {
  const [prefix, setPrefix] = useState(row.prefix);
  const [pattern, setPattern] = useState(row.pattern);
  const [next, setNext] = useState(String(row.next_number));
  const [reset, setReset] = useState(row.reset_period);
  useEffect(() => { setPrefix(row.prefix); setPattern(row.pattern); setNext(String(row.next_number)); setReset(row.reset_period); }, [row]);
  const problem = validatePattern(pattern) ?? (Number(next) >= 1 ? null : "Next number must be 1 or more.");
  const preview = problem ? problem : formatDocumentNumber(pattern, prefix, Number(next));
  const dirty = prefix !== row.prefix || pattern !== row.pattern || next !== String(row.next_number) || reset !== row.reset_period;
  const save = () => {
    const reason = ask(`Reason for changing ${DOCUMENT_LABELS[row.document_type as DocumentType] ?? row.document_type} numbering?`);
    if (!reason) return;
    void done("Numbering saved.", onSaved)(saveDocumentSequence(organizationId, { documentType: row.document_type, prefix, pattern, nextNumber: Number(next), resetPeriod: reset, reason }));
  };
  return (
    <fieldset disabled={!canEdit} className="grid items-end gap-2 rounded-lg border border-border bg-background p-3 sm:grid-cols-[1.2fr_0.6fr_1.4fr_0.7fr_0.8fr_auto]">
      <div className="text-sm font-semibold">{DOCUMENT_LABELS[row.document_type as DocumentType] ?? row.document_type}<p className={problem ? "text-[11px] text-destructive" : "text-[11px] font-mono text-muted-foreground"}>{preview}</p></div>
      <Labeled label="Prefix"><Input value={prefix} onChange={(e) => setPrefix(e.target.value)} /></Labeled>
      <Labeled label="Pattern"><Input value={pattern} onChange={(e) => setPattern(e.target.value)} className="font-mono" /></Labeled>
      <Labeled label="Next no."><Input type="number" min={1} value={next} onChange={(e) => setNext(e.target.value)} /></Labeled>
      <Labeled label="Restart">
        <select className="h-9 w-full rounded-md border bg-background px-2 text-sm" value={reset} onChange={(e) => setReset(e.target.value as "yearly" | "never")}>
          <option value="yearly">Every year</option><option value="never">Never</option>
        </select>
      </Labeled>
      {canEdit && <Button size="sm" disabled={!dirty || !!problem} onClick={save}>Save</Button>}
    </fieldset>
  );
}

// ---- Bank accounts --------------------------------------------------------------------------

function BankAccounts({ organizationId, rows, currencies, canEdit, onSaved }: { organizationId: string; rows: BankAccount[]; currencies: string[]; canEdit: boolean; onSaved: () => void }) {
  const [editing, setEditing] = useState<BankAccount | "new" | null>(null);
  const b = editing && editing !== "new" ? editing : null;
  const fields: Field[] = [
    { name: "label", label: "Label (e.g. ZANACO ZMW)", required: true, initial: b?.label ?? "" },
    { name: "bank_name", label: "Bank", initial: b?.bank_name ?? "" },
    { name: "branch", label: "Branch", initial: b?.branch ?? "" },
    { name: "account_name", label: "Account name", initial: b?.account_name ?? "" },
    { name: "account_number", label: "Account number", initial: b?.account_number ?? "" },
    { name: "swift_code", label: "SWIFT / sort code", initial: b?.swift_code ?? "" },
    { name: "mobile_money_number", label: "Mobile money number", initial: b?.mobile_money_number ?? "" },
    { name: "currency", label: "Currency", type: "select", required: true, options: currencies.map((c) => ({ value: c, label: c })), initial: b?.currency ?? currencies[0] ?? "ZMW" },
    { name: "show_on", label: "Print on (comma separated: quote, proforma, invoice, statement)", initial: (b?.show_on ?? ["quote", "proforma", "invoice"]).join(", ") },
  ];
  return (
    <>
      <LiveBlock title="Bank accounts" hint="Choose which accounts print on which documents. Several accounts and currencies are supported." loading={false} error={null} empty={!rows.length} onReload={onSaved}
        actions={canEdit ? <Button size="sm" onClick={() => setEditing("new")}><Plus className="mr-1 h-3.5 w-3.5" />New account</Button> : undefined}>
        <div className="space-y-2">
          {rows.map((r) => (
            <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-background p-3">
              <div>
                <p className="text-sm font-semibold">{r.label} <span className="font-normal text-muted-foreground">{r.currency}</span></p>
                <p className="text-[11px] text-muted-foreground">{[r.bank_name, r.branch, r.account_name, r.account_number, r.swift_code, r.mobile_money_number && `Mobile ${r.mobile_money_number}`].filter(Boolean).join(" · ") || "No details yet"} · prints on {r.show_on.join(", ")}</p>
              </div>
              <div className="flex items-center gap-2">
                <Pill tone={r.status === "active" ? "ok" : "bad"}>{r.status}</Pill>
                {canEdit && <Button size="sm" variant="outline" onClick={() => setEditing(r)}>Edit</Button>}
                {canEdit && <Button size="sm" variant="outline" onClick={() => archiveToggle(organizationId, "bank_account", r.id, r.status, r.label, onSaved)}>{r.status === "active" ? "Archive" : "Restore"}</Button>}
              </div>
            </div>
          ))}
        </div>
      </LiveBlock>
      {editing && (
        <FormDialog open title={b ? `Edit ${b.label}` : "New bank account"} fields={fields} onClose={() => setEditing(null)}
          onSubmit={async (v) => {
            const { show_on, ...rest } = v;
            await done("Bank account saved.", onSaved)(saveBankAccount(organizationId, b?.id ?? null, { ...rest, show_on: (show_on ?? "").split(/[,\s]+/).map((x) => x.trim()).filter(Boolean) }));
          }} />
      )}
    </>
  );
}

// ---- Payment terms & methods ----------------------------------------------------------------

function TermsAndMethods({ organizationId, bundle, canEdit, onSaved }: { organizationId: string; bundle: FinanceSettingsBundle; canEdit: boolean; onSaved: () => void }) {
  const addTerm = () => {
    const name = ask("Name (e.g. 45 days)"); if (!name) return;
    const days = Number(ask("Days until due (0–365)")); if (!Number.isFinite(days)) return;
    void done("Payment term added.", onSaved)(savePaymentTerm(organizationId, null, name, days));
  };
  const addMethod = () => {
    const name = ask("Payment method name (e.g. Airtel Money)"); if (!name) return;
    void done("Payment method added.", onSaved)(savePaymentMethod(organizationId, null, name));
  };
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <LiveBlock title="Payment terms" loading={false} error={null} empty={!bundle.payment_terms.length} onReload={onSaved}
        actions={canEdit ? <Button size="sm" onClick={addTerm}><Plus className="mr-1 h-3.5 w-3.5" />Add</Button> : undefined}>
        <ul className="space-y-1.5">{bundle.payment_terms.map((t) => (
          <li key={t.id} className="flex items-center justify-between rounded-md border border-border bg-background px-3 py-2 text-sm">
            <span>{t.name} <span className="text-xs text-muted-foreground">({t.days} days)</span></span>
            <span className="flex items-center gap-2"><Pill tone={t.status === "active" ? "ok" : "bad"}>{t.status}</Pill>
              {canEdit && <Button size="sm" variant="ghost" onClick={() => archiveToggle(organizationId, "payment_term", t.id, t.status, t.name, onSaved)}>{t.status === "active" ? "Archive" : "Restore"}</Button>}</span>
          </li>))}</ul>
      </LiveBlock>
      <LiveBlock title="Payment methods" loading={false} error={null} empty={!bundle.payment_methods.length} onReload={onSaved}
        actions={canEdit ? <Button size="sm" onClick={addMethod}><Plus className="mr-1 h-3.5 w-3.5" />Add</Button> : undefined}>
        <ul className="space-y-1.5">{bundle.payment_methods.map((m) => (
          <li key={m.id} className="flex items-center justify-between rounded-md border border-border bg-background px-3 py-2 text-sm">
            <span>{m.name}</span>
            <span className="flex items-center gap-2"><Pill tone={m.status === "active" ? "ok" : "bad"}>{m.status}</Pill>
              {canEdit && <Button size="sm" variant="ghost" onClick={() => archiveToggle(organizationId, "payment_method", m.id, m.status, m.name, onSaved)}>{m.status === "active" ? "Archive" : "Restore"}</Button>}</span>
          </li>))}</ul>
      </LiveBlock>
    </div>
  );
}

// ---- Price list -----------------------------------------------------------------------------

function PriceList({ organizationId, bundle, canEdit }: { organizationId: string; bundle: FinanceSettingsBundle; canEdit: boolean }) {
  const [showArchived, setShowArchived] = useState(false);
  const { data, error, loading, reload } = useLive<PriceItem[]>(() => listPriceItems(organizationId, { includeArchived: showArchived }), [organizationId, showArchived]);
  const [editing, setEditing] = useState<PriceItem | "new" | null>(null);
  const p = editing && editing !== "new" ? editing : null;
  const taxOptions = useMemo(() => bundle.tax_codes.filter((t) => t.status === "active").map((t) => ({ value: t.id, label: `${t.code} (${t.rate ?? 0}%)` })), [bundle.tax_codes]);
  const fields: Field[] = [
    { name: "code", label: "Code (e.g. CALLOUT)", required: true, initial: p?.code ?? "" },
    { name: "name", label: "Name", required: true, initial: p?.name ?? "" },
    { name: "description", label: "Description", initial: p?.description ?? "" },
    { name: "category", label: "Category", type: "select", options: ["service", "labour", "calibration", "verification", "travel", "parts", "other"].map((c) => ({ value: c, label: c })), initial: p?.category ?? "service" },
    { name: "unit", label: "Unit (each, hour, km…)", initial: p?.unit ?? "each" },
    { name: "unit_price", label: "Unit price", type: "number", required: true, initial: p ? String(p.unit_price) : "" },
    { name: "currency", label: "Currency", type: "select", options: bundle.settings.enabled_currencies.map((c) => ({ value: c, label: c })), initial: p?.currency ?? bundle.settings.base_currency },
    { name: "tax_code_id", label: "Tax code", type: "select", options: taxOptions, initial: p?.tax_code_id ?? bundle.tax_codes.find((t) => t.is_default)?.id ?? "" },
  ];
  const rows = data ?? [];
  return (
    <>
      <LiveBlock title="Price list" hint="Call-out fees, labour rates, calibration, ZMA verification, travel. Used to fill quote and invoice lines." loading={loading} error={error} empty={!rows.length} onReload={reload}
        actions={<>
          <Button size="sm" variant="outline" onClick={() => setShowArchived((v) => !v)}>{showArchived ? "Hide archived" : "Show archived"}</Button>
          {canEdit && <Button size="sm" onClick={() => setEditing("new")}><Plus className="mr-1 h-3.5 w-3.5" />New item</Button>}
        </>}>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-[11px] text-muted-foreground"><th className="py-1">Code</th><th>Name</th><th>Category</th><th>Unit</th><th className="text-right">Price</th><th>Tax</th><th /></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.id} className="border-t border-border">
                <td className="py-1.5 font-mono text-xs">{r.code}</td><td>{r.name}</td><td className="capitalize">{r.category}</td><td>{r.unit}</td>
                <td className="text-right tabular-nums">{formatMoney(Number(r.unit_price), r.currency)}</td><td>{r.tax_code ?? "—"}</td>
                <td className="text-right whitespace-nowrap">
                  {r.status !== "active" && <Pill tone="bad">{r.status}</Pill>}
                  {canEdit && <Button size="sm" variant="ghost" onClick={() => setEditing(r)}>Edit</Button>}
                  {canEdit && <Button size="sm" variant="ghost" onClick={() => archiveToggle(organizationId, "price_item", r.id, r.status, r.name, reload)}>{r.status === "active" ? "Archive" : "Restore"}</Button>}
                </td>
              </tr>))}</tbody>
          </table>
        </div>
      </LiveBlock>
      {editing && (
        <FormDialog open title={p ? `Edit ${p.name}` : "New price item"} fields={fields} onClose={() => setEditing(null)}
          onSubmit={async (v) => { await done("Price item saved.", reload)(savePriceItem(organizationId, p?.id ?? null, { ...v, unit_price: Number(v["unit_price"]) })); }} />
      )}
    </>
  );
}
