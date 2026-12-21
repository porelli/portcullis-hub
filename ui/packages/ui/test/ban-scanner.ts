/**
 * Static ban on the browser's blocking dialogs: the DOM/global `alert`, `confirm`
 * and `prompt`. Components must use ConfirmDialog / TypedConfirmDialog / toast.
 *
 * This works on the TypeScript type checker, not on text: every reference is
 * resolved to its symbol, and a reference is banned when that symbol is declared
 * in a default lib file (lib.dom.d.ts, lib.es*.d.ts, ...). That covers bare calls,
 * `window.` / `globalThis.` / `self.` access, element access with string or
 * template literals, aliases (`const w = window; w.alert()`), destructuring
 * (`const { alert } = window`), shorthand properties and JSX attribute values.
 * Comments and strings are never references, so they are never flagged. Our own
 * `confirm()` / `typedConfirm()` resolve to local declarations and pass.
 *
 * Receivers are made non-null first, so `top?.alert` and
 * `document.defaultView?.alert` (type `Window | null`) are caught.
 * A property access on an `any`-typed receiver cannot be resolved, so it is
 * flagged by name (conservative).
 *
 * Accepted gaps (not caught, by design of a static symbol check):
 * - a computed key that is not a literal, including a non-literal expression whose
 *   type is a literal (`const k = 'alert' as const; window[k]()`, `window[pick()]`);
 * - reflection: `Reflect.get(window, 'alert')`, `Object.getOwnPropertyDescriptor(...)`;
 * - code built from strings: `new Function('alert(1)')`, `eval('confirm()')`,
 *   `setTimeout('prompt()')`.
 * Code review covers these; none of them is idiomatic in a component.
 */
import ts from 'typescript';
import { dirname, join, relative, resolve, sep } from 'node:path';

export const BANNED = new Set(['alert', 'confirm', 'prompt']);

export type Violation = {
  file: string;
  line: number;
  column: number;
  name: string;
  text: string;
};

function isLibFile(program: ts.Program, sf: ts.SourceFile): boolean {
  return program.isSourceFileDefaultLibrary(sf) || /[\\/]lib\.[\w.]+\.d\.ts$/.test(sf.fileName);
}

function resolveAlias(checker: ts.TypeChecker, symbol: ts.Symbol): ts.Symbol {
  return symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
}

/** True when the symbol is a banned name declared only by the default lib. */
function isBannedSymbol(program: ts.Program, checker: ts.TypeChecker, symbol: ts.Symbol | undefined): boolean {
  if (!symbol) return false;
  const resolved = resolveAlias(checker, symbol);
  if (!BANNED.has(resolved.getName())) return false;
  const decls = resolved.getDeclarations() ?? [];
  return decls.length > 0 && decls.some((d) => isLibFile(program, d.getSourceFile()));
}

/** Property `name` of the type at `node`, or undefined. `any` yields 'any'. */
function propertyOf(checker: ts.TypeChecker, node: ts.Node, name: string): ts.Symbol | 'any' | undefined {
  // Strip null/undefined so `top?.alert` (Window | null) and
  // `document.defaultView?.alert` resolve through Window.
  const type = checker.getNonNullableType(checker.getTypeAtLocation(node));
  if (type.flags & ts.TypeFlags.Any) return 'any';
  return checker.getPropertyOfType(checker.getApparentType(type), name);
}

/** Scan the given source files of `program`. */
export function scanProgram(program: ts.Program, files: readonly ts.SourceFile[]): Violation[] {
  const checker = program.getTypeChecker();
  const out: Violation[] = [];

  for (const sf of files) {
    const report = (node: ts.Node, name: string) => {
      const { line, character } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
      out.push({ file: sf.fileName, line: line + 1, column: character + 1, name, text: node.parent.getText(sf) });
    };

    // A receiver's member `name` (from `obj.name`, `obj['name']`, `{ name } = obj`).
    const checkMember = (receiver: ts.Node, at: ts.Node, name: string) => {
      if (!BANNED.has(name)) return;
      const prop = propertyOf(checker, receiver, name);
      if (prop === 'any' || isBannedSymbol(program, checker, prop)) report(at, name);
    };

    const visit = (node: ts.Node): void => {
      if (ts.isPropertyAccessExpression(node)) {
        // obj.alert / obj?.alert: resolve the member through the receiver's type.
        checkMember(node.expression, node.name, node.name.text);
        visit(node.expression);
        return; // node.name is a member name, not a free reference
      }

      if (ts.isElementAccessExpression(node)) {
        const arg = node.argumentExpression;
        if (ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg)) {
          checkMember(node.expression, arg, arg.text);
        }
      }

      if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent)) {
        // const { alert } = window / const { confirm: ask } = globalThis
        const key = node.propertyName ?? node.name;
        const keyName = ts.isIdentifier(key) || ts.isStringLiteral(key) ? key.text : undefined;
        if (keyName) checkMember(node.parent, key, keyName);
        if (node.initializer) visit(node.initializer);
        if (!ts.isIdentifier(node.name)) visit(node.name);
        return;
      }

      if (ts.isShorthandPropertyAssignment(node)) {
        // { alert } as an object literal value
        if (isBannedSymbol(program, checker, checker.getShorthandAssignmentValueSymbol(node))) {
          report(node.name, node.name.text);
        }
        return;
      }

      if (ts.isIdentifier(node) && BANNED.has(node.text)) {
        // Bare reference: alert(...), onClick={confirm}, const p = prompt, typeof alert ...
        if (isBannedSymbol(program, checker, checker.getSymbolAtLocation(node))) report(node, node.text);
      }

      ts.forEachChild(node, visit);
    };

    visit(sf);
  }
  return out;
}

const FIXTURE_OPTIONS: ts.CompilerOptions = {
  strict: true,
  noEmit: true,
  jsx: ts.JsxEmit.Preserve,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  target: ts.ScriptTarget.ES2022,
  lib: ['lib.es2023.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts'],
  types: [],
  // Every fixture is a module, like every package file (isolatedModules). Without this a
  // fixture with no import/export is a global script, where `function confirm` would merge
  // with the lib declaration instead of shadowing it.
  moduleDetection: ts.ModuleDetectionKind.Force,
};

/**
 * Scan in-memory sources (`{ 'a.tsx': code }`) with the real default libs.
 * Files live under a virtual root, so relative imports between them resolve.
 */
export function scanSources(sources: Record<string, string>): Violation[] {
  const root = resolve('/__ban_fixture__');
  const virtual = new Map(Object.entries(sources).map(([name, code]) => [join(root, name), code]));
  const host = ts.createCompilerHost(FIXTURE_OPTIONS, true);
  const { getSourceFile, fileExists, readFile } = host;
  host.getSourceFile = (fileName, languageVersion, onError, shouldCreate) => {
    const code = virtual.get(resolve(fileName));
    return code !== undefined
      ? ts.createSourceFile(fileName, code, languageVersion, true)
      : getSourceFile.call(host, fileName, languageVersion, onError, shouldCreate);
  };
  host.fileExists = (fileName) => virtual.has(resolve(fileName)) || fileExists.call(host, fileName);
  host.readFile = (fileName) => virtual.get(resolve(fileName)) ?? readFile.call(host, fileName);
  host.getCurrentDirectory = () => root;

  const program = ts.createProgram([...virtual.keys()], FIXTURE_OPTIONS, host);
  const files = [...virtual.keys()].map((f) => program.getSourceFile(f)!);
  return scanProgram(program, files).map((v) => ({ ...v, file: relative(root, v.file) }));
}

/** Scan every non-declaration file of the package's tsconfig program. */
export function scanPackage(packageDir: string): Violation[] {
  const configPath = join(packageDir, 'tsconfig.json');
  const parsed = ts.getParsedCommandLineOfConfigFile(configPath, { noEmit: true, incremental: false }, {
    ...ts.sys,
    onUnRecoverableConfigFileDiagnostic: (d) => {
      throw new Error(ts.flattenDiagnosticMessageText(d.messageText, '\n'));
    },
  });
  if (!parsed) throw new Error(`cannot parse ${configPath}`);
  const program = ts.createProgram(parsed.fileNames, parsed.options);
  const pkg = resolve(packageDir) + sep;
  const files = program
    .getSourceFiles()
    .filter((sf) => !sf.isDeclarationFile && resolve(sf.fileName).startsWith(pkg) && !sf.fileName.includes('/node_modules/'));
  if (files.length === 0) throw new Error(`no source files found for ${configPath}`);
  return scanProgram(program, files).map((v) => ({ ...v, file: relative(dirname(configPath), v.file) }));
}
