import { createFileRoute } from "@tanstack/react-router";
export const Route = createFileRoute("/api/public/sage")({
  server: { handlers: { POST: async ({ request }) => {
    const { handleSage } = await import("@/server/sage.server");
    return handleSage(request);
  } } },
});
