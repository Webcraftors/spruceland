/** Equipment photos and documents (migration 0001): private bucket "equipment-documents", object path
 *  <owner organization id>/<equipment id>/<file>. register_equipment_document checks the same path,
 *  so a wrong path fails before anything is recorded. Photos are documents of type "photo". */
export const EQUIPMENT_BUCKET = "equipment-documents";
export const EQUIPMENT_DOCUMENT_TYPES = ["photo", "certificate", "manual", "invoice", "other"] as const;
export type EquipmentDocumentType = (typeof EQUIPMENT_DOCUMENT_TYPES)[number];
export const MAX_EQUIPMENT_FILE_BYTES = 20 * 1024 * 1024;
const ALLOWED = /^(image\/(png|jpe?g|webp|heic|heif)|application\/pdf|text\/plain|text\/csv|application\/(msword|vnd\.openxmlformats-officedocument\.[a-z.]+|vnd\.ms-excel))$/i;

export function safeFileName(name: string): string {
  const base = name.normalize("NFKD").replace(/[^\w.\- ]+/g, "").trim().replace(/\s+/g, "-").replace(/^\.+/, "");
  return (base || "file").slice(-120);
}

export function equipmentFilePath(ownerOrganizationId: string, equipmentId: string, fileName: string, now = Date.now()): string {
  if (!/^[0-9a-f-]{36}$/i.test(ownerOrganizationId) || !/^[0-9a-f-]{36}$/i.test(equipmentId)) throw new Error("Choose the equipment again.");
  return `${ownerOrganizationId}/${equipmentId}/${now}-${safeFileName(fileName)}`;
}

export function equipmentFileProblem(file: { name: string; size: number; type: string }): string | null {
  if (file.size <= 0) return "That file is empty.";
  if (file.size > MAX_EQUIPMENT_FILE_BYTES) return "Files can be up to 20 MB.";
  if (!ALLOWED.test(file.type)) return "Upload a photo (JPG, PNG, WebP, HEIC), a PDF, or an Office/text document.";
  return null;
}

export function guessDocumentType(file: { type: string; name: string }): EquipmentDocumentType {
  if (file.type.startsWith("image/")) return "photo";
  if (/cert|zma|calib/i.test(file.name)) return "certificate";
  if (/manual|guide/i.test(file.name)) return "manual";
  if (/inv|receipt/i.test(file.name)) return "invoice";
  return "other";
}
