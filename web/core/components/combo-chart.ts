import { columnSet, define } from '../define';
import { baseOption, chartText, describe, legend, limitCategories, onChoose, pointsOnHover, startChart } from '../shared/chart';
import { seriesColors } from '../shared/colour';
import { chartTarget, saidTarget } from '../shared/compare';
import { addTitle, empty, note, truncatedNote } from '../shared/dom';
import { axisFormat, fixFormat, mixedCurrencies } from '../shared/format';
import { clickOf } from '../shared/interact';
import { eventPlaces, eventsWanted, markEvents } from '../shared/events';
import { categoryLabels, inOrder } from '../shared/rows';

// ---- pt-combo-chart ------------------------------------------------------

define('pt-combo-chart', {
  skeleton: { shape: 'line' },
  charts: 'basic',
  render: function (ctx) {
    const table = ctx.data();
    const x = ctx.attr('x');
    const bars = ctx.list('bars');
    const lines = ctx.list('lines');
    const barLabels = ctx.list('bar-labels');
    const lineLabels = ctx.list('line-labels');
    const stacked = ctx.bool('stacked', false) && bars.length > 1;
    addTitle(ctx);
    // Without a sort, dates and numbers in their order; other categories as the rows come. A sort goes by the first bars.
    const ordered = inOrder(ctx, x, table.rows);
    const sort = ctx.attr('sort');
    if (sort === 'asc' || sort === 'desc') {
      ordered.sort(function (a, b) {
        const d = (ctx.toNumber(a[bars[0]]) || 0) - (ctx.toNumber(b[bars[0]]) || 0);
        return sort === 'asc' ? d : -d;
      });
    }
    const limited = limitCategories(ctx, x, ordered, sort === 'asc' || sort === 'desc');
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
        stack: stacked ? 'bars' : undefined,
        color: colors[i],
        barMaxWidth: 28,
        barGap: '12%',
        barCategoryGap: '38%',
        data: data,
        // Stacked, only the top bar is rounded, and a thin line of the ground parts the others.
        itemStyle: {
          borderRadius: stacked && i < bars.length - 1 ? 0 : [2, 2, 0, 0],
          borderColor: stacked ? c.surface : undefined,
          borderWidth: stacked ? 1 : 0,
        },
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
    const left = axis(format, 'left', true);
    option.yAxis = dual ? [left, axis(lineFormat, 'right', false)] : left;
    // target="…": a line across at a goal or a limit, on the bars' axis; the axis reaches it when the bars stay short.
    if (bars.length) {
      const barSeries = series.slice(0, bars.length);
      const reached = stacked
        ? rows.map(function (_, ri) { return barSeries.reduce(function (acc, s) { return acc + Math.max(0, s.data[ri] || 0); }, 0); })
        : [].concat(...barSeries.map(function (s) { return s.data; }));
      // Lines on the same axis count too: the axis must hold them and the line.
      const onLeft = dual ? [] : [].concat(...series.slice(bars.length).map(function (s) { return s.data; }));
      const mark = chartTarget(ctx, left, format, false, reached.concat(onLeft));
      if (mark) series[0].markLine = mark;
    }
    option.series = series;
    option.legend = legend(ctx);
    option.grid.top = 36;
    option.tooltip.trigger = 'axis';
    option.tooltip.axisPointer = { type: 'shadow', shadowStyle: { color: c.line, opacity: 0.35 } };
    // events="on": the team's events on the days they happened.
    markEvents(ctx, chart, option, eventPlaces(ctx, x, rows.map(function (r) { return r[x]; }), eventsWanted(ctx)), false);
    chart.setOption(option);
    describe(ctx, chart, 'chart.combo', categories, described, format);
    saidTarget(ctx, chart, format);
    // click-filters and click-tab: a click on a category (its bars or its points) sets filters, or opens a tab.
    const clickCategory = clickOf(ctx, columnSet(table));
    if (clickCategory) {
      chart.on('click', function (p) {
        if (p && rows[p.dataIndex]) clickCategory(rows[p.dataIndex]);
      });
      // From the keyboard too: the category the arrow keys reached.
      onChoose(chart, function (i) {
        if (rows[i]) clickCategory(rows[i]);
      });
    }
    pointsOnHover(ctx, chart, 'x', function (i) {
      return rows[i] ? { label: categories[i], column: bars.concat(lines).join(','), row: rows[i] } : null;
    });
    if (limited.note) note(ctx, limited.note);
    truncatedNote(ctx, table);
    return function () { chart.dispose(); };
  },
});
