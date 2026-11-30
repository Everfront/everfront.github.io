// ECharts options for the analyzer's charts, from API results. Colors follow the site's
// Solarized Dark palette: blue for gains, red for losses (validated as a pair against
// the #002b36 surface), gray for the neutral middle and for whatever isn't selected.
import type { EChartsOption } from "echarts";
import type { Backtest, Box, Crisis, Retirement } from "../api";
import { monthFromIndex, monthIndex, monthName, monthsFrom, pct } from "../format";

export const COLORS = {
  surface: "#002b36",
  grid: "#073642",
  axis: "#0e4654",
  muted: "#839496",
  text: "#93a1a1",
  strong: "#c5d0d0",
  blue: "#268bd2",
  red: "#dc322f",
  gray: "#586e75",
  band: "rgba(147, 161, 161, 0.10)", // crisis highlights
};

const FONT = "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";

const tooltip = {
  backgroundColor: "#073642",
  borderColor: "#0e4654",
  textStyle: { color: COLORS.strong, fontFamily: FONT, fontSize: 13 },
  extraCssText: "border-radius: 6px; box-shadow: none;",
};

function base(): EChartsOption {
  return {
    backgroundColor: "transparent",
    textStyle: { fontFamily: FONT, color: COLORS.muted },
    animation: false,
    aria: { enabled: true },
  };
}

const valueAxis = (format: (v: number) => string) => ({
  type: "value" as const,
  axisLabel: { color: COLORS.muted, formatter: format },
  splitLine: { lineStyle: { color: COLORS.grid } },
  axisLine: { show: false },
});

/** Month categories labelled by year; fewer years when the period is long. */
function monthAxis(months: string[]) {
  const years = months.length / 12;
  const step = years > 24 ? 4 : years > 12 ? 2 : 1;
  return {
    type: "category" as const,
    data: months,
    axisLine: { lineStyle: { color: COLORS.axis } },
    axisTick: { show: false },
    axisLabel: {
      color: COLORS.muted,
      interval: (_: number, value: string) => value.endsWith("-01") && Number(value.slice(0, 4)) % step === 0,
      formatter: (value: string) => value.slice(0, 4),
    },
  };
}

// Heatmap colours by band of real CAGR: red for losses, blue for gains, light near zero
// and darker towards the extremes. Fixed bands, so the same colour means the same return
// for every portfolio.
const HEATMAP_BANDS: [number | null, number | null, string][] = [
  [null, -0.1, "#7a1716"],
  [-0.1, -0.05, "#b82a27"],
  [-0.05, -0.025, "#e2675f"],
  [-0.025, 0, "#f3b2aa"],
  [0, 0.025, "#b5d8f3"],
  [0.025, 0.05, "#6bb2e8"],
  [0.05, 0.1, "#2582c6"],
  [0.1, null, "#13517f"],
];

const HEATMAP_ROW_PX = 7; // per start quarter

/** A band's bound as a short percentage without the sign's padding: -0.025 -> "−2.5". */
function bound(value: number): string {
  return pct(value, Number.isInteger(Math.round(value * 1000) / 10) ? 0 : 1).replace("%", "");
}

/** The heatmap's height: one row per start quarter, plus the axis and legend. */
export function heatmapHeight(heatmap: Backtest["heatmap"]): number {
  return heatmap.start_months.length * HEATMAP_ROW_PX + 110;
}

/** Real CAGR by holding period in years (x, left to right) and start quarter (y, the
 * earliest at the top). */
export function heatmapOption(heatmap: Backtest["heatmap"]): EChartsOption {
  const data: [number, number, number][] = [];
  heatmap.values.forEach((row, start) =>
    row.forEach((value, held) => {
      if (value != null) data.push([held, start, value]);
    }),
  );
  const starts = heatmap.start_months;
  const years = heatmap.holding_period_years;
  const step = starts.length > 96 ? 2 : 1; // label every year, or every other year
  return {
    ...base(),
    grid: { left: 48, right: 12, top: 76, bottom: 8 },
    tooltip: {
      ...tooltip,
      trigger: "item",
      formatter: (p: any) => {
        const [held, start, value] = p.data as [number, number, number];
        return `<b>${pct(value, 2)}</b> a year<br/><span style="color:${COLORS.muted}">${years[held]} year${
          years[held] === 1 ? "" : "s"
        } from ${monthName(starts[start])}</span>`;
      },
    },
    xAxis: {
      type: "category",
      position: "top",
      data: years.map(String),
      name: "Years held",
      nameLocation: "middle",
      nameGap: 24,
      nameTextStyle: { color: COLORS.muted },
      axisLine: { show: false },
      axisTick: { show: false },
      axisLabel: { color: COLORS.muted, interval: (i: number) => (i + 1) % 5 === 0 || i === 0 },
      splitArea: { show: false },
    },
    yAxis: {
      type: "category",
      inverse: true,
      data: starts,
      axisLine: { show: false },
      axisTick: { show: false },
      axisLabel: {
        color: COLORS.muted,
        interval: (_: number, value: string) => value.endsWith("-01") && Number(value.slice(0, 4)) % step === 0,
        formatter: (value: string) => value.slice(0, 4),
      },
    },
    visualMap: {
      type: "piecewise",
      pieces: HEATMAP_BANDS.map(([lo, hi, color]) => ({
        ...(lo == null ? {} : { gte: lo }),
        ...(hi == null ? {} : { lt: hi }),
        color,
        label: lo == null ? `< ${bound(hi!)}%` : hi == null ? `≥ ${bound(lo)}%` : `${bound(lo)} to ${bound(hi)}%`,
      })),
      orient: "horizontal",
      left: "center",
      top: 0,
      itemWidth: 14,
      itemHeight: 10,
      itemGap: 8,
      textStyle: { color: COLORS.muted, fontSize: 11 },
    },
    series: [
      {
        type: "heatmap",
        data,
        itemStyle: { borderColor: COLORS.surface, borderWidth: 1 },
        emphasis: { itemStyle: { borderColor: COLORS.strong, borderWidth: 1 } },
      },
    ],
  };
}

/** The crises that overlap `months`, clipped to them. */
export function crisesWithin(crises: Crisis[], first: string, last: string) {
  const lo = monthIndex(first);
  const hi = monthIndex(last);
  return crises
    .map((c) => ({ ...c, from: Math.max(lo, monthIndex(c.start)), to: Math.min(hi, c.end ? monthIndex(c.end) : hi) }))
    .filter((c) => c.from <= c.to);
}

/** How far below its peak the portfolio was each month, with the crises shaded. */
export function drawdownOption(drawdowns: Backtest["drawdowns"], crises: Crisis[]): EChartsOption {
  const months = monthsFrom(drawdowns.start, drawdowns.values.length);
  const first = monthIndex(months[0]);
  const shown = crisesWithin(crises, months[0], months[months.length - 1]);
  const during = (month: string) => {
    const index = monthIndex(month);
    return shown.filter((c) => c.from <= index && index <= c.to).map((c) => c.name);
  };
  return {
    ...base(),
    grid: { left: 52, right: 12, top: 12, bottom: 28 },
    tooltip: {
      ...tooltip,
      trigger: "axis",
      axisPointer: { type: "line", lineStyle: { color: COLORS.muted, width: 1 } },
      formatter: (params: any) => {
        const p = Array.isArray(params) ? params[0] : params;
        const names = during(p.name);
        const value = p.value as number;
        return (
          `<b>${value === 0 ? "At a peak" : `${pct(value, 1)} below the peak`}</b><br/>` +
          `<span style="color:${COLORS.muted}">${monthName(p.name)}</span>` +
          names.map((n) => `<br/><span style="color:${COLORS.muted}">During: ${n}</span>`).join("")
        );
      },
    },
    xAxis: { ...monthAxis(months), boundaryGap: false },
    yAxis: { ...valueAxis((v) => pct(v, 0)), max: 0 },
    series: [
      {
        type: "line",
        data: drawdowns.values,
        showSymbol: false,
        lineStyle: { color: COLORS.red, width: 2, join: "round", cap: "round" },
        itemStyle: { color: COLORS.red },
        areaStyle: { color: COLORS.red, opacity: 0.14 },
        markArea: {
          silent: true,
          itemStyle: { color: COLORS.band },
          data: shown.map((c) => [{ xAxis: c.from - first }, { xAxis: c.to - first }]) as any,
        },
      },
    ],
  };
}

/** Real CAGR of every `years`-year window, by the month it ends. */
export function rollingOption(rolling: Backtest["rolling"][number]): EChartsOption {
  const ends = monthsFrom(rolling.first_end, rolling.values.length);
  const years = rolling.years;
  return {
    ...base(),
    grid: { left: 52, right: 12, top: 12, bottom: 28 },
    tooltip: {
      ...tooltip,
      trigger: "axis",
      axisPointer: { type: "line", lineStyle: { color: COLORS.muted, width: 1 } },
      formatter: (params: any) => {
        const p = Array.isArray(params) ? params[0] : params;
        const from = monthName(monthFromIndex(monthIndex(p.name) - 12 * years));
        return `<b>${pct(p.value, 2)}</b> a year<br/><span style="color:${COLORS.muted}">${years} year${
          years === 1 ? "" : "s"
        } from ${from} to ${monthName(p.name)}</span>`;
      },
    },
    xAxis: monthAxis(ends),
    yAxis: valueAxis((v) => pct(v, 0)),
    series: [
      {
        type: "bar",
        barCategoryGap: "15%",
        data: rolling.values.map((value) => ({
          value,
          itemStyle: { color: value >= 0 ? COLORS.blue : COLORS.red },
        })),
      },
    ],
  };
}

/**
 * Horizontal box plots, one row per box: the box spans the 25th to 75th percentile with
 * the median inside, whiskers the 5th to 95th, dots the worst and best. The worst,
 * median and best are labelled on the chart; the tooltip has every percentile.
 */
function boxesOption(
  boxes: Box[],
  names: string[],
  title: (i: number) => string,
  range?: { min: number; max: number; interval: number },
): EChartsOption {
  // the median's label clears the box (up to 36px tall); the worst and best dots' labels
  // sit outside them, so they never collide however narrow the box
  type Side = "top" | "left" | "right";
  const label = (position: Side, text: (v: number) => string) => ({
    show: true,
    position,
    distance: position === "top" ? 22 : 8,
    color: COLORS.text,
    fontSize: 11,
    formatter: (p: any) => text(p.value[0]),
  });
  const marks = (pick: (b: Box) => number, position: Side, text: (v: number) => string, size: number) => ({
    type: "scatter" as const,
    symbolSize: size,
    itemStyle: { color: COLORS.blue, borderColor: COLORS.surface, borderWidth: 2 },
    label: label(position, text),
    data: boxes.map((b, i) => [pick(b), i]),
    tooltip: { show: false },
    z: 3,
  });
  return {
    ...base(),
    grid: { left: names.length > 1 ? 330 : 90, right: 90, top: 36, bottom: 28 },
    tooltip: boxTooltip(boxes, title),
    xAxis: { ...valueAxis((v) => pct(v, 0)), ...(range ?? { scale: true }) },
    yAxis: {
      type: "category",
      data: names,
      inverse: true,
      axisLine: { show: false },
      axisTick: { show: false },
      // names well clear of the worst dot's label, which can reach left of the axis
      axisLabel: { color: COLORS.text, show: names.length > 1, margin: 90 },
    },
    series: [
      {
        type: "boxplot",
        boxWidth: [16, 36],
        itemStyle: { color: `${COLORS.blue}33`, borderColor: COLORS.blue, borderWidth: 1.5 },
        data: boxes.map((b) => [b.p5, b.p25, b.p50, b.p75, b.p95]),
      },
      marks((b) => b.min, "left", (v) => `Worst ${pct(v, 1)}`, 8),
      marks((b) => b.max, "right", (v) => `Best ${pct(v, 1)}`, 8),
      { ...marks((b) => b.p50, "top", (v) => `Median ${pct(v, 1)}`, 0), z: 4 },
    ],
  };
}

function boxTooltip(boxes: Box[], title: (i: number) => string) {
  return {
    ...tooltip,
    trigger: "item" as const,
    formatter: (p: any) => {
      const b = boxes[p.dataIndex];
      const row = (label: string, value: number) =>
        `<tr><td style="padding:0 12px 0 0;color:${COLORS.muted}">${label}</td><td style="text-align:right"><b>${pct(value, 2)}</b></td></tr>`;
      return (
        `<div style="margin-bottom:4px">${title(p.dataIndex)}</div><table>` +
        row("Best", b.max) +
        row("95th percentile", b.p95) +
        row("75th percentile", b.p75) +
        row("Median", b.p50) +
        row("25th percentile", b.p25) +
        row("5th percentile", b.p5) +
        row("Worst", b.min) +
        `</table>`
      );
    },
  };
}

/** The spread of real CAGRs over every window of the selected length, on a scale that
 * stays the same for every length (from the worst to the best window of any length,
 * rounded out to whole ticks of 10%, or 20% for wide spreads), so moving the slider
 * shows the spread narrowing. */
export function spreadOption(rolling: Backtest["rolling"], selectedYears: number): EChartsOption {
  const selected = rolling.find((r) => r.years === selectedYears) ?? rolling[rolling.length - 1];
  const worst = Math.min(...rolling.map((r) => r.box.min));
  const best = Math.max(...rolling.map((r) => r.box.max));
  const interval = best - worst > 0.6 ? 0.2 : 0.1;
  const range = {
    min: Math.floor(worst / interval) * interval,
    max: Math.ceil(best / interval) * interval,
    interval,
  };
  return boxesOption(
    [selected.box],
    [`${selected.years} years`],
    () => `${selected.years}-year windows (${selected.box.count})`,
    range,
  );
}

export const WITHDRAWAL_LABELS = ["Safe withdrawal rate", "Perpetual withdrawal rate"];

/** The spread of safe and perpetual withdrawal rates across simulated retirements. */
export function withdrawalOption(retirement: Retirement): EChartsOption {
  return boxesOption([retirement.safe_box, retirement.perpetual_box], WITHDRAWAL_LABELS, (i) =>
    `${WITHDRAWAL_LABELS[i]} (${retirement.simulations.toLocaleString("en-IN")} retirements)`,
  );
}
