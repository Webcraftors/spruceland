import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Building2 } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { call, useLive, type Row } from "@/lib/live/api";

const FIELDS = [
  ["legal_name", "Legal company name"], ["trading_name", "Trading name"], ["address", "Physical / postal address"],
  ["phone", "Phone"], ["email", "Email"], ["website", "Website"], ["registration_number", "Registration number"], ["tax_number", "Tax / TPIN number"],
] as const;

export function CompanyBrandingSettings() {
  const { data, error, loading, reload } = useLive<Row>(() => call("get_company_branding"), []);
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (data) setValues(Object.fromEntries(FIELDS.map(([key]) => [key, String(data[key] ?? "")]))); }, [data]);

  async function save(e: React.FormEvent) {
    e.preventDefault(); setBusy(true);
    try {
      await call("save_company_branding", {
        p_legal_name: values["legal_name"] ?? "", p_trading_name: values["trading_name"] ?? "", p_address: values["address"] ?? "",
        p_phone: values["phone"] ?? "", p_email: values["email"] ?? "", p_website: values["website"] ?? "",
        p_registration_number: values["registration_number"] ?? "", p_tax_number: values["tax_number"] ?? "", p_logo_public_url: String(data?.["logo_public_url"] ?? "/spruceland-logo.png"),
      });
      toast.success("STGL job-card company details saved."); await reload();
    } catch (err) { toast.error(err instanceof Error ? err.message : "Could not save company details."); }
    finally { setBusy(false); }
  }

  return <Card><CardHeader><CardTitle className="flex items-center gap-2"><Building2 className="h-5 w-5 text-primary" />STGL job-card company details</CardTitle></CardHeader><CardContent>
    <p className="mb-4 text-sm text-muted-foreground">These particulars appear on official job cards. Saving requires company configuration permission.</p>
    {error && <p role="alert" className="mb-3 text-sm text-destructive">{error}</p>}
    <form onSubmit={save} className="grid gap-3 sm:grid-cols-2">{FIELDS.map(([key, label]) => <div key={key} className={key === "address" ? "sm:col-span-2" : ""}><Label htmlFor={`company-${key}`}>{label}</Label><Input id={`company-${key}`} type={key === "email" ? "email" : "text"} disabled={loading} value={values[key] ?? ""} onChange={e => setValues(v => ({ ...v, [key]: e.target.value }))} /></div>)}<div className="sm:col-span-2"><Button disabled={busy || loading}>{busy ? "Saving…" : "Save company details"}</Button></div></form>
  </CardContent></Card>;
}
