import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { GuideFeedback } from "@/components/support/GuideFeedback";
import { useSupport } from "@/components/support/use-support";
import { GuideView } from "@/components/help/GuideView";
import { guidesFor } from "@/lib/help/find";
import { pageMeta } from "@/lib/meta";
import { useSession } from "@/lib/session";

export const Route = createFileRoute("/_app/help/$slug")({
  loader: () => import("@/lib/help/staff").then((m) => m.guides),
  head: ({ loaderData, params }) => { const g = loaderData?.find((x) => x.slug === params.slug); return pageMeta(`${g?.title ?? "Help"} — Spruceland IQ`, g?.summary ?? "Step-by-step guides."); },
  component: HelpGuidePage,
});

function HelpGuidePage() {
  const { session } = useSession();
  const support = useSupport("staff");
  const { slug } = Route.useParams();
  const guides = guidesFor(Route.useLoaderData(), { ...session, canAnswer: !!support.data?.can_answer });
  const guide = guides.find((g) => g.slug === slug);
  return <div className="mx-auto max-w-2xl space-y-4">
    <Link to="/help" className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"><ArrowLeft className="h-3.5 w-3.5" />All guides</Link>
    {guide ? <GuideView key={slug} guide={guide} guides={guides} footer={<GuideFeedback portal="staff" guide={slug} />} link={(to, children, className) => <Link to="/help/$slug" params={{ slug: to }} className={className}>{children}</Link>} />
      : <p className="text-sm text-muted-foreground">There is no guide at this address for your account.</p>}
  </div>;
}
