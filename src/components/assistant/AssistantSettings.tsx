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
  writes_enabled: boolean;
  client_assistant_enabled: boolean;
  model: string;
  effort: "low" | "medium" | "high";
  monthly_token_limit: number;
  extra_instructions: string | null;
  month_usage?: number;
  conversations_this_month?: number;
  actions_this_month?: Record<string, number> | null;
}

/** Owner / Super Admin controls for the AI assistant (migration 0016). Hidden for anyone the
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
      <CardContent><SetupNotice migration="0016_assistant.sql" what="The AI assistant" /></CardContent></Card>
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
          enabled: s.enabled, writes_enabled: s.writes_enabled, client_assistant_enabled: s.client_assistant_enabled,
          model: s.model, effort: s.effort, monthly_token_limit: Number(s.monthly_token_limit) || 0,
          extra_instructions: s.extra_instructions ?? "",
        },
      });
      toast.success("Assistant settings saved");
      await load(organizationId);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "That didn't save.");
    } finally { setSaving(false); }
  };

  const actions = Object.entries(s.actions_this_month ?? {}).map(([k, v]) => `${v} ${k}`).join(", ") || "none";
  return (
    <Card className="bg-card border-border">
      <CardHeader><CardTitle>AI assistant</CardTitle></CardHeader>
      <CardContent className="space-y-4 text-sm">
        <p className="text-xs text-muted-foreground">
          This month: {(s.month_usage ?? 0).toLocaleString()} of {Number(s.monthly_token_limit).toLocaleString()} tokens,
          {" "}{s.conversations_this_month ?? 0} conversations, proposed changes: {actions}. The server also needs the
          {" "}<code className="rounded bg-muted px-1">ANTHROPIC_API_KEY</code> secret before it can answer.
        </p>
        <Toggle label="Assistant on" desc="Show the assistant to staff in this organization." checked={s.enabled} onChange={(v) => set({ enabled: v })} />
        <Toggle label="Allow changes (always asks first)" desc="The assistant can propose changes. Nothing happens until the person confirms the card." checked={s.writes_enabled} onChange={(v) => set({ writes_enabled: v })} />
        <Toggle label="Client portal assistant (read-only)" desc="Clients can ask about their own tickets, quotes, invoices and how to use the portal." checked={s.client_assistant_enabled} onChange={(v) => set({ client_assistant_enabled: v })} />
        <div className="grid gap-3 sm:grid-cols-3">
          <div><Label>Model</Label><Input className="mt-1" value={s.model} onChange={(e) => set({ model: e.target.value })} /></div>
          <div><Label>Effort</Label>
            <select className="mt-1 h-9 w-full rounded-md border border-input bg-background px-2" value={s.effort} onChange={(e) => set({ effort: e.target.value as Settings["effort"] })}>
              <option value="low">Low (fastest)</option><option value="medium">Medium</option><option value="high">High (most thorough)</option>
            </select>
          </div>
          <div><Label>Monthly token limit</Label><Input className="mt-1" type="number" min={0} value={s.monthly_token_limit} onChange={(e) => set({ monthly_token_limit: Number(e.target.value) })} /></div>
        </div>
        <div><Label>Extra instructions for the assistant</Label>
          <Textarea className="mt-1" rows={3} value={s.extra_instructions ?? ""} placeholder="e.g. Always quote in ZMW unless the client asks otherwise." onChange={(e) => set({ extra_instructions: e.target.value })} />
        </div>
        <Button onClick={save} disabled={saving}>{saving ? "Saving…" : "Save assistant settings"}</Button>
      </CardContent>
    </Card>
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
