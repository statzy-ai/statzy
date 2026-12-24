import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript-6';

/**
 * The server's error codes, read from its sources: what the web app's translations are checked against
 * (test/web/error-codes.test.ts) and listed from (scripts/texts.ts).
 */

/** Codes only the assistant or the command line ever read: their English message is the one meant. */
export const NOT_FOR_PEOPLE = new Set(['picture.no_browser', 'picture.no_block', 'picture.other_tab', 'picture.no_tab', 'picture.failed', 'picture.too_many']);

/** Every source of a folder. */
export function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? sources(p) : p.endsWith('.ts') ? [p] : [];
  });
}

/** Every code written as a literal: the one after a UserError's kind, `code: '…'` in an answer, and a Refusal's. */
function literalCodes(): Map<string, string> {
  const codes = new Map<string, string>();
  for (const file of sources('src')) {
    const text = readFileSync(file, 'utf8');
    for (const m of text.matchAll(/'(?:invalid|forbidden|not_found)',\s*'([a-z_]+(?:\.[a-z0-9_]+)+)'/g)) codes.set(m[1]!, file);
    for (const m of text.matchAll(/\bcode:\s*'([a-z_]+(?:\.[a-z0-9_]+)+)'/g)) codes.set(m[1]!, file);
    for (const m of text.matchAll(/new Refusal\(\d+,\s*'[^']*',\s*'([a-z_]+(?:\.[a-z0-9_]+)+)'/g)) codes.set(m[1]!, file);
  }
  return codes;
}

export interface Thrown {
  code: string;
  /** The names of its values, or null when they are built elsewhere (spread from another object, passed in). */
  values: string[] | null;
  where: string;
}

/** Helpers that throw a UserError from (message, code, values): the SQL guard's refusals. */
const THROWERS = new Set(['refuse']);

/** The code and values of a `new UserError(message, kind, code, values)` or of a thrower's call. */
function codeAndValues(node: ts.Node): readonly (ts.Expression | undefined)[] | null {
  if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'UserError') return (node.arguments ?? []).slice(2);
  if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && THROWERS.has(node.expression.text)) return node.arguments.slice(1);
  return null;
}

/** Every UserError the server throws with its code written there, and the names of the values it sends with it. */
export function thrown(): Thrown[] {
  const out: Thrown[] = [];
  for (const file of sources('src')) {
    const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
    const visit = (node: ts.Node) => {
      const args = codeAndValues(node);
      if (args) {
        const [code, values] = args;
        if (code && ts.isStringLiteralLike(code)) {
          const where = `${file}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}`;
          const names = !values
            ? []
            : ts.isObjectLiteralExpression(values) && values.properties.every((p) => !ts.isSpreadAssignment(p))
              ? values.properties.map((p) => p.name?.getText(source) ?? '')
              : null;
          out.push({ code: code.text, values: names, where });
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return out;
}

/** Every code of the server, and where it is written. */
export function serverCodes(sites: Thrown[] = thrown()): Map<string, string> {
  const codes = literalCodes();
  for (const site of sites) if (!codes.has(site.code)) codes.set(site.code, site.where);
  return codes;
}
