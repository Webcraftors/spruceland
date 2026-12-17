import { pageMeta } from "@/lib/meta";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { Mail } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useLive, useMyOrganizationId } from "@/lib/live/api";
import { isMissingFunction } from "@/lib/live/org-admin";
import { SetupNotice } from "@/components/finance/FinanceSettings";
import { MailInbox } from "@/components/mail/MailInbox";
import { MailSettings } from "@/components/mail/MailSettings";
import { getMailSettings, has, type MailSettingsBundle } from "@/lib/live/mail";

export const Route = createFileRoute("/_app/mail")({
  head: () => pageMeta("Mail — Spruceland IQ", "STGL email conversations, linked to clients, jobs and documents."),
  validateSearch: (s: Record<string, unknown>): { thread?: string; tab?: "inbox" | "settings" } => ({
    thread: typeof s["thread"] === "string" && /^[0-9a-f-]{36}$/i.test(s["thread"]) ? s["thread"] : undefined,
    tab: s["tab"] === "settings" ? "settings" : undefined,
  }),
  component: MailPage,
});

/** Centralized email (migration 0018). What each person sees is decided by the database: shared and
 *  personal mailboxes for mail.view, private conversations only for the people allowed, technicians
 *  only mail linked to their own jobs. The app never sends mail; replies open the person's own mail. */
function MailPage() {
  const { organizationId, loading } = useMyOrganizationId();
  const navigate = useNavigate();
  const { thread, tab } = Route.useSearch();
  const bundle = useLive<MailSettingsBundle | null>(async () => (organizationId ? getMailSettings(organizationId) : null), [organizationId]);

  if (loading || (bundle.loading && !bundle.data)) return <Shell><p className="text-sm text-muted-foreground">Loading…</p></Shell>;
  if (!organizationId) return <Shell><p className="text-sm text-muted-foreground">No organization found for this account.</p></Shell>;
  if (bundle.error && isMissingFunction(bundle.error)) return <Shell><SetupNotice migration="0018_mail.sql" what="Mail" /></Shell>;
  if (bundle.error) return <Shell><p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">{/permission/i.test(bundle.error) ? "You don't have access to email. Ask an Owner to give your role a mail permission." : bundle.error}</p></Shell>;
  const b = bundle.data!;
  const showSettings = has(b.permissions, "mail.settings.manage") || has(b.permissions, "mail.link");
  const active = tab === "settings" && showSettings ? "settings" : "inbox";

  return (
    <Shell>
      <Tabs value={active} onValueChange={(v) => void navigate({ to: "/mail", search: { tab: v === "settings" ? "settings" : undefined } })}>
        {showSettings && <TabsList><TabsTrigger value="inbox">Conversations</TabsTrigger><TabsTrigger value="settings">Settings</TabsTrigger></TabsList>}
        <TabsContent value="inbox" className="mt-3">
          <MailInbox organizationId={organizationId} bundle={b} threadId={thread ?? null} onOpen={(id) => void navigate({ to: "/mail", search: { thread: id ?? undefined } })} />
        </TabsContent>
        <TabsContent value="settings" className="mt-3"><MailSettings organizationId={organizationId} bundle={b} onSaved={() => void bundle.reload()} /></TabsContent>
      </Tabs>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="space-y-3">
      <header>
        <h1 className="flex items-center gap-2 text-xl font-extrabold tracking-tight"><Mail className="h-6 w-6 text-primary" />Mail</h1>
        <p className="text-sm text-muted-foreground">Every STGL mailbox in one place, linked to clients, jobs and documents. Replies go out from your own mail.</p>
      </header>
      {children}
    </div>
  );
}
