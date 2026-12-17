/** Pure helpers for the assistant's conversation history (unit-tested). */

export interface StoredMessage { role: "user" | "assistant"; content: unknown }
type Block = { type: string; text?: string };

/**
 * The API expects user and assistant turns to alternate. Notes recorded between turns (a confirmed
 * or declined change) are stored as their own user message, so consecutive messages of the same role
 * are joined here. This is deterministic, so every later request replays the same prefix.
 */
export function mergeConsecutive<T extends StoredMessage>(messages: T[]): T[] {
  const out: T[] = [];
  for (const m of messages) {
    const prev = out[out.length - 1];
    const blocks = Array.isArray(m.content) ? m.content : [{ type: "text", text: String(m.content) }];
    if (prev && prev.role === m.role) {
      const prevBlocks = Array.isArray(prev.content) ? prev.content : [{ type: "text", text: String(prev.content) }];
      out[out.length - 1] = { ...prev, content: [...prevBlocks, ...blocks] };
    } else out.push({ ...m, content: blocks });
  }
  return out;
}

/** What the person is looking at, sent with their message. Page text is what the screen shows. */
export function pageBlock(page: { path: string; title: string; text?: string | undefined; entity?: Record<string, string> | undefined }): string {
  const attrs = [`path="${esc(page.path)}"`, `title="${esc(page.title)}"`, ...Object.entries(page.entity ?? {}).map(([k, v]) => `${esc(k)}="${esc(v)}"`)].join(" ");
  const text = (page.text ?? "").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim().slice(0, 12000);
  return `<current_page ${attrs}>\n${text}\n</current_page>`;
}
const esc = (s: string) => s.replace(/[<>"&]/g, (c) => ({ "<": "&lt;", ">": "&gt;", '"': "&quot;", "&": "&amp;" })[c]!);

export function lastText(content: readonly unknown[]): string {
  return (content as Block[]).filter((b) => b.type === "text" && b.text).map((b) => b.text).join("\n\n").trim();
}

export function titleFrom(message: string): string {
  const t = message.replace(/\s+/g, " ").trim();
  return t.length > 60 ? `${t.slice(0, 57)}…` : t;
}
