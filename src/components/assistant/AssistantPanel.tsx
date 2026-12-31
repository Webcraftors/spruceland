import { useEffect, useRef, useState } from "react";
import { useRouterState } from "@tanstack/react-router";
import { Sparkles, Send, Paperclip, X, Plus, Check, Ban, Archive, History } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import { currentRecord } from "@/lib/assistant/page-record";
import { askAssistant, decideAssistantAction, listConversations, getConversation, archiveConversation, toDisplay, readAttachment,
  type AssistantPortal, type DisplayItem, type SessionClient, type Attachment, type ConversationSummary } from "@/lib/assistant/client";

/**
 * The assistant side panel, mounted once per portal shell. It sends the person's question with what
 * page and record are open; lookups happen on the server as that person. Read-only for now: change cards
 * appear only once a change tool is released (RELEASED_WRITE_TOOLS).
 */
export function AssistantPanel({ portal, organizationId, client, className }: { portal: AssistantPortal; organizationId: string | null; client: SessionClient; className?: string }) {
  const [open, setOpen] = useState(false);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [items, setItems] = useState<DisplayItem[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [attachment, setAttachment] = useState<Attachment | null>(null);
  const [history, setHistory] = useState<ConversationSummary[] | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const path = useRouterState({ select: (r) => r.location.pathname });

  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth" }); }, [items, busy]);
  if (!organizationId) return null;

  const push = (...x: DisplayItem[]) => setItems((cur) => [...cur, ...x]);
  const send = async () => {
    const message = text.trim();
    if (!message || busy) return;
    setText(""); setBusy(true);
    push({ kind: "user", text: message, attachment: attachment?.name });
    const sentAttachment = attachment; setAttachment(null);
    try {
      const r = await askAssistant(client, { organizationId, portal, conversationId, message, attachment: sentAttachment, page: capturePage(path) });
      setConversationId(r.conversationId);
      push({ kind: "assistant", text: r.reply }, ...r.actions.map((a) => ({ kind: "action" as const, id: a.id, summary: a.summary, status: a.status })));
    } catch (e) {
      push({ kind: "error", text: e instanceof Error ? e.message : "The assistant could not answer." });
    } finally { setBusy(false); }
  };

  const decide = async (id: string, decision: "confirm" | "reject") => {
    setItems((cur) => cur.map((i) => (i.kind === "action" && i.id === id ? { ...i, status: "working" } : i)));
    try {
      const r = await decideAssistantAction(client, { organizationId, portal, actionId: id, decision });
      setItems((cur) => cur.map((i) => (i.kind === "action" && i.id === id ? { ...i, status: r.status, error: r.error ?? null, result: r.result ?? null } : i)));
    } catch (e) {
      setItems((cur) => cur.map((i) => (i.kind === "action" && i.id === id ? { ...i, status: "pending", error: e instanceof Error ? e.message : "Failed" } : i)));
    }
  };

  const openHistory = async () => {
    setShowHistory((v) => !v);
    try { setHistory(await listConversations(client, organizationId, portal)); } catch { setHistory([]); }
  };
  const load = async (id: string) => {
    setShowHistory(false); setBusy(true);
    try { const c = await getConversation(client, id); setConversationId(id); setItems(toDisplay(c)); }
    catch (e) { push({ kind: "error", text: e instanceof Error ? e.message : "Could not open that conversation." }); }
    finally { setBusy(false); }
  };
  const fresh = () => { setConversationId(null); setItems([]); setShowHistory(false); };

  const suggestions = portal === "client"
    ? ["What tickets are open for our sites?", "When is our next ZMA verification due?", "How do I report a broken scale?", "Do we have unpaid invoices?"]
    : ["What needs my attention today?", "Which invoices are overdue?", "Explain this page", "Which completed jobs haven't been invoiced?"];

  return (
    <>
      <button onClick={() => setOpen(true)} aria-label="Open the assistant"
        className={cn("fixed z-40 flex h-12 items-center gap-2 rounded-full bg-primary px-4 text-sm font-semibold text-primary-foreground shadow-lg print:hidden", className ?? "bottom-5 right-5")}>
        <Sparkles className="h-4 w-4" /><span className="hidden sm:inline">Assistant</span>
      </button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-md">
          <SheetHeader className="flex-row items-center justify-between space-y-0 border-b p-3">
            <SheetTitle className="flex items-center gap-2 text-base"><Sparkles className="h-4 w-4 text-primary" />Assistant</SheetTitle>
            <div className="mr-8 flex gap-1">
              <Button size="icon" variant="ghost" className="h-8 w-8" aria-label="Past conversations" onClick={() => void openHistory()}><History className="h-4 w-4" /></Button>
              <Button size="icon" variant="ghost" className="h-8 w-8" aria-label="New conversation" onClick={fresh}><Plus className="h-4 w-4" /></Button>
            </div>
          </SheetHeader>
          {showHistory && (
            <div className="max-h-60 overflow-y-auto border-b p-2 text-sm">
              {history === null ? <p className="text-xs text-muted-foreground">Loading…</p> : history.length === 0 ? <p className="text-xs text-muted-foreground">No past conversations.</p> :
                history.map((h) => (
                  <div key={h.id} className="flex items-center justify-between gap-2 rounded px-2 py-1 hover:bg-muted">
                    <button className="min-w-0 flex-1 truncate text-left" onClick={() => void load(h.id)}>{h.title}</button>
                    <Button size="icon" variant="ghost" className="h-7 w-7" aria-label="Archive" onClick={async () => { await archiveConversation(client, h.id).catch(() => undefined); setHistory((x) => x?.filter((y) => y.id !== h.id) ?? null); if (conversationId === h.id) fresh(); }}><Archive className="h-3.5 w-3.5" /></Button>
                  </div>))}
            </div>)}
          <div className="flex-1 space-y-3 overflow-y-auto p-3 text-sm">
            {items.length === 0 && (
              <div className="space-y-3 text-muted-foreground">
                <p>{portal === "client" ? "Ask about your tickets, equipment, schedule, quotations and invoices, or how to use the portal. I can look things up; I can't change anything." : "Ask about jobs, breakdowns, equipment, stock, finance, or how to do something in the app. I look things up with your own permissions; I can't change anything."}</p>
                <div className="flex flex-wrap gap-1.5">{suggestions.map((s) => <button key={s} className="rounded-full border px-2.5 py-1 text-xs hover:bg-muted" onClick={() => setText(s)}>{s}</button>)}</div>
              </div>)}
            {items.map((i, n) => <Item key={n} item={i} onDecide={decide} />)}
            {busy && <p className="animate-pulse text-xs text-muted-foreground">Looking into it…</p>}
            <div ref={endRef} />
          </div>
          <div className="border-t p-2">
            {attachment && <div className="mb-1 flex items-center justify-between rounded bg-muted px-2 py-1 text-xs"><span className="truncate">{attachment.name}</span><button aria-label="Remove attachment" onClick={() => setAttachment(null)}><X className="h-3.5 w-3.5" /></button></div>}
            <div className="flex items-end gap-1.5">
              <input ref={fileRef} type="file" className="hidden" accept="application/pdf,image/png,image/jpeg,image/gif,image/webp,text/plain,text/csv"
                onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ""; if (!f) return; try { setAttachment(await readAttachment(f)); } catch (err) { push({ kind: "error", text: err instanceof Error ? err.message : "Could not read that file." }); } }} />
              <Button size="icon" variant="ghost" className="h-9 w-9 shrink-0" aria-label="Attach a file" onClick={() => fileRef.current?.click()}><Paperclip className="h-4 w-4" /></Button>
              <Textarea rows={2} className="min-h-9 resize-none text-sm" placeholder="Ask anything…" value={text} onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(); } }} />
              <Button size="icon" className="h-9 w-9 shrink-0" aria-label="Send" disabled={busy || !text.trim()} onClick={() => void send()}><Send className="h-4 w-4" /></Button>
            </div>
            <p className="mt-1 text-[10px] text-muted-foreground">The assistant can make mistakes. Check important figures. What you send, the record you have open and what is looked up go to the assistant's AI provider (Anthropic).</p>
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}

function Item({ item, onDecide }: { item: DisplayItem; onDecide: (id: string, d: "confirm" | "reject") => void }) {
  if (item.kind === "user") return <div className="ml-8 rounded-lg bg-primary/10 p-2 whitespace-pre-wrap">{item.text}{item.attachment && <p className="mt-1 text-[11px] text-muted-foreground">📎 {item.attachment}</p>}</div>;
  if (item.kind === "assistant") return <div className="mr-4 whitespace-pre-wrap">{item.text}</div>;
  if (item.kind === "note") return <p className="text-center text-[11px] text-muted-foreground">{item.text}</p>;
  if (item.kind === "error") return <p role="alert" className="rounded-md bg-destructive/10 p-2 text-xs text-destructive">{item.text}</p>;
  const pending = item.status === "pending";
  return (
    <div className="rounded-lg border border-primary/40 p-2">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-primary">Proposed change</p>
      <p className="mt-0.5">{item.summary}</p>
      {item.error && <p className="mt-1 text-xs text-destructive">{item.error}</p>}
      {item.status === "executed" && <p className="mt-1 text-xs text-primary">Done{item.result && typeof item.result === "object" && "number" in item.result && item.result["number"] ? `: ${String(item.result["number"])}` : ""}.</p>}
      {item.status === "rejected" && <p className="mt-1 text-xs text-muted-foreground">Declined. Nothing was changed.</p>}
      {item.status === "expired" && <p className="mt-1 text-xs text-muted-foreground">Expired. Nothing was changed.</p>}
      {item.status === "failed" && !item.error && <p className="mt-1 text-xs text-destructive">It didn't go through. Nothing was changed.</p>}
      {(pending || item.status === "working") && <div className="mt-2 flex gap-1.5">
        <Button size="sm" className="h-7" disabled={!pending} onClick={() => onDecide(item.id, "confirm")}><Check className="mr-1 h-3.5 w-3.5" />Confirm</Button>
        <Button size="sm" variant="outline" className="h-7" disabled={!pending} onClick={() => onDecide(item.id, "reject")}><Ban className="mr-1 h-3.5 w-3.5" />Don't do it</Button>
      </div>}
    </div>
  );
}

/** What the person is looking at: the route, the page title, the open record, and the visible text (which
 *  the server passes to the model only when the question needs it). */
function capturePage(path: string) {
  const main = document.querySelector("main") ?? document.body;
  return { path, title: document.title.slice(0, 300), ...currentRecord(), text: (main as HTMLElement).innerText.slice(0, 12000) };
}
