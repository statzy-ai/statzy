import { describe, expect, it } from 'vitest';
import { selectsTouched } from '../../web/src/selectWidth';

/** Selects are measured again only when a change touched one: not for every change of the page. */

/** The changes made by a step, as the page's observer sees them. */
async function changes(root: HTMLElement, step: () => void): Promise<MutationRecord[]> {
  const seen: MutationRecord[] = [];
  const observer = new MutationObserver((records) => seen.push(...records));
  observer.observe(root, { childList: true, subtree: true, characterData: true });
  step();
  await Promise.resolve();
  observer.disconnect();
  return seen;
}

describe('the selects a change touched', () => {
  it('are those added, and those whose options or their words changed; text elsewhere touches none', async () => {
    const root = document.body.appendChild(document.createElement('div'));
    root.innerHTML = '<p id="answer">The assistant</p><select id="team"><option>Spain</option></select>';
    const answer = root.querySelector('#answer')!;
    const team = root.querySelector<HTMLSelectElement>('#team')!;
    // An answer streaming in, a page drawn without selects: nothing to measure.
    expect(selectsTouched(await changes(root, () => answer.appendChild(document.createTextNode(' is writing…'))))).toEqual(new Set());
    expect(selectsTouched(await changes(root, () => root.appendChild(document.createElement('section')).append('A table')))).toEqual(new Set());
    // A select added, alone or inside a part of the page.
    const panel = document.createElement('div');
    panel.innerHTML = '<label>Period <select id="period"><option>30 days</option></select></label>';
    expect([...selectsTouched(await changes(root, () => root.appendChild(panel)))].map((s) => s.id)).toEqual(['period']);
    // An option added, or its words changed (another language).
    expect([...selectsTouched(await changes(root, () => team.add(new Option('Colombia'))))].map((s) => s.id)).toEqual(['team']);
    expect([...selectsTouched(await changes(root, () => (team.options[0]!.firstChild!.textContent = 'España')))].map((s) => s.id)).toEqual(['team']);
    root.remove();
  });
});
