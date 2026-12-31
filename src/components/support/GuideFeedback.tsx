import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { listGuideFeedback, rateGuide, type Portal } from "@/lib/support/api";
import { Problem } from "./parts";
import { useSupport } from "./use-support";

/** "Was this useful?" under a guide. Hidden while the database part is not switched on. */
export function GuideFeedback({ portal, guide }: { portal: Portal; guide: string }) {
  const support = useSupport(portal);
  const [step, setStep] = useState<"ask" | "missing" | "done">("ask");
  const [missing, setMissing] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  if (!support.data) return null;
  const send = async (useful: boolean, next: "missing" | "done", text?: string) => {
    setBusy(true); setError(null);
    try { await rateGuide(portal, guide, useful, text); setStep(next); } catch (x) { setError(x as Error); } finally { setBusy(false); }
  };
  return <section className="space-y-2 border-t border-border pt-4 text-sm">
    {step === "ask" && <div className="flex flex-wrap items-center gap-2"><p className="mr-1 font-semibold">Was this guide useful?</p>
      <Button size="sm" variant="outline" disabled={busy} onClick={() => void send(true, "done")}>Yes</Button><Button size="sm" variant="outline" disabled={busy} onClick={() => void send(false, "missing")}>No</Button></div>}
    {step === "missing" && <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); void send(false, "done", missing.trim()); }}>
      <Label htmlFor="missing">What was missing?</Label><Textarea id="missing" rows={3} maxLength={500} value={missing} onChange={(e) => setMissing(e.target.value)} />
      <Button size="sm" type="submit" disabled={busy || !missing.trim()}>Send</Button></form>}
    {step === "done" && <p role="status">Thank you. This helps us improve the guides.</p>}
    {error && <Problem error={error} />}
  </section>;
}

/** For the people who answer: which guides to rewrite. Totals and comments, never names. */
export function GuideFeedbackList({ titleOf }: { titleOf: (slug: string) => string }) {
  const list = useQuery({ queryKey: ["support", "staff", "guide-feedback"], queryFn: listGuideFeedback });
  if (list.error) return <Problem error={list.error} retry={() => void list.refetch()} />;
  if (!list.data) return <p role="status" className="text-sm text-muted-foreground">Loading…</p>;
  if (!list.data.length) return <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">Nobody has rated a guide yet.</p>;
  return <ul className="divide-y divide-border rounded-lg border border-border bg-card">{list.data.map((g) => <li key={g.guide} className="space-y-1 px-3 py-2.5 text-sm">
    <p className="flex flex-wrap justify-between gap-2"><span className="font-semibold">{titleOf(g.guide)}</span><span className="text-muted-foreground">Useful: {g.yes}. Not useful: {g.no}.</span></p>
    {g.missing.length > 0 && <ul className="list-disc space-y-1 pl-5 text-muted-foreground">{g.missing.map((m, i) => <li key={i} className="break-words">{m}</li>)}</ul>}</li>)}</ul>;
}
