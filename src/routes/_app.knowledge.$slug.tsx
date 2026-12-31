import { pageMeta } from "@/lib/meta";
import { createFileRoute, Link, useParams } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";
import { format, parseISO } from "date-fns";
import { ArrowLeft, Paperclip, History, Flag, Save, Upload } from "lucide-react";
import { useLive } from "@/lib/live/api";
import { supabase } from "@/integrations/supabase/client";
import { LiveBlock, Pill } from "@/components/live/LiveBlock";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  getKnowledgeArticle, saveKnowledgeArticle, setKnowledgeArticleStatus, registerKnowledgeAttachment,
  archiveKnowledgeAttachment, submitKnowledgeCorrection, resolveKnowledgeCorrection,
  KNOWLEDGE_BUCKET, type KnowledgeArticle,
} from "@/lib/live/org-admin";
import { useAssistantRecord } from "@/lib/assistant/page-record";

/** The $slug parameter carries the article id. */
export const Route = createFileRoute("/_app/knowledge/$slug")({
  head: () => pageMeta("Article — Spruceland IQ", "Calibration procedure or manual for STGL staff."),
  component: ArticlePage,
});

function ArticlePage() {
  const { slug: articleId } = useParams({ from: "/_app/knowledge/$slug" });
  const { data: article, error, loading, reload } = useLive<KnowledgeArticle>(() => getKnowledgeArticle(articleId), [articleId]);
  useAssistantRecord(article ? { type: "knowledge_article", id: articleId, label: article.title } : null);
  const [editing, setEditing] = useState(false);

  if (loading && !article) return <p className="p-6 text-xs text-muted-foreground">Loading…</p>;
  if (error) return <p className="p-6 text-xs text-destructive">{error}</p>;
  if (!article) return null;

  return (
    <div className="space-y-3">
      <Link to="/knowledge" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"><ArrowLeft className="h-3.5 w-3.5" />Knowledge</Link>
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h1 className="text-xl font-extrabold tracking-tight">{article.title}</h1>
          <p className="text-xs text-muted-foreground">
            {article.category} · v{article.revision}
            {article.updated_by_name ? ` · last edited by ${article.updated_by_name}` : ""}
            {article.updated_at ? ` · ${format(parseISO(article.updated_at), "dd MMM yyyy")}` : ""}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Pill tone={article.status === "published" ? "ok" : article.status === "draft" ? "warn" : "muted"}>{article.status}</Pill>
          {article.can_manage && <Button size="sm" variant="outline" onClick={() => setEditing((e) => !e)}>{editing ? "Cancel" : "Edit"}</Button>}
          {article.can_manage && <StatusButton article={article} onDone={reload} />}
        </div>
      </header>

      <Tabs defaultValue="article">
        <TabsList className="flex-wrap">
          <TabsTrigger value="article">Procedure</TabsTrigger>
          <TabsTrigger value="files">Files {article.attachments.length > 0 && `(${article.attachments.length})`}</TabsTrigger>
          <TabsTrigger value="corrections">Corrections {article.corrections.filter((c) => c.status === "open").length > 0 && `(${article.corrections.filter((c) => c.status === "open").length})`}</TabsTrigger>
          <TabsTrigger value="history">History</TabsTrigger>
        </TabsList>

        <TabsContent value="article" className="mt-3">
          {editing
            ? <ArticleEditor article={article} onSaved={() => { setEditing(false); reload(); }} />
            : <article className="rounded-xl border border-border bg-card p-4">
                {article.summary && <p className="mb-3 text-sm text-muted-foreground">{article.summary}</p>}
                {article.body
                  ? <div className="whitespace-pre-wrap text-sm leading-relaxed">{article.body}</div>
                  : <p className="text-xs text-muted-foreground">No steps written yet.{article.can_manage ? " Use Edit to add the procedure." : ""}</p>}
              </article>}
        </TabsContent>

        <TabsContent value="files" className="mt-3"><Attachments article={article} onChanged={reload} /></TabsContent>
        <TabsContent value="corrections" className="mt-3"><Corrections article={article} onChanged={reload} /></TabsContent>
        <TabsContent value="history" className="mt-3">
          <LiveBlock title="Edit history" hint="Every saved revision is kept; corrections never overwrite earlier text." loading={false} error={null} empty={!article.revisions.length} onReload={reload}>
            <div className="space-y-1.5">
              {article.revisions.map((r) => (
                <div key={r.revision} className="flex items-center justify-between gap-2 rounded-lg border border-border bg-background p-2.5 text-xs">
                  <span><strong>v{r.revision}</strong>{r.note ? ` — ${r.note}` : ""}</span>
                  <span className="text-muted-foreground">{r.edited_by_name ?? "Unknown"} · {r.edited_at ? format(parseISO(r.edited_at), "dd MMM HH:mm") : ""}</span>
                </div>
              ))}
            </div>
          </LiveBlock>
        </TabsContent>
      </Tabs>
    </div>
  );
}

function StatusButton({ article, onDone }: { article: KnowledgeArticle; onDone: () => void }) {
  const next = article.status === "published" ? "archived" : "published";
  const go = () => {
    const reason = window.prompt(`Reason for marking this article ${next}?`)?.trim();
    if (!reason) return;
    setKnowledgeArticleStatus({ articleId: article.id, status: next, reason })
      .then(() => { toast.success(`Article ${next}.`); onDone(); })
      .catch((e) => toast.error(e instanceof Error ? e.message : "That didn't save."));
  };
  return <Button size="sm" variant={next === "published" ? "default" : "outline"} onClick={go}>{next === "published" ? "Publish" : "Archive"}</Button>;
}

function ArticleEditor({ article, onSaved }: { article: KnowledgeArticle; onSaved: () => void }) {
  const [title, setTitle] = useState(article.title);
  const [category, setCategory] = useState(article.category);
  const [summary, setSummary] = useState(article.summary ?? "");
  const [body, setBody] = useState(article.body ?? "");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    try {
      await saveKnowledgeArticle({ articleId: article.id, title, category, summary, body, status: article.status, note: note || "Edited" });
      toast.success("Saved as a new revision.");
      onSaved();
    } catch (e) { toast.error(e instanceof Error ? e.message : "That didn't save."); }
    finally { setBusy(false); }
  };

  return (
    <div className="space-y-2 rounded-xl border border-primary/30 bg-card p-3">
      <div className="grid gap-2 md:grid-cols-2">
        <Input className="h-8 text-xs" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Title" />
        <Input className="h-8 text-xs" value={category} onChange={(e) => setCategory(e.target.value)} placeholder="Category, e.g. calibration" />
      </div>
      <Input className="h-8 text-xs" value={summary} onChange={(e) => setSummary(e.target.value)} placeholder="Short summary" />
      <Textarea className="min-h-72 font-mono text-xs" value={body} onChange={(e) => setBody(e.target.value)} placeholder={"Write the procedure step by step, one step per line.\n\n1. Isolate the indicator and record the serial number.\n2. ..."} />
      <div className="flex flex-wrap items-center gap-2">
        <Input className="h-8 flex-1 text-xs" value={note} onChange={(e) => setNote(e.target.value)} placeholder="What changed in this revision?" />
        <Button size="sm" disabled={busy || !title.trim()} onClick={save}><Save className="mr-1 h-3.5 w-3.5" />{busy ? "Saving…" : "Save revision"}</Button>
      </div>
    </div>
  );
}

function Attachments({ article, onChanged }: { article: KnowledgeArticle; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);

  const upload = async (file: File) => {
    setBusy(true);
    try {
      const objectKey = `${article.id}/${crypto.randomUUID()}-${file.name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-100)}`;
      const { error } = await supabase.storage.from(KNOWLEDGE_BUCKET).upload(objectKey, file, { contentType: file.type, upsert: false });
      if (error) throw new Error(`Could not upload ${file.name}.`);
      await registerKnowledgeAttachment({ articleId: article.id, objectKey, fileName: file.name, mimeType: file.type, sizeBytes: file.size });
      toast.success(`${file.name} attached.`);
      onChanged();
    } catch (e) { toast.error(e instanceof Error ? e.message : "Upload failed."); }
    finally { setBusy(false); }
  };

  const open = async (objectKey: string) => {
    const { data, error } = await supabase.storage.from(KNOWLEDGE_BUCKET).createSignedUrl(objectKey, 600);
    if (error || !data) { toast.error("Could not open that file."); return; }
    window.open(data.signedUrl, "_blank", "noopener");
  };

  const archive = (id: string, name: string) => {
    const reason = window.prompt(`Reason for removing ${name}?`)?.trim();
    if (!reason) return;
    archiveKnowledgeAttachment({ attachmentId: id, reason })
      .then(() => { toast.success("File removed."); onChanged(); })
      .catch((e) => toast.error(e instanceof Error ? e.message : "That didn't save."));
  };

  return (
    <LiveBlock
      title="Attached files" hint="Manuals, wiring diagrams and certificates. Private storage — signed links expire after 10 minutes."
      loading={false} error={null} empty={!article.attachments.length} onReload={onChanged}
      actions={article.can_manage ? (
        <label className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-border px-2.5 py-1.5 text-xs font-semibold">
          <Upload className="h-3.5 w-3.5" />{busy ? "Uploading…" : "Upload"}
          <input type="file" className="hidden" disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); e.target.value = ""; }} />
        </label>
      ) : undefined}
    >
      <div className="space-y-2">
        {article.attachments.map((a) => (
          <div key={a.id} className="flex items-center justify-between gap-2 rounded-lg border border-border bg-background p-2.5 text-xs">
            <button className="flex min-w-0 items-center gap-2 text-left hover:text-primary" onClick={() => open(a.object_key)}>
              <Paperclip className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate font-medium">{a.file_name}</span>
              {a.size_bytes != null && <span className="shrink-0 text-muted-foreground">{Math.max(1, Math.round(a.size_bytes / 1024))} KB</span>}
            </button>
            {article.can_manage && <Button size="sm" variant="ghost" className="h-7 text-destructive" onClick={() => archive(a.id, a.file_name)}>Remove</Button>}
          </div>
        ))}
      </div>
    </LiveBlock>
  );
}

function Corrections({ article, onChanged }: { article: KnowledgeArticle; onChanged: () => void }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    try {
      await submitKnowledgeCorrection({ articleId: article.id, note });
      toast.success("Flagged for review. Thanks.");
      setNote("");
      onChanged();
    } catch (e) { toast.error(e instanceof Error ? e.message : "That didn't save."); }
    finally { setBusy(false); }
  };

  const resolve = (id: string, decision: "accepted" | "declined") => {
    const resolution = window.prompt(`Note for ${decision === "accepted" ? "accepting" : "declining"} this correction?`)?.trim();
    resolveKnowledgeCorrection({ correctionId: id, decision, note: resolution || undefined })
      .then(() => { toast.success(`Correction ${decision}.`); onChanged(); })
      .catch((e) => toast.error(e instanceof Error ? e.message : "That didn't save."));
  };

  return (
    <div className="space-y-3">
      <div className="space-y-2 rounded-xl border border-border bg-card p-3">
        <p className="flex items-center gap-1.5 text-sm font-bold"><Flag className="h-4 w-4 text-primary" />Something wrong or misleading?</p>
        <p className="text-[11px] text-muted-foreground">Any STGL staff member can flag an article. A manager reviews it and updates the procedure.</p>
        <div className="flex gap-1.5">
          <Input className="h-8 text-xs" value={note} onChange={(e) => setNote(e.target.value)} placeholder="What's wrong, and what should it say?" />
          <Button size="sm" disabled={busy || !note.trim()} onClick={submit}>Flag</Button>
        </div>
      </div>

      <LiveBlock title="Flagged corrections" hint="Open items first." loading={false} error={null} empty={!article.corrections.length} onReload={onChanged}>
        <div className="space-y-2">
          {article.corrections.map((c) => (
            <div key={c.id} className="rounded-lg border border-border bg-background p-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium">{c.note}</span>
                <div className="flex items-center gap-2">
                  <Pill tone={c.status === "open" ? "warn" : c.status === "accepted" ? "ok" : "muted"}>{c.status}</Pill>
                  {article.can_manage && c.status === "open" && (
                    <>
                      <Button size="sm" className="h-7" onClick={() => resolve(c.id, "accepted")}>Accept</Button>
                      <Button size="sm" variant="outline" className="h-7" onClick={() => resolve(c.id, "declined")}>Decline</Button>
                    </>
                  )}
                </div>
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">
                <History className="mr-1 inline h-3 w-3" />{c.submitted_by_name ?? "Staff"} · {c.created_at ? format(parseISO(c.created_at), "dd MMM HH:mm") : ""}
                {c.resolution_note ? ` · ${c.resolution_note}` : ""}
              </p>
            </div>
          ))}
        </div>
      </LiveBlock>
    </div>
  );
}
