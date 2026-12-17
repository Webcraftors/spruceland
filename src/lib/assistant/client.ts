import type { SupabaseClient } from "@supabase/supabase-js";

/** Browser side of the assistant: calls /api/public/assistant with the right session's token and
 *  reads stored conversations through the assistant_* functions (migration 0016). Staff and Super
 *  Admin use the staff session; the client portal passes its own client session. */

export type AssistantPortal = "staff" | "client" | "super_admin";
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- staff and client clients share this shape
export type SessionClient = SupabaseClient<any, any, any>;
export interface Attachment { name: string; media_type: string; data: string }
export interface ConversationSummary { id: string; title: string; updated_at: string; status: string }
export type DisplayItem =
  | { kind: "user"; text: string; attachment?: string | undefined }
  | { kind: "assistant"; text: string }
  | { kind: "note"; text: string }
  | { kind: "error"; text: string }
  | { kind: "action"; id: string; summary: string; status: string; error?: string | null; result?: Record<string, unknown> | null };

const MAX_BYTES = 4_500_000;

async function post<T>(client: SessionClient, body: unknown): Promise<T> {
  const { data } = await client.auth.getSession();
  if (!data.session) throw new Error("Please sign in again.");
  const res = await fetch("/api/public/assistant", { method: "POST", headers: { Authorization: `Bearer ${data.session.access_token}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const json = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(json.error ?? "The assistant could not answer.");
  return json;
}

export const askAssistant = (client: SessionClient, a: { organizationId: string; portal: AssistantPortal; conversationId: string | null; message: string; attachment: Attachment | null; page: { path: string; title: string; text: string } }) =>
  post<{ conversationId: string; reply: string; actions: { id: string; tool: string; summary: string; status: string }[] }>(client, { op: "turn", ...a });

export const decideAssistantAction = async (client: SessionClient, a: { organizationId: string; portal: AssistantPortal; actionId: string; decision: "confirm" | "reject" }) =>
  (await post<{ action: { id: string; status: string; summary: string; error?: string | null; result?: Record<string, unknown> | null } }>(client, { op: "decide", ...a })).action;

async function rpc<T>(client: SessionClient, fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await client.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}
export const listConversations = (client: SessionClient, organizationId: string, portal: AssistantPortal) =>
  rpc<ConversationSummary[]>(client, "assistant_list_conversations", { p_organization_id: organizationId, p_portal: portal, p_include_archived: false });
export const getConversation = (client: SessionClient, id: string) => rpc<StoredConversation>(client, "assistant_get_conversation", { p_conversation_id: id });
export const archiveConversation = (client: SessionClient, id: string) => rpc(client, "assistant_set_conversation_status", { p_conversation_id: id, p_status: "archived" });

export interface StoredConversation {
  id: string; title: string;
  messages: { id: number; role: "user" | "assistant"; content: { type: string; text?: string; source?: unknown; title?: string }[] }[];
  actions: { id: string; summary: string; status: string; error: string | null; result: Record<string, unknown> | null; tool_use_id: string | null }[];
}

/** Turn stored API messages back into what the panel shows: the person's words, the assistant's
 *  text, notes about confirmed/declined changes, and action cards in place. */
export function toDisplay(c: StoredConversation): DisplayItem[] {
  const out: DisplayItem[] = [];
  const byToolUse = new Map(c.actions.filter((a) => a.tool_use_id).map((a) => [a.tool_use_id!, a]));
  for (const m of c.messages) {
    if (m.role === "user") {
      const texts = m.content.filter((b) => b.type === "text" && b.text && !b.text.startsWith("<current_page"));
      const attachment = m.content.find((b) => b.type === "document" || b.type === "image");
      for (const t of texts) {
        if (t.text!.startsWith("[The user ")) out.push({ kind: "note", text: t.text!.replace(/^\[|\]$/g, "").replace(/ proposal [0-9a-f-]{36}/, "") });
        else out.push({ kind: "user", text: t.text!, attachment: attachment ? (attachment.title ?? (attachment.type === "image" ? "image" : "file")) : undefined });
      }
    } else {
      const text = m.content.filter((b) => b.type === "text" && b.text).map((b) => b.text).join("\n\n").trim();
      if (text) out.push({ kind: "assistant", text });
      for (const b of m.content as { type: string; id?: string }[]) {
        const a = b.type === "tool_use" && b.id ? byToolUse.get(b.id) : undefined;
        if (a) out.push({ kind: "action", id: a.id, summary: a.summary, status: a.status, error: a.error, result: a.result });
      }
    }
  }
  return out;
}

export async function readAttachment(file: File): Promise<Attachment> {
  if (file.size > MAX_BYTES) throw new Error("That file is too large (4.5 MB at most).");
  const ok = /^(application\/pdf|image\/(png|jpeg|gif|webp)|text\/(plain|csv))$/.test(file.type);
  if (!ok) throw new Error("Attach a PDF, an image (PNG, JPG, GIF, WebP) or a text/CSV file.");
  const buf = new Uint8Array(await file.arrayBuffer());
  let bin = "";
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return { name: file.name, media_type: file.type, data: btoa(bin) };
}
