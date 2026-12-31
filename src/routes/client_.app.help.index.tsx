import { createFileRoute, Link } from "@tanstack/react-router";
import { GuideList } from "@/components/help/GuideView";
import { usePortalSession } from "@/components/portal/shared";
import { AskLink } from "@/components/support/parts";
import { Button } from "@/components/ui/button";
import { guidesFor } from "@/lib/help/find";
import { pageMeta } from "@/lib/meta";

export const Route = createFileRoute("/client_/app/help/")({
  head: () => pageMeta("Help — Spruceland Client Portal", "Step-by-step guides to the client portal."),
  loader: () => import("@/lib/help/client").then((m) => m.guides),
  component: ClientHelpPage,
});

function ClientHelpPage() {
  const { session } = usePortalSession();
  return <div className="space-y-5">
    <header className="flex flex-wrap items-center justify-between gap-3"><div><h1 className="text-xl font-extrabold">Help</h1><p className="text-xs text-muted-foreground">Step-by-step guides to the portal.</p></div><Button asChild variant="outline"><AskLink portal="client">Ask for help</AskLink></Button></header>
    <GuideList guides={guidesFor(Route.useLoaderData(), { canInvite: !!session.canInvite })} link={(slug, children, className) => <Link to="/client/app/help/$slug" params={{ slug }} className={className}>{children}</Link>} />
  </div>;
}
