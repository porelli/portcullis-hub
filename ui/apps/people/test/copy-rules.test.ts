/**
 * The people copy rule (TestNoEnrollWording, plan "Copy"): people-facing text
 * says "add", never the en-rol word. Every .ts / .tsx under ui/apps/people/
 * and ui/packages/ui/src/people/ is parsed, and every string literal,
 * template text and JSX text is checked (comments and names are not text,
 * nor are test titles: no one is shown them).
 */
import { describe, it, expect } from "vitest";
import ts from "typescript";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";

const UI = resolve(__dirname, "../../..");
const ROOTS = [join(UI, "apps/people"), join(UI, "packages/ui/src/people")];
const SKIP = new Set(["node_modules", ".next", "out", "dist"]);
const BAD = /\benrol/i;
const TEST_CALL = /^(it|test|describe)(\.\w+)*$/;

function files(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) files(p, out);
    else if (/\.tsx?$/.test(name) && !name.endsWith(".d.ts")) out.push(p);
  }
  return out;
}

/** Every text of a source file that the bad word appears in: "file:line: text". */
function enrolTexts(fileName: string, source: string): string[] {
  const sf = ts.createSourceFile(
    fileName,
    source,
    ts.ScriptTarget.Latest,
    true,
    fileName.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const hits: string[] = [];
  const check = (node: ts.Node, text: string) => {
    if (BAD.test(text)) {
      const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
      hits.push(
        `${relative(UI, fileName)}:${line + 1}: ${text.trim().slice(0, 80)}`,
      );
    }
  };
  const visit = (node: ts.Node) => {
    if (
      ts.isCallExpression(node) &&
      TEST_CALL.test(node.expression.getText(sf))
    ) {
      const [title, ...rest] = node.arguments;
      if (title && !ts.isStringLiteralLike(title)) visit(title);
      for (const a of rest) visit(a);
      return;
    }
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))
      check(node, node.text);
    else if (
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node)
    )
      check(node, node.text);
    else if (ts.isJsxText(node)) check(node, node.getText(sf));
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return hits;
}

describe("people copy", () => {
  it("no enrol wording", () => {
    // The scanner finds the word in a string, a template, JSX text and an
    // attribute (built from parts, so this file itself stays clean)…
    const w = "En" + "rol";
    const probe = [
      `const a = '${w}ment';`,
      `const b = \`x \${1} ${w.toLowerCase()}led\`;`,
      `const C = () => <p>${w}l a key</p>;`,
      `const D = () => <p title="${w}">x</p>;`,
    ].join("\n");
    expect(enrolTexts(join(UI, "apps/people/probe.tsx"), probe)).toHaveLength(
      4,
    );
    // …and not in comments or names.
    expect(
      enrolTexts(
        join(UI, "apps/people/probe.ts"),
        `// ${w}\nconst ${w.toLowerCase()}x = 1;`,
      ),
    ).toEqual([]);
    expect(
      enrolTexts(
        join(UI, "apps/people/probe.ts"),
        `it('${w}s', () => { f('${w}'); });`,
      ),
    ).toHaveLength(1);

    const all = ROOTS.flatMap((r) => files(r));
    expect(all.length).toBeGreaterThan(10);
    expect(all.some((f) => f.endsWith("people/shown-once.tsx"))).toBe(true);
    const hits = all.flatMap((f) => enrolTexts(f, readFileSync(f, "utf8")));
    expect(hits).toEqual([]);
  });
});
