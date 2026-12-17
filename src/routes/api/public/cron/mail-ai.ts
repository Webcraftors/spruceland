import { createFileRoute } from "@tanstack/react-router";
import { authenticateCronRequest } from "@/integrations/supabase/cron-auth";

/** Scheduled AI pass over new email (sorting, clean-up flags, summaries, link suggestions). */
export const Route = createFileRoute("/api/public/cron/mail-ai")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const denied = await authenticateCronRequest(request);
        if (denied) return denied;
        const { runMailAi } = await import("@/server/mail-ai.server");
        try {
          return Response.json(await runMailAi());
        } catch (e) {
          console.error(e);
          return Response.json({ error: "mail AI pass failed" }, { status: 500 });
        }
      },
    },
  },
});
