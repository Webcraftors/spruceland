import { useState } from "react";
import { toast } from "sonner";
import { Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { LiveBlock, Pill, ask } from "@/components/live/LiveBlock";
import {
  archiveClientDomain, has, mentionTargets, saveClientDomain, saveMailAccount, saveMailSettings, setMailAccountStatus,
  type MailAccount, type MailAiConfig, type MailSettingsBundle, type MentionTarget,
} from "@/lib/live/mail";

/** Mail → Settings: capture on/off, receiving domain, mailboxes and their forwarding addresses, client domains, email AI. */
export function MailSettings({ organizationId, bundle, onSaved }: { organizationId: string; bundle: MailSettingsBundle; onSaved: () => void }) {
  const canEdit = has(bundle.permissions, "mail.settings.manage");
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    try { await fn(); toast.success(ok); onSaved(); } catch (e) { toast.error(e instanceof Error ? e.message : "Not saved."); }
  };
  return (
    <div className="space-y-4">
      {!canEdit && <p className="rounded-lg border border-dashed p-3 text-xs text-muted-foreground">You can see these settings. Changing them needs the “Manage mail settings” permission.</p>}
      <General organizationId={organizationId} bundle={bundle} canEdit={canEdit} run={run} />
      <Mailboxes organizationId={organizationId} bundle={bundle} canEdit={canEdit} run={run} />
      <ClientDomains organizationId={organizationId} bundle={bundle} canEdit={canEdit} run={run} />
      <AiSettings organizationId={organizationId} bundle={bundle} canEdit={canEdit} run={run} />
    </div>
  );
}

type Run = (fn: () => Promise<unknown>, ok: string) => Promise<void>;
interface Props { organizationId: string; bundle: MailSettingsBundle; canEdit: boolean; run: Run }

function General({ organizationId, bundle, canEdit, run }: Props) {
  const s = bundle.settings;
  const [domain, setDomain] = useState(s.inbound_domain ?? "");
  const [webmail, setWebmail] = useState(s.webmail_url ?? "");
  const [maxMb, setMaxMb] = useState(String(s.max_attachment_mb));
  const [windowDays, setWindowDays] = useState(String(s.thread_window_days));
  return (
    <LiveBlock title="Capture" hint="How mail reaches the app. Nothing is sent from here: replies go out from each person's own mail." loading={false} error={null} empty={false} onReload={() => {}}>
      <div className="grid gap-3 text-xs sm:grid-cols-2">
        <label className="flex items-center justify-between gap-2 rounded-md border p-2 sm:col-span-2">
          <span><b>Capture email</b><br /><span className="text-muted-foreground">When off, forwarded mail is ignored (nothing is stored).</span></span>
          <Switch disabled={!canEdit} checked={s.enabled} onCheckedChange={(v) => { const r = ask(v ? "Reason for switching email capture on?" : "Reason for switching email capture off?"); if (r) void run(() => saveMailSettings(organizationId, { enabled: v }, r), v ? "Capture on" : "Capture off"); }} />
        </label>
        <label className="space-y-1"><span className="font-semibold">Receiving domain</span>
          <Input disabled={!canEdit} value={domain} onChange={(e) => setDomain(e.target.value)} placeholder="in.spruceland.co.zm" />
          <span className="block text-muted-foreground">The domain whose MX records point at Resend Receiving. Each mailbox gets its own address on it.</span></label>
        <label className="space-y-1"><span className="font-semibold">Webmail address (optional)</span>
          <Input disabled={!canEdit} value={webmail} onChange={(e) => setWebmail(e.target.value)} placeholder="https://mail.example.com" />
          <span className="block text-muted-foreground">“Reply in my mail” opens the device's mail app; this adds a Webmail button too.</span></label>
        <label className="space-y-1"><span className="font-semibold">Largest attachment kept (MB)</span><Input disabled={!canEdit} type="number" min={1} max={100} value={maxMb} onChange={(e) => setMaxMb(e.target.value)} /></label>
        <label className="space-y-1"><span className="font-semibold">Group same-subject mail within (days)</span><Input disabled={!canEdit} type="number" min={1} max={365} value={windowDays} onChange={(e) => setWindowDays(e.target.value)} /></label>
      </div>
      {canEdit && <Button size="sm" className="mt-2" onClick={() => { const r = ask("Reason for changing the capture settings?"); if (r) void run(() => saveMailSettings(organizationId, { inbound_domain: domain, webmail_url: webmail, max_attachment_mb: Number(maxMb), thread_window_days: Number(windowDays) }, r), "Saved"); }}>Save capture settings</Button>}
    </LiveBlock>
  );
}

function Mailboxes({ organizationId, bundle, canEdit, run }: Props) {
  const [address, setAddress] = useState("");
  const [name, setName] = useState("");
  const [kind, setKind] = useState<"shared" | "personal">("shared");
  const [owner, setOwner] = useState<MentionTarget | null>(null);
  const [staff, setStaff] = useState<MentionTarget[]>([]);
  const [help, setHelp] = useState(false);
  const loadStaff = async () => { if (!staff.length) setStaff((await mentionTargets(organizationId, "").catch(() => [])).filter((o) => o.type === "staff")); };
  const copy = (s: string) => void navigator.clipboard?.writeText(s).then(() => toast.success("Copied"));
  return (
    <LiveBlock title="Mailboxes" hint="Every STGL address whose mail is captured. Set each one to auto-forward a copy to its forwarding address." loading={false} error={null} empty={false} onReload={() => {}}>
      {!bundle.settings.inbound_domain && <p className="text-xs text-destructive">Set the receiving domain first; forwarding addresses appear once it is saved.</p>}
      <ul className="divide-y text-xs">
        {bundle.accounts.map((a: MailAccount) => (
          <li key={a.id} className="flex flex-wrap items-center gap-2 py-2">
            <div className="min-w-0 flex-1">
              <p className="font-semibold">{a.display_name ? `${a.display_name} · ` : ""}{a.address} <Pill>{a.kind === "personal" ? `personal · ${a.owner_name ?? "?"}` : "shared"}</Pill> {a.status !== "active" && <Pill tone="warn">{a.status}</Pill>}</p>
              {a.forward_address && <p className="flex items-center gap-1 text-muted-foreground">Forward to <code className="rounded bg-muted px-1">{a.forward_address}</code><button type="button" aria-label="Copy" onClick={() => copy(a.forward_address!)}><Copy className="h-3 w-3" /></button></p>}
              <p className="text-muted-foreground">{a.messages} message{a.messages === 1 ? "" : "s"}{a.last_received_at ? ` · last ${new Date(a.last_received_at).toLocaleString("en-GB")}` : " · nothing received yet"}</p>
            </div>
            {canEdit && a.status !== "archived" && (
              <div className="flex gap-1">
                <Button size="sm" variant="outline" onClick={() => { const r = ask(a.status === "active" ? "Reason for pausing this mailbox?" : "Reason for resuming this mailbox?"); if (r) void run(() => setMailAccountStatus(organizationId, a.id, a.status === "active" ? "paused" : "active", r), "Updated"); }}>{a.status === "active" ? "Pause" : "Resume"}</Button>
                <Button size="sm" variant="ghost" onClick={() => { const r = ask("Reason for archiving this mailbox? Its mail stays; new mail to its forwarding address is no longer matched."); if (r) void run(() => setMailAccountStatus(organizationId, a.id, "archived", r), "Archived"); }}>Archive</Button>
              </div>
            )}
          </li>
        ))}
      </ul>
      {canEdit && (
        <div className="mt-2 grid gap-2 rounded-md border p-2 text-xs sm:grid-cols-4">
          <Input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="sales@spruceland.co.zm" className="sm:col-span-2" />
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Display name (optional)" />
          <select className="h-9 rounded-md border bg-background px-2" value={kind} onChange={(e) => { setKind(e.target.value as "shared" | "personal"); void loadStaff(); }}>
            <option value="shared">Shared mailbox</option><option value="personal">Personal mailbox</option>
          </select>
          {kind === "personal" && (
            <select className="h-9 rounded-md border bg-background px-2 sm:col-span-2" value={owner?.id ?? ""} onFocus={() => void loadStaff()} onChange={(e) => setOwner(staff.find((s) => s.id === e.target.value) ?? null)}>
              <option value="">Whose mailbox is it?</option>{staff.map((s) => <option key={s.id} value={s.id}>{s.label}{s.detail ? ` (${s.detail})` : ""}</option>)}
            </select>
          )}
          <Button size="sm" className="sm:col-span-1" disabled={!address.trim() || (kind === "personal" && !owner)} onClick={() => {
            const r = ask("Reason for adding this mailbox?");
            if (r) void run(async () => { await saveMailAccount(organizationId, null, { address, display_name: name, kind, owner_user_id: kind === "personal" ? owner?.id ?? null : null }, r); setAddress(""); setName(""); setOwner(null); }, "Mailbox added");
          }}>Add mailbox</Button>
        </div>
      )}
      <button type="button" className="mt-2 text-xs text-primary underline" onClick={() => setHelp(!help)}>{help ? "Hide" : "How to set up forwarding"}</button>
      {help && (
        <div className="mt-1 space-y-1.5 rounded-md bg-muted/50 p-2 text-xs">
          <p><b>Google Workspace / Gmail:</b> Settings → Forwarding and POP/IMAP → Add a forwarding address → paste the forwarding address. Google emails a confirmation code to it; it appears here under “Not matched to a mailbox” (Owners and Admins). Enter the code, then choose “Forward a copy and keep Gmail's copy”. Mail the person sends is not forwarded by Gmail: Bcc the forwarding address, or wait for the direct connection.</p>
          <p><b>Microsoft 365 / Outlook:</b> Settings → Mail → Forwarding → Enable forwarding → paste the address and tick “Keep a copy”. Microsoft 365 blocks forwarding outside the company by default; an admin allows it in the outbound spam policy.</p>
          <p><b>cPanel / web host mail:</b> Email → Forwarders → Add Forwarder for the address → forward to the forwarding address (the original is still delivered).</p>
          <p>Only new mail arrives this way. Older mail comes in once the direct mailbox connection for STGL's mail host is built.</p>
        </div>
      )}
    </LiveBlock>
  );
}

function ClientDomains({ organizationId, bundle, canEdit, run }: Props) {
  const [domain, setDomain] = useState("");
  const [q, setQ] = useState("");
  const [clients, setClients] = useState<MentionTarget[]>([]);
  const [client, setClient] = useState<MentionTarget | null>(null);
  return (
    <LiveBlock title="Client domains" hint="Mail from or to any address at a client's own domain links to that client automatically, marked unverified until someone checks it. Public services (Gmail, Yahoo…) are never used this way." loading={false} error={null} empty={false} onReload={() => {}}>
      <ul className="flex flex-wrap gap-1.5 text-xs">
        {bundle.client_domains.filter((d) => d.status === "active").map((d) => (
          <li key={d.id} className="flex items-center gap-1 rounded-full border px-2 py-0.5">@{d.domain} → <b>{d.client_name}</b>
            {canEdit && <button type="button" className="ml-1 text-muted-foreground hover:text-destructive" aria-label="Archive" onClick={() => { const r = ask(`Reason for no longer linking @${d.domain} to ${d.client_name}? Existing links stay.`); if (r) void run(() => archiveClientDomain(organizationId, d.id, r), "Archived"); }}>×</button>}
          </li>
        ))}
        {!bundle.client_domains.some((d) => d.status === "active") && <li className="text-muted-foreground">None yet.</li>}
      </ul>
      {canEdit && (
        <div className="mt-2 flex flex-wrap items-start gap-2 text-xs">
          <Input value={domain} onChange={(e) => setDomain(e.target.value)} placeholder="yalelo.com" className="h-8 w-44" />
          <div className="relative">
            <Input value={client ? client.label : q} onChange={async (e) => { setClient(null); setQ(e.target.value); setClients(e.target.value.trim().length >= 2 ? (await mentionTargets(organizationId, e.target.value).catch(() => [])).filter((o) => o.type === "client") : []); }} placeholder="Client" className="h-8 w-52" />
            {!client && clients.length > 0 && <ul className="absolute z-20 mt-1 w-full rounded-md border bg-popover p-1 shadow">{clients.map((c) => <li key={c.id}><button type="button" className="w-full rounded px-2 py-1 text-left hover:bg-accent" onClick={() => { setClient(c); setClients([]); }}>{c.label}</button></li>)}</ul>}
          </div>
          <Button size="sm" disabled={!domain.trim() || !client} onClick={() => { const r = ask(`Reason for linking @${domain} to ${client?.label}?`); if (r && client) void run(async () => { const out = await saveClientDomain(organizationId, client.id, domain, r); toast.message(`${out.linked_existing} existing conversation(s) linked`); setDomain(""); setClient(null); setQ(""); }, "Domain added"); }}>Add domain</Button>
        </div>
      )}
    </LiveBlock>
  );
}

const AI_SWITCHES: { key: keyof MailAiConfig; label: string; hint: string }[] = [
  { key: "enabled", label: "Email AI", hint: "Needs the Anthropic API key on the server; uses the assistant's monthly allowance." },
  { key: "sort", label: "Sort on arrival", hint: "Type (breakdown, quote request, payment…) and urgency." },
  { key: "auto_labels", label: "Apply type and urgency automatically", hint: "Off: shown as a suggestion only. These labels change no business record." },
  { key: "cleanup", label: "Clean-up", hint: "Flags auto-replies and newsletters, suggests merging conversations that are one topic." },
  { key: "summaries", label: "Summaries", hint: "A short summary at the top of each conversation." },
  { key: "linking", label: "Smart linking", hint: "Suggests the client, site, equipment, ticket, job or document. A person confirms." },
  { key: "include_private", label: "Include private conversations", hint: "Off: private mail is never sent to the AI." },
];

function AiSettings({ organizationId, bundle, canEdit, run }: Props) {
  const ai = bundle.settings.ai;
  const [model, setModel] = useState(ai.model);
  return (
    <LiveBlock title="Email AI" hint="Reads freely, changes nothing without a person's yes. Ask the assistant about your email from any page." loading={false} error={null} empty={false} onReload={() => {}}>
      <ul className="grid gap-2 text-xs sm:grid-cols-2">
        {AI_SWITCHES.map((s) => (
          <li key={s.key} className="flex items-start justify-between gap-2 rounded-md border p-2">
            <span><b>{s.label}</b><br /><span className="text-muted-foreground">{s.hint}</span></span>
            <Switch disabled={!canEdit || (s.key !== "enabled" && !ai.enabled)} checked={Boolean(ai[s.key])}
              onCheckedChange={(v) => { const r = ask(`Reason for turning ${s.label.toLowerCase()} ${v ? "on" : "off"}?`); if (r) void run(() => saveMailSettings(organizationId, { ai: { [s.key]: v } }, r), "Saved"); }} />
          </li>
        ))}
      </ul>
      <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
        <span>Model</span><Input disabled={!canEdit} value={model} onChange={(e) => setModel(e.target.value)} className="h-8 w-48" />
        <span>Effort</span>
        <select disabled={!canEdit} className="h-8 rounded-md border bg-background px-2" value={ai.effort} onChange={(e) => { const r = ask("Reason for changing the AI effort?"); if (r) void run(() => saveMailSettings(organizationId, { ai: { effort: e.target.value as MailAiConfig["effort"] } }, r), "Saved"); }}>
          <option value="low">Low (cheapest)</option><option value="medium">Medium</option><option value="high">High</option>
        </select>
        {canEdit && model !== ai.model && <Button size="sm" variant="outline" onClick={() => { const r = ask("Reason for changing the AI model?"); if (r) void run(() => saveMailSettings(organizationId, { ai: { model } }, r), "Saved"); }}>Save model</Button>}
        {bundle.ai_month_tokens != null && <span className="text-muted-foreground">This month: {bundle.ai_month_tokens.toLocaleString()} tokens on email</span>}
      </div>
    </LiveBlock>
  );
}
