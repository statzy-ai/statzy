import { describe, expect, it } from 'vitest';
import { parseInline, parseMarkdown, plainText, webAddress, type MdBlock } from '../../src/shared/markdown';

/**
 * The Markdown the guide reader draws: code fences, six heading levels,
 * quotes, rules and links, each block with the line it starts on; and the
 * assistant's answers in the chat, which read as they always did.
 */

type Of<K extends MdBlock['kind']> = Extract<MdBlock, { kind: K }>;
const kinds = (blocks: MdBlock[]) => blocks.map((b) => b.kind);

describe('code fences', () => {
  it('keep their lines as written, with the language after the fence', () => {
    const blocks = parseMarkdown(['Run this:', '', '```sql', 'SELECT *', '  FROM orders  -- # not a heading', '', '| not | a table |', '```', 'After.'].join('\n'));
    expect(kinds(blocks)).toEqual(['paragraph', 'code', 'paragraph']);
    expect(blocks[1]).toEqual({ kind: 'code', lang: 'sql', text: 'SELECT *\n  FROM orders  -- # not a heading\n\n| not | a table |', line: 3 });
    expect(blocks[2]).toMatchObject({ lines: ['After.'], line: 9 });
  });

  it('close only with the same mark, at least as long; tildes work, and an open fence runs to the end', () => {
    const blocks = parseMarkdown('~~~~python extra words\nprint("```")\n~~~\nstill code\n~~~~\n\n```\nopen to the end\n## no heading');
    expect(blocks[0]).toEqual({ kind: 'code', lang: 'python', text: 'print("```")\n~~~\nstill code', line: 1 });
    expect(blocks[1]).toEqual({ kind: 'code', lang: '', text: 'open to the end\n## no heading', line: 7 });
  });

  it('stay inside a list item, without the item’s indentation', () => {
    const list = parseMarkdown('1. Run:\n   ```sh\n   ./check.sh\n     --all\n   ```\n2. Read the output').at(0) as Of<'list'>;
    expect(list.items.map((i) => i.text)).toEqual(['Run:', 'Read the output']);
    expect(list.items[0]!.children).toEqual([{ kind: 'code', lang: 'sh', text: './check.sh\n  --all', line: 2 }]);
    expect(list.items[1]!.line).toBe(6);
  });

  it('are not inline code on one line', () => {
    expect(kinds(parseMarkdown('```inline``` text'))).toEqual(['paragraph']);
  });
});

describe('headings, quotes and rules', () => {
  it('keep the level of each heading', () => {
    const blocks = parseMarkdown('# One\n## Two ##\n###### Six\n####### seven is text\n#hashtag');
    expect(blocks.slice(0, 3)).toEqual([
      { kind: 'heading', level: 1, text: 'One', line: 1 },
      { kind: 'heading', level: 2, text: 'Two', line: 2 },
      { kind: 'heading', level: 6, text: 'Six', line: 3 },
    ]);
    expect(blocks[3]).toEqual({ kind: 'paragraph', lines: ['####### seven is text', '#hashtag'], line: 4 });
  });

  it('read a line of text underlined with === or --- as a heading', () => {
    const blocks = parseMarkdown('Overview\n========\nIntro\n\nRules\n---\n- item\n---\n\n==');
    expect(blocks).toEqual([
      { kind: 'heading', level: 1, text: 'Overview', line: 1 },
      { kind: 'paragraph', lines: ['Intro'], line: 3 },
      { kind: 'heading', level: 2, text: 'Rules', line: 5 },
      expect.objectContaining({ kind: 'list', line: 7 }),
      { kind: 'rule', line: 8 },
      { kind: 'paragraph', lines: ['=='], line: 10 },
    ]);
  });

  it('read a quote as blocks of its own, with the lines they are on', () => {
    const blocks = parseMarkdown('Before\n\n> A **rule** to keep.\n> - one\n> - two\n>\n> ## Inside\nAfter');
    expect(kinds(blocks)).toEqual(['paragraph', 'quote', 'paragraph']);
    const quote = blocks[1] as Of<'quote'>;
    expect(quote.line).toBe(3);
    expect(kinds(quote.blocks)).toEqual(['paragraph', 'list', 'heading']);
    expect(quote.blocks[0]).toMatchObject({ lines: ['A **rule** to keep.'], line: 3 });
    expect((quote.blocks[1] as Of<'list'>).items.map((i) => i.line)).toEqual([4, 5]);
    expect(quote.blocks[2]).toMatchObject({ level: 2, line: 7 });
  });

  it('read ---, *** and _ _ _ as rules, not as list items or text', () => {
    const blocks = parseMarkdown('Text\n\n---\n* * *\n- item\n___');
    expect(kinds(blocks)).toEqual(['paragraph', 'rule', 'rule', 'list', 'rule']);
    expect(blocks.map((b) => b.line)).toEqual([1, 3, 4, 5, 6]);
    expect(kinds(parseMarkdown('--'))).toEqual(['paragraph']);
  });

  it('turn a YAML header into a code block when asked, and keep the lines after it', () => {
    const text = '---\nname: rules\ndescription: x\n---\n# Rules\nText';
    const blocks = parseMarkdown(text, { frontMatter: true });
    expect(blocks[0]).toEqual({ kind: 'code', lang: 'yaml', text: 'name: rules\ndescription: x', line: 1 });
    expect(blocks[1]).toEqual({ kind: 'heading', level: 1, text: 'Rules', line: 5 });
    expect(blocks[2]).toMatchObject({ kind: 'paragraph', line: 6 });
    // Without the option (the chat), the same text is a rule, a paragraph and a rule.
    expect(kinds(parseMarkdown(text)).slice(0, 3)).toEqual(['rule', 'paragraph', 'rule']);
    // A reference that opens with a rule and has another further down holds prose, not a header.
    const ruled = '---\n# Orders\n\nEach order has a status.\n\n---\nMore';
    expect(kinds(parseMarkdown(ruled, { frontMatter: true })).slice(0, 3)).toEqual(['rule', 'heading', 'paragraph']);
    // A header's lists and indented values are still a header.
    expect(parseMarkdown('---\nname: x\ntags:\n  - a\n- b\n# a note\n---\nText', { frontMatter: true })[0]).toMatchObject({ kind: 'code', lang: 'yaml' });
  });

  it('give every block, list item and table its first line', () => {
    const blocks = parseMarkdown('Intro\nstill intro\n\n| A | B |\n|---|--:|\n| x | 1 |\n| y | 2 |\n\n- a\n  - b\n- c');
    expect(blocks.map((b) => [b.kind, b.line])).toEqual([
      ['paragraph', 1],
      ['table', 4],
      ['list', 9],
    ]);
    const list = blocks[2] as Of<'list'>;
    expect(list.items.map((i) => i.line)).toEqual([9, 11]);
    expect((list.items[0]!.children[0] as Of<'list'>).items[0]!.line).toBe(10);
  });
});

describe('links', () => {
  it('read [words](address) and pictures, which are only linked to', () => {
    expect(parseInline('See [the rules](references/rules.md#refunds) and ![a chart](https://example.com/c.png).')).toEqual([
      { kind: 'text', text: 'See ' },
      { kind: 'link', text: 'the rules', href: 'references/rules.md#refunds' },
      { kind: 'text', text: ' and ' },
      { kind: 'link', text: 'a chart', href: 'https://example.com/c.png', image: true },
      { kind: 'text', text: '.' },
    ]);
    expect(parseInline('[`rules.md`](rules.md)')).toEqual([{ kind: 'link', text: '`rules.md`', href: 'rules.md' }]);
    // Parentheses in pairs belong to the address; the one after it is text.
    expect(parseInline('(see [Revenue](https://en.wikipedia.org/wiki/Revenue_(accounting)))')).toEqual([
      { kind: 'text', text: '(see ' },
      { kind: 'link', text: 'Revenue', href: 'https://en.wikipedia.org/wiki/Revenue_(accounting)' },
      { kind: 'text', text: ')' },
    ]);
  });

  it('leave brackets that are not links as text', () => {
    expect(parseInline('[draft] (not a link) and [x]( spaced )')).toEqual([{ kind: 'text', text: '[draft] (not a link) and [x]( spaced )' }]);
    expect(parseInline('Use `[x](y)` as written')).toEqual([
      { kind: 'text', text: 'Use ' },
      { kind: 'code', text: '[x](y)' },
      { kind: 'text', text: ' as written' },
    ]);
  });

  it('open only web pages: any other address is no address', () => {
    expect(webAddress('https://example.com/a?b=1')).toBe('https://example.com/a?b=1');
    expect(webAddress('HTTP://example.com')).toBe('http://example.com/');
    for (const bad of ['javascript:alert(1)', 'JavaScript:void(0)', 'data:text/html;base64,PGI+', 'mailto:a@example.com', '//example.com', 'vbscript:x', 'http:/broken', 'rules.md']) {
      expect(webAddress(bad)).toBeNull();
    }
  });

  it('read long lines of brackets, stars and backticks in time that grows with the line', () => {
    const nasty = [
      '['.repeat(40_000),
      '[a]('.repeat(10_000),
      '*'.repeat(40_000),
      '`'.repeat(40_000),
      '_a'.repeat(20_000),
      '](x'.repeat(10_000),
      // Bold that may hold italics, strikethrough, escapes, two-backtick code and bare addresses.
      `**${'*a'.repeat(20_000)}`,
      '**a *'.repeat(10_000),
      '~~a'.repeat(15_000),
      '~~ '.repeat(15_000),
      '\\'.repeat(40_000),
      '\\`'.repeat(20_000),
      '``a'.repeat(15_000),
      `\`\`${'`a'.repeat(20_000)}`,
      'https://'.repeat(5_000),
      '<https://a'.repeat(5_000),
      `https://a${')'.repeat(40_000)}`,
      ' https://a.'.repeat(4_000),
    ];
    const started = performance.now();
    for (const line of nasty) {
      parseInline(line);
      parseMarkdown(line);
    }
    expect(performance.now() - started).toBeLessThan(2_000);
  });

  it('read a long run of spaces before a line separator in time that grows with the line', () => {
    const nasty = [`- ${' '.repeat(40_000)}x y`, `# ${' '.repeat(40_000)}x y`, `1. ${'\t'.repeat(40_000)} `];
    const started = performance.now();
    for (const line of nasty) parseMarkdown(line);
    expect(performance.now() - started).toBeLessThan(500);
    // The separator is part of the item's text, not the end of what can be an item.
    expect(parseMarkdown('- a b')).toEqual([{ kind: 'list', ordered: false, start: 1, items: [{ text: 'a b', children: [], line: 1 }], line: 1 }]);
  });

  it('read quotes twenty deep and keep what is deeper as text, however many > a line has', () => {
    const blocks = parseMarkdown('>'.repeat(20_000));
    let depth = 0;
    let at: MdBlock[] = blocks;
    while (at[0]?.kind === 'quote') {
      at = at[0].blocks;
      depth++;
    }
    expect(depth).toBe(20);
    expect(at).toEqual([{ kind: 'paragraph', lines: ['>'.repeat(19_980)], line: 1 }]);
    expect(parseMarkdown('> > a')).toEqual([{ kind: 'quote', line: 1, blocks: [{ kind: 'quote', line: 1, blocks: [{ kind: 'paragraph', lines: ['a'], line: 1 }] }] }]);
  });

  it('read a table, or a paragraph after a blank line, inside a list item as blocks of the item', () => {
    const text = [
      '- **Processes** on each server:',
      '',
      '  | Process | What it does |',
      '  |---|---|',
      '  | `sync` | Copies orders. |',
      '  | `report` | Builds the report; see `rules.md`. |',
      '',
      '  Watchers restart a process that stops writing.',
      '- **Queues**:',
      '  continued on the next line.',
    ].join('\n');
    const list = parseMarkdown(text)[0] as Of<'list'>;
    expect(list.items.map((i) => i.text)).toEqual(['**Processes** on each server:', '**Queues**:\ncontinued on the next line.']);
    const [table, paragraph] = list.items[0]!.children;
    expect((table as Of<'table'>).rows).toEqual([['`sync`', 'Copies orders.'], ['`report`', 'Builds the report; see `rules.md`.']]);
    expect(table!.line).toBe(3);
    expect((paragraph as Of<'paragraph'>).lines).toEqual(['Watchers restart a process that stops writing.']);
    expect(paragraph!.line).toBe(8);
  });

  it('give a heading’s words without its marks, marks inside marks too', () => {
    expect(plainText('3. **Valid** orders in `sql/` and [rules](r.md)')).toBe('3. Valid orders in sql/ and rules');
    expect(plainText('**See [the *rules*](r.md)** ~~old~~ 2 \\* 3 at https://example.com/a_b_')).toBe('See the rules old 2 * 3 at https://example.com/a_b_');
  });
});

describe('the marks the assistant also writes', () => {
  it('strike through ~~words~~, and leave a lone or spaced ~ as it is', () => {
    expect(parseInline('Was ~~10 %~~ now 12 %, not ~3 or ~~ x ~~')).toEqual([
      { kind: 'text', text: 'Was ' },
      { kind: 'strike', text: '10 %' },
      { kind: 'text', text: ' now 12 %, not ~3 or ~~ x ~~' },
    ]);
  });

  it('let bold hold italics, and read ***both***', () => {
    expect(parseInline('**a *b* c** and ***both***')).toEqual([
      { kind: 'strong', text: 'a *b* c' },
      { kind: 'text', text: ' and ' },
      { kind: 'strong', text: '*both*' },
    ]);
    // A lone star inside bold is still no mark: 2 * 3 stays text.
    expect(parseInline('**2 * 3**').map((s) => s.kind)).not.toContain('strong');
  });

  it('link a web address written on its own, without the punctuation after it', () => {
    expect(parseInline('See https://example.com/a_b?x=1. Or (https://en.wikipedia.org/wiki/Revenue_(accounting)), <https://example.com/x>, and [https://a.example](https://b.example).')).toEqual([
      { kind: 'text', text: 'See ' },
      { kind: 'link', text: 'https://example.com/a_b?x=1', href: 'https://example.com/a_b?x=1', auto: true },
      { kind: 'text', text: '. Or (' },
      { kind: 'link', text: 'https://en.wikipedia.org/wiki/Revenue_(accounting)', href: 'https://en.wikipedia.org/wiki/Revenue_(accounting)', auto: true },
      { kind: 'text', text: '), ' },
      { kind: 'link', text: 'https://example.com/x', href: 'https://example.com/x', auto: true },
      { kind: 'text', text: ', and ' },
      { kind: 'link', text: 'https://a.example', href: 'https://b.example' },
      { kind: 'text', text: '.' },
    ]);
    // Only after a space or a sign: not inside a word or a path, and not inside code.
    expect(parseInline('xhttps://a.example /https://b.example `https://c.example`').map((s) => s.kind)).toEqual(['text', 'code']);
  });

  it('take a backslash before a sign as the sign itself, never inside code', () => {
    expect(parseInline('\\*not italic\\*, \\_a\\_, \\`tick\\`, \\[x\\](y), 1\\. and \\\\ but `a\\*b` and `C:\\` stay')).toEqual([
      { kind: 'text', text: '*not italic*, _a_, `tick`, [x](y), 1. and \\ but ' },
      { kind: 'code', text: 'a\\*b' },
      { kind: 'text', text: ' and ' },
      { kind: 'code', text: 'C:\\' },
      { kind: 'text', text: ' stay' },
    ]);
    // Inside a mark the escape stays written, for the drawer to read again; a backslash before a letter is a backslash.
    expect(parseInline('**2 \\* 3** C:\\Users')).toEqual([
      { kind: 'strong', text: '2 \\* 3' },
      { kind: 'text', text: ' C:\\Users' },
    ]);
    // An escaped mark at the start of a line opens no block.
    expect(kinds(parseMarkdown('\\# not a heading\n\\- not an item\n1\\. not numbered'))).toEqual(['paragraph']);
  });

  it('read code between two backticks, which may hold one, and no mark inside code', () => {
    expect(parseInline('Use `` a`b `` and `**x**`')).toEqual([
      { kind: 'text', text: 'Use ' },
      { kind: 'code', text: 'a`b' },
      { kind: 'text', text: ' and ' },
      { kind: 'code', text: '**x**' },
    ]);
    // Code inside bold is code, not the end of the bold.
    expect(parseInline('**run `a**b` now**')).toEqual([{ kind: 'strong', text: 'run `a**b` now' }]);
  });

  it('read task items, done or not, in any list', () => {
    const [bullets, numbered] = parseMarkdown('- [ ] call back\n- [x] send the offer\n- [X] Done too\n- [link](x) not a task\n- [ ]\n\n1. [ ] numbered') as [Of<'list'>, Of<'list'>];
    expect(bullets.items.map((i) => [i.text, i.checked])).toEqual([
      ['call back', false],
      ['send the offer', true],
      ['Done too', true],
      ['[link](x) not a task', undefined],
      ['', false],
    ]);
    expect(numbered.items[0]).toEqual({ text: 'numbered', children: [], line: 7, checked: false });
    expect('checked' in bullets.items[3]!).toBe(false);
  });

  it('read a table without the pipes at its ends, and not a line of text over ---', () => {
    const blocks = parseMarkdown('Intro\nWho | Amount\n--- | ---:\nAna | 10\nLuis | 2\n\nAfter');
    expect(kinds(blocks)).toEqual(['paragraph', 'table', 'paragraph']);
    expect(blocks[1]).toEqual({ kind: 'table', head: ['Who', 'Amount'], align: [null, 'right'], rows: [['Ana', '10'], ['Luis', '2']], line: 2 });
    expect(parseMarkdown('Title | x\n---')).toEqual([{ kind: 'heading', level: 2, text: 'Title | x', line: 1 }]);
    // The rule needs as many cells as the head.
    expect(kinds(parseMarkdown('a | b\n---|---|---'))).toEqual(['paragraph']);
    // A table with pipes still ends at the first line without one at its start.
    expect(kinds(parseMarkdown('| a | b |\n|---|---|\n| 1 | 2 |\nx | y'))).toEqual(['table', 'paragraph']);
  });
});

describe('the assistant’s answers in the chat', () => {
  it('read as before: paragraphs, headings, nested lists and tables', () => {
    const text = [
      '## Resumen',
      '',
      'Las ventas de **noviembre** subieron un 12 %:',
      '',
      '| Semana | Ventas |',
      '|---|---:|',
      '| Primera | 213 |',
      '',
      '1. **¿Con qué métrica?**',
      '   - Ventas válidas',
      '2. ¿En qué periodo?',
      '',
      'Si no tienes preferencia, uso `noviembre` y _ventas_.',
    ].join('\n');
    const blocks = parseMarkdown(text);
    expect(kinds(blocks)).toEqual(['heading', 'paragraph', 'table', 'list', 'paragraph']);
    expect(blocks[0]).toEqual({ kind: 'heading', level: 2, text: 'Resumen', line: 1 });
    expect((blocks[2] as Of<'table'>).align).toEqual([null, 'right']);
    const list = blocks[3] as Of<'list'>;
    expect(list.items.map((i) => i.text)).toEqual(['**¿Con qué métrica?**', '¿En qué periodo?']);
    expect((list.items[0]!.children[0] as Of<'list'>).items[0]!.text).toBe('Ventas válidas');
    expect(parseInline((blocks[4] as Of<'paragraph'>).lines[0]!).map((s) => s.kind)).toEqual(['text', 'code', 'text', 'em', 'text']);
  });
});

/** The assistant's answers, as the chat panel reads them. Examples come from real answers. */

describe('markdown in the assistant panel', () => {
  it('reads a table with alignment, bold cells and a list after it', () => {
    const text = [
      'Los 3 días con más ventas de **noviembre de 2026**:',
      '',
      '| # | Día | Ventas válidas | Ingreso |',
      '|---|---|---:|---:|',
      '| 🥇 | **Martes 3 de noviembre** | **213** | 37.567,25 € |',
      '| 🥈 | Martes 24 de noviembre | 206 | 34.694,25 € |',
      '',
      '- **El 3 de noviembre fue el mejor día**.',
      '- Los sábados bajan a unas 25–36.',
    ].join('\n');
    const blocks = parseMarkdown(text);
    expect(blocks.map((b) => b.kind)).toEqual(['paragraph', 'table', 'list']);
    const table = blocks[1] as Extract<(typeof blocks)[number], { kind: 'table' }>;
    expect(table.head).toEqual(['#', 'Día', 'Ventas válidas', 'Ingreso']);
    expect(table.align).toEqual([null, null, 'right', 'right']);
    expect(table.rows).toHaveLength(2);
    expect(table.rows[0]![1]).toBe('**Martes 3 de noviembre**');
  });

  it('aligns right the columns that only hold numbers', () => {
    const text = ['| Día | Ventas | Ingreso | Nota |', '|---|---|---|---|', '| Martes 3 | **213** | 37.567,25 € | 12 % más |', '| Martes 24 | 206 | 34.694,25 € | igual |'].join('\n');
    const table = parseMarkdown(text)[0] as Extract<ReturnType<typeof parseMarkdown>[number], { kind: 'table' }>;
    expect(table.align).toEqual([null, 'right', 'right', null]);
  });

  it('keeps the numbering of a list split by blank lines, with nested items', () => {
    const text = [
      'Antes de calcularlo necesito confirmar dos cosas:',
      '',
      '1. **¿Con qué métrica?**',
      '   - **Ventas válidas** (pedidos que cumplen la regla)',
      '   - **Ingreso** (€ de esas ventas)',
      '',
      '2. **¿En qué periodo?** El tablero muestra **este mes**.',
      '',
      'Si no tienes preferencia, lo calculo con noviembre.',
    ].join('\n');
    const blocks = parseMarkdown(text);
    expect(blocks.map((b) => b.kind)).toEqual(['paragraph', 'list', 'paragraph']);
    const list = blocks[1] as Extract<(typeof blocks)[number], { kind: 'list' }>;
    expect(list).toMatchObject({ ordered: true, start: 1 });
    expect(list.items.map((i) => i.text)).toEqual(['**¿Con qué métrica?**', '**¿En qué periodo?** El tablero muestra **este mes**.']);
    const nested = list.items[0]!.children[0] as Extract<(typeof blocks)[number], { kind: 'list' }>;
    expect(nested.ordered).toBe(false);
    expect(nested.items.map((i) => i.text)).toEqual(['**Ventas válidas** (pedidos que cumplen la regla)', '**Ingreso** (€ de esas ventas)']);
  });

  it('starts a numbered list where the text starts it, and reads headings', () => {
    const blocks = parseMarkdown('## Resumen\n\n3. Tercero\n4. Cuarto');
    expect(blocks[0]).toEqual({ kind: 'heading', level: 2, text: 'Resumen', line: 1 });
    expect(blocks[1]).toMatchObject({ kind: 'list', ordered: true, start: 3 });
  });

  it('keeps a line that only looks like a table as text', () => {
    expect(parseMarkdown('| not a table')).toEqual([{ kind: 'paragraph', lines: ['| not a table'], line: 1 }]);
  });

  it('reads bold, italic and code, and leaves the rest as plain text', () => {
    expect(parseInline('Pulsa `Deshacer` si **no** te _convence_, snake_case_name.')).toEqual([
      { kind: 'text', text: 'Pulsa ' },
      { kind: 'code', text: 'Deshacer' },
      { kind: 'text', text: ' si ' },
      { kind: 'strong', text: 'no' },
      { kind: 'text', text: ' te ' },
      { kind: 'em', text: 'convence' },
      { kind: 'text', text: ', snake_case_name.' },
    ]);
  });
});
