import { define } from '../define';
import { baseOption, chartText, describe, legend, limitCategories, pointsOnHover, startChart } from '../shared/chart';
import { seriesColors } from '../shared/colour';
import { addTitle, empty, note, truncatedNote } from '../shared/dom';
import { axisFormat, fixFormat, mixedCurrencies } from '../shared/format';
import { eventPlaces, eventsWanted, markEvents } from '../shared/events';
import { categoryLabels, inOrder } from '../shared/rows';

// ---- pt-combo-chart ------------------------------------------------------

define('pt-combo-chart', {
  skeleton: { shape: 'line' },
  charts: true,
  render: function (ctx) {
    const table = ctx.data();
    const x = ctx.attr('x');
    const bars = ctx.list('bars');
    const lines = ctx.list('lines');
    const barLabels = ctx.list('bar-labels');
    const lineLabels = ctx.list('line-labels');
    addTitle(ctx);
    // Dates and numbers in their order; other categories as the rows come.
    const limited = limitCategories(ctx, x, inOrder(ctx, x, table.rows), false);
    const rows = limited.rows;
    if (!rows.length) return empty(ctx);
    const format = fixFormat(ctx, ctx.attr('format'), rows);
    // Lines measured another way (a rate over amounts) get their own axis, at the right.
    const lineFormatAttr = ctx.attr('line-format');
    const dual = Boolean(lineFormatAttr) && lineFormatAttr !== ctx.attr('format');
    const lineFormat = dual ? fixFormat(ctx, lineFormatAttr, rows) : format;
    if (format === null || lineFormat === null) return mixedCurrencies(ctx);
    const chart = startChart(ctx);
    if (!chart) return;
    const c = ctx.theme.color;
    const categories = categoryLabels(ctx, x, rows);
    const colors = seriesColors(ctx, bars.length + lines.length, bars.length === 1);
    const described = [];
    const series = [];
    bars.forEach(function (col, i) {
      const data = rows.map(function (r) { return ctx.toNumber(r[col]); });
      described.push({ name: barLabels[i] || col, data: data, format: format });
      series.push({
        name: chartText(barLabels[i] || col),
        type: 'bar',
        yAxisIndex: 0,
        color: colors[i],
        barMaxWidth: 28,
        barGap: '12%',
        barCategoryGap: '38%',
        data: data,
        itemStyle: { borderRadius: [2, 2, 0, 0] },
        emphasis: { focus: 'series' },
        tooltip: { valueFormatter: function (v) { return ctx.format(v, format); } },
      });
    });
    lines.forEach(function (col, i) {
      const data = rows.map(function (r) { return ctx.toNumber(r[col]); });
      described.push({ name: lineLabels[i] || col, data: data, format: lineFormat });
      series.push({
        name: chartText(lineLabels[i] || col),
        type: 'line',
        yAxisIndex: dual ? 1 : 0,
        color: colors[bars.length + i],
        data: data,
        symbol: 'circle',
        symbolSize: 6,
        showSymbol: rows.length <= 31,
        lineStyle: { width: 2 },
        z: 3,
        emphasis: { focus: 'series' },
        tooltip: { valueFormatter: function (v) { return ctx.format(v, lineFormat); } },
      });
    });
    const axis = function (fmt, position, grid) {
      return {
        type: 'value',
        position: position,
        axisLabel: { formatter: axisFormat(ctx, fmt), color: c.muted, hideOverlap: true },
        splitLine: { show: grid, lineStyle: { color: c.line } },
      };
    };
    const option = baseOption(ctx);
    option.xAxis = {
      type: 'category',
      data: categories.map(chartText),
      axisLine: { lineStyle: { color: c.line } },
      axisTick: { show: false },
      axisLabel: { color: c.muted, hideOverlap: true },
    };
    // The right axis draws no grid of its own: two grids on one chart read as one wrong scale.
    option.yAxis = dual ? [axis(format, 'left', true), axis(lineFormat, 'right', false)] : axis(format, 'left', true);
    option.series = series;
    option.legend = legend(ctx);
    option.grid.top = 36;
    option.tooltip.trigger = 'axis';
    option.tooltip.axisPointer = { type: 'shadow', shadowStyle: { color: c.line, opacity: 0.35 } };
    // events="on": the team's events on the days they happened.
    markEvents(ctx, chart, option, eventPlaces(ctx, x, rows.map(function (r) { return r[x]; }), eventsWanted(ctx)), false);
    chart.setOption(option);
    describe(ctx, chart, 'chart.combo', categories, described, format);
    pointsOnHover(ctx, chart, 'x', function (i) {
      return rows[i] ? { label: categories[i], column: bars.concat(lines).join(','), row: rows[i] } : null;
    });
    if (limited.note) note(ctx, limited.note);
    truncatedNote(ctx, table);
    return function () { chart.dispose(); };
  },
});
