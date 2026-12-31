import { z } from "zod";
import { financeDocumentEmail } from "@/lib/notify/templates";
import { formatMoney } from "@/lib/finance/money";
import { DOCUMENT_LABELS, type DocumentType } from "@/lib/finance/numbering";
import { userClientFromRequest, NO_STORE } from "@/server/user-client.server";
import { dbFailure, type DbError } from "@/server/http.server";

const APP_URL = "https://spruceland.lovable.app";
export const MAX_RECIPIENTS = 5;
export const SendInput = z.object({
  organizationId: z.guid(), documentId: z.guid(),
  to: z.array(z.string().trim().toLowerCase().max(255).pipe(z.email())).min(1).max(MAX_RECIPIENTS), message: z.string().max(2000).optional().nullable(),
  /** Made once per send by the screen and reused when the same send is retried, so a retry can't email twice. */
  requestId: z.guid(),
  /** The person has seen and accepted the addresses not used for this client before. */
  confirmNewAddresses: z.boolean().optional(),
});

const date = (d: string | null | undefined) => (d ? new Date(d).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : null);

async function sendKey(input: z.infer<typeof SendInput>): Promise<string> {
  const text = JSON.stringify([input.documentId, [...input.to].sort(), input.message ?? "", input.requestId]);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return `finance-${Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

/** POST /api/public/finance-send: email a sent/issued document. The permission check and the audit
 *  entry happen in record_document_email, called as the signed-in user, before anything is sent. */
export async function handleFinanceSend(request: Request) {
  const auth = await userClientFromRequest(request);
  if (auth instanceof Response) return auth;
  let input: z.infer<typeof SendInput>;
  try { input = SendInput.parse(JSON.parse(auth.body)); } catch { return Response.json({ error: `Check the email addresses (at most ${MAX_RECIPIENTS})` }, { status: 400, headers: NO_STORE }); }
  input.to = [...new Set(input.to)];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- functions added in 0014 and 0022; types regenerate after they are applied
  const rpc = auth.client.rpc.bind(auth.client) as any as (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: any; error: DbError | null }>;
  const target = { p_organization_id: input.organizationId, p_document_id: input.documentId, p_recipients: input.to };
  const refuse = (error: DbError) => { const e = dbFailure(error, "The document could not be emailed. Try again."); return Response.json({ error: e.message }, { status: e.status, headers: NO_STORE }); };
  if (!input.confirmNewAddresses) {
    const seen = await rpc("list_new_document_recipients", target);
    if (seen.error && !["PGRST202", "42883"].includes(seen.error.code ?? "")) return refuse(seen.error);
    // Before 0022 is applied nothing can say which addresses are new, so every address is confirmed.
    const fresh: string[] = seen.error ? input.to : (seen.data ?? []);
    if (fresh.length) return Response.json({ error: "Confirm the new addresses", newAddresses: fresh }, { status: 409, headers: NO_STORE });
  }
  const { data, error } = await rpc("record_document_email", target);
  if (error) return refuse(error);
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
    const id = await sendResendEmail(input.to, mail.subject, mail.html, await sendKey(input));
    return Response.json({ ok: true, emailed: Boolean(id) }, { headers: NO_STORE });
  } catch (e) {
    return Response.json({ ok: false, error: e instanceof Error && /not configured/.test(e.message) ? "Email sending is not set up yet (Resend keys)." : "The email could not be sent. Try again." }, { status: 502, headers: NO_STORE });
  }
}
