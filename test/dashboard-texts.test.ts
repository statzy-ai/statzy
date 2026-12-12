import { describe, expect, it } from 'vitest';
import type { ComponentSpec } from '../src/plugins.js';
import { checkTranslations, coverage, pageTexts, pruneTexts, textAttributes, translateDoc } from '../src/dashboards/texts.js';
import type { DashboardDoc } from '../src/dashboards/validate.js';

const components = new Map([
  ['pt-kpi', { tag: 'pt-kpi', attributes: { data: { type: 'data' }, label: { type: 'string', text: 'words' }, format: { type: 'string' } } }],
  ['pt-table', { tag: 'pt-table', attributes: { data: { type: 'data' }, headers: { type: 'string', text: 'list' } } }],
]) as unknown as Map<string, ComponentSpec>;
const attrs = textAttributes(components);

const doc: DashboardDoc = {
  title: 'Sales',
  description: 'How sales go',
  filters: [
    { name: 'period', type: 'date_range', label: 'Period' },
    { name: 'q', type: 'search', label: 'Search', placeholder: 'Name or order' },
  ],
  tabs: [{ id: 'main', label: 'Overview' }],
  data: { sales: { dataset: 'sales', label: 'Sales by day' } },
  html:
    '<section data-block="Totals" data-description="What was sold">\n  <h2>Sales   in {{filters.period.label}}</h2>\n  <p>Total &amp; more <b>today</b></p>\n' +
    '  <pt-kpi data="sales" label="Revenue" format="money"></pt-kpi>\n  <pt-table data="sales" headers="Day, Revenue,Orders"></pt-table>\n  <p>{{kpi.total}}</p>\n</section>',
};

describe('the texts of a page', () => {
  it('lists each text people read once, in the page’s order, with where it is', () => {
    const texts = pageTexts(doc, attrs);
    expect(texts.map((p) => p.text)).toEqual([
      'Sales',
      'How sales go',
      'Overview',
      'Period',
      'Search',
      'Name or order',
      'Sales by day',
      'What was sold',
      'Sales in {{filters.period.label}}',
      'Total & more',
      'today',
      'Revenue',
      'Day',
      'Orders',
    ]);
    expect(texts.find((p) => p.text === 'Sales')?.where).toBe('title');
    // A text that is also an item of a list may not take a comma in any translation.
    expect(texts.find((p) => p.text === 'Revenue')).toMatchObject({ list: true });
    expect(texts.find((p) => p.text === 'What was sold')?.where).toBe('Totals · section data-description');
    // Names, data sources, formats and text that is only bindings are not texts.
    expect(texts.some((p) => p.text.includes('kpi.total') || p.text === 'money' || p.text === 'Totals')).toBe(false);
  });

  it('puts the page in another language, leaving what has no translation as written', () => {
    const fr = translateDoc(
      doc,
      { Sales: 'Ventes', Period: 'Période', 'Name or order': 'Nom ou commande', 'Sales in {{filters.period.label}}': 'Ventes en {{filters.period.label}}', 'Total & more': 'Total & plus', Revenue: 'Chiffre d’affaires', Orders: 'Commandes', 'What was sold': 'Ce qui s’est vendu "hier"' },
      attrs,
    );
    expect(fr.title).toBe('Ventes');
    expect(fr.description).toBe('How sales go');
    expect(fr.filters?.[0]).toEqual({ name: 'period', type: 'date_range', label: 'Période' });
    expect(fr.filters?.[1]).toMatchObject({ label: 'Search', placeholder: 'Nom ou commande' });
    expect(fr.data).toEqual({ sales: { dataset: 'sales', label: 'Sales by day' } });
    // Spaces around a text stay; what is written is escaped; attributes keep their order.
    expect(fr.html).toContain('<h2>Ventes en {{filters.period.label}}</h2>');
    expect(fr.html).toContain('<p>Total &amp; plus <b>today</b></p>');
    expect(fr.html).toContain('<section data-block="Totals" data-description="Ce qui s’est vendu &quot;hier&quot;">\n  <h2>');
    expect(fr.html).toContain('<pt-kpi data="sales" label="Chiffre d’affaires" format="money"></pt-kpi>');
    expect(fr.html).toContain('<pt-table data="sales" headers="Day, Chiffre d’affaires, Commandes"></pt-table>');
    expect(fr.html).toContain('<p>{{kpi.total}}</p>');
    // Nothing to translate: the same page.
    expect(translateDoc(doc, {}, attrs)).toEqual(doc);
  });

  it('keeps translations that keep the page whole, and says what is wrong with the others', () => {
    const texts = pageTexts(doc, attrs);
    const { kept, problems } = checkTranslations(texts, {
      'Sales   in {{filters.period.label}}': 'Ventes en {{ filters.period.label }}',
      'Total & more': 'Total {{secret}}',
      Orders: 'Commandes, lignes',
      Day: 'Le jour où tout ce qui a été vendu a été compté et rangé dans ce tableau pour être lu',
      'No longer here': 'Plus là',
      Overview: '   ',
      Search: 'Chercher',
    });
    expect(kept).toEqual({ 'Sales in {{filters.period.label}}': 'Ventes en {{ filters.period.label }}', Search: 'Chercher' });
    expect(problems).toHaveLength(3);
    expect(problems[0]).toContain('must keep the {{…}}');
    expect(problems[1]).toContain('without commas');
    expect(problems[2]).toContain('much longer');
  });

  it('translates only the Label of key:Label items, and keeps colons out of a translated item', () => {
    const keyed = textAttributes(
      new Map([['pt-line-chart', { tag: 'pt-line-chart', attributes: { choices: { type: 'string', text: 'keyed' } } }]]) as unknown as Map<string, ComponentSpec>,
    );
    const page: DashboardDoc = { title: 'Trend', html: '<pt-line-chart choices="revenue:Revenue:money0, orders:Orders:int, visits"></pt-line-chart>' };
    const texts = pageTexts(page, keyed);
    // The column names and formats are not texts, nor an item with no Label.
    expect(texts.map((p) => p.text)).toEqual(['Trend', 'Revenue', 'Orders']);
    expect(texts.find((p) => p.text === 'Orders')).toMatchObject({ list: true });
    const es = translateDoc(page, { Revenue: 'Ingresos', Orders: 'Pedidos' }, keyed);
    expect(es.html).toBe('<pt-line-chart choices="revenue:Ingresos:money0, orders:Pedidos:int, visits"></pt-line-chart>');
    const { kept, problems } = checkTranslations(texts, { Revenue: 'Ingresos: total', Orders: 'Pedidos' });
    expect(kept).toEqual({ Orders: 'Pedidos' });
    expect(problems[0]).toContain('without commas or colons');
  });

  it('drops the translations of texts the page no longer has, and of the language it is written in', () => {
    const changed: DashboardDoc = {
      ...doc,
      title: 'Revenue',
      language: 'es',
      texts: { fr: { Sales: 'Ventes', Revenue: 'Chiffre d’affaires' }, es: { Sales: 'Ventas' }, pt: { Gone: 'Foi' } },
    };
    const pruned = pruneTexts(changed, attrs);
    expect(pruned.texts).toEqual({ fr: { Revenue: 'Chiffre d’affaires' } });
    expect(pruneTexts({ ...doc, texts: { pt: { Gone: 'Foi' } } }, attrs)).not.toHaveProperty('texts');
    expect(coverage(pageTexts(doc, attrs), { Sales: 'Ventes', Day: 'Jour' })).toEqual({ total: 14, translated: 2 });
  });
});
