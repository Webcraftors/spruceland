import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { Check, ExternalLink, EyeOff, Eye, Link2, Lock, Mail, Paperclip, Sparkles, X, GitMerge, FileDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useLive } from "@/lib/live/api";
import { Pill, ask } from "@/components/live/LiveBlock";
import { MentionInput } from "@/components/mail/MentionInput";
import {
  addNote, decideLink, fileUrl, getThread, linkThread, mentionTargets, mergeThreads, setPrivate, summariseNow, unmergeThread, updateThread,
  type EntityType, type MailLink, type MailMessage, type MailThreadDetail, type MentionTarget,
} from "@/lib/live/mail";
import { CATEGORY_LABEL, ENTITY_LABEL, replyMailto, type Category } from "@/lib/mail/parse";

const when = (s: string | null | undefined) => (s ? new Date(s).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" }) : "");
const urgencyTone = (u: string | null) => (u === "urgent" ? "bad" : u === "high" ? "warn" : "muted") as "bad" | "warn" | "muted";

export function entityHref(l: { entity_type: string; entity_id: string; client_id?: string }): { to: string; params?: Record<string, string>; search?: Record<string, string> } | null {
  switch (l.entity_type) {
    case "client": return { to: "/clients/$id", params: { id: l.entity_id } };
    case "job": return { to: "/jobs/$id", params: { id: l.entity_id } };
    case "breakdown": return { to: "/client-tickets/$id", params: { id: l.entity_id } };
    case "sales_document": return { to: "/document/$id", params: { id: l.entity_id } };
    case "location": case "equipment": return l.client_id ? { to: "/clients/$id", params: { id: l.client_id } } : null;
    default: return null;
  }
}

export function MailThreadView({ organizationId, threadId, ownAddresses, receivingDomain, webmailUrl, onChanged, onOpenThread }: {
  organizationId: string; threadId: string; ownAddresses: string[]; receivingDomain: string | null; webmailUrl: string | null;
  onChanged: () => void; onOpenThread: (id: string) => void;
}) {
  const { data, error, loading, reload } = useLive<MailThreadDetail>(() => getThread(organizationId, threadId), [organizationId, threadId]);
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>, ok?: string) => {
    setBusy(true);
    try { await fn(); if (ok) toast.success(ok); await reload(); onChanged(); }
    catch (e) { toast.error(e instanceof Error ? e.message : "That didn't work."); }
    finally { setBusy(false); }
  };

  if (error) return <p className="p-4 text-sm text-destructive">{error}</p>;
  if (!data) return <p className="p-4 text-sm text-muted-foreground">{loading ? "Loading conversation…" : "Conversation not found."}</p>;
  const { thread: t, can } = data;
  const lastInbound = [...data.messages].reverse().find((m) => m.direction === "inbound");
  const mailto = replyMailto({
    subject: t.subject, participants: t.participants, ownAddresses, receivingDomain,
    lastInbound: lastInbound ? { from: lastInbound.from_address, replyTo: lastInbound.reply_to.map((a) => a.address), to: lastInbound.to.map((a) => a.address), cc: lastInbound.cc.map((a) => a.address) } : null,
  });
  const flags = t.ai_flags as { needs_reply?: boolean; auto_reply?: boolean; newsletter?: boolean; suggested_category?: Category; suggested_urgency?: string; merge_with?: string; merge_reason?: string };
  const linked = data.links.filter((l) => l.status === "linked");
  const suggested = data.links.filter((l) => l.status === "suggested");

  return (
    <article className="space-y-4 p-3">
      <header className="space-y-2">
        <h2 className="text-base font-extrabold leading-tight">{t.subject || "(no subject)"}</h2>
        <div className="flex flex-wrap items-center gap-1.5">
          <Pill tone={t.status === "open" ? "primary" : "muted"}>{t.status === "waiting" ? "waiting on them" : t.status}</Pill>
          {t.ai_category && <Pill>{CATEGORY_LABEL[t.ai_category]}</Pill>}
          {t.ai_urgency && t.ai_urgency !== "normal" && <Pill tone={urgencyTone(t.ai_urgency)}>{t.ai_urgency}</Pill>}
          {t.is_private && <Pill tone="warn"><Lock className="mr-1 h-3 w-3" />private{t.private_marked_by_name ? ` · ${t.private_marked_by_name}` : ""}</Pill>}
          {t.assignee_name && <Pill>assigned: {t.assignee_name}</Pill>}
        </div>
        <p className="text-[11px] text-muted-foreground">{t.participants.join(", ")}</p>
        <div className="flex flex-wrap gap-1.5">
          <Button asChild size="sm"><a href={mailto}><Mail className="mr-1.5 h-3.5 w-3.5" />Reply in my mail</a></Button>
          {webmailUrl && <Button asChild size="sm" variant="outline"><a href={webmailUrl} target="_blank" rel="noreferrer"><ExternalLink className="mr-1.5 h-3.5 w-3.5" />Webmail</a></Button>}
          {can.link && (
            <select aria-label="Status" disabled={busy} value={t.status} className="h-8 rounded-md border bg-background px-2 text-xs"
              onChange={(e) => void run(() => updateThread(organizationId, t.id, { status: e.target.value }), "Status updated")}>
              <option value="open">Open (needs us)</option><option value="waiting">Waiting on them</option><option value="done">Done</option>
            </select>
          )}
          {can.link && <AssignButton organizationId={organizationId} disabled={busy} current={t.assignee_user_id} onAssign={(id) => run(() => updateThread(organizationId, t.id, { assignee_user_id: id }), id ? "Assigned" : "Unassigned")} />}
          {can.private && (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => {
              const reason = ask(t.is_private ? "Reason for making this conversation visible to the team again?" : "Reason for making this conversation private? Only you, the mailbox owners in it and the Owner will see it.");
              if (reason) void run(() => setPrivate(organizationId, t.id, !t.is_private, reason), t.is_private ? "Visible to the team" : "Marked private");
            }}>{t.is_private ? <Eye className="mr-1.5 h-3.5 w-3.5" /> : <EyeOff className="mr-1.5 h-3.5 w-3.5" />}{t.is_private ? "Make visible" : "Make private"}</Button>
          )}
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(() => summariseNow(organizationId, t.id), "AI pass done")}><Sparkles className="mr-1.5 h-3.5 w-3.5" />{t.ai_summary ? "Summarise again" : "Summarise now"}</Button>
        </div>
      </header>

      {(t.ai_summary || t.ai_error || flags.suggested_category || flags.merge_with || flags.needs_reply || flags.auto_reply || flags.newsletter) && (
        <section className="rounded-lg border border-primary/30 bg-primary/5 p-3 text-xs space-y-1.5">
          <p className="flex items-center gap-1 font-bold text-primary"><Sparkles className="h-3.5 w-3.5" />AI summary{t.ai_updated_at ? <span className="font-normal text-muted-foreground"> · {when(t.ai_updated_at)}</span> : null}</p>
          {t.ai_summary && <p className="whitespace-pre-wrap">{t.ai_summary}</p>}
          <div className="flex flex-wrap gap-1">
            {flags.needs_reply && <Pill tone="warn">needs a reply</Pill>}
            {flags.auto_reply && <Pill>automatic reply</Pill>}
            {flags.newsletter && <Pill>newsletter</Pill>}
            {flags.suggested_category && <Pill>suggested: {CATEGORY_LABEL[flags.suggested_category]}{flags.suggested_urgency ? ` · ${flags.suggested_urgency}` : ""}</Pill>}
          </div>
          {flags.merge_with && can.link && (
            <p className="flex flex-wrap items-center gap-2">Looks like the same topic as another conversation{flags.merge_reason ? `: ${flags.merge_reason}` : "."}
              <Button size="sm" variant="ghost" onClick={() => onOpenThread(flags.merge_with!)}>Open it</Button>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => { const r = ask("Reason for merging these conversations?"); if (r) void run(() => mergeThreads(organizationId, flags.merge_with!, t.id, r), "Merged"); }}><GitMerge className="mr-1 h-3.5 w-3.5" />Merge into this one</Button>
            </p>
          )}
          {t.ai_error && <p className="text-destructive">Last AI pass failed: {t.ai_error}</p>}
          <p className="text-[10px] text-muted-foreground">AI suggestions change nothing until a person confirms them.</p>
        </section>
      )}

      <section className="space-y-1.5">
        <h3 className="flex items-center gap-1 text-xs font-bold"><Link2 className="h-3.5 w-3.5" />Linked to</h3>
        {linked.length === 0 && <p className="text-xs text-muted-foreground">Not linked to anything yet.</p>}
        <ul className="flex flex-wrap gap-1.5">
          {linked.map((l) => <LinkChip key={l.id} link={l} canAct={can.link} busy={busy}
            onVerify={() => run(() => decideLink(organizationId, l.id, "verify"), "Verified")}
            onRemove={() => { const r = ask(`Reason for removing the link to ${l.label}?`); if (r) void run(() => decideLink(organizationId, l.id, "remove", r), "Link removed"); }} />)}
        </ul>
        {suggested.length > 0 && (
          <div className="space-y-1">
            <p className="text-[11px] font-semibold text-muted-foreground">Suggested</p>
            <ul className="space-y-1">
              {suggested.map((l) => (
                <li key={l.id} className="flex flex-wrap items-center gap-2 rounded-md border border-dashed px-2 py-1 text-xs">
                  <span><b>{ENTITY_LABEL[l.entity_type]}</b> {l.label}</span>
                  <span className="text-muted-foreground">{l.source === "ai" ? "AI" : "mention"}{l.confidence != null ? ` · ${Math.round(l.confidence * 100)}%` : ""}{l.reason ? ` · ${l.reason}` : ""}</span>
                  {can.link && <span className="ml-auto flex gap-1">
                    <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(() => decideLink(organizationId, l.id, "confirm"), "Linked")}><Check className="h-3.5 w-3.5" /></Button>
                    <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run(() => decideLink(organizationId, l.id, "dismiss"))}><X className="h-3.5 w-3.5" /></Button>
                  </span>}
                </li>
              ))}
            </ul>
          </div>
        )}
        {can.link && <AddLink organizationId={organizationId} disabled={busy} onPick={(o) => run(() => linkThread(organizationId, t.id, o.type as EntityType, o.id), `Linked to ${o.label}`)} />}
        {data.merged.length > 0 && (
          <p className="text-[11px] text-muted-foreground">Merged in: {data.merged.map((m) => (
            <span key={m.id} className="mr-2">{m.subject || "(no subject)"}{can.link && <button type="button" className="ml-1 underline" onClick={() => { const r = ask("Reason for splitting this conversation back out?"); if (r) void run(() => unmergeThread(organizationId, m.id, r), "Split back out"); }}>unmerge</button>}</span>
          ))}</p>
        )}
      </section>

      <section className="space-y-2">
        {data.messages.map((m) => <MessageCard key={m.id} m={m} unread={!!data.last_read_at && new Date(m.received_at) > new Date(data.last_read_at)} />)}
      </section>

      <Notes organizationId={organizationId} detail={data} canNote={can.note} onSaved={async () => { await reload(); onChanged(); }} />
    </article>
  );
}

function LinkChip({ link: l, canAct, busy, onVerify, onRemove }: { link: MailLink; canAct: boolean; busy: boolean; onVerify: () => void; onRemove: () => void }) {
  const href = entityHref(l);
  const label = <><b>{ENTITY_LABEL[l.entity_type]}</b> {l.label}</>;
  return (
    <li className="flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px]">
      {href ? <Link to={href.to as never} params={href.params as never} className="hover:underline">{label}</Link> : <span>{label}</span>}
      {!l.verified && <span className="text-muted-foreground" title={l.reason ?? undefined}>· {l.source === "domain" ? "by domain" : l.source === "reference" ? "by reference" : l.source}, unverified</span>}
      {canAct && !l.verified && <button type="button" disabled={busy} onClick={onVerify} className="text-primary underline">verify</button>}
      {canAct && <button type="button" disabled={busy} onClick={onRemove} aria-label="Remove link" className="text-muted-foreground hover:text-destructive"><X className="h-3 w-3" /></button>}
    </li>
  );
}

function AddLink({ organizationId, disabled, onPick }: { organizationId: string; disabled: boolean; onPick: (o: MentionTarget) => Promise<void> }) {
  const [q, setQ] = useState("");
  const [opts, setOpts] = useState<MentionTarget[]>([]);
  return (
    <div className="relative max-w-md">
      <input value={q} disabled={disabled} placeholder="Link to a client, job, breakdown or document…" className="h-8 w-full rounded-md border bg-background px-2 text-xs"
        onChange={async (e) => { setQ(e.target.value); setOpts(e.target.value.trim().length >= 2 ? (await mentionTargets(organizationId, e.target.value).catch(() => [])).filter((o) => o.type !== "staff") : []); }} />
      {opts.length > 0 && (
        <ul className="absolute z-20 mt-1 w-full rounded-md border bg-popover p-1 text-xs shadow">
          {opts.map((o) => <li key={`${o.type}-${o.id}`}><button type="button" className="w-full rounded px-2 py-1 text-left hover:bg-accent" onClick={() => { setQ(""); setOpts([]); void onPick(o); }}><b>{o.label}</b> <span className="text-muted-foreground">{ENTITY_LABEL[o.type]}{o.detail ? ` · ${o.detail}` : ""}</span></button></li>)}
        </ul>
      )}
    </div>
  );
}

function AssignButton({ organizationId, disabled, current, onAssign }: { organizationId: string; disabled: boolean; current: string | null; onAssign: (id: string | null) => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [opts, setOpts] = useState<MentionTarget[]>([]);
  return (
    <div className="relative">
      <Button size="sm" variant="outline" disabled={disabled} onClick={async () => { setOpen(!open); if (!open) setOpts((await mentionTargets(organizationId, "").catch(() => [])).filter((o) => o.type === "staff")); }}>Assign</Button>
      {open && (
        <ul className="absolute z-20 mt-1 max-h-64 w-56 overflow-auto rounded-md border bg-popover p-1 text-xs shadow">
          {current && <li><button type="button" className="w-full rounded px-2 py-1 text-left hover:bg-accent" onClick={() => { setOpen(false); void onAssign(null); }}>Nobody</button></li>}
          {opts.map((o) => <li key={o.id}><button type="button" className="w-full rounded px-2 py-1 text-left hover:bg-accent" onClick={() => { setOpen(false); void onAssign(o.id); }}>{o.label}</button></li>)}
        </ul>
      )}
    </div>
  );
}

function MessageCard({ m, unread }: { m: MailMessage; unread: boolean }) {
  const [full, setFull] = useState(false);
  const [details, setDetails] = useState(false);
  const open = async (path: string) => { try { window.open(await fileUrl(path), "_blank", "noopener"); } catch (e) { toast.error(e instanceof Error ? e.message : "Can't open this file."); } };
  const list = (xs: { address: string; name?: string | null }[]) => xs.map((x) => (x.name ? `${x.name} <${x.address}>` : x.address)).join(", ");
  return (
    <div className={`rounded-lg border p-3 text-xs ${m.direction === "outbound" ? "bg-muted/40" : "bg-card"} ${unread ? "border-primary" : ""}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p><b>{m.from_name || m.from_address}</b> {m.from_name && <span className="text-muted-foreground">&lt;{m.from_address}&gt;</span>} {m.direction === "outbound" && <Pill>STGL</Pill>} {m.is_auto && <Pill>automatic</Pill>} {m.is_bulk && <Pill>bulk</Pill>}</p>
        <button type="button" className="text-muted-foreground hover:underline" onClick={() => setDetails(!details)}>{when(m.sent_at ?? m.received_at)}</button>
      </div>
      {details && (
        <dl className="mt-1 grid grid-cols-[4rem_1fr] gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground">
          <dt>To</dt><dd>{list(m.to) || "—"}</dd>
          {m.cc.length > 0 && <><dt>Cc</dt><dd>{list(m.cc)}</dd></>}
          {m.bcc.length > 0 && <><dt>Bcc</dt><dd>{list(m.bcc)}</dd></>}
          {m.reply_to.length > 0 && <><dt>Reply-to</dt><dd>{list(m.reply_to)}</dd></>}
          <dt>Mailboxes</dt><dd>{m.mailboxes.map((b) => `${b.address} (${b.received_as})`).join(", ") || "none matched"}</dd>
          <dt>Received</dt><dd>{when(m.received_at)}</dd>
        </dl>
      )}
      <div className="mt-2">
        {!full ? <p className="whitespace-pre-wrap break-words">{m.clean_text || m.text_body || "(no text)"}</p>
          : m.html_body ? <iframe title="Original message" sandbox="" className="h-96 w-full rounded border bg-white" srcDoc={`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">${m.html_body}`} />
          : <p className="whitespace-pre-wrap break-words">{m.text_body}</p>}
        {(m.text_body || m.html_body) && <button type="button" className="mt-1 text-[11px] text-primary underline" onClick={() => setFull(!full)}>{full ? "Show cleaned text" : "Show full message"}</button>}
      </div>
      {(m.attachments.length > 0 || m.raw_path) && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {m.attachments.map((a) => a.status === "stored" && a.storage_path
            ? <Button key={a.id} size="sm" variant="outline" onClick={() => void open(a.storage_path!)}><Paperclip className="mr-1 h-3 w-3" />{a.filename ?? "attachment"}{a.size_bytes ? ` · ${Math.ceil(a.size_bytes / 1024)} KB` : ""}</Button>
            : <span key={a.id} className="rounded border border-dashed px-2 py-1 text-[11px] text-muted-foreground">{a.filename ?? "attachment"} · {a.status === "too_large" ? "too large to keep" : "not stored"}</span>)}
          {m.raw_path && <Button size="sm" variant="ghost" onClick={() => void open(m.raw_path!)}><FileDown className="mr-1 h-3 w-3" />Original (.eml)</Button>}
        </div>
      )}
    </div>
  );
}

function Notes({ organizationId, detail, canNote, onSaved }: { organizationId: string; detail: MailThreadDetail; canNote: boolean; onSaved: () => Promise<void> }) {
  const [body, setBody] = useState("");
  const [mentions, setMentions] = useState<MentionTarget[]>([]);
  const [saving, setSaving] = useState(false);
  const save = async () => {
    if (!body.trim()) return;
    setSaving(true);
    try {
      await addNote(organizationId, detail.thread.id, body, mentions.filter((m) => body.includes("@" + m.label.replace(/\s+/g, ""))).map((m) => ({ type: m.type, id: m.id })));
      setBody(""); setMentions([]); await onSaved();
    } catch (e) { toast.error(e instanceof Error ? e.message : "Note not saved."); }
    finally { setSaving(false); }
  };
  return (
    <section className="space-y-2 border-t pt-3">
      <h3 className="text-xs font-bold">Internal notes <span className="font-normal text-muted-foreground">(never sent to anyone outside)</span></h3>
      {detail.notes.length === 0 && <p className="text-xs text-muted-foreground">No notes yet.</p>}
      <ul className="space-y-1.5">
        {detail.notes.map((n) => <li key={n.id} className="rounded-md bg-accent/40 p-2 text-xs"><p className="whitespace-pre-wrap">{n.body}</p><p className="mt-0.5 text-[10px] text-muted-foreground">{n.author_name ?? "Someone"} · {when(n.created_at)}{n.edited ? " · edited" : ""}</p></li>)}
      </ul>
      {canNote && <div className="space-y-1.5">
        <MentionInput organizationId={organizationId} value={body} onChange={setBody} mentions={mentions} onMentionsChange={setMentions} />
        <Button size="sm" disabled={saving || !body.trim()} onClick={() => void save()}>Add note</Button>
      </div>}
    </section>
  );
}
