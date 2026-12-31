import { useState, type ReactNode } from "react";
import { AlertTriangle, Clock, Lightbulb, Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { groupsFor, pieces, searchGuides } from "@/lib/help/find";
import { PENDING_MIGRATIONS } from "@/lib/help/pending";
import type { Block, Guide } from "@/lib/help/types";

/** How a guide opens another one: a page link, or a swap inside the help panel. */
export type GuideLink = (slug: string, children: ReactNode, className: string) => ReactNode;

const NEED = { needed: "Needed", optional: "Optional", sometimes: "" } as const;

/** One guide. `guides` are the ones this reader has, so a link to any other shows as plain text. */
export function GuideView({ guide, guides, link, footer }: { guide: Guide; guides: readonly Guide[]; link: GuideLink; footer?: ReactNode }) {
  const find = (slug: string) => guides.find((g) => g.slug === slug);
  const T = ({ children }: { children: string }) => <>{pieces(children).map((p, i) =>
    p.bold ? <strong key={i} className="font-semibold text-foreground">{p.text}</strong>
      : p.slug && find(p.slug) ? <span key={i}>{link(p.slug, p.text, "text-primary underline underline-offset-2")}</span> : <span key={i}>{p.text}</span>)}</>;
  const next = (guide.next ?? []).flatMap((slug) => find(slug) ?? []);

  const draw = (b: Block) => {
    switch (b.kind) {
      case "text": return <p><T>{b.text}</T></p>;
      case "steps": return <><H>{b.title}</H><ol className="list-decimal space-y-2 pl-5 marker:font-semibold marker:text-primary">{b.steps.map((s, i) => <li key={i} className="pl-1"><T>{s}</T></li>)}</ol></>;
      case "fields": return <><H>{b.title}</H><dl className="divide-y divide-border rounded-lg border border-border">{b.fields.map((f) => (
        <div key={f.name} className="px-3 py-2"><dt className="flex flex-wrap items-baseline justify-between gap-x-3 font-semibold">{f.name}{NEED[f.need] && <span className="text-xs font-normal text-muted-foreground">{NEED[f.need]}</span>}</dt><dd className="text-muted-foreground"><T>{f.text}</T></dd></div>))}</dl></>;
      case "example": return <div className="rounded-lg bg-muted/60 p-3"><p className="font-semibold">Example: {b.title}</p><p className="mt-1"><T>{b.text}</T></p>
        {b.rows && <dl className="mt-2 space-y-1">{b.rows.map(([k, v]) => <div key={k} className="grid grid-cols-[2fr_3fr] gap-3"><dt className="text-muted-foreground">{k}</dt><dd>{v}</dd></div>)}</dl>}</div>;
      case "affects": return <><H>Who this affects</H><ul className="space-y-1.5">{b.affects.map((a) => <li key={a.who}><span className="font-semibold">{a.who}: </span><T>{a.what}</T></li>)}</ul></>;
      case "problems": return <><H>If something goes wrong</H><div className="divide-y divide-border rounded-lg border border-border">{b.problems.map((p) => <div key={p.says} className="px-3 py-2"><p className="font-semibold"><T>{p.says}</T></p><p className="text-muted-foreground"><T>{p.fix}</T></p></div>)}</div></>;
      case "tip": return <Note icon={Lightbulb} title="Tip"><T>{b.text}</T></Note>;
      case "warning": return <Note icon={AlertTriangle} title="Careful" strong><T>{b.text}</T></Note>;
    }
  };

  return <article className="space-y-5 text-sm leading-relaxed">
    <header className="space-y-2">
      <h1 className="text-xl font-extrabold tracking-tight">{guide.title}</h1>
      <p className="text-muted-foreground"><T>{guide.summary}</T></p>
      <p><span className="font-semibold">Who can do this: </span><T>{guide.who}</T></p>
      {guide.migration && PENDING_MIGRATIONS.includes(guide.migration) && <Note icon={Clock} title="Not switched on yet">This part is built, but it isn't running yet. Until it is, the screen shows a notice instead.</Note>}
    </header>
    {guide.body.map((b, i) => <section key={i} className="space-y-2">{draw(b)}</section>)}
    {next.length > 0 && <section className="space-y-2 border-t border-border pt-4"><H>Read next</H><ul className="space-y-1">{next.map((g) => <li key={g.slug}>{link(g.slug, g.title, "font-medium text-primary hover:underline")}</li>)}</ul></section>}
    {footer}
  </article>;
}

const H = ({ children }: { children: string }) => <h2 className="text-base font-bold">{children}</h2>;

function Note({ icon: Icon, title, strong, children }: { icon: typeof Clock; title: string; strong?: boolean; children: ReactNode }) {
  return <div className={`flex gap-2.5 rounded-lg border p-3 ${strong ? "border-destructive/40 bg-destructive/5" : "border-border bg-muted/40"}`}>
    <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${strong ? "text-destructive" : "text-primary"}`} aria-hidden />
    <div><span className="font-semibold">{title}. </span>{children}</div>
  </div>;
}

/** Search box and the list of guides, grouped by subject. */
export function GuideList({ guides, link }: { guides: readonly Guide[]; link: GuideLink }) {
  const [typed, setTyped] = useState("");
  const found = searchGuides(guides, typed);
  const row = (g: Guide) => <li key={g.slug}>{link(g.slug, <><span className="block text-sm font-semibold">{g.title}</span><span className="block text-xs text-muted-foreground">{g.summary}</span></>, "block w-full px-3 py-2.5 text-left hover:bg-muted/60")}</li>;
  const list = (items: readonly Guide[]) => <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">{items.map(row)}</ul>;
  return <div className="space-y-5">
    <div className="relative">
      <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
      <Input type="search" aria-label="Search guides" placeholder="What do you want to do?" className="h-11 pl-9" value={typed} onChange={(e) => setTyped(e.target.value)} />
    </div>
    {typed.trim() ? (found.length ? <section aria-live="polite">{list(found)}</section> : <p role="status" className="text-sm text-muted-foreground">No guide matches “{typed.trim()}”. Try fewer words, or the name of the button or page.</p>)
      : groupsFor(guides).map((s) => <section key={s.id} className="space-y-2"><h2 className="text-sm font-bold">{s.title}</h2>{list(s.guides)}</section>)}
  </div>;
}
