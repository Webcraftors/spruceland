import { useState } from "react";
import { useLive } from "@/lib/live/api";
import { isMissingFunction } from "@/lib/live/org-admin";
import { LiveBlock } from "@/components/live/LiveBlock";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { getFinanceDashboard, type FinanceDashboard } from "@/lib/live/finance";
import { formatMoney } from "@/lib/finance/money";
import { SetupNotice } from "@/components/finance/FinanceSettings";

const monthStart = () => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1).toISOString().slice(0, 10); };
const today = () => new Date().toISOString().slice(0, 10);

/** Finance overview. Work queues and what is owed are shown to everyone with finance access; sales,
 *  collections and top clients only come back from the database for finance.revenue.view. Needs 0015. */
export function FinanceOverview({ organizationId }: { organizationId: string }) {
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(today());
  const dash = useLive<FinanceDashboard>(() => getFinanceDashboard(organizationId, from, to), [organizationId, from, to]);
  if (dash.error && isMissingFunction(dash.error)) return <SetupNotice migration="0015_finance_reports.sql" what="Finance reports" />;
  const d = dash.data;

  return (
    <LiveBlock title="Overview" loading={dash.loading} error={dash.error} empty={!d} onReload={dash.reload}
      actions={<span className="flex items-center gap-1 text-xs"><Label className="text-xs">From</Label><Input type="date" className="h-8 w-36 text-xs" value={from} onChange={(e) => setFrom(e.target.value)} />
        <Label className="text-xs">to</Label><Input type="date" className="h-8 w-36 text-xs" value={to} onChange={(e) => setTo(e.target.value)} /></span>}>
      {d && <div className="space-y-4">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Tile label="Drafts" value={d.counts.draft_documents} />
          <Tile label="Awaiting approval" value={d.counts.awaiting_approval} warn={d.counts.awaiting_approval > 0} />
          <Tile label="Quotes awaiting answer" value={d.counts.open_quotes} />
          <Tile label="Accepted, not invoiced" value={d.counts.accepted_quotes} warn={d.counts.accepted_quotes > 0} />
          <Tile label="Unpaid invoices" value={d.counts.unpaid_invoices} />
          <Tile label="Overdue invoices" value={d.counts.overdue_invoices} bad={d.counts.overdue_invoices > 0} />
          <Tile label="Completed jobs not billed" value={d.counts.unbilled_jobs} warn={d.counts.unbilled_jobs > 0} />
          <Tile label="ZRA failures" value={d.counts.zra_failed} bad={d.counts.zra_failed > 0} />
        </div>
        <div>
          <h3 className="mb-1 text-xs font-semibold">Owed to us</h3>
          {d.outstanding.length ? <div className="grid gap-2 sm:grid-cols-3">{d.outstanding.map((o) => (
            <div key={o.currency} className="rounded-lg border p-2"><p className="text-lg font-bold tabular-nums">{formatMoney(Number(o.outstanding), o.currency)}</p><p className="text-[11px] text-destructive">{formatMoney(Number(o.overdue), o.currency)} overdue</p></div>))}</div>
            : <p className="text-xs text-muted-foreground">Nothing outstanding.</p>}
        </div>
        {d.revenue_visible ? <>
          <div>
            <h3 className="mb-1 text-xs font-semibold">Sales and collections, {d.from} to {d.to}</h3>
            <div className="grid gap-2 sm:grid-cols-3">
              {(d.sales ?? []).map((s) => <div key={`s${s.currency}`} className="rounded-lg border p-2"><p className="text-[11px] text-muted-foreground">Invoiced (net of credit notes)</p><p className="text-lg font-bold tabular-nums">{formatMoney(Number(s.total), s.currency)}</p><p className="text-[11px] text-muted-foreground">VAT {formatMoney(Number(s.tax), s.currency)}</p></div>)}
              {(d.collected ?? []).map((c) => <div key={`c${c.currency}`} className="rounded-lg border p-2"><p className="text-[11px] text-muted-foreground">Collected</p><p className="text-lg font-bold tabular-nums">{formatMoney(Number(c.amount), c.currency)}</p></div>)}
              {!d.sales?.length && !d.collected?.length && <p className="text-xs text-muted-foreground">No sales or payments in this period.</p>}
            </div>
          </div>
          {!!d.monthly?.length && <MonthlyBars rows={d.monthly} />}
          {!!d.top_clients?.length && <div>
            <h3 className="mb-1 text-xs font-semibold">Top clients in the period</h3>
            <table className="w-full text-xs"><tbody>{d.top_clients.map((c) => <tr key={c.client_organization_id + c.currency} className="border-t"><td className="py-1">{c.client_name}</td><td className="text-right tabular-nums">{formatMoney(Number(c.total), c.currency)}</td></tr>)}</tbody></table>
          </div>}
        </> : <p className="rounded-lg border border-dashed p-2 text-xs text-muted-foreground">Company revenue figures need the “View revenue” finance permission.</p>}
      </div>}
    </LiveBlock>
  );
}

function Tile({ label, value, warn, bad }: { label: string; value: number; warn?: boolean; bad?: boolean }) {
  return <div className="rounded-lg border p-2"><p className={`text-xl font-bold tabular-nums ${bad ? "text-destructive" : warn ? "text-amber-600" : ""}`}>{value}</p><p className="text-[11px] text-muted-foreground">{label}</p></div>;
}

/** Last 12 months of invoiced sales, one bar per month (first currency only when several are used). */
function MonthlyBars({ rows }: { rows: { month: string; currency: string; total: number }[] }) {
  const currency = rows[0]?.currency ?? "ZMW";
  const data = rows.filter((r) => r.currency === currency);
  const max = Math.max(...data.map((r) => Number(r.total)), 1);
  return (
    <div>
      <h3 className="mb-1 text-xs font-semibold">Invoiced per month ({currency})</h3>
      <div className="flex h-32 items-end gap-1" role="img" aria-label={`Monthly invoiced sales in ${currency}`}>
        {data.map((r) => (
          <div key={r.month} className="flex h-full max-w-16 flex-1 flex-col items-center justify-end gap-0.5" title={`${r.month}: ${formatMoney(Number(r.total), currency)}`}>
            <div className="flex w-full flex-1 items-end"><div className="w-full rounded-t bg-primary/70" style={{ height: `${Math.max(Number(r.total) / max * 100, 1)}%` }} /></div>
            <span className="text-[9px] text-muted-foreground">{r.month.slice(5)}</span>
          </div>))}
      </div>
    </div>
  );
}
