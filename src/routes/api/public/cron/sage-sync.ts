import { createFileRoute } from "@tanstack/react-router";
import { authenticateCronRequest } from "@/integrations/supabase/cron-auth";

export const Route = createFileRoute("/api/public/cron/sage-sync")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const denied = await authenticateCronRequest(request);
        if (denied) return denied;
        const { runScheduledSageSync } = await import("@/server/sage-cron.server");
        try {
          return Response.json(await runScheduledSageSync());
        } catch (e) {
          console.error(e);
          return Response.json({ error: "sage sync failed" }, { status: 500 });
        }
      },
    },
  },
});
