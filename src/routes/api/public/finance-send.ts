import { createFileRoute } from "@tanstack/react-router";
export const Route = createFileRoute("/api/public/finance-send")({
  server: { handlers: { POST: async ({ request }) => {
    const { handleFinanceSend } = await import("@/server/finance-send.server");
    return handleFinanceSend(request);
  } } },
});
