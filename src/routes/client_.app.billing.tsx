import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";
import { useQuery } from "@tanstack/react-query";
import { FileText, Receipt } from "lucide-react";
import { usePortalSession, fmtDate } from "@/components/portal/shared";
import { pageMeta } from "@/lib/meta";
import { LiveBlock, Pill } from "@/components/live/LiveBlock";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { clientListFinanceDocuments, clientGetFinanceDocument, clientRespondToQuote, clientGetStatement, type ClientFinanceDocument } from "@/lib/live/finance";
import { isMissingFunction } from "@/lib/live/org-admin";
import { formatMoney } from "@/lib/finance/money";
import { DOCUMENT_LABELS } from "@/lib/finance/numbering";
import { DocumentRender, toRenderable } from "@/components/finance/DocumentRender";
import { StatementTable } from "@/components/finance/FinanceReports";
import { useAssistantRecord } from "@/lib/assistant/page-record";

export const Route = createFileRoute("/client_/app/billing")({
  head: () => pageMeta("Quotations & invoices — Spruceland Client Portal", "Quotations, invoices, credit notes and your statement from Spruceland."),
  component: ClientBilling,
});

/** Client portal: the client's own sent quotations and issued invoices (finance.client.view), quote
 *  acceptance (finance.client.accept) and a statement. Runs on the client session only. Needs 0014/0015. */
function ClientBilling() {
  const { session } = usePortalSession();
  const [tab, setTab] = useState<"documents" | "statement">("documents");
  const [openId, setOpenId] = useState<string | null>(null);
  const docs = useQuery({ queryKey: ["client-finance-docs", session.userId, session.clientId], queryFn: () => clientListFinanceDocuments(session.clientId) });
  const statement = useQuery({ queryKey: ["client-statement", session.userId, session.clientId], enabled: tab === "statement", queryFn: () => clientGetStatement(session.clientId) });
  const err = docs.error instanceof Error ? docs.error.message : null;

  if (err && isMissingFunction(docs.error)) return <Page><p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">Quotations and invoices will appear here once Spruceland turns this on.</p></Page>;
  const rows = docs.data ?? [];
  const quotes = rows.filter((d) => d.document_type === "quote" || d.document_type === "proforma");
  const invoices = rows.filter((d) => d.document_type !== "quote" && d.document_type !== "proforma");

  return (
    <Page>
      <div className="flex gap-2">
        <Button size="sm" variant={tab === "documents" ? "default" : "outline"} onClick={() => setTab("documents")}><FileText className="h-4 w-4" />Documents</Button>
        <Button size="sm" variant={tab === "statement" ? "default" : "outline"} onClick={() => setTab("statement")}><Receipt className="h-4 w-4" />Statement</Button>
      </div>
      {tab === "documents" ? <>
        <LiveBlock title="Quotations" loading={docs.isPending} error={err} empty={!quotes.length} onReload={() => void docs.refetch()}><DocList rows={quotes} onOpen={setOpenId} /></LiveBlock>
        <LiveBlock title="Invoices and credit notes" loading={docs.isPending} error={err} empty={!invoices.length} onReload={() => void docs.refetch()}><DocList rows={invoices} onOpen={setOpenId} /></LiveBlock>
      </> : <LiveBlock title="Statement" hint="Last 90 days" loading={statement.isPending} error={statement.error instanceof Error ? statement.error.message : null} empty={!statement.data} onReload={() => void statement.refetch()}>
        {statement.data && <StatementTable s={statement.data} />}
      </LiveBlock>}
      {openId && <ClientDocumentDialog id={openId} defaultName={session.employeeName} onClose={() => setOpenId(null)} onChanged={() => void docs.refetch()} />}
    </Page>
  );
}

function Page({ children }: { children: React.ReactNode }) {
  const { session } = usePortalSession();
  return <div className="space-y-3"><header><h1 className="text-xl font-extrabold">Quotations & invoices</h1><p className="text-xs text-muted-foreground">{session.clientName}</p></header>{children}</div>;
}

function DocList({ rows, onOpen }: { rows: ClientFinanceDocument[]; onOpen: (id: string) => void }) {
  return (
    <ul className="divide-y">{rows.map((d) => (
      <li key={d.id}><button className="flex w-full flex-wrap items-start justify-between gap-2 py-3 text-left" onClick={() => onOpen(d.id)}>
        <div className="min-w-0"><p className="text-sm font-semibold">{DOCUMENT_LABELS[d.document_type]} {d.number}</p>
          <p className="text-xs text-muted-foreground">{d.issuer} · {fmtDate(d.issue_date ?? "")}{d.due_date ? ` · due ${fmtDate(d.due_date)}` : d.expiry_date ? ` · valid until ${fmtDate(d.expiry_date)}` : ""}</p></div>
        <div className="text-right"><p className="text-sm font-semibold tabular-nums">{formatMoney(Number(d.total), d.currency)}</p>
          {d.balance_due != null && Number(d.balance_due) > 0 && <p className="text-[11px] tabular-nums text-muted-foreground">{formatMoney(Number(d.balance_due), d.currency)} due</p>}
          <Pill tone={d.payment_state === "paid" || d.status === "accepted" ? "ok" : d.payment_state === "overdue" || d.status === "declined" ? "bad" : "warn"}>{d.payment_state?.replace("_", " ") ?? (d.status === "converted" ? "invoiced" : d.status)}</Pill></div>
      </button></li>))}
    </ul>
  );
}

function ClientDocumentDialog({ id, defaultName, onClose, onChanged }: { id: string; defaultName: string; onClose: () => void; onChanged: () => void }) {
  const doc = useQuery({ queryKey: ["client-finance-doc", id], queryFn: () => clientGetFinanceDocument(id) });
  const [name, setName] = useState(defaultName);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const d = doc.data;
  useAssistantRecord(d ? { type: "sales_document", id, label: `${DOCUMENT_LABELS[d.document_type]} ${d.number ?? ""}` } : null);
  const respond = async (outcome: "accepted" | "declined") => {
    if (!name.trim()) { toast.error("Enter your name."); return; }
    setBusy(true);
    try { await clientRespondToQuote(id, outcome, name.trim(), reason.trim() || null); toast.success(outcome === "accepted" ? "Quotation accepted. Spruceland will see your answer." : "Quotation declined."); void doc.refetch(); onChanged(); }
    catch (e) { toast.error(e instanceof Error ? e.message : "That didn't go through."); } finally { setBusy(false); }
  };
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-h-[92dvh] max-w-3xl overflow-y-auto">
        <DialogHeader><DialogTitle>{d ? `${DOCUMENT_LABELS[d.document_type]} ${d.number}` : "Loading…"}</DialogTitle></DialogHeader>
        {doc.error ? <p className="text-sm text-destructive">{doc.error instanceof Error ? doc.error.message : "Unavailable."}</p> : !d ? <p className="text-sm text-muted-foreground">Loading…</p> : <>
          <div className="overflow-x-auto rounded-lg border bg-white p-4"><DocumentRender doc={toRenderable(d)} company={d.company} banks={d.bank_accounts} layout={d.template?.layout} /></div>
          {d.can_respond && <div className="space-y-2 rounded-lg border p-3">
            <p className="text-sm font-semibold">Respond to this quotation</p>
            <Input placeholder="Your name" value={name} onChange={(e) => setName(e.target.value)} />
            <Textarea rows={2} placeholder="Note to Spruceland (optional)" value={reason} onChange={(e) => setReason(e.target.value)} />
            <div className="flex gap-2"><Button disabled={busy} onClick={() => void respond("accepted")}>Accept</Button><Button variant="outline" disabled={busy} onClick={() => void respond("declined")}>Decline</Button></div>
          </div>}
        </>}
        <DialogFooter>
          {d && <Button variant="outline" asChild><Link to="/document/$id" params={{ id }} search={{ portal: "client" }} target="_blank">Print / PDF</Link></Button>}
          <Button variant="outline" onClick={onClose}>Close</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
