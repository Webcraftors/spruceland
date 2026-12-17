import { useState } from "react";
import { Download, Printer } from "lucide-react";
import { useLive } from "@/lib/live/api";
import { isMissingFunction } from "@/lib/live/org-admin";
import { LiveBlock } from "@/components/live/LiveBlock";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  getAgedDebtors, getClientStatement, getVatSummary, listFinanceClients, getFinanceSettings, has,
  type AgedDebtorRow, type FinanceClient, type FinancePermission, type Statement, type VatSummary, type FinanceSettingsBundle,
} from "@/lib/live/finance";
import { formatMoney } from "@/lib/finance/money";
import { downloadCsv } from "@/lib/finance/csv";
import { SetupNotice } from "@/components/finance/FinanceSettings";

const fmtDate = (d?: string | null) => (d ? new Date(d).toLocaleDateString("en-ZM", { day: "2-digit", month: "short", year: "numeric" }) : "—");
const iso = (d: Date) => d.toISOString().slice(0, 10);
const KIND: Record<string, string> = { invoice: "Invoice", debit_note: "Debit note", credit_note: "Credit note", payment: "Payment" };

/** Reports: aged debtors and client statements for finance.documents.view; the VAT summary only for
 *  finance.revenue.view (output VAT reveals turnover). Every report exports to CSV. Needs 0015. */
export function FinanceReports({ organizationId, permissions }: { organizationId: string; permissions: FinancePermission[] }) {
  return (
    <div className="space-y-4">
      <AgedDebtors organizationId={organizationId} />
      <StatementReport organizationId={organizationId} />
      {has(permissions, "finance.revenue.view") && <VatReport organizationId={organizationId} />}
    </div>
  );
}

function AgedDebtors({ organizationId }: { organizationId: string }) {
  const [asOf, setAsOf] = useState(iso(new Date()));
  const r = useLive<{ as_of: string; rows: AgedDebtorRow[] }>(() => getAgedDebtors(organizationId, asOf), [organizationId, asOf]);
  if (r.error && isMissingFunction(r.error)) return <SetupNotice migration="0015_finance_reports.sql" what="Finance reports" />;
  const rows = r.data?.rows ?? [];
  const exportCsv = () => downloadCsv(`aged-debtors-${asOf}.csv`, ["Client", "Currency", "Current", "1-30", "31-60", "61-90", "90+", "Total", "Oldest due"],
    rows.map((x) => [x.client_name, x.currency, x.current, x.days_1_30, x.days_31_60, x.days_61_90, x.days_90_plus, x.total, x.oldest_due_date]));
  return (
    <LiveBlock title="Aged debtors" hint="Open invoice balances by days past their due date." loading={r.loading} error={r.error} empty={rows.length === 0} onReload={r.reload}
      actions={<span className="flex items-center gap-1"><Label className="text-xs">As at</Label><Input type="date" className="h-8 w-36 text-xs" value={asOf} onChange={(e) => setAsOf(e.target.value)} />
        <Button size="sm" variant="outline" disabled={!rows.length} onClick={exportCsv}><Download className="mr-1 h-3.5 w-3.5" />CSV</Button></span>}>
      <div className="overflow-x-auto"><table className="w-full text-xs tabular-nums">
        <thead className="text-left text-muted-foreground"><tr><th className="py-1">Client</th><th className="text-right">Current</th><th className="text-right">1–30</th><th className="text-right">31–60</th><th className="text-right">61–90</th><th className="text-right">90+</th><th className="text-right">Total</th></tr></thead>
        <tbody>{rows.map((x) => (
          <tr key={x.client_organization_id + x.currency} className="border-t">
            <td className="py-1">{x.client_name} <span className="text-muted-foreground">{x.currency}</span></td>
            {[x.current, x.days_1_30, x.days_31_60, x.days_61_90, x.days_90_plus].map((v, i) => <td key={i} className={`text-right ${i >= 3 && Number(v) > 0 ? "text-destructive" : ""}`}>{Number(v) ? formatMoney(Number(v), x.currency) : "—"}</td>)}
            <td className="text-right font-semibold">{formatMoney(Number(x.total), x.currency)}</td>
          </tr>))}
        </tbody>
      </table></div>
    </LiveBlock>
  );
}

function StatementReport({ organizationId }: { organizationId: string }) {
  const clients = useLive<FinanceClient[]>(() => listFinanceClients(organizationId), [organizationId]);
  const settings = useLive<FinanceSettingsBundle>(() => getFinanceSettings(organizationId), [organizationId]);
  const [clientId, setClientId] = useState("");
  const [currency, setCurrency] = useState("");
  const [from, setFrom] = useState(iso(new Date(Date.now() - 90 * 864e5)));
  const [to, setTo] = useState(iso(new Date()));
  const st = useLive<Statement | null>(async () => (clientId ? getClientStatement(organizationId, clientId, currency || null, from, to) : null), [organizationId, clientId, currency, from, to]);
  const s = st.data;
  const exportCsv = () => s && downloadCsv(`statement-${s.client_name}-${s.currency}-${s.to}.csv`, ["Date", "Type", "Reference", "Debit", "Credit", "Balance"],
    [[s.from, "Opening balance", "", "", "", s.opening_balance], ...s.rows.map((r) => [r.date, KIND[r.kind] ?? r.kind, r.reference, r.debit, r.credit, r.balance])]);
  return (
    <LiveBlock title="Client statement" hint="Opening balance, then invoices, credit notes and payments with a running balance." loading={st.loading} error={st.error ?? clients.error} empty={false} onReload={st.reload}
      actions={s ? <span className="flex gap-1"><Button size="sm" variant="outline" onClick={exportCsv}><Download className="mr-1 h-3.5 w-3.5" />CSV</Button><Button size="sm" variant="outline" onClick={() => window.print()}><Printer className="mr-1 h-3.5 w-3.5" />Print</Button></span> : undefined}>
      <div className="flex flex-wrap items-end gap-2 text-xs">
        <div className="space-y-1"><Label className="text-xs">Client</Label>
          <select className="h-8 rounded-md border bg-background px-2" value={clientId} onChange={(e) => setClientId(e.target.value)}><option value="">Select…</option>{clients.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
        <div className="space-y-1"><Label className="text-xs">Currency</Label>
          <select className="h-8 rounded-md border bg-background px-2" value={currency} onChange={(e) => setCurrency(e.target.value)}><option value="">Base</option>{settings.data?.settings.enabled_currencies.map((c) => <option key={c}>{c}</option>)}</select></div>
        <div className="space-y-1"><Label className="text-xs">From</Label><Input type="date" className="h-8 w-36 text-xs" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
        <div className="space-y-1"><Label className="text-xs">To</Label><Input type="date" className="h-8 w-36 text-xs" value={to} onChange={(e) => setTo(e.target.value)} /></div>
      </div>
      {s && <StatementTable s={s} />}
    </LiveBlock>
  );
}

export function StatementTable({ s }: { s: Statement }) {
  return (
    <div className="overflow-x-auto"><table className="mt-2 w-full text-xs tabular-nums">
      <thead className="text-left text-muted-foreground"><tr><th className="py-1">Date</th><th>Type</th><th>Reference</th><th className="text-right">Debit</th><th className="text-right">Credit</th><th className="text-right">Balance</th></tr></thead>
      <tbody>
        <tr className="border-t"><td className="py-1">{fmtDate(s.from)}</td><td colSpan={4}>Opening balance</td><td className="text-right">{formatMoney(Number(s.opening_balance), s.currency)}</td></tr>
        {s.rows.map((r, i) => <tr key={i} className="border-t"><td className="py-1">{fmtDate(r.date)}</td><td>{KIND[r.kind] ?? r.kind}</td><td>{r.reference}</td>
          <td className="text-right">{r.debit ? formatMoney(Number(r.debit), s.currency) : ""}</td><td className="text-right">{r.credit ? formatMoney(Number(r.credit), s.currency) : ""}</td><td className="text-right">{formatMoney(Number(r.balance), s.currency)}</td></tr>)}
        <tr className="border-t font-bold"><td className="py-1" colSpan={5}>Balance due {fmtDate(s.to)}</td><td className="text-right">{formatMoney(Number(s.closing_balance), s.currency)}</td></tr>
      </tbody>
    </table></div>
  );
}

function VatReport({ organizationId }: { organizationId: string }) {
  const now = new Date();
  const [from, setFrom] = useState(iso(new Date(now.getFullYear(), now.getMonth() - 1, 1)));
  const [to, setTo] = useState(iso(new Date(now.getFullYear(), now.getMonth(), 0)));
  const v = useLive<VatSummary>(() => getVatSummary(organizationId, from, to), [organizationId, from, to]);
  const d = v.data;
  const exportCsv = () => d && downloadCsv(`vat-${from}-to-${to}.csv`, ["Number", "Type", "Date", "Client", "Client TPIN", "Currency", "Net", "VAT", "ZRA receipt"],
    d.documents.map((x) => [x.number, x.document_type, x.issue_date, x.client_name, x.client_tpin, x.currency, x.net, x.tax, x.zra_receipt_number]));
  return (
    <LiveBlock title="VAT summary (output tax)" hint="Issued invoices and debit notes less credit notes, by tax code. Helps prepare the ZRA return; it is not the return itself."
      loading={v.loading} error={v.error} empty={!d} onReload={v.reload}
      actions={<span className="flex items-center gap-1"><Input type="date" className="h-8 w-36 text-xs" value={from} onChange={(e) => setFrom(e.target.value)} /><Input type="date" className="h-8 w-36 text-xs" value={to} onChange={(e) => setTo(e.target.value)} />
        <Button size="sm" variant="outline" disabled={!d?.documents.length} onClick={exportCsv}><Download className="mr-1 h-3.5 w-3.5" />CSV</Button></span>}>
      {d && (d.rows.length ? <table className="w-full text-xs tabular-nums">
        <thead className="text-left text-muted-foreground"><tr><th className="py-1">Tax code</th><th>Rate</th><th className="text-right">Net</th><th className="text-right">VAT</th></tr></thead>
        <tbody>{d.rows.map((r) => <tr key={r.currency + r.tax_code + r.rate} className="border-t"><td className="py-1">{r.tax_code} <span className="text-muted-foreground">{r.currency}</span></td><td>{Number(r.rate)}%</td>
          <td className="text-right">{formatMoney(Number(r.net), r.currency)}</td><td className="text-right">{formatMoney(Number(r.tax), r.currency)}</td></tr>)}</tbody>
      </table> : <p className="text-xs text-muted-foreground">No issued documents in this period.</p>)}
    </LiveBlock>
  );
}
