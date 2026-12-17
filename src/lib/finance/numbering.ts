/**
 * Document number formatting — the same algorithm as `public.format_document_number` in
 * drizzle/migrations/0013_finance_foundation.sql (the server is authoritative; this powers the
 * live preview in Settings → Finance → Numbering).
 *
 * Tokens: {PREFIX} {YYYY} {YY} {MM} {SEQ} {SEQ:n} (zero-padded to n, never truncated, n ≤ 12).
 */
export function formatDocumentNumber(pattern: string, prefix: string, seq: number, on: Date = new Date()): string {
  const yyyy = String(on.getFullYear());
  const mm = String(on.getMonth() + 1).padStart(2, "0");
  let v = pattern
    .split("{PREFIX}").join(prefix)
    .split("{YYYY}").join(yyyy)
    .split("{YY}").join(yyyy.slice(2))
    .split("{MM}").join(mm);
  const m = /\{SEQ:(\d+)\}/.exec(v);
  if (m) {
    const width = Math.min(Number(m[1]), 12);
    v = v.replace(/\{SEQ:\d+\}/, String(seq).padStart(width, "0"));
  }
  return v.split("{SEQ}").join(String(seq));
}

export function validatePattern(pattern: string): string | null {
  if (!pattern.trim()) return "Enter a pattern.";
  if (!pattern.includes("{SEQ")) return "The pattern must contain {SEQ} or {SEQ:n}.";
  return null;
}

export const DOCUMENT_TYPES = ["quote", "proforma", "invoice", "credit_note", "debit_note", "receipt"] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];
export const DOCUMENT_LABELS: Record<DocumentType, string> = {
  quote: "Quotation", proforma: "Pro-forma invoice", invoice: "Invoice", credit_note: "Credit note", debit_note: "Debit note", receipt: "Receipt",
};
