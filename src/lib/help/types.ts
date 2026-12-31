import type { Module, Role } from "@/lib/session";

/**
 * What a help guide is made of. A guide is data, not markup: a handful of blocks drawn by
 * src/components/help/GuideView.tsx. No AI, no database: guides ship with the app.
 *
 * Two marks are understood inside any text, and nothing else:
 *   **Save**          the exact name of something on the screen (checked against the code by help.test.ts)
 *   [words](slug)     a link to another guide
 * Messages the app shows are quoted in “curly quotes”; those are checked against the code too.
 */

/** Which part of the app a guide is read in. `public` guides are for signed-out visitors. */
export type Audience = "staff" | "client" | "public";

export type Need = "needed" | "optional" | "sometimes";

export type Block =
  | { kind: "text"; text: string }
  | { kind: "steps"; title: string; steps: string[] }
  | { kind: "fields"; title: string; fields: { name: string; need: Need; text: string }[] }
  /** A worked example with made-up names and round numbers. */
  | { kind: "example"; title: string; text: string; rows?: string[][] }
  /** Who is affected by this, and how. */
  | { kind: "affects"; affects: { who: string; what: string }[] }
  | { kind: "problems"; problems: { says: string; fix: string }[] }
  | { kind: "tip" | "warning"; text: string };

/** One screen a guide explains. `route` is the route file's own path, e.g. "/jobs/$id". */
export interface Cover {
  route: string;
  /** The `?tab=` value, for screens whose tabs are in the address. */
  tab?: string;
  /** The tab's label, for screens whose tabs are not in the address. */
  panel?: string;
}

/** What somebody needs before the screen, and so its guide, is theirs. */
export type Requirement = Module | "invite" | "platform" | "support";

export interface Guide {
  slug: string;
  /** What somebody would type: "Raise a ticket", never "Ticket module". */
  title: string;
  summary: string;
  audience: Audience[];
  section: string;
  /** Who can do this, in words, shown at the top. */
  who: string;
  /** Every screen this guide explains. */
  covers: Cover[];
  /** Other screens whose buttons this guide names, such as where to go next. */
  mentions?: Cover[];
  /** Hides the guide from people whose menu does not have the screen. */
  needs?: Requirement;
  /** Only for these roles, where one screen is used differently by different people. */
  roles?: Role[];
  /** The migration this screen waits for; see pending.ts. */
  migration?: string;
  /** Other words people search for. */
  words?: string;
  body: Block[];
  /** Slugs worth reading next. */
  next?: string[];
}

// Short constructors, so a guide reads as a guide.
export const text = (t: string): Block => ({ kind: "text", text: t });
export const steps = (title: string, ...s: string[]): Block => ({ kind: "steps", title, steps: s });
export const fields = (title: string, ...f: [name: string, need: Need, text: string][]): Block => ({ kind: "fields", title, fields: f.map(([name, need, t]) => ({ name, need, text: t })) });
export const example = (title: string, t: string, rows?: string[][]): Block => ({ kind: "example", title, text: t, ...(rows ? { rows } : {}) });
export const affects = (...a: [who: string, what: string][]): Block => ({ kind: "affects", affects: a.map(([who, what]) => ({ who, what })) });
export const problems = (...p: [says: string, fix: string][]): Block => ({ kind: "problems", problems: p.map(([says, fix]) => ({ says, fix })) });
export const tip = (t: string): Block => ({ kind: "tip", text: t });
export const warning = (t: string): Block => ({ kind: "warning", text: t });
