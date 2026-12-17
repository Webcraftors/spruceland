import { createFileRoute } from "@tanstack/react-router";
export const Route = createFileRoute("/api/public/sage-agent")({
  server: { handlers: { POST: async ({ request }) => {
    const { handleSageAgent } = await import("@/server/sage-agent.server");
    return handleSageAgent(request);
  } } },
});
