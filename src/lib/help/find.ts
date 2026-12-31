/** Finding guides: by who is reading, by the screen they are on, and by what they type. */
import { can, type Role } from "@/lib/session";
import type { Block, Guide } from "./types";

/** Headings of the help centre, in the order somebody meets them. */
export const SECTIONS: { id: string; title: string }[] = [
  { id: "start", title: "Getting started" },
  { id: "tickets", title: "Breakdowns and repairs" },
  { id: "jobs", title: "Jobs and breakdowns" },
  { id: "equipment", title: "Equipment and ZMA" },
  { id: "schedule", title: "Services and ZMA" },
  { id: "clients", title: "Clients" },
  { id: "stock", title: "Stock and orders" },
  { id: "knowledge", title: "Knowledge base" },
  { id: "money", title: "Money" },
  { id: "billing", title: "Quotations and invoices" },
  { id: "people", title: "People and permissions" },
  { id: "companies", title: "Companies" },
  { id: "settings", title: "Settings and records" },
  { id: "account", title: "Your account" },
];

export interface Reader { role?: Role; canInvite?: boolean; platformAdmin?: boolean; canAnswer?: boolean }

/** The guides for the screens this person has. A help filter only: the database guards the data itself. */
export const guidesFor = (all: readonly Guide[], reader: Reader): Guide[] =>
  all.filter((g) => {
    if (g.roles && (!reader.role || !g.roles.includes(reader.role))) return false;
    if (!g.needs) return true;
    if (g.needs === "invite") return !!reader.canInvite;
    if (g.needs === "support") return !!reader.canAnswer;
    if (g.needs === "platform") return !!reader.platformAdmin;
    return !!reader.platformAdmin || (!!reader.role && can(reader.role, g.needs));
  });

export const groupsFor = (guides: readonly Guide[]) =>
  SECTIONS.map((s) => ({ ...s, guides: guides.filter((g) => g.section === s.id) })).filter((s) => s.guides.length > 0);

/** `/jobs/$id` matches `/jobs/123`; a `$` part stands for anything. */
const matches = (route: string, path: string): boolean => {
  const want = route.split("/"), have = path.replace(/[?#].*$/, "").replace(/(.)\/$/, "$1").split("/");
  return want.length === have.length && want.every((w, i) => (w.startsWith("$") ? have[i] !== "" : w === have[i]));
};

/** The guide for a screen. A route named outright beats one with a `$`; the open tab's own guide beats the page's. */
export function guideForScreen(guides: readonly Guide[], path: string, tab?: string): Guide | null {
  let best: { guide: Guide; score: number } | null = null;
  for (const guide of guides) {
    for (const cover of guide.covers) {
      if (cover.panel || !matches(cover.route, path)) continue;
      if (cover.tab && cover.tab !== tab) continue;
      const score = cover.route.split("/").filter((p) => !p.startsWith("$")).length * 2 + (cover.tab ? 1 : 0);
      if (!best || score > best.score) best = { guide, score };
    }
  }
  return best?.guide ?? null;
}

const MARKS = /\*\*(.+?)\*\*|\[([^\]]+)\]\(([a-z0-9-]+)\)/g;

export type Piece = { text: string; bold?: true; slug?: string };
/** Splits a text into plain, bold and linked parts for drawing. */
export function pieces(t: string): Piece[] {
  const out: Piece[] = [];
  let last = 0;
  for (const m of t.matchAll(MARKS)) {
    if (m.index > last) out.push({ text: t.slice(last, m.index) });
    out.push(m[1] !== undefined ? { text: m[1], bold: true } : { text: m[2]!, slug: m[3]! });
    last = m.index + m[0].length;
  }
  if (last < t.length) out.push({ text: t.slice(last) });
  return out;
}
export const plain = (t: string): string => pieces(t).map((p) => p.text).join("");

/** Every text in a block, for searching and checking. */
export function textsOf(block: Block): string[] {
  switch (block.kind) {
    case "text": case "tip": case "warning": return [block.text];
    case "steps": return [block.title, ...block.steps];
    case "fields": return [block.title, ...block.fields.flatMap((f) => [f.name, f.text])];
    case "example": return [block.title, block.text, ...(block.rows ?? []).flat()];
    case "affects": return block.affects.flatMap((a) => [a.who, a.what]);
    case "problems": return block.problems.flatMap((p) => [p.says, p.fix]);
  }
}

const fold = (s: string): string => s.toLowerCase().replace(/[’‘]/g, "'");
/** Said on their own, these find everything and mean nothing. */
const SMALL = new Set("a an the to of for in on my i is do how can it and or with what where cannot can't not no nothing does doesn't did didn't are was has have we me you your when why from this that work works working please want need".split(" "));
/** What people call things, and what the guides call them. */
const SAME: Record<string, string> = {
  login: "sign in", signin: "sign in", logout: "sign out", quote: "quotation", quotes: "quotation", bill: "invoice", bills: "invoice", customer: "client", customers: "client",
  store: "site", branch: "site", repair: "job", fault: "breakdown", broken: "breakdown", calibration: "verification", user: "invite", staff: "team", excel: "csv", photos: "photo", refund: "credit note", stamp: "zma",
};

/**
 * Search, with no AI: the title counts most, then the summary and search words, then the guide's text.
 * Guides holding the most of the typed words come first; if none holds even half, nothing is shown.
 */
export function searchGuides(guides: readonly Guide[], typed: string): Guide[] {
  const words = fold(typed).split(/[^a-z0-9']+/).filter((w) => w.length > 1 && !SMALL.has(w));
  if (!words.length) return [];
  const scored = guides.map((guide) => {
    const title = fold(guide.title), near = fold(`${guide.summary} ${guide.words ?? ""}`), body = fold(guide.body.flatMap(textsOf).map(plain).join(" "));
    let score = 0, hits = 0;
    for (const word of words) {
      const best = Math.max(...[word, SAME[word]].map((w) => (!w ? 0 : title.includes(w) ? 10 : near.includes(w) ? 5 : body.includes(w) ? 1 : 0)));
      if (best) hits++;
      score += best;
    }
    return { guide, score, hits };
  });
  const most = Math.max(0, ...scored.map((s) => s.hits));
  if (most * 2 < words.length || most === 0) return [];
  return scored.filter((s) => s.hits === most).sort((a, b) => b.score - a.score).map((s) => s.guide);
}
