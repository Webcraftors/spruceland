import { pageMeta } from "@/lib/meta";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft, FileText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { call, useLive, type Row } from "@/lib/live/api";
import { LiveBlock, Pill } from "@/components/live/LiveBlock";
import { RepairCardContent } from "@/components/live/RepairRecord";
import type { RepairCard } from "@/lib/repair-records";
import { useAssistantRecord } from "@/lib/assistant/page-record";

export const Route = createFileRoute("/_app/jobs/$id")({
  head: ({ params }) => pageMeta(`Job ${params.id} — Spruceland IQ`, "Live job details, technician activity and repair cards."),
  component: JobDetail,
});

function JobDetail() {
  const { id } = Route.useParams();
  const { data: job, error, loading, reload } = useLive<Row>(() => call("get_job", { p_job_id: id }), [id]);
  useAssistantRecord(job ? { type: "job", id, label: `${job["reference"]} ${job["client_name"] ?? ""}` } : null);
  const cards = (job?.["job_cards"] as RepairCard[] | undefined) ?? [];
  const events = (job?.["events"] as Row[] | undefined) ?? [];
  return <div className="mx-auto max-w-4xl space-y-4">
    <Link to="/jobs" className="inline-flex items-center gap-1.5 text-xs text-muted-foreground"><ArrowLeft className="h-3.5 w-3.5" />Back to jobs</Link>
    <LiveBlock title={job ? `${job["reference"]} · ${job["client_name"] ?? "Job"}` : "Job details"} loading={loading} error={error} empty={!job} onReload={reload}>
      {job && <div className="space-y-5">
        <header className="space-y-2"><div className="flex flex-wrap gap-2"><Pill tone="primary">{String(job["status"]).replaceAll("_", " ")}</Pill>{job["priority"] && <Pill tone={job["priority"] === "critical" ? "bad" : "muted"}>{job["priority"]}</Pill>}</div><p className="text-sm whitespace-pre-wrap">{job["description"]}</p></header>
        <dl className="grid gap-3 text-xs sm:grid-cols-2">{[["Client", job["client_name"]], ["Site", job["location_name"]], ["Equipment", job["equipment_name"]], ["Technician", job["technician_name"] ?? "Unassigned"], ["Scheduled", job["scheduled_for"] ? new Date(String(job["scheduled_for"])).toLocaleString() : null], ["Breakdown", job["breakdown_reference"]]].filter(([,v]) => v).map(([k,v]) => <div key={String(k)}><dt className="text-muted-foreground">{k}</dt><dd className="mt-0.5 font-semibold">{v}</dd></div>)}</dl>
        {job["breakdown_id"] && <Button asChild variant="outline" size="sm"><Link to="/client-tickets/$id" params={{ id: String(job["breakdown_id"]) }}>Open original breakdown</Link></Button>}
        {cards.map(card => <section key={card.id} className="space-y-3 border-t border-border pt-4"><RepairCardContent card={card} /><Button asChild variant="outline" size="sm"><Link to="/jobcard/$id" params={{ id: card.id }} search={{ portal: "staff" }}><FileText className="mr-2 h-4 w-4" />Printable job card</Link></Button></section>)}
        <section><h2 className="text-sm font-bold">Job history</h2>{events.length ? <ol className="mt-2 space-y-2">{events.map((event, i) => <li key={`${event["created_at"]}-${i}`} className="border-l-2 border-primary/30 pl-3 text-xs"><p className="font-semibold capitalize">{String(event["action"]).replaceAll("_", " ")}</p><p className="text-muted-foreground">{event["created_at"] ? new Date(String(event["created_at"])).toLocaleString() : ""}{event["reason"] ? ` · ${event["reason"]}` : ""}</p></li>)}</ol> : <p className="mt-2 text-xs text-muted-foreground">No recorded events.</p>}</section>
      </div>}
    </LiveBlock>
  </div>;
}
