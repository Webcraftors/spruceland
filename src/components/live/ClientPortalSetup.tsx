import { useState } from "react";
import { toast } from "sonner";
import { useLive, type Row } from "@/lib/live/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Pill } from "@/components/live/LiveBlock";
import { normalizePortalBranding } from "@/lib/client-branding";
import { activationKey, changedConfig, configObject, editableFields, isSignatureMismatch, readPortalConfiguration, savePortalConfiguration } from "@/lib/live/portal-config";

const label = (k: string) => k.replaceAll("_", " ").replace(/^./, (c) => c.toUpperCase());

/** Client 360 → Portal: the company's own sign-in address, branding and activation. Field list comes
 *  from the database's answer (see src/lib/live/portal-config.ts for why). Activation is a deliberate,
 *  confirmed click per company; nothing switches a portal on automatically. */
export function ClientPortalSetup({ organizationId, slug, name }: { organizationId: string; slug: string | null; name: string }) {
  const q = useLive<Row | null>(() => readPortalConfiguration(organizationId).then(configObject), [organizationId]);
  const [edits, setEdits] = useState<Row>({});
  const [saving, setSaving] = useState(false);
  const address = slug ? `${typeof window === "undefined" ? "" : window.location.origin}/client/${slug}` : null;

  const config = q.data ?? null;
  const fields = editableFields(config);
  const actKey = activationKey(config);
  const value = (k: string) => (k in edits ? edits[k] : config?.[k]);
  const preview = normalizePortalBranding({ ...(config ?? {}), ...edits });

  const save = async (patch: Row, message: string) => {
    if (!config) return;
    setSaving(true);
    try { await savePortalConfiguration(organizationId, changedConfig(config, patch)); toast.success(message); setEdits({}); q.reload(); }
    catch (e) {
      toast.error(isSignatureMismatch(e)
        ? "Saving portal settings needs the database's confirmed format. This is waiting on the database being resumed; nothing was changed."
        : (e as Error).message);
    } finally { setSaving(false); }
  };
  const toggleActive = (next: boolean) => {
    if (!actKey) return;
    const sure = window.confirm(next
      ? `Switch on ${name}'s own portal? Invited people at ${name} will be able to sign in at ${address ?? "their address"}.`
      : `Switch off ${name}'s portal? Their people will no longer be able to sign in there.`);
    if (sure) void save({ ...edits, [actKey]: next }, next ? "Portal switched on" : "Portal switched off");
  };

  return (
    <section className="space-y-3 rounded-xl border bg-card p-3">
      <h2 className="text-sm font-bold">Client portal</h2>
      {address && (
        <p className="text-xs">Sign-in address: <code className="rounded bg-muted px-1">{address}</code>{" "}
          <button className="text-primary underline" onClick={() => { void navigator.clipboard?.writeText(address); toast.success("Copied"); }}>Copy</button>
          <span className="block text-[11px] text-muted-foreground">Invitation-only. People still need an invitation (Team → invitations) to get in.</span></p>
      )}
      {q.loading && !config && <p className="text-xs text-muted-foreground">Loading…</p>}
      {q.error && (isSignatureMismatch(q.error)
        ? <p className="rounded-lg border border-dashed p-3 text-xs text-muted-foreground">Portal settings can't be read yet: the database's portal configuration functions need to be confirmed once the database is resumed. The sign-in address above already works for invited people.</p>
        : <p className="text-xs text-destructive">{q.error}</p>)}
      {config && (
        <>
          {actKey && (
            <div className="flex items-center justify-between rounded-lg border p-2">
              <div><p className="text-sm font-semibold">Portal {config[actKey] ? <Pill tone="ok">on</Pill> : <Pill tone="warn">off</Pill>}</p>
                <p className="text-[11px] text-muted-foreground">Switching on is a deliberate step for each company and is recorded.</p></div>
              <Switch checked={Boolean(config[actKey])} disabled={saving} onCheckedChange={toggleActive} />
            </div>
          )}
          <div className="grid gap-2 sm:grid-cols-2">
            {fields.filter((f) => f.key !== actKey).map((f) => (
              <label key={f.key} className="space-y-1 text-xs">
                <span className="text-muted-foreground">{label(f.key)}</span>
                {f.kind === "boolean"
                  ? <span className="flex"><Switch checked={Boolean(value(f.key))} onCheckedChange={(v) => setEdits({ ...edits, [f.key]: v })} /></span>
                  : <Input className="h-8 text-xs" type={f.kind === "number" ? "number" : /color/.test(f.key) ? "color" : "text"} value={String(value(f.key) ?? "")} onChange={(e) => setEdits({ ...edits, [f.key]: e.target.value })} />}
              </label>
            ))}
          </div>
          {preview && (
            <div className="flex items-center gap-2 rounded-lg border p-2 text-xs">
              {preview.logoUrl && <img src={preview.logoUrl} alt="" className="h-8 w-8 rounded object-contain" />}
              <span className="font-semibold" style={preview.primaryColor ? { color: preview.primaryColor } : undefined}>{preview.portalName ?? name}</span>
              <span className="text-muted-foreground">preview of the sign-in header</span>
            </div>
          )}
          {Object.keys(edits).length > 0 && <Button size="sm" disabled={saving} onClick={() => void save(edits, "Portal settings saved")}>{saving ? "Saving…" : "Save portal settings"}</Button>}
        </>
      )}
    </section>
  );
}
