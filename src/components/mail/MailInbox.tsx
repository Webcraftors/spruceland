import { useState } from "react";
import { Lock, Paperclip, Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useLive } from "@/lib/live/api";
import { Pill } from "@/components/live/LiveBlock";
import { MailThreadView } from "@/components/mail/MailThreadView";
import { listThreads, has, type MailSettingsBundle, type MailThreadRow, type ThreadFilters } from "@/lib/live/mail";
import { CATEGORIES, CATEGORY_LABEL } from "@/lib/mail/parse";

const ago = (s: string | null) => {
  if (!s) return "";
  const d = new Date(s); const mins = (Date.now() - d.getTime()) / 60000;
  return mins < 60 * 20 ? d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }) : d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
};

export function MailInbox({ organizationId, bundle, threadId, onOpen }: { organizationId: string; bundle: MailSettingsBundle; threadId: string | null; onOpen: (id: string | null) => void }) {
  const [filters, setFilters] = useState<ThreadFilters>({ box: "all" });
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const { data, error, loading, reload } = useLive<MailThreadRow[]>(() => listThreads(organizationId, filters, 50, page * 50), [organizationId, JSON.stringify(filters), page]);
  const set = (f: Partial<ThreadFilters>) => { setPage(0); setFilters((x) => ({ ...x, ...f })); };
  const own = bundle.accounts.map((a) => a.address);
  const p = bundle.permissions;

  return (
    <div className="grid gap-3 lg:grid-cols-[minmax(18rem,26rem)_1fr]">
      <section className={`space-y-2 ${threadId ? "hidden lg:block" : ""}`}>
        <form className="flex gap-1.5" onSubmit={(e) => { e.preventDefault(); set({ search: search.trim() || undefined }); }}>
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search email (words, names, numbers)" className="h-8 text-xs" />
          <Button size="sm" type="submit" variant="outline" aria-label="Search"><Search className="h-3.5 w-3.5" /></Button>
        </form>
        <div className="flex flex-wrap gap-1.5 text-xs">
          <select aria-label="Mailbox" className="h-8 rounded-md border bg-background px-2" value={filters.account_id ?? filters.box ?? "all"}
            onChange={(e) => { const v = e.target.value; if (["all", "mine", "private", "unmatched"].includes(v)) set({ box: v as ThreadFilters["box"], account_id: undefined }); else set({ box: "all", account_id: v }); }}>
            <option value="all">All mail I can see</option>
            <option value="mine">My mailbox and assigned to me</option>
            {(has(p, "mail.view.private") || bundle.accounts.some((a) => a.kind === "personal")) && <option value="private">Private</option>}
            {has(p, "mail.settings.manage") && <option value="unmatched">Not matched to a mailbox</option>}
            {bundle.accounts.filter((a) => a.status !== "archived").map((a) => <option key={a.id} value={a.id}>{a.display_name ? `${a.display_name} (${a.address})` : a.address}</option>)}
          </select>
          <select aria-label="Status" className="h-8 rounded-md border bg-background px-2" value={filters.status ?? ""} onChange={(e) => set({ status: e.target.value || undefined })}>
            <option value="">Any status</option><option value="open">Open (needs us)</option><option value="waiting">Waiting on them</option><option value="done">Done</option>
          </select>
          <select aria-label="Type" className="h-8 rounded-md border bg-background px-2" value={filters.category ?? ""} onChange={(e) => set({ category: e.target.value || undefined })}>
            <option value="">Any type</option>{CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}
          </select>
          <select aria-label="Urgency" className="h-8 rounded-md border bg-background px-2" value={filters.urgency ?? ""} onChange={(e) => set({ urgency: e.target.value || undefined })}>
            <option value="">Any urgency</option><option value="urgent">Urgent</option><option value="high">High</option><option value="normal">Normal</option><option value="low">Low</option>
          </select>
          <label className="flex items-center gap-1"><input type="checkbox" checked={!!filters.unlinked} onChange={(e) => set({ unlinked: e.target.checked })} />Not linked</label>
          <label className="flex items-center gap-1"><input type="checkbox" checked={!!filters.has_attachment} onChange={(e) => set({ has_attachment: e.target.checked })} />Attachments</label>
        </div>
        {error && <p className="text-xs text-destructive">{error}</p>}
        {!error && loading && !data && <p className="text-xs text-muted-foreground">Loading…</p>}
        {data && data.length === 0 && <p className="rounded-lg border border-dashed p-4 text-center text-xs text-muted-foreground">{bundle.settings.enabled ? "No conversations match." : "Mail capture is off. An administrator can set up mailboxes in Settings."}</p>}
        <ul className="divide-y rounded-lg border">
          {data?.map((t) => (
            <li key={t.id}>
              <button type="button" onClick={() => onOpen(t.id)} className={`w-full px-3 py-2 text-left text-xs hover:bg-accent/50 ${t.id === threadId ? "bg-accent" : ""}`}>
                <div className="flex items-baseline justify-between gap-2">
                  <span className={`truncate ${t.unread ? "font-extrabold" : "font-semibold"}`}>{t.last_from ?? t.participants[0]}{t.message_count > 1 ? ` (${t.message_count})` : ""}</span>
                  <span className="shrink-0 text-[10px] text-muted-foreground">{ago(t.last_message_at)}</span>
                </div>
                <p className={`truncate ${t.unread ? "font-bold" : ""}`}>{t.is_private && <Lock className="mr-1 inline h-3 w-3" />}{t.has_attachment && <Paperclip className="mr-1 inline h-3 w-3" />}{t.subject || "(no subject)"}</p>
                <p className="line-clamp-2 text-muted-foreground">{t.ai_summary || t.snippet}</p>
                <div className="mt-1 flex flex-wrap gap-1">
                  {t.ai_urgency && t.ai_urgency !== "normal" && t.ai_urgency !== "low" && <Pill tone={t.ai_urgency === "urgent" ? "bad" : "warn"}>{t.ai_urgency}</Pill>}
                  {t.ai_category && <Pill>{CATEGORY_LABEL[t.ai_category]}</Pill>}
                  {t.status !== "open" && <Pill>{t.status === "waiting" ? "waiting" : "done"}</Pill>}
                  {t.links.filter((l) => l.entity_type === "client").slice(0, 2).map((l) => <Pill key={l.id} tone="ok">{l.label}</Pill>)}
                  {t.links.filter((l) => l.entity_type !== "client").slice(0, 2).map((l) => <Pill key={l.id}>{l.label}</Pill>)}
                  {t.suggestions > 0 && <Pill tone="warn">{t.suggestions} suggested</Pill>}
                  {t.assignee_name && <Pill>{t.assignee_name}</Pill>}
                </div>
              </button>
            </li>
          ))}
        </ul>
        <div className="flex justify-between">
          <Button size="sm" variant="ghost" disabled={page === 0} onClick={() => setPage(page - 1)}>Newer</Button>
          <Button size="sm" variant="ghost" disabled={(data?.length ?? 0) < 50} onClick={() => setPage(page + 1)}>Older</Button>
        </div>
      </section>
      <section className={`min-h-[50vh] rounded-lg border ${threadId ? "" : "hidden lg:block"}`}>
        {threadId ? (
          <>
            <Button size="sm" variant="ghost" className="m-2 lg:hidden" onClick={() => onOpen(null)}>← All mail</Button>
            <MailThreadView key={threadId} organizationId={organizationId} threadId={threadId} ownAddresses={own} receivingDomain={bundle.settings.inbound_domain}
              webmailUrl={bundle.settings.webmail_url} onChanged={() => void reload()} onOpenThread={(id) => onOpen(id)} />
          </>
        ) : <p className="p-6 text-center text-sm text-muted-foreground">Choose a conversation.</p>}
      </section>
    </div>
  );
}
