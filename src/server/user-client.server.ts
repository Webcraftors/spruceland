import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { readBodyLimited, tooLarge } from "@/server/http.server";
import { NO_STORE } from "@/server/no-store";

export { NO_STORE };

/**
 * Resolves the caller from their bearer token and returns a Supabase client that acts AS THEM, so
 * every database call is checked by the same permission functions the app uses. Returns a Response
 * to send back when the request is not acceptable (wrong origin, signed out, too large).
 * The account's email must be confirmed.
 */
export async function userClientFromRequest(request: Request, maxBytes = 16000): Promise<{ client: SupabaseClient<Database>; userId: string; body: string } | Response> {
  const origin = request.headers.get("Origin");
  if (origin && origin !== new URL(request.url).origin) return Response.json({ error: "Origin not permitted" }, { status: 403, headers: NO_STORE });
  const token = /^Bearer\s+(\S+)$/i.exec(request.headers.get("Authorization") ?? "")?.[1];
  if (!token) return Response.json({ error: "Please sign in" }, { status: 401, headers: NO_STORE });
  const url = process.env["SUPABASE_URL"], key = process.env["SUPABASE_PUBLISHABLE_KEY"];
  if (!url || !key) return Response.json({ error: "Sign-in unavailable" }, { status: 503, headers: NO_STORE });
  if (Number(request.headers.get("Content-Length") ?? 0) > maxBytes) return tooLarge();
  const client = createClient<Database>(url, key, { auth: { persistSession: false, autoRefreshToken: false }, global: { headers: { Authorization: `Bearer ${token}`, apikey: key } } });
  const { data, error } = await client.auth.getUser(token);
  if (error || !data.user) return Response.json({ error: "Please sign in again" }, { status: 401, headers: NO_STORE });
  if (!data.user.email_confirmed_at) return Response.json({ error: "Confirm your email address first" }, { status: 401, headers: NO_STORE });
  const body = await readBodyLimited(request, maxBytes);
  if (body === null) return tooLarge();
  return { client, userId: data.user.id, body };
}
