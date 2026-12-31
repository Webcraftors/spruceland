// Mocked-network click-through of the new staff screens (financials, Sage, assistant settings,
// equipment uploads + service jobs, Client 360 portal tab).
//
// NOT a live test: every Supabase call is answered by the made-up fixtures below, so this proves
// the screens load, render made-up data and open their dialogs without crashing. It says nothing
// about the real database functions. Run against a dev server:
//   bun run dev --port 5199 --host 127.0.0.1 &
//   BASE=http://127.0.0.1:5199 node scripts/e2e/mocked-walkthrough.cjs
const { chromium } = require("playwright");
const fs = require("fs");

const BASE = process.env.BASE ?? "http://127.0.0.1:5199";
const OUT = process.env.OUT ?? "/tmp/walkthrough";
fs.mkdirSync(OUT, { recursive: true });
const env = fs.readFileSync(".env", "utf8");
const SUPA = /VITE_SUPABASE_URL="?([^"\n]+)/.exec(env)[1];
const host = new URL(SUPA).hostname.split(".")[0];

const ORG = "00000000-0000-4000-8000-000000000001";
const CLIENT = "00000000-0000-4000-8000-000000000002";
const EQ = "00000000-0000-4000-8000-000000000003";
const CONN = "00000000-0000-4000-8000-000000000004";
const DOC = "00000000-0000-4000-8000-000000000005";
const USER = { id: "00000000-0000-4000-8000-0000000000aa", aud: "authenticated", role: "authenticated", email: "owner@example.test", app_metadata: {}, user_metadata: { full_name: "Test Owner" }, created_at: "2026-01-01T00:00:00Z" };
const now = new Date().toISOString();
const today = now.slice(0, 10);
const perms = ["finance.documents.view", "finance.documents.manage", "finance.documents.issue", "finance.payments.record", "finance.revenue.view", "finance.settings.manage", "jobs.completed.view"];

const doc = (over = {}) => ({
  id: DOC, organization_id: ORG, document_type: "invoice", number: "INV-2026-0001", status: "issued", revision: 1,
  client_organization_id: CLIENT, client_location_id: null, client_name: "Made-up Client Ltd", client_address: "Plot 1, Lusaka", client_tpin: "1000000000", client_email: "ap@client.test",
  currency: "ZMW", exchange_rate: 1, issue_date: today, due_date: today, expiry_date: null, payment_term_id: null, template_id: null, reference: "Calibration", customer_po: "PO-77", notes: null, terms: null, footer: null,
  subtotal: 1000, discount_total: 0, tax_total: 160, total: 1160, vat_registered: true, seller_tpin: "2000000000",
  approval_status: "not_required", approved_by: null, approved_at: null, source_quote_id: null, original_document_id: null, job_id: null, store_order_id: null,
  sent_at: now, issued_at: now, responded_at: null, response_reason: null, status_reason: null,
  zra_status: "not_applicable", zra_receipt_number: null, zra_signature: null, zra_qr_payload: null, zra_fiscalised_at: null, zra_error: null,
  created_via: "app", created_at: now, updated_at: now, created_by: USER.id, balance_due: 1160, amount_paid: 0, payment_state: "unpaid", is_expired: false,
  original_number: null, source_quote_number: null, job_reference: "JOB-0001", order_reference: null, site_name: "Lusaka store", created_by_name: "Test Owner",
  lines: [{ id: "l1", position: 1, description: "Scale calibration", quantity: 1, unit_price: 1000, discount_percent: 0, tax_code_id: null, tax_code: "S", tax_rate: 16, line_discount: 0, line_net: 1000, line_tax: 160, line_total: 1160, unit: "each", price_item_id: null }],
  tax_breakdown: [{ rate: 16, net: 1000, tax: 160 }], ...over,
});

const fixtures = {
  get_portal_access: { user_id: USER.id, full_name: "Test Owner", employee_ref: null, platform_admin: false, staff_role: "owner", organizations: [{ id: ORG, name: "STGL", slug: "stgl", can_invite: true, locations: [], applications: [{ id: "a1", code: "stgl_console", name: "Console" }] }, { id: CLIENT, name: "Made-up Client Ltd", slug: "made-up-client", can_invite: true, locations: [{ id: "loc1", name: "Lusaka store", city: "Lusaka", province: "Lusaka", type: "store" }], applications: [] }] },
  get_my_applications: [{ organization_id: ORG, organization_slug: "stgl", organization_name: "STGL", application_code: "stgl_console" }],
  get_my_finance_permissions: perms,
  get_finance_settings: {
    settings: { organization_id: ORG, vat_registered: true, tpin: "2000000000", base_currency: "ZMW", enabled_currencies: ["ZMW", "USD"], default_payment_term_id: "t1", quote_validity_days: 30, approval_threshold: null, footers: {}, zra_enabled: false, zra_vsdc_url: null, zra_branch_id: null, zra_device_serial: null, reminder_days: [7] },
    permissions: perms, tax_codes: [{ id: "tc1", code: "S", label: "Standard 16%", is_default: true, zra_category: "A", status: "active", rate: 16, rates: [{ rate: 16, effective_from: "2026-01-01" }] }],
    bank_accounts: [{ id: "b1", label: "Main", bank_name: "Made-up Bank", branch: "Cairo Rd", account_name: "STGL", account_number: "0001", swift_code: null, mobile_money_number: null, currency: "ZMW", show_on: ["invoice"], sort_order: 1, status: "active" }],
    payment_terms: [{ id: "t1", name: "30 days", days: 30, status: "active" }], payment_methods: [{ id: "m1", name: "Bank transfer", status: "active" }],
    sequences: [{ document_type: "invoice", prefix: "INV", pattern: "{prefix}-{yyyy}-{seq:4}", next_number: 2, reset_period: "yearly", current_period: "2026" }],
    templates: [], company: { legal_name: "Spruceland Technologies Group Ltd", trading_name: "STGL", address: "Lusaka", phone: null, email: null, website: null, registration_number: null, tax_number: "2000000000", logo_public_url: null },
  },
  get_finance_dashboard: { from: today, to: today, revenue_visible: true, counts: { draft_documents: 2, awaiting_approval: 1, open_quotes: 3, accepted_quotes: 1, unpaid_invoices: 4, overdue_invoices: 1, zra_failed: 0, unbilled_jobs: 2 }, outstanding: [{ currency: "ZMW", outstanding: 5000, overdue: 1160 }], sales: [{ currency: "ZMW", net: 10000, tax: 1600, total: 11600 }], collected: [{ currency: "ZMW", amount: 6600 }], monthly: [{ month: "2026-12", currency: "ZMW", total: 11600 }], top_clients: [{ client_organization_id: CLIENT, client_name: "Made-up Client Ltd", currency: "ZMW", total: 11600 }] },
  list_sales_documents: [doc(), doc({ id: DOC.replace(/5$/, "6"), document_type: "quote", number: "QUO-2026-0001", status: "sent", balance_due: null, payment_state: null })],
  get_sales_document: { ...doc(), template: null, revisions: [{ revision: 1, event: "issued", created_at: now, by: "Test Owner" }], allocations: [], related: [], can_approve: false },
  list_finance_clients: [{ id: CLIENT, name: "Made-up Client Ltd", status: "active", locations: [{ id: "loc1", name: "Lusaka store", city: "Lusaka" }], last_details: null }],
  list_price_items: [{ id: "p1", code: "CAL", name: "Scale calibration", description: null, category: "service", unit: "each", unit_price: 1000, currency: "ZMW", tax_code_id: "tc1", tax_code: "S", status: "active" }],
  list_payments: [{ id: "pay1", client_organization_id: CLIENT, client_name: "Made-up Client Ltd", receipt_number: "RCT-0001", payment_date: today, amount: 500, currency: "ZMW", payment_method_id: "m1", method_name: "Bank transfer", reference: "EFT", notes: null, status: "recorded", void_reason: null, created_via: "app", allocated: 500, unallocated: 0, allocations: [{ document_id: DOC, number: "INV-2026-0001", amount: 500, status: "active" }] }],
  list_open_invoices: [{ id: DOC, number: "INV-2026-0001", issue_date: today, due_date: today, currency: "ZMW", total: 1160, balance_due: 660 }],
  list_billable_jobs: [],
  get_aged_debtors: { as_of: today, rows: [{ client_organization_id: CLIENT, client_name: "Made-up Client Ltd", currency: "ZMW", current: 0, days_1_30: 1160, days_31_60: 0, days_61_90: 0, days_90_plus: 0, total: 1160, oldest_due_date: today }] },
  get_vat_summary: { from: today, to: today, rows: [{ currency: "ZMW", tax_code: "S", rate: 16, net: 1000, tax: 160 }], documents: [] },
  list_integration_connections: [{ id: CONN, provider: "sage_business_cloud", name: "Sage (made-up)", status: "active", settings: { region: "za", auto_sync: "every_6_hours" }, has_agent_token: false, agent_token_hint: null, agent_last_seen_at: null, last_push_at: now, last_pull_at: now, last_auto_sync_at: now, last_auto_sync_result: { ok: true, sent: 3, failed: 0, pulled: { receipts: 1 } }, mapped: { customer: 1, invoice: 2 }, failures_7d: 0, last_activity: now }],
  integration_pending: { connection: null, items: [{ entity_type: "invoice", local_id: DOC, payload: { number: "INV-2026-0001" }, last_error: null }] },
  list_integration_sync_log: [{ id: "s1", direction: "push", entity_type: "invoice", local_id: DOC, external_id: "SAGE-1", ok: true, message: null, via: "schedule", actor_name: null, label: "INV-2026-0001", created_at: now }, { id: "s2", direction: "push", entity_type: "customer", local_id: CLIENT, external_id: "C-1", ok: true, message: null, via: "app", actor_name: "Test Owner", label: "Made-up Client Ltd", created_at: now }],
  list_integration_customer_links: [{ id: CLIENT, name: "Made-up Client Ltd", external_id: "C-1" }],
  get_assistant_settings: { organization_id: ORG, enabled: true, writes_enabled: false, client_assistant_enabled: true, model: "claude-opus-5-6", effort: "low", extra_instructions: null, monthly_cost_limit_usd: 25, user_minute_limit: 10, user_day_limit: 100, month_cost_usd: 1.25, messages_this_month: 30, models: [{ model: "claude-opus-5-6", label: "Claude Opus 5.6", input_usd: 4, output_usd: 20 }, { model: "claude-haiku-5-5", label: "Claude Haiku 5.5", input_usd: 0.1, output_usd: 0.5 }], signing_key_set: false },
  list_assistant_tool_log: [{ id: 1, created_at: now, person: "Made-up Person", organization: "Made-up Org", tool: "list_jobs", arguments: { status: "open" }, outcome: "ok", error: null }],
  list_equipment: [{ id: EQ, equipment_name: "Made-up Platform Scale", asset_tag: "EQ-1", serial_number: "SN-1", status: "active", owner_organization_id: CLIENT, owner_organization_name: "Made-up Client Ltd", location_id: "loc1", location_name: "Lusaka store", equipment_type: "Platform scale", category: "Scales" }],
  list_equipment_compliance_status: [{ equipment_id: EQ, equipment_name: "Made-up Platform Scale", status: "due_soon", next_due_date: today, last_verified_at: null }],
  list_equipment_maintenance_schedule: [{ id: "occ1", occurrence_id: "occ1", equipment_id: EQ, equipment_name: "Made-up Platform Scale", maintenance_type: "Quarterly service", due_date: today, status: "scheduled", location_name: "Lusaka store", organization_id: CLIENT }],
  list_jobs: [],
  list_equipment_documents: [{ id: "d1", equipment_id: EQ, document_type: "photo", title: "Front view", file_name: "front.jpg", object_key: `${ORG}/${EQ}/1-front.jpg`, mime_type: "image/jpeg", size_bytes: 1000, created_at: now, status: "active" }],
  get_job: { id: "job1", reference: "JOB-0011", status: "in_progress", job_type: "maintenance", description: "Quarterly service", priority: "normal", client_name: "Made-up Client Ltd", site_name: "Lusaka store", technician_name: "Made-up Tech", events: [] },
  get_knowledge_article: { id: "k1", slug: "some-article", title: "Calibrating a platform scale", summary: "Steps", category: "how-to", status: "published", updated_at: now, body: "1. Zero the scale.", can_manage: true, attachments: [], revisions: [], corrections: [] },
  // ---- money out (0020) ----
  get_my_purchasing_permissions: ["finance.purchases.manage", "finance.expenses.approve", "expenses.submit"],
  list_suppliers: [{ id: "s1", name: "Avery Parts Ltd", tpin: "2000000001", email: "sales@avery.test", phone: null, contact_name: "Ben", address: null, currency: "ZMW", payment_term_days: 30, notes: null, status: "active", created_via: "app", outstanding: 4000, open_bills: 1, open_orders: 1 }],
  list_purchase_orders: [{ id: "po1", number: "PO-2026-0001", supplier_id: "s1", supplier_name: "Avery Parts Ltd", status: "part_received", order_date: today, expected_date: today, currency: "ZMW", reference: "Stock top-up", notes: null, delivery_address: null, subtotal: 5350, tax_total: 800, total: 6150, status_reason: null, created_by_name: "Test Owner", billed: 6150 }],
  get_purchase_order: { id: "po1", number: "PO-2026-0001", supplier_id: "s1", supplier_name: "Avery Parts Ltd", status: "part_received", order_date: today, expected_date: today, currency: "ZMW", reference: "Stock top-up", notes: null, delivery_address: null, subtotal: 5350, tax_total: 800, total: 6150, status_reason: null, created_by_name: "Test Owner", billed: 6150,
    lines: [{ id: "pl1", position: 1, description: "Load cell 500kg", product_id: "p1", product_name: "Load cell", quantity: 4, unit_cost: 1250, tax_rate: 16, line_net: 5000, line_tax: 800, line_total: 5800, received_quantity: 3 }, { id: "pl2", position: 2, description: "Courier", product_id: null, product_name: null, quantity: 1, unit_cost: 350, tax_rate: 0, line_net: 350, line_tax: 0, line_total: 350, received_quantity: 0 }],
    receipts: [{ id: "gr1", line_id: "pl1", description: "Load cell 500kg", quantity: 3, delivery_note: "DN-88", received_at: now, received_by_name: "Test Owner" }], bills: [] },
  list_supplier_bills: [{ id: "b1", supplier_id: "s1", supplier_name: "Avery Parts Ltd", purchase_order_id: "po1", po_number: "PO-2026-0001", supplier_reference: "AV-1001", bill_date: today, due_date: today, currency: "ZMW", subtotal: 5350, tax_total: 800, total: 6150, description: null, attachment_key: null, status: "open", void_reason: null, created_via: "app", amount_paid: 2150, balance_due: 4000, payment_state: "partially_paid" }],
  list_supplier_payments: [{ id: "sp1", supplier_id: "s1", supplier_name: "Avery Parts Ltd", bill_id: "b1", bill_reference: "AV-1001", payment_number: "SP-2026-0001", payment_date: today, amount: 2150, currency: "ZMW", method_name: "Bank transfer", reference: "EFT 77", status: "recorded", void_reason: null, created_via: "app" }],
  get_aged_creditors: { as_of: today, rows: [{ supplier_id: "s1", supplier_name: "Avery Parts Ltd", currency: "ZMW", current: 4000, days_1_30: 0, days_31_60: 0, days_61_90: 0, days_90_plus: 0, total: 4000, oldest_due_date: today }] },
  list_expense_claims: [{ id: "e1", claim_number: "EXP-2026-0001", claimant_id: "t1", claimant_name: "Made-up Tech", expense_date: today, category: "Fuel", description: "Fuel to Ndola for breakdown", amount: 450, tax_amount: 62.07, currency: "ZMW", job_id: null, job_reference: null, supplier_name: "Puma Ndola", receipt_object_key: "org/t1/1-receipt.jpg", status: "submitted", decided_by_name: null, decided_at: null, decision_note: null, paid_at: null, paid_reference: null, is_mine: false, created_at: now }],
  get_expense_categories: { categories: ["Fuel", "Travel", "Meals"], base_currency: "ZMW" },
  list_inventory: [{ id: "p1", sku: "LC-1", name: "Load cell 500kg", cost_price: 1250 }],
  get_sage_purchasing_comparison: { last_pulled: now,
    suppliers: [{ external_id: "501", sage_name: "Avery Parts Ltd", sage_balance: 4000, supplier_id: "s1", supplier_name: "Avery Parts Ltd", local_outstanding: 4000, suggested_supplier_id: null, state: "matches" }, { external_id: "503", sage_name: "Lusaka Hardware", sage_balance: 1300, supplier_id: null, supplier_name: null, local_outstanding: null, suggested_supplier_id: null, state: "not_linked" }],
    local_suppliers_not_in_sage: [], invoices: [{ external_id: "9002", document_number: "LH-77", date: today, due_date: today, sage_supplier_name: "Lusaka Hardware", sage_total: 1300, sage_amount_due: 1300, bill_id: null, bill_total: null, bill_balance: null, supplier_linked: false, state: "missing_here" }], local_bills_not_in_sage: [] },
  get_client_portal_configuration: { organization_id: CLIENT, configuration: { portal_enabled: false, welcome_message: "Hello" } },
};

const unknown = new Set();
const errors = [];
const results = [];

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, deviceScaleFactor: 1 });
  await ctx.addInitScript(([key, user]) => {
    const exp = Math.floor(Date.now() / 1000) + 3600;
    localStorage.setItem(key, JSON.stringify({ access_token: "fake.jwt.token", refresh_token: "fake-refresh", token_type: "bearer", expires_in: 3600, expires_at: exp, user }));
    localStorage.setItem("spruceland.staff.entrance", "stgl");
  }, [`sb-${host}-auth-token`, USER]);

  await ctx.route(`${SUPA}/**`, async (route) => {
    const url = new URL(route.request().url());
    const json = (body, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (url.pathname.startsWith("/auth/v1/user")) return json(USER);
    if (url.pathname.startsWith("/auth/v1/token")) return json({ access_token: "fake.jwt.token", refresh_token: "fake-refresh", token_type: "bearer", expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: USER });
    const m = /\/rest\/v1\/rpc\/([a-z0-9_]+)/.exec(url.pathname);
    if (m) {
      if (m[1] === "list_sales_documents") {
        const a = JSON.parse(route.request().postData() || "{}");
        const types = [].concat(a.p_document_type ?? a.p_document_types ?? []);
        return json(types.length ? fixtures.list_sales_documents.filter((d) => types.includes(d.document_type)) : fixtures.list_sales_documents);
      }
      if (m[1] in fixtures) return json(fixtures[m[1]]);
      unknown.add(m[1]);
      return json([]);
    }
    if (url.pathname.startsWith("/storage/v1/object/sign")) return json({ signedURL: "/storage/v1/object/sign/x?token=t", signedUrl: `${SUPA}/storage/v1/object/sign/x?token=t` });
    if (url.pathname.startsWith("/rest/v1/")) return json([]);
    return json({});
  });
  await ctx.route(`${BASE}/api/public/provision-leadership`, (r) => r.fulfill({ status: 200, contentType: "application/json", body: "{}" }));
  let asked = null;
  await ctx.route(`${BASE}/api/public/assistant**`, (r) => { asked = r.request().postDataJSON(); return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ reply: "Made-up answer: you have 4 unpaid invoices.", actions: [] }) }); });

  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(`pageerror @ ${page.url()}: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource|favicon|net::ERR/i.test(m.text())) errors.push(`console @ ${page.url()}: ${m.text().slice(0, 300)}`); });

  const step = async (name, fn) => {
    try { await fn(); results.push(["PASS", name]); }
    catch (e) { results.push(["FAIL", name, e.message.split("\n")[0]]); }
    await page.screenshot({ path: `${OUT}/${String(results.length).padStart(2, "0")}-${name.replace(/[^a-z0-9]+/gi, "-")}.png` }).catch(() => {});
  };
  const see = (text, timeout = 15000) => page.getByText(text, { exact: false }).first().waitFor({ timeout });
  const go = async (path) => { await page.goto(BASE + path, { waitUntil: "domcontentloaded" }); await page.waitForLoadState("networkidle").catch(() => {}); };

  await step("financials overview", async () => { await go("/financials"); await see("Owed to us"); await see("Made-up Client Ltd"); });
  await step("invoices list", async () => { await go("/financials?tab=invoices"); await see("INV-2026-0001"); });
  await step("open invoice detail", async () => { await page.getByText("INV-2026-0001").first().click(); await see("Scale calibration"); await page.keyboard.press("Escape"); });
  await step("quotes list", async () => { await go("/financials?tab=quotes"); await see("QUO-2026-0001"); });
  await step("new quote dialog", async () => { await page.getByRole("button", { name: /new quotation/i }).first().click(); await page.getByRole("dialog").waitFor(); await page.keyboard.press("Escape"); });
  await step("payments", async () => { await go("/financials?tab=payments"); await see("RCT-0001"); });
  await step("reports", async () => { await go("/financials?tab=reports"); await see("Made-up Client Ltd"); });
  await step("sage tab shows automatic run", async () => { await go("/financials?tab=sage"); await see("Sage (made-up)"); await see(/automatic/i); });
  await step("sage settings dialog has automatic sync", async () => { await page.getByRole("button", { name: /settings/i }).first().click(); await page.getByRole("dialog").waitFor(); await page.getByText(/automatic sync/i).first().waitFor(); await page.keyboard.press("Escape"); });
  await step("finance settings", async () => { await go("/financials?tab=settings"); await see("Standard 16%"); });
  await step("settings page (assistant)", async () => { await go("/settings"); await see("of $25.00 spent"); await see("signing key has not been set"); await page.getByRole("button", { name: "Show activity log" }).click(); await see("Made-up Person"); });
  await step("equipment page", async () => { await go("/equipment"); await see("Made-up Platform Scale"); });
  await step("equipment photos & documents", async () => { await page.getByRole("button", { name: /photos & documents/i }).first().click(); await page.getByRole("dialog").waitFor(); await see("front.jpg"); await page.keyboard.press("Escape"); });
  await step("create service job from calendar", async () => {
    const b = page.getByRole("button", { name: /create service job/i }).first();
    if (!(await b.count())) { const t = page.getByRole("tab", { name: /maintenance|calendar|schedule/i }).first(); if (await t.count()) await t.click(); }
    await b.click(); await page.getByRole("dialog").waitFor(); await page.keyboard.press("Escape");
  });
  await step("client 360 portal tab", async () => { await go(`/clients/${CLIENT}`); const t = page.getByRole("tab", { name: /portal/i }).first(); await t.click(); await see(/portal/i); });
  await step("job detail page opens (not the job list)", async () => { await go("/jobs/00000000-0000-4000-8000-0000000000j1".replace("j1", "11")); await page.waitForTimeout(1500); await see("Back to jobs"); await see("JOB-0011"); });
  await step("knowledge article page opens (not the list)", async () => { await go("/knowledge/some-article"); await see("Calibrating a platform scale"); });
  await step("purchases: supplier bills", async () => { await go("/financials?tab=purchases"); await see("AV-1001"); await see("partially paid"); });
  await step("purchases: pay bill dialog", async () => { await page.getByRole("button", { name: /^pay$/i }).first().click(); await page.getByRole("dialog").waitFor(); await see("Still owed"); await page.keyboard.press("Escape"); });
  await step("purchases: purchase order detail + receive", async () => {
    await page.getByRole("button", { name: "Purchase orders" }).click(); await see("PO-2026-0001");
    await page.getByText("PO-2026-0001").first().click(); await see("DN-88");
    await page.getByRole("button", { name: /receive goods/i }).click(); await see("still to come"); await page.keyboard.press("Escape"); await page.keyboard.press("Escape");
  });
  await step("purchases: new purchase order dialog", async () => {
    await page.getByRole("button", { name: /new purchase order/i }).click(); await see("Add line");
    await page.getByRole("dialog").locator("select").nth(1).selectOption("p1"); await see("Total K 1,250.00"); await page.keyboard.press("Escape");
  });
  await step("purchases: suppliers and aged creditors", async () => {
    await page.getByRole("button", { name: "Suppliers", exact: true }).click(); await see("2000000001");
    await page.getByRole("button", { name: "Aged creditors" }).click(); await see("K 4,000.00");
  });
  await step("expense claims to approve", async () => { await go("/financials?tab=expenses"); await see("EXP-2026-0001"); await page.getByRole("button", { name: /^approve$/i }).waitFor(); });
  await step("my expenses page + new claim dialog", async () => { await go("/expenses"); await see("Approve claims"); await page.getByRole("button", { name: /new claim/i }).click(); await see("Add receipt photo"); await page.keyboard.press("Escape"); });
  await step("sage: suppliers & bills comparison", async () => { await go("/financials?tab=sage"); await page.getByRole("button", { name: "Suppliers & bills" }).click(); await see("Lusaka Hardware"); await see("not recorded here"); await see("link the supplier first"); });
  await step("assistant panel answers", async () => {
    await go("/dashboard");
    const btn = page.getByRole("button", { name: /assistant/i }).first(); await btn.click();
    const box = page.getByRole("textbox").last(); await box.fill("How many unpaid invoices?"); await box.press("Enter");
    await see("Made-up answer");
  });
  const ask = async (q) => { asked = null; await page.getByRole("button", { name: "Open the assistant" }).click(); const box = page.getByRole("textbox").last(); await box.fill(q); await box.press("Enter"); await see("Made-up answer"); await page.keyboard.press("Escape"); return asked.page; };
  const expectRecord = (got, type, label) => { if (got?.type !== type || !got.label.includes(label)) throw new Error(`expected ${type} ${label}, sent ${JSON.stringify(got)}`); };
  await step("assistant is told which job is open", async () => { await go("/jobs/00000000-0000-4000-8000-000000000011"); await see("JOB-0011"); expectRecord((await ask("Who has this job?")).record, "job", "JOB-0011"); });
  await step("assistant is told which client is open", async () => { await go(`/clients/${CLIENT}`); await page.getByRole("tab", { name: /portal/i }).first().waitFor(); expectRecord((await ask("What do they owe?")).record, "client", "Made-up Client"); });
  await step("assistant remembers the invoice just closed", async () => { await go("/financials?tab=invoices"); await page.getByText("INV-2026-0001").first().click(); await see("Scale calibration"); await page.keyboard.press("Escape"); expectRecord((await ask("Is it paid?")).lastOpened, "sales_document", "INV-2026-0001"); });

  await browser.close();
  for (const r of results) console.log(r.join("  "));
  console.log("\nRPCs with no fixture (answered []):", [...unknown].sort().join(", ") || "none");
  console.log("\nErrors:", errors.length ? "\n" + [...new Set(errors)].join("\n") : "none");
  process.exit(results.some((r) => r[0] === "FAIL") || errors.length ? 1 : 0);
})();
