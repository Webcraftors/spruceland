import { createFileRoute } from "@tanstack/react-router";
import { AskPage } from "@/components/support/AskPage";
import { useMyOrganizationId } from "@/lib/live/api";
import { cleanScreen } from "@/lib/support/api";
import { pageMeta } from "@/lib/meta";

export const Route = createFileRoute("/_app/help/ask")({
  validateSearch: (s: Record<string, unknown>): { from?: string } => { const from = cleanScreen(s["from"]); return from ? { from } : {}; },
  head: () => pageMeta("Ask for help — Spruceland IQ", "Ask the support team a question."),
  component: StaffAskPage,
});

function StaffAskPage() {
  const { organizationId } = useMyOrganizationId();
  const { from } = Route.useSearch();
  return <AskPage portal="staff" organizationId={organizationId} {...(from ? { screen: from } : {})} />;
}
