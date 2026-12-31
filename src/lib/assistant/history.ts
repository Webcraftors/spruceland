/** Pure helpers for the assistant's conversation history (unit-tested). */

export interface PageRef { type: string; id: string; label: string }
export interface PageInfo { path: string; title: string; record?: PageRef | undefined; lastOpened?: PageRef | undefined }

/**
 * What is stored per message. Only what is needed to show the conversation again and to remember what was
 * said: no lookup results, no page text, no file contents and no model reasoning.
 */
export type StoredBlock =
  | { type: "text"; text: string }
  | { type: "page"; path: string; title: string; record?: PageRef | undefined; lastOpened?: PageRef | undefined }
  | { type: "attachment"; title: string }
  | { type: "tool_use"; id: string; name: string };
export interface StoredMessage { role: "user" | "assistant"; content: unknown }
export interface ModelMessage { role: "user" | "assistant"; content: { type: "text"; text: string }[] }

export const HISTORY_MESSAGES = 12;

/**
 * The last few messages as plain text for the model. Earlier lookups are not repeated: the model looks
 * things up again if it needs them, so answers use current data and each question stays cheap.
 */
export function recentHistory(messages: readonly StoredMessage[], max = HISTORY_MESSAGES): ModelMessage[] {
  const out: ModelMessage[] = [];
  for (const m of messages) {
    const text = asText(m);
    if (!text) continue;
    const prev = out[out.length - 1];
    if (prev?.role === m.role) prev.content.push({ type: "text", text });
    else out.push({ role: m.role, content: [{ type: "text", text }] });
  }
  const recent = out.slice(-max);
  while (recent[0]?.role === "assistant") recent.shift(); // the API needs the person to speak first
  return recent;
}

function asText(m: StoredMessage): string {
  const blocks = Array.isArray(m.content) ? (m.content as StoredBlock[]) : [{ type: "text" as const, text: String(m.content) }];
  return blocks.map((b) => {
    if (b.type === "text") return b.text;
    if (b.type === "page") return pageBlock(b);
    if (b.type === "attachment") return `[A file was attached here: ${esc(b.title)}. Its contents are no longer available; ask for it again if needed.]`;
    return "";
  }).filter(Boolean).join("\n").trim();
}

/** What the person is looking at, sent with their message. Record labels are data typed by people. */
export function pageBlock(page: PageInfo): string {
  const rec = (tag: string, r?: PageRef) => (r ? `<${tag} type="${esc(r.type)}" id="${esc(r.id)}">${esc(r.label)}</${tag}>` : "");
  return `<current_page path="${esc(page.path)}" title="${esc(page.title)}">${rec("open_record", page.record)}${rec("last_opened_record", page.lastOpened)}</current_page>`;
}
const esc = (s: string) => s.replace(/[<>"&]/g, (c) => ({ "<": "&lt;", ">": "&gt;", '"': "&quot;", "&": "&amp;" })[c]!);

export function lastText(content: readonly unknown[]): string {
  return (content as { type: string; text?: string }[]).filter((b) => b.type === "text" && b.text).map((b) => b.text).join("\n\n").trim();
}

export function titleFrom(message: string): string {
  const t = message.replace(/\s+/g, " ").trim();
  return t.length > 60 ? `${t.slice(0, 57)}…` : t;
}
