import { useState } from "react";
import { toast } from "sonner";
import { useLive } from "@/lib/live/api";
import { LiveBlock } from "@/components/live/LiveBlock";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { listNotificationSettings, saveNotificationSetting, type NotificationSetting } from "@/lib/live/org-admin";

/** Which events notify in-app, by email and by push, and who the email recipients are.
 *  Backed by list_notification_settings / save_notification_setting. */
export function NotificationSettings() {
  const { data, error, loading, reload } = useLive<NotificationSetting[]>(() => listNotificationSettings(), []);
  const rows = data ?? [];

  return (
    <LiveBlock title="Alert and email recipients" hint="Per event: in-app inbox, email and phone push, plus the email addresses that receive it." loading={loading} error={error} empty={!rows.length} onReload={reload}>
      <div className="space-y-2">
        {rows.map((s) => <SettingRow key={s.event_type} setting={s} onSaved={reload} />)}
      </div>
    </LiveBlock>
  );
}

function SettingRow({ setting, onSaved }: { setting: NotificationSetting; onSaved: () => void }) {
  const [recipients, setRecipients] = useState((setting.email_recipients ?? []).join(", "));
  const [busy, setBusy] = useState(false);
  const dirty = recipients !== (setting.email_recipients ?? []).join(", ");

  const save = async (next: Partial<Pick<NotificationSetting, "in_app" | "email" | "push">> = {}) => {
    setBusy(true);
    try {
      await saveNotificationSetting({
        eventType: setting.event_type,
        inApp: next.in_app ?? setting.in_app,
        email: next.email ?? setting.email,
        push: next.push ?? setting.push,
        emailRecipients: recipients.split(",").map((r) => r.trim()).filter(Boolean),
      });
      toast.success("Notification setting saved.");
      onSaved();
    } catch (e) { toast.error(e instanceof Error ? e.message : "That didn't save."); }
    finally { setBusy(false); }
  };

  return (
    <div className="rounded-lg border border-border bg-background p-3 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold capitalize">{setting.event_type.replaceAll("_", " ").replaceAll(".", " · ")}</p>
        <div className="flex items-center gap-3 text-[11px]">
          <label className="flex items-center gap-1.5">In-app<Switch checked={setting.in_app} disabled={busy} onCheckedChange={(c) => save({ in_app: c })} /></label>
          <label className="flex items-center gap-1.5">Email<Switch checked={setting.email} disabled={busy} onCheckedChange={(c) => save({ email: c })} /></label>
          <label className="flex items-center gap-1.5">Push<Switch checked={setting.push} disabled={busy} onCheckedChange={(c) => save({ push: c })} /></label>
        </div>
      </div>
      <div className="flex gap-1.5">
        <Input className="h-8 text-xs" placeholder="email@example.com, another@example.com" value={recipients} disabled={busy} onChange={(e) => setRecipients(e.target.value)} />
        <Button size="sm" disabled={busy || !dirty} onClick={() => save()}>Save</Button>
      </div>
    </div>
  );
}
