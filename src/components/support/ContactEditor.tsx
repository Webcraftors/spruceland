import { useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { setContact } from "@/lib/support/api";
import { Problem } from "./parts";
import { useSupport } from "./use-support";

/** The one set of support contact details. Whatever is left empty is not shown to anybody. */
export function ContactEditor() {
  const support = useSupport("staff");
  const cache = useQueryClient();
  const [edits, setEdits] = useState<{ email?: string; phone?: string; hours?: string }>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  if (!support.data) return <p role="status" className="text-sm text-muted-foreground">Loading…</p>;
  const c = support.data.contact, may = support.data.can_edit_contact;
  const value = (k: "email" | "phone" | "hours") => edits[k] ?? c?.[k] ?? "";
  async function save(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError(null);
    try { await setContact({ email: value("email").trim() || null, phone: value("phone").trim() || null, hours: value("hours").trim() || null }); await cache.invalidateQueries({ queryKey: ["support", "staff", "overview"] }); setEdits({}); toast.success("Contact details saved"); }
    catch (x) { setError(x as Error); } finally { setBusy(false); }
  }
  return <form onSubmit={save} className="max-w-md space-y-4">
    <p className="text-sm text-muted-foreground">Everybody who is signed in sees these on the Ask for help page. Anything left empty is not shown.</p>
    <div className="space-y-1.5"><Label htmlFor="c-email">Support email</Label><Input id="c-email" type="email" maxLength={254} disabled={!may} value={value("email")} onChange={(e) => setEdits({ ...edits, email: e.target.value })} /></div>
    <div className="space-y-1.5"><Label htmlFor="c-phone">Support phone</Label><Input id="c-phone" type="tel" maxLength={25} disabled={!may} value={value("phone")} onChange={(e) => setEdits({ ...edits, phone: e.target.value })} /></div>
    <div className="space-y-1.5"><Label htmlFor="c-hours">Opening hours</Label><Input id="c-hours" maxLength={160} disabled={!may} value={value("hours")} onChange={(e) => setEdits({ ...edits, hours: e.target.value })} /></div>
    {error && <Problem error={error} />}
    {may ? <Button type="submit" disabled={busy || !Object.keys(edits).length}>Save contact details</Button> : <p className="text-sm text-muted-foreground">Only an administrator can change these.</p>}
  </form>;
}
