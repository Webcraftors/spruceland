import { createFileRoute, Link } from "@tanstack/react-router";
import { Conversation } from "@/components/support/Conversation";
import { pageMeta } from "@/lib/meta";

export const Route = createFileRoute("/_app/help/questions/$id")({
  head: () => pageMeta("Your question — Spruceland IQ", "Your question to support and its answers."),
  component: StaffQuestionPage,
});

function StaffQuestionPage() {
  const { id } = Route.useParams();
  return <div className="mx-auto max-w-2xl space-y-4"><Link to="/help/ask" className="text-sm text-primary">Your questions</Link><Conversation key={id} portal="staff" id={id} /></div>;
}
