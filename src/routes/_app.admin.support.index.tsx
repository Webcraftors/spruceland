import { createFileRoute } from "@tanstack/react-router";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ContactEditor } from "@/components/support/ContactEditor";
import { GuideFeedbackList } from "@/components/support/GuideFeedback";
import { SupportDesk } from "@/components/support/SupportDesk";
import { Problem } from "@/components/support/parts";
import { useSupport } from "@/components/support/use-support";
import { pageMeta } from "@/lib/meta";

export const Route = createFileRoute("/_app/admin/support/")({
  head: () => pageMeta("Support — Spruceland IQ", "Questions from staff and clients."),
  loader: async () => { const [s, c] = await Promise.all([import("@/lib/help/staff"), import("@/lib/help/client")]); return Object.fromEntries([...c.guides, ...s.guides].map((g) => [g.slug, g.title])); },
  component: SupportPage,
});

function SupportPage() {
  const titles = Route.useLoaderData();
  const support = useSupport("staff");
  return <div className="mx-auto max-w-3xl space-y-4">
    <header><h1 className="text-xl font-extrabold tracking-tight md:text-2xl">Support</h1><p className="text-sm text-muted-foreground">Questions from staff and clients. Only the person who asked and the support team can read them.</p></header>
    {support.error ? <Problem error={support.error} retry={() => void support.refetch()} /> : !support.data ? <p role="status" className="text-sm text-muted-foreground">Loading…</p>
      : !support.data.can_answer ? <p className="text-sm text-muted-foreground">Your account doesn't answer support questions.</p>
      : <Tabs defaultValue="questions" className="space-y-3">
          <TabsList><TabsTrigger value="questions">Questions</TabsTrigger><TabsTrigger value="feedback">Guide feedback</TabsTrigger><TabsTrigger value="contact">Contact details</TabsTrigger></TabsList>
          <TabsContent value="questions"><SupportDesk /></TabsContent>
          <TabsContent value="feedback"><GuideFeedbackList titleOf={(slug) => titles[slug] ?? slug} /></TabsContent>
          <TabsContent value="contact"><ContactEditor /></TabsContent>
        </Tabs>}
  </div>;
}
