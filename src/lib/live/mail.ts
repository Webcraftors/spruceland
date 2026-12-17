import { call, type Row } from "@/lib/live/api";
import type { Category, Urgency } from "@/lib/mail/parse";

/** Wrappers for migration 0018 (email threads). The UI offers; the database decides. */
export type MailPermission = "mail.view" | "mail.view.private" | "mail.view.linked" | "mail.link" | "mail.note" | "mail.settings.manage";
export type EntityType = "client" | "location" | "equipment" | "breakdown" | "job" | "sales_document";

export interface MailAccount extends Row { id: string; address: string; display_name: string | null; kind: "shared" | "personal"; owner_user_id: string | null; owner_name: string | null; status: "active" | "paused" | "archived"; last_received_at: string | null; forward_address: string | null; messages: number }
export interface MailClientDomain extends Row { id: string; domain: string; client_organization_id: string; client_name: string; status: string }
export interface MailAiConfig { enabled: boolean; sort: boolean; cleanup: boolean; summaries: boolean; linking: boolean; auto_labels: boolean; include_private: boolean; model: string; effort: "low" | "medium" | "high"; max_messages: number }
export interface MailSettingsBundle {
  settings: { enabled: boolean; inbound_domain: string | null; webmail_url: string | null; max_attachment_mb: number; thread_window_days: number; public_domains: string[]; ai: MailAiConfig; updated_at: string | null };
  permissions: MailPermission[]; accounts: MailAccount[]; client_domains: MailClientDomain[]; ai_month_tokens: number | null;
}
export interface MailLink extends Row { id: string; entity_type: EntityType; entity_id: string; source: string; status: "linked" | "suggested"; confidence: number | null; reason: string | null; verified: boolean; label: string; client_id?: string }
export interface MailThreadRow extends Row {
  id: string; subject: string | null; participants: string[]; last_message_at: string | null; message_count: number; status: "open" | "waiting" | "done";
  assignee_user_id: string | null; assignee_name: string | null; is_private: boolean; ai_category: Category | null; ai_urgency: Urgency | null; ai_summary: string | null;
  ai_flags: Record<string, unknown>; snippet: string | null; last_from: string | null; has_attachment: boolean; unread: boolean; links: MailLink[]; suggestions: number; unverified: number;
}
export interface MailAddress { address: string; name?: string | null }
export interface MailAttachment { id: string; filename: string | null; content_type: string | null; size_bytes: number | null; status: string; storage_path: string | null; content_id: string | null; disposition: string | null }
export interface MailMessage {
  id: string; message_id: string; from_address: string; from_name: string | null; to: MailAddress[]; cc: MailAddress[]; bcc: MailAddress[]; reply_to: MailAddress[];
  subject: string | null; sent_at: string | null; received_at: string; direction: "inbound" | "outbound"; text_body: string | null; html_body: string | null; clean_text: string | null;
  is_auto: boolean; is_bulk: boolean; has_raw: boolean; raw_path: string | null; merged_from: string | null; mailboxes: { address: string; kind: string; received_as: string }[]; attachments: MailAttachment[];
}
export interface MailNote { id: string; body: string; mentions: { type: string; id: string }[]; author_user_id: string; author_name: string | null; created_at: string; edited: boolean }
export interface MailThreadDetail {
  thread: MailThreadRow & { private_marked_by: string | null; private_marked_by_name: string | null; ai_updated_at: string | null; ai_error: string | null; ai_pending: boolean };
  last_read_at: string | null; messages: MailMessage[]; links: MailLink[]; notes: MailNote[]; merged: { id: string; subject: string | null }[];
  can: { link: boolean; note: boolean; private: boolean }; permissions: MailPermission[];
}
export interface MentionTarget { type: "staff" | EntityType; id: string; label: string; detail: string | null }
export interface ThreadFilters { box?: "all" | "mine" | "private" | "unmatched"; account_id?: string; status?: string; category?: string; urgency?: string; client_id?: string; entity_type?: string; entity_id?: string; assigned?: string; unlinked?: boolean; has_attachment?: boolean; search?: string }

const org = (organizationId: string) => ({ p_organization_id: organizationId });
const clean = <T extends object>(o: T) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== "" && v !== false && v !== null));

export const getMailSettings = (o: string) => call<MailSettingsBundle>("get_mail_settings", org(o));
export const saveMailSettings = (o: string, settings: Partial<Omit<MailSettingsBundle["settings"], "ai">> & { ai?: Partial<MailAiConfig> }, reason: string) =>
  call<MailSettingsBundle>("save_mail_settings", { ...org(o), p_settings: settings, p_reason: reason });
export const saveMailAccount = (o: string, id: string | null, fields: { address?: string; display_name?: string; kind?: "shared" | "personal"; owner_user_id?: string | null }, reason: string) =>
  call<MailAccount>("save_mail_account", { ...org(o), p_account_id: id, p_fields: fields, p_reason: reason });
export const setMailAccountStatus = (o: string, id: string, status: MailAccount["status"], reason: string) =>
  call<MailAccount>("set_mail_account_status", { ...org(o), p_account_id: id, p_status: status, p_reason: reason });
export const saveClientDomain = (o: string, clientId: string, domain: string, reason: string) =>
  call<{ id: string; domain: string; linked_existing: number }>("save_mail_client_domain", { ...org(o), p_client_organization_id: clientId, p_domain: domain, p_reason: reason });
export const archiveClientDomain = (o: string, id: string, reason: string) => call("archive_mail_client_domain", { ...org(o), p_domain_id: id, p_reason: reason });

export const listThreads = (o: string, filters: ThreadFilters = {}, limit = 50, offset = 0) =>
  call<MailThreadRow[]>("list_mail_threads", { ...org(o), p_filters: clean(filters), p_limit: limit, p_offset: offset });
export const getThread = (o: string, id: string, markRead = true) => call<MailThreadDetail>("get_mail_thread", { ...org(o), p_thread_id: id, p_mark_read: markRead });
export const listEntityMail = (o: string, type: EntityType, id: string) => call<MailThreadRow[]>("list_entity_mail", { ...org(o), p_entity_type: type, p_entity_id: id, p_limit: 50 });
export const mentionTargets = (o: string, q: string) => call<MentionTarget[]>("mail_mention_targets", { ...org(o), p_query: q, p_limit: 8 });
export const linkThread = (o: string, threadId: string, type: EntityType, id: string, reason?: string) =>
  call<MailLink[]>("mail_link", { ...org(o), p_thread_id: threadId, p_entity_type: type, p_entity_id: id, p_reason: reason ?? null });
export const decideLink = (o: string, linkId: string, decision: "confirm" | "dismiss" | "verify" | "remove", reason?: string) =>
  call<MailLink[]>("mail_decide_link", { ...org(o), p_link_id: linkId, p_decision: decision, p_reason: reason ?? null });
export const addNote = (o: string, threadId: string, body: string, mentions: { type: string; id: string }[], supersedes?: string | null) =>
  call<MailThreadDetail>("mail_add_note", { ...org(o), p_thread_id: threadId, p_body: body, p_mentions: mentions, p_supersedes_note_id: supersedes ?? null });
export const updateThread = (o: string, threadId: string, changes: { status?: string; assignee_user_id?: string | null }, reason?: string) =>
  call("mail_update_thread", { ...org(o), p_thread_id: threadId, p_changes: changes, p_reason: reason ?? null });
export const setPrivate = (o: string, threadId: string, isPrivate: boolean, reason: string) => call("mail_set_private", { ...org(o), p_thread_id: threadId, p_private: isPrivate, p_reason: reason });
export const mergeThreads = (o: string, threadId: string, intoId: string, reason: string) => call<{ thread_id: string }>("mail_merge_threads", { ...org(o), p_thread_id: threadId, p_into_thread_id: intoId, p_reason: reason });
export const unmergeThread = (o: string, threadId: string, reason: string) => call("mail_unmerge_thread", { ...org(o), p_thread_id: threadId, p_reason: reason });

/** Runs the AI pass on one conversation now, on the server, as the signed-in person. */
export async function summariseNow(organizationId: string, threadId: string): Promise<void> {
  const { supabase } = await import("@/integrations/supabase/client");
  const { data } = await supabase.auth.getSession();
  if (!data.session) throw new Error("Please sign in again.");
  const res = await fetch("/api/public/mail-ai", { method: "POST", headers: { Authorization: `Bearer ${data.session.access_token}`, "Content-Type": "application/json" }, body: JSON.stringify({ organizationId, threadId }) });
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new Error(body.error ?? "The AI pass failed.");
}

/** A short-lived link to an attachment or original message (checked by the storage policy). */
export async function fileUrl(path: string): Promise<string> {
  const { supabase } = await import("@/integrations/supabase/client");
  const { data, error } = await supabase.storage.from("mail-files").createSignedUrl(path, 120);
  if (error || !data) throw new Error("This file can't be opened right now.");
  return data.signedUrl;
}

export const has = (p: MailPermission[] | undefined, code: MailPermission) => !!p?.includes(code);
