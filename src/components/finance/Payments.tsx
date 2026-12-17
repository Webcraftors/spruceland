import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Plus, Search } from "lucide-react";
import { useLive } from "@/lib/live/api";
import { isMissingFunction } from "@/lib/live/org-admin";
import { LiveBlock, Pill, ask } from "@/components/live/LiveBlock";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  listPayments, recordPayment, allocatePayment, voidPayment, listOpenInvoices, listFinanceClients, getFinanceSettings, has,
  type FinancePermission, type Payment, type OpenInvoice, type FinanceClient, type FinanceSettingsBundle,
} from "@/lib/live/finance";
import { formatMoney, round2 } from "@/lib/finance/money";
import { SetupNotice } from "@/components/finance/FinanceSettings";

const fmtDate = (d?: string | null) => (d ? new Date(d).toLocaleDateString("en-ZM", { day: "2-digit", month: "short", year: "numeric" }) : "—");
const today = () => new Date().toISOString().slice(0, 10);

/** Receipts: record what a client paid, allocate it to issued invoices, void with a reason. Needs 0014. */
export function Payments({ organizationId, permissions }: { organizationId: string; permissions: FinancePermission[] }) {
  const [q, setQ] = useState("");
  const [search, setSearch] = useState("");
  const list = useLive<Payment[]>(() => listPayments(organizationId, { search: q || null }), [organizationId, q]);
  const [recording, setRecording] = useState(false);
  const [allocating, setAllocating] = useState<Payment | null>(null);
  const canRecord = has(permissions, "finance.payments.record");

  if (list.error && isMissingFunction(list.error)) return <SetupNotice migration="0014_sales_documents_and_payments.sql" what="Payments" />;
  const rows = list.data ?? [];

  const doVoid = (p: Payment) => {
    const reason = ask(`Reason for voiding receipt ${p.receipt_number} (${formatMoney(Number(p.amount), p.currency)})? Its allocations are reversed.`);
    if (!reason) return;
    voidPayment(organizationId, p.id, reason).then(() => { toast.success("Payment voided."); list.reload(); }).catch((e) => toast.error(e instanceof Error ? e.message : "Could not void."));
  };

  return (
    <div className="space-y-3">
      <LiveBlock title="Payments received" hint="Every payment gets a receipt number. Unallocated amounts stay as credit on the client's account."
        loading={list.loading} error={list.error} empty={rows.length === 0} onReload={list.reload}
        actions={canRecord ? <Button size="sm" onClick={() => setRecording(true)}><Plus className="mr-1 h-3.5 w-3.5" />Record payment</Button> : undefined}>
        <form className="mb-2 flex items-center gap-1" onSubmit={(e) => { e.preventDefault(); setQ(search.trim()); }}>
          <Input className="h-7 w-56 text-xs" placeholder="Receipt number or reference" value={search} onChange={(e) => setSearch(e.target.value)} />
          <Button size="sm" variant="outline" className="h-7" type="submit" aria-label="Search"><Search className="h-3.5 w-3.5" /></Button>
        </form>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="text-left text-muted-foreground"><tr><th className="py-1">Receipt</th><th>Date</th><th>Client</th><th>Method / ref</th><th className="text-right">Amount</th><th className="text-right">Unallocated</th><th>Applied to</th><th /></tr></thead>
            <tbody>{rows.map((p) => (
              <tr key={p.id} className={`border-t ${p.status === "void" ? "text-muted-foreground line-through" : ""}`}>
                <td className="py-1.5 font-medium">{p.receipt_number}</td>
                <td>{fmtDate(p.payment_date)}</td>
                <td>{p.client_name}</td>
                <td>{[p.method_name, p.reference].filter(Boolean).join(" · ") || "—"}</td>
                <td className="text-right tabular-nums">{formatMoney(Number(p.amount), p.currency)}</td>
                <td className="text-right tabular-nums">{formatMoney(Number(p.unallocated), p.currency)}</td>
                <td>{p.allocations.filter((a) => a.status === "active").map((a) => a.number).join(", ") || "—"}</td>
                <td className="whitespace-nowrap text-right">
                  {p.status === "void" ? <Pill tone="bad">void</Pill> : canRecord && <>
                    {Number(p.unallocated) > 0 && <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => setAllocating(p)}>Allocate</Button>}
                    <Button size="sm" variant="ghost" className="h-7 px-2 text-xs text-destructive" onClick={() => doVoid(p)}>Void</Button>
                  </>}
                </td>
              </tr>))}
            </tbody>
          </table>
        </div>
      </LiveBlock>
      {recording && <RecordPaymentDialog organizationId={organizationId} onClose={() => setRecording(false)} onSaved={() => { setRecording(false); list.reload(); }} />}
      {allocating && <AllocateDialog organizationId={organizationId} payment={allocating} onClose={() => setAllocating(null)} onSaved={() => { setAllocating(null); list.reload(); }} />}
    </div>
  );
}

function AllocationTable({ invoices, currency, alloc, setAlloc }: { invoices: OpenInvoice[]; currency: string; alloc: Record<string, string>; setAlloc: (a: Record<string, string>) => void }) {
  if (!invoices.length) return <p className="text-xs text-muted-foreground">No open invoices in {currency} for this client. The payment will stay as credit on their account.</p>;
  return (
    <table className="w-full text-xs">
      <thead className="text-left text-muted-foreground"><tr><th>Invoice</th><th>Due</th><th className="text-right">Balance</th><th className="w-28 text-right">Apply</th></tr></thead>
      <tbody>{invoices.map((i) => (
        <tr key={i.id} className="border-t">
          <td className="py-1">{i.number}</td><td>{fmtDate(i.due_date)}</td><td className="text-right tabular-nums">{formatMoney(Number(i.balance_due), currency)}</td>
          <td className="py-1 text-right"><Input className="h-7 text-right text-xs" type="number" min="0" step="0.01" value={alloc[i.id] ?? ""} onChange={(e) => setAlloc({ ...alloc, [i.id]: e.target.value })} /></td>
        </tr>))}
      </tbody>
    </table>
  );
}

/** Oldest-first: fill each open invoice until the amount runs out. */
function autoAllocate(invoices: OpenInvoice[], amount: number): Record<string, string> {
  let left = round2(amount); const out: Record<string, string> = {};
  for (const i of invoices) { if (left <= 0) break; const a = Math.min(left, Number(i.balance_due)); out[i.id] = a.toFixed(2); left = round2(left - a); }
  return out;
}

function RecordPaymentDialog({ organizationId, onClose, onSaved }: { organizationId: string; onClose: () => void; onSaved: () => void }) {
  const settings = useLive<FinanceSettingsBundle>(() => getFinanceSettings(organizationId), [organizationId]);
  const clients = useLive<FinanceClient[]>(() => listFinanceClients(organizationId), [organizationId]);
  const [f, setF] = useState({ client: "", date: today(), amount: "", currency: "", method: "", reference: "", notes: "" });
  const [alloc, setAlloc] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const currency = f.currency || settings.data?.settings.base_currency || "ZMW";
  const open = useLive<OpenInvoice[]>(async () => (f.client ? listOpenInvoices(organizationId, f.client, currency) : []), [organizationId, f.client, currency]);
  useEffect(() => { setAlloc({}); }, [f.client, currency]);
  const allocated = round2(Object.values(alloc).reduce((s, v) => s + (Number(v) || 0), 0));
  const amount = Number(f.amount) || 0;

  const save = async () => {
    if (!f.client || amount <= 0) { toast.error("Choose a client and enter an amount."); return; }
    if (allocated > amount) { toast.error("Allocations are more than the payment."); return; }
    setBusy(true);
    try {
      const p = await recordPayment(organizationId, { clientId: f.client, date: f.date, amount, currency, methodId: f.method || null, reference: f.reference || null, notes: f.notes || null,
        allocations: Object.entries(alloc).filter(([, v]) => Number(v) > 0).map(([document_id, v]) => ({ document_id, amount: Number(v) })) });
      toast.success(`Receipt ${p.receipt_number} recorded.`); onSaved();
    } catch (e) { toast.error(e instanceof Error ? e.message : "Could not record the payment."); } finally { setBusy(false); }
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-lg">
        <DialogHeader><DialogTitle>Record payment</DialogTitle></DialogHeader>
        {settings.error || clients.error ? <p className="text-sm text-destructive">{settings.error ?? clients.error}</p> : !settings.data || !clients.data ? <p className="text-sm text-muted-foreground">Loading…</p> : (
          <div className="space-y-2.5 text-sm">
            <div className="grid grid-cols-2 gap-2">
              <div className="col-span-2 space-y-1"><Label className="text-xs">Client *</Label>
                <select className="h-9 w-full rounded-md border bg-background px-2" value={f.client} onChange={(e) => setF({ ...f, client: e.target.value })}>
                  <option value="">Select…</option>{clients.data.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select></div>
              <div className="space-y-1"><Label className="text-xs">Date *</Label><Input type="date" value={f.date} max={today()} onChange={(e) => setF({ ...f, date: e.target.value })} /></div>
              <div className="space-y-1"><Label className="text-xs">Amount *</Label>
                <div className="flex gap-1"><select className="h-9 rounded-md border bg-background px-1" value={currency} onChange={(e) => setF({ ...f, currency: e.target.value })}>{settings.data.settings.enabled_currencies.map((c) => <option key={c}>{c}</option>)}</select>
                  <Input type="number" min="0" step="0.01" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></div></div>
              <div className="space-y-1"><Label className="text-xs">Method</Label>
                <select className="h-9 w-full rounded-md border bg-background px-2" value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })}>
                  <option value="">—</option>{settings.data.payment_methods.filter((m) => m.status === "active").map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                </select></div>
              <div className="space-y-1"><Label className="text-xs">Reference (bank / mobile money)</Label><Input value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} /></div>
            </div>
            {f.client && <div className="rounded-lg border p-2 space-y-1.5">
              <div className="flex items-center justify-between"><span className="text-xs font-semibold">Apply to invoices</span>
                {!!open.data?.length && amount > 0 && <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setAlloc(autoAllocate(open.data ?? [], amount))}>Oldest first</Button>}</div>
              {open.loading && !open.data ? <p className="text-xs text-muted-foreground">Loading…</p> : <AllocationTable invoices={open.data ?? []} currency={currency} alloc={alloc} setAlloc={setAlloc} />}
              <p className={`text-right text-xs ${allocated > amount ? "text-destructive" : "text-muted-foreground"}`}>Allocated {formatMoney(allocated, currency)} · left as credit {formatMoney(Math.max(round2(amount - allocated), 0), currency)}</p>
            </div>}
            <div className="space-y-1"><Label className="text-xs">Notes</Label><Input value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></div>
          </div>)}
        <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={busy} onClick={() => void save()}>{busy ? "Saving…" : "Record"}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function AllocateDialog({ organizationId, payment, onClose, onSaved }: { organizationId: string; payment: Payment; onClose: () => void; onSaved: () => void }) {
  const open = useLive<OpenInvoice[]>(() => listOpenInvoices(organizationId, payment.client_organization_id, payment.currency), [organizationId, payment.id]);
  const [alloc, setAlloc] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const left = Number(payment.unallocated);
  const allocated = round2(Object.values(alloc).reduce((s, v) => s + (Number(v) || 0), 0));
  const save = async () => {
    setBusy(true);
    try { await allocatePayment(organizationId, payment.id, Object.entries(alloc).filter(([, v]) => Number(v) > 0).map(([document_id, v]) => ({ document_id, amount: Number(v) }))); toast.success("Allocated."); onSaved(); }
    catch (e) { toast.error(e instanceof Error ? e.message : "Could not allocate."); } finally { setBusy(false); }
  };
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-lg">
        <DialogHeader><DialogTitle>Allocate {payment.receipt_number}</DialogTitle></DialogHeader>
        <p className="text-xs text-muted-foreground">{payment.client_name} · {formatMoney(left, payment.currency)} unallocated</p>
        {open.error ? <p className="text-sm text-destructive">{open.error}</p> : !open.data ? <p className="text-sm text-muted-foreground">Loading…</p> : <>
          {!!open.data.length && <Button size="sm" variant="outline" className="h-7 w-fit text-xs" onClick={() => setAlloc(autoAllocate(open.data ?? [], left))}>Oldest first</Button>}
          <AllocationTable invoices={open.data} currency={payment.currency} alloc={alloc} setAlloc={setAlloc} /></>}
        <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={busy || allocated <= 0 || allocated > left} onClick={() => void save()}>{busy ? "Saving…" : `Allocate ${formatMoney(allocated, payment.currency)}`}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
