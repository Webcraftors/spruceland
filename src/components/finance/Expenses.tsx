import { useRef, useState } from "react";
import { toast } from "sonner";
import { Camera, Plus } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useLive } from "@/lib/live/api";
import { isMissingFunction } from "@/lib/live/org-admin";
import { LiveBlock, Pill, ask } from "@/components/live/LiveBlock";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { formatMoney } from "@/lib/finance/money";
import { SetupNotice } from "@/components/finance/FinanceSettings";
import {
  listExpenseClaims, submitExpenseClaim, withdrawExpenseClaim, decideExpenseClaim, markExpenseClaimPaid, getExpenseCategories, saveExpenseCategories, receiptPath,
  type ExpenseClaim, type ExpenseStatus,
} from "@/lib/live/purchasing";

export const RECEIPT_BUCKET = "expense-receipts";
const MAX_RECEIPT_BYTES = 10 * 1024 * 1024;
const fmtDate = (d?: string | null) => (d ? new Date(d).toLocaleDateString("en-ZM", { day: "2-digit", month: "short", year: "numeric" }) : "—");
const today = () => new Date().toISOString().slice(0, 10);
const fail = (e: unknown) => toast.error(e instanceof Error ? e.message : "Something went wrong.");
const TONE: Record<ExpenseStatus, "muted" | "ok" | "warn" | "bad" | "primary"> = { submitted: "warn", approved: "primary", rejected: "bad", paid: "ok", withdrawn: "muted" };

async function openReceipt(key: string) {
  const { data, error } = await supabase.storage.from(RECEIPT_BUCKET).createSignedUrl(key, 300);
  if (error || !data) return toast.error(error?.message ?? "The receipt could not be opened.");
  window.open(data.signedUrl, "_blank", "noopener");
}

/** Expense claims (migration 0020). scope "mine": anyone in the organization claims their own
 *  out-of-pocket costs with a receipt photo. scope "all": approvers approve/reject/pay. */
export function Expenses({ organizationId, scope }: { organizationId: string; scope: "mine" | "all" }) {
  const [status, setStatus] = useState<string>(scope === "all" ? "submitted" : "");
  const list = useLive<ExpenseClaim[]>(() => listExpenseClaims(organizationId, scope, status || null), [organizationId, scope, status]);
  const [claiming, setClaiming] = useState(false);
  const [categories, setCategories] = useState(false);
  if (list.error && isMissingFunction(list.error)) return <SetupNotice migration="0020_purchasing_and_expenses.sql" what="Expense claims" />;
  const rows = list.data ?? [];
  const total = rows.reduce<Record<string, number>>((a, r) => ({ ...a, [r.currency]: (a[r.currency] ?? 0) + Number(r.amount) }), {});

  const decide = (c: ExpenseClaim, d: "approve" | "reject") => {
    const note = d === "reject" ? ask(`Why is ${c.claim_number} rejected? ${c.claimant_name ?? "The claimant"} will see this.`) : undefined;
    if (d === "reject" && !note) return;
    decideExpenseClaim(organizationId, c.id, d, note ?? undefined).then(() => { toast.success(d === "approve" ? "Claim approved." : "Claim rejected."); list.reload(); }).catch(fail);
  };
  const pay = (c: ExpenseClaim) => {
    const ref = ask(`How was ${c.claim_number} (${formatMoney(Number(c.amount), c.currency)}) paid? e.g. "Petty cash" or a transfer reference.`, false);
    if (ref === null) return;
    markExpenseClaimPaid(organizationId, c.id, today(), ref || undefined).then(() => { toast.success("Marked paid."); list.reload(); }).catch(fail);
  };
  const withdraw = (c: ExpenseClaim) => {
    const reason = ask(`Withdraw ${c.claim_number}? Say why (optional).`, false);
    if (reason === null) return;
    withdrawExpenseClaim(organizationId, c.id, reason || undefined).then(() => { toast.success("Claim withdrawn."); list.reload(); }).catch(fail);
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-1 text-xs">
        {[["submitted", "Waiting"], ["approved", "Approved, to pay"], ["paid", "Paid"], ["rejected", "Rejected"], ["", "All"]].map(([v, l]) => (
          <button key={v} onClick={() => setStatus(v!)} className={`rounded-md border px-2 py-1 ${status === v ? "bg-primary text-primary-foreground" : ""}`}>{l}</button>
        ))}
      </div>
      <LiveBlock title={scope === "all" ? "Everyone's expense claims" : "My expense claims"}
        hint={scope === "all" ? "Approve or reject waiting claims, then mark them paid. You can't decide your own claims." : "Fuel, travel and other costs you paid yourself. Add a photo of the receipt."}
        loading={list.loading} error={list.error} empty={!rows.length} onReload={list.reload}
        actions={<>
          {scope === "all" && <Button size="sm" variant="outline" onClick={() => setCategories(true)}>Categories</Button>}
          {scope === "mine" && <Button size="sm" onClick={() => setClaiming(true)}><Plus className="mr-1 h-3.5 w-3.5" />New claim</Button>}
        </>}>
        <div className="overflow-x-auto"><table className="w-full text-xs">
          <thead className="text-left text-muted-foreground"><tr><th className="py-1">Claim</th>{scope === "all" && <th>Who</th>}<th>Date</th><th>Category</th><th>What for</th><th className="text-right">Amount</th><th className="pl-3">Status</th><th /></tr></thead>
          <tbody>{rows.map((c) => (
            <tr key={c.id} className="border-t align-top">
              <td className="py-1.5 font-medium">{c.claim_number}</td>
              {scope === "all" && <td>{c.claimant_name ?? "—"}</td>}
              <td>{fmtDate(c.expense_date)}</td><td>{c.category}</td>
              <td>{c.description}{c.supplier_name && <span className="text-muted-foreground"> · {c.supplier_name}</span>}{c.job_reference && <span className="text-muted-foreground"> · {c.job_reference}</span>}
                {c.decision_note && <div className="text-[10px] text-muted-foreground">Note: {c.decision_note}</div>}
                {c.paid_reference && <div className="text-[10px] text-muted-foreground">Paid {fmtDate(c.paid_at)} · {c.paid_reference}</div>}</td>
              <td className="text-right tabular-nums">{formatMoney(Number(c.amount), c.currency)}{Number(c.tax_amount) > 0 && <div className="text-[10px] text-muted-foreground">VAT {formatMoney(Number(c.tax_amount), c.currency)}</div>}</td>
              <td className="pl-3"><Pill tone={TONE[c.status]}>{c.status}</Pill></td>
              <td className="whitespace-nowrap text-right">
                {c.receipt_object_key && <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => void openReceipt(c.receipt_object_key!)}>Receipt</Button>}
                {scope === "mine" && c.status === "submitted" && <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => withdraw(c)}>Withdraw</Button>}
                {scope === "all" && c.status === "submitted" && !c.is_mine && <>
                  <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => decide(c, "approve")}>Approve</Button>
                  <Button size="sm" variant="ghost" className="h-7 px-2 text-xs text-destructive" onClick={() => decide(c, "reject")}>Reject</Button></>}
                {scope === "all" && c.status === "approved" && <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => pay(c)}>Mark paid</Button>}
              </td>
            </tr>))}
          </tbody>
        </table></div>
        <p className="text-right text-[11px] text-muted-foreground">Shown: {Object.entries(total).map(([c, v]) => formatMoney(v, c)).join(" · ")}</p>
      </LiveBlock>
      {claiming && <ClaimDialog organizationId={organizationId} onClose={() => setClaiming(false)} onSaved={() => { setClaiming(false); list.reload(); }} />}
      {categories && <CategoriesDialog organizationId={organizationId} onClose={() => setCategories(false)} />}
    </div>
  );
}

function ClaimDialog({ organizationId, onClose, onSaved }: { organizationId: string; onClose: () => void; onSaved: () => void }) {
  const cats = useLive(() => getExpenseCategories(organizationId), [organizationId]);
  const [f, setF] = useState({ category: "", expense_date: today(), amount: "", tax_amount: "", description: "", supplier_name: "" });
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const save = async () => {
    setBusy(true);
    try {
      let key: string | null = null;
      if (file) {
        if (file.size > MAX_RECEIPT_BYTES) throw new Error("The receipt photo is over 10 MB.");
        if (!/^image\/|^application\/pdf$/.test(file.type)) throw new Error("Attach a photo or a PDF of the receipt.");
        const { data: u } = await supabase.auth.getUser();
        if (!u.user) throw new Error("Please sign in again.");
        key = receiptPath(organizationId, u.user.id, file.name);
        const { error } = await supabase.storage.from(RECEIPT_BUCKET).upload(key, file, { contentType: file.type, upsert: false });
        if (error) throw new Error(error.message);
      }
      const c = await submitExpenseClaim(organizationId, { ...f, amount: Number(f.amount), tax_amount: Number(f.tax_amount) || 0, supplier_name: f.supplier_name || null, receipt_object_key: key });
      toast.success(`Claim ${c.claim_number} sent for approval.`); onSaved();
    } catch (e) { fail(e); } finally { setBusy(false); }
  };
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>New expense claim</DialogTitle></DialogHeader>
        {cats.error ? <p className="text-sm text-destructive">{cats.error}</p> : (
          <div className="grid grid-cols-2 gap-2 text-sm">
            <div className="space-y-1"><Label className="text-xs">Category *</Label>
              <select className="h-9 w-full rounded-md border bg-background px-2" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>
                <option value="">Select…</option>{(cats.data?.categories ?? []).map((c) => <option key={c}>{c}</option>)}</select></div>
            <div className="space-y-1"><Label className="text-xs">Date *</Label><Input type="date" max={today()} value={f.expense_date} onChange={(e) => setF({ ...f, expense_date: e.target.value })} /></div>
            <div className="space-y-1"><Label className="text-xs">Amount ({cats.data?.base_currency ?? "ZMW"}) *</Label><Input type="number" min="0" step="0.01" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></div>
            <div className="space-y-1"><Label className="text-xs">VAT on the receipt</Label><Input type="number" min="0" step="0.01" value={f.tax_amount} onChange={(e) => setF({ ...f, tax_amount: e.target.value })} /></div>
            <div className="col-span-2 space-y-1"><Label className="text-xs">What for *</Label><Input placeholder="e.g. Fuel to Ndola for Yalelo breakdown" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></div>
            <div className="col-span-2 space-y-1"><Label className="text-xs">Where (shop / station)</Label><Input value={f.supplier_name} onChange={(e) => setF({ ...f, supplier_name: e.target.value })} /></div>
            <div className="col-span-2">
              <input ref={input} type="file" accept="image/*,application/pdf" capture="environment" className="hidden" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
              <Button type="button" variant="outline" size="sm" onClick={() => input.current?.click()}><Camera className="mr-1 h-3.5 w-3.5" />{file ? "Change receipt photo" : "Add receipt photo"}</Button>
              {file && <span className="ml-2 text-xs text-muted-foreground">{file.name}</span>}
            </div>
          </div>
        )}
        <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button disabled={busy || !f.category || !(Number(f.amount) > 0) || f.description.trim().length < 3} onClick={save}>{busy ? "Sending…" : "Send for approval"}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CategoriesDialog({ organizationId, onClose }: { organizationId: string; onClose: () => void }) {
  const cats = useLive(() => getExpenseCategories(organizationId), [organizationId]);
  const [text, setText] = useState<string | null>(null);
  const value = text ?? (cats.data?.categories ?? []).join("\n");
  const save = async () => {
    const reason = ask("Reason for changing the expense categories?");
    if (!reason) return;
    try { await saveExpenseCategories(organizationId, value.split("\n").map((s) => s.trim()).filter(Boolean), reason); toast.success("Categories saved."); onClose(); } catch (e) { fail(e); }
  };
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-sm">
        <DialogHeader><DialogTitle>Expense categories</DialogTitle></DialogHeader>
        <p className="text-xs text-muted-foreground">One per line. Existing claims keep the category they were filed under.</p>
        <textarea className="h-48 w-full rounded-md border bg-background p-2 text-sm" value={value} onChange={(e) => setText(e.target.value)} />
        <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button onClick={() => void save()}>Save</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
