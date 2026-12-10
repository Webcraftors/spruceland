import { createFileRoute } from "@tanstack/react-router";
import { ClientSignIn } from "@/components/portal/ClientSignIn";
import { pageMeta } from "@/lib/meta";

export const Route = createFileRoute("/client")({
  head: () => pageMeta("Client sign-in — Spruceland IQ", "Secure account access for client administrators and assigned store teams."),
  component: () => <ClientSignIn />,
});
