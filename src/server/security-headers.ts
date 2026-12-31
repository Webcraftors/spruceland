/**
 * Browser protection headers for every response (docs/security/security-standard.md, section 5).
 * The nonce lets our own inline scripts run while any injected one is blocked. It reaches the router
 * through NONCE_HEADER on the internal request (src/router.tsx); a value sent by a visitor is replaced.
 * The script policy is sent only by the production build: the dev server and the Lovable editor preview
 * inject their own inline scripts.
 */
export const NONCE_HEADER = "x-csp-nonce";

/** Who may show the app in a frame: itself and the Lovable editor. Not *.lovable.app: anyone can publish a site there. */
const FRAME_ANCESTORS = "'self' https://lovable.dev";

export function newNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(18));
  return btoa(String.fromCharCode(...bytes));
}

export function withNonce(request: Request, nonce: string): Request {
  // Node servers (the dev server, the Lovable preview, Vercel) pass their own kind of request, which can't be
  // copied but can be changed; Cloudflare passes a real one, which can be copied but not changed.
  try {
    request.headers.set(NONCE_HEADER, nonce);
    if (request.headers.get(NONCE_HEADER) === nonce) return request;
  } catch { /* read-only headers */ }
  const headers = new Headers(request.headers);
  headers.set(NONCE_HEADER, nonce);
  return new Request(request, { headers });
}

export function contentSecurityPolicy(nonce: string, supabaseUrl: string | undefined): string {
  let backend = "";
  if (supabaseUrl) {
    const u = new URL(supabaseUrl);
    backend = ` ${u.origin} ${u.protocol === "https:" ? "wss" : "ws"}://${u.host}`;
  }
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}'`,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' data: https://fonts.gstatic.com",
    "img-src 'self' data: blob: https:",
    "media-src 'self' blob: https:",
    `connect-src 'self'${backend}`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    `frame-ancestors ${FRAME_ANCESTORS}`,
  ].join("; ");
}

export function withSecurityHeaders(response: Response, opts: { nonce: string; supabaseUrl?: string | undefined; production: boolean }): Response {
  const headers = new Headers(response.headers);
  headers.set("Content-Security-Policy", opts.production ? contentSecurityPolicy(opts.nonce, opts.supabaseUrl) : `frame-ancestors ${FRAME_ANCESTORS} http://localhost:3000`);
  headers.set("X-Content-Type-Options", "nosniff");
  // The invitation link carries a one-time token, so no address is ever passed to another site.
  headers.set("Referrer-Policy", "same-origin");
  headers.set("Permissions-Policy", "geolocation=(), microphone=(), payment=(), usb=(), camera=(self)");
  if (opts.production) headers.set("Strict-Transport-Security", "max-age=31536000");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
