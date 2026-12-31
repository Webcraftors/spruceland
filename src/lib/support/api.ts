import { supabase } from "@/integrations/supabase/client";
import { clientAuth } from "@/lib/client-auth";

/**
 * Support questions (migration 0024). Each call maps to one permission-checked database function, on the
 * session of the portal it is made from: staff and client sessions never mix. Who is asking, and their
 * role, come from that session in the database; nothing here sends them.
 */
export type Portal = "staff" | "client";
export type Status = "open" | "answered" | "closed";

export const TOPICS = [
  { key: "breakdowns", title: "Breakdowns and repairs" },
  { key: "equipment", title: "Equipment, services and ZMA" },
  { key: "money", title: "Quotations, invoices and payments" },
  { key: "people", title: "People and access" },
  { key: "signing_in", title: "Signing in" },
  { key: "app_problem", title: "Something in the app is not working" },
  { key: "idea", title: "An idea" },
  { key: "other", title: "Something else" },
] as const;
export const topicTitle = (key: string) => TOPICS.find((t) => t.key === key)?.title ?? "Something else";

/** The same state, said to the person who asked and to the people who answer. */
export const STATUS_WORDS: Record<Status, { asker: string; support: string; tone: "warn" | "ok" | "muted" }> = {
  open: { asker: "Waiting for an answer", support: "Needs an answer", tone: "warn" },
  answered: { asker: "Answered", support: "Answered", tone: "ok" },
  closed: { asker: "Closed", support: "Closed", tone: "muted" },
};

export interface Contact { email: string | null; phone: string | null; hours: string | null }
export interface Overview { unread: number; can_answer: boolean; can_edit_contact: boolean; waiting: number | null; contact: Contact | null }
export interface QuestionLine { id: string; reference: string; subject: string; status: Status; last_message_at: string; unread: boolean }
export interface Message { id: string; from_support: boolean; internal?: boolean; author: string | null; body: string; created_at: string }
export interface Question {
  id: string; reference: string; subject: string; topic: string; status: Status; created_at: string; mine: boolean; erased: boolean;
  asker: { name: string; email: string | null; role: string | null; portal: Portal; screen: string | null; organization: string } | null;
  messages: Message[];
}
export interface DeskLine { id: string; reference: string; subject: string; topic: string; status: Status; portal: Portal; name: string; organization: string; last_message_at: string }
export interface Desk { counts: Record<Status | "all", number>; items: DeskLine[] }
export interface GuideFeedbackRow { guide: string; yes: number; no: number; missing: string[] }

/** The database functions are not installed yet (migration 0024 not applied). */
export class NotSwitchedOn extends Error { constructor() { super("Asking for help isn't switched on yet."); } }

/** Only sentences written for people are shown; anything else the database says stays out of sight. */
export function readable(error: { code?: string; message?: string }): Error {
  const code = error.code ?? "";
  if (code === "PGRST202" || code === "42883") return new NotSwitchedOn();
  if (["22023", "P0002", "PT429"].includes(code) && error.message) return new Error(error.message);
  if (code === "42501") return new Error("Your account can't do this.");
  return new Error("That didn't work. Check your connection and try again.");
}

async function rpc<T>(portal: Portal, fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const client = portal === "client" ? clientAuth : supabase;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- not in the generated types until 0024 is applied
  const { data, error } = await (client.rpc as any)(fn, args);
  if (error) throw readable(error);
  return data as T;
}

/** Only a plain path is ever sent, never what follows `?` or `#`. */
export const cleanScreen = (path: unknown): string | undefined =>
  typeof path === "string" && path.length <= 200 && /^\/[A-Za-z0-9/_.$-]*$/.test(path) && !path.startsWith("//") ? path : undefined;

export const getOverview = (p: Portal) => rpc<Overview>(p, "support_overview");
export const listMine = (p: Portal) => rpc<QuestionLine[]>(p, "list_my_support_requests");
export const getQuestion = (p: Portal, id: string) => rpc<Question>(p, "get_support_request", { p_request_id: id });
export const askQuestion = (p: Portal, organizationId: string, q: { topic: string; subject: string; body: string; screen?: string }) =>
  rpc<{ id: string; reference: string }>(p, "open_support_request", { p_organization_id: organizationId, p_topic: q.topic, p_subject: q.subject, p_body: q.body, p_screen: q.screen ?? null });
export const addMessage = (p: Portal, id: string, body: string, internal: boolean) => rpc<{ status: Status }>(p, "add_support_message", { p_request_id: id, p_body: body, p_internal: internal });
export const closeQuestion = (p: Portal, id: string) => rpc<{ status: Status }>(p, "close_support_request", { p_request_id: id });
export const rateGuide = (p: Portal, guide: string, useful: boolean, missing?: string) => rpc<void>(p, "rate_guide", { p_guide: guide, p_useful: useful, p_missing: missing || null });

// Staff who answer.
export const listDesk = (status: Status | null, search: string, limit: number) => rpc<Desk>("staff", "list_support_requests", { p_status: status, p_search: search || null, p_limit: limit });
export const listGuideFeedback = () => rpc<GuideFeedbackRow[]>("staff", "list_guide_feedback");
export const setContact = (c: Contact) => rpc<Contact>("staff", "set_support_contact", { p_email: c.email, p_phone: c.phone, p_hours: c.hours });
