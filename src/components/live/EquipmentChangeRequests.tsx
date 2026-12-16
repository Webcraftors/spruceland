import { toast } from "sonner";
import { useLive, type Row } from "@/lib/live/api";
import { LiveBlock, Pill } from "@/components/live/LiveBlock";
import { Button } from "@/components/ui/button";
import { listEquipmentChangeRequests, reviewEquipmentChangeRequest, resolveEquipmentChangeRequest } from "@/lib/live/org-admin";

/** Equipment change requests raised against a client's equipment: mark under review, then approve
 *  or reject with a recorded reason. Backed by list_equipment_change_requests /
 *  review_equipment_change_request / resolve_equipment_change_request. */
export function EquipmentChangeRequests({ actorOrganizationId, ownerOrganizationId }: { actorOrganizationId: string; ownerOrganizationId: string }) {
  const { data, error, loading, reload } = useLive<Row[]>(() => listEquipmentChangeRequests(actorOrganizationId, ownerOrganizationId), [actorOrganizationId, ownerOrganizationId]);
  const rows = data ?? [];

  const act = (label: string, p: Promise<unknown>) =>
    p.then(() => { toast.success(label); reload(); }).catch((e) => toast.error(e instanceof Error ? e.message : "That didn't save."));

  const review = (r: Row) => {
    const reason = window.prompt("Note for taking this request under review?")?.trim();
    if (!reason) return;
    act("Marked under review.", reviewEquipmentChangeRequest({ actorOrganizationId, requestId: String(r["id"]), reason }));
  };

  const resolve = (r: Row, decision: "approved" | "rejected") => {
    const reason = window.prompt(`Reason for ${decision === "approved" ? "approving" : "rejecting"} this request?`)?.trim();
    if (!reason) return;
    act(`Request ${decision}.`, resolveEquipmentChangeRequest({ actorOrganizationId, requestId: String(r["id"]), decision, reason }));
  };

  return (
    <LiveBlock title="Equipment change requests" hint="Changes requested against this client's equipment register." loading={loading} error={error} empty={!rows.length} onReload={reload}>
      <div className="space-y-2">
        {rows.map((r, i) => {
          const status = String(r["status"] ?? "pending");
          return (
            <div key={String(r["id"] ?? i)} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-background p-3">
              <div className="min-w-0">
                <p className="text-sm font-semibold">{String(r["equipment_name"] ?? r["change_type"] ?? "Change request")}</p>
                <p className="text-[11px] text-muted-foreground">
                  {String(r["requested_by_name"] ?? r["requested_by"] ?? "Requester")}
                  {r["created_at"] ? ` · ${new Date(String(r["created_at"])).toLocaleDateString()}` : ""}
                  {r["reason"] ? ` · ${String(r["reason"])}` : ""}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <Pill tone={status === "approved" ? "ok" : status === "rejected" ? "bad" : status === "under_review" ? "primary" : "warn"}>{status.replaceAll("_", " ")}</Pill>
                {status === "pending" && <Button size="sm" variant="outline" onClick={() => review(r)}>Review</Button>}
                {(status === "pending" || status === "under_review") && (
                  <>
                    <Button size="sm" onClick={() => resolve(r, "approved")}>Approve</Button>
                    <Button size="sm" variant="outline" className="text-destructive" onClick={() => resolve(r, "rejected")}>Reject</Button>
                  </>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </LiveBlock>
  );
}
