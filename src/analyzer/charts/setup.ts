// ECharts with only the parts the analyzer uses (named imports, so the rest is left out
// of the bundle). Loaded by echarts.ts after the page is interactive.
import * as echarts from "echarts/core";
import { BarChart, BoxplotChart, CustomChart, HeatmapChart, LineChart, ScatterChart } from "echarts/charts";
import {
  AriaComponent,
  GridComponent,
  MarkAreaComponent,
  TooltipComponent,
  VisualMapPiecewiseComponent,
} from "echarts/components";
import { LabelLayout } from "echarts/features";
import { CanvasRenderer } from "echarts/renderers";

echarts.use([
  HeatmapChart,
  LineChart,
  BarChart,
  BoxplotChart,
  ScatterChart,
  CustomChart,
  GridComponent,
  TooltipComponent,
  VisualMapPiecewiseComponent,
  MarkAreaComponent,
  AriaComponent,
  // moves the point clouds' portfolio names apart where they would overlap
  LabelLayout,
  CanvasRenderer,
]);

export { echarts };
