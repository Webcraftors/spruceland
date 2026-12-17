import { useState } from "react";
import { toast } from "sonner";
import { Plus, Search, Trash2 } from "lucide-react";
import { call, useLive, type Row } from "@/lib/live/api";
import { isMissingFunction } from "@/lib/live/org-admin";
import { LiveBlock, Pill, ask } from "@/components/live/LiveBlock";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { formatMoney } from "@/lib/finance/money";
import { SetupNotice } from "@/components/finance/FinanceSettings";
import {
  listSuppliers, saveSupplier, setSupplierStatus, listPurchaseOrders, getPurchaseOrder, savePurchaseOrder, purchaseOrderAction, receivePurchaseOrder,
  listSupplierBills, saveSupplierBill, voidSupplierBill, recordSupplierPayment, voidSupplierPayment, listSupplierPayments, getAgedCreditors, orderTotals,
  type Supplier, type PurchaseOrder, type SupplierBill, type SupplierPayment, type AgedCreditorRow, type LineInput, type PurchaseOrderStatus,
} from "@/lib/live/purchasing";

const fmtDate = (d?: string | null) => (d ? new Date(d).toLocaleDateString("en-ZM", { day: "2-digit", month: "short", year: "numeric" }) : "—");
const today = () => new Date().toISOString().slice(0, 10);
const fail = (e: unknown) => toast.error(e instanceof Error ? e.message : "Something went wrong.");
const sel = "h-9 w-full rounded-md border bg-background px-2 text-sm";

type View = "suppliers" | "orders" | "bills" | "payments" | "aged";
const VIEWS: Record<View, string> = { suppliers: "Suppliers", orders: "Purchase orders", bills: "Supplier bills", payments: "Supplier payments", aged: "Aged creditors" };

/** Money out (migration 0020): suppliers, purchase orders and goods received, supplier bills and
 *  payments, aged creditors. Needs finance.purchases.manage; the database checks every call. */
export function Purchases({ organizationId }: { organizationId: string }) {
  const [view, setView] = useState<View>("bills");
  const probe = useLive<Supplier[]>(() => listSuppliers(organizationId), [organizationId]);
  if (probe.error && isMissingFunction(probe.error)) return <SetupNotice migration="0020_purchasing_and_expenses.sql" what="Suppliers, purchase orders and bills" />;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-1 text-xs">
        {(Object.keys(VIEWS) as View[]).map((v) => (
          <button key={v} onClick={() => setView(v)} className={`rounded-full px-3 py-1 ${view === v ? "bg-primary text-primary-foreground" : "bg-muted"}`}>{VIEWS[v]}</button>
        ))}
      </div>
      {view === "suppliers" && <Suppliers organizationId={organizationId} />}
      {view === "orders" && <Orders organizationId={organizationId} />}
      {view === "bills" && <Bills organizationId={organizationId} />}
      {view === "payments" && <SupplierPayments organizationId={organizationId} />}
      {view === "aged" && <AgedCreditors organizationId={organizationId} />}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
function Suppliers({ organizationId }: { organizationId: string }) {
  const [q, setQ] = useState(""); const [search, setSearch] = useState(""); const [archived, setArchived] = useState(false);
  const list = useLive<Supplier[]>(() => listSuppliers(organizationId, q, archived), [organizationId, q, archived]);
  const [editing, setEditing] = useState<Supplier | "new" | null>(null);
  const rows = list.data ?? [];
  const toggle = (s: Supplier) => {
    const to = s.status === "active" ? "archived" : "active";
    const reason = ask(`Reason for ${to === "archived" ? "archiving" : "restoring"} ${s.name}?`);
    if (!reason) return;
    setSupplierStatus(organizationId, s.id, to, reason).then(() => { toast.success(to === "archived" ? "Supplier archived." : "Supplier restored."); list.reload(); }).catch(fail);
  };
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <form className="flex items-center gap-1" onSubmit={(e) => { e.preventDefault(); setQ(search.trim()); }}>
          <Input className="h-8 w-56 text-xs" placeholder="Name or TPIN" value={search} onChange={(e) => setSearch(e.target.value)} />
          <Button size="sm" variant="outline" className="h-8" type="submit" aria-label="Search"><Search className="h-3.5 w-3.5" /></Button>
        </form>
        <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} />Show archived</label>
      </div>
      <LiveBlock title="Suppliers" hint="Who STGL buys from. Outstanding is what the open bills still owe." loading={list.loading} error={list.error} empty={!rows.length} onReload={list.reload}
        actions={<Button size="sm" onClick={() => setEditing("new")}><Plus className="mr-1 h-3.5 w-3.5" />New supplier</Button>}>
        <div className="overflow-x-auto"><table className="w-full text-xs">
          <thead className="text-left text-muted-foreground"><tr><th className="py-1">Supplier</th><th>TPIN</th><th>Contact</th><th>Terms</th><th className="text-right">Outstanding</th><th className="pl-3">Open</th><th /></tr></thead>
          <tbody>{rows.map((s) => (
            <tr key={s.id} className={`border-t ${s.status === "archived" ? "text-muted-foreground" : ""}`}>
              <td className="py-1.5 font-medium">{s.name}{s.created_via === "sage" && <span className="ml-1 text-[10px] text-muted-foreground">from Sage</span>}</td>
              <td>{s.tpin ?? "—"}</td>
              <td>{[s.contact_name, s.phone, s.email].filter(Boolean).join(" · ") || "—"}</td>
              <td>{s.payment_term_days} days</td>
              <td className="text-right tabular-nums">{formatMoney(Number(s.outstanding), s.currency)}</td>
              <td className="pl-3">{s.open_bills} bills · {s.open_orders} orders</td>
              <td className="whitespace-nowrap text-right">
                <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => setEditing(s)}>Edit</Button>
                <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => toggle(s)}>{s.status === "active" ? "Archive" : "Restore"}</Button>
              </td>
            </tr>))}
          </tbody>
        </table></div>
      </LiveBlock>
      {editing && <SupplierDialog organizationId={organizationId} supplier={editing === "new" ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); list.reload(); }} />}
    </>
  );
}

function SupplierDialog({ organizationId, supplier, onClose, onSaved }: { organizationId: string; supplier: Supplier | null; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ name: supplier?.name ?? "", tpin: supplier?.tpin ?? "", contact_name: supplier?.contact_name ?? "", phone: supplier?.phone ?? "", email: supplier?.email ?? "",
    address: supplier?.address ?? "", currency: supplier?.currency ?? "", payment_term_days: String(supplier?.payment_term_days ?? 30), notes: supplier?.notes ?? "" });
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      await saveSupplier(organizationId, supplier?.id ?? null, { ...f, currency: f.currency || undefined, payment_term_days: Number(f.payment_term_days) || 0 } as Partial<Supplier>);
      toast.success("Supplier saved."); onSaved();
    } catch (e) { fail(e); } finally { setBusy(false); }
  };
  const field = (k: keyof typeof f, label: string, type = "text") => (
    <div className="space-y-1"><Label className="text-xs">{label}</Label><Input type={type} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></div>
  );
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-lg">
        <DialogHeader><DialogTitle>{supplier ? `Edit ${supplier.name}` : "New supplier"}</DialogTitle></DialogHeader>
        <div className="grid grid-cols-2 gap-2 text-sm">
          <div className="col-span-2">{field("name", "Name *")}</div>
          {field("tpin", "TPIN")}{field("contact_name", "Contact person")}
          {field("phone", "Phone")}{field("email", "Email", "email")}
          <div className="col-span-2">{field("address", "Address")}</div>
          {field("currency", "Currency (blank = base)")}{field("payment_term_days", "Pay within (days)", "number")}
          <div className="col-span-2">{field("notes", "Notes")}</div>
        </div>
        <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={busy || !f.name.trim()} onClick={save}>{busy ? "Saving…" : "Save"}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------------------------
const PO_TONE: Record<PurchaseOrderStatus, "muted" | "ok" | "warn" | "bad" | "primary"> = { draft: "muted", sent: "primary", part_received: "warn", received: "ok", closed: "muted", cancelled: "bad" };
const poLabel = (s: PurchaseOrderStatus) => s.replace("_", " ");

function Orders({ organizationId }: { organizationId: string }) {
  const [status, setStatus] = useState<string>("");
  const list = useLive<PurchaseOrder[]>(() => listPurchaseOrders(organizationId, { status: status || null }), [organizationId, status]);
  const [editing, setEditing] = useState<PurchaseOrder | "new" | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const rows = list.data ?? [];
  return (
    <>
      <div className="flex flex-wrap gap-1 text-xs">
        {[["", "All"], ["draft", "Drafts"], ["open", "Waiting for goods"], ["received", "Received"], ["closed", "Closed"], ["cancelled", "Cancelled"]].map(([v, l]) => (
          <button key={v} onClick={() => setStatus(v!)} className={`rounded-md border px-2 py-1 ${status === v ? "bg-primary text-primary-foreground" : ""}`}>{l}</button>
        ))}
      </div>
      <LiveBlock title="Purchase orders" hint="Draft, send (numbered), receive deliveries (stock items go into stock), then match the supplier's bill." loading={list.loading} error={list.error} empty={!rows.length} onReload={list.reload}
        actions={<Button size="sm" onClick={() => setEditing("new")}><Plus className="mr-1 h-3.5 w-3.5" />New purchase order</Button>}>
        <div className="overflow-x-auto"><table className="w-full text-xs">
          <thead className="text-left text-muted-foreground"><tr><th className="py-1">Number</th><th>Supplier</th><th>Ordered</th><th>Expected</th><th className="text-right">Total</th><th className="text-right">Billed</th><th className="pl-3">Status</th></tr></thead>
          <tbody>{rows.map((po) => (
            <tr key={po.id} className="cursor-pointer border-t hover:bg-muted/40" onClick={() => setOpenId(po.id)}>
              <td className="py-1.5 font-medium">{po.number ?? <span className="text-muted-foreground">Draft</span>}</td>
              <td>{po.supplier_name}{po.reference && <span className="text-muted-foreground"> · {po.reference}</span>}</td>
              <td>{fmtDate(po.order_date)}</td><td>{fmtDate(po.expected_date)}</td>
              <td className="text-right tabular-nums">{formatMoney(Number(po.total), po.currency)}</td>
              <td className="text-right tabular-nums">{formatMoney(Number(po.billed), po.currency)}</td>
              <td className="pl-3"><Pill tone={PO_TONE[po.status]}>{poLabel(po.status)}</Pill></td>
            </tr>))}
          </tbody>
        </table></div>
      </LiveBlock>
      {editing && <OrderEditor organizationId={organizationId} order={editing === "new" ? null : editing} onClose={() => setEditing(null)} onSaved={(po) => { setEditing(null); list.reload(); setOpenId(po.id); }} />}
      {openId && <OrderDetail organizationId={organizationId} id={openId} onClose={() => setOpenId(null)} onEdit={(po) => { setOpenId(null); setEditing(po); }} onChanged={list.reload} />}
    </>
  );
}

function OrderEditor({ organizationId, order, onClose, onSaved }: { organizationId: string; order: PurchaseOrder | null; onClose: () => void; onSaved: (po: PurchaseOrder) => void }) {
  const suppliers = useLive<Supplier[]>(() => listSuppliers(organizationId), [organizationId]);
  const stock = useLive<Row[]>(() => call<Row[]>("list_inventory", { p_limit: 500, p_offset: 0 }).catch(() => []), []);
  const [h, setH] = useState({ supplier_id: order?.supplier_id ?? "", order_date: order?.order_date ?? today(), expected_date: order?.expected_date ?? "", currency: order?.currency ?? "", reference: order?.reference ?? "", delivery_address: order?.delivery_address ?? "", notes: order?.notes ?? "" });
  const [lines, setLines] = useState<LineInput[]>(order?.lines?.map((l) => ({ description: l.description, product_id: l.product_id, quantity: Number(l.quantity), unit_cost: Number(l.unit_cost), tax_rate: Number(l.tax_rate) })) ?? [{ description: "", quantity: 1, unit_cost: 0, tax_rate: 0 }]);
  const [busy, setBusy] = useState(false);
  const supplier = (suppliers.data ?? []).find((s) => s.id === h.supplier_id);
  const currency = h.currency || supplier?.currency || "ZMW";
  const t = orderTotals(lines);
  const setLine = (i: number, patch: Partial<LineInput>) => setLines(lines.map((l, n) => (n === i ? { ...l, ...patch } : l)));
  const save = async () => {
    setBusy(true);
    try {
      const po = await savePurchaseOrder(organizationId, order?.id ?? null, { ...h, expected_date: h.expected_date || null, currency }, lines.map((l) => ({ ...l, product_id: l.product_id || null })));
      toast.success("Purchase order saved as draft."); onSaved(po);
    } catch (e) { fail(e); } finally { setBusy(false); }
  };
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
        <DialogHeader><DialogTitle>{order ? "Edit draft purchase order" : "New purchase order"}</DialogTitle></DialogHeader>
        <div className="grid grid-cols-2 gap-2 text-sm md:grid-cols-4">
          <div className="col-span-2 space-y-1"><Label className="text-xs">Supplier *</Label>
            <select className={sel} value={h.supplier_id} onChange={(e) => setH({ ...h, supplier_id: e.target.value })}><option value="">Select…</option>{(suppliers.data ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>
          <div className="space-y-1"><Label className="text-xs">Order date</Label><Input type="date" value={h.order_date} onChange={(e) => setH({ ...h, order_date: e.target.value })} /></div>
          <div className="space-y-1"><Label className="text-xs">Expected</Label><Input type="date" value={h.expected_date} onChange={(e) => setH({ ...h, expected_date: e.target.value })} /></div>
          <div className="space-y-1"><Label className="text-xs">Currency</Label><Input value={currency} onChange={(e) => setH({ ...h, currency: e.target.value.toUpperCase() })} /></div>
          <div className="space-y-1"><Label className="text-xs">Your reference</Label><Input value={h.reference} onChange={(e) => setH({ ...h, reference: e.target.value })} /></div>
          <div className="col-span-2 space-y-1"><Label className="text-xs">Deliver to</Label><Input value={h.delivery_address} onChange={(e) => setH({ ...h, delivery_address: e.target.value })} /></div>
        </div>
        <table className="w-full text-xs">
          <thead className="text-left text-muted-foreground"><tr><th>Stock item (optional)</th><th>Description</th><th className="w-16">Qty</th><th className="w-24">Unit cost</th><th className="w-16">VAT %</th><th className="text-right">Line</th><th /></tr></thead>
          <tbody>{lines.map((l, i) => (
            <tr key={i} className="border-t align-top">
              <td className="py-1 pr-1"><select className="h-8 w-40 rounded-md border bg-background px-1" value={l.product_id ?? ""} onChange={(e) => {
                const p = (stock.data ?? []).find((x) => x["id"] === e.target.value);
                setLine(i, { product_id: e.target.value || null, ...(p ? { description: l.description || String(p["name"]), unit_cost: l.unit_cost || Number(p["cost_price"] ?? 0) } : {}) });
              }}><option value="">— not stock —</option>{(stock.data ?? []).map((p) => <option key={String(p["id"])} value={String(p["id"])}>{String(p["sku"] ?? "")} {String(p["name"])}</option>)}</select></td>
              <td className="pr-1"><Input className="h-8 text-xs" value={l.description} onChange={(e) => setLine(i, { description: e.target.value })} /></td>
              <td className="pr-1"><Input className="h-8 text-xs" type="number" min="0" step={l.product_id ? "1" : "0.001"} value={l.quantity} onChange={(e) => setLine(i, { quantity: Number(e.target.value) })} /></td>
              <td className="pr-1"><Input className="h-8 text-xs" type="number" min="0" step="0.01" value={l.unit_cost} onChange={(e) => setLine(i, { unit_cost: Number(e.target.value) })} /></td>
              <td className="pr-1"><Input className="h-8 text-xs" type="number" min="0" max="100" step="0.01" value={l.tax_rate ?? 0} onChange={(e) => setLine(i, { tax_rate: Number(e.target.value) })} /></td>
              <td className="pt-2 text-right tabular-nums">{formatMoney(orderTotals([l]).total, currency)}</td>
              <td><Button size="sm" variant="ghost" className="h-8 px-1" aria-label="Remove line" disabled={lines.length === 1} onClick={() => setLines(lines.filter((_, n) => n !== i))}><Trash2 className="h-3.5 w-3.5" /></Button></td>
            </tr>))}
          </tbody>
        </table>
        <div className="flex items-center justify-between text-xs">
          <Button size="sm" variant="outline" onClick={() => setLines([...lines, { description: "", quantity: 1, unit_cost: 0, tax_rate: 0 }])}><Plus className="mr-1 h-3.5 w-3.5" />Add line</Button>
          <span className="tabular-nums">Net {formatMoney(t.net, currency)} · VAT {formatMoney(t.tax, currency)} · <b>Total {formatMoney(t.total, currency)}</b></span>
        </div>
        <div className="space-y-1 text-sm"><Label className="text-xs">Notes to supplier</Label><Input value={h.notes} onChange={(e) => setH({ ...h, notes: e.target.value })} /></div>
        <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={busy || !h.supplier_id} onClick={save}>{busy ? "Saving…" : "Save draft"}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function OrderDetail({ organizationId, id, onClose, onEdit, onChanged }: { organizationId: string; id: string; onClose: () => void; onEdit: (po: PurchaseOrder) => void; onChanged: () => void }) {
  const q = useLive<PurchaseOrder>(() => getPurchaseOrder(organizationId, id), [organizationId, id]);
  const [receiving, setReceiving] = useState(false);
  const [billing, setBilling] = useState(false);
  const po = q.data;
  const act = (action: "send" | "cancel" | "close") => {
    let reason: string | null | undefined;
    if (action !== "send") { reason = ask(action === "cancel" ? "Reason for cancelling this order?" : "Reason for closing this order (no more deliveries expected)?"); if (!reason) return; }
    purchaseOrderAction(organizationId, id, action, reason ?? undefined).then((r) => { toast.success(action === "send" ? `Sent as ${r.number}.` : action === "cancel" ? "Order cancelled." : "Order closed."); q.reload(); onChanged(); }).catch(fail);
  };
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
        <DialogHeader><DialogTitle>{po ? `${po.number ?? "Draft purchase order"} · ${po.supplier_name}` : "Purchase order"}</DialogTitle></DialogHeader>
        {q.error ? <p className="text-sm text-destructive">{q.error}</p> : !po ? <p className="text-sm text-muted-foreground">Loading…</p> : (
          <div className="space-y-3 text-sm">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <Pill tone={PO_TONE[po.status]}>{poLabel(po.status)}</Pill>
              <span>Ordered {fmtDate(po.order_date)}</span>{po.expected_date && <span>· expected {fmtDate(po.expected_date)}</span>}
              {po.reference && <span>· ref {po.reference}</span>}{po.status_reason && <span className="text-muted-foreground">· {po.status_reason}</span>}
            </div>
            <table className="w-full text-xs">
              <thead className="text-left text-muted-foreground"><tr><th className="py-1">Item</th><th className="text-right">Ordered</th><th className="text-right">Received</th><th className="text-right">Unit cost</th><th className="text-right">Line total</th></tr></thead>
              <tbody>{(po.lines ?? []).map((l) => (
                <tr key={l.id} className="border-t"><td className="py-1">{l.description}{l.product_name && <span className="ml-1 text-[10px] text-muted-foreground">stock</span>}</td>
                  <td className="text-right tabular-nums">{Number(l.quantity)}</td><td className="text-right tabular-nums">{Number(l.received_quantity)}</td>
                  <td className="text-right tabular-nums">{formatMoney(Number(l.unit_cost), po.currency)}</td><td className="text-right tabular-nums">{formatMoney(Number(l.line_total), po.currency)}</td></tr>))}
              </tbody>
              <tfoot><tr className="border-t font-semibold"><td colSpan={4} className="py-1 text-right">Total (VAT {formatMoney(Number(po.tax_total), po.currency)})</td><td className="text-right tabular-nums">{formatMoney(Number(po.total), po.currency)}</td></tr></tfoot>
            </table>
            {!!po.receipts?.length && <div><h3 className="mb-1 text-xs font-semibold">Deliveries</h3>
              <ul className="space-y-0.5 text-xs">{po.receipts.map((r) => <li key={r.id}>{fmtDate(r.received_at)}: {Number(r.quantity)} × {r.description}{r.delivery_note && ` (note ${r.delivery_note})`}{r.received_by_name && ` · ${r.received_by_name}`}</li>)}</ul></div>}
            {!!po.bills?.length && <div><h3 className="mb-1 text-xs font-semibold">Supplier bills</h3>
              <ul className="space-y-0.5 text-xs">{po.bills.map((b) => <li key={b.id}>{b.supplier_reference} · {fmtDate(b.bill_date)} · {formatMoney(Number(b.total), b.currency)} · {b.status === "void" ? "void" : b.payment_state?.replace("_", " ")}</li>)}</ul></div>}
          </div>
        )}
        {po && <DialogFooter className="flex-wrap gap-1">
          {po.status === "draft" && <><Button variant="outline" onClick={() => onEdit(po)}>Edit</Button><Button variant="ghost" onClick={() => act("cancel")}>Cancel order</Button><Button onClick={() => act("send")}>Send (number it)</Button></>}
          {(po.status === "sent" || po.status === "part_received") && <><Button onClick={() => setReceiving(true)}>Receive goods</Button><Button variant="outline" onClick={() => act("close")}>Close</Button></>}
          {po.status === "sent" && !po.receipts?.length && <Button variant="ghost" onClick={() => act("cancel")}>Cancel order</Button>}
          {po.status === "received" && <Button variant="outline" onClick={() => act("close")}>Close</Button>}
          {po.status !== "draft" && po.status !== "cancelled" && <Button variant="outline" onClick={() => setBilling(true)}>Record supplier bill</Button>}
        </DialogFooter>}
        {receiving && po && <ReceiveDialog organizationId={organizationId} po={po} onClose={() => setReceiving(false)} onSaved={() => { setReceiving(false); q.reload(); onChanged(); }} />}
        {billing && po && <BillDialog organizationId={organizationId} bill={null} preset={{ supplier_id: po.supplier_id, purchase_order_id: po.id, currency: po.currency, subtotal: String(Number(po.subtotal)), tax_total: String(Number(po.tax_total)) }}
          onClose={() => setBilling(false)} onSaved={() => { setBilling(false); q.reload(); onChanged(); }} />}
      </DialogContent>
    </Dialog>
  );
}

function ReceiveDialog({ organizationId, po, onClose, onSaved }: { organizationId: string; po: PurchaseOrder; onClose: () => void; onSaved: () => void }) {
  const open = (po.lines ?? []).filter((l) => Number(l.received_quantity) < Number(l.quantity));
  const [qty, setQty] = useState<Record<string, string>>(Object.fromEntries(open.map((l) => [l.id, String(Number(l.quantity) - Number(l.received_quantity))])));
  const [note, setNote] = useState(""); const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      await receivePurchaseOrder(organizationId, po.id, Object.entries(qty).map(([line_id, v]) => ({ line_id, quantity: Number(v) || 0 })).filter((x) => x.quantity > 0), note);
      toast.success("Delivery recorded."); onSaved();
    } catch (e) { fail(e); } finally { setBusy(false); }
  };
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-lg">
        <DialogHeader><DialogTitle>Receive goods · {po.number}</DialogTitle></DialogHeader>
        <p className="text-xs text-muted-foreground">Stock items go into stock straight away (needs inventory permission). Enter what actually arrived.</p>
        <table className="w-full text-xs"><tbody>{open.map((l) => (
          <tr key={l.id} className="border-t"><td className="py-1">{l.description}<div className="text-[10px] text-muted-foreground">{Number(l.quantity) - Number(l.received_quantity)} still to come</div></td>
            <td className="w-24"><Input className="h-8 text-right text-xs" type="number" min="0" value={qty[l.id] ?? ""} onChange={(e) => setQty({ ...qty, [l.id]: e.target.value })} /></td></tr>))}
        </tbody></table>
        <div className="space-y-1 text-sm"><Label className="text-xs">Supplier's delivery note number</Label><Input value={note} onChange={(e) => setNote(e.target.value)} /></div>
        <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={busy} onClick={save}>{busy ? "Saving…" : "Record delivery"}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------------------------
const BILL_TONE = { paid: "ok", partially_paid: "warn", overdue: "bad", unpaid: "muted" } as const;

function Bills({ organizationId }: { organizationId: string }) {
  const [state, setState] = useState<string>("open");
  const list = useLive<SupplierBill[]>(() => listSupplierBills(organizationId, { state: state || null }), [organizationId, state]);
  const [editing, setEditing] = useState<SupplierBill | "new" | null>(null);
  const [paying, setPaying] = useState<SupplierBill | null>(null);
  const rows = list.data ?? [];
  const doVoid = (b: SupplierBill) => {
    const reason = ask(`Reason for voiding bill ${b.supplier_reference} from ${b.supplier_name}?`);
    if (!reason) return;
    voidSupplierBill(organizationId, b.id, reason).then(() => { toast.success("Bill voided."); list.reload(); }).catch(fail);
  };
  return (
    <>
      <div className="flex flex-wrap gap-1 text-xs">
        {[["open", "Still owed"], ["overdue", "Overdue"], ["paid", "Paid"], ["void", "Void"], ["", "All"]].map(([v, l]) => (
          <button key={v} onClick={() => setState(v!)} className={`rounded-md border px-2 py-1 ${state === v ? "bg-primary text-primary-foreground" : ""}`}>{l}</button>
        ))}
      </div>
      <LiveBlock title="Supplier bills" hint="Invoices STGL has received from suppliers, with what is still owed." loading={list.loading} error={list.error} empty={!rows.length} onReload={list.reload}
        actions={<Button size="sm" onClick={() => setEditing("new")}><Plus className="mr-1 h-3.5 w-3.5" />Record bill</Button>}>
        <div className="overflow-x-auto"><table className="w-full text-xs">
          <thead className="text-left text-muted-foreground"><tr><th className="py-1">Supplier invoice</th><th>Supplier</th><th>Date</th><th>Due</th><th className="text-right">Total</th><th className="text-right">Owed</th><th className="pl-3">Status</th><th /></tr></thead>
          <tbody>{rows.map((b) => (
            <tr key={b.id} className={`border-t ${b.status === "void" ? "text-muted-foreground line-through" : ""}`}>
              <td className="py-1.5 font-medium">{b.supplier_reference}{b.po_number && <span className="text-muted-foreground"> · {b.po_number}</span>}{b.created_via === "sage" && <span className="ml-1 text-[10px] text-muted-foreground">from Sage</span>}</td>
              <td>{b.supplier_name}</td><td>{fmtDate(b.bill_date)}</td><td>{fmtDate(b.due_date)}</td>
              <td className="text-right tabular-nums">{formatMoney(Number(b.total), b.currency)}</td>
              <td className="text-right tabular-nums">{formatMoney(Number(b.balance_due), b.currency)}</td>
              <td className="pl-3">{b.status === "void" ? <Pill tone="bad">void</Pill> : b.payment_state && <Pill tone={BILL_TONE[b.payment_state]}>{b.payment_state.replace("_", " ")}</Pill>}</td>
              <td className="whitespace-nowrap text-right">{b.status === "open" && <>
                {Number(b.balance_due) > 0 && <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => setPaying(b)}>Pay</Button>}
                {Number(b.amount_paid) === 0 && <><Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => setEditing(b)}>Edit</Button>
                  <Button size="sm" variant="ghost" className="h-7 px-2 text-xs text-destructive" onClick={() => doVoid(b)}>Void</Button></>}
              </>}</td>
            </tr>))}
          </tbody>
        </table></div>
      </LiveBlock>
      {editing && <BillDialog organizationId={organizationId} bill={editing === "new" ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); list.reload(); }} />}
      {paying && <PayDialog organizationId={organizationId} bill={paying} onClose={() => setPaying(null)} onSaved={() => { setPaying(null); list.reload(); }} />}
    </>
  );
}

function BillDialog({ organizationId, bill, preset, onClose, onSaved }: { organizationId: string; bill: SupplierBill | null; preset?: Record<string, string>; onClose: () => void; onSaved: () => void }) {
  const suppliers = useLive<Supplier[]>(() => listSuppliers(organizationId), [organizationId]);
  const [f, setF] = useState<Record<string, string>>({
    supplier_id: bill?.supplier_id ?? "", purchase_order_id: bill?.purchase_order_id ?? "", supplier_reference: bill?.supplier_reference ?? "", bill_date: bill?.bill_date ?? today(),
    due_date: bill?.due_date ?? "", currency: bill?.currency ?? "", subtotal: bill ? String(Number(bill.subtotal)) : "", tax_total: bill ? String(Number(bill.tax_total)) : "0", description: bill?.description ?? "", ...preset,
  });
  const orders = useLive<PurchaseOrder[]>(async () => (f.supplier_id ? (await listPurchaseOrders(organizationId, { supplierId: f.supplier_id })).filter((p) => p.status !== "draft" && p.status !== "cancelled") : []), [organizationId, f.supplier_id]);
  const [busy, setBusy] = useState(false);
  const total = (Number(f.subtotal) || 0) + (Number(f.tax_total) || 0);
  const save = async () => {
    setBusy(true);
    try {
      await saveSupplierBill(organizationId, bill?.id ?? null, { ...f, purchase_order_id: f.purchase_order_id || null, due_date: f.due_date || null, currency: f.currency || null, subtotal: Number(f.subtotal), tax_total: Number(f.tax_total) || 0 });
      toast.success("Bill recorded."); onSaved();
    } catch (e) { fail(e); } finally { setBusy(false); }
  };
  const input = (k: string, label: string, type = "text") => <div className="space-y-1"><Label className="text-xs">{label}</Label><Input type={type} value={f[k] ?? ""} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></div>;
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-lg">
        <DialogHeader><DialogTitle>{bill ? "Edit supplier bill" : "Record supplier bill"}</DialogTitle></DialogHeader>
        <div className="grid grid-cols-2 gap-2 text-sm">
          <div className="col-span-2 space-y-1"><Label className="text-xs">Supplier *</Label>
            <select className={sel} value={f.supplier_id} onChange={(e) => setF({ ...f, supplier_id: e.target.value, purchase_order_id: "" })}><option value="">Select…</option>{(suppliers.data ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>
          <div className="col-span-2 space-y-1"><Label className="text-xs">Purchase order</Label>
            <select className={sel} value={f.purchase_order_id} onChange={(e) => setF({ ...f, purchase_order_id: e.target.value })}><option value="">— none —</option>{(orders.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.number} · {formatMoney(Number(p.total), p.currency)}</option>)}</select></div>
          {input("supplier_reference", "Supplier's invoice number *")}{input("currency", "Currency (blank = supplier's)")}
          {input("bill_date", "Bill date", "date")}{input("due_date", "Due (blank = supplier's terms)", "date")}
          {input("subtotal", "Amount before VAT *", "number")}{input("tax_total", "VAT", "number")}
          <div className="col-span-2">{input("description", "What it was for")}</div>
        </div>
        <p className="text-right text-xs tabular-nums">Total {formatMoney(total, f.currency || "ZMW")}</p>
        <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={busy || !f.supplier_id || !f.supplier_reference?.trim() || f.subtotal === ""} onClick={save}>{busy ? "Saving…" : "Save"}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function PayDialog({ organizationId, bill, supplier, onClose, onSaved }: { organizationId: string; bill?: SupplierBill | null; supplier?: boolean; onClose: () => void; onSaved: () => void }) {
  const suppliers = useLive<Supplier[]>(async () => (supplier ? listSuppliers(organizationId) : []), [organizationId, supplier]);
  const [f, setF] = useState({ supplier_id: bill?.supplier_id ?? "", date: today(), amount: bill ? String(Number(bill.balance_due)) : "", method: "Bank transfer", reference: "" });
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      const p = await recordSupplierPayment(organizationId, { supplierId: f.supplier_id, billId: bill?.id ?? null, date: f.date, amount: Number(f.amount), currency: bill?.currency ?? null, method: f.method, reference: f.reference });
      toast.success(`Payment ${p.payment_number} recorded.`); onSaved();
    } catch (e) { fail(e); } finally { setBusy(false); }
  };
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>{bill ? `Pay ${bill.supplier_reference} · ${bill.supplier_name}` : "Payment on account"}</DialogTitle></DialogHeader>
        <div className="grid grid-cols-2 gap-2 text-sm">
          {!bill && <div className="col-span-2 space-y-1"><Label className="text-xs">Supplier *</Label>
            <select className={sel} value={f.supplier_id} onChange={(e) => setF({ ...f, supplier_id: e.target.value })}><option value="">Select…</option>{(suppliers.data ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>}
          <div className="space-y-1"><Label className="text-xs">Date</Label><Input type="date" value={f.date} max={today()} onChange={(e) => setF({ ...f, date: e.target.value })} /></div>
          <div className="space-y-1"><Label className="text-xs">Amount *</Label><Input type="number" min="0" step="0.01" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></div>
          <div className="space-y-1"><Label className="text-xs">Method</Label><Input value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })} /></div>
          <div className="space-y-1"><Label className="text-xs">Reference</Label><Input value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} /></div>
        </div>
        {bill && <p className="text-xs text-muted-foreground">Still owed: {formatMoney(Number(bill.balance_due), bill.currency)}</p>}
        <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={busy || !f.supplier_id || !(Number(f.amount) > 0)} onClick={save}>{busy ? "Saving…" : "Record payment"}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SupplierPayments({ organizationId }: { organizationId: string }) {
  const list = useLive<SupplierPayment[]>(() => listSupplierPayments(organizationId), [organizationId]);
  const [adding, setAdding] = useState(false);
  const rows = list.data ?? [];
  const doVoid = (p: SupplierPayment) => {
    const reason = ask(`Reason for voiding payment ${p.payment_number} (${formatMoney(Number(p.amount), p.currency)})?`);
    if (!reason) return;
    voidSupplierPayment(organizationId, p.id, reason).then(() => { toast.success("Payment voided."); list.reload(); }).catch(fail);
  };
  return (
    <>
      <LiveBlock title="Supplier payments" hint="Money paid to suppliers. Pay a bill from Supplier bills; a payment on account is not tied to a bill." loading={list.loading} error={list.error} empty={!rows.length} onReload={list.reload}
        actions={<Button size="sm" variant="outline" onClick={() => setAdding(true)}><Plus className="mr-1 h-3.5 w-3.5" />Payment on account</Button>}>
        <div className="overflow-x-auto"><table className="w-full text-xs">
          <thead className="text-left text-muted-foreground"><tr><th className="py-1">Number</th><th>Date</th><th>Supplier</th><th>For bill</th><th>Method / ref</th><th className="text-right">Amount</th><th /></tr></thead>
          <tbody>{rows.map((p) => (
            <tr key={p.id} className={`border-t ${p.status === "void" ? "text-muted-foreground line-through" : ""}`}>
              <td className="py-1.5 font-medium">{p.payment_number}</td><td>{fmtDate(p.payment_date)}</td><td>{p.supplier_name}</td><td>{p.bill_reference ?? "on account"}</td>
              <td>{[p.method_name, p.reference].filter(Boolean).join(" · ") || "—"}</td>
              <td className="text-right tabular-nums">{formatMoney(Number(p.amount), p.currency)}</td>
              <td className="text-right">{p.status === "void" ? <Pill tone="bad">void</Pill> : <Button size="sm" variant="ghost" className="h-7 px-2 text-xs text-destructive" onClick={() => doVoid(p)}>Void</Button>}</td>
            </tr>))}
          </tbody>
        </table></div>
      </LiveBlock>
      {adding && <PayDialog organizationId={organizationId} supplier onClose={() => setAdding(false)} onSaved={() => { setAdding(false); list.reload(); }} />}
    </>
  );
}

function AgedCreditors({ organizationId }: { organizationId: string }) {
  const [asOf, setAsOf] = useState(today());
  const r = useLive<{ as_of: string; rows: AgedCreditorRow[] }>(() => getAgedCreditors(organizationId, asOf), [organizationId, asOf]);
  const rows = r.data?.rows ?? [];
  const m = (v: number, c: string) => (Number(v) ? formatMoney(Number(v), c) : "—");
  return (
    <LiveBlock title="Aged creditors" hint="What STGL owes suppliers, by days past the due date. Payments on account reduce the current column." loading={r.loading} error={r.error} empty={!rows.length} onReload={r.reload}
      actions={<span className="flex items-center gap-1 text-xs">As at <Input className="h-8 w-36" type="date" value={asOf} onChange={(e) => setAsOf(e.target.value)} /></span>}>
      <div className="overflow-x-auto"><table className="w-full text-xs">
        <thead className="text-left text-muted-foreground"><tr><th className="py-1">Supplier</th><th className="text-right">Current</th><th className="text-right">1–30</th><th className="text-right">31–60</th><th className="text-right">61–90</th><th className="text-right">90+</th><th className="text-right">Total</th></tr></thead>
        <tbody>{rows.map((x) => (
          <tr key={x.supplier_id + x.currency} className="border-t tabular-nums"><td className="py-1.5">{x.supplier_name} <span className="text-muted-foreground">{x.currency}</span></td>
            <td className="text-right">{m(x.current, x.currency)}</td><td className="text-right">{m(x.days_1_30, x.currency)}</td><td className="text-right">{m(x.days_31_60, x.currency)}</td>
            <td className="text-right">{m(x.days_61_90, x.currency)}</td><td className="text-right">{m(x.days_90_plus, x.currency)}</td><td className="text-right font-semibold">{formatMoney(Number(x.total), x.currency)}</td></tr>))}
        </tbody>
      </table></div>
    </LiveBlock>
  );
}
