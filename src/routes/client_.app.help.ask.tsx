import { createFileRoute } from "@tanstack/react-router";
import { usePortalSession } from "@/components/portal/shared";
import { AskPage } from "@/components/support/AskPage";
import { cleanScreen } from "@/lib/support/api";
import { pageMeta } from "@/lib/meta";

export const Route = createFileRoute("/client_/app/help/ask")({
  validateSearch: (s: Record<string, unknown>): { from?: string } => { const from = cleanScreen(s["from"]); return from ? { from } : {}; },
  head: () => pageMeta("Ask for help — Spruceland Client Portal", "Ask Spruceland support a question."),
  component: ClientAskPage,
});

function ClientAskPage() {
  const { session } = usePortalSession();
  const { from } = Route.useSearch();
  return <AskPage portal="client" organizationId={session.clientId} {...(from ? { screen: from } : {})} />;
}
