import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useLive } from "@/lib/live/api";
import { isMissingFunction } from "@/lib/live/org-admin";
import { LiveBlock } from "@/components/live/LiveBlock";
import { getMyFinancePermissions, listSalesDocuments, getClientStatement, has, type FinancePermission, type SalesDocument, type Statement } from "@/lib/live/finance";
import { formatMoney } from "@/lib/finance/money";
import { DOCUMENT_LABELS } from "@/lib/finance/numbering";
import { StatusPill, DocumentDetail, DocumentEditor } from "@/components/finance/SalesDocuments";
import { StatementTable } from "@/components/finance/FinanceReports";
import { SetupNotice } from "@/components/finance/FinanceSettings";
import type { SalesDocumentType } from "@/lib/live/finance";

/** Client 360 → Commercial: this client's quotations, invoices, credit notes and statement, from the
 *  issuing organization's books (migrations 0013–0015). Hidden from people without finance access. */
export function ClientCommercial({ issuerOrganizationId, clientOrganizationId }: { issuerOrganizationId: string; clientOrganizationId: string }) {
  const perms = useLive<FinancePermission[]>(() => getMyFinancePermissions(issuerOrganizationId), [issuerOrganizationId]);
  const p = perms.data ?? [];
  const canView = has(p, "finance.documents.view");
  const docs = useLive<SalesDocument[]>(async () => (canView ? listSalesDocuments(issuerOrganizationId, { clientId: clientOrganizationId }) : []), [issuerOrganizationId, clientOrganizationId, canView]);
  const st = useLive<Statement | null>(async () => (canView ? getClientStatement(issuerOrganizationId, clientOrganizationId) : null), [issuerOrganizationId, clientOrganizationId, canView]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string; type: SalesDocumentType } | null>(null);

  if (perms.error && isMissingFunction(perms.error)) return <SetupNotice migration="0013_finance_foundation.sql" />;
  if (perms.loading && !perms.data) return <p className="text-xs text-muted-foreground">Loading…</p>;
  if (!canView) return <p className="rounded-xl border border-dashed p-6 text-center text-xs text-muted-foreground">Quotations and invoices for this client need a finance permission.</p>;
  if (docs.error && isMissingFunction(docs.error)) return <SetupNotice migration="0014_sales_documents_and_payments.sql" what="Quotations and invoices" />;
  const rows = docs.data ?? [];

  return (
    <div className="space-y-3">
      <LiveBlock title="Quotations, invoices and credit notes" loading={docs.loading} error={docs.error} empty={!rows.length} onReload={docs.reload}
        actions={<Link to="/financials" search={{ tab: "invoices" }} className="text-xs text-primary hover:underline">Open financials</Link>}>
        <table className="w-full text-xs"><tbody>{rows.map((d) => (
          <tr key={d.id} className="cursor-pointer border-t hover:bg-muted/40" onClick={() => setOpenId(d.id)}>
            <td className="py-1.5">{DOCUMENT_LABELS[d.document_type]} {d.number ?? "(draft)"}</td><td>{d.issue_date ?? "—"}</td>
            <td className="text-right tabular-nums">{formatMoney(Number(d.total), d.currency)}</td><td className="pl-2"><StatusPill doc={d} /></td>
          </tr>))}</tbody></table>
      </LiveBlock>
      <LiveBlock title="Statement (last 90 days)" loading={st.loading} error={st.error && !isMissingFunction(st.error) ? st.error : null} empty={!st.data} onReload={st.reload}>
        {st.data && <StatementTable s={st.data} />}
      </LiveBlock>
      {openId && <DocumentDetail organizationId={issuerOrganizationId} id={openId} permissions={p} onClose={() => setOpenId(null)} onEdit={(id, type) => { setOpenId(null); setEditing({ id, type }); }} onOpen={setOpenId} onChanged={docs.reload} />}
      {editing && <DocumentEditor organizationId={issuerOrganizationId} id={editing.id} type={editing.type} onClose={() => setEditing(null)} onSaved={(d) => { setEditing(null); docs.reload(); setOpenId(d.id); }} />}
    </div>
  );
}
