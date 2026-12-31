import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { call, useMyOrganizationId, type Row } from "@/lib/live/api";
import { isMissingFunction } from "@/lib/live/org-admin";
import { SetupNotice } from "@/components/finance/FinanceSettings";

interface Settings extends Row {
  enabled: boolean;
  client_assistant_enabled: boolean;
  model: string;
  effort: "low" | "medium" | "high";
  monthly_cost_limit_usd: number;
  user_minute_limit: number;
  user_day_limit: number;
  extra_instructions: string | null;
  month_cost_usd?: number;
  messages_this_month?: number;
  models?: { model: string; label: string; input_usd: number; output_usd: number }[];
  signing_key_set?: boolean;
}

/** Owner / Super Admin controls for the AI assistant (migrations 0016 and 0021). Hidden for anyone the
 *  database refuses, so it never shows to staff who cannot change it. */
export function AssistantSettings({ organizationId: given }: { organizationId?: string }) {
  const { organizationId: own } = useMyOrganizationId();
  const organizationId = given ?? own;
  const [state, setState] = useState<"loading" | "missing" | "denied" | "ready" | "error">("loading");
  const [s, setS] = useState<Settings | null>(null);
  const [saving, setSaving] = useState(false);

  const load = (org: string) =>
    call<Settings>("get_assistant_settings", { p_organization_id: org })
      .then((r) => { setS(r); setState("ready"); })
      .catch((e) => setState(isMissingFunction(e) ? "missing" : /denied|42501/i.test(String((e as Error)?.message)) ? "denied" : "error"));

  useEffect(() => { if (organizationId) load(organizationId); }, [organizationId]);

  if (!organizationId || state === "loading" || state === "denied") return null;
  if (state === "missing") return (
    <Card className="bg-card border-border"><CardHeader><CardTitle>AI assistant</CardTitle></CardHeader>
      <CardContent><SetupNotice migration="0016_assistant.sql and 0021_assistant_safeguards.sql" what="The AI assistant" /></CardContent></Card>
  );
  if (state === "error" || !s) return null;

  const set = (patch: Partial<Settings>) => setS({ ...s, ...patch });
  const save = async () => {
    const reason = window.prompt("Reason for changing the assistant settings?")?.trim();
    if (!reason) return;
    setSaving(true);
    try {
      await call("save_assistant_settings", {
        p_organization_id: organizationId,
        p_reason: reason,
        p_settings: {
          enabled: s.enabled, client_assistant_enabled: s.client_assistant_enabled,
          model: s.model, effort: s.effort, user_minute_limit: Number(s.user_minute_limit), user_day_limit: Number(s.user_day_limit), monthly_cost_limit_usd: Number(s.monthly_cost_limit_usd),
          extra_instructions: s.extra_instructions ?? "",
        },
      });
      toast.success("Assistant settings saved");
      await load(organizationId);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "That didn't save.");
    } finally { setSaving(false); }
  };

  return (
    <Card className="bg-card border-border">
      <CardHeader><CardTitle>AI assistant</CardTitle></CardHeader>
      <CardContent className="space-y-4 text-sm">
        <p className="text-xs text-muted-foreground">
          This month: ${Number(s.month_cost_usd ?? 0).toFixed(2)} of ${Number(s.monthly_cost_limit_usd).toFixed(2)} spent on {(s.messages_this_month ?? 0).toLocaleString()} messages.
          The assistant can look things up but cannot change anything yet.
        </p>
        <Toggle label="Assistant on" desc="Show the assistant to staff in this organization." checked={s.enabled} onChange={(v) => set({ enabled: v })} />
        <Toggle label="Client portal assistant (read-only)" desc="Clients can ask about their own tickets, quotes, invoices and how to use the portal." checked={s.client_assistant_enabled} onChange={(v) => set({ client_assistant_enabled: v })} />
        {s.signing_key_set === false && <p role="alert" className="rounded-md bg-destructive/10 p-2 text-xs text-destructive">The assistant's signing key has not been set in the database, so it can't answer yet. Setup steps: docs/backend-implementation/11-assistant.md.</p>}
        <div className="grid gap-3 sm:grid-cols-2">
          <div><Label htmlFor="assistant-model">Model</Label>
            <select id="assistant-model" className="mt-1 h-9 w-full rounded-md border border-input bg-background px-2" value={s.model} onChange={(e) => set({ model: e.target.value })}>
              {!s.models?.some((m) => m.model === s.model) && <option value={s.model}>{s.model}</option>}
              {s.models?.map((m) => <option key={m.model} value={m.model}>{m.label} (${m.input_usd} in / ${m.output_usd} out per million tokens)</option>)}
            </select>
          </div>
          <div><Label>Effort</Label>
            <select className="mt-1 h-9 w-full rounded-md border border-input bg-background px-2" value={s.effort} onChange={(e) => set({ effort: e.target.value as Settings["effort"] })}>
              <option value="low">Low (fastest)</option><option value="medium">Medium</option><option value="high">High (most thorough)</option>
            </select>
          </div>
          <LimitField id="assistant-budget" label="Monthly budget (US$)" min={1} value={s.monthly_cost_limit_usd} onChange={(v) => set({ monthly_cost_limit_usd: v })} />
          <LimitField id="assistant-minute" label="Messages per person per minute" min={1} max={60} value={s.user_minute_limit} onChange={(v) => set({ user_minute_limit: v })} />
          <LimitField id="assistant-day" label="Messages per person in 24 hours" min={1} max={2000} value={s.user_day_limit} onChange={(v) => set({ user_day_limit: v })} />
        </div>
        <div><Label>Extra instructions for the assistant</Label>
          <Textarea className="mt-1" rows={3} value={s.extra_instructions ?? ""} placeholder="e.g. Always quote in ZMW unless the client asks otherwise." onChange={(e) => set({ extra_instructions: e.target.value })} />
          <p className="mt-1 text-xs text-muted-foreground">Client conversations follow these too, so don't put anything confidential here.</p>
        </div>
        <Button onClick={save} disabled={saving}>{saving ? "Saving…" : "Save assistant settings"}</Button>
        <ToolLog organizationId={organizationId} />
      </CardContent>
    </Card>
  );
}

function LimitField({ id, label, value, min, max, onChange }: { id: string; label: string; value: number; min: number; max?: number; onChange: (v: number) => void }) {
  return <div><Label htmlFor={id}>{label}</Label><Input id={id} className="mt-1" type="number" min={min} max={max} value={value} onChange={(e) => onChange(Number(e.target.value))} /></div>;
}

interface LogRow { id: number; created_at: string; person: string | null; organization: string; tool: string; arguments: Record<string, unknown>; outcome: string; error: string | null }

/** Who asked the assistant to look up what, newest first (list_assistant_tool_log). */
function ToolLog({ organizationId }: { organizationId: string }) {
  const [rows, setRows] = useState<LogRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = () => call<LogRow[]>("list_assistant_tool_log", { p_organization_id: organizationId, p_limit: 50 }).then((r) => { setRows(r); setError(null); }).catch((e) => setError(e instanceof Error ? e.message : "The log could not be loaded."));
  return (
    <div className="border-t pt-3">
      <Button variant="outline" size="sm" onClick={() => void load()}>{rows ? "Refresh activity log" : "Show activity log"}</Button>
      {error && <p role="alert" className="mt-2 text-xs text-destructive">{error}</p>}
      {rows && (rows.length === 0 ? <p className="mt-2 text-xs text-muted-foreground">Nothing logged yet.</p> :
        <ul className="mt-2 max-h-72 divide-y overflow-y-auto text-xs">
          {rows.map((r) => (
            <li key={r.id} className="py-1.5">
              <div className="flex flex-wrap justify-between gap-x-3"><span className="font-medium">{r.person ?? "Unknown"} · {r.organization}</span><span className="text-muted-foreground">{new Date(r.created_at).toLocaleString()}</span></div>
              <div className="break-words text-muted-foreground">{r.tool.replaceAll("_", " ")} ({r.outcome}){Object.keys(r.arguments).length > 0 && `: ${JSON.stringify(r.arguments)}`}{r.error && `. ${r.error}`}</div>
            </li>))}
        </ul>)}
    </div>
  );
}

function Toggle({ label, desc, checked, onChange }: { label: string; desc: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div><div className="font-medium">{label}</div><div className="text-xs text-muted-foreground">{desc}</div></div>
      <Switch checked={checked} onCheckedChange={onChange} />
    </div>
  );
}
