import { NO_STORE } from "@/server/no-store";

/** Shared request/response safety for the server routes (docs/security/security-standard.md). */

/** Reads the body, giving up as soon as it passes maxBytes, whatever Content-Length says. Null = too large. */
export async function readBodyLimited(request: Request, maxBytes: number): Promise<string | null> {
  if (Number(request.headers.get("Content-Length") ?? 0) > maxBytes) return null;
  if (!request.body) return "";
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let size = 0, text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.byteLength;
    if (size > maxBytes) { await reader.cancel().catch(() => undefined); return null; }
    text += decoder.decode(value, { stream: true });
  }
}

export interface DbError { message: string; code?: string | undefined }

/** Codes our own functions raise with a message written for people. */
const WRITTEN_FOR_PEOPLE = new Set(["22023", "42501", "40001", "23505", "P0001", "PT429"]);
/** What Postgres itself says under those same codes. */
const DATABASE_WORDING = /violates|permission denied for|must be owner|could not serialize|invalid input syntax|relation "|function public\.|row-level security|out of range/i;

/** The text a person may see. Anything our functions did not write goes to the server log only. */
export function publicDbMessage(error: DbError, fallback: string): string {
  if (error.code && WRITTEN_FOR_PEOPLE.has(error.code) && !DATABASE_WORDING.test(error.message)) return error.message;
  console.error("database error", error.code ?? "", error.message);
  return fallback;
}

/** An Error already safe to show; everything else is replaced by a plain message. */
export class PublicError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

export function dbFailure(error: DbError, fallback: string): PublicError {
  return new PublicError(publicDbMessage(error, fallback), error.code === "42501" ? 403 : error.code === "PT429" ? 429 : 400);
}

export const tooLarge = () => Response.json({ error: "Request too large" }, { status: 413, headers: NO_STORE });

/** The caller's network address, IPv6 grouped by /64. Only Cloudflare's own header is trusted. */
export function clientAddress(request: Request): string {
  const ip = (request.headers.get("CF-Connecting-IP") ?? "").trim().toLowerCase();
  if (!ip) return "unknown";
  if (!ip.includes(":")) return ip;
  const [head = "", tail] = ip.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const full = tail === undefined ? left : [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right];
  return `${full.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":")}::/64`;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- functions added in 0022; types regenerate after it is applied
type Rpc = (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: any; error: DbError | null }>;

function limited(retryAfter: number): Response {
  const wait = Math.max(1, Math.ceil(retryAfter));
  const when = wait < 90 ? "in a minute" : wait < 5400 ? `in about ${Math.ceil(wait / 60)} minutes` : `in about ${Math.ceil(wait / 3600)} hours`;
  return Response.json({ error: `Too many requests. Try again ${when}.` }, { status: 429, headers: { ...NO_STORE, "Retry-After": String(wait) } });
}

/**
 * Counts one use of a limit and returns the refusal, if any. The counters live in the database
 * (migration 0022). Until that is applied, or if it can't be reached, the request goes on and the gap is
 * logged: the permission checks still apply, and an outage of the counter must not stop work.
 */
async function count(rpc: Rpc, fn: string, args: Record<string, unknown>): Promise<Response | null> {
  try {
    const { data, error } = await rpc(fn, args);
    if (error) { console.error("limit not counted", error.code ?? "", error.message); return null; }
    return data?.allowed === false ? limited(Number(data.retry_after ?? 60)) : null;
  } catch (e) { console.error("limit not counted", e instanceof Error ? e.message : ""); return null; }
}

/** Per person, called with their own session. */
export const checkPersonLimit = (rpc: Rpc, action: string) => count(rpc, "use_my_limit", { p_action: action });

/** Per network address, for routes used before anyone is signed in. Uses the service role. */
export const checkAddressLimit = (rpc: Rpc, request: Request, action: string) => count(rpc, "use_address_limit", { p_action: action, p_address: clientAddress(request) });
