import { describe, expect, it, vi } from "vitest";
import { signWebhook } from "@/lib/mail/webhook";
import { handleMailInbound, toIngestPayload, type InboundDeps } from "./mail-inbound.server";

const SECRET = "whsec_" + btoa("test-secret-for-mail-inbound");
const EMAIL = {
  id: "em_1", from: "J Banda <j.banda@yalelo.com>", to: ["ops-1a2b3c4d@in.example.com"], cc: null, bcc: null, reply_to: null,
  received_for: ["ops-1a2b3c4d@in.example.com"], created_at: "2026-12-17T08:00:00Z", subject: "Re: BD-2026-00012 Kafue weighbridge",
  text: "Still reading heavy.\n\nOn Tue, Ops wrote:\n> old\n> older", html: null, message_id: "<abc@yalelo.com>",
  headers: { From: "J Banda <j.banda@yalelo.com>", To: "ops@stgl.co.zm", "In-Reply-To": "<prev@stgl.co.zm>", References: "<root@stgl.co.zm> <prev@stgl.co.zm>", Date: "Wed, 17 Dec 2026 10:00:00 +0200", "X-Secret": "drop me" },
  raw: { download_url: "https://files.example/raw" },
};

async function signed(body: string, secret = SECRET) {
  const id = "msg_1", ts = String(Math.floor(Date.now() / 1000));
  return new Request("https://app.example/api/public/mail-inbound", {
    method: "POST", body,
    headers: { "content-type": "application/json", "webhook-id": id, "webhook-timestamp": ts, "webhook-signature": `v1,${await signWebhook(secret, id, ts, body)}` },
  });
}

function deps(over: Partial<InboundDeps> = {}) {
  const uploads: string[] = [];
  const calls: { fn: string; args: Record<string, unknown> }[] = [];
  const fetchMock = vi.fn(async (url: string | URL | Request, _init?: RequestInit) => {
    const u = String(url);
    if (u.endsWith("/emails/receiving/em_1?html_format=cid")) return Response.json(EMAIL);
    if (u.includes("/emails/receiving/em_1/attachments")) return Response.json({ has_more: false, data: [
      { id: "at1", filename: "job card.pdf", size: 1000, content_type: "application/pdf", download_url: "https://files.example/at1" },
      { id: "at2", filename: "huge.zip", size: 900 * 1024 * 1024, content_type: "application/zip", download_url: "https://files.example/at2" },
    ] });
    if (u.startsWith("https://files.example/")) return new Response(new Uint8Array([1, 2, 3]));
    return new Response("not found", { status: 404 });
  });
  const d: InboundDeps = {
    fetch: fetchMock as unknown as typeof fetch,
    rpc: async (fn, args) => { calls.push({ fn, args }); return { data: { message_id: "m1", thread_id: "t1", duplicate: false }, error: null }; },
    upload: async (path) => { uploads.push(path); },
    maxAttachmentBytes: async () => 25 * 1024 * 1024,
    env: (n) => ({ RESEND_WEBHOOK_SECRET: SECRET, RESEND_API_KEY: "re_test" } as Record<string, string>)[n],
    ...over,
  };
  return { d, uploads, calls, fetchMock };
}

const event = JSON.stringify({ type: "email.received", data: { email_id: "em_1" } });

describe("mail inbound webhook (mocked network)", () => {
  it("is off until both secrets are set", async () => {
    const { d } = deps({ env: () => undefined });
    expect((await handleMailInbound(await signed(event), d)).status).toBe(503);
  });

  it("rejects a bad signature without calling Resend or the database", async () => {
    const { d, calls, fetchMock } = deps();
    const res = await handleMailInbound(await signed(event, "whsec_" + btoa("wrong")), d);
    expect(res.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(calls).toHaveLength(0);
  });

  it("ignores other event types", async () => {
    const { d, calls } = deps();
    const res = await handleMailInbound(await signed(JSON.stringify({ type: "email.sent", data: {} })), d);
    expect(await res.json()).toEqual({ ignored: "email.sent" });
    expect(calls).toHaveLength(0);
  });

  it("stores attachments and the original, skips oversize files, and ingests once", async () => {
    const { d, calls, uploads, fetchMock } = deps();
    const res = await handleMailInbound(await signed(event), d);
    expect(res.status).toBe(200);
    expect(fetchMock.mock.calls[0]![1]).toMatchObject({ headers: { Authorization: "Bearer re_test" } });
    expect(uploads).toHaveLength(2);
    expect(uploads[0]).toMatch(/^\d{4}\/\d{2}\/em_1\/at1-job_card.pdf$/);
    expect(uploads[1]).toMatch(/\/original\.eml$/);
    expect(calls).toHaveLength(1);
    const p = calls[0]!.args["p_message"] as ReturnType<typeof toIngestPayload>;
    expect(calls[0]!.fn).toBe("mail_ingest_message");
    expect(p.attachments.map((a) => a["status"])).toEqual(["stored", "too_large"]);
    expect(p.raw_storage_path).toBe(uploads[1]);
  });

  it("answers 200 when capture is switched off and 500 on other database errors", async () => {
    const off = deps({ rpc: async () => ({ data: null, error: { message: "Mail capture is switched off" } }) });
    expect(await (await handleMailInbound(await signed(event), off.d)).json()).toEqual({ ignored: "capture off" });
    const bad = deps({ rpc: async () => ({ data: null, error: { message: "boom" } }) });
    expect((await handleMailInbound(await signed(event), bad.d)).status).toBe(500);
  });
});

describe("toIngestPayload", () => {
  it("maps Resend's message to the ingest payload", () => {
    const p = toIngestPayload(EMAIL, [], null);
    expect(p.from).toEqual({ address: "j.banda@yalelo.com", name: "J Banda" });
    expect(p.to.map((a) => a.address)).toEqual(["ops@stgl.co.zm"]);
    expect(p.message_id).toBe("abc@yalelo.com");
    expect(p.in_reply_to).toBe("prev@stgl.co.zm");
    expect(p.references).toEqual(["root@stgl.co.zm", "prev@stgl.co.zm"]);
    expect(p.clean_text).toBe("Still reading heavy.");
    expect(p.sent_at).toBe("2026-12-17T08:00:00.000Z");
    expect(p.delivered_to).toContain("ops-1a2b3c4d@in.example.com");
    expect(p.refs).toContain("BD-2026-00012");
    expect(Object.keys(p.headers)).not.toContain("x-secret");
  });
});
