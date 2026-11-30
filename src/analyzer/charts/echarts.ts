// ECharts, loaded once and only when a chart is first drawn, so it doesn't delay the page.
export type ECharts = typeof import("echarts/core");

let loading: Promise<ECharts> | null = null;

export function loadEcharts(): Promise<ECharts> {
  loading ??= import("./setup").then((module) => module.echarts);
  return loading;
}
