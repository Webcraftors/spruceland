import { useState, type ReactNode } from "react";
import { Link, useRouterState } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { guideForScreen, guidesFor, type Reader } from "@/lib/help/find";
import type { Guide } from "@/lib/help/types";
import { GuideFeedback } from "@/components/support/GuideFeedback";
import { AskLink } from "@/components/support/parts";
import { useSupport } from "@/components/support/use-support";
import { cleanScreen } from "@/lib/support/api";
import { GuideList, GuideView, type GuideLink } from "./GuideView";

/**
 * Opens the guide for the screen behind it in a side panel, so a half-filled form is not lost.
 * The guide is found by matching the address; no AI and no database. Guides download on first use.
 */
export function HelpButton({ load, reader, home, children }: { load: () => Promise<{ guides: Guide[] }>; reader: Reader; home: "/help" | "/client/app/help"; children: ReactNode }) {
  const portal = home === "/help" ? "staff" : "client";
  const unread = useSupport(portal).data?.unread ?? 0;
  const from = cleanScreen(useRouterState({ select: (s) => s.location.pathname }));
  const location = useRouterState({ select: (s) => s.location });
  const [open, setOpen] = useState(false);
  const [guides, setGuides] = useState<Guide[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [slug, setSlug] = useState<string | null>(null);

  const start = () => {
    setFailed(false);
    load().then((m) => {
      const mine = guidesFor(m.guides, reader);
      const tab = (location.search as { tab?: unknown }).tab;
      setGuides(mine);
      setSlug(guideForScreen(mine, location.pathname, typeof tab === "string" ? tab : undefined)?.slug ?? null);
    }).catch(() => setFailed(true));
  };
  const link: GuideLink = (to, label, className) => <button type="button" className={className} onClick={() => setSlug(to)}>{label}</button>;
  const guide = guides?.find((g) => g.slug === slug);

  return <Sheet open={open} onOpenChange={(o) => { setOpen(o); if (o) start(); }}>
    <SheetTrigger asChild>{children}</SheetTrigger>
    <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-md">
      <div className="flex h-14 shrink-0 items-center border-b border-border px-4 pr-12">
        {guide ? <Button variant="ghost" size="sm" className="-ml-2" onClick={() => setSlug(null)}><ArrowLeft className="mr-1 h-4 w-4" />All guides</Button> : <span className="font-bold">Help</span>}
        <Link to={home} onClick={() => setOpen(false)} className="ml-auto text-xs font-semibold text-primary hover:underline">Open help centre</Link>
      </div>
      <SheetTitle className="sr-only">Help</SheetTitle><SheetDescription className="sr-only">How to use this screen</SheetDescription>
      <div key={slug ?? "list"} className="flex-1 overflow-y-auto p-4 pb-10">
        {failed ? <div role="alert" className="space-y-3 text-sm"><p>Help could not be loaded. Check your connection and try again.</p><Button size="sm" variant="outline" onClick={start}>Try again</Button></div>
          : !guides ? <p role="status" className="text-sm text-muted-foreground">Loading…</p>
          : guide ? <GuideView guide={guide} guides={guides} link={link} footer={<GuideFeedback portal={portal} guide={guide.slug} />} /> : <GuideList guides={guides} link={link} />}
      </div>
      <div className="shrink-0 border-t border-border p-3" style={{ paddingBottom: "max(0.75rem, env(safe-area-inset-bottom))" }}>
        <Button asChild variant="outline" className="w-full"><AskLink portal={portal} {...(from ? { from } : {})} onClick={() => setOpen(false)}>{unread > 0 ? `Read your new answers (${unread})` : "Ask for help"}</AskLink></Button>
      </div>
    </SheetContent>
  </Sheet>;
}
