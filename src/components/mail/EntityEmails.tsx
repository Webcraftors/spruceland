import { Link } from "@tanstack/react-router";
import { Mail } from "lucide-react";
import { useLive, useMyOrganizationId } from "@/lib/live/api";
import { isMissingFunction } from "@/lib/live/org-admin";
import { LiveBlock, Pill } from "@/components/live/LiveBlock";
import { listEntityMail, type EntityType, type MailThreadRow } from "@/lib/live/mail";
import { CATEGORY_LABEL } from "@/lib/mail/parse";

/** "Emails" panel for Client 360, breakdown tickets, jobs and quotes/invoices: conversations linked to the record that the viewer may read. */
export function EntityEmails({ entityType, entityId, title = "Emails" }: { entityType: EntityType; entityId: string; title?: string }) {
  const { organizationId } = useMyOrganizationId();
  const { data, error, loading, reload } = useLive<MailThreadRow[]>(async () => (organizationId ? listEntityMail(organizationId, entityType, entityId) : []), [organizationId, entityType, entityId]);
  if (error && isMissingFunction(error)) return <p className="rounded-lg border border-dashed p-3 text-xs text-muted-foreground">Email threads need migration 0018_mail.sql, which is waiting for the database to resume.</p>;
  if (error && /permission|denied/i.test(error)) return null;
  return (
    <LiveBlock title={title} hint="Conversations linked to this record. Private ones only show for the people allowed to read them." loading={loading} error={error} empty={!data?.length} onReload={reload}>
      <ul className="divide-y text-xs">
        {data?.map((t) => (
          <li key={t.id} className="py-2">
            <Link to="/mail" search={{ thread: t.id }} className="block hover:underline">
              <span className="font-semibold"><Mail className="mr-1 inline h-3 w-3" />{t.subject || "(no subject)"}</span>
              <span className="ml-2 text-muted-foreground">{t.last_message_at ? new Date(t.last_message_at).toLocaleDateString("en-GB") : ""} · {t.message_count} message{t.message_count === 1 ? "" : "s"}</span>
            </Link>
            {(t.ai_summary || t.snippet) && <p className="mt-0.5 line-clamp-2 text-muted-foreground">{t.ai_summary || t.snippet}</p>}
            <div className="mt-1 flex gap-1">{t.ai_category && <Pill>{CATEGORY_LABEL[t.ai_category]}</Pill>}<Pill tone={t.status === "open" ? "primary" : "muted"}>{t.status}</Pill></div>
          </li>
        ))}
      </ul>
    </LiveBlock>
  );
}
