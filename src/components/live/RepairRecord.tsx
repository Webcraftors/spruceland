import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { FileText, RefreshCw, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { validateSignOff } from "@/domain/ticket-workflow";
import { readBreakdown, listReportMedia, type BreakdownRecord, type RepairClient, type RepairCard } from "@/lib/repair-records";
import { useAssistantRecord } from "@/lib/assistant/page-record";

export function RepairCardContent({ card }: { card: RepairCard }) {
  const s = card.snapshot;
  const rows = [
    ["Client", s["client"]?.["name"]], ["Store", s["location"]?.["name"]],
    ["Equipment", s["equipment"]?.["name"]], ["Serial number", s["equipment"]?.["serial_number"]],
    ["Job", s["job"]?.["reference"]], ["Technician", s["technician"]?.["name"]],
    ["On site", s["timestamps"]?.["started_at"]], ["Service date", card.service_date],
    ["Fault identified", card.fault_identified], ["Work carried out", card.work_carried_out],
    ["Repair outcome", card.repair_outcome.replaceAll("_", " ")], ["Recommendations", card.recommendations],
    ["Technician sign-off method", card.signature_method], ["Paper card", card.physical_card_reference],
    ["Client approval", card.client_approval ? `${card.client_approval.full_name} · ID ${card.client_approval.employee_ref} · ${new Date(card.client_approval.approved_at).toLocaleString()}${card.client_approval.approved_by_account ? ` · signed in as ${card.client_approval.approved_by_account}` : ""}` : "Awaiting client approval"],
  ];
  return <article className="space-y-4">
    <header className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-3">
      <img src="/spruceland-logo.png" alt="Spruceland Technologies" className="h-10 w-auto" />
      <div><h2 className="text-base font-bold">{card.reference}</h2><p className="text-xs text-muted-foreground">Revision {card.revision}{card.is_superseded ? " · Superseded" : ""}</p></div>
    </header>
    <dl className="divide-y divide-border text-sm">{rows.filter(([, value]) => value).map(([label, value]) => <div key={label} className="grid grid-cols-[minmax(90px,1fr)_2fr] gap-3 py-2"><dt className="text-muted-foreground">{label}</dt><dd className="min-w-0 whitespace-pre-wrap break-words">{value}</dd></div>)}</dl>
    {card.signature_method === "digital" && card.signature_data && <div className="space-y-1"><p className="text-xs text-muted-foreground">Client signature</p><img src={card.signature_data} alt={`Signature of ${card.client_representative_name ?? "client representative"}`} className="h-28 max-w-full rounded-md border border-border bg-background object-contain p-2" /></div>}
  </article>;
}

export function ReportMedia({ client, id }: { client: RepairClient; id: string }) {
  const [media, setMedia] = useState<Awaited<ReturnType<typeof listReportMedia>>>([]);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { let live = true; listReportMedia(client, id).then(m => { if (live) { setMedia(m); setError(null); } }).catch(() => { if (live) setError("Attachments could not be loaded. Refresh to retry."); }); return () => { live = false; }; }, [client, id]);
  return <section className="space-y-2"><h2 className="text-sm font-bold">Photos & videos</h2>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {!error && !media.length && <p className="text-xs text-muted-foreground">No attachments.</p>}
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">{media.map(m => <div key={m.url} className="min-w-0 space-y-1">
      {m.video ? <video src={m.url} controls preload="metadata" className="aspect-video w-full rounded-lg bg-muted" /> : <a href={m.url} target="_blank" rel="noreferrer"><img src={m.url} alt={m.name} className="aspect-video w-full rounded-lg border border-border object-contain" /></a>}
      <p className="truncate text-xs text-muted-foreground">{m.name}</p>
    </div>)}</div>
  </section>;
}

export function LiveBreakdownDetail({ client, id, employee }: { client: RepairClient; id: string; employee?: { name: string; employeeRef: string } }) {
  const [record, setRecord] = useState<BreakdownRecord | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function reload() { try { setRecord(await readBreakdown(client, id)); setError(null); } catch (e) { setError(e instanceof Error ? e.message : "Report unavailable."); } }
  useEffect(() => { void reload(); }, [client, id]);
  useAssistantRecord(record ? { type: "breakdown", id, label: `${record.reference} ${record.equipment_name ?? ""}` } : null);
  if (error) return <div className="space-y-3"><p role="alert" className="text-sm text-destructive">{error}</p><Button variant="outline" onClick={reload}>Retry</Button></div>;
  if (!record) return <p className="text-sm text-muted-foreground">Loading report…</p>;
  return <div className="space-y-5">
    <header className="flex items-start justify-between gap-3"><div><p className="font-mono text-xs text-muted-foreground">{record.reference}</p><h1 className="text-xl font-extrabold">{record.fault_category ?? "Breakdown"}</h1><p className="text-sm capitalize text-primary">{record.status.replaceAll("_", " ")}</p></div><Button size="icon" variant="outline" aria-label="Refresh report" onClick={reload}><RefreshCw className="h-4 w-4" /></Button></header>
    <section className="space-y-2 text-sm"><p className="text-muted-foreground">{record.location_name} · {record.equipment_name}</p><p className="whitespace-pre-wrap">{record.fault_description}</p><p className="text-xs text-muted-foreground">Reported by {record.contact_name ?? "Store user"} · {new Date(record.reported_at).toLocaleString()}</p>{record.latest_job && <p>Job {record.latest_job.reference} · {record.latest_job.technician_name ?? "Awaiting assignment"}</p>}</section>
    <ReportMedia client={client} id={id} />
    {record.job_cards.map(card => <section key={card.id} className="space-y-3 border-t border-border pt-4">
      <RepairCardContent card={card} />
      {employee && !card.client_approval && !card.is_superseded && card.repair_outcome === "fully_resolved" && <ClientApproval client={client} card={card} employee={employee} onApproved={reload} />}
      {card.client_approval && <p className="flex items-center gap-2 text-sm text-success"><ShieldCheck className="h-4 w-4" />Client approval recorded</p>}
      <Button asChild variant="outline"><Link to="/jobcard/$id" params={{ id: card.id }} search={{ portal: employee ? "client" : "staff" }}><FileText className="mr-2 h-4 w-4" />Printable job card</Link></Button>
    </section>)}
  </div>;
}

function ClientApproval({ client, card, employee, onApproved }: { client: RepairClient; card: RepairCard; employee: { name: string; employeeRef: string }; onApproved: () => void }) {
  const [consent, setConsent] = useState(false);
  const [confirmComplete, setConfirm] = useState(false);
  const [typedName, setName] = useState("");
  const [typedRef, setRef] = useState("");
  const [busy, setBusy] = useState(false);
  const invalid = validateSignOff({ consent, confirmComplete, typedName, typedRef }, employee);
  async function approve() {
    if (invalid.length || !employee.employeeRef) return;
    setBusy(true);
    try {
      const { error } = await client.rpc("approve_repair_card", { p_job_card_id: card.id, p_full_name: typedName, p_employee_ref: typedRef, p_consent: consent && confirmComplete });
      if (error) throw new Error(error.message);
      toast.success("Repair approval saved."); onApproved();
    } catch (e) { toast.error(e instanceof Error ? e.message : "Approval could not be saved."); }
    finally { setBusy(false); }
  }
  return <div className="space-y-3 rounded-lg border border-primary/40 p-4">
    <h3 className="text-sm font-bold">Approve this repair</h3>
    {!employee.employeeRef && <p role="alert" className="text-sm text-destructive">Your account needs a registered Employee ID or NRC. Ask your company administrator to complete your account details before approving.</p>}
    <label className="flex items-start gap-2 text-sm"><Checkbox checked={consent} onCheckedChange={v => setConsent(v === true)} />I have checked the scale and the work recorded above.</label>
    <label className="flex items-start gap-2 text-sm"><Checkbox checked={confirmComplete} onCheckedChange={v => setConfirm(v === true)} />I confirm the repair is complete and consent to signing this record.</label>
    <div className="space-y-1"><Label htmlFor="approval-name">Full name</Label><Input id="approval-name" value={typedName} onChange={e => setName(e.target.value)} /></div>
    <div className="space-y-1"><Label htmlFor="approval-ref">Employee ID / NRC</Label><Input id="approval-ref" value={typedRef} onChange={e => setRef(e.target.value)} /></div>
    <Button disabled={busy || invalid.length > 0 || !employee.employeeRef} onClick={approve}>{busy ? "Saving…" : "Approve repair"}</Button>
  </div>;
}