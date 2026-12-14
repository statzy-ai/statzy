import { clickFiltersAttr, clickTabAttr, dataAttr, eventsAttr, heightAttr, titleAttr } from './attributes.js';
import type { ComponentManifest } from './types.js';

export const comboChart: ComponentManifest = {
  tag: 'pt-combo-chart',
  kind: 'chart',
  title: 'Bars and lines',
  description: 'Bars and lines on one chart over the same categories or dates: an amount as bars and a rate or average as a line (spend and cost per order, orders and conversion). When the lines are measured another way (line-format differs from format) they get their own axis at the right. Dates and numbers are drawn in their order; other categories in the order of the rows, or sorted by the first bars. target draws a line across at a goal or a limit.',
  attributes: {
    data: dataAttr(),
    x: {
      type: 'column',
      of: 'data',
      required: true,
      description: 'Column with the categories or dates.',
    },
    bars: {
      type: 'columns',
      of: 'data',
      required: true,
      description: 'Column(s) drawn as bars, comma separated, on the left axis.',
    },
    lines: {
      type: 'columns',
      of: 'data',
      required: true,
      description: 'Column(s) drawn as lines over the bars, comma separated.',
    },
    'bar-labels': {
      type: 'string',
      text: 'list',
      description: 'Legend names of the bars, comma separated, in the order of bars. Default: the column names.',
    },
    'line-labels': {
      type: 'string',
      text: 'list',
      description: 'Legend names of the lines, comma separated, in the order of lines.',
    },
    format: {
      type: 'format',
      description: "How to show the bars' values (left axis).",
    },
    'line-format': {
      type: 'format',
      description: "How to show the lines' values. When it differs from format, the lines get their own axis at the right.",
    },
    stacked: {
      type: 'boolean',
      default: false,
      description: 'With several bars columns: stack the bars instead of grouping them. The lines stay as they are.',
    },
    sort: {
      type: 'enum',
      values: ['none', 'asc', 'desc'],
      default: 'none',
      description: 'Order the categories by the first bars column. For categories, not dates: dates read best in their order.',
    },
    limit: {
      type: 'number',
      min: 1,
      max: 200,
      description: 'Show only the first N categories (after sorting). Without it the chart draws 50 and says how many there are: the last 50 of dates or numbers in their order (no sort), the first 50 otherwise.',
    },
    title: titleAttr('chart'),
    height: heightAttr({ min: 160, max: 800, default: 280 }),
    'click-filters': clickFiltersAttr({ on: 'a category (its bars or its points)', from: 'row', example: 'person:ext', view: 'a view of the category clicked' }),
    'click-tab': clickTabAttr('a category'),
    target: {
      type: 'number',
      description: "A line across the chart at this value on the bars' axis (a goal, a budget, a limit), dashed, with its name and value at its end. The axis reaches it when the bars stay short of it.",
    },
    'target-label': {
      type: 'string',
      text: 'words',
      description: 'Name of the line drawn at target. Default: Target.',
    },
    events: eventsAttr(),
  },
  example: '<pt-combo-chart data="daily" x="day" bars="spend" lines="cost_per_order" bar-labels="Spend" line-labels="Cost per order" format="money0" line-format="money" title="Spend and cost per order"></pt-combo-chart>',
};
