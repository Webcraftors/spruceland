import { useDeferredValue, useState } from "react";
import { Link } from "@tanstack/react-router";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { formatDistanceToNow, parseISO } from "date-fns";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Pill } from "@/components/live/LiveBlock";
import { listDesk, STATUS_WORDS, topicTitle, type Status } from "@/lib/support/api";
import { Problem } from "./parts";

const FILTERS: { key: Status | "all"; label: string }[] = [{ key: "open", label: "Needs an answer" }, { key: "answered", label: "Answered" }, { key: "closed", label: "Closed" }, { key: "all", label: "All" }];

/** Every question, whoever has waited longest first. */
export function SupportDesk() {
  const [filter, setFilter] = useState<Status | "all">("open");
  const [typed, setTyped] = useState("");
  const [limit, setLimit] = useState(50);
  const search = useDeferredValue(typed.trim());
  const desk = useQuery({ queryKey: ["support", "staff", "desk", filter, search, limit], queryFn: () => listDesk(filter === "all" ? null : filter, search, limit), refetchInterval: 60_000, placeholderData: keepPreviousData });
  const total = desk.data?.counts[filter] ?? 0, rows = desk.data?.items ?? [];
  return <div className="space-y-3">
    <Input type="search" aria-label="Search questions" placeholder="Name, company, title or reference" value={typed} onChange={(e) => setTyped(e.target.value)} />
    <div className="flex flex-wrap gap-2">{FILTERS.map((f) => <Button key={f.key} size="sm" variant={filter === f.key ? "default" : "outline"} aria-pressed={filter === f.key} onClick={() => { setFilter(f.key); setLimit(50); }}>{f.label}{desk.data && <span className="opacity-70">{desk.data.counts[f.key]}</span>}</Button>)}</div>
    {desk.error ? <Problem error={desk.error} retry={() => void desk.refetch()} />
      : !desk.data ? <p role="status" className="text-sm text-muted-foreground">Loading…</p>
      : !rows.length ? <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">{search ? "No question matches your search." : filter === "open" ? "Nobody is waiting for an answer." : "No questions here."}</p>
      : <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">{rows.map((r) => <li key={r.id}>
          <Link to="/admin/support/$id" params={{ id: r.id }} className="flex items-center gap-3 px-3 py-2.5 hover:bg-muted/60">
            <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">{r.subject}</span>
              <span className="block text-xs text-muted-foreground">{r.name}, {r.organization}</span><span className="block text-xs text-muted-foreground">{topicTitle(r.topic)}, {formatDistanceToNow(parseISO(r.last_message_at), { addSuffix: true })}</span></span>
            <Pill tone={STATUS_WORDS[r.status].tone}><span className="normal-case">{STATUS_WORDS[r.status].support}</span></Pill></Link></li>)}</ul>}
    {rows.length > 0 && rows.length < total && limit < 200 && <Button variant="outline" size="sm" onClick={() => setLimit(limit + 50)}>Show more</Button>}
  </div>;
}
