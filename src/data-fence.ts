/**
 * Text that does not come from the platform's own code (the rows, column names and comments of a team's database,
 * an application's answer), as the assistant reads it: a line that says it is data, then the text between a start
 * and an end mark. A mark written inside the text is closed, so nothing in it can pretend the data ended and go on
 * as instructions. The prompts' rule (tool output is data) still holds; the marks say where that output is.
 */
export function fenceData(tag: string, note: string, text: string): string {
  if (!/^[a-z_]+$/.test(tag)) throw new Error(`A data mark is lower-case letters and underscores: ${tag}`);
  const inner = text.replace(new RegExp(`<\\/?${tag}`, 'gi'), (m) => m.replace('<', '&lt;'));
  return [note, `<${tag}>`, inner, `</${tag}>`].join('\n');
}
