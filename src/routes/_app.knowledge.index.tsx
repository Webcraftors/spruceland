import { pageMeta } from "@/lib/meta";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";
import { BookOpen, Plus, Search } from "lucide-react";
import { useLive } from "@/lib/live/api";
import { LiveBlock, Pill } from "@/components/live/LiveBlock";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FormDialog } from "@/components/live/FormDialog";
import { listKnowledgeArticles, saveKnowledgeArticle, isMissingFunction, type KnowledgeSummary } from "@/lib/live/org-admin";

export const Route = createFileRoute("/_app/knowledge/")({
  head: () => pageMeta("Knowledge — Spruceland IQ", "Calibration procedures, indicator manuals and SOPs for STGL staff."),
  component: KnowledgePage,
});

/** Internal STGL knowledge base: calibration procedures and indicator manuals, searchable.
 *  Backed by migration 0011; until that is applied the list call reports the function as missing
 *  and a setup notice is shown instead of an error. */
function KnowledgePage() {
  const [search, setSearch] = useState("");
  const [applied, setApplied] = useState("");
  const [creating, setCreating] = useState(false);
  const { data, error, loading, reload } = useLive<KnowledgeSummary[]>(() => listKnowledgeArticles({ search: applied }), [applied]);
  const rows = data ?? [];

  if (error && isMissingFunction(error)) {
    return (
      <div className="space-y-3">
        <Header />
        <div className="rounded-xl border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
          <p className="font-semibold text-foreground">The knowledge base isn't installed in the database yet</p>
          <p className="mx-auto mt-1 max-w-lg">
            Apply migration <code className="rounded bg-muted px-1">0011_knowledge_base.sql</code> once the database is
            resumed and create the private <code className="rounded bg-muted px-1">knowledge-attachments</code> storage
            bucket. Articles, step-by-step procedures, attachments, full-text search, edit history and the correction
            queue are all built and waiting on it.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <Header />
      <form className="flex gap-1.5" onSubmit={(e) => { e.preventDefault(); setApplied(search.trim()); }}>
        <div className="relative flex-1 md:max-w-sm">
          <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input className="h-8 pl-8 text-xs" placeholder="Search procedures, indicators, error codes…" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <Button size="sm" type="submit">Search</Button>
        {applied && <Button size="sm" variant="ghost" type="button" onClick={() => { setSearch(""); setApplied(""); }}>Clear</Button>}
      </form>

      <LiveBlock
        title={applied ? `Results for "${applied}"` : "All articles"}
        hint="Calibration procedures, indicator manuals and SOPs. Internal to STGL — never shown in client portals."
        loading={loading} error={error} empty={!rows.length} onReload={reload}
        actions={<Button size="sm" onClick={() => setCreating(true)}><Plus className="mr-1 h-3.5 w-3.5" />New article</Button>}
      >
        <div className="grid gap-2 md:grid-cols-2">
          {rows.map((a) => (
            <Link key={a.id} to="/knowledge/$slug" params={{ slug: a.id }} className="rounded-lg border border-border bg-background p-3 hover:border-primary/50">
              <div className="flex items-start justify-between gap-2">
                <p className="text-sm font-semibold">{a.title}</p>
                <div className="flex shrink-0 gap-1">
                  {a.status !== "published" && <Pill tone={a.status === "draft" ? "warn" : "muted"}>{a.status}</Pill>}
                  {a.open_corrections > 0 && <Pill tone="bad">{a.open_corrections} flagged</Pill>}
                </div>
              </div>
              {a.summary && <p className="mt-1 line-clamp-2 text-[11px] text-muted-foreground">{a.summary}</p>}
              <p className="mt-1.5 text-[11px] text-muted-foreground">
                {a.category}{a.attachment_count > 0 ? ` · ${a.attachment_count} file${a.attachment_count === 1 ? "" : "s"}` : ""} · v{a.revision}
                {a.updated_by_name ? ` · ${a.updated_by_name}` : ""}
              </p>
            </Link>
          ))}
        </div>
      </LiveBlock>

      <FormDialog
        open={creating}
        title="New article"
        fields={[
          { name: "title", label: "Title", required: true },
          { name: "category", label: "Category", initial: "calibration" },
          { name: "summary", label: "Short summary" },
        ]}
        onClose={() => setCreating(false)}
        onSubmit={async (v) => {
          try {
            await saveKnowledgeArticle({ title: v.title, category: v.category || "general", summary: v.summary ?? "", body: "", status: "draft", note: "Created" });
            toast.success("Article created as a draft. Open it to write the steps.");
            reload();
          } catch (e) { toast.error(e instanceof Error ? e.message : "That didn't save."); }
        }}
      />
    </div>
  );
}

function Header() {
  return (
    <header>
      <h1 className="flex items-center gap-2 text-xl font-extrabold tracking-tight"><BookOpen className="h-6 w-6 text-primary" />Knowledge</h1>
      <p className="text-sm text-muted-foreground">Calibration procedures, indicator manuals and SOPs for STGL staff.</p>
    </header>
  );
}
