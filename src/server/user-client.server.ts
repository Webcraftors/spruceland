import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";

export const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * Resolves the caller from their bearer token and returns a Supabase client that acts AS THEM, so
 * every database call is checked by the same permission functions the app uses. Returns a Response
 * to send back when the request is not acceptable (wrong origin, signed out, too large).
 * Same rules as the invitation route (src/server/invitations.server.ts).
 */
export async function userClientFromRequest(request: Request, maxBytes = 16000): Promise<{ client: SupabaseClient<Database>; userId: string; body: string } | Response> {
  const origin = request.headers.get("Origin");
  if (origin && origin !== new URL(request.url).origin) return Response.json({ error: "Origin not permitted" }, { status: 403, headers: NO_STORE });
  const token = /^Bearer\s+(\S+)$/i.exec(request.headers.get("Authorization") ?? "")?.[1];
  if (!token) return Response.json({ error: "Please sign in" }, { status: 401, headers: NO_STORE });
  const url = process.env["SUPABASE_URL"], key = process.env["SUPABASE_PUBLISHABLE_KEY"];
  if (!url || !key) return Response.json({ error: "Sign-in unavailable" }, { status: 503, headers: NO_STORE });
  if (Number(request.headers.get("Content-Length") ?? 0) > maxBytes) return Response.json({ error: "Request too large" }, { status: 413, headers: NO_STORE });
  const client = createClient<Database>(url, key, { auth: { persistSession: false, autoRefreshToken: false }, global: { headers: { Authorization: `Bearer ${token}`, apikey: key } } });
  const { data, error } = await client.auth.getUser(token);
  if (error || !data.user) return Response.json({ error: "Please sign in again" }, { status: 401, headers: NO_STORE });
  const body = await request.text();
  if (body.length > maxBytes) return Response.json({ error: "Request too large" }, { status: 413, headers: NO_STORE });
  return { client, userId: data.user.id, body };
}
