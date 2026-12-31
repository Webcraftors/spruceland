import { useEffect, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { format, parseISO } from "date-fns";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Pill } from "@/components/live/LiveBlock";
import { cn } from "@/lib/utils";
import { addMessage, closeQuestion, getQuestion, STATUS_WORDS, topicTitle, type Message, type Portal } from "@/lib/support/api";
import { NoPasswords, Problem } from "./parts";

const when = (at: string) => format(parseISO(at), "d MMM yyyy, HH:mm");

/** One question and its answers, for the person who asked and for the people who answer. */
export function Conversation({ portal, id }: { portal: Portal; id: string }) {
  const cache = useQueryClient();
  const question = useQuery({ queryKey: ["support", portal, "question", id], queryFn: () => getQuestion(portal, id), retry: false, refetchInterval: 30_000 });
  const q = question.data;
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  // Reading it cleared "new answer" in the database, so refresh the badges and lists.
  const count = q?.messages.length;
  useEffect(() => { if (count) { void cache.invalidateQueries({ queryKey: ["support", portal, "overview"] }); void cache.invalidateQueries({ queryKey: ["support", portal, "mine"] }); } }, [cache, portal, count]);

  async function run(action: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true); setError(null);
    try { await action(); await cache.invalidateQueries({ queryKey: ["support", portal] }); }
    catch (x) { setError(x as Error); } finally { setBusy(false); }
  }
  const write = (internal: boolean) => run(async () => { await addMessage(portal, id, body.trim(), internal); setBody(""); });

  if (!q) return question.error ? <Problem error={question.error} /> : <p role="status" className="text-sm text-muted-foreground">Loading…</p>;
  const words = STATUS_WORDS[q.status];
  return <div className="space-y-5">
    <header className="space-y-1">
      <h1 className="break-words text-xl font-extrabold tracking-tight">{q.subject}</h1>
      <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground"><Pill tone={words.tone}><span className="normal-case">{q.mine ? words.asker : words.support}</span></Pill>{q.reference}, {topicTitle(q.topic)}</p>
    </header>
    {q.asker && <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 rounded-lg border border-border bg-card p-3 text-sm">
      <Row name="Asked by" value={q.asker.name} /><Row name="Company" value={q.asker.organization} /><Row name="Role" value={q.asker.role} /><Row name="Email" value={q.asker.email} /><Row name="Screen" value={q.asker.screen} />
    </dl>}
    <ol className="space-y-3">{q.messages.map((m) => <Bubble key={m.id} m={m} mine={q.mine !== m.from_support} />)}</ol>
    {error && <Problem error={error} />}
    {q.erased ? <p className="text-sm text-muted-foreground">This account was deleted, so its text was removed.</p> : <form className="space-y-3" onSubmit={(e: FormEvent) => { e.preventDefault(); if (body.trim()) void write(false); }}>
      <div className="space-y-1.5"><Label htmlFor="message">{q.mine ? "Add a message" : "Your answer"}</Label><Textarea id="message" rows={4} maxLength={4000} value={body} onChange={(e) => setBody(e.target.value)} />
        {q.mine ? <NoPasswords /> : <p className="text-xs text-muted-foreground">The person who asked sees answers, but never internal notes.</p>}
        {q.mine && q.status === "closed" && <p className="text-xs text-muted-foreground">Writing here opens the question again.</p>}</div>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy || !body.trim()}>{q.mine ? "Send message" : "Send answer"}</Button>
        {!q.mine && <Button type="button" variant="outline" disabled={busy || !body.trim()} onClick={() => void write(true)}>Save internal note</Button>}
        {q.status !== "closed" && <Button type="button" variant="ghost" disabled={busy} onClick={() => void run(() => closeQuestion(portal, id))}>Close question</Button>}
      </div>
    </form>}
  </div>;
}

const Row = ({ name, value }: { name: string; value: string | null }) => (value ? <><dt className="text-muted-foreground">{name}</dt><dd className="min-w-0 break-words">{value}</dd></> : null);

function Bubble({ m, mine }: { m: Message; mine: boolean }) {
  return <li className={cn("max-w-[90%] rounded-lg border p-3 text-sm", m.internal ? "ml-auto border-dashed border-border bg-muted/50" : mine ? "ml-auto border-primary/20 bg-primary/10" : "border-border bg-card")}>
    <p className="mb-1 text-xs text-muted-foreground">{m.internal && <strong className="text-foreground">Internal note. </strong>}{m.from_support ? (m.author ? `${m.author}, support` : "Support") : (m.author ?? "Deleted account")}, {when(m.created_at)}</p>
    <p className="whitespace-pre-wrap break-words">{m.body}</p>
  </li>;
}
