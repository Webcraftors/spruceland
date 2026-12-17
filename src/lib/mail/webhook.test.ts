import { describe, expect, it } from "vitest";
import { signWebhook, verifyWebhook } from "./webhook";

const h = (m: Record<string, string>) => ({ get: (n: string) => m[n] ?? null });

describe("Resend / Standard Webhooks signature", () => {
  // Published Standard Webhooks (svix) example vector.
  const secret = "whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw";
  const id = "msg_p5jXN8AQM9LWM0D4loKWxJek";
  const ts = "1614265330";
  const body = '{"test": 2432232314}';

  it("matches the published example signature", async () => {
    expect(await signWebhook(secret, id, ts, body)).toBe("g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=");
  });

  it("accepts webhook-* and svix-* headers, with several signatures", async () => {
    const sig = await signWebhook(secret, id, ts, body);
    expect(await verifyWebhook(secret, h({ "webhook-id": id, "webhook-timestamp": ts, "webhook-signature": `v1,${sig}` }), body, 1614265330)).toBe(true);
    expect(await verifyWebhook(secret, h({ "svix-id": id, "svix-timestamp": ts, "svix-signature": `v1,AAAA v1,${sig}` }), body, 1614265400)).toBe(true);
  });

  it("rejects a changed body, a wrong secret, old timestamps and missing headers", async () => {
    const sig = await signWebhook(secret, id, ts, body);
    const ok = { "webhook-id": id, "webhook-timestamp": ts, "webhook-signature": `v1,${sig}` };
    expect(await verifyWebhook(secret, h(ok), body + " ", 1614265330)).toBe(false);
    expect(await verifyWebhook("whsec_" + btoa("another-secret-value"), h(ok), body, 1614265330)).toBe(false);
    expect(await verifyWebhook(secret, h(ok), body, 1614265330 + 3600)).toBe(false);
    expect(await verifyWebhook(secret, h({ "webhook-id": id }), body, 1614265330)).toBe(false);
  });
});
