import { useMemo, useState } from "react";
import { format, parseISO } from "date-fns";
import { useLive } from "@/lib/live/api";
import { LiveBlock, Pill } from "@/components/live/LiveBlock";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { listAuditLogs, isMissingFunction, type AuditEntry } from "@/lib/live/org-admin";

/** Server-side audit trail: who did what, to which record, with before/after values.
 *  Reads `list_audit_logs` (migration 0010). Until that migration is applied the call fails with a
 *  "function not found" error, which is shown as a clear setup notice rather than a crash. */
export function AuditTrail({ organizationId = null, title = "Audit trail" }: { organizationId?: string | null; title?: string }) {
  const [q, setQ] = useState("");
  const [entityType, setEntityType] = useState("");
  const { data, error, loading, reload } = useLive<AuditEntry[]>(() => listAuditLogs({ organizationId, entityType: entityType || null }), [organizationId, entityType]);
  const [viewing, setViewing] = useState<AuditEntry | null>(null);
  const rows = data ?? [];

  const entityTypes = useMemo(() => Array.from(new Set(rows.map((r) => r.entity_type).filter(Boolean))).sort(), [rows]);
  const filtered = rows.filter((r) => {
    const haystack = `${r.action} ${r.entity_type} ${r.actor_name ?? ""} ${r.organization_name ?? ""}`.toLowerCase();
    return haystack.includes(q.toLowerCase());
  });

  if (error && isMissingFunction(error)) {
    return (
      <div className="rounded-xl border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
        <p className="font-semibold text-foreground">Audit reading isn't installed in the database yet</p>
        <p className="mx-auto mt-1 max-w-md">
          Every action is already being recorded, but nothing can read it back until migration
          <code className="mx-1 rounded bg-muted px-1">0010_audit_and_department_reads.sql</code>
          is applied. Apply it once the database is resumed, then regenerate the Supabase types.
        </p>
      </div>
    );
  }

  return (
    <>
      <LiveBlock
        title={title}
        hint="Server-recorded history. Entries are append-only and cannot be edited from any portal."
        loading={loading} error={error} empty={!filtered.length} onReload={reload}
        actions={
          <div className="flex gap-1.5">
            <select className="h-8 rounded-md border bg-background px-2 text-xs" value={entityType} onChange={(e) => setEntityType(e.target.value)}>
              <option value="">All record types</option>
              {entityTypes.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
            <Input className="h-8 w-40 text-xs" placeholder="Search…" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
        }
      >
        <div className="space-y-1.5">
          {filtered.map((r) => (
            <button key={r.id} onClick={() => setViewing(r)} className="flex w-full flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-background p-2.5 text-left text-xs hover:border-primary/50">
              <div className="min-w-0">
                <p className="font-semibold">{r.action.replaceAll("_", " ").replaceAll(".", " · ")}</p>
                <p className="text-[11px] text-muted-foreground">
                  {r.actor_name ?? "System"}{r.organization_name ? ` · ${r.organization_name}` : ""} · {r.entity_type}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {(r.old_values != null || r.new_values != null) && <Pill tone="primary">before/after</Pill>}
                <span className="text-[11px] text-muted-foreground">{r.created_at ? format(parseISO(r.created_at), "dd MMM HH:mm") : ""}</span>
              </div>
            </button>
          ))}
        </div>
      </LiveBlock>

      {viewing && (
        <Dialog open onOpenChange={(o) => !o && setViewing(null)}>
          <DialogContent className="max-w-xl">
            <DialogHeader><DialogTitle className="text-sm">{viewing.action}</DialogTitle></DialogHeader>
            <div className="space-y-2 text-xs">
              <p className="text-muted-foreground">
                {viewing.actor_name ?? "System"} · {viewing.entity_type}{viewing.entity_id ? ` · ${viewing.entity_id}` : ""}
                {viewing.created_at ? ` · ${format(parseISO(viewing.created_at), "dd MMM yyyy HH:mm:ss")}` : ""}
                {viewing.ip_address ? ` · ${viewing.ip_address}` : ""}
              </p>
              {viewing.old_values != null && <Values label="Before" value={viewing.old_values} />}
              {viewing.new_values != null && <Values label="After" value={viewing.new_values} />}
              {viewing.metadata != null && <Values label="Context" value={viewing.metadata} />}
            </div>
            <Button size="sm" variant="outline" onClick={() => setViewing(null)}>Close</Button>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}

function Values({ label, value }: { label: string; value: unknown }) {
  return (
    <div>
      <p className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">{label}</p>
      <pre className="mt-1 max-h-48 overflow-auto rounded-md bg-muted p-2 text-[11px]">{JSON.stringify(value, null, 2)}</pre>
    </div>
  );
}
