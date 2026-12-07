import { Link } from "@tanstack/react-router";
import { AlertTriangle, Briefcase, CheckCircle2, Clock, Inbox, Users } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { call, useLive, type Row } from "@/lib/live/api";
import { LiveBlock, Pill } from "@/components/live/LiveBlock";

export function LiveDashboard() {
  const { data: jobs, error, loading, reload } = useLive<Row[]>(() => call("list_jobs", { p_view: "all", p_limit: 200, p_offset: 0 }), []);
  const { data: summary } = useLive<Row>(() => call("job_dashboard_summary").catch(() => null), []);
  const rows = jobs ?? [];
  const active = rows.filter(j => !["closed", "cancelled"].includes(String(j["status"])));
  const overdue = rows.filter(j => j["is_overdue"] || (j["scheduled_for"] && new Date(String(j["scheduled_for"])) < new Date() && !["closed", "cancelled"].includes(String(j["status"]))));
  const incoming = Number(summary?.["incoming_breakdowns"] ?? rows.filter(j => j["status"] === "open").length);
  const completed = rows.filter(j => j["status"] === "closed").length;
  const byClient = (summary?.["by_client"] as Row[] | undefined) ?? [];
  const workload = (summary?.["technician_workload"] as Row[] | undefined) ?? [];

  return <div className="space-y-4">
    <section className="grid grid-cols-2 gap-2.5 md:grid-cols-4">
      <Kpi icon={Briefcase} label="Active jobs" value={active.length} />
      <Kpi icon={Inbox} label="Incoming" value={incoming} />
      <Kpi icon={AlertTriangle} label="Overdue" value={Number(summary?.["overdue"] ?? overdue.length)} danger={overdue.length > 0} />
      <Kpi icon={CheckCircle2} label="Closed in this view" value={completed} />
    </section>
    <LiveBlock title="Live operations" hint="Authorized jobs from the backend; totals reflect your role and locations." loading={loading} error={error} empty={!rows.length} onReload={reload}>
      <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">{active.slice(0, 12).map(j => <Link key={String(j["id"])} to={j["breakdown_id"] ? "/client-tickets/$id" : "/jobs/$id"} params={{ id: String(j["breakdown_id"] ?? j["id"]) }} className="rounded-lg border border-border bg-background p-3 hover:border-primary/50">
        <div className="flex items-center justify-between gap-2"><span className="text-xs font-bold">{j["reference"]}</span><Pill tone={j["is_overdue"] ? "bad" : "primary"}>{String(j["status"]).replaceAll("_", " ")}</Pill></div>
        <p className="mt-1.5 text-xs font-semibold">{j["client_name"] ?? "Client"} · {j["location_name"] ?? "Unassigned site"}</p>
        <p className="mt-1 line-clamp-2 text-[11px] text-muted-foreground">{j["description"]}</p>
        <p className="mt-2 text-[11px] text-muted-foreground">{j["technician_name"] ?? "Unassigned"}{j["scheduled_for"] ? ` · ${new Date(String(j["scheduled_for"])).toLocaleDateString()}` : ""}</p>
      </Link>)}</div>
    </LiveBlock>
    {(byClient.length > 0 || workload.length > 0) && <div className="grid gap-3 lg:grid-cols-2">
      <Card><CardContent className="p-3"><h2 className="flex items-center gap-2 text-sm font-bold"><Briefcase className="h-4 w-4 text-primary" />Open jobs by client</h2><div className="mt-2 space-y-2">{byClient.map(c => <div key={String(c["organization_id"])} className="flex justify-between gap-3 text-xs"><span>{c["name"]}</span><strong>{c["open"]}</strong></div>)}</div></CardContent></Card>
      <Card><CardContent className="p-3"><h2 className="flex items-center gap-2 text-sm font-bold"><Users className="h-4 w-4 text-primary" />Technician workload</h2><div className="mt-2 space-y-2">{workload.map(t => <div key={String(t["technician_id"])} className="flex items-center justify-between gap-3 text-xs"><span>{t["name"] ?? "Technician"} <span className="text-muted-foreground capitalize">· {t["availability"]}</span></span><strong>{t["active"]} active</strong></div>)}</div></CardContent></Card>
    </div>}
    <div className="flex flex-wrap gap-2"><Link to="/client-tickets" className="inline-flex items-center gap-2 rounded-md border border-border px-3 py-2 text-xs font-semibold"><Clock className="h-4 w-4" />Review client reports</Link><Link to="/jobs" className="inline-flex items-center gap-2 rounded-md bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground"><Briefcase className="h-4 w-4" />Manage live jobs</Link></div>
  </div>;
}

function Kpi({ icon: Icon, label, value, danger = false }: { icon: typeof Briefcase; label: string; value: number; danger?: boolean }) {
  return <Card><CardContent className="flex items-center gap-2 p-3"><div className={`grid h-9 w-9 place-items-center rounded-md ${danger ? "bg-destructive/15 text-destructive" : "bg-primary/15 text-primary"}`}><Icon className="h-4 w-4" /></div><div><p className="text-[10px] uppercase tracking-wider text-muted-foreground">{label}</p><p className="text-xl font-extrabold">{value}</p></div></CardContent></Card>;
}
