import { useRef, useState } from "react";
import { toast } from "sonner";
import { FileText, Upload } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { call, useLive, type Row } from "@/lib/live/api";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Pill } from "@/components/live/LiveBlock";
import { EQUIPMENT_BUCKET, EQUIPMENT_DOCUMENT_TYPES, equipmentFilePath, equipmentFileProblem, guessDocumentType, type EquipmentDocumentType } from "@/lib/equipment-files";

/** Photos and documents for one piece of equipment, on the documented functions from migration 0001
 *  (register_equipment_document, list_equipment_documents, archive_equipment_document). Files are
 *  archived, never deleted. */
export function EquipmentFiles({ actorOrganizationId, equipment, onClose }: { actorOrganizationId: string; equipment: Row; onClose: () => void }) {
  const equipmentId = String(equipment["id"]), ownerId = String(equipment["organization_id"] ?? "");
  const docs = useLive<Row[]>(() => call<Row[]>("list_equipment_documents", { p_actor_organization_id: actorOrganizationId, p_equipment_id: equipmentId, p_include_archived: false }), [equipmentId]);
  const [type, setType] = useState<EquipmentDocumentType | "auto">("auto");
  const [busy, setBusy] = useState(false);
  const [previews, setPreviews] = useState<Record<string, string>>({});
  const input = useRef<HTMLInputElement>(null);

  const upload = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy(true);
    let ok = 0;
    for (const file of Array.from(files)) {
      const problem = equipmentFileProblem(file);
      if (problem) { toast.error(`${file.name}: ${problem}`); continue; }
      try {
        if (!ownerId) throw new Error("This equipment has no owner company on record.");
        const path = equipmentFilePath(ownerId, equipmentId, file.name);
        const { error } = await supabase.storage.from(EQUIPMENT_BUCKET).upload(path, file, { contentType: file.type, upsert: false });
        if (error) throw new Error(error.message);
        await call("register_equipment_document", { p_actor_organization_id: actorOrganizationId, p_equipment_id: equipmentId,
          p_document_type: type === "auto" ? guessDocumentType(file) : type, p_file_name: file.name, p_storage_path: path, p_mime_type: file.type || null });
        ok++;
      } catch (e) { toast.error(`${file.name}: ${(e as Error).message}`); }
    }
    setBusy(false);
    if (input.current) input.current.value = "";
    if (ok) { toast.success(`${ok} file${ok > 1 ? "s" : ""} added`); docs.reload(); }
  };

  const open = async (d: Row) => {
    const { data, error } = await supabase.storage.from(EQUIPMENT_BUCKET).createSignedUrl(String(d["storage_path"]), 300);
    if (error || !data) return toast.error(error?.message ?? "That file could not be opened.");
    window.open(data.signedUrl, "_blank", "noopener");
  };
  const preview = async (d: Row) => {
    const id = String(d["id"]);
    if (previews[id]) return;
    const { data } = await supabase.storage.from(EQUIPMENT_BUCKET).createSignedUrl(String(d["storage_path"]), 600);
    if (data) setPreviews((p) => ({ ...p, [id]: data.signedUrl }));
  };
  const archive = async (d: Row) => {
    if (!window.confirm(`Archive ${d["file_name"]}? It stays in the audit trail but leaves this list.`)) return;
    try { await call("archive_equipment_document", { p_actor_organization_id: actorOrganizationId, p_document_id: d["id"] }); toast.success("Archived"); docs.reload(); }
    catch (e) { toast.error((e as Error).message); }
  };

  const list = docs.data ?? [];
  const photos = list.filter((d) => d["document_type"] === "photo"), others = list.filter((d) => d["document_type"] !== "photo");
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader><DialogTitle>Photos & documents · {String(equipment["equipment_name"] ?? "")} S/N {String(equipment["serial_number"] ?? "")}</DialogTitle></DialogHeader>
        <div className="flex flex-wrap items-center gap-2">
          <select aria-label="File type" className="h-9 rounded-md border bg-background px-2 text-sm" value={type} onChange={(e) => setType(e.target.value as EquipmentDocumentType | "auto")}>
            <option value="auto">Type: detect</option>
            {EQUIPMENT_DOCUMENT_TYPES.map((t) => <option key={t} value={t} className="capitalize">{t}</option>)}
          </select>
          <input ref={input} type="file" multiple accept="image/*,application/pdf,.doc,.docx,.xls,.xlsx,.csv,.txt" className="hidden" onChange={(e) => void upload(e.target.files)} />
          <Button size="sm" disabled={busy} onClick={() => input.current?.click()}><Upload className="mr-1 h-3.5 w-3.5" />{busy ? "Uploading…" : "Add photos or documents"}</Button>
          <span className="text-[11px] text-muted-foreground">Up to 20 MB each. On a phone this opens the camera or gallery.</span>
        </div>
        {docs.error && <p className="text-xs text-destructive">{docs.error}</p>}
        {docs.loading && !list.length && <p className="text-xs text-muted-foreground">Loading…</p>}
        {!docs.loading && !docs.error && !list.length && <p className="text-xs text-muted-foreground">No photos or documents yet.</p>}
        {photos.length > 0 && (
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
            {photos.map((d) => { const id = String(d["id"]); return (
              <figure key={id} className="space-y-1" onMouseEnter={() => void preview(d)}>
                <button className="flex aspect-square w-full items-center justify-center overflow-hidden rounded-lg border bg-muted text-[10px] text-muted-foreground" onClick={() => void open(d)} onFocus={() => void preview(d)}>
                  {previews[id] ? <img src={previews[id]} alt={String(d["file_name"])} className="h-full w-full object-cover" /> : "Tap to view"}
                </button>
                <figcaption className="flex items-center justify-between gap-1 text-[10px]"><span className="truncate">{String(d["file_name"])}</span><button className="text-muted-foreground underline" onClick={() => void archive(d)}>Archive</button></figcaption>
              </figure>); })}
          </div>
        )}
        {others.length > 0 && (
          <ul className="divide-y text-xs">
            {others.map((d) => (
              <li key={String(d["id"])} className="flex items-center justify-between gap-2 py-1.5">
                <button className="flex min-w-0 items-center gap-1.5 text-left" onClick={() => void open(d)}><FileText className="h-3.5 w-3.5 shrink-0" /><span className="truncate">{String(d["file_name"])}</span></button>
                <span className="flex items-center gap-2"><Pill>{String(d["document_type"])}</Pill><span className="text-muted-foreground">{String(d["created_at"] ?? "").slice(0, 10)}</span>
                  <Button size="sm" variant="ghost" className="h-7 text-[11px]" onClick={() => void archive(d)}>Archive</Button></span>
              </li>
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}
