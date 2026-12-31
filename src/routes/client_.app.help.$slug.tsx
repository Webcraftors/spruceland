import { createFileRoute, Link } from "@tanstack/react-router";
import { GuideFeedback } from "@/components/support/GuideFeedback";
import { GuideView } from "@/components/help/GuideView";
import { usePortalSession } from "@/components/portal/shared";
import { guidesFor } from "@/lib/help/find";
import { pageMeta } from "@/lib/meta";

export const Route = createFileRoute("/client_/app/help/$slug")({
  loader: () => import("@/lib/help/client").then((m) => m.guides),
  head: ({ loaderData, params }) => { const g = loaderData?.find((x) => x.slug === params.slug); return pageMeta(`${g?.title ?? "Help"} — Spruceland Client Portal`, g?.summary ?? "Step-by-step guides."); },
  component: ClientGuidePage,
});

function ClientGuidePage() {
  const { session } = usePortalSession();
  const { slug } = Route.useParams();
  const guides = guidesFor(Route.useLoaderData(), { canInvite: !!session.canInvite });
  const guide = guides.find((g) => g.slug === slug);
  return <div className="space-y-4">
    <Link to="/client/app/help" className="text-sm text-primary">All guides</Link>
    {guide ? <GuideView key={slug} guide={guide} guides={guides} footer={<GuideFeedback portal="client" guide={slug} />} link={(to, children, className) => <Link to="/client/app/help/$slug" params={{ slug: to }} className={className}>{children}</Link>} />
      : <p className="text-sm text-muted-foreground">There is no guide at this address for your account.</p>}
  </div>;
}
