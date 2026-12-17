import { LiveJobs } from "@/components/live/LiveJobs";
import { pageMeta } from "@/lib/meta";
import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

const searchSchema = z.object({
  view: z.enum(["kanban", "calendar", "grid", "tv"]).catch("kanban").optional(),
});

export const Route = createFileRoute("/_app/jobs/")({
  head: () => pageMeta("Jobs — Spruceland IQ", "Authorized breakdown and service jobs, technician progress and repair cards."),
  validateSearch: searchSchema,
  component: () => <div className="space-y-3"><h1 className="text-xl font-extrabold">Jobs</h1><LiveJobs /></div>,
});
