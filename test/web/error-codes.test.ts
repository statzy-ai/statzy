import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript-6';
import { describe, expect, it } from 'vitest';
import { errorsEs } from '../../web/src/locales/es';
import { errorsFr } from '../../web/src/locales/fr';
import { errorsPt } from '../../web/src/locales/pt';

/**
 * The server's error codes and the web app's translations of them: a code a
 * person can meet must be in every catalog, or the web app shows the English
 * text to someone who reads Spanish, Portuguese or French.
 */

/** Codes only the assistant or the command line ever read: their English message is the one meant. */
const NOT_FOR_PEOPLE = new Set(['picture.no_browser', 'picture.no_block', 'picture.other_tab', 'picture.no_tab', 'picture.failed', 'picture.too_many']);

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? sources(p) : p.endsWith('.ts') ? [p] : [];
  });
}

/** Every code written as a literal: the one after a UserError's kind, `code: '…'` in an answer, and a Refusal's. */
function serverCodes(): Map<string, string> {
  const codes = new Map<string, string>();
  for (const file of sources('src')) {
    const text = readFileSync(file, 'utf8');
    for (const m of text.matchAll(/'(?:invalid|forbidden|not_found)',\s*'([a-z_]+(?:\.[a-z0-9_]+)+)'/g)) codes.set(m[1]!, file);
    for (const m of text.matchAll(/\bcode:\s*'([a-z_]+(?:\.[a-z0-9_]+)+)'/g)) codes.set(m[1]!, file);
    for (const m of text.matchAll(/new Refusal\(\d+,\s*'[^']*',\s*'([a-z_]+(?:\.[a-z0-9_]+)+)'/g)) codes.set(m[1]!, file);
  }
  return codes;
}

/** Answers of the web API's routes written as { error: '…' } without a code: the web app could only show the English. */
function uncoded(): string[] {
  return sources(join('src', 'http'))
    // The database agents' answers go to a program, not a person.
    .filter((file) => !file.endsWith('agent.ts'))
    .flatMap((file) =>
      readFileSync(file, 'utf8')
        .split('\n')
        .flatMap((line, i) => (/json\(\{ error: /.test(line) && !/\bcode:/.test(line) ? [`${file}:${i + 1}`] : [])),
    );
}

/** A person's mistake thrown with its kind and no code: the web app could only show the English. */
function kindWithoutCode(): string[] {
  return sources('src').flatMap((file) =>
    [...readFileSync(file, 'utf8').matchAll(/new UserError\([^;]*?, '(?:invalid|forbidden|not_found)'\)/g)].map((m) => `${file}: ${m[0].slice(0, 80)}`),
  );
}

/** The arguments of each `new UserError(…)` in a file, read with its brackets and quotes. */
function userErrors(file: string): { line: number; args: string[] }[] {
  const text = readFileSync(file, 'utf8');
  const out: { line: number; args: string[] }[] = [];
  for (let at = text.indexOf('new UserError('); at >= 0; at = text.indexOf('new UserError(', at + 1)) {
    const args: string[] = [];
    let depth = 1;
    let quote = '';
    let current = '';
    for (let i = at + 'new UserError('.length; i < text.length && depth > 0; i++) {
      const ch = text[i]!;
      if (quote) {
        current += ch;
        if (ch === '\\') current += text[++i];
        else if (ch === quote) quote = '';
        continue;
      }
      if (ch === "'" || ch === '"' || ch === '`') quote = ch;
      else if ('([{'.includes(ch)) depth++;
      else if (')]}'.includes(ch)) depth--;
      if (depth === 0) break;
      if (ch === ',' && depth === 1) {
        args.push(current.trim());
        current = '';
      } else current += ch;
    }
    if (current.trim()) args.push(current.trim());
    out.push({ line: text.slice(0, at).split('\n').length, args });
  }
  return out;
}

/** Code whose mistakes reach people in the web app's data editor, as well as the assistant. */
const SHOWN_IN_THE_EDITOR = [join('src', 'workspace.ts')];

/** What a query can meet on its way to a database and back: shown wherever its results are (a dashboard, the editor, a delivery). */
const SAID_OF_QUERIES = [
  join('src', 'connectors', 'kernel.ts'),
  join('src', 'connectors', 'pool.ts'),
  join('src', 'connectors', 'sql-values.ts'),
  join('src', 'connectors', 'clickhouse.ts'),
  join('src', 'connectors', 'postgres.ts'),
  join('src', 'connectors', 'mysql.ts'),
  join('src', 'connectors', 'files.ts'),
  join('src', 'agents', 'relay.ts'),
  join('src', 'agents', 'connector.ts'),
];

/** Catalog codes the server builds from a prefix when it throws, so no literal in its code names them whole. */
const BUILT_FROM_A_PREFIX = [/^import\.values_left_empty\./, /^ai\.key_/];

/** Every string written in the server's code that has the shape of a code: what a catalog's code must be among. */
function literals(): Set<string> {
  const out = new Set<string>();
  for (const file of sources('src')) {
    for (const m of readFileSync(file, 'utf8').matchAll(/(['"`])([a-z_]+(?:\.[a-z0-9_]+)+)\1/g)) out.add(m[2]!);
  }
  return out;
}

interface Thrown {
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
function thrown(): Thrown[] {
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

const placeholders = (text: string) => [...new Set([...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!))];

const CATALOGS = [
  ['Spanish', errorsEs],
  ['Portuguese', errorsPt],
  ['French', errorsFr],
] as const;

describe('error codes', () => {
  const sites = thrown();
  const codes = serverCodes();
  for (const site of sites) if (!codes.has(site.code)) codes.set(site.code, site.where);

  it('come with every mistake the data editor can show', () => {
    expect(SHOWN_IN_THE_EDITOR.flatMap((file) => userErrors(file).filter((e) => e.args.length < 3).map((e) => `${file}:${e.line}`))).toEqual([]);
  });

  it('come with every error a query can meet', () => {
    expect(SAID_OF_QUERIES.flatMap((file) => userErrors(file).filter((e) => e.args.length < 3).map((e) => `${file}:${e.line}`))).toEqual([]);
  });

  it('come with every mistake thrown with its kind', () => {
    expect(kindWithoutCode()).toEqual([]);
  });

  it('come with every refusal a route answers itself', () => {
    expect(uncoded()).toEqual([]);
  });

  it('are found in the server code', () => {
    expect(codes.size).toBeGreaterThan(300);
  });

  for (const [language, catalog] of CATALOGS) {
    it(`a person can meet are all translated into ${language}`, () => {
      const missing = [...codes].filter(([code]) => !NOT_FOR_PEOPLE.has(code) && !Object.hasOwn(catalog, code)).map(([code, file]) => `${code} (${file})`);
      expect(missing).toEqual([]);
    });
  }

  it('of every catalog are ones the server still uses', () => {
    const used = literals();
    for (const [language, catalog] of CATALOGS) {
      const stale = Object.keys(catalog).filter((code) => !used.has(code) && !BUILT_FROM_A_PREFIX.some((p) => p.test(code)));
      expect(stale, language).toEqual([]);
    }
  });

  it('are read where the server throws them', () => {
    expect(sites.length).toBeGreaterThan(600);
  });

  it('send their values named p1, p2… in the order of the English message', () => {
    expect(sites.filter((s) => s.values?.some((name) => !/^p\d+$/.test(name))).map((s) => `${s.where} ${s.code}: ${s.values!.join(', ')}`)).toEqual([]);
  });

  it('are translated with only the values the server sends', () => {
    const wrong: string[] = [];
    for (const site of sites) {
      if (site.values === null) continue;
      for (const [language, catalog] of CATALOGS) {
        const text = Object.hasOwn(catalog, site.code) ? catalog[site.code]! : '';
        const missing = placeholders(text).filter((name) => !site.values!.includes(name));
        if (missing.length) wrong.push(`${language} ${site.code} needs {${missing.join('}, {')}}, ${site.where} sends ${site.values.join(', ') || 'none'}`);
      }
    }
    expect(wrong).toEqual([]);
  });
});
