import { createFileRoute } from "@tanstack/react-router";
export const Route = createFileRoute("/api/public/mail-inbound")({
  server: { handlers: { POST: async ({ request }) => {
    const { handleMailInbound } = await import("@/server/mail-inbound.server");
    return handleMailInbound(request);
  } } },
});
