import { createFileRoute, Link } from "@tanstack/react-router";
import { Conversation } from "@/components/support/Conversation";
import { pageMeta } from "@/lib/meta";

export const Route = createFileRoute("/client_/app/help/questions/$id")({
  head: () => pageMeta("Your question — Spruceland Client Portal", "Your question to support and its answers."),
  component: ClientQuestionPage,
});

function ClientQuestionPage() {
  const { id } = Route.useParams();
  return <div className="space-y-4"><Link to="/client/app/help/ask" className="text-sm text-primary">Your questions</Link><Conversation key={id} portal="client" id={id} /></div>;
}
