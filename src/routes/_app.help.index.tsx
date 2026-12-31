import { createFileRoute, Link } from "@tanstack/react-router";
import { GuideList } from "@/components/help/GuideView";
import { AskLink } from "@/components/support/parts";
import { useSupport } from "@/components/support/use-support";
import { Button } from "@/components/ui/button";
import { guidesFor } from "@/lib/help/find";
import { pageMeta } from "@/lib/meta";
import { useSession } from "@/lib/session";

export const Route = createFileRoute("/_app/help/")({
  head: () => pageMeta("Help — Spruceland IQ", "Step-by-step guides for every screen you use."),
  loader: () => import("@/lib/help/staff").then((m) => m.guides),
  component: HelpPage,
});

function HelpPage() {
  const { session } = useSession();
  const support = useSupport("staff");
  return <div className="mx-auto max-w-3xl space-y-5">
    <header className="flex flex-wrap items-center justify-between gap-3"><div><h1 className="text-xl font-extrabold tracking-tight md:text-2xl">Help</h1><p className="text-sm text-muted-foreground">Step-by-step guides for the screens you use.</p></div><Button asChild variant="outline"><AskLink portal="staff">Ask for help</AskLink></Button></header>
    <GuideList guides={guidesFor(Route.useLoaderData(), { ...session, canAnswer: !!support.data?.can_answer })} link={(slug, children, className) => <Link to="/help/$slug" params={{ slug }} className={className}>{children}</Link>} />
  </div>;
}
