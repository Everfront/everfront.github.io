// ECharts options for the analyzer's charts, from API results. Colors follow the site's
// Solarized palette, Dark or Light (setChartTheme): blue for gains, red for losses
// (validated as a pair against both surfaces), gray for the neutral middle and for
// whatever isn't selected. The marks' blue and red are the same in both themes.
import type { EChartsOption } from "echarts";
import type { Backtest, Box, Cloud, Crisis, Retirement, UniversePoint } from "../api";
import { grouped, monthFromIndex, monthIndex, monthName, monthsFrom, pct } from "../format";

export type Theme = "light" | "dark";

const MARKS = {
  blue: "#268bd2",
  red: "#dc322f",
};

// Colours for comparing up to three portfolios, by the portfolio's slot (A, B, C), so that a
// portfolio keeps its colour when another is removed, in every chart (drawdowns, rolling
// returns, withdrawal rates, and its diamond and assets on the universe's charts). Slot A's
// is the single portfolio's blue; B's orange is its complement and C's magenta sits apart
// from both. Validated on each surface (validate_palette.js --pairs all: colour-blind
// ΔE >= 13.6, normal-vision ΔE >= 19.7, contrast >= 3:1); the orange is a step darker on the
// light surface for contrast.
const COMPARE = {
  dark: { series: ["#268bd2", "#e07b00", "#d33682"] },
  light: { series: ["#268bd2", "#d47200", "#d33682"] },
};

/** A portfolio being compared: its slot (0-2, which picks its colours) and name. */
export interface Compared {
  slot: number;
  name: string;
}

// the same roles as the page's CSS variables in global.css
const PALETTES = {
  dark: {
    ...MARKS,
    surface: "#002b36",
    grid: "#073642",
    axis: "#0e4654",
    muted: "#839496",
    text: "#93a1a1",
    strong: "#c5d0d0",
    gray: "#586e75",
    band: "rgba(147, 161, 161, 0.10)", // crisis highlights
    cloud: "147, 161, 161", // the universe's density maps, as rgb() components
    tooltip: "#073642",
    ...COMPARE.dark,
  },
  light: {
    ...MARKS,
    surface: "#fdf6e3",
    grid: "#eee8d5",
    axis: "#d6cfb9",
    muted: "#586e75",
    text: "#4c6068",
    strong: "#073642",
    gray: "#93a1a1",
    band: "rgba(88, 110, 117, 0.07)",
    cloud: "88, 110, 117",
    tooltip: "#eee8d5",
    ...COMPARE.light,
  },
};

/** The current theme's colours; options built after setChartTheme use the new ones. */
export const COLORS = { ...PALETTES.dark };

export function setChartTheme(theme: Theme) {
  Object.assign(COLORS, PALETTES[theme]);
  Object.assign(tooltip, tooltipStyle());
}

/** Text for a tooltip's HTML: portfolio names are the visitor's (and a shared link's). */
export function esc(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

const FONT = "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";

function tooltipStyle() {
  return {
    backgroundColor: COLORS.tooltip,
    borderColor: COLORS.axis,
    textStyle: { color: COLORS.strong, fontFamily: FONT, fontSize: 13 },
    extraCssText: "border-radius: 6px; box-shadow: none;",
    confine: true, // kept inside the chart, so never off a phone's screen
  };
}

const tooltip = tooltipStyle();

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

/** Month categories labelled by year; fewer years when the period is long, or when the
 * plot (`plotWidth` pixels, if known) is too narrow for them to sit apart. */
const YEAR_LABEL_PX = 48; // a year's label and the space it needs around it
function monthAxis(months: string[], plotWidth = Infinity) {
  const years = months.length / 12;
  const least = years > 24 ? 4 : years > 12 ? 2 : 1;
  const fit = Math.max(1, Math.floor(plotWidth / YEAR_LABEL_PX));
  // the labels a step gives: the Januaries of years it divides
  const januaries = months.filter((m) => m.endsWith("-01")).map((m) => Number(m.slice(0, 4)));
  const count = (s: number) => januaries.filter((y) => y % s === 0).length;
  const step = [1, 2, 4, 5, 10, 20, 50].find((s) => s >= least && count(s) <= fit) ?? 50;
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

// Heatmap colours by band of CAGR: red for losses, blue for gains, light near zero and
// darker towards the extremes. Bands are 1 point wide; the darkest colour on each side is
// for ±12% and beyond for real returns, and ±20% and beyond for nominal ones (not adjusted
// for inflation, so they run higher). Fixed bands, so the same colour means the same
// return for every portfolio. Each side's colours are spaced evenly in OKLab along the path
// through these anchors, from lightest (OKLab lightness 0.92 red, 0.93 blue, near zero) to
// darkest, in even lightness steps.
const HEATMAP_ANCHORS = {
  loss: ["#fddad5", "#f59e95", "#e35f56", "#b4322d", "#7a1716"],
  gain: ["#d4ebfe", "#92c5ed", "#4e9edb", "#2276b5", "#13517f"],
};
const HEATMAP_BAND_WIDTH = 0.01;
const HEATMAP_DARKEST = { real: 0.12, nominal: 0.2 }; // the darkest band starts here

type Lab = [number, number, number];

function toOklab(hex: string): Lab {
  const lin = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const [r, g, b] = lin;
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function fromOklab([L, A, B]: Lab): string {
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  const rgb = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  return (
    "#" +
    rgb
      .map((c) => {
        const v = c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055;
        return Math.round(Math.min(1, Math.max(0, v)) * 255)
          .toString(16)
          .padStart(2, "0");
      })
      .join("")
  );
}

/** `count` colours from the first anchor to the last, evenly spaced along their path. */
function ramp(anchors: string[], count: number): string[] {
  const labs = anchors.map(toOklab);
  return Array.from({ length: count }, (_, i) => {
    const t = (count === 1 ? 0 : i / (count - 1)) * (labs.length - 1);
    const k = Math.min(Math.floor(t), labs.length - 2);
    const f = t - k;
    return fromOklab(labs[k].map((v, j) => v + (labs[k + 1][j] - v) * f) as Lab);
  });
}

/** [lower bound, upper bound, colour] of each band, from the lowest; null: unbounded. */
function heatmapBands(real: boolean): [number | null, number | null, string][] {
  const darkest = real ? HEATMAP_DARKEST.real : HEATMAP_DARKEST.nominal;
  const side = Math.round(darkest / HEATMAP_BAND_WIDTH) + 1; // bands on each side of zero
  const colors = [...ramp(HEATMAP_ANCHORS.loss, side).reverse(), ...ramp(HEATMAP_ANCHORS.gain, side)];
  // bounds at whole multiples of the width, rounded so that labels and comparisons are exact
  const at = (k: number) => Math.round(k * HEATMAP_BAND_WIDTH * 1000) / 1000;
  const last = colors.length - 1;
  return colors.map((color, i) => [i === 0 ? null : at(i - side), i === last ? null : at(i - side + 1), color]);
}

const HEATMAP_ROW_PX = 7; // per start quarter

/** A band's bound as a short percentage without the sign's padding: -0.025 -> "−2.5". */
function bound(value: number): string {
  return pct(value, Number.isInteger(Math.round(value * 1000) / 10) ? 0 : 1).replace("%", "");
}

/** The heatmap's height: one row per start quarter, plus the axis. */
export function heatmapHeight(heatmap: Backtest["heatmap"]): number {
  return heatmap.start_months.length * HEATMAP_ROW_PX + 76;
}

/** The heatmap's colour key, drawn in HTML above the chart: one swatch per band (with
 * its range as a tooltip), and labels at the bounds every 3 points (real) or 5 (nominal). */
export function heatmapLegend(real: boolean) {
  const bands = heatmapBands(real);
  const every = real ? 0.03 : 0.05;
  const isTick = (v: number) => Math.abs(Math.round(v / every) * every - v) < 1e-9;
  return {
    bands: bands.map(([lo, hi, color]) => ({
      color,
      label: lo == null ? `< ${bound(hi!)}%` : hi == null ? `≥ ${bound(lo)}%` : `${bound(lo)} to ${bound(hi)}%`,
    })),
    // label at the left edge of band i (i = 1 .. bands - 1), as a fraction of the key's width
    ticks: bands
      .map(([lo], i) => ({ lo, at: i / bands.length }))
      .filter((t): t is { lo: number; at: number } => t.lo != null && isTick(t.lo))
      .map(({ lo, at }) => ({ at, label: `${lo > 0 ? "+" : ""}${bound(lo)}%` })),
  };
}

/** "5 years 3 months" */
export function heldFor(months: number): string {
  const years = Math.floor(months / 12);
  const rest = months % 12;
  const part = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"}`;
  return rest === 0 ? part(years, "year") : `${part(years, "year")} ${part(rest, "month")}`;
}

/** The heatmap's height for `rows` start quarters, plus the axis. */
export function heatmapRowsHeight(rows: number): number {
  return rows * HEATMAP_ROW_PX + 76;
}

/** A heatmap's options: `data` holds [holding period index, start index, CAGR] cells. */
function heatmapBase(
  starts: string[],
  held: number[],
  data: number[][],
  real: boolean,
  formatter: (cell: number[]) => string,
): EChartsOption {
  const step = starts.length > 96 ? 2 : 1; // label every year, or every other year
  return {
    ...base(),
    grid: HEATMAP_GRID,
    tooltip: { ...tooltip, trigger: "item", formatter: (p: any) => formatter(p.data as number[]) },
    xAxis: {
        type: "category",
        position: "top",
        data: held.map(String),
        name: "Years held",
        nameLocation: "middle",
        nameGap: 24,
        nameTextStyle: { color: COLORS.muted },
        axisLine: { show: false },
        axisTick: { show: false },
        // whole years only: 1, 5, 10, 15
        axisLabel: {
          color: COLORS.muted,
          interval: (i: number) => held[i] === 12 || held[i] % 60 === 0,
          formatter: (value: string) => String(Number(value) / 12),
        },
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
      dimension: 2,
      seriesIndex: 0,
      pieces: heatmapBands(real).map(([lo, hi, color]) => ({
        ...(lo == null ? {} : { gte: lo }),
        ...(hi == null ? {} : { lt: hi }),
        color,
      })),
      show: false, // see heatmapLegend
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

/** CAGR (real or nominal) by holding period, a quarter apart (x, left to right), and
 * start quarter (y, the earliest at the top). */
export function heatmapOption(heatmap: Backtest["heatmap"], real = true): EChartsOption {
  const data: number[][] = [];
  heatmap.values.forEach((row, start) =>
    row.forEach((value, held) => {
      if (value != null) data.push([held, start, value]);
    }),
  );
  const starts = heatmap.start_months;
  const held = heatmap.holding_period_months;
  return heatmapBase(starts, held, data, real, ([column, start, value]) =>
    `<b>${pct(value, 1)}</b> a year<br/><span style="color:${COLORS.muted}">${heldFor(held[column])} from ${monthName(
      starts[start],
    )}</span>`,
  );
}

/** Several portfolios' heatmaps on one grid: the start quarters all of them have (from the
 * latest first start) and the holding periods all of them have. `values[k][start][held]`. */
export interface HeatmapGrid {
  starts: string[];
  held: number[];
  values: (number | null)[][][];
}

export function commonHeatmap(heatmaps: Backtest["heatmap"][]): HeatmapGrid {
  const first = heatmaps.map((h) => h.start_months[0]).sort()[heatmaps.length - 1];
  const starts = heatmaps[0].start_months.filter((m) => m >= first && heatmaps.every((h) => h.start_months.includes(m)));
  const held = heatmaps[0].holding_period_months.filter((p) => heatmaps.every((h) => h.holding_period_months.includes(p)));
  const values = heatmaps.map((h) =>
    starts.map((m) => {
      const row = h.values[h.start_months.indexOf(m)];
      return held.map((p) => row[h.holding_period_months.indexOf(p)] ?? null);
    }),
  );
  return { starts, held, values };
}

/** The heatmap's plot area within its chart, in pixels (for what is drawn over it). */
export const HEATMAP_GRID = { left: 48, right: 12, top: 44, bottom: 8 };

/**
 * One portfolio's heatmap on the grid it shares with the others (portfolio `shown` of
 * `portfolios`). The comparison stacks one per portfolio and shows a range of columns of
 * each, so moving the boundaries between them never redraws a cell. A cell's tooltip gives
 * every portfolio's CAGR, the shown one's in bold.
 */
export function heatmapLayerOption(grid: HeatmapGrid, shown: number, real: boolean): EChartsOption {
  const data: number[][] = [];
  grid.values[shown].forEach((row, start) =>
    row.forEach((value, column) => {
      if (value != null) data.push([column, start, value]);
    }),
  );
  const option = heatmapBase(grid.starts, grid.held, data, real, () => "");
  // A picture only: HeatmapCompare draws over the stack of layers and handles the pointer
  // itself (one selected cell and one tooltip for all of them), as each chart's own would
  // keep its own selection and be clipped with its layer.
  const picture = {
    ...option,
    tooltip: { show: false },
    series: (option.series as any[]).map((series) => ({ ...series, silent: true })),
  };
  // Only the bottom layer (the first portfolio's, unclipped) draws the axes: drawn again by a
  // layer above, the same text would look brighter there, its anti-aliased edges doubled.
  if (shown === 0) return picture;
  return {
    ...picture,
    xAxis: { ...(option.xAxis as object), name: "", axisLabel: { show: false } },
    yAxis: { ...(option.yAxis as object), axisLabel: { show: false } },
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
export function drawdownOption(drawdowns: Backtest["drawdowns"], crises: Crisis[], width = Infinity): EChartsOption {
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
    xAxis: { ...monthAxis(months, width - 52 - 12), boundaryGap: false },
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

/** Months from the earliest of `starts` to the latest of `ends`. */
function spanMonths(starts: string[], ends: string[]): string[] {
  const first = Math.min(...starts.map(monthIndex));
  const last = Math.max(...ends.map(monthIndex));
  return monthsFrom(monthFromIndex(first), last - first + 1);
}

/** `values` from `start`, placed on `months` (null where it has none). */
function aligned(months: string[], start: string, values: number[]): (number | null)[] {
  const offset = monthIndex(start) - monthIndex(months[0]);
  return months.map((_, i) => (i >= offset && i - offset < values.length ? values[i - offset] : null));
}

/** Several portfolios' drawdowns: one line each, in its colour, with the crises shaded. */
export function drawdownCompareOption(
  portfolios: (Compared & { drawdowns: Backtest["drawdowns"] })[],
  crises: Crisis[],
  width = Infinity,
): EChartsOption {
  const ends = portfolios.map((p) => monthFromIndex(monthIndex(p.drawdowns.start) + p.drawdowns.values.length - 1));
  const months = spanMonths(portfolios.map((p) => p.drawdowns.start), ends);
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
        const list = (Array.isArray(params) ? params : [params]).filter((p: any) => p.value != null);
        if (!list.length) return "";
        const month = list[0].name;
        return (
          `<span style="color:${COLORS.muted}">${monthName(month)}</span>` +
          list.map((p: any) => `<br/>${esc(p.seriesName)}: <b>${p.value === 0 ? "at a peak" : pct(p.value, 1)}</b>`).join("") +
          during(month).map((n) => `<br/><span style="color:${COLORS.muted}">During: ${n}</span>`).join("")
        );
      },
    },
    xAxis: { ...monthAxis(months, width - 52 - 12), boundaryGap: false },
    yAxis: { ...valueAxis((v) => pct(v, 0)), max: 0 },
    series: portfolios.map((p, i) => ({
      type: "line" as const,
      name: p.name,
      data: aligned(months, p.drawdowns.start, p.drawdowns.values),
      showSymbol: false,
      connectNulls: false,
      lineStyle: { color: COLORS.series[p.slot], width: 2, join: "round" as const, cap: "round" as const },
      itemStyle: { color: COLORS.series[p.slot] },
      z: 3 - i,
      ...(i === 0
        ? {
            markArea: {
              silent: true,
              itemStyle: { color: COLORS.band },
              data: shown.map((c) => [{ xAxis: c.from - first }, { xAxis: c.to - first }]) as any,
            },
          }
        : {}),
    })),
  };
}

/**
 * The CAGR of every `years`-year window: on the left, a box plot of their spread; on the
 * right, a bar for each window by the month it ends. Both share one y scale (including
 * 0, which the bars start from), so a bar can be read against the box. For windows of
 * `fixedFrom` years or more the scale covers all of those windows' returns, so it stays
 * put as the slider moves among them; shorter windows' returns vary much more, so their
 * scale fits each.
 */
export function rollingOption(
  all: Backtest["rolling"],
  rolling: Backtest["rolling"][number],
  fixedFrom: number,
  width: number,
): EChartsOption {
  const ends = monthsFrom(rolling.first_end, rolling.values.length);
  const years = rolling.years;
  const box = rolling.box;
  const scaled = years >= fixedFrom ? all.filter((r) => r.years >= fixedFrom) : [rolling];
  const low = Math.min(...scaled.map((r) => r.box.min));
  const high = Math.max(...scaled.map((r) => r.box.max));
  // room above the best and below the worst for their labels
  const pad = 0.08 * (high - low);
  const range = niceRange(Math.min(0, low - pad), Math.max(0, high + pad));
  const boxWidth = 150; // the box (48px) with its labels either side
  const gap = 12;
  const title = `${years}-year windows (${box.count})`;
  const yAxis = (index: number) => ({
    ...valueAxis((v) => pct(v, 0)),
    ...range,
    gridIndex: index,
    axisLabel: { color: COLORS.muted, formatter: (v: number) => pct(v, 0), show: index === 0 },
  });
  const option: EChartsOption = {
    ...base(),
    grid: [
      { left: 52, width: boxWidth, top: 28, bottom: 28 },
      { left: 52 + boxWidth + gap, right: 12, top: 28, bottom: 28 },
    ],
    tooltip: {
      ...tooltip,
      trigger: "axis",
      formatter: (params: any) => {
        const list = Array.isArray(params) ? params : [params];
        if (list.some((p) => p.seriesType === "boxplot")) return boxTable(box, title);
        const p = list.find((q) => q.seriesType === "bar") ?? list[0];
        const from = monthName(monthFromIndex(monthIndex(p.name) - 12 * years));
        return `<b>${pct(p.value, 1)}</b> a year<br/><span style="color:${COLORS.muted}">${years} year${
          years === 1 ? "" : "s"
        } from ${from} to ${monthName(p.name)}</span>`;
      },
    },
    xAxis: [
      {
        type: "category",
        gridIndex: 0,
        data: [title],
        axisLine: { lineStyle: { color: COLORS.axis } },
        axisTick: { show: false },
        axisLabel: { show: false },
        axisPointer: { type: "none" },
      },
      {
        ...monthAxis(ends, width - (width <= 560 ? 44 + 72 + gap + 8 : 52 + boxWidth + gap + 12)),
        gridIndex: 1,
        axisPointer: { type: "line", lineStyle: { color: COLORS.muted, width: 1 } },
      },
    ],
    yAxis: [yAxis(0), yAxis(1)],
    series: [
      ...boxSeries([box], 0),
      {
        type: "bar",
        xAxisIndex: 1,
        yAxisIndex: 1,
        barCategoryGap: "15%",
        data: rolling.values.map((value) => ({
          value,
          itemStyle: { color: value >= 0 ? COLORS.blue : COLORS.red },
        })),
      },
    ],
  };
  // on a phone, a narrower box with only the median labelled (left of it; the tooltip
  // has the whisker ends)
  const narrow = 72;
  return {
    baseOption: option,
    media: [
      {
        query: { maxWidth: 560 },
        option: {
          grid: [
            { left: 44, width: narrow },
            { left: 44 + narrow + gap, right: 8 },
          ],
          // in boxSeries' order: box, worst, best, median, 95th, 5th
          series: [
            { boxWidth: [12, 28] },
            {},
            {},
            { label: { position: "left", distance: 18 } },
            { label: { show: false } },
            { label: { show: false } },
          ] as any,
        },
      },
    ],
  };
}

/**
 * A box plot's series on the given grid: the box (25th to 75th percentile, median
 * inside, whiskers 5th to 95th), dots for the worst and best, and labels for the worst,
 * best, median and whisker ends. Series order: box, worst, best, median, 95th, 5th.
 */
function boxSeries(
  boxes: Box[],
  gridIndex: number,
  colors: string[] = boxes.map(() => COLORS.blue),
  labels: "all" | "median" | "p5" | "none" = "all",
): any[] {
  // the median's value sits right of the box (up to 48px wide) and the whisker ends'
  // values left of it, so they never collide however short the box; the worst and best
  // dots' labels sit below and above them
  type Side = "top" | "bottom" | "left" | "right";
  const label = (position: Side) => ({
    show: true,
    position,
    distance: position === "right" || position === "left" ? 30 : 6,
    color: COLORS.text,
    fontSize: 11,
    formatter: (p: any) => pct(p.value[1], 1),
  });
  const marks = (pick: (b: Box) => number, position: Side, size: number, shown = labels === "all") => ({
    type: "scatter" as const,
    symbolSize: size,
    itemStyle: { borderColor: COLORS.surface, borderWidth: 2 },
    label: { ...label(position), show: shown },
    data: boxes.map((b, i) => ({ value: [i, pick(b)], itemStyle: { color: colors[i] } })),
    xAxisIndex: gridIndex,
    yAxisIndex: gridIndex,
    tooltip: { show: false },
    z: 3,
  });
  return [
    {
      type: "boxplot",
      xAxisIndex: gridIndex,
      yAxisIndex: gridIndex,
      boxWidth: [16, 48],
      itemStyle: { borderWidth: 1.5 },
      data: boxes.map((b, i) => ({
        value: [b.p5, b.p25, b.p50, b.p75, b.p95],
        itemStyle: { color: `${colors[i]}33`, borderColor: colors[i] },
      })),
    },
    marks((b) => b.min, "bottom", 8),
    marks((b) => b.max, "top", 8),
    { ...marks((b) => b.p50, "right", 0, labels === "all" || labels === "median"), z: 4 },
    { ...marks((b) => b.p95, "left", 0), z: 4 },
    { ...marks((b) => b.p5, "left", 0, labels === "all" || labels === "p5"), z: 4 },
  ];
}

/**
 * Vertical box plots, one column per box: the box spans the 25th to 75th percentile with
 * the median inside, whiskers the 5th to 95th, dots the worst and best. The scale fits
 * the data shown. The values of the worst, 5th percentile, median, 95th percentile and
 * best are labelled on the chart; the tooltip names every percentile.
 */
function boxesOption(boxes: Box[], names: string[], title: (i: number) => string): EChartsOption {
  const bottom = names.length > 1 ? 58 : 28;
  const option: EChartsOption = {
    ...base(),
    // room above the best and below the worst for their labels, and for the names
    grid: { left: 52, right: 12, top: 28, bottom },
    tooltip: boxTooltip(boxes, title),
    xAxis: {
      type: "category",
      data: names,
      axisLine: { lineStyle: { color: COLORS.axis } },
      axisTick: { show: false },
      // below the worst dot's label, which can reach under the axis
      // every name, even where ECharts would hide one for overlapping its neighbour
      axisLabel: { color: COLORS.strong, fontSize: 15, show: names.length > 1, margin: 28, interval: 0 },
    },
    yAxis: { ...valueAxis((v) => pct(v, 1)), scale: true },
    series: boxSeries(boxes, 0),
  };
  // on a phone, a name is wider than its share of the chart: break it after the first word
  return {
    baseOption: option,
    media: [
      {
        query: { maxWidth: 560 },
        option: {
          grid: { bottom: bottom + 18 },
          xAxis: { axisLabel: { fontSize: 14, lineHeight: 18, formatter: (name: string) => name.replace(" ", "\n") } },
        },
      },
    ],
  };
}

/** A box's percentiles as a tooltip table, under a title. */
function boxTable(b: Box, title: string): string {
  const row = (label: string, value: number) =>
    `<tr><td style="padding:0 12px 0 0;color:${COLORS.muted}">${label}</td><td style="text-align:right"><b>${pct(value, 1)}</b></td></tr>`;
  return (
    `<div style="margin-bottom:4px">${title}</div><table>` +
    row("Best", b.max) +
    row("95th percentile", b.p95) +
    row("75th percentile", b.p75) +
    row("Median", b.p50) +
    row("25th percentile", b.p25) +
    row("5th percentile", b.p5) +
    row("Worst", b.min) +
    `</table>`
  );
}

function boxTooltip(boxes: Box[], title: (i: number) => string) {
  return {
    ...tooltip,
    trigger: "item" as const,
    formatter: (p: any) => boxTable(boxes[p.dataIndex], title(p.dataIndex)),
  };
}

export const WITHDRAWAL_LABELS = ["Safe withdrawal rate", "Perpetual withdrawal rate"];

/** The spread of safe and perpetual withdrawal rates across simulated retirements. */
export function withdrawalOption(retirement: Retirement): EChartsOption {
  return boxesOption([retirement.safe_box, retirement.perpetual_box], WITHDRAWAL_LABELS, (i) =>
    `${WITHDRAWAL_LABELS[i]} (${retirement.simulations.toLocaleString("en-IN")} retirements)`,
  );
}

/** A y range for box plots and their dots, padded for the labels above and below. */
function boxRange(boxes: Box[], withZero: boolean) {
  const low = Math.min(...boxes.map((b) => b.min));
  const high = Math.max(...boxes.map((b) => b.max));
  const pad = 0.08 * (high - low || 0.01);
  return withZero ? niceRange(Math.min(0, low - pad), Math.max(0, high + pad)) : niceRange(low - pad, high + pad);
}

/**
 * Several portfolios' `years`-year rolling CAGRs: on the left a box plot each, on the right
 * their bars side by side by the month the window ends, in the portfolios' colours. The y scale
 * is shared, and fixed for windows of `fixedFrom` years or more (see rollingOption).
 * Portfolios with too little history for `years`-year windows are left out.
 */
export function rollingCompareOption(
  portfolios: (Compared & { all: Backtest["rolling"] })[],
  years: number,
  fixedFrom: number,
  width: number,
): EChartsOption {
  const withWindow = portfolios
    .map((p) => ({ ...p, rolling: p.all.find((r) => r.years === years) }))
    .filter((p): p is typeof p & { rolling: Backtest["rolling"][number] } => p.rolling != null);
  const scaled =
    years >= fixedFrom
      ? withWindow.flatMap((p) => p.all.filter((r) => r.years >= fixedFrom).map((r) => r.box))
      : withWindow.map((p) => p.rolling.box);
  const range = boxRange(scaled, true);
  const ends = withWindow.map((p) => monthFromIndex(monthIndex(p.rolling.first_end) + p.rolling.values.length - 1));
  const months = spanMonths(
    withWindow.map((p) => p.rolling.first_end),
    ends,
  );
  // a box every 60 pixels; on a phone, every 40, leaving room for the bars
  const boxWidth = width <= 560 ? 24 + 30 * withWindow.length : 40 + 60 * withWindow.length;
  const gap = 12;
  const boxes = withWindow.map((p) => p.rolling.box);
  const colors = withWindow.map((p) => COLORS.series[p.slot]);
  const yAxis = (index: number) => ({
    ...valueAxis((v) => pct(v, 0)),
    ...range,
    gridIndex: index,
    axisLabel: { color: COLORS.muted, formatter: (v: number) => pct(v, 0), show: index === 0 },
  });
  const boxTooltip = {
    ...tooltip,
    trigger: "item" as const,
    formatter: (p: any) =>
      boxTable(boxes[p.dataIndex], `${esc(withWindow[p.dataIndex].name)}: ${years}-year windows (${boxes[p.dataIndex].count})`),
  };
  return {
    ...base(),
    grid: [
      { left: 52, width: boxWidth, top: 28, bottom: 28 },
      { left: 52 + boxWidth + gap, right: 12, top: 28, bottom: 28 },
    ],
    tooltip: {
      ...tooltip,
      trigger: "axis",
      formatter: (params: any) => {
        const list = (Array.isArray(params) ? params : [params]).filter((p: any) => p.seriesType === "bar" && p.value != null);
        if (!list.length) return "";
        const end = list[0].name as string;
        const from = monthName(monthFromIndex(monthIndex(end) - 12 * years));
        return (
          `<span style="color:${COLORS.muted}">${years} year${years === 1 ? "" : "s"} from ${from} to ${monthName(end)}</span>` +
          list.map((p: any) => `<br/>${esc(p.seriesName)}: <b>${pct(p.value, 1)}</b> a year`).join("")
        );
      },
    },
    xAxis: [
      {
        type: "category",
        gridIndex: 0,
        data: withWindow.map((p) => p.name),
        axisLine: { lineStyle: { color: COLORS.axis } },
        axisTick: { show: false },
        axisLabel: { show: false },
        axisPointer: { type: "none" },
      },
      {
        ...monthAxis(months, width - 52 - boxWidth - gap - 12),
        gridIndex: 1,
        axisPointer: { type: "line", lineStyle: { color: COLORS.muted, width: 1 } },
      },
    ],
    yAxis: [yAxis(0), yAxis(1)],
    series: [
      ...boxSeries(boxes, 0, colors, "none").map((series: any, i: number) => (i === 0 ? { ...series, tooltip: boxTooltip } : series)),
      ...withWindow.map((p) => ({
        type: "bar" as const,
        name: p.name,
        xAxisIndex: 1,
        yAxisIndex: 1,
        data: aligned(months, p.rolling.first_end, p.rolling.values),
        barGap: "0%",
        barCategoryGap: "15%",
        itemStyle: { color: COLORS.series[p.slot] },
      })),
    ],
  };
}

/** Below this width (a phone held upright), withdrawalCompareOption stacks its panels. */
export const STACK_BELOW = 560;

/** withdrawalCompareOption's height for a chart `width` pixels wide. */
export function withdrawalCompareHeight(width: number): number {
  return width < STACK_BELOW ? 600 : 380;
}

/** Several portfolios' safe and perpetual withdrawal rates: two panels, a box per
 * portfolio in each, on one y scale, in the portfolios' colours. Side by side, each panel
 * only as wide as its boxes need; one above the other on a narrow screen. */
export function withdrawalCompareOption(portfolios: (Compared & { retirement: Retirement })[], width: number): EChartsOption {
  const all = portfolios.flatMap((p) => [p.retirement.safe_box, p.retirement.perpetual_box]);
  const range = boxRange(all, false);
  const colors = portfolios.map((p) => COLORS.series[p.slot]);
  const panels = [
    { label: WITHDRAWAL_LABELS[0], boxes: portfolios.map((p) => p.retirement.safe_box) },
    { label: WITHDRAWAL_LABELS[1], boxes: portfolios.map((p) => p.retirement.perpetual_box) },
  ];
  const simulations = portfolios[0].retirement.simulations.toLocaleString("en-IN");
  const panelTooltip = (boxes: Box[], label: string) => ({
    ...tooltip,
    trigger: "item" as const,
    formatter: (p: any) =>
      boxTable(boxes[p.dataIndex], `${esc(portfolios[p.dataIndex].name)}: ${label.toLowerCase()} (${simulations} retirements)`),
  });
  const left = 52;
  const right = 12;
  const stacked = width < STACK_BELOW;
  let grids: { left: number; width: number; top: number; height: number }[];
  let panel: number; // a panel's width: `spacing` pixels a box, and a little more
  if (stacked) {
    const height = withdrawalCompareHeight(width);
    const below = 36; // the panel's title
    const each = (height - 28 - 2 * below - 12) / 2;
    panel = width - left - 40; // room right of the last box for its median's label
    grids = [
      { left, width: panel, top: 28, height: each },
      { left, width: panel, top: 28 + each + below + 12, height: each },
    ];
  } else {
    const gap = 64;
    // the boxes spread out as the screen widens: 12% of the width a box (64 to 120 pixels),
    // at most half the chart each; the pair centred
    const spacing = Math.min(120, Math.max(64, 0.12 * width));
    panel = Math.min((width - left - right - gap) / 2, 32 + spacing * portfolios.length);
    const start = Math.max(left, (width - 2 * panel - gap) / 2);
    grids = [
      { left: start, width: panel, top: 28, height: 380 - 28 - 36 },
      { left: start + panel + gap, width: panel, top: 28, height: 380 - 28 - 36 },
    ];
  }
  // Only the 5th percentile (the headline rate) is labelled, left of its whisker end, where
  // there's room for it before the next box: the label reaches about 62 pixels left of the
  // box's centre, and the box to its left is up to 24 pixels wide each side of its own.
  // Otherwise the tooltip has it.
  const LABEL_ROOM = 90;
  const labelled = panel / portfolios.length >= LABEL_ROOM;
  return {
    ...base(),
    grid: grids,
    tooltip: { ...tooltip, trigger: "item" },
    xAxis: panels.map((p, i) => ({
      type: "category" as const,
      gridIndex: i,
      data: portfolios.map((q) => q.name),
      name: p.label,
      nameLocation: "middle" as const,
      nameGap: 14,
      nameTextStyle: { color: COLORS.strong, fontSize: 14 },
      axisLine: { lineStyle: { color: COLORS.axis } },
      axisTick: { show: false },
      // no names under the boxes: the key above the chart gives each portfolio's colour
      axisLabel: { show: false },
    })),
    yAxis: panels.map((_, i) => ({
      ...valueAxis((v) => pct(v, 1)),
      ...range,
      gridIndex: i,
      // side by side, the second panel reads off the first one's scale
      axisLabel: { color: COLORS.muted, formatter: (v: number) => pct(v, 1), show: stacked || i === 0 },
    })),
    series: panels.flatMap((p, i) =>
      boxSeries(p.boxes, i, colors, labelled ? "p5" : "none").map((series: any, j: number) =>
        j === 0 ? { ...series, tooltip: panelTooltip(p.boxes, p.label) } : series,
      ),
    ),
  };
}

// ---------------------------------------------------------------- the universe

export const CLOUD_LABELS: Record<Cloud["x"] | Cloud["y"], string> = {
  standard_deviation: "Standard deviation",
  cagr: "CAGR",
  ulcer_index: "Ulcer index",
  baseline_15y: "15-year baseline CAGR",
};

/** A gray whose opacity grows with the square root of the portfolios in a cell: lone
 * portfolios stay visible, and the dense core stands out from the fringes. */
function density(count: number, most: number): string {
  const alpha = 0.1 + 0.85 * Math.sqrt(count / most);
  return `rgba(${COLORS.cloud}, ${alpha.toFixed(3)})`;
}

/** An axis range widened to whole ticks of a round step (1, 2, 2.5, 5 or 10 points),
 * about 5 of them, so that the end labels fall on ticks and never crowd their neighbours. */
function niceRange(low: number, high: number): { min: number; max: number; interval: number } {
  const step = [0.01, 0.02, 0.025, 0.05, 0.1, 0.2].find((s) => (high - low) / s <= 6) ?? 0.25;
  const round = (v: number) => Math.round(v * 1e6) / 1e6;
  return { min: round(Math.floor(low / step + 1e-9) * step), max: round(Math.ceil(high / step - 1e-9) * step), interval: step };
}

/** A portfolio on the universe's charts: its point (null if it can't be placed) and its
 * weights (asset id to %). */
export interface Placed extends Compared {
  point: UniversePoint | null;
  weights: Record<string, number>;
}

/**
 * The universe on one risk-vs-return chart: a density map of every portfolio (gray), its
 * frontier (a line), each asset on its own (rings, named on hover) and each of the visitor's
 * portfolios (a diamond, in its colour), if it can be placed. The assets of a portfolio of
 * more than one are circles in its colour; one held by several is a circle for each, nested.
 */
export function universeOption(
  cloud: Cloud,
  portfolios: Placed[],
  assetNames: Record<string, string>,
  kind: "real" | "nominal",
): EChartsOption {
  const [x0, x1] = cloud.x_range;
  const [y0, y1] = cloud.y_range;
  const dx = (x1 - x0) / cloud.bins[0];
  const dy = (y1 - y0) / cloud.bins[1];
  const cells: [number, number, number][] = [];
  let most = 1;
  for (let k = 0; k < cloud.cells.length; k += 3) {
    const count = cloud.cells[k + 2];
    cells.push([x0 + (cloud.cells[k] + 0.5) * dx, y0 + (cloud.cells[k + 1] + 0.5) * dy, count]);
    most = Math.max(most, count);
  }
  const xLabel = CLOUD_LABELS[cloud.x];
  const yLabel = `${kind === "real" ? "Real" : "Nominal"} ${CLOUD_LABELS[cloud.y]}`;
  // a cell's range to one decimal; cells are narrower than that, so both ends are often the same
  const span = (lo: number, hi: number) => (pct(lo, 1) === pct(hi, 1) ? pct(lo, 1) : `${pct(lo, 1)} to ${pct(hi, 1)}`);
  const values = (x: number, y: number) =>
    `<span style="color:${COLORS.muted}">${xLabel}</span> <b>${pct(x, 1)}</b><br/>` +
    `<span style="color:${COLORS.muted}">${yLabel}</span> <b>${pct(y, 1)}</b>`;
  const placed = portfolios
    .map((p) => ({ ...p, at: p.point && p.point[cloud.x] != null && p.point[cloud.y] != null ? [p.point[cloud.x]!, p.point[cloud.y]!] : null }))
    .filter((p): p is typeof p & { at: number[] } => p.at != null);
  // the axes cover the cloud, and the portfolios if they lie outside it
  const xs = placed.map((p) => p.at[0]);
  const ys = placed.map((p) => p.at[1]);
  const xRange = niceRange(Math.min(x0, ...xs), Math.max(x1, ...xs));
  const yRange = niceRange(Math.min(y0, ...ys), Math.max(y1, ...ys));
  // each asset's holders among the portfolios of more than one asset (a portfolio of one is
  // its asset), in the portfolios' order
  const mixed = portfolios.filter((p) => Object.values(p.weights).filter((w) => w > 0).length > 1);
  const holders = (id: string) => mixed.filter((p) => (p.weights[id] ?? 0) > 0);
  const several = portfolios.length > 1;
  const name = (p: Placed) => (several ? p.name : "Your portfolio");
  // a portfolio's colour: its slot's when compared, the single portfolio's blue when alone
  // (whichever slot it has, e.g. the last left of three)
  const colour = (p: Placed) => (several ? COLORS.series[p.slot] : COLORS.blue);
  const entries = Object.entries(cloud.assets) as [string, [number, number]][];
  const assets = entries.filter(([id]) => !holders(id).length).map(([id, value]) => ({ name: assetNames[id] ?? id, value }));
  const holdings = (id: string) =>
    holders(id)
      .map((p) => `${p.weights[id]}% of ${esc(name(p))}`)
      .join("<br/>");
  // An asset several portfolios hold is a circle for each, one inside the other: the first
  // holder's largest, at the back.
  const ASSET_SIZE = 10;
  const ring = 5;
  const groups = portfolios.map((p) => {
    const held = entries
      .filter(([id]) => holders(id).includes(p))
      .map(([id, value]) => {
        const all = holders(id);
        const behind = all.length - 1 - all.indexOf(p);
        return { name: assetNames[id] ?? id, id, value, symbol: "circle", symbolSize: ASSET_SIZE + ring * behind };
      });
    const at = placed.find((q) => q.slot === p.slot)?.at;
    const diamond = at
      ? [{ name: name(p), id: "", value: at, symbol: "diamond", symbolSize: 16, label: { show: several } }]
      : [];
    return { p, data: [...held, ...diamond] };
  });
  return {
    ...base(),
    grid: { left: 56, right: 16, top: 16, bottom: 52 },
    tooltip: { ...tooltip, trigger: "item" },
    xAxis: {
      ...valueAxis((v) => pct(v, 0)),
      ...xRange,
      name: xLabel,
      nameLocation: "middle",
      nameGap: 30,
      nameTextStyle: { color: COLORS.muted },
    },
    yAxis: {
      ...valueAxis((v) => pct(v, 0)),
      ...yRange,
      name: yLabel,
      nameLocation: "middle",
      nameGap: 42,
      nameTextStyle: { color: COLORS.muted },
    },
    series: [
      {
        type: "custom",
        data: cells,
        z: 1,
        renderItem: (_: any, api: any) => {
          const x = api.value(0) as number;
          const y = api.value(1) as number;
          const [left, top] = api.coord([x - dx / 2, y + dy / 2]);
          const [right, bottom] = api.coord([x + dx / 2, y - dy / 2]);
          // on whole pixels, so that neighbouring cells meet without seams
          const px = Math.round(left);
          const py = Math.round(top);
          return {
            type: "rect",
            shape: { x: px, y: py, width: Math.round(right) - px, height: Math.round(bottom) - py },
            style: { fill: density(api.value(2) as number, most) },
          };
        },
        tooltip: {
          formatter: (p: any) => {
            const [x, y, count] = p.data as [number, number, number];
            return (
              `<b>${grouped(count)} portfolio${count === 1 ? "" : "s"}</b><br/>` +
              `<span style="color:${COLORS.muted}">${xLabel} ${span(x - dx / 2, x + dx / 2)}<br/>` +
              `${yLabel} ${span(y - dy / 2, y + dy / 2)}</span>`
            );
          },
        },
      },
      {
        type: "line",
        data: cloud.frontier,
        z: 2,
        showSymbol: false,
        silent: true,
        lineStyle: { color: COLORS.strong, width: 1.5, opacity: 0.8 },
        tooltip: { show: false },
      },
      // the assets no portfolio holds: rings, so they don't compete with the portfolios' colours
      {
        type: "scatter",
        data: assets,
        z: 3,
        symbol: "circle",
        symbolSize: 9,
        itemStyle: { color: COLORS.surface, borderColor: COLORS.strong, borderWidth: 1.5 },
        emphasis: { scale: 1.4 },
        tooltip: { formatter: (p: any) => `<b>${esc(p.name)}</b><br/>${values(p.value[0], p.value[1])}` },
      },
      // each portfolio: its diamond and its assets' circles, in its colour. Hovering over any
      // of them highlights them all (Chart.svelte does this for series whose id starts with
      // "group:") and fades the rest.
      ...groups.map(({ p, data }) => ({
        type: "scatter" as const,
        id: `group:${p.slot}`,
        name: name(p),
        data,
        z: 4,
        itemStyle: { color: colour(p), borderColor: COLORS.surface, borderWidth: 2 },
        // full opacity when highlighted: without it, marks faded by an earlier hover (over
        // another portfolio, or its name) would keep their faded opacity
        emphasis: {
          focus: "series" as const,
          scale: 1.5,
          itemStyle: { opacity: 1, borderColor: COLORS.strong, borderWidth: 1.5 },
        },
        blur: { itemStyle: { opacity: 0.25 } },
        // with several portfolios, each diamond is named beside it, after a diamond in its
        // colour; names that would overlap (portfolios close together) are moved apart
        // vertically, with a line back to their diamond
        label: {
          show: false,
          position: "right" as const,
          distance: 8,
          align: "left" as const,
          verticalAlign: "middle" as const,
          color: COLORS.strong,
          fontSize: 11,
          formatter: (q: any) => `{mark|\u25C6} ${q.name}`,
          rich: { mark: { color: colour(p), fontSize: 10 } },
        },
        // pinned beside its diamond (an explicit position, so the shift below isn't undone when
        // the chart is redrawn); then names that overlap are moved apart
        labelLayout: (q: any) => ({
          x: q.rect.x + q.rect.width + 8,
          y: q.rect.y + q.rect.height / 2,
          moveOverlap: "shiftY" as const,
        }),
        labelLine: { show: true, length2: 0, lineStyle: { color: COLORS.muted, width: 1 } },
        tooltip: {
          formatter: (q: any) =>
            q.data.symbol === "diamond"
              ? `<b>${esc(q.name)}</b><br/>${values(q.value[0], q.value[1])}`
              : `<b>${esc(q.name)}</b><br/><span style="color:${COLORS.muted}">${holdings(q.data.id)}</span><br/>` +
                values(q.value[0], q.value[1]),
        },
      })),
    ],
  };
}
