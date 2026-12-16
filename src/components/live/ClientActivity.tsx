import { Link } from "@tanstack/react-router";
import { useLive, type Row } from "@/lib/live/api";
import { LiveBlock, Pill } from "@/components/live/LiveBlock";
import { listBreakdownsForOrganization, listJobsForOrganization } from "@/lib/live/org-admin";

/** Breakdown reports and the jobs they generated, for one client organization. */
export function ClientActivity({ clientOrganizationId }: { clientOrganizationId: string }) {
  const { data: breakdowns, error: bError, loading: bLoading, reload: reloadB } = useLive<Row[]>(() => listBreakdownsForOrganization(clientOrganizationId), [clientOrganizationId]);
  const { data: jobs, error: jError, loading: jLoading, reload: reloadJ } = useLive<Row[]>(() => listJobsForOrganization(clientOrganizationId), [clientOrganizationId]);

  return (
    <div className="space-y-3">
      <LiveBlock title="Breakdown reports" hint="Reported by this client's own staff." loading={bLoading} error={bError} empty={!breakdowns?.length} onReload={reloadB}>
        <div className="space-y-2">
          {breakdowns?.map((b, i) => (
            <Link key={String(b["id"] ?? i)} to="/client-tickets/$id" params={{ id: String(b["id"]) }} className="flex items-center justify-between gap-2 rounded-lg border border-border bg-background p-2.5 text-xs hover:border-primary/50">
              <span className="truncate">{b["description"] as string ?? b["reference"] as string ?? "Breakdown"}</span>
              <Pill tone={b["status"] === "resolved" ? "ok" : "warn"}>{String(b["status"] ?? "open").replaceAll("_", " ")}</Pill>
            </Link>
          ))}
        </div>
      </LiveBlock>

      <LiveBlock title="Jobs" hint="Service jobs for this client, across all statuses." loading={jLoading} error={jError} empty={!jobs?.length} onReload={reloadJ}>
        <div className="space-y-2">
          {jobs?.map((j, i) => (
            <Link key={String(j["id"] ?? i)} to="/jobs/$id" params={{ id: String(j["id"]) }} className="flex items-center justify-between gap-2 rounded-lg border border-border bg-background p-2.5 text-xs hover:border-primary/50">
              <span className="truncate">{j["reference"] as string ?? "Job"} · {j["location_name"] as string ?? "Unassigned site"}</span>
              <Pill tone={j["is_overdue"] ? "bad" : "primary"}>{String(j["status"] ?? "open").replaceAll("_", " ")}</Pill>
            </Link>
          ))}
        </div>
      </LiveBlock>
    </div>
  );
}
