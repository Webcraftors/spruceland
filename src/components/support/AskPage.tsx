import { useState, type FormEvent } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { formatDistanceToNow, parseISO } from "date-fns";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Pill } from "@/components/live/LiveBlock";
import { askQuestion, listMine, NotSwitchedOn, STATUS_WORDS, TOPICS, type Portal } from "@/lib/support/api";
import { SUPPORT_EMAIL } from "@/lib/support/contact";
import { ContactLines, NoPasswords, Problem, QuestionLink } from "./parts";
import { useSupport } from "./use-support";

const FIRST = 5;

/** Ask support a question, and find the ones already asked. */
export function AskPage({ portal, organizationId, screen }: { portal: Portal; organizationId: string | null; screen?: string }) {
  const support = useSupport(portal);
  const mine = useQuery({ queryKey: ["support", portal, "mine"], queryFn: () => listMine(portal), enabled: support.isSuccess });
  const [all, setAll] = useState(false);
  if (support.error) return <Page>{support.error instanceof NotSwitchedOn ? <><p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">Asking for help isn't switched on yet.</p><ContactLines contact={{ email: SUPPORT_EMAIL, phone: null, hours: null }} /></> : <Problem error={support.error} retry={() => void support.refetch()} />}</Page>;
  if (!support.data) return <Page><p role="status" className="text-sm text-muted-foreground">Loading…</p></Page>;
  const rows = mine.data ?? [];
  return <Page>
    {mine.error && <Problem error={mine.error} retry={() => void mine.refetch()} />}
    {rows.length > 0 && <section className="space-y-2">
      <h2 className="text-sm font-bold">Your questions</h2>
      <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">{rows.slice(0, all ? undefined : FIRST).map((q) => <li key={q.id}>
        <QuestionLink portal={portal} id={q.id} className="flex items-center gap-3 px-3 py-2.5 hover:bg-muted/60">
          <span className="min-w-0 flex-1"><span className={`block truncate text-sm ${q.unread ? "font-bold" : "font-medium"}`}>{q.subject}</span>
            <span className="block text-xs text-muted-foreground">{q.reference}, {formatDistanceToNow(parseISO(q.last_message_at), { addSuffix: true })}</span></span>
          {q.unread ? <Pill tone="primary"><span className="normal-case">New answer</span></Pill> : <Pill tone={STATUS_WORDS[q.status].tone}><span className="normal-case">{STATUS_WORDS[q.status].asker}</span></Pill>}
        </QuestionLink></li>)}</ul>
      {rows.length > FIRST && !all && <Button variant="outline" size="sm" onClick={() => setAll(true)}>Show all</Button>}
    </section>}
    <AskForm portal={portal} organizationId={organizationId} {...(screen ? { screen } : {})} />
    <ContactLines contact={support.data.contact} />
  </Page>;
}

const Page = ({ children }: { children: React.ReactNode }) => <div className="mx-auto max-w-2xl space-y-6">
  <header><h1 className="text-xl font-extrabold tracking-tight">Ask for help</h1><p className="text-sm text-muted-foreground">Only you and the support team can read what you write. Your colleagues can't.</p></header>{children}</div>;

function AskForm({ portal, organizationId, screen }: { portal: Portal; organizationId: string | null; screen?: string }) {
  const navigate = useNavigate();
  const cache = useQueryClient();
  const [topic, setTopic] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const ready = !!topic && subject.trim().length >= 3 && !!body.trim();

  async function send(e: FormEvent) {
    e.preventDefault();
    if (!ready || busy) return;
    if (!organizationId) { setError(new Error("Your account isn't linked to a company yet. Ask your administrator.")); return; }
    setBusy(true); setError(null);
    try {
      const { id } = await askQuestion(portal, organizationId, { topic, subject: subject.trim(), body: body.trim(), ...(screen ? { screen } : {}) });
      void cache.invalidateQueries({ queryKey: ["support", portal] });
      if (portal === "client") await navigate({ to: "/client/app/help/questions/$id", params: { id } }); else await navigate({ to: "/help/questions/$id", params: { id } });
    } catch (x) { setError(x as Error); } finally { setBusy(false); }
  }
  return <form onSubmit={send} className="space-y-4">
    <h2 className="text-sm font-bold">Ask a question</h2>
    <div className="space-y-1.5"><Label htmlFor="topic">What is it about?</Label>
      <select id="topic" required className="h-10 w-full rounded-md border border-input bg-background px-2 text-sm" value={topic} onChange={(e) => setTopic(e.target.value)}>
        <option value="" disabled>Choose one</option>{TOPICS.map((t) => <option key={t.key} value={t.key}>{t.title}</option>)}</select></div>
    <div className="space-y-1.5"><Label htmlFor="subject">Short title</Label><Input id="subject" required minLength={3} maxLength={120} value={subject} onChange={(e) => setSubject(e.target.value)} /></div>
    <div className="space-y-1.5"><Label htmlFor="body">Your question</Label><Textarea id="body" required rows={6} maxLength={4000} value={body} onChange={(e) => setBody(e.target.value)} placeholder="What were you trying to do, and what happened?" /><NoPasswords /></div>
    {screen && <p className="text-xs text-muted-foreground">We'll add the screen you came from: {screen}</p>}
    {error && <Problem error={error} />}
    <Button type="submit" className="w-full sm:w-auto" disabled={!ready || busy}>{busy ? "Sending…" : "Send question"}</Button>
  </form>;
}
