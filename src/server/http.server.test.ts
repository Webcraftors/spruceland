import { describe, expect, it, vi } from "vitest";
import { checkPersonLimit, clientAddress, publicDbMessage, readBodyLimited } from "@/server/http.server";
import { contentSecurityPolicy, newNonce, NONCE_HEADER, withNonce, withSecurityHeaders } from "@/server/security-headers";

const from = (ip: string) => new Request("https://app.test/", { headers: { "CF-Connecting-IP": ip, "X-Forwarded-For": "9.9.9.9" } });

describe("request limits", () => {
  it("stops reading a body that is too large even when no length is declared", async () => {
    let sent = 0;
    const endless = new ReadableStream<Uint8Array>({ pull(c) { sent += 1000; c.enqueue(new Uint8Array(1000)); } });
    const request = new Request("https://app.test/", { method: "POST", body: endless, duplex: "half" } as RequestInit);
    expect(await readBodyLimited(request, 5000)).toBeNull();
    expect(sent).toBeLessThan(10000);
    expect(await readBodyLimited(new Request("https://app.test/", { method: "POST", body: "héllo" }), 6)).toBe("héllo");
  });

  it("groups IPv6 by network and ignores headers a visitor can write", () => {
    expect(clientAddress(from("41.1.2.3"))).toBe("41.1.2.3");
    expect(clientAddress(from("2001:db8:1:2:aaaa::1"))).toBe(clientAddress(from("2001:0db8:0001:0002:bbbb:1:2:3")));
    expect(clientAddress(new Request("https://app.test/", { headers: { "X-Forwarded-For": "9.9.9.9" } }))).toBe("unknown");
  });

  it("refuses over the limit with a wait time, and goes on while the counter is missing", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const over = await checkPersonLimit(async () => ({ data: { allowed: false, retry_after: 600 }, error: null }), "x");
    expect(over?.status).toBe(429);
    expect(over?.headers.get("Retry-After")).toBe("600");
    expect(await checkPersonLimit(async () => ({ data: null, error: { code: "PGRST202", message: "no function" } }), "x")).toBeNull();
  });

  it("shows only messages written for people", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(publicDbMessage({ code: "22023", message: "Pick a site" }, "Failed")).toBe("Pick a site");
    expect(publicDbMessage({ code: "42501", message: "permission denied for table jobs" }, "Failed")).toBe("Failed");
    expect(publicDbMessage({ code: "42P01", message: 'relation "public.jobs" does not exist' }, "Failed")).toBe("Failed");
  });
});

describe("browser protection headers", () => {
  it("allows only our own scripts, with a nonce a visitor can't choose", () => {
    const nonce = newNonce();
    expect(newNonce()).not.toBe(nonce);
    expect(withNonce(new Request("https://app.test/", { headers: { [NONCE_HEADER]: "mine" } }), nonce).headers.get(NONCE_HEADER)).toBe(nonce);
    const scripts = contentSecurityPolicy(nonce, "https://db.test").split("; ").find((d) => d.startsWith("script-src"));
    expect(scripts).toBe(`script-src 'self' 'nonce-${nonce}'`);
  });

  it("works with a server's own request type and with read-only headers", () => {
    const own = { headers: new Headers({ [NONCE_HEADER]: "mine" }) } as Request; // new Request(own) would throw
    expect(withNonce(own, "n").headers.get(NONCE_HEADER)).toBe("n");
    const fixed = new Request("https://app.test/", { headers: { [NONCE_HEADER]: "mine" } });
    fixed.headers.set = () => { throw new TypeError("immutable"); };
    expect(withNonce(fixed, "n").headers.get(NONCE_HEADER)).toBe("n");
  });

  it("keeps the response and adds the headers", async () => {
    const r = withSecurityHeaders(Response.json({ ok: 1 }, { status: 201 }), { nonce: "n", production: true });
    expect(r.status).toBe(201);
    expect(await r.json()).toEqual({ ok: 1 });
    expect(r.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(r.headers.get("Content-Security-Policy")).not.toContain("lovable.app");
  });
});
