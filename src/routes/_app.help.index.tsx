import { createFileRoute, Link } from "@tanstack/react-router";
import { GuideList } from "@/components/help/GuideView";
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
  return <div className="mx-auto max-w-3xl space-y-5">
    <header><h1 className="text-xl font-extrabold tracking-tight md:text-2xl">Help</h1><p className="text-sm text-muted-foreground">Step-by-step guides for the screens you use.</p></header>
    <GuideList guides={guidesFor(Route.useLoaderData(), session ?? {})} link={(slug, children, className) => <Link to="/help/$slug" params={{ slug }} className={className}>{children}</Link>} />
  </div>;
}
