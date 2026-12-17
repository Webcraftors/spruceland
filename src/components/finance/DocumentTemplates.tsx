import { useState } from "react";
import { toast } from "sonner";
import { Plus, Upload, FileText } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { LiveBlock, Pill, ask } from "@/components/live/LiveBlock";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { saveDocumentTemplate, setFinanceRecordStatus, type DocumentTemplate, type FinanceSettingsBundle, type TemplateLayout } from "@/lib/live/finance";
import { DocumentRender, SAMPLE_DOCUMENT } from "@/components/finance/DocumentRender";
import { Labeled } from "@/components/finance/FinanceSettings";

export const FINANCE_BUCKET = "finance-files";
const ALL_COLUMNS = ["description", "quantity", "unit_price", "discount", "tax", "amount"] as const;
const TYPES = ["all", "quote", "proforma", "invoice", "credit_note", "debit_note", "receipt", "statement"] as const;

/** Uploads a file to the private finance bucket under `<org>/<kind>/…` and returns its object key. */
export async function uploadFinanceFile(organizationId: string, kind: string, file: File) {
  if (file.size > 10 * 1024 * 1024) throw new Error("Files must be 10 MB or smaller.");
  if (!/^(application\/pdf|image\/(png|jpe?g|webp))$/.test(file.type)) throw new Error("Upload a PDF or an image (PNG, JPG, WebP).");
  const key = `${organizationId}/${kind}/${crypto.randomUUID()}-${file.name.replace(/[^\w.-]+/g, "_")}`;
  const { error } = await supabase.storage.from(FINANCE_BUCKET).upload(key, file, { contentType: file.type, upsert: false });
  if (error) throw new Error(/bucket not found/i.test(error.message) ? "The private “finance-files” storage bucket hasn't been created yet." : error.message);
  return key;
}

export async function openFinanceFile(key: string) {
  const { data, error } = await supabase.storage.from(FINANCE_BUCKET).createSignedUrl(key, 600);
  if (error || !data) throw new Error(error?.message ?? "Could not open the file.");
  window.open(data.signedUrl, "_blank", "noopener");
}

/** Document templates: a structured layout (colours, logo position, columns, titles, blocks), not a
 *  copy of a PDF, so every document prints consistently. A sample of STGL's current quote/invoice
 *  can be attached; the AI assistant (when enabled) proposes a layout from it. */
export function DocumentTemplates({ organizationId, bundle, canEdit, onSaved }: { organizationId: string; bundle: FinanceSettingsBundle; canEdit: boolean; onSaved: () => void }) {
  const [editing, setEditing] = useState<DocumentTemplate | "new" | null>(null);
  const rows = bundle.templates;
  return (
    <>
      <LiveBlock title="Document templates" hint="Upload a sample of your current quote or invoice, then match its look. The preview uses sample data." loading={false} error={null} empty={!rows.length} onReload={onSaved}
        actions={canEdit ? <Button size="sm" onClick={() => setEditing("new")}><Plus className="mr-1 h-3.5 w-3.5" />New template</Button> : undefined}>
        <div className="space-y-2">
          {rows.map((t) => (
            <div key={t.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-background p-3">
              <div className="flex items-center gap-2">
                <span className="h-4 w-4 rounded-full border" style={{ background: t.layout.accent ?? "#166534" }} />
                <div><p className="text-sm font-semibold">{t.name}</p><p className="text-[11px] text-muted-foreground">{t.document_type === "all" ? "All documents" : t.document_type.replace("_", " ")}{t.sample_object_key ? " · sample attached" : ""}</p></div>
              </div>
              <div className="flex items-center gap-2">
                {t.is_default && <Pill tone="primary">default</Pill>}
                <Pill tone={t.status === "active" ? "ok" : "bad"}>{t.status}</Pill>
                {t.sample_object_key && <Button size="sm" variant="ghost" onClick={() => openFinanceFile(t.sample_object_key!).catch((e) => toast.error((e as Error).message))}><FileText className="mr-1 h-3.5 w-3.5" />Sample</Button>}
                <Button size="sm" variant="outline" onClick={() => setEditing(t)}>{canEdit ? "Edit" : "Preview"}</Button>
                {canEdit && <Button size="sm" variant="outline" onClick={() => {
                  const next = t.status === "active" ? "archived" : "active"; const reason = ask(`Reason for ${next === "archived" ? "archiving" : "restoring"} ${t.name}?`); if (!reason) return;
                  setFinanceRecordStatus(organizationId, "document_template", t.id, next, reason).then(() => { toast.success("Template updated."); onSaved(); }).catch((e) => toast.error((e as Error).message));
                }}>{t.status === "active" ? "Archive" : "Restore"}</Button>}
              </div>
            </div>
          ))}
        </div>
      </LiveBlock>
      {editing && <TemplateEditor organizationId={organizationId} bundle={bundle} template={editing === "new" ? null : editing} canEdit={canEdit} onClose={() => setEditing(null)} onSaved={onSaved} />}
    </>
  );
}

function TemplateEditor({ organizationId, bundle, template, canEdit, onClose, onSaved }: { organizationId: string; bundle: FinanceSettingsBundle; template: DocumentTemplate | null; canEdit: boolean; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(template?.name ?? "New template");
  const [docType, setDocType] = useState(template?.document_type ?? "all");
  const [isDefault, setIsDefault] = useState(template?.is_default ?? false);
  const [layout, setLayout] = useState<TemplateLayout>(template?.layout ?? { accent: "#166534", logo: "left", showBankDetails: true, columns: ["description", "quantity", "unit_price", "tax", "amount"] });
  const [sampleKey, setSampleKey] = useState<string | null>(template?.sample_object_key ?? null);
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof TemplateLayout>(k: K, v: TemplateLayout[K]) => setLayout((l) => ({ ...l, [k]: v }));
  const cols = layout.columns ?? [];
  const previewDoc = { ...SAMPLE_DOCUMENT, document_type: (docType === "all" || docType === "statement" ? "invoice" : docType) as typeof SAMPLE_DOCUMENT.document_type, vat_registered: bundle.settings.vat_registered };

  const upload = async (file: File | undefined) => {
    if (!file) return;
    try { setSampleKey(await uploadFinanceFile(organizationId, "samples", file)); toast.success("Sample attached. Match the colours and layout on the left, or ask the assistant to propose them."); }
    catch (e) { toast.error((e as Error).message); }
  };
  const save = async () => {
    setBusy(true);
    try { await saveDocumentTemplate(organizationId, { id: template?.id ?? null, name, documentType: docType, layout, sampleObjectKey: sampleKey, isDefault }); toast.success("Template saved."); onSaved(); onClose(); }
    catch (e) { toast.error((e as Error).message); }
    finally { setBusy(false); }
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-6xl">
        <DialogHeader><DialogTitle>{template ? template.name : "New template"}</DialogTitle></DialogHeader>
        <div className="grid max-h-[75vh] gap-4 overflow-y-auto md:grid-cols-[320px_1fr]">
          <fieldset disabled={!canEdit} className="space-y-3">
            <Labeled label="Name"><Input value={name} onChange={(e) => setName(e.target.value)} /></Labeled>
            <Labeled label="Used for">
              <select className="h-9 w-full rounded-md border bg-background px-2 text-sm" value={docType} onChange={(e) => setDocType(e.target.value)}>
                {TYPES.map((t) => <option key={t} value={t}>{t === "all" ? "All documents" : t.replace("_", " ")}</option>)}
              </select>
            </Labeled>
            <div className="flex items-center justify-between rounded-md border p-2 text-sm">Default for this type <Switch checked={isDefault} onCheckedChange={setIsDefault} /></div>
            <div className="rounded-md border p-2 space-y-2">
              <p className="text-xs font-semibold">Sample document</p>
              <label className="flex cursor-pointer items-center gap-2 text-xs text-primary"><Upload className="h-3.5 w-3.5" />{sampleKey ? "Replace sample" : "Upload a PDF or photo of your current document"}
                <input type="file" accept="application/pdf,image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => void upload(e.target.files?.[0])} /></label>
              {sampleKey && <Button size="sm" variant="ghost" onClick={() => openFinanceFile(sampleKey).catch((e) => toast.error((e as Error).message))}><FileText className="mr-1 h-3.5 w-3.5" />Open sample</Button>}
              <p className="text-[11px] text-muted-foreground">With the assistant switched on, ask it: “Match this template to the attached sample.” It proposes colours, layout and wording for you to confirm.</p>
            </div>
            <Labeled label="Accent colour"><Input type="color" value={layout.accent ?? "#166534"} onChange={(e) => set("accent", e.target.value)} className="h-9 p-1" /></Labeled>
            <Labeled label="Logo position">
              <select className="h-9 w-full rounded-md border bg-background px-2 text-sm" value={layout.logo ?? "left"} onChange={(e) => set("logo", e.target.value as TemplateLayout["logo"])}>
                {["left", "right", "center", "none"].map((x) => <option key={x} value={x}>{x}</option>)}
              </select>
            </Labeled>
            <Labeled label="Font">
              <select className="h-9 w-full rounded-md border bg-background px-2 text-sm" value={layout.font ?? "sans"} onChange={(e) => set("font", e.target.value as TemplateLayout["font"])}>
                <option value="sans">Sans serif</option><option value="serif">Serif</option>
              </select>
            </Labeled>
            <div className="space-y-1">
              <p className="text-xs">Columns</p>
              <div className="flex flex-wrap gap-1.5">{ALL_COLUMNS.map((c) => (
                <button key={c} type="button" disabled={c === "description" || c === "amount"} onClick={() => set("columns", cols.includes(c) ? cols.filter((x) => x !== c) : ALL_COLUMNS.filter((x) => cols.includes(x) || x === c))}
                  className={`rounded-full border px-2 py-0.5 text-[11px] ${cols.includes(c) ? "bg-primary text-primary-foreground" : ""}`}>{c.replace("_", " ")}</button>))}
              </div>
            </div>
            {[["showBankDetails", "Show bank details"], ["showTerms", "Show terms"], ["showSignature", "Signature lines"]].map(([k, label]) => (
              <div key={k} className="flex items-center justify-between rounded-md border p-2 text-sm">{label}<Switch checked={(layout[k as keyof TemplateLayout] as boolean | undefined) ?? k !== "showSignature"} onCheckedChange={(v) => set(k as "showBankDetails", v)} /></div>
            ))}
            <Labeled label={`Title for ${previewDoc.document_type.replace("_", " ")} (blank = standard)`}><Input value={layout.title?.[previewDoc.document_type] ?? ""} onChange={(e) => set("title", { ...(layout.title ?? {}), [previewDoc.document_type]: e.target.value })} /></Labeled>
            <Labeled label="Line under the header"><Input value={layout.headerNote ?? ""} onChange={(e) => set("headerNote", e.target.value)} /></Labeled>
            <Labeled label="Extra footer text"><Textarea rows={2} value={layout.notes ?? ""} onChange={(e) => set("notes", e.target.value)} /></Labeled>
          </fieldset>
          <div className="rounded-lg border bg-neutral-100 p-4"><div className="mx-auto max-w-[720px] bg-white p-6 shadow"><DocumentRender doc={previewDoc} company={bundle.company} banks={bundle.bank_accounts} layout={layout} /></div></div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Close</Button>
          {canEdit && <Button disabled={busy || !name.trim()} onClick={save}>{busy ? "Saving…" : "Save template"}</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
