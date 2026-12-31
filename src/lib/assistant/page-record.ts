import { useEffect } from "react";

/**
 * The record a screen has open, so "this one" means something to the assistant. A screen calls
 * useAssistantRecord({ type, id, label }) while it shows a record. Detail dialogs cover the assistant
 * button, so the last record closed on the same page is kept and sent as "last opened".
 */
export type RecordType = "job" | "breakdown" | "client" | "equipment" | "sales_document" | "knowledge_article" | "organization";
export interface PageRecord { type: RecordType; id: string; label: string }

let open: PageRecord[] = [];
let last: { record: PageRecord; path: string } | null = null;
const here = () => (typeof window === "undefined" ? "" : window.location.pathname);

export function openRecord(record: PageRecord): () => void {
  open = [...open, record];
  return () => { open = open.filter((r) => r !== record); last = { record, path: here() }; };
}

/** Pass null while the record is still loading. */
export function useAssistantRecord(record: { type: RecordType; id: string | null | undefined; label?: unknown } | null) {
  const type = record?.type, id = record?.id ?? null, label = record?.label == null ? "" : String(record.label).slice(0, 200);
  useEffect(() => (type && id ? openRecord({ type, id, label }) : undefined), [type, id, label]);
}

/** The most recently opened record wins (a dialog over a page). */
export function currentRecord(): { record?: PageRecord; lastOpened?: PageRecord } {
  const record = open[open.length - 1];
  if (record) return { record };
  return last && last.path === here() ? { lastOpened: last.record } : {};
}
