import { useState } from "react";
import { toast } from "sonner";
import { useLive } from "@/lib/live/api";
import { isMissingFunction } from "@/lib/live/org-admin";
import { Pill, ask } from "@/components/live/LiveBlock";
import { Button } from "@/components/ui/button";
import { formatMoney } from "@/lib/finance/money";
import { runSage, type IntegrationConnection } from "@/lib/live/integrations";
import { getSageComparison, savePurchasingSync, linkSageSupplier, importSageSupplier, importSageInvoice, type SageComparison } from "@/lib/live/purchasing";

const fail = (e: unknown) => toast.error(e instanceof Error ? e.message : "Something went wrong.");
const fmt = (d?: string | null) => (d ? new Date(d).toLocaleString("en-ZM", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "never");
const STATE: Record<string, [string, "muted" | "ok" | "warn" | "bad" | "primary"]> = {
  not_linked: ["not linked", "warn"], linked: ["linked", "primary"], matches: ["matches", "ok"], differs: ["balance differs", "bad"],
  missing_here: ["not recorded here", "warn"], total_differs: ["total differs", "bad"], balance_differs: ["amount owed differs", "bad"],
};

/** Money out in Sage (migration 0020): send suppliers, read Sage's suppliers and supplier invoices into
 *  a landing area, and compare them with the app. Nothing lands as a bill or supplier until a person
 *  presses "Record here" / "Add here" / "Link". */
export function SagePurchasing({ organizationId, conn, canManage }: { organizationId: string; conn: IntegrationConnection; canManage: boolean }) {
  const cmp = useLive<SageComparison>(() => getSageComparison(organizationId, conn.id), [organizationId, conn.id]);
  const [busy, setBusy] = useState<string | null>(null);
  const p = conn.settings.purchasing ?? {};
  const run = (label: string, fn: () => Promise<unknown>) => async () => { setBusy(label); try { await fn(); cmp.reload(); } catch (e) { fail(e); } finally { setBusy(null); } };
  if (cmp.error && isMissingFunction(cmp.error)) return <p className="text-xs text-muted-foreground">Suppliers and supplier invoices sync after migration 0020_purchasing_and_expenses.sql is applied.</p>;
  if (cmp.error) return <p className="text-xs text-destructive">{cmp.error}</p>;
  const d = cmp.data;
  const toggle = (key: "supplier_payments" | "pull", on: string, off: string, label: string) => run(key, async () => {
    const current = key === "pull" ? (p.pull ?? "on") : (p.supplier_payments ?? "off");
    const next = current === on ? off : on;
    const reason = ask(`Reason for ${next === on ? "switching on" : "switching off"}: ${label}?`);
    if (!reason) return;
    await savePurchasingSync(organizationId, conn.id, { [key]: next }, reason);
    toast.success("Saved. Refresh the page to see the new setting.");
  });

  return (
    <div className="space-y-3 text-xs">
      <p className="text-muted-foreground">
        Suppliers created here go to Sage. Sage's suppliers and supplier invoices are read into the app so you can compare them and record what is missing.
        Supplier payments go to Sage only if switched on (to avoid entering them twice). Last read from Sage: {fmt(d?.last_pulled)}.
      </p>
      <div className="flex flex-wrap gap-2">
        {conn.status === "active" && <Button size="sm" disabled={!!busy} onClick={run("push", async () => {
          const r = await runSage<{ results: { ok: boolean }[]; more: boolean }>("purchases_push", organizationId, conn.id);
          const ok = r.results.filter((x) => x.ok).length, bad = r.results.length - ok;
          (bad ? toast.error : toast.success)(`${ok} sent to Sage${bad ? `, ${bad} failed (see the log)` : ""}${r.more ? ". More are waiting; run again." : ""}`);
        })}>{busy === "push" ? "Sending…" : "Send suppliers to Sage"}</Button>}
        {conn.status === "active" && p.pull !== "off" && <Button size="sm" variant="outline" disabled={!!busy} onClick={run("pull", async () => {
          const r = await runSage<{ pulled: Record<string, { seen: number; new: number }> }>("purchases_pull", organizationId, conn.id);
          toast.success(`Read from Sage: ${r.pulled["supplier"]?.seen ?? 0} suppliers, ${r.pulled["supplier_invoice"]?.seen ?? 0} supplier invoices (${(r.pulled["supplier"]?.new ?? 0) + (r.pulled["supplier_invoice"]?.new ?? 0)} new)`);
        })}>{busy === "pull" ? "Reading…" : "Read suppliers & invoices from Sage"}</Button>}
        {canManage && <Button size="sm" variant="ghost" disabled={!!busy} onClick={toggle("supplier_payments", "push", "off", "sending supplier payments to Sage")}>
          Supplier payments to Sage: {p.supplier_payments === "push" ? "on" : "off"}</Button>}
        {canManage && <Button size="sm" variant="ghost" disabled={!!busy} onClick={toggle("pull", "on", "off", "reading suppliers and invoices from Sage")}>
          Reading from Sage: {p.pull === "off" ? "off" : "on"}</Button>}
      </div>
      {!d ? <p className="text-muted-foreground">Loading…</p> : <>
        <h4 className="font-semibold">Suppliers: Sage vs here</h4>
        {!d.suppliers.length ? <p className="text-muted-foreground">Nothing read from Sage yet.</p> : (
          <table className="w-full"><thead className="text-left text-muted-foreground"><tr><th className="py-1">In Sage</th><th className="text-right">Sage balance</th><th className="pl-6">Here</th><th className="text-right">Owed here</th><th className="pl-3">State</th><th /></tr></thead>
            <tbody>{d.suppliers.map((s) => (
              <tr key={s.external_id} className="border-t"><td className="py-1">{s.sage_name ?? "—"} <span className="text-muted-foreground">#{s.external_id}</span></td>
                <td className="text-right tabular-nums">{s.sage_balance == null ? "—" : formatMoney(s.sage_balance)}</td>
                <td className="pl-6">{s.supplier_name ?? "—"}</td><td className="text-right tabular-nums">{s.local_outstanding == null ? "—" : formatMoney(s.local_outstanding)}</td>
                <td className="pl-3"><Pill tone={STATE[s.state]![1]}>{STATE[s.state]![0]}</Pill></td>
                <td className="whitespace-nowrap text-right">{s.state === "not_linked" && <>
                  {s.suggested_supplier_id && <Button size="sm" variant="outline" className="h-7 px-2" onClick={run("link", async () => {
                    const reason = ask(`Link ${s.sage_name} in Sage to the supplier with the same name here?`); if (!reason) return;
                    await linkSageSupplier(organizationId, conn.id, s.suggested_supplier_id!, s.external_id, reason); toast.success("Linked.");
                  })}>Link to same name</Button>}
                  {!s.suggested_supplier_id && <Button size="sm" variant="outline" className="h-7 px-2" onClick={run("imp", async () => { await importSageSupplier(organizationId, conn.id, s.external_id); toast.success("Supplier added here and linked."); })}>Add here</Button>}
                </>}</td></tr>))}
            </tbody></table>)}
        {!!d.local_suppliers_not_in_sage.length && <p className="text-muted-foreground">Not in Sage yet: {d.local_suppliers_not_in_sage.map((s) => s.name).join(", ")}. "Send suppliers to Sage" creates them there.</p>}
        <h4 className="pt-2 font-semibold">Supplier invoices: Sage vs here</h4>
        {!d.invoices.length ? <p className="text-muted-foreground">No supplier invoices read from Sage yet.</p> : (
          <table className="w-full"><thead className="text-left text-muted-foreground"><tr><th className="py-1">Invoice</th><th>Supplier</th><th>Date</th><th className="text-right">Sage total / owed</th><th className="text-right">Here total / owed</th><th className="pl-3">State</th><th /></tr></thead>
            <tbody>{d.invoices.map((i) => (
              <tr key={i.external_id} className="border-t"><td className="py-1">{i.document_number ?? `#${i.external_id}`}</td><td>{i.sage_supplier_name ?? "—"}</td><td>{i.date ?? "—"}</td>
                <td className="text-right tabular-nums">{i.sage_total == null ? "—" : formatMoney(i.sage_total)} / {i.sage_amount_due == null ? "—" : formatMoney(i.sage_amount_due)}</td>
                <td className="text-right tabular-nums">{i.bill_total == null ? "—" : `${formatMoney(i.bill_total)} / ${formatMoney(i.bill_balance ?? 0)}`}</td>
                <td className="pl-3"><Pill tone={STATE[i.state]![1]}>{STATE[i.state]![0]}</Pill></td>
                <td className="text-right">{i.state === "missing_here" && (i.supplier_linked
                  ? <Button size="sm" variant="outline" className="h-7 px-2" onClick={run("ib", async () => { await importSageInvoice(organizationId, conn.id, i.external_id); toast.success("Recorded as a supplier bill."); })}>Record here</Button>
                  : <span className="text-muted-foreground">link the supplier first</span>)}</td></tr>))}
            </tbody></table>)}
        {!!d.local_bills_not_in_sage.length && <p className="text-muted-foreground">Bills here that Sage doesn't show: {d.local_bills_not_in_sage.map((b) => `${b.supplier_name} ${b.supplier_reference}`).join(", ")}.</p>}
      </>}
    </div>
  );
}
