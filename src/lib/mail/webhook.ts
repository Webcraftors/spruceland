/**
 * Verifies a Resend webhook. Resend signs webhooks with the Standard Webhooks scheme (its own SDK's
 * `webhooks.verify` wraps the `standardwebhooks` library with the headers webhook-id,
 * webhook-timestamp and webhook-signature; Resend's docs show the same values under svix-id,
 * svix-timestamp and svix-signature, so both spellings are accepted).
 *
 * signed content = `${id}.${timestamp}.${body}`; key = base64-decoded secret after "whsec_";
 * signature header = space-separated "v1,<base64 HMAC-SHA256>" entries.
 */
export interface WebhookHeaders { get(name: string): string | null }

const TOLERANCE_SECONDS = 5 * 60;

function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesToB64(bytes: ArrayBuffer): string {
  let s = "";
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s);
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function signWebhook(secret: string, id: string, timestamp: string, body: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", b64ToBytes(secret.replace(/^whsec_/, "")) as BufferSource, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return bytesToB64(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${id}.${timestamp}.${body}`)));
}

export async function verifyWebhook(secret: string, headers: WebhookHeaders, body: string, nowSeconds = Math.floor(Date.now() / 1000)): Promise<boolean> {
  const id = headers.get("webhook-id") ?? headers.get("svix-id");
  const ts = headers.get("webhook-timestamp") ?? headers.get("svix-timestamp");
  const sig = headers.get("webhook-signature") ?? headers.get("svix-signature");
  if (!secret || !id || !ts || !sig || !/^\d+$/.test(ts)) return false;
  if (Math.abs(nowSeconds - Number(ts)) > TOLERANCE_SECONDS) return false;
  let expected: string;
  try { expected = await signWebhook(secret, id, ts, body); } catch { return false; }
  return sig.split(" ").some((part) => {
    const [version, value] = part.split(",", 2);
    return version === "v1" && !!value && timingSafeEqual(value, expected);
  });
}
