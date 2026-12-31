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
      return json([]);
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
    await step("signed out support", page, async () => { await page.goto(`${BASE}/client`); await page.getByRole("link", { name: "Can't sign in? Get help" }).click(T); await heading(page, "Help signing in"); });
    await step("signed out guide", page, async () => { await page.getByRole("link", { name: /Set a new password/ }).click(); await heading(page, "Set a new password"); });
  };
  await Promise.all([staff(), client(), visitor()]);
  await browser.close();
  for (const r of results) console.log(r.join("  "));
  if (errors.length) console.log("Page errors:\n" + [...new Set(errors)].join("\n"));
  process.exit(results.some((r) => r[0] === "FAIL") || errors.length ? 1 : 0);
})();
