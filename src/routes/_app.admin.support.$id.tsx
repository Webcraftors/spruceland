import { createFileRoute, Link } from "@tanstack/react-router";
import { Conversation } from "@/components/support/Conversation";
import { pageMeta } from "@/lib/meta";

export const Route = createFileRoute("/_app/admin/support/$id")({
  head: () => pageMeta("Support question — Spruceland IQ", "Read and answer one question."),
  component: SupportQuestionPage,
});

function SupportQuestionPage() {
  const { id } = Route.useParams();
  return <div className="mx-auto max-w-2xl space-y-4"><Link to="/admin/support" className="text-sm text-primary">All questions</Link><Conversation key={id} portal="staff" id={id} /></div>;
}
