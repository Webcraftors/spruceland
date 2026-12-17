import { createFileRoute, Link } from "@tanstack/react-router";
import { Printer, ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { pageMeta } from "@/lib/meta";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { clientAuth } from "@/lib/client-auth";
import { readRepairCard, type RepairCard } from "@/lib/repair-records";
import { RepairCardContent } from "@/components/live/RepairRecord";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const Route = createFileRoute("/jobcard/$id")({
  head: ({ params }) => pageMeta(`Job card ${params.id} — Spruceland`, "Digital job card and service voucher for a completed Spruceland repair."),
  validateSearch: (search: Record<string, unknown>): { portal?: "client" | "staff" } => ({ portal: search["portal"] === "client" ? "client" : search["portal"] === "staff" ? "staff" : undefined }),
  component: JobCard,
});

function JobCard() {
  const { id } = Route.useParams();
  return UUID.test(id) ? <LiveJobCard id={id} /> : <PrintShell><p className="text-center text-sm text-muted-foreground">Job card not found.</p></PrintShell>;
}

function PrintShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-dvh bg-muted/30 py-6 px-4 print:bg-background print:p-0">
      <div className="max-w-2xl mx-auto mb-4 flex justify-between print:hidden">
        <Link to="/" className="inline-flex items-center gap-1 text-sm text-muted-foreground" onClick={e => { e.preventDefault(); history.back(); }}><ArrowLeft className="h-4 w-4" />Back</Link>
        <Button size="sm" onClick={() => window.print()}><Printer className="h-4 w-4 mr-2" />Print / Save as PDF</Button>
      </div>
      <div className="max-w-2xl mx-auto bg-card border border-border rounded-xl p-6 print:border-0">{children}</div>
    </div>
  );
}

function LiveJobCard({ id }: { id: string }) {
  const { portal } = Route.useSearch();
  const [card, setCard] = useState<RepairCard | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    readRepairCard(portal === "client" ? clientAuth : supabase, id)
      .then(c => { if (live) setCard(c); })
      .catch(() => { if (live) setError("This job card is unavailable, or your account is not allowed to view it."); });
    return () => { live = false; };
  }, [id, portal]);
  return <PrintShell>
    {error ? <p role="alert" className="text-center text-sm text-destructive">{error}</p>
      : !card ? <p className="text-center text-sm text-muted-foreground">Loading job card…</p>
      : <><RepairCardContent card={card} /><p className="mt-6 text-[10px] text-muted-foreground">Spruceland Technologies Group Ltd · Generated {new Date().toLocaleString()}</p></>}
  </PrintShell>;
}

