import { useState } from "react";
import { toast } from "sonner";
import { Download, RefreshCw } from "lucide-react";
import { useLive } from "@/lib/live/api";
import { isMissingFunction } from "@/lib/live/org-admin";
import { Pill, ask } from "@/components/live/LiveBlock";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { SagePurchasing } from "@/components/finance/SagePurchasing";
import { SetupNotice } from "@/components/finance/FinanceSettings";
import { downloadCsv } from "@/lib/finance/csv";
import type { SageSettings } from "@/lib/integrations/sage-za";
import type { FinancePermission } from "@/lib/live/finance";
import {
  listConnections, saveConnection, setConnectionStatus, issueAgentToken, pendingSync, syncLog, customerLinks, linkRecord, exportRows, runSage,
  type IntegrationConnection, type Provider,
} from "@/lib/live/integrations";

const PROVIDER_LABEL: Record<Provider, string> = { sage_business_cloud: "Sage Business Cloud Accounting", sage_50_pastel: "Sage 50 / Pastel" };
const AUTO_LABEL = { off: "off", hourly: "every hour", every_6_hours: "every 6 hours", daily: "once a day" } as const;
const fmt = (d: string | null | undefined) => (d ? new Date(d).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "never");
const fail = (e: unknown) => toast.error(e instanceof Error ? e.message : "That didn't work.");

/** Financials → Sage (migration 0017). Owners/finance managers set connections up; anyone who can
 *  issue documents can run a sync and read the log. CSV export works for any Sage product. */
export function SageIntegration({ organizationId, permissions = [] }: { organizationId: string; permissions?: FinancePermission[] }) {
  const canManage = permissions.length === 0 || permissions.includes("finance.settings.manage");
  const conns = useLive(() => listConnections(organizationId), [organizationId]);
  const [editing, setEditing] = useState<{ provider: Provider; conn?: IntegrationConnection } | null>(null);

  if (conns.error && isMissingFunction(conns.error)) return <SetupNotice migration="0017_integrations.sql" what="Sage sync and CSV export" />;
  const list = conns.data ?? [];
  const missing = (["sage_business_cloud", "sage_50_pastel"] as Provider[]).filter((p) => !list.some((c) => c.provider === p));

  return (
    <div className="space-y-6">
      <p className="text-xs text-muted-foreground">
        Sends issued invoices, credit notes, receipts and new clients to Sage, and brings receipts captured in Sage back as payments
        (unallocated, for you to allocate). Nothing is deleted in Sage or here. Business Cloud connects from this server; Sage 50 / Pastel
        connects through a small agent on the Sage computer.
      </p>
      <Block loading={conns.loading} error={conns.error} empty={false}>
        <div className="space-y-4">
          {list.map((c) => <ConnectionCard key={c.id} organizationId={organizationId} conn={c} canManage={canManage} onEdit={() => setEditing({ provider: c.provider, conn: c })} onChanged={conns.reload} />)}
          {canManage && missing.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {missing.map((p) => <Button key={p} variant="outline" size="sm" onClick={() => setEditing({ provider: p })}>Connect {PROVIDER_LABEL[p]}</Button>)}
            </div>
          )}
          {!list.length && !canManage && <p className="text-sm text-muted-foreground">No Sage connection yet. A finance settings manager can add one.</p>}
        </div>
      </Block>
      <CsvExport organizationId={organizationId} />
      {editing && <SettingsDialog organizationId={organizationId} provider={editing.provider} conn={editing.conn} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); conns.reload(); }} />}
    </div>
  );
}

function ConnectionCard({ organizationId, conn, canManage, onEdit, onChanged }: { organizationId: string; conn: IntegrationConnection; canManage: boolean; onEdit: () => void; onChanged: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [view, setView] = useState<"pending" | "log" | "failures" | "links" | "purchases">("pending");
  const cloud = conn.provider === "sage_business_cloud";

  const run = (label: string, fn: () => Promise<unknown>) => async () => {
    setBusy(label);
    try { await fn(); onChanged(); } catch (e) { fail(e); } finally { setBusy(null); }
  };
  const status = (s: "active" | "paused" | "archived") => run(s, async () => {
    const reason = ask(s === "archived" ? "Reason for archiving this connection? (It cannot be switched back on.)" : `Reason for ${s === "active" ? "switching on" : "pausing"} sync?`);
    if (!reason) return;
    await setConnectionStatus(organizationId, conn.id, s, reason);
    toast.success(s === "active" ? "Sync switched on" : s === "paused" ? "Sync paused" : "Connection archived");
  });

  return (
    <div className="rounded-xl border border-border p-4 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-semibold">{conn.name}</h3>
        <span className="text-xs text-muted-foreground">{PROVIDER_LABEL[conn.provider]}</span>
        <Pill tone={conn.status === "active" ? "ok" : "warn"}>{conn.status}</Pill>
        {conn.failures_7d > 0 && <Pill tone="bad">{conn.failures_7d} failed this week</Pill>}
      </div>
      <p className="text-xs text-muted-foreground">
        Last sent {fmt(conn.last_push_at)} · last pulled {fmt(conn.last_pull_at)} · linked: {Object.entries(conn.mapped ?? {}).map(([k, v]) => `${v} ${k.replace("_", " ")}`).join(", ") || "nothing yet"}
        {cloud && <> · automatic sync {conn.settings.auto_sync && conn.settings.auto_sync !== "off" ? `${AUTO_LABEL[conn.settings.auto_sync]}, last run ${fmt(conn.last_auto_sync_at)}${conn.last_auto_sync_result ? (conn.last_auto_sync_result.ok ? ` (${conn.last_auto_sync_result.sent ?? 0} sent${conn.last_auto_sync_result.failed ? `, ${conn.last_auto_sync_result.failed} failed` : ""})` : ` (failed: ${conn.last_auto_sync_result.error ?? "see log"})`) : ""}` : "off"}</>}
        {!cloud && <> · agent last seen {fmt(conn.agent_last_seen_at)}{conn.has_agent_token ? ` (token …${conn.agent_token_hint})` : " (no token yet)"}</>}
      </p>
      <div className="flex flex-wrap gap-2">
        {cloud && <Button size="sm" variant="outline" disabled={!!busy} onClick={run("test", async () => { const r = await runSage<{ ok: boolean; message: string }>("test", organizationId, conn.id); (r.ok ? toast.success : toast.error)(r.message); })}>Test sign-in</Button>}
        {cloud && conn.status === "active" && <Button size="sm" disabled={!!busy} onClick={run("push", async () => {
          const r = await runSage<{ results: { ok: boolean }[]; more: boolean }>("push", organizationId, conn.id);
          const ok = r.results.filter((x) => x.ok).length, bad = r.results.length - ok;
          (bad ? toast.error : toast.success)(`${ok} sent to Sage${bad ? `, ${bad} failed (see the log)` : ""}${r.more ? ". More are waiting; run again." : ""}`);
        })}><RefreshCw className="mr-1 h-3.5 w-3.5" />{busy === "push" ? "Sending…" : "Send to Sage now"}</Button>}
        {cloud && conn.status === "active" && conn.settings.sync?.payments_in === "pull" && <Button size="sm" variant="outline" disabled={!!busy} onClick={run("pull", async () => {
          const r = await runSage<{ counts: Record<string, number> }>("pull", organizationId, conn.id);
          toast.success(`From Sage: ${r.counts["created"] ?? 0} new receipts, ${r.counts["duplicate"] ?? 0} already here, ${r.counts["unmapped_customer"] ?? 0} for clients not linked yet`);
        })}>{busy === "pull" ? "Pulling…" : "Pull receipts from Sage"}</Button>}
        {canManage && <Button size="sm" variant="outline" onClick={onEdit}>Settings</Button>}
        {canManage && !cloud && <Button size="sm" variant="outline" disabled={!!busy} onClick={run("token", async () => {
          const reason = ask(conn.has_agent_token ? "Reason for replacing the agent token? The old one stops working." : "Reason for issuing the agent token?");
          if (!reason) return;
          setToken((await issueAgentToken(organizationId, conn.id, reason)).token);
        })}>{conn.has_agent_token ? "Replace agent token" : "Issue agent token"}</Button>}
        {canManage && conn.status !== "active" && <Button size="sm" variant="outline" disabled={!!busy} onClick={status("active")}>Switch on</Button>}
        {canManage && conn.status === "active" && <Button size="sm" variant="outline" disabled={!!busy} onClick={status("paused")}>Pause</Button>}
        {canManage && <Button size="sm" variant="ghost" disabled={!!busy} onClick={status("archived")}>Archive</Button>}
      </div>
      {token && (
        <div className="rounded-lg border border-primary/40 bg-primary/5 p-3 text-xs space-y-1">
          <p className="font-semibold">Copy this token into the Sage agent now. It is shown only once.</p>
          <code className="block break-all rounded bg-muted p-2">{token}</code>
          <Button size="sm" variant="outline" onClick={() => { void navigator.clipboard?.writeText(token); toast.success("Copied"); }}>Copy</Button>
        </div>
      )}
      <div className="flex flex-wrap gap-1 text-xs">
        {(cloud ? (["pending", "log", "failures", "links", "purchases"] as const) : (["pending", "log", "failures", "links"] as const)).map((v) => (
          <button key={v} onClick={() => setView(v)} className={`rounded-full px-3 py-1 ${view === v ? "bg-primary text-primary-foreground" : "bg-muted"}`}>
            {{ pending: "Waiting to send", log: "Sync log", failures: "Failures", links: "Client links", purchases: "Suppliers & bills" }[v]}
          </button>
        ))}
      </div>
      {view === "pending" && <PendingList organizationId={organizationId} conn={conn} />}
      {(view === "log" || view === "failures") && <LogList organizationId={organizationId} conn={conn} onlyFailures={view === "failures"} />}
      {view === "links" && <ClientLinks organizationId={organizationId} conn={conn} canManage={canManage} />}
      {view === "purchases" && cloud && <SagePurchasing organizationId={organizationId} conn={conn} canManage={canManage} />}
    </div>
  );
}

function PendingList({ organizationId, conn }: { organizationId: string; conn: IntegrationConnection }) {
  const q = useLive(() => pendingSync(organizationId, conn.id, 100), [organizationId, conn.id, conn.last_push_at]);
  const items = q.data?.items ?? [];
  return (
    <Block loading={q.loading} error={q.error} empty={!items.length} emptyText="Nothing waiting. Everything enabled for sync is in Sage.">
      <ul className="divide-y divide-border text-xs">
        {items.map((i) => (
          <li key={`${i.entity_type}-${i.local_id}`} className="flex flex-wrap items-center gap-2 py-1.5">
            <Pill>{i.entity_type.replace("_", " ")}</Pill>
            <span className="font-medium">{String(i.payload["number"] ?? i.payload["receipt_number"] ?? i.payload["name"] ?? i.payload["code"] ?? "")}</span>
            {i.payload["client_name"] != null && <span className="text-muted-foreground">{String(i.payload["client_name"])}</span>}
            {i.last_error && <span className="text-destructive">Last try: {i.last_error}</span>}
          </li>
        ))}
      </ul>
      <p className="mt-1 text-[11px] text-muted-foreground">Invoices and receipts wait until their client is in Sage (sent or linked by hand).</p>
    </Block>
  );
}

function LogList({ organizationId, conn, onlyFailures }: { organizationId: string; conn: IntegrationConnection; onlyFailures: boolean }) {
  const q = useLive(() => syncLog(organizationId, conn.id, onlyFailures), [organizationId, conn.id, onlyFailures, conn.last_activity]);
  return (
    <Block loading={q.loading} error={q.error} empty={!(q.data ?? []).length} emptyText={onlyFailures ? "No failures." : "No sync activity yet."}>
      <ul className="divide-y divide-border text-xs">
        {(q.data ?? []).map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-2 py-1.5">
            <Pill tone={r.ok ? "ok" : "bad"}>{r.ok ? "ok" : "failed"}</Pill>
            <span className="text-muted-foreground">{fmt(r.created_at)}</span>
            <span>{r.direction} {r.entity_type.replace("_", " ")}</span>
            {r.label && <span className="font-medium">{r.label}</span>}
            {r.external_id && <span className="text-muted-foreground">Sage #{r.external_id}</span>}
            <span className={r.ok ? "text-muted-foreground" : "text-destructive"}>{r.message}</span>
            <span className="text-muted-foreground">{r.via === "agent" ? "by agent" : r.via === "schedule" ? "automatic" : r.actor_name ?? ""}</span>
          </li>
        ))}
      </ul>
    </Block>
  );
}

function ClientLinks({ organizationId, conn, canManage }: { organizationId: string; conn: IntegrationConnection; canManage: boolean }) {
  const q = useLive(() => customerLinks(organizationId, conn.id), [organizationId, conn.id]);
  const [sageCustomers, setSageCustomers] = useState<{ id: string; name: string }[] | null>(null);
  const link = async (id: string, name: string) => {
    const ext = ask(`Sage customer id for ${name}?`);
    if (!ext) return;
    const reason = ask("Reason for linking?");
    if (!reason) return;
    try { await linkRecord(organizationId, conn.id, "customer", id, ext, reason); toast.success("Linked"); q.reload(); } catch (e) { fail(e); }
  };
  return (
    <div className="space-y-2">
      {conn.provider === "sage_business_cloud" && conn.status === "active" && (
        <Button size="sm" variant="outline" onClick={() => runSage<{ customers: { id: string; name: string }[] }>("customers", organizationId, conn.id).then((r) => setSageCustomers(r.customers)).catch(fail)}>
          Show Sage customers
        </Button>
      )}
      {sageCustomers && <p className="text-[11px] text-muted-foreground">In Sage: {sageCustomers.map((c) => `${c.name} (#${c.id})`).join(", ") || "none"}</p>}
      <Block loading={q.loading} error={q.error} empty={!(q.data ?? []).length} emptyText="No clients yet.">
        <ul className="divide-y divide-border text-xs">
          {(q.data ?? []).map((c) => (
            <li key={c.id} className="flex items-center justify-between gap-2 py-1.5">
              <span>{c.name}</span>
              <span className="flex items-center gap-2">
                <span className="text-muted-foreground">{c.external_id ? `Sage #${c.external_id}` : "not linked (sent on next sync)"}</span>
                {canManage && <Button size="sm" variant="ghost" onClick={() => void link(c.id, c.name)}>{c.external_id ? "Re-link" : "Link"}</Button>}
              </span>
            </li>
          ))}
        </ul>
      </Block>
    </div>
  );
}

function parseMap(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of text.split(/[,\n]/)) {
    const [k, v] = part.split("=").map((s) => s.trim());
    if (k && v) out[k] = v;
  }
  return out;
}

function SettingsDialog({ organizationId, provider, conn, onClose, onSaved }: { organizationId: string; provider: Provider; conn?: IntegrationConnection; onClose: () => void; onSaved: () => void }) {
  const s = conn?.settings ?? {};
  const cloud = provider === "sage_business_cloud";
  const [name, setName] = useState(conn?.name ?? (cloud ? "Sage Accounting" : "Sage 50 / Pastel"));
  const [f, setF] = useState({
    company_id: s.company_id ?? "", api_host: s.api_host ?? "accounting.sageone.co.za", start_date: s.start_date ?? new Date().toISOString().slice(0, 10),
    sage_currency: s.sage_currency ?? "", tax: Object.entries(s.tax_type_map ?? {}).map(([k, v]) => `${k}=${v}`).join(", "),
    auto_sync: s.auto_sync ?? "off", line_type: String(s.line_type ?? 1), line_selection_id: String(s.line_selection_id ?? ""), bank_account_id: String(s.bank_account_id ?? ""), payment_method: s.payment_method != null ? String(s.payment_method) : "",
  });
  const [sync, setSync] = useState({ customers: true, invoices: true, credit_notes: true, payments_out: true, payments_in: false, items: false, ...Object.fromEntries(Object.entries(s.sync ?? {}).map(([k, v]) => [k, v !== "off"])) });
  const [saving, setSaving] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });

  const save = async () => {
    const reason = ask("Reason for this change?");
    if (!reason) return;
    const settings: SageSettings = {
      start_date: f.start_date || undefined, ...(cloud ? { auto_sync: f.auto_sync as SageSettings["auto_sync"] } : {}), sage_currency: f.sage_currency.trim().toUpperCase() || undefined,
      tax_type_map: parseMap(f.tax), line_type: Number(f.line_type), line_selection_id: f.line_selection_id.trim() || undefined,
      bank_account_id: f.bank_account_id.trim() || undefined, payment_method: f.payment_method.trim() ? Number(f.payment_method) : undefined,
      sync: { customers: sync.customers ? "push" : "off", invoices: sync.invoices ? "push" : "off", credit_notes: sync.credit_notes ? "push" : "off",
        payments_out: sync.payments_out ? "push" : "off", payments_in: sync.payments_in ? "pull" : "off", items: sync.items && !cloud ? "push" : "off" },
      ...(cloud ? { company_id: f.company_id.trim(), api_host: f.api_host as SageSettings["api_host"] } : {}),
    };
    setSaving(true);
    try { await saveConnection(organizationId, { id: conn?.id, provider, name, settings, reason }); toast.success("Saved. Switch sync on when you're ready."); onSaved(); }
    catch (e) { fail(e); } finally { setSaving(false); }
  };

  const toggles: [keyof typeof sync, string][] = [["customers", "Send new clients"], ["invoices", "Send issued invoices"], ["credit_notes", "Send credit notes"],
    ["payments_out", "Send receipts recorded here"], ["payments_in", "Bring in receipts captured in Sage"], ...(!cloud ? [["items", "Send price list items"] as [keyof typeof sync, string]] : [])];
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader><DialogTitle>{PROVIDER_LABEL[provider]}</DialogTitle></DialogHeader>
        <div className="space-y-3 text-sm">
          <div><Label>Name</Label><Input className="mt-1" value={name} onChange={(e) => setName(e.target.value)} /></div>
          {cloud && (
            <div className="grid grid-cols-2 gap-3">
              <div><Label>Sage company id</Label><Input className="mt-1" value={f.company_id} onChange={set("company_id")} /></div>
              <div><Label>Sage sign-in site</Label>
                <select className="mt-1 h-9 w-full rounded-md border border-input bg-background px-2" value={f.api_host} onChange={set("api_host")}>
                  <option value="accounting.sageone.co.za">accounting.sageone.co.za</option>
                  <option value="resellers.accounting.sageone.co.za">resellers.accounting.sageone.co.za</option>
                </select>
              </div>
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <div><Label>Sync records from</Label><Input className="mt-1" type="date" value={f.start_date} onChange={set("start_date")} /></div>
            <div><Label>Sage company currency</Label><Input className="mt-1" placeholder="ZMW" value={f.sage_currency} onChange={set("sage_currency")} /></div>
          </div>
          <div className="space-y-2">{toggles.map(([k, label]) => (
            <div key={k} className="flex items-center justify-between"><span>{label}</span><Switch checked={!!sync[k]} onCheckedChange={(v) => setSync({ ...sync, [k]: v })} /></div>
          ))}</div>
          {cloud && <div><Label>Automatic sync</Label>
            <select className="mt-1 h-9 w-full rounded-md border border-input bg-background px-2" value={f.auto_sync} onChange={set("auto_sync")}>
              {(Object.keys(AUTO_LABEL) as (keyof typeof AUTO_LABEL)[]).map((k) => <option key={k} value={k}>{k === "off" ? "Off (manual buttons only)" : AUTO_LABEL[k].replace(/^./, (c) => c.toUpperCase())}</option>)}
            </select>
            <p className="mt-1 text-[11px] text-muted-foreground">Sends waiting records and, if switched on above, brings receipts in. The manual buttons keep working.</p>
          </div>}
          <div><Label>Tax codes → Sage tax type ids</Label><Input className="mt-1" placeholder="VAT=1, ZERO=2, default=1" value={f.tax} onChange={set("tax")} /></div>
          <div className="grid grid-cols-3 gap-3">
            <div><Label>Line type</Label>
              <select className="mt-1 h-9 w-full rounded-md border border-input bg-background px-2" value={f.line_type} onChange={set("line_type")}>
                <option value="1">Account</option><option value="0">Item</option>
              </select>
            </div>
            <div><Label>Default account/item id</Label><Input className="mt-1" value={f.line_selection_id} onChange={set("line_selection_id")} /></div>
            <div><Label>Bank account id</Label><Input className="mt-1" value={f.bank_account_id} onChange={set("bank_account_id")} /></div>
          </div>
          <div><Label>Payment method id (optional)</Label><Input className="mt-1" value={f.payment_method} onChange={set("payment_method")} /></div>
          <p className="text-[11px] text-muted-foreground">
            {cloud ? "The Sage API key, user and password are kept as server secrets (SAGE_ZA_API_KEY, SAGE_ZA_USERNAME, SAGE_ZA_PASSWORD), never here. " : "After saving, issue an agent token and enter it in the agent on the Sage computer. "}
            Ids come from your Sage company. Records dated before "Sync records from" are never sent.
          </p>
        </div>
        <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button onClick={save} disabled={saving}>{saving ? "Saving…" : "Save"}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const EXPORTS = {
  customers: ["name", "email", "tpin", "address"],
  invoices: ["document_number", "date", "due_date", "customer", "customer_tpin", "currency", "reference", "line", "description", "quantity", "unit_price_excl", "discount_percent", "tax_code", "tax_rate", "line_net", "line_tax", "line_total", "document_total"],
  credit_notes: ["document_number", "date", "customer", "customer_tpin", "currency", "original_number", "line", "description", "quantity", "unit_price_excl", "tax_code", "tax_rate", "line_net", "line_tax", "line_total", "document_total"],
  receipts: ["receipt_number", "date", "customer", "amount", "currency", "method", "reference", "allocated_to"],
} as const;

function CsvExport({ organizationId }: { organizationId: string }) {
  const [entity, setEntity] = useState<keyof typeof EXPORTS>("invoices");
  const [from, setFrom] = useState(""), [to, setTo] = useState("");
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try {
      const rows = await exportRows(organizationId, entity, from || null, to || null);
      const cols = EXPORTS[entity] as readonly string[];
      downloadCsv(`sage-${entity}${from ? `-${from}` : ""}${to ? `-to-${to}` : ""}.csv`, [...cols], rows.map((r) => cols.map((c) => r[c] as string | number | null)));
      toast.success(`${rows.length} rows exported`);
    } catch (e) { fail(e); } finally { setBusy(false); }
  };
  return (
    <div className="rounded-xl border border-border p-4 space-y-2">
      <h3 className="font-semibold">Export for Sage (CSV)</h3>
      <p className="text-xs text-muted-foreground">Works with any Sage product: download, then use Sage's import screens. Only issued documents and recorded receipts are included.</p>
      <div className="flex flex-wrap items-end gap-2">
        <div><Label className="text-xs">What</Label>
          <select className="mt-1 h-9 rounded-md border border-input bg-background px-2 text-sm" value={entity} onChange={(e) => setEntity(e.target.value as keyof typeof EXPORTS)}>
            <option value="customers">Clients</option><option value="invoices">Invoices (one row per line)</option><option value="credit_notes">Credit notes</option><option value="receipts">Receipts</option>
          </select>
        </div>
        <div><Label className="text-xs">From</Label><Input type="date" className="mt-1" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
        <div><Label className="text-xs">To</Label><Input type="date" className="mt-1" value={to} onChange={(e) => setTo(e.target.value)} /></div>
        <Button size="sm" onClick={go} disabled={busy}><Download className="mr-1 h-3.5 w-3.5" />{busy ? "Exporting…" : "Download CSV"}</Button>
      </div>
    </div>
  );
}

function Block({ loading, error, empty, emptyText = "Nothing here yet.", children }: { loading: boolean; error: string | null; empty: boolean; emptyText?: string; children: React.ReactNode }) {
  if (error) return <p className="text-xs text-destructive">{error}</p>;
  if (loading && empty) return <p className="text-xs text-muted-foreground">Loading…</p>;
  if (empty) return <p className="text-xs text-muted-foreground">{emptyText}</p>;
  return <>{children}</>;
}
