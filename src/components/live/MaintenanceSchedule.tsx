import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CalendarDays, Filter } from "lucide-react";
import { format, parseISO, isValid } from "date-fns";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { LiveBlock, Pill } from "@/components/live/LiveBlock";
import { readCalendar, calendarText, filterCalendar, occurrenceIdOf, type CalendarRpc, type OccurrenceJob } from "@/lib/maintenance-calendar";

const statuses = ["upcoming", "due_soon", "due_today", "overdue", "paused", "equipment_unavailable", "completed", "skipped", "cancelled"];
const label = (value: string) => value.replaceAll("_", " ");
const date = (value: string) => { const parsed = parseISO(value); return isValid(parsed) ? format(parsed, "d MMM yyyy") : "—"; };
const tone = (value: string): "ok" | "bad" | "warn" | "muted" => value === "completed" ? "ok" : value === "overdue" ? "bad" : ["due_soon", "due_today", "paused", "equipment_unavailable"].includes(value) ? "warn" : "muted";

export function MaintenanceSchedule({ rpc, actorId, ownerId, audience, userId, locationId, jobs, onCreateJob }: {
  rpc: CalendarRpc; actorId: string; ownerId: string; audience: "staff" | "client"; userId: string; locationId?: string;
  jobs?: Map<string, OccurrenceJob>; onCreateJob?: (row: Record<string, unknown>) => void;
}) {
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [month, setMonth] = useState("");
  const query = useQuery({
    queryKey: ["maintenance-calendar", audience, userId, actorId, ownerId, locationId ?? "all"],
    queryFn: () => readCalendar(rpc, actorId, ownerId, locationId),
    enabled: Boolean(actorId && ownerId && userId),
  });
  const rows = filterCalendar(query.data ?? [], search, status, month);
  return <LiveBlock title="Maintenance calendar" loading={query.isPending} error={query.error instanceof Error ? query.error.message : null}
    empty={!query.data?.length} onReload={() => { void query.refetch(); }}>
    <div className="flex flex-wrap items-end gap-2">
      <Input aria-label="Search maintenance" placeholder="Search equipment or service" className="h-9 min-w-0 flex-1 basis-40 text-xs" value={search} onChange={e => setSearch(e.target.value)} />
      <label className="min-w-0 text-[11px] text-muted-foreground">Month<Input aria-label="Maintenance month" type="month" className="h-9 w-40 max-w-full text-xs" value={month} onChange={e => setMonth(e.target.value)} /></label>
      <DropdownMenu><DropdownMenuTrigger asChild><Button variant="outline" size="sm" className="h-9 text-xs"><Filter className="h-3.5 w-3.5" />{status ? label(status) : "All statuses"}</Button></DropdownMenuTrigger>
        <DropdownMenuContent><DropdownMenuItem onClick={() => setStatus("")}>All statuses</DropdownMenuItem>{statuses.map(s => <DropdownMenuItem key={s} onClick={() => setStatus(s)} className="capitalize">{label(s)}</DropdownMenuItem>)}</DropdownMenuContent>
      </DropdownMenu>
      {(search || status || month) && <Button variant="ghost" size="sm" onClick={() => { setSearch(""); setStatus(""); setMonth(""); }}>Clear</Button>}
    </div>
    {!rows.length && <p className="py-3 text-xs text-muted-foreground">No maintenance matches these filters.</p>}
    <ul className="divide-y">{rows.map((row, index) => {
      const dueStatus = calendarText(row, "due_status");
      const windowStart = calendarText(row, "window_start_on");
      const windowEnd = calendarText(row, "window_end_on");
      const scheduledMonth = calendarText(row, "scheduled_month");
      return <li key={calendarText(row, "id") || String(index)} className="grid gap-2 py-3 sm:grid-cols-[minmax(0,1fr)_auto]">
        <div className="min-w-0 space-y-1">
          <p className="break-words text-sm font-semibold">{calendarText(row, "equipment_name") || "Equipment"}</p>
          <p className="break-words text-xs text-muted-foreground">{calendarText(row, "plan_name")} · {calendarText(row, "maintenance_type_name")}</p>
          {scheduledMonth && <p className="flex items-center gap-1 text-xs text-muted-foreground"><CalendarDays className="h-3.5 w-3.5 shrink-0" />{format(parseISO(scheduledMonth), "MMMM yyyy")}</p>}
          {(windowStart || windowEnd) && <p className="text-[11px] text-muted-foreground">Service window: {date(windowStart)} – {date(windowEnd)}</p>}
          {calendarText(row, "cancellation_reason") && <p className="break-words text-xs text-muted-foreground">{calendarText(row, "cancellation_reason")}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2 sm:flex-col sm:items-end"><span className="text-xs font-medium">Due {date(calendarText(row, "due_on"))}</span><Pill tone={tone(dueStatus)}>{label(dueStatus)}</Pill>
          {(() => {
            const job = jobs?.get(occurrenceIdOf(row));
            if (job) return <a href={`/jobs/${job.id}`} className="text-[11px] text-primary underline">Job {job.reference} · {label(job.status)}{job.technician_name ? ` · ${job.technician_name}` : ""}</a>;
            if (onCreateJob && calendarText(row, "equipment_id") && !["completed", "skipped", "cancelled"].includes(dueStatus))
              return <Button size="sm" variant="outline" className="h-7 text-[11px]" onClick={() => onCreateJob(row)}>Create service job</Button>;
            return null;
          })()}
        </div>
      </li>;
    })}</ul>
  </LiveBlock>;
}
