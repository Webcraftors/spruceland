import { useState } from "react";
import { toast } from "sonner";
import { useLive } from "@/lib/live/api";
import { LiveBlock, Pill } from "@/components/live/LiveBlock";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
import { getOrganizationConfiguration, setOrganizationSetting, resetOrganizationSetting, type OrgConfigSetting } from "@/lib/live/org-admin";

/** Organization-level configuration overrides, backed by get_organization_configuration /
 *  set_organization_setting / reset_organization_setting. Booleans get a switch, everything else
 *  a plain text field holding the JSON value — this is a thin editor over whatever the backend
 *  already validates, not a form that assumes a schema we haven't been given. */
export function OrgConfiguration({ organizationId }: { organizationId: string }) {
  const { data: settings, error, loading, reload } = useLive<OrgConfigSetting[]>(() => getOrganizationConfiguration(organizationId), [organizationId]);
  const rows = settings ?? [];

  return (
    <LiveBlock title="Configuration" hint="Organization-level settings; overridden values differ from the platform default." loading={loading} error={error} empty={!rows.length} onReload={reload}>
      <div className="space-y-2">
        {rows.map((s) => <SettingRow key={s.setting_key} setting={s} organizationId={organizationId} onSaved={reload} />)}
      </div>
    </LiveBlock>
  );
}

function SettingRow({ setting, organizationId, onSaved }: { setting: OrgConfigSetting; organizationId: string; onSaved: () => void }) {
  const [value, setValue] = useState(() => JSON.stringify(setting.effective_value));
  const [busy, setBusy] = useState(false);
  const isBool = setting.value_type === "boolean";

  const save = async (next: unknown) => {
    if (!setting.organization_editable) return;
    setBusy(true);
    try { await setOrganizationSetting({ organizationId, settingKey: setting.setting_key, value: next }); toast.success(`${setting.display_name} updated.`); onSaved(); }
    catch (e) { toast.error(e instanceof Error ? e.message : "That didn't save."); }
    finally { setBusy(false); }
  };

  const reset = async () => {
    setBusy(true);
    try { await resetOrganizationSetting({ organizationId, settingKey: setting.setting_key }); toast.success(`${setting.display_name} reset to default.`); onSaved(); }
    catch (e) { toast.error(e instanceof Error ? e.message : "That didn't reset."); }
    finally { setBusy(false); }
  };

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-background p-3">
      <div className="min-w-0">
        <p className="text-sm font-semibold">{setting.display_name} {setting.is_overridden && <Pill tone="primary">overridden</Pill>}</p>
        {setting.description && <p className="text-[11px] text-muted-foreground">{setting.description}</p>}
      </div>
      <div className="flex items-center gap-2 shrink-0">
        {!setting.organization_editable ? (
          <Pill>platform-controlled</Pill>
        ) : isBool ? (
          <Switch checked={setting.effective_value === true} disabled={busy} onCheckedChange={(c) => save(c)} />
        ) : (
          <>
            <Input className="h-8 w-40 text-xs" value={value} disabled={busy} onChange={(e) => setValue(e.target.value)} />
            <Button size="sm" disabled={busy} onClick={() => { try { save(JSON.parse(value)); } catch { save(value); } }}>Save</Button>
          </>
        )}
        {setting.organization_editable && setting.is_overridden && <Button size="sm" variant="ghost" disabled={busy} onClick={reset}>Reset</Button>}
      </div>
    </div>
  );
}
