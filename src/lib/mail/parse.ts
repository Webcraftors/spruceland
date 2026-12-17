/**
 * Pure helpers for email threads (migration 0018). No network, no database: used by the inbound
 * route, the AI pass and the Mail screen, and covered by src/lib/mail/parse.test.ts.
 */

export interface Address { address: string; name?: string | null }

/** "Kabwe M <Kabwe@Yalelo.com>" | "kabwe@yalelo.com" → { address: "kabwe@yalelo.com", name: "Kabwe M" } */
export function parseAddress(raw: string | null | undefined): Address | null {
  if (!raw) return null;
  const s = raw.trim();
  const angle = /^(.*?)<\s*([^<>\s]+@[^<>\s]+)\s*>\s*$/.exec(s);
  if (angle) {
    const name = angle[1]!.trim().replace(/^"(.*)"$/, "$1").trim();
    return { address: angle[2]!.toLowerCase(), name: name || null };
  }
  const bare = /([^\s<>"',;]+@[^\s<>"',;]+\.[^\s<>"',;]+)/.exec(s);
  return bare ? { address: bare[1]!.toLowerCase(), name: null } : null;
}

/** Splits a header value or array of addresses, respecting quoted display names with commas. */
export function parseAddressList(raw: string | string[] | null | undefined): Address[] {
  if (!raw) return [];
  const parts: string[] = [];
  for (const item of Array.isArray(raw) ? raw : [raw]) {
    let cur = "", quoted = false, angle = false;
    for (const ch of item) {
      if (ch === '"') quoted = !quoted;
      else if (ch === "<") angle = true;
      else if (ch === ">") angle = false;
      if ((ch === "," || ch === ";") && !quoted && !angle) { parts.push(cur); cur = ""; } else cur += ch;
    }
    parts.push(cur);
  }
  const seen = new Set<string>();
  const out: Address[] = [];
  for (const p of parts) {
    const a = parseAddress(p);
    if (a && !seen.has(a.address)) { seen.add(a.address); out.push(a); }
  }
  return out;
}

/** Message-ID / In-Reply-To / References → ids without angle brackets. */
export function parseMessageIds(raw: string | null | undefined): string[] {
  if (!raw) return [];
  const ids = raw.match(/<[^<>\s]+>/g)?.map((x) => x.slice(1, -1)) ?? raw.split(/\s+/).filter(Boolean);
  return [...new Set(ids)].slice(0, 100);
}

/** Case-insensitive header lookup. */
export function header(headers: Record<string, string> | null | undefined, name: string): string | null {
  if (!headers) return null;
  const k = Object.keys(headers).find((h) => h.toLowerCase() === name.toLowerCase());
  return k ? headers[k] ?? null : null;
}

/** Auto-replies, bounces and machine mail (RFC 3834 Auto-Submitted, X-Autoreply, Precedence: auto_reply). */
export function isAutoMessage(headers: Record<string, string> | null | undefined, from = ""): boolean {
  const auto = header(headers, "auto-submitted");
  if (auto && auto.toLowerCase() !== "no") return true;
  if (header(headers, "x-autoreply") || header(headers, "x-autorespond")) return true;
  if (/auto_reply|auto-reply/i.test(header(headers, "precedence") ?? "")) return true;
  return /^(mailer-daemon|postmaster)@/i.test(from);
}

/** Newsletters and bulk mail (List-Unsubscribe, List-Id, Precedence: bulk/list). */
export function isBulkMessage(headers: Record<string, string> | null | undefined): boolean {
  if (header(headers, "list-unsubscribe") || header(headers, "list-id")) return true;
  return /^(bulk|list|junk)$/i.test((header(headers, "precedence") ?? "").trim());
}

/** HTML → readable text, for mail that has no text part. Not a sanitizer: never render its output as HTML. */
export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|tr|h[1-6]|blockquote)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">").replace(/&quot;/gi, '"').replace(/&#39;/gi, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n\s*\n+/g, "\n\n")
    .trim();
}

const QUOTE_HEADERS = [
  /^\s*On .{3,200}wrote:\s*$/im,                       // Gmail / Apple
  /^\s*-{2,}\s*Original Message\s*-{2,}\s*$/im,          // Outlook (classic)
  /^\s*From:\s.+\n\s*(Sent|Date):\s.+/im,                // Outlook (new)
  /^\s*_{10,}\s*$/m,                                      // Outlook separator line
  /^\s*-{5,}\s*Forwarded message\s*-{5,}\s*$/im,
];
const SIGNATURE_MARKERS = [/^--\s*$/m, /^Sent from my (iPhone|iPad|Android|Galaxy|mobile).*$/im, /^Get Outlook for (iOS|Android).*$/im];
const DISCLAIMER = /^.*(this (e-?mail|message) (and any attachments )?(is|are) (confidential|intended solely)|disclaimer:|if you (have )?received this (e-?mail|message) in error).*$/im;

/**
 * Clean-up for reading and for the AI: drops quoted earlier messages, signatures and legal
 * disclaimers. The original text is always kept separately; this only affects the reading view.
 */
export function cleanBody(text: string | null | undefined): string {
  if (!text) return "";
  let s = text.replace(/\r\n/g, "\n");
  let cut = s.length;
  for (const re of QUOTE_HEADERS) { const m = re.exec(s); if (m && m.index > 0 && m.index < cut) cut = m.index; }
  // A run of "> " lines at the end is quoted history.
  const quoted = /\n(>.*\n?){2,}\s*$/.exec(s);
  if (quoted && quoted.index < cut) cut = quoted.index;
  s = s.slice(0, cut);
  for (const re of SIGNATURE_MARKERS) { const m = re.exec(s); if (m && m.index > 0) s = s.slice(0, m.index); }
  const d = DISCLAIMER.exec(s);
  if (d && d.index > s.length * 0.3) s = s.slice(0, d.index);
  const cleaned = s.replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n").trim();
  return cleaned || text.trim();
}

export function snippetOf(text: string, max = 200): string {
  const one = text.replace(/\s+/g, " ").trim();
  return one.length > max ? one.slice(0, max - 1) + "…" : one;
}

/**
 * Candidate reference numbers (BD-2026-00012, JOB-2026-0001, INV-00057, QT2026/0004 …). The database
 * matches them exactly against real job, breakdown and document numbers, so extra tokens do no harm.
 */
export function extractReferences(...texts: (string | null | undefined)[]): string[] {
  const out = new Set<string>();
  const re = /\b[A-Z]{2,6}(?:[-/ ]?\d{2,})(?:[-/]\d{1,})*\b/gi;
  for (const t of texts) {
    if (!t) continue;
    for (const m of t.matchAll(re)) {
      out.add(m[0].toUpperCase().replace(/ /g, "-"));
      out.add(m[0].toUpperCase());
      if (out.size >= 50) return [...out];
    }
  }
  return [...out];
}

export function normalizeSubject(subject: string | null | undefined): string {
  return (subject ?? "").replace(/^\s*((re|fw|fwd|aw|sv|wg|tr)\s*(\[\d+\])?\s*:\s*)+/i, "").replace(/\s+/g, " ").trim().toLowerCase();
}

/** File names safe to use in a storage key. */
export function safeFileName(name: string | null | undefined, fallback = "attachment"): string {
  const s = (name ?? "").normalize("NFKD").replace(/[^\w.\- ]+/g, "").replace(/\s+/g, "_").replace(/^\.+/, "").slice(0, 120);
  return s || fallback;
}

/**
 * "Open in mail": a mailto: link replying to everyone outside STGL on the conversation, with the
 * subject prefixed "Re:". The app never sends mail itself (owner decision 2026-12-17).
 */
export function replyMailto(opts: {
  subject: string | null; lastInbound?: { from: string; replyTo?: string[]; to?: string[]; cc?: string[] } | null;
  participants: string[]; ownAddresses: string[]; receivingDomain?: string | null; body?: string;
}): string {
  const own = new Set(opts.ownAddresses.map((a) => a.toLowerCase()));
  const outside = (a: string) => !own.has(a.toLowerCase()) && !(opts.receivingDomain && a.toLowerCase().endsWith("@" + opts.receivingDomain.toLowerCase()));
  const last = opts.lastInbound;
  const to = last ? (last.replyTo?.length ? last.replyTo : [last.from]).filter(outside) : opts.participants.filter(outside).slice(0, 1);
  const cc = last ? [...(last.to ?? []), ...(last.cc ?? [])].filter((a) => outside(a) && !to.includes(a)) : opts.participants.filter((a) => outside(a) && !to.includes(a));
  const subject = /^\s*re\s*:/i.test(opts.subject ?? "") ? opts.subject ?? "" : `Re: ${opts.subject ?? ""}`.trim();
  const q = new URLSearchParams();
  if (cc.length) q.set("cc", [...new Set(cc)].join(","));
  q.set("subject", subject);
  if (opts.body) q.set("body", opts.body);
  return `mailto:${[...new Set(to)].map(encodeURIComponent).join(",")}?${q.toString().replace(/\+/g, "%20")}`;
}

export const CATEGORIES = ["breakdown", "quote_request", "order", "payment", "complaint", "supplier", "internal", "newsletter", "spam", "other"] as const;
export type Category = (typeof CATEGORIES)[number];
export const URGENCIES = ["urgent", "high", "normal", "low"] as const;
export type Urgency = (typeof URGENCIES)[number];
export const CATEGORY_LABEL: Record<Category, string> = {
  breakdown: "Breakdown", quote_request: "Quote request", order: "Order / PO", payment: "Payment", complaint: "Complaint",
  supplier: "Supplier", internal: "Internal", newsletter: "Newsletter", spam: "Spam", other: "Other",
};
export const ENTITY_LABEL: Record<string, string> = {
  client: "Client", location: "Site", equipment: "Equipment", breakdown: "Breakdown", job: "Job", sales_document: "Document", staff: "Staff",
};
