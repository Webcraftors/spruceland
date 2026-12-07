import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { ChevronRight } from "lucide-react";
import { pageMeta } from "@/lib/meta";
import { call, useLive, type Row } from "@/lib/live/api";
import { LiveBlock, Pill } from "@/components/live/LiveBlock";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_app/client-tickets/")({
  head: () => pageMeta("Client breakdowns — Spruceland IQ", "Live client breakdown reports, assignments and repair records."),
  component: AdminTickets,
});

const FILTERS = ["active", "reported", "in_progress", "awaiting_sign_off", "closed", "cancelled", "all"] as const;

function AdminTickets() {
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>("active");
  const { data, error, loading, reload } = useLive<Row[]>(() => call("list_breakdowns", { p_organization_id: null, p_status: null, p_limit: 200, p_offset: 0 }), []);
  const all = data ?? [];
  const rows = all.filter(b => filter === "all" || (filter === "active" ? !["closed", "cancelled"].includes(String(b["status"])) : b["status"] === filter));

  return <div className="space-y-4">
    <div><h1 className="text-xl font-bold">Client breakdowns</h1><p className="text-sm text-muted-foreground">Live reports from authorized client stores. Open one for attachments, job progress and signed repair cards.</p></div>
    <div className="flex gap-2 overflow-x-auto pb-1">{FILTERS.map(f => <button key={f} onClick={() => setFilter(f)} className={cn("shrink-0 rounded-full border px-3 h-8 text-xs font-medium capitalize", filter === f ? "bg-primary text-primary-foreground border-primary" : "bg-card border-border text-muted-foreground")}>{f.replaceAll("_", " ")}</button>)}</div>
    <LiveBlock title="Reported breakdowns" hint={`${rows.length} shown · backend permissions applied`} loading={loading} error={error} empty={!rows.length} onReload={reload}>
      <ul className="grid gap-2.5 md:grid-cols-2 xl:grid-cols-3">{rows.map(b => <li key={String(b["id"])}><Link to="/client-tickets/$id" params={{ id: String(b["id"]) }} className="block h-full rounded-xl border border-border bg-background p-3.5 hover:border-primary/50">
        <div className="flex items-center justify-between gap-2"><span className="font-mono text-[11px] text-muted-foreground">{b["reference"] ?? String(b["id"]).slice(0, 8)}</span><Pill tone={b["status"] === "closed" ? "ok" : b["priority"] === "critical" ? "bad" : "primary"}>{String(b["status"]).replaceAll("_", " ")}</Pill></div>
        <div className="mt-2 font-semibold text-sm">{b["fault_category"] ?? "Breakdown"}</div>
        <p className="mt-1 text-xs text-muted-foreground line-clamp-2">{b["fault_description"]}</p>
        <div className="mt-2 text-[11px] text-muted-foreground">{b["client_name"] ?? "Client"} · {b["location_name"] ?? "Unassigned site"}</div>
        <div className="mt-1 text-[11px] text-muted-foreground">{b["equipment_name"] ?? "Equipment not linked"} · {b["reported_at"] ? new Date(String(b["reported_at"])).toLocaleString() : ""}</div>
        <div className="mt-2 flex items-center justify-between gap-2 text-xs"><span>{b["latest_job"]?.["reference"] ?? "Awaiting job"}</span><ChevronRight className="h-4 w-4 text-primary" /></div>
      </Link></li>)}</ul>
    </LiveBlock>
  </div>;
}
