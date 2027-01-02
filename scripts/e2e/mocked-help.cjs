// Mocked-network check of the help centre: Help button, panel, search and pages, for staff and clients.
//
// NOT a live test: every Supabase call is answered with made-up data. Run against a dev server:
//   bun run dev --port 5199 --host 127.0.0.1 &
//   BASE=http://127.0.0.1:5199 node scripts/e2e/mocked-help.cjs
const { chromium } = require("playwright");
const fs = require("fs");

const BASE = process.env.BASE ?? "http://127.0.0.1:5199";
const OUT = process.env.OUT ?? "/tmp/help-check";
fs.mkdirSync(OUT, { recursive: true });
const SUPA = /VITE_SUPABASE_URL="?([^"\n]+)/.exec(fs.readFileSync(".env", "utf8"))[1];
const staffKey = `sb-${new URL(SUPA).hostname.split(".")[0]}-auth-token`;
const USER = { id: "00000000-0000-4000-8000-0000000000aa", aud: "authenticated", role: "authenticated", email: "person@example.test", app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" };
const token = () => ({ access_token: "fake.jwt.token", refresh_token: "fake", token_type: "bearer", expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: USER });
const site = { id: "loc1", name: "Lusaka store", city: "Lusaka", province: "Lusaka", type: "store" };
const access = (staff_role) => ({ user_id: USER.id, full_name: "Test Person", employee_ref: "123456/10/1", platform_admin: false, staff_role, organizations: [
  ...(staff_role ? [{ id: "00000000-0000-4000-8000-000000000001", name: "STGL", slug: "stgl", can_invite: staff_role === "owner", locations: [], roles: [], applications: [{ id: "a1", code: "stgl_console", name: "Console" }] }] : []),
  { id: "00000000-0000-4000-8000-000000000002", name: "Made-up Client Ltd", slug: "made-up-client", can_invite: false, locations: [site], roles: [], applications: [{ id: "a2", code: "yalelo_manager", name: "Client portal" }] }] });

/** A made-up support desk in memory, so the screens can be walked end to end. The rules live in migration 0024. */
const desk = { questions: [], contact: { email: null, phone: null, hours: null }, rated: [] };
const support = (fn, a, staff) => {
  const q = desk.questions.find((x) => x.id === a.p_request_id), now = () => new Date().toISOString();
  if (fn === "support_overview") return { unread: desk.questions.filter((x) => x.portal === (staff ? "staff" : "client") && x.unread).length, can_answer: staff === "owner", can_edit_contact: staff === "owner", waiting: staff === "owner" ? desk.questions.filter((x) => x.status === "open").length : null, contact: desk.contact };
  if (fn === "open_support_request") { const n = { id: `q${desk.questions.length + 1}`, reference: `SUP-0000${desk.questions.length + 1}`, subject: a.p_subject, topic: a.p_topic, status: "open", portal: staff ? "staff" : "client", screen: a.p_screen, created_at: now(), last_message_at: now(), unread: false, messages: [{ id: "m1", from_support: false, internal: false, author: "Test Person", body: a.p_body, created_at: now() }] }; desk.questions.push(n); return { id: n.id, reference: n.reference }; }
  if (fn === "list_my_support_requests") return desk.questions.filter((x) => x.portal === (staff ? "staff" : "client"));
  if (fn === "get_support_request") { const mine = !staff; if (mine) q.unread = false; return { ...q, mine, erased: false, asker: mine ? null : { name: "Test Person", email: "person@example.test", role: "Store Manager", portal: "client", screen: q.screen, organization: "Made-up Client Ltd" }, messages: q.messages.filter((m) => !mine || !m.internal) }; }
  if (fn === "add_support_message") { q.messages.push({ id: `m${q.messages.length + 1}`, from_support: !!staff, internal: a.p_internal, author: staff ? "Olive Owner" : "Test Person", body: a.p_body, created_at: now() }); if (!a.p_internal) { q.status = staff ? "answered" : "open"; q.unread = !!staff; } return { status: q.status }; }
  if (fn === "close_support_request") { q.status = "closed"; return { status: "closed" }; }
  if (fn === "list_support_requests") { const c = (s) => desk.questions.filter((x) => x.status === s).length; return { counts: { open: c("open"), answered: c("answered"), closed: c("closed"), all: desk.questions.length }, items: desk.questions.filter((x) => !a.p_status || x.status === a.p_status).map((x) => ({ ...x, name: "Test Person", organization: "Made-up Client Ltd" })) }; }
  if (fn === "set_support_contact") return (desk.contact = { email: a.p_email, phone: a.p_phone, hours: a.p_hours });
  if (fn === "rate_guide") { desk.rated.push(a); return null; }
  if (fn === "list_guide_feedback") return desk.rated.length ? [{ guide: desk.rated[0].p_guide, yes: 0, no: 1, missing: desk.rated.map((r) => r.p_missing).filter(Boolean) }] : [];
};

(async () => {
  const browser = await chromium.launch();
  const errors = [], results = [];
  const open = async (role, width) => {
    const ctx = await browser.newContext({ viewport: { width, height: width < 600 ? 800 : 850 } });
    await ctx.addInitScript(([key, s]) => { localStorage.setItem(key, JSON.stringify(s)); localStorage.setItem("spruceland.client.auth.v2", JSON.stringify(s)); localStorage.setItem("spruceland.staff.entrance", "stgl"); }, [staffKey, token()]);
    await ctx.route(`${SUPA}/**`, (route) => {
      const path = new URL(route.request().url()).pathname, json = (b) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(b) });
      if (path.startsWith("/auth/v1/user")) return json(USER);
      if (path.startsWith("/auth/v1/")) return json(token());
      if (path.endsWith("/get_portal_access")) return json(access(role));
      if (path.endsWith("/get_my_applications")) return json([{ organization_id: "00000000-0000-4000-8000-000000000001", organization_slug: "stgl", organization_name: "STGL", application_code: "stgl_console" }]);
      const answer = support(path.split("/").pop(), JSON.parse(route.request().postData() || "{}"), role);
      return json(answer === undefined ? [] : answer);
    });
    await ctx.route(`${BASE}/api/public/**`, (r) => r.fulfill({ status: 200, contentType: "application/json", body: "{}" }));
    const page = await ctx.newPage();
    page.on("pageerror", (e) => errors.push(`${page.url()}: ${e.message}`));
    return page;
  };
  const step = async (name, page, fn) => {
    try { await fn(); results.push(["PASS", name]); } catch (e) { results.push(["FAIL", name, e.message.split("\n")[0]]); }
    await page.waitForTimeout(400);
    const sideways = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    if (sideways > 0) results.push(["FAIL", `${name}: page is ${sideways}px too wide`]);
    await page.screenshot({ path: `${OUT}/${name.replace(/[^a-z0-9]+/gi, "-")}.png` });
  };
  const T = { timeout: 20000 };
  const heading = (page, name) => page.getByRole("heading", { name, exact: true }).waitFor(T);
  const help = (page) => page.locator("button:visible", { hasText: /^Help$/ }).or(page.locator('button[aria-label="Help"]:visible')).first().click(T);

  const staff = async () => {
    const tech = await open("technician", 390);
    await step("technician jobs panel", tech, async () => { await tech.goto(`${BASE}/jobs`); await help(tech); await heading(tech, "Pick up a job and finish it"); });
    const owner = await open("owner", 1280);
    await step("owner jobs panel", owner, async () => { await owner.goto(`${BASE}/jobs`); await help(owner); await heading(owner, "Follow live jobs"); });
    await step("panel link swaps guide", owner, async () => { await owner.getByRole("button", { name: "All guides" }).click(); await owner.getByLabel("Search guides").fill("wrong invoice"); await owner.getByRole("button", { name: /Correct an invoice/ }).click(); await heading(owner, "Correct an invoice with a credit note"); await owner.getByText("Not switched on yet").waitFor(T); });
    await step("owner help centre", owner, async () => { await owner.getByRole("link", { name: "Open help centre" }).click(); await heading(owner, "Help"); await owner.getByText("Issue an invoice").waitFor(T); if (await owner.getByText("Add a client company").count()) throw new Error("Super Admin guide shown to an owner"); });
    await step("owner guide page", owner, async () => { await owner.getByRole("link", { name: /Process a client's order/ }).click(); await owner.waitForURL("**/help/orders"); await heading(owner, "Process a client's order"); });
  };
  const client = async () => {
    const phone = await open(null, 390);
    await step("client report keeps text", phone, async () => {
      await phone.goto(`${BASE}/client/app/tickets/new`); await phone.locator("textarea").first().fill("Half-written report", T); await help(phone); await heading(phone, "Report a broken scale");
      await phone.keyboard.press("Escape"); if ((await phone.locator("textarea").first().inputValue()) !== "Half-written report") throw new Error("form text was lost");
    });
    await step("client help on phone", phone, async () => { await help(phone); await heading(phone, "Report a broken scale"); });
    const desk = await open(null, 1280);
    await step("client help centre", desk, async () => { await desk.goto(`${BASE}/client/app/help`); await heading(desk, "Help"); await desk.getByText("Check a repair and approve it").waitFor(T); if (await desk.getByText("Invite your colleagues").count()) throw new Error("administrator guide shown to store staff"); });
  };
  const visitor = async () => {
    const page = await open(null, 390);
    await step("signed out support", page, async () => { await page.goto(`${BASE}/client`); await page.getByRole("link", { name: "Can't sign in? Get help" }).click(T); await heading(page, "Help signing in"); await page.locator(`a[href="mailto:support@afritechsystemsltd.com"]`).waitFor(T); });
    await step("signed out guide", page, async () => { await page.getByRole("link", { name: /Set a new password/ }).click(); await heading(page, "Set a new password"); });
  };
  const questions = async () => {
    const phone = await open(null, 390), owner = await open("owner", 1280);
    await step("client asks", phone, async () => {
      await phone.goto(`${BASE}/client/app/tickets`); await help(phone); await phone.getByRole("link", { name: "Ask for help" }).click(T);
      await phone.getByLabel("What is it about?").selectOption({ label: "Equipment, services and ZMA" }); await phone.getByLabel("Short title").fill("My scale is not in the list"); await phone.getByLabel("Your question").fill("I wanted to report the bakery scale.\nIt is not there.");
      await phone.getByText("We'll add the screen you came from: /client/app/tickets").waitFor(T);
      if (await phone.getByText("Or contact support").count()) throw new Error("contact details shown before any were set");
      await phone.screenshot({ path: `${OUT}/client-ask-form.png` });
      await phone.getByRole("button", { name: "Send question" }).click(); await heading(phone, "My scale is not in the list"); await phone.getByText("Waiting for an answer").waitFor(T);
    });
    await step("owner sees it waiting", owner, async () => { await owner.goto(`${BASE}/dashboard`); await owner.getByRole("link", { name: /Support\s*1/ }).click(T); await owner.getByRole("link", { name: /My scale is not in the list/ }).waitFor(T); });
    await step("owner answers", owner, async () => {
      await owner.getByRole("link", { name: /My scale is not in the list/ }).click(); await owner.getByLabel("Your answer").fill("Check with stores first"); await owner.getByRole("button", { name: "Save internal note" }).click(); await owner.getByText("Internal note.").waitFor(T);
      await owner.getByLabel("Your answer").fill("Added. Please look again."); await owner.getByRole("button", { name: "Send answer" }).click(); await owner.getByText("Added. Please look again.").waitFor(T);
    });
    await step("client reads the answer", phone, async () => {
      await phone.goto(`${BASE}/client/app`); await help(phone); await phone.getByRole("link", { name: "Read your new answers (1)" }).click(T); await phone.getByText("New answer").waitFor(T); await phone.screenshot({ path: `${OUT}/client-question-list.png` });
      await phone.getByRole("link", { name: /My scale is not in the list/ }).click(); await phone.getByText("Added. Please look again.").waitFor(T); if (await phone.getByText("Check with stores first").count()) throw new Error("internal note shown to the asker");
    });
    await step("closed then opened again", phone, async () => { await phone.getByRole("button", { name: "Close question" }).click(); await phone.getByText("Writing here opens the question again.").waitFor(T); await phone.getByLabel("Add a message").fill("One more thing"); await phone.getByRole("button", { name: "Send message" }).click(); await phone.getByText("Waiting for an answer").waitFor(T); });
    await step("client rates a guide", phone, async () => { await phone.goto(`${BASE}/client/app/help/raise-ticket`); await phone.getByRole("button", { name: "No", exact: true }).click(T); await phone.getByLabel("What was missing?").fill("How big a photo can be"); await phone.getByRole("button", { name: "Send", exact: true }).click(); await phone.getByText("Thank you.").waitFor(T); });
    await step("owner reads guide feedback", owner, async () => { await owner.goto(`${BASE}/admin/support`); await owner.getByRole("tab", { name: "Guide feedback" }).click(T); await owner.getByText("How big a photo can be").waitFor(T); await owner.getByText("Report a broken scale").waitFor(T); });
    await step("owner sets contact details", owner, async () => { await owner.getByRole("tab", { name: "Contact details" }).click(); await owner.getByLabel("Support email").fill("help@example.test"); await owner.getByRole("button", { name: "Save contact details" }).click(); await owner.getByText("Contact details saved").waitFor(T); });
    await step("client sees only what is set", phone, async () => { await phone.goto(`${BASE}/client/app/help/ask`); await phone.getByRole("link", { name: "help@example.test" }).waitFor(T); if (await phone.locator('a[href^="tel:"]').count()) throw new Error("a phone number nobody set"); });
    const tech = await open("technician", 390);
    await step("technician kept out", tech, async () => { await tech.goto(`${BASE}/admin/support`); await tech.getByText("Your account doesn't answer support questions.").waitFor(T); });
  };
  await Promise.all([staff(), client(), visitor(), questions()]);
  await browser.close();
  for (const r of results) console.log(r.join("  "));
  if (errors.length) console.log("Page errors:\n" + [...new Set(errors)].join("\n"));
  process.exit(results.some((r) => r[0] === "FAIL") || errors.length ? 1 : 0);
})();
