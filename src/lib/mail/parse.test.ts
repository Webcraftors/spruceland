import { describe, expect, it } from "vitest";
import {
  cleanBody, extractReferences, header, htmlToText, isAutoMessage, isBulkMessage, normalizeSubject, parseAddress, parseAddressList,
  parseMessageIds, replyMailto, safeFileName, snippetOf,
} from "./parse";

describe("addresses", () => {
  it("parses display names and lower-cases addresses", () => {
    expect(parseAddress('"Kabwe M" <Kabwe@Yalelo.com>')).toEqual({ address: "kabwe@yalelo.com", name: "Kabwe M" });
    expect(parseAddress("ops@stgl.co.zm")).toEqual({ address: "ops@stgl.co.zm", name: null });
    expect(parseAddress("not an address")).toBeNull();
  });
  it("splits lists without breaking quoted names that contain commas, and drops duplicates", () => {
    const list = parseAddressList('"Banda, J" <j.banda@yalelo.com>, ops@stgl.co.zm; OPS@stgl.co.zm');
    expect(list.map((a) => a.address)).toEqual(["j.banda@yalelo.com", "ops@stgl.co.zm"]);
    expect(list[0]!.name).toBe("Banda, J");
    expect(parseAddressList(["a@x.com", "b@y.com"]).length).toBe(2);
  });
});

describe("headers", () => {
  it("reads message ids and headers case-insensitively", () => {
    expect(parseMessageIds("<a@x> <b@y>\n <a@x>")).toEqual(["a@x", "b@y"]);
    expect(header({ "In-Reply-To": "<a@x>" }, "in-reply-to")).toBe("<a@x>");
  });
  it("spots auto-replies, bounces and bulk mail", () => {
    expect(isAutoMessage({ "Auto-Submitted": "auto-replied" })).toBe(true);
    expect(isAutoMessage({ "Auto-Submitted": "no" })).toBe(false);
    expect(isAutoMessage({}, "MAILER-DAEMON@mx.example.com")).toBe(true);
    expect(isBulkMessage({ "List-Unsubscribe": "<mailto:x>" })).toBe(true);
    expect(isBulkMessage({ Precedence: "bulk" })).toBe(true);
    expect(isBulkMessage({ Subject: "hi" })).toBe(false);
  });
});

describe("bodies", () => {
  it("turns HTML into text without scripts or styles", () => {
    const t = htmlToText("<style>p{}</style><p>Scale&nbsp;at <b>Kafue</b> is down</p><script>alert(1)</script><br>Thanks");
    expect(t).toContain("Scale at Kafue is down");
    expect(t).toContain("Thanks");
    expect(t).not.toMatch(/alert|p\{\}/);
  });
  it("drops quoted history, signatures and disclaimers but never returns empty", () => {
    const body = "The weighbridge at Kafue is reading 40kg heavy.\n\nOn Mon, 15 Dec 2026, Ops <ops@stgl.co.zm> wrote:\n> earlier text\n> more";
    expect(cleanBody(body)).toBe("The weighbridge at Kafue is reading 40kg heavy.");
    expect(cleanBody("Please send the quote.\n--\nJ Banda\nYalelo")).toBe("Please send the quote.");
    expect(cleanBody("Hello\n\nSent from my iPhone")).toBe("Hello");
    expect(cleanBody("-- \nonly a signature")).toContain("only a signature");
    expect(snippetOf("a ".repeat(300), 20).length).toBe(20);
  });
});

describe("references and subjects", () => {
  it("finds job, breakdown and document numbers", () => {
    const refs = extractReferences("Re: BD-2026-00012 follow up", "See invoice INV-00057 and quote QT 2026");
    expect(refs).toContain("BD-2026-00012");
    expect(refs).toContain("INV-00057");
    expect(refs).toContain("QT-2026");
  });
  it("normalises reply and forward prefixes", () => {
    expect(normalizeSubject("RE: Fwd: Re[2]:  Kafue   scale ")).toBe("kafue scale");
  });
  it("makes storage-safe file names", () => {
    expect(safeFileName("../../etc/passwd")).toBe("etcpasswd");
    expect(safeFileName("Job card (final).pdf")).toBe("Job_card_final.pdf");
    expect(safeFileName("")).toBe("attachment");
  });
});

describe("Reply in my mail", () => {
  it("replies to the outside sender, copies outside recipients, never STGL's own addresses", () => {
    const link = replyMailto({
      subject: "Kafue weighbridge",
      lastInbound: { from: "j.banda@yalelo.com", to: ["ops@stgl.co.zm", "k.m@yalelo.com"], cc: ["ops-1a2b3c4d@in.example.com"] },
      participants: [], ownAddresses: ["ops@stgl.co.zm"], receivingDomain: "in.example.com",
    });
    expect(link.startsWith("mailto:")).toBe(true);
    const url = new URL(link);
    expect(decodeURIComponent(url.pathname)).toBe("j.banda@yalelo.com");
    expect(url.searchParams.get("cc")).toBe("k.m@yalelo.com");
    expect(url.searchParams.get("subject")).toBe("Re: Kafue weighbridge");
  });
  it("uses Reply-To when given and keeps an existing Re:", () => {
    const url = new URL(replyMailto({ subject: "Re: Quote", lastInbound: { from: "noreply@x.com", replyTo: ["sales@x.com"] }, participants: [], ownAddresses: [] }));
    expect(decodeURIComponent(url.pathname)).toBe("sales@x.com");
    expect(url.searchParams.get("subject")).toBe("Re: Quote");
  });
});
