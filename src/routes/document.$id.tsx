import { createFileRoute } from "@tanstack/react-router";
import { ArrowLeft, Printer } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { pageMeta } from "@/lib/meta";
import { myOrganizationId } from "@/lib/live/api";
import { getSalesDocument, getFinanceSettings, clientGetFinanceDocument, type SalesDocumentDetail, type CompanyBranding, type BankAccount, type TemplateLayout } from "@/lib/live/finance";
import { DocumentRender, toRenderable, documentTitle } from "@/components/finance/DocumentRender";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const Route = createFileRoute("/document/$id")({
  head: () => pageMeta("Document — Spruceland", "Printable quotation, invoice or credit note."),
  validateSearch: (search: Record<string, unknown>): { portal?: "client" } => ({ portal: search["portal"] === "client" ? "client" : undefined }),
  component: PrintableDocument,
});

interface Loaded { doc: SalesDocumentDetail; company: CompanyBranding | null; banks: BankAccount[]; layout: TemplateLayout | undefined }

/** Print / Save-as-PDF view of one sales document. Staff load it through get_sales_document on the
 *  staff session; client portal users (?portal=client) through client_get_finance_document on the
 *  client session, which only returns their own sent or issued documents. */
function PrintableDocument() {
  const { id } = Route.useParams();
  const { portal } = Route.useSearch();
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!UUID.test(id)) { setError("Document not found."); return; }
    let live = true;
    (async () => {
      if (portal === "client") {
        const d = await clientGetFinanceDocument(id);
        return { doc: d, company: d.company, banks: d.bank_accounts, layout: d.template?.layout };
      }
      const org = await myOrganizationId();
      if (!org) throw new Error("Sign in to view this document.");
      const [d, s] = await Promise.all([getSalesDocument(org, id), getFinanceSettings(org)]);
      const t = d.template ?? s.templates.find((x) => x.is_default && (x.document_type === d.document_type || x.document_type === "all"));
      return { doc: d, company: s.company, banks: s.bank_accounts, layout: t?.layout };
    })().then((r) => { if (live) setData(r); }).catch((e) => { if (live) setError(e instanceof Error ? e.message : "This document is unavailable."); });
    return () => { live = false; };
  }, [id, portal]);

  useEffect(() => { if (data) document.title = `${documentTitle(data.doc, data.layout)} ${data.doc.number ?? "draft"} — ${data.doc.client_name}`; }, [data]);

  return (
    <div className="min-h-dvh bg-muted/30 px-4 py-6 print:bg-white print:p-0">
      <div className="mx-auto mb-4 flex max-w-3xl justify-between print:hidden">
        <button className="inline-flex items-center gap-1 text-sm text-muted-foreground" onClick={() => history.back()}><ArrowLeft className="h-4 w-4" />Back</button>
        <Button size="sm" disabled={!data} onClick={() => window.print()}><Printer className="mr-2 h-4 w-4" />Print / Save as PDF</Button>
      </div>
      <div className="mx-auto max-w-3xl rounded-xl border bg-white p-8 print:max-w-none print:rounded-none print:border-0 print:p-0">
        {error ? <p role="alert" className="text-center text-sm text-destructive">{error}</p>
          : !data ? <p className="text-center text-sm text-muted-foreground">Loading…</p>
          : <DocumentRender doc={toRenderable(data.doc)} company={data.company} banks={data.banks} layout={data.layout} />}
      </div>
    </div>
  );
}
