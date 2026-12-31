import { useState } from "react";
import { toast } from "sonner";
import { useLive } from "@/lib/live/api";
import { LiveBlock } from "@/components/live/LiveBlock";
import { FormDialog } from "@/components/live/FormDialog";
import { Button } from "@/components/ui/button";
import { isMissingFunction, listUsageLimits, setUsageLimit, type UsageLimit } from "@/lib/live/org-admin";

const PERIODS: Record<number, string> = { 60: "a minute", 3600: "an hour", 86400: "a day", 604800: "a week" };
const period = (s: number) => PERIODS[s] ?? `every ${Math.round(s / 60)} minutes`;

/** How often one person may do things that could flood the system. Platform admins only; hidden from everyone else. */
export function UsageLimits() {
  const { data, error, loading, reload } = useLive<UsageLimit[] | "denied" | "setup">(() => listUsageLimits().catch((e) => {
    if (isMissingFunction(e)) return "setup" as const;
    if (/limits access denied/i.test(e instanceof Error ? e.message : "")) return "denied" as const;
    throw e;
  }), []);
  const [target, setTarget] = useState<UsageLimit | null>(null);
  if (data === "denied") return null;
  if (data === "setup") return <p className="rounded-lg border border-border p-3 text-xs text-muted-foreground">Use limits are ready and start with the next database update.</p>;
  const rows = data ?? [];
  return (
    <>
      <LiveBlock title="Use limits" hint="The most one person can do in a period. Every change is kept in the audit trail." loading={loading} error={error} empty={!rows.length} onReload={reload}>
        <div className="space-y-2">
          {rows.map((l) => (
            <div key={l.action} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-3">
              <div><p className="text-sm font-semibold">{l.label}</p><p className="text-xs text-muted-foreground">{l.max_uses} {period(l.window_seconds)}{l.staff_max_uses !== l.max_uses ? ` · Spruceland staff ${l.staff_max_uses}` : ""}</p></div>
              <Button size="sm" variant="outline" onClick={() => setTarget(l)}>Change</Button>
            </div>
          ))}
        </div>
      </LiveBlock>
      {target && (
        <FormDialog
          open
          title={target.label}
          fields={[
            { name: "max", label: `Most per person ${period(target.window_seconds)}`, type: "number", required: true, initial: String(target.max_uses) },
            { name: "staff", label: "Most for Spruceland staff", type: "number", required: true, initial: String(target.staff_max_uses) },
            { name: "reason", label: "Reason for the change", required: true },
          ]}
          onClose={() => setTarget(null)}
          onSubmit={async (v) => {
            try {
              await setUsageLimit({ action: target.action, maxUses: Number(v["max"]), staffMaxUses: Number(v["staff"]), windowSeconds: target.window_seconds, reason: v["reason"] ?? "" });
              toast.success("Limit updated."); reload();
            } catch (e) { toast.error(e instanceof Error ? e.message : "That didn't save."); }
          }}
        />
      )}
    </>
  );
}
