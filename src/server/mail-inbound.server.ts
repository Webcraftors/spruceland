import { verifyWebhook } from "@/lib/mail/webhook";
import {
  cleanBody, extractReferences, header, htmlToText, isAutoMessage, isBulkMessage, parseAddress, parseAddressList, parseMessageIds, safeFileName, snippetOf,
  type Address,
} from "@/lib/mail/parse";
import { NO_STORE } from "@/server/user-client.server";

/**
 * POST /api/public/mail-inbound — Resend Receiving webhook (event `email.received`).
 *
 * Each STGL mailbox auto-forwards to its own address on the receiving domain (Mail → Settings shows
 * it). Resend calls us with the message metadata only; we fetch the full message (headers, text,
 * HTML, original source) and its attachments from Resend's API, store files in the private
 * `mail-files` bucket and hand everything to mail_ingest_message (migration 0018, service role).
 *
 * Resend API shapes come from the `resend` Node SDK's published types (v6.47):
 *  GET /emails/receiving/{id}             → { id, to[], from, created_at, subject, bcc[]|null, cc[]|null,
 *                                             reply_to[]|null, received_for[], html|null, text|null,
 *                                             headers{}|null, message_id, raw{download_url}|null, attachments[] }
 *  GET /emails/receiving/{id}/attachments → { data: [{ id, filename, size, content_type, content_disposition,
 *                                             content_id, download_url, expires_at }], has_more }
 * Only the first page (100) of attachments is read; has_more is logged. Confirm on first live use.
 *
 * Secrets: RESEND_WEBHOOK_SECRET (the webhook's signing secret, whsec_…), RESEND_API_KEY (already used
 * for sending notifications). Replies: 2xx = done (also for duplicates and when capture is off);
 * 5xx = Resend retries later.
 */
const MAX_WEBHOOK_BYTES = 256_000;
const MAX_RAW_BYTES = 50 * 1024 * 1024;
const KEEP_HEADERS = ["date", "message-id", "in-reply-to", "references", "auto-submitted", "precedence", "list-id", "list-unsubscribe", "x-mailer",
  "x-forwarded-to", "x-forwarded-for", "delivered-to", "return-path", "x-original-to", "importance", "x-priority"];

export interface InboundDeps {
  fetch: typeof fetch;
  rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>;
  upload: (path: string, bytes: Uint8Array, contentType: string) => Promise<void>;
  maxAttachmentBytes: () => Promise<number>;
  env: (name: string) => string | undefined;
}

interface ReceivedEmail {
  id: string; to: string[]; from: string; created_at: string; subject: string | null; bcc: string[] | null; cc: string[] | null;
  reply_to: string[] | null; received_for?: string[] | null; html: string | null; text: string | null; headers: Record<string, string> | null;
  message_id: string; raw?: { download_url: string } | null;
}
interface ResendAttachment { id: string; filename?: string | null; size: number; content_type: string; content_disposition?: string | null; content_id?: string | null; download_url: string }

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: NO_STORE });

async function defaultDeps(): Promise<InboundDeps> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return {
    fetch: (...a) => fetch(...a),
    rpc: async (fn, args) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- 0018 functions; types regenerate after it is applied
      const { data, error } = await (supabaseAdmin.rpc as any)(fn, args);
      return { data, error };
    },
    upload: async (path, bytes, contentType) => {
      const { error } = await supabaseAdmin.storage.from("mail-files").upload(path, bytes, { contentType, upsert: true });
      if (error) throw new Error(error.message);
    },
    maxAttachmentBytes: async () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- table added in 0018
      const { data } = await (supabaseAdmin as any).from("mail_settings").select("max_attachment_mb").limit(1).maybeSingle();
      return (Number(data?.max_attachment_mb) || 25) * 1024 * 1024;
    },
    env: (n) => process.env[n],
  };
}

export async function handleMailInbound(request: Request, override?: Partial<InboundDeps>): Promise<Response> {
  const complete = override && ["fetch", "rpc", "upload", "maxAttachmentBytes", "env"].every((k) => k in override);
  const deps: InboundDeps = complete ? (override as InboundDeps) : { ...(await defaultDeps()), ...override };
  const secret = deps.env("RESEND_WEBHOOK_SECRET");
  const apiKey = deps.env("RESEND_API_KEY");
  if (!secret || !apiKey) return json({ error: "Mail receiving isn't set up on the server yet (RESEND_WEBHOOK_SECRET, RESEND_API_KEY)." }, 503);
  if (Number(request.headers.get("Content-Length") ?? 0) > MAX_WEBHOOK_BYTES) return json({ error: "Too large" }, 413);
  const body = await request.text();
  if (body.length > MAX_WEBHOOK_BYTES) return json({ error: "Too large" }, 413);
  if (!(await verifyWebhook(secret, request.headers, body))) return json({ error: "Signature check failed" }, 401);

  let event: { type?: string; data?: { email_id?: string } };
  try { event = JSON.parse(body); } catch { return json({ error: "Bad request" }, 400); }
  if (event.type !== "email.received") return json({ ignored: event.type ?? "unknown" });
  const emailId = event.data?.email_id;
  if (!emailId || !/^[\w-]{1,100}$/.test(emailId)) return json({ error: "No email id" }, 400);

  const auth = { Authorization: `Bearer ${apiKey}` };
  const res = await deps.fetch(`https://api.resend.com/emails/receiving/${encodeURIComponent(emailId)}?html_format=cid`, { headers: auth });
  if (!res.ok) return json({ error: `Could not fetch the message from Resend (${res.status})` }, res.status === 404 ? 200 : 502);
  const email = (await res.json()) as ReceivedEmail;

  const now = new Date();
  const folder = `${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, "0")}/${safeFileName(emailId, "email")}`;
  const maxBytes = await deps.maxAttachmentBytes();
  const attachments: Record<string, unknown>[] = [];
  const list = await deps.fetch(`https://api.resend.com/emails/receiving/${encodeURIComponent(emailId)}/attachments?limit=100`, { headers: auth });
  if (list.ok) {
    const page = (await list.json()) as { data?: ResendAttachment[]; has_more?: boolean };
    if (page.has_more) console.warn(`mail-inbound: ${emailId} has more than 100 attachments; only the first 100 were stored`);
    for (const a of page.data ?? []) {
      const base = { filename: a.filename ?? null, content_type: a.content_type, size: a.size, content_id: a.content_id ?? null, disposition: a.content_disposition ?? null };
      if (a.size > maxBytes) { attachments.push({ ...base, status: "too_large" }); continue; }
      try {
        const file = await deps.fetch(a.download_url);
        if (!file.ok) throw new Error(String(file.status));
        const path = `${folder}/${safeFileName(a.id, "a")}-${safeFileName(a.filename)}`;
        await deps.upload(path, new Uint8Array(await file.arrayBuffer()), a.content_type || "application/octet-stream");
        attachments.push({ ...base, storage_path: path, status: "stored" });
      } catch (e) {
        console.error(`mail-inbound: attachment ${a.id} of ${emailId} failed`, e);
        attachments.push({ ...base, status: "failed" });
      }
    }
  } else {
    console.error(`mail-inbound: listing attachments of ${emailId} failed (${list.status})`);
  }

  let rawPath: string | null = null;
  if (email.raw?.download_url) {
    try {
      const raw = await deps.fetch(email.raw.download_url);
      const bytes = raw.ok ? new Uint8Array(await raw.arrayBuffer()) : null;
      if (bytes && bytes.byteLength <= MAX_RAW_BYTES) { rawPath = `${folder}/original.eml`; await deps.upload(rawPath, bytes, "message/rfc822"); }
    } catch (e) { rawPath = null; console.error(`mail-inbound: original of ${emailId} not stored`, e); }
  }

  const payload = toIngestPayload(email, attachments, rawPath);
  const { data, error } = await deps.rpc("mail_ingest_message", { p_message: payload });
  if (error) {
    if (/switched off/i.test(error.message)) return json({ ignored: "capture off" });
    console.error("mail-inbound: ingest failed", error.message);
    return json({ error: "Could not store the message" }, 500);
  }
  return json(data);
}

/** Resend's received email → the mail_ingest_message payload. Exported for tests. */
export function toIngestPayload(email: ReceivedEmail, attachments: Record<string, unknown>[], rawPath: string | null) {
  const h = email.headers ?? {};
  const from: Address = parseAddress(header(h, "from")) ?? parseAddress(email.from) ?? { address: (email.from ?? "").toLowerCase() };
  const list = (headerValue: string | null, fallback: string[] | null | undefined) => {
    const parsed = parseAddressList(headerValue);
    return parsed.length ? parsed : parseAddressList(fallback ?? []);
  };
  const text = email.text ?? (email.html ? htmlToText(email.html) : "");
  const clean = cleanBody(text);
  const dateHeader = header(h, "date");
  const sent = dateHeader && !Number.isNaN(Date.parse(dateHeader)) ? new Date(dateHeader).toISOString() : null;
  const kept = Object.fromEntries(Object.entries(h).filter(([k]) => KEEP_HEADERS.includes(k.toLowerCase())).map(([k, v]) => [k.toLowerCase(), String(v).slice(0, 2000)]));
  return {
    provider: "resend",
    provider_message_id: email.id,
    message_id: parseMessageIds(email.message_id || header(h, "message-id"))[0] ?? null,
    in_reply_to: parseMessageIds(header(h, "in-reply-to"))[0] ?? null,
    references: parseMessageIds(header(h, "references")),
    from,
    to: list(header(h, "to"), email.to),
    cc: list(header(h, "cc"), email.cc),
    // Bcc is only known for mail an STGL mailbox sent, or when it was itself Bcc'd (detected from the envelope).
    bcc: parseAddressList(email.bcc ?? []),
    reply_to: list(header(h, "reply-to"), email.reply_to),
    subject: email.subject ?? header(h, "subject"),
    sent_at: sent,
    received_at: email.created_at,
    text,
    html: email.html,
    clean_text: clean,
    snippet: snippetOf(clean),
    headers: kept,
    is_auto: isAutoMessage(h, from.address),
    is_bulk: isBulkMessage(h),
    delivered_to: [...new Set([...(email.received_for ?? []), ...(email.to ?? []), ...parseAddressList(header(h, "delivered-to")).map((a) => a.address),
      ...parseAddressList(header(h, "x-original-to")).map((a) => a.address)].map((a) => parseAddress(a)?.address).filter(Boolean))],
    refs: extractReferences(email.subject, clean),
    raw_storage_path: rawPath,
    attachments,
  };
}
