import { createFileRoute } from "@tanstack/react-router";
export const Route = createFileRoute("/api/public/assistant")({
  server: { handlers: { POST: async ({ request }) => {
    const { handleAssistant } = await import("@/server/assistant.server");
    return handleAssistant(request);
  } } },
});
