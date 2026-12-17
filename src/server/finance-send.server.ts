import { z } from "zod";
import { financeDocumentEmail } from "@/lib/notify/templates";
import { formatMoney } from "@/lib/finance/money";
import { DOCUMENT_LABELS, type DocumentType } from "@/lib/finance/numbering";
import { userClientFromRequest, NO_STORE } from "@/server/user-client.server";

const APP_URL = "https://spruceland.lovable.app";
export const SendInput = z.object({
  organizationId: z.string().uuid(), documentId: z.string().uuid(),
  to: z.array(z.string().trim().email().max(255)).min(1).max(10), message: z.string().max(2000).optional().nullable(),
});

const date = (d: string | null | undefined) => (d ? new Date(d).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : null);

/** POST /api/public/finance-send: email a sent/issued document. The permission check and the audit
 *  entry happen in record_document_email, called as the signed-in user, before anything is sent. */
export async function handleFinanceSend(request: Request) {
  const auth = await userClientFromRequest(request);
  if (auth instanceof Response) return auth;
  let input: z.infer<typeof SendInput>;
  try { input = SendInput.parse(JSON.parse(auth.body)); } catch { return Response.json({ error: "Check the email addresses" }, { status: 400, headers: NO_STORE }); }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- function added in 0014; types regenerate after it is applied
  const { data, error } = await (auth.client.rpc as any)("record_document_email", { p_organization_id: input.organizationId, p_document_id: input.documentId, p_recipients: input.to });
  if (error) return Response.json({ error: error.message }, { status: /denied|42501/i.test(error.message) ? 403 : 400, headers: NO_STORE });
  const d = data as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  const type = d["document_type"] as DocumentType;
  const title = type === "invoice" && d["vat_registered"] ? "Tax invoice" : DOCUMENT_LABELS[type];
  const company = d["company"]?.["trading_name"] || d["company"]?.["legal_name"] || "Spruceland Technologies Group";
  const mail = financeDocumentEmail({
    title, number: d["number"], clientName: d["client_name"], currency: d["currency"], total: formatMoney(Number(d["total"]), d["currency"]),
    balance: d["balance_due"] != null && Number(d["balance_due"]) !== Number(d["total"]) ? formatMoney(Number(d["balance_due"]), d["currency"]) : null,
    issueDate: date(d["issue_date"]), dueDate: date(d["due_date"]), expiryDate: type === "quote" ? date(d["expiry_date"]) : null, company,
    banks: ((d["bank_accounts"] ?? []) as Record<string, string | null>[]).filter((b) => b["currency"] === d["currency"]).map((b) => ({
      label: b["label"] ?? "Bank", bank: b["bank_name"] ?? null, accountName: b["account_name"] ?? null, accountNumber: b["account_number"] ?? null, branch: b["branch"] ?? null, swift: b["swift_code"] ?? null, mobile: b["mobile_money_number"] ?? null })),
  }, `${APP_URL}/document/${input.documentId}?portal=client`, input.message);
  try {
    const { sendResendEmail } = await import("@/lib/notify/providers.server");
    const id = await sendResendEmail(input.to, mail.subject, mail.html, `finance-${input.documentId}-${Date.now()}`);
    return Response.json({ ok: true, emailed: Boolean(id) }, { headers: NO_STORE });
  } catch (e) {
    return Response.json({ ok: false, error: e instanceof Error && /not configured/.test(e.message) ? "Email sending is not set up yet (Resend keys)." : "The email could not be sent. Try again." }, { status: 502, headers: NO_STORE });
  }
}
