import type { Rpc } from "@/lib/assistant/tools";

/**
 * Entries only the app server may write (stored messages, usage, tool log, proposals, action results) go
 * through assistant_server_write (migration 0021), signed with ASSISTANT_SIGNING_SECRET. The call still
 * runs as the signed-in person; the signature proves it came from this server and not from their browser.
 */
export type ServerWrite = (op: string, fields: Record<string, unknown>) => Promise<unknown>;

export function serverWriter(rpc: Rpc, userId: string, secret: string): ServerWrite {
  return async (op, fields) => {
    const payload = JSON.stringify({ ...fields, op, user_id: userId, nonce: crypto.randomUUID(), ts: Math.floor(Date.now() / 1000) });
    return rpc("assistant_server_write", { p_payload: payload, p_signature: await sign(payload, secret) });
  };
}

export async function sign(payload: string, secret: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, enc.encode(payload));
  return [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
