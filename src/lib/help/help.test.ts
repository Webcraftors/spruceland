import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { guides as clientLibrary } from "./client";
import { guideForScreen, guidesFor, pieces, plain, searchGuides, SECTIONS, textsOf } from "./find";
import { PENDING_MIGRATIONS } from "./pending";
import { guides as publicLibrary } from "./public";
import { importedFile, ownWords, screenWords, tidy } from "./screen-words";
import { guides as staffLibrary } from "./staff";
import type { Cover, Guide } from "./types";

const ROUTES = join(process.cwd(), "src/routes");
const all: Guide[] = [...new Set([...staffLibrary, ...clientLibrary, ...publicLibrary])];

/** Files that are not a screen of their own. Anything not named here needs a guide. */
const NOT_SCREENS: Record<string, string> = {
  "__root.tsx": "wraps every page", "_app.tsx": "staff layout", "client_.app.tsx": "client layout",
  "index.tsx": "sends visitors to the client sign-in", "login.tsx": "sends visitors to the staff sign-in",
  "_app.help.index.tsx": "the help centre itself", "_app.help.$slug.tsx": "the help centre itself",
  "client_.app.help.index.tsx": "the help centre itself", "client_.app.help.$slug.tsx": "the help centre itself", "support.tsx": "the help centre itself",
};

const source = (file: string) => readFileSync(join(ROUTES, file), "utf8");
/** `_app.jobs.$id.tsx` is `/jobs/$id`, read from the file's own createFileRoute call. */
const routeOf = (file: string): string => {
  const id = source(file).match(/createFileRoute\("([^"]+)"\)/)?.[1];
  if (!id) throw new Error(`${file} has no createFileRoute call`);
  return id.replace("/_app/", "/").replace("/client_/", "/client/").replace(/(.)\/$/, "$1");
};
const screens = new Map(readdirSync(ROUTES).filter((f) => f.endsWith(".tsx") && !(f in NOT_SCREENS)).map((f) => [routeOf(f), f]));

/** Tabs in the address (`const TABS = [...]`) and tabs drawn as `<TabsTrigger>Label</TabsTrigger>`. */
const tabsOf = (file: string): string[] => [...(source(file).match(/const TABS = \[([^\]]*)\]/)?.[1]?.matchAll(/"([^"]+)"/g) ?? [])].map((m) => m[1]!);
const panelsOf = (file: string): string[] =>
  [...source(file).matchAll(/<TabsTrigger value="[^"]+">([^<{]+)(?:\{.*?\})?<\/TabsTrigger>/g)].map((m) => tidy(m[1]!));

const shell = { staff: "src/components/AppShell.tsx", client: "src/routes/client_.app.tsx" };
/**
 * The words one covered screen can show. For a tab that is the tab's own component, not the whole
 * page: a button on the Roles tab must not pass because the page's header has one of the same name.
 */
const wordsOfCover = (c: Cover): string[] => {
  const file = screens.get(c.route)!, path = join(ROUTES, file);
  if (!c.tab && !c.panel) return [...screenWords(path)];
  const value = c.tab ?? source(file).match(new RegExp(`<TabsTrigger value="([^"]+)">${c.panel!.replace(/[$()*+.?[\\\]^{|}]/g, "\\$&")}`))?.[1];
  const component = source(file).match(new RegExp(`<TabsContent value="${value}"[^>]*><(\\w+)`))?.[1];
  const part = component ? importedFile(path, component) : null;
  if (!part) return [...screenWords(path)];
  return [...screenWords(part), ...(c.tab ? ownWords(path) : panelsOf(file))];
};
const wordsFor = (g: Guide): Set<string> =>
  new Set([...[...g.covers, ...(g.mentions ?? [])].flatMap(wordsOfCover), ...g.audience.flatMap((a) => (a === "public" ? [] : [...screenWords(shell[a])]))]);

describe("every screen has a guide", () => {
  it.each([...screens])("%s", (route, file) => {
    const covers = all.flatMap((g) => g.covers.filter((c) => c.route === route));
    expect(covers.length, `No guide covers ${route}. Add one in src/lib/help/guides.`).toBeGreaterThan(0);
    for (const tab of tabsOf(file)) expect(covers.some((c) => c.tab === tab), `No guide covers ${route}?tab=${tab}`).toBe(true);
    for (const panel of panelsOf(file)) expect(covers.some((c) => c.panel === panel), `No guide covers the “${panel}” tab of ${route}`).toBe(true);
  });

  it("finds the screens and tabs it is meant to check", () => {
    expect(screens.size).toBeGreaterThanOrEqual(38);
    expect(tabsOf("_app.financials.tsx")).toHaveLength(11);
    expect(panelsOf("_app.clients.$id.tsx")).toHaveLength(8);
    expect(panelsOf("_app.organizations.$id.tsx")).toHaveLength(9);
  });
});

describe.each(all.map((g) => [g.slug, g] as const))("guide %s", (_slug, guide) => {
  const texts = [guide.summary, guide.who, ...guide.body.flatMap(textsOf)];

  it("names only screens and tabs that exist", () => {
    for (const c of [...guide.covers, ...(guide.mentions ?? [])]) {
      const file = screens.get(c.route);
      expect(file, `${c.route} is not a screen`).toBeTruthy();
      if (c.tab) expect(tabsOf(file!)).toContain(c.tab);
      if (c.panel) expect(panelsOf(file!)).toContain(c.panel);
    }
    if (guide.migration) expect(existsSync(join("drizzle/migrations", guide.migration)), guide.migration).toBe(true);
  });

  it("uses the exact words on the screen", () => {
    const words = wordsFor(guide);
    const bold = texts.flatMap((t) => pieces(t).filter((p) => p.bold).map((p) => p.text));
    const quoted = texts.flatMap((t) => [...t.matchAll(/^“(.+)”$/g)].map((m) => m[1]!));
    // A row of a "fields" list is a box, button or tab, so its name must be real too.
    const named = guide.body.flatMap((b) => (b.kind === "fields" ? b.fields.map((f) => f.name) : []));
    const wrong = [...new Set([...bold, ...quoted, ...named])].filter((w) => !words.has(tidy(w)));
    expect(wrong, "Not found in the code of the screens this guide covers").toEqual([]);
  });

  it("links only to guides its readers can open", () => {
    const links = [...texts.flatMap((t) => pieces(t).flatMap((p) => (p.slug ? [p.slug] : []))), ...(guide.next ?? [])];
    for (const [audience, library] of [["staff", staffLibrary], ["client", clientLibrary], ["public", publicLibrary]] as const) {
      if (!guide.audience.includes(audience)) continue;
      for (const slug of links) expect(library.some((g) => g.slug === slug), `${slug} is not a ${audience} guide`).toBe(true);
    }
  });

  it("is full enough to help", () => {
    const kinds = guide.body.map((b) => b.kind);
    const longest = Math.max(0, ...guide.body.map((b) => (b.kind === "steps" ? b.steps.length : 0)));
    const fixes = guide.body.flatMap((b) => (b.kind === "problems" ? b.problems : []));
    expect(longest, "needs a list of at least 3 steps").toBeGreaterThanOrEqual(3);
    expect(fixes.length, "needs at least 2 common problems").toBeGreaterThanOrEqual(2);
    for (const p of fixes) expect(p.fix.length, `“${p.says}” needs a real fix`).toBeGreaterThan(25);
    expect(kinds.some((k) => k === "fields" || k === "example"), "needs a field list or a worked example").toBe(true);
    expect(texts.map(plain).join(" ").split(/\s+/).length, "too short").toBeGreaterThanOrEqual(130);
    expect(guide.summary.length).toBeGreaterThan(30);
  });
});

describe("the libraries", () => {
  it("have unique addresses and known headings", () => {
    expect(new Set(all.map((g) => g.slug)).size).toBe(all.length);
    for (const g of all) { expect(g.slug).toMatch(/^[a-z][a-z0-9-]+$/); expect(SECTIONS.map((s) => s.id)).toContain(g.section); }
    expect(all.map((g) => g.slug), "taken by /help/ask").not.toContain("ask");
  });

  it("keep staff guides out of what clients and visitors download", () => {
    for (const file of ["client.ts", "public.ts"]) expect(readFileSync(join("src/lib/help", file), "utf8")).not.toMatch(/guides\/(staff|technician|operations|finance|admin)"/);
    for (const g of [...clientLibrary, ...publicLibrary]) for (const c of g.covers) expect(screens.get(c.route)!.startsWith("_app."), `${g.slug} covers a staff screen`).toBe(false);
  });

  it("note only migrations that exist", () => {
    for (const m of PENDING_MIGRATIONS) expect(existsSync(join("drizzle/migrations", m)), m).toBe(true);
  });
});

describe("finding a guide", () => {
  const technician = guidesFor(staffLibrary, { role: "technician" });
  const owner = guidesFor(staffLibrary, { role: "owner", canInvite: true });
  const superAdmin = guidesFor(staffLibrary, { role: "owner", canInvite: true, platformAdmin: true });

  it("opens the guide for the current screen", () => {
    expect(guideForScreen(technician, "/jobs")?.slug).toBe("do-a-job");
    expect(guideForScreen(owner, "/jobs/")?.slug).toBe("job-board");
    expect(guideForScreen(owner, "/jobs/3f2a")?.slug).toBe("job-details");
    expect(guideForScreen(owner, "/financials", "payments")?.slug).toBe("payments");
    expect(guideForScreen(owner, "/financials")?.slug).toBe("finance-overview");
    expect(guideForScreen(clientLibrary, "/client/app/tickets/new")?.slug).toBe("raise-ticket");
    expect(guideForScreen(clientLibrary, "/client/app/tickets/77")?.slug).toBe("approve-repair");
    expect(guideForScreen(owner, "/help")).toBeNull();
    expect(guideForScreen(owner, "/help/ask")?.slug).toBe("ask-support");
    expect(guideForScreen(clientLibrary, "/client/app/help/questions/9")?.slug).toBe("ask-spruceland");
    expect(guideForScreen(guidesFor(staffLibrary, { role: "owner", canAnswer: true }), "/admin/support/9")?.slug).toBe("answer-support");
  });

  it("opens the page's own guide where several cover it", () => {
    for (const [path, slug] of [["/equipment", "equipment-register"], ["/settings", "settings"], ["/clients/1", "client-page"], ["/organizations/1", "organization-page"], ["/knowledge/x", "use-article"]] as const)
      expect(guideForScreen(superAdmin, path)?.slug).toBe(slug);
  });

  it("shows people only the guides for screens they have", () => {
    const slugs = technician.map((g) => g.slug);
    for (const hidden of ["invoices", "team", "organizations", "invite-people", "orders", "job-board"]) expect(slugs).not.toContain(hidden);
    expect(owner.map((g) => g.slug)).not.toContain("organizations");
    expect(owner.map((g) => g.slug)).not.toContain("answer-support");
    expect(superAdmin.map((g) => g.slug)).toContain("organizations");
  });

  it.each([
    ["how do I sign off a job", "do-a-job"], ["fuel receipt", "claim-expense"], ["zma certificate", "zma-verification"], ["new user", "invite-people"],
    ["wrong invoice amount", "credit-notes"], ["add a store", "sites-and-departments"], ["who changed", "activity"],
  ])("search: %s", (typed, slug) => {
    expect(searchGuides([...superAdmin, ...technician.filter((g) => g.roles)], typed).slice(0, 3).map((g) => g.slug)).toContain(slug);
  });

  it.each([["scale broken", "raise-ticket"], ["approve", "approve-repair"], ["accept quote", "billing"], ["forgot password", "reset-password"]])("client search: %s", (typed, slug) => {
    expect(searchGuides(clientLibrary, typed).slice(0, 3).map((g) => g.slug)).toContain(slug);
  });

  it("finds nothing for nonsense", () => {
    expect(searchGuides(owner, "zzqx")).toEqual([]);
    expect(searchGuides(owner, "how do I")).toEqual([]);
  });
});
