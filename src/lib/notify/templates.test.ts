import { describe, expect, it } from "vitest";
import { breakdownEmail, invitationEmail, financeDocumentEmail } from "./templates";

const b = { reference: "BD-1", client: "Yalelo", location: "Kafue", equipment: null, priority: "high", fault: "<x>", reportedAt: "now", reason: "No response" };
describe("email templates", () => {
  it("escalation subject is flagged ESCALATED with priority", () => {
    expect(breakdownEmail("escalated", b, "u").subject).toBe("ESCALATED: Breakdown BD-1 – Yalelo [HIGH]");
  });
  it("escapes client-supplied fault text", () => {
    expect(breakdownEmail("reported", b, "u").html).toContain("&lt;x&gt;");
  });
  it("invitation links to the accept URL", () => {
    expect(invitationEmail({ orgName: "Yalelo", fullName: null, acceptUrl: "https://a/invite?token=t", expiresAt: "1" }).html).toContain("https://a/invite?token=t");
  });
  it("finance email escapes the message and lists bank details", () => {
    const m = financeDocumentEmail({ title: "Tax invoice", number: "INV-2026-0001", clientName: "Yalelo", currency: "ZMW", total: "K 232.00", company: "STGL",
      banks: [{ label: "ZANACO ZMW", bank: "ZANACO", accountName: "STGL", accountNumber: "123", branch: null, swift: null, mobile: null }] }, "https://a/document/1?portal=client", "<b>hi</b>");
    expect(m.subject).toBe("Tax invoice INV-2026-0001 from STGL");
    expect(m.html).toContain("&lt;b&gt;hi&lt;/b&gt;");
    expect(m.html).toContain("Acc 123");
  });
});
