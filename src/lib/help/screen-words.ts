/**
 * Test helper: every piece of wording a screen can show, read from its source with the TypeScript
 * parser. Follows a route file's local imports, so a label in a shared component counts too.
 * Used by help.test.ts only; nothing in the app imports it.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import ts from "typescript";

const SRC = resolve(process.cwd(), "src");
/** Generic building blocks and the guides themselves: neither is evidence that a label exists. */
const SKIP = [join(SRC, "components/ui"), join(SRC, "lib/help"), join(SRC, "integrations")];

const asFile = (base: string): string | null =>
  ["", ".ts", ".tsx", "/index.ts", "/index.tsx"].map((e) => base + e).find((f) => existsSync(f) && statSync(f).isFile()) ?? null;

const local = (from: string, spec: string): string | null =>
  spec.startsWith("@/") ? asFile(join(SRC, spec.slice(2))) : spec.startsWith(".") ? asFile(resolve(dirname(from), spec)) : null;

export const tidy = (s: string): string =>
  s.replace(/&amp;/g, "&").replace(/&apos;|[’‘]/g, "'").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim().replace(/( \*|…|:|→)$/, "").trim();

const cache = new Map<string, { words: Set<string>; imports: string[] }>();

function read(file: string) {
  const known = cache.get(file);
  if (known) return known;
  const source = readFileSync(file, "utf8");
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const words = new Set<string>();
  const imports: string[] = [];
  /** Buttons whose text is a lower-case word drawn with CSS `capitalize`. */
  const capitalised = /\bcapitalize\b/.test(source);
  const add = (raw: string) => {
    const t = tidy(raw);
    if (!t || t.length > 400) return;
    words.add(t);
    if (capitalised) { const spaced = t.replace(/_/g, " "); words.add(spaced.charAt(0).toUpperCase() + spaced.slice(1)); }
  };

  /** The strings an expression can come out as; anything unknown counts as nothing. */
  const values = (n: ts.Node): string[] => {
    if (ts.isJsxText(n)) return [n.text.replace(/\s*\n\s*/g, " ")];
    if (ts.isStringLiteralLike(n)) return [n.text];
    if (ts.isParenthesizedExpression(n)) return values(n.expression);
    if (ts.isConditionalExpression(n)) return [...values(n.whenTrue), ...values(n.whenFalse)];
    if (ts.isBinaryExpression(n)) return n.operatorToken.kind === ts.SyntaxKind.PlusToken ? join2([values(n.left), values(n.right)]) : ["", ...values(n.right)];
    if (ts.isTemplateExpression(n)) return join2([[n.head.text], ...n.templateSpans.flatMap((s) => [values(s.expression), [s.literal.text]])]);
    if (ts.isJsxExpression(n)) return n.expression ? values(n.expression) : [""];
    if (ts.isJsxElement(n) || ts.isJsxFragment(n)) return join2(n.children.map(values));
    return [""];
  };
  const join2 = (parts: string[][]): string[] => parts.reduce<string[]>((acc, p) => acc.flatMap((a) => p.map((b) => a + b)).slice(0, 64), [""]);

  const visit = (n: ts.Node): void => {
    if (ts.isImportDeclaration(n)) { if (!n.importClause?.isTypeOnly && ts.isStringLiteral(n.moduleSpecifier)) imports.push(n.moduleSpecifier.text); return; }
    if (ts.isJsxAttribute(n) && ["className", "to", "id", "htmlFor", "type", "variant", "size"].includes(n.name.getText())) return;
    if (ts.isTypeNode(n)) return;
    // row["client_name"] and call("save_role") are names in the data, not words on the screen.
    if (ts.isElementAccessExpression(n)) { visit(n.expression); return; }
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === "call") { n.arguments.slice(1).forEach(visit); return; }
    if (ts.isStringLiteralLike(n) || ts.isJsxText(n) || ts.isTemplateExpression(n) || ts.isJsxElement(n) || ts.isJsxFragment(n)) values(n).forEach(add);
    ts.forEachChild(n, visit);
  };
  visit(tree);
  const out = { words, imports: imports.map((i) => local(file, i)).filter((f): f is string => !!f && !SKIP.some((s) => f.startsWith(s))) };
  cache.set(file, out);
  return out;
}

/** The wording in one file, without what it imports. */
export const ownWords = (file: string): Set<string> => read(resolve(file)).words;

/** The file behind an imported component, e.g. `Payments` in a route file. */
export function importedFile(file: string, name: string): string | null {
  const spec = [...readFileSync(file, "utf8").matchAll(/import \{([^}]*)\} from "([^"]+)"/g)].find((m) => m[1]!.split(",").some((n) => n.trim() === name))?.[2];
  return spec ? local(resolve(file), spec) : null;
}

/** All wording in these files and everything of ours they import. */
export function screenWords(...files: string[]): Set<string> {
  const seen = new Set<string>();
  const all = new Set<string>();
  const queue = files.map((f) => resolve(f));
  while (queue.length) {
    const file = queue.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    const { words, imports } = read(file);
    words.forEach((w) => all.add(w));
    queue.push(...imports);
  }
  return all;
}
