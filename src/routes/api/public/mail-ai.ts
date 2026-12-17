import { createFileRoute } from "@tanstack/react-router";
export const Route = createFileRoute("/api/public/mail-ai")({
  server: { handlers: { POST: async ({ request }) => {
    const { handleMailAiNow } = await import("@/server/mail-ai.server");
    return handleMailAiNow(request);
  } } },
});
