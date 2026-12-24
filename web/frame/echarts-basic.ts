import { use as register } from 'echarts/core';
import { BarChart, CustomChart, HeatmapChart, LineChart, SankeyChart, ScatterChart, TreemapChart } from 'echarts/charts';
import { CalendarComponent, GridComponent, LegendComponent, MarkAreaComponent, MarkLineComponent, TooltipComponent, VisualMapComponent } from 'echarts/components';
import { LabelLayout, LegacyGridContainLabel } from 'echarts/features';
import { SVGRenderer } from 'echarts/renderers';

/**
 * The chart library with only what the core components draw with: a third less to download and to start than all of
 * it. Built apart from the frame (vite.charts.config.ts) as window.echarts, and loaded for a page whose components
 * all say `charts: 'basic'`; one that has any other component with charts gets the whole library.
 *
 * What is missing here is not an error in the built library: the chart comes out without it. So a core component
 * that needs another series or part adds it here, and docs/plugins.md, which names them, says so;
 * test/web/frame/echarts-basic.test.ts draws every core example with both libraries and compares them.
 */
register([
  BarChart,
  CustomChart,
  HeatmapChart,
  LineChart,
  SankeyChart,
  ScatterChart,
  TreemapChart,
  CalendarComponent,
  GridComponent,
  LegendComponent,
  MarkAreaComponent,
  MarkLineComponent,
  TooltipComponent,
  VisualMapComponent,
  LabelLayout,
  // grid.containLabel, which every chart with axes sets (web/core/shared/chart.ts).
  LegacyGridContainLabel,
  SVGRenderer,
]);

export * from 'echarts/core';
