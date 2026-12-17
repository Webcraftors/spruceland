import { useState } from "react";
import { toast } from "sonner";
import { useLive } from "@/lib/live/api";
import { isMissingFunction } from "@/lib/live/org-admin";
import { LiveBlock, Pill } from "@/components/live/LiveBlock";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { listBillableJobs, createDocumentFromJob, has, type BillableJob, type FinancePermission, type SalesDocumentType } from "@/lib/live/finance";
import { SetupNotice } from "@/components/finance/FinanceSettings";
import { DocumentDetail, DocumentEditor } from "@/components/finance/SalesDocuments";

const fmtDate = (d?: string | null) => (d ? new Date(d).toLocaleDateString("en-ZM", { day: "2-digit", month: "short", year: "numeric" }) : "—");

/** Completed jobs ready to bill (jobs.completed.view). Accountants see every completed job and its
 *  job card; anyone who can prepare documents turns one into a draft invoice or quotation. Needs 0014. */
export function BillableJobs({ organizationId, permissions }: { organizationId: string; permissions: FinancePermission[] }) {
  const [unbilledOnly, setUnbilledOnly] = useState(true);
  const list = useLive<BillableJob[]>(() => listBillableJobs(organizationId, { unbilledOnly }), [organizationId, unbilledOnly]);
  const [busy, setBusy] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string; type: SalesDocumentType } | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const canManage = has(permissions, "finance.documents.manage");

  if (list.error && isMissingFunction(list.error)) return <SetupNotice migration="0014_sales_documents_and_payments.sql" what="Billing" />;
  const rows = list.data ?? [];

  const create = async (job: BillableJob, type: "invoice" | "quote") => {
    setBusy(job.id);
    try {
      const d = await createDocumentFromJob(organizationId, job.id, type);
      toast.success(`Draft ${type === "invoice" ? "invoice" : "quotation"} created. Price the work, then save.`);
      list.reload(); setEditing({ id: d.id, type: d.document_type });
    } catch (e) { toast.error(e instanceof Error ? e.message : "Could not create the document."); } finally { setBusy(null); }
  };

  return (
    <div className="space-y-3">
      <LiveBlock title="Completed jobs" hint="Completed and closed jobs for client sites, newest first, with the latest job card." loading={list.loading} error={list.error} empty={rows.length === 0} onReload={list.reload}
        actions={<span className="flex items-center gap-1.5 text-xs"><Switch id="unbilled" checked={unbilledOnly} onCheckedChange={setUnbilledOnly} /><Label htmlFor="unbilled" className="text-xs">Not yet billed</Label></span>}>
        <div className="space-y-2">{rows.map((j) => (
          <div key={j.id} className="rounded-lg border p-2 text-xs">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="font-semibold">{j.reference} · {j.client_name}{j.site_name && <span className="font-normal text-muted-foreground"> · {j.site_name}</span>}</p>
                <p className="text-muted-foreground">{j.job_type} · completed {fmtDate(j.completed_at)}{j.repair_outcome ? ` · ${j.repair_outcome.replace(/_/g, " ")}` : ""}</p>
              </div>
              <div className="flex flex-wrap gap-1">
                {j.invoices.map((i) => <button key={i.id} onClick={() => setOpenId(i.id)}><Pill tone={i.status === "issued" ? "ok" : "muted"}>{i.document_type.replace("_", " ")} {i.number ?? "draft"}</Pill></button>)}
                {canManage && !j.invoices.some((i) => i.document_type === "invoice") && <>
                  <Button size="sm" className="h-7 text-xs" disabled={busy === j.id} onClick={() => void create(j, "invoice")}>Invoice</Button>
                  <Button size="sm" variant="outline" className="h-7 text-xs" disabled={busy === j.id} onClick={() => void create(j, "quote")}>Quote</Button>
                </>}
              </div>
            </div>
            <p className="mt-1">{j.job_card?.work_carried_out ?? j.description}</p>
            {j.job_card && <p className="text-muted-foreground">Job card {j.job_card.reference} (r{j.job_card.revision}) · fault: {j.job_card.fault_identified}</p>}
          </div>))}
        </div>
      </LiveBlock>
      {editing && <DocumentEditor organizationId={organizationId} id={editing.id} type={editing.type} onClose={() => setEditing(null)} onSaved={(d) => { setEditing(null); list.reload(); setOpenId(d.id); }} />}
      {openId && <DocumentDetail organizationId={organizationId} id={openId} permissions={permissions} onClose={() => setOpenId(null)} onEdit={(id, type) => { setOpenId(null); setEditing({ id, type }); }} onOpen={setOpenId} onChanged={list.reload} />}
    </div>
  );
}
